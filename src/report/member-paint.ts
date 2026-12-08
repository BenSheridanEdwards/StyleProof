import type { PNG } from 'pngjs';
import type { StyleMap } from '../capture.js';
import type { Box } from './geometry.js';

/** Top-level comma-separated parts of a computed value, keeping commas inside `rgb(…)`. */
function topLevelParts(value: string): string[] {
  const parts = [''];
  let depth = 0;
  for (const char of value) {
    if (char === '(') depth++;
    if (char === ')') depth--;
    if (char === ',' && depth === 0) parts.push('');
    else parts[parts.length - 1] += char;
  }
  return parts;
}

/** A value with every parenthesised part, such as a colour's channels, left out. */
function outsideParentheses(value: string): string {
  let [out, depth] = ['', 0];
  for (const char of value) {
    if (char === '(') depth++;
    if (!depth) out += char;
    if (char === ')') depth--;
  }
  return out;
}

/**
 * Whether a computed colour, or a shadow holding one, paints nothing: its alpha is 0. Chromium
 * stores `transparent`, `#0000`, `rgb(0 0 0 / 0%)` and a `currentcolor` that resolves to one of them
 * as `rgba(0, 0, 0, 0)`, and keeps `/ 0` in `color(…)` or `oklch(…)`.
 */
function invisible(text: string): boolean {
  const colour = /[a-z-]+\(([^)]*)\)/i.exec(text)?.[1];
  if (colour === undefined) return /\btransparent\b/.test(text);
  const channels = colour.split(',');
  const alpha = colour.includes('/') ? colour.split('/')[1] : channels.length === 4 ? channels[3] : undefined;
  return alpha !== undefined && Number.parseFloat(alpha) === 0;
}

/** `box` grown by `by` on every side, or null when that leaves nothing. */
function grown(box: Box, by: number): Box | null {
  const out = { x: box.x - by, y: box.y - by, w: box.w + 2 * by, h: box.h + 2 * by };
  return out.w > 0 && out.h > 0 ? out : null;
}

/**
 * The numbers in a computed value such as `matrix(-1, 0, 0, 1, 0, 0)` or `-1 1`: inside its
 * parentheses when it has them, so the `3` in the name `matrix3d` is never read as a number.
 */
function numbersIn(value: string): number[] {
  const open = value.indexOf('(');
  const inner = open === -1 ? value : value.slice(open + 1, value.lastIndexOf(')'));
  return (inner.match(/-?[\d.]+(?:e-?\d+)?/g) ?? []).map(Number);
}

/** The length of a vector. */
const norm = (vector: number[]): number => Math.sqrt(vector.reduce((sum, n) => sum + n * n, 0));

/**
 * How one element's computed `transform`, `scale` and `rotate` map a shadow's offset: null when they
 * keep it (none, or a pure translate), else the most they stretch a length, which may also turn or
 * flip it.
 */
function ownStretch(value: (prop: string) => string | undefined): number | null {
  const transform = value('transform') ?? 'none';
  const m = numbersIn(transform);
  // matrix(a, b, c, d, tx, ty) and matrix3d's 16 values: the columns that turn or stretch. A
  // matrix3d whose 3 × 3 part is the identity and has no perspective, as translateZ(1px) gives,
  // is a pure translate.
  const is3d = transform.startsWith('matrix3d');
  const columns = is3d
    ? [m.slice(0, 3), m.slice(4, 7), m.slice(8, 11)]
    : transform.startsWith('matrix')
      ? [m.slice(0, 2), m.slice(2, 4)]
      : [];
  const flat = !is3d || [m[3], m[7], m[11]].every((n) => n === 0);
  const identity = flat && columns.every((column, at) => column.every((n, i) => n === (i === at ? 1 : 0)));
  const scale = numbersIn(value('scale') ?? 'none');
  const rotate = value('rotate') ?? 'none';
  if (identity && scale.every((n) => n === 1) && (rotate === 'none' || numbersIn(rotate).every((n) => n === 0)))
    return null;
  // CSS applies `scale`, `rotate` and `transform` together, so their stretches multiply: `scale: 2`
  // with `transform: scale(2)` is 4×. Each is at least 1, so the product bounds the stretch.
  const stretch = columns.reduce((most, column) => Math.max(most, norm(column)), 1);
  return stretch * scale.reduce((most, n) => Math.max(most, Math.abs(n)), 1);
}

/**
 * How the element's own transform and its ancestors' map its shadows: `{ turned: false }` when they
 * keep each shadow's offset, else how much they may stretch it. A flip (`scaleX(-1)`), a rotation
 * or a mirrored ancestor can point the offset anywhere, so its direction is not trusted (#1466).
 */
