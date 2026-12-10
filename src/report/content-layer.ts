import { SECTION_END, TEXT_SECTION_START } from './section-meta.js';
import { cropGapReason } from './crop-budget.js';
import type { PNG } from 'pngjs';
import { captureKeysIn, isUnder, type ElementEntry, type Rect, type StyleMap } from '../capture.js';
import { diffContentMaps, type ContentChange } from '../diff.js';
import { isAgeOnlyDrift, isLiveTextChange } from '../live-text.js';
import { correspondContentShiftedPaths } from '../path-correspondence.js';
import { countCapturedSurfaceBases, formatSurfaceList, prettyLabel, safeKey, surfaceWidth } from '../change-groups.js';
import { chromeHosted, isChromeLandmarkPath } from '../change-chrome.js';
import { containerOf, paddedRect, screenshotRectOf, union, type Box } from './geometry.js';
import { renderCropPair } from './crop-pair.js';
import { whereMapLine, writeWhereMap } from './where-map.js';
import { codeValue } from '../code-span.js';
import { clipText } from './markdown.js';
import { EVERY_PAGE, screenshotPair, type RenderCtx } from './shared.js';

/** The opt-in ADVISORY content layer: text and structure changes with before/after crops. */

const NO_PIXEL_DIFFERENCE_NOTE =
  "_This element's location renders identically before and after (the change has no visible effect in the captured state), so there is no before/after crop to show._";

/** One-sided structure: identical crop pixels mean missing evidence, not "no visible effect". */
function noStructureCropNote(change: 'added' | 'removed', visual = false): string {
  if (!visual)
    return (
      `_No distinct before/after crop for this element ${change} (the cropped region matches on both ` +
      `screenshots). The element itself was ${change} — this is not a claim that the change has no visible effect._`
    );
  return (
    `_No distinct before/after crop where an element was ${change}: the cropped region matches on both ` +
    `screenshots. That is missing evidence, not a claim that the change has no visible effect._`
  );
}

/** Each "no crop" note once per content section: later elements of the same kind need not repeat it. */
const ONCE_NOTES = new Set([
  NO_PIXEL_DIFFERENCE_NOTE,
  noStructureCropNote('added'),
  noStructureCropNote('removed'),
  noStructureCropNote('added', true),
  noStructureCropNote('removed', true),
]);

/** An entry past `--max-crops` gets no crop and no note here; the report's opening counts it once. */
function countUncropped(ctx: RenderCtx, where: string): string[] {
  ctx.cropGaps?.push({ reason: 'max-crops', where });
  return [];
}

type StructureChange = Extract<ContentChange, { kind: 'structure' }>;

/** The side an element exists on: an added element has no before entry, a removed one no after entry. */
function sidedEntries(
  c: ContentChange,
  mapA: StyleMap,
  mapB: StyleMap,
): [ElementEntry | undefined, ElementEntry | undefined] {
  const oneSided = c.kind === 'structure' ? c.change : null;
  return [
    oneSided === 'added' ? undefined : mapA.elements[c.path],
    oneSided === 'removed' ? undefined : mapB.elements[c.path],
  ];
}

const sameContentIdentity = (a: ElementEntry, b: ElementEntry): boolean =>
  a.tag === b.tag &&
  a.cls === b.cls &&
  (a.component?.name ?? '') === (b.component?.name ?? '') &&
  a.ownTextLength === b.ownTextLength;

function isFullPageShell(entry: ElementEntry, png: PNG): boolean {
  const rect = screenshotRectOf(entry);
  if (entry.tag.toLowerCase() === 'body' || !rect) return true;
  const [, , w, h] = rect;
  return w >= png.width * 0.9 && h >= png.height * 0.9;
}

/** One surface's crop inputs: both maps and both screenshots. */
type Sides = { ctx: RenderCtx; mapA: StyleMap; mapB: StyleMap; pngA: PNG; pngB: PNG };

