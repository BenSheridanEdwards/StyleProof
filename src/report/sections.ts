import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { PNG } from 'pngjs';
import { isChromeLandmarkPath } from '../change-chrome.js';
import { captureKeysIn } from '../capture.js';
import type { DiffCounts } from '../diff.js';
import type { BaselineProvenance, SurfaceCaptureFailure } from '../map-store.js';
import type { ReportOptions, ReportResult } from '../report.js';
import { safeKey, surfaceBase } from '../change-groups.js';
import { cropPng, cropStem, readPng } from './png.js';
import { cropBudgetNote, writeBudgetedPng, type CropBudget } from './crop-budget.js';
import { oneSidedStatus, type OneSidedStatus } from './headline.js';
import { COMPACT_SECTION_MARKER, moreSectionsLine, SECTION_END, TEXT_SECTION_START } from './section-meta.js';
import { renderArtifactHtmlChecked } from './html.js';
import { entryAt, writeEntry } from './entry.js';
import type { DigestRow } from './digest.js';
import { publishedReach, type ReportReach } from './reach.js';
import { reserveScriptNotice, budgetScriptReach, jsonBytes } from './script-units.js';
import { renderChangeGroup } from './regions.js';
import {
  capturedPagesLabel,
  formatSurfaceWithContext,
  presentationMaps,
  type ChangeGroup,
  type PreparedSurface,
  type RenderCtx,
} from './shared.js';

/** Section loops, the report.md byte budget, and the report.json writer. */

export const DEFAULT_MAX_ARTIFACT_BYTES = 2_000_000;
export const DEFAULT_MAX_JSON_BYTES = 450_000;
export const DEFAULT_MAX_REPORT_BYTES = 400_000;

// Hidden marker on a new-surface heading so the PR-comment layer recognises one-sided surfaces.
const NEW_SURFACE_MARKER = '<!-- styleproof-new -->';

type OneSidedText = { heading: (key: string) => string; alt: string; note: (key: string) => string };

const ONE_SIDED: Record<OneSidedStatus, OneSidedText> = {
  removed: {
    heading: (key) => `### \`${key}\` · REMOVED surface 🗑️`,
    alt: 'removed surface',
    note: () =>
      `_Present in the baseline but not captured on head. This is a **removal** to review, not an addition; approving accepts the disappearance._`,
  },
  new: {
    heading: (key) => `### \`${key}\` · new surface ${NEW_SURFACE_MARKER}`,
    alt: 'new surface',
    note: () =>
      `_No baseline to compare against. This is a reviewable first-adoption surface; approve it before it becomes part of the baseline._`,
  },
  'capture-failed': {
    heading: (key) => `### \`${key}\` · baseline repair needed ⚠️`,
    alt: 'baseline repair needed',
    note: (key) =>
      `_The matching baseline surface capture failed. This is **baseline repair needed**, not first adoption and not a base recapture failure; repair \`${key}\` on the named SHA in the receipt above._`,
  },
};

// Most viewport-height tiles one one-sided page gets (#756); past it the report says how much it shows.
const MAX_ONE_SIDED_TILES = 8;

type Tile = { stem: string; top: number; bottom: number };

/** Viewport-height crops from the top of the captured page, covering it up to the tile cap (#756). */
function writeOneSidedTiles(ctx: RenderCtx, png: PNG, surface: string, tileHeight: number, crop: number): Tile[] {
  const count = Math.min(MAX_ONE_SIDED_TILES, Math.ceil(png.height / tileHeight));
  const tiles: Tile[] = [];
  for (let i = 0; i < count; i++) {
    const top = i * tileHeight;
    const h = Math.min(tileHeight, png.height - top);
    // The first tile keeps the pre-#756 name, so single-viewport reports are unchanged.
    const stem = cropStem(surface, `${crop}-new${i === 0 ? '' : `-${i + 1}`}`);

    if (!writeBudgetedPng(ctx, `${stem}.png`, cropPng(png, { x: 0, y: top, w: png.width, h }, png.width, h).png)) {
      ctx.crops.omitted++;

      if (ctx.crops.exhausted) break;
      continue;
    }
    tiles.push({ stem, top, bottom: top + h });
  }
  return tiles;
}

