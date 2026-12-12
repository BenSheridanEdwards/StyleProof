// A pull request that edits the capture spec (#1624).
//
// The spec's bytes are part of the capture compatibility key, so a base captured with the
// base's spec and a head captured with the head's could never be compared. `styleproof-ci`
// therefore captures both sides with the head's spec and its colocated harness when the spec
// differs, and records that in `styleproof-ci-outputs.json`, the sidecar it already writes next
// to `base/` and `head/` (in the two-job and split layouts it travels with the maps artifact).
//
// The report reads that record only when it is bound to the maps it reports on: both manifests
// name the record's commits and carry the same spec hash. It is a disclosure, never a verdict
// input: without it the report is exactly what it was before.
import path from 'node:path';
import { readJsonSidecar } from './json.js';
import { readMapManifest } from './manifest.js';

export const CI_OUTPUTS_FILE = 'styleproof-ci-outputs.json';
const MAX_CI_OUTPUTS_BYTES = 64 * 1024;
const SHA = /^[0-9a-f]{7,64}$/;
/** Paths shown verbatim inside a code span; anything else is left unnamed. */
const PLAIN_PATH = /^[\w./@+-]{1,300}$/;

export type SpecChange = { spec: string };

type CiOutputs = { specChanged?: { spec?: unknown; base?: unknown; head?: unknown } };

/** A recorded commit matches a manifest's when one is the other or its abbreviation. */
const sameCommit = (manifestSha: string | undefined, recorded: unknown): boolean =>
  typeof recorded === 'string' && SHA.test(recorded) && Boolean(manifestSha?.startsWith(recorded));

/** The spec change `styleproof-ci` recorded for this base/head pair, or null. */
export function readSpecChange(beforeDir: string, afterDir: string): SpecChange | null {
  const parent = path.dirname(path.resolve(beforeDir));
  if (path.dirname(path.resolve(afterDir)) !== parent) return null;
  const recorded = readJsonSidecar<CiOutputs>(path.join(parent, CI_OUTPUTS_FILE), MAX_CI_OUTPUTS_BYTES)?.specChanged;
  if (!recorded || typeof recorded.spec !== 'string') return null;
  const before = readMapManifest(beforeDir);
  const after = readMapManifest(afterDir);
  if (!before || !after || !sameCommit(before.sha, recorded.base) || !sameCommit(after.sha, recorded.head)) return null;
  // Both sides ran one spec: the base was captured with the head's.
  if (!before.specHash || before.specHash !== after.specHash) return null;
  return { spec: recorded.spec };
}

/** The report's one plain sentence for a pull request that changes the capture spec. */
export function specChangeLines(change: SpecChange | null): string[] {
  if (!change) return [];
  const named = PLAIN_PATH.test(change.spec) ? ` (\`${change.spec}\`)` : '';
  return [
    `ℹ️ **This pull request changes the capture spec${named}**, so both sides were captured with the pull request's version of it. ` +
      'Pages the changed spec no longer captures are not compared, so read the change to the spec itself.',
    '',
  ];
}
