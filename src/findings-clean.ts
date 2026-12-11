import { summarizeComparability, type ProductStateComparabilityStatus } from './comparability-status.js';
import { type DiffCounts, type Finding, type PropChange } from './diff.js';
import { trackCount } from './describe.js';
import { styleValuesEqual } from './canonicalize.js';
import { isNonValue, summarizeProps } from './prop-summary.js';
import { emptyLiveTextAudit, isLiveTextGeometryPath, liveTextPathsOn, type LiveTextAudit } from './live-text.js';

/**
 * Path grouping, change signatures, titles, reflow-noise cleaning, and the
 * canonical comparison-truth assessment shared by the differ and the report.
 */

type StyleFinding = Extract<Finding, { kind: 'style' }>;
const isStyle = (f: Finding): f is StyleFinding => f.kind === 'style';

/** Group findings by their element path (one group per changed element). */
export function groupByPath(findings: Finding[]): Finding[][] {
  const byPath = new Map<string, Finding[]>();
  for (const f of findings) byPath.set(f.path, [...(byPath.get(f.path) ?? []), f]);
  return [...byPath.values()];
}

// Grid-track longhands compute to width-dependent pixels, so key them by track
// COUNT: the same responsive change then shares one signature across widths.
function sigValue(c: PropChange): string {
  if (c.prop === 'grid-template-columns' || c.prop === 'grid-template-rows') {
    return `${c.prop}=${trackCount(c.before)}t>${trackCount(c.after)}t`;
  }
  return `${c.prop}=${c.before}>${c.after}`;
}

const stateTarget = (f: Extract<Finding, { kind: 'state' }>): string =>
  f.sub && f.sub !== f.path ? `${f.state}@${f.sub}` : f.state;

/** Canonical signature of a surface's findings: surfaces that changed the same way share one section. */
export function signatureOf(findings: Finding[]): string {
  return JSON.stringify(
    findings
      .map((f) => ({
        p: f.path,
        k: f.kind,
        // A state's target element: the same :hover restyling different elements is two changes.
        t: f.kind === 'dom' ? f.change : f.kind === 'state' ? stateTarget(f) : (f.pseudo ?? ''),
        v: f.kind === 'dom' ? '' : summarizeProps(f.props).map(sigValue).join('|'),
      }))
      .sort((a, b) => `${a.p}|${a.k}|${a.t}`.localeCompare(`${b.p}|${b.k}|${b.t}`)),
  );
}

const plural = (c: number, w: string) => `${c} ${w}${c === 1 ? '' : 's'}`;

/** A one-line heading for a change group: "1 element added", "2 elements restyled". */
export function groupTitle(findings: Finding[]): string {
  const domPaths = (change: string) =>
    new Set(findings.filter((f) => f.kind === 'dom' && f.change === change).map((f) => f.path));
  const [added, removed, retagged] = ['added', 'removed', 'retagged'].map(domPaths);
  const restyled = new Set(
    findings.filter((f) => f.kind !== 'dom' && !added.has(f.path) && !removed.has(f.path)).map((f) => f.path),
  );
  const parts = (
    [
      [added, 'added'],
      [removed, 'removed'],
      [retagged, 'retagged'],
      [restyled, 'restyled'],
    ] as const
  )
    .filter(([paths]) => paths.size)
    .map(([paths, verb]) => `${plural(paths.size, 'element')} ${verb}`);
  const title = parts.join(', ') || `${plural(new Set(findings.map((f) => f.path)).size, 'element')} changed`;
  // No driving property: the size/position values ARE the change — usually content drift, not CSS.
  return isGeometryOnlyGroup(findings)
    ? `${title} — size/position only, no styling property changed (often content-length drift; check the rendered text before suspecting CSS)`
    : title;
}

