/**
 * CI selective remap (opt-in, fail-closed). Turns an affected-surfaces verdict into
 * a capture plan: re-capture the scoped set and reuse base maps for the rest, or
 * fall back to a full remap whenever anything is missing, invalid, or unbounded.
 *
 * Soft-pass HOLD: this never soft-greens. A full-remap fallback still captures;
 * compare stays fail-closed on real diffs. Default (opt-in off) is full remap.
 * Soft-pass HOLD confirmed for CI wiring.
 */
import fs from 'node:fs';
import path from 'node:path';
import { captureKeyFromMapFile, loadStyleMap } from './capture/map-io.js';
import { STATE_LAYER_NAMES } from './capture/forced-states.js';
import {
  affectedSurfaces,
  changedPathsFromNameStatus,
  unboundedStyleChange,
  describeUnboundedStyleChange,
  type AffectedSurfaces,
} from './affected-surfaces.js';
import {
  type CruiseModules,
  graphOf,
  loadAffectedInputs,
  loadAffectedSurfaces,
  nameStatusOf,
  nextPageExtensions,
  openedPath,
  osRealpath,
  parseRawDiff,
  placeRoot,
  remapDistrust,
  rootRelative,
  runGit,
  settingsFilesInEffect,
} from './remap-trust.js';
import { isMapFile } from './map-store.js';
import type { AffectedConfig } from './config/schema.js';
import type { ColdReason } from './map-hit-observability.js';

export type SelectiveRemapMode = 'full' | 'selective';

/** Reserved selective full-path cold_reason tokens (#775 observe-only). */
export type SelectiveColdReason = Extract<ColdReason, 'opt_in_selective_off' | 'selective_all'>;

export type SelectiveRemapPlan = {
  mode: SelectiveRemapMode;
  /** Whether the consumer opted in (env and/or config). */
  optIn: boolean;
  /** Surface keys to re-capture. On `full`, equals `allSurfaces` (every declared key). */
  recapture: string[];
  /** Surface keys reused from base. Empty on `full`. */
  reuse: string[];
  /** Why `mode` is `full` (or empty when selective). Always set when falling closed. */
  reason: string;
  /**
   * Observe-only greppable cold_reason for selective full / opt-in-off paths (#775).
   * Soft-pass HOLD: never invent Soft-pass clearance. Only the two reserved tokens.
   */
  coldReason?: SelectiveColdReason;
};

export type DecideSelectiveRemapInput = {
  optIn: boolean;
  /** True when a usable base map directory is present for this CI run. */
  basePresent: boolean;
  /** Declared surface keys (typically `affected.surfaces` keys), sorted for stable logs. */
  allSurfaces: readonly string[];
  /**
   * Engine verdict, or `null` when the verdict could not be computed (missing/invalid
   * graph, surfaces map, changed files, etc.). `null` fails closed to full remap.
   */
  verdict: AffectedSurfaces | null;
  /** Optional explanation when `verdict` is `'all'` or `null`. */
  verdictReason?: string;
  /**
   * Surface keys present in the base map dir (filename stem before `@`). When provided
   * on a scoped verdict, any reuse key absent from base fails closed to full remap.
   */
  baseSurfaceKeys?: ReadonlySet<string> | null;
  /**
   * Authoring surface keys of the base captures (`authoringSurfaceKeysInMapDir`). When given,
   * every one must be an exact `affected.surfaces` key, so `about-team` is never read as a
   * variant of `about`.
   */
  baseAuthoringKeys?: ReadonlySet<string> | null;
};

/** Env truthy values for STYLEPROOF_SELECTIVE_REMAP. */
const OPT_IN_TRUE = new Set(['1', 'true', 'yes', 'on']);
const OPT_IN_FALSE = new Set(['0', 'false', 'no', 'off']);

/**
 * Opt-in gate: env `STYLEPROOF_SELECTIVE_REMAP` beats config `affected.selectiveRemap`.
 * Default is OFF — CI captures every surface (today's behaviour).
 */
export function resolveSelectiveRemapOptIn(
  env: NodeJS.ProcessEnv | Record<string, string | undefined>,
  affectedConfig: { selectiveRemap?: boolean } | undefined,
): boolean {
  const raw = env.STYLEPROOF_SELECTIVE_REMAP;
  if (raw != null && String(raw).trim() !== '') {
    const v = String(raw).trim().toLowerCase();
    if (OPT_IN_TRUE.has(v)) return true;
    if (OPT_IN_FALSE.has(v)) return false;
    // Malformed env: fail closed to OFF (never invent selective under-capture).
    return false;
  }
  return affectedConfig?.selectiveRemap === true;
}

