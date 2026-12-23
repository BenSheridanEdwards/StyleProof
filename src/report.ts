import { escapeInlineMarkdown } from './code-span.js';
import { createSectionRegistry } from './report/section-meta.js';
import { finishSections } from './report/change-sections.js';
import type { ReportBlock } from './report/sections.js';
import { capturedComment } from './report/captured.js';
import { assertDistinctSurfaceStems } from './report/png.js';
import fs from 'node:fs';
import path from 'node:path';
import { foldedGeometryFindings } from './report/markdown.js';
import { createCropBudget } from './report/crop-budget.js';
import { entryAt } from './report/entry.js';
import type { ChangeReachLevel } from './config.js';
import { captureKeysIn, mergeSurfaceKeyLookup, surfaceElementPaths } from './capture.js';
import { withStyleMapReadScope } from './capture/map-io.js';
import {
  collectStructureElevation,
  elevateReviewable,
  namedStructureElevation,
  type StructureElevation,
} from './structure-elevation.js';
import { structureChangeIdentity, type ElevatedVisibleStructure } from './visible-structure-gate.js';
import { readBaselineProvenance, type BaselineFailureReceipt } from './map-store.js';
import { readSpecChange, specChangeLines } from './map-store/spec-change.js';
import {
  diffStyleMapDirs,
  auditLiveTextDirs,
  presentationDiffStyleMaps,
  summarizeComparability,
  type ComparabilitySummary,
  type BaseOnlyVolatile,
  type DiffCounts,
  type HeadOnlyVolatile,
  type SurfaceComparability,
  type SurfaceDiff,
} from './diff.js';
import { liveTextFreezeError, type LiveTextAudit } from './live-text.js';
import {
  applyLegacyPairReceipts,
  auditLegacyPairs,
  type DeclaredLegacyPairs,
  type LegacyPairAudit,
} from './legacy-pairs.js';
import {
  applyCriticalObligationReceipts,
  auditCriticalObligations,
  criticalFailureSummary,
  type CriticalObligationAudit,
  type DeclaredCriticalObligations,
} from './critical-obligations.js';
import {
  assertValidCoverage,
  resolveBundleConfidence,
  summarizeConfidence,
  type ConfidenceSummary,
} from './confidence-ledger.js';
import { formatUndeclaredPageListBlock, formatUndeclaredPageListLine, readUndeclaredPageList } from './page-list.js';
import {
  assessComparisonTruth,
  classifyChrome,
  cleanFindingsForDisplay,
  countCapturedSurfaceBases,
  countChangedSurfaceScope,
  type ComparisonTruth,
} from './change-groups.js';
import { dropDeclaredLiveTextGeometry } from './findings-clean.js';
import {
  collectLiveCandidateLabels,
  createMapLoader,
  everyPageElementsLabel,
  type ChangeGroup,
  type PreparedSurface,
  type RenderCtx,
  type ReportLayout,
  type ReportConsistency,
} from './report/shared.js';
import {
  contentHostingSurfacePaths,
  contentSurfaces,
  renderChromeStructureSection,
  renderContentSection,
  splitChromeStructure,
} from './report/content-layer.js';
import {
  buildMigrationGallery,
  renderMigrationGallerySections,
  type MigrationGallery,
} from './report/migration-gallery.js';
import {
  baselineProvenanceLine,
  certificationLines,
  comparabilityLine,
  criticalObligationLines,
  evidenceSection,
  liveTextFreezeLines,
  productStateWarningLines,
  visualFirstProductStateWarningLines,
} from './report/certification.js';
import { buildDigest, chromePageLabels, digestLines } from './report/digest.js';
import {
  baselineFailureDetailLines,
  oneSidedStatus,
  readBaselineInfo,
  headlineParts,
  namedStructureLines,
  reportOpening,
  type BaselineInfo,
  cropGapLines,
} from './report/headline.js';
import { countShownChanges, groupBySignature, sectionSummary } from './report/regions.js';
import { foldAcrossPages, type FoldResult } from './report/fold.js';
import {
  assessReach,
  publishedReach,
  type PublishedReach,
  reachSectionLines,
  reachStripLines,
  reachHeadlineLines,
  reachSummaryLine,
  type ReportReach,
} from './report/reach.js';
import {
  ReportMarkdown,
  DEFAULT_MAX_JSON_BYTES,
  DEFAULT_MAX_REPORT_BYTES,
  renderChangedSections,
  renderOneSidedSections,
  stateCoverageLines,
  writeReportArtifacts,
  buildReportJson,
  type ChromeBanner,
  type ReportArtifacts,
  type SectionState,
} from './report/sections.js';

// Re-exported so consumers (and tests) reach the summariser and grouping
// primitives through the package's report module rather than deep paths.
export { describeChange, colorName, tokenIndex, toHex } from './describe.js';
export {
  summarizeProps,
  summarizePropsWithFollowOns,
  prettyLabel,
  humanLabel,
  assessComparisonTruth,
} from './change-groups.js';
export type { SummarizedProp } from './change-groups.js';
export type { ComparisonTruth } from './change-groups.js';
export { MIGRATION_GALLERY_LABELS, type MigrationGallery } from './report/migration-gallery.js';

/**
 * Visual diff report: for every surface with findings, crop the before/after
 * screenshots around the changed elements (both sides at the SAME page rectangle)
 * and write report.md with side-by-side images plus the exact property changes.
 */