// Computed values that follow from box size/position rather than styling. On any
// reflow they change all the way up the ancestor chain, so an element whose ONLY
// changes are these is a reflow casualty: the differ keeps them, the report hides them.
// Min/max sizes retain authored computed values, so they must stay reviewable.
const DERIVED_PROPS = new Set(
  `width height block-size inline-size perspective-origin transform-origin
   top right bottom left inset-block-start inset-block-end inset-inline-start inset-inline-end`.split(/\s+/),
);
// Forced :hover/:focus/:active deltas also drop grid-track relayout noise.
const STATE_STRIP = new Set([
  ...DERIVED_PROPS,
  ...'grid-template-columns grid-template-rows grid-template-areas grid-auto-columns grid-auto-rows grid-auto-flow'.split(
    ' ',
  ),
]);

/** Replacing proven auto margin echoes must not erase the owner+state's size/position evidence. */
function isAutoMarginEchoEvidence(f: Finding, p: PropChange): boolean {
  return f.kind === 'state' && f.autoMarginEchoDropped === true && STATE_STRIP.has(p.prop);
}

/** One side of an element for {@link ownBoxProps}. */
export type BoxSide = {
  /** CSS Typed OM computed values that differ from the used ones; absent when the capture had none. */
  computed?: Record<string, string>;
  /**
   * The winning declared value of each longhand (capture `reach.boxDeclarations`): absent when the
   * map has no complete evidence; `null`, or a `null` longhand, when it could not be resolved;
   * `{}` for an element the capture did not need to read (every sizing longhand a keyword).
   */
  declared?: Record<string, string | null> | null;
  /** The element's captured style, for its custom properties (`var()`) and used values. */
  style: Record<string, string>;
};

const KEYWORD_VALUE = /^(?:auto|none|normal)$/;

/** `value` with each `var(--name, fallback)` replaced by the element's custom property, or its fallback. */
function resolveVars(value: string, custom: Record<string, string>, depth = 0): string {
  const at = value.indexOf('var(');
  if (at < 0 || depth > 8) return value;
  let end = at + 4;
  for (let open = 1; end < value.length && open > 0; end++)
    open += value[end] === '(' ? 1 : value[end] === ')' ? -1 : 0;
  const inner = value.slice(at + 4, end - 1);
  const comma = inner.indexOf(',');
  const name = (comma < 0 ? inner : inner.slice(0, comma)).trim();
  const substituted = custom[name] ?? (comma < 0 ? '' : resolveVars(inner.slice(comma + 1), custom, depth + 1));
  return resolveVars(`${value.slice(0, at)}${substituted.trim()}${value.slice(end)}`, custom, depth + 1);
}

/** A declared value with its whitespace normalised, so reformatting alone is not a change. */
const normaliseDeclared = (value: string) =>
  value
    .replace(/\s+/g, ' ')
    .replace(/\s*([(),])\s*/g, '$1')
    .trim();

/** The value that decides `property` on one side, or undefined when there is no evidence. */
function declaredValue(side: BoxSide, property: string, computed: string): string | undefined {
  if (side.declared === undefined || side.declared === null) return undefined;
  // A keyword computes from itself (or from no declaration): no read was needed.
  if (KEYWORD_VALUE.test(computed)) return computed;
  const declared = side.declared[property];
  // A value that computes to something other than a keyword has a declaration: an empty winner
  // means the read missed it (a shorthand that reads `var()`), so it is no evidence.
  return declared ? normaliseDeclared(resolveVars(declared, side.style)) : undefined;
}

/**
 * The size/position longhands among `props` that the element's own CSS changed: the computed
 * value changed (CSS Typed OM, or the used value where the capture recorded none) and so did the
 * declaration that wins it in the cascade, with `var()` resolved through the element's custom
 * properties. A box that only followed a change elsewhere keeps its winning declaration: an
 * `auto` box, `15rem` after the root's font size changed, `50cqw` in a wider container. Without
 * Typed OM values or declaration evidence on either side, nothing is returned and the row folds.
 */
