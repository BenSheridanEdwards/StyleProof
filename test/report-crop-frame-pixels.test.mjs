import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { generateStyleMapReport } from '../dist/report.js';
import { makeMap, memoryReportFixture, solidPng } from './helpers.mjs';

// A group of identically changed cards too tall for one crop frames one changed card (#1440).
// #1466: a change painted only outside each card's border box (outline, box-shadow) must count.
// #1470: a card partly covered by another change must count by its own pixels outside that change.
const WIDTH = 320;
const HEIGHT = 5200;
const CARDS = [
  [24, 80, 100, 40],
  [24, 3010, 100, 40],
];
const card = (index) => `body > article:nth-child(${index + 1})`;
const badge = (index) => `${card(index)} > span:nth-child(1)`;
/** A 12 × 12 badge over a card's top-right corner, or over the whole first card (`covered-first`). */
const badgeBox = ([x, y, w, h], paint, index) =>
  paint === 'covered-first' && index === 0 ? [x, y, w, h] : [x + w - 12, y, 12, 12];

function fill(png, [x, y, w, h], rgb, inside) {
  for (let row = y; row < y + h; row++) {
    for (let col = x; col < x + w; col++) {
      if (!inside?.(col, row)) png.data.set([...rgb, 255], (row * WIDTH + col) * 4);
    }
  }
}

/** A box grown by `by` on every side. */
const grow = ([x, y, w, h], by) => [x - by, y - by, w + 2 * by, h + 2 * by];
const within =
  ([x, y, w, h]) =>
  (col, row) =>
    col >= x && col < x + w && row >= y && row < y + h;

/**
 * Render the visual-first report for a tall group of two cards. `paint` names what changes: an
 * `outline` (4px wide, 2px out), a `box-shadow` (6px spread), or the card `fill` under a changing
 * `badge` (`covered-first`: the first card's badge covers all of it), or the card `fill` with an
 * unchanged shadow cast 2000px below it (`far-shadow`), or only the colour of that far shadow
 * (`far-shadow-colour`). Each card carries its index in the green
 * channel, so a crop's pixels say which it shows.
 */
/** Each case's card style on the side painted `red`. */
const STYLES = {
  fill: (red) => ({ 'background-color': `rgb(${red}, 0, 0)` }),
  outline: (red) => ({
    'outline-style': 'solid',
    'outline-width': '4px',
    'outline-offset': '2px',
    'outline-color': `rgb(${red}, 0, 0)`,
  }),
  'box-shadow': (red) => ({ 'box-shadow': `rgb(${red}, 0, 0) 0px 0px 0px 6px` }),
  'far-shadow': (red) => ({
    'background-color': `rgb(${red}, 0, 0)`,
    'box-shadow': 'rgb(0, 0, 0) 0px 2000px 0px 0px',
  }),
  'far-shadow-colour': (red) => ({ 'box-shadow': `rgb(${red}, 0, 0) 0px 2000px 0px 0px` }),
};