export type ReportOptions = {
  /** Report layout. Defaults to 'visual-first'; choose 'legacy' for the previous crop and detail format. */
  layout?: ReportLayout;
  /** @internal Tests only: `false` keeps every visual-first section on its own page, unfolded. */
  foldPages?: boolean;
  beforeDir: string;
  afterDir: string;
  outDir: string;
  /** Prefix for image URLs in report.md (default: relative paths). */
  imageBaseUrl?: string;
  /** Padding around the union of changed rects (default 12px). */
  pad?: number;
  /**
   * Crop size to start from, for context around tiny changes (default 320×180): the minimum in the legacy
   * layout; visual-first then moves the crop's edges to plain background, so a crop can end smaller or larger.
   */
  minWidth?: number;
  minHeight?: number;
  /** Crops taller than this are clamped (default 1600px). */
  maxHeight?: number;
  /** Legacy layout only: changed-element footprint (px) at or below which a magnified zoom crop is added
   *  (default 64; 0 disables). Visual-first ignores it. */
  zoomBelow?: number;
  /** Max crop regions per surface (default 8). With more style regions than this: visual-first keeps
   *  every section and marks the crops past it `cropOmitted: 'max-crops'`; legacy collapses all of
   *  them into one union crop. Content and structure changes past it stay listed without a crop. */
  maxCrops?: number;
  /** Whole-report crop ceilings (default 60 files / 900_000 bytes). Zero disables crops. */
  maxCropFiles?: number;
  maxCropBytes?: number;
  /** Legacy layout only: row count at which a crop's property tables fold under `<details>`
   *  (default 0 = always; Infinity = never). Visual-first ignores it. */
  foldDetailsAt?: number;
  /** Include size/position-derived longhands. Off by default: on a reflow they would anchor crops to the whole page. */
  includeLayoutNoise?: boolean;
  /** Render the opt-in ADVISORY content layer (needs captures taken with `captureText: true`). Never gates. */
  includeContent?: boolean;
  /** Require explicit matching productState identity on every paired capture. */
  requireStateIdentity?: boolean;
  /** Unbound compare (no trusted SHAs): undeclared legacy pairs render as advisory, like declared ones. Gates unchanged. */
  diagnostic?: boolean;
  /** Declare gates: a precomputed audit wins; otherwise the declarations are audited when armed. */
  legacyPairs?: LegacyPairAudit;
  legacyPairDeclarations?: DeclaredLegacyPairs;
  legacyPairsArmed?: boolean;
  criticalStates?: CriticalObligationAudit;
  criticalObligations?: DeclaredCriticalObligations;
  criticalStatesArmed?: boolean;
  /** Coverage-ledger exclusion keys — a declared obligation that is also excluded fails closed. */
  coverageExclusions?: Iterable<string>;
  /** Byte ceiling for report.md (GitHub stops rendering past ~512 KB); past it, surfaces become one-liners
   *  while the original diff input keeps every row. Default 400_000; Infinity never caps. */
  maxReportBytes?: number;
  /** Findings byte ceiling for report.json. Default 450_000; Infinity never caps. */
  maxJsonBytes?: number;
  /** Combined report.html + report.md + report.json byte ceiling. Default 2_000_000. */
  maxArtifactBytes?: number;
  /** Self-contained HTML byte ceiling. Default 2_000_000. */
  htmlMaxBytes?: number;
  /** @internal CLI renders HTML after finalizing receipt bindings. */
  deferHtml?: boolean;
  /** Migration mode (#566): add the Changed styles / New surfaces / New-removed elements gallery. Gates unchanged. */
  migration?: boolean;
  /** A held capture-spec change (#1624): the opening sentence also says approval is asked for because of it. */
  specChangeApproval?: boolean;
  /** Operational mode recorded in report.json (#580). Defaults to 'certify'. */
  gateMode?: 'certify' | 'review-gate' | 'migration' | 'advisory';
  /** Change Reach is advisory by default; gate holds non-reached J1 rules and J1 ledger gaps. */
  changeReach?: ChangeReachLevel;
  /**
   * Advisory mode: when the head spec declares no `expected` page list, open the report with one
   * plain line naming the pages to declare, and record them in report.json (`pageList`).
   */
  allowUnassertedCompleteness?: boolean;
};

export type ReportComparison = ComparisonTruth & ComparabilitySummary;

export type ReportResult = {
  /** Surfaces carrying a reviewable change (excludes new, one-sided surfaces). */
  changedSurfaces: number;
  /** Genuinely new head surfaces with no baseline to compare. */
  newSurfaces: number;
  /** Every one-sided surface: new, removed, or baseline repair debt. */
  oneSidedSurfaces: number;
  totalFindings: number;
  /** Content-layer changes rendered — advisory entries plus Global chrome entries (0 unless includeContent). Never gates. */
  contentChanges: number;
  /** Canonical comparison truth vs the certification differ. `rawOnlyNoReviewable` must fail closed. */
  comparison: ReportComparison;
  /** Bounded per-capture receipts; identity values and page observations are never included. */
  comparability: SurfaceComparability[];
  legacyPairs?: LegacyPairAudit;
  criticalStates?: CriticalObligationAudit;
  /** Presentation-vs-certification coherence. Any false value must fail closed. */
  reportConsistency: ReportConsistency;
  certificationFailure?: ReturnType<typeof certificationLines>['failure'];
  /** Public baseline capture failures; raw exception details are deliberately excluded. */
  baselineFailures: BaselineFailureReceipt[];
  partialBaseline: boolean;
  /** The head bundle's confidence badge (#399), separate from the visual verdict. */
  confidence: ConfidenceSummary;
  /** Subtrees volatile on the head but compared on the base: excluded, so the report can never certify. */
  headOnlyVolatile: HeadOnlyVolatile[];
  /** Subtrees volatile on the base but settled on the head: excluded, so the report holds them for review. */
  baseOnlyVolatile: BaseOnlyVolatile[];
  reportMdPath: string;
  reportJsonPath: string;
  /** Present only when `migration: true`. */
  migrationGallery?: MigrationGallery;
  /** Change Reach J1 (#996); only when a capture carries a reach ledger. */
  reach?: PublishedReach;
};

