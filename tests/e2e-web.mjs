// End-to-end test of the web build against a fake Google (sign-in + Drive) served by route interception.
// Usage: npx expo export --platform web --output-dir /tmp/la-dist (with EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID set to any value)
//        node tests/e2e-web.mjs /tmp/la-dist path/to/photo.jpg
import { chromium } from 'playwright';
import { Buffer } from 'node:buffer';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const DIST = path.resolve(process.argv[2]);
const PHOTO = process.argv[3];

// Static SPA server.
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  let file = path.join(DIST, decodeURIComponent(url.pathname));
  if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    file = path.join(DIST, 'index.html');
  }
  const type = file.endsWith('.js') ? 'application/javascript' : file.endsWith('.html') ? 'text/html' : 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': type });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(8765, r));

// Fake Drive.
const files = new Map();
let nextId = 1;
const newId = () => `f${nextId++}`;
const uploads = new Map();

// The person's own folders, created outside the app (like Documents/Photos/Organised Photos).
function seedFolder(name, parent) {
  const id = newId();
  files.set(id, { id, name, mimeType: 'application/vnd.google-apps.folder', parents: [parent], content: null, seeded: true });
  return id;
}
function seedPhoto(name, parent, time) {
  const id = newId();
  files.set(id, {
    id, name, mimeType: name.endsWith('.png') ? 'image/png' : 'image/jpeg', parents: [parent],
    content: fs.readFileSync(PHOTO), seeded: true, imageMediaMetadata: time ? { time } : undefined,
  });
  return id;
}
const photosRoot = seedFolder('Photos', 'computer-mac-root');
const organised = seedFolder('Organised Photos', photosRoot);
const y2024 = seedFolder('2024', organised);
const sept = seedFolder('9 - Sept', y2024);
const lunch = seedFolder('16th - ECell Team Lunch', sept);
const lunchPhoto = seedPhoto('IMG-20240916-WA0008.jpg', lunch);
seedPhoto('IMG-20240916-WA0009.jpg', lunch);
const fun = seedFolder('Fun', sept);
seedPhoto('DSC_0001.jpg', fun, '2024:09:03 18:20:00');
seedPhoto('IMG_0001.jpg', fun);
const childhood = seedFolder('Childhood', organised);
seedPhoto('scan.png', childhood);

function listFiles(q) {
  const name = q.match(/name = '((?:[^'\\]|\\.)*)'/)?.[1];
  const contains = q.match(/name contains '((?:[^'\\]|\\.)*)'/)?.[1];
  const parent = q.match(/'([^']+)' in parents/)?.[1];
  const folder = q.includes("mimeType = 'application/vnd.google-apps.folder'");
  return [...files.values()].filter(
    (f) =>
      !f.trashed &&
      (!name || f.name === name) &&
      (!contains || f.name.toLowerCase().includes(contains.toLowerCase())) &&
      (!parent || f.parents.includes(parent)) &&
      (!folder || f.mimeType === 'application/vnd.google-apps.folder')
  );
}

function parseMultipart(body, contentType) {
  const boundary = contentType.match(/boundary=(.+)$/)[1];
  const parts = body.split(`--${boundary}`).slice(1, -1);
  return parts.map((p) => p.split('\r\n\r\n').slice(1).join('\r\n\r\n').replace(/\r\n$/, ''));
}

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Allow-Methods': '*',
  'Access-Control-Expose-Headers': 'Location',
};