type AncestorDecision = { kind: 'skip' } | { kind: 'fallback' } | { kind: 'use'; box: Box };

function ancestorDecision(s: Sides, ancestorPath: string, leaf: Box): AncestorDecision {
  const a = s.mapA.elements[ancestorPath];
  const b = s.mapB.elements[ancestorPath];
  if (!a?.rect || !b?.rect || !sameContentIdentity(a, b)) return { kind: 'skip' };
  if (isFullPageShell(a, s.pngA) || isFullPageShell(b, s.pngB)) return { kind: 'fallback' };
  const boxA = paddedRect(a, s.ctx.padBy);
  const boxB = paddedRect(b, s.ctx.padBy);
  if (!boxA || !boxB) return { kind: 'skip' };
  const candidate = union(boxA, boxB);
  if (candidate.h > s.ctx.maxHeight || candidate.w > Math.min(s.pngA.width, s.pngB.width)) return { kind: 'fallback' };
  return candidate.w > leaf.w || candidate.h > leaf.h ? { kind: 'use', box: candidate } : { kind: 'skip' };
}

/** Nearest useful shared visible ancestor box, or null to keep the leaf-centred crop. */
function sharedAncestorBox(s: Sides, pathKey: string, leaf: Box): Box | null {
  for (let p = containerOf(pathKey); p; p = containerOf(p)) {
    const decision = ancestorDecision(s, p, leaf);
    if (decision.kind === 'fallback') return null;
    if (decision.kind === 'use') return decision.box;
  }
  return null;
}

function contentBox(s: Sides, c: ContentChange): Box | null {
  const [entryA, entryB] = sidedEntries(c, s.mapA, s.mapB);
  const ba = paddedRect(entryA, s.ctx.padBy);
  const bb = paddedRect(entryB, s.ctx.padBy);
  const leaf = ba && bb ? union(ba, bb) : (bb ?? ba);
  if (!leaf) return null;
  // One-sided structure has no opposite-side correspondence: an ancestor expansion
  // could union an unrelated shifted sibling, so keep it leaf-centred by default.
  if (c.kind === 'structure' && c.change !== 'retagged') return leaf;
  return sharedAncestorBox(s, c.path, leaf) ?? leaf;
}

/** Shared parent box for one-sided structure when a leaf crop is pixel-identical. */
function parentStructureBox(s: Sides, pathKey: string, leaf: Box): Box | null {
  const parent = containerOf(pathKey);
  if (!parent) return null;
  const a = s.mapA.elements[parent];
  const b = s.mapB.elements[parent];
  if (!a?.rect || !b?.rect || isFullPageShell(a, s.pngA) || isFullPageShell(b, s.pngB)) return null;
  const pa = paddedRect(a, s.ctx.padBy);
  const pb = paddedRect(b, s.ctx.padBy);
  if (!pa || !pb) return null;
  const parentBox = union(pa, pb);
  if (parentBox.h > s.ctx.maxHeight || parentBox.w > Math.min(s.pngA.width, s.pngB.width)) return null;
  if (!(parentBox.w > leaf.w || parentBox.h > leaf.h)) return null;
  return parentBox;
}

/** A content entry's Where map and pair; a pair a limit left out is one gap for the entry. */
function pairLines(
  s: Sides,
  surface: string,
  c: ContentChange,
  suffix: string,
  pair: NonNullable<ReturnType<typeof renderCropPair>>,
): string[] {
  let whereOmitted = false;
  const where = contentWhereLines(s, surface, c, suffix, () => (whereOmitted = true));
  // One gap for the entry, whether its pair or its Where map (QA12-04) was left out.
  if (pair.omitted || whereOmitted) s.ctx.cropGaps?.push({ reason: cropGapReason(s.ctx.crops), where: surface });
  return [...where, ...pair.md];
}

