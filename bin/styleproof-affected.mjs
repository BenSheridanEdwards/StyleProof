#!/usr/bin/env node
// Selective-remap verdict: given the changed files and a module graph, which declared
// surfaces could have rendered differently? Advisory only. Exit 0 = scoped, 3 = unbounded.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { projectConfigOrExit } from '../dist/cli-errors.js';
import { loadStyleProofConfigWithLocation, resolveStyleProofConfigPath } from '../dist/config.js';
import {
  affectedSurfaces,
  canonicalPath,
  changedPathsFromNameStatus,
  isRenderInput,
  unboundedStyleChange,
  describeUnboundedStyleChange,
  explainAffectedSurfaces,
} from '../dist/affected-surfaces.js';
import { defineCli, exitWhenDrained, fail, gitOutput, readJson } from './cli.mjs';

const NAME = 'styleproof-affected';
// Room for the changed and untracked file lists of a large repository (the default is 1 MiB).
const GIT_LIST_BYTES = 256 * 1024 * 1024;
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
      help: 'derive changed files from the merge base of <ref> and HEAD to the working tree, uncommitted and untracked files included (config: affected.base)',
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
const root = opts.root;
const usageError = (message) => fail(NAME, message);

// The config's "affected" block is the lowest-precedence layer, loaded from --root (monorepo-aware).
const affectedConfig = projectConfigOrExit(NAME, root).affected ?? {};
const { configDir } = loadStyleProofConfigWithLocation(root);
const graphPath = opts.graph || (affectedConfig.graph && resolveStyleProofConfigPath(affectedConfig.graph, configDir));
const baseRef = opts.base || (opts.changed.length === 0 ? affectedConfig.base : '');

if (!graphPath) usageError('--graph <depcruise.json> is required (or set affected.graph in styleproof.config.json)');
if (!opts.surfaces && !opts.surface.length && !affectedConfig.surfaces) {
  usageError(
    'provide --surfaces <json>, at least one --surface k=path, or affected.surfaces in styleproof.config.json',
  );
}
if (!baseRef && !opts.changed.length) {
  usageError('provide --base <ref>, at least one --changed <path>, or affected.base in styleproof.config.json');
}

// --surfaces replaces the config map wholesale; inline --surface entries merge on top.
const surfaces = opts.surfaces
  ? readJson(NAME, path.resolve(root, opts.surfaces), 'the surfaces map')
  : { ...(affectedConfig.surfaces ?? {}) };
for (const entry of opts.surface) {
  const eq = entry.indexOf('=');
  if (eq <= 0) usageError(`--surface expects key=path, got '${entry}'`);
  surfaces[entry.slice(0, eq)] = entry.slice(eq + 1);
}
for (const [key, value] of Object.entries(surfaces)) {
  if (typeof value !== 'string' || !value) usageError(`surface '${key}' must map to an entry module path`);
}
if (Object.keys(surfaces).length === 0) usageError('the surfaces map is empty — nothing to prove');

const cruise = readJson(NAME, path.resolve(root, graphPath), 'the dependency-cruiser graph');
if (!Array.isArray(cruise?.modules))
  usageError(`${graphPath} has no modules[] — expected dependency-cruiser --output-type json`);
const graph = cruise.modules.flatMap((m) =>
  (m.dependencies ?? []).map((d) => ({ from: m.source, to: d.resolved, dynamic: d.dynamic })),
);
const files = cruise.modules.map((m) => m.source);

let changedFiles = opts.changed;
// Set when the changed-file list is known to be incomplete: the verdict then fails closed.
let incomplete;
if (changedFiles.length === 0) {
  // Contents are read from the working tree, so list changes up to the working tree too: from the
  // merge base (as <ref>...HEAD would) to the files on disk, uncommitted and untracked ones included.
  const mergeBase = spawnSync('git', ['merge-base', baseRef, 'HEAD'], { cwd: root, encoding: 'utf8' });
  if (mergeBase.status !== 0) usageError(`git merge-base ${baseRef} HEAD failed\n${(mergeBase.stderr || '').trim()}`);
  const base = mergeBase.stdout.trim();
  const diff = spawnSync('git', ['diff', '--no-relative', '--name-status', '-z', base], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: GIT_LIST_BYTES,
  });
  if (diff.status !== 0) incomplete = 'the changed files could not be listed';
  const untracked = spawnSync('git', ['ls-files', '--others', '--exclude-standard', '--full-name', '-z', ':/'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: GIT_LIST_BYTES,
  });
  if (untracked.status !== 0) incomplete ??= 'the untracked files could not be listed';
  // An untracked file counts when its kind can change a page (code, a stylesheet, a design
  // config). Other new files, such as this command's own redirected output (`> verdict.json`) or
  // a surfaces map generated in CI, cannot change a page unless changed code imports them.
  // Parse only after both listings succeeded: a Git that fails to start leaves stdout undefined.
  changedFiles = incomplete
    ? []
    : [
        ...changedPathsFromNameStatus(diff.stdout),
        ...untracked.stdout.split('\0').filter((f) => f && isRenderInput(f)),
      ];
  // git prints repo-root-relative paths; the graph is --root-relative. Strip the --root
  // prefix (realpath both sides: macOS temp dirs are symlinked); a file outside --root stays unbounded.
  const toplevel = gitOutput(['rev-parse', '--show-toplevel'], root);
  const realpath = (p) => {
    try {
      return fs.realpathSync(p);
    } catch {
      return path.resolve(p);
    }
  };
  // The dependency graph is this command's own input, often regenerated in the working tree before
  // it runs; it is not app code, so a change to it is not a change to judge. Compare it in git's
  // own coordinates, before --root is applied, so a graph outside --root is recognised too. The
  // surfaces map stays listed: a key mapped to a different entry must not reuse its base map.
  const top = toplevel ? realpath(toplevel) : realpath(root);
  const graphFile = path
    .relative(top, realpath(path.resolve(root, graphPath)))
    .split(path.sep)
    .join('/');
  changedFiles = changedFiles.filter((f) => f !== graphFile);
  if (toplevel) {
    const prefix = path.relative(top, realpath(root)).split(path.sep).join('/');
    if (prefix) changedFiles = changedFiles.map((f) => (f.startsWith(`${prefix}/`) ? f.slice(prefix.length + 1) : f));
  }
}

const readFile = (p) => fs.readFileSync(path.resolve(root, p), 'utf8');
const result = incomplete ? 'all' : affectedSurfaces({ changedFiles, surfaces, graph, files, readFile });
const culprit = result === 'all' && !incomplete ? unboundedStyleChange(changedFiles, readFile) : undefined;
// Otherwise name a changed file the graph does not list: the planner cannot place it.
const listed = new Set(files.map(canonicalPath));
const unlisted = result === 'all' ? changedFiles.find((f) => !listed.has(canonicalPath(f))) : undefined;
const reason =
  incomplete ||
  (culprit && describeUnboundedStyleChange(culprit)) ||
  (unlisted && `${unlisted} is not in the dependency graph`);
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
