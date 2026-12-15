/**
 * The `styleproof.config.*` shape and its key-by-key validators. A wrongly-typed
 * known key throws {@link StyleProofConfigError}: config the user wrote is never
 * silently dropped. Unknown keys normally warn for version compatibility. Unsupported
 * productState fields and misplaced critical policy paths fail closed.
 */

/** `styleproof-affected` inputs a consumer can pin once instead of per-invocation. */
export type AffectedConfig = {
  /**
   * Capture key → surface entry module path (repo-relative, as in the graph), or the path of a JSON
   * file holding that map, resolved from the config file's folder. Selective remap trusts an inline
   * map only in `styleproof.config.json`: a config that runs code can read other files.
   */
  surfaces?: Record<string, string> | string;
  /** Path to a dependency-cruiser JSON for the source tree. */
  graph?: string;
  /** Default git base ref for changed-file derivation (e.g. "origin/main"). */
  base?: string;
  /**
   * Opt into CI selective remap when a usable base map set is present (default false).
   * Env `STYLEPROOF_SELECTIVE_REMAP` overrides. Fail-closed to full remap on any doubt.
   */
  selectiveRemap?: boolean;
};

/** Pre-map / crawl adoption knobs: app origin, routes, JSON setup steps (env-interpolated — never
 *  secrets), auth-boundary / incomplete-UI exclusion files (key → reason), strict mode, variant
 *  manifest output path, and the crawl budget/viewport. */
export type CrawlConfig = {
  baseUrl?: string;
  routes?: string[];
  setup?: string;
  authBoundaryExclude?: string;
  incompleteUiExclude?: string;
  strict?: boolean;
  out?: string;
  maxActions?: number;
  width?: number;
  height?: number;
};

/** Map store git timeout and prune defaults. */
export type MapStoreConfig = {
  /** Network git timeout in ms. Default 120_000; env `STYLEPROOF_MAP_STORE_GIT_TIMEOUT_MS` overrides. */
  gitTimeoutMs?: number;
  pruneRetentionDays?: number;
  pruneBudgetBytes?: number;
};

/** Ancestor baseline reuse (opt-out, default enabled). `roots` are repo paths, directories
 *  or exact files, relative to the config file; omitted or empty roots make every changed
 *  path capture-relevant. */
export type AncestorBaselineConfig = { enabled?: boolean; roots?: string[] };

/** Report store prune defaults. */
export type ReportStoreConfig = { pruneRetentionDays?: number; pruneBudgetBytes?: number };

/** Expected surface keys via an external manifest. */
export type CoverageConfig = {
  /** Path to a JSON manifest of expected surface keys (resolved from the config directory). */
  manifest?: string;
  /** Fail if any expected surface is uncaptured. Default false. */
  strict?: boolean;
  /** Surfaces to exclude from coverage (key → reason). */
  exclude?: Record<string, string>;
};

/** Product-state comparability knobs. */
export type ProductStateConfig = {
  /** Same as `--require-state-identity`: every unproven pair is non-certifying. */
  requireIdentity?: boolean;
  /** Path to the legacy-pair declare file (`{"<surface>": "<why>"}`). */
  legacyPairs?: string;
  /** Path to the critical-states obligation file (`{"<surface>": {"owner", "reason"}}`). */
  critical?: string;
};

export type ChangeReachLevel = 'warn' | 'gate';

export type StyleProofConfig = {
  /** 'advisory' keeps style findings advisory; boolean values do not change the job conclusion (10.0.0). */
  blocking?: boolean | 'advisory';
  /** Informational: the Action reads its own `require-approval` input, not this field. */
  requireApproval?: boolean;
  /** Unacknowledged inventory removals block unless explicitly false. */
  gateInventoryRemovals?: boolean;
  /** Change Reach level (ADR 0009). 'warn' (default) never changes a verdict; 'gate' holds non-reached J1 changes and J1 evidence gaps. */
  changeReach?: ChangeReachLevel;
  /** Capture spec path (default e2e/styleproof.spec.ts), resolved from the config directory. */
  spec?: string;
  /** Tracked files/dirs whose changes never mark a capture dirty. */
  dirtyAllow?: string[];
  /** Map store branch (default styleproof-maps). */
  cacheBranch?: string;
  /** Git remote for the map store (default origin). */
  remote?: string;
  /** Subdirs with their own surfaces. */
  roots?: string[];
  affected?: AffectedConfig;
  crawl?: CrawlConfig;
  mapStore?: MapStoreConfig;
  ancestorBaseline?: AncestorBaselineConfig;
  reportStore?: ReportStoreConfig;
  /** Suppress the platform mismatch warning. Default true. */
  suppressPlatformWarning?: boolean;
  coverage?: CoverageConfig;
  productState?: ProductStateConfig;
};

export class StyleProofConfigError extends Error {}

export function configError(file: string, message: string): StyleProofConfigError {
  return new StyleProofConfigError(`${file}: ${message}`);
}

function fail(file: string, message: string): never {
  throw configError(file, message);
}

export function plainObject(value: unknown, label: string, file: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) fail(file, `${label} must be a JSON object`);
  return value as Record<string, unknown>;
}

/** Validates one defined value under its dotted key; returns the normalized value or throws. */
type Validator = (value: unknown, key: string, file: string) => unknown;
type Fields = Record<string, Validator>;

const string: Validator = (v, key, file) =>
  typeof v === 'string' && v ? v : fail(file, `"${key}" must be a non-empty string`);
const boolean: Validator = (v, key, file) => (typeof v === 'boolean' ? v : fail(file, `"${key}" must be a boolean`));
const stringArray: Validator = (v, key, file) =>
  Array.isArray(v) && v.every((s) => typeof s === 'string' && s)
    ? v
    : fail(file, `"${key}" must be an array of non-empty strings`);
