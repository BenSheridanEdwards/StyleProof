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
  unboundedStyleChange,
  describeUnboundedStyleChange,
  explainAffectedSurfaces,
  logSafeName,
} from '../dist/affected-surfaces.js';
import { defineCli, exitWhenDrained, fail, readJson } from './cli.mjs';

const NAME = 'styleproof-affected';
// Room for the changed-file and status lists of a large repository (the default is 1 MiB).
const GIT_LIST_BYTES = 256 * 1024 * 1024;

/** Run Git with literal pathspecs, so a path is never read as a pattern. */
const git = (args, cwd) =>
  spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: GIT_LIST_BYTES,
    env: { ...process.env, GIT_LITERAL_PATHSPECS: '1' },
  });

/** The operating system's realpath (Node's own collapses `link/..` before following `link`), or undefined. */
function realpath(p) {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return undefined;
  }
}

/** The records of `git diff --raw -z`: both modes, the status, and its one or two paths. */
function rawRecords(output) {
  const fields = output.split('\0');
  const records = [];
  for (let i = 0; i < fields.length - 1;) {
    const meta = fields[i++];
    if (!meta.startsWith(':')) continue;
    const [oldMode, newMode, , , status] = meta.slice(1).split(' ');
    const count = /^[RC]/.test(status) ? 2 : 1;
    records.push({ modes: [oldMode, newMode], status, paths: fields.slice(i, i + count) });
    i += count;
  }
  return records;
}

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

/** Whether `p` names a StyleProof config file in any folder. */
const isStyleProofConfig = (p) => /(^|\/)styleproof\.config\.[^/]+$/.test(p);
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
const root = realpath(opts.root) ?? path.resolve(opts.root);
/** An input path from `--root` as the operating system opens it: `link/..` climbs from where `link`
 *  points, which a lexical `path.resolve` would not do. */
function fromRoot(file) {
  const abs = path.isAbsolute(file) ? file : `${root}${path.sep}${file}`;
  const cut = abs.lastIndexOf(path.sep);
  const dir = realpath(abs.slice(0, cut) || path.sep);
  return dir ? path.join(dir, abs.slice(cut + 1)) : path.resolve(root, file);
}
const usageError = (message) => fail(NAME, message);

// The config's "affected" block is the lowest-precedence layer, loaded from --root (monorepo-aware).
const affectedConfig = projectConfigOrExit(NAME, root).affected ?? {};
const { configDir, configFile } = loadStyleProofConfigWithLocation(root);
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
  ? readJson(NAME, fromRoot(opts.surfaces), 'the surfaces map')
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

const cruise = readJson(NAME, fromRoot(graphPath), 'the dependency-cruiser graph');
if (!Array.isArray(cruise?.modules))
  usageError(`${graphPath} has no modules[] — expected dependency-cruiser --output-type json`);
const graph = cruise.modules.flatMap((m) =>
  (m.dependencies ?? []).map((d) => ({ from: m.source, to: d.resolved, dynamic: d.dynamic })),
);
const files = cruise.modules.map((m) => m.source);

// Every path the graph places: its modules and their dependency targets.
const inGraph = new Set([...files, ...graph.map((e) => e.to)].filter(Boolean).map(canonicalPath));

