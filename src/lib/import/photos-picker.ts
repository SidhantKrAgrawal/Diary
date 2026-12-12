// Google Photos Picker: you choose photos in Google Photos, and the app may read just those for 60 minutes.
// Because that access expires, the app saves a high-quality preview (max 2048 px) of each pick into the
// day's Drive folder. Your full-resolution original stays in Google Photos.
import type { Archive, NewMedia } from '../archive';
import { emptyEntry } from '../archive';
import { getAccessToken } from '../auth/google';
import { toDayKey } from '../dates';
import { authedFetch } from '../drive';
import { downloadForUpload } from '../media-io';
import type { DayKey, Entry, ManifestRow } from '../types';

const API = 'https://photospicker.googleapis.com/v1';

export type PickerSession = {
  id: string;
  pickerUri: string;
  mediaItemsSet?: boolean;
  expireTime?: string;
  pollingConfig?: { pollInterval?: string; timeoutIn?: string };
};

export type PickedItem = {
  id: string;
  createTime: string;
  type?: 'PHOTO' | 'VIDEO' | 'TYPE_UNSPECIFIED';
  mediaFile: { baseUrl: string; mimeType: string; filename?: string };
};

export async function createSession(): Promise<PickerSession> {
  const res = await authedFetch(`${API}/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  return (await res.json()) as PickerSession;
}

export async function getSession(id: string): Promise<PickerSession> {
  const res = await authedFetch(`${API}/sessions/${encodeURIComponent(id)}`);
  return (await res.json()) as PickerSession;
}

export async function deleteSession(id: string): Promise<void> {
  try {
    await authedFetch(`${API}/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
  } catch {
    // Sessions expire by themselves.
  }
}

const seconds = (s: string | undefined, fallback: number) => {
  const n = s ? parseFloat(s) : NaN;
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

/** Waits until you finish picking in Google Photos. */
export async function waitForPicks(
  session: PickerSession,
  signal: { cancelled: boolean }
): Promise<boolean> {
  const interval = seconds(session.pollingConfig?.pollInterval, 3) * 1000;
  const deadline = Date.now() + seconds(session.pollingConfig?.timeoutIn, 1800) * 1000;
  while (!signal.cancelled && Date.now() < deadline) {
    const s = await getSession(session.id);
    if (s.mediaItemsSet) return true;
    await new Promise((r) => setTimeout(r, interval));
  }
  return false;
}

export async function listPicked(sessionId: string): Promise<PickedItem[]> {
  const items: PickedItem[] = [];
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({ sessionId, pageSize: '100' });
    if (pageToken) params.set('pageToken', pageToken);
    const res = await authedFetch(`${API}/mediaItems?${params}`);
    const body = (await res.json()) as { mediaItems?: PickedItem[]; nextPageToken?: string };
    items.push(...(body.mediaItems ?? []));
    pageToken = body.nextPageToken;
  } while (pageToken);
  return items;
}

export type PickPlan = {
  days: { date: DayKey; items: PickedItem[] }[];
  duplicates: number;
};

const sameMoment = (a: string | undefined, b: string) =>
  !!a && Math.abs(new Date(a).getTime() - new Date(b).getTime()) <= 2000;

/** Groups picks by the day they were taken and skips ones the diary already has. */
export function planPicks(items: PickedItem[], entries: Record<DayKey, Entry | null>): PickPlan {
  const days = new Map<DayKey, PickedItem[]>();
  let duplicates = 0;
  for (const item of items) {
    const date = toDayKey(new Date(item.createTime));
    const existing = entries[date];
    const dupe = existing?.media.some(
      (m) =>
        sameMoment(m.takenAt, item.createTime) ||
        (!!item.mediaFile.filename && m.name === item.mediaFile.filename)
    );
    if (dupe) {
      duplicates++;
      continue;
    }
    days.set(date, [...(days.get(date) ?? []), item]);
  }
  return {
    days: [...days.entries()]
      .map(([date, list]) => ({ date, items: list }))
      .sort((a, b) => a.date.localeCompare(b.date)),
    duplicates,
  };
}

/** Loads the existing entries for the days the picks fall on, so duplicates can be skipped. */
export async function loadEntriesFor(
  archive: Archive,
  items: PickedItem[],
  rows: Record<DayKey, ManifestRow>
): Promise<Record<DayKey, Entry | null>> {
  const out: Record<DayKey, Entry | null> = {};
  for (const date of new Set(items.map((i) => toDayKey(new Date(i.createTime))))) {
    out[date] = rows[date] ? await archive.loadEntry(rows[date]) : null;
  }
  return out;
}

export type PickProgress = { done: number; total: number };

/** Saves a preview of every pick into its day and records it in the entry. */
export async function importPicks(
  archive: Archive,
  plan: PickPlan,
  entries: Record<DayKey, Entry | null>,
  rows: Record<DayKey, ManifestRow>,
  onProgress?: (p: PickProgress) => void
): Promise<{ days: number; added: number }> {
  const total = plan.days.reduce((n, d) => n + d.items.length, 0);
  let done = 0;
  const updated: Entry[] = [];
  for (const day of plan.days) {
    const media: NewMedia[] = [];
    for (const item of day.items) {
      const video = item.type === 'VIDEO' || item.mediaFile.mimeType.startsWith('video/');
      const base = (item.mediaFile.filename ?? `photo-${item.id.slice(0, 8)}`).replace(/\.[^.]+$/, '');
      const name = video ? `${base}-video-preview.jpg` : `${base}.jpg`;
      const url = `${item.mediaFile.baseUrl}=w2048-h2048${video ? '-no' : ''}`;
      const token = await getAccessToken();
      media.push({
        source: await downloadForUpload(url, token, name),
        kind: 'photo',
        mimeType: 'image/jpeg',
        name,
        takenAt: item.createTime,
        origin: 'photos-picker',
      });
    }
    const added = await archive.uploadMedia(day.date, media, rows[day.date], () => {
      done++;
      onProgress?.({ done, total });
    });
    const entry = entries[day.date] ?? emptyEntry(day.date);
    updated.push({
      ...entry,
      media: [
        ...entry.media,
        ...added.map((m, i) =>
          day.items[i].type === 'VIDEO' ? { ...m, caption: 'Video preview (full video in Google Photos)' } : m
        ),
      ],
    });
  }
  await archive.saveEntries(updated, rows);
  return { days: updated.length, added: done };
}
