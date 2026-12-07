import type { SectionRegistry } from './section-meta.js';
import fs from 'node:fs';
import path from 'node:path';
import type { PNG } from 'pngjs';
import type { LiveRegionCandidate, Rect, StyleMap } from '../capture.js';
import { loadSharedStyleMap } from '../capture/map-io.js';
import type { Finding, SurfaceDiff } from '../diff.js';
import { isMapFile } from '../map-store.js';
import { formatSurfaceList, pushSurfaceWidth, renderSurfaceGroups, surfaceBase } from '../change-groups.js';
import { emptyLiveTextAudit, type LiveTextAudit } from '../live-text.js';
import { containerOf, isSameOrDescendant, rectToBox, screenshotRectOf, visible } from './geometry.js';
import { readPng } from './png.js';
import { codeValue } from '../code-span.js';
import { createCropBudget, type CropBudget } from './crop-budget.js';
import { presentationBeforeMap } from '../path-correspondence.js';

/** Loads a surface's style map from a capture dir, cached for the run. */
export type MapLoader = (dir: string, surface: string) => StyleMap;

export function findCapture(dir: string, surface: string): string {
  for (const ext of ['.json.gz', '.json']) {
    const p = path.join(dir, surface + ext);
    if (fs.existsSync(p)) return p;
  }
  throw new Error(`no capture for ${surface} in ${dir}`);
}

export function createMapLoader(): MapLoader {
  const cache = new Map<string, StyleMap>();
  return (dir, surface) => {
    const key = path.join(dir, surface);

    if (!cache.has(key)) cache.set(key, loadSharedStyleMap(findCapture(dir, surface)));
    return cache.get(key)!;
  };
}

/** Dirs, dimensions and loaders threaded through every render helper. */
/** @internal Not public API: not in the docs, the CLI or the Action */
export type ReportLayout = 'legacy' | 'visual-first';

export type RenderCtx = {
  sections?: SectionRegistry;
  layout: ReportLayout;
  beforeDir: string;
  afterDir: string;
  outDir: string;
  img: (rel: string) => string;
  load: MapLoader;
  padBy: number;
  minWidth: number;
  minHeight: number;
  maxHeight: number;
  zoomBelow: number;
  maxCrops: number;
  cropGaps?: { reason: 'budget' | 'size' | 'max-crops'; where: string }[];
  crops: CropBudget;
  foldDetailsAt: number;
  liveText: LiveTextAudit;
  includeNoise: boolean;
  requireStateIdentity: boolean;
};

/** The current surface's decoded screenshots, per render ctx: rendering visits one surface at a time. */
const surfacePngs = new WeakMap<RenderCtx, { surface: string; files: Map<string, PNG | null> }>();

function cachedPng(ctx: RenderCtx, surface: string, file: string): PNG | null {
  let slot = surfacePngs.get(ctx);

  if (slot?.surface !== surface) surfacePngs.set(ctx, (slot = { surface, files: new Map() }));

  if (!slot.files.has(file)) slot.files.set(file, readPng(file));

  return slot.files.get(file)!;
}

/** Load a pair with base paths aligned to the head for report presentation. */
export function presentationMaps(ctx: RenderCtx, surface: string): [StyleMap, StyleMap] {
  const after = ctx.load(ctx.afterDir, surface);

  return [presentationBeforeMap(ctx.load(ctx.beforeDir, surface), after), after];
}

/** The before/after screenshots for a surface (`suffix` picks a forced-state layer). */
export function screenshotPair(ctx: RenderCtx, surface: string, suffix = ''): [PNG | null, PNG | null] {
  return [
    cachedPng(ctx, surface, path.join(ctx.beforeDir, `${surface}${suffix}.png`)),
    cachedPng(ctx, surface, path.join(ctx.afterDir, `${surface}${suffix}.png`)),
  ];
}

