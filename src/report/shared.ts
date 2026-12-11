import type { SectionRegistry } from './section-meta.js';
import fs from 'node:fs';
import path from 'node:path';
import type { PNG } from 'pngjs';
import type { ElementEntry, LiveRegionCandidate, StyleMap } from '../capture.js';
import { loadSharedStyleMap } from '../capture/map-io.js';
import type { Finding, SurfaceDiff } from '../diff.js';
import { isMapFile } from '../map-store.js';
import {
  chromeSpanLabel,
  formatSurfaceList,
  pushSurfaceWidth,
  renderSurfaceGroups,
  surfaceBase,
} from '../change-groups.js';
import { emptyLiveTextAudit, type LiveTextAudit } from '../live-text.js';
import { isSameOrDescendant, rectToBox, screenshotRectOf, visible } from './geometry.js';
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

/**
 * The crop-gap place of an element added or removed on every page. The missing-crops line counts
 * such gaps as elements ("1 element added or removed on every page …"), never as one per page.
 */
export const EVERY_PAGE = 'every page';

/** "1 element added or removed on every page that shows its container", or "3 elements … their container". */
export function everyPageElementsLabel(n: number): string {
  return `${n === 1 ? '1 element' : `${n} elements`} added or removed on every page that shows ${n === 1 ? 'its' : 'their'} container`;
}

/** How many of the captured pages a shared change is on: "both", "all 3" or "2 of 3" captured pages. */
export function capturedPagesLabel(pages: number, totalPages: number): string {
  return `${pages >= totalPages && totalPages === 2 ? 'both' : chromeSpanLabel(pages, totalPages)} captured pages`;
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

/** A changed element can anchor visual proof only when the captured page can show it. */
function isPaintedEntry(map: StyleMap, entry: ElementEntry | undefined, bottom: number): boolean {
  const rect = screenshotRectOf(entry);
  if (!entry || !rect || !visible(rectToBox(rect))) return false;
  if (entry.style.display === 'none' || entry.style.visibility === 'hidden') return false;
  if (Number(entry.style.opacity ?? '1') <= 0) return false;
  const [x, y, width, height] = rect;
  const scrollX = map.viewport?.scrollX ?? 0;
  if (x + width <= scrollX || y + height <= 0 || y >= bottom) return false;
  return map.viewport?.width === undefined || x < scrollX + map.viewport.width;
}

/** Background behind an active modal is unsuitable as proof; content inside the modal stays eligible. */
function isBehindActiveModal(map: StyleMap, changedPath: string): boolean {
  return (map.overlays ?? []).some((o) => o.ariaModal === 'true' && !isSameOrDescendant(changedPath, o.path));
}

export const isExposed = (map: StyleMap, p: string, bottom: number): boolean =>
  isPaintedEntry(map, map.elements[p], bottom) && !isBehindActiveModal(map, p);

/** Each side's full-page screenshot bounds its canvas below; without one the canvas is unbounded. */
export function hasExposedChangedEntry(
  mapA: StyleMap,
  mapB: StyleMap,
  changedPaths: string[],
  [pngA, pngB]: [PNG | null, PNG | null] = [null, null],
): boolean {
  const bottomA = pngA?.height ?? Infinity;
  const bottomB = pngB?.height ?? Infinity;
  return changedPaths.some((p) => isExposed(mapA, p, bottomA) || isExposed(mapB, p, bottomB));
}

export const hasActiveModal = (...maps: StyleMap[]): boolean =>
  maps.some((m) => (m.overlays ?? []).some((o) => o.ariaModal === 'true'));

/** A state capture may have a map alongside its screenshot. */
export function stateLocationMap(ctx: RenderCtx, dir: string, surface: string): StyleMap | undefined {
  if (['.json.gz', '.json'].some((ext) => fs.existsSync(path.join(dir, surface + ext)))) return ctx.load(dir, surface);
}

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
