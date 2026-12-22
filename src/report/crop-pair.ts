import { escapeHtmlAttribute } from '../code-span.js';
import type { PNG } from 'pngjs';
import type { Rect } from '../capture.js';
import { pad, union, unionRects, type Box } from './geometry.js';
import { annotateCrop, compositePair, cropPng, cropStem, cutRect, zoomCrop, type Crop } from './png.js';
import { cropBudgetNote, cropBudgetOpen, wouldDownscale, writeBudgetedPair, writeBudgetedPng } from './crop-budget.js';
import { snapWindow, type Sheet } from './crop-snap.js';
import type { RenderCtx } from './shared.js';

/** Relative paths of the images written for one crop region (the report.json sidecar). */
export type CropImages = { composite?: string; annotated?: string; zoom?: string; before?: string; after?: string };

export const MISLEADING_CROP_REASON =
  'The changed element is not visible in the captured page (it is outside the screenshot canvas, hidden at this breakpoint, or background content behind an active modal), so a before/after crop would be misleading.';

/** Why a region has no crop, or undefined when it should have one. */
export function cropNote(region: Box | null, pngA: PNG | null, pngB: PNG | null): string | undefined {
  if (!region) return '_Changed element is not visible in this state (zero-size box) — see the property list._';
  if (pngA && pngB) return `_${MISLEADING_CROP_REASON}_`;
  return '_No screenshots in these capture sets (run captures with `screenshots: true` for side-by-side crops)._';
}

export type CropPairSpec = {
  surface: string;
  /** Crop stem suffix after the surface slug: `3`, `content-2`. */
  suffix: string;
  /** The SAME page rectangle on both sides so the pair lines up like-for-like. */
  box: Box;
  sideBoxes?: [Box, Box];
  pngA: PNG;
  pngB: PNG;
  /** Leaf rects to outline on each side. */
  rectsA: Rect[];
  rectsB: Rect[];
  labels?: { left: string; right: string };
  /** Caption fragments: the annotated suffix, the zoom suffix. */
  captions: { annotated: string; zoom: (factor: number) => string };
  alsoInView?: (windows: [Box, Box]) => string | undefined;
  what?: string;
  skipIdentical?: boolean;
};

function zoomPlan(rectsA: Rect[], rectsB: Rect[], zoomBelow: number): { box: Box; factor: number } | null {
  const changed = unionRects([...rectsA, ...rectsB]);
  const maxDim = changed ? Math.max(changed.w, changed.h) : 0;
  if (zoomBelow <= 0 || !changed || maxDim <= 0 || maxDim > zoomBelow) return null;
  const box = pad(changed, Math.max(maxDim, 16)); // ~3× the change for context
  return { box, factor: Math.min(8, Math.max(2, Math.round(240 / Math.max(box.w, box.h)))) };
}

/**
 * Escape for an attribute in a table cell: the shared attribute escape, plus `|` as `&#124;`, so the
 * row stays whole and no `|` is left for the pair-row pattern to split on (RV15-03).
 */
const escapeCellAttribute = (value: string): string => escapeHtmlAttribute(value).replace(/\|/g, '&#124;');

export type PairSize = { w: number; h: number; base?: { w: number; h: number } };

function cleanPair(ctx: RenderCtx, spec: CropPairSpec, before: PNG, after: PNG, alsoInView?: string) {
  if (ctx.crops.files + 2 > ctx.crops.maxFiles) {
    ctx.crops.exhausted = true;
    return omittedCrop(ctx);
  }
  const stem = cropStem(spec.surface, spec.suffix);
  const beforeRel = `${stem}-before.png`;
  const afterRel = `${stem}-after.png`;
  const written = writeBudgetedPair(ctx, [beforeRel, before], [afterRel, after]);
  if (!written) return omittedCrop(ctx);
  const [a, b] = written;
  const size: PairSize = { w: b.width, h: b.height };
  if (a.width !== b.width || a.height !== b.height) size.base = { w: a.width, h: a.height };
  // A crop narrower than the cell is shown at its own width: GitHub would stretch it, and blur it (#1593).
  const shownWidth: Record<string, number> = {
    Before: Math.min(PAIR_CELL_W, a.width),
    After: Math.min(PAIR_CELL_W, b.width),
  };
  const image = (rel: string, side: string) =>
    // The alt is an HTML attribute, where Markdown's `\|` is not unescaped: write the plain `|`.
    `<img src="${escapeCellAttribute(ctx.img(rel))}" width="${shownWidth[side]}" alt="${escapeCellAttribute(`${side}: ${(spec.what ?? 'the changed element').replace(/\\\|/g, '|')}`)}">`;
  const md = [
    '',
    '| Before | After |',
    '| --- | --- |',
    `| ${image(beforeRel, 'Before')} | ${image(afterRel, 'After')} |`,
  ];
  if (alsoInView) md.push('', alsoInView);
  return { md, images: { before: beforeRel, after: afterRel }, size };
}