/** A prepared surface: its diff plus the findings kept after noise-cleaning. */
export type PreparedSurface = { sd: SurfaceDiff; findings: Finding[]; folded?: Finding[] };
/** Surfaces that changed the SAME way, collapsed to one group with a representative. */
export type ChangeGroup = { surfaces: string[]; rep: PreparedSurface; findings: Finding[] };

export type ReportConsistency =
  | { ok: true; reason: 'aligned' }
  | { ok: false; reason: 'raw_only_no_reviewable' | 'presentation_collapsed_while_raw_reviewable' };

const VARIANT_LABEL: Record<string, string> = {
  'live-state': 'live state',
  popup: 'popup',
  'state-recipe': 'state recipe',
};

export function surfaceContext(...maps: Array<StyleMap | undefined>): string {
  const metadata = maps.find((m) => m?.metadata)?.metadata;
  if (!metadata?.variantKey) return '';
  return `${VARIANT_LABEL[metadata.variantKind ?? ''] ?? 'variant'} ${codeValue(String(metadata.variantKey))}`;
}

export function formatSurfaceWithContext(surface: string, ...maps: Array<StyleMap | undefined>): string {
  const context = surfaceContext(...maps);
  return context ? `${formatSurfaceList([surface])} · ${context}` : formatSurfaceList([surface]);
}

export function formatSurfaceListWithContext(ctx: RenderCtx, surfaces: string[]): string {
  const byBase = new Map<string, number[]>();
  for (const surface of surfaces) {
    const context = surfaceContext(ctx.load(ctx.beforeDir, surface));
    pushSurfaceWidth(byBase, context ? `${surfaceBase(surface)} · ${context}` : surfaceBase(surface), surface);
  }
  return renderSurfaceGroups(byBase);
}

/** `tag.first-class` or `tag`. */
export const shortElementName = (e: { tag: string; cls?: string }): string =>
  e.cls ? `${e.tag}.${e.cls.split(/\s+/)[0]}` : e.tag;

const liveCandidateLabel = (c: LiveRegionCandidate): string => `${shortElementName(c)} (${c.reason})`;

export function collectLiveCandidateLabels(beforeDir: string, afterDir: string): string[] {
  const seen = new Set<string>();
  for (const dir of [beforeDir, afterDir]) {
    const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(isMapFile) : [];
    for (const file of files) {
      for (const candidate of loadSharedStyleMap(path.join(dir, file)).liveCandidates ?? []) {
        seen.add(liveCandidateLabel(candidate));
      }
    }
  }
  return [...seen].sort();
}

function clipAxis(start: number, end: number, origin: number, size: number, overflow: string): [number, number] {
  return ['hidden', 'clip', 'auto', 'scroll', 'overlay'].includes(overflow)
    ? [Math.max(start, origin), Math.min(end, origin + size)]
    : [start, end];
}

const FIXED_CONTAINING_PROPERTIES = [
  'transform',
  'translate',
  'rotate',
  'scale',
  'perspective',
  'filter',
  'backdrop-filter',
];

function establishesFixedContainingBlock(style: Record<string, string>): boolean {
  return (
    FIXED_CONTAINING_PROPERTIES.some((prop) => (style[prop] ?? 'none') !== 'none') ||
    /(?:^|\s)(?:layout|paint|strict|content)(?:\s|$)/.test(style.contain ?? '') ||
    ['auto', 'hidden'].includes(style['content-visibility']) ||
    (style['will-change'] ?? '').split(/\s*,\s*/).some((prop) => FIXED_CONTAINING_PROPERTIES.includes(prop))
  );
}

function clipsInScreenshot(entry: StyleMap['elements'][string], path: string): boolean {
  // Expanded captures can have overflow unlocked without re-reading styles.
  return !entry.screenshotRect && path !== 'body' && !['inline', 'contents'].includes(entry.style.display);
}

function escapesOverflow(position: string | undefined, style: Record<string, string>): boolean {
  if (position !== 'fixed' && position !== 'absolute') return false;
  if (position === 'absolute' && style.position && style.position !== 'static') return false;
  return !establishesFixedContainingBlock(style);
}

