// Finds places for every photo in the diary: camera GPS first, then nearby photos, then Claude.
import type { Archive } from '../archive';
import type { DayKey, Entry, ManifestRow } from '../types';
import { BadKeyError, guessPlace } from './ai';
import {
  applyGuess,
  AUTO_ACCEPT,
  fillFromNearby,
  groupsOf,
  knownPlacesNear,
  needsGuess,
  samplePhotos,
  syncDayPlaces,
  type PhotoGroup,
} from './groups';
import { smallJpegBase64 } from './image-prep';

export type LoadProgress = { done: number; total: number };

/** Runs `task` over `items`, `limit` at a time. Stops starting new tasks once `stop()` is true. */
async function pool<T>(items: T[], limit: number, task: (item: T) => Promise<void>, stop: () => boolean) {
  let next = 0;
  const worker = async () => {
    while (next < items.length && !stop()) await task(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

/** Loads every day that has photos or videos, using the local copy when it is up to date. */
export async function loadEntriesWithMedia(
  archive: Archive,
  rows: Record<DayKey, ManifestRow>,
  onProgress?: (p: LoadProgress) => void
): Promise<Entry[]> {
  const wanted = Object.values(rows).filter((r) => r.mediaCount > 0);
  const out: Entry[] = [];
  let done = 0;
  await pool(
    wanted,
    6,
    async (row) => {
      const cached = await archive.cachedEntry(row.date);
      const entry = cached && cached.updatedAt === row.updatedAt ? cached : await archive.loadEntry(row);
      if (entry) out.push(entry);
      onProgress?.({ done: ++done, total: wanted.length });
    },
    () => false
  );
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

export type FindProgress = {
  phase: 'nearby' | 'guessing' | 'saving';
  groupsDone: number;
  groupsTotal: number;
  filled: number;
  guessed: number;
  review: number;
};

export type FindResult = Omit<FindProgress, 'phase'> & { entries: Entry[]; stoppedEarly: boolean };

/**
 * Fills in places across the diary and saves every changed day to Drive as it goes.
 * Without an API key only camera GPS is copied to nearby photos.
 */
export async function findPlaces(opts: {
  archive: Archive;
  rows: Record<DayKey, ManifestRow>;
  entries: Entry[];
  apiKey: string;
  homes: string;
  onProgress?: (p: FindProgress) => void;
  signal: { cancelled: boolean };
}): Promise<FindResult> {
  const { archive, rows, apiKey, homes, signal } = opts;
  const byDate = new Map(opts.entries.map((e) => [e.date, e]));
  const dirty = new Set<DayKey>();
  const progress: FindProgress = { phase: 'nearby', groupsDone: 0, groupsTotal: 0, filled: 0, guessed: 0, review: 0 };
  const report = () => opts.onProgress?.({ ...progress });

  // 1. Copy camera GPS to photos taken around the same time.
  for (const [date, entry] of byDate) {
    const { entry: next, filled } = fillFromNearby(entry);
    if (filled) {
      byDate.set(date, next);
      dirty.add(date);
      progress.filled += filled;
    }
  }
  report();

  const save = async () => {
    if (!dirty.size) return;
    progress.phase = 'saving';
    report();
    const changed = [...dirty].map((d) => syncDayPlaces(byDate.get(d)!));
    for (const e of changed) byDate.set(e.date, e);
    dirty.clear();
    await archive.saveEntries(changed, rows);
    progress.phase = 'guessing';
    report();
  };

  // 2. Ask Claude about every group that still has photos without a place.
  let stoppedEarly = false;
  if (apiKey) {
    const groups: PhotoGroup[] = [...byDate.values()].flatMap(groupsOf).filter(needsGuess);
    progress.phase = 'guessing';
    progress.groupsTotal = groups.length;
    report();
    let fatal: unknown = null;
    let sinceSave = 0;
    await pool(
      groups,
      3,
      async (group) => {
        try {
          const all = [...byDate.values()];
          const entry = byDate.get(group.date)!;
          const images = (await Promise.all(samplePhotos(group).map((m) => smallJpegBase64(m.driveFileId)))).filter(
            (x): x is string => !!x
          );
          if (!images.length && !group.folder && !entry.title.trim()) return;
          const guess = await guessPlace(apiKey, {
            date: group.date,
            folder: group.folder,
            title: entry.title,
            fileNames: group.items.map((m) => m.name),
            nearby: knownPlacesNear(all, group.date),
            homes,
            images,
          });
          if (!guess) return;
          const latest = byDate.get(group.date)!;
          const updated = applyGuess(latest, group.key, guess);
          byDate.set(group.date, updated);
          dirty.add(group.date);
          progress.guessed++;
          if (guess.confidence < AUTO_ACCEPT || !guess.name.trim()) progress.review++;
          if (++sinceSave >= 20) {
            sinceSave = 0;
            await save();
          }
        } catch (e) {
          if (e instanceof BadKeyError) {
            fatal = e;
            signal.cancelled = true;
          }
          // Other failures (a photo that would not load, a network blip) skip this group; the next run retries it.
        } finally {
          progress.groupsDone++;
          report();
        }
      },
      () => signal.cancelled
    );
    stoppedEarly = signal.cancelled;
    await save();
    if (fatal) throw fatal;
  } else {
    await save();
  }

  return {
    groupsDone: progress.groupsDone,
    groupsTotal: progress.groupsTotal,
    filled: progress.filled,
    guessed: progress.guessed,
    review: progress.review,
    entries: [...byDate.values()],
    stoppedEarly,
  };
}
