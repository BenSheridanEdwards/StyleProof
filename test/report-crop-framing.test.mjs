import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { reportCommentSummary } from '../dist/report-comment.js';
import { generateStyleMapReport as generateStyleMapReportWithoutLayoutDefault } from '../dist/report.js';
import { withLegacyReportLayout } from './with-legacy-report-layout.mjs';
import { makeMap, mkTmp, memoryReportFixture, rmTmp, solidPng, writeCapture } from './helpers.mjs';

const generateStyleMapReport = withLegacyReportLayout(generateStyleMapReportWithoutLayoutDefault);

// QA1-05: a small changed element is framed on its enclosing card, so the crop does not
// cut the card's text in half, and the crop is still an untouched rectangle of the capture.
const card = 'body > main:nth-child(1) > article:nth-child(1)';
const title = `${card} > h2:nth-child(1)`;

const tallGroup = [
  [24, 80, 100, 40],
  [24, 3010, 100, 30],
];

function groupedReport(t, beforeBoxes, afterBoxes, { hiddenFirst = false, button = false, variant } = {}) {
  const tag =
    variant === 'noun'
      ? 'textarea'
      : variant?.startsWith('hover') || variant === 'fixed'
        ? 'button'
        : variant === 'context'
          ? 'h2'
          : 'article';
  const member = (index) =>
    `body > ${['opacity', 'opacity-badge', 'hover-moved-opacity', 'clipped', 'scroller', 'expanded', 'fixed'].includes(variant) && index === 0 ? 'div:nth-child(1) > ' : variant === 'context' ? 'article:nth-child(1) > ' : ''}${tag}:nth-child(${index + 1})`;
  const map = (red, boxes) =>
    makeMap({
      states: variant?.startsWith('hover')
        ? Object.fromEntries(
            boxes.map((_, index) => [
              member(index),
              {
                hover: { [member(index)]: { 'background-color': `rgb(${red}, 0, 0)` } },
              },
            ]),
          )
        : {},
      elements: {
        ...(['opacity', 'opacity-badge', 'hover-moved-opacity'].includes(variant)
          ? {
              'body > div:nth-child(1)': { rect: [0, 0, 320, 1000], style: { opacity: '0' } },
            }
          : {}),
        ...(['clipped', 'fixed'].includes(variant)
          ? { 'body > div:nth-child(1)': { rect: [0, 0, 320, 50], style: { 'overflow-y': 'hidden' } } }
          : {}),
        ...(['scroller', 'expanded'].includes(variant)
          ? {
              'body > div:nth-child(1)': {
                rect: [0, 0, 100, 200],
                screenshotRect: variant === 'expanded' ? [0, 0, 100, 200] : undefined,
                style: { 'overflow-x': 'auto' },
              },
            }
          : {}),
        ...(variant === 'context' ? { 'body > article:nth-child(1)': { rect: [0, 50, 320, 420] } } : {}),
        ...(variant === 'covered-badge'
          ? {
              'body > span:nth-child(9)': {
                tag: 'span',
                cls: 'badge',
                rect: [24, 80, 100, 40],
                style: { 'background-color': `rgb(${red}, 7, 0)` },
              },
            }
          : {}),
        ...Object.fromEntries(
          boxes.map((rect, index) => [
            member(index),
            {
              tag,
              cls: tag === 'article' ? 'card' : '',
              rect,
              style: {
                'background-color': `rgb(${variant?.startsWith('hover') ? 0 : red}, 0, 0)`,
                ...(variant === 'fixed' ? { position: 'fixed' } : {}),
                ...(variant === 'removed' && red === 150 ? { display: 'none' } : {}),
                visibility:
                  (hiddenFirst && index === 0) || (variant === 'hidden-head' && red === 150) ? 'hidden' : 'visible',
              },
            },
          ]),
        ),
        ...(button
          ? {
              'body > button:nth-child(3)': {
                tag: 'button',
                cls: 'cta',
                rect: [24, 124, 40, 20],
                style: { color: `rgb(0, ${red}, 0)` },
              },
              'body > button:nth-child(4)': {
                tag: 'button',
                cls: 'footer',
                rect: [24, 1550, 40, 20],
                style: { color: `rgb(0, 0, ${red})` },
              },
            }
          : {}),
      },
    });
  const screenshot = (red, boxes, forced = false) => {
    const [width, height] =
      forced && ['hover-unequal', 'hover-moved', 'hover-moved-opacity'].includes(variant)
        ? red === 30
          ? [320, 1500]
          : [1200, 500]
        : [320, ['hover-fit', 'fixed'].includes(variant) ? 160 : variant === 'tall-base' && red === 30 ? 7500 : 5200];
    const png = PNG.sync.read(solidPng(width, height));
    for (const [index, [x, y, width, height]] of boxes.entries()) {
      if (
        ((hiddenFirst ||
          ['opacity', 'opacity-badge', 'hover-moved-opacity', 'clipped', 'scroller', 'expanded'].includes(variant)) &&
          index === 0) ||
        (['removed', 'hidden-head'].includes(variant) && red === 150) ||
        x >= png.width
      )
        continue;
      // Paint only what lands on the canvas, so a clipped card does not wrap onto the next row.
      for (let row = Math.max(0, y); row < Math.min(y + height, png.height); row++) {
        for (let col = Math.max(0, x); col < Math.min(x + width, png.width); col++) {
          png.data.set(
            [variant === 'hover-fit' && !forced ? 0 : variant === 'same-fill' ? 90 : red, index, 0, 255],
            (row * png.width + col) * 4,
          );
        }
      }
    }
    if (variant === 'covered-badge') {
      // An opaque badge that changes colour, laid exactly over the first card.
      for (let y = 80; y < 120; y++) {
        for (let x = 24; x < 124; x++) png.data.set([red, 7, 0, 255], (y * png.width + x) * 4);
      }
    }
    if (['hidden-badge', 'opacity-badge'].includes(variant)) {
      // A separately changing badge painted over the hidden first card's rectangle.
      for (let y = 84; y < 96; y++) {
        for (let x = 28; x < 40; x++) png.data.set([red, 7, 0, 255], (y * png.width + x) * 4);
      }
    }
    if (forced && variant === 'hover-badge') {
      // A badge that changes on hover, painted where the first button sits at rest.
      for (let y = 84; y < 96; y++) {
        for (let x = 28; x < 40; x++) png.data.set([red, 9, 0, 255], (y * png.width + x) * 4);
      }
    }
    if (forced && variant === 'hover-neighbor') {
      for (let y = 64; y < 76; y++) {
        for (let x = 24; x < 36; x++) png.data.set([0, red, 0, 255], (y * png.width + x) * 4);
      }
    }
    return PNG.sync.write(png);
  };
  const fixture = memoryReportFixture(
    t,
    'shop@320',
    [map(30, beforeBoxes), map(150, afterBoxes)],
    [variant === 'missing-before' ? undefined : screenshot(30, beforeBoxes), screenshot(150, afterBoxes)],
  );
  if (variant?.startsWith('hover')) {
    for (const [dir, red, boxes] of [
      [fixture.beforeDir, 30, beforeBoxes],
      [fixture.afterDir, 150, afterBoxes],
    ]) {
      if (['hover-map', 'hover-moved', 'hover-moved-opacity'].includes(variant)) {
        fs.writeFileSync(
          path.join(dir, 'shop@320.hover.json'),
          JSON.stringify(
            map(red, variant.startsWith('hover-moved') ? boxes : boxes.map(([x, y, w, h]) => [x, y + 350, w, h])),
          ),
        );
      }
      fs.writeFileSync(
        path.join(dir, 'shop@320.hover.png'),
        screenshot(
          red,
          ['hover-fit', 'hover-unequal', 'hover-moved', 'hover-moved-opacity'].includes(variant)
            ? boxes
            : boxes.map(([x, y, w, h]) => [x, y + 350, w, h]),
          true,
        ),
      );
    }
  }
  const result = generateStyleMapReport({ ...fixture, layout: 'visual-first' });
  const { regions } = JSON.parse(fs.readFileSync(result.reportJsonPath, 'utf8')).surfaces[0];
  const group = regions.find((region) => region.paths.length === beforeBoxes.length);
  const shownMember = Number(
    hiddenFirst ||
      [
        'opacity',
        'opacity-badge',
        'covered-badge',
        'hover-moved-opacity',
        'clipped',
        'scroller',
        'expanded',
        'offscreen',
      ].includes(variant),
  );
  const pixels = (side, red, member = shownMember) => {
    if (!group.images[side]) return 0;
    const crop = PNG.sync.read(fs.readFileSync(path.join(fixture.outDir, group.images[side])));
    return crop.data.filter(
      (value, index) =>
        index % 4 === 0 &&
        value === red &&
        (['hover-fit', 'hover-unequal'].includes(variant) || crop.data[index + 1] === member),
    ).length;
  };
  return {
    images: group.images,
    size: group.size,
    counts: [pixels('before', 30), pixels('after', 150)],
    secondCounts: [pixels('before', 30, 1), pixels('after', 150, 1)],
    sameFillCounts: [pixels('before', 90), pixels('after', 90)],
    boxes: group.where?.[0]?.boxes,
    markdown: fs.readFileSync(result.reportMdPath, 'utf8'),
    html: fs.readFileSync(path.join(fixture.outDir, 'report.html'), 'utf8'),
    section: fs
      .readFileSync(result.reportMdPath, 'utf8')
      .split(/^### /m)
      .find((part) => part.startsWith('Cards')),
  };
}

test('a tall group shows the whole first changed card and maps both cards', (t) => {
  const report = groupedReport(t, tallGroup, tallGroup);
  assert.deepEqual(report.boxes, tallGroup);
  assert.deepEqual(report.counts, [4000, 4000]);
});

test('a card that moves beyond one crop window is visible on both sides', (t) => {
  const last = [24, 5000, 100, 30];
  const report = groupedReport(t, [tallGroup[0], last], [[24, 2400, 100, 40], last]);
  assert.deepEqual(report.counts, [4000, 4000]);
});

test('a group tall only before still frames the first card on both sides', (t) => {
  const report = groupedReport(
    t,
    [tallGroup[0], [24, 5080, 100, 30]],
    [
      [24, 2400, 100, 40],
      [24, 2490, 100, 30],
    ],
  );
  assert.deepEqual(report.counts, [4000, 4000]);
});

test('the visible caption and both alt texts identify one changed card', (t) => {
  const boxes = [...tallGroup].reverse();
  const report = groupedReport(t, boxes, boxes, { hiddenFirst: true });
  assert.deepEqual(report.counts, [4000, 4000]);
  assert.match(report.section, /^.*<sub>.*one changed card.*<\/sub>.*$/m);
  assert.match(report.section, /alt="Before: one changed card"/);
  assert.match(report.section, /alt="After: one changed card"/);
  assert.match(report.html, /<sub>Showing one changed card\.<\/sub>/);
});

test('the member crop lists the nearby changed button in Also in view', (t) => {
  const report = groupedReport(t, tallGroup, tallGroup, { button: true });
  assert.deepEqual(report.counts, [4000, 4000]);
  assert.match(report.section, /Also in view:.*button\.cta/);
  assert.doesNotMatch(report.section, /Also in view:.*button\.footer/);
  assert.match(report.html, /Also in view:.*button\.cta/);
});

test('cards hidden on head show the first base card and mark both in Where', (t) => {
  const boxes = [
    [24, 850, 100, 40],
    [24, 3100, 100, 30],
  ];
  const report = groupedReport(
    t,
    boxes,
    boxes.map(() => [0, 0, 0, 0]),
    { variant: 'removed' },
  );
  assert.deepEqual({ pixels: report.counts, where: report.boxes }, { pixels: [4000, 0], where: boxes });
});

test('a group hidden on head is ordered by where its members were on base', (t) => {
  const boxes = [
    [24, 3100, 100, 30],
    [24, 850, 100, 40],
  ];
  const report = groupedReport(
    t,
    boxes,
    boxes.map(() => [0, 0, 0, 0]),
    { variant: 'removed' },
  );
  // The card at y=850 is the first one shown, though it is second in the document.
  assert.deepEqual([report.counts[0], report.secondCounts[0]], [0, 4000]);
});

test('a member that moves farther than one crop window without changing its look still counts as changed', (t) => {
  const report = groupedReport(
    t,
    [
      [24, 80, 100, 40],
      [24, 3100, 100, 30],
    ],
    [
      [24, 2400, 100, 40],
      [24, 5000, 100, 30],
    ],
    { variant: 'same-fill' },
  );
  assert.deepEqual(report.sameFillCounts, [4000, 4000]);
});

test('a group hidden on head with its layout kept is ordered by where its members were on base', (t) => {
  const boxes = [
    [24, 3100, 100, 30],
    [24, 850, 100, 40],
  ];
  const report = groupedReport(t, boxes, [...boxes].reverse(), { variant: 'hidden-head' });
  assert.deepEqual([report.counts[0], report.secondCounts[0]], [0, 4000]);
});

test('a hover member that moves outside the area both screenshots share is compared where it is', (t) => {
  // Base hover screenshot 320x1500, head 1200x500: the first card moves from (24, 850) to (600, 80).
  const report = groupedReport(
    t,
    [
      [24, 850, 100, 40],
      [24, 300, 80, 30],
    ],
    [
      [600, 80, 100, 40],
      [24, 300, 80, 30],
    ],
    { variant: 'hover-moved' },
  );
  assert.deepEqual(report.counts, [4000, 4000]);
});

test('an invisible hover member that moves outside the area both screenshots share is not the member shown', (t) => {
  // As above, but the first card sits in a wrapper with opacity 0, so neither screenshot paints it.
  const report = groupedReport(
    t,
    [
      [24, 850, 100, 40],
      [24, 300, 80, 30],
    ],
    [
      [600, 80, 100, 40],
      [24, 300, 80, 30],
    ],
    { variant: 'hover-moved-opacity' },
  );
  assert.deepEqual(report.counts, [2400, 2400]);
});

for (const [variant, x] of [
  ['opacity', 24],
  ['clipped', 24],
  ['offscreen', 400],
]) {
  test(`the first crop skips a member hidden by ${variant}`, (t) => {
    const boxes = [[x, 850, 100, 40], tallGroup[1]];
    assert.deepEqual(groupedReport(t, boxes, boxes, { variant }).counts, [3000, 3000]);
  });
}

test('the first crop skips a card outside a horizontal scrollport', (t) => {
  const boxes = [
    [210, 80, 20, 40],
    [24, 1800, 20, 40],
    [24, 3600, 20, 40],
  ];
  assert.deepEqual(groupedReport(t, boxes, boxes, { variant: 'scroller' }).counts, [800, 800]);
});

test('an expanded capture skips a member whose pixels remain unchanged', (t) => {
  const boxes = [
    [210, 80, 20, 40],
    [24, 1800, 20, 40],
    [24, 3600, 20, 40],
  ];
  const report = groupedReport(t, boxes, boxes, { variant: 'expanded' });
  assert.deepEqual(report.counts, [800, 800]);
  assert.match(report.section, /Showing one changed card/);
});

test('a viewport-fixed button stays visible outside an overflow ancestor', (t) => {
  const boxes = [[24, 100, 80, 30]];
  assert.deepEqual(groupedReport(t, boxes, boxes, { variant: 'fixed' }).counts, [2400, 2400]);
});

test('a grouped hover pair shows both changed buttons when the whole page fits', (t) => {
  const boxes = [
    [24, 30, 80, 30],
    [24, 100, 80, 30],
  ];
  assert.deepEqual(groupedReport(t, boxes, boxes, { variant: 'hover-fit' }).counts, [4800, 4800]);
});

test('unequal hover screenshots still show both changed buttons', (t) => {
  const boxes = [
    [24, 30, 80, 30],
    [24, 100, 80, 30],
  ];
  assert.deepEqual(groupedReport(t, boxes, boxes, { variant: 'hover-unequal' }).counts, [4800, 4800]);
});

test('a grouped section maps known head locations without a screenshot pair', (t) => {
  const report = groupedReport(t, tallGroup, tallGroup, { variant: 'missing-before' });
  assert.deepEqual(report.images, {});
  assert.deepEqual(report.boxes, tallGroup);
});

test('a group outside the canvas keeps the baseline crop without a visibility claim', (t) => {
  const boxes = tallGroup.map(([, y, w, h]) => [400, y, w, h]);
  const report = groupedReport(t, boxes, boxes);
  assert.deepEqual(report.counts, [0, 0]);
  assert.match(report.section, /alt="Before: the first card"/);
  assert.doesNotMatch(report.section, /Showing one changed/);
});

test('a member partly off the canvas keeps the group frame main shows', (t) => {
  const boxes = [
    [24, 80, 100, 40],
    [280, 600, 100, 40],
  ];
  const report = groupedReport(t, boxes, boxes);
  assert.doesNotMatch(report.section, /Showing one changed/);
  assert.ok(report.size.h >= 560, JSON.stringify(report.size));
  // The crop holds the whole first card and the 40 on-canvas columns of the second.
  assert.deepEqual(report.counts, [4000, 4000]);
  assert.deepEqual(report.secondCounts, [1600, 1600]);
});

test('a tall group frames the on-canvas part of a first card that starts left of the canvas', (t) => {
  const boxes = [
    [-20, 80, 100, 40],
    [24, 3100, 100, 30],
  ];
  const report = groupedReport(t, boxes, boxes);
  assert.deepEqual(report.counts, [3200, 3200]);
  assert.deepEqual(report.secondCounts, [0, 0]);
});

test('a first card on each side of unequal screenshots is framed at its own location', (t) => {
  // The base screenshot is 7,500px tall and the head 5,200px: the first card moves from y=5,400 to y=80.
  const report = groupedReport(
    t,
    [
      [24, 5400, 100, 40],
      [24, 3010, 100, 30],
    ],
    [
      [24, 80, 100, 40],
      [24, 3010, 100, 30],
    ],
    { variant: 'tall-base' },
  );
  assert.deepEqual(report.counts, [4000, 4000]);
  assert.deepEqual(report.secondCounts, [0, 0]);
});

test('a tall group frames the on-canvas part of a first card that runs off the canvas', (t) => {
  const boxes = [
    [280, 80, 100, 40],
    [24, 3100, 100, 30],
  ];
  const report = groupedReport(t, boxes, boxes);
  // The pair shows the first card's 40 visible columns, not the second card.
  assert.deepEqual(report.counts, [1600, 1600]);
  assert.deepEqual(report.secondCounts, [0, 0]);
});

test('a changing badge over a hidden member cannot make it the member shown', (t) => {
  const boxes = [
    [24, 80, 100, 40],
    [24, 1600, 100, 40],
    [24, 3100, 100, 30],
  ];
  const report = groupedReport(t, boxes, boxes, { hiddenFirst: true, variant: 'hidden-badge' });
  assert.deepEqual(report.counts, [4000, 4000]);
});

test('a changing badge over a card hidden by its wrapper cannot make it the member shown', (t) => {
  const boxes = [
    [24, 80, 100, 40],
    [24, 1600, 100, 40],
    [24, 3100, 100, 30],
  ];
  const report = groupedReport(t, boxes, boxes, { variant: 'opacity-badge' });
  assert.deepEqual(report.counts, [4000, 4000]);
});

test('an opaque changing element over a card cannot make it the member shown', (t) => {
  const boxes = [
    [24, 80, 100, 40],
    [24, 1600, 100, 40],
    [24, 3100, 100, 30],
  ];
  const report = groupedReport(t, boxes, boxes, { variant: 'covered-badge' });
  assert.deepEqual(report.counts, [4000, 4000]);
});

test('a hidden member keeps its known location on the Where map', (t) => {
  const report = groupedReport(t, tallGroup, tallGroup, { hiddenFirst: true });
  assert.deepEqual(report.boxes, tallGroup);
});

test('a group that fits retains its enclosing card frame', (t) => {
  const boxes = [tallGroup[0], [24, 130, 100, 30]];
  const report = groupedReport(t, boxes, boxes, { variant: 'context' });
  assert.deepEqual(report.size, { w: 320, h: 444 });
});

test('a grouped hover crop uses the locations from the hover capture', (t) => {
  const report = groupedReport(t, tallGroup, tallGroup, { variant: 'hover-map' });
  assert.deepEqual(report.counts, [4000, 4000]);
  assert.match(report.markdown, /Showing one changed button/);
});

test('a nearby changing badge cannot stand in for moved hovered buttons', (t) => {
  const report = groupedReport(t, tallGroup, tallGroup, { variant: 'hover-neighbor' });
  assert.ok(report.images.after);
  assert.doesNotMatch(report.markdown, /Showing one changed/);
});

test('without hover locations, a badge changing where a button sits at rest cannot stand in for it', (t) => {
  const report = groupedReport(t, tallGroup, tallGroup, { variant: 'hover-badge' });
  assert.ok(report.images.after);
  assert.doesNotMatch(report.markdown, /Showing one changed/);
});

test('an invisible card that moves farther than one crop window is not the member shown', (t) => {
  // The first card sits in a wrapper with opacity 0, so its move changes no pixels; the second card changes colour.
  const report = groupedReport(
    t,
    [
      [24, 80, 100, 40],
      [24, 3100, 100, 30],
    ],
    [
      [24, 2400, 100, 40],
      [24, 3100, 100, 30],
    ],
    { variant: 'opacity' },
  );
  assert.deepEqual(report.counts, [3000, 3000]);
});

test('a moved grouped hover change without state geometry keeps the baseline crop and Where map', (t) => {
  const report = groupedReport(t, tallGroup, tallGroup, { variant: 'hover' });
  assert.doesNotMatch(report.markdown, /Showing one changed/);
  assert.deepEqual(report.boxes, tallGroup);
  assert.match(report.markdown, /alt="Before:.*in :hover/);
});

test('a text-only comment drops the member crop caption', (t) => {
  const report = groupedReport(t, tallGroup, tallGroup);
  assert.doesNotMatch(reportCommentSummary(report.markdown), /Showing one changed card/);
});

test('the grouped textarea caption uses the singular text box', (t) => {
  const report = groupedReport(t, tallGroup, tallGroup, { variant: 'noun' });
  assert.match(report.markdown, /Showing one changed text box\./);
});

function capture(seed) {
  const png = new PNG({ width: 1280, height: 600 });
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++)
      png.data.set([(x + seed) % 256, y % 256, (x * y) % 256, 255], (y * 1280 + x) * 4);
  }
  return png;
}