const positiveNumber: Validator = (v, key, file) =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : fail(file, `"${key}" must be a positive number`);
const blocking: Validator = (v, key, file) =>
  typeof v === 'boolean' || v === 'advisory' ? v : fail(file, `"${key}" must be a boolean or 'advisory'`);

/** `{ "<key>": "<non-empty string>" }` map; `what` names the expected value in the error. */
const stringMap =
  (what: string): Validator =>
  (v, key, file) => {
    const map = plainObject(v, `"${key}"`, file);
    for (const [entry, value] of Object.entries(map)) {
      if (typeof value !== 'string' || !value) fail(file, `"${key}.${entry}" must be ${what}`);
    }
    return map;
  };

function warnUnknownKeys(record: Record<string, unknown>, known: string[], prefix: string, file: string): void {
  const unknown = Object.keys(record).filter((k) => !known.includes(k));
  if (unknown.length === 0) return;
  process.stderr.write(
    `styleproof: ${file}: unknown ${prefix}key(s) ignored: ${unknown.join(', ')} ` +
      `(known: ${known.join(', ')}) — fix the spelling or remove them\n`,
  );
}

/** Validate each declared field; `dense` keeps absent fields as `undefined` keys. */
function parseFields(record: Record<string, unknown>, fields: Fields, prefix: string, file: string, dense: boolean) {
  const out: Record<string, unknown> = {};
  for (const [name, validate] of Object.entries(fields)) {
    const value = record[name];
    if (value !== undefined) out[name] = validate(value, `${prefix}${name}`, file);
    else if (dense) out[name] = undefined;
  }
  return out;
}

const block =
  (fields: Fields, dense = false): Validator =>
  (v, key, file) => {
    const record = plainObject(v, `"${key}"`, file);
    if (key !== 'productState') warnUnknownKeys(record, Object.keys(fields), `"${key}" `, file);
    const parsed = parseFields(record, fields, `${key}.`, file, dense);
    // Ignoring a misspelt policy option can turn a missing required capture into a pass.
    if (key === 'productState') {
      const unknown = Object.keys(record).find((name) => !Object.hasOwn(fields, name));
      if (unknown !== undefined) {
        fail(
          file,
          `Unsupported option ${JSON.stringify(`${key}.${unknown}`)}. Supported options: ${Object.keys(fields).join(', ')}.`,
        );
      }
    }
    return parsed;
  };

const SCHEMA: Fields = {
  blocking,
  requireApproval: boolean,
  gateInventoryRemovals: boolean,
  changeReach: (v, key, file) => (v === 'warn' || v === 'gate' ? v : fail(file, `"${key}" must be 'warn' or 'gate'`)),
  spec: string,
  dirtyAllow: stringArray,
  cacheBranch: string,
  remote: string,
  roots: stringArray,
  affected: block(
    {
      surfaces: (v, key, file) =>
        typeof v === 'string' ? string(v, key, file) : stringMap('an entry module path')(v, key, file),
      graph: string,
      base: string,
      selectiveRemap: boolean,
    },
    true,
  ),
  crawl: block(
    {
      baseUrl: string,
      routes: stringArray,
      setup: string,
      authBoundaryExclude: string,
      incompleteUiExclude: string,
      strict: boolean,
      out: string,
      maxActions: positiveNumber,
      width: positiveNumber,
      height: positiveNumber,
    },
    true,
  ),
  mapStore: block({
    gitTimeoutMs: positiveNumber,
    pruneRetentionDays: positiveNumber,
    pruneBudgetBytes: positiveNumber,
  }),
  ancestorBaseline: block({ enabled: boolean, roots: stringArray }),
  reportStore: block({ pruneRetentionDays: positiveNumber, pruneBudgetBytes: positiveNumber }),
  suppressPlatformWarning: boolean,
  coverage: block({ manifest: string, strict: boolean, exclude: stringMap('a non-empty reason string') }),
  productState: block({ requireIdentity: boolean, legacyPairs: string, critical: string }),
};

function checkMisplacedPolicy(record: Record<string, unknown>, section: string, file: string): void {
  if (section.startsWith('productState.')) {
    fail(
      file,
      `Unsupported dotted key ${JSON.stringify(section)}. Use a nested productState object with critical, legacyPairs or requireIdentity. ` +
        'Example: {"productState":{"critical":"policy.json"}}',
    );
  }
  const value = Object.getOwnPropertyDescriptor(record, section)?.value;
  if (
    ((section === 'critical' || section === 'legacyPairs') && typeof value === 'string') ||
    (section === 'requireIdentity' && typeof value === 'boolean')
  ) {
    const example = section === 'requireIdentity' ? true : 'policy.json';
    fail(
      file,
      `Misplaced root key "${section}". Use productState.${section} as a nested field. ` +
        `Example: ${JSON.stringify({ productState: { [section]: example } })}`,
    );
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  if (typeof Object.getOwnPropertyDescriptor(value, 'critical')?.value === 'string') {
    fail(
      file,
      `Misplaced policy ${JSON.stringify(`${section}.critical`)}. Use productState.critical as a nested field, for example {"productState":{"critical":"policy.json"}}.`,
    );
  }
}

/** Validate a raw config record (from JSON or a module's default export) into a typed config. */
export function parseConfigRecord(record: Record<string, unknown>, file: string): StyleProofConfig {
  // Only inspect direct data properties. Do not run getters in unrelated extensions.
  for (const section of Object.keys(record)) {
    if (Object.hasOwn(SCHEMA, section)) continue;
    checkMisplacedPolicy(record, section, file);
  }
  warnUnknownKeys(record, Object.keys(SCHEMA), '', file);
  return parseFields(record, SCHEMA, '', file, true) as StyleProofConfig;
}
