// Which capture spec a CI run measures with, and whether a person must look at that (#1624, #1628, #1629).
//
// Running one commit with another commit's spec is only safe unnoticed when that commit had no
// StyleProof at all: then nothing was measured before, so nothing can have been dropped.
import { runGit } from '../dist/node-util.js';
import { harnessMissingAtRef, PLAYWRIGHT_CONFIG_PATH, repositoryPathOf } from './spec-path-env.mjs';

const CONFIG_FILES = ['ts', 'mjs', 'js', 'json'].map((extension) => `styleproof.config.${extension}`);

/**
 * `specRef` is the explicit `--spec-ref`, `specRefIfMissing` the conditional one. Returns the ref both
 * sides take the spec from (empty: each side runs its own), and:
 * - `held`: the base commit had StyleProof, and a side runs a spec its own commit does not hold;
 * - `headRunsAnother`: the head capture itself is not the head commit's map;
 * - `changedBy`: `base` when only the base branch changed the spec since the two branched.
 */
export function planSpecOverlay({ repoRoot, consumerRel, spec, base, head, specRef, specRefIfMissing }) {
  const git = (...args) => {
    const result = runGit(repoRoot, args);
    return result.status === 0 ? result.stdout.trim() : '';
  };
  const file = repositoryPathOf(consumerRel, spec);
  const blob = (ref, name = file) => git('rev-parse', '--verify', '--quiet', `${ref}:${name}`);
  const inConsumer = (name) => repositoryPathOf(consumerRel, name);
  const none = { specRef: '', held: false, headRunsAnother: false, changedBy: undefined };
  const ref = specRef || specRefIfMissing;
  if (!ref) return none;

  const atBase = blob(base);
  const atRef = blob(ref);
  const harnessMissing = harnessMissingAtRef(spec, consumerRel, (name) => blob(base, name) !== '');
  if (!specRef && !harnessMissing && atBase === atRef) return none;

  const renamedHere = () => {
    const entries = git('diff', '--name-status', '-z', '--find-renames', '--diff-filter=R', base, ref).split('\0');
    return entries.some((entry, index) => /^R\d+$/.test(entry) && entries[index + 2] === file);
  };
  // The base has no spec at this path: it never had StyleProof, or the spec moved here.
  const adoptedBefore = () =>
    [PLAYWRIGHT_CONFIG_PATH, ...CONFIG_FILES].some((name) => blob(base, inConsumer(name)) !== '') || renamedHere();
  const atHead = blob(head);
  // A ref with no such spec fails when it is resolved, with its own message.
  if (!atRef) return { ...none, specRef: ref };
  const headRunsAnother = atHead !== atRef;
  const held = headRunsAnother || (atBase ? atBase !== atRef : adoptedBefore());
  const mergeBase = held && atBase && !headRunsAnother ? git('merge-base', base, head) : '';
  return {
    specRef: ref,
    held,
    headRunsAnother,
    changedBy: mergeBase && blob(mergeBase) === atHead ? 'base' : undefined,
  };
}
