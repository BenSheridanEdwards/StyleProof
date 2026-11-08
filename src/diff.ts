import fs from 'node:fs';
import path from 'node:path';
import { isUnder, validateProductStateIdentity, type StyleMap } from './capture.js';
import { loadSharedStyleMap } from './capture/map-io.js';
import { FORM_STATE_LAYER_NAMES, LEGACY_STATE_LAYER_NAMES, STATE_LAYER_NAMES } from './capture/forced-states.js';
import { type ProductStateComparabilityStatus } from './comparability-status.js';
export {
  isProductStateComparabilityStatus,
  summarizeComparability,
  type ComparabilitySummary,
  type ProductStateComparabilityStatus,
} from './comparability-status.js';
import {
  isMapFile,
  MAP_MANIFEST,
  baselineFailureReceipts,
  readBaselineFailureLedger,
  surfaceMissingMatchesBaselineFailure,
  type BaselineFailureReceipt,
  type SurfaceCaptureFailure,
} from './map-store.js';
export type { BaselineFailureReceipt } from './map-store.js';
import { styleValuesEqual } from './canonicalize.js';
import {
  compareChannelValues,
  comparableVisualChannels,
  isChannelProperty,
  type ChannelEvidence,
  type ChannelComparison,
  type ChannelLimit,
} from './visual-channels.js';
import { GENERATED_PSEUDOS, INHERITED_PROPERTIES, CURRENTCOLOR_PROPERTIES } from './pseudo-references.js';
import { addCounts, countFindings } from './findings-clean.js';
import { correspondBeforeMap, correspondContentShiftedPaths, presentationBeforeMap } from './path-correspondence.js';
import { pixelDiffSurface, type PixelOptions, type PixelSurfaceResult } from './pixel-diff.js';
import {
  auditLiveTextChanges,
  mergeLiveTextAudits,
  resolveLiveTextDeclaration,
  type LiveTextAudit,
} from './live-text.js';

/**
 * Structured diff between two style maps. Custom properties (--*) are ignored:
 * they are inputs, not outcomes — every visual effect lands in a real longhand.
 */

export type PropChange = { prop: string; before: string; after: string };

export type Finding =
  // `component` is advisory passthrough from the capture, carried so the report
  // can name it — never compared, exactly like the content layer's text.
  | {
      kind: 'dom';
      path: string;
      cls: string;
      change: 'added' | 'removed' | 'retagged';
      detail?: string;
      component?: { name: string; props?: Record<string, string> };
    }
  | {
      kind: 'style';
      path: string;
      cls: string;
      pseudo: string | null;
      props: PropChange[];
      /** Own-text length changed, or could not be compared (a legacy map omitted the signal). */
      contentLengthSignal?: 'changed' | 'unknown';
    }
  | {
      kind: 'state';
      path: string;
      cls: string;
      state: string;
      sub: string;
      props: PropChange[];
      /** Proven auto margin rows were removed from this owner+state; retain its size/position evidence. */
      autoMarginEchoDropped?: true;
    };

/** Head-only surfaces split into first adoption (`genuinely-new`) and a failed prior baseline capture (`baseline-repair-debt`). */
export type SurfaceClassification = 'genuinely-new' | 'baseline-repair-debt' | 'removed' | 'changed' | 'unchanged';

export type SurfaceDiff = {
  surface: string;
  /** Set when the surface was captured in only one of the two sets. */
  missing?: 'before' | 'after';
  findings: Finding[];
  classification?: SurfaceClassification;
  /** True for genuinely new surfaces (derived from classification). */
  isNew?: boolean;
};

export type SurfaceComparability = {
  surface: string;
  status: ProductStateComparabilityStatus;
  /** True when either side opted into explicit product-state identity. */
  required: boolean;
  reason:
    | 'explicit-state-match'
    | 'explicit-state-mismatch'
    | 'state-identity-missing'
    | 'state-identity-invalid'
    | 'missing-before'
    | 'missing-after';
};

export type DiffCounts = { dom: number; style: number; state: number };

export type DiffStyleOptions = {
  /**
   * Include DOM additions/removals/retags and style/state inventories for
   * one-sided elements. Defaults to true; certification passes false because
   * structure belongs to the opt-in advisory content layer.
   */
  includeStructure?: boolean;
  /**
   * Also compare the captured screenshots and attribute every changed region to
   * the captured elements under it. Results land in `pixels`, never in `counts`.
   */
  pixels?: boolean | PixelOptions;
};

/** Content and structural changes: an opt-in advisory layer, never part of `Finding`/`DiffCounts`. */
export type ContentChange =
  | { kind: 'text'; path: string; cls: string; before: string; after: string }
  | {
      kind: 'structure';
      path: string;
      cls: string;
      change: 'added' | 'removed' | 'retagged';
      detail?: string;
    };

type ChannelRecorder = (
  prop: string,
  valueA?: string,
  valueB?: string,
  restingA?: string,
  restingB?: string,
) => ChannelComparison;

function diffProps(
  propsA: Record<string, string>,
  propsB: Record<string, string>,
  fallbackA: Record<string, string>,
  fallbackB: Record<string, string>,
  unsetA: string,
  unsetB: string,
  channel: ChannelRecorder = compareChannelValues,
): PropChange[] {
  const changed: PropChange[] = [];
  for (const prop of new Set([
    ...Object.keys(propsA),
    ...Object.keys(propsB),
    ...Object.keys(fallbackA).filter(isChannelProperty),
    ...Object.keys(fallbackB).filter(isChannelProperty),
  ])) {
    if (prop.startsWith('--')) continue;
    const before = propsA[prop] ?? fallbackA[prop] ?? unsetA;
    const after = propsB[prop] ?? fallbackB[prop] ?? unsetB;
    if (isChannelProperty(prop)) {
      const result = channel(prop, propsA[prop], propsB[prop], fallbackA[prop], fallbackB[prop]);
      if (result.status === 'compared' && result.different)
        changed.push({ prop, before: result.before, after: result.after });
      continue;
    }
    // Compare by CANONICAL value so a browser/build-tool serialization change is
    // not a change; the report still shows the real strings.
    if (!styleValuesEqual(before, after)) changed.push({ prop, before, after });
  }
  return changed;
}

