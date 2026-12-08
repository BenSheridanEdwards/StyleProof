import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { generateStyleMapReport } from '../dist/report.js';
import { halvingFactor, pairShowsMember, projectSpan } from '../dist/report/change-sections.js';
import { makeMap, memoryReportFixture, solidPng } from './helpers.mjs';

// #1455: a grouped crop is cut to 1,600px around its context box. When that cut leaves a changed
// member out on one side, the pair must still hold every member on both sides if they fit one crop.
const WIDTH = 320;
const HEIGHT = 2400;
const divider = (index, parent = 'body') => `${parent} > hr:nth-child(${index + 1})`;
const LATER = 'body > p:nth-child(9)';
// A checkerboard divider's two colours; the odd green marks them apart from the noise, whose green is even.
const CHECKER = [
  [200, 77, 0, 255],
  [0, 77, 200, 255],
];

/** The same seeded noise on both sides: unchanged context too varied to compress well. */
function noisePng(height) {
  const png = new PNG({ width: WIDTH, height });
  let seed = 1455;
  for (let at = 0; at < png.data.length; at += 4) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    png.data.set([seed % 256, (seed >> 8) & 254, (seed >> 16) % 256, 255], at);
  }
  return png;
}

/**
 * A two-divider page: each divider is 4px tall and changes colour; `firsts` puts the first divider
 * on each side, the second stays at y=1696. `card` wraps the second divider in an enclosing box,
 * which widens the crop's context frame below it. `overlay` lays another changed element over both.
 * `heights` sets each side's screenshot height. With `hover`, the dividers are hidden at rest and
 * change colour only on hover, where the hover capture's map and screenshot show them. `second` may
 * give each side's y, and `maxCropBytes` sets the crop budget. With `checker`, each divider is a
 * one-pixel checkerboard whose phase flips between the sides, on unchanged high-entropy noise. `later`
 * adds a separately changed paragraph at y=2,200, whose section comes after the dividers'.
 */
function dividerReport(
  t,
  firsts,
  { card, second = 1696, overlay = false, heights = [HEIGHT, HEIGHT], hover, maxCropBytes, checker, later } = {},
) {
  const sides = firsts.map((first, side) => {
    const red = side ? 150 : 30;
    const rects = [first, Array.isArray(second) ? second[side] : second].map((y) => [0, y, WIDTH, 4]);
    const parent = card ? 'body > section:nth-child(2)' : 'body';
    const paths = [divider(0), divider(card ? 0 : 1, parent)];
    const colour = checker
      ? { 'background-position': side ? '1px 0' : '0 0' }
      : { 'border-top-color': `rgb(${hover ? 0 : red}, 0, 0)` };
    const map = (shown) =>
      makeMap({
        states: hover
          ? Object.fromEntries(paths.map((p) => [p, { hover: { [p]: { 'border-top-color': `rgb(${red}, 0, 0)` } } }]))
          : {},
        elements: {
          ...(card ? { [parent]: { tag: 'section', rect: card } } : {}),
          ...(later
            ? { [LATER]: { tag: 'p', rect: [0, 2200, WIDTH, 40], style: { color: `rgb(0, ${red}, 0)` } } }
            : {}),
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
          ...Object.fromEntries(
            paths.map((p, index) => [
              p,
              { tag: 'hr', rect: rects[index], style: { ...colour, visibility: shown ? 'visible' : 'hidden' } },
            ]),
          ),
        },
      });
    const screenshot = (painted) => {
      const png = checker ? noisePng(heights[side]) : PNG.sync.read(solidPng(WIDTH, heights[side]));
      for (let at = 2200 * WIDTH * 4; later && at < 2240 * WIDTH * 4; at += 4) png.data.set([0, 9, red, 255], at);
      // Each divider carries its index in the green channel, so a crop's pixels say which one it shows.
      for (const [index, [, y]] of rects.entries()) {
        for (let row = y; row < y + 4 && painted; row++) {
          for (let x = 0; x < WIDTH; x++) {
            const pixel = checker ? CHECKER[(x + row + side) % 2] : [red, index, 0, 255];
            png.data.set(pixel, (row * WIDTH + x) * 4);
          }
        }
      }
      return png;
    };
    return { map: map(!hover), png: screenshot(!hover), hoverMap: map(true), hoverPng: screenshot(true), red };
  });
  const fixture = memoryReportFixture(
    t,
    'page@320',
    sides.map((s) => s.map),
    sides.map((s) => PNG.sync.write(s.png)),
  );
  if (hover) {
    for (const [dir, s] of [
      [fixture.beforeDir, sides[0]],
      [fixture.afterDir, sides[1]],
    ]) {
      fs.writeFileSync(path.join(dir, 'page@320.hover.json'), JSON.stringify(s.hoverMap));
      fs.writeFileSync(path.join(dir, 'page@320.hover.png'), PNG.sync.write(s.hoverPng));
    }
  }
  const result = generateStyleMapReport({ ...fixture, layout: 'visual-first', maxCropBytes });
  const { regions } = JSON.parse(fs.readFileSync(result.reportJsonPath, 'utf8')).surfaces[0];
  const group = regions.find((region) => region.paths.length === 2);
  const crop = (side) => PNG.sync.read(fs.readFileSync(path.join(fixture.outDir, group.images[side])));
  const dividerPixels = (side, red, index) => {
    // A pair with no image shows no divider.
    if (!group.images[side]) return 0;
    const { data } = crop(side);
    return data.filter((value, at) => at % 4 === 0 && value === red && data[at + 1] === index).length;
  };
  const laterRegion = regions.find((region) => region.paths.includes(LATER));
  return {
    later: laterRegion,
    sides: sides.map((s) => (hover ? { ...s, png: s.hoverPng } : s)),
    crop,
    size: group.size,
    markdown: fs.readFileSync(result.reportMdPath, 'utf8'),
    // Checkerboard divider pixels in [Before, After] at full resolution, and how many of them differ.
    checker: checker && checkerPixels(crop),
    // Pixels of [first, second] divider in [Before, After].
    pixels: ['before', 'after'].map((side, at) => [0, 1].map((index) => dividerPixels(side, sides[at].red, index))),
  };
}