export function ownBoxProps(props: PropChange[], before: BoxSide, after: BoxSide): string[] {
  const [computedBefore, computedAfter] = [before.computed, after.computed];
  if (!computedBefore || !computedAfter) return [];
  return props
    .filter((p) => {
      if (!DERIVED_PROPS.has(p.prop)) return false;
      const [from, to] = [computedBefore[p.prop] ?? p.before, computedAfter[p.prop] ?? p.after];
      if (styleValuesEqual(from, to)) return false;
      const [declaredFrom, declaredTo] = [declaredValue(before, p.prop, from), declaredValue(after, p.prop, to)];
      return declaredFrom !== undefined && declaredTo !== undefined && declaredFrom !== declaredTo;
    })
    .map((p) => p.prop);
}

/** A style finding with only `own` as its own-box rows; with none, the key is gone. */
function withOwnBox(f: StyleFinding, own: string[]): StyleFinding {
  const out: StyleFinding = { ...f, ownBoxProps: own };
  if (!own.length) delete out.ownBoxProps;
  return out;
}

/** `findings` with no own-box tags: what a migration compare, which tags none, would give. */
export function withoutOwnBox(findings: Finding[]): Finding[] {
  return findings.map((f) => (f.kind === 'style' && f.ownBoxProps ? withOwnBox(f, []) : f));
}

/**
 * The report's own-box tags, kept only where the certifier's findings tag the same row with the
 * same values. The report also pairs elements by geometry, across keys the certifier keeps apart;
 * the review digest hashes the certifier's findings, so a row promoted from such a pair would
 * show more than an approval binds. Untagged, that row folds as before.
 */
export function keepCertifiedOwnBox(presented: Finding[], certified: Finding[]): Finding[] {
  const rowKey = (f: StyleFinding, prop: string) => {
    const row = f.props.find((p) => p.prop === prop);
    return JSON.stringify([f.path, prop, row?.before, row?.after]);
  };
  const proven = new Set(
    certified.flatMap((f) =>
      f.kind === 'style' && f.pseudo === null ? (f.ownBoxProps ?? []).map((prop) => rowKey(f, prop)) : [],
    ),
  );
  return presented.map((f) => {
    if (f.kind !== 'style' || !f.ownBoxProps) return f;
    const own = f.ownBoxProps.filter((prop) => proven.has(rowKey(f, prop)));
    return own.length === f.ownBoxProps.length ? f : withOwnBox(f, own);
  });
}

/**
 * The one test of "own change vs knock-on" (#1569): true for a size/position row that only
 * follows from another change. The report folds these rows and the CLI counts them as
 * `(+N derived longhands)`; a row the element's own CSS changed ({@link ownBoxProps}) is
 * reviewed like any other property.
 */
export function isKnockOnGeometry(f: Finding, p: PropChange): boolean {
  if (f.kind === 'dom') return false;
  if (f.kind === 'state') return STATE_STRIP.has(p.prop) && !isAutoMarginEchoEvidence(f, p);
  return DERIVED_PROPS.has(p.prop) && !f.ownBoxProps?.includes(p.prop);
}

/** Knock-on size/position rows among a surface's RAW summarised props — what the CLI folds behind `(+N derived longhands)`. */
export function derivedLonghandCount(findings: Finding[]): number {
  let n = 0;
  for (const f of findings) {
    if (f.kind === 'dom') continue;
    for (const p of summarizeProps(f.props)) if (isKnockOnGeometry(f, p)) n++;
  }
  return n;
}

/**
 * Strip the noise the visual report shouldn't carry: base/pseudo styles drop
 * knock-on size/position longhands ({@link isKnockOnGeometry}); forced states also
 * drop grid-track props, deltas the BASE already changed (an echo, not a dropped
 * variant) and non-value↔non-value rows; a finding left with no props is removed entirely.
 */
