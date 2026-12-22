// A pull request whose capture spec differs from the base's (#1624).
//
// The spec's bytes are part of the capture compatibility key, so a base captured with the
// base's spec and a head captured with the head's could never be compared. `styleproof-ci`
// therefore captures both sides with the head's spec and its colocated harness when the spec
// differs. The base map's own manifest says so: its compatibility key is the marked form of the
// head's (`markedCompatibilityKey`), so a reader that predates the marker refuses the pair, as it
// always did, and a current reader knows the pair is a spec change from the maps alone.
//
// That fact decides the verdict: a gating mode holds the pair for a person whatever the comparison
// found. `styleproof-ci-outputs.json`, the sidecar written next to `base/` and `head/`, only adds
// the list of files taken with the spec, for the sentence and the approval binding. When it is
// missing, unreadable, too large, for other commits, or not beside the two folders, the pair is
// still a spec change; the sentence then says the list was not available.
import path from 'node:path';
import { readJsonSidecar } from './json.js';
import { headSpecMarkedSide, readMapManifest } from './manifest.js';

export const CI_OUTPUTS_FILE = 'styleproof-ci-outputs.json';
const MAX_CI_OUTPUTS_BYTES = 64 * 1024;
const SHA = /^[0-9a-f]{7,64}$/;
/** Paths shown verbatim inside a code span; anything else is left unnamed. */
const PLAIN_PATH = /^[\w./@+-]{1,300}$/;

/** A file taken from the pull request beside the spec: its blob there, and whether the pull request changes it. */
export type SpecChangeFile = { path: string; blob: string; changed: boolean };

/** What the report and the verdict use: the spec, its hash, which side carries the marker, and the
 *  other files taken with it (null when the sidecar could not supply them). */
export type SpecChange = {
  spec: string;
  specHash: string;
  markedSide: 'base' | 'head';
  fileCount: number | null;
  files: SpecChangeFile[] | null;
} & SpecOrigin;

/** Where the difference comes from, when it is not the pull request's own edit. */
type SpecOrigin = {
  /** Only the base branch changed the spec since the two branched (#1629). */
  changedBy?: 'base';
  /** `--spec-ref` named a commit whose spec is not the pull request's either (#1628). */
  specRef?: string;
};

type CiOutputs = {
  specChanged?: Partial<Record<'spec' | 'base' | 'head' | 'fileCount' | 'files' | 'changedBy' | 'specRef', unknown>>;
};

const BLOB = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const MAX_FILES = 200;

/** Only a well-formed origin is kept: the sidecar is untrusted, and the sentence is built from it. */
const specOrigin = (from: { changedBy?: unknown; specRef?: unknown }): SpecOrigin => ({
  ...(from.changedBy === 'base' ? { changedBy: 'base' } : {}),
  ...(typeof from.specRef === 'string' && SHA.test(from.specRef) ? { specRef: from.specRef } : {}),
});

/** The sidecar's `specChanged` record, written by `styleproof-ci`: the files the pull request changes
 *  come first and only then is the list cut to 200, so a changed file is always named and bound. */
export function specChangeRecord(change: {
  spec: string;
  base: string;
  head: string;
  files: readonly SpecChangeFile[];
  changedBy?: 'base';
  specRef?: string;
}) {
  const files = change.files
    .filter((file) => file.path !== change.spec)
    .sort((a, b) => Number(b.changed) - Number(a.changed));
  return {
    spec: change.spec,
    base: change.base,
    head: change.head,
    fileCount: files.length,
    files: files.slice(0, MAX_FILES),
    ...specOrigin(change),
  };
}

/** A recorded commit matches a manifest's when one is the other or its abbreviation. */
const sameCommit = (manifestSha: string | undefined, recorded: unknown): boolean =>
  typeof recorded === 'string' && SHA.test(recorded) && Boolean(manifestSha?.startsWith(recorded));

/** The recorded files, or null when any entry is malformed (the whole list is then not used). */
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

