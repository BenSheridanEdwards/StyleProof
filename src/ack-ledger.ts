// Acknowledgement ledgers: the one reader behind every `styleproof.<gate>.json`
// (`{ "<key>": <value> }`). A ledger arms its gate when requested (flag or env)
// or when its default file exists in cwd. A requested but missing or malformed
// ledger throws: a broken file must never silently un-acknowledge a real gap.

import fs from 'node:fs';
import path from 'node:path';
import { hasDuplicateJsonKeys } from './map-store/json.js';

export type LedgerSpec = {
  /** Human label for the file in error messages. */
  label: string;
  /** Default file name, resolved from cwd. */
  file: string;
  /** Environment variable that overrides the path. Empty values retain configured critical obligations. Default discovery still applies without a path. */
  env: string;
  /** When set, keys must be safe single path segments (surface or capture keys). */
  keyLabel?: string;
  /** Lenient ledgers return `{}` for a missing file even when requested, and keep values as written. */
  lenient?: boolean;
};

const spec = (label: string, file: string, env: string, keyLabel?: string): LedgerSpec => ({
  label,
  file,
  env,
  keyLabel,
});
export const INVENTORY_LEDGER: LedgerSpec = {
  ...spec('inventory acknowledgement', 'styleproof.inventory.json', 'STYLEPROOF_INVENTORY'),
  lenient: true,
};
export const DATA_RESIDUE_LEDGER: LedgerSpec = {
  ...spec('data-residue acknowledgement', 'styleproof.data-residue.json', 'STYLEPROOF_DATA_RESIDUE'),
  lenient: true,
};
export const LEGACY_PAIRS_LEDGER = spec(
  'product-state acknowledgement',
  'styleproof.product-state.json',
  'STYLEPROOF_PRODUCT_STATE',
  'product-state pair',
);
export const CRITICAL_STATES_LEDGER = spec(
  'critical-states obligation',
  'styleproof.critical-states.json',
  'STYLEPROOF_CRITICAL_STATES',
  'critical state obligation',
);

function envPath(spec: LedgerSpec, env: NodeJS.ProcessEnv): string | undefined {
  return Object.hasOwn(env, spec.env) && env[spec.env] ? env[spec.env] : undefined;
}

/** Flag > env > config. Empty critical-state overrides cannot remove configured obligations. */
export function resolveLedgerPath(
  spec: LedgerSpec,
  flagPath: string | undefined,
  configPath: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  if (flagPath !== undefined) return flagPath;
  if (Object.hasOwn(env, spec.env)) {
    const override = envPath(spec, env);
    return spec.env === CRITICAL_STATES_LEDGER.env ? (override ?? configPath) : override;
  }
  return configPath;
}

/** True when the gate is armed: a path was requested, or the default file exists in cwd. */
export function ledgerArmed(spec: LedgerSpec, explicitPath?: string, env: NodeJS.ProcessEnv = process.env): boolean {
  if (explicitPath || envPath(spec, env)) return true;
  const file = path.resolve(spec.file);
  if (spec.env !== CRITICAL_STATES_LEDGER.env) return fs.existsSync(file);
  // A dangling default link still declares a policy. Never treat it as an opt-out.
  return fs.lstatSync(file, { throwIfNoEntry: false }) !== undefined;
}

/** Assert a ledger key is a plain, non-empty, single path segment. */
function assertSafeLedgerKey(keyLabel: string, key: string): void {
  if (key.length === 0 || key !== key.trim()) {
    throw new Error(`${keyLabel} key must be a non-empty surface or capture key`);
  }
  if (key.includes('\0') || /[\\/]/.test(key) || key.includes('..') || key === '.' || path.isAbsolute(key)) {
    throw new Error(`${keyLabel} key is not a safe single path segment`);
  }
}

/** The default value parser: a non-empty reason string. */
function reasonString(spec: LedgerSpec, raw: unknown, key: string, source: string): string {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new Error(`${source}: "${key}" must be a non-empty reason string`);
  }
  return raw.trim();
}

export type LedgerValueParser<T> = (spec: LedgerSpec, raw: unknown, key: string, source: string) => T;

const asWritten: LedgerValueParser<unknown> = (_spec, raw) => raw;

/** Read a ledger as `{ key: value }`: `{}` when absent (unless requested and strict); throws on malformed JSON. */
export function readLedger<T = string>(
  spec: LedgerSpec,
  explicitPath?: string,
  parseValue: LedgerValueParser<T> = (spec.lenient ? asWritten : reasonString) as LedgerValueParser<T>,
  env: NodeJS.ProcessEnv = process.env,
): Record<string, T> {
  const requested = explicitPath || envPath(spec, env);
  const filePath = path.resolve(requested ?? spec.file);
  if (!fs.existsSync(filePath)) {
    if (spec.env === CRITICAL_STATES_LEDGER.env && !requested && ledgerArmed(spec, undefined, env))
      throw new Error(`${filePath} is not readable. Check the critical states file or symbolic link target.`);
    if (requested && !spec.lenient)
      throw new Error(`${filePath} is not readable — the ${spec.label} file is required when the gate is requested`);
    return {};
  }
  let raw: unknown;
  try {
    const source = fs.readFileSync(filePath, 'utf8');
    raw = JSON.parse(source);
    if (spec.env === CRITICAL_STATES_LEDGER.env && hasDuplicateJsonKeys(source)) {
      throw new Error('duplicate JSON key in critical states file. Keep one value per key.');
    }
  } catch (e) {
    throw new Error(`${filePath} is not valid JSON — ${(e as Error).message}`, { cause: e });
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error(`${filePath} must be a JSON object of {"<surface>": ...}`);
  }
  // Define own data properties even for a surface named __proto__.
  return Object.fromEntries(
    Object.entries(raw as Record<string, unknown>).map(([key, value]) => {
      if (spec.keyLabel) assertSafeLedgerKey(spec.keyLabel, key);
      return [key, parseValue(spec, value, key, filePath)];
    }),
  );
}

/** Split observed keys into acknowledged / unacknowledged, and name ledger entries that match nothing. */
export function reconcileLedger<T>(
  observed: readonly string[],
  ledger: Record<string, T>,
  matches: (ledgerKey: string, observedKey: string) => boolean = (a, b) => a === b,
): { acknowledged: string[]; unacknowledged: string[]; stale: string[] } {
  const ledgerKeys = Object.keys(ledger);
  const used = new Set<string>();
  const acknowledged: string[] = [];
  const unacknowledged: string[] = [];
  for (const key of observed) {
    // Every matching ledger key is in use, so overlapping keys are never stale and key order cannot matter.
    const hits = ledgerKeys.filter((ledgerKey) => matches(ledgerKey, key));
    if (hits.length === 0) unacknowledged.push(key);
    else {
      acknowledged.push(key);
      for (const hit of hits) used.add(hit);
    }
  }
  return { acknowledged, unacknowledged, stale: ledgerKeys.filter((key) => !used.has(key)) };
}
