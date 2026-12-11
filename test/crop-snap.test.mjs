import assert from 'node:assert/strict';
import test from 'node:test';
import { PNG } from 'pngjs';
import { snapWindow } from '../dist/report/crop-snap.js';

// #1593: a crop window's edges move off the content next to the change, to plain background.

const WHITE = [255, 255, 255];
const INK = [20, 20, 20];
const LIMITS = { maxW: 1280, maxH: 1600, maxArea: 1_024_000 };

/** A white page with ink blocks, each `[x, y, w, h]`. */
function page(width, height, blocks = [], background = WHITE) {
  const png = new PNG({ width, height });
  for (let i = 0; i < width * height; i++) png.data.set([...background, 255], i * 4);
  for (const [bx, by, bw, bh] of blocks) {
    for (let y = by; y < by + bh; y++)
      for (let x = bx; x < bx + bw; x++) png.data.set([...INK, 255], (y * width + x) * 4);
  }
  return png;
}

/** A page with no plain row or column anywhere. */
function busy(width, height) {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) png.data.set([x % 256, y % 256, (x + y) % 256, 255], (y * width + x) * 4);
  return png;
}

const WINDOW = { x: 200, y: 200, w: 320, h: 180 };
const KEEP = { x: 300, y: 260, w: 120, h: 60 };
const BUTTON = [312, 272, 96, 36];

test('on plain background the window stays exactly where it was', () => {
  const png = page(800, 600, [BUTTON]);
  assert.deepEqual(snapWindow(WINDOW, KEEP, [png, png], LIMITS), WINDOW);
});

test('a top edge that cuts a heading moves down past it when that is the shorter move', () => {
  // The heading spans rows 180..209: the window's top (200) cuts it 10 rows from its end.
  const png = page(800, 600, [BUTTON, [220, 180, 200, 30]]);
  const out = snapWindow(WINDOW, KEEP, [png, png], LIMITS);
  assert.deepEqual(out, { x: 200, y: 210, w: 320, h: 170 });
});

test('a top edge that cuts a heading moves up to take it whole when that is the shorter move', () => {
  // The heading spans rows 196..235: 4 rows above the window's top, 36 below it.
  const png = page(800, 600, [BUTTON, [220, 196, 200, 40]]);
  const out = snapWindow(WINDOW, KEEP, [png, png], LIMITS);
  // Six plain rows stay between the edge and the heading.
  assert.deepEqual(out, { x: 200, y: 190, w: 320, h: 190 });
});

test('a right edge that cuts a line of text moves out to its end, and the other edges stay', () => {
  // A line of text from x=220 to x=539: the window's right edge (519) cuts it 20 columns from its end.
  const png = page(800, 600, [BUTTON, [220, 230, 320, 16]]);
  const out = snapWindow(WINDOW, KEEP, [png, png], LIMITS);
  assert.deepEqual(out, { x: 200, y: 200, w: 346, h: 180 });
});

test('each of the four edges settles on its own', () => {
  const png = page(800, 600, [
    BUTTON,
    [330, 190, 40, 20], // cut by the top edge, 10 rows inside
    [330, 370, 40, 20], // cut by the bottom edge, 10 rows inside
    [190, 280, 20, 20], // cut by the left edge, 10 columns inside
    [510, 280, 20, 20], // cut by the right edge, 10 columns inside
  ]);
  assert.deepEqual(snapWindow(WINDOW, KEEP, [png, png], LIMITS), { x: 210, y: 210, w: 300, h: 160 });
});

test('an edge never moves into the changed element it must hold', () => {
  // Content runs from above the window down to the element's own padding: no plain row before `keep`.
  const png = page(800, 600, [BUTTON, [220, 100, 200, 166]]);
  const out = snapWindow(WINDOW, KEEP, [png, png], LIMITS);
  assert.equal(out.y, WINDOW.y, 'no plain row in reach above, none before the element below: the top edge stays');
  assert.ok(out.y <= KEEP.y && out.y + out.h >= KEEP.y + KEEP.h);
});