/** Where maps for a content change: on the head page where the element exists there, else on the base page. */
function contentWhereLines(
  s: Sides,
  surface: string,
  c: ContentChange,
  suffix: string,
  onOmitted?: () => void,
): string[] {
  const [entryA, entryB] = sidedEntries(c, s.mapA, s.mapB);
  const rect = (entry: ElementEntry | undefined): Rect[] => {
    const r = screenshotRectOf(entry);
    return r ? [r] : [];
  };
  const map =
    writeWhereMap(s.ctx, { surface, suffix, page: s.pngB, side: 'after', rects: rect(entryB), onOmitted }) ??
    (entryB
      ? null
      : writeWhereMap(s.ctx, {
          surface,
          suffix: `${suffix}-before`,
          page: s.pngA,
          side: 'before',
          rects: rect(entryA),
          onOmitted,
        }));
  return map ? ['', whereMapLine(s.ctx, map, '1 changed element')] : [];
}

function withoutRedundantStructuralDescendants(changes: ContentChange[]): ContentChange[] {
  const structural = changes.filter((c): c is StructureChange => c.kind === 'structure' && c.change !== 'retagged');
  return changes.filter(
    (c) =>
      c.kind !== 'structure' ||
      c.change === 'retagged' ||
      !structural.some((a) => a !== c && a.change === c.change && isUnder(c.path, [a.path])),
  );
}

/** A one-sided structure change whose element has exactly one same-geometry twin on the
 *  other side at a different, occupied path is a shift collision, not a real add/remove. */
function isShiftCollision(c: ContentChange, mapA: StyleMap, mapB: StyleMap): boolean {
  if (c.kind !== 'structure' || c.change === 'retagged') return false;
  const [source, opposite] = c.change === 'added' ? [mapB, mapA] : [mapA, mapB];
  const entry = source.elements[c.path];
  if (!entry?.rect) return false;
  const sameRect = (r: Rect | undefined): boolean => !!r && r.every((v, i) => v === entry.rect![i]);
  const matches = Object.entries(opposite.elements).filter(([p, candidate]) => {
    if (p === c.path || !candidate.rect) return false;
    const occupant = source.elements[p];
    if (!occupant?.rect || sameRect(occupant.rect)) return false;
    return sameContentIdentity(candidate, entry) && sameRect(candidate.rect);
  });
  return matches.length === 1;
}

/** Every content change on a surface, before one-sided descendants fold into their added/removed root. */
export function concreteContentChanges(mapA: StyleMap, mapB: StyleMap): ContentChange[] {
  const retained = new Set(Object.values(correspondContentShiftedPaths(mapA, mapB).elements));
  const volatile = [...new Set([...(mapA.volatile ?? []), ...(mapB.volatile ?? [])])];
  const displacedRemovals: ContentChange[] = Object.entries(mapA.elements)
    .filter(([p, entry]) => !retained.has(entry) && !isUnder(p, volatile))
    .map(([p, entry]) => ({ kind: 'structure', change: 'removed', path: p, cls: entry.cls }));
  return [...displacedRemovals, ...diffContentMaps(mapA, mapB)].filter((c) => !isShiftCollision(c, mapA, mapB));
}

function contentChanges(mapA: StyleMap, mapB: StyleMap): ContentChange[] {
  return withoutRedundantStructuralDescendants(concreteContentChanges(mapA, mapB)).sort((l, r) =>
    l.path.localeCompare(r.path),
  );
}

export type ContentSurface = { surface: string; changes: ContentChange[] };

/** Every surface captured on both sides that has content/structure changes. */
export function contentSurfaces(ctx: RenderCtx): ContentSurface[] {
  const before = new Set(captureKeysIn(ctx.beforeDir));
  return captureKeysIn(ctx.afterDir)
    .filter((surface) => before.has(surface))
    .sort()
    .map((surface) => ({
      surface,
      changes: contentChanges(ctx.load(ctx.beforeDir, surface), ctx.load(ctx.afterDir, surface)),
    }))
    .filter(({ changes }) => changes.length > 0);
}

/** A one-sided element change drawn the same way on every surface base that renders its container. */
export type ChromeStructureChange = { change: StructureChange; surfaces: string[]; bases: number };