const HORIZONTAL_MARGIN_PAIRS: [string, string][] = [
  ['margin-left', 'margin-right'],
  ['margin-inline-start', 'margin-inline-end'],
];
const LAYOUT_EQUIVALENT_MARGIN_PROPS = new Set(HORIZONTAL_MARGIN_PAIRS.flat());
const SUBPIXEL_ORIGIN_PROPS = new Set(['perspective-origin', 'transform-origin']);
const ORIGIN_EPSILON_PX = 0.05;

/** 1–3 px components, else null (a single-value origin jitters like the 2/3-component form). */
function pxParts(value: string): number[] | null {
  const parts = value.trim().split(/\s+/);
  if (parts.length < 1 || parts.length > 3) return null;
  const values = parts.map((part) => {
    const match = /^(-?\d+(?:\.\d+)?)px$/.exec(part);
    return match ? Number(match[1]) : Number.NaN;
  });
  return values.every(Number.isFinite) ? values : null;
}

function marginPxDelta(p: PropChange): number | null {
  const before = pxParts(p.before);
  const after = pxParts(p.after);
  return before?.length === 1 && after?.length === 1 ? after[0]! - before[0]! : null;
}

// One horizontal side moved by a different px amount than its opposite: that
// would shift the box on its own, so an identical rect means a real restyle.
// Non-px / sentinel values are not demonstrable and fall through to the drop path.
function marginChangeHasPxImbalance(props: PropChange[]): boolean {
  const delta = new Map<string, number | null>();
  for (const p of props) {
    if (LAYOUT_EQUIVALENT_MARGIN_PROPS.has(p.prop)) delta.set(p.prop, marginPxDelta(p));
  }
  return HORIZONTAL_MARGIN_PAIRS.some(([start, end]) => {
    const ds = delta.has(start) ? delta.get(start)! : 0;
    const de = delta.has(end) ? delta.get(end)! : 0;
    return ds !== null && de !== null && ds !== de;
  });
}

function sameSubpixelOrigin(before: string, after: string): boolean {
  const a = pxParts(before);
  const b = pxParts(after);
  return !!a && !!b && a.length === b.length && a.every((v, i) => Math.abs(v - b[i]!) <= ORIGIN_EPSILON_PX);
}

function dropSubpixelOriginProps(props: PropChange[]): PropChange[] {
  return props.filter((p) => !SUBPIXEL_ORIGIN_PROPS.has(p.prop) || !sameSubpixelOrigin(p.before, p.after));
}

/**
 * CSSOM resolves several layout-dependent values to used pixels, so a sibling
 * change can move an `auto` margin without changing its CSS computed value. When
 * BOTH sides prove the computed value is unchanged, the pixel delta is reflow.
 * Legacy captures have no such proof and remain fail-closed.
 * This is the only resting-layer margin filter: an unchanged rect cannot prove
 * a margin change is layout-equivalent, because a centring parent can absorb it
 * and move the siblings instead (#951).
 */
function dropUsedValueOnlyProps(
  props: PropChange[],
  elementA: StyleMap['elements'][string],
  elementB: StyleMap['elements'][string],
): PropChange[] {
  return props.filter((propertyChange) => {
    const computedBefore = elementA.computedValueStyle?.[propertyChange.prop];
    const computedAfter = elementB.computedValueStyle?.[propertyChange.prop];
    return !computedBefore || !computedAfter || !styleValuesEqual(computedBefore, computedAfter);
  });
}

const SIZE_PROPS = new Set(['width', 'inline-size', 'height', 'block-size']);

/** Origins can echo only the placeholder's own size changes already dropped as host reflow. */
function dropPlaceholderOriginEchoProps(props: PropChange[], droppedSizeDeltas: Map<string, number>): PropChange[] {
  return props.filter((change) => {
    if (!SUBPIXEL_ORIGIN_PROPS.has(change.prop)) return true;
    const before = pxParts(change.before);
    const after = pxParts(change.after);

    if (!before || !after || before.length !== after.length) return true;
    const expected = [(droppedSizeDeltas.get('width') ?? 0) / 2, (droppedSizeDeltas.get('height') ?? 0) / 2, 0];

    return before.some((value, index) => Math.abs(after[index]! - value - expected[index]!) > ORIGIN_EPSILON_PX);
  });
}

/** Placeholder used geometry can echo a host reflow, but has no Typed OM proof of its own. */
function dropPlaceholderEchoProps(props: PropChange[], hostSizeDeltas: Map<string, number>): PropChange[] {
  const droppedSizeDeltas = new Map<string, number>();

  const retained = props.filter((change) => {
    const hostDelta = hostSizeDeltas.get(change.prop);
    const delta = marginPxDelta(change);

    if (hostDelta === undefined || delta === null || Math.abs(delta - hostDelta) > ORIGIN_EPSILON_PX) return true;

    droppedSizeDeltas.set(change.prop, delta);

    return false;
  });

  return dropPlaceholderOriginEchoProps(retained, droppedSizeDeltas);
}

/** Union of both captures' live-region paths — skipped by every diff layer. */
function volatilePaths(a: StyleMap, b: StyleMap): string[] {
  return [...new Set([...(a.volatile ?? []), ...(b.volatile ?? [])])];
}

/**
 * Head live-region paths the base did NOT also exclude: the base compared that
 * subtree, the head stopped settling it. The union skip above would hide
 * whatever the PR changed there (a new interval toggling a class on a
 * container), so these block certification instead of passing silently.
 */
export function headOnlyVolatilePaths(base: StyleMap, head: StyleMap): string[] {
  const baseVolatile = base.volatile ?? [];
  return (head.volatile ?? []).filter((p) => !isUnder(p, baseVolatile)).sort();
}

/** A head-only volatile subtree on one surface: excluded from the diff, so it cannot certify. */
export type HeadOnlyVolatile = { surface: string; path: string };

/**
 * Base live-region paths the head did NOT also exclude: the head settled that
 * subtree, but the base never compared it, so whatever the head renders there
 * is unchecked. Reviewable and approvable — never a clean certification.
 */
