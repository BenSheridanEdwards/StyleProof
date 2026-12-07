import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { generateStyleMapReport } from '../dist/report.js';
import { makeMap, memoryReportFixture, solidPng } from './helpers.mjs';

// #1455: a grouped crop is cut to 1,600px around its context box. When that cut leaves a changed
// member out on one side, the pair must still hold every member on both sides if they fit one crop.
const WIDTH = 320;
const HEIGHT = 2400;
const divider = (index, parent = 'body') => `${parent} > hr:nth-child(${index + 1})`;

/**
 * A two-divider page: each divider is 4px tall and changes colour; `firsts` puts the first divider
 * on each side, the second stays at y=1696. `card` wraps the second divider in an enclosing box,
 * which widens the crop's context frame below it. `overlay` lays another changed element over both.
 */
function dividerReport(t, firsts, { card, second = 1696, overlay = false } = {}) {
  const sides = firsts.map((first, side) => {
    const red = side ? 150 : 30;
    const rects = [first, second].map((y) => [0, y, WIDTH, 4]);
    const parent = card ? 'body > section:nth-child(2)' : 'body';
    const map = makeMap({
      elements: {
        ...(card ? { [parent]: { tag: 'section', rect: card } } : {}),
        // A separately changed, unpainted strip over the right edge of both dividers.
        ...(overlay
          ? {
              'body > aside:nth-child(9)': {
                tag: 'aside',
                rect: [300, 90, 20, 1620],
                style: { 'background-color': `rgba(0, 0, ${red}, 0)` },
              },
            }
          : {}),
        [divider(0)]: { tag: 'hr', rect: rects[0], style: { 'border-top-color': `rgb(${red}, 0, 0)` } },
        [divider(card ? 0 : 1, parent)]: {
          tag: 'hr',
          rect: rects[1],
          style: { 'border-top-color': `rgb(${red}, 0, 0)` },
        },
      },
    });
    const png = PNG.sync.read(solidPng(WIDTH, HEIGHT));
    // Each divider carries its index in the green channel, so a crop's pixels say which one it shows.
    for (const [index, [, y]] of rects.entries()) {
      for (let row = y; row < y + 4; row++) {
        for (let x = 0; x < WIDTH; x++) png.data.set([red, index, 0, 255], (row * WIDTH + x) * 4);
      }
    }
    return { map, png, red };
  });
  const fixture = memoryReportFixture(
    t,
    'page@320',
    sides.map((s) => s.map),
    sides.map((s) => PNG.sync.write(s.png)),
  );
  const result = generateStyleMapReport({ ...fixture, layout: 'visual-first' });
  const { regions } = JSON.parse(fs.readFileSync(result.reportJsonPath, 'utf8')).surfaces[0];
  const group = regions.find((region) => region.paths.length === 2);
  const crop = (side) => PNG.sync.read(fs.readFileSync(path.join(fixture.outDir, group.images[side])));
  const dividerPixels = (side, red, index) => {
    const { data } = crop(side);
    return data.filter((value, at) => at % 4 === 0 && value === red && data[at + 1] === index).length;
  };
  return {
    sides,
    crop,
    size: group.size,
    markdown: fs.readFileSync(result.reportMdPath, 'utf8'),
    // Pixels of [first, second] divider in [Before, After].
    pixels: ['before', 'after'].map((side, at) => [0, 1].map((index) => dividerPixels(side, sides[at].red, index))),
  };
}

const wholeDivider = WIDTH * 4;

test('a group cut out of the Before crop is moved so both crops show every divider (#1455)', (t) => {
  // The first divider moves from y=100 to y=112: main's crop starts at y=106 and cut it from Before.
  const report = dividerReport(t, [100, 112]);
  assert.deepEqual(report.pixels, [
    [wholeDivider, wholeDivider],
    [wholeDivider, wholeDivider],
  ]);
  assert.deepEqual(report.size, { w: WIDTH, h: 1600 });
  assert.doesNotMatch(report.markdown, /Showing one changed/);
});

test('a group cut out of the After crop by context below it is moved so both crops show every divider', (t) => {
  // The second divider sits in a section to y=1720, so the context runs to y=1732 and main's crop
  // starts at y=110: the first divider at y=100 on head is cut from After, base's at y=112 is kept.
  const report = dividerReport(t, [112, 100], { card: [0, 1600, WIDTH, 120] });
  assert.deepEqual(report.pixels, [
    [wholeDivider, wholeDivider],
    [wholeDivider, wholeDivider],
  ]);
  assert.doesNotMatch(report.markdown, /Showing one changed/);
});

test('a group whose members another change overlaps still shows the moved divider in Before', (t) => {
  // Every member is overlapped, so no member can be framed alone, and main fell back to its own
  // crop, which starts at y=106 and holds no pixel of the first divider in Before.
  const report = dividerReport(t, [100, 112], { overlay: true });
  assert.deepEqual(report.pixels, [
    [wholeDivider, wholeDivider],
    [wholeDivider, wholeDivider],
  ]);
});

test('a group that fits with its context keeps main crop, pixel for pixel', (t) => {
  // Both dividers sit in a 320 × 420 section from y=50: its 12px-padded box is 344 × 444 from
  // (-12, 38), so main cuts 320 × 444 from (0, 38) on both sides, and holds both dividers.
  const report = dividerReport(t, [100, 112], { card: [0, 50, WIDTH, 420], second: 400 });
  assert.deepEqual(report.size, { w: WIDTH, h: 444 });
  for (const [at, side] of ['before', 'after'].entries()) {
    const [crop, source] = [report.crop(side), report.sides[at].png];
    const rows = source.data.subarray(38 * WIDTH * 4, (38 + 444) * WIDTH * 4);
    assert.ok(crop.data.equals(rows), `${side} crop is rows 38 to 482 of its screenshot`);
  }
  assert.deepEqual(report.pixels, [
    [wholeDivider, wholeDivider],
    [wholeDivider, wholeDivider],
  ]);
});
