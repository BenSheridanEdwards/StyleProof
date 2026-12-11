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
