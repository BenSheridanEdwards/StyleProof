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

// A kept box that lies off the window, as when the changed element sits off the page on one side:
// no edge moves in past the window's other side, and nothing is read off the screenshot.
const OUTSIDE = {
  left: (w) => ({ x: w.x - 400, y: w.y + 20, w: 120, h: 30 }),
  right: (w) => ({ x: w.x + w.w + 400, y: w.y + 20, w: 120, h: 30 }),
  above: (w) => ({ x: w.x + 20, y: w.y - 400, w: 120, h: 30 }),
  below: (w) => ({ x: w.x + 20, y: w.y + w.h + 400, w: 120, h: 30 }),
};
for (const [where, at] of [
  ['the page’s top-left corner', { x: 0, y: 0, w: 320, h: 180 }],
  ['lower on the page', WINDOW],
]) {
  for (const [side, outside] of Object.entries(OUTSIDE)) {
    test(`a kept box wholly ${side === 'left' || side === 'right' ? `to the ${side} of` : `${side}`} a window at ${where} moves no edge in`, () => {
      // No plain line anywhere: with nothing kept inside it, the window stays as it was.
      const png = busy(800, 600);
      assert.deepEqual(snapWindow(at, outside(at), [png, png], LIMITS), at);
      // With plain background in reach, an edge still moves out to it, never in.
      const plain = page(800, 600);
      const out = snapWindow(at, outside(at), [plain, plain], LIMITS);
      assert.ok(out.x <= at.x && out.y <= at.y, JSON.stringify(out));
      assert.ok(out.x + out.w >= at.x + at.w && out.y + out.h >= at.y + at.h, JSON.stringify(out));
    });
  }
}

test('a kept box partly off the window holds its part inside the window', () => {
  // The kept box runs off the window's left side; its part inside the window is x 200..319. A line of
  // ink from x=300 runs out past the right edge: the right edge may not move in past x=319 to clear it,
  // so it moves out to the plain columns after the line instead.
  const png = page(800, 600, [[300, 330, 241, 2]]);
  const out = snapWindow(WINDOW, { x: 100, y: 250, w: 220, h: 40 }, [png, png], LIMITS);
  assert.deepEqual(out, { x: 200, y: 200, w: 347, h: 180 });
});

test('an inward move leaves the crop at least 12 pixels on each side', () => {
  // A 1x1 kept point in a plain band 11 rows tall: moving in, the top and bottom edges would meet the
  // band's ends and leave a crop 11 rows tall; the bottom edge stops before that.
  const png = paint(busy(800, 600), [[0, 300, 800, 11]]);
  const out = snapWindow(WINDOW, { x: 350, y: 305, w: 1, h: 1 }, [png, png], LIMITS);
  assert.ok(out.h >= 12 && out.w >= 12, JSON.stringify(out));
  assert.ok(out.y <= 305 && out.y + out.h - 1 >= 305, 'the kept point stays in');
});

test('screenshots read at offsets keep the window whole when the kept box is off it', () => {
  // The per-side path: each screenshot at its own offset, the kept box to the left of the window.
  const first = busy(800, 600);
  const second = busy(800, 900);
  const sheets = [first, { png: second, dx: 0, dy: 300 }];
  for (const outside of Object.values(OUTSIDE)) {
    assert.deepEqual(snapWindow(WINDOW, outside(WINDOW), sheets, LIMITS), WINDOW);
  }
});

