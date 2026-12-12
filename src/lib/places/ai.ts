// Asks Google Gemini (free tier) where a group of photos was taken, from the photos and their folder names.
// Uses the Gemini API's generateContent REST endpoint with a free API key from Google AI Studio.
import type { PlaceGuess } from './groups';

/** A Flash model on the Gemini API free tier. Free limits are per minute and per day. */
export const PLACE_MODEL = 'gemini-3.8-flash';
const ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${PLACE_MODEL}:generateContent`;
/** Spacing between requests, to stay under the free tier's requests-per-minute limit. */
export const REQUEST_GAP_MS = 7000;

const SYSTEM = `You help someone put the photos in their private diary on a map. You get one group of photos from one day, usually one event, and work out where they were taken.

Use every clue: landmarks, signs, shop and restaurant names, the language and script on signs, number plates, architecture, landscape and weather, the folder and event names, the places known from nearby days, and where the person lived at the time.

Name the most specific place you can justify: a named venue, landmark or campus when you can see it or the folder names it, otherwise the neighbourhood or the city. Never invent a specific venue you cannot support; name the city instead and lower your confidence. Folder names like "16th - Team Lunch" describe the event, not the place, unless they name one.

confidence is a number from 0 to 1:
- 0.9 or more: a recognisable landmark, or a sign or folder name that names the place.
- 0.75 to 0.9: several clues agree, such as nearby days at the same place and matching scenery.
- 0.4 to 0.75: a reasonable guess the person should confirm.
- below 0.4: little to go on.

place is the name to show, for example "India Gate, New Delhi, India" or "Bhubaneswar, Odisha, India". Use an empty string only when you cannot place the photos at all. lat and lng are for that place (0 when place is empty). reason is one short sentence for the person, naming the clue you relied on. alternatives lists up to three other likely places, most likely first, or is empty.`;

const PLACE = {
  type: 'object',
  properties: { place: { type: 'string' }, lat: { type: 'number' }, lng: { type: 'number' } },
  required: ['place', 'lat', 'lng'],
};

const SCHEMA = {
  type: 'object',
  properties: {
    ...PLACE.properties,
    confidence: { type: 'number' },
    reason: { type: 'string' },
    alternatives: { type: 'array', items: PLACE },
  },
  required: ['place', 'lat', 'lng', 'confidence', 'reason', 'alternatives'],
};

type RawPlace = { place?: string; lat?: number; lng?: number };
type RawGuess = RawPlace & { confidence?: number; reason?: string; alternatives?: RawPlace[] };

export type GuessInput = {
  date: string;
  folder: string;
  title: string;
  fileNames: string[];
  /** Places known on nearby days, one per line. */
  nearby: string[];
  /** Where the person lived and when, in their own words. */
  homes: string;
  /** Downscaled JPEGs, base64 without the data: prefix. */
  images: string[];
};

/** Thrown when Google does not accept the API key, so the run can stop and say so. */
export class BadKeyError extends Error {
  constructor() {
    super('Google did not accept the Gemini API key. Check it under “Gemini key” and try again.');
    this.name = 'BadKeyError';
  }
}

/** Thrown when the free tier's daily limit is used up. What was done is saved; run again tomorrow. */
export class QuotaError extends Error {
  constructor() {
    super('Today’s free Gemini limit is used up. What’s done is saved: run Find places again tomorrow to carry on.');
    this.name = 'QuotaError';
  }
}

function describe(input: GuessInput): string {
  const lines = [
    `Date: ${input.date}`,
    `Folder: ${input.folder || '(added in the app, no folder)'}`,
    input.title ? `Diary title for the day: ${input.title}` : '',
    input.fileNames.length ? `Some file names: ${input.fileNames.slice(0, 8).join(', ')}` : '',
    input.nearby.length ? `Places known on nearby days:\n${input.nearby.join('\n')}` : 'No places known on nearby days.',
    input.homes ? `Where the person lived:\n${input.homes}` : '',
    input.images.length
      ? `${input.images.length} photo(s) from this group are attached above.`
      : 'No photos could be attached; use the text clues only.',
    'Where were these photos taken?',
  ];
  return lines.filter(Boolean).join('\n\n');
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const coord = (v: unknown, place: string) => (place && typeof v === 'number' && Number.isFinite(v) ? v : null);

async function post(apiKey: string, body: unknown): Promise<Response> {
  return fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify(body),
  });
}

/** Returns Gemini's guess, or null when it could not answer. */
export async function guessPlace(apiKey: string, input: GuessInput): Promise<PlaceGuess | null> {
  const body = {
    systemInstruction: { parts: [{ text: SYSTEM }] },
    contents: [
      {
        role: 'user',
        parts: [
          ...input.images.map((data) => ({ inlineData: { mimeType: 'image/jpeg', data } })),
          { text: describe(input) },
        ],
      },
    ],
    generationConfig: { responseMimeType: 'application/json', responseJsonSchema: SCHEMA },
  };

  let res = await post(apiKey, body);
  // Per-minute limit: wait a minute and try once more. A second refusal means the daily limit.
  if (res.status === 429) {
    await wait(61000);
    res = await post(apiKey, body);
    if (res.status === 429) throw new QuotaError();
  }
  if (res.status === 400 || res.status === 401 || res.status === 403) {
    const text = await res.text();
    if (/API key|API_KEY|PERMISSION_DENIED|UNAUTHENTICATED/i.test(text) || res.status !== 400) throw new BadKeyError();
    throw new Error(`Gemini request failed (400): ${text.slice(0, 200)}`);
  }
  if (!res.ok) throw new Error(`Gemini request failed (${res.status}).`);

  const json = (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
  };
  const candidate = json.candidates?.[0];
  if (!candidate || candidate.finishReason === 'SAFETY') return null;
  const text = (candidate.content?.parts ?? []).map((p) => p.text ?? '').join('');
  let raw: RawGuess;
  try {
    raw = JSON.parse(text) as RawGuess;
  } catch {
    return null;
  }
  const name = (raw.place ?? '').trim();
  return {
    name,
    lat: coord(raw.lat, name),
    lng: coord(raw.lng, name),
    confidence: Number(raw.confidence) || 0,
    reason: raw.reason ?? '',
    alternatives: (raw.alternatives ?? [])
      .filter((a) => (a.place ?? '').trim())
      .map((a) => ({ name: (a.place ?? '').trim(), lat: coord(a.lat, 'x'), lng: coord(a.lng, 'x') })),
  };
}
