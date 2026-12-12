// Finds places for every photo in the diary: camera GPS first, then nearby photos, then Gemini or a suggestion for you.
import type { Archive } from '../archive';
import type { DayKey, Entry, ManifestRow } from '../types';
import { BadKeyError, guessPlace, QuotaError, REQUEST_GAP_MS } from './ai';
import { placeName } from './geocode';
import {
  applyGuess,
  applyNames,
  AUTO_ACCEPT,
  fillFromNearby,
  groupsOf,
  knownPlacesNear,
  needsGuess,
  samplePhotos,
  suggestFromNearby,
  syncDayPlaces,
  unnamedGpsCells,
  type PhotoGroup,
  type PlaceGuess,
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
  phase: 'nearby' | 'naming' | 'guessing' | 'saving';
  /** Naming: GPS spots looked up. Guessing: events looked at. */
  done: number;
  total: number;
  filled: number;
  named: number;
  guessed: number;
  review: number;
};

export type FindResult = Omit<FindProgress, 'phase'> & {
  entries: Entry[];
  stoppedEarly: boolean;
  /** Set when the run stopped for a reason you should know (bad key, free limit used up). */
  notice?: string;
};

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Fills in places across the diary and saves every changed day to Drive as it goes:
 * 1. camera GPS copied to nearby photos, 2. GPS turned into place names (OpenStreetMap),
 * 3. Gemini guesses for events without GPS, or, without a key, a suggestion from nearby days for you to confirm.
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
  const progress: FindProgress = {
    phase: 'nearby',
    done: 0,
    total: 0,
    filled: 0,
    named: 0,
    guessed: 0,
    review: 0,
  };
  const report = () => opts.onProgress?.({ ...progress });
  let notice: string | undefined;

  const save = async () => {
    if (!dirty.size) return;
    const phase = progress.phase;
    progress.phase = 'saving';
    report();
    const changed = [...dirty].map((d) => syncDayPlaces(byDate.get(d)!));
    for (const e of changed) byDate.set(e.date, e);
    dirty.clear();
    await archive.saveEntries(changed, rows);
    progress.phase = phase;
    report();
  };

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

  // 2. Name the GPS spots, one free OpenStreetMap lookup per ~100 m, cached on this device.
  const cells = unnamedGpsCells([...byDate.values()]);
  if (cells.size && !signal.cancelled) {
    progress.phase = 'naming';
    progress.total = cells.size;
    report();
    const names = new Map<string, string>();
    let failures = 0;
    for (const [cell, { lat, lng }] of cells) {
      if (signal.cancelled || failures >= 3) break;
      try {
        const name = await placeName(cell, lat, lng);
        if (name) names.set(cell, name);
        failures = 0;
      } catch {
        failures++;
      }
      progress.done++;
      report();
    }
    for (const [date, entry] of byDate) {
      const { entry: next, named } = applyNames(entry, names);
      if (named) {
        byDate.set(date, next);
        dirty.add(date);
        progress.named += named;
      }
    }
    await save();
  }

  // 3. Events that still have photos without a place.
  const groups: PhotoGroup[] = [...byDate.values()].flatMap(groupsOf).filter(needsGuess);
  progress.phase = 'guessing';
  progress.done = 0;
  progress.total = groups.length;
  report();
  let sinceSave = 0;
  for (const group of groups) {
    if (signal.cancelled) break;
    try {
      const entry = byDate.get(group.date)!;
      let guess: PlaceGuess | null;
      let source: 'ai' | 'nearby-day' = 'ai';
      if (apiKey) {
        const images = (
          await Promise.all(samplePhotos(group).map((m) => smallJpegBase64(m.driveFileId)))
        ).filter((x): x is string => !!x);
        if (!images.length && !group.folder && !entry.title.trim()) {
          guess = suggestFromNearby([...byDate.values()], group.date);
          source = 'nearby-day';
        } else {
          const started = Date.now();
          guess = await guessPlace(apiKey, {
            date: group.date,
            folder: group.folder,
            title: entry.title,
            fileNames: group.items.map((m) => m.name),
            nearby: knownPlacesNear([...byDate.values()], group.date),
            homes,
            images,
          });
          // Stay under the free tier's per-minute limit.
          const left = REQUEST_GAP_MS - (Date.now() - started);
          if (left > 0) await wait(left);
        }
      } else {
        guess = suggestFromNearby([...byDate.values()], group.date);
        source = 'nearby-day';
      }
      if (guess) {
        byDate.set(group.date, applyGuess(byDate.get(group.date)!, group.key, guess, source));
        dirty.add(group.date);
        if (source === 'ai') progress.guessed++;
        if (source === 'nearby-day' || guess.confidence < AUTO_ACCEPT || !guess.name.trim()) progress.review++;
        if (++sinceSave >= 20) {
          sinceSave = 0;
          await save();
        }
      }
    } catch (e) {
      if (e instanceof BadKeyError || e instanceof QuotaError) {
        notice = e.message;
        break;
      }
      // Other failures (a photo that would not load, a network blip) skip this event; the next run retries it.
    } finally {
      progress.done++;
      report();
    }
  }
  const stoppedEarly = signal.cancelled || !!notice;
  await save();

  return {
    done: progress.done,
    total: progress.total,
    filled: progress.filled,
    named: progress.named,
    guessed: progress.guessed,
    review: progress.review,
    entries: [...byDate.values()],
    stoppedEarly,
    notice,
  };
}