test('content farther than the reach leaves the edge where it was', () => {
  // A tall block from row 100 to row 259: 100 rows above the top edge (reach is 54), and past `keep` below.
  const png = page(800, 600, [BUTTON, [220, 100, 60, 150]]);
  const out = snapWindow(WINDOW, { ...KEEP, y: 240, h: 80 }, [png, png], LIMITS);
  assert.equal(out.y, WINDOW.y);
});

test('a line must be plain in both screenshots', () => {
  const before = page(800, 600, [BUTTON]);
  // Only the after side has the heading the top edge would cut.
  const after = page(800, 600, [BUTTON, [220, 180, 200, 30]]);
  assert.deepEqual(snapWindow(WINDOW, KEEP, [before, before], LIMITS), WINDOW);
  assert.deepEqual(snapWindow(WINDOW, KEEP, [before, after], LIMITS), { x: 200, y: 210, w: 320, h: 170 });
});

test('each side may have its own background colour', () => {
  const before = page(800, 600, [BUTTON]);
  const after = page(800, 600, [BUTTON], [240, 240, 255]);
  assert.deepEqual(snapWindow(WINDOW, KEEP, [before, after], LIMITS), WINDOW);
});

test('with no plain background, an edge moves to the page edge only when that is in reach', () => {
  const png = busy(800, 600);
  // 60px from the left page edge (reach 96): the left edge moves there. The others have no such place.
  const near = { x: 60, y: 200, w: 320, h: 180 };
  assert.deepEqual(snapWindow(near, { x: 160, y: 260, w: 120, h: 60 }, [png, png], LIMITS), {
    x: 0,
    y: 200,
    w: 380,
    h: 180,
  });
  assert.deepEqual(snapWindow(WINDOW, KEEP, [png, png], LIMITS), WINDOW);
});

test('an edge already on the page edge stays there, whatever lies along it', () => {
  const png = page(800, 600, [[0, 0, 800, 600]]);
  const whole = { x: 0, y: 0, w: 800, h: 600 };
  assert.deepEqual(snapWindow(whole, { x: 300, y: 260, w: 120, h: 60 }, [png, png], LIMITS), whole);
});

test('a window never grows past the size limits', () => {
  // The text the right edge cuts ends 20 columns out, but the crop may not be wider than it is.
  const png = page(800, 600, [BUTTON, [220, 230, 320, 16]]);
  const out = snapWindow(WINDOW, KEEP, [png, png], { ...LIMITS, maxW: 320 });
  assert.ok(out.w <= 320, JSON.stringify(out));
  const area = snapWindow(WINDOW, KEEP, [png, png], { ...LIMITS, maxArea: 320 * 180 });
  assert.ok(area.w * area.h <= 320 * 180, JSON.stringify(area));
});

test('moving one edge out re-settles an edge it uncovers content at', () => {
  // The right edge moves out to take the text whole (to x=545); that brings a block at x=530..544
  // under the top edge, which then moves down past it.
  const png = page(800, 600, [BUTTON, [220, 230, 320, 16], [530, 190, 15, 20]]);
  const out = snapWindow(WINDOW, KEEP, [png, png], LIMITS);
  assert.deepEqual(out, { x: 200, y: 210, w: 351, h: 170 });
});

test('a window off the shared canvas, or too small to judge, is returned as it is', () => {
  const png = page(300, 150, [[10, 10, 20, 20]]);
  assert.deepEqual(snapWindow(WINDOW, KEEP, [png, png], LIMITS), WINDOW);
  const tiny = { x: 10, y: 10, w: 8, h: 8 };
  assert.deepEqual(snapWindow(tiny, tiny, [png, png], LIMITS), tiny);
});

test('the same screenshots give the same window', () => {
  const png = page(800, 600, [BUTTON, [220, 180, 200, 30], [220, 230, 320, 16]]);
  const first = snapWindow(WINDOW, KEEP, [png, png], LIMITS);
  assert.deepEqual(snapWindow({ ...WINDOW }, { ...KEEP }, [png, png], LIMITS), first);
});

/** `png` with each `[x, y, w, h]` painted `rgb`. */
function paint(png, rects, rgb = WHITE) {
  for (const [bx, by, bw, bh] of rects)
    for (let y = by; y < by + bh; y++)
      for (let x = bx; x < bx + bw; x++) png.data.set([...rgb, 255], (y * png.width + x) * 4);
  return png;
}