/** Markdown for the tiles: each part numbered with its pixel range, and any unshown tail said plainly. */
function oneSidedTileLines(ctx: RenderCtx, tiles: Tile[], capturedHeight: number, alt: string, caption: string) {
  const md: string[] = [];
  tiles.forEach((t, i) => {
    const part =
      tiles.length > 1 || t.top > 0
        ? ` · part ${i + 1} of ${tiles.length} · ${t.top}–${t.bottom} of ${capturedHeight}px`
        : '';
    md.push('', `![${alt}](${ctx.img(`${t.stem}.png`)})`, '', `<sub>${caption}${part}</sub>`);
  });
  const shown = tiles.reduce((sum, tile) => sum + tile.bottom - tile.top, 0);
  const omittedPosition = tiles[0].top === 0 && shown === tiles[tiles.length - 1].bottom ? ' below' : '';
  if (shown < capturedHeight) {
    md.push(
      '',
      `_⚠️ Page capped: showing ${shown} of ${capturedHeight}px — the remaining ${capturedHeight - shown}px${omittedPosition} are ` +
        `not shown in this report, so approving this surface accepts content not reviewed here._`,
    );
  }
  return md;
}

/** A surface present on one side only: the captured side's whole page as viewport-height tiles, no diff. */
function renderOneSided(
  ctx: RenderCtx,
  p: PreparedSurface,
  status: OneSidedStatus,
  seq: { crop: number },
): { md: string[]; json: Record<string, unknown> } {
  const side = p.sd.missing === 'before' ? 'after' : 'before';
  const srcDir = side === 'after' ? ctx.afterDir : ctx.beforeDir;
  const map = ctx.load(srcDir, p.sd.surface);
  const png = readPng(path.join(srcDir, `${p.sd.surface}.png`));
  const key = safeKey(p.sd.surface);
  const text = ONE_SIDED[status];
  const md: string[] = ['', text.heading(key), '', `_${formatSurfaceWithContext(p.sd.surface, map)}_`];
  const json: Record<string, unknown> = {
    surface: p.sd.surface,
    missing: p.sd.missing,
    isNew: status === 'new',
    isRemoved: status === 'removed',
    baselineStatus: status,
    classification: p.sd.classification,
  };
  if (png) {
    seq.crop++;
    const tileHeight = Math.max(1, Math.min(ctx.maxHeight, png.height, map.viewport?.height ?? png.height));
    const tiles = writeOneSidedTiles(ctx, png, p.sd.surface, tileHeight, seq.crop);

    if (tiles.length > 0) {
      const caption = `${side} · ${formatSurfaceWithContext(p.sd.surface, map)}`;
      oneSidedTileLines(ctx, tiles, png.height, `${text.alt} — ${side}`, caption).forEach((appended) =>
        md.push(appended),
      );
      json.image = `${tiles[0].stem}.png`;
      // Additive (#756): every tile, and how much of the captured height they show.
      json.images = tiles.map((t) => `${t.stem}.png`);
      json.shownHeight = tiles.reduce((sum, tile) => sum + tile.bottom - tile.top, 0);
      json.capturedHeight = png.height;
    } else {
      md.push('', cropBudgetNote(ctx.crops));
    }
  } else {
    md.push(
      '',
      `_Captured only in the **${side}** set; no screenshot saved (run captures with \`screenshots: true\`)._`,
    );
  }
  if (ctx.layout !== 'visual-first') md.push('', text.note(key));
  else if (status !== 'new') {
    md.splice(1, 0, TEXT_SECTION_START);
    md.push('', SECTION_END);
  }
  return { md, json };
}

/**
 * The shared-chrome banner (#193), emitted once above the promoted groups. It names only the pages
 * each group changed the same way on: another page can show the element with a different change, so
 * the union of the groups' pages is named only when every group is on every captured page.
 */
function chromeCalloutLines(groupBases: number[], totalBases: number, landmark: boolean): string[] {
  const one = groupBases.length === 1;
  const where = one
    ? capturedPagesLabel(groupBases[0], totalBases)
    : groupBases.every((bases) => bases >= totalBases)
      ? capturedPagesLabel(totalBases, totalBases)
      : undefined;
  const subject = one ? 'This change is' : `These ${groupBases.length} changes are each`;
  return [
    '',
    '---',
    '',
    `## ${one ? 'The same change' : 'The same changes'} on ${where ?? 'more than one captured page'}`,
    '',
    `_${subject} the same on ${where ?? 'more than one captured page'}` +
      `${landmark ? ` (${one ? 'it sits' : 'they sit'} in a nav, header or footer)` : ''}, so ` +
      `${one ? 'it is' : 'each is'} shown once here, not once per page._`,
  ];
}

function cappedNoticeLines(budget: number): string[] {
  return [
    '',
    '## … more changed surfaces (summarized to keep this report renderable)',
    '',
    `_This report reached its ~${Math.round(budget / 1000)} KB display budget (GitHub does not render ` +
      `markdown past ~512 KB), so the surfaces below are listed as one-liners. Their full property ` +
      `tables remain in the original diff input; available crops are in \`crops/\` — the certification above covers every ` +
      `surface; only the inline detail is capped._`,
    '',
  ];
}

