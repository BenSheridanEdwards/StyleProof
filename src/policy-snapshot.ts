// The project's StyleProof settings, carried beside the maps (#1592). In the two-job layout the
// report job never checks out the repository, so the capture job, which already runs the pull
// request's code, records the settings the report stage reads from a checkout: the resolved
// gate-policy keys of styleproof.config and the raw text of every acknowledgement file. The
// report stage reads the snapshot as data only: one bounded JSON file, parsed against an exact
// shape, never evaluated, required or imported. The acknowledgement files go back to the paths
// the one-job layout reads them from, so the same readers parse the same bytes.
import fs from 'node:fs';
import path from 'node:path';
import { CRITICAL_STATES_LEDGER, DATA_RESIDUE_LEDGER, INVENTORY_LEDGER, LEGACY_PAIRS_LEDGER } from './ack-ledger.js';
import { loadStyleProofConfigWithLocation, resolveStyleProofConfigPath, type StyleProofConfig } from './config.js';
import { parseConfigRecord } from './config/schema.js';
import { hasDuplicateJsonKeys } from './map-store/json.js';
import { REACH_LEDGER } from './reach-ledger.js';
import { readRegularFileNoFollow } from './safe-filesystem.js';

/** The snapshot file inside the policy folder of the maps artifact. */
export const POLICY_SNAPSHOT_FILE = 'styleproof-policy.json';
/** The snapshot holds a few small JSON files; anything larger is refused whole. */
export const MAX_POLICY_SNAPSHOT_BYTES = 1_048_576;
/** The one plain line the comment and the job output carry when the settings could not be used. */
export const POLICY_UNREAD_LINE =
  "_StyleProof could not read this project's StyleProof settings, so this report used the built-in defaults._";

/** Acknowledgement files the report stage reads from the working directory by default. */
export const DEFAULT_POLICY_FILES = [
  INVENTORY_LEDGER,
  DATA_RESIDUE_LEDGER,
  LEGACY_PAIRS_LEDGER,
  CRITICAL_STATES_LEDGER,
  REACH_LEDGER,
].map((ledger) => ledger.file);

/** The gate-policy keys the report stage reads from styleproof.config, and nothing else. */
const POLICY_KEYS = ['blocking', 'gateInventoryRemovals', 'changeReach', 'productState'] as const;
const PRODUCT_STATE_KEYS = ['requireIdentity', 'legacyPairs', 'critical'] as const;
const PATH_KEYS = ['legacyPairs', 'critical'] as const;
const SNAPSHOT_LABEL = 'the StyleProof settings snapshot';
/** Repository-relative, forward slashes, no `.`/`..` segment, a small safe alphabet. */
const RELATIVE_PATH = /^(?!.*(?:^|\/)\.{1,2}(?:\/|$))[A-Za-z0-9._@+-]+(?:\/[A-Za-z0-9._@+-]+)*$/;

export type PolicySnapshot = {
  version: 1;
  /** The resolved gate-policy keys; an absent key means the built-in default, as in a checkout. */
  config: StyleProofConfig;
  /** Repository-relative path → the file's text, exactly as the checkout holds it. */
  files: Record<string, string>;
};

/** The settings cannot be carried or the snapshot is refused; never a crash. */
export class PolicySnapshotError extends Error {}
const refuse = (reason: string): never => {
  throw new PolicySnapshotError(reason);
};

const plainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The policy keys of a loaded config, with path fields made relative to `root`. */
function policyConfig(config: StyleProofConfig, configDir: string, root: string): StyleProofConfig {
  const picked: Record<string, unknown> = {};
  for (const key of POLICY_KEYS) if (config[key] !== undefined) picked[key] = config[key];
  if (!config.productState) return picked as StyleProofConfig;
  const productState: Record<string, unknown> = {};
  for (const key of PRODUCT_STATE_KEYS) {
    const value = config.productState[key];
    if (value === undefined) continue;
    if (typeof value !== 'string') {
      productState[key] = value;
      continue;
    }
    const relative = path.relative(root, resolveStyleProofConfigPath(value, configDir)).split(path.sep).join('/');
    if (!RELATIVE_PATH.test(relative)) refuse(`productState.${key} names a file this snapshot cannot carry`);
    productState[key] = relative;
  }
  picked.productState = productState;
  return picked as StyleProofConfig;
}

