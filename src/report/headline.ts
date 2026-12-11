import fs from 'node:fs';
import type { BaseOnlyVolatile, DiffCounts, HeadOnlyVolatile } from '../diff.js';
import {
  baselineFailureReceipts,
  honestBaselineCompareAttribution,
  isMapFile,
  readBaselineFailureLedger,
  surfaceMissingMatchesBaselineFailure,
  type BaselineFailureReceipt,
  type SurfaceCaptureFailure,
} from '../map-store.js';
import { formatChangedSurfaceScope, formatSurfaceList, safeKey, surfaceBase } from '../change-groups.js';
import {
  EVERY_PAGE,
  everyPageElementsLabel,
  type ChangeGroup,
  type PreparedSurface,
  type ReportConsistency,
} from './shared.js';
import { codeValue, escapeInlineMarkdown } from '../code-span.js';

/** Everything the headline prose between the certification block and the detail needs. */
export type HeadlineInput = {
  sectionCount?: number;
  scope?: string;
  changeGroups: ChangeGroup[];
  missing: PreparedSurface[];
  shown: DiffCounts;
  changedScope: { bases: number; variants: number };
  /** The "What changed" block, placed right after the count sentence so the PR comment carries it. */
  whatChanged: string[];
  volatileCount: number;
  /** Subtrees volatile on the head only: excluded, never certified. */
  headOnlyVolatile?: HeadOnlyVolatile[];
  /** Subtrees volatile on the base only: excluded, held for review (approvable). */
  baseOnlyVolatile?: BaseOnlyVolatile[];
  liveCandidateLabels: string[];
  contentCount: number;
  /** One-sided element changes shared by every surface base that renders their container (#754). */
  globalChromeCount?: number;
  /** #766: Global chrome navigable additions elevated to reviewable. */
  elevatedNavigableChromeAdds?: number;
  /** Visible paired-surface element add/remove elevated to reviewable. */
  elevatedVisibleStructure?: number;
  /** Both elevations de-duplicated — the count that gates (`reviewableCounts.dom`). */
  elevatedStructureDom: number;
  /** The elements `elevatedStructureDom` counts, by name and pages, one line per name (#1611). */
  elevatedStructureNames?: Array<{ line: string; elements: number }>;
  contentEvaluated: boolean;
  /** Any raw-vs-presentation contradiction: must not claim "identical". */
  reportConsistency: ReportConsistency;
  rawCounts?: DiffCounts;
  baseline: BaselineInfo;
  confidenceBlocked: boolean;
  comparisonBlocked: boolean;
  reachBlocking: number;
  liveTextFreezeViolated?: boolean;
};

export type BaselineInfo = {
  surfaceFailures: SurfaceCaptureFailure[];
  failures: BaselineFailureReceipt[];
  /** Base capture failures set aside because git proves the base never declared the surface. */
  undeclaredOnBase: string[];
  sha?: string;
};

export function readBaselineInfo(beforeDir: string, afterDir: string): BaselineInfo {
  const headKeys = new Set(
    fs
      .readdirSync(afterDir)
      .filter(isMapFile)
      .map((f) => f.replace(/\.json(\.gz)?$/, '')),
  );
  const ledger = readBaselineFailureLedger(beforeDir, afterDir, headKeys);
  return {
    surfaceFailures: ledger.failures,
    failures: baselineFailureReceipts(ledger.failures, ledger.sha),
    undeclaredOnBase: ledger.undeclaredOnBase,
    sha: ledger.sha,
  };
}

/** Property/DOM/state tallies with the zeros dropped (secondary headline detail). */
function changeCountLabel(shown: DiffCounts): string {
  const parts: [number, string][] = [
    [shown.dom, 'DOM change(s)'],
    [shown.style, 'computed-style difference(s)'],
    [shown.state, 'state-delta difference(s)'],
  ];
  return parts
    .filter(([n]) => n)
    .map(([n, label]) => `${n} ${label}`)
    .join(' · ');
}

