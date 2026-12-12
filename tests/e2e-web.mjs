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

function listFiles(q) {
  const name = q.match(/name = '((?:[^'\\]|\\.)*)'/)?.[1];
  const parent = q.match(/'([^']+)' in parents/)?.[1];
  const folder = q.includes("mimeType = 'application/vnd.google-apps.folder'");
  return [...files.values()].filter(
    (f) =>
      !f.trashed &&
      (!name || f.name === name) &&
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
    return json(200, { files: listFiles(url.searchParams.get('q')).map((f) => ({ id: f.id })) });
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
  initTokenClient: (c) => ({ requestAccessToken: () => setTimeout(() => c.callback({ access_token: 'fake-token', expires_in: 3600 }), 10) }),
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

  const real = errors.filter((e) => !/favicon|Download the React DevTools/.test(e));
  console.log(real.length ? `CONSOLE ERRORS:\n${real.join('\n')}` : 'No console errors');
} finally {
  await browser.close();
  server.close();
}
