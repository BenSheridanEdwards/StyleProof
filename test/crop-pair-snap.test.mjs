import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { PNG } from 'pngjs';
import { createCropBudget } from '../dist/report/crop-budget.js';
import { writtenRects } from '../dist/report/crop-pair.js';
import { writeWhereMap } from '../dist/report/where-map.js';
import { generateStructuralStyleMapReportForTesting as generateReport } from '../dist/report.js';
import { makeMap, mkTmp, rmTmp, writeCapture } from './helpers.mjs';

// #1605 and #1606: how a before/after pair and a Where map use the snapped window.

const INK = [20, 20, 20];

/** A white page with blocks, each `[x, y, w, h, rgb]`. */
function page(width, height, blocks = []) {
  const png = new PNG({ width, height });
  png.data.fill(255);
  for (const [bx, by, bw, bh, rgb = INK] of blocks)
    for (let y = by; y < by + bh; y++)
      for (let x = bx; x < bx + bw; x++) png.data.set([...rgb, 255], (y * width + x) * 4);
  return png;
}

const copy = (png) => {
  const out = new PNG({ width: png.width, height: png.height });
  png.data.copy(out.data);
  return out;
};

const context = (outDir = '') => ({
  outDir,
  layout: 'visual-first',
  minWidth: 320,
  minHeight: 180,
  maxHeight: 1600,
  padBy: 24,
  crops: createCropBudget(60, 900_000),
});

test('the last column that differs between the screenshots stays in the crop', () => {
  // The 320x180 window round the box ends at column 484, inside a block that starts at column 400.
  const box = { x: 300, y: 250, w: 50, h: 40 };
  const blocks = [
    [310, 260, 20, 20],
    [400, 220, 200, 60],
  ];
  const [before, after] = [page(800, 600, blocks), page(800, 600, blocks)];
  // One row differs at column 310 and, last, at column 399: the edge may not move in to column 398.
  for (const x of [310, 399]) after.data.set([200, 0, 0, 255], (270 * 800 + x) * 4);
  for (const rect of writtenRects(context(), { box, pngA: before, pngB: after }))
    assert.ok(rect.x + rect.w > 399, `column 399 is in the crop: ${JSON.stringify(rect)}`);
});

test('a pair whose sides have different crop sizes keeps each side’s own crop', () => {
  const pngA = page(1000, 900, [[80, 90, 60, 20]]);
  const pngB = page(1000, 900, [[80, 90, 60, 20]]);
  const sideBoxes = [
    { x: 100, y: 100, w: 400, h: 200 },
    { x: 300, y: 500, w: 420, h: 200 },
  ];
  assert.deepEqual(writtenRects(context(), { box: sideBoxes[1], sideBoxes, pngA, pngB }), sideBoxes);
});

test('a pair that holds the member at different offsets keeps each side’s own crop', () => {
  // The before box sits at the page's left edge, so its crop is clamped and holds it further left.
  const blocks = [
    [300, 80, 60, 20],
    [600, 380, 80, 20],
  ];
  const [pngA, pngB] = [page(1000, 900, blocks), page(1000, 900, blocks)];
  const sideBoxes = [
    { x: 10, y: 150, w: 100, h: 40 },
    { x: 400, y: 450, w: 100, h: 40 },
  ];
  assert.deepEqual(writtenRects(context(), { box: sideBoxes[1], sideBoxes, pngA, pngB }), [
    { x: 0, y: 80, w: 320, h: 180 },
    { x: 290, y: 380, w: 320, h: 180 },
  ]);
});

test('a snapped window is remembered for its own offsets and its own element only', () => {
  // Around the second place before the change, a heading crosses the crop's top edge.
  // On both screenshots, a line of text crosses the right edge of the crop round the after place.
  const line = [500, 440, 260, 20];
  const pngA = page(1000, 1200, [[560, 790, 200, 40], line]);
  const pngB = page(1000, 1200, [line]);
  const fresh = (spec) => writtenRects(context(), { ...spec, pngA: copy(pngA), pngB: copy(pngB) });
  const shared = (spec) => writtenRects(context(), { ...spec, pngA, pngB });
  const after = { x: 400, y: 500, w: 60, h: 40 };
  const moved = [
    { sideBoxes: [{ x: 200, y: 200, w: 60, h: 40 }, after], box: after },
    { sideBoxes: [{ x: 620, y: 880, w: 60, h: 40 }, after], box: after },
  ];
  assert.notDeepEqual(fresh(moved[0])[1], fresh(moved[1])[1], 'the fixture tells the offsets apart');
  for (const spec of moved) assert.deepEqual(shared(spec), fresh(spec));
  // The same window round a small and a wide box: the wide one keeps the edge from moving in past it.
  const boxes = [
    { x: 400, y: 500, w: 40, h: 40 },
    { x: 290, y: 500, w: 260, h: 40 },
  ];
  assert.notDeepEqual(fresh({ box: boxes[0] }), fresh({ box: boxes[1] }), 'the fixture tells the boxes apart');
  for (const box of boxes) assert.deepEqual(shared({ box }), fresh({ box }));
});