/** Lead with distinct/reviewable groups; property tally is parenthetical (#770). */
function distinctChangeLine(groupCount: number, shown: DiffCounts, scope: string): string {
  const distinct = groupCount === 1 ? '**1 distinct change**' : `**${groupCount} distinct changes**`;
  const tallies = changeCountLabel(shown);
  const detail = tallies ? ` (${tallies})` : '';
  return `${distinct}${detail} in ${scope} with an existing baseline.`;
}

function newSurfaceSummary(missing: PreparedSurface[], maxNamed = 8): string {
  const bases = [...new Set(missing.map((p) => surfaceBase(p.sd.surface)))].sort();
  const shownBases = new Set(bases.slice(0, maxNamed));
  const shownSurfaces = missing.map((p) => p.sd.surface).filter((s) => shownBases.has(surfaceBase(s)));
  const more = bases.length > maxNamed ? `, +${bases.length - maxNamed} more` : '';
  return '`' + formatSurfaceList(shownSurfaces) + '`' + more;
}

export function baselineFailureSummaryLines(failures: BaselineFailureReceipt[], visualFirst = false): string[] {
  if (failures.length === 0) return [];
  if (visualFirst) {
    const shown = failures.slice(0, 10);
    const { named } = honestBaselineCompareAttribution({ baseCaptureFailed: false, receipts: shown });
    const more = failures.length - shown.length;
    const list = more ? `${named} and ${more} more, all listed in report.json` : named;
    const one = failures.length === 1;
    return [
      `⚠️ **${one ? '1 surface' : `${failures.length} surfaces`} failed to capture on the base:** ${list}. ` +
        `The rest of the base was captured; repair ${one ? 'that surface' : 'those surfaces'} on that commit and capture ${one ? 'it' : 'them'} again.`,
    ];
  }
  const attribution = honestBaselineCompareAttribution({ baseCaptureFailed: false, receipts: failures });
  return [
    `⚠️ **${failures.length} baseline capture failure(s)**: ${`these named surface(s) failed on the base SHA and were omitted from the baseline bundle: ${attribution.named}. The base bundle was produced; this is not a base recapture failure. Repair the named surface(s) on that SHA; do not approve indefinitely. Raw exception details stay private.`}`,
  ];
}

/** Disclose base capture attempts that were not counted as baseline failures. */
export function undeclaredOnBaseLines(keys: readonly string[], sha?: string): string[] {
  if (keys.length === 0) return [];
  const at = sha ? ` \`${sha.slice(0, 12)}\`` : '';
  return [
    `ℹ️ **${keys.length} base capture attempt(s) not counted as baseline failures**: \`${formatSurfaceList([...keys])}\`. ` +
      `The base commit${at} never declared these surface(s) (the head capture spec ran against base), so they are reviewed as new surfaces.`,
  ];
}

export function baselineFailureDetailLines(failures: BaselineFailureReceipt[]): string[] {
  if (failures.length === 0) return [];
  return [
    '',
    '### Baseline capture failure receipt',
    '',
    ...failures.map((f) => `- \`${f.key}\` · \`${f.reason}\` · \`${f.sha}\``),
    '',
    '_Named surface+SHA above. The base capture itself ran; this is not a failed base recapture._',
    '',
  ];
}

export type OneSidedStatus = 'new' | 'capture-failed' | 'removed';

/** missing 'after' = captured only on base (a REMOVAL); missing 'before' = new, or
 *  baseline repair debt when a named baseline capture failed. */
export function oneSidedStatus(p: PreparedSurface, failures: SurfaceCaptureFailure[]): OneSidedStatus {
  if (p.sd.missing === 'after') return 'removed';
  return surfaceMissingMatchesBaselineFailure(p.sd.surface, failures) ? 'capture-failed' : 'new';
}

