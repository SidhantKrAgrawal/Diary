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

Planned next (see the build plan): suggested photos from today's camera roll, Google Photos import,
importing shared trip photos by date range, location and weather, reminders, transcription.

## Run it

1. Set up Google Cloud once: [docs/google-cloud-setup.md](docs/google-cloud-setup.md).
2. `cp .env.example .env` and fill in the client IDs.
3. `npm install`
4. Web: `npx expo start --web`, then open <http://localhost:8081>.
5. Phones: Google Sign-In needs a development build, not Expo Go:
   `npx eas-cli@latest build --profile development --platform android` (or `ios`), install it, then
   `npx expo start`.

Checks: `npx tsc --noEmit` and `npx eslint .`

## Code map

| Path | What it does |
| --- | --- |
| `src/app/` | Screens (Expo Router): Today, Calendar, Timeline, Search, `day/[date]` |
| `src/components/day-editor.tsx` | The day page: editing, media, voice notes, autosave |
| `src/lib/archive.ts` | Folder layout, entries, manifest, uploads |
| `src/lib/drive.ts` | Small Google Drive REST client |
| `src/lib/auth/` | Google sign-in for phones (`google.ts`) and web (`google.web.ts`) |
| `src/lib/media-io*.ts` | Platform-specific upload and media cache |
| `src/lib/types.ts` | Data model (`Entry`, `MediaItem`, `ManifestRow`) |

## Deploy the web app

`npx expo export --platform web` writes a static site to `dist/`. Host it on any static host
(EAS Hosting, Cloudflare Pages, Vercel), with all paths falling back to `index.html`, and add the site's
address to the Web client's authorised JavaScript origins.