/** A report on cards that change the same way, drawn on `paint`'s page. */
function cardReport(t, [width, height], cards, background) {
  const root = mkTmp('styleproof-group-crop-');
  t.after(() => rmTmp(root));
  for (const [i, side] of ['before', 'after'].entries()) {
    const png = page(width, height);
    if (background)
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) png.data.set([...background(x, y), 255], (y * width + x) * 4);
    const rgb = i ? [124, 58, 237] : [37, 99, 235];
    const elements = { 'body > main:nth-child(1)': { tag: 'main', cls: 'page', rect: [0, 0, width, height] } };
    cards.forEach((rect, k) => {
      for (let y = rect[1]; y < rect[1] + rect[3]; y++)
        for (let x = rect[0]; x < rect[0] + rect[2]; x++) png.data.set([...rgb, 255], (y * width + x) * 4);
      elements[`body > main:nth-child(1) > a:nth-child(${k + 1})`] = {
        tag: 'a',
        cls: 'card',
        rect,
        style: { 'background-color': `rgb(${rgb.join(', ')})` },
      };
    });
    writeCapture(path.join(root, side), `home@${width}`, makeMap({ elements }), PNG.sync.write(png));
  }
  const outDir = path.join(root, 'out');
  const result = generateReport({
    beforeDir: path.join(root, 'before'),
    afterDir: path.join(root, 'after'),
    outDir,
    layout: 'visual-first',
  });
  const region = JSON.parse(fs.readFileSync(result.reportJsonPath, 'utf8')).surfaces[0].regions[0];
  const crop = (side) => PNG.sync.read(fs.readFileSync(path.join(outDir, region.images[side])));
  return { md: fs.readFileSync(result.reportMdPath, 'utf8'), region, crops: [crop('before'), crop('after')] };
}

test('a crop that only the snap would take past the byte limit keeps its full-size window (#1605)', (t) => {
  // No plain line anywhere (a gradient, as behind a photo), and a crop just under 300,000 bytes.
  const gradient = (x, y) => [x % 256, y % 256, (x + y) % 256];
  const cards = [
    [100, 200, 100, 40],
    [500, 1260, 100, 40],
  ];
  const { md, region, crops } = cardReport(t, [800, 1500], cards, gradient);
  assert.deepEqual(
    crops.map(({ width, height }) => [width, height]),
    [
      [524, 1124],
      [524, 1124],
    ],
  );
  assert.deepEqual(region.size, { w: 524, h: 1124 });
  assert.doesNotMatch(md, /downscaled/);
});

test('a crop past the byte limit with and without the snap is still snapped, and halved', () => {
  // Noise does not compress, so any window this size is past the cap; the plain band is still used.
  const noisy = () => {
    const png = page(1200, 1000);
    let seed = 7;
    for (let y = 0; y < 1000; y++)
      for (let x = 0; x < 1200; x++) {
        if (y >= 80 && y < 95) continue;
        seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
        png.data.set([seed >>> 24, (seed >>> 16) & 255, (seed >>> 8) & 255, 255], (y * 1200 + x) * 4);
      }
    return png;
  };
  const [a, b] = [noisy(), noisy()];
  const [before] = writtenRects(context(), { box: { x: 200, y: 100, w: 800, h: 700 }, pngA: a, pngB: b });
  assert.equal(before.y, 89, 'the top edge rests on the plain band, six rows of it kept');
});

test('a pair that holds the whole group says so, and one that does not still names the first (#1606)', (t) => {
  const alt = (md) => /alt="(Before: [^"]+)"/.exec(md)[1];
  const two = cardReport(
    t,
    [800, 600],
    [
      [100, 100, 100, 40],
      [240, 100, 100, 40],
    ],
  );
  assert.equal(alt(two.md), 'Before: both changed cards');
  assert.doesNotMatch(two.md, /Showing one changed/);
  const three = cardReport(
    t,
    [800, 600],
    [
      [60, 100, 60, 40],
      [160, 100, 60, 40],
      [260, 100, 60, 40],
    ],
  );
  assert.equal(alt(three.md), 'Before: all 3 changed cards');
  const far = cardReport(
    t,
    [800, 3000],
    [
      [60, 100, 60, 40],
      [160, 2800, 60, 40],
    ],
  );
  assert.equal(alt(far.md), 'Before: one changed card');
  const partly = cardReport(
    t,
    [320, 600],
    [
      [24, 80, 100, 40],
      [280, 90, 100, 40],
    ],
  );
  assert.equal(alt(partly.md), 'Before: the first card', 'the second card runs off the screenshot');
});

test('the Where map keeps at least half its height where a solid band would cut it to a strip (#1606)', (t) => {
  const outDir = mkTmp('styleproof-where-height-');
  t.after(() => rmTmp(outDir));
  fs.mkdirSync(path.join(outDir, 'crops'));
  // Text runs through both edges of the starting map (rows 194 to 407); the changed box sits on a plain band.
  const blocks = [];
  for (let y = 0; y < 600; y += 7) if (y < 270 || y > 330) blocks.push([20, y, 700, 4]);
  const map = writeWhereMap(context(outDir), {
    surface: 'home@800',
    suffix: '1',
    page: page(800, 600, blocks),
    side: 'after',
    rects: [[300, 290, 60, 20]],
  });
  assert.ok(map.view.h >= 213 / 2, `the map is ${map.view.h} rows tall`);
  assert.ok(map.view.y <= 282 && map.view.y + map.view.h >= 318, 'the ring is whole');
});
