import type { PNG } from 'pngjs';
import type { Box } from './geometry.js';

/** Plain lines a snapped edge keeps between itself and the nearest content. */
const QUIET = 6;
/** How far an edge may move outwards to reach plain background: this share of the crop's size on that axis… */
const REACH_SHARE = 0.3;
/** …and at least this many pixels. */
const MIN_REACH = 48;
/** Moving one edge can uncover content at another, so the edges are settled a bounded number of times. */
const PASSES = 3;

export type SnapLimits = { maxW: number; maxH: number; maxArea: number };

/**
 * A screenshot as the window sees it: window point (x, y) is this screenshot's pixel (x + dx, y + dy).
 * A pair cut at each side's own place reads each side at its own offset, so both crops are one window.
 */
export type Sheet = { png: PNG; dx: number; dy: number };

const sheetOf = (png: PNG | Sheet): Sheet => ('png' in png ? png : { png, dx: 0, dy: 0 });

/**
 * Whether every pixel of one row (`across`) or column of a sheet, from `from` up to `to`, has one colour.
 * A line not wholly on the sheet is not plain: it is never read.
 */
function plainLine({ png, dx, dy }: Sheet, across: boolean, at: number, from: number, to: number): boolean {
  const [lines, length, shift, alongShift] = across ? [png.height, png.width, dy, dx] : [png.width, png.height, dx, dy];
  if (at + shift < 0 || at + shift >= lines || from + alongShift < 0 || to + alongShift > length) return false;
  const offset = (along: number) =>
    (across ? (at + dy) * png.width + along + dx : (along + dy) * png.width + at + dx) * 4;
  const first = png.data.readUInt32LE(offset(from));
  for (let along = from + 1; along < to; along++) {
    if (png.data.readUInt32LE(offset(along)) !== first) return false;
  }
  return true;
}

type Edge = {
  /** The first line inside the crop at this edge. */
  at: number;
  /** +1 when the crop's inside lies at larger coordinates (top, left), -1 otherwise (bottom, right). */
  inward: 1 | -1;
  /** The canvas line at which this edge cuts nothing: nothing lies beyond it. */
  canvasEnd: number;
  /** How far the edge may move out, and in before it would cut what the crop must hold. */
  out: number;
  in: number;
};

/** Whether an edge at `at` cuts nothing: it is the canvas end, or it and the QUIET - 1 lines inside it are plain. */
function cleanAt(edge: Pick<Edge, 'inward' | 'canvasEnd'>, at: number, plain: (line: number) => boolean): boolean {
  if (at === edge.canvasEnd) return true;
  for (let n = 0; n < QUIET; n++) if (!plain(at + n * edge.inward)) return false;
  return true;
}

/**
 * The nearest place for an edge that cuts through nothing. An equal move in beats a move out; with no
 * such place in reach, the edge stays.
 */
function settle(edge: Edge, plain: (line: number) => boolean): number {
  for (let moved = 0; moved <= Math.max(edge.in, edge.out); moved++) {
    if (moved <= edge.in && cleanAt(edge, edge.at + moved * edge.inward, plain)) return edge.at + moved * edge.inward;
    if (moved > 0 && moved <= edge.out && cleanAt(edge, edge.at - moved * edge.inward, plain))
      return edge.at - moved * edge.inward;
  }
  return edge.at;
}

type Sides = [left: number, top: number, right: number, bottom: number];
type Canvas = { left: number; top: number; right: number; bottom: number };
type PlainIn = (across: boolean, from: number, to: number) => (line: number) => boolean;

/**
 * Move each edge of a crop window to the nearest line of plain background, so the crop does not cut
 * through the text or the component next to the change (#1593). The window always keeps `keep` (the
 * changed element with its padding), stays on the canvas every screenshot shares and inside
 * `limits`; an edge with no plain line in reach stays where it was, and a moved edge that no longer
 * rests on plain background once the others have moved goes back. A pure function of the pixels:
 * the same screenshots give the same window.
 */
