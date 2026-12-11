// Two surfaces with different keys must never share an image file: a report would show one
// surface's page under the other's name. These cases pin the file-name rule of every report image.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cropStem } from '../dist/report/png.js';

const page = (surface, state = 'rest') => cropStem(surface, state === 'rest' ? 'page' : `page-${state}`);

test('keys that differ only in non-ASCII letters get different files', () => {
  assert.notEqual(page('ボタン--default@1280'), page('カード--default@1280'));
  assert.notEqual(page('größe-кнопка--default@1280'), page('grüße-кнопка--default@1280'));
  // U+3000 and U+00A0, which Storybook keeps in ids, against the ASCII hyphen.
  assert.notEqual(page('a　b--c@1280'), page('a-b--c@1280'));
  assert.notEqual(page('a b--c@1280'), page('a-b--c@1280'));
});

test('a key with _ and the same key with - get different files', () => {
  assert.notEqual(page('card_title@1280'), page('card-title@1280'));
});

test('capitals and lower case get names that differ on a case-insensitive file system too', () => {
  assert.notEqual(page('Hero@1280').toLowerCase(), page('hero@1280').toLowerCase());
});

test("a pseudo-state page never takes another surface's page name", () => {
  const names = [
    page('nav@1280', 'hover'),
    page('nav@1280'),
    page('nav-hover@1280'),
    page('nav-page-hover@1280'),
    page('nav_page_hover@1280'),
    page('nav@1280 page', 'hover'),
  ];
  assert.equal(new Set(names.map((name) => name.toLowerCase())).size, names.length, names.join('\n'));
});

test('an ordinary ASCII key keeps its present file name, byte for byte', () => {
  assert.equal(cropStem('hero@1280', '3'), 'crops/hero-1280-3');
  assert.equal(page('example-button--primary@1280'), 'crops/example-button--primary-1280-page');
  assert.equal(page('home@768', 'focus-visible'), 'crops/home-768-page-focus-visible');
  assert.equal(cropStem('pricing-html@360', '2-new-3'), 'crops/pricing-html-360-2-new-3');
});

test('a key that would lose characters gets a mark from the whole key, the same on every run', () => {
  assert.equal(page('ボタン--default@1280'), 'crops/-----default-1280-h86c345eea9-page');
  assert.equal(page('Hero@1280'), 'crops/Hero-1280-hd5143dfa6f-page');
  assert.equal(page('ボタン--default@1280'), page('ボタン--default@1280'));
  // Every name stays inside what the comment, release storage and report.html accept.
  for (const name of [page('ボタン--default@1280'), page('🎨-foundations-café--default@1280', 'hover')])
    assert.match(name.slice('crops/'.length), /^[A-Za-z0-9._-]+$/);
});
