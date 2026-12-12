/** A calendar day in local time, formatted YYYY-MM-DD. */
export type DayKey = string;

export type MediaKind = 'photo' | 'video' | 'audio';

export type MediaSource = 'camera' | 'gallery' | 'recorder' | 'photos-picker' | 'shared';

export type MediaItem = {
  /** Stable id inside the entry. */
  id: string;
  driveFileId: string;
  kind: MediaKind;
  mimeType: string;
  name: string;
  /** When the photo or video was taken (camera/EXIF date), if known. ISO 8601. */
  takenAt?: string;
  /** When it was added to the archive. ISO 8601. */
  addedAt: string;
  caption?: string;
  durationSec?: number;
  source: MediaSource;
  /** Voice note transcript (later phase). */
  transcript?: string;
};

export type Place = { name: string; lat?: number; lng?: number };

/** Answers to the daily template. All optional. */
export type Prompts = {
  people?: string;
  experiences?: string;
  learnt?: string;
  grateful?: string;
  betterTomorrow?: string;
  bestMoment?: string;
  tomorrow?: string;
};

export const PROMPT_LABELS: { key: keyof Prompts; label: string }[] = [
  { key: 'people', label: 'People: who did I meet or talk to?' },
  { key: 'experiences', label: 'Where did I go? What did I do?' },
  { key: 'bestMoment', label: 'Best moment of today' },
  { key: 'learnt', label: 'Something I learnt' },
  { key: 'grateful', label: "Something I'm grateful for" },
  { key: 'betterTomorrow', label: 'Something I could have done better' },
  { key: 'tomorrow', label: 'What do I want to do tomorrow?' },
];

export const ENTRY_SCHEMA_VERSION = 1;

/** One day's entry, stored as entry.json in that day's Drive folder. */
export type Entry = {
  schemaVersion: number;
  date: DayKey;
  title: string;
  /** Free text, "the day in a nutshell". */
  body: string;
  prompts: Prompts;
  /** 1 to 10, or null when not rated. */
  rating: number | null;
  tags: string[];
  people: string[];
  places: Place[];
  media: MediaItem[];
  /** Open slot for later features (habits, planner) so the format never needs migrating. */
  extras: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
};

/** One row per day in manifest.json, enough to draw the calendar, timeline and search. */
export type ManifestRow = {
  date: DayKey;
  title: string;
  snippet: string;
  /** Searchable text: body, prompts, tags and people, trimmed. */
  text: string;
  tags: string[];
  people: string[];
  rating: number | null;
  mediaCount: number;
  coverFileId?: string;
  entryFileId: string;
  dayFolderId: string;
  updatedAt: string;
};

export type Manifest = {
  schemaVersion: number;
  rows: Record<DayKey, ManifestRow>;
  updatedAt: string;
};