function buildContext(opts: ReportOptions, liveText: LiveTextAudit): RenderCtx {
  const { beforeDir, afterDir, outDir, imageBaseUrl = '' } = opts;
  const layout = opts.layout === 'legacy' ? 'legacy' : 'visual-first';
  return {
    beforeDir,
    afterDir,
    outDir,
    img: (rel) => (imageBaseUrl ? `${imageBaseUrl.replace(/\/$/, '')}/${rel}` : rel),
    load: createMapLoader(),
    liveText,
    layout,
    ...(layout !== 'legacy' ? { sections: createSectionRegistry() } : {}),
    padBy: opts.pad ?? 12,
    minWidth: opts.minWidth ?? 320,
    minHeight: opts.minHeight ?? 180,
    maxHeight: opts.maxHeight ?? 1600,
    zoomBelow: layout === 'legacy' ? (opts.zoomBelow ?? 64) : 0,
    maxCrops: opts.maxCrops ?? 8,
    crops: createCropBudget(opts.maxCropFiles ?? 60, opts.maxCropBytes ?? 900_000),
    foldDetailsAt: layout === 'legacy' ? (opts.foldDetailsAt ?? 0) : 0,
    includeNoise: opts.includeLayoutNoise === true,
    requireStateIdentity: opts.requireStateIdentity === true,
  };
}

type Gates = {
  legacyPairs?: LegacyPairAudit;
  criticalStates?: CriticalObligationAudit;
  comparability: SurfaceComparability[];
  /** What the presentation may render; certification always reads `comparability`. */
  displayComparability: SurfaceComparability[];
};

/** The declare gates: precomputed audits win; otherwise audit when armed. Receipts tighten comparability. */
function auditGates(opts: ReportOptions, raw: SurfaceComparability[]): Gates {
  const legacyPairs =
    opts.legacyPairs ??
    (opts.legacyPairsArmed ? auditLegacyPairs(raw, opts.legacyPairDeclarations ?? {}, true) : undefined);
  const criticalStates =
    opts.criticalStates ??
    (opts.criticalStatesArmed
      ? auditCriticalObligations(raw, opts.criticalObligations ?? {}, opts.coverageExclusions ?? [], true)
      : undefined);
  const comparability = applyCriticalObligationReceipts(applyLegacyPairReceipts(raw, legacyPairs), criticalStates);
  const displayComparability = opts.diagnostic ? applyCriticalObligationReceipts(raw, criticalStates) : comparability;
  return { legacyPairs, criticalStates, comparability, displayComparability };
}

function nonCertifying(receipt: SurfaceComparability | undefined, requireStateIdentity: boolean): boolean {
  return (
    receipt?.status === 'incomparable' || (receipt?.status === 'unproven' && (receipt.required || requireStateIdentity))
  );
}

/**
 * Focus each surface on styling intent: presentation findings run through
 * report-only path correspondence, then (unless layout noise is requested) the
 * reflow-casualty strip. Raw `sd.findings`, counts and gates stay on the
 * certification differ. Incomparable / required-unproven pairs render nothing.
 */
function prepareReportSurfaces(
  ctx: RenderCtx,
  surfaces: SurfaceDiff[],
  comparability: SurfaceComparability[],
  includeStructure: boolean,
): PreparedSurface[] {
  const receipts = new Map(comparability.map((entry) => [entry.surface, entry]));
  const blocked = (sd: SurfaceDiff): boolean => nonCertifying(receipts.get(sd.surface), ctx.requireStateIdentity);
  return surfaces
    .map((sd): PreparedSurface => {
      if (sd.missing) return { sd, findings: sd.findings };
      if (blocked(sd)) return { sd, findings: [] };
      const [before, after] = [ctx.load(ctx.beforeDir, sd.surface), ctx.load(ctx.afterDir, sd.surface)];
      const corresponded = presentationDiffStyleMaps(before, after, { includeStructure });
      const focused = ctx.includeNoise ? corresponded : cleanFindingsForDisplay(corresponded);
      const findings = dropDeclaredLiveTextGeometry(focused, ctx.liveText, sd.surface);
      const raw = dropDeclaredLiveTextGeometry(corresponded, ctx.liveText, sd.surface);

      return { sd, findings, folded: foldedGeometryFindings(raw, findings) };
    })
    .filter((s) => s.sd.missing || s.findings.length > 0 || (s.folded?.length ?? 0) > 0);
}

/** With layout noise included, raw-only is not a consistency failure; otherwise keep the fail-closed truth. */
function comparisonForReport(
  comparison: ComparisonTruth,
  includeNoise: boolean,
  reviewableChangedSurfaces: number,
): ComparisonTruth {
  return {
    ...comparison,
    rawOnlyNoReviewable: !includeNoise && comparison.rawOnlyNoReviewable,
    hasReviewableEvidence: comparison.hasReviewableEvidence || (includeNoise && reviewableChangedSurfaces > 0),
  };
}

/** The presentation may simplify raw evidence but never erase every reviewable finding and claim "identical". */
export function assessReportConsistency(
  comparison: ComparisonTruth,
  hasPresentationEvidence: boolean,
): ReportConsistency {
  if (comparison.rawOnlyNoReviewable) return { ok: false, reason: 'raw_only_no_reviewable' };
  if (comparison.hasReviewableEvidence && !hasPresentationEvidence) {
    return { ok: false, reason: 'presentation_collapsed_while_raw_reviewable' };
  }
  return { ok: true, reason: 'aligned' };
}

function liveTextFreezeReceipt(liveText: LiveTextAudit): { violated: boolean; reason?: string } | null {
  if (liveText.freeze && liveText.violations.length > 0)
    return { violated: true, reason: liveTextFreezeError(liveText) };
  return liveText.declared ? { violated: false } : null;
}

/**
 * The opt-in content layer: advisory per-surface entries, with one-sided element changes
 * shared by every surface base that renders their container split out into ONE Global
 * chrome entry each (#754). Migration mode keeps its gallery and the unsplit list.
 */