export function baseOnlyVolatilePaths(base: StyleMap, head: StyleMap): string[] {
  const headVolatile = head.volatile ?? [];
  return (base.volatile ?? []).filter((p) => !isUnder(p, headVolatile)).sort();
}

/** A base-only volatile subtree on one surface: excluded from the diff, so it needs review. */
export type BaseOnlyVolatile = { surface: string; path: string };

/** `html` or `body` volatile on the head of one surface: the page was not compared, so it cannot certify. */
export type DocumentRootVolatile = { surface: string; path: string };

const unionKeys = (a: object, b: object): string[] => [...new Set([...Object.keys(a), ...Object.keys(b)])];
const sortedUnionKeys = (a: object, b: object): string[] => unionKeys(a, b).sort();

type Element = StyleMap['elements'][string];

/** Rebuild each layer's pruning references: generated pseudos use host inheritance,
 *  their own currentcolor, and UA defaults. A missing pseudo default can come from
 *  the other map before falling back to tag defaults for older maps. */
function layer(
  map: StyleMap,
  other: StyleMap,
  e: Element,
  pseudo: string | null,
): [Record<string, string>, Record<string, string>] {
  const defs = map.defaults[e.tag] ?? {};
  if (!pseudo) return [e.style, defs];
  const props = e.pseudo?.[pseudo] ?? {};
  const ua = map.defaults[e.tag + pseudo] ?? other.defaults[e.tag + pseudo] ?? defs;
  if (!GENERATED_PSEUDOS.includes(pseudo)) return [props, ua];
  const host = { ...defs, ...e.style };
  const fallback = { ...ua };
  for (const p of INHERITED_PROPERTIES) fallback[p] = host[p];
  const color = props.color ?? fallback.color;
  for (const p of CURRENTCOLOR_PROPERTIES) fallback[p] = color;
  return [props, fallback];
}

function contentLengthSignal(ea: Element, eb: Element) {
  if (ea.ownTextLength === undefined || eb.ownTextLength === undefined) return 'unknown' as const;
  return ea.ownTextLength !== eb.ownTextLength ? ('changed' as const) : undefined;
}

/** Structural inventory for an element present on one side only (added: its full style snapshot). */
function oneSidedFindings(p: string, ea: Element | undefined, eb: Element | undefined, b: StyleMap): Finding[] {
  const present = (ea ?? eb)!;
  const findings: Finding[] = [
    {
      kind: 'dom',
      path: p,
      cls: present.cls,
      change: !ea ? 'added' : 'removed',
      ...(!ea && eb?.component ? { component: eb.component } : {}),
    },
  ];
  if (ea || !eb) return findings;
  for (const pseudo of [null, ...Object.keys(eb.pseudo ?? {})]) {
    const [propsB, pdefsB] = layer(b, b, eb, pseudo);
    const props = diffProps({}, propsB, {}, pdefsB, '(unset)', '(unset)');
    if (props.length) findings.push({ kind: 'style', path: p, cls: eb.cls, pseudo, props });
  }
  return findings;
}

/** Record host size deltas removed by used-value pruning for placeholder echo matching. */
function recordDroppedHostSizeDeltas(
  rawProps: PropChange[],
  restingProps: PropChange[],
  hostSizeDeltas: Map<string, number>,
): void {
  for (const change of rawProps) {
    if (!SIZE_PROPS.has(change.prop) || restingProps.includes(change)) continue;

    const delta = marginPxDelta(change);

    if (delta !== null) hostSizeDeltas.set(change.prop, delta);
  }
}

/** Style findings for an element present (same tag) on both sides, one per changed layer. */
function pairedFindings(p: string, a: StyleMap, b: StyleMap, ea: Element, eb: Element, ctx: DiffCtx): Finding[] {
  const findings: Finding[] = [];
  const hostSizeDeltas = new Map<string, number>();
  for (const pseudo of [null, ...unionKeys(ea.pseudo ?? {}, eb.pseudo ?? {})]) {
    const [propsA, pdefsA] = layer(a, b, ea, pseudo);
    const [propsB, pdefsB] = layer(b, a, eb, pseudo);
    const rawProps = diffProps(
      propsA,
      propsB,
      pdefsA,
      pdefsB,
      '(unset)',
      '(unset)',
      restingChannelRecorder(ctx, p, pseudo),
    );
    const restingProps = pseudo ? rawProps : dropUsedValueOnlyProps(rawProps, ea, eb);

    if (pseudo === null) recordDroppedHostSizeDeltas(rawProps, restingProps, hostSizeDeltas);

    const props = dropSubpixelOriginProps(
      pseudo === '::placeholder' ? dropPlaceholderEchoProps(restingProps, hostSizeDeltas) : restingProps,
    );
    if (!props.length) continue;
    const signal = pseudo === null ? contentLengthSignal(ea, eb) : undefined;
    findings.push({
      kind: 'style',
      path: p,
      cls: ea.cls,
      pseudo,
      props,
      ...(signal ? { contentLengthSignal: signal } : {}),
    });
  }
  return findings;
}

type DiffCtx = {
  a: StyleMap;
  b: StyleMap;
  includeStructure: boolean;
  live: (p: string) => boolean;
  uncomparedLayers: readonly string[];
  channelEvidence?: ChannelEvidence;
  channelsProven: boolean;
};

/** Bind one layer's counted evidence to the shared value decision. */
function recordChannel(ctx: DiffCtx, location: Omit<ChannelLimit, 'prop' | 'reason'>): ChannelRecorder {
  return (prop, a, b, restA, restB) => {
    const unavailable = channelLayerUnavailable(ctx, location);
    const result = compareChannelValues(prop, a, b, restA, restB, !unavailable, unavailable);
    if (ctx.channelEvidence) {
      if (result.status === 'compared') ctx.channelEvidence.compared++;
      else {
        ctx.channelEvidence.notCompared++;
        ctx.channelEvidence.limits.push({ ...location, prop, reason: result.reason });
      }
    }
    return result;
  };
}