/**
 * Classify observe-only selective cold_reason (#775). Soft-pass HOLD: only the two
 * reserved tokens; selective ON and other full reasons stay free-text-only.
 */
export function classifySelectiveColdReason(plan: {
  mode: SelectiveRemapMode;
  optIn: boolean;
  reason: string;
  coldReason?: SelectiveColdReason;
}): SelectiveColdReason | undefined {
  if (plan.mode !== 'full') return undefined;
  if (plan.coldReason) return plan.coldReason;
  if (!plan.optIn) return 'opt_in_selective_off';
  return undefined;
}

/** Pure decision: opt-in + base + verdict → capture plan. Wrong only in the safe direction. */
export function decideSelectiveRemap(input: DecideSelectiveRemapInput): SelectiveRemapPlan {
  const all = [...input.allSurfaces].sort();
  const full = (reason: string, coldReason?: SelectiveColdReason): SelectiveRemapPlan => ({
    mode: 'full',
    optIn: input.optIn,
    recapture: all,
    reuse: [],
    reason,
    ...(coldReason ? { coldReason } : {}),
  });

  if (!input.optIn) return full('opt-in off', 'opt_in_selective_off');
  if (all.length === 0) return full('affected surfaces map empty or missing');
  if (!input.basePresent) return full('base missing or unusable');
  if (input.verdict == null) {
    return full(input.verdictReason?.trim() || 'affected verdict unavailable');
  }
  if (input.verdict === 'all') {
    return full(input.verdictReason?.trim() || 'unbounded affected verdict', 'selective_all');
  }

  const affected = input.verdict;
  const recapture = [...affected].filter((k) => all.includes(k)).sort();
  const reuse = all.filter((k) => !affected.has(k));

  if (input.baseSurfaceKeys) {
    const missing = reuse.filter((k) => !input.baseSurfaceKeys!.has(k));
    if (missing.length > 0) {
      return full(`base missing maps for reuse surface(s): ${missing.join(', ')}`);
    }
    // A base surface the verdict never analysed would be skipped by the runner and copied
    // from base as the head map, unchecked: recapture everything instead.
    const known = new Set(all);
    const unanalysed = (
      input.baseAuthoringKeys
        ? [...input.baseAuthoringKeys].filter((k) => !known.has(k))
        : [...input.baseSurfaceKeys].filter((k) => !surfaceMatchesOnlySet(k, known))
    ).sort();
    if (unanalysed.length > 0) {
      return {
        ...full(`base surface(s) outside affected.surfaces: ${unanalysed.join(', ')}`),
        recapture: [...all, ...unanalysed].sort(),
      };
    }
  }

  return { mode: 'selective', optIn: true, recapture, reuse, reason: '' };
}

/** CI-log lines: selective ON/OFF, recapture/reuse counts, reason when full. */
export function formatSelectiveRemapPlan(plan: SelectiveRemapPlan): string {
  if (plan.mode === 'selective') {
    return [
      `selective remap: ON → re-capture ${plan.recapture.length}, reuse ${plan.reuse.length} from base`,
      ...plan.recapture.map((k) => `  ↻ ${k} (re-capture)`),
      ...plan.reuse.map((k) => `  ✓ ${k} (reuse base map)`),
    ].join('\n');
  }
  const why = plan.reason ? ` — ${plan.reason}` : '';
  const lines = [
    `selective remap: OFF → re-capture all ${plan.recapture.length} surface(s)${why}`,
    ...plan.recapture.map((k) => `  ↻ ${k} (re-capture)`),
  ];
  // Observe-only greppable cold_reason (#775). Soft-pass HOLD — not Soft-pass clearance.
  const cold = classifySelectiveColdReason(plan);
  if (cold) {
    lines.push(`styleproof: selective-remap cold_reason=${cold}`);
  }
  return lines.join('\n');
}

const CAPTURE_ARTIFACT_PATTERN = new RegExp(
  `^(.*)@\\d+\\.(?:json(?:\\.gz)?|png|(?:${STATE_LAYER_NAMES.map((stateName) => stateName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\.png)$`,
);

/** Surface key from a capture artifact name (`home@1280.json.gz` → `home`). */
export function surfaceKeyFromArtifactName(name: string): string | null {
  const m = CAPTURE_ARTIFACT_PATTERN.exec(name);
  return m ? m[1] : null;
}

/** True when `key` is in `only` or is a variant of a key in `only` (`dashboard-loading`). */
export function surfaceMatchesOnlySet(key: string, only: ReadonlySet<string>): boolean {
  if (only.has(key)) return true;
  for (const root of only) {
    if (root && key.startsWith(`${root}-`)) return true;
  }
  return false;
}