function renderContentLayer(
  ctx: RenderCtx,
  mode: { includeContent: boolean; migration: boolean },
  surfacePaths: Map<string, Set<string>>,
  surfaceKeyOf: (captureKey: string) => string | undefined,
  elevatedNavigableChromeAdds = 0,
  elevatedVisibleStructure = 0,
  elevatedVisible: ElevatedVisibleStructure[] = [],
) {
  const withContent = mode.includeContent || mode.migration ? contentSurfaces(ctx) : [];
  if (!mode.includeContent) {
    return {
      withContent,
      contentCount: 0,
      renderContentMd: () => [],
      renderChromeMd: () => [],
      globalChrome: 0,
      total: 0,
      reviewable: false,
    };
  }
  // Content chrome hosts only over paired surfaces — unpaired co-hosts must not
  // expand the must-hit set (#767 / #754 residual). Style classifyChrome keeps full surfacePaths.
  const split = mode.migration
    ? { chrome: [], rest: withContent }
    : splitChromeStructure(
        withContent,
        contentHostingSurfacePaths(ctx.beforeDir, ctx.afterDir, surfacePaths),
        surfaceKeyOf,
      );
  const contentCount = split.rest.reduce((sum, surface) => sum + surface.changes.length, 0);
  const elevatedIds = new Set(elevatedVisible.map((e) => structureChangeIdentity(e.change)));
  const globalChrome = split.chrome.length;
  // Rendering writes crops, and crops share one budget. The body renders these after the
  // reviewable style sections, so advisory content crops cannot take the budget first.
  const renderContentMd = () => renderContentSection(ctx, split.rest, { elevatedVisibleStructure }).md;
  const renderChromeMd = () =>
    renderChromeStructureSection(ctx, split.chrome, {
      elevatedNavigableAdds: elevatedNavigableChromeAdds,
      elevatedVisibleStructure,
    });
  return {
    withContent,
    contentCount,
    renderContentMd,
    renderChromeMd,
    globalChrome,
    total: contentCount + globalChrome,
    // Visible additions and removals that this section lists (not Global chrome) gate the check,
    // so the section is not wholly advisory.
    reviewable: split.rest.some((surface) =>
      surface.changes.some((c) => c.kind !== 'text' && elevatedIds.has(structureChangeIdentity(c))),
    ),
  };
}

type SurfaceKeyOf = (captureKey: string) => string | undefined;

type Presentation = {
  prepared: PreparedSurface[];
  /** One-sided surfaces: new, removed, or baseline repair debt. */
  missing: PreparedSurface[];
  /** Paired surfaces shown that also certify; advisory-only (diagnostic display) surfaces are not
   *  presentation evidence for the consistency receipt. */
  certifyingShown: number;
  changeGroups: ChangeGroup[];
  /** Shared-chrome tier (#193): purely presentational — only render order and one banner differ. */
  chrome: { chrome: ChangeGroup[]; rest: ChangeGroup[] };
  shown: DiffCounts;
};

/** What the report shows: prepared surfaces, grouped by change signature and split into the chrome tier. */
function presentSurfaces(
  ctx: RenderCtx,
  surfaces: SurfaceDiff[],
  gates: Gates,
  includeStructure: boolean,
  surfacePaths: Map<string, Set<string>>,
  surfaceKeyOf: SurfaceKeyOf,
): Presentation {
  const prepared = prepareReportSurfaces(ctx, surfaces, gates.displayComparability, includeStructure);
  const missing = prepared.filter((s) => s.sd.missing);
  const paired = prepared.filter((s) => !s.sd.missing);
  const certifyingReceipts = new Map(gates.comparability.map((entry) => [entry.surface, entry]));
  const certifyingShown = paired.filter(
    (s) => s.findings.length > 0 && !nonCertifying(certifyingReceipts.get(s.sd.surface), ctx.requireStateIdentity),
  ).length;
  const changeGroups = groupBySignature(ctx, paired);
  const chrome = classifyChrome(changeGroups, surfacePaths, surfaceKeyOf);
  return { prepared, missing, certifyingShown, changeGroups, chrome, shown: countShownChanges(changeGroups) };
}

/** The certification differ's truth, adjusted for the presentation, with elevated structure counted as reviewable. */
function reportComparison(
  raw: ComparisonTruth,
  summary: ComparabilitySummary,
  includeNoise: boolean,
  certifyingShown: number,
  elevation: StructureElevation,
): ReportComparison {
  const base: ReportComparison = { ...comparisonForReport(raw, includeNoise, certifyingShown), ...summary };
  return { ...base, ...elevateReviewable(base, elevation) };
}

/**
 * Everything below the headline, in render order: baseline failure receipts, one-sided and
 * changed surfaces, Global chrome, the migration gallery, and advisory content. Budget-aware:
 * past the display budget, each block collapses to its one-line notice (the original diff input keeps it all).
 */
function renderReportBody(
  ctx: RenderCtx,
  out: SectionState,
  input: {
    view: Presentation;
    baseline: BaselineInfo;
    content: ReturnType<typeof renderContentLayer>;
    migrationGallery: MigrationGallery | undefined;
    reach: ReportReach | undefined;
    surfaceKeyOf: SurfaceKeyOf;
  },
) {
  const { view, baseline, content, migrationGallery, reach, surfaceKeyOf } = input;
  const { md } = out;
  if (baseline.failures.length > 0 && ctx.layout !== 'visual-first') {
    md.detail(
      baselineFailureDetailLines(baseline.failures),
      `- ${baseline.failures.length} baseline capture failure receipt(s) summarized here; full bounded identities are in report.json`,
    );
  }
  const oneSided = renderOneSidedSections(ctx, out, view.missing, baseline.surfaceFailures);
  const changed = renderChangedSections(
    ctx,
    out,
    view.chrome,
    (chrome) => countChangedSurfaceScope(chrome, surfaceKeyOf).bases,
    countCapturedSurfaceBases(captureKeysIn(ctx.afterDir), surfaceKeyOf),
  );
  md.detail(content.renderChromeMd(), `- ${everyPageElementsLabel(content.globalChrome)}`);
  if (migrationGallery) {
    const g = migrationGallery;
    const hasChangesSection = view.chrome.chrome.length + view.chrome.rest.length > 0;
    md.detail(
      renderMigrationGallerySections(g, ctx.layout, hasChangesSection),
      `- Migration gallery: ${g.changedStyles.length} changed styles, ${g.newSurfaces.length} new surfaces, ${g.newRemovedElements.length} surfaces with element changes`,
    );
  }
  const contentMd = migrationGallery ? [] : content.renderContentMd();
  if (contentMd.length > 0) {
    md.detail(
      contentMd,
      `- ${content.contentCount}${content.reviewable ? '' : ' advisory'} content/structure change(s); full image evidence remains in the published report artifacts.`,
    );
  }
  const reachBlock =
    reach && (ctx.layout !== 'visual-first' || reach.blocking > 0)
      ? md.detail(
          reachSectionLines(reach, ctx.layout === 'visual-first'),
          reachSummaryLine(reach, ctx.layout === 'visual-first'),
        )
      : undefined;
  return { oneSided, changed, reachBlock };
}

