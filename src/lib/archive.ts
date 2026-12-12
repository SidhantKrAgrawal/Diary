// The archive: entries and media in the person's Drive, plus a local cache for fast, offline reading.
import AsyncStorage from '@react-native-async-storage/async-storage';

import { ARCHIVE_FOLDER_NAME, ENTRY_FILE_NAME, MANIFEST_FILE_NAME } from './config';
import { todayKey } from './dates';
import * as drive from './drive';
import type { UploadSource } from './media-io';
import {
  ENTRY_SCHEMA_VERSION,
  type DayKey,
  type Entry,
  type Manifest,
  type ManifestRow,
  type MediaItem,
  type MediaKind,
  type MediaSource,
} from './types';

const MAX_SEARCH_TEXT = 4000;

export function emptyEntry(date: DayKey): Entry {
  const now = new Date().toISOString();
  return {
    schemaVersion: ENTRY_SCHEMA_VERSION,
    date,
    title: '',
    body: '',
    prompts: {},
    rating: null,
    tags: [],
    people: [],
    places: [],
    media: [],
    extras: {},
    createdAt: now,
    updatedAt: now,
  };
}

export function emptyManifest(): Manifest {
  return { schemaVersion: 1, rows: {}, updatedAt: new Date().toISOString() };
}

export function isEntryEmpty(e: Entry): boolean {
  return (
    !e.title.trim() &&
    !e.body.trim() &&
    Object.values(e.prompts).every((v) => !v?.trim()) &&
    e.rating == null &&
    e.tags.length === 0 &&
    e.people.length === 0 &&
    e.media.length === 0
  );
}

function rowFor(entry: Entry, entryFileId: string, dayFolderId: string): ManifestRow {
  const promptText = Object.values(entry.prompts).filter(Boolean).join('\n');
  const placeText = entry.places.map((p) => p.name).filter(Boolean).join(' ');
  const text = [entry.title, entry.body, promptText, entry.tags.join(' '), entry.people.join(' '), placeText]
    .filter(Boolean)
    .join('\n')
    .slice(0, MAX_SEARCH_TEXT);
  const firstText = (entry.body || promptText).replace(/\s+/g, ' ').trim();
  const cover =
    entry.media.find((m) => m.kind === 'photo') ?? entry.media.find((m) => m.kind === 'video');
  return {
    date: entry.date,
    title: entry.title,
    snippet: firstText.slice(0, 160),
    text,
    tags: entry.tags,
    people: entry.people,
    rating: entry.rating,
    mediaCount: entry.media.length,
    coverFileId: cover?.kind === 'photo' ? cover.driveFileId : undefined,
    entryFileId,
    dayFolderId,
    updatedAt: entry.updatedAt,
  };
}

const cacheKey = {
  root: (email: string) => `la:${email}:root`,
  manifest: (email: string) => `la:${email}:manifest`,
  entry: (email: string, date: DayKey) => `la:${email}:entry:${date}`,
};