/**
 * Parse `STYLEPROOF_ONLY_SURFACES`. `undefined` → `null` (capture all, today's default).
 * Any other value (including `''`) → a Set (possibly empty = capture no surface tests;
 * coverage ledger + browser-build tests still run under the capture describe).
 */
export function parseOnlySurfacesEnv(envValue: string | undefined): Set<string> | null {
  if (envValue === undefined) return null;
  return new Set(
    String(envValue)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );
}

/**
 * Copy base capture artifacts for `reuseKeys` into `toDir`. Only owned capture
 * artifacts whose surface key matches a reuse key (or its variants) are copied.
 */
export function copyReuseSurfaceArtifacts(options: { fromDir: string; toDir: string; reuseKeys: readonly string[] }): {
  copied: number;
} {
  const reuse = new Set(options.reuseKeys);
  if (reuse.size === 0 || !fs.existsSync(options.fromDir)) return { copied: 0 };
  fs.mkdirSync(options.toDir, { recursive: true });
  let copied = 0;
  for (const name of fs.readdirSync(options.fromDir)) {
    // Only @width capture artifacts (maps/screenshots), matched by name: no map is parsed.
    // The map-io import above does load map-store, but neither imports this module, so no cycle.
    const key = surfaceKeyFromArtifactName(name);
    if (!key || !surfaceMatchesOnlySet(key, reuse)) continue;
    fs.copyFileSync(path.join(options.fromDir, name), path.join(options.toDir, name));
    copied += 1;
  }
  return { copied };
}

/** Surface keys that have at least one map/`@width` artifact in `dir`. */
export function surfaceKeysInMapDir(dir: string): Set<string> {
  const keys = new Set<string>();
  if (!fs.existsSync(dir)) return keys;
  for (const name of fs.readdirSync(dir)) {
    const key = surfaceKeyFromArtifactName(name);
    if (key) keys.add(key);
  }
  return keys;
}

/**
 * Authoring surface key of every capture in `dir`: its `metadata.surfaceKey` (a variant records
 * its parent's key), else the capture's own surface key, which fails safe to a full remap.
 */
export function authoringSurfaceKeysInMapDir(dir: string): Set<string> {
  const keys = new Set<string>();
  if (!fs.existsSync(dir)) return keys;
  // One map at a time, dropped after its key is read: holding every parsed base map makes each
  // further read's GC walk them all, which turns a 300-map base into minutes.
  for (const file of fs.readdirSync(dir).filter(isMapFile)) {
    const surfaceKey = loadStyleMap(path.join(dir, file)).metadata?.surfaceKey;
    keys.add(surfaceKey ?? captureKeyFromMapFile(file).replace(/@\d+$/, ''));
  }
  return keys;
}

/** Base authoring keys for a scoped verdict; `null` otherwise, since only a scoped plan reads them. */
export function scopedBaseAuthoringKeys(verdict: AffectedSurfaces | null, dir: string): Set<string> | null {
  return verdict instanceof Set ? authoringSurfaceKeysInMapDir(dir) : null;
}

/** Env vars styleproof-map honors for a selective head capture. Empty when mode is full. */
export function selectiveCaptureEnv(plan: SelectiveRemapPlan, baseMapsDir: string): Record<string, string> {
  if (plan.mode !== 'selective') return {};
  return {
    STYLEPROOF_ONLY_SURFACES: plan.recapture.join(','),
    STYLEPROOF_REUSE_FROM: baseMapsDir,
  };
}

/**
 * The head capture's environment: the caller's, minus any capture filter it set, plus the plan's.
 * A full plan must not inherit `STYLEPROOF_ONLY_SURFACES` or `STYLEPROOF_REUSE_FROM`, or the
 * capture would skip surfaces the plan re-captures and reuse their stale base maps.
 */
export function headCaptureEnv(
  inherited: Record<string, string | undefined>,
  plan: SelectiveRemapPlan,
  baseMapsDir: string,
): Record<string, string | undefined> {
  return Object.assign(withoutCaptureFilters(inherited), selectiveCaptureEnv(plan, baseMapsDir));
}

const CAPTURE_FILTERS = new Set(['STYLEPROOF_ONLY_SURFACES', 'STYLEPROOF_REUSE_FROM']);

/**
 * The caller's environment without `STYLEPROOF_ONLY_SURFACES` or `STYLEPROOF_REUSE_FROM` in any
 * letter case (Windows reads environment names case-insensitively). Every CI capture starts from
 * this, so only the selective plan can narrow a capture or seed it from stored maps.
 */