export function cleanFindings(findings: Finding[]): Finding[] {
  // Each element's own resting-style changes, by prop. A state row on an element that changed
  // that prop at rest, the owner or another target (`sub`), is an echo only when the values show
  // the state renders the same on both sides, or renders exactly the resting value on each side.
  const restyled = new Map<string, Map<string, PropChange>>();
  for (const f of findings) {
    if (f.kind === 'style' && f.pseudo === null) restyled.set(f.path, new Map(f.props.map((p) => [p.prop, p])));
  }
  // An ADDED element's base style is a full snapshot, not a delta, so a state
  // value on it is never an "echo" of a base change: keep every such state row.
  const added = new Set(findings.filter((f) => f.kind === 'dom' && f.change === 'added').map((f) => f.path));
  const echoes = (f: Finding, p: PropChange): boolean => {
    if (f.kind !== 'state') return false;
    const target = f.sub ?? f.path;
    // An added owner had no state on the base, so none of its state rows can echo one.
    if (added.has(f.path) || added.has(target)) return false;
    const rest = restyled.get(target)?.get(p.prop);
    if (!rest) return false;
    // What the state renders on each side: a side the state leaves alone renders its resting value.
    const before = p.before === '(state does not change it)' ? rest.before : p.before;
    const after = p.after === '(state no longer changes it)' ? rest.after : p.after;
    return before === after || (before === rest.before && after === rest.after);
  };
  const out: Finding[] = [];
  for (const group of groupByPath(findings)) {
    for (const f of group) {
      if (f.kind === 'dom') {
        out.push(f);
        continue;
      }
      const keep = (p: PropChange): boolean =>
        !isKnockOnGeometry(f, p) && !(f.kind === 'state' && isNonValue(p.before) && isNonValue(p.after));
      const props = f.props.filter((p) => isAutoMarginEchoEvidence(f, p) || (keep(p) && !echoes(f, p)));
      if (props.length) out.push({ ...f, props });
    }
  }
  return out;
}

/** Style findings whose geometry moved WITH the element's own text length — a real
 *  visible change, never a reflow casualty. `'unknown'` deliberately does not qualify. */
function contentDrivenGeometry(findings: Finding[]): StyleFinding[] {
  return findings.filter(
    (f): f is StyleFinding =>
      f.kind === 'style' &&
      f.contentLengthSignal === 'changed' &&
      f.props.length > 0 &&
      f.props.some((p) => DERIVED_PROPS.has(p.prop)),
  );
}

/** Evidence that would survive cleanup even before retaining auto-margin state geometry. */
function hasOtherCleanedEvidence(f: Finding): boolean {
  return f.kind === 'dom' || f.props.some((p) => !isAutoMarginEchoEvidence(f, p));
}

/**
 * {@link cleanFindings}, but a surface is never cleaned into silence while it
 * still gates: content-driven geometry stays in the display set, and when
 * cleaning leaves nothing the original base/pseudo style findings are kept so
 * the verdict and the evidence describe the same run.
 */
export function cleanFindingsForDisplay(findings: Finding[]): Finding[] {
  const cleaned = cleanFindings(findings);
  const contentDriven = contentDrivenGeometry(findings);
  if (contentDriven.length > 0) {
    // cleanFindings rebuilds finding objects, so dedupe by element identity.
    const shown = new Set(cleaned.filter(isStyle).map((f) => `${f.path}|${f.pseudo ?? ''}`));
    return [...cleaned, ...contentDriven.filter((f) => !shown.has(`${f.path}|${f.pseudo ?? ''}`))];
  }
  if (cleaned.some(hasOtherCleanedEvidence)) return cleaned;
  return [...findings.filter((f): f is StyleFinding => f.kind === 'style' && f.props.length > 0), ...cleaned];
}

/** True when every shown prop is a knock-on size/position longhand — the "geometry only" shape that usually means content drift. */
export function isGeometryOnlyGroup(findings: Finding[]): boolean {
  const styleFindings = findings.filter(isStyle);
  return styleFindings.length > 0 && styleFindings.every((f) => f.props.every((p) => isKnockOnGeometry(f, p)));
}

// ── comparison truth (diff / report / trust coherence) ───────────────────────

/** Tally DOM/style/state findings the same way the certification differ does. */
export function countFindings(findings: Finding[]): DiffCounts {
  const counts: DiffCounts = { dom: 0, style: 0, state: 0 };
  for (const f of findings) {
    if (f.kind === 'dom') counts.dom += 1;
    else counts[f.kind] += f.props.length;
  }
  return counts;
}

