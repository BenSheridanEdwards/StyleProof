import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { PNG } from 'pngjs';
import { generateStructuralStyleMapReportForTesting as generateStyleMapReport } from '../dist/report.js';
import { makeMap, mkTmp, rmTmp, writeCapture } from './helpers.mjs';
import { writeReadableCropCaptures } from './readable-crops-reference-fixture.mjs';

// #1593: the before and after crops are readable. A crop does not cut through the content next to
// the change, is shown no larger than it was captured, and the Where map carries its own label.

const WHITE = [255, 255, 255];
const INK = [20, 20, 20];
const button = 'body > main:nth-child(1) > a:nth-child(2)';

/** A white page: a heading block above a button, the button drawn in `color`. */
function capture(color, [bx, by, bw, bh], heading) {
  const png = new PNG({ width: 800, height: 600 });
  const fill = ([x0, y0, w, h], rgb) => {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) png.data.set([...rgb, 255], (y * 800 + x) * 4);
  };
  fill([0, 0, 800, 600], WHITE);
  fill(heading, INK);
  fill([bx, by, bw, bh], color);
  return png;
}

function report(t, rect, heading = [200, 170, 240, 30]) {
  const root = mkTmp('styleproof-readable-');
  t.after(() => rmTmp(root));
  const sources = [capture([37, 99, 235], rect, heading), capture([124, 58, 237], rect, heading)];
  for (const [i, side] of ['before', 'after'].entries()) {
    const map = makeMap({
      elements: {
        'body > main:nth-child(1)': { tag: 'main', cls: 'hero', rect: [0, 0, 800, 600] },
        [button]: {
          tag: 'a',
          cls: 'btn',
          text: 'Get started',
          rect,
          style: { 'background-color': i ? 'rgb(124, 58, 237)' : 'rgb(37, 99, 235)' },
        },
      },
    });
    writeCapture(path.join(root, side), 'home@800', map, PNG.sync.write(sources[i]));
  }
  const outDir = path.join(root, 'out');
  const result = generateStyleMapReport({
    beforeDir: path.join(root, 'before'),
    afterDir: path.join(root, 'after'),
    outDir,
    layout: 'visual-first',
  });
  const region = JSON.parse(fs.readFileSync(result.reportJsonPath, 'utf8')).surfaces[0].regions[0];
  const crop = (side) => PNG.sync.read(fs.readFileSync(path.join(outDir, region.images[side])));
  const where = fs.readdirSync(path.join(outDir, 'crops')).find((name) => name.endsWith('-where.png'));
  return {
    sources,
    where: PNG.sync.read(fs.readFileSync(path.join(outDir, 'crops', where))),
    crops: [crop('before'), crop('after')],
    md: fs.readFileSync(result.reportMdPath, 'utf8'),
    html: fs.readFileSync(path.join(outDir, 'report.html'), 'utf8'),
  };
}

test('a crop that would cut the heading above the change stops in the plain gap below it', (t) => {
  // The 320x180 window round the button starts at (188, 188): 18 rows into the heading (170..199).
  const { sources, crops } = report(t, [300, 260, 96, 36]);
  for (const [i, crop] of crops.entries()) {
    assert.deepEqual([crop.width, crop.height], [320, 168], 'the top edge moved down to the heading’s end');
    // Unedited: every pixel is the capture's, from (188, 200).
    for (let y = 0; y < crop.height; y++) {
      for (let x = 0; x < crop.width; x++) {
        const a = (y * crop.width + x) * 4;
        const b = ((y + 200) * 800 + x + 188) * 4;
        assert.deepEqual(crop.data.subarray(a, a + 4), sources[i].data.subarray(b, b + 4), `pixel ${x},${y}`);
      }
    }
    // No part of the heading is left in the crop.
    for (let i4 = 0; i4 < crop.width * 20 * 4; i4 += 4) assert.notDeepEqual([...crop.data.subarray(i4, i4 + 3)], INK);
  }
});

test('with nothing to cut, the crop is the 320x180 window as before', (t) => {
  const { crops } = report(t, [300, 260, 96, 36], [200, 20, 240, 30]);
  for (const crop of crops) assert.deepEqual([crop.width, crop.height], [320, 180]);
});