/** The shorter cap notice, for budgets too small for cappedNoticeLines. */
function omittedNoticeLines(budget: number): string[] {
  return [
    '',
    `_Inline detail omitted at the ${budget}-byte display budget; use the original diff input for full data._`,
    '',
  ];
}

/** One-liner for a budget-capped change group: name · change count · crop link. */
function compactChangeSummary(ctx: RenderCtx, cg: ChangeGroup, json: Record<string, unknown>): string {
  const more = cg.surfaces.length > 1 ? ` (+${cg.surfaces.length - 1} more)` : '';
  const images = (json.regions as Array<{ images?: { composite?: string; after?: string } }> | undefined)?.[0]?.images;
  const composite = images?.composite ?? images?.after;
  const link = composite ? ` — [crop](${ctx.img(composite)})` : '';
  return `- \`${safeKey(cg.rep.sd.surface)}\`${more} · ${cg.rep.findings.length} change(s)${link}`;
}

/** Stands in for an Evidence block too large for the budget, so it is never dropped silently. */
function evidenceOmittedLines(budget: number): string[] {
  return ['', `_Evidence (warnings & failures) omitted at the ${budget}-byte display budget._`];
}

const markdownByteLength = (lines: string[]): number => Buffer.byteLength(`${lines.join('\n')}\n`, 'utf8');
// What appending these lines adds to report.md.
const addedBytes = (lines: string[]): number => (lines.length === 0 ? 0 : markdownByteLength(lines));

/** One queued Markdown block: its full lines, and the one-line summary that replaces them past the budget. */
export type ReportBlock = { full: string[]; summary?: string };
type Block = ReportBlock;

/**
 * The report.md accumulator with its byte budget: GitHub refuses to render markdown
 * past ~512 KB. Sections are queued and laid out by finish(): a report that fits is
 * written as queued; otherwise full detail runs while it leaves room for the cap
 * notice, a closing count and the Evidence tail, each remaining section becomes its
 * one-line summary, and summaries that no longer fit are counted (the data stays in
 * the original diff input). An Evidence tail too large for that is replaced by a
 * one-line stand-in.
 */
export class ReportMarkdown {
  readonly lines: string[] = [];
  private readonly blocks: Block[] = [];
  /** Whether the byte budget cut anything: a trimmed headline or a capped layout. */
  private trimmed = false;
  /**
   * Lines that add to the opening but are never worth a cut: they go first, as a whole, when the
   * budget would cut anything else (the named added or removed elements, #1611).
   */
  optional: string[] = [];
  constructor(
    private readonly maxBytes: number,
    private readonly visualFirst = false,
  ) {}

  private compactLine(line: string): string {
    return this.visualFirst ? `${line}${COMPACT_SECTION_MARKER}` : line;
  }

  /** Queue lines kept in either layout while they fit: a heading or a closing note. */
  append(lines: string[]): Block | undefined {
    if (!lines.length) return undefined;
    const block = { full: lines };
    this.blocks.push(block);
    return block;
  }

  /** Queue full detail and the one-line summary that replaces it past the budget. */
  detail(detail: string[], summary: string): Block | undefined {
    if (!detail.length) return undefined;
    const block = { full: detail, summary };
    this.blocks.push(block);
    return block;
  }

  /**
   * A copy with the same lines and queued blocks (each block's lines copied), not yet laid out.
   * `blocks`, when given, gets each queued block's copy.
   */
  clone(blocks?: Map<Block, Block>): ReportMarkdown {
    const copy = new ReportMarkdown(this.maxBytes, this.visualFirst);
    for (const line of this.lines) copy.lines.push(line);
    for (const block of this.blocks) {
      const twin = { ...block, full: block.full.slice() };
      blocks?.set(block, twin);
      copy.blocks.push(twin);
    }
    copy.trimmed = this.trimmed;
    copy.optional = this.optional;
    return copy;
  }

  /** Whether the byte budget cut anything, once finish() has laid the report out. */
  cut(): boolean {
    return this.trimmed;
  }

  mapQueued(rewrite: (line: string) => string): void {
    for (const block of this.blocks) block.full = block.full.map(rewrite);
  }

  /** Remove the optional lines, as a whole; true when they were there. */
  private dropOptional(): boolean {
    const n = this.optional.length;
    const at = n ? this.lines.findIndex((_, i) => this.optional.every((line, j) => this.lines[i + j] === line)) : -1;
    if (at < 0) return false;
    this.lines.splice(at, n);
    return true;
  }

  /** Drop trailing lines until the headline itself fits the budget. */
  trimToBudget(): void {
    if (markdownByteLength(this.lines) > this.maxBytes) this.dropOptional();
    while (this.lines.length > 0 && markdownByteLength(this.lines) > this.maxBytes) {
      this.lines.pop();
      this.trimmed = true;
    }
  }