/** Evidence lists failures and warnings only; passing checks stay out. */
function evidenceLines(input: {
  certIssues: string[];
  liveText: LiveTextAudit;
  provenanceLine: string;
  visualFirst: boolean;
  comparison: ReportComparison;
  gates: Gates;
  criticalObligations: DeclaredCriticalObligations | undefined;
}): string[] {
  const { certIssues, liveText, provenanceLine, comparison, gates } = input;
  const comparabilityText = comparabilityLine(comparison, gates.legacyPairs);
  // Proven / not-required stay out of Evidence; the above-the-fold warning covers unproven cases.
  const comparabilityEvidence =
    input.visualFirst || /✓ comparable|not required/.test(comparabilityText) ? [] : [comparabilityText, ''];
  return [
    ...certIssues,
    ...liveTextFreezeLines(liveText),
    ...(!input.visualFirst && provenanceLine && !/✓/.test(provenanceLine) ? [provenanceLine, ''] : []),
    ...comparabilityEvidence,
    ...criticalObligationLines(gates.criticalStates, input.criticalObligations),
  ];
}

// Each folded or unfolded version has its own spare bytes after layout.
function expandCriticalKeys(
  versions: (string[] | undefined)[],
  critical: CriticalObligationAudit | undefined,
  budget: number,
  placeholder: string,
  remaining: string,
): void {
  for (const lines of versions) {
    if (!lines) continue;
    const at = lines.indexOf(placeholder);
    if (at < 0) throw new Error('report byte budget cannot show critical verdict; increase maxReportBytes');
    const available = budget - Buffer.byteLength(lines.join('\n') + '\n') + Buffer.byteLength(remaining);
    const detail = criticalFailureSummary(critical, escapeInlineMarkdown, available);
    if (detail) lines[at] = placeholder.slice(0, -remaining.length) + detail;
  }
}