/** The widest a before or after crop is shown in the Markdown pair. */
const PAIR_CELL_W = 340;
const MAX_CROP_W = 1280;
const MAX_CROP_AREA = 1_024_000;

function omittedCrop(ctx: RenderCtx) {
  ctx.crops.omitted++;

  return { md: ['', cropBudgetNote(ctx.crops)], images: {}, omitted: true };
}

function zoomOverlay(ctx: RenderCtx, spec: CropPairSpec, images: CropImages): string[] {
  const { pngA, pngB, rectsA, rectsB, captions } = spec;
  const zoom = zoomPlan(rectsA, rectsB, ctx.zoomBelow);

  if (!zoom || !cropBudgetOpen(ctx.crops)) return [];
  const rel = `${cropStem(spec.surface, spec.suffix)}-zoom.png`;
  const zoomed = (png: PNG, rects: Rect[]): PNG => zoomCrop(png, zoom.box, rects, zoom.factor);

  if (!writeBudgetedPng(ctx, rel, compositePair(zoomed(pngA, rectsA), zoomed(pngB, rectsB)))) return [];
  images.zoom = rel;
  const { left = 'before', right = 'after' } = spec.labels ?? {};

  return ['', `![zoomed ${left} ◀ │ ▶ ${right}](${ctx.img(rel)})`, '', `<sub>🔬 ${captions.zoom(zoom.factor)}</sub>`];
}

type CutSpec = Pick<CropPairSpec, 'box' | 'sideBoxes' | 'pngA' | 'pngB'>;

/** Each side's frame and crop size, as the pair cuts them. */
function pairCuts(ctx: RenderCtx, { box, pngA, pngB, sideBoxes }: CutSpec): [PNG, Box, number, number][] {
  if (sideBoxes) return sideCuts(ctx, sideBoxes, pngA, pngB);
  const { aligned, inCommon, w, h } = cropWindow(ctx, box, pngA, pngB);
  const frame = inCommon ? aligned : box;
  return [
    [pngA, frame, w, h],
    [pngB, frame, w, h],
  ];
}

/**
 * A pair cut at each side's own place (the member sits elsewhere on each screenshot): each side is
 * main's crop centred on its own box. In the visual-first layout, when both crops have one size and
 * hold the member at one offset, they are snapped as one window, each screenshot read at its own
 * place, so each edge sits where the snap put it and both crops keep one size and one offset.
 */
function sideCuts(ctx: RenderCtx, sideBoxes: [Box, Box], pngA: PNG, pngB: PNG): [PNG, Box, number, number][] {
  const pngs = [pngA, pngB] as const;
  const sizes = sideBoxes.map((side) => windowSize(ctx, side));
  const main = pngs.map((png, side): [PNG, Box, number, number] => [
    png,
    sideBoxes[side],
    sizes[side].w,
    sizes[side].h,
  ]);
  if (ctx.layout !== 'visual-first') return main;
  const [cutA, cutB] = main.map(([png, frame, w, h]) => cutRect(png, frame, w, h));
  const [boxA, boxB] = sideBoxes;
  // The before side, as the after side's window sees it: (dx, dy) moves the window onto it.
  const [dx, dy] = [cutA.x - cutB.x, cutA.y - cutB.y];
  const sameFrame = cutA.w === cutB.w && cutA.h === cutB.h && boxA.x - boxB.x === dx && boxA.y - boxB.y === dy;
  if (!sameFrame) return main;
  const keep = union(boxB, { ...boxA, x: boxA.x - dx, y: boxA.y - dy });
  const sheets: Sheet[] = [
    { png: pngA, dx, dy },
    { png: pngB, dx: 0, dy: 0 },
  ];
  const snap = snappedWindow(ctx, cutB, keep, sheets);
  return [
    [pngA, { ...snap, x: snap.x + dx, y: snap.y + dy }, snap.w, snap.h],
    [pngB, snap, snap.w, snap.h],
  ];
}

/** The page rectangle each side's crop holds, as written. */
export function writtenRects(ctx: RenderCtx, spec: CutSpec): [Box, Box] {
  const [before, after] = pairCuts(ctx, spec).map(([png, frame, w, h]) => cutRect(png, frame, w, h));
  return [before, after];
}

function cropPairPixels(ctx: RenderCtx, spec: CropPairSpec): [Crop, Crop] {
  const [before, after] = pairCuts(ctx, spec).map(([png, frame, w, h]) => cropPng(png, frame, w, h));
  return [before, after];
}