  /** Lay out the queued sections, then the tail (the Evidence block), inside the budget. */
  finish(evidence: string[], notices: string[] = [], requireNotices = false): void {
    let tail = [...notices, ...evidence];
    const all = [...this.blocks.flatMap((b) => b.full), ...tail];
    if (this.push(all, 0) || (this.dropOptional() && this.push(all, 0))) return;
    this.trimmed = true;
    const count = addedBytes(['', this.compactLine(moreSectionsLine(this.summariesFrom(0)))]);
    // Evidence that leaves no room for the short notice and the count gives way to a stand-in line.
    if (!this.fits(tail, addedBytes(omittedNoticeLines(this.maxBytes)) + count)) {
      tail = [...notices, ...evidenceOmittedLines(this.maxBytes)];
    }
    if (requireNotices && !this.fits(tail, this.summariesFrom(0) ? count : 0)) {
      throw new Error('report byte budget cannot show critical omission notices; increase maxReportBytes');
    }
    const closing = count + addedBytes(tail);
    const dropped = this.layOutCapped(closing);
    if (dropped > 0) this.push(['', this.compactLine(moreSectionsLine(dropped))], addedBytes(tail));
    this.push(tail, 0);
  }

  /** Full detail, then one-liners, always leaving `closing` bytes; returns the summaries left out. */
  private layOutCapped(closing: number): number {
    const fullNotice = cappedNoticeLines(this.maxBytes);
    const notice = this.fits(fullNotice, closing) ? fullNotice : omittedNoticeLines(this.maxBytes);
    let i = 0;
    // Full detail while it leaves room for the notice too; a heading that does not fit is skipped.
    for (; i < this.blocks.length; i++) {
      const { full, summary } = this.blocks[i];
      if (!this.push(full, addedBytes(notice) + closing) && summary !== undefined) break;
    }
    if (i === this.blocks.length) return 0;
    // No one-liner without the notice that explains it: a budget too small for both counts them all.
    if (!this.push(notice, closing)) return this.summariesFrom(i);
    // Then one-liners (and headings) until one does not fit; the rest are counted.
    for (let j = i; j < this.blocks.length; j++) {
      const { full, summary } = this.blocks[j];
      if (!this.push(summary === undefined ? full : [this.compactLine(summary)], closing)) return this.summariesFrom(j);
    }
    return 0;
  }

  private summariesFrom(i: number): number {
    return this.blocks.slice(i).filter((b) => b.summary !== undefined).length;
  }

  /** Whether the lines fit with `reserve` bytes to spare. */
  private fits(lines: string[], reserve: number): boolean {
    return lines.length === 0 || markdownByteLength([...this.lines, ...lines]) + reserve <= this.maxBytes;
  }

  /** Append when the lines fit with `reserve` bytes to spare; returns false (and appends nothing) otherwise. */
  private push(lines: string[], reserve: number): boolean {
    if (!this.fits(lines, reserve)) return false;
    for (const line of lines) this.lines.push(line);
    return true;
  }
}

export type SectionState = { md: ReportMarkdown; json: Array<Record<string, unknown>>; seq: { crop: number } };

export function renderOneSidedSections(
  ctx: RenderCtx,
  out: SectionState,
  missing: PreparedSurface[],
  failures: SurfaceCaptureFailure[],
): { greenfieldNewSurfaces: number } {
  if (missing.length > 0) out.md.append(['', '## One-sided pages, states, or surfaces — review first']);
  let greenfieldNewSurfaces = 0;
  for (const p of missing) {
    const status = oneSidedStatus(p, failures);
    if (status === 'new') greenfieldNewSurfaces++;
    const rendered = renderOneSided(ctx, p, status, out.seq);
    out.json.push(rendered.json);
    out.md.detail(rendered.md, `- \`${safeKey(p.sd.surface)}\` · ${ONE_SIDED[status].alt}`);
  }
  return { greenfieldNewSurfaces };
}

/**
 * A change block, in render order, for folding across pages: the block of one group of pages that
 * changed the same way, shown for `surface`. `surfaces` are every page of the group, in its order,
 * and `labels` each as its sections label it; `chrome` marks the shared-chrome tier.
 */
export type FoldPage = {
  block: ReportBlock;
  surface: string;
  surfaces: string[];
  labels: string[];
  chrome?: true;
};

/**
 * The shared-chrome banner, for a fold that changes which pages the chrome block covers: the block
 * whose first `size` lines it is, and the banner for chrome groups on these pages.
 */
export type ChromeBanner = { block: ReportBlock; size: number; lines: (groups: string[][]) => string[] };