/** Whole-layer exclusions also remain counted evidence, never clean channel values. */
function channelLayerUnavailable(ctx: DiffCtx, location: Omit<ChannelLimit, 'prop' | 'reason'>): string | undefined {
  const host = location.path.replace(/::[\w-]+$/, '');
  if (!ctx.channelsProven) return 'channel capture not proven on both sides';
  if (!pairedSameTag(ctx, host)) return 'target missing or retagged on one side';
  if (!ctx.live(host) || (location.owner && !ctx.live(location.owner))) return 'volatile region excluded';
  if (location.state) {
    if (
      ctx.uncomparedLayers.includes(location.state) ||
      forcedStateEvidenceIncomplete(ctx.a, ctx.b) ||
      forcedStateEvidenceIncomplete(ctx.b, ctx.a)
    )
      return 'forced-state sweep incomplete or unavailable';
    const a = ctx.a.stateTargets?.[location.state],
      b = ctx.b.stateTargets?.[location.state];
    if (a && b && (!a.includes(location.owner!) || !b.includes(location.owner!)))
      return 'forced-state owner not captured on both sides';
  }
  return undefined;
}

/** Record the channel keys of one unavailable target layer. */
function recordExcludedChannelLayer(
  ctx: DiffCtx,
  location: Omit<ChannelLimit, 'prop' | 'reason'>,
  propsA: Record<string, string>,
  propsB: Record<string, string>,
  restA: Record<string, string> = {},
  restB: Record<string, string> = {},
): void {
  const compare = recordChannel(ctx, location);
  for (const prop of new Set([
    ...Object.keys(propsA),
    ...Object.keys(propsB),
    ...Object.keys(restA),
    ...Object.keys(restB),
  ]))
    if (isChannelProperty(prop)) compare(prop, propsA[prop], propsB[prop], restA[prop], restB[prop]);
}

function recordExcludedRestChannels(ctx: DiffCtx): void {
  const { a, b } = ctx;
  for (const path of unionKeys(a.elements, b.elements)) {
    if (ctx.live(path) && pairedSameTag(ctx, path)) continue;
    const ea = a.elements[path],
      eb = b.elements[path];
    recordExcludedChannelLayer(ctx, { path }, ea?.style ?? {}, eb?.style ?? {});
    for (const pseudo of unionKeys(ea?.pseudo ?? {}, eb?.pseudo ?? {}))
      recordExcludedChannelLayer(ctx, { path, pseudo }, ea?.pseudo?.[pseudo] ?? {}, eb?.pseudo?.[pseudo] ?? {});
  }
}

/** Whether stateTargetFindings will visit this layer; incomplete sweeps still visit present targets. */
function visitsStateTarget(ctx: DiffCtx, owner: string, state: string, path: string): boolean {
  const host = path.replace(/::[\w-]+$/, '');
  if (!ctx.live(owner) || !ctx.live(host) || ctx.uncomparedLayers.includes(state)) return false;
  if (!ctx.includeStructure && !pairedSameTag(ctx, host)) return false;
  const a = ctx.a.stateTargets?.[state],
    b = ctx.b.stateTargets?.[state];
  return !(a && b && (!a.includes(owner) || !b.includes(owner)));
}

function recordExcludedStateTargets(
  ctx: DiffCtx,
  owner: string,
  state: string,
  a: Record<string, Record<string, string>>,
  b: Record<string, Record<string, string>>,
): void {
  for (const path of unionKeys(a, b)) {
    if (visitsStateTarget(ctx, owner, state, path)) continue;
    recordExcludedChannelLayer(
      ctx,
      { path, owner, state },
      a[path] ?? {},
      b[path] ?? {},
      restingChannelProps(ctx.a, path),
      restingChannelProps(ctx.b, path),
    );
  }
}

/** Count channel keys excluded before ordinary property comparison. */
function recordExcludedChannels(ctx: DiffCtx): void {
  recordExcludedRestChannels(ctx);
  for (const owner of unionKeys(ctx.a.states ?? {}, ctx.b.states ?? {})) {
    const a = ctx.a.states?.[owner] ?? {},
      b = ctx.b.states?.[owner] ?? {};
    for (const state of unionKeys(a, b)) recordExcludedStateTargets(ctx, owner, state, a[state] ?? {}, b[state] ?? {});
  }
}

function restingChannelRecorder(ctx: DiffCtx, path: string, pseudo: string | null): ChannelRecorder {
  return recordChannel(ctx, { path, pseudo: pseudo ?? undefined });
}

const pairedSameTag = ({ a, b }: DiffCtx, p: string): boolean =>
  !!a.elements[p] && !!b.elements[p] && a.elements[p].tag === b.elements[p].tag;

const STATE_ADDS = '(state does not change it)';
const STATE_DROPS = '(state no longer changes it)';

type StateOwner = { path: string; cls: string; state: string };

/**
 * One map proves a horizontal margin pair is `auto` at rest AND under the forced state, from
 * CSS Typed OM computed values. With the proof field present, a target missing from it kept
 * its resting computed margins. Any missing value is unproven.
 */
function provesAutoMarginPair(map: StyleMap, owner: StateOwner, sub: string, pair: [string, string]): boolean {
  const element = map.elements[sub];
  if (!map.stateComputedValueStyle || !element) return false;
  const stateProof = map.stateComputedValueStyle[owner.path]?.[owner.state];
  if (FORM_STATE_LAYER_NAMES.some((stateName) => stateName === owner.state) && !stateProof) return false;
  const forced = stateProof?.[sub] ?? element.computedValueStyle;
  return pair.every((prop) => element.computedValueStyle?.[prop] === 'auto' && forced?.[prop] === 'auto');
}

/**
 * Drop a balanced horizontal margin pair whose `auto` margins only echo another state change
 * (a :hover width on an auto-centred child), when BOTH maps prove `auto` at rest and forced
 * (#917). A forced state never moves the resting rect, so the rect cannot prove it (#877).
 */
function dropAutoEchoMarginPairs(ctx: DiffCtx, owner: StateOwner, sub: string, props: PropChange[]): PropChange[] {
  if (/::[\w-]+$/.test(sub)) return props;
  const echoes = HORIZONTAL_MARGIN_PAIRS.filter(
    (pair) =>
      !marginChangeHasPxImbalance(props.filter((p) => pair.includes(p.prop))) &&
      provesAutoMarginPair(ctx.a, owner, sub, pair) &&
      provesAutoMarginPair(ctx.b, owner, sub, pair),
  ).flat();
  return props.filter((p) => !echoes.includes(p.prop));
}