function cardReport(t, paint) {
  const sides = [30, 150].map((red) => {
    const elements = {};
    const png = PNG.sync.read(solidPng(WIDTH, HEIGHT));
    for (const [index, box] of CARDS.entries()) {
      const style = (STYLES[paint] ?? STYLES.fill)(red);
      elements[card(index)] = { tag: 'article', cls: 'card', rect: box, style };
      if (paint === 'outline') fill(png, grow(box, 6), [red, index, 0], within(grow(box, 2)));
      if (paint === 'box-shadow') fill(png, grow(box, 6), [red, index, 0], within(box));
      if (paint === 'far-shadow-colour') fill(png, [box[0], box[1] + 2000, box[2], box[3]], [red, index, 0]);
      // The card's own body: unchanged when only its outline or shadow changes, changed otherwise.
      fill(png, box, 'background-color' in style ? [red, index, 0] : [60, 60, 60]);
      if (['badge', 'covered-first'].includes(paint)) {
        elements[badge(index)] = {
          tag: 'span',
          cls: 'badge',
          rect: badgeBox(box, paint, index),
          style: { 'background-color': `rgb(0, 0, ${red})` },
        };
        fill(png, badgeBox(box, paint, index), [0, 0, red]);
      }
    }
    return { map: makeMap({ elements }), png, red };
  });
  const fixture = memoryReportFixture(
    t,
    'cards@320',
    sides.map((side) => side.map),
    sides.map((side) => PNG.sync.write(side.png)),
  );
  const result = generateStyleMapReport({ ...fixture, layout: 'visual-first' });
  const { regions } = JSON.parse(fs.readFileSync(result.reportJsonPath, 'utf8')).surfaces[0];
  const group = regions.find((region) => region.paths.includes(card(0)));
  // Pixels of card `index` in each side's crop, in that side's changing colour.
  const pixels = (index) =>
    ['before', 'after'].map((side, at) => {
      const { data } = PNG.sync.read(fs.readFileSync(path.join(fixture.outDir, group.images[side])));
      return data.filter(
        (value, i) => i % 4 === 0 && value === sides[at].red && data[i + 1] === index && data[i + 2] === 0,
      ).length;
    });
  return { pixels, paths: group.paths, markdown: fs.readFileSync(result.reportMdPath, 'utf8') };
}

// The 4px outline 2px outside a 100 × 40 card: 112 × 52 less 104 × 44.
const OUTLINE_RING = 112 * 52 - 104 * 44;
// The 6px shadow spread around a 100 × 40 card: 112 × 52 less 100 × 40.
const SHADOW_RING = 112 * 52 - 100 * 40;

test('a tall group whose only change is the outline colour shows an outline on both sides (#1466)', (t) => {
  const report = cardReport(t, 'outline');
  assert.deepEqual(report.paths, [card(0), card(1)]);
  assert.deepEqual(report.pixels(0), [OUTLINE_RING, OUTLINE_RING]);
  assert.match(report.markdown, /Showing one changed card/);
});

test('a tall group whose only change is the box-shadow colour shows the shadow on both sides (#1466)', (t) => {
  const report = cardReport(t, 'box-shadow');
  assert.deepEqual(report.paths, [card(0), card(1)]);
  assert.deepEqual(report.pixels(0), [SHADOW_RING, SHADOW_RING]);
  assert.match(report.markdown, /Showing one changed card/);
});

test('a tall group of cards each under a changed badge frames a card by its own pixels (#1470)', (t) => {
  const report = cardReport(t, 'badge');
  assert.deepEqual(report.paths, [card(0), card(1)]);
  // The whole first card, less the 12 × 12 badge over its corner.
  assert.deepEqual(report.pixels(0), [100 * 40 - 144, 100 * 40 - 144]);
  assert.match(report.markdown, /Showing one changed card/);
});

test('a card whose unchanged shadow reaches past one crop is still framed by its own box', (t) => {
  // The shadow cast 2000px down makes what the card paints taller than one crop. The crop frames the
  // card itself, as before #1466, rather than cutting it and falling back to the group frame.
  const report = cardReport(t, 'far-shadow');
  assert.deepEqual(report.pixels(0), [100 * 40, 100 * 40]);
  assert.match(report.markdown, /Showing one changed card/);
});

test('a card a changed element covers completely cannot be the one framed, even when every card is covered', (t) => {
  // Every card is covered, the first one wholly: its changed pixels are all the cover's, so the pair
  // frames the second card by its pixels outside its corner badge.
  const report = cardReport(t, 'covered-first');
  assert.deepEqual(report.pixels(0), [0, 0]);
  assert.deepEqual(report.pixels(1), [100 * 40 - 144, 100 * 40 - 144]);
  assert.match(report.markdown, /Showing one changed card/);
});

test('a card whose only change is a shadow cast far outside its crop is not claimed as shown', (t) => {
  // The changed shadow lies 2000px below each card, outside any crop that holds the card, so no
  // crop as written shows a card's change: the pair keeps the group frame and claims no card.
  const report = cardReport(t, 'far-shadow-colour');
  assert.doesNotMatch(report.markdown, /Showing one changed/);
});