function clipToAncestor(rect: Rect, entry: StyleMap['elements'][string], path: string): Rect {
  const bounds = screenshotRectOf(entry);
  if (!bounds || !clipsInScreenshot(entry, path)) return rect;
  const [left, top, width, height] = rect;
  const [x, y, w, h] = bounds;
  const { style } = entry;
  const [overflowX, overflowY = overflowX] = (style.overflow ?? '').split(/\s+/);
  const [startX, endX] = clipAxis(left, left + width, x, w, style['overflow-x'] ?? overflowX);
  const [startY, endY] = clipAxis(top, top + height, y, h, style['overflow-y'] ?? overflowY);
  return [startX, startY, endX - startX, endY - startY];
}

function ancestorClippedRect(map: StyleMap, path: string, rect: Rect): Rect | undefined {
  let exposed = rect;
  let position: string | undefined = map.elements[path]?.style.position;
  for (let ancestor = path; ancestor; ancestor = containerOf(ancestor)) {
    const entry = map.elements[ancestor];
    const style = entry?.style;
    if (!style) continue;
    if (style.display === 'none' || Number(style.opacity ?? '1') <= 0) return;
    if (ancestor === path) continue;
    if (escapesOverflow(position, style)) continue;
    // An in-flow member inside an out-of-flow ancestor escapes with that ancestor.
    position = style.position;
    exposed = clipToAncestor(exposed, entry, ancestor);
  }
  if (visible(rectToBox(exposed))) return exposed;
}

function intersectsCapture(rect: Rect, map: StyleMap, png: PNG | null): boolean {
  const [x, y, width, height] = rect;
  const scrollX = map.viewport?.scrollX ?? 0;
  const right = Math.min(png?.width ?? Infinity, scrollX + (map.viewport?.width ?? Infinity));
  return x + width > scrollX && x < right && y + height > 0 && y < (png?.height ?? Infinity);
}

/** Geometry that can be seen on this side of the capture. */
export function exposedScreenshotRect(map: StyleMap, path: string, png: PNG | null): Rect | undefined {
  const entry = map.elements[path];
  const rect = screenshotRectOf(entry);
  if (!entry || !rect || !visible(rectToBox(rect))) return;
  if (entry.style.visibility === 'hidden' || entry.style.visibility === 'collapse') return;
  const exposed = ancestorClippedRect(map, path, rect);
  if (!exposed || !intersectsCapture(exposed, map, png)) return;
  if (map.overlays?.some((o) => o.ariaModal === 'true' && !isSameOrDescendant(path, o.path))) return;
  return exposed;
}

export function hasExposedChangedEntry(
  mapA: StyleMap,
  mapB: StyleMap,
  changedPaths: string[],
  [pngA, pngB]: [PNG | null, PNG | null] = [null, null],
): boolean {
  return changedPaths.some((p) => exposedScreenshotRect(mapA, p, pngA) || exposedScreenshotRect(mapB, p, pngB));
}

export const hasActiveModal = (...maps: StyleMap[]): boolean =>
  maps.some((m) => (m.overlays ?? []).some((o) => o.ariaModal === 'true'));

/** Minimal RenderCtx for structure-elevation collectors (maps only; no crops). */
export function structureGateRenderCtx(beforeDir: string, afterDir: string): RenderCtx {
  return {
    beforeDir,
    afterDir,
    layout: 'legacy',
    outDir: afterDir,
    img: (rel) => rel,
    load: createMapLoader(),
    padBy: 0,
    minWidth: 0,
    minHeight: 0,
    maxHeight: 10_000,
    zoomBelow: 0,
    maxCrops: 0,
    crops: createCropBudget(0, 0),
    foldDetailsAt: 0,
    liveText: emptyLiveTextAudit(),
    includeNoise: false,
    requireStateIdentity: false,
  };
}