test('a small changed element is cropped on its enclosing card, pixel for pixel', (t) => {
  const root = mkTmp('styleproof-framing-');
  t.after(() => rmTmp(root));
  const sources = [capture(0), capture(40)];
  for (const [i, side] of ['before', 'after'].entries()) {
    const map = makeMap({
      elements: {
        'body > main:nth-child(1)': { tag: 'main', cls: 'page', rect: [0, 0, 1280, 600] },
        [card]: { tag: 'article', cls: 'card', rect: [24, 163, 400, 142] },
        [title]: {
          tag: 'h2',
          cls: 'card-title',
          rect: [41, 186, 350, 23],
          style: { color: i ? 'rgb(150, 30, 60)' : 'rgb(30, 60, 120)' },
        },
      },
    });
    writeCapture(path.join(root, side), 'shop@1280', map, PNG.sync.write(sources[i]));
  }
  const out = path.join(root, 'out');
  const result = generateStyleMapReport({
    beforeDir: path.join(root, 'before'),
    afterDir: path.join(root, 'after'),
    outDir: out,
    layout: 'visual-first',
  });
  const region = JSON.parse(fs.readFileSync(result.reportJsonPath, 'utf8')).surfaces[0].regions[0];
  // The card, padded 12px: 424 × 166, grown to the 180px minimum around its centre → origin (12, 144).
  // This capture has no plain background, so the crop's left edge moves 12px out to the page's own
  // edge, the one place in reach where it cuts through nothing (#1593): 436 × 180 from (0, 144).
  for (const [side, source] of [
    ['before', sources[0]],
    ['after', sources[1]],
  ]) {
    const crop = PNG.sync.read(fs.readFileSync(path.join(out, region.images[side])));
    assert.deepEqual([crop.width, crop.height], [436, 180], `${side} crop frames the whole card`);
    for (let y = 0; y < crop.height; y++) {
      for (let x = 0; x < crop.width; x++) {
        const a = (y * crop.width + x) * 4;
        const b = ((y + 144) * source.width + x) * 4;
        assert.deepEqual(crop.data.subarray(a, a + 4), source.data.subarray(b, b + 4), `${side} pixel ${x},${y}`);
      }
    }
  }
  // The legacy layout frames the same card in one side-by-side composite.
  const legacyOut = path.join(root, 'legacy');
  const legacy = generateStyleMapReport({
    beforeDir: path.join(root, 'before'),
    afterDir: path.join(root, 'after'),
    outDir: legacyOut,
    layout: 'legacy',
  });
  const own = JSON.parse(fs.readFileSync(legacy.reportJsonPath, 'utf8')).surfaces[0].regions[0];
  const crop = PNG.sync.read(fs.readFileSync(path.join(legacyOut, own.images.composite)));
  assert.deepEqual([crop.width, crop.height], [816, 220], 'legacy composite frames the whole card');
});

test('an element as large as the crop window keeps its own frame', (t) => {
  const root = mkTmp('styleproof-framing-own-');
  t.after(() => rmTmp(root));
  for (const [i, side] of ['before', 'after'].entries()) {
    const map = makeMap({
      elements: {
        'body > main:nth-child(1)': { tag: 'main', cls: 'page', rect: [0, 0, 1280, 600] },
        [card]: { tag: 'article', cls: 'card', rect: [24, 163, 400, 300], style: { padding: i ? '24px' : '16px' } },
      },
    });
    writeCapture(path.join(root, side), 'shop@1280', map, PNG.sync.write(capture(i)));
  }
  const out = path.join(root, 'out');
  const result = generateStyleMapReport({
    beforeDir: path.join(root, 'before'),
    afterDir: path.join(root, 'after'),
    outDir: out,
    layout: 'visual-first',
  });
  const region = JSON.parse(fs.readFileSync(result.reportJsonPath, 'utf8')).surfaces[0].regions[0];
  const crop = PNG.sync.read(fs.readFileSync(path.join(out, region.images.after)));
  // The card with its padding, and 12px more to the page's left edge (no plain background in reach).
  assert.deepEqual([crop.width, crop.height], [436, 324]);
});