function generateStyleMapReportInternal(opts: ReportOptions, includeStructure: boolean): ReportResult {
  const { beforeDir, afterDir, outDir, gateMode = 'certify' } = opts;
  assertValidCoverage(beforeDir, afterDir);
  const includeContent = opts.includeContent === true;
  const migration = opts.migration === true;

  // 1. Compare the maps and audit the declare gates.
  // Base first, head second: current capture metadata wins when a surface's product key changed.
  const surfaceKeyOf = mergeSurfaceKeyLookup(beforeDir, afterDir);
  const diff = diffStyleMapDirs(beforeDir, afterDir, { includeStructure });
  assertDistinctSurfaceStems(diff.surfaces.map((surface) => surface.surface));
  const gates = auditGates(opts, diff.comparability);
  const liveText = auditLiveTextDirs(beforeDir, afterDir);
  const ctx = buildContext(opts, liveText);
  const rawComparison = assessComparisonTruth(diff.surfaces, diff.counts, gates.comparability, {
    requireStateIdentity: ctx.requireStateIdentity,
    liveText,
  });
  const comparabilitySummary = summarizeComparability(gates.comparability, ctx.requireStateIdentity);
  // crops/ is this report's own folder: a link with its name (to a folder elsewhere) is replaced by one.
  const cropsDir = path.join(outDir, 'crops');
  if (entryAt(cropsDir)?.isSymbolicLink()) fs.unlinkSync(cropsDir);
  fs.mkdirSync(cropsDir, { recursive: true });

  // 2. Decide what the report shows, and what it may claim about it.
  const surfacePaths = surfaceElementPaths(beforeDir, afterDir);
  const view = presentSurfaces(ctx, diff.surfaces, gates, includeStructure, surfacePaths, surfaceKeyOf);
  const reach = assessReach(ctx, opts.changeReach ?? 'warn');
  const baseline = readBaselineInfo(beforeDir, afterDir);
  const elevation = collectStructureElevation({ beforeDir, afterDir, migration, surfacePaths, surfaceKeyOf });
  const comparison = reportComparison(
    rawComparison,
    comparabilitySummary,
    ctx.includeNoise,
    view.certifyingShown,
    elevation,
  );
  // Elevated visible structure / navigable chrome is reviewable presentation evidence even
  // when matched-element style changeGroups are empty (no restyle sections to crop).
  const reportConsistency = assessReportConsistency(
    comparison,
    view.certifyingShown > 0 || view.missing.length > 0 || elevation.dom > 0,
  );
  // Content layer: advisory per-surface + Global chrome display; elevated count colours copy.
  const content = renderContentLayer(
    ctx,
    { includeContent, migration },
    surfacePaths,
    surfaceKeyOf,
    elevation.chrome.count,
    elevation.visible.count,
    elevation.visible.elevated,
  );
  // Confidence is resolved once and shared with report.json so badge and JSON can never disagree.
  const confidenceLedger = resolveBundleConfidence(afterDir);
  const confidence = summarizeConfidence(confidenceLedger);
  const pageList = opts.allowUnassertedCompleteness ? readUndeclaredPageList(afterDir, beforeDir) : null;
  const pageListBlockLines = (list: NonNullable<typeof pageList>): string[] => {
    const block = formatUndeclaredPageListBlock(list);
    return block.length ? ['', ...block] : [];
  };
  const openingWarnings = (warnings: string[]): string[] =>
    pageList ? [...warnings, `⚠ ${formatUndeclaredPageListLine(pageList)}`, ''] : warnings;
  const baselineProvenance = readBaselineProvenance(beforeDir);
  const digest = buildDigest(
    ctx,
    view.missing.map((p) => ({ surface: p.sd.surface, status: oneSidedStatus(p, baseline.surfaceFailures) })),
    view.chrome,
  );

  // 3. Render report.md: verdict first (above the fold), then the product-state warning when it
  // fires — never the certification checklist first, and never a green product-state peer card.
  const reportBudget = opts.maxReportBytes ?? DEFAULT_MAX_REPORT_BYTES;
  const md = new ReportMarkdown(reportBudget, ctx.layout === 'visual-first');
  const named = ctx.layout === 'visual-first' ? namedStructureElevation(ctx, elevation, surfaceKeyOf) : [];
  md.optional = namedStructureLines(named);
  const { lines: certIssues, failure: certificationFailure } = certificationLines(
    beforeDir,
    afterDir,
    { ledger: confidenceLedger, summary: confidence },
    elevation.chrome.count,
  );
  const critical = gates.criticalStates;
  const failure = critical?.armed
    ? new Set([...critical.unresolved, ...critical.failing, ...critical.contradictory]).size
    : 0;
  const headlineInput = (fold?: FoldResult) => ({
    ...(ctx.layout === 'visual-first'
      ? sectionSummary(
          ctx,
          view.changeGroups,
          reach && !reach.gaps.some((gap) => gap.kind === 'ledger') ? reach.rules.length : undefined,
          surfaceKeyOf,
          view.missing.map((p) => p.sd.surface),
          fold,
        )
      : {}),
    changeGroups: view.changeGroups,
    missing: view.missing,
    shown: view.shown,
    changedScope: countChangedSurfaceScope(view.changeGroups, surfaceKeyOf),
    whatChanged:
      ctx.layout === 'visual-first'
        ? []
        : digestLines(digest, chromePageLabels(view.chrome.chrome, captureKeysIn(ctx.afterDir), surfaceKeyOf)),
    volatileCount: diff.volatile,
    headOnlyVolatile: diff.headOnlyVolatile,
    baseOnlyVolatile: diff.baseOnlyVolatile,
    liveCandidateLabels: diff.volatile === 0 ? [] : collectLiveCandidateLabels(beforeDir, afterDir),
    contentCount: content.contentCount,
    globalChromeCount: content.globalChrome,
    elevatedNavigableChromeAdds: elevation.chrome.count,
    elevatedVisibleStructure: elevation.visible.count,
    elevatedStructureDom: elevation.dom,
    elevatedStructureNames: named,
    contentEvaluated: includeContent,
    reportConsistency,
    rawCounts: comparison.rawCounts,
    baseline,
    confidenceBlocked: confidence.counts.inaccessible > 0,
    comparisonBlocked: comparison.blocksCertification || Boolean(failure || certificationFailure),
    reachBlocking: reach?.blocking ?? 0,
    liveTextFreezeViolated: comparison.liveTextFreezeViolated,
  });
  const headline = headlineParts(headlineInput(), ctx.layout === 'visual-first');
  const warnHeadline = ctx.layout === 'visual-first';
  const gateInHeadline = headline.lines.some((line) => line.includes('✗ **Reach gate**'));
  const reachStrip =
    reach && !(warnHeadline && gateInHeadline)
      ? warnHeadline
        ? reachHeadlineLines(reach)
        : reachStripLines(reach)
      : [];
  md.lines.push('## 🗺️ StyleProof report', '');
  // A pull request that edits the capture spec: say so first, since its own pages may have left the compare.
  specChangeLines(readSpecChange(beforeDir, afterDir), { approval: opts.specChangeApproval === true }).forEach(
    (appended) => md.lines.push(appended),
  );
  const bodyOpening =
    ctx.layout === 'visual-first'
      ? reportOpening(headline, openingWarnings(visualFirstProductStateWarningLines(comparison, gates.legacyPairs)))
      : [...openingWarnings(productStateWarningLines(comparison, gates.legacyPairs)), ...headline.lines];
  // Reserve only the verdict and count until the findings and omission notices are laid out.
  const verdict = '✗ **Certification failed**. ';
  const remaining = `(+${failure} more)`;
  const lead = failure ? [verdict + remaining, ''] : [];
  if (certificationFailure) lead.push(certificationFailure.message, '');
  const opening = [...lead, ...bodyOpening];
  opening.forEach((appended) => md.lines.push(appended));
  reachStrip.forEach((appended) => md.lines.push(appended));
  if (failure || certificationFailure) {
    md.trimToBudget();
    if (md.cut())
      throw new Error('report byte budget cannot show critical verdict and warnings; increase maxReportBytes');
  }
  if (ctx.layout !== 'visual-first') stateCoverageLines(ctx).forEach((appended) => md.lines.push(appended));
  md.trimToBudget();
  // A byte cap must never leave the verdict visible while silently dropping reach evidence.
  if (reachStrip[1] && !md.lines.includes(reachStrip[1])) {
    throw new Error('report byte budget cannot show reach status; increase maxReportBytes');
  }

  if (ctx.layout === 'visual-first') ctx.cropGaps = [];
  const gapIndex = md.lines.length;
  const out: SectionState = { md, json: [], seq: { crop: 0 } };
  const migrationGallery = migration ? buildMigrationGallery(diff.surfaces, content.withContent) : undefined;
  const { oneSided, changed, reachBlock } = renderReportBody(ctx, out, {
    view,
    baseline,
    content,
    migrationGallery,
    reach,
    surfaceKeyOf,
  });

  const cropNotice: string[] = [];
  if (ctx.layout !== 'visual-first' && ctx.crops.omitted > 0) {
    if (failure) cropNotice.push('', `_${ctx.crops.omitted} crop(s) omitted by crop size or report budget limits._`);
    else
      md.append([
        '',
        `_${ctx.crops.omitted} crop(s) omitted by crop size or report budget limits ` +
          `(${ctx.crops.maxFiles} files / ${ctx.crops.maxBytes / 1_000_000} MB, \`--max-crop-files\` / \`--max-crop-bytes\`); every change is still listed and counted; full findings remain in the original diff input (not included in the report artifact)._`,
      ]);
  }

  const downscaledLines = (n: number) =>
    n > 0 ? ['', `_${n} crop(s) downscaled to fit the per-image byte limit; these images are smaller than 1:1._`] : [];
  const downscaledBlock = md.append(downscaledLines(ctx.crops.downscaled));

  // Evidence (failures/warnings only) collapses by default under the fold.
  // "Nothing else" when restyles exist but no advisory content / inventory issues.
  const inventoryTouched = certIssues.some((l) => /Inventory/.test(l));
  if (
    view.changeGroups.length > 0 &&
    view.missing.length === 0 &&
    content.total === 0 &&
    !migrationGallery &&
    !inventoryTouched &&
    !(reach && reachSectionLines(reach, ctx.layout === 'visual-first').length > 0)
  ) {
    md.append(['', '_Nothing else — no other element or inventory changes in this compare._']);
  }
  // 4. Write report.md and report.json, and return the result.

  const artifacts: ReportArtifacts = {
    outDir,
    crops: ctx.crops,
    htmlMaxBytes: opts.htmlMaxBytes,
    deferHtml: opts.deferHtml,
    maxJsonBytes: opts.maxJsonBytes,
    maxArtifactBytes: opts.maxArtifactBytes,
    md: md.lines,
    gateMode,
    counts: view.shown,
    comparison,
    comparability: gates.comparability,
    reportConsistency,
    ...(certificationFailure ? { certificationFailure } : {}),
    baselineFailures: baseline.failures,
    undeclaredOnBase: baseline.undeclaredOnBase,
    content: {
      evaluated: includeContent,
      changes: content.total,
      advisory: true,
      ...(content.globalChrome ? { globalChrome: content.globalChrome } : {}),
      ...(elevation.chrome.count ? { elevatedNavigableChromeAdds: elevation.chrome.count } : {}),
      ...(elevation.visible.count ? { elevatedVisibleStructure: elevation.visible.count } : {}),
    },
    surfaces: out.json,
    confidence,
    baselineProvenance,
    liveTextFreeze: liveTextFreezeReceipt(liveText),
    headOnlyVolatile: diff.headOnlyVolatile,
    baseOnlyVolatile: diff.baseOnlyVolatile,
    legacyPairs: gates.legacyPairs,
    criticalStates: gates.criticalStates,
    digest,
    reach,
  };

  const { json, findingsOmitted, scriptDetailsOmitted } = buildReportJson(artifacts);
  if (reach && scriptDetailsOmitted && json.reach) {
    reach.gaps = json.reach.gaps;
    reach.complete = false;
    if (reachBlock) {
      reachBlock.full = reachSectionLines(reach, ctx.layout === 'visual-first');
      reachBlock.summary = reachSummaryLine(reach, ctx.layout === 'visual-first');
    }
    const updatedStrip = warnHeadline ? reachHeadlineLines(reach) : reachStripLines(reach);
    for (const [index, line] of reachStrip.entries()) {
      const position = md.lines.indexOf(line);
      if (position >= 0 && line) md.lines[position] = updatedStrip[index];
    }
  }

  const findingsNotice =
    findingsOmitted.rows > 0
      ? [
          '',
          `_${findingsOmitted.rows} finding row(s) in ${findingsOmitted.groups} change group(s) omitted from report.json ` +
            `at its byte budget (${(opts.maxJsonBytes ?? DEFAULT_MAX_JSON_BYTES) / 1000} KB); every change is counted, ` +
            'use the original diff input for every finding (not included in the report artifact)._',
        ]
      : [];

  // The versions after report.md, when it is folded: report.html and the PR comment fall back to them.
  const fallbacks = finishMarkdown(ctx, md, {
    requireNotices: Boolean(failure),
    fold: ctx.layout === 'visual-first' && opts.foldPages !== false,
    pages: changed.pages,
    banner: changed.banner,
    gapIndex,
    captured: ctx.sections ? capturedComment(ctx, reach) : undefined,
    evidence: evidenceSection(
      evidenceLines({
        certIssues,
        liveText,
        provenanceLine: baselineProvenanceLine(baselineProvenance),
        visualFirst: ctx.layout === 'visual-first',
        comparison,
        gates,
        criticalObligations: opts.criticalObligations,
      }),
    ),
    // Every page key when the opening line is too long to list them (it says they are below).
    notices: [...cropNotice, ...findingsNotice, ...(pageList ? pageListBlockLines(pageList) : [])],
    downscaled: { block: downscaledBlock, lines: downscaledLines },
    headline: {
      opening,
      folded: (f) => [
        ...lead,
        ...reportOpening(
          headlineParts(headlineInput(f), true),
          openingWarnings(visualFirstProductStateWarningLines(comparison, gates.legacyPairs)),
        ),
      ],
    },
  });
  if (failure) {
    expandCriticalKeys([md.lines, fallbacks.unfolded, fallbacks.identical], critical, reportBudget, lead[0], remaining);
  }
  artifacts.unfoldedMd = fallbacks.unfolded;
  artifacts.identicalMd = fallbacks.identical;

  // Advisory mode with no `expected` page list declared: the pages to declare (additive, small).
  const paths = writeReportArtifacts(artifacts, pageList ? Object.assign({}, json, { pageList }) : json);
  return {
    changedSurfaces: view.prepared.length - view.missing.length,
    newSurfaces: oneSided.greenfieldNewSurfaces,
    oneSidedSurfaces: view.missing.length,
    totalFindings: changed.totalFindings,
    contentChanges: content.total,
    comparison,
    comparability: gates.comparability,
    ...(gates.legacyPairs ? { legacyPairs: gates.legacyPairs } : {}),
    ...(gates.criticalStates ? { criticalStates: gates.criticalStates } : {}),
    reportConsistency,
    ...(certificationFailure ? { certificationFailure } : {}),
    baselineFailures: baseline.failures,
    partialBaseline: baseline.failures.length > 0,
    confidence,
    headOnlyVolatile: diff.headOnlyVolatile,
    baseOnlyVolatile: diff.baseOnlyVolatile,
    ...paths,
    ...(migrationGallery ? { migrationGallery } : {}),
    ...(reach ? { reach: publishedReach(reach) } : {}),
  };
}