type OneSidedIndexEntry = { change: StructureChange; surfaces: string[]; host: string };

const oneSidedIdentity = (c: StructureChange): string => `${c.change}\0${c.path}\0${c.cls}`;

/** Every added/removed element across the run, keyed by change + path + class, with the surfaces it hit. */
function indexOneSided(surfaces: ContentSurface[]): OneSidedIndexEntry[] {
  const byIdentity = new Map<string, OneSidedIndexEntry>();
  for (const { surface, changes } of surfaces) {
    for (const c of changes) {
      if (c.kind !== 'structure' || c.change === 'retagged') continue;
      const entry = byIdentity.get(oneSidedIdentity(c)) ?? { change: c, surfaces: [], host: containerOf(c.path) };
      entry.surfaces.push(surface);
      byIdentity.set(oneSidedIdentity(c), entry);
    }
  }
  return [...byIdentity.values()];
}

/**
 * Hosting universe for content-layer chrome (#767 / #754 residual): only surfaces
 * present on BOTH sides (content-comparable). Unpaired head/base-only captures can
 * co-host the same container but never appear in contentSurfaces, so counting them
 * as hosts makes `every(hostingBase ∈ changedBases)` fail and skips Global chrome.
 */
export function contentHostingSurfacePaths(
  beforeDir: string,
  afterDir: string,
  surfacePaths: Map<string, Set<string>>,
): Map<string, Set<string>> {
  const before = new Set(captureKeysIn(beforeDir));
  const paired = new Set(captureKeysIn(afterDir).filter((k) => before.has(k)));
  return new Map([...surfacePaths].filter(([surface]) => paired.has(surface)));
}

/**
 * Split out one-sided element changes that are shared chrome (#754): the same element
 * added (or removed) at the same path on every *content-comparable* surface base that
 * renders its container. Each is listed ONCE under
 * Global chrome instead of once per surface; everything else stays in the advisory list.
 * Callers must pass a hosting universe limited to paired surfaces (`contentHostingSurfacePaths`);
 * unpaired co-hosts must not expand the must-hit set (#767).
 */
export function splitChromeStructure(
  surfaces: ContentSurface[],
  surfacePaths: Map<string, Set<string>>,
  surfaceKeyOf?: (captureKey: string) => string | undefined,
): { chrome: ChromeStructureChange[]; rest: ContentSurface[] } {
  const chrome = chromeHosted(indexOneSided(surfaces), surfacePaths, surfaceKeyOf);
  const promoted = new Set(chrome.map((entry) => oneSidedIdentity(entry.change)));
  const rest = surfaces
    .map(({ surface, changes }) => ({
      surface,
      changes: changes.filter((c) => c.kind !== 'structure' || !promoted.has(oneSidedIdentity(c))),
    }))
    .filter(({ changes }) => changes.length > 0);
  return {
    chrome: chrome.map(({ change, surfaces: hit }) => ({
      change,
      surfaces: hit,
      bases: countCapturedSurfaceBases(hit, surfaceKeyOf),
    })),
    rest,
  };
}

/** One Global chrome entry: the element, where it changed, and a crop from the widest capture. */
function chromeStructureLines(ctx: RenderCtx, entry: ChromeStructureChange, seq: number): string[] {
  const { change: c, surfaces, bases } = entry;
  const surface = surfaces.reduce((wide, s) => (surfaceWidth(s) > surfaceWidth(wide) ? s : wide));
  const [pngA, pngB] = screenshotPair(ctx, surface);
  // One-sided structure crops against the raw maps, as the per-surface advisory entries do.
  const sides =
    pngA && pngB
      ? { ctx, mapA: ctx.load(ctx.beforeDir, surface), mapB: ctx.load(ctx.afterDir, surface), pngA, pngB }
      : null;
  const crop = !sides
    ? []
    : seq < ctx.maxCrops
      ? contentCropLines(sides, surface, c, `chrome-${seq + 1}`)
      : ctx.layout === 'visual-first'
        ? countUncropped(ctx, EVERY_PAGE)
        : cropCapNote('The elements on every page', ctx.maxCrops);
  return [
    '',
    `**${codeValue(prettyLabel(c.path, c.cls))}** — element ${c.change} on ${bases === 1 ? 'the 1 page that shows' : `all ${bases} pages that show`} ` +
      `its container (${surfaces.length} capture${surfaces.length === 1 ? '' : 's'})`,
    '',
    `<sub>${formatSurfaceList(surfaces)}</sub>`,
    ...crop,
  ];
}