/** The sidecar's list of files for this pair, or null when it cannot be read or is not bound to it. */
function recordedFileList(
  beforeDir: string,
  afterDir: string,
  shas: { base: string; head: string },
): ({ fileCount: number; files: SpecChangeFile[] } & SpecOrigin) | null {
  const parent = path.dirname(path.resolve(beforeDir));
  if (path.dirname(path.resolve(afterDir)) !== parent) return null;
  const recorded = readJsonSidecar<CiOutputs>(path.join(parent, CI_OUTPUTS_FILE), MAX_CI_OUTPUTS_BYTES)?.specChanged;
  if (!recorded || !sameCommit(shas.base, recorded.base) || !sameCommit(shas.head, recorded.head)) return null;
  const files = recordedFiles(recorded.files);
  const fileCount = recorded.fileCount ?? files?.length;
  if (!files || typeof fileCount !== 'number' || !Number.isInteger(fileCount) || fileCount < files.length) return null;
  return { fileCount, files, ...specOrigin(recorded) };
}

/** The spec change the maps themselves carry for this base/head pair, or null when neither is marked. */
export function readSpecChange(beforeDir: string, afterDir: string): SpecChange | null {
  const before = readMapManifest(beforeDir);
  const after = readMapManifest(afterDir);
  if (!before || !after) return null;
  const markedSide = headSpecMarkedSide(before, after);
  if (!markedSide) return null;
  const list = recordedFileList(beforeDir, afterDir, { base: before.sha, head: after.sha });
  return {
    spec: after.spec,
    specHash: after.specHash,
    markedSide,
    fileCount: list?.fileCount ?? null,
    files: list?.files ?? null,
    ...specOrigin(list ?? {}),
  };
}

const code = (file: string): string | null => (PLAIN_PATH.test(file) ? `\`${file}\`` : null);
const NAMED_FILES = 5;

/** "and of the 2 other files beside it that StyleProof takes with it (`a`, changed here; `b`)", or nothing. */
function otherFilesClause(change: SpecChange): string {
  if (change.files === null || change.fileCount === null)
    return ' and of the files beside it that StyleProof takes with it (the list of those files was not available)';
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

/** The report's sentence for a pair whose capture spec differs between the base and the pull request.
 *  `approval`: the run asks a reviewer to approve, and the sentence says this change needs that approval. */
export function specChangeLines(
  change: SpecChange | null,
  { approval = false }: { approval?: boolean } = {},
): string[] {
  if (!change) return [];
  const spec = code(change.spec);
  if (change.changedBy === 'base')
    return [
      `ℹ️ **The base branch changed the capture spec${spec ? ` (${spec})` : ''} after this branch started; this pull request did not.** ` +
        "Both sides were measured with this branch's older version, so anything only the newer version measures (pages, widths) was not compared. " +
        `Update this branch from the base and run again to compare with the current spec${approval ? ', or have a reviewer approve this run as it is' : ''}.`,
      '',
    ];
  const read = change.fileCount === 0 ? 'read the change to it' : 'read the change to those files';
  const measured = change.specRef
    ? `Both sides were measured with the capture spec${spec ? ` (${spec})` : ''} from commit \`${change.specRef.slice(0, 12)}\`** (\`--spec-ref\`), which is not the pull request's own version`
    : `The capture spec${spec ? ` (${spec})` : ''} differs between the base and this pull request**, so both sides were measured with the pull request's version`;
  return [
    `ℹ️ **${measured} of it${otherFilesClause(change)}. ` +
      `Anything that version no longer measures (pages, widths, ignored elements, routes it skips) was not compared, so ${read}.` +
      (approval ? " A reviewer's approval is needed for this change, even where no style changed." : ''),
    '',
  ];
}

/** What an approval of a held spec change is bound to: the head spec's bytes and every file taken
 *  with it that the sidecar listed (null when it listed none it could be trusted for). */
export function specChangeBinding(change: { spec: string; specHash: string; files: readonly SpecChangeFile[] | null }) {
  return {
    spec: change.spec,
    specHash: change.specHash,
    files:
      change.files === null
        ? null
        : [...change.files]
            .map(({ path: file, blob }) => ({ path: file, blob }))
            .sort((a, b) => (a.path < b.path ? -1 : 1)),
  };
}