/** Resting channel evidence; ordinary forced-state properties retain delta semantics. */
function restingChannelProps(map: StyleMap, target: string): Record<string, string> {
  const pseudo = /::[\w-]+$/.exec(target)?.[0];
  const element = map.elements[pseudo ? target.slice(0, -pseudo.length) : target];
  const properties = pseudo ? element?.pseudo?.[pseudo] : element?.style;
  return Object.fromEntries(Object.entries(properties ?? {}).filter(([property]) => isChannelProperty(property)));
}

/** One forced state's deltas against every target element it touched. */
function stateTargetFindings(
  ctx: DiffCtx,
  owner: StateOwner,
  da: Record<string, Record<string, string>>,
  db: Record<string, Record<string, string>>,
): Finding[] {
  const findings: Finding[] = [];
  let autoMarginEchoDropped = false;
  for (const sub of unionKeys(da, db)) {
    // A target inside a live region never diffs, like its element layer. Targets are keyed
    // `path` or `path::<pseudo>`; both checks run on the host element path,
    // since `elements` never holds a `::` key (#948).
    const host = sub.replace(/::[\w-]+$/, '');
    if (!ctx.live(host)) continue;
    if (!ctx.includeStructure && !pairedSameTag(ctx, host)) continue;
    // No rect-based margin drop here (#877); only a Typed OM `auto` proof drops an echo (#917).
    const rawProps = diffProps(
      da[sub] ?? {},
      db[sub] ?? {},
      restingChannelProps(ctx.a, sub),
      restingChannelProps(ctx.b, sub),
      STATE_ADDS,
      STATE_DROPS,
      recordChannel(ctx, { path: sub, owner: owner.path, state: owner.state }),
    );
    const withoutAutoMargins = dropAutoEchoMarginPairs(ctx, owner, sub, rawProps);
    if (withoutAutoMargins.length < rawProps.length) autoMarginEchoDropped = true;
    const props = dropSubpixelOriginProps(withoutAutoMargins);
    if (props.length) findings.push({ kind: 'state', ...owner, sub, props });
  }
  // A margin-only target can disappear; its driver may be any other target of this owner+state.
  return autoMarginEchoDropped ? findings.map((f) => ({ ...f, autoMarginEchoDropped: true as const })) : findings;
}

function capturedStateLayers(map: StyleMap): readonly string[] {
  return map.stateLayers ?? LEGACY_STATE_LAYER_NAMES;
}

function uncomparedStateLayers(before: StyleMap, after: StyleMap): string[] {
  const beforeLayers = capturedStateLayers(before);
  const afterLayers = capturedStateLayers(after);

  return [...new Set([...beforeLayers, ...afterLayers])].filter(
    (state) => beforeLayers.includes(state) !== afterLayers.includes(state),
  );
}

/** Forced-state deltas for one owner element, restricted to mutually captured layers. */
function stateFindings(p: string, ctx: DiffCtx): Finding[] {
  const { a, b, includeStructure } = ctx;
  if (!includeStructure && !pairedSameTag(ctx, p)) return [];
  const sa = a.states?.[p] ?? {};
  const sb = b.states?.[p] ?? {};
  const cls = (a.elements[p] ?? b.elements[p])?.cls ?? '';

  return unionKeys(sa, sb)
    .filter((state) => !ctx.uncomparedLayers.includes(state))
    .filter((state) => {
      const beforeTargets = a.stateTargets?.[state];
      const afterTargets = b.stateTargets?.[state];

      if (!beforeTargets || !afterTargets) return true;

      return beforeTargets.includes(p) && afterTargets.includes(p);
    })
    .flatMap((state) => stateTargetFindings(ctx, { path: p, cls, state }, sa[state] ?? {}, sb[state] ?? {}));
}

function elementFindings(p: string, ctx: DiffCtx): Finding[] {
  const { a, b, includeStructure } = ctx;
  const ea = a.elements[p];
  const eb = b.elements[p];
  if (!ea || !eb) return includeStructure ? oneSidedFindings(p, ea, eb, b) : [];
  if (ea.tag === eb.tag) return pairedFindings(p, a, b, ea, eb, ctx);
  if (!includeStructure) return [];
  const component = eb.component ? { component: eb.component } : {};
  return [{ kind: 'dom', path: p, cls: ea.cls, change: 'retagged', detail: `<${ea.tag}> → <${eb.tag}>`, ...component }];
}

/** A forced-state layer skipped on exactly one side was not fully compared — flag it rather than letting {} vs {} read as "identical". */
function skippedLayerFindings(a: StyleMap, b: StyleMap, uncomparedLayers: readonly string[]): Finding[] {
  const captured = (skipped?: boolean) => (skipped ? 'not fully captured' : 'captured');

  const propertyChanges: PropChange[] = uncomparedLayers.map((state) => ({
    prop: `forced :${state} layer`,
    before: capturedStateLayers(a).includes(state) ? 'captured' : 'not captured; not compared',
    after: capturedStateLayers(b).includes(state) ? 'captured' : 'not captured; not compared',
  }));

  if (!!a.statesSkipped !== !!b.statesSkipped)
    propertyChanges.unshift({
      prop: 'forced :hover/:focus/:active layer',
      before: captured(a.statesSkipped),
      after: captured(b.statesSkipped),
    });

  return propertyChanges.length
    ? [
        {
          kind: 'state',
          path: '(surface)',
          cls: '',
          state: 'forced-state capture',
          sub: '(surface)',
          props: propertyChanges,
        },
      ]
    : [];
}

/** Diff two style maps of the same surface. */
export function diffStyleMaps(a: StyleMap, b: StyleMap, options: DiffStyleOptions = {}): Finding[] {
  return diffStyleMapsWithEvidence(a, b, options).findings;
}

/** Findings plus counted channel limits; the findings-only API remains compatible. */
export function diffStyleMapsWithEvidence(
  a: StyleMap,
  b: StyleMap,
  options: DiffStyleOptions = {},
): { findings: Finding[]; visualChannels?: ChannelEvidence } {
  const visualChannels: ChannelEvidence = { compared: 0, notCompared: 0, limits: [] };
  const findings = diffStyleMapsWithStateLayers(a, b, options, uncomparedStateLayers(a, b), visualChannels);
  return {
    findings,
    ...(a.visualChannels || b.visualChannels || visualChannels.notCompared || visualChannels.compared
      ? { visualChannels }
      : {}),
  };
}