/** The chrome banner for chrome groups on these pages. */
function chromeBannerFor(
  chrome: ChangeGroup[],
  chromeSurfaceBases: (groups: Array<{ surfaces: string[] }>) => number,
  totalSurfaceBases: number,
): (groups: Array<{ surfaces: string[] }>) => string[] {
  const landmark = chrome.every((group) => group.findings.every((finding) => isChromeLandmarkPath(finding.path)));
  return (groups) =>
    chromeCalloutLines(
      groups.map((group) => chromeSurfaceBases([group])),
      totalSurfaceBases,
      landmark,
    );
}

export function renderChangedSections(
  ctx: RenderCtx,
  out: SectionState,
  groups: { chrome: ChangeGroup[]; rest: ChangeGroup[] },
  chromeSurfaceBases: (groups: Array<{ surfaces: string[] }>) => number,
  totalSurfaceBases: number,
): { totalFindings: number; pages: FoldPage[]; banner?: ChromeBanner } {
  const ordered = [...groups.chrome, ...groups.rest];
  // Each page's change block in render order, the shared-chrome tier first, for folding across pages.
  const pages: FoldPage[] = [];
  if (ordered.length > 0) out.md.append(['', '## Changes']);
  const bannerFor = chromeBannerFor(groups.chrome, chromeSurfaceBases, totalSurfaceBases);
  // The chrome banner rides on the first promoted group only.
  const banner = groups.chrome.length > 0 ? bannerFor(groups.chrome) : [];
  let chromeBanner: ChromeBanner | undefined;
  let totalFindings = 0;
  for (const group of ordered) {
    const rendered = renderChangeGroup(ctx, group, out.seq);
    out.json.push(rendered.json);
    totalFindings += rendered.findingCount;
    const first = group === groups.chrome[0];
    const block = out.md.detail(
      first ? [...banner, ...rendered.md] : rendered.md,
      compactChangeSummary(ctx, group, rendered.json),
    );
    if (!block) continue;
    if (first)
      chromeBanner = { block, size: banner.length, lines: (s) => bannerFor(s.map((surfaces) => ({ surfaces }))) };
    const chrome = groups.chrome.includes(group) ? { chrome: true as const } : {};
    pages.push({ block, surface: group.rep.sd.surface, ...groupPages(ctx, group), ...chrome });
  }
  return { totalFindings, pages, ...(chromeBanner ? { banner: chromeBanner } : {}) };
}

/** A group's pages in its own order, each labelled as its sections label it. */
function groupPages(ctx: RenderCtx, group: ChangeGroup): { surfaces: string[]; labels: string[] } {
  return {
    surfaces: group.surfaces,
    labels: group.surfaces.map((surface) => {
      const [before, after] = presentationMaps(ctx, surface);
      return formatSurfaceWithContext(surface, before, after);
    }),
  };
}

const inRange = (v: unknown, lo: number, hi: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
const RECIPE_ACTIONS = new Set(['hover', 'focus', 'press', 'click', 'route']);

/** One coverage-table row for a captured state-recipe variant, or undefined. */
function stateCoverageRow(ctx: RenderCtx, captureKey: string): string[] | undefined {
  const metadata = ctx.load(ctx.afterDir, captureKey).metadata;
  const recipe = metadata?.stateRecipe;
  if (metadata?.variantKind !== 'state-recipe' || !recipe) return undefined;
  const action = RECIPE_ACTIONS.has(recipe.action) ? recipe.action : 'unknown';
  let evidence = 'captured';
  if (inRange(recipe.observationMs, 50, 5_000)) evidence = `observation ${recipe.observationMs} ms`;
  else if (action === 'route' && inRange(recipe.status, 400, 599)) evidence = `response ${recipe.status}`;
  return [
    safeKey(metadata.surfaceKey || surfaceBase(captureKey)).slice(0, 120),
    safeKey(recipe.stateKey || metadata.variantKey || captureKey).slice(0, 120),
    action,
    evidence,
  ];
}

/** Captured state-recipe variants on head, as a coverage table. */
export function stateCoverageLines(ctx: RenderCtx): string[] {
  const rows = new Map<string, string[]>();
  for (const captureKey of captureKeysIn(ctx.afterDir)) {
    const row = stateCoverageRow(ctx, captureKey);
    if (row) rows.set(row.join('\0'), row);
  }
  if (rows.size === 0) return [];
  const ordered = [...rows.values()].sort(
    (a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]) || a[2].localeCompare(b[2]),
  );
  const surfaceCount = new Set(ordered.map((r) => r[0])).size;
  return [
    '',
    '## State coverage',
    '',
    `Captured recipe states: ${ordered.length} across ${surfaceCount} surface${surfaceCount === 1 ? '' : 's'}.`,
    '',
    '| Surface | State | Action | Evidence |',
    '| --- | --- | --- | --- |',
    ...ordered.map(
      ([surface, state, action, evidence]) => `| \`${surface}\` | \`${state}\` | \`${action}\` | ${evidence} |`,
    ),
    '',
    '_Discovery outcomes such as skipped, deduplicated, timed out, or requires fixture are recorded by the state harvester; this capture report does not infer them._',
  ];
}

