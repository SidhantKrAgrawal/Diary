# Life Archive

One page for every day of your life: photos, videos, notes and voice notes, with a calendar, a timeline,
search and "on this day". Runs on the web, Android and iPhone from one Expo codebase.

The app has **no server and no storage of its own**. Everything lives in a `Life Archive` folder in your
own Google Drive, as plain files you can open without the app:

```
Life Archive/
  manifest.json            one row per day: powers calendar, timeline, search
  2026/
    2026-12-12/
      entry.json           the day's text, rating, tags, people, list of media
      IMG_0412.jpg
      voice-2026-12-12-2130.m4a
```

The app uses only Google's `drive.file` permission, so it can see just the files it created.

## Status

MVP. Working:

- Google sign-in (web: Google Identity Services; phones: Google Sign-In SDK)
- Today's page: title, notes, reflection prompts, rating, tags, people, autosave to Drive
- Photos and videos from the gallery or camera, uploaded to that day's Drive folder
- Voice notes recorded in the app
- Calendar, timeline, "on this day", search (title, text, tags, people; typo-tolerant)
- Remove media (moves it to the Drive bin, recoverable for 30 days)
- Offline reading of recently opened days from a local cache
- **Import photo folders** (Calendar tab): links the photos already in your Drive folders to the
  right days without copying or moving them. Dates come from your folder names
  (`2024 / 9 - Sept / 16th - ECell Team Lunch`), then the camera date, then dates in file names
  (`IMG-20240916-WA0008.jpg`). Folders it can't date are listed so you can type a date.
- **Import from Google Photos**: pick photos in Google Photos; each goes to the day it was taken,
  skipping ones already in the diary. A 2048 px preview is saved to Drive (Google only lets apps read
  picks for an hour); the original stays in Google Photos.
- **Find places** (Calendar tab): works out where each photo was taken and adds the places to the
  day (shown under the title and searchable). In order: the camera's GPS; GPS copied from a photo
  taken in the same folder or within three hours; GPS spots named with OpenStreetMap's free
  Nominatim service (one lookup a second, cached on the device); then Google Gemini
  (`gemini-3.8-flash`, free tier) looks at up to 4 small copies of each event's photos plus the
  folder names, nearby days' places and where you lived. Guesses under 75% sure wait for you to
  confirm with one tap or type the place. Without a Gemini key, events without GPS get a suggestion
  from nearby days to confirm instead. Photos in Drive are never changed. The free key comes from
  aistudio.google.com and is typed in on that screen, kept only on that device; never put it in
  `.env` or the repo. When the free daily limit runs out, the run stops and carries on next time.

Planned next (see the build plan): fixing dates and places on photos.google.com itself, suggested
photos from today's camera roll, reminders, transcription.

## Run it

1. Set up Google Cloud once: [docs/google-cloud-setup.md](docs/google-cloud-setup.md).
2. `cp .env.example .env` and fill in the client IDs.
3. `npm install`
4. Web: `npx expo start --web`, then open <http://localhost:8081>.
5. Phones: Google Sign-In needs a development build, not Expo Go:
   `npx eas-cli@latest build --profile development --platform android` (or `ios`), install it, then
   `npx expo start`.

Checks: `npm run typecheck`, `npm run lint`, `npm test` (date and place rules), and the browser test
`npm run test:e2e -- /tmp/la-dist photo.jpg` after `npx expo export --platform web --output-dir /tmp/la-dist`.

## Code map

| Path | What it does |
| --- | --- |
| `src/app/` | Screens (Expo Router): Today, Calendar, Timeline, Search, `day/[date]` |
| `src/components/day-editor.tsx` | The day page: editing, media, voice notes, autosave |
| `src/lib/archive.ts` | Folder layout, entries, manifest, uploads |
| `src/lib/drive.ts` | Small Google Drive REST client |
| `src/lib/auth/` | Google sign-in for phones (`google.ts`) and web (`google.web.ts`) |
| `src/lib/media-io*.ts` | Platform-specific upload and media cache |
| `src/lib/import/` | Folder importer (`folder-dates.ts` date rules) and Google Photos picker |
| `src/lib/places/` | Places: rules (`groups.ts`), Gemini guesses (`ai.ts`), OpenStreetMap names (`geocode.ts`), the run (`run.ts`) |
| `src/lib/types.ts` | Data model (`Entry`, `MediaItem`, `ManifestRow`) |

## Deploy the web app

`npx expo export --platform web` writes a static site to `dist/`. Host it on any static host
(EAS Hosting, Cloudflare Pages, Vercel), with all paths falling back to `index.html`, and add the site's
address to the Web client's authorised JavaScript origins.