const wholeDivider = WIDTH * 4;

function checkerPixels(crop) {
  const [before, after] = [crop('before'), crop('after')];
  const marked = (png, at) => png.data[at + 1] === 77 && (png.data[at] === 200 || png.data[at + 2] === 200);
  const count = (png) => png.data.filter((_, at) => at % 4 === 0 && marked(png, at)).length;
  const sameSize = before.width === after.width && before.height === after.height;
  const differ = before.data.filter(
    (_, at) =>
      sameSize &&
      at % 4 === 0 &&
      marked(before, at) &&
      !before.data.subarray(at, at + 4).equals(after.data.subarray(at, at + 4)),
  ).length;
  return { shown: [count(before), count(after)], differ };
}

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

test('dividers shown only on hover keep their crops when the group is moved to fit', (t) => {
  // Hidden at rest and visible on hover: the crop is found with the hover maps, so the pair is checked against them.
  const report = dividerReport(t, [100, 112], { hover: true });
  assert.deepEqual(report.pixels, [
    [wholeDivider, wholeDivider],
    [wholeDivider, wholeDivider],
  ]);
});

test('a context box past the end of the shorter screenshot still moves to hold both dividers', (t) => {
  // Before is 1,710px tall and the wrapper ends at y=1,721, so the context box runs past Before's end;
  // a 320 × 1,600 crop at y=100 fits both screenshots and holds both dividers.
  const report = dividerReport(t, [100, 112], { card: [0, 1600, WIDTH, 121], heights: [1710, HEIGHT] });
  assert.deepEqual(report.pixels, [
    [wholeDivider, wholeDivider],
    [wholeDivider, wholeDivider],
  ]);
});

test('a moved pair over the crop budget falls back to one divider, as main shows', (t) => {
  // 6,000 bytes fit the 320 × 180 pair around the first divider but not the 320 × 1,600 pair.
  const report = dividerReport(t, [100, 112], { maxCropBytes: 6000 });
  assert.deepEqual(
    report.pixels.map(([first]) => first),
    [wholeDivider, wholeDivider],
  );
  assert.match(report.markdown, /Showing one changed/);
});

test('a moved pair within the crop budget still shows both dividers', (t) => {
  const report = dividerReport(t, [100, 112], { maxCropBytes: 20_000 });
  assert.deepEqual(report.pixels, [
    [wholeDivider, wholeDivider],
    [wholeDivider, wholeDivider],
  ]);
});