export type ReportArtifacts = Pick<
  ReportResult,
  | 'comparison'
  | 'comparability'
  | 'reportConsistency'
  | 'certificationFailure'
  | 'baselineFailures'
  | 'confidence'
  | 'legacyPairs'
  | 'criticalStates'
> & {
  outDir: string;
  /** The unfolded report.md when report.md is folded across pages (gap 4); otherwise absent. */
  unfoldedMd?: string[];
  /**
   * The report.md with only identical sections folded, when report.md also folds the same change
   * on different elements (#1512) and the identical-only one folds too; otherwise absent.
   */
  identicalMd?: string[];
  htmlMaxBytes?: number;
  deferHtml?: boolean;
  maxJsonBytes?: number;
  maxArtifactBytes?: number;
  crops: CropBudget;
  md: string[];
  gateMode: NonNullable<ReportOptions['gateMode']>;
  counts: DiffCounts;
  content: {
    evaluated: boolean;
    changes: number;
    advisory: true;
    globalChrome?: number;
    elevatedNavigableChromeAdds?: number;
    elevatedVisibleStructure?: number;
  };
  surfaces: Array<Record<string, unknown>>;
  baselineProvenance: BaselineProvenance | null;
  liveTextFreeze: { violated: boolean; reason?: string } | null;
  headOnlyVolatile?: ReportResult['headOnlyVolatile'];
  baseOnlyVolatile?: ReportResult['baseOnlyVolatile'];
  /** Base capture failures set aside because the base never declared the surface. */
  undeclaredOnBase?: string[];
  digest: DigestRow[];
  reach?: ReportReach;
};

/** Build the JSON before finishing Markdown, so its omissions can be disclosed inside the cap. */
export function buildReportJson(a: ReportArtifacts) {
  const json = {
    gateMode: a.gateMode,
    counts: a.counts,
    rawCounts: a.comparison.rawCounts,
    reviewableCounts: a.comparison.reviewableCounts,
    comparison: a.comparison,
    comparability: a.comparability,
    reportConsistency: a.reportConsistency,
    certificationFailure: a.certificationFailure,
    baselineFailures: a.baselineFailures,
    partialBaseline: a.baselineFailures.length > 0,
    // Additive, only when present, so reports without it keep their bytes.
    ...(a.undeclaredOnBase?.length ? { undeclaredOnBase: a.undeclaredOnBase } : {}),
    content: a.content,
    surfaces: a.surfaces,
    // Additive (#399 confidence badge, #367 baseline provenance): a consumer must
    // never read one green as full certification.
    confidence: a.confidence,
    ...(a.baselineProvenance ? { baselineProvenance: a.baselineProvenance } : {}),
    ...(a.liveTextFreeze ? { liveTextFreeze: a.liveTextFreeze } : {}),
    // Additive, only when present, so a clean report's bytes are unchanged.
    ...(a.headOnlyVolatile?.length || a.baseOnlyVolatile?.length
      ? {
          volatility: {
            headOnly: a.headOnlyVolatile ?? [],
            ...(a.baseOnlyVolatile?.length ? { baseOnly: a.baseOnlyVolatile } : {}),
          },
        }
      : {}),
    ...(a.legacyPairs ? { legacyPairs: a.legacyPairs } : {}),
    ...(a.criticalStates ? { criticalStates: a.criticalStates } : {}),
    // Additive (#831), only when non-empty, so a clean report's bytes are unchanged.
    ...(a.digest.length ? { digest: a.digest } : {}),
    // Additive (#996), only when a capture carries a reach ledger, so other reports keep their bytes.
    ...(a.reach ? { reach: reserveScriptNotice(a.reach) } : {}),
  };

  if (a.crops.omitted) {
    Object.assign(json, {
      cropBudget: {
        maxFiles: a.crops.maxFiles,
        maxBytes: a.crops.maxBytes,
        files: a.crops.files,
        bytes: a.crops.bytes,
        omitted: a.crops.omitted,
      },
    });
  }

  const maxBytes = a.maxJsonBytes ?? DEFAULT_MAX_JSON_BYTES;
  const capped = capFindings(json, maxBytes);
  const script = budgetScriptReach(a.reach, capped.json.reach, maxBytes - jsonBytes(capped.json));
  return {
    ...capped,
    json: { ...capped.json, ...(script.reach ? { reach: publishedReach(script.reach) } : {}) },
    scriptUnitsOmitted: script.omitted,
    scriptDetailsOmitted: script.detailsOmitted,
  };
}