/**
 * Finish report.md: attach every section's final evidence, fold sections across pages
 * (visual-first), insert the missing-crop line and lay everything out within the byte budget. A
 * fold must never hide a page or change the unfolded report shows within the same budget. Three
 * versions are laid out from the same rendered sections: both folds (identical sections, then the
 * same change on different elements, #1512), identical sections only (#1519), and unfolded (main's).
 * report.md is the first whose budget cuts nothing, else the unfolded one. Returns the versions
 * after it, for the outputs with budgets of their own: `unfolded` whenever report.md folds, and
 * `identical` when report.md has the different-elements fold and the identical-only one folds and is
 * not cut.
 */
function finishMarkdown(
  ctx: RenderCtx,
  md: ReportMarkdown,
  a: {
    requireNotices: boolean;
    fold: boolean;
    pages: Parameters<typeof foldAcrossPages>[1];
    banner: ChromeBanner | undefined;
    gapIndex: number;
    captured: string | undefined;
    evidence: string[];
    notices: string[];
    downscaled: { block: ReturnType<ReportMarkdown['append']>; lines: (n: number) => string[] };
    headline: { opening: string[]; folded: (fold: FoldResult) => string[] };
  },
): { unfolded?: string[]; identical?: string[] } {
  if (ctx.sections) finishSections(ctx, md);
  const layOut = (target: ReportMarkdown, gaps: Parameters<typeof cropGapLines>[0]) => {
    if (ctx.layout === 'visual-first') {
      const limits = { maxCrops: ctx.maxCrops, maxFiles: ctx.crops.maxFiles, maxBytes: ctx.crops.maxBytes };
      for (const [i, line] of cropGapLines(gaps, limits).entries()) target.lines.splice(a.gapIndex + i, 0, line);
    }
    if (a.captured) target.append([a.captured]);
    target.finish(a.evidence, a.notices, a.requireNotices);
  };
  if (!a.fold) {
    layOut(md, ctx.cropGaps ?? []);
    return {};
  }
  const unfolded = md.clone();
  const blocks = new Map<ReportBlock, ReportBlock>();
  const identical = md.clone(blocks);
  // Fold from the final rendered sections (whole-page evidence attached), then give every count the
  // reader sees, the headline, the missing-crop line and the downscaled note, the sections left.
  const foldInto = (target: ReportMarkdown, map: (block: ReportBlock) => ReportBlock, differentElements: boolean) => {
    const pages = a.pages.map((page) => ({ ...page, block: map(page.block) }));
    const banner = a.banner && { ...a.banner, block: map(a.banner.block) };
    const fold = foldPagesInto(ctx, target, pages, a.headline, { differentElements, banner });
    const downscaled = a.downscaled.block && map(a.downscaled.block);
    if (fold.downscaled && downscaled) downscaled.full = a.downscaled.lines(ctx.crops.downscaled - fold.downscaled);
    // A folded section is one missing-crop entry naming every page it is on.
    const gaps = (ctx.cropGaps ?? [])
      .filter((gap) => !fold.gaps.has(gap))
      .map((gap) => {
        const also = fold.alsoOn.get(gap);
        return also ? { ...gap, also } : gap;
      });
    layOut(target, gaps);
    return fold;
  };
  const both = foldInto(md, (block) => block, true);
  const same = foldInto(identical, (block) => blocks.get(block)!, false);
  layOut(unfolded, ctx.cropGaps ?? []);
  // A version folds only when the byte budget cut nothing: then every change and page main shows is there.
  const keep = (version: ReportMarkdown) => {
    md.lines.length = 0;
    for (const line of version.lines) md.lines.push(line);
  };
  // Only a version its own budget cuts nothing from is kept or offered as a fallback.
  const identicalFits = same.sections > 0 && !identical.cut();
  if (both.differentElements && !md.cut())
    return { unfolded: unfolded.lines, ...(identicalFits ? { identical: identical.lines } : {}) };
  if (identicalFits) {
    keep(identical);
    return { unfolded: unfolded.lines };
  }
  keep(unfolded);
  return {};
}