/** The files the report stage would read in `root`: the default acknowledgement files and the configured ones. */
function policyFileNames(config: StyleProofConfig): string[] {
  const configured = PATH_KEYS.map((key) => config.productState?.[key]).filter(
    (value): value is string => typeof value === 'string',
  );
  return [...new Set([...DEFAULT_POLICY_FILES, ...configured])];
}

/**
 * Read the settings the report stage would read in `root` (the checkout at the pull request's
 * head, after capture). Loading the config evaluates a `.ts`/`.mjs`/`.js` file: call this only
 * where the pull request's code already runs. Throws when the settings cannot be carried.
 */
export function collectPolicySnapshot(root: string): PolicySnapshot {
  const { config, configDir } = loadStyleProofConfigWithLocation(root);
  const picked = policyConfig(config, configDir, root);
  const files: Record<string, string> = {};
  for (const name of policyFileNames(picked)) {
    const file = path.join(root, ...name.split('/'));
    if (!fs.existsSync(file)) continue;
    if (!fs.statSync(file).isFile()) refuse(`${name} is not a regular file`);
    files[name] = fs.readFileSync(file, 'utf8');
  }
  const snapshot: PolicySnapshot = { version: 1, config: picked, files };
  if (Buffer.byteLength(JSON.stringify(snapshot)) > MAX_POLICY_SNAPSHOT_BYTES)
    refuse(`the settings are larger than ${MAX_POLICY_SNAPSHOT_BYTES} bytes`);
  return snapshot;
}

/** Write `snapshot` as the only file in `outDir`. */
export function writePolicySnapshot(outDir: string, snapshot: PolicySnapshot): string {
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, POLICY_SNAPSHOT_FILE);
  fs.writeFileSync(file, `${JSON.stringify(snapshot)}\n`);
  return file;
}

function exactKeys(value: Record<string, unknown>, allowed: readonly string[], where: string): void {
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknown.length) refuse(`${where} has unknown key ${JSON.stringify(unknown[0])}`);
}

/** Validate an untrusted settings record: only the policy keys, each of the documented type. */
export function parsePolicyConfig(value: unknown): StyleProofConfig {
  if (!plainObject(value)) return refuse('config is not an object');
  exactKeys(value, POLICY_KEYS, 'config');
  if (value.productState !== undefined) {
    if (!plainObject(value.productState)) refuse('config.productState is not an object');
    exactKeys(value.productState as Record<string, unknown>, PRODUCT_STATE_KEYS, 'config.productState');
    for (const key of PATH_KEYS) {
      const relative = (value.productState as Record<string, unknown>)[key];
      if (relative !== undefined && (typeof relative !== 'string' || !RELATIVE_PATH.test(relative)))
        refuse(`config.productState.${key} is not a safe repository-relative path`);
    }
  }
  let parsed: StyleProofConfig;
  try {
    parsed = parseConfigRecord(value, SNAPSHOT_LABEL);
  } catch (error) {
    return refuse((error as Error).message);
  }
  // The validator names every schema key; an absent one must stay absent, as in a checkout.
  const present = (record: object) => Object.fromEntries(Object.entries(record).filter(([, v]) => v !== undefined));
  const config = present(parsed) as StyleProofConfig;
  if (config.productState) config.productState = present(config.productState);
  return config;
}