const MISSING_SUMMARY: [OneSidedStatus, (n: number, names: string) => string][] = [
  [
    'removed',
    (n, names) =>
      `🗑️ **${n} REMOVED surface(s)** — present in the baseline, not captured on head: ${names}. ` +
      `Review as removals; approving accepts the disappearance.`,
  ],
  [
    'capture-failed',
    (n, names) =>
      `⚠️ **${n} head surface(s)** have no base map because a named baseline surface capture failed (not first adoption, not a base recapture failure): ${names}.`,
  ],
  [
    'new',
    (n, names) =>
      `🆕 **${n} new surface(s)** captured with no baseline to compare: ${names}. ` +
      `These are reviewable first-adoption surfaces; approve them before they become the baseline.`,
  ],
];

function missingSurfaceLine(
  status: OneSidedStatus,
  n: number,
  names: string,
  visualFirst: boolean,
  fallback: (n: number, names: string) => string,
): string {
  if (visualFirst && status === 'removed') {
    return `🗑️ **${n} removed ${n === 1 ? 'surface' : 'surfaces'}** — in the baseline, not captured on head: ${names}. Review ${n === 1 ? 'it as a removal' : 'them as removals'}.`;
  }
  if (visualFirst && status === 'new') {
    return `🆕 **${n} new ${n === 1 ? 'surface' : 'surfaces'}** with no baseline to compare: ${names}. Review ${n === 1 ? 'it before it becomes' : 'them before they become'} part of the baseline.`;
  }
  return fallback(n, names);
}

function missingSurfaceSummaryLines(
  missing: PreparedSurface[],
  failures: SurfaceCaptureFailure[],
  visualFirst = false,
): string[] {
  const md: string[] = [];
  for (const [status, text] of MISSING_SUMMARY) {
    if (visualFirst && status === 'capture-failed') continue;
    const matching = missing.filter((p) => oneSidedStatus(p, failures) === status);
    if (matching.length === 0) continue;
    const n = matching.length;
    const names = newSurfaceSummary(matching);
    md.push(missingSurfaceLine(status, n, names, visualFirst, text));
    (status === 'new' ? [] : ['']).forEach((appended) => md.push(appended));
  }
  return md;
}

const CONSISTENCY_FAILURE = {
  raw_only_no_reviewable: {
    explanation:
      'every delta is a derived/reflow longhand the visual report strips — **no reviewable crops or change sections**.',
    remediation:
      '_This is **not** a clean no-change and **not** a visual-approval gate, so StyleProof cannot certify it: fix the reflow source, or re-run with `--include-layout-noise` to inspect the raw longhands. The base capture itself ran._',
  },
  presentation_collapsed_while_raw_reviewable: {
    explanation:
      'report-only path correspondence collapsed every presentation finding — **no reviewable crops or change sections remain**.',
    remediation:
      '_This is **not** a clean no-change and cannot be approved visually, so StyleProof cannot certify it: inspect the raw path churn or tighten the correspondence signal before trusting this comparison. The base capture itself ran._',
  },
} as const;

function consistencyFailureLines(input: HeadlineInput, visualFirst = false): string[] | undefined {
  const { reportConsistency, rawCounts } = input;
  if (reportConsistency.ok || !rawCounts) return undefined;
  const { explanation, remediation } = CONSISTENCY_FAILURE[reportConsistency.reason];
  const md = [
    `⚠ **Report consistency failure:** the certification differ found **${rawCounts.dom} DOM**, **${rawCounts.style} computed-style**, and **${rawCounts.state} state** difference(s), but ${explanation}`,
    '',
    remediation,
  ];
  if (input.baseline.failures.length > 0) {
    md.push('');
    baselineFailureSummaryLines(input.baseline.failures, visualFirst).forEach((appended) => md.push(appended));
  }
  return md;
}

const NO_CHANGE = '✓ No reviewable computed-style changes among semantically matched elements.';

