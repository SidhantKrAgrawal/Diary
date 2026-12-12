// Imports your existing Drive photo folders into the diary by linking to the files where they are.
import type { Archive } from '../archive';
import { emptyEntry } from '../archive';
import { parseExifDate } from '../dates';
import { isFolder, listChildren, type DriveItem } from '../drive';
import type { DayKey, Entry, ManifestRow, MediaItem, MediaLocation } from '../types';
import { isMediaFile, parseFolderPath, resolveDay, type DateSource } from './folder-dates';

export type ScannedFile = {
  item: DriveItem;
  /** Folder names from the chosen root down to the file's folder (root excluded). */
  path: string[];
};

export type ScanProgress = { folders: number; files: number; current: string };

/** Walks the chosen folder and every folder inside it, collecting photos and videos. */
export async function scanFolder(
  rootId: string,
  onProgress?: (p: ScanProgress) => void,
  signal?: { cancelled: boolean }
): Promise<ScannedFile[]> {
  const files: ScannedFile[] = [];
  const queue: { id: string; path: string[] }[] = [{ id: rootId, path: [] }];
  let folders = 0;
  while (queue.length) {
    if (signal?.cancelled) break;
    const { id, path } = queue.shift()!;
    const children = await listChildren(id);
    folders++;
    for (const child of children) {
      if (isFolder(child)) queue.push({ id: child.id, path: [...path, child.name] });
      else if (isMediaFile(child.mimeType, child.name)) files.push({ item: child, path });
    }
    onProgress?.({ folders, files: files.length, current: path.join(' / ') || 'top folder' });
  }
  return files;
}

export type PlannedDay = {
  date: DayKey;
  files: { file: ScannedFile; source: DateSource }[];
  events: string[];
};

export type UndatedGroup = { folder: string; reason: string; hint?: string; files: ScannedFile[] };

export type FolderSummary = {
  folder: string;
  files: number;
  dated: number;
  firstDay?: DayKey;
  lastDay?: DayKey;
};

export type ImportPlan = {
  days: PlannedDay[];
  undated: UndatedGroup[];
  folders: FolderSummary[];
  totalFiles: number;
};

/** Decides a day for every scanned file. `overrides` sets a day for every undated file in a folder. */
export function planImport(files: ScannedFile[], overrides: Record<string, DayKey> = {}): ImportPlan {
  const days = new Map<DayKey, PlannedDay>();
  const undated = new Map<string, UndatedGroup>();
  const folders = new Map<string, FolderSummary>();

  for (const file of files) {
    const folderKey = file.path.join(' / ') || '(top folder)';
    const folderInfo = parseFolderPath(file.path);
    let resolved = resolveDay(folderInfo, {
      name: file.item.name,
      cameraTime: file.item.imageMediaMetadata?.time,
    });
    if (resolved.day === null && overrides[folderKey]) {
      resolved = { day: overrides[folderKey], source: 'folder' };
    }

    const summary = folders.get(folderKey) ?? { folder: folderKey, files: 0, dated: 0 };
    summary.files++;
    folders.set(folderKey, summary);

    if (resolved.day === null) {
      const group = undated.get(folderKey) ?? {
        folder: folderKey,
        reason: resolved.reason,
        hint: resolved.hint,
        files: [],
      };
      group.files.push(file);
      undated.set(folderKey, group);
      continue;
    }

    summary.dated++;
    if (!summary.firstDay || resolved.day < summary.firstDay) summary.firstDay = resolved.day;
    if (!summary.lastDay || resolved.day > summary.lastDay) summary.lastDay = resolved.day;

    const day = days.get(resolved.day) ?? { date: resolved.day, files: [], events: [] };
    day.files.push({ file, source: resolved.source });
    for (const ev of folderInfo.events) if (!day.events.includes(ev)) day.events.push(ev);
    days.set(resolved.day, day);
  }

  return {
    days: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)),
    undated: [...undated.values()].sort((a, b) => a.folder.localeCompare(b.folder)),
    folders: [...folders.values()].sort((a, b) => a.folder.localeCompare(b.folder)),
    totalFiles: files.length,
  };
}

function toMediaItem(f: ScannedFile): MediaItem {
  const { item } = f;
  const video = item.mimeType.startsWith('video/');
  return {
    id: `d-${item.id}`,
    driveFileId: item.id,
    kind: video ? 'video' : 'photo',
    mimeType: item.mimeType,
    name: item.name,
    takenAt: parseExifDate(item.imageMediaMetadata?.time),
    addedAt: new Date().toISOString(),
    durationSec: item.videoMediaMetadata?.durationMillis
      ? Number(item.videoMediaMetadata.durationMillis) / 1000
      : undefined,
    source: 'drive-import',
    linked: true,
    folderPath: f.path.join('/'),
    location: cameraLocation(item),
  };
}

function cameraLocation(item: DriveItem): MediaLocation | undefined {
  const loc = item.imageMediaMetadata?.location;
  if (typeof loc?.latitude !== 'number' || typeof loc?.longitude !== 'number') return undefined;
  return { name: '', lat: loc.latitude, lng: loc.longitude, source: 'camera', confidence: 1 };
}

/** Adds planned files to their days. Existing entries keep their text; files already linked are skipped. */
export function mergeDay(
  existing: Entry | null,
  day: PlannedDay
): { entry: Entry; added: number; changed: boolean } {
  const entry = existing ? { ...existing, media: [...existing.media] } : emptyEntry(day.date);
  const have = new Set(entry.media.map((m) => m.driveFileId));
  let added = 0;
  let changed = !existing;
  const sorted = [...day.files].sort((a, b) =>
    (a.file.item.imageMediaMetadata?.time ?? a.file.item.name).localeCompare(
      b.file.item.imageMediaMetadata?.time ?? b.file.item.name
    )
  );
  for (const { file } of sorted) {
    if (have.has(file.item.id)) {
      // Fill in camera GPS on a photo linked by an earlier version of the importer.
      const i = entry.media.findIndex((m) => m.driveFileId === file.item.id);
      const gps = cameraLocation(file.item);
      if (i >= 0 && gps && !entry.media[i].location) {
        entry.media[i] = { ...entry.media[i], location: gps };
        changed = true;
      }
      continue;
    }
    entry.media.push(toMediaItem(file));
    have.add(file.item.id);
    added++;
    changed = true;
  }
  const events = (entry.extras.events as string[] | undefined) ?? [];
  const mergedEvents = [...events, ...day.events.filter((e) => !events.includes(e))];
  entry.extras = { ...entry.extras, events: mergedEvents };
  if (!entry.title.trim() && mergedEvents.length) entry.title = mergedEvents.join(' · ');
  return { entry, added, changed };
}

export type ApplyProgress = { done: number; total: number; added: number };

/** Writes every planned day to Drive. Returns how many files were linked. */
export async function applyImport(
  archive: Archive,
  plan: ImportPlan,
  rows: Record<DayKey, ManifestRow>,
  onProgress?: (p: ApplyProgress) => void
): Promise<{ days: number; added: number }> {
  let added = 0;
  const entries: Entry[] = [];
  for (const [i, day] of plan.days.entries()) {
    const existing = rows[day.date] ? await archive.loadEntry(rows[day.date]) : null;
    const merged = mergeDay(existing, day);
    if (merged.changed) entries.push(merged.entry);
    added += merged.added;
    onProgress?.({ done: i + 1, total: plan.days.length * 2, added });
  }
  await archive.saveEntries(entries, rows, (done) =>
    onProgress?.({ done: plan.days.length + done, total: plan.days.length * 2, added })
  );
  return { days: entries.length, added };
}