function capFindings<T extends Pick<ReportArtifacts, 'surfaces'>>(json: T, maxBytes: number) {
  const unchanged = { json, findingsOmitted: { rows: 0, groups: 0 } };

  if (Buffer.byteLength(JSON.stringify(json, null, 2)) <= maxBytes) return unchanged;

  const surfaces = json.surfaces.map((s) =>
    Array.isArray(s.findings) && s.findings.length > 0 ? { ...s, findings: [], findingsOmitted: s.findings.length } : s,
  );

  const total = surfaces.reduce((n, s) => n + (Number(s.findingsOmitted) || 0), 0);
  const findingsBudget = { maxBytes, listed: 0, omitted: total, total };
  const capped = { ...json, surfaces, findingsBudget };
  const fits = () => Buffer.byteLength(JSON.stringify(capped, null, 2)) <= maxBytes;
  // Untrimmable metadata and one-sided entries must survive even when the skeleton cannot fit.

  if (!fits())
    return {
      json: capped,
      findingsOmitted: { rows: total, groups: surfaces.filter((s) => s.findingsOmitted).length },
    };

  for (const [i, original] of json.surfaces.entries()) {
    if (!Array.isArray(original.findings)) continue;
    const skeleton = surfaces[i];
    surfaces[i] = original;
    findingsBudget.listed += original.findings.length;
    findingsBudget.omitted -= original.findings.length;

    if (fits()) continue;
    surfaces[i] = skeleton;
    findingsBudget.listed -= original.findings.length;
    findingsBudget.omitted += original.findings.length;
    break;
  }

  return {
    json: capped,
    findingsOmitted: { rows: findingsBudget.omitted, groups: surfaces.filter((s) => s.findingsOmitted).length },
  };
}

export { writeEntry };

/** The unfolded report.md beside a folded one (gap 4), for outputs cut to a budget of their own. */
export const UNFOLDED_REPORT_MD = 'report.unfolded.md';
/**
 * The report.md with only identical sections folded (#1519's fold), beside a report.md that also
 * folds the same change on different elements (#1512): the first fallback for outputs cut to a
 * budget of their own, before the unfolded one.
 */
export const IDENTICAL_FOLDED_REPORT_MD = 'report.identical-folded.md';

/** Whether a regular file is at `file`: a directory or symlink with the twin's name is never a twin. */
export function isRegularFile(file: string): boolean {
  return entryAt(file)?.isFile() ?? false;
}

/**
 * Replace `file`'s directory entry with `content`: written to a new temporary file in the same
 * directory, then renamed over it, so nothing is written through an existing file (a hard link to
 * another report file, say).
 */