/** Parse snapshot text: one JSON object of exactly `{ version: 1, config, files }`, no duplicate keys. */
export function parsePolicySnapshot(source: string): PolicySnapshot {
  if (Buffer.byteLength(source) > MAX_POLICY_SNAPSHOT_BYTES) refuse('the snapshot is too large');
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    return refuse('the snapshot is not valid JSON');
  }
  if (hasDuplicateJsonKeys(source)) refuse('the snapshot repeats a key');
  if (!plainObject(parsed)) return refuse('the snapshot is not an object');
  exactKeys(parsed, ['version', 'config', 'files'], 'the snapshot');
  if (parsed.version !== 1) refuse('the snapshot version is not 1');
  const config = parsePolicyConfig(parsed.config);
  if (!plainObject(parsed.files)) return refuse('files is not an object');
  const allowed = new Set(policyFileNames(config));
  const files: Record<string, string> = {};
  for (const [name, text] of Object.entries(parsed.files)) {
    if (!allowed.has(name)) refuse(`files names ${JSON.stringify(name)}, which is not a StyleProof settings file`);
    if (typeof text !== 'string') refuse(`files.${name} is not text`);
    files[name] = text as string;
  }
  return { version: 1, config, files };
}

/** Read the policy folder from the maps artifact: the snapshot file and nothing else, no links. */
export function readPolicySnapshot(dir: string): PolicySnapshot {
  let entries: fs.Dirent[];
  try {
    if (fs.lstatSync(dir).isSymbolicLink()) refuse('the policy folder is a link');
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    if (error instanceof PolicySnapshotError) throw error;
    return refuse('the policy folder is missing');
  }
  const extra = entries.find((entry) => entry.name !== POLICY_SNAPSHOT_FILE);
  if (extra) refuse(`the policy folder holds ${JSON.stringify(extra.name)}`);
  let bytes: Buffer;
  try {
    bytes = readRegularFileNoFollow(path.join(dir, POLICY_SNAPSHOT_FILE), MAX_POLICY_SNAPSHOT_BYTES);
  } catch (error) {
    return refuse(`the snapshot file cannot be read: ${(error as Error).message}`);
  }
  return parsePolicySnapshot(bytes.toString('utf8'));
}

export type AppliedPolicy = { applied: true; config: StyleProofConfig } | { applied: false; reason: string };

/**
 * Put the snapshot's files back into `workspace` at the paths a checkout holds them, and return
 * the settings. A missing, malformed or refused snapshot writes nothing and returns the reason:
 * the caller uses the built-in defaults and says so. A file already in `workspace` throws: the
 * input is for a report job without a checkout, and a checkout's file would be read instead.
 */
export function applyPolicySnapshot(dir: string, workspace: string): AppliedPolicy {
  let snapshot: PolicySnapshot;
  try {
    snapshot = readPolicySnapshot(dir);
  } catch (error) {
    if (error instanceof PolicySnapshotError) return { applied: false, reason: error.message };
    throw error;
  }
  for (const name of new Set([...Object.keys(snapshot.files), ...policyFileNames(snapshot.config)])) {
    const parts = name.split('/');
    // Any existing entry on the way, a link included, would be read or followed instead.
    const entry = (count: number) =>
      fs.lstatSync(path.join(workspace, ...parts.slice(0, count)), { throwIfNoEntry: false });
    const taken =
      entry(parts.length) !== undefined || parts.slice(1).some((_, index) => entry(index + 1)?.isSymbolicLink());
    if (taken)
      throw new Error(
        `StyleProof: ${name} is already in the workspace; policy-dir is for a report job that does not check out the repository`,
      );
  }
  for (const [name, text] of Object.entries(snapshot.files)) {
    const target = path.join(workspace, ...name.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text, { flag: 'wx' });
  }
  return { applied: true, config: snapshot.config };
}

/** Read the settings file the Action writes for the diff and report commands; refuses anything else. */
export function readPolicyConfigFile(file: string): StyleProofConfig {
  const source = readRegularFileNoFollow(file, MAX_POLICY_SNAPSHOT_BYTES).toString('utf8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    return refuse(`${file} is not valid JSON`);
  }
  if (hasDuplicateJsonKeys(source)) refuse(`${file} repeats a key`);
  return parsePolicyConfig(parsed);
}