function diffStyleMapsWithStateLayers(
  before: StyleMap,
  after: StyleMap,
  options: DiffStyleOptions,
  uncomparedLayers: readonly string[],
  channelEvidence?: ChannelEvidence,
): Finding[] {
  const channelsCompared = before.visualChannels?.version === 1 && after.visualChannels?.version === 1;
  if (before.visualChannels || after.visualChannels) {
    before = comparableVisualChannels(before, channelsCompared);
    after = comparableVisualChannels(after, channelsCompared);
  }
  // Live regions flagged nondeterministic on EITHER side never diff, in any layer.
  const volatile = volatilePaths(before, after);
  const live = (elementPath: string) => !volatile.length || !isUnder(elementPath, volatile);
  const context: DiffCtx = {
    a: before,
    b: after,
    includeStructure: options.includeStructure ?? true,
    live,
    uncomparedLayers,
    channelEvidence,
    channelsProven: channelsCompared,
  };
  recordExcludedChannels(context);
  const findings = [
    ...sortedUnionKeys(before.elements, after.elements)
      .filter(live)
      .flatMap((elementPath) => elementFindings(elementPath, context)),
    ...skippedLayerFindings(before, after, uncomparedLayers),
    ...unionKeys(before.states ?? {}, after.states ?? {})
      .filter(live)
      .flatMap((elementPath) => stateFindings(elementPath, context)),
  ];
  if (
    channelEvidence &&
    !channelEvidence.notCompared &&
    [before, after].some((map) => map.visualChannels && map.visualChannels.version !== 1)
  ) {
    channelEvidence.notCompared++;
    channelEvidence.limits.push({
      path: '(capture)',
      prop: 'visual channels',
      reason: 'channel capture not proven on both sides',
    });
  }
  return findings;
}

function indexDir(dir: string): Record<string, string> {
  // Null prototype: a capture named `constructor` or `toString` is just a surface key.
  return Object.assign(
    Object.create(null) as Record<string, string>,
    Object.fromEntries(
      fs
        .readdirSync(dir)
        .filter(isMapFile)
        .map((f) => [f.replace(/\.json(\.gz)?$/, ''), path.join(dir, f)]),
    ),
  );
}

/** Surfaces captured in both dirs, sorted. */
function pairedSurfaces(indexA: Record<string, string>, indexB: Record<string, string>): string[] {
  return Object.keys(indexA)
    .filter((s) => s in indexB)
    .sort();
}

/** Presentation findings on a before map whose uniquely corresponded paths are rewritten to the head path. */
export function presentationDiffStyleMaps(
  before: StyleMap,
  after: StyleMap,
  options: DiffStyleOptions = {},
): Finding[] {
  return diffStyleMaps(presentationBeforeMap(before, after), after, options);
}

/**
 * A whole side with zero captures is a missing MAP, not a set of new/removed
 * surfaces: every surface would carry a `missing` marker and the run would read
 * as "all new" (exit 3, approvable). Base side: only when the dir carries a
 * bundle manifest — a BARE base dir is the first-adoption flow (the base commit
 * predates the capture spec) and keeps the exit-3 review path. Head side:
 * unconditional — the head is the commit under test, so zero captures is breakage.
 */
function assertBothSidesCaptured(dirA: string, indexA: Record<string, string>, indexB: Record<string, string>): void {
  if (Object.keys(indexA).length === 0 && fs.existsSync(path.join(dirA, MAP_MANIFEST))) {
    throw new Error(
      'base map missing: restore it from the map store or recapture both sides — refusing to treat every surface as new. ' +
        'Next: run styleproof-map --restore --sha <base>, or let CI recapture both sides.',
    );
  }
  if (Object.keys(indexB).length === 0) {
    throw new Error(
      'head map missing: the head capture produced zero surfaces — recapture the head side; refusing to treat every surface as removed/new. ' +
        'Next: re-run styleproof-map on the head commit, or let CI recapture both sides.',
    );
  }
}

/** Diff every same-named capture between two directories. `volatile` counts live regions auto-excluded across all surfaces. */
export function diffStyleMapDirs(
  dirA: string,
  dirB: string,
  options: DiffStyleOptions = { includeStructure: false },
): {
  surfaces: SurfaceDiff[];
  counts: DiffCounts;
  comparability: SurfaceComparability[];
  /** Stylesheet-free UA defaults changed on these paired surfaces: advisory host drift. */
  hostUaDrift: { surface: string; props: PropChange[] }[];
  volatile: number;
  /** Subtrees volatile on the head but compared on the base: excluded, so they block certification. */
  headOnlyVolatile: HeadOnlyVolatile[];
  /** Subtrees volatile on the base but settled on the head: excluded, so they need review. */
  baseOnlyVolatile: BaseOnlyVolatile[];
  /** `html`/`body` volatile on the head: the page was excluded, so it blocks certification. */
  documentRootVolatile: DocumentRootVolatile[];
  statesUncertified: number;
  visualChannels?: ChannelEvidence & { limits: (ChannelLimit & { surface: string })[] };
  compared: number;
  /** Bounded baseline capture failures read from the base manifest. */
  baselineFailures: BaselineFailureReceipt[];
  /** Base capture failures set aside because git proves the base never declared the surface. */
  undeclaredOnBase: string[];
  /** One entry per paired surface when `options.pixels` is set; absent otherwise. */
  pixels?: PixelSurfaceResult[];
} {
  const indexA = indexDir(dirA);
  const indexB = indexDir(dirB);
  // A head-only surface the base never declared is new, not a baseline capture failure.
  const ledger = readBaselineFailureLedger(dirA, dirB, new Set(Object.keys(indexB)));
  const baselineSurfaceFailures = ledger.failures;
  const baselineFailures = baselineFailureReceipts(baselineSurfaceFailures, ledger.sha);
  const names = sortedUnionKeys(indexA, indexB);
  if (names.length === 0) throw new Error(`no .json(.gz) captures found in ${dirA} or ${dirB}`);
  assertBothSidesCaptured(dirA, indexA, indexB);

  const surfaces: SurfaceDiff[] = [];
  const comparability: SurfaceComparability[] = [];
  const hostUaDrift: { surface: string; props: PropChange[] }[] = [];
  const pixels: PixelSurfaceResult[] = [];
  let counts: DiffCounts = { dom: 0, style: 0, state: 0 };
  const uncompared: UncomparedTally = {
    volatile: 0,
    statesUncertified: 0,
    headOnlyVolatile: [],
    baseOnlyVolatile: [],
    documentRootVolatile: [],
  };
  const pixelOptions = typeof options.pixels === 'object' ? options.pixels : {};
  for (const surface of names) {
    if (!indexA[surface] || !indexB[surface]) {
      const oneSided = oneSidedSurface(surface, indexA[surface] ? 'after' : 'before', baselineSurfaceFailures);
      surfaces.push(oneSided.diff);
      comparability.push(oneSided.comparability);
      continue;
    }
    const pair = diffSurfacePair(surface, indexA[surface], indexB[surface], uncompared, options);

    if (pair.hostUaDrift.length) hostUaDrift.push({ surface, props: pair.hostUaDrift });
    comparability.push(pair.comparability);
    counts = addCounts(counts, countFindings(pair.findings));
    recordChangedSurface(surfaces, surface, pair.findings);
    if (options.pixels) {
      const [mapA, mapB] = [loadSharedStyleMap(indexA[surface]), loadSharedStyleMap(indexB[surface])];
      pixels.push(pixelDiffSurface(dirA, dirB, surface, mapA, mapB, pixelOptions));
    }
  }
  return {
    surfaces,
    counts,
    comparability,
    hostUaDrift,
    ...uncompared,
    compared: names.length,
    baselineFailures,
    undeclaredOnBase: ledger.undeclaredOnBase,
    ...(options.pixels ? { pixels } : {}),
  };
}

