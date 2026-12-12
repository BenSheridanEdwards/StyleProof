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

/** A file taken from the pull request beside the spec: its blob there, and whether the pull request changes it. */
export type SpecChangeFile = { path: string; blob: string; changed: boolean };

/** What the report and the verdict use: the spec, its hash on both sides, and the other files taken with it. */
export type SpecChange = { spec: string; specHash: string; fileCount: number; files: SpecChangeFile[] };

type CiOutputs = {
  specChanged?: { spec?: unknown; base?: unknown; head?: unknown; fileCount?: unknown; files?: unknown };
};

const BLOB = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const MAX_FILES = 200;

/** A recorded commit matches a manifest's when one is the other or its abbreviation. */
const sameCommit = (manifestSha: string | undefined, recorded: unknown): boolean =>
  typeof recorded === 'string' && SHA.test(recorded) && Boolean(manifestSha?.startsWith(recorded));

/** The recorded files, or null when any entry is malformed (the whole record is then not trusted). */
function recordedFiles(value: unknown): SpecChangeFile[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_FILES) return null;
  const files: SpecChangeFile[] = [];
  for (const entry of value as unknown[]) {
    const file = entry as Partial<SpecChangeFile> | null;
    if (!file || typeof file.path !== 'string' || typeof file.blob !== 'string' || !BLOB.test(file.blob)) return null;
    if (typeof file.changed !== 'boolean') return null;
    files.push({ path: file.path, blob: file.blob, changed: file.changed });
  }
  return files;
}

/** The spec change `styleproof-ci` recorded for this base/head pair, or null. */
export function readSpecChange(beforeDir: string, afterDir: string): SpecChange | null {
  const parent = path.dirname(path.resolve(beforeDir));
  if (path.dirname(path.resolve(afterDir)) !== parent) return null;
  const recorded = readJsonSidecar<CiOutputs>(path.join(parent, CI_OUTPUTS_FILE), MAX_CI_OUTPUTS_BYTES)?.specChanged;
  if (!recorded || typeof recorded.spec !== 'string') return null;
  const files = recordedFiles(recorded.files);
  const fileCount = recorded.fileCount ?? files?.length;
  if (!files || typeof fileCount !== 'number' || !Number.isInteger(fileCount) || fileCount < files.length) return null;
  const before = readMapManifest(beforeDir);
  const after = readMapManifest(afterDir);
  if (!before || !after || !sameCommit(before.sha, recorded.base) || !sameCommit(after.sha, recorded.head)) return null;
  // Both sides ran one spec: the base was captured with the head's.
  if (!before.specHash || before.specHash !== after.specHash) return null;
  return { spec: recorded.spec, specHash: after.specHash, fileCount, files };
}

const code = (file: string): string | null => (PLAIN_PATH.test(file) ? `\`${file}\`` : null);
const NAMED_FILES = 5;

/** "and of the 2 other files beside it that StyleProof takes with it (`a`, changed here; `b`)", or nothing. */
function otherFilesClause(change: SpecChange): string {
  if (change.fileCount === 0) return '';
  // The files this pull request changes come first: they are the ones to read.
  const ordered = [...change.files].sort((a, b) => Number(b.changed) - Number(a.changed));
  const named = ordered
    .slice(0, NAMED_FILES)
    .map((file) => (code(file.path) ? `${code(file.path)}${file.changed ? ', changed here' : ''}` : null))
    .filter((name): name is string => name !== null);
  const rest = change.fileCount - named.length;
  const list = named.length ? ` (${named.join('; ')}${rest > 0 ? `; and ${rest} more` : ''})` : '';
  const files = change.fileCount === 1 ? '1 other file' : `${change.fileCount} other files`;
  return ` and of the ${files} beside it that StyleProof takes with it${list}`;
}

/** The report's sentence for a pull request that changes the capture spec. `approval`: the mode asks
 *  a reviewer to approve, and the sentence says this change needs that approval. */
export function specChangeLines(
  change: SpecChange | null,
  { approval = false }: { approval?: boolean } = {},
): string[] {
  if (!change) return [];
  const spec = code(change.spec);
  const read = change.fileCount === 0 ? 'read the change to it' : 'read the change to those files';
  return [
    `ℹ️ **This pull request changes the capture spec${spec ? ` (${spec})` : ''}**, so both sides were measured with the pull request's version of it${otherFilesClause(change)}. ` +
      `Anything that version no longer measures (pages, widths, ignored elements, routes it skips) was not compared, so ${read}.` +
      (approval ? " A reviewer's approval is needed for this change, even where no style changed." : ''),
    '',
  ];
}

/** What an approval of a held spec change is bound to: the head spec's bytes and every file taken with it. */
export function specChangeBinding(change: { spec: string; specHash: string; files: readonly SpecChangeFile[] }) {
  return {
    spec: change.spec,
    specHash: change.specHash,
    files: [...change.files]
      .map(({ path: file, blob }) => ({ path: file, blob }))
      .sort((a, b) => (a.path < b.path ? -1 : 1)),
  };
}