/**
 * Fold change sections identical across pages (gap 4) in the rendered Markdown, then give the
 * headline the folded count: the opening at md.lines[2…] is replaced line for line, only where it
 * changed. Folding lowers the count, so the line never grows past the budget it was trimmed to.
 */
function foldPagesInto(
  ctx: RenderCtx,
  md: ReportMarkdown,
  pages: Parameters<typeof foldAcrossPages>[1],
  headline: { opening: string[]; folded: (fold: FoldResult) => string[] },
  options: Parameters<typeof foldAcrossPages>[2],
): FoldResult {
  const fold = foldAcrossPages(ctx, pages, options);
  if (!fold.sections) return fold;
  const next = headline.folded(fold);
  if (next.length !== headline.opening.length) throw new Error('folded report opening changed shape');
  headline.opening.forEach((line, i) => {
    if (md.lines[2 + i] === line) md.lines[2 + i] = next[i];
  });
  return fold;
}

/** Generate the public report. Navigable Global chrome (#766) and visible paired-surface add/remove elevate; invisible structure and pure text stay advisory. */
export function generateStyleMapReport(opts: ReportOptions): ReportResult {
  return withStyleMapReadScope(() => generateStyleMapReportInternal(opts, false));
}

/** @internal Retains direct coverage of the low-level structural renderer. */
export function generateStructuralStyleMapReportForTesting(opts: ReportOptions): ReportResult {
  return withStyleMapReadScope(() => generateStyleMapReportInternal(opts, true));
}