function recordChangedSurface(surfaces: SurfaceDiff[], surface: string, findings: Finding[]): void {
  if (findings.length) surfaces.push({ surface, findings, classification: 'changed', isNew: false });
}

/** A surface captured on one side only has no baseline to diff against: NEW/REMOVED, never a change tally. */
function oneSidedSurface(
  surface: string,
  missing: 'before' | 'after',
  baselineFailures: SurfaceCaptureFailure[],
): { diff: SurfaceDiff; comparability: SurfaceComparability } {
  const classification: SurfaceClassification =
    missing === 'after'
      ? 'removed'
      : surfaceMissingMatchesBaselineFailure(surface, baselineFailures)
        ? 'baseline-repair-debt'
        : 'genuinely-new';
  return {
    diff: { surface, missing, findings: [], classification, isNew: classification === 'genuinely-new' },
    comparability: { surface, status: 'not-required', required: false, reason: `missing-${missing}` },
  };
}

type StyleMapWithStateEvidence = StyleMap & {
  /** Explicit false when captureStates was disabled (additive map field owned by capture). */
  statesCaptured?: boolean;
};

function optionalFormStateLayerOmission(map: StyleMap, stateName: string): boolean {
  const reason = map.stateLayerOmissions?.[stateName];
  return (
    FORM_STATE_LAYER_NAMES.some((formState) => formState === stateName) &&
    // A legacy map never promised form evidence; current maps need an explicit optional reason.
    (map.stateLayers === undefined || reason === 'form-scan-work' || reason === 'shared-baseline-unavailable')
  );
}

function forcedStateEvidenceIncomplete(map: StyleMap, counterpart: StyleMap): boolean {
  const stateLayers = map.stateLayers;

  return (
    map.statesSkipped === true ||
    (map as StyleMapWithStateEvidence).statesCaptured === false ||
    (stateLayers !== undefined &&
      STATE_LAYER_NAMES.some(
        (state) =>
          !stateLayers.includes(state) &&
          !(
            optionalFormStateLayerOmission(map, state) &&
            optionalFormStateLayerOmission(counterpart, state) &&
            !capturedStateLayers(counterpart).includes(state)
          ),
      ))
  );
}

type UncomparedTally = {
  volatile: number;
  statesUncertified: number;
  visualChannels?: ChannelEvidence & { limits: (ChannelLimit & { surface: string })[] };
  headOnlyVolatile: HeadOnlyVolatile[];
  baseOnlyVolatile: BaseOnlyVolatile[];
  documentRootVolatile: DocumentRootVolatile[];
};

/** Page styles cannot change shared defaults captured in a stylesheet-free iframe; tags are recorded lazily. */
function diffUaDefaults(before: StyleMap, after: StyleMap): PropChange[] {
  const changes: PropChange[] = [];

  for (const tag of Object.keys(before.defaults).sort()) {
    const base = before.defaults[tag];
    const head = after.defaults[tag];

    if (!base || !head) continue;

    for (const prop of Object.keys(base).sort()) {
      if (Object.hasOwn(head, prop) && base[prop] !== head[prop]) {
        changes.push({ prop: `${tag}.${prop}`, before: base[prop]!, after: head[prop]! });
      }
    }
  }

  return changes;
}

