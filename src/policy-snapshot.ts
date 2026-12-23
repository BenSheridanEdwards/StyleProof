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
/** What the Action itself writes at the top of the report job's workspace, after the settings files. */
const ACTION_OUTPUTS = ['styleproof-diff.json', 'styleproof-diff.txt', 'styleproof-report'];
const SNAPSHOT_LABEL = 'the StyleProof settings snapshot';

/**
 * Why `name` cannot be a settings file the snapshot carries into the report job's workspace, or
 * null when it can. Any in-repository relative path is carried (spaces, parentheses and non-ASCII
 * letters included); refused are paths that leave the repository or are not plain, and names the
 * report job's tools or git would read for something other than settings: a StyleProof config
 * file, anything inside a dot-file or dot-folder (`.git`, `.npmrc`, `.github`), and anything
 * inside `node_modules`, the Action's own output names, and a segment ending in a dot or a space,
 * which Windows reads as the name without it (`node_modules.`). Names are compared without case, as a case-insensitive disk would.
 */
export function uncarriablePathReason(name: string): string | null {
  if (name === '') return 'it is empty';
  if ([...name].some((char) => char.charCodeAt(0) < 0x20 || char === '\u007f')) return 'it holds a control character';
  if (name.includes('\\')) return 'it holds a backslash';
  if (name.startsWith('/') || /^[A-Za-z]:/.test(name)) return 'it is absolute';
  const segments = name.split('/');
  if (segments.includes('')) return 'it has an empty path segment';
  if (segments.includes('..')) return 'it leaves the repository';
  if (segments.some((segment) => /[. ]$/.test(segment))) return 'a path segment ends in a dot or a space';
  if (segments.some((segment) => segment.startsWith('.'))) return 'it is or is inside a dot-file or dot-folder';
  if (segments.some((segment) => segment.toLowerCase() === 'node_modules')) return 'it is inside node_modules';
  if (segments.some((segment) => segment.toLowerCase().startsWith('styleproof.config.')))
    return 'it is a StyleProof config file name';
  if (ACTION_OUTPUTS.includes(segments[0].toLowerCase())) return 'the StyleProof Action writes its own output there';
  return null;
}

/** Refuse a set of file names that cannot all be written: an unsafe name, or two that collide. */
function checkWritableNames(names: readonly string[]): void {
  for (const name of names) {
    const reason = uncarriablePathReason(name);
    if (reason) refuse(`${JSON.stringify(name)} cannot be written: ${reason}`);
  }
  // A file and a path beneath it, or two names one disk would hold as one, cannot both be written.
  const folded = names.map((name) => name.toLowerCase());
  for (const [index, name] of folded.entries()) {
    const clash = folded.findIndex((other, at) => at !== index && (other === name || other.startsWith(`${name}/`)));
    if (clash !== -1)
      refuse(`${JSON.stringify(names[index])} and ${JSON.stringify(names[clash])} cannot both be written`);
  }
}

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
    const reason = uncarriablePathReason(relative);
    if (reason)
      refuse(
        `productState.${key} names ${JSON.stringify(value)}, which the settings snapshot cannot carry to the report job: ${reason}`,
      );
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
  const names = policyFileNames(picked);
  checkWritableNames(names);
  const criticalFile = picked.productState?.critical ?? CRITICAL_STATES_LEDGER.file;
  for (const name of names) {
    const file = path.join(root, name);
    if (!fs.existsSync(file)) {
      // Skipping a dangling link would tell the report job that no critical states were declared.
      if (name === criticalFile && fs.lstatSync(file, { throwIfNoEntry: false }))
        refuse(`${name} links to a missing file. Restore its target, or delete the link to declare no critical states`);
      continue;
    }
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

/** Refuse a `productState` path setting that is not text or not a path the snapshot carries. */
function checkProductStatePaths(productState: Record<string, unknown>): void {
  for (const key of PATH_KEYS) {
    const relative = productState[key];
    if (relative === undefined) continue;
    const reason = typeof relative === 'string' ? uncarriablePathReason(relative) : 'it is not text';
    if (reason) refuse(`config.productState.${key} is not a path the snapshot carries: ${reason}`);
  }
}

/** Validate an untrusted settings record: only the policy keys, each of the documented type. */
export function parsePolicyConfig(value: unknown): StyleProofConfig {
  if (!plainObject(value)) return refuse('config is not an object');
  exactKeys(value, POLICY_KEYS, 'config');
  if (value.productState !== undefined) {
    if (!plainObject(value.productState)) refuse('config.productState is not an object');
    exactKeys(value.productState as Record<string, unknown>, PRODUCT_STATE_KEYS, 'config.productState');
    checkProductStatePaths(value.productState as Record<string, unknown>);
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
  checkWritableNames([...allowed]);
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
  let names: string[];
  try {
    snapshot = readPolicySnapshot(dir);
    // Every name is checked, collisions included, before the first file is written.
    names = [...new Set([...Object.keys(snapshot.files), ...policyFileNames(snapshot.config)])];
    checkWritableNames(names);
  } catch (error) {
    if (error instanceof PolicySnapshotError) return { applied: false, reason: error.message };
    throw error;
  }
  for (const name of names) {
    const parts = name.split('/');
    // Any existing entry on the way, a link included, would be read or followed instead.
    const entry = (count: number) =>
      fs.lstatSync(path.join(workspace, parts.slice(0, count).join('/')), { throwIfNoEntry: false });
    const taken =
      entry(parts.length) !== undefined || parts.slice(1).some((_, index) => entry(index + 1)?.isSymbolicLink());
    if (taken)
      throw new Error(
        `StyleProof: ${name} is already in the workspace; policy-dir is for a report job that does not check out the repository`,
      );
  }
  for (const [name, text] of Object.entries(snapshot.files)) {
    const target = path.join(workspace, name);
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