async function driveRoute(route) {
  const req = route.request();
  const url = new URL(req.url());
  const method = req.method();
  const json = (status, body, headers = {}) =>
    route.fulfill({ status, headers: { ...cors, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
  if (req.headers()['authorization'] !== 'Bearer fake-token') return json(401, { error: { message: 'bad token' } });

  const p = url.pathname;
  if (p === '/drive/v3/files' && method === 'GET') {
    return json(200, {
      files: listFiles(url.searchParams.get('q')).map((f) => ({
        id: f.id,
        name: f.name,
        mimeType: f.mimeType,
        imageMediaMetadata: f.imageMediaMetadata,
      })),
    });
  }
  if (p === '/drive/v3/files' && method === 'POST') {
    const meta = JSON.parse(req.postData());
    const id = newId();
    files.set(id, { id, name: meta.name, mimeType: meta.mimeType, parents: meta.parents ?? ['root'], content: null });
    return json(200, { id });
  }
  let m = p.match(/^\/drive\/v3\/files\/([^/]+)$/);
  if (m && method === 'GET' && url.searchParams.get('alt') === 'media') {
    const f = files.get(m[1]);
    if (!f) return json(404, { error: { message: 'not found' } });
    return route.fulfill({ status: 200, headers: { ...cors, 'Content-Type': f.mimeType }, body: f.content });
  }
  if (m && method === 'PATCH') {
    Object.assign(files.get(m[1]), JSON.parse(req.postData()));
    return json(200, { id: m[1] });
  }
  if (p === '/upload/drive/v3/files' && url.searchParams.get('uploadType') === 'multipart' && method === 'POST') {
    const [meta, data] = parseMultipart(req.postData(), req.headers()['content-type']);
    const md = JSON.parse(meta);
    const id = newId();
    files.set(id, { id, name: md.name, mimeType: md.mimeType, parents: md.parents, content: Buffer.from(data) });
    return json(200, { id });
  }
  m = p.match(/^\/upload\/drive\/v3\/files\/([^/]+)$/);
  if (m && method === 'PATCH') {
    const [, data] = parseMultipart(req.postData(), req.headers()['content-type']);
    files.get(m[1]).content = Buffer.from(data);
    return json(200, { id: m[1] });
  }
  if (p === '/upload/drive/v3/files' && url.searchParams.get('uploadType') === 'resumable') {
    const md = JSON.parse(req.postData());
    const sid = `s${uploads.size + 1}`;
    uploads.set(sid, md);
    return json(200, {}, { Location: `https://www.googleapis.com/upload/session/${sid}` });
  }
  m = p.match(/^\/upload\/session\/(.+)$/);
  if (m && method === 'PUT') {
    const md = uploads.get(m[1]);
    const id = newId();
    files.set(id, { id, name: md.name, mimeType: md.mimeType, parents: md.parents, content: req.postDataBuffer() });
    return json(200, { id });
  }
  if (p === '/oauth2/v3/userinfo') return json(200, { email: 'tester@example.com', name: 'Tester' });
  return json(500, { error: { message: `unhandled ${method} ${p}` } });
}

const fakeGsi = `window.google = { accounts: { oauth2: {
  initTokenClient: (c) => ({ requestAccessToken: () => setTimeout(() => c.callback({ access_token: 'fake-token', expires_in: 3600, scope: c.scope }), 10) }),
  revoke: (t, done) => done(),
} } };`;

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (msg) => msg.type() === 'error' && errors.push(`console: ${msg.text()}`));
page.on('dialog', (d) => d.accept());
await page.route('https://accounts.google.com/gsi/client', (r) =>
  r.fulfill({ status: 200, contentType: 'application/javascript', body: fakeGsi })
);
await page.route('https://www.googleapis.com/**', driveRoute);

// Fake Google Photos Picker: one photo already in the diary (same moment), one new photo, one video.
let polls = 0;
const picked = [
  { id: 'p1', createTime: new Date(2024, 8, 3, 18, 20, 0).toISOString(), type: 'PHOTO', mediaFile: { baseUrl: 'https://lh3.googleusercontent.com/p1', mimeType: 'image/jpeg', filename: 'PXL_dup.jpg' } },
  { id: 'p2', createTime: new Date(2023, 0, 1, 12, 0, 0).toISOString(), type: 'PHOTO', mediaFile: { baseUrl: 'https://lh3.googleusercontent.com/p2', mimeType: 'image/jpeg', filename: 'PXL_newyear.jpg' } },
  { id: 'p3', createTime: new Date(2023, 0, 1, 13, 0, 0).toISOString(), type: 'VIDEO', mediaFile: { baseUrl: 'https://lh3.googleusercontent.com/p3', mimeType: 'video/mp4', filename: 'PXL_clip.mp4' } },
];
const pickerHits = [];
await page.route('https://photospicker.googleapis.com/**', (route) => {
  const req = route.request();
  const url = new URL(req.url());
  const body = (status, obj) => route.fulfill({ status, headers: { ...cors, 'Content-Type': 'application/json' }, body: JSON.stringify(obj) });
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
  pickerHits.push(`${req.method()} ${url.pathname}`);
  if (url.pathname === '/v1/sessions' && req.method() === 'POST') return body(200, { id: 's1', pickerUri: 'https://photos.google.com/picker/s1', pollingConfig: { pollInterval: '0.2s', timeoutIn: '60s' } });
  if (url.pathname === '/v1/sessions/s1' && req.method() === 'GET') return body(200, { id: 's1', mediaItemsSet: ++polls >= 2 });
  if (url.pathname === '/v1/sessions/s1' && req.method() === 'DELETE') return body(200, {});
  if (url.pathname === '/v1/mediaItems') return body(200, { mediaItems: picked });
  return body(500, {});
});
await page.context().route('https://photos.google.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<p>picker</p>' }));
const previewHits = [];
await page.route('https://lh3.googleusercontent.com/**', (r) => {
  previewHits.push(r.request().url());
  return r.fulfill({ status: 200, headers: { ...cors, 'Content-Type': 'image/jpeg' }, body: fs.readFileSync(PHOTO) });
});

