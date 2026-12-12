// Pure rules for working out where photos were taken. No app imports, so it can be unit tested with Node.
import type { DayKey, Entry, MediaItem, MediaLocation, Place } from '../types';

/** Photos and videos from one day and one folder: usually one event. */
export type PhotoGroup = {
  /** `${date}|${folder}` */
  key: string;
  date: DayKey;
  /** Folder path of the files, empty for photos added in the app. */
  folder: string;
  items: MediaItem[];
};

/** Guesses at or above this confidence are used without asking you. */
export const AUTO_ACCEPT = 0.75;
/** Photos taken this close in time to a photo with camera GPS (same day) borrow its location. */
const NEARBY_WINDOW_MS = 3 * 60 * 60 * 1000;

const isVisual = (m: MediaItem) => m.kind === 'photo' || m.kind === 'video';
const timeOf = (m: MediaItem) => (m.takenAt ? Date.parse(m.takenAt) : NaN);
const hasGps = (m: MediaItem) =>
  m.location?.source === 'camera' && typeof m.location.lat === 'number' && typeof m.location.lng === 'number';

export function groupKey(date: DayKey, folder: string): string {
  return `${date}|${folder}`;
}

export function groupsOf(entry: Entry): PhotoGroup[] {
  const groups = new Map<string, PhotoGroup>();
  for (const m of entry.media) {
    if (!isVisual(m)) continue;
    const folder = m.folderPath ?? '';
    const key = groupKey(entry.date, folder);
    const g = groups.get(key) ?? { key, date: entry.date, folder, items: [] };
    g.items.push(m);
    groups.set(key, g);
  }
  return [...groups.values()];
}

/**
 * Gives photos without a location the camera GPS of the nearest photo taken around the same time:
 * first from the same folder, then from anything else that day within three hours.
 * Returns the updated entry and how many photos got a location.
 */
export function fillFromNearby(entry: Entry): { entry: Entry; filled: number } {
  const gps = entry.media.filter(hasGps);
  if (!gps.length) return { entry, filled: 0 };
  let filled = 0;
  const media = entry.media.map((m) => {
    if (!isVisual(m) || m.location) return m;
    const sameFolder = gps.filter((g) => (g.folderPath ?? '') === (m.folderPath ?? ''));
    const t = timeOf(m);
    const nearest = (list: MediaItem[]) => {
      let best: { item: MediaItem; gap: number } | null = null;
      for (const g of list) {
        const gap = Math.abs(timeOf(g) - t);
        if (Number.isNaN(gap)) continue;
        if (!best || gap < best.gap) best = { item: g, gap };
      }
      return best;
    };
    let pick: { item: MediaItem; gap: number } | null = null;
    let confidence = 0;
    if (sameFolder.length) {
      pick = nearest(sameFolder) ?? { item: sameFolder[0], gap: NaN };
      confidence = Number.isNaN(pick.gap) || pick.gap > NEARBY_WINDOW_MS ? 0.8 : 0.9;
    } else {
      const near = nearest(gps);
      if (near && near.gap <= NEARBY_WINDOW_MS) {
        pick = near;
        confidence = 0.8;
      }
    }
    if (!pick) return m;
    const src = pick.item.location!;
    filled++;
    const minutes = Number.isNaN(pick.gap) ? null : Math.round(pick.gap / 60000);
    const location: MediaLocation = {
      name: src.name,
      lat: src.lat,
      lng: src.lng,
      source: 'nearby',
      confidence,
      note:
        minutes === null
          ? `Same folder as ${pick.item.name}, which has camera GPS.`
          : `Copied from ${pick.item.name}, taken ${minutes} min apart.`,
    };
    return { ...m, location };
  });
  return { entry: filled ? { ...entry, media } : entry, filled };
}

/** True when some photo in the group still has no location at all. */
export function needsGuess(group: PhotoGroup): boolean {
  return group.items.some((m) => !m.location);
}

export type PlaceGuess = {
  name: string;
  lat: number | null;
  lng: number | null;
  confidence: number;
  reason: string;
  alternatives: { name: string; lat: number | null; lng: number | null }[];
};