test('the top and bottom edges move in as far as the kept box, never into it', () => {
  // Only the kept box's own rows are plain: the edges come in to its first and last row.
  const png = paint(busy(800, 600), [[0, 260, 800, 60]]);
  assert.deepEqual(snapWindow(WINDOW, KEEP, [png, png], LIMITS), { x: 200, y: 260, w: 320, h: 60 });
  // Plain only inside the kept box's first and last row: no edge may move in to it.
  const inside = paint(busy(800, 600), [[0, 261, 800, 58]]);
  assert.deepEqual(snapWindow(WINDOW, KEEP, [inside, inside], LIMITS), WINDOW);
});

test('the left and right edges move in as far as the kept box, never into it', () => {
  const png = paint(busy(800, 600), [[300, 0, 120, 600]]);
  assert.deepEqual(snapWindow(WINDOW, KEEP, [png, png], LIMITS), { x: 300, y: 200, w: 120, h: 180 });
  const inside = paint(busy(800, 600), [[301, 0, 118, 600]]);
  assert.deepEqual(snapWindow(WINDOW, KEEP, [inside, inside], LIMITS), WINDOW);
});

test('the height limit, and the area limit on the height, stop an edge moving out', () => {
  // Unlimited, the top edge moves up 10 rows to take the heading (196..235) whole: 190 rows tall.
  const png = page(800, 600, [BUTTON, [220, 196, 200, 40]]);
  assert.deepEqual(snapWindow(WINDOW, KEEP, [png, png], LIMITS), { x: 200, y: 190, w: 320, h: 190 });
  // At most 185 rows, by either limit: it moves down past the heading instead.
  const below = { x: 200, y: 236, w: 320, h: 144 };
  assert.deepEqual(snapWindow(WINDOW, KEEP, [png, png], { ...LIMITS, maxH: 185 }), below);
  assert.deepEqual(snapWindow(WINDOW, KEEP, [png, png], { ...LIMITS, maxArea: 320 * 185 }), below);
});

test('a small window may still move an edge 48 pixels out, and no more', () => {
  // 30% of a 60-row window is 18 rows; the reach is at least 48. A block over the top edge whose
  // plain background starts 45 rows out is reached; one 56 rows out is not.
  const small = { x: 200, y: 200, w: 100, h: 60 };
  const keep = { x: 230, y: 220, w: 40, h: 20 };
  const at = (top) => {
    const png = page(800, 600, [
      [230, 220, 40, 20],
      [200, top, 100, 220 - top],
    ]);
    return snapWindow(small, keep, [png, png], LIMITS);
  };
  assert.deepEqual(at(161), { x: 194, y: 155, w: 112, h: 105 });
  assert.deepEqual(at(150), { x: 194, y: 200, w: 112, h: 60 });
});

test('a moved edge that ends on content another edge uncovered goes back', () => {
  // The left edge moves out to x=188 and uncovers a block that runs down past the window; the
  // bottom edge had moved out to row 403, which runs through that block in the final window.
  const png = page(800, 600, [
    [194, 319, 102, 79],
    [222, 395, 10, 107],
    [618, 191, 110, 15],
  ]);
  const out = snapWindow({ x: 240, y: 210, w: 320, h: 180 }, { x: 340, y: 270, w: 120, h: 60 }, [png, png], LIMITS);
  assert.deepEqual(out, { x: 188, y: 210, w: 372, h: 180 });
});

test('screenshots read at their own offsets are snapped as one window', () => {
  // The same heading, 300 rows lower on the second screenshot: read at that offset, it is cut the
  // same way on both, so the top edge moves down past it on both.
  const first = page(800, 600, [BUTTON, [220, 180, 200, 30]]);
  const second = page(800, 900, [
    [BUTTON[0], BUTTON[1] + 300, BUTTON[2], BUTTON[3]],
    [220, 480, 200, 30],
  ]);
  const out = snapWindow(WINDOW, KEEP, [first, { png: second, dx: 0, dy: 300 }], LIMITS);
  assert.deepEqual(out, { x: 200, y: 210, w: 320, h: 170 });
});