/** The Global chrome section for shared one-sided element changes (visible, never advisory-scattered). */

function changeLines(ctx: RenderCtx, c: ContentChange): string[] {
  if (c.kind !== 'text')
    return [`- ${c.change === 'retagged' ? `element retagged: ${codeValue(c.detail ?? '')}` : `element ${c.change}`}`];
  const live =
    isAgeOnlyDrift(c.before, c.after) ||
    isLiveTextChange(c, { freeze: false, selectors: ctx.liveText.selectors ?? [] });
  return [
    ...(live ? ['- **live/age/clock text** (advisory — clock or relative-age data, not a stylesheet edit)'] : []),
    `- before: \`${clipText(c.before) || '(empty)'}\``,
    `- after: \`${clipText(c.after) || '(empty)'}\``,
  ];
}

function surfaceCropLines(
  ctx: RenderCtx,
  sides: Sides | null,
  surface: string,
  c: ContentChange,
  suffix: string,
  used: number,
): string[] {
  if (!sides) return [];
  if (used < ctx.maxCrops) return contentCropLines(sides, surface, c, suffix);
  return ctx.layout === 'visual-first' ? countUncropped(ctx, surface) : cropCapNote('this surface', ctx.maxCrops);
}

/**
 * `intro`, in the visual-first layout, is the layer's verdict note. It goes inside the first
 * section, under its title, so a PR comment that keeps only sections still says which changes are advisory.
 */
function renderContentSurface(ctx: RenderCtx, { surface, changes }: ContentSurface, seq: number, intro?: string) {
  // seq numbers crop files across the whole section; the cap counts this surface's crops only (#971).
  const firstSeq = seq;
  const rawMapA = ctx.load(ctx.beforeDir, surface);
  const mapB = ctx.load(ctx.afterDir, surface);
  // Shifted text is reported at the head path: render text changes against the
  // remapped base geometry, structural inventory against the raw base map.
  const comparableMapA = correspondContentShiftedPaths(rawMapA, mapB);
  const [pngA, pngB] = screenshotPair(ctx, surface);
  const heading = `### \`${safeKey(surface)}\` · ${changes.length} content/structure change(s)`;
  const visual = ctx.layout === 'visual-first';
  const cropMark = visual ? '| <img ' : '![';
  const sections = changes.map((c) => {
    const mapA = c.kind === 'text' ? comparableMapA : rawMapA;
    const sides = pngA && pngB ? { ctx, mapA, mapB, pngA, pngB } : null;
    const cropLines = surfaceCropLines(ctx, sides, surface, c, `content-${seq + 1}`, seq - firstSeq);
    if (cropLines.some((line) => line.startsWith(cropMark))) seq++;
    return [`**${codeValue(prettyLabel(c.path, c.cls))}**`, '', ...changeLines(ctx, c), ...cropLines];
  });
  const md = visual
    ? sections.flatMap((lines, index) => [
        '',
        TEXT_SECTION_START,
        ...(index === 0 ? [heading, '', ...(intro ? [intro, ''] : [])] : []),
        ...lines,
        '',
        SECTION_END,
      ])
    : ['', heading, ...sections.flatMap((lines) => ['', ...lines])];
  return { md, seq };
}

