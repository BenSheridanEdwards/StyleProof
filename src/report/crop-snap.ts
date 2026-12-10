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

/** Whether every pixel of one row (`across`) or column of `png`, from `from` up to `to`, has one colour. */
function plainLine(png: PNG, across: boolean, at: number, from: number, to: number): boolean {
  const offset = (along: number) => (across ? at * png.width + along : along * png.width + at) * 4;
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

/**
 * The nearest place for an edge that cuts through nothing: at the canvas end, or where the edge and
 * the QUIET - 1 lines inside it are plain background. An equal move in beats a move out; with no such
 * place in reach, the edge stays.
 */
function settle(edge: Edge, plain: (line: number) => boolean): number {
  const clean = (at: number): boolean => {
    if (at === edge.canvasEnd) return true;
    for (let n = 0; n < QUIET; n++) if (!plain(at + n * edge.inward)) return false;
    return true;
  };
  for (let moved = 0; moved <= Math.max(edge.in, edge.out); moved++) {
    if (moved <= edge.in && clean(edge.at + moved * edge.inward)) return edge.at + moved * edge.inward;
    if (moved > 0 && moved <= edge.out && clean(edge.at - moved * edge.inward)) return edge.at - moved * edge.inward;
  }
  return edge.at;
}

/**
 * Move each edge of a crop window to the nearest line of plain background, so the crop does not cut
 * through the text or the component next to the change (#1593). The window always keeps `keep` (the
 * changed element with its padding), stays on the canvas both screenshots share and inside
 * `limits`; an edge with no plain line in reach stays where it was. A pure function of the pixels:
 * the same screenshots give the same window.
 */
export function snapWindow(window: Box, keep: Box, pngs: PNG[], limits: SnapLimits): Box {
  const canvasW = pngs.reduce((least, png) => Math.min(least, png.width), Infinity);
  const canvasH = pngs.reduce((least, png) => Math.min(least, png.height), Infinity);
  const fits = window.x >= 0 && window.y >= 0 && window.x + window.w <= canvasW && window.y + window.h <= canvasH;
  if (!fits || window.w < 2 * QUIET || window.h < 2 * QUIET) return window;
  const reach = {
    w: Math.max(MIN_REACH, Math.round(window.w * REACH_SHARE)),
    h: Math.max(MIN_REACH, Math.round(window.h * REACH_SHARE)),
  };
  let [left, top, right, bottom] = [window.x, window.y, window.x + window.w - 1, window.y + window.h - 1];
  const plainIn = (across: boolean, from: number, to: number) => {
    const known = new Map<number, boolean>();
    return (line: number): boolean => {
      if (!known.has(line))
        known.set(
          line,
          pngs.every((png) => plainLine(png, across, line, from, to)),
        );
      return known.get(line)!;
    };
  };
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
        canvasEnd: 0,
        out: grow(bottom - top + 1, tallest, top, reach.h - (window.y - top)),
        in: Math.max(0, Math.floor(keep.y) - top),
      },
      rows,
    );
    bottom = settle(
      {
        at: bottom,
        inward: -1,
        canvasEnd: canvasH - 1,
        out: grow(bottom - top + 1, tallest, canvasH - 1 - bottom, reach.h - (bottom - (window.y + window.h - 1))),
        in: Math.max(0, bottom - (Math.ceil(keep.y + keep.h) - 1)),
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
        canvasEnd: 0,
        out: grow(right - left + 1, widest, left, reach.w - (window.x - left)),
        in: Math.max(0, Math.floor(keep.x) - left),
      },
      cols,
    );
    right = settle(
      {
        at: right,
        inward: -1,
        canvasEnd: canvasW - 1,
        out: grow(right - left + 1, widest, canvasW - 1 - right, reach.w - (right - (window.x + window.w - 1))),
        in: Math.max(0, right - (Math.ceil(keep.x + keep.w) - 1)),
      },
      cols,
    );
    if ([left, top, right, bottom].join() === before) break;
  }
  return { x: left, y: top, w: right - left + 1, h: bottom - top + 1 };
}
