// Asks Claude where a group of photos was taken, from the photos themselves and their folder names.
import Anthropic from '@anthropic-ai/sdk';

import type { PlaceGuess } from './groups';

export const PLACE_MODEL = 'claude-opus-5-5';

const SYSTEM = `You help someone put the photos in their private diary on a map. You get one group of photos from one day, usually one event, and work out where they were taken.

Use every clue: landmarks, signs, shop and restaurant names, the language and script on signs, number plates, architecture, landscape and weather, the folder and event names, the places known from nearby days, and where the person lived at the time.

Name the most specific place you can justify: a named venue, landmark or campus when you can see it or the folder names it, otherwise the neighbourhood or the city. Never invent a specific venue you cannot support; name the city instead and lower your confidence. Folder names like "16th - Team Lunch" describe the event, not the place, unless they name one.

confidence is a number from 0 to 1:
- 0.9 or more: a recognisable landmark, or a sign or folder name that names the place.
- 0.75 to 0.9: several clues agree, such as nearby days at the same place and matching scenery.
- 0.4 to 0.75: a reasonable guess the person should confirm.
- below 0.4: little to go on.

place is the name to show, for example "India Gate, New Delhi, India" or "Bhubaneswar, Odisha, India". Use an empty string only when you cannot place the photos at all. lat and lng are for that place, or null when place is empty. reason is one short sentence for the person, naming the clue you relied on. alternatives lists up to three other likely places, most likely first, or is empty.`;

const COORD = { anyOf: [{ type: 'number' }, { type: 'null' }] };

const SCHEMA = {
  type: 'object',
  properties: {
    place: { type: 'string' },
    lat: COORD,
    lng: COORD,
    confidence: { type: 'number' },
    reason: { type: 'string' },
    alternatives: {
      type: 'array',
      items: {
        type: 'object',
        properties: { place: { type: 'string' }, lat: COORD, lng: COORD },
        required: ['place', 'lat', 'lng'],
        additionalProperties: false,
      },
    },
  },
  required: ['place', 'lat', 'lng', 'confidence', 'reason', 'alternatives'],
  additionalProperties: false,
};

type RawGuess = {
  place: string;
  lat: number | null;
  lng: number | null;
  confidence: number;
  reason: string;
  alternatives: { place: string; lat: number | null; lng: number | null }[];
};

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

/** Thrown when Anthropic does not accept the API key, so the run can stop and say so. */
export class BadKeyError extends Error {
  constructor() {
    super('Anthropic did not accept the API key. Check it under “Claude key” and try again.');
    this.name = 'BadKeyError';
  }
}

const clients = new Map<string, Anthropic>();

function clientFor(apiKey: string): Anthropic {
  let client = clients.get(apiKey);
  if (!client) {
    // The app has no server: the key is your own, typed into this device, and only sent to Anthropic.
    client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 3 });
    clients.set(apiKey, client);
  }
  return client;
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

/** Returns Claude's guess, or null when it could not answer. */
export async function guessPlace(apiKey: string, input: GuessInput): Promise<PlaceGuess | null> {
  let res;
  try {
    res = await clientFor(apiKey).beta.messages.create({
      model: PLACE_MODEL,
      max_tokens: 8000,
      // If Claude Opus 5.5 declines, the API retries the same request on a fallback model.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
      system: SYSTEM,
      messages: [
        {
          role: 'user',
          content: [
            ...input.images.map((data) => ({
              type: 'image' as const,
              source: { type: 'base64' as const, media_type: 'image/jpeg' as const, data },
            })),
            { type: 'text' as const, text: describe(input) },
          ],
        },
      ],
    });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
      throw new BadKeyError();
    }
    throw e;
  }
  if (res.stop_reason === 'refusal' || res.stop_reason === 'max_tokens') return null;
  const text = res.content.find((b) => b.type === 'text');
  if (!text || text.type !== 'text') return null;
  let raw: RawGuess;
  try {
    raw = JSON.parse(text.text) as RawGuess;
  } catch {
    return null;
  }
  return {
    name: raw.place ?? '',
    lat: raw.lat,
    lng: raw.lng,
    confidence: Number(raw.confidence) || 0,
    reason: raw.reason ?? '',
    alternatives: (raw.alternatives ?? []).map((a) => ({ name: a.place, lat: a.lat, lng: a.lng })),
  };
}