/** A small deterministic random source (mulberry32), so the fuzz below is the same on every run. */
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('fuzz: every snapped window is whole, on the canvas, inside the limits and holds what it must', () => {
  const next = random(1593);
  const int = (lo, hi) => lo + Math.floor(next() * (hi - lo + 1));
  const CASES = 1500;
  for (let n = 0; n < CASES; n++) {
    const [width, height] = [int(60, 260), int(60, 200)];
    const blocks = Array.from({ length: int(0, 6) }, () => [
      int(0, width - 1),
      int(0, height - 1),
      int(1, 80),
      int(1, 60),
    ]).map(([x, y, w, h]) => [x, y, Math.min(w, width - x), Math.min(h, height - y)]);
    const png = page(width, height, blocks);
    const offset = n % 3 === 0 ? { dx: int(0, 20), dy: int(0, 20) } : null;
    const other = offset ? page(width + offset.dx, height + offset.dy, []) : png;
    const sheets = offset ? [png, { png: other, ...offset }] : [png, png];
    const w = int(12, width);
    const h = int(12, height);
    // One in four windows has a fractional size, as --min-width 320.5 or --pad 12.25 gives.
    const frac = n % 4 === 1 ? next() : 0;
    const window = { x: int(0, width - w), y: int(0, height - h), w: w - frac, h: h - frac };
    // The kept box anywhere: inside, across an edge, off the window, off the screenshot.
    const keep = { x: int(-300, width + 300), y: int(-300, height + 300), w: int(1, 200), h: int(1, 150) };
    const limits = { maxW: int(w, 400), maxH: int(h, 300), maxArea: int(w * h, 400 * 300) };
    const out = snapWindow(window, keep, sheets, limits);
    // The window in whole pixels: a fractional size is cut down to the pixel.
    const start = { x: window.x, y: window.y, w: Math.floor(window.w), h: Math.floor(window.h) };
    const label = JSON.stringify({ n, window, keep, limits, out });
    assert.ok([out.x, out.y, out.w, out.h].every(Number.isInteger) && out.w >= 1 && out.h >= 1, label);
    assert.ok(out.x >= 0 && out.y >= 0 && out.x + out.w <= width && out.y + out.h <= height, label);
    assert.ok(out.w <= limits.maxW && out.h <= limits.maxH && out.w * out.h <= limits.maxArea, label);
    // The kept box, as far as it lies inside the window, stays inside the result.
    const kx0 = Math.max(start.x, Math.floor(keep.x));
    const ky0 = Math.max(start.y, Math.floor(keep.y));
    const kx1 = Math.min(start.x + start.w, Math.ceil(keep.x + keep.w));
    const ky1 = Math.min(start.y + start.h, Math.ceil(keep.y + keep.h));
    if (kx0 < kx1 && ky0 < ky1)
      assert.ok(out.x <= kx0 && out.y <= ky0 && out.x + out.w >= kx1 && out.y + out.h >= ky1, label);
    else
      assert.ok(
        out.x <= start.x &&
          out.y <= start.y &&
          out.x + out.w >= start.x + start.w &&
          out.y + out.h >= start.y + start.h,
        `nothing kept inside the window, so no edge moved in: ${label}`,
      );
    assert.deepEqual(snapWindow(window, keep, sheets, limits), out, label);
  }
});

/** A white page with full-width busy row bands and full-height busy column bands, each `[first, last]`. */
function banded(rows, cols) {
  const png = page(800, 700);
  const set = (x, y) => png.data.set([x % 256, y % 256, (x + y) % 256, 255], (y * 800 + x) * 4);
  for (const [a, b] of rows) for (let y = a; y <= b; y++) for (let x = 0; x < 800; x++) set(x, y);
  for (const [a, b] of cols) for (let x = a; x <= b; x++) for (let y = 0; y < 700; y++) set(x, y);
  return png;
}

// The 12-line floor, on each edge: with plain background only past the floor inside the window, each
// edge moves out to plain background 30 lines away instead of in to a crop 11 lines across.
for (const [edge, window, keep, rows, cols, expected] of [
  [
    'top',
    { x: 200, y: 300, w: 320, h: 20 },
    { x: 350, y: 318, w: 1, h: 1 },
    [[276, 308]],
    [],
    { x: 200, y: 270, w: 320, h: 50 },
  ],
  [
    'bottom',
    { x: 200, y: 300, w: 320, h: 20 },
    { x: 350, y: 300, w: 1, h: 1 },
    [[311, 343]],
    [],
    { x: 200, y: 300, w: 320, h: 50 },
  ],
  [
    'left',
    { x: 300, y: 200, w: 20, h: 180 },
    { x: 318, y: 350, w: 1, h: 1 },
    [],
    [[276, 308]],
    { x: 270, y: 200, w: 50, h: 180 },
  ],
  [
    'right',
    { x: 300, y: 200, w: 20, h: 180 },
    { x: 300, y: 350, w: 1, h: 1 },
    [],
    [[311, 343]],
    { x: 300, y: 200, w: 50, h: 180 },
  ],
]) {
  test(`the ${edge} edge does not move in to leave a crop 11 lines across`, () => {
    const png = banded(rows, cols);
    assert.deepEqual(snapWindow(window, keep, [png, png], LIMITS), expected);
  });
}