test('the Markdown pair shows a crop at its own width, and never wider than the cell', (t) => {
  // A 320px crop used to be stretched to 340px, which blurs it.
  const small = report(t, [300, 260, 96, 36], [200, 20, 240, 30]);
  assert.match(
    small.md,
    /\| <img src="crops\/home-800-1-before\.png" width="320" alt="Before: [^"]+"> \| <img src="crops\/home-800-1-after\.png" width="320" alt="After: [^"]+"> \|/,
  );
  // A 524px crop (a 500px element with its padding) is scaled down to the 340px cell.
  const wide = report(t, [100, 260, 500, 36], [200, 20, 240, 30]);
  assert.equal(wide.crops[0].width, 524);
  assert.match(wide.md, /-before\.png" width="340" alt="Before: [^"]+"> \| <img [^|]*-after\.png" width="340" /);
});

test('report.html shows each crop at its captured size and gives the Where map its own label', (t) => {
  const { html } = report(t, [300, 260, 96, 36]);
  // The crop's own pixel size is its display size; the stylesheet no longer stretches it to the column.
  assert.match(html, /<img class="shot before" src="[^"]+" width="320" height="168" /);
  assert.match(html, /\nimg\.shot \{ display: block; width: auto; max-width: 100%; height: auto; margin: 0 auto; \}\n/);
  assert.doesNotMatch(html, /\.shot, \.map \{ width: 100%/);
  // "Where" is a label of its own, above the map, in a block that is not a column of the pair.
  assert.match(
    html,
    /<figure class="where"><figcaption><span class="side">Where<\/span> Get started link on home @ 800<\/figcaption><svg /,
  );
  assert.match(html, /\n\.head \{ display: grid; grid-template-columns: minmax\(0, 1fr\) minmax\(0, 320px\); /);
});

test('the Where map does not cut the heading above the change either', (t) => {
  // The map's 213-row window round the button starts at row 172: 2 rows into the heading (170..199).
  // Its top moves up 8 rows to the plain gap above the heading, so the heading is whole.
  const cut = report(t, [300, 260, 96, 36]);
  assert.match(cut.html, /<svg viewBox="0 164 800 221" [^>]*class="map"/);
  assert.deepEqual([cut.where.width, cut.where.height], [400, 111], 'the map is the window at half scale');
  // With the heading out of the way, the window is the one main draws.
  const clear = report(t, [300, 260, 96, 36], [200, 20, 240, 30]);
  assert.match(clear.html, /<svg viewBox="0 172 800 213" [^>]*class="map"/);
  assert.deepEqual([clear.where.width, clear.where.height], [400, 107]);
});

// report.json records each crop's real size. When a crop edge moves, `surfaces[].regions[].size` is
// the new crop file's size, and every other field is what main writes for the same captures.
test('report.json records the crop’s new size, and every other field is main’s', (t) => {
  const root = mkTmp('styleproof-readable-json-');
  t.after(() => rmTmp(root));
  const outDir = path.join(root, 'out');
  const result = generateStyleMapReport({ ...writeReadableCropCaptures(root), outDir, layout: 'visual-first' });
  const json = JSON.parse(fs.readFileSync(result.reportJsonPath, 'utf8'));
  const main = JSON.parse(
    fs.readFileSync(new URL('./fixtures/readable-crops-main-reference/report.json', import.meta.url), 'utf8'),
  );
  const regions = (report) => report.surfaces.flatMap((surface) => surface.regions ?? []);
  assert.equal(regions(json).length, 1);
  for (const [i, region] of regions(json).entries()) {
    for (const side of ['before', 'after']) {
      const png = PNG.sync.read(fs.readFileSync(path.join(outDir, region.images[side])));
      assert.deepEqual(region.size, { w: png.width, h: png.height }, `${side} crop's real size`);
    }
    assert.deepEqual(regions(main)[i].size, { w: 320, h: 180 }, 'main recorded its fixed window');
    assert.notDeepEqual(region.size, regions(main)[i].size, 'the edge moved, so the recorded size moved');
    region.size = regions(main)[i].size;
  }
  assert.deepEqual(json, main);
});

/** A white page `height` tall with ink and coloured blocks, each `[[x, y, w, h], rgb]`. */
function pageWith(height, blocks) {
  const png = new PNG({ width: 800, height });
  png.data.fill(255);
  for (const [[x0, y0, w, h], rgb] of blocks)
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) png.data.set([...rgb, 255], (y * 800 + x) * 4);
  return png;
}

/** Report one surface from captures `[before, after]` (`elements`, `png`), and read its first region's crops. */
/** `path_`: read the region of the changed element at that path (default: the first region). */
function reportOf(t, sides, options = {}, path_ = undefined) {
  const root = mkTmp('styleproof-readable-');
  t.after(() => rmTmp(root));
  for (const [i, side] of ['before', 'after'].entries())
    writeCapture(
      path.join(root, side),
      'home@800',
      makeMap({ elements: sides[i].elements }),
      PNG.sync.write(sides[i].png),
    );
  const outDir = path.join(root, 'out');
  const result = generateStyleMapReport({
    beforeDir: path.join(root, 'before'),
    afterDir: path.join(root, 'after'),
    outDir,
    layout: 'visual-first',
    ...options,
  });
  const regions = JSON.parse(fs.readFileSync(result.reportJsonPath, 'utf8')).surfaces[0].regions;
  const region = path_ ? regions.find((r) => r.paths?.includes(path_) && r.images?.before) : regions[0];
  const read = (side) => PNG.sync.read(fs.readFileSync(path.join(outDir, region.images[side])));
  return { region, crops: [read('before'), read('after')] };
}

/** The rows of a crop holding a pixel whose red channel is `red`. */
function rowsWith(png, red) {
  const rows = [];
  for (let y = 0; y < png.height; y++)
    for (let x = 0; x < png.width; x++)
      if (png.data[(y * png.width + x) * 4] === red) {
        rows.push(y);
        break;
      }
  return rows;
}

// Two cards change the same way. Card 1 sits at y=5400 on the before page and at y=80 on the after
// page, so each side is cut at its own place. A dark block starts 30px below card 1.
for (const blockOn of ['after', 'both']) {
  test(`a pair cut at each side's own place is snapped as one window (block on ${blockOn})`, (t) => {
    const INK = [20, 20, 20];
    const cards = [
      [
        [224, 5400, 100, 40],
        [224, 3010, 100, 30],
      ],
      [
        [224, 80, 100, 40],
        [224, 3010, 100, 30],
      ],
    ];
    const block = [
      [150, 5470, 200, 80],
      [150, 150, 200, 80],
    ];
    const side = (i) => {
      const red = i ? 150 : 100;
      const blocks = cards[i].map((rect) => [rect, [red, 0, 0]]);
      if (i || blockOn === 'both') blocks.unshift([block[i], INK]);
      const elements = Object.fromEntries(
        cards[i].map((rect, k) => [
          `body > article:nth-child(${k + 1})`,
          { tag: 'article', cls: 'card', rect, style: { 'background-color': `rgb(${red}, 0, 0)` } },
        ]),
      );
      return { elements, png: pageWith([7500, 5200][i], blocks) };
    };
    const { region, crops } = reportOf(t, [side(0), side(1)]);
    const [before, after] = crops;
    // One size, the card at one offset, and the size report.json records has no second size.
    assert.deepEqual([before.width, before.height], [after.width, after.height]);
    assert.equal(rowsWith(before, 100)[0], rowsWith(after, 150)[0], 'the card sits on the same row of both crops');
    assert.deepEqual(region.size, { w: after.width, h: after.height });
    // No edge runs through the block: each crop holds all of it or none of it.
    for (const crop of crops) assert.ok([0, 80].includes(rowsWith(crop, 20).length), `${rowsWith(crop, 20).length}`);
    if (blockOn === 'both') assert.equal(rowsWith(after, 20).length, 0, 'the edge moved in to the plain gap');
  });
}

// The button moves 190px right. Main's 320x180 window round its new place holds the right 18 columns of
// its old place on the before screenshot (648 of its 3456 pixels); no edge may move in past them.
test('an edge never moves in past where the element was on the before screenshot', (t) => {
  const button = 'body > main:nth-child(1) > a:nth-child(2)';
  const BLUE = [37, 99, 235];
  const PURPLE = [124, 58, 237];
  const rects = [
    [230, 260, 96, 36],
    [420, 260, 96, 36],
  ];
  const side = (i) => ({
    elements: {
      'body > main:nth-child(1)': { tag: 'main', cls: 'hero', rect: [0, 0, 800, 600] },
      [button]: {
        tag: 'a',
        cls: 'btn',
        text: 'Get started',
        rect: rects[i],
        style: { 'background-color': `rgb(${(i ? PURPLE : BLUE).join(', ')})` },
      },
    },
    png: pageWith(600, [[rects[i], i ? PURPLE : BLUE]]),
  });
  const { crops } = reportOf(t, [side(0), side(1)]);
  const count = (png, [r, g, b]) => {
    let n = 0;
    for (let i = 0; i < png.data.length; i += 4)
      if (png.data[i] === r && png.data[i + 1] === g && png.data[i + 2] === b) n++;
    return n;
  };
  assert.ok(count(crops[0], BLUE) >= 648, `the before crop holds ${count(crops[0], BLUE)} button pixels`);
  assert.equal(count(crops[1], PURPLE), 96 * 36);
});

// The crop keeps the changed element with its padding, not only the element's middle: a heading
// that ends inside the button's 12px padding leaves no plain line an edge may move in to.
test('an edge never moves in past the changed element’s padding', (t) => {
  const { crops } = report(t, [300, 260, 96, 36], [200, 100, 240, 151]);
  for (const crop of crops) assert.deepEqual([crop.width, crop.height], [320, 180]);
});

// A skip link or screen-reader text: on the page before, off it to the left or above after, with the
// pixels inside the crop the same on both sides and no plain line in reach. The report is written,
// and each crop is main's 320x180 window at the page's top-left corner.
for (const [direction, rects, background] of [
  [
    'left',
    [
      [100, 0, 120, 30],
      [-9999, 0, 120, 30],
    ],
    [
      [
        [0, 0, 800, 60],
        [17, 24, 39],
      ],
      [
        [0, 280, 800, 80],
        [17, 24, 39],
      ],
    ],
  ],
  [
    'above',
    [
      [100, 0, 120, 30],
      [100, -500, 120, 30],
    ],
    [
      [
        [0, 0, 100, 600],
        [200, 200, 200],
      ],
    ],
  ],
]) {
  test(`a changed element off the page ${direction} after is cropped as main crops it`, (t) => {
    const link = 'body > main:nth-child(1) > a:nth-child(1)';
    const png = pageWith(600, background);
    const side = (i) => ({
      elements: {
        'body > main:nth-child(1)': { tag: 'main', cls: 'page', rect: [0, 0, 800, 600] },
        [link]: {
          tag: 'a',
          cls: 'skip',
          text: 'Skip to content',
          rect: rects[i],
          style: { color: i ? 'rgb(124, 58, 237)' : 'rgb(37, 99, 235)' },
        },
      },
      png,
    });
    const { region, crops } = reportOf(t, [side(0), side(1)]);
    assert.deepEqual(region.size, { w: 320, h: 180 });
    for (const crop of crops) {
      assert.deepEqual([crop.width, crop.height], [320, 180]);
      for (let y = 0; y < crop.height; y++) {
        const a = crop.data.subarray(y * 320 * 4, (y + 1) * 320 * 4);
        const b = png.data.subarray(y * 800 * 4, (y * 800 + 320) * 4);
        assert.ok(a.equals(b), `row ${y} is the page's own`);
      }
    }
  });
}

/** Pixels of a crop in colour `rgb`. */
function countOf(png, [r, g, b]) {
  let n = 0;
  for (let i = 0; i < png.data.length; i += 4)
    if (png.data[i] === r && png.data[i + 1] === g && png.data[i + 2] === b) n++;
  return n;
}

// A button moves right and turns purple; on the after page a new button that looks as the first one
// did sits at its old place, so nothing differs there. The element's box on each side is kept: the
// before crop holds the old place as main's crop does (3168 of its 3456 pixels), not none of it.
test('the before crop keeps where the element was even when that place looks the same after', (t) => {
  const button = 'body > main:nth-child(1) > a:nth-child(2)';
  const BLUE = [37, 99, 235];
  const PURPLE = [124, 58, 237];
  const OLD = [300, 260, 96, 36];
  const NEW = [420, 260, 96, 36];
  const style = (c) => ({ 'background-color': `rgb(${c.join(', ')})` });
  const side = (i) => {
    const elements = {
      'body > main:nth-child(1)': { tag: 'main', cls: 'hero', rect: [0, 0, 800, 600] },
      [button]: { tag: 'a', cls: 'btn', text: 'Get started', rect: i ? NEW : OLD, style: style(i ? PURPLE : BLUE) },
    };
    if (i)
      elements['body > main:nth-child(1) > a:nth-child(3)'] = {
        tag: 'a',
        cls: 'btn',
        text: 'Learn more',
        rect: OLD,
        style: style(BLUE),
      };
    const blocks = [
      [
        [150, 260, 150, 36],
        [20, 20, 20],
      ],
      [OLD, BLUE],
    ];
    if (i) blocks.push([NEW, PURPLE]);
    return { elements, png: pageWith(600, blocks) };
  };
  const { crops } = reportOf(t, [side(0), side(1)], {}, button);
  assert.ok(countOf(crops[0], BLUE) >= 3168, `the before crop holds ${countOf(crops[0], BLUE)} of the button's pixels`);
  assert.equal(countOf(crops[1], PURPLE), 96 * 36);
});

// A crop size that is not a whole number (--min-width 320.5, --pad 12.25, or a fractional rect in a
// map) is cut as main cuts it, down to the pixel, and the report is written.
for (const [name, options, rect, size] of [
  ['--min-width 320.5', { minWidth: 320.5 }, [100, 40, 120, 30], { w: 320, h: 180 }],
  ['--min-width 400.5', { minWidth: 400.5 }, [100, 40, 120, 30], { w: 400, h: 180 }],
  ['--pad 12.25 with a wide element', { pad: 12.25 }, [100, 40, 400, 30], { w: 424, h: 180 }],
  ['a fractional rect width', {}, [100, 40, 400.5, 30], { w: 424, h: 180 }],
]) {
  test(`a crop size that is not a whole number is cut down to the pixel (${name})`, (t) => {
    const side = (i) => ({
      elements: {
        'body > main:nth-child(1)': { tag: 'main', cls: 'page', rect: [0, 0, 800, 600] },
        'body > main:nth-child(1) > a:nth-child(1)': {
          tag: 'a',
          cls: 'btn',
          text: 'Go',
          rect,
          style: { color: i ? 'rgb(124, 58, 237)' : 'rgb(37, 99, 235)' },
        },
      },
      png: pageWith(600, []),
    });
    const { region, crops } = reportOf(t, [side(0), side(1)], options);
    assert.deepEqual(region.size, size);
    for (const crop of crops) assert.deepEqual([crop.width, crop.height], [size.w, size.h]);
  });
}

// The per-side pair keeps the member's box on each side. Two cards shrink from 100 to 99 pixels wide
// the same way; card 1 sits far down the before page and near the top of the after page, so each side
// is cut at its own place. Read at its offset, the before box is one column wider than the after box;
// busy columns from that column on leave the right edge no plain place outside the two
// boxes, so it stays where it was rather than cut the before box's last column.
test('a pair cut at each side’s own place keeps the member’s box on both sides', (t) => {
  // Busy columns that repeat every 8 rows, so they are the same at each side's place (5320 rows apart).
  const busyCols = (png, from, to) => {
    for (let y = 0; y < png.height; y++)
      for (let x = from; x <= to; x++) png.data.set([x % 256, (y % 8) * 30, 90, 255], (y * 800 + x) * 4);
  };
  const cards = [
    [
      [224, 5400, 100, 40],
      [224, 3010, 100, 30],
    ],
    [
      [224, 80, 99, 40],
      [224, 3010, 99, 30],
    ],
  ];
  const side = (i) => {
    const red = i ? 150 : 100;
    const png = pageWith(
      [7500, 5200][i],
      cards[i].map((rect) => [rect, [red, 0, 0]]),
    );
    busyCols(png, 335, 560);
    const elements = Object.fromEntries(
      cards[i].map((rect, k) => [
        `body > article:nth-child(${k + 1})`,
        { tag: 'article', cls: 'card', rect, style: { 'background-color': `rgb(${red}, 0, 0)` } },
      ]),
    );
    return { elements, png };
  };
  const { region, crops } = reportOf(t, [side(0), side(1)]);
  // 320 wide: the right edge stays at main's place (with the after box alone kept it moves in to 221).
  for (const crop of crops) assert.deepEqual([crop.width, crop.height], [320, 190]);
  assert.deepEqual(region.size, { w: 320, h: 190 });
});