/** Appends a surface's lines, dropping a "no crop" note (and its blank line) already said in this section. */
function appendSayingNotesOnce(md: string[], lines: string[], said: Set<string>): void {
  for (const [i, line] of lines.entries()) {
    if (!ONCE_NOTES.has(line)) {
      md.push(line);
    } else if (!said.has(line)) {
      said.add(line);
      md.push(line);
    } else if (md[md.length - 1] === '' && lines[i - 1] === '') md.pop();
  }
}

function contentPairSpec(s: Sides, surface: string, suffix: string, box: Box, c: ContentChange) {
  const [entryA, entryB] = sidedEntries(c, s.mapA, s.mapB);
  const rects = (entry: ElementEntry | undefined): Rect[] => {
    if (s.ctx.layout === 'visual-first') return [];
    const rect = screenshotRectOf(entry);
    return rect ? [rect] : [];
  };
  return {
    surface,
    suffix,
    box,
    pngA: s.pngA,
    pngB: s.pngB,
    rectsA: rects(entryA),
    rectsB: rects(entryB),
    captions: {
      annotated: 'magenta boxes mark the changed content',
      zoom: (factor: number) => `magnified ${factor}×: content change too small to read at 1:1`,
    },
    ...(s.ctx.layout === 'visual-first' ? { what: 'the changed content' } : {}),
    skipIdentical: true as const,
  };
}

function contentPairLines(
  s: Sides,
  surface: string,
  c: ContentChange,
  suffix: string,
  pair: ReturnType<typeof renderCropPair>,
  fallback: string,
): string[] {
  if (!pair) return ['', fallback];
  return s.ctx.layout === 'visual-first' ? pairLines(s, surface, c, suffix, pair) : pair.md;
}

function contentCropLines(s: Sides, surface: string, c: ContentChange, suffix: string): string[] {
  const box = contentBox(s, c);
  if (!box) return [];
  // Identical pixels on both sides is no evidence; name the absence instead.
  let pair = renderCropPair(s.ctx, contentPairSpec(s, surface, suffix, box, c));
  // One-sided add/remove: if the leaf crop matches on both screenshots, try a shared
  // parent crop so presence vs absence can still show before/after evidence.
  if (!pair && c.kind === 'structure' && (c.change === 'added' || c.change === 'removed')) {
    const parentBox = parentStructureBox(s, c.path, box);
    if (parentBox) pair = renderCropPair(s.ctx, contentPairSpec(s, surface, suffix, parentBox, c));
    return contentPairLines(
      s,
      surface,
      c,
      suffix,
      pair,
      noStructureCropNote(c.change, s.ctx.layout === 'visual-first'),
    );
  }
  return contentPairLines(s, surface, c, suffix, pair, NO_PIXEL_DIFFERENCE_NOTE);
}

function cropCapNote(scope: string, maxCrops: number): string[] {
  return [
    '',
    `_Crop omitted: ${scope} reached the \`--max-crops\` limit (${maxCrops}). The change is still listed and counted._`,
  ];
}
function chromeVerdictBlurb(ctx: RenderCtx, elevated: number, visibleElevated: number): string {
  const outside = `DOM structure is outside the computed-style certification, so this does not change the check's verdict.`;
  if (ctx.layout === 'visual-first') {
    if (elevated > 0)
      return `${elevated === 1 ? '1 added link or control here needs' : `${elevated} added links or controls here need`} review; an element that cannot be seen (hidden or zero-size) does not hold the check.`;
    return visibleElevated > 0
      ? 'An element that cannot be seen (hidden or zero-size) does not hold the check.'
      : 'Added and removed elements do not change the result of this check.';
  }
  return elevated > 0 || visibleElevated > 0
    ? `Visible element additions/removals are reviewable and gate the check; approve them with the other changes. Links or controls added on every page (${elevated}) need review too; other elements that cannot be seen (hidden or zero-size) stay advisory.`
    : outside;
}

