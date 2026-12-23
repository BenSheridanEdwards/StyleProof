// Which capture spec a CI run measures with, and whether a person must look at that (#1624, #1628, #1629).
//
// Running one commit with another commit's spec is only safe unnoticed when that commit had no
// StyleProof at all: then nothing was measured before, so nothing can have been dropped.
import path from 'node:path';
import { specRefHarnessFiles } from '../dist/ci-spec-ref.js';
import { runGit } from '../dist/node-util.js';
import { PLAYWRIGHT_CONFIG_PATH, repositoryPathOf } from './spec-path-env.mjs';

const CONFIG_FILES = ['ts', 'mjs', 'js', 'json'].map((extension) => `styleproof.config.${extension}`);
/** A file that imports the package: a capture spec, wherever it is and whatever it is called. */
const IMPORTS_STYLEPROOF = `(from|import|require\\()[[:space:]]*['"]styleproof['"]`;

/**
 * `specRef` is the explicit `--spec-ref`, `specRefIfMissing` the conditional one. Returns the ref both
 * sides take the spec from (empty: each side runs its own), and:
 * - `held`: the base commit had StyleProof, and a side runs a spec, or a file beside it, that its own
 *   commit does not hold;
 * - `headRunsAnother`: the head capture itself is not the head commit's map;
 * - `changedBy`: `base` when only the base branch changed the spec and its files since the two branched.
 */
export function planSpecOverlay({ repoRoot, consumerRel, spec, base, head, specRef, specRefIfMissing }) {
  const git = (...args) => {
    const result = runGit(repoRoot, args);
    return result.status === 0 ? result.stdout.trim() : '';
  };
  const file = repositoryPathOf(consumerRel, spec);
  const blob = (ref, name = file) => git('rev-parse', '--verify', '--quiet', `${ref}:${name}`);
  const none = { specRef: '', held: false, headRunsAnother: false, changedBy: undefined };
  const ref = specRef || specRefIfMissing;
  if (!ref) return none;

  const atBase = blob(base);
  const atRef = blob(ref);
  // The base holds this spec: each side runs its own files, so a change to a helper is compared.
  if (!specRef && atBase && atBase === atRef) return none;
  // A ref with no such spec fails when it is resolved, with its own message.
  if (!atRef) return { ...none, specRef: ref };

  const cwd = path.join(repoRoot, consumerRel || '.');
  /** Whether `at` holds the spec and every file the overlay takes with it exactly as `from` does. */
  const sameFiles = (from, at) =>
    specRefHarnessFiles({ spec, specRef: from, base: at, cwd }).every((taken) => !taken.changed);
  const renamedHere = () => {
    const entries = git('diff', '--name-status', '-z', '--find-renames', '--diff-filter=R', base, ref).split('\0');
    return entries.some((entry, index) => /^R\d+$/.test(entry) && entries[index + 2] === file);
  };
  // The base has no spec at this path: it never had StyleProof, or its spec was somewhere else.
  const adoptedBefore = () =>
    [PLAYWRIGHT_CONFIG_PATH, ...CONFIG_FILES].some(
      (name) => blob(base, repositoryPathOf(consumerRel, name)) !== '' || blob(base, name) !== '',
    ) ||
    git('grep', '-lE', IMPORTS_STYLEPROOF, base, '--', consumerRel || '.') !== '' ||
    renamedHere();
  const headRunsAnother = !sameFiles(ref, head);
  const held = headRunsAnother || (atBase ? !sameFiles(ref, base) : adoptedBefore());
  const mergeBase = held && atBase && !headRunsAnother ? git('merge-base', base, head) : '';
  return {
    specRef: ref,
    held,
    headRunsAnother,
    changedBy: mergeBase && sameFiles(head, mergeBase) ? 'base' : undefined,
  };
}
