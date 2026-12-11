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

/** A 2px outline 4px out, in CSS pixels: under `scale(2)` it paints 8 to 12 screenshot pixels out. */
const SCALED_OUTLINE = (red) => ({
  'outline-style': 'solid',
  'outline-width': '2px',
  'outline-offset': '4px',
  'outline-color': `rgb(${red}, 0, 0)`,
});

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
  'near-shadow': (red) => ({
    'background-color': `rgb(${red}, 0, 0)`,
    'box-shadow': 'rgb(0, 0, 0) 0px 60px 0px 0px',
  }),
  'moving-far-shadow': (red) => ({ 'box-shadow': `rgb(${red}, 0, 0) 0px 2000px 0px 0px` }),
  'scaled-outline': (red) => ({ ...SCALED_OUTLINE(red), transform: 'matrix(2, 0, 0, 2, 0, 0)' }),
  'scaled-outline-3d': (red) => ({
    ...SCALED_OUTLINE(red),
    transform: 'matrix3d(2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1, 0, 0, 0, 1, 1)',
  }),
  // A 1px outline 4px out under `scale: 2` and `transform: scale(2)`: 4×, so 16 to 20px out.
  'double-scaled-outline': (red) => ({
    'outline-style': 'solid',
    'outline-width': '1px',
    'outline-offset': '4px',
    'outline-color': `rgb(${red}, 0, 0)`,
    scale: '2',
    transform: 'matrix(2, 0, 0, 2, 0, 0)',
  }),
  // The first card's ring lies outside its box; the second's, 2px in from its edge, inside it.
  'outer-inner-outline': (red, index) => ({
    'outline-style': 'solid',
    'outline-width': '2px',
    'outline-offset': index ? '-2px' : '2px',
    'outline-color': `rgb(${red}, 0, 0)`,
  }),
  // A 2px outline 8px out under scale(.5): on screen, 1px wide and 4px out.
  'half-scaled-outline': (red) => ({
    'outline-style': 'solid',
    'outline-width': '2px',
    'outline-offset': '8px',
    'outline-color': `rgb(${red}, 0, 0)`,
    transform: 'matrix(0.5, 0, 0, 0.5, 0, 0)',
  }),
  'shadow-sibling': (red) => ({
    'background-color': `rgb(${red}, 0, 0)`,
    'box-shadow': 'rgb(0, 0, 0) 0px 6px 0px 0px',
  }),
};
/** A separately changed strip 2px below the first card, inside its shadow but clear of its box. */
const BELOW = 'body > aside:nth-child(3)';
/** A 12px-wide changed sibling at x=2 beside each card, casting a sharp shadow 160px to its right. */
const sibling = (index) => `body > aside:nth-child(${index + 3})`;
const siblingBox = ([, y, , h]) => [2, y, 12, h];

/**
 * Render the visual-first report for a tall group of two cards. `paint` names what changes: an
 * `outline` (4px wide, 2px out), a `box-shadow` (6px spread), or the card `fill` under a changing
 * `badge` (`covered-first`: the first card's badge covers all of it), or the card `fill` with an
 * unchanged shadow cast 2000px below it (`far-shadow`), or only the colour of that far shadow
 * (`far-shadow-colour`). `near-shadow`: the `fill`, with an unchanged shadow 60px below.
 * `moving-far-shadow`: a transparent card moving from y=80 to y=3080, only the colour of its far
 * shadow changing. `offset-sibling`: the `fill`, beside a changed sibling whose shadow lies past the
 * card. Each card carries its index in the green channel, so a crop's pixels say which it shows.
 */
