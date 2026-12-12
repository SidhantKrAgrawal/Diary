// Works out which day a photo or video belongs to, from your folder names, the camera date and the
// file name. Self-contained (no app imports) so it can be unit tested with plain Node.

export type FolderDate = {
  year?: number;
  /** 1 to 12 */
  month?: number;
  day?: number;
  /** Event names taken from folder names, outermost first, e.g. ["ECell Team Lunch"]. */
  events: string[];
};

export type DateSource = 'camera' | 'folder' | 'filename';

export type ResolvedDate =
  | { day: string; source: DateSource }
  | { day: null; reason: string; hint?: string };

const MONTHS = [
  'jan',
  'feb',
  'mar',
  'apr',
  'may',
  'jun',
  'jul',
  'aug',
  'sep',
  'oct',
  'nov',
  'dec',
];

const pad = (n: number) => String(n).padStart(2, '0');

function validDay(y: number, m: number, d: number): string | null {
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const date = new Date(y, m - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

function monthFromWord(word: string): number | undefined {
  const w = word.trim().toLowerCase().slice(0, 3);
  const i = MONTHS.indexOf(w);
  return i >= 0 ? i + 1 : undefined;
}

/**
 * Reads dates and event names from a folder path such as
 * ["2024", "9 - Sept", "16th - ECell Team Lunch"]. Folders that are not dates
 * (such as "Childhood" or "Fun") become event names.
 */
export function parseFolderPath(segments: string[]): FolderDate {
  const result: FolderDate = { events: [] };
  for (const raw of segments) {
    const name = raw.trim();
    if (!name) continue;

    // A year folder: "2024".
    if (/^(19|20)\d{2}$/.test(name)) {
      result.year = Number(name);
      result.month = undefined;
      result.day = undefined;
      continue;
    }

    // A month folder: "9 - Sept", "2- Feb", "09", "September", "2024-09".
    if (result.year && result.month === undefined) {
      const numbered = name.match(/^(\d{1,2})\s*(?:[-–.)]\s*([A-Za-z]+))?\s*$/);
      if (numbered && Number(numbered[1]) >= 1 && Number(numbered[1]) <= 12) {
        result.month = Number(numbered[1]);
        continue;
      }
      const ym = name.match(/^(\d{4})[-_. ](\d{1,2})$/);
      if (ym && Number(ym[1]) === result.year && Number(ym[2]) >= 1 && Number(ym[2]) <= 12) {
        result.month = Number(ym[2]);
        continue;
      }
      const word = monthFromWord(name);
      if (word && /^[A-Za-z]+$/.test(name)) {
        result.month = word;
        continue;
      }
    }

    // A day folder: "16th - ECell Team Lunch", "3 - Diwali", "21st".
    if (result.year && result.month && result.day === undefined) {
      const dayMatch = name.match(/^(\d{1,2})(?:st|nd|rd|th)?\b\s*(?:[-–:]\s*)?(.*)$/i);
      if (dayMatch && validDay(result.year, result.month, Number(dayMatch[1]))) {
        result.day = Number(dayMatch[1]);
        if (dayMatch[2].trim()) result.events.push(dayMatch[2].trim());
        continue;
      }
    }

    // Anything else is an event or category name: "Mid - SIH", "Fun", "Childhood".
    result.events.push(name);
  }
  return result;
}

/** Finds a date written in a file name, e.g. IMG-20240916-WA0008.jpg or PXL_20230812_142233.jpg. */
export function dateFromFileName(name: string): string | null {
  const compact = name.match(/(?:^|[^\d])((?:19|20)\d{2})(\d{2})(\d{2})(?:[^\d]|$)/);
  if (compact) {
    const d = validDay(Number(compact[1]), Number(compact[2]), Number(compact[3]));
    if (d) return d;
  }
  const dashed = name.match(/((?:19|20)\d{2})[-_.](\d{2})[-_.](\d{2})/);
  if (dashed) return validDay(Number(dashed[1]), Number(dashed[2]), Number(dashed[3]));
  return null;
}

/** Converts an EXIF time ("2024:09:16 14:03:22") or ISO string to a local YYYY-MM-DD. */
export function dayFromCameraTime(value: string | undefined): string | null {
  if (!value) return null;
  const exif = value.match(/^(\d{4}):(\d{2}):(\d{2})/);
  if (exif) return validDay(Number(exif[1]), Number(exif[2]), Number(exif[3]));
  const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return validDay(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  return null;
}

function daysBetween(a: string, b: string): number {
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  return Math.round(
    (new Date(ay, am - 1, ad).getTime() - new Date(by, bm - 1, bd).getTime()) / 86_400_000
  );
}

/**
 * Picks the day for one file. Your folders are trusted most, because you organised them by hand:
 * - Folder names a full day: use it, unless the camera date is the next day (late-night photos).
 * - Folder names a month or year: use the camera date, then the file-name date, if it falls inside.
 * - No dated folder: use the camera date, then the file-name date.
 * Anything else goes to the "undated" tray with a hint.
 */
export function resolveDay(
  folder: FolderDate,
  file: { name: string; cameraTime?: string }
): ResolvedDate {
  const camera = dayFromCameraTime(file.cameraTime);
  const fromName = dateFromFileName(file.name);

  if (folder.year && folder.month && folder.day) {
    const folderDay = validDay(folder.year, folder.month, folder.day)!;
    if (camera && daysBetween(camera, folderDay) === 1) return { day: camera, source: 'camera' };
    return { day: folderDay, source: 'folder' };
  }

  if (folder.year) {
    const prefix = folder.month ? `${folder.year}-${pad(folder.month)}` : `${folder.year}`;
    if (camera?.startsWith(prefix)) return { day: camera, source: 'camera' };
    if (fromName?.startsWith(prefix)) return { day: fromName, source: 'filename' };
    return {
      day: null,
      reason: camera || fromName ? 'Its date is outside this folder' : 'No date found',
      hint: prefix,
    };
  }

  if (camera) return { day: camera, source: 'camera' };
  if (fromName) return { day: fromName, source: 'filename' };
  return { day: null, reason: 'No date found' };
}

export function isMediaFile(mimeType: string, name: string): boolean {
  if (mimeType.startsWith('image/') || mimeType.startsWith('video/')) return true;
  return /\.(jpe?g|png|heic|heif|webp|gif|mp4|mov|m4v|3gp|avi)$/i.test(name);
}