const coord = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/** Stores a guess on every photo in the group that has no location yet. */
export function applyGuess(
  entry: Entry,
  key: string,
  guess: PlaceGuess,
  source: 'ai' | 'nearby-day' = 'ai'
): Entry {
  const confidence = Math.max(0, Math.min(1, guess.confidence));
  const location: MediaLocation = {
    name: guess.name.trim(),
    lat: coord(guess.lat),
    lng: coord(guess.lng),
    source,
    confidence,
    note: guess.reason,
    alternatives: guess.alternatives
      .filter((a) => a.name.trim())
      .slice(0, 3)
      .map((a) => ({ name: a.name.trim(), lat: coord(a.lat), lng: coord(a.lng) })),
    needsReview: source === 'nearby-day' || confidence < AUTO_ACCEPT || !guess.name.trim(),
  };
  return {
    ...entry,
    media: entry.media.map((m) =>
      isVisual(m) && !m.location && groupKey(entry.date, m.folderPath ?? '') === key ? { ...m, location } : m
    ),
  };
}

/**
 * Your answer for a group. A place sets every guessed photo in the group to it; null means you don't
 * know, so the app stops asking. Photos with camera GPS are never changed.
 */
export function answerGroup(
  entry: Entry,
  key: string,
  place: { name: string; lat?: number; lng?: number } | null
): Entry {
  return {
    ...entry,
    media: entry.media.map((m) => {
      if (!isVisual(m) || groupKey(entry.date, m.folderPath ?? '') !== key) return m;
      if (m.location?.source === 'camera' || m.location?.source === 'nearby') return m;
      const location: MediaLocation = place
        ? { name: place.name.trim(), lat: place.lat, lng: place.lng, source: 'you', confidence: 1 }
        : { name: '', source: 'you', confidence: 0 };
      return { ...m, location };
    }),
  };
}

/** Groups with a guess waiting for you, oldest first. */
export function reviewQueue(entries: Entry[]): PhotoGroup[] {
  return entries
    .flatMap(groupsOf)
    .filter((g) => g.items.some((m) => m.location?.needsReview))
    .sort((a, b) => a.key.localeCompare(b.key));
}

/** The guess shown for a group under review. */
export function guessOf(group: PhotoGroup): MediaLocation | undefined {
  return group.items.find((m) => m.location?.needsReview)?.location;
}

/** Rebuilds the day's places from its photos. Places you typed on the day yourself are kept. */
export function syncDayPlaces(entry: Entry): Entry {
  const own = entry.places.filter((p) => !p.source && p.name.trim());
  const seen = new Set(own.map((p) => p.name.trim().toLowerCase()));
  const fromMedia: Place[] = [];
  for (const m of entry.media) {
    const loc = m.location;
    if (!loc || loc.needsReview || !loc.name.trim()) continue;
    const k = loc.name.trim().toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    fromMedia.push({ name: loc.name.trim(), lat: loc.lat, lng: loc.lng, source: loc.source });
  }
  return { ...entry, places: [...own, ...fromMedia] };
}

export type NearbyPlace = {
  date: DayKey;
  /** Days away from the date asked about. */
  gap: number;
  name: string;
  lat?: number;
  lng?: number;
  source: MediaLocation['source'];
};

/** Places known on days near `date` (camera GPS, your answers, sure guesses), nearest days first. */
export function nearbyPlaces(entries: Entry[], date: DayKey, days = 3): NearbyPlace[] {
  const center = Date.parse(`${date}T12:00:00Z`);
  const out: NearbyPlace[] = [];
  const seen = new Set<string>();
  for (const e of entries) {
    const gap = Math.round(Math.abs(Date.parse(`${e.date}T12:00:00Z`) - center) / 86400000);
    if (gap > days) continue;
    for (const m of e.media) {
      const loc = m.location;
      if (!loc || loc.needsReview || loc.confidence < AUTO_ACCEPT) continue;
      const hasCoords = typeof loc.lat === 'number' && typeof loc.lng === 'number';
      const name = loc.name.trim() || (hasCoords ? `GPS ${loc.lat!.toFixed(3)}, ${loc.lng!.toFixed(3)}` : '');
      if (!name) continue;
      const id = `${e.date}|${name}`;
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({ date: e.date, gap, name, lat: loc.lat, lng: loc.lng, source: loc.source });
    }
  }
  return out.sort((a, b) => a.gap - b.gap || a.date.localeCompare(b.date));
}