export function replaceFile(file: string, content: string): void {
  const temp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${randomUUID()}.tmp`);
  // `wx` creates the temp file or fails; once it exists it is ours, so any later failure removes it.
  const fd = fs.openSync(temp, 'wx');
  try {
    try {
      fs.writeFileSync(fd, content);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temp, file);
  } catch (error) {
    fs.rmSync(temp, { force: true });
    throw error;
  }
}

/**
 * report.html for the report.md already on disk (gap 4). report.md and report.html share the
 * artifact budget, so they fold together or not at all. With a twin (`twin`, main's report.md),
 * the folded HTML is kept only when its budget cuts nothing. Otherwise, including when it throws,
 * the identical-only twin (`identical`, #1519's fold), when given, is tried the same way: kept, it
 * replaces report.md and the unfolded twin stays. Otherwise report.md is replaced by the unfolded
 * twin, no twin is left, and the HTML is rendered from it: main's HTML, and should that render
 * throw, main's error with main's report.md on disk. `render` takes a whole report.md and counts it
 * as the receipts, so they are the report.md shipped.
 */
export function artifactHtml(
  render: (markdown: string) => { text: string; cut: boolean },
  files: { md: string; twin: string; identical?: string; html: string },
  markdown: string,
  twin: string | undefined,
  identical?: string,
): string {
  if (twin !== undefined) {
    const uncut = (text: string): string | undefined => {
      try {
        const rendered = render(text);
        return rendered.cut ? undefined : rendered.text;
      } catch {
        // This folded report.html could not fit its budget at all: the next version decides.
        return undefined;
      }
    };
    const folded = uncut(markdown);
    if (folded !== undefined) return folded;
    if (identical !== undefined && files.identical !== undefined) {
      const kept = uncut(identical);
      // The identical-only twin on disk becomes report.md in one rename; the unfolded twin stays.
      if (kept !== undefined) {
        fs.renameSync(files.identical, files.md);
        return kept;
      }
      fs.unlinkSync(files.identical);
    }
    // The unfolded twin on disk becomes report.md in one rename: no new entry is needed.
    fs.renameSync(files.twin, files.md);
  }
  try {
    return render(twin ?? markdown).text;
  } catch (error) {
    // No report.html for this run: remove an earlier run's entry (a file or a link, never its
    // target), so it never sits beside this report.md. A directory with its name is left alone.
    const earlier = entryAt(files.html);
    if (earlier && !earlier.isDirectory()) fs.unlinkSync(files.html);
    throw error;
  }
}

/** Whether a twin can be written at `file`: nothing is there, or a regular file is. */
const twinFree = (file: string): boolean => !entryAt(file) || isRegularFile(file);

/**
 * The report.md versions to write. Folded across pages, report.md has its unfolded twin for outputs
 * with a budget of their own, and with the different-elements fold also its identical-only twin. A
 * twin can be written only where no directory or link has its name: otherwise report.md is the
 * version after it.
 */
function artifactVersions(a: Pick<ReportArtifacts, 'outDir' | 'md' | 'unfoldedMd' | 'identicalMd'>) {
  const twinPath = path.join(a.outDir, UNFOLDED_REPORT_MD);
  const identicalPath = path.join(a.outDir, IDENTICAL_FOLDED_REPORT_MD);
  const text = (lines: string[] | undefined) => (lines ? `${lines.join('\n')}\n` : undefined);
  const folded = text(a.md.length > 0 ? a.md : undefined) ?? '';
  const unfolded = text(a.unfoldedMd);
  const identicalText = unfolded === undefined ? undefined : text(a.identicalMd);
  let markdown = folded;
  if (unfolded !== undefined && !twinFree(twinPath)) markdown = unfolded;
  else if (identicalText !== undefined && !twinFree(identicalPath)) markdown = identicalText;
  return {
    markdown,
    twin: markdown === unfolded ? undefined : unfolded,
    identical: markdown === folded ? identicalText : undefined,
    twinPath,
    identicalPath,
  };
}

/** Write the three siblings within one artifact budget: report.md and report.json first, as main. */
export function writeReportArtifacts(a: ReportArtifacts, json = buildReportJson(a).json) {
  const reportMdPath = path.join(a.outDir, 'report.md');
  const reportJsonPath = path.join(a.outDir, 'report.json');
  const reportHtmlPath = path.join(a.outDir, 'report.html');
  const serialized = JSON.stringify(json, null, 2);
  const versions = artifactVersions(a);
  const { twinPath, identicalPath } = versions;
  let { markdown, twin, identical } = versions;

  // Each file replaces its entry, never written through a link an earlier folder left: a later
  // fallback or cleanup then changes only this run's files.
  writeEntry(reportMdPath, markdown);
  writeEntry(reportJsonPath, serialized);
  // Each twin replaces its entry too; a report with no such twin unlinks a stale twin file an
  // earlier report left, and leaves anything else with its name alone. A twin that cannot be
  // created here (a folder that takes no new entries) makes report.md the version after it.
  if (twin !== undefined) {
    try {
      writeEntry(twinPath, twin);
    } catch {
      [markdown, twin, identical] = [twin, undefined, undefined];
      writeEntry(reportMdPath, markdown);
    }
  } else if (isRegularFile(twinPath)) fs.unlinkSync(twinPath);
  if (identical !== undefined) {
    try {
      writeEntry(identicalPath, identical);
    } catch {
      [markdown, identical] = [identical, undefined];
      writeEntry(reportMdPath, markdown);
    }
  } else if (isRegularFile(identicalPath)) fs.unlinkSync(identicalPath);

  if (!a.deferHtml) {
    const render = (text: string) => {
      const rendered = renderArtifactHtmlChecked(text.replace(/\n$/, ''), {
        outDir: a.outDir,
        maxBytes: a.maxArtifactBytes ?? DEFAULT_MAX_ARTIFACT_BYTES,
        htmlMaxBytes: a.htmlMaxBytes,
        receiptBytes: Buffer.byteLength(text) + Buffer.byteLength(serialized) + 256,
      });
      return { text: rendered.html, cut: rendered.cut };
    };
    writeEntry(
      reportHtmlPath,
      artifactHtml(
        render,
        { md: reportMdPath, twin: twinPath, identical: identicalPath, html: reportHtmlPath },
        markdown,
        twin,
        identical,
      ),
    );
  }
  return { reportMdPath, reportJsonPath, reportHtmlPath };
}
