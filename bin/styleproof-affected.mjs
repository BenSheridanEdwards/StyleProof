#!/usr/bin/env node
// Selective-remap verdict: given the changed files and a module graph, which declared
// surfaces could have rendered differently? Advisory only. Exit 0 = scoped, 3 = unbounded.
import fs from 'node:fs';
import path from 'node:path';
import { projectConfigOrExit } from '../dist/cli-errors.js';
import { loadStyleProofConfigWithLocation } from '../dist/config.js';
import {
  affectedSurfaces,
  canonicalPath,
  changedPathsFromNameStatus,
  unboundedStyleChange,
  describeUnboundedStyleChange,
  explainAffectedSurfaces,
  logSafeName,
} from '../dist/affected-surfaces.js';
import {
  graphOf,
  isStyleProofConfig,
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
  topRelative,
} from '../dist/remap-trust.js';
import { defineCli, exitWhenDrained, fail, readJson } from './cli.mjs';

const NAME = 'styleproof-affected';
/** The entries of `git status --porcelain=v1 -z --no-renames`: a two-letter code and a path. */
function statusEntries(output) {
  return output
    .split('\0')
    .filter(Boolean)
    .map((entry) => ({ code: entry.slice(0, 2), path: entry.slice(3) }));
}

/** Whether `p` is a file that this process's standard output writes into. */
function isOwnOutput(p) {
  try {
    const out = fs.fstatSync(1);
    const file = fs.statSync(p);
    return out.isFile() && out.dev === file.dev && out.ino === file.ino;
  } catch {
    return false;
  }
}

const cli = defineCli({
  name: NAME,
  alias: 'affected',
  usage: [
    `${NAME} --graph <depcruise.json> (--surfaces <json> | --surface k=path ...) (--base <ref> | --changed <path> ...) [options]`,
  ],
  summary:
    'Each input falls back to the "affected" block of styleproof.config.json, so a configured repo can run a bare styleproof-affected.',
  flags: {
    graph: { value: 'json', help: 'dependency-cruiser JSON for the source tree (config: affected.graph)' },
    surfaces: {
      value: 'json',
      help: 'JSON file mapping capture key → surface entry module path (config: affected.surfaces)',
    },
    surface: { value: 'k=path', help: 'one mapping entry inline; merges over the rest.', repeat: true },
    base: {
      value: 'ref',
      help: 'derive changed files from git diff --name-status <ref>...HEAD (config: affected.base)',
    },
    changed: {
      value: 'path',
      help: 'a changed file, repo-relative as it appears in the graph; replaces the git derivation.',
      repeat: true,
    },
    root: {
      value: 'dir',
      help: 'the package the verdict is about; config, graph, surfaces, and source files resolve against it',
      default: process.cwd(),
    },
    json: { help: 'print the machine verdict to stdout (explain lines go to stderr)' },
  },
  notes: [
    'exit codes:',
    '  0  scoped verdict — capture only the listed surfaces, reuse base maps for the rest',
    "  3  unbounded ('all') — some change could not be proven local; re-capture everything",
    '  2  usage error (missing/unreadable inputs)',
    '',
    'The verdict fails closed: a global stylesheet or token file, a design-system config,',
    "an unlisted file, or an unbounded dynamic import all yield 'all'.",
  ],
});

const { opts } = cli.parse();
// The physical root: Git and the operating system resolve `link/..` from where `link` points, so
// every input is read from there too.
const root = osRealpath(opts.root) ?? path.resolve(opts.root);
/** An input path from `--root` as the operating system opens it: `link/..` climbs from where `link` points. */
const fromRoot = (file) => openedPath(file, root);
const usageError = (message) => fail(NAME, message);

// Precedence: flags, then styleproof.affected.json beside the config, then the config's "affected"
// block, loaded from --root (monorepo-aware). A config that runs code supplies no trusted input.
// projectConfigOrExit first: it turns a malformed config into a usage error before anything else reads it.
const projectAffected = projectConfigOrExit(NAME, root).affected;
const { configDir, configFile } = loadStyleProofConfigWithLocation(root);
const inputs = loadAffectedInputs(projectAffected, configDir, configFile);
if (inputs.error) usageError(inputs.error);
const affectedConfig = inputs.affected;
const graphPath = opts.graph || (affectedConfig.graph && openedPath(affectedConfig.graph, configDir));
const baseRef = opts.base || (opts.changed.length === 0 ? affectedConfig.base : '');