export function snapWindow(given: Box, keep: Box, screenshots: Array<PNG | Sheet>, limits: SnapLimits): Box {
  // Whole pixels only, so every line read lies on a screenshot's pixels.
  const window = { x: Math.round(given.x), y: Math.round(given.y), w: Math.floor(given.w), h: Math.floor(given.h) };
  const sheets = screenshots.map(sheetOf);
  // The canvas every sheet covers, in window coordinates.
  const most = (of: (sheet: Sheet) => number) => sheets.reduce((top, sheet) => Math.max(top, of(sheet)), -Infinity);
  const least = (of: (sheet: Sheet) => number) => sheets.reduce((low, sheet) => Math.min(low, of(sheet)), Infinity);
  const canvas: Canvas = {
    left: most((sheet) => -sheet.dx),
    top: most((sheet) => -sheet.dy),
    right: least((sheet) => sheet.png.width - sheet.dx) - 1,
    bottom: least((sheet) => sheet.png.height - sheet.dy) - 1,
  };
  const start: Sides = [window.x, window.y, window.x + window.w - 1, window.y + window.h - 1];
  const fits =
    start[0] >= canvas.left && start[1] >= canvas.top && start[2] <= canvas.right && start[3] <= canvas.bottom;
  if (!fits || window.w < 2 * QUIET || window.h < 2 * QUIET) return window;
  const reach = {
    w: Math.max(MIN_REACH, Math.round(window.w * REACH_SHARE)),
    h: Math.max(MIN_REACH, Math.round(window.h * REACH_SHARE)),
  };
  const plainIn: PlainIn = (across, from, to) => {
    const known = new Map<number, boolean>();
    return (line) => {
      if (!known.has(line))
        known.set(
          line,
          sheets.every((sheet) => plainLine(sheet, across, line, from, to)),
        );
      return known.get(line)!;
    };
  };
  // Moving in, an edge stops at the part of the kept box inside the starting window, and leaves the
  // crop at least 2 * QUIET lines on each side; when the kept box does not meet the starting window,
  // no edge moves in. So an edge never passes the window's other side or leaves the screenshot.
  const kept = clipped(keep, start);
  let [left, top, right, bottom] = start;
  for (let pass = 0; pass < PASSES; pass++) {
    const before = [left, top, right, bottom].join();
    const rows = plainIn(true, left, right + 1);
    const width = right - left + 1;
    const tallest = Math.min(limits.maxH, Math.floor(limits.maxArea / width));
    const grow = (size: number, most: number, room: number, far: number) =>
      Math.max(0, Math.min(far, most - size, room));
    top = settle(
      {
        at: top,
        inward: 1,
        canvasEnd: canvas.top,
        out: grow(bottom - top + 1, tallest, top - canvas.top, reach.h - (start[1] - top)),
        in: inward(kept, [left, top, right, bottom])[1],
      },
      rows,
    );
    bottom = settle(
      {
        at: bottom,
        inward: -1,
        canvasEnd: canvas.bottom,
        out: grow(bottom - top + 1, tallest, canvas.bottom - bottom, reach.h - (bottom - start[3])),
        in: inward(kept, [left, top, right, bottom])[3],
      },
      rows,
    );
    const cols = plainIn(false, top, bottom + 1);
    const height = bottom - top + 1;
    const widest = Math.min(limits.maxW, Math.floor(limits.maxArea / height));
    left = settle(
      {
        at: left,
        inward: 1,
        canvasEnd: canvas.left,
        out: grow(right - left + 1, widest, left - canvas.left, reach.w - (start[0] - left)),
        in: inward(kept, [left, top, right, bottom])[0],
      },
      cols,
    );
    right = settle(
      {
        at: right,
        inward: -1,
        canvasEnd: canvas.right,
        out: grow(right - left + 1, widest, canvas.right - right, reach.w - (right - start[2])),
        in: inward(kept, [left, top, right, bottom])[2],
      },
      cols,
    );
    if ([left, top, right, bottom].join() === before) break;
  }
  const out = checked([left, top, right, bottom], start, canvas, plainIn, limits);
  // The floor holds for the result as well: once edges have gone back, a window under it is the one it started as.
  return out.w < 2 * QUIET || out.h < 2 * QUIET ? window : out;
}

/** The most lines across an inward move may leave short of 2 * QUIET: the crop keeps at least 2 * QUIET. */
const MIN_SIDE = 2 * QUIET - 1;

/**
 * How far each edge of the window `[left, top, right, bottom]` may move in: to the kept part of the
 * starting window, and never leaving the crop under 2 * QUIET lines; not at all when nothing is kept.
 */
function inward(kept: Sides | null, [l, t, r, b]: Sides): Sides {
  if (!kept) return [0, 0, 0, 0];
  return [
    Math.max(0, Math.min(kept[0], r - MIN_SIDE) - l),
    Math.max(0, Math.min(kept[1], b - MIN_SIDE) - t),
    Math.max(0, r - Math.max(kept[2], l + MIN_SIDE)),
    Math.max(0, b - Math.max(kept[3], t + MIN_SIDE)),
  ];
}

/** The lines of `keep` inside the window `[left, top, right, bottom]`, or null when it does not meet it. */
function clipped(keep: Box, [l, t, r, b]: Sides): Sides | null {
  const sides: Sides = [
    Math.max(l, Math.floor(keep.x)),
    Math.max(t, Math.floor(keep.y)),
    Math.min(r, Math.ceil(keep.x + keep.w) - 1),
    Math.min(b, Math.ceil(keep.y + keep.h) - 1),
  ];
  return sides[0] <= sides[2] && sides[1] <= sides[3] ? sides : null;
}

/** Left, top, right, bottom: which canvas end each edge rests on, and whether its line is a row. */
const EDGES = [
  { inward: 1, end: 'left', across: false },
  { inward: 1, end: 'top', across: true },
  { inward: -1, end: 'right', across: false },
  { inward: -1, end: 'bottom', across: true },
] as const;

/**
 * The snapped edges, each move checked against the final window: once every edge has moved, a moved
 * edge must still cut nothing along the other edges as they ended. A move that does not goes back to
 * where the edge started, which can uncover content at another edge, so the check repeats. Each round
 * takes back at least one of the four edges and an edge at its start is never taken back, so four
 * rounds always end with every moved edge clean. A window past the size limits by then is the one it
 * started as.
 */
function checked(sides: Sides, start: Sides, canvas: Canvas, plainIn: PlainIn, limits: SnapLimits): Box {
  const cuts = (at: Sides) =>
    EDGES.flatMap(({ inward, end, across }, i) => {
      if (at[i] === start[i]) return [];
      const plain = across ? plainIn(true, at[0], at[2] + 1) : plainIn(false, at[1], at[3] + 1);
      return cleanAt({ inward, canvasEnd: canvas[end] }, at[i], plain) ? [] : [i];
    });
  const out = [...sides] as Sides;
  for (let round = 0; round < EDGES.length; round++) {
    const bad = cuts(out);
    if (!bad.length) break;
    for (const i of bad) out[i] = start[i];
  }
  const box = ([l, t, r, b]: Sides): Box => ({ x: l, y: t, w: r - l + 1, h: b - t + 1 });
  const final = box(out);
  const tooBig = final.w > limits.maxW || final.h > limits.maxH || final.w * final.h > limits.maxArea;
  return tooBig ? box(start) : final;
}
