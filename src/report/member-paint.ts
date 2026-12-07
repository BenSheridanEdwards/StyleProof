import type { PNG } from 'pngjs';
import type { ElementEntry, StyleMap } from '../capture.js';
import type { Box } from './geometry.js';

/** Top-level comma-separated parts of a computed value, keeping commas inside `rgb(…)`. */
function topLevelParts(value: string): string[] {
  const parts = [''];
  let depth = 0;
  for (const char of value) {
    if (char === '(') depth++;
    if (char === ')') depth--;
    if (char === ',' && depth === 0) parts.push('');
    else parts[parts.length - 1] += depth || char === ')' ? '' : char;
  }
  return parts;
}

/** `box` grown by `by` on every side, or null when that leaves nothing. */
function grown(box: Box, by: number): Box | null {
  const out = { x: box.x - by, y: box.y - by, w: box.w + 2 * by, h: box.h + 2 * by };
  return out.w > 0 && out.h > 0 ? out : null;
}

/** The box one outer computed shadow (`rgb(…) 2px 4px 6px 0px`) paints; an inset shadow paints inside. */
function shadowBox(border: Box, shadow: string): Box | null {
  const words = shadow.trim().split(/\s+/);
  const lengths = words.filter((word) => /^-?[\d.]+(?:e-?\d+)?px$/.test(word)).map(Number.parseFloat);
  if (words.includes('inset') || lengths.length < 2) return null;
  const [x, y, blur = 0, spread = 0] = lengths;
  const reach = Math.ceil(Math.max(0, blur) + spread);
  return grown({ ...border, x: border.x + x, y: border.y + y }, reach);
}

/**
 * The boxes an element paints outside its border box, from its captured styles: its outline
 * (`outline-width` + `outline-offset` out) and each outer `box-shadow`, each its own box (#1466).
 * A shadow offset away from the element leaves the gap between them unpainted.
 */
export function paintedBoxes(map: StyleMap, entry: ElementEntry | undefined, border: Box): Box[] {
  if (!entry) return [];
  const value = (prop: string) => entry.style[prop] ?? map.defaults[entry.tag]?.[prop];
  const style = value('outline-style');
  const outline =
    style && style !== 'none'
      ? (Number.parseFloat(value('outline-width') ?? '') || 0) + (Number.parseFloat(value('outline-offset') ?? '') || 0)
      : 0;
  const shadow = value('box-shadow');
  const shadows = shadow && shadow !== 'none' ? topLevelParts(shadow).map((part) => shadowBox(border, part)) : [];
  return [outline > 0 ? grown(border, Math.ceil(outline)) : null].concat(shadows).filter((box) => box !== null);
}

/** The part of `box` inside `frame`, or null when they do not meet. */
export function clip(box: Box, frame: Box): Box | null {
  const x = Math.max(box.x, frame.x);
  const y = Math.max(box.y, frame.y);
  const w = Math.min(box.x + box.w, frame.x + frame.w) - x;
  const h = Math.min(box.y + box.h, frame.y + frame.h) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

/** The column spans `[from, to)` of one row that `skip` leaves to compare. */
function openSpans(row: number, from: number, to: number, skip: Box[]): [number, number][] {
  const cuts = skip
    .filter((box) => row >= Math.floor(box.y) && row < Math.ceil(box.y + box.h))
    .map((box): [number, number] => [Math.floor(box.x), Math.ceil(box.x + box.w)])
    .sort((l, r) => l[0] - r[0]);
  const spans: [number, number][] = [];
  let at = from;
  for (const [start, end] of cuts) {
    if (start > at) spans.push([at, Math.min(start, to)]);
    at = Math.max(at, end);
  }
  if (at < to) spans.push([at, to]);
  return spans.filter(([start, end]) => end > start);
}

/**
 * Whether `area` (base coordinates) shows different pixels in `before` than the same area moved by
 * `shift` shows in `after`, outside the `skip` boxes (base coordinates), which another change paints.
 * Rows are compared in place in the decoded screenshots, without copying them.
 */
export function differs(area: Box, shift: [number, number], skip: Box[], before: PNG, after: PNG): boolean {
  const [dx, dy] = shift;
  const x0 = Math.max(0, -dx, Math.floor(area.x));
  const y0 = Math.max(0, -dy, Math.floor(area.y));
  const x1 = Math.min(before.width, after.width - dx, Math.ceil(area.x + area.w));
  const y1 = Math.min(before.height, after.height - dy, Math.ceil(area.y + area.h));
  const near = skip.filter((box) => box.x < x1 && box.x + box.w > x0 && box.y < y1 && box.y + box.h > y0);
  for (let y = y0; y < y1 && x1 > x0; y++) {
    for (const [from, to] of near.length ? openSpans(y, x0, x1, near) : [[x0, x1]]) {
      const a = (y * before.width + from) * 4;
      const b = ((y + dy) * after.width + from + dx) * 4;
      const bytes = (to - from) * 4;
      if (!before.data.subarray(a, a + bytes).equals(after.data.subarray(b, b + bytes))) return true;
    }
  }
  return false;
}