if (!graphPath) usageError('--graph <depcruise.json> is required (or set affected.graph in styleproof.affected.json)');
if (!opts.surfaces && !opts.surface.length && !affectedConfig.surfaces) {
  usageError(
    'provide --surfaces <json>, at least one --surface k=path, or affected.surfaces in styleproof.affected.json',
  );
}
if (!baseRef && !opts.changed.length) {
  usageError('provide --base <ref>, at least one --changed <path>, or affected.base in styleproof.affected.json');
}

// --surfaces replaces the config map wholesale; inline --surface entries merge on top. The config's
// `affected.surfaces` is an inline map or the path of a JSON file holding one.
const configSurfaces = opts.surfaces ? undefined : loadAffectedSurfaces(inputs);
if (configSurfaces?.error) usageError(configSurfaces.error);
const surfaces = opts.surfaces
  ? readJson(NAME, fromRoot(opts.surfaces), 'the surfaces map')
  : { ...configSurfaces.surfaces };
const surfacesSource = opts.surfaces
  ? { kind: 'file', file: fromRoot(opts.surfaces), name: opts.surfaces }
  : configSurfaces.source;
// The inputs in effect that no flag overrides: from a config that runs code, or from the settings file.
const overridden = { surfaces: !!opts.surfaces, graph: !!opts.graph, base: !!opts.base || opts.changed.length > 0 };
const fromCode = inputs.fromCode && { ...inputs.fromCode, keys: inputs.fromCode.keys.filter((k) => !overridden[k]) };
const settingsFiles = settingsFilesInEffect(
  inputs,
  Object.keys(overridden).filter((k) => !overridden[k]),
);
for (const entry of opts.surface) {
  const eq = entry.indexOf('=');
  if (eq <= 0) usageError(`--surface expects key=path, got '${entry}'`);
  surfaces[entry.slice(0, eq)] = entry.slice(eq + 1);
}
for (const [key, value] of Object.entries(surfaces)) {
  if (typeof value !== 'string' || !value) usageError(`surface '${key}' must map to an entry module path`);
}
if (Object.keys(surfaces).length === 0) usageError('the surfaces map is empty — nothing to prove');

const cruise = readJson(NAME, fromRoot(graphPath), 'the dependency-cruiser graph');
if (!Array.isArray(cruise?.modules))
  usageError(`${graphPath} has no modules[] — expected dependency-cruiser --output-type json`);
// Every path the graph places, as it spells them: its modules and their dependency targets.
const { graph, files, graphNames, unresolved } = graphOf(cruise.modules);
const inGraph = new Set(graphNames.map(canonicalPath));

// Read against the physical root: `../shared/x` is computed from it, and through a symlinked
// root it would name a different file.
const readFile = (p) => fs.readFileSync(path.resolve(root, p), 'utf8');

function isSymlink(abs) {
  try {
    return fs.lstatSync(abs).isSymbolicLink();
  } catch {
    return false;
  }
}

// The Next config's pageExtensions name its wrappers (`pages/_app.page.tsx`). Read as text, never run.
const next = nextPageExtensions(root);
const pageExtensions = next.extensions;