/** Diff one paired surface, tallying what was NOT compared (volatile subtrees, one-sided ones named; an incomplete forced-state layer on EITHER side). */
function diffSurfacePair(
  surface: string,
  fileA: string,
  fileB: string,
  uncompared: UncomparedTally,
  options: DiffStyleOptions,
): { findings: Finding[]; comparability: SurfaceComparability; hostUaDrift: PropChange[] } {
  const mapA = loadSharedStyleMap(fileA);
  const mapB = loadSharedStyleMap(fileB);
  const uncomparedLayers = uncomparedStateLayers(mapA, mapB);
  uncompared.volatile += volatilePaths(mapA, mapB).length;

  if (forcedStateEvidenceIncomplete(mapA, mapB) || forcedStateEvidenceIncomplete(mapB, mapA) || uncomparedLayers.length)
    uncompared.statesUncertified++;
  // Certification excludes structure, so a moved element must be paired back onto
  // its head path first or a real restyle on it vanishes with the advisory remove+add.
  const comparableBase = options.includeStructure === false ? correspondBeforeMap(mapA, mapB) : mapA;
  // Against the corresponded base, so a base live region matches the head path it moved to.
  for (const p of headOnlyVolatilePaths(comparableBase, mapB)) uncompared.headOnlyVolatile.push({ surface, path: p });
  for (const p of baseOnlyVolatilePaths(comparableBase, mapB)) uncompared.baseOnlyVolatile.push({ surface, path: p });
  for (const p of (mapB.volatile ?? []).filter((v) => v === 'html' || v === 'body').sort())
    uncompared.documentRootVolatile.push({ surface, path: p });
  const channelEvidence: ChannelEvidence = { compared: 0, notCompared: 0, limits: [] };
  const findings = diffStyleMapsWithStateLayers(comparableBase, mapB, options, uncomparedLayers, channelEvidence);
  if (mapA.visualChannels || mapB.visualChannels || channelEvidence.compared || channelEvidence.notCompared) {
    const total = (uncompared.visualChannels ??= { compared: 0, notCompared: 0, limits: [] });
    total.compared += channelEvidence.compared;
    total.notCompared += channelEvidence.notCompared;
    for (const limit of channelEvidence.limits) total.limits.push({ ...limit, surface });
  }
  return {
    findings,
    comparability: compareProductState(surface, mapA, mapB),
    hostUaDrift: diffUaDefaults(mapA, mapB),
  };
}

/** `[id, revision]` of a valid product-state identity, else null. */
function productStateKey(value: unknown): string | null {
  try {
    const identity = validateProductStateIdentity(value);
    return identity ? JSON.stringify([identity.id, identity.revision]) : null;
  } catch {
    return null;
  }
}

function compareProductState(surface: string, before: StyleMap, after: StyleMap): SurfaceComparability {
  const raw = [before.metadata?.productState, after.metadata?.productState];
  const required = raw.some((v) => v !== undefined);
  const keys = raw.map(productStateKey);
  if (raw.some((v) => !v)) return { surface, status: 'unproven', required, reason: 'state-identity-missing' };
  if (keys.some((key) => key === null)) {
    return { surface, status: 'unproven', required: true, reason: 'state-identity-invalid' };
  }
  if (keys[0] !== keys[1])
    return { surface, status: 'incomparable', required: true, reason: 'explicit-state-mismatch' };
  return { surface, status: 'comparable', required: true, reason: 'explicit-state-match' };
}

function contentChange(p: string, elementA?: Element, elementB?: Element): ContentChange | undefined {
  if (!elementA || !elementB) {
    return { kind: 'structure', path: p, cls: (elementA ?? elementB)!.cls, change: elementA ? 'removed' : 'added' };
  }
  if (elementA.tag !== elementB.tag) {
    const detail = `<${elementA.tag}> → <${elementB.tag}>`;
    return { kind: 'structure', path: p, cls: elementA.cls, change: 'retagged', detail };
  }
  const before = elementA.text ?? '';
  const after = elementB.text ?? '';
  return before === after ? undefined : { kind: 'text', path: p, cls: elementA.cls, before, after };
}

/**
 * Diff the OPT-IN content layer: elements present on BOTH sides whose own
 * rendered text changed (plus add/remove/retag as structure). Content never
 * enters certification or its counts; a no-op unless capture ran with
 * `captureText: true`. Volatile regions are skipped, same as the style diff.
 */
export function diffContentMaps(a: StyleMap, b: StyleMap): ContentChange[] {
  const base = correspondContentShiftedPaths(a, b);
  const volatile = volatilePaths(base, b);
  const out: ContentChange[] = [];
  for (const p of sortedUnionKeys(base.elements, b.elements)) {
    if (isUnder(p, volatile)) continue;
    const change = contentChange(p, base.elements[p], b.elements[p]);
    if (change) out.push(change);
  }
  return out;
}

/** Per-surface content diff across two capture dirs (opt-in, non-gating); one-sided surfaces are skipped. */
export function diffContentDirs(
  dirA: string,
  dirB: string,
): { surfaces: { surface: string; changes: ContentChange[] }[]; count: number } {
  const indexA = indexDir(dirA);
  const indexB = indexDir(dirB);
  const surfaces: { surface: string; changes: ContentChange[] }[] = [];
  let count = 0;
  for (const surface of pairedSurfaces(indexA, indexB)) {
    const changes = diffContentMaps(loadSharedStyleMap(indexA[surface]), loadSharedStyleMap(indexB[surface]));
    if (changes.length) {
      surfaces.push({ surface, changes });
      count += changes.length;
    }
  }
  return { surfaces, count };
}

function mapHasCapturedText(map: StyleMap): boolean {
  return Object.values(map.elements).some((entry) => entry.text !== undefined);
}

/** Audit declared live/age/clock text across a before/after pair of capture dirs. */
export function auditLiveTextDirs(dirA: string, dirB: string): LiveTextAudit {
  const indexA = indexDir(dirA);
  const indexB = indexDir(dirB);
  const audits: LiveTextAudit[] = [];
  for (const surface of pairedSurfaces(indexA, indexB)) {
    const before = loadSharedStyleMap(indexA[surface]);
    const after = loadSharedStyleMap(indexB[surface]);
    const declaration = resolveLiveTextDeclaration(after, before);
    const tags: Record<string, string> = {};
    for (const path of new Set([...Object.keys(before.elements), ...Object.keys(after.elements)])) {
      tags[path] = (after.elements[path] ?? before.elements[path])?.tag ?? '';
    }
    const audit = auditLiveTextChanges(surface, diffContentMaps(before, after), declaration, tags);
    if (declaration?.freeze && !mapHasCapturedText(before) && !mapHasCapturedText(after)) {
      audit.violations.push({ surface, path: '(capture)', before: '', after: '' });
    }
    audits.push(audit);
  }
  return mergeLiveTextAudits(audits);
}

/** Human label: structural path plus a truncated class hint. */
export function findingLabel(path: string, cls: string): string {
  if (!cls) return path;
  const classes = cls.split(' ').filter(Boolean);
  return `${path}  (.${classes.slice(0, 3).join('.')}${classes.length > 3 ? '…' : ''})`;
}