function noChangedSurfaceSummary(input: HeadlineInput, visualFirst: boolean): string[] | undefined {
  const failure = consistencyFailureLines(input, visualFirst);
  if (failure) return failure;
  // Baseline capture failures are reviewable evidence even with zero restyles — surface them
  // here (not as "0 changes need review") so the receipt stays above the fold.
  if (input.baseline.surfaceFailures.length > 0) {
    return [...baselineFailureSummaryLines(input.baseline.failures, visualFirst)];
  }
  if (input.headOnlyVolatile?.length) {
    return [
      '✗ Not certified — a subtree became volatile on head and was excluded from the comparison (see below), so StyleProof cannot certify this compare; not a clean no-change.',
    ];
  }
  if (input.baseOnlyVolatile?.length) {
    return [
      '⚠ Review required — a subtree volatile on the base settled on head and was excluded from the comparison (see below). Not a clean no-change; approve once the head rendering there is reviewed.',
    ];
  }
  if (input.liveTextFreezeViolated) {
    return [
      '✗ Live/age freeze violated — captured age/clock text drifted after a freeze was declared, so StyleProof cannot certify this compare; not a style review.',
    ];
  }
  if (input.reachBlocking > 0) {
    if (visualFirst) return [reachGateLine(input.reachBlocking, false)];
    return [
      `✗ **Reach gate** — ${input.reachBlocking} changed CSS rule(s) or reach evidence gap(s) were never matched in a captured state (see **Changed but never matched**). Not a clean no-change: certify mode fails; review-gate mode needs approval.`,
    ];
  }
  const elevated = elevatedStructureSummary(input, visualFirst);
  if (elevated) return elevated;
  return cleanScopeSummary(input);
}

function visibleStructureLine(n: number): string {
  return n === 1
    ? '🧱 **1 visible element was added or removed** — it needs review.'
    : `🧱 **${n} visible elements were added or removed** — they need review.`;
}

/** Most lines naming added or removed elements under the count; the elements past them are counted. */
const MAX_NAMED_STRUCTURE = 20;

/**
 * The count's elements by name, after a blank line so the count stays the report's one-line verdict
 * (#1611). The report and the comment drop these lines first when their size limits would cut anything.
 */
export function namedStructureLines(names: Array<{ line: string; elements: number }> = []): string[] {
  if (names.length === 0) return [];
  const shown = names.slice(0, MAX_NAMED_STRUCTURE);
  const more = names.slice(MAX_NAMED_STRUCTURE).reduce((sum, name) => sum + name.elements, 0);
  return ['', ...shown.map(({ line }) => `- ${line}`), ...(more > 0 ? [`- …and ${more} more.`] : [])];
}

function elevatedStructureSummary(input: HeadlineInput, visualFirst = false): string[] | undefined {
  const n = input.elevatedStructureDom;
  if (n <= 0) return undefined;
  if (visualFirst) return [visibleStructureLine(n), ...namedStructureLines(input.elevatedStructureNames)];
  const title =
    n === 1
      ? '**1 visible element addition/removal needs review**'
      : `**${n} visible element additions/removals need review**`;
  return [title, '', '_Approve all changes signs these off with the other changes._'];
}

function cleanScopeSummary(input: HeadlineInput): string[] {
  const scope = !input.contentEvaluated
    ? `${NO_CHANGE} Content/structure was not evaluated.`
    : input.contentCount > 0
      ? `${NO_CHANGE} See ${input.contentCount} advisory content/structure change(s) below.`
      : `${NO_CHANGE} No advisory content/structure changes detected.`;
  const blocked = input.confidenceBlocked || input.comparisonBlocked;
  return [blocked ? scope.replace(/^✓ /, 'Computed-style scope only: ') : scope];
}

function verdictToReview(n: number, scope: string): string {
  return `**${n} change${n === 1 ? '' : 's'} to review**${scope}`;
}

function verdictNeedsReview(n: number): string {
  return n === 1 ? '**1 change needs review**' : `**${n} changes need review**`;
}