let changedFiles = opts.changed;
// Set when the verdict must be 'all' whatever the graph says. Its text is the verdict's reason.
let incomplete;
const failClosed = (reason) => {
  incomplete ??= reason;
};
if (changedFiles.length === 0) {
  // A --base verdict is trusted only when everything it reads is committed, inside --root, read
  // under its own name and declared in plain data. Anything else re-captures every surface, and
  // the first reason found is reported.
  const mergeBase = runGit(['merge-base', baseRef, 'HEAD'], root);
  if (mergeBase.status !== 0) usageError(`git merge-base ${baseRef} HEAD failed\n${(mergeBase.stderr || '').trim()}`);
  const base = mergeBase.stdout.trim();
  const placement = placeRoot(root);
  if (placement.reason) failClosed(placement.reason);
  else {
    const { top, prefix } = placement;
    // Submodule settings such as `ignore = dirty` must not hide a change inside a submodule.
    const diff = runGit(['diff', '--no-relative', '--ignore-submodules=none', '--raw', '-z', base, 'HEAD'], top);
    const status = runGit(
      [
        '--no-optional-locks',
        'status',
        '--porcelain=v1',
        '-z',
        '--no-renames',
        '--untracked-files=all',
        '--ignore-submodules=none',
      ],
      top,
    );
    if (diff.status !== 0) failClosed('the changed files could not be listed');
    else if (status.status !== 0) failClosed('the working tree could not be checked');
    else {
      const records = parseRawDiff(diff.stdout);
      changedFiles = changedPathsFromNameStatus(nameStatusOf(records), pageExtensions).map((f) =>
        rootRelative(prefix, f),
      );

      // Committed: a capture reads the files on disk, so they must be the commit compared. The graph
      // may be regenerated before this runs, and the verdict may be redirected into an untracked file.
      // The graph is an input like any other when a page imports it, when it is a symlink, or when it
      // also holds the surfaces map or StyleProof settings.
      const graphFile = fromRoot(graphPath);
      const graphTop = topRelative(top, graphFile);
      const graphIsInput =
        isSymlink(graphFile) ||
        inGraph.has(canonicalPath(rootRelative(prefix, graphTop))) ||
        isStyleProofConfig(graphTop) ||
        (surfacesSource.kind === 'file' && topRelative(top, surfacesSource.file) === graphTop);
      const dirty = statusEntries(status.stdout).find(
        ({ code, path: p }) => !(p === graphTop && !graphIsInput) && !(code === '??' && isOwnOutput(path.join(top, p))),
      );
      if (dirty) {
        const state = dirty.code === '??' ? 'is not tracked' : 'has uncommitted changes';
        failClosed(`${logSafeName(dirty.path)} ${state}, so a capture would read files this comparison does not list`);
      }
      // Inside --root, under its own name, and declared in plain data.
      const distrust = remapDistrust({
        root,
        top,
        prefix,
        records,
        graphNames,
        unresolved,
        surfaces: surfacesSource,
        fromCode,
        settingsFiles,
      });
      if (distrust) failClosed(distrust);
    }
  }
}

if (next.reason) failClosed(next.reason);

const result = incomplete
  ? 'all'
  : affectedSurfaces({ changedFiles, surfaces, graph, files, readFile, pageExtensions });
const culprit = result === 'all' && !incomplete ? unboundedStyleChange(changedFiles, readFile) : undefined;
// Otherwise name a changed file the graph does not list, when the planner gives 'all' only because it
// cannot place such files. The planner places dependency targets too, so a target counts as listed.
const isListed = (f) => inGraph.has(canonicalPath(f));
const unlisted =
  result === 'all' &&
  !incomplete &&
  !culprit &&
  !changedFiles.every(isListed) &&
  affectedSurfaces({
    changedFiles: changedFiles.filter(isListed),
    surfaces,
    graph,
    files,
    readFile,
    pageExtensions,
  }) !== 'all'
    ? changedFiles.find((f) => !isListed(f))
    : undefined;
const reason =
  incomplete ||
  (culprit && describeUnboundedStyleChange(culprit)) ||
  (unlisted && `${logSafeName(unlisted)} is not in the dependency graph`);
const explanation = explainAffectedSurfaces(result, Object.keys(surfaces), reason);
if (opts.json) {
  console.error(explanation);
  const keys = Object.keys(surfaces).sort();
  const hit = (k) => result === 'all' || result.has(k);
  const verdict = {
    verdict: result === 'all' ? 'all' : 'scoped',
    recapture: keys.filter(hit),
    reuse: keys.filter((k) => !hit(k)),
    changed: changedFiles,
    ...(reason ? { reason } : {}),
  };
  console.log(JSON.stringify(verdict, null, 2));
} else {
  console.log(explanation);
}
// After the git and import-graph work, exit by draining rather than process.exit(), which can deadlock.
exitWhenDrained(result === 'all' ? 3 : 0);
