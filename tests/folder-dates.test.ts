// Run with: node --test tests/folder-dates.test.ts   (Node 22.18 or newer)
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  dateFromFileName,
  parseFolderPath,
  resolveDay,
} from '../src/lib/import/folder-dates.ts';

test('reads year, month and day folders like "2024 / 9 - Sept / 16th - ECell Team Lunch"', () => {
  assert.deepEqual(parseFolderPath(['2024', '9 - Sept', '16th - ECell Team Lunch']), {
    year: 2024,
    month: 9,
    day: 16,
    events: ['ECell Team Lunch'],
  });
  assert.deepEqual(parseFolderPath(['2025', '2- Feb', '27th - Tie Event Leela Hotel']), {
    year: 2025,
    month: 2,
    day: 27,
    events: ['Tie Event Leela Hotel'],
  });
});

test('month-level and category folders become events', () => {
  assert.deepEqual(parseFolderPath(['2024', '9 - Sept', 'Mid - SIH']), {
    year: 2024,
    month: 9,
    day: undefined,
    events: ['Mid - SIH'],
  });
  assert.deepEqual(parseFolderPath(['Childhood']), { events: ['Childhood'] });
  assert.deepEqual(parseFolderPath(['2023', 'December', '1st']).day, 1);
});

test('finds dates in common file names', () => {
  assert.equal(dateFromFileName('IMG-20240916-WA0008.jpg'), '2024-09-16');
  assert.equal(dateFromFileName('PXL_20230812_142233123.jpg'), '2023-08-12');
  assert.equal(dateFromFileName('Screenshot 2025-01-03 at 10.15.22.png'), '2025-01-03');
  assert.equal(dateFromFileName('IMG_0412.JPG'), null);
  assert.equal(dateFromFileName('VID-20241399-WA0001.mp4'), null);
});

test('a dated day folder wins, except late-night photos from the next day', () => {
  const folder = parseFolderPath(['2024', '9 - Sept', '16th - ECell Team Lunch']);
  assert.deepEqual(resolveDay(folder, { name: 'IMG-20240920-WA0001.jpg' }), {
    day: '2024-09-16',
    source: 'folder',
  });
  assert.deepEqual(resolveDay(folder, { name: 'a.jpg', cameraTime: '2024:09:17 00:40:00' }), {
    day: '2024-09-17',
    source: 'camera',
  });
});

test('month folders use camera or file-name dates inside that month, else the tray', () => {
  const folder = parseFolderPath(['2024', '9 - Sept', 'Fun']);
  assert.deepEqual(resolveDay(folder, { name: 'x.jpg', cameraTime: '2024:09:03 12:00:00' }), {
    day: '2024-09-03',
    source: 'camera',
  });
  assert.deepEqual(resolveDay(folder, { name: 'IMG-20240911-WA0002.jpg' }), {
    day: '2024-09-11',
    source: 'filename',
  });
  const tray = resolveDay(folder, { name: 'IMG_1.jpg' });
  assert.equal(tray.day, null);
});

test('undated category folders use the camera date', () => {
  const folder = parseFolderPath(['Myself']);
  assert.deepEqual(resolveDay(folder, { name: 'a.jpg', cameraTime: '2019:05:01 09:00:00' }), {
    day: '2019-05-01',
    source: 'camera',
  });
  assert.equal(resolveDay(folder, { name: 'scan.png' }).day, null);
});