// Read against the physical root: `../shared/x` is computed from it, and through a symlinked
// root it would name a different file.
const readRoot = root;
const readFile = (p) => fs.readFileSync(path.resolve(readRoot, p), 'utf8');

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
  const mergeBase = git(['merge-base', baseRef, 'HEAD'], root);
  if (mergeBase.status !== 0) usageError(`git merge-base ${baseRef} HEAD failed\n${(mergeBase.stderr || '').trim()}`);
  const base = mergeBase.stdout.trim();
  // Strip only Git's closing newline: a folder name may end in a space.
  const topRun = git(['rev-parse', '--show-toplevel'], root);
  const top = topRun.status === 0 ? realpath(topRun.stdout.replace(/\n$/, '')) : undefined;
  const prefix = top ? path.relative(top, readRoot).split(path.sep).join('/') : '';
  const isOutside = (p) => p === '..' || p.startsWith('../') || path.isAbsolute(p);
  // Git prints paths from the repository top; the graph's paths are from --root.
  const toRoot = (f) => (prefix ? path.posix.relative(prefix, f) : f);
  const fromTop = (abs) => {
    const dir = realpath(path.dirname(abs)) ?? path.dirname(abs);
    return path
      .relative(top, path.join(dir, path.basename(abs)))
      .split(path.sep)
      .join('/');
  };
  const isSymlink = (abs) => {
    try {
      return fs.lstatSync(abs).isSymbolicLink();
    } catch {
      return false;
    }
  };
  if (!top) failClosed('the repository top could not be found');
  else if (isOutside(prefix)) failClosed('--root is outside the Git worktree, so changed paths cannot be placed in it');
  else {
    // Submodule settings such as `ignore = dirty` must not hide a change inside a submodule.
    const diff = git(['diff', '--no-relative', '--ignore-submodules=none', '--raw', '-z', base, 'HEAD'], top);
    const status = git(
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
      const records = rawRecords(diff.stdout);
      const nameStatus = records.map((r) => [r.status, ...r.paths].join('\0')).join('\0');
      changedFiles = changedPathsFromNameStatus(nameStatus ? `${nameStatus}\0` : '').map(toRoot);
      const touched = records.flatMap((r) => r.paths);

      // 1. Committed: a capture reads the files on disk, so they must be the commit compared. The
      //    graph may be regenerated before this runs (unless a page reads it), and the verdict may
      //    be redirected into an untracked file.
      const fromConfig = !opts.surfaces && affectedConfig.surfaces && configFile;
      const mapFile = opts.surfaces
        ? fromRoot(opts.surfaces)
        : fromConfig
          ? path.join(configDir, configFile)
          : undefined;
      const graphFile = fromRoot(graphPath);
      const graphTop = fromTop(graphFile);
      // The graph is an input like any other when a page imports it, when it is a symlink, or when it
      // also holds the surfaces map or StyleProof settings.
      const graphIsInput =
        isSymlink(graphFile) ||
        inGraph.has(canonicalPath(toRoot(graphTop))) ||
        isStyleProofConfig(graphTop) ||
        (mapFile !== undefined && fromTop(mapFile) === graphTop);
      const dirty = statusEntries(status.stdout).find(
        ({ code, path: p }) => !(p === graphTop && !graphIsInput) && !(code === '??' && isOwnOutput(path.join(top, p))),
      );
      if (dirty) {
        const state = dirty.code === '??' ? 'is not tracked' : 'has uncommitted changes';
        failClosed(`${logSafeName(dirty.path)} ${state}, so a capture would read files this comparison does not list`);
      }

      // 2. Inside --root: the graph places only the package's own files.
      const outside = touched.find((f) => isOutside(toRoot(f)));
      if (outside) failClosed(`${logSafeName(outside)} changed outside --root, so the graph cannot place it`);

      // 3. Under its own name: through a symlink, one file is read under names the graph does not link.
      const link = records.find((r) => r.modes.includes('120000'));
      if (link)
        failClosed(`${logSafeName(link.paths.at(-1))} is a symlink that changed, so it may redirect what a page reads`);
      const aliased = [...inGraph].find((p) => {
        const abs = path.join(readRoot, p);
        const real = realpath(abs);
        if (real === undefined || real === abs) return false;
        // A package manager links installed packages into node_modules; those are never tracked, so
        // their changes are never listed. A link into tracked source (a workspace package) counts.
        return !(p.split('/').includes('node_modules') && real.split(path.sep).includes('node_modules'));
      });
      if (aliased)
        failClosed(`${logSafeName(aliased)} is read through a symlink, so a change may reach it under another name`);

      // 4. Plain data: the surfaces map is a tracked file, unchanged since the base, read under its own
      //    name, and not built by a config that runs code.
      if (fromConfig && !configFile.endsWith('.json')) {
        failClosed(
          `the surfaces map comes from ${logSafeName(configFile)}, which runs code, so what it reads cannot be listed`,
        );
      }
      if (mapFile) {
        const mapName = logSafeName(opts.surfaces || configFile);
        const mapTop = fromTop(mapFile);
        const tracked = git(['ls-files', '--error-unmatch', '--', mapTop], top).status === 0;
        if (isSymlink(mapFile)) failClosed(`${mapName} is a symlink, so the surfaces map may be another file`);
        else if (!tracked) failClosed(`${mapName} is not tracked, so its base version cannot be compared`);
        else if (touched.includes(mapTop)) failClosed(`${mapName} changed, so a capture key may name a different page`);
      }
      const config = touched.find(isStyleProofConfig);
      if (config) failClosed(`${logSafeName(config)} changed, so the settings this run uses may differ`);
    }
  }
}

const result = incomplete ? 'all' : affectedSurfaces({ changedFiles, surfaces, graph, files, readFile });
const culprit = result === 'all' && !incomplete ? unboundedStyleChange(changedFiles, readFile) : undefined;
// Otherwise name a changed file the graph does not list, when the planner gives 'all' only because it
// cannot place such files. The planner places dependency targets too, so a target counts as listed.
const isListed = (f) => inGraph.has(canonicalPath(f));
const unlisted =
  result === 'all' &&
  !incomplete &&
  !culprit &&
  !changedFiles.every(isListed) &&
  affectedSurfaces({ changedFiles: changedFiles.filter(isListed), surfaces, graph, files, readFile }) !== 'all'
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