/**
 * Crop, composite, annotate and (for small changes) zoom one before/after pair,
 * writing the PNGs and returning the image markdown plus the images sidecar.
 * Returns null only for `skipIdentical` pairs whose pixels match.
 */
export function renderCropPair(
  ctx: RenderCtx,
  spec: CropPairSpec,
): { md: string[]; images: CropImages; size?: PairSize; omitted?: boolean } | null {
  const { rectsA, rectsB, captions } = spec;
  const left = spec.labels?.left ?? 'before';
  const right = spec.labels?.right ?? 'after';
  const [before, after] = cropPairPixels(ctx, spec);
  if (spec.skipIdentical && before.png.data.equals(after.png.data)) return null;

  if (!cropBudgetOpen(ctx.crops)) return omittedCrop(ctx);
  if (ctx.layout === 'visual-first') {
    const alsoInView = spec.alsoInView?.([
      { x: before.ox, y: before.oy, w: before.png.width, h: before.png.height },
      { x: after.ox, y: after.oy, w: after.png.width, h: after.png.height },
    ]);
    return cleanPair(ctx, spec, before.png, after.png, alsoInView);
  }
  const stem = cropStem(spec.surface, spec.suffix);
  const images: CropImages = { composite: `${stem}-composite.png` };

  if (!writeBudgetedPng(ctx, images.composite!, compositePair(before.png, after.png))) return omittedCrop(ctx);
  const md = [
    '',
    `![${left} ◀ │ ▶ ${right}](${ctx.img(images.composite!)})`,
    '',
    `<sub>◀ ${left}  ·  ${right} ▶</sub>`,
  ];

  // One primary before/after. Annotated + zoom live under a single optional
  // highlight toggle so the report is not three duplicate carousels.
  const overlay: string[] = [];
  const annotatedA = annotateCrop(before, rectsA);
  const annotatedB = annotateCrop(after, rectsB);
  const annotated = `${stem}-annotated.png`;

  if (
    (annotatedA.highlighted || annotatedB.highlighted) &&
    writeBudgetedPng(ctx, annotated, compositePair(annotatedA.png, annotatedB.png))
  ) {
    images.annotated = annotated;
    overlay.push(
      '',
      `![highlighted ${left} ◀ │ ▶ ${right}](${ctx.img(images.annotated)})`,
      '',
      `<sub>🔍 ${captions.annotated}</sub>`,
    );
  }

  zoomOverlay(ctx, spec, images).forEach((appended) => overlay.push(appended));
  if (overlay.length) {
    md.push('', '<details>', '<summary>Show highlight overlay</summary>');
    overlay.forEach((appended) => md.push(appended));
    md.push('', '</details>');
  }
  return { md, images };
}

/** A crop box's companion: the same element's box on the other screenshot, kept in every crop cut round it. */
const alsoKept = new WeakMap<Box, Box>();

/**
 * Keep `other`, the element's box on the other screenshot, in every crop window cut round `box`: a
 * snapped edge then never moves in past the element on either side, even where its old place looks
 * the same on both screenshots. Returns `box`.
 */
export function keepWith(box: Box, other: Box): Box {
  alsoKept.set(box, other);
  return box;
}

const sameBox = (a: Box, b: Box): boolean => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

/** Snapped windows already worked out for a pair of screenshots: a section asks for the same one many times. */
const snapped = new WeakMap<PNG, WeakMap<PNG, Map<string, Box>>>();

/**
 * The window with its edges moved off the neighbouring content (#1593), once per pair of screenshots
 * and offsets. The crop keeps `keep` (the element's box on each side) and every pixel inside `window`
 * that differs between the two screenshots, as far as they lie inside `window`. A snap that would take
 * the pair past the per-image byte limit, where the starting window fits it, is not made: a full-size
 * crop is easier to read than a half-size one with cleaner edges (#1605).
 */