async function readCache<T>(key: string): Promise<T | null> {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

async function writeCache(key: string, value: unknown) {
  try {
    await AsyncStorage.setItem(key, JSON.stringify(value));
  } catch {
    // The cache is only an optimisation.
  }
}

export type NewMedia = {
  source: UploadSource;
  kind: MediaKind;
  mimeType: string;
  name: string;
  takenAt?: string;
  durationSec?: number;
  origin: MediaSource;
};

/**
 * One instance per signed-in account. Writes are queued so the manifest is never written by two
 * saves at once.
 */
export class Archive {
  private rootId: string | null = null;
  private manifestFileId: string | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private yearFolders = new Map<string, string>();

  constructor(readonly email: string) {}

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  async cachedManifest(): Promise<Manifest | null> {
    return readCache<Manifest>(cacheKey.manifest(this.email));
  }

  async cachedEntry(date: DayKey): Promise<Entry | null> {
    return readCache<Entry>(cacheKey.entry(this.email, date));
  }

  private async ensureRoot(): Promise<string> {
    if (this.rootId) return this.rootId;
    const cached = await readCache<string>(cacheKey.root(this.email));
    if (cached) {
      this.rootId = cached;
      return cached;
    }
    const id = await drive.ensureFolder(ARCHIVE_FOLDER_NAME, null);
    this.rootId = id;
    await writeCache(cacheKey.root(this.email), id);
    return id;
  }

  /** Loads the manifest from Drive, creating the archive folder and manifest on first use. */
  async loadManifest(): Promise<Manifest> {
    let root = await this.ensureRoot();
    let fileId: string | null;
    try {
      fileId = await drive.findChild(MANIFEST_FILE_NAME, root);
    } catch (e) {
      // The cached folder may have been deleted: look it up again once.
      if (e instanceof drive.DriveError && e.status === 404) {
        this.rootId = null;
        await AsyncStorage.removeItem(cacheKey.root(this.email));
        root = await this.ensureRoot();
        fileId = await drive.findChild(MANIFEST_FILE_NAME, root);
      } else {
        throw e;
      }
    }
    let manifest: Manifest;
    if (fileId) {
      manifest = await drive.readJson<Manifest>(fileId);
    } else {
      manifest = emptyManifest();
      fileId = await drive.createJson(MANIFEST_FILE_NAME, root, manifest);
    }
    this.manifestFileId = fileId;
    await writeCache(cacheKey.manifest(this.email), manifest);
    return manifest;
  }

  /** Returns the saved entry for a day, or null if that day has none yet. */
  async loadEntry(row: ManifestRow | undefined): Promise<Entry | null> {
    if (!row) return null;
    const entry = await drive.readJson<Entry>(row.entryFileId);
    await writeCache(cacheKey.entry(this.email, row.date), entry);
    return entry;
  }

  private async dayFolder(date: DayKey, existing?: string): Promise<string> {
    if (existing) return existing;
    const root = await this.ensureRoot();
    const year = date.slice(0, 4);
    let yearId = this.yearFolders.get(year);
    if (!yearId) {
      yearId = await drive.ensureFolder(year, root);
      this.yearFolders.set(year, yearId);
    }
    return drive.ensureFolder(date, yearId);
  }

  /** Saves an entry and its manifest row. Returns the updated manifest. */
  saveEntry(entry: Entry, existingRow?: ManifestRow): Promise<Manifest> {
    return this.enqueue(async () => {
      const saved: Entry = { ...entry, updatedAt: new Date().toISOString() };
      const folderId = await this.dayFolder(saved.date, existingRow?.dayFolderId);
      let entryFileId = existingRow?.entryFileId ?? (await drive.findChild(ENTRY_FILE_NAME, folderId));
      if (entryFileId) await drive.updateJson(entryFileId, saved);
      else entryFileId = await drive.createJson(ENTRY_FILE_NAME, folderId, saved);
      await writeCache(cacheKey.entry(this.email, saved.date), saved);

      // Re-read the manifest so edits made on another device are kept.
      const manifest = await this.loadManifest();
      manifest.rows[saved.date] = rowFor(saved, entryFileId, folderId);
      manifest.updatedAt = new Date().toISOString();
      await drive.updateJson(this.manifestFileId!, manifest);
      await writeCache(cacheKey.manifest(this.email), manifest);
      return manifest;
    });
  }

  /**
   * Saves many entries (used by the importer), then writes the manifest once at the end.
   * Each entry is written as soon as it is ready, so an interrupted import keeps what it finished.
   */
  saveEntries(
    entries: Entry[],
    rows: Record<DayKey, ManifestRow>,
    onProgress?: (done: number) => void
  ): Promise<Manifest> {
    return this.enqueue(async () => {
      const written: { entry: Entry; fileId: string; folderId: string }[] = [];
      const flush = async () => {
        const manifest = await this.loadManifest();
        for (const w of written) manifest.rows[w.entry.date] = rowFor(w.entry, w.fileId, w.folderId);
        manifest.updatedAt = new Date().toISOString();
        await drive.updateJson(this.manifestFileId!, manifest);
        await writeCache(cacheKey.manifest(this.email), manifest);
        return manifest;
      };
      try {
        for (const [i, e] of entries.entries()) {
          const saved: Entry = { ...e, updatedAt: new Date().toISOString() };
          const row = rows[saved.date];
          const folderId = await this.dayFolder(saved.date, row?.dayFolderId);
          let fileId = row?.entryFileId ?? (await drive.findChild(ENTRY_FILE_NAME, folderId));
          if (fileId) await drive.updateJson(fileId, saved);
          else fileId = await drive.createJson(ENTRY_FILE_NAME, folderId, saved);
          await writeCache(cacheKey.entry(this.email, saved.date), saved);
          written.push({ entry: saved, fileId, folderId });
          onProgress?.(i + 1);
          // Save progress to the manifest every 50 days so a long import can be resumed.
          if (written.length % 50 === 0) await flush();
        }
      } finally {
        if (written.length) await flush();
      }
      return this.loadManifest();
    });
  }

  /** Uploads media into the day's Drive folder and returns the new media items. */
  async uploadMedia(
    date: DayKey,
    items: NewMedia[],
    existingRow?: ManifestRow,
    onProgress?: (done: number, total: number) => void
  ): Promise<MediaItem[]> {
    const folderId = await this.dayFolder(date, existingRow?.dayFolderId);
    const added: MediaItem[] = [];
    for (const [i, item] of items.entries()) {
      const driveFileId = await drive.uploadFile({
        name: item.name,
        mimeType: item.mimeType,
        parentId: folderId,
        source: item.source,
        createdTime: item.takenAt,
      });
      added.push({
        id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        driveFileId,
        kind: item.kind,
        mimeType: item.mimeType,
        name: item.name,
        takenAt: item.takenAt,
        addedAt: new Date().toISOString(),
        durationSec: item.durationSec,
        source: item.origin,
      });
      onProgress?.(i + 1, items.length);
    }
    return added;
  }

  /**
   * Moves a media file the app uploaded to the Drive bin. Linked files (your own imported photos) are
   * never touched: the caller just removes the link from the entry.
   */
  async trashMedia(item: MediaItem): Promise<void> {
    if (item.linked) return;
    await drive.trashFile(item.driveFileId);
  }
}

export { todayKey };
