/** A calendar day in local time, formatted YYYY-MM-DD. */
export type DayKey = string;

export type MediaKind = 'photo' | 'video' | 'audio';

export type MediaSource =
  | 'camera'
  | 'gallery'
  | 'recorder'
  | 'photos-picker'
  | 'shared'
  | 'drive-import';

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
  /**
   * True when the file is one of your own Drive files that the entry only points to (imported from your
   * folders). Removing it from the entry never deletes or moves the original.
   */
  linked?: boolean;
  /** Folder path of a linked file, for example "2024/9 - Sept/16th - ECell Team Lunch". */
  folderPath?: string;
  /** Voice note transcript (later phase). */
  transcript?: string;
  /** Where the photo or video was taken, and how sure the app is. */
  location?: MediaLocation;
};

/**
 * How a location was found:
 * camera: GPS saved by the camera. nearby: copied from a camera photo taken close in time.
 * ai: guessed by Gemini from the photos and folder names. nearby-day: suggested from a place you were at on
 * a nearby day (always waits for you to confirm). you: confirmed or typed by you.
 */
export type LocationSource = 'camera' | 'nearby' | 'ai' | 'nearby-day' | 'you';

export type MediaLocation = {
  /** Readable place, for example "India Gate, New Delhi, India". May be empty for raw GPS. */
  name: string;
  lat?: number;
  lng?: number;
  source: LocationSource;
  /** 0 to 1. */
  confidence: number;
  /** Short reason for a guess, shown when you review it. */
  note?: string;
  /** Other places the guess considered, offered as one-tap answers when you review it. */
  alternatives?: { name: string; lat?: number; lng?: number }[];
  /** True while a guess is waiting for you to confirm it. */
  needsReview?: boolean;
};

/** A place on the day. `source` is set when the app filled it in from the photos' locations. */
export type Place = { name: string; lat?: number; lng?: number; source?: LocationSource };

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