function summaryLines(input: HeadlineInput, visualFirst: boolean): string[] {
  const { changeGroups, missing, shown, changedScope, baseline } = input;
  const noChange =
    changeGroups.length === 0 && missing.length === 0 ? noChangedSurfaceSummary(input, visualFirst) : undefined;
  if (noChange) return noChange;
  const reviewable = changeGroups.length + missing.length;
  const md = [
    input.sectionCount !== undefined && input.scope !== undefined
      ? verdictToReview(input.sectionCount + missing.length, input.scope)
      : verdictNeedsReview(reviewable),
    '',
    ...baselineFailureSummaryLines(baseline.failures, visualFirst),
    ...missingSurfaceSummaryLines(missing, baseline.surfaceFailures, visualFirst),
    ...undeclaredOnBaseLines(baseline.undeclaredOnBase ?? [], baseline.sha),
  ];
  if (!visualFirst && changeGroups.length > 0) {
    (md.length > 0 && md[md.length - 1] !== '' ? [''] : []).forEach((appended) => md.push(appended));
    md.push(
      distinctChangeLine(
        changeGroups.length,
        shown,
        formatChangedSurfaceScope(changedScope.bases, changedScope.variants),
      ),
    );
  }
  return md;
}

/** The headline lines between the certification block and the per-surface detail. */
export function reportHeadline(input: HeadlineInput): string[] {
  return headlineParts(input).lines;
}

export function headlineParts(input: HeadlineInput, visualFirst = false): { lines: string[]; summarised: boolean } {
  const volatileOnly = visualFirst && hasOnlyVolatileNotes(input);
  const md = volatileOnly ? [] : summaryLines(input, visualFirst);
  const summarised = md.length > 0;
  const lines = headlineDetailLines(input, md, visualFirst);
  return { lines, summarised };
}

/** Content-layer pointers: shared chrome (#754), visible structure elevation, then advisory count. */
function chromeNoteLines(input: HeadlineInput, structureSaid: boolean): string[] {
  const chrome = input.globalChromeCount ?? 0;
  if (chrome <= 0 || structureSaid) return [];
  const gating = (input.elevatedNavigableChromeAdds ?? 0) > 0 || (input.elevatedVisibleStructure ?? 0) > 0;
  const verdictNote = !gating
    ? ' Added and removed elements do not change the result of this check.'
    : ' Visible additions/removals need review.';
  return [
    '',
    `🧱 **${chrome === 1 ? '1 element' : `${chrome} elements`}** added or removed on every page that shows ${chrome === 1 ? 'its' : 'their'} container, listed once below.${verdictNote}`,
  ];
}

function contentNoteLinesVisualFirst(input: HeadlineInput, structureSaid: boolean): string[] {
  const chrome = input.globalChromeCount ?? 0;
  const structure =
    input.elevatedStructureDom > 0 && chrome === 0 && !structureSaid
      ? ['', visibleStructureLine(input.elevatedStructureDom), ...namedStructureLines(input.elevatedStructureNames)]
      : [];
  const content =
    input.contentCount > 0 && (input.changeGroups.length > 0 || input.missing.length > 0)
      ? ['', `📝 _${input.contentCount} content/structure change(s) below._`]
      : [];
  return [...chromeNoteLines(input, structureSaid), ...structure, ...content];
}

function contentNoteLines(input: HeadlineInput, visualFirst = false, structureSaid = false): string[] {
  if (visualFirst) return contentNoteLinesVisualFirst(input, structureSaid);
  const md: string[] = [];
  const chrome = input.globalChromeCount ?? 0;
  const elevated = input.elevatedNavigableChromeAdds ?? 0;
  const visibleElevated = input.elevatedVisibleStructure ?? 0;
  // The gating total (visible + navigable chrome, de-duplicated), so the 🧱 note agrees with the headline.
  const structureElevated = input.elevatedStructureDom;
  if (chrome > 0) {
    const verdictNote =
      elevated > 0 || visibleElevated > 0
        ? `Visible additions/removals need review — approve them with the other changes.`
        : `DOM structure does not change this check's verdict.`;
    md.push(
      '',
      `🧱 **${chrome} element(s) added or removed on every page** that shows the container; listed once below. ${verdictNote}`,
    );
  }
  if (structureElevated > 0 && chrome === 0) {
    md.push(
      '',
      `🧱 **${structureElevated} visible element addition(s)/removal(s)** need review — approve them with the other changes.`,
    );
  }
  if (input.contentCount > 0 && (input.changeGroups.length > 0 || input.missing.length > 0)) {
    // The section below lists visible add/remove as gating; its own count is visible-only.
    const note =
      visibleElevated > 0
        ? `📝 _${input.contentCount} content/structure change(s) below — visible additions/removals gate the check; text and invisible DOM churn stay advisory._`
        : `📝 _${input.contentCount} advisory content change(s) below — they don't affect the check._`;
    md.push('', note);
  }
  return md;
}