function turnOf(map: StyleMap, path: string): { turned: boolean; stretch: number } {
  const parts = path.split(' > ');
  let [turned, stretch] = [false, 1];
  for (let end = parts.length; end > 0; end--) {
    const entry = map.elements[parts.slice(0, end).join(' > ')];
    if (!entry) continue;
    const own = ownStretch((prop) => entry.style[prop] ?? map.defaults[entry.tag]?.[prop]);
    if (own === null) continue;
    [turned, stretch] = [true, stretch * own];
  }
  return { turned, stretch };
}

/**
 * The box one outer computed shadow (`rgb(…) 2px 4px 6px 0px`) paints; an inset shadow paints inside.
 * Under a transform that may turn the offset, the box grows by the whole offset, blur and spread on
 * every side, stretched as the transform stretches lengths.
 */
function shadowBox(border: Box, shadow: string, turn: { turned: boolean; stretch: number }): Box | null {
  // A shadow that paints nothing on this side gives no box, so it masks nothing.
  if (invisible(shadow)) return null;
  const words = outsideParentheses(shadow).trim().split(/\s+/);
  const lengths = words.filter((word) => /^-?[\d.]+(?:e-?\d+)?px$/.test(word)).map(Number.parseFloat);
  if (words.includes('inset') || lengths.length < 2) return null;
  const [x, y, blur = 0, spread = 0] = lengths;
  const reach = Math.max(0, blur) + spread;
  if (turn.turned) return grown(border, Math.ceil(turn.stretch * (norm([x, y]) + reach)));
  return grown({ ...border, x: border.x + x, y: border.y + y }, Math.ceil(reach));
}

/**
 * How far an element's outline reaches past its border box, in CSS pixels, or 0 when it paints
 * nothing on this side: style `none` or `hidden`, width 0, or a colour whose alpha is 0. A box that
 * paints nothing gives no painted box, so it is neither counted nor masked; one that paints on
 * only one side gives a box on that side, which counts there (#1466).
 */
function outlineReach(value: (prop: string) => string | undefined): { reach: number; offset: number } {
  const style = value('outline-style') ?? 'none';
  const width = Number.parseFloat(value('outline-width') ?? '') || 0;
  const offset = Number.parseFloat(value('outline-offset') ?? '') || 0;
  if (style === 'none' || style === 'hidden' || width <= 0 || invisible(value('outline-color') ?? '')) {
    return { reach: 0, offset };
  }
  return { reach: width + offset, offset };
}

/**
 * `outer` less `hole`, as the strips left around it (top, bottom, left, right): what a ring paints.
 * A painted box is only what paints, so as a mask it never covers the gap inside a ring.
 */
function minus(outer: Box, hole: Box | null): Box[] {
  const cut = hole && clip(hole, outer);
  if (!cut) return [outer];
  const [right, bottom] = [cut.x + cut.w, cut.y + cut.h];
  return [
    { x: outer.x, y: outer.y, w: outer.w, h: cut.y - outer.y },
    { x: outer.x, y: bottom, w: outer.w, h: outer.y + outer.h - bottom },
    { x: outer.x, y: cut.y, w: cut.x - outer.x, h: cut.h },
    { x: right, y: cut.y, w: outer.x + outer.w - right, h: cut.h },
  ].filter((strip) => strip.w > 0 && strip.h > 0);
}

/**
 * The boxes an element paints outside its border box, from its captured styles: its outline
 * (`outline-width` + `outline-offset` out) and each outer `box-shadow`, each kept apart (#1466),
 * and each only where it paints: an outline's ring as strips around the gap inside it, a shadow
 * less the element's own box. A shadow offset away from the element leaves the gap between them
 * unpainted. As a mask, a painted box is never larger than what paints. The border box is
 * already transformed, so under a transform that stretches lengths, as `scale(2)` does, the outline
 * reaches as far out as that stretch takes it.
 */
export function paintedBoxes(map: StyleMap, path: string, border: Box): Box[] {
  const entry = map.elements[path];
  if (!entry) return [];
  const value = (prop: string) => entry.style[prop] ?? map.defaults[entry.tag]?.[prop];
  const outline = outlineReach(value);
  const shadow = value('box-shadow');
  const paints = outline.reach > 0 || (shadow && shadow !== 'none');
  const turn = paints ? turnOf(map, path) : { turned: false, stretch: 1 };
  // An outer shadow is not drawn under its own element: it paints its box less the border box.
  const shadows = shadow && shadow !== 'none' ? topLevelParts(shadow).map((part) => shadowBox(border, part, turn)) : [];
  const shades = shadows.flatMap((box) => (box ? minus(box, border) : []));
  // An outline paints a ring: from `outline-offset` out to its width past that, never the gap inside.
  const outer = outline.reach > 0 ? grown(border, Math.ceil(turn.stretch * outline.reach)) : null;
  const ring = outer ? minus(outer, grown(border, Math.floor(turn.stretch * outline.offset))) : [];
  return ring.concat(shades);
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