function snappedWindow(ctx: RenderCtx, start: Box, keep: Box, sheets: Sheet[]): Box {
  // Whole pixels only: a crop size such as --min-width 320.5 is cut 320 wide, as main cuts it.
  const window = { x: Math.round(start.x), y: Math.round(start.y), w: Math.floor(start.w), h: Math.floor(start.h) };
  const [a, b = a] = sheets;
  const byB = snapped.get(a.png) ?? snapped.set(a.png, new WeakMap()).get(a.png)!;
  const known = byB.get(b.png) ?? byB.set(b.png, new Map()).get(b.png)!;
  const key = [window.x, window.y, window.w, window.h, keep.x, keep.y, keep.w, keep.h, ctx.maxHeight]
    .concat(sheets.flatMap((sheet) => [sheet.dx, sheet.dy]))
    .join();
  const hit = known.get(key);
  if (hit) return hit;
  const limits = { maxW: MAX_CROP_W, maxH: ctx.maxHeight, maxArea: MAX_CROP_AREA };
  const changed = a.png === b.png ? null : differingBox(window, a, b);
  const snap = snapWindow(window, changed ? union(keep, changed) : keep, a.png === b.png ? [a] : [a, b], limits);
  const cuts = (box: Box) => sheets.map(({ png, dx, dy }) => ({ png, box: { ...box, x: box.x + dx, y: box.y + dy } }));
  const halvedBySnap = !sameBox(snap, window) && wouldDownscale(ctx, cuts(snap)) && !wouldDownscale(ctx, cuts(window));
  const out = halvedBySnap ? window : snap;
  known.set(key, out);
  return out;
}

/** The first and last column of row `y`, from `x0` up to `x1`, where two sheets differ; null when none does. */
function differingSpan(a: Sheet, b: Sheet, y: number, [x0, x1]: [number, number]): [number, number] | null {
  const rowA = (y + a.dy) * a.png.width + a.dx;
  const rowB = (y + b.dy) * b.png.width + b.dx;
  const differs = (x: number) => a.png.data.readUInt32LE((rowA + x) * 4) !== b.png.data.readUInt32LE((rowB + x) * 4);
  let first = x0;
  while (first < x1 && !differs(first)) first++;
  if (first >= x1) return null;
  let last = x1 - 1;
  while (last > first && !differs(last)) last--;
  return [first, last];
}

/** The smallest box inside `window` holding every pixel that differs between two sheets, or null. */
function differingBox(window: Box, a: Sheet, b: Sheet): Box | null {
  // Only the part of the window both sheets hold: a window larger than a screenshot is never snapped.
  const columns: [number, number] = [
    Math.max(window.x, -a.dx, -b.dx),
    Math.min(window.x + window.w, a.png.width - a.dx, b.png.width - b.dx),
  ];
  const y1 = Math.min(window.y + window.h, a.png.height - a.dy, b.png.height - b.dy);
  let box: Box | null = null;
  for (let y = Math.max(window.y, -a.dy, -b.dy); y < y1; y++) {
    const span = differingSpan(a, b, y, columns);
    if (!span) continue;
    const row = { x: span[0], y, w: span[1] - span[0] + 1, h: 1 };
    box = box ? union(box, row) : row;
  }
  return box;
}

/** The crop size main uses for a box: at least the minimum crop, at most the size limits. */
function windowSize(ctx: RenderCtx, box: Box): { w: number; h: number } {
  const w = Math.min(Math.max(ctx.minWidth, box.w), MAX_CROP_W);
  const h = Math.min(ctx.maxHeight, Math.max(ctx.minHeight, box.h), Math.floor(MAX_CROP_AREA / w));
  return { w, h };
}

/** Shared crop geometry for section context and rendered pairs. */
export function cropWindow(ctx: RenderCtx, box: Box, pngA: PNG, pngB: PNG) {
  const { w, h } = windowSize(ctx, box);
  // When the box lies in the area both screenshots cover, crop one origin clamped to the
  // smaller screenshot so both sides show the SAME page rectangle even when the change grew
  // or shrank the page. A box past the shorter page's end (content added at the bottom)
  // keeps per-side clamping, so the side that has it still shows it. Measure the element
  // inside the ctx.padBy padding: a full-width or bottom-flush element's padding runs off
  // the canvas.
  const commonW = Math.min(pngA.width, pngB.width);
  const commonH = Math.min(pngA.height, pngB.height);
  const inCommon = box.x + box.w - ctx.padBy <= commonW && box.y + box.h - ctx.padBy <= commonH;
  const aligned: Box = {
    x: Math.max(0, Math.min(Math.round(box.x + box.w / 2 - w / 2), commonW - w)),
    y: Math.max(0, Math.min(Math.round(box.y + box.h / 2 - h / 2), commonH - h)),
    w,
    h,
  };
  // The visual-first pair is the evidence a reviewer reads, so its window is moved off the content
  // next to the change. The result is a window both sides cut exactly: it lies on the shared canvas.
  if (ctx.layout !== 'visual-first' || !inCommon) return { aligned, inCommon, w, h };
  const other = alsoKept.get(box);
  const snap = snappedWindow(ctx, aligned, other ? union(box, other) : box, [
    { png: pngA, dx: 0, dy: 0 },
    { png: pngB, dx: 0, dy: 0 },
  ]);
  return { aligned: snap, inCommon, w: snap.w, h: snap.h };
}