/** Places known from days near `date`, one line each, for Gemini. */
export function knownPlacesNear(entries: Entry[], date: DayKey, days = 3): string[] {
  return nearbyPlaces(entries, date, days)
    .slice(0, 12)
    .map((p) => {
      const how = p.source === 'camera' ? 'camera GPS' : p.source === 'you' ? 'confirmed by you' : 'guessed';
      return `${p.date}: ${p.name} (${how})`;
    });
}

/**
 * Without AI: suggests the place you were at on the nearest day, for you to confirm. Only named places are
 * offered; an empty name means there is nothing to suggest and you type the place.
 */
export function suggestFromNearby(entries: Entry[], date: DayKey): PlaceGuess {
  const named = nearbyPlaces(entries, date).filter((p) => !p.name.startsWith('GPS '));
  const names: NearbyPlace[] = [];
  for (const p of named) if (!names.some((n) => n.name === p.name)) names.push(p);
  const [best, ...rest] = names;
  if (!best) return { name: '', lat: null, lng: null, confidence: 0, reason: '', alternatives: [] };
  const when = best.gap === 0 ? 'the same day' : best.date;
  return {
    name: best.name,
    lat: best.lat ?? null,
    lng: best.lng ?? null,
    confidence: best.gap === 0 ? 0.6 : 0.4,
    reason: `You were here on ${when}.`,
    alternatives: rest.slice(0, 3).map((p) => ({ name: p.name, lat: p.lat ?? null, lng: p.lng ?? null })),
  };
}

/** Photos that have GPS but no place name yet, grouped by a grid cell of about 100 m. */
export function unnamedGpsCells(entries: Entry[]): Map<string, { lat: number; lng: number }> {
  const cells = new Map<string, { lat: number; lng: number }>();
  for (const e of entries)
    for (const m of e.media) {
      const loc = m.location;
      if (!loc || loc.name.trim() || typeof loc.lat !== 'number' || typeof loc.lng !== 'number') continue;
      const key = cellKey(loc.lat, loc.lng);
      if (!cells.has(key)) cells.set(key, { lat: loc.lat, lng: loc.lng });
    }
  return cells;
}

export const cellKey = (lat: number, lng: number) => `${lat.toFixed(3)},${lng.toFixed(3)}`;

/** Fills in place names on photos with GPS, from names found per grid cell. */
export function applyNames(entry: Entry, names: Map<string, string>): { entry: Entry; named: number } {
  let named = 0;
  const media = entry.media.map((m) => {
    const loc = m.location;
    if (!loc || loc.name.trim() || typeof loc.lat !== 'number' || typeof loc.lng !== 'number') return m;
    const name = names.get(cellKey(loc.lat, loc.lng));
    if (!name) return m;
    named++;
    return { ...m, location: { ...loc, name } };
  });
  return { entry: named ? { ...entry, media } : entry, named };
}

export type PlaceStats = { photos: number; located: number; missing: number; review: number };

export function placeStats(entries: Entry[]): PlaceStats {
  const stats: PlaceStats = { photos: 0, located: 0, missing: 0, review: 0 };
  for (const e of entries)
    for (const m of e.media) {
      if (!isVisual(m)) continue;
      stats.photos++;
      if (!m.location) stats.missing++;
      else if (m.location.needsReview) stats.review++;
      else if (m.location.name || typeof m.location.lat === 'number') stats.located++;
    }
  return stats;
}

/** Picks up to `max` photos spread across the group, preferring ones without a location. */
export function samplePhotos(group: PhotoGroup, max = 4): MediaItem[] {
  const photos = group.items.filter((m) => m.mimeType.startsWith('image/'));
  const pool = photos.filter((m) => !m.location).length ? photos.filter((m) => !m.location) : photos;
  if (pool.length <= max) return pool;
  const step = pool.length / max;
  return Array.from({ length: max }, (_, i) => pool[Math.floor(i * step)]);
}