export function withoutCaptureFilters(
  inherited: Record<string, string | undefined>,
): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(inherited).filter(([key]) => !CAPTURE_FILTERS.has(key.toUpperCase())));
}

export type AffectedVerdictAttempt = {
  surfaces: Record<string, string>;
  verdict: AffectedSurfaces | null;
  reason: string;
};

/**
 * Load `affected.*` inputs and run the engine. Any missing/invalid input yields
 * `verdict: null` with a loud reason — callers fail closed to full remap.
 */
export function tryComputeAffectedVerdict(options: {
  root: string;
  baseSha: string;
  headSha: string;
  affected: AffectedConfig | undefined;
  configDir: string;
  /**
   * The config file's name in `configDir`, or undefined when no config file exists. Selective remap
   * takes no input from a config that runs code; `styleproof.affected.json` beside it overrides it.
   */
  configFile: string | undefined;
}): AffectedVerdictAttempt {
  const inputs = loadAffectedInputs(options.affected, options.configDir, options.configFile);
  if ('error' in inputs) return { surfaces: {}, verdict: null, reason: inputs.error };
  const { affected } = inputs;
  const loaded = loadAffectedSurfaces(inputs);
  if ('error' in loaded) return { surfaces: {}, verdict: null, reason: loaded.error };
  const { surfaces, source } = loaded;
  if (Object.keys(surfaces).length === 0) {
    return { surfaces, verdict: null, reason: 'affected.surfaces missing or empty' };
  }
  if (!affected.graph) {
    return { surfaces, verdict: null, reason: 'affected.graph missing' };
  }
  const graphPath = openedPath(affected.graph, options.configDir);
  let cruise: { modules?: CruiseModules };
  try {
    cruise = JSON.parse(fs.readFileSync(graphPath, 'utf8')) as typeof cruise;
  } catch (error) {
    return {
      surfaces,
      verdict: null,
      reason: `affected.graph unreadable (${affected.graph}): ${(error as Error).message}`,
    };
  }
  if (!Array.isArray(cruise?.modules)) {
    return { surfaces, verdict: null, reason: `affected.graph has no modules[] (${affected.graph})` };
  }
  const { graph, files, graphNames, unresolved } = graphOf(cruise.modules);

  // The physical root: Git places changed paths against it, and pages are read from it.
  const root = osRealpath(options.root) ?? path.resolve(options.root);
  const placement = placeRoot(root);
  if ('reason' in placement) return { surfaces, verdict: 'all', reason: placement.reason };
  const { top, prefix } = placement;
  // Submodule settings such as `ignore = dirty` must not hide a change inside a submodule.
  const diff = runGit(
    ['diff', '--no-relative', '--ignore-submodules=none', '--raw', '-z', options.baseSha, options.headSha],
    top,
  );
  if (diff.status !== 0) {
    return {
      surfaces,
      verdict: null,
      reason: `git diff ${options.baseSha.slice(0, 12)} ${options.headSha.slice(0, 12)} failed`,
    };
  }
  const records = parseRawDiff(diff.stdout);
  // Read as text, never run: a Next config that sets pageExtensions another way gives `all` below.
  const next = nextPageExtensions(root);
  const pageExtensions = next.extensions;
  const changedFiles = changedPathsFromNameStatus(nameStatusOf(records), pageExtensions).map((f) =>
    rootRelative(prefix, f),
  );
  // A scoped verdict needs every input inside the root, read under its own name, and declared in
  // plain data; otherwise every surface is re-captured and the reason says why.
  // Every plain-data file an input in effect comes from, the selective switch included.
  const settingsFiles = settingsFilesInEffect(inputs, ['surfaces', 'graph', 'selectiveRemap']);
  const distrust =
    remapDistrust({
      root,
      top,
      prefix,
      records,
      graphNames,
      unresolved,
      surfaces: source,
      fromCode: inputs.fromCode && { ...inputs.fromCode, keys: inputs.fromCode.keys.filter((k) => k !== 'base') },
      settingsFiles,
    }) ?? next.reason;
  if (distrust) return { surfaces, verdict: 'all', reason: distrust };
  const readFile = (p: string) => fs.readFileSync(path.resolve(root, p), 'utf8');
  try {
    const verdict = affectedSurfaces({ changedFiles, surfaces, graph, files, readFile, pageExtensions });
    const culprit = verdict === 'all' ? unboundedStyleChange(changedFiles, readFile) : undefined;
    const reason = culprit ? describeUnboundedStyleChange(culprit) : '';
    return { surfaces, verdict, reason };
  } catch (error) {
    return { surfaces, verdict: null, reason: `affectedSurfaces failed: ${(error as Error).message}` };
  }
}