test('an edge may move in to leave a crop exactly 12 lines across', () => {
  const png = banded([[276, 307]], []);
  const out = snapWindow({ x: 200, y: 300, w: 320, h: 20 }, { x: 350, y: 318, w: 1, h: 1 }, [png, png], LIMITS);
  assert.deepEqual(out, { x: 200, y: 308, w: 320, h: 12 });
});

test('a result under the floor once edges have gone back is the starting window', () => {
  // The bottom edge first moves out, the top edge moves in to 12 lines above it, then the bottom
  // edge goes back: 10 lines would be left, so the window is the one it started as.
  // A grey bar at rows 100..110, black blocks at columns 0..9 over rows 0..139 and 150..219 (painted
  // over the bar), and the element at [90, 146, 21, 3].
  const png = paint(page(150, 220), [[0, 100, 150, 11]], [128, 128, 128]);
  paint(
    png,
    [
      [0, 0, 10, 140],
      [0, 150, 10, 70],
    ],
    [0, 0, 0],
  );
  paint(png, [[90, 146, 21, 3]], [200, 0, 0]);
  const window = { x: 20, y: 50, w: 130, h: 100 };
  const out = snapWindow(window, { x: 90, y: 140, w: 20, h: 8 }, [png], LIMITS);
  assert.ok(out.w >= 12 && out.h >= 12, JSON.stringify(out));
  assert.deepEqual(out, window);
});

// #1606: checks no test held, each found by removing the line and searching for a page that then differs.

test('taking one edge back can uncover content at another, and that one goes back too', () => {
  const png = page(160, 160, [
    [110, 25, 6, 60],
    [88, 97, 51, 1],
    [105, 95, 5, 65],
    [9, 90, 28, 6],
    [54, 89, 73, 1],
  ]);
  const out = snapWindow({ x: 59, y: 40, w: 56, h: 58 }, { x: 81, y: 63, w: 4, h: 4 }, [png], LIMITS);
  // The bottom edge goes back to row 97, where the line at [88..138, 97] runs through the right edge's
  // new place, so the right edge goes back to 114 as well. The left and top edges keep their moves.
  assert.deepEqual(out, { x: 48, y: 19, w: 67, h: 79 });
});

test('a window that is past the area limit once an edge has gone back is the starting window', () => {
  const png = page(160, 160, [
    [32, 70, 51, 4],
    [86, 0, 4, 44],
    [99, 44, 2, 63],
  ]);
  const window = { x: 57, y: 45, w: 43, h: 45 };
  const out = snapWindow(window, { x: 86, y: 74, w: 4, h: 4 }, [png], { ...LIMITS, maxArea: 43 * 45 });
  assert.deepEqual(out, window);
});

test('the canvas of a screenshot read at an offset starts at that offset, not at 0', () => {
  const left = page(141, 124, [[2, 18, 48, 8]]);
  // The page's own left edge is window column -10: the window may move out to it.
  assert.deepEqual(
    snapWindow({ x: 3, y: 5, w: 60, h: 73 }, { x: 19, y: 13, w: 4, h: 4 }, [{ png: left, dx: 10, dy: 0 }], LIMITS),
    { x: -10, y: 5, w: 73, h: 73 },
  );
  const top = page(156, 130, [[4, 51, 39, 8]]);
  // The window starts above row 0 and is still on the page, so its left edge moves in off the block.
  assert.deepEqual(
    snapWindow({ x: 39, y: -4, w: 73, h: 57 }, { x: 67, y: 35, w: 4, h: 4 }, [{ png: top, dx: 0, dy: 9 }], {
      maxW: 90,
      maxH: 70,
      maxArea: 4956,
    }),
    { x: 43, y: -4, w: 69, h: 60 },
  );
});