export function addCounts(a: DiffCounts, b: DiffCounts): DiffCounts {
  return { dom: a.dom + b.dom, style: a.style + b.style, state: a.state + b.state };
}

/**
 * Canonical comparison truth shared by styleproof-diff, generateStyleMapReport,
 * and the Action trust verdict. STYLE_REVIEW_REQUIRED needs reviewable evidence
 * (cleaned findings, crops, or one-sided surfaces); raw-only derived noise fails
 * closed as a certification/consistency failure, never a blind approval gate.
 */
export type ComparisonTruth = {
  rawCounts: DiffCounts;
  reviewableCounts: DiffCounts;
  newSurfaces: number;
  removedSurfaces: number;
  rawChangedSurfaces: number;
  reviewableChangedSurfaces: number;
  /** Cleaned findings, new surfaces, or removed surfaces a human can act on. */
  hasReviewableEvidence: boolean;
  /** Raw deltas that cleanFindings strips entirely. Never map this to STYLE_REVIEW_REQUIRED. */
  rawOnlyNoReviewable: boolean;
  /** Geometry drift paired with a changed own-text length exists — informational, reviewable evidence. */
  contentGeometryUncertain: boolean;
  incomparableSurfaces: number;
  unprovenSurfaces: number;
  requiredUnprovenSurfaces: number;
  globalRequiredUnprovenSurfaces: number;
  /** liveText.freeze declared yet captured age/clock text drifted: CERTIFICATION_FAILED, never green. */
  liveTextFreezeViolated: boolean;
};

/** Surface shape both the differ and the report already produce. */
export type ComparisonSurface = {
  surface: string;
  missing?: 'before' | 'after';
  findings: Finding[];
};

export type ComparisonComparability = {
  surface: string;
  status: ProductStateComparabilityStatus;
  required: boolean;
};

export type ComparisonTruthOptions = {
  /** Require explicit identity even when both captures are legacy and undeclared. */
  requireStateIdentity?: boolean;
  /** Declared live/age/clock text audit. Absent = current undeclared behaviour. */
  liveText?: LiveTextAudit;
};

// What a live text change can plausibly move: its own box size and the sizes of
// the boxes that wrap it, plus the origins that compute from those sizes. Offsets
// (top/left/inset-*, …) and transforms are never a text reflow, so a live path
// can never launder them. Nor can min-/max- sizes: getComputedStyle reports their
// authored computed value, not the laid-out size, so text length never moves them.
const LIVE_TEXT_REFLOW_PROPS = new Set(
  'width height block-size inline-size perspective-origin transform-origin'.split(' '),
);

/**
 * Drop age-driven geometry so declared live/age text is not a style finding.
 * The rule: a base-layer style finding on a live path of THIS surface, or one
 * of its ancestors, is dropped only when EVERY changed prop is a size-type
 * longhand in {@link LIVE_TEXT_REFLOW_PROPS} that the element's own CSS did not
 * change ({@link ownBoxProps}). Anything else — an authored size, an offset, a
 * colour, a state delta, a pseudo layer, or the same path on another surface —
 * stays, because text length cannot explain it.
 */
export function dropDeclaredLiveTextGeometry(
  findings: Finding[],
  liveText: LiveTextAudit | undefined,
  surface: string,
): Finding[] {
  if (!liveText?.declared) return findings;
  const livePaths = liveTextPathsOn(liveText, surface);
  if (livePaths.length === 0) return findings;
  return findings.filter(
    (f) =>
      f.kind !== 'style' ||
      f.pseudo !== null ||
      !isLiveTextGeometryPath(f.path, livePaths) ||
      !f.props.every((p) => LIVE_TEXT_REFLOW_PROPS.has(p.prop) && !f.ownBoxProps?.includes(p.prop)),
  );
}

/** True when declared live text explains every RAW finding: nothing else changed on any paired surface. */
export function rawFindingsExplainedByLiveText(surfaces: ComparisonSurface[], liveText: LiveTextAudit): boolean {
  return surfaces.every(
    (surface) => dropDeclaredLiveTextGeometry(surface.findings, liveText, surface.surface).length === 0,
  );
}