import { sizeLimitName } from './crop-budget.js';
import { andList } from './change-line.js';
/** One change missing crops, where; `also`: the other pages a section folded across pages is on. */
type CropGap = { reason: 'budget' | 'size' | 'max-crops'; where: string; also?: string[] };
const where = (key: string): string => (key === EVERY_PAGE ? key : `\`${formatSurfaceList([key])}\``);

/**
 * "2 on `home @ 1280`, 1 on `about @ 1280` and `faq @ 1280`, 1 element added or removed on every page that
 * shows its container", in first-seen order.
 */
function countsByPlace(gaps: CropGap[]): string {
  const counts = new Map<string, { places: string[]; n: number }>();
  for (const gap of gaps) {
    const places = [gap.where, ...(gap.also ?? [])];
    const key = places.join('\0');
    counts.set(key, { places, n: (counts.get(key)?.n ?? 0) + 1 });
  }
  // An element on every page is one element, so it is never read as one per page.
  return [...counts.values()]
    .map(({ places, n }) =>
      places.length === 1 && places[0] === EVERY_PAGE
        ? everyPageElementsLabel(n)
        : `${n} on ${andList(places.map(where))}`,
    )
    .join(', ');
}

/**
 * Every change missing some or all of its crops, said once for the whole report: the true total of
 * changes (one per section or entry, however many image pairs it lost, so it agrees with the
 * summary's count), each cause with the places it hit, and the option that shows them. Sections and
 * entries carry no note of their own.
 */
export function cropGapLines(
  gaps: CropGap[],
  limits: { maxCrops: number; maxFiles: number; maxBytes: number },
): string[] {
  if (gaps.length === 0) return [];
  const of = (reason: CropGap['reason']) => gaps.filter((gap) => gap.reason === reason);
  const causes = [
    [of('max-crops'), `past the \`--max-crops\` limit of ${limits.maxCrops} per surface`],
    [of('budget'), `past the report's crop budget (${limits.maxFiles} files / ${limits.maxBytes / 1_000_000} MB)`],
    [of('size'), `too large to fit the ${sizeLimitName(limits.maxBytes)} after downscaling`],
  ] as const;
  const hits = causes.filter(([hit]) => hit.length > 0);
  // One cause: the total already counts it. Several: each says how many it left out.
  const parts = hits.map(([hit, why]) => `${hits.length > 1 ? `${hit.length} ` : ''}${why} (${countsByPlace(hit)})`);
  const options = [
    of('max-crops').length ? 'raise `--max-crops`' : '',
    of('budget').length ? 'raise `--max-crop-files` or `--max-crop-bytes`' : '',
    of('size').length && !of('budget').length && sizeLimitName(limits.maxBytes) === 'report byte limit'
      ? 'raise `--max-crop-bytes`'
      : '',
  ].filter(Boolean);
  const n = gaps.length;
  return [
    '',
    `✂️ **${n === 1 ? '1 change is' : `${n} changes are`} missing crops**${hits.length > 1 ? ':' : ','} ${parts.join('; ')}. ` +
      `${n === 1 ? 'It is' : 'Each is'} still listed and counted` +
      (options.length ? `; ${options.join(', or ')} to show the crops.` : '.'),
  ];
}