function cardReport(t, paint) {
  const sides = [30, 150].map((red) => {
    const elements = {};
    const png = PNG.sync.read(solidPng(WIDTH, HEIGHT));
    const boxes = paint === 'moving-far-shadow' && red === 150 ? [[24, 3080, 100, 40], CARDS[1]] : CARDS;
    for (const [index, box] of boxes.entries()) {
      const style = (STYLES[paint] ?? STYLES.fill)(red, index);
      elements[card(index)] = { tag: 'article', cls: 'card', rect: box, style };
      if (paint === 'outline') fill(png, grow(box, 6), [red, index, 0], within(grow(box, 2)));
      if (paint.startsWith('scaled-outline')) fill(png, grow(box, 12), [red, index, 0], within(grow(box, 8)));
      if (paint === 'double-scaled-outline') fill(png, grow(box, 20), [red, index, 0], within(grow(box, 16)));
      if (paint === 'half-scaled-outline') fill(png, grow(box, 5), [red, index, 0], within(grow(box, 4)));
      if (paint === 'box-shadow') fill(png, grow(box, 6), [red, index, 0], within(box));
      if (['far-shadow-colour', 'moving-far-shadow'].includes(paint))
        fill(png, [box[0], box[1] + 2000, box[2], box[3]], [red, index, 0]);
      if (paint === 'near-shadow') fill(png, [box[0], box[1] + 60, box[2], box[3]], [0, 0, 0]);
      if (paint === 'shadow-sibling') fill(png, [box[0], box[1] + 40, box[2], 6], [0, 0, 0]);
      // The card's own body: unchanged when only its outline or shadow changes, changed otherwise;
      // the moving card is transparent.
      if (paint !== 'moving-far-shadow') fill(png, box, 'background-color' in style ? [red, index, 0] : [60, 60, 60]);
      if (paint === 'outer-inner-outline') {
        const [outer, inner] = index ? [box, grow(box, -2)] : [grow(box, 4), box];
        fill(png, outer, [red, index, 0], within(inner));
      }
      if (paint === 'shadow-sibling' && index === 0) {
        const strip = [box[0], box[1] + box[3] + 2, box[2], 10];
        elements[BELOW] = { tag: 'aside', rect: strip, style: { 'background-color': `rgb(0, 0, ${red})` } };
        fill(png, strip, [0, 0, red]);
      }
      if (paint === 'offset-sibling') {
        elements[sibling(index)] = {
          tag: 'aside',
          rect: siblingBox(box),
          style: { 'background-color': `rgb(0, 0, ${red})`, 'box-shadow': 'rgb(0, 0, 0) 160px 0px 0px 0px' },
        };
        fill(png, siblingBox(box), [0, 0, red]);
        fill(png, [162, box[1], 12, box[3]], [0, 0, 0]);
      }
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
  const crop = (side) => PNG.sync.read(fs.readFileSync(path.join(fixture.outDir, group.images[side])));
  // Pixels of card `index` in each side's crop, in that side's changing colour.
  const pixels = (index) =>
    ['before', 'after'].map((side, at) => {
      const { data } = crop(side);
      return data.filter(
        (value, i) => i % 4 === 0 && value === sides[at].red && data[i + 1] === index && data[i + 2] === 0,
      ).length;
    });
  return { sides, crop, pixels, paths: group.paths, markdown: fs.readFileSync(result.reportMdPath, 'utf8') };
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

test('an unchanged shadow does not move a crop that already showed the changed card', (t) => {
  // The first card's fill changes; its shadow, 60px below, does not. The crop centres on the card's
  // own 12px-padded box, 68 to 132, so it cuts 320 × 180 from y=10, as before #1466.
  const report = cardReport(t, 'near-shadow');
  for (const [at, side] of ['before', 'after'].entries()) {
    const [crop, source] = [report.crop(side), report.sides[at].png];
    assert.deepEqual([crop.width, crop.height], [WIDTH, 180]);
    const rows = source.data.subarray(10 * WIDTH * 4, (10 + 180) * WIDTH * 4);
    assert.ok(crop.data.equals(rows), `${side} crop is rows 10 to 190 of its screenshot`);
  }
  assert.deepEqual(report.pixels(0), [100 * 40, 100 * 40]);
});

test('a moved card whose changed shadow lies outside both crops is not claimed as shown', (t) => {
  // The transparent first card moves from y=80 to y=3080; only its shadow, 2000px below, changes
  // colour. Neither card's crop holds a changed pixel, so the pair claims no card.
  const report = cardReport(t, 'moving-far-shadow');
  assert.deepEqual(report.paths.toSorted(), [card(0), card(1)]);
  assert.doesNotMatch(report.markdown, /Showing one changed/);
});

test("a changed sibling's offset shadow does not cover a card in the gap beside it", (t) => {
  // Each card, x=24 to 124, sits between a changed 12px sibling at x=2 and that sibling's shadow at
  // x=162: neither paints over the card, so the pair frames the first card, all of it on both sides.
  const report = cardReport(t, 'offset-sibling');
  assert.deepEqual(report.paths, [card(0), card(1)]);
  assert.deepEqual(report.pixels(0), [100 * 40, 100 * 40]);
  assert.match(report.markdown, /Showing one changed card/);
});

/**
 * #1455's moved pair for two transparent, unmoved cards whose only change is the outline colour: the
 * first at y=100, the second at y=1,656 in a section from y=1,600 to 1,720. The section widens the
 * context, so main's crop starts at y=110, cuts the first card, and moves to y=100 to hold both.
 * `maxCropBytes` sets the crop budget.
 */
const SECTION = 'body > section:nth-child(2)';
const sectionCard = `${SECTION} > article:nth-child(1)`;
function movedPairReport(t, maxCropBytes) {
  const sides = [30, 150].map((red) => {
    const png = PNG.sync.read(solidPng(WIDTH, 2400));
    const elements = { [SECTION]: { tag: 'section', rect: [0, 1600, WIDTH, 120] } };
    for (const [index, [where, box]] of [
      [card(0), [24, 100, 100, 40]],
      [sectionCard, [24, 1656, 100, 40]],
    ].entries()) {
      elements[where] = { tag: 'article', cls: 'card', rect: box, style: STYLES.outline(red) };
      fill(png, grow(box, 6), [red, index, 0], within(grow(box, 2)));
    }
    return { map: makeMap({ elements }), png, red };
  });
  const fixture = memoryReportFixture(
    t,
    'cards@320',
    sides.map((side) => side.map),
    sides.map((side) => PNG.sync.write(side.png)),
  );
  const result = generateStyleMapReport({ ...fixture, layout: 'visual-first', maxCropBytes });
  const { regions } = JSON.parse(fs.readFileSync(result.reportJsonPath, 'utf8')).surfaces[0];
  const group = regions.find((region) => region.paths.includes(card(0)));
  const ring = (side, at, index) => {
    const { data } = PNG.sync.read(fs.readFileSync(path.join(fixture.outDir, group.images[side])));
    return data.filter((value, i) => i % 4 === 0 && value === sides[at].red && data[i + 1] === index).length;
  };
  return {
    paths: group.paths,
    size: group.size,
    rings: (index) => ['before', 'after'].map((side, at) => ring(side, at, index)),
    markdown: fs.readFileSync(result.reportMdPath, 'utf8'),
  };
}

test('a moved pair over the crop budget falls back to an outlined card, framed by its outline', (t) => {
  // 6,000 bytes cannot hold the moved 320 × 1,600 pair, so the section falls back to one member. The
  // cards are transparent and unmoved, so only their outlines change: the member picked must count
  // them, and the pair shows the first card's ring whole.
  const report = movedPairReport(t, 6000);
  assert.deepEqual(report.paths.toSorted(), [card(0), sectionCard]);
  assert.deepEqual(report.size, { w: WIDTH, h: 180 });
  assert.deepEqual(report.rings(0), [OUTLINE_RING, OUTLINE_RING]);
  assert.match(report.markdown, /Showing one changed card/);
});

test('the same moved pair within the crop budget is kept and shows both outlined cards', (t) => {
  // The control for the test above: with room for it, the moved pair is kept. It holds both cards'
  // boxes, y=100 to 1,700; each card's outline shows, though the crop's edges cut the rings' outer rows.
  const report = movedPairReport(t, 40_000);
  assert.deepEqual(report.size, { w: WIDTH, h: 1600 });
  for (const count of [...report.rings(0), ...report.rings(1)]) assert.ok(count > 0, String(count));
  assert.doesNotMatch(report.markdown, /Showing one changed/);
});

/** The same seeded noise on both sides: unchanged context too varied to compress well. */
function noisePng(height) {
  const png = new PNG({ width: WIDTH, height });
  let seed = 1466;
  for (let at = 0; at < png.data.length; at += 4) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    png.data.set([seed % 256, (seed >> 8) & 255, (seed >> 16) % 256, 255], at);
  }
  return png;
}

const SHADOWED = [`body > hr:nth-child(1)`, `${SECTION} > hr:nth-child(1)`];
/**
 * #1455's moved pair over the per-file cap, for two unmoved 200 × 4 dividers whose only change is
 * the colour of a sharp shadow cast 40px to their right: the first at y=100, the second at y=1,696
 * in a section to y=1,720, on noise. The 320 × 1,600 pair is halved twice to fit the cap.
 */
function shadowPairReport(t) {
  const sides = [30, 150].map((red) => {
    const png = noisePng(2400);
    const elements = { [SECTION]: { tag: 'section', rect: [0, 1600, WIDTH, 120] } };
    for (const [index, y] of [100, 1696].entries()) {
      const box = [0, y, 200, 4];
      elements[SHADOWED[index]] = {
        tag: 'hr',
        rect: box,
        style: { 'box-shadow': `rgb(${red}, 0, 0) 40px 0px 0px 0px` },
      };
      fill(png, [200, y, 40, 4], [red, index, 0]);
      fill(png, box, [90, 90, 90]);
    }
    return { map: makeMap({ elements }), png };
  });
  const fixture = memoryReportFixture(
    t,
    'rules@320',
    sides.map((side) => side.map),
    sides.map((side) => PNG.sync.write(side.png)),
  );
  const result = generateStyleMapReport({ ...fixture, layout: 'visual-first' });
  const { regions } = JSON.parse(fs.readFileSync(result.reportJsonPath, 'utf8')).surfaces[0];
  const group = regions.find((region) => region.paths.includes(SHADOWED[0]));
  const [before, after] = ['before', 'after'].map((side) =>
    PNG.sync.read(fs.readFileSync(path.join(fixture.outDir, group.images[side]))),
  );
  // Written pixels where Before and After differ, in the rows a divider's shadow is written on.
  const changedIn = ([top, bottom]) => {
    let count = 0;
    for (let row = top; row <= bottom && before.height === after.height; row++)
      for (let x = 0; x < before.width; x++) {
        const at = (row * before.width + x) * 4;
        if (!before.data.subarray(at, at + 4).equals(after.data.subarray(at, at + 4))) count++;
      }
    return count;
  };
  return { size: group.size, changedIn, markdown: fs.readFileSync(result.reportMdPath, 'utf8') };
}

test('a downscaled moved pair whose dividers change only their shadow is kept, both shadows changed', (t) => {
  // Halved twice, the pair is 80 × 400 from y=100: the first divider is written on row 0, the second
  // (rows 1,596 to 1,599 of the crop) on row 399. Only their shadows changed, so the check that keeps
  // the pair must count what each divider paints outside its box, or it drops the pair to one divider.
  const report = shadowPairReport(t);
  assert.deepEqual(report.size, { w: 80, h: 400 });
  assert.doesNotMatch(report.markdown, /Showing one changed/);
  // The 40 shadow columns, written 4 to 1, differ on each divider's row; nothing else does.
  assert.deepEqual([report.changedIn([0, 0]), report.changedIn([399, 399]), report.changedIn([0, 399])], [10, 10, 20]);
});

test('an unchanged shadow over a changed sibling does not move the frame off the first card', (t) => {
  // The first card's boxes and the strip 2px below it do not meet, so main frames the first card;
  // its unchanged 6px shadow reaching the strip must not put it behind the second card. The crop is
  // main's: 320 × 180 from y=10, the whole first card on both sides.
  const report = cardReport(t, 'shadow-sibling');
  assert.deepEqual(report.pixels(0), [100 * 40, 100 * 40]);
  for (const [at, side] of ['before', 'after'].entries()) {
    const [crop, source] = [report.crop(side), report.sides[at].png];
    assert.deepEqual([crop.width, crop.height], [WIDTH, 180]);
    const rows = source.data.subarray(10 * WIDTH * 4, (10 + 180) * WIDTH * 4);
    assert.ok(crop.data.equals(rows), `${side} crop is rows 10 to 190 of its screenshot`);
  }
});

/**
 * A tall group of two 16px icons at x=80, y=80 and y=3,010, whose only change is the colour of a
 * sharp shadow 24px to the right. Each icon is mirrored, by its own `transform: scaleX(-1)` (the
 * `matrix(-1, 0, 0, 1, 0, 0)` Chromium computes) or by a mirrored wrapper (`via: 'wrapper'`), so
 * the shadow paints 24px to the left, at x=56 to 72.
 */
function mirroredIconReport(t, via = 'own', mirror = 'matrix(-1, 0, 0, 1, 0, 0)') {
  const MIRROR = { transform: mirror };
  const icon = (index) =>
    via === 'wrapper' ? `body > span:nth-child(${index + 1}) > i:nth-child(1)` : `body > i:nth-child(${index + 1})`;
  const sides = [30, 150].map((red) => {
    const png = PNG.sync.read(solidPng(WIDTH, HEIGHT));
    const elements = {};
    for (const [index, y] of [80, 3010].entries()) {
      const box = [80, y, 16, 16];
      if (via === 'wrapper')
        elements[`body > span:nth-child(${index + 1})`] = { tag: 'span', rect: box, style: MIRROR };
      elements[icon(index)] = {
        tag: 'i',
        rect: box,
        style: { ...(via === 'own' ? MIRROR : {}), 'box-shadow': `rgb(${red}, 0, 0) 24px 0px 0px 0px` },
      };
      fill(png, [56, y, 16, 16], [red, index, 0]);
      fill(png, box, [60, 60, 60]);
    }
    return { map: makeMap({ elements }), png, red };
  });
  const fixture = memoryReportFixture(
    t,
    'icons@320',
    sides.map((side) => side.map),
    sides.map((side) => PNG.sync.write(side.png)),
  );
  const result = generateStyleMapReport({ ...fixture, layout: 'visual-first' });
  const { regions } = JSON.parse(fs.readFileSync(result.reportJsonPath, 'utf8')).surfaces[0];
  const group = regions.find((region) => region.paths.includes(icon(0)));
  const shadow = (index) =>
    ['before', 'after'].map((side, at) => {
      const { data } = PNG.sync.read(fs.readFileSync(path.join(fixture.outDir, group.images[side])));
      return data.filter((v, i) => i % 4 === 0 && v === sides[at].red && data[i + 1] === index && data[i + 2] === 0)
        .length;
    });
  return { paths: group.paths, shadow, markdown: fs.readFileSync(result.reportMdPath, 'utf8') };
}

test("a mirrored icon's changed shadow is found where it paints, on the icon's other side", (t) => {
  // The map gives a 24px right offset; the mirror paints it 24px left. The pair frames the first
  // icon with its whole 16 × 16 shadow, changed, on both sides.
  const report = mirroredIconReport(t);
  assert.equal(report.paths.length, 2);
  assert.deepEqual(report.shadow(0), [256, 256]);
  assert.match(report.markdown, /Showing one changed/);
});

test('an icon in a mirrored wrapper has its changed shadow found where it paints', (t) => {
  const report = mirroredIconReport(t, 'wrapper');
  assert.equal(report.paths.length, 2);
  assert.deepEqual(report.shadow(0), [256, 256]);
  assert.match(report.markdown, /Showing one changed/);
});

// What Chromium stores for translateZ(1px): a matrix3d whose 3 × 3 part is the identity.
const TRANSLATE_Z = 'matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 1, 1)';

/**
 * A tall group of two cards whose fill changes, at y=80 and y=3,010, each in a row moved by
 * `translateZ(1px)` beside a changed 12px strip at x=2 that casts a sharp, unchanged shadow 160px
 * right, at x=162 to 174. The card, x=24 to 124, sits in the gap.
 */
function translatedRowReport(t) {
  const row = (index) => `body > section:nth-child(${index + 1})`;
  const [strip, rowCard] = [(i) => `${row(i)} > aside:nth-child(1)`, (i) => `${row(i)} > article:nth-child(2)`];
  const sides = [30, 150].map((red) => {
    const png = PNG.sync.read(solidPng(WIDTH, HEIGHT));
    const elements = {};
    for (const [index, y] of [80, 3010].entries()) {
      elements[row(index)] = { tag: 'section', rect: [0, y, WIDTH, 40], style: { transform: TRANSLATE_Z } };
      elements[strip(index)] = {
        tag: 'aside',
        rect: [2, y, 12, 40],
        style: { 'background-color': `rgb(0, 0, ${red})`, 'box-shadow': 'rgb(0, 0, 0) 160px 0px 0px 0px' },
      };
      elements[rowCard(index)] = {
        tag: 'article',
        cls: 'card',
        rect: [24, y, 100, 40],
        style: { 'background-color': `rgb(${red}, 0, 0)` },
      };
      fill(png, [2, y, 12, 40], [0, 0, red]);
      fill(png, [162, y, 12, 40], [0, 0, 0]);
      fill(png, [24, y, 100, 40], [red, index, 0]);
    }
    return { map: makeMap({ elements }), png, red };
  });
  const fixture = memoryReportFixture(
    t,
    'rows@320',
    sides.map((side) => side.map),
    sides.map((side) => PNG.sync.write(side.png)),
  );
  const result = generateStyleMapReport({ ...fixture, layout: 'visual-first' });
  const { regions } = JSON.parse(fs.readFileSync(result.reportJsonPath, 'utf8')).surfaces[0];
  const group = regions.find((region) => region.paths.includes(rowCard(0)));
  const crop = (side) => PNG.sync.read(fs.readFileSync(path.join(fixture.outDir, group.images[side])));
  const cardPixels = (index) =>
    ['before', 'after'].map((side, at) => {
      const { data } = crop(side);
      return data.filter((v, i) => i % 4 === 0 && v === sides[at].red && data[i + 1] === index && data[i + 2] === 0)
        .length;
    });
  return { sides, crop, cardPixels, paths: group.paths };
}

test("a translateZ row is a pure translate: its strip's shadow does not hide the card beside it", (t) => {
  // translateZ(1px) is stored as an identity matrix3d. It neither turns nor stretches the strip's
  // shadow, so the shadow stays at x=162 to 174 and the first card is framed where main frames it:
  // 320 × 180 from y=10, the whole card on both sides.
  const report = translatedRowReport(t);
  assert.equal(report.paths.length, 2);
  assert.deepEqual(report.cardPixels(0), [100 * 40, 100 * 40]);
  for (const [at, side] of ['before', 'after'].entries()) {
    const [crop, source] = [report.crop(side), report.sides[at].png];
    assert.deepEqual([crop.width, crop.height], [WIDTH, 180]);
    const rows = source.data.subarray(10 * WIDTH * 4, (10 + 180) * WIDTH * 4);
    assert.ok(crop.data.equals(rows), `${side} crop is rows 10 to 190 of its screenshot`);
  }
});

test('a matrix3d that flips still turns a shadow: an icon in a rotateY(180deg) wrapper', (t) => {
  // rotateY(180deg) is stored as matrix3d(-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1).
  const report = mirroredIconReport(t, 'wrapper', 'matrix3d(-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1)');
  assert.deepEqual(report.shadow(0), [256, 256]);
  assert.match(report.markdown, /Showing one changed/);
});

// A 2px outline 4px out on a card scaled 2×: the ring 8 to 12px outside the 100 × 40 box.
const SCALED_RING = 124 * 64 - 116 * 56;

test('a card under scale(2) whose only change is the outline colour shows its whole ring', (t) => {
  const report = cardReport(t, 'scaled-outline');
  assert.deepEqual(report.pixels(0), [SCALED_RING, SCALED_RING]);
  assert.match(report.markdown, /Showing one changed card/);
});

test('a card under translateZ(1px) scale(2) whose only change is the outline colour shows its whole ring', (t) => {
  // Stored as matrix3d(2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1, 0, 0, 0, 1, 1): it stretches the outline too.
  const report = cardReport(t, 'scaled-outline-3d');
  assert.deepEqual(report.pixels(0), [SCALED_RING, SCALED_RING]);
  assert.match(report.markdown, /Showing one changed card/);
});

/**
 * A tall group of two 20 × 20 members at x=44, y=80 and y=3,010, each with a changed 20 × 20 strip
 * 24px to its left whose shadow, cast 24px right onto the member, is transparent: stored as
 * `rgba(0, 0, 0, 0) 24px 0px 0px 0px`, it paints nothing. With `ring`, the member's only change is a
 * 2px outline 2px out, and the shadow's 8px spread lies over that ring; else the member's fill changes.
 */
function transparentShadowReport(t, ring = false) {
  const member = (index) => `body > b:nth-child(${2 * index + 2})`;
  const strip = (index) => `body > i:nth-child(${2 * index + 1})`;
  const sides = [30, 150].map((red) => {
    const png = PNG.sync.read(solidPng(WIDTH, HEIGHT));
    const elements = {};
    for (const [index, y] of [80, 3010].entries()) {
      const box = [44, y, 20, 20];
      elements[strip(index)] = {
        tag: 'i',
        rect: [20, y, 20, 20],
        style: {
          'background-color': `rgb(0, 0, ${red})`,
          'box-shadow': `rgba(0, 0, 0, 0) 24px 0px 0px ${ring ? 8 : 0}px`,
        },
      };
      elements[member(index)] = {
        tag: 'b',
        rect: box,
        style: ring
          ? {
              'outline-style': 'solid',
              'outline-width': '2px',
              'outline-offset': '2px',
              'outline-color': `rgb(${red}, 0, 0)`,
            }
          : { 'background-color': `rgb(${red}, 0, 0)` },
      };
      fill(png, [20, y, 20, 20], [0, 0, red]);
      if (ring) fill(png, grow(box, 4), [red, index, 0], within(grow(box, 2)));
      fill(png, box, ring ? [60, 60, 60] : [red, index, 0]);
    }
    return { map: makeMap({ elements }), png, red };
  });
  const fixture = memoryReportFixture(
    t,
    'marks@320',
    sides.map((side) => side.map),
    sides.map((side) => PNG.sync.write(side.png)),
  );
  const result = generateStyleMapReport({ ...fixture, layout: 'visual-first' });
  const { regions } = JSON.parse(fs.readFileSync(result.reportJsonPath, 'utf8')).surfaces[0];
  const group = regions.find((region) => region.paths.includes(member(0)));
  const crop = (side) => PNG.sync.read(fs.readFileSync(path.join(fixture.outDir, group.images[side])));
  const pixels = (index) =>
    ['before', 'after'].map((side, at) => {
      const { data } = crop(side);
      return data.filter((v, i) => i % 4 === 0 && v === sides[at].red && data[i + 1] === index && data[i + 2] === 0)
        .length;
    });
  return { sides, crop, pixels, markdown: fs.readFileSync(result.reportMdPath, 'utf8') };
}

test("a strip's transparent shadow over a changed member does not hide it: the frame is main's", (t) => {
  // Main frames the first member, 320 × 180 from y=0 (its 12px-padded box is centred on y=90, so the
  // crop is clamped to the top), the whole member on both sides.
  const report = transparentShadowReport(t);
  assert.deepEqual(report.pixels(0), [400, 400]);
  for (const [at, side] of ['before', 'after'].entries()) {
    const [crop, source] = [report.crop(side), report.sides[at].png];
    assert.deepEqual([crop.width, crop.height], [WIDTH, 180]);
    assert.ok(crop.data.equals(source.data.subarray(0, 180 * WIDTH * 4)), `${side} crop is rows 0 to 180`);
  }
});

test("a strip's transparent shadow masks nothing: a member whose only change is its ring is framed", (t) => {
  // The shadow, 8px wider than the member, lies over its outline ring; it paints nothing, so the
  // ring's changed pixels are the member's own: 28 × 28 less 24 × 24 on each side.
  const report = transparentShadowReport(t, true);
  assert.deepEqual(report.pixels(0), [28 * 28 - 24 * 24, 28 * 28 - 24 * 24]);
  assert.match(report.markdown, /Showing one changed/);
});

test('a member main frames by its box is framed, not one ahead of it that only paints outside its box', (t) => {
  // Both cards change only their outline colour. The first card's ring is outside its box, so main,
  // comparing boxes, skips it; the second card's ring is inside its box, so main frames that card.
  const report = cardReport(t, 'outer-inner-outline');
  assert.deepEqual(report.pixels(1), [100 * 40 - 96 * 36, 100 * 40 - 96 * 36]);
  assert.deepEqual(report.pixels(0), [0, 0]);
  assert.match(report.markdown, /Showing one changed card/);
});

test('scale: 2 with transform: scale(2) stretches the outline 4×: the whole ring shows', (t) => {
  // Stored as scale "2" and transform "matrix(2, 0, 0, 2, 0, 0)". A 1px outline 4px out paints 16 to
  // 20px outside the 100 × 40 box.
  const report = cardReport(t, 'double-scaled-outline');
  assert.deepEqual(report.pixels(0), [140 * 80 - 132 * 72, 140 * 80 - 132 * 72]);
  assert.match(report.markdown, /Showing one changed card/);
});

const CLEAR = 'rgba(0, 0, 0, 0)';
/**
 * A tall group of two 20 × 20 members at x=44, y=80 and y=3,010, whose ring (a 2px outline 2px out)
 * has the colours `ring` gives for base and head. With `badge`, a changed 16 × 16 badge sits over
 * each member's middle, with a 2px outline 4px out in the colours `badge` gives: that outline's box
 * runs from x=40 to 68, over the whole ring. `rgba(0, 0, 0, 0)` is what Chromium stores for
 * `transparent`; a transparent outline paints nothing. `badgeOutline` sets the badge outline's
 * width and offset, in px.
 */
function badgeOutlineReport(t, { ring, badge, badgeOutline = [2, 4] }) {
  const member = (index) => `body > b:nth-child(${2 * index + 1})`;
  const mark = (index) => `body > i:nth-child(${2 * index + 2})`;
  const rgb = (colour) => (colour === CLEAR ? null : colour.match(/\d+/g).slice(0, 3).map(Number));
  const outline = (colour, offset, width = 2) => ({
    'outline-style': 'solid',
    'outline-width': `${width}px`,
    'outline-offset': `${offset}px`,
    'outline-color': colour,
  });
  const sides = [0, 1].map((side) => {
    const png = PNG.sync.read(solidPng(WIDTH, HEIGHT));
    const elements = {};
    for (const [index, y] of [80, 3010].entries()) {
      const [box, badgeBox] = [
        [44, y, 20, 20],
        [46, y + 2, 16, 16],
      ];
      elements[member(index)] = { tag: 'b', rect: box, style: outline(ring[side], 2) };
      fill(png, box, [60, 60, 60]);
      const ringPaint = rgb(ring[side]);
      if (ringPaint) fill(png, grow(box, 4), [ringPaint[0], index, 0], within(grow(box, 2)));
      if (!badge) continue;
      const blue = side ? 150 : 30;
      elements[mark(index)] = {
        tag: 'i',
        rect: badgeBox,
        style: { 'background-color': `rgb(0, 0, ${blue})`, ...outline(badge[side], badgeOutline[1], badgeOutline[0]) },
      };
      fill(png, badgeBox, [0, 0, blue]);
      const badgePaint = rgb(badge[side]);
      const [width, offset] = badgeOutline;
      if (badgePaint && width > 0)
        fill(png, grow(badgeBox, width + offset), badgePaint, within(grow(badgeBox, offset)));
    }
    return { map: makeMap({ elements }), png };
  });
  const fixture = memoryReportFixture(
    t,
    'marks@320',
    sides.map((side) => side.map),
    sides.map((side) => PNG.sync.write(side.png)),
  );
  const result = generateStyleMapReport({ ...fixture, layout: 'visual-first' });
  const { regions } = JSON.parse(fs.readFileSync(result.reportJsonPath, 'utf8')).surfaces[0];
  const group = regions.find((region) => region.paths.includes(member(0)));
  // Each side's first-member ring pixels, in that side's ring colour, in the members' crops.
  const rings = () =>
    ['before', 'after'].map((side, at) => {
      const paint = rgb(ring[at]);
      if (!paint) return 0;
      const { data } = PNG.sync.read(fs.readFileSync(path.join(fixture.outDir, group.images[side])));
      return data.filter((v, i) => i % 4 === 0 && v === paint[0] && data[i + 1] === 0 && data[i + 2] === 0).length;
    });
  return { size: group.size, rings };
}

const RING = 28 * 28 - 24 * 24;

test("a badge's transparent outline over a member's changed ring masks nothing", (t) => {
  // The badge's outline, stored rgba(0, 0, 0, 0), paints nothing on either side, so the ring's
  // changed pixels are the member's own and the first member is framed with its whole ring.
  const report = badgeOutlineReport(t, { ring: ['rgb(30, 0, 0)', 'rgb(150, 0, 0)'], badge: [CLEAR, CLEAR] });
  assert.deepEqual(report.size, { w: WIDTH, h: 180 });
  assert.deepEqual(report.rings(), [RING, RING]);
});

test('a ring transparent in base and visible in head still counts: the member is framed', (t) => {
  // The member's own outline paints nothing on base and its whole ring on head.
  const report = badgeOutlineReport(t, { ring: [CLEAR, 'rgb(150, 0, 0)'] });
  assert.deepEqual(report.size, { w: WIDTH, h: 180 });
  assert.deepEqual(report.rings(), [0, RING]);
});

test("a badge's outline transparent in base and visible in head still masks the ring on head", (t) => {
  // On head the badge's outline paints over the whole ring, so the ring's change is not the
  // member's own to show: no member is framed, and the pair keeps the group frame.
  const report = badgeOutlineReport(t, {
    ring: ['rgb(30, 0, 0)', 'rgb(150, 0, 0)'],
    badge: [CLEAR, 'rgb(0, 200, 0)'],
  });
  assert.deepEqual(report.size, { w: WIDTH, h: 1600 });
});

test("a badge's outline 0px wide paints nothing, however far its offset reaches", (t) => {
  // Stored as outline-width 0px with a visible colour; 6px out, its box would cover the whole ring.
  const report = badgeOutlineReport(t, {
    ring: ['rgb(30, 0, 0)', 'rgb(150, 0, 0)'],
    badge: ['rgb(0, 200, 0)', 'rgb(0, 200, 0)'],
    badgeOutline: [0, 6],
  });
  assert.deepEqual(report.size, { w: WIDTH, h: 180 });
  assert.deepEqual(report.rings(), [RING, RING]);
});

test("a badge's outline ring masks only the ring, not the gap inside it where the member's ring shows", (t) => {
  // The badge's 2px outline, 8px out, paints a ring from x=36 to 72 around a gap from x=38 to 70;
  // the member's changed ring, x=40 to 68, lies in that gap, so it is the member's own to show.
  const report = badgeOutlineReport(t, {
    ring: ['rgb(30, 0, 0)', 'rgb(150, 0, 0)'],
    badge: ['rgb(0, 200, 0)', 'rgb(0, 200, 0)'],
    badgeOutline: [2, 8],
  });
  assert.deepEqual(report.size, { w: WIDTH, h: 180 });
  assert.deepEqual(report.rings(), [RING, RING]);
});

/**
 * #1455's moved pair over the per-file cap, for two unmoved 200 × 4 dividers on noise, at y=100 and
 * y=1,696 in a section to y=1,720, whose only change is `color`: with no text, it paints nothing.
 * Each casts an unchanged sharp shadow 40px right, at x=200 to 240, and a separately changed 20 × 4
 * badge is drawn over part of that shadow, at x=210. The dividers show no change of their own.
 */
function badgeOnShadowPairReport(t, above = false) {
  const badges = [`body > i:nth-child(3)`, `${SECTION} > i:nth-child(2)`];
  const sides = [30, 150].map((red) => {
    const png = noisePng(2400);
    const elements = { [SECTION]: { tag: 'section', rect: [0, 1600, WIDTH, 120] } };
    for (const [index, y] of [100, 1696].entries()) {
      elements[SHADOWED[index]] = {
        tag: 'hr',
        rect: [0, y, 200, 4],
        style: { color: `rgb(${red}, 0, 0)`, 'box-shadow': 'rgb(0, 0, 0) 40px 0px 0px 0px' },
      };
      fill(png, [0, y, 200, 4], [90, 90, 90]);
      fill(png, [200, y, 40, 4], [0, 0, 0]);
      if (above) {
        // A badge 10px above the divider, unchanged itself, casting a sharp shadow 10px down whose
        // colour changes: it lands on the divider's shadow, from the divider's top row.
        elements[badges[index]] = {
          tag: 'i',
          rect: [210, y - 10, 20, 6],
          style: { 'background-color': 'rgb(0, 0, 60)', 'box-shadow': `rgb(0, 0, ${red}) 0px 10px 0px 0px` },
        };
        fill(png, [210, y, 20, 6], [0, 0, red]);
        fill(png, [210, y - 10, 20, 6], [0, 0, 60]);
        continue;
      }
      elements[badges[index]] = { tag: 'i', rect: [210, y, 20, 4], style: { 'background-color': `rgb(0, 0, ${red})` } };
      fill(png, [210, y, 20, 4], [0, 0, red]);
    }
    return { map: makeMap({ elements }), png };
  });
  const fixture = memoryReportFixture(
    t,
    'rules@320',
    sides.map((side) => side.map),
    sides.map((side) => PNG.sync.write(side.png)),
  );
  const result = generateStyleMapReport({ ...fixture, layout: 'visual-first' });
  const { regions } = JSON.parse(fs.readFileSync(result.reportJsonPath, 'utf8')).surfaces[0];
  const group = regions.find((region) => region.paths.includes(SHADOWED[0]));
  const [before, after] = ['before', 'after'].map((side) =>
    PNG.sync.read(fs.readFileSync(path.join(fixture.outDir, group.images[side]))),
  );
  // Written rows on which Before and After differ.
  const changedRows = [];
  for (let row = 0; row < before.height && before.height === after.height; row++) {
    const at = row * before.width * 4;
    const bytes = before.width * 4;
    if (!before.data.subarray(at, at + bytes).equals(after.data.subarray(at, at + bytes))) changedRows.push(row);
  }
  return { size: group.size, changedRows };
}

test("a downscaled moved pair is not kept on a badge's change drawn over a divider's shadow", (t) => {
  // The dividers change nothing visible, so main drops the moved pair, frames no divider and writes
  // its own crop from y=110, halved to 80 × 400: only the second badge, on rows 396 and 397, differs.
  // Kept, the moved pair from y=100 would differ on rows 0 and 399, from the badges alone.
  const report = badgeOnShadowPairReport(t);
  assert.deepEqual(report.size, { w: 80, h: 400 });
  assert.deepEqual(report.changedRows, [396, 397]);
});

test('a badge above the moved crop casts a changed shadow into it: masked, so the pair is not kept on it', (t) => {
  // The first badge, at y=90 to 96, lies above the moved crop, which starts at y=100; its shadow lands
  // on the first divider's own shadow from y=100. The dividers change nothing visible, so main drops
  // the moved pair and writes its own crop from y=110, halved to 80 × 400: only the second badge's
  // shadow differs, on rows 396 and 397. Kept, the moved pair would differ on row 0 too.
  const report = badgeOnShadowPairReport(t, true);
  assert.deepEqual(report.size, { w: 80, h: 400 });
  assert.deepEqual(report.changedRows, [396, 397]);
});

test('a card under scale(.5) whose only change is the outline colour shows its whole ring', (t) => {
  // Stored as transform matrix(0.5, 0, 0, 0.5, 0, 0): a 2px outline 8px out paints 4 to 5px outside
  // the 100 × 40 box on screen, nearer than 8px, so the ring is looked for from 4px out, not 8.
  const report = cardReport(t, 'half-scaled-outline');
  assert.deepEqual(report.pixels(0), [110 * 50 - 108 * 48, 110 * 50 - 108 * 48]);
  assert.match(report.markdown, /Showing one changed card/);
});