test('a hover-only group keeps the first hover divider on both sides', (t) => {
  // Screenshots 1,650 and 2,400px tall; dividers at y=52 and 1,646 on Before, 124 and 1,696 on After,
  // hidden at rest. The pair shows the first divider on both sides, as main does.
  const report = dividerReport(t, [52, 124], { hover: true, second: [1646, 1696], heights: [1650, HEIGHT] });
  assert.deepEqual(
    report.pixels.map(([first]) => first),
    [wholeDivider, wholeDivider],
  );
});

test('a moved pair that downscaling empties of its change falls back to one divider at full size', (t) => {
  // The moved 320 × 1,600 crop of noise is over the 300,000-byte file cap and is halved twice, which
  // averages the two checkerboard phases into the same colour. The one-divider frame is not halved.
  const report = dividerReport(t, [100, 100], { card: [0, 1600, WIDTH, 120], checker: true });
  assert.deepEqual(report.checker, { shown: [wholeDivider, wholeDivider], differ: wholeDivider });
});

test('a moved pair can use crop budget a later section needed, and the report says so', (t) => {
  // A known trade-off (#1455): no second budget pass. The writes, in order: the moved pair (8,580 bytes)
  // and its Where map (1,817), then the paragraph's pair (1,134). 11,000 bytes holds them all with
  // main's one-divider pair (1,124), but not after the moved pair, so the paragraph's crop is cut.
  const report = dividerReport(t, [100, 112], { later: true, maxCropBytes: 11_000 });
  assert.deepEqual(report.pixels, [
    [wholeDivider, wholeDivider],
    [wholeDivider, wholeDivider],
  ]);
  // Not silent: report.json names the cut, and the report's crop line counts it.
  assert.deepEqual(
    { images: report.later.images, cropOmitted: report.later.cropOmitted },
    { images: {}, cropOmitted: 'budget' },
  );
  assert.match(report.markdown, /✂️ \*\*1 change is missing crops\*\*, past the report's crop budget/);
});

test('a member is found in a halved crop at the writer’s scale, through its last row', () => {
  // halvePng rounds each side up: 321×1600 halves once to 161×800, so one written pixel is 2×2.
  assert.equal(halvingFactor(321, 161), 2);
  assert.equal(halvingFactor(1600, 800), 2);
  assert.equal(halvingFactor(321, 81), 4);
  assert.equal(halvingFactor(320, 320), 1);
  // A 4px divider at crop row 1596 of a 1,600-row crop is written on rows 798–799, inside 800 rows.
  assert.deepEqual(projectSpan(1596, 4, 2), [798, 2]);
  // Starting on an odd row, a 4px divider covers three written rows; its last row is kept.
  assert.deepEqual(projectSpan(5, 4, 2), [2, 3]);
  assert.deepEqual(projectSpan(4, 4, 2), [2, 2]);
  assert.deepEqual(projectSpan(0, 1, 4), [0, 1]);
});

test('two identical written crops never count as showing a member that moved', () => {
  // Round 5's case: halving averaged a striped divider into the background on both sides, so the
  // written crops are identical, while the divider's footprint moved from row 48 to row 52.
  const png = new PNG({ width: 4, height: 64 });
  for (let row = 0; row < 64; row++)
    for (let x = 0; x < 4; x++) png.data.set(row < 50 ? [40, 40, 40, 255] : [90, 90, 90, 255], (row * 4 + x) * 4);
  const [left, right] = [
    { x: 0, y: 48, w: 4, h: 2 },
    { x: 0, y: 52, w: 4, h: 2 },
  ];
  const copy = PNG.sync.read(PNG.sync.write(png));
  assert.equal(pairShowsMember(left, right, png, copy, true), false);
  // A change at the member's place on either side still counts.
  copy.data.set([200, 0, 0, 255], (53 * 4 + 1) * 4);
  assert.equal(pairShowsMember(left, right, png, copy, true), true);
  copy.data.set([90, 90, 90, 255], (53 * 4 + 1) * 4);
  copy.data.set([200, 0, 0, 255], (48 * 4 + 2) * 4);
  assert.equal(pairShowsMember(left, right, png, copy, true), true);
});