// Fake Gemini API for the location AI. Answers from the folder named in the request.
const geminiHits = [];
await page.route('https://generativelanguage.googleapis.com/**', (route) => {
  const req = route.request();
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
  const body = JSON.parse(req.postData());
  const parts = body.contents[0].parts;
  const text = parts.find((p) => p.text).text;
  geminiHits.push({ url: req.url(), headers: req.headers(), body, text, images: parts.filter((p) => p.inlineData).length });
  const folder = text.match(/^Folder: (.*)$/m)?.[1] ?? '';
  const answer = folder === 'Party'
    ? { place: 'Calangute, Goa, India', lat: 15.54, lng: 73.76, confidence: 0.5, reason: 'Beach shacks like north Goa.', alternatives: [{ place: 'Panjim, Goa', lat: 15.49, lng: 73.82 }] }
    : { place: `Guess for ${folder}`, lat: 15.5, lng: 73.8, confidence: 0.9, reason: 'A sign names it.', alternatives: [] };
  return route.fulfill({
    status: 200,
    headers: { ...cors, 'Content-Type': 'application/json' },
    body: JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify(answer) }] }, finishReason: 'STOP' }] }),
  });
});

// Fake OpenStreetMap reverse geocoding.
const osmHits = [];
await page.route('https://nominatim.openstreetmap.org/**', (route) => {
  osmHits.push(route.request().url());
  return route.fulfill({
    status: 200,
    headers: { ...cors, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Calangute Beach', address: { village: 'Calangute', state: 'Goa', country: 'India' } }),
  });
});

const step = async (name, fn) => {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (e) {
    console.log(`FAIL ${name}: ${e.message.split('\n')[0]}`);
    await page.screenshot({ path: `/tmp/fail-${name.replace(/\W+/g, '-')}.png` });
    throw e;
  }
};

const folderNames = () => [...files.values()].filter((f) => f.mimeType === 'application/vnd.google-apps.folder').map((f) => f.name);
const today = new Date();
const pad = (n) => String(n).padStart(2, '0');
const todayKey = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
const manifest = () => JSON.parse([...files.values()].find((f) => f.name === 'manifest.json').content.toString());

try {
  await page.goto('http://localhost:8765/');
  await step('sign-in screen shows', () => page.getByText('Sign in with Google').waitFor({ timeout: 20000 }));
  await page.screenshot({ path: '/tmp/01-signin.png' });
  await page.getByText('Sign in with Google').click();
  await step('today page after sign-in', () => page.getByPlaceholder('What happened today?').waitFor({ timeout: 20000 }));
  await step('archive folder created in Drive', async () => {
    await page.waitForTimeout(500);
    if (!folderNames().includes('Life Archive')) throw new Error(`folders: ${folderNames()}`);
  });

  await page.getByPlaceholder('Give the day a title (optional)').fill('Punting on the Cam');
  await page.getByPlaceholder('What happened today?').fill('Went punting with friends and had coffee by Kings College.');
  await page.getByPlaceholder('travel, friends, career').fill('friends, cambridge');
  await page.getByLabel('Rate 8 out of 10').click();
  await step('autosave writes entry and manifest', async () => {
    await page.getByText('Saved to Drive').waitFor({ timeout: 10000 });
    const row = manifest().rows[todayKey];
    if (!row || row.title !== 'Punting on the Cam' || row.rating !== 8 || row.tags.join() !== 'friends,cambridge') {
      throw new Error(JSON.stringify(row));
    }
    if (!folderNames().includes(todayKey) || !folderNames().includes(todayKey.slice(0, 4))) throw new Error('day folder missing');
  });

  await step('photo upload to day folder', async () => {
    const chooser = page.waitForEvent('filechooser');
    await page.getByText('Add from gallery').click();
    await (await chooser).setFiles(PHOTO);
    await page.waitForFunction(() => document.body.innerText.includes('Saved to Drive'), null, { timeout: 15000 });
    await page.waitForTimeout(2500);
    const row = manifest().rows[todayKey];
    if (row.mediaCount !== 1 || !row.coverFileId) throw new Error(JSON.stringify(row));
    const photo = files.get(row.coverFileId);
    const dayFolder = [...files.values()].find((f) => f.name === todayKey);
    if (!photo.parents.includes(dayFolder.id)) throw new Error('photo not in day folder');
  });
  await page.screenshot({ path: '/tmp/02-today.png', fullPage: true });

  await step('calendar shows recorded day', async () => {
    await page.getByText('Calendar', { exact: true }).first().click();
    await page.getByText('1 day recorded').waitFor({ timeout: 10000 });
  });
  await page.screenshot({ path: '/tmp/03-calendar.png' });

  await step('timeline lists entry', async () => {
    await page.getByText('Timeline', { exact: true }).first().click();
    await page.getByText('Punting on the Cam').first().waitFor({ timeout: 10000 });
  });

  await step('search finds entry by word, tag and fuzzy prefix', async () => {
    await page.getByText('Search', { exact: true }).first().click();
    const box = page.getByPlaceholder('Words, #tags or people');
    for (const q of ['coffee', 'cambridge', 'puntin']) {
      await box.fill(q);
      await page.getByText('Punting on the Cam').filter({ visible: true }).first().waitFor({ timeout: 5000 });
    }
    await box.fill('zzzqqq');
    await page.getByText('No days match').filter({ visible: true }).waitFor({ timeout: 5000 });
  });

  await step('past day page and on-this-day', async () => {
    const lastYear = `${today.getFullYear() - 1}-${todayKey.slice(5)}`;
    await page.goto(`http://localhost:8765/day/${lastYear}`);
    await page.getByPlaceholder('What happened today?').fill('A memory from last year.');
    await page.getByText('Saved to Drive').waitFor({ timeout: 10000 });
    await page.goto('http://localhost:8765/');
    await page.getByText('On this day', { exact: true }).waitFor({ timeout: 15000 });
    await page.getByText('A memory from last year.').waitFor({ timeout: 5000 });
  });
  await page.screenshot({ path: '/tmp/04-on-this-day.png', fullPage: true });

  await step('reload keeps data (reads Drive)', async () => {
    await page.reload();
    await page.getByPlaceholder('Give the day a title (optional)').waitFor({ timeout: 15000 });
    await page.waitForFunction(() => [...document.querySelectorAll('input')].some((i) => i.value === 'Punting on the Cam'), null, { timeout: 10000 });
  });

  await step('remove photo moves it to Drive bin', async () => {
    const row = manifest().rows[todayKey];
    await page.getByLabel(/^Photo /).first().click({ button: 'left', delay: 900 });
    await page.waitForTimeout(3500);
    const after = manifest().rows[todayKey];
    if (after.mediaCount !== 0 || !files.get(row.coverFileId).trashed) throw new Error(JSON.stringify(after));
  });

  await step('import: grant access and browse to my folder', async () => {
    await page.goto('http://localhost:8765/import');
    await page.getByText('Allow read access to my Drive').click();
    await page.getByPlaceholder('Find a folder by name').fill('Organised');
    await page.getByText('Find', { exact: true }).click();
    await page.getByText('Organised Photos', { exact: true }).filter({ visible: true }).click();
    await page.getByText('Import everything in “Organised Photos”').click();
    await page.getByText('5 photos and videos in “Organised Photos”').waitFor({ timeout: 15000 });
    await page.getByText('3 will be added to 2 days. 2 have no date yet (below).').waitFor();
  });
  await page.screenshot({ path: '/tmp/import-review.png', fullPage: true });

  await step('import: set a date for an undated folder', async () => {
    const card = page.getByText('Childhood', { exact: true }).locator('..');
    await card.getByPlaceholder('YYYY-MM-DD').fill('2005-06-01');
    await card.getByText('Use this date').click();
    await page.getByText('4 will be added to 3 days. 1 have no date yet (below).').waitFor();
  });

  const uploadsBefore = uploads.size;
  await step('import: links files to days without copying or moving', async () => {
    await page.getByText('Add to 3 days').click();
    await page.getByText(/Done: 4 photos and videos linked across 3 days/).waitFor({ timeout: 20000 });
    const rows = manifest().rows;
    const lunchRow = rows['2024-09-16'];
    if (!lunchRow || lunchRow.mediaCount !== 2 || lunchRow.title !== 'ECell Team Lunch') throw new Error(JSON.stringify(lunchRow));
    if (rows['2024-09-03']?.mediaCount !== 1 || rows['2024-09-03'].title !== 'Fun') throw new Error(JSON.stringify(rows['2024-09-03']));
    if (rows['2005-06-01']?.title !== 'Childhood') throw new Error(JSON.stringify(rows['2005-06-01']));
    if (uploads.size !== uploadsBefore) throw new Error('media was uploaded (copied)');
    const original = files.get(lunchPhoto);
    if (original.parents[0] !== lunch || original.trashed) throw new Error('original moved or trashed');
  });

  await step('import: running again adds nothing new', async () => {
    await page.getByText('Import another folder').click();
    await page.getByPlaceholder('Find a folder by name').fill('organised photos');
    await page.getByText('Find', { exact: true }).click();
    await page.getByText('Organised Photos', { exact: true }).filter({ visible: true }).click();
    await page.getByText('Import everything in “Organised Photos”').click();
    await page.getByText('Add to 3 days').click();
    await page.getByText(/Done: 0 photos and videos linked/).waitFor({ timeout: 20000 });
  });

  await step('import: imported day shows linked photos; removing one keeps the original', async () => {
    await page.goto('http://localhost:8765/day/2024-09-16');
    await page.getByLabel('Photo IMG-20240916-WA0008.jpg').filter({ visible: true }).click({ delay: 900 });
    await page.waitForTimeout(3500);
    if (manifest().rows['2024-09-16'].mediaCount !== 1) throw new Error('not removed from day');
    if (files.get(lunchPhoto).trashed) throw new Error('original was trashed');
  });

  await step('photos: pick in Google Photos, skip duplicates, save previews to the right days', async () => {
    await page.goto('http://localhost:8765/import-photos');
    await page.getByText('Allow photo picking').click();
    await page.getByText('Choose photos in Google Photos').click();
    await page.getByText('2 new photos across 1 day').waitFor({ timeout: 15000 });
    await page.getByText('1 already in your diary will be skipped.').waitFor();
    const before = uploads.size;
    await page.getByText('Add them').click();
    await page.getByText('Done: 2 photos added to 1 day.').waitFor({ timeout: 20000 });
    const row = manifest().rows['2023-01-01'];
    if (!row || row.mediaCount !== 2) throw new Error(JSON.stringify(row));
    if (uploads.size !== before + 2) throw new Error('expected 2 preview uploads');
    if (!previewHits.some((u) => u.endsWith('p3=w2048-h2048-no'))) throw new Error('video preview url: ' + previewHits);
    const entry = JSON.parse(files.get(row.entryFileId).content.toString());
    if (!entry.media[1].caption?.includes('Video preview')) throw new Error(JSON.stringify(entry.media));
    if (!pickerHits.includes('DELETE /v1/sessions/s1')) throw new Error('session not deleted');
  });

  const entryOn = (date) => JSON.parse(files.get(manifest().rows[date].entryFileId).content.toString());

  await step('places: import a trip folder, keeping camera GPS', async () => {
    const trips = seedFolder('Trips', 'computer-mac-root');
    const goa = seedFolder('Goa', trips);
    const cam = seedPhoto('DSC_0200.jpg', goa, '2024:09:20 10:00:00');
    files.get(cam).imageMediaMetadata.location = { latitude: 15.5, longitude: 73.8 };
    seedPhoto('IMG-20240920-WA0001.jpg', goa);
    seedPhoto('IMG-20240921-WA0002.jpg', seedFolder('Beach Day', trips));
    seedPhoto('IMG-20240922-WA0003.jpg', seedFolder('Party', trips));
    await page.goto('http://localhost:8765/import');
    await page.getByPlaceholder('Find a folder by name').fill('Trips');
    await page.getByText('Find', { exact: true }).click();
    await page.getByText('Trips', { exact: true }).filter({ visible: true }).click();
    await page.getByText('Import everything in “Trips”').click();
    await page.getByText('Add to 3 days').click();
    await page.getByText(/Done: 4 photos and videos linked across 3 days/).waitFor({ timeout: 20000 });
    const media = entryOn('2024-09-20').media;
    const camItem = media.find((m) => m.name === 'DSC_0200.jpg');
    if (camItem?.location?.source !== 'camera' || camItem.location.lat !== 15.5) throw new Error(JSON.stringify(media));
  });

  await step('places: copy and name GPS, ask Gemini about the rest', async () => {
    await page.goto('http://localhost:8765/places');
    await page.getByText(/1 of \d+ photos have a place/).waitFor({ timeout: 20000 });
    await page.getByPlaceholder('AIza…').fill('test-gemini-key');
    await page.getByPlaceholder(/2019–2023/).fill('2024: Goa, India');
    await page.getByText('Save', { exact: true }).click();
    await page.getByText('Find places', { exact: true }).click();
    await page.getByText(/^Done\. 1 photo filled from camera GPS, 2 named/).waitFor({ timeout: 120000 });
    const goa = entryOn('2024-09-20');
    const wa = goa.media.find((m) => m.name === 'IMG-20240920-WA0001.jpg');
    if (wa?.location?.source !== 'nearby' || wa.location.name !== 'Calangute Beach, Calangute, India') throw new Error(JSON.stringify(wa));
    if (goa.places[0]?.name !== 'Calangute Beach, Calangute, India') throw new Error(JSON.stringify(goa.places));
    if (osmHits.length !== 1) throw new Error(`OpenStreetMap lookups: ${osmHits.length}`);
    const beach = entryOn('2024-09-21');
    if (beach.media[0].location?.source !== 'ai' || beach.media[0].location.needsReview) throw new Error(JSON.stringify(beach.media));
    if (beach.places[0]?.name !== 'Guess for Beach Day') throw new Error(JSON.stringify(beach.places));
    if (!manifest().rows['2024-09-21'].text.includes('Guess for Beach Day')) throw new Error('place not searchable');
    if (geminiHits.length < 4) throw new Error(`only ${geminiHits.length} Gemini calls`);
    for (const h of geminiHits) {
      if (h.headers['x-goog-api-key'] !== 'test-gemini-key') throw new Error('key header');
      if (!h.url.includes('/models/gemini-3.8-flash:generateContent')) throw new Error(h.url);
      if (h.body.generationConfig?.responseMimeType !== 'application/json' || !h.body.generationConfig.responseJsonSchema) throw new Error('no schema');
      if (!h.text.includes('2024: Goa, India')) throw new Error('homes missing');
    }
    const beachHit = geminiHits.find((h) => h.text.includes('Folder: Beach Day'));
    if (!beachHit || beachHit.images !== 1) throw new Error(`beach images ${beachHit?.images}`);
    if (!beachHit.text.includes('2024-09-20: Calangute Beach, Calangute, India (camera GPS)')) throw new Error(beachHit.text);
  });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: '/tmp/places-review.png', fullPage: true });

  await step('places: check an uncertain guess with one tap', async () => {
    await page.getByText('Check these (1)').waitFor();
    await page.getByText('Calangute, Goa, India').waitFor();
    await page.getByText('Panjim, Goa', { exact: true }).click();
    await page.getByText('Check these (1)').waitFor({ state: 'detached', timeout: 15000 });
    const party = entryOn('2024-09-22');
    if (party.media[0].location?.source !== 'you' || party.media[0].location.name !== 'Panjim, Goa') throw new Error(JSON.stringify(party.media));
    if (party.places[0]?.name !== 'Panjim, Goa') throw new Error(JSON.stringify(party.places));
  });

  await step('places: day page shows the place; a second run asks nothing', async () => {
    await page.goto('http://localhost:8765/day/2024-09-21');
    await page.getByText('📍 Guess for Beach Day').waitFor({ timeout: 15000 });
    const calls = geminiHits.length;
    await page.goto('http://localhost:8765/places');
    await page.getByText('Every photo has a place or a guess.').waitFor({ timeout: 20000 });
    if (geminiHits.length !== calls) throw new Error('asked Gemini again');
  });

  const real = errors.filter((e) => !/favicon|Download the React DevTools/.test(e));
  console.log(real.length ? `CONSOLE ERRORS:\n${real.join('\n')}` : 'No console errors');
} finally {
  await browser.close();
  server.close();
}