function reviewableFindings(
  surface: ComparisonSurface,
  comparison: ComparisonComparability | undefined,
  requireStateIdentity: boolean,
  liveText: LiveTextAudit,
): Finding[] {
  // A single receipt summarised: an unknown status, incomparable, or a required unproven pair blocks review.
  if (comparison && summarizeComparability([comparison], requireStateIdentity).blocksCertification) return [];
  return dropDeclaredLiveTextGeometry(cleanFindingsForDisplay(surface.findings), liveText, surface.surface);
}

const sumSurfaceCounts = (surfaces: ComparisonSurface[]): DiffCounts =>
  surfaces.reduce((total, surface) => addCounts(total, countFindings(surface.findings)), {
    dom: 0,
    style: 0,
    state: 0,
  });

/**
 * Assess one map-pair comparison for report/verdict coherence. When `rawCounts`
 * is provided (from `diffStyleMapDirs`) it is used as-is so JSON `counts` and the
 * assessment share one tally; otherwise counts are recomputed from the findings.
 */
export function assessComparisonTruth(
  surfaces: ComparisonSurface[],
  rawCounts?: DiffCounts,
  comparability: ComparisonComparability[] = [],
  options: ComparisonTruthOptions = {},
): ComparisonTruth {
  const requireStateIdentity = options.requireStateIdentity === true;
  const liveText = options.liveText ?? emptyLiveTextAudit();
  const bySurface = new Map(comparability.map((entry) => [entry.surface, entry]));
  const paired = surfaces.filter((surface) => surface.missing === undefined);
  const reviewable = paired.map((surface) => ({
    ...surface,
    findings: reviewableFindings(surface, bySurface.get(surface.surface), requireStateIdentity, liveText),
  }));
  const raw = rawCounts ? { ...rawCounts } : sumSurfaceCounts(paired);
  const reviewableCounts = sumSurfaceCounts(reviewable);
  const newSurfaces = surfaces.filter((surface) => surface.missing === 'before').length;
  const removedSurfaces = surfaces.filter((surface) => surface.missing === 'after').length;
  const { counts } = summarizeComparability(comparability, requireStateIdentity);
  const hasReviewableEvidence =
    reviewableCounts.dom + reviewableCounts.style + reviewableCounts.state > 0 ||
    newSurfaces > 0 ||
    removedSurfaces > 0;
  // Only residue live text fully explains is exempt; any other raw delta the report
  // strips (a cleaned :hover width) still fails closed as raw-only.
  const declaredLiveTextResidue =
    liveText.declared &&
    liveText.livePaths.length > 0 &&
    !hasReviewableEvidence &&
    rawFindingsExplainedByLiveText(paired, liveText);
  return {
    rawCounts: raw,
    reviewableCounts,
    newSurfaces,
    removedSurfaces,
    rawChangedSurfaces: paired.filter((surface) => surface.findings.length > 0).length,
    reviewableChangedSurfaces: reviewable.filter((surface) => surface.findings.length > 0).length,
    hasReviewableEvidence,
    rawOnlyNoReviewable:
      raw.dom + raw.style + raw.state > 0 &&
      !hasReviewableEvidence &&
      !declaredLiveTextResidue &&
      counts.incomparable === 0 &&
      counts.requiredUnproven === 0 &&
      counts.globalRequiredUnproven === 0,
    contentGeometryUncertain: surfaces.some((item) => contentDrivenGeometry(item.findings).length > 0),
    // Key order is part of the report.json byte contract: the freeze flag precedes the counts.
    liveTextFreezeViolated: liveText.freeze && liveText.violations.length > 0,
    incomparableSurfaces: counts.incomparable,
    unprovenSurfaces: counts.unproven,
    requiredUnprovenSurfaces: counts.requiredUnproven,
    globalRequiredUnprovenSurfaces: counts.globalRequiredUnproven,
  };
}