export function reportOpening(
  { lines: headline, summarised }: { lines: string[]; summarised: boolean },
  productState: string[],
): string[] {
  if (!productState.length) return headline;
  if (!summarised) return headline.length ? [...productState, '', ...headline] : productState;
  const end = headline.indexOf('');
  // The elements a 🧱 count line names stay right under it (#1611).
  const named = headline[0]?.startsWith('🧱 **') && headline[end + 1]?.startsWith('- ');
  const leadEnd = named ? headline.findIndex((line, i) => i > end && !line.startsWith('- ')) : end;
  const lead = leadEnd < 0 ? headline : headline.slice(0, leadEnd);
  return [...lead, '', ...productState, ...headline.slice(lead.length)];
}

function hasOnlyVolatileNotes(input: HeadlineInput): boolean {
  return (
    input.changeGroups.length === 0 &&
    input.missing.length === 0 &&
    input.reportConsistency.ok &&
    input.baseline.surfaceFailures.length === 0 &&
    !!(input.headOnlyVolatile?.length || input.baseOnlyVolatile?.length)
  );
}

function headlineDetailLines(input: HeadlineInput, md: string[], visualFirst = false): string[] {
  if (input.whatChanged.length > 0) {
    (md[md.length - 1] === '' ? [] : ['']).forEach((appended) => md.push(appended));
    input.whatChanged.forEach((appended) => md.push(appended));
  }
  if (input.volatileCount > 0) {
    const candidates = input.liveCandidateLabels.length
      ? ` Auto-detected live-state candidate(s): ${input.liveCandidateLabels.slice(0, 5).map(escapeInlineMarkdown).join('; ')}.`
      : '';
    md.push(
      '',
      `_${input.volatileCount} live region(s) auto-excluded as nondeterministic (a stream, ticker, or late-loading content) — changes inside them are NOT certified by this check.${candidates}_`,
    );
  }
  const headOnly = input.headOnlyVolatile ?? [];
  if (headOnly.length > 0) {
    md.push(
      '',
      `✗ **${headOnly.length} subtree(s) newly volatile on head** — still mutating at capture settle on the head but settled and compared on the base, so they were excluded and whatever changed inside them is **not certified**. Stop the head-side churn (a timer, stream, or animation), fixture it, or \`ignore\` the region on both sides.`,
    );
    headOnly
      .slice(0, 20)
      .map((v) => `- \`${safeKey(v.surface)}\` · ${codeValue(v.path)}`)
      .forEach((appended) => md.push(appended));
    (headOnly.length > 20 ? [`- … and ${headOnly.length - 20} more (full list in report.json)`] : []).forEach(
      (appended) => md.push(appended),
    );
  }
  const baseOnly = input.baseOnlyVolatile ?? [];
  if (baseOnly.length > 0) {
    md.push(
      '',
      `⚠ **${baseOnly.length} subtree(s) volatile on the base only** — still mutating at capture settle on the base but settled on the head, so they were excluded and whatever the head renders inside them is **not checked**. Review the head rendering there and approve, or fixture the base-side churn so the next baseline compares it.`,
    );
    baseOnly
      .slice(0, 20)
      .map((v) => `- \`${safeKey(v.surface)}\` · ${codeValue(v.path)}`)
      .forEach((appended) => md.push(appended));
    (baseOnly.length > 20 ? [`- … and ${baseOnly.length - 20} more (full list in report.json)`] : []).forEach(
      (appended) => md.push(appended),
    );
  }
  const structureSaid = md.includes(visibleStructureLine(input.elevatedStructureDom));
  return [...md, ...contentNoteLines(input, visualFirst, structureSaid)];
}

/** One Reach gate receipt for visual-first reports. */
export function reachGateLine(blocking: number, hasChanges: boolean): string {
  return (
    `✗ **Reach gate** — ${blocking} changed CSS rule(s) or reach evidence gap(s) were never matched in a captured state (see **Changed but never matched**). ` +
    (hasChanges ? 'They hold the check.' : 'Not a clean no-change: they hold the check.')
  );
}
