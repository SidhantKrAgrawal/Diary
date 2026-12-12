// Run with: node --test tests/places.test.ts   (Node 22.18 or newer)
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  answerGroup,
  applyGuess,
  fillFromNearby,
  groupKey,
  groupsOf,
  knownPlacesNear,
  placeStats,
  reviewQueue,
  applyNames,
  cellKey,
  samplePhotos,
  suggestFromNearby,
  syncDayPlaces,
  unnamedGpsCells,
} from '../src/lib/places/groups.ts';
import type { Entry, MediaItem } from '../src/lib/types.ts';

const photo = (id: string, extra: Partial<MediaItem> = {}): MediaItem => ({
  id,
  driveFileId: id,
  kind: 'photo',
  mimeType: 'image/jpeg',
  name: `${id}.jpg`,
  addedAt: '2024-09-16T00:00:00Z',
  source: 'drive-import',
  ...extra,
});

const entry = (date: string, media: MediaItem[]): Entry => ({
  schemaVersion: 1,
  date,
  title: '',
  body: '',
  prompts: {},
  rating: null,
  tags: [],
  people: [],
  places: [],
  media,
  extras: {},
  createdAt: '',
  updatedAt: '',
});

const GPS = { name: '', lat: 20.35, lng: 85.82, source: 'camera' as const, confidence: 1 };
const FOLDER = '2024/9 - Sept/16th - Team Lunch';

test('photos without GPS borrow it from the nearest camera photo in the same folder', () => {
  const e = entry('2024-09-16', [
    photo('cam', { folderPath: FOLDER, takenAt: '2024-09-16T13:00:00Z', location: GPS }),
    photo('wa', { folderPath: FOLDER, takenAt: '2024-09-16T13:20:00Z' }),
    photo('other', { folderPath: '2024/9 - Sept/Trip', takenAt: '2024-09-16T22:00:00Z' }),
  ]);
  const { entry: out, filled } = fillFromNearby(e);
  assert.equal(filled, 1);
  assert.equal(out.media[1].location?.source, 'nearby');
  assert.equal(out.media[1].location?.lat, 20.35);
  assert.match(out.media[1].location?.note ?? '', /20 min apart/);
  // A different folder nine hours later is too far away to borrow from.
  assert.equal(out.media[2].location, undefined);
});

test('a confident guess is used directly, a doubtful one waits for review', () => {
  const e = entry('2024-09-16', [photo('a', { folderPath: FOLDER }), photo('b', { folderPath: FOLDER })]);
  const key = groupKey(e.date, FOLDER);
  const sure = applyGuess(e, key, {
    name: 'KIIT University, Bhubaneswar',
    lat: 20.35,
    lng: 85.82,
    confidence: 0.9,
    reason: 'Campus sign visible.',
    alternatives: [],
  });
  assert.equal(sure.media[0].location?.needsReview, false);
  assert.equal(reviewQueue([sure]).length, 0);

  const unsure = applyGuess(e, key, {
    name: 'Bhubaneswar',
    lat: null,
    lng: null,
    confidence: 0.5,
    reason: 'Nearby days were there.',
    alternatives: [{ name: 'Puri', lat: 19.8, lng: 85.8 }],
  });
  const queue = reviewQueue([unsure]);
  assert.equal(queue.length, 1);
  assert.equal(queue[0].items.length, 2);
  assert.equal(unsure.media[0].location?.lat, undefined);
  assert.deepEqual(unsure.media[0].location?.alternatives, [{ name: 'Puri', lat: 19.8, lng: 85.8 }]);
});

test('your answer replaces the guess, keeps camera GPS and updates the day places', () => {
  const e = entry('2024-09-16', [
    photo('cam', { folderPath: FOLDER, location: { ...GPS, name: 'Campus' } }),
    photo('a', { folderPath: FOLDER, location: { name: 'Puri', source: 'ai', confidence: 0.4, needsReview: true } }),
  ]);
  e.places = [{ name: 'Home', source: undefined }, { name: 'Old guess', source: 'ai' }];
  const out = syncDayPlaces(answerGroup(e, groupKey(e.date, FOLDER), { name: 'Bhubaneswar' }));
  assert.equal(out.media[0].location?.source, 'camera');
  assert.deepEqual(
    { name: out.media[1].location?.name, source: out.media[1].location?.source },
    { name: 'Bhubaneswar', source: 'you' }
  );
  assert.deepEqual(
    out.places.map((p) => p.name),
    ['Home', 'Campus', 'Bhubaneswar']
  );
  assert.equal(reviewQueue([out]).length, 0);

  const dunno = answerGroup(e, groupKey(e.date, FOLDER), null);
  assert.deepEqual(placeStats([dunno]), { photos: 2, located: 1, missing: 0, review: 0 });
});

test('context lists sure places from nearby days only', () => {
  const near = entry('2024-09-15', [photo('x', { location: { ...GPS, name: 'Campus' } })]);
  const far = entry('2024-08-01', [photo('y', { location: { ...GPS, name: 'Delhi' } })]);
  const doubt = entry('2024-09-17', [
    photo('z', { location: { name: 'Puri', source: 'ai', confidence: 0.5, needsReview: true } }),
  ]);
  assert.deepEqual(knownPlacesNear([near, far, doubt], '2024-09-16'), ['2024-09-15: Campus (camera GPS)']);
});

test('samples photos spread across a big group', () => {
  const items = Array.from({ length: 20 }, (_, i) => photo(`p${i}`, { folderPath: FOLDER }));
  const [group] = groupsOf(entry('2024-09-16', items));
  assert.deepEqual(
    samplePhotos(group).map((m) => m.id),
    ['p0', 'p5', 'p10', 'p15']
  );
});

test('GPS spots are looked up once per ~100 m cell and named on every photo there', () => {
  const a = entry('2024-09-20', [
    photo('a', { location: { ...GPS } }),
    photo('b', { location: { ...GPS, lat: 20.3501, source: 'nearby', confidence: 0.9 } }),
    photo('c', { location: { ...GPS, name: 'Already named' } }),
  ]);
  const cells = unnamedGpsCells([a]);
  assert.deepEqual([...cells.keys()], ['20.350,85.820']);
  const { entry: out, named } = applyNames(a, new Map([[cellKey(20.35, 85.82), 'KIIT University, Bhubaneswar, India']]));
  assert.equal(named, 2);
  assert.deepEqual(
    out.media.map((m) => m.location?.name),
    ['KIIT University, Bhubaneswar, India', 'KIIT University, Bhubaneswar, India', 'Already named']
  );
});

test('without AI, an event is offered the nearest named place to confirm', () => {
  const sameDay = entry('2024-09-16', [photo('x', { location: { ...GPS, name: 'Campus' } })]);
  const before = entry('2024-09-14', [photo('y', { location: { ...GPS, name: 'Puri Beach' } })]);
  const guess = suggestFromNearby([before, sameDay], '2024-09-16');
  assert.equal(guess.name, 'Campus');
  assert.equal(guess.reason, 'You were here on the same day.');
  assert.deepEqual(guess.alternatives.map((a) => a.name), ['Puri Beach']);

  const e = entry('2024-09-16', [photo('z', { folderPath: 'Party' })]);
  const out = applyGuess(e, groupKey(e.date, 'Party'), guess, 'nearby-day');
  assert.equal(out.media[0].location?.needsReview, true);
  assert.equal(suggestFromNearby([], '2024-09-16').name, '');
});