function chromeIntro(ctx: RenderCtx, chrome: ChromeStructureChange[], verdictBlurb: string): string {
  const landmark = chrome.every(({ change }) => isChromeLandmarkPath(change.path));
  if (ctx.layout === 'visual-first') {
    // The heading above says what happened and where; this line adds only what follows from it.
    return `_${chrome.length === 1 ? 'It is' : 'Each is'} listed once here, not once per page${landmark ? `; ${chrome.length === 1 ? 'it sits' : 'each sits'} inside a nav, header or footer` : ''}. ${verdictBlurb}_`;
  }
  return (
    `_Each element below was added or removed in the same way on every captured page that shows its ` +
    `container${landmark ? ' (inside a nav, header or footer)' : ''}, ` +
    `so it is listed once here, not once per page. ${verdictBlurb}_`
  );
}

export function renderChromeStructureSection(
  ctx: RenderCtx,
  chrome: ChromeStructureChange[],
  opts: { elevatedNavigableAdds?: number; elevatedVisibleStructure?: number } = {},
): string[] {
  if (chrome.length === 0) return [];
  const n = chrome.length;
  const said = new Set<string>();
  const verdictBlurb = chromeVerdictBlurb(ctx, opts.elevatedNavigableAdds ?? 0, opts.elevatedVisibleStructure ?? 0);
  return [
    '',
    '---',
    '',
    `## ${n === 1 ? '1 element' : `${n} elements`} added or removed on every page that shows ${n === 1 ? 'its' : 'their'} container`,
    '',
    ...(ctx.layout === 'visual-first' ? [] : [chromeIntro(ctx, chrome, verdictBlurb)]),
    ...chrome.flatMap((entry, seq) => {
      const lines = chromeStructureLines(ctx, entry, seq);
      if (ctx.layout !== 'visual-first') return lines;
      // The intro goes under the first section's title, so a PR comment that keeps only sections still has it.
      const [title, ...rest] = lines.slice(1);
      const body = seq === 0 ? [title!, '', chromeIntro(ctx, chrome, verdictBlurb), ...rest] : [title!, ...rest];
      const out = ['', TEXT_SECTION_START];
      appendSayingNotesOnce(out, body, said);
      return [...out, '', SECTION_END];
    }),
  ];
}

export function renderContentSection(
  ctx: RenderCtx,
  surfaces: ContentSurface[],
  opts: { elevatedVisibleStructure?: number } = {},
): { md: string[]; count: number } {
  const count = surfaces.reduce((sum, s) => sum + s.changes.length, 0);
  if (!count) return { md: [], count: 0 };
  const elevated = opts.elevatedVisibleStructure ?? 0;
  const heading =
    elevated > 0 ? '## 📝 Content and structure changes' : '## 📝 Content and structure changes (advisory)';
  const blurb =
    elevated > 0
      ? ctx.layout === 'visual-first'
        ? `_${count} content/structure change(s). Pure text, invisible/zero-size DOM churn, retags, and live/age/clock ` +
          `text stay advisory and do not alone change the verdict; the visible additions/removals are named at the top._`
        : `_${count} content/structure change(s). **Visible element additions/removals (${elevated}) are reviewable** and ` +
          `gate the check; approve them with the other changes. Pure text, ` +
          `invisible/zero-size DOM churn, retags, and live/age/clock text stay advisory and do not alone change the verdict._`
      : `_${count} content/structure change(s). **Advisory only** — content and DOM structure are not part of the ` +
        `computed-style certification and do not affect the check._`;
  const visual = ctx.layout === 'visual-first';
  const md: string[] = visual ? ['', '---', '', heading] : ['', '---', '', heading, '', blurb];
  let seq = 0;
  const said = new Set<string>();
  for (const [index, surface] of surfaces.entries()) {
    const out = renderContentSurface(ctx, surface, seq, visual && index === 0 ? blurb : undefined);
    if (ctx.layout === 'visual-first') appendSayingNotesOnce(md, out.md, said);
    else out.md.forEach((appended) => md.push(appended));
    seq = out.seq;
  }
  return { md, count };
}
