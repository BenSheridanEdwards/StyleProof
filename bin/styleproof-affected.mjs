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
  logSafeName,
  explainAffectedSurfaces,
} from '../dist/affected-surfaces.js';
import { defineCli, exitWhenDrained, fail, gitOutput, readJson } from './cli.mjs';

const NAME = 'styleproof-affected';
// Room for the changed and untracked file lists of a large repository (the default is 1 MiB).
const GIT_LIST_BYTES = 256 * 1024 * 1024;

const gitList = (args, cwd) => spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: GIT_LIST_BYTES });

/** The paths `git diff --name-status -z` reports as deleted, and each rename's source by its destination. */
function deletionsAndRenames(output) {
  const fields = output.split('\0');
  const deleted = new Set();
  const renamedFrom = new Map();
  for (let i = 0; i < fields.length - 1;) {
    const status = fields[i++];
    if (status === 'D') deleted.add(fields[i]);
    if (status?.startsWith('R')) renamedFrom.set(fields[i + 1], fields[i]);
    if (status) i += /^[RC]/.test(status) ? 2 : 1;
  }
  return { deleted, renamedFrom };
}

/** Whether `file` (from the repository top) differs between `base` and HEAD, or cannot be told. */
function committedChange(base, file, top) {
  const r = spawnSync('git', ['diff', '--quiet', '--no-renames', base, 'HEAD', '--', file], {
    cwd: top,
    env: { ...process.env, GIT_LITERAL_PATHSPECS: '1' },
  });
  return r.status !== 0;
}

/** The mode and object of `file` in commit `base`, or undefined when it has no such entry. */
function baseEntry(base, file, top) {
  const r = spawnSync('git', ['ls-tree', '-z', '--full-tree', base, '--', file], {
    cwd: top,
    encoding: 'utf8',
    env: { ...process.env, GIT_LITERAL_PATHSPECS: '1' },
  });
  // A file name may itself hold a tab: the record splits at its first one only.
  const record = (r.status === 0 ? r.stdout : '').split('\0')[0];
  const tab = record.indexOf('\t');
  const meta = tab < 0 ? '' : record.slice(0, tab);
  const name = tab < 0 ? undefined : record.slice(tab + 1);
  const [mode, , oid] = meta.split(' ');
  return name === file ? { mode, oid } : undefined;
}

/** A file removed from the index but still on disk (`git rm --cached`, or a staged rename's source)
 *  is listed both as removed and as untracked. When it is a regular file with the merge base's bytes, and was one there too
 *  (a symlink's object is its target's name), no page changed: count it in neither list. */
function unchangedOnDisk(base, removed, untracked, top) {
  const same = (f) => {
    const entry = baseEntry(base, f, top);
    if (!entry?.mode?.startsWith('100')) return false;
    let stat;
    try {
      stat = fs.lstatSync(path.join(top, f));
    } catch {
      return false;
    }
    return stat.isFile() && gitOutput(['hash-object', '--', f], top) === entry.oid;
  };
  return new Set(untracked.filter((f) => removed.has(f) && same(f)));
}

/** `file` (resolved from `root`) as a path from the repository top, in Git's `/` form. */
function fromTop(top, root, file, realpath) {
  return path
    .relative(top, realpath(path.resolve(root, file)))
    .split(path.sep)
    .join('/');
}

/** Every name `file` is read through, from the repository top in Git's `/` form: the path given
 *  and each file symlink it passes through to the file it ends at. Folders are resolved. */
function linkChain(top, root, file, realpath) {
  const names = [];
  let at = path.resolve(root, file);
  for (let hops = 0; hops < 40; hops++) {
    const named = path.join(realpath(path.dirname(at)), path.basename(at));
    names.push(path.relative(top, named).split(path.sep).join('/'));
    if (!isSymlink(named)) break;
    // Join without normalising: `alias/..` must climb from where `alias` really points.
    const target = fs.readlinkSync(named);
    at = path.isAbsolute(target) ? target : `${path.dirname(named)}${path.sep}${target}`;
  }
  return names;
}

function isSymlink(file) {
  try {
    return fs.lstatSync(file).isSymbolicLink();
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
// Every path the graph places: its modules and their dependency targets.
const inGraph = new Set([...files, ...graph.map((e) => e.to)].filter(Boolean).map(canonicalPath));

let changedFiles = opts.changed;
// Set when the verdict must be 'all' whatever the graph says: the changed-file list is incomplete,
// or the surfaces map itself changed. Its text is the verdict's reason.
let incomplete;
if (changedFiles.length === 0) {
  // Contents are read from the working tree, so list changes up to the working tree too: from the
  // merge base (as <ref>...HEAD would) to the files on disk, uncommitted and untracked ones included.
  const mergeBase = spawnSync('git', ['merge-base', baseRef, 'HEAD'], { cwd: root, encoding: 'utf8' });
  if (mergeBase.status !== 0) usageError(`git merge-base ${baseRef} HEAD failed\n${(mergeBase.stderr || '').trim()}`);
  const base = mergeBase.stdout.trim();
  // git prints repo-root-relative paths; the graph is --root-relative. Strip the --root
  // prefix (realpath both sides: macOS temp dirs are symlinked).
  // Strip only Git's closing newline: a folder name may end in a space.
  const topRun = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: root, encoding: 'utf8' });
  const toplevel = topRun.status === 0 ? topRun.stdout.replace(/\n$/, '') || undefined : undefined;
  if (!toplevel) incomplete = 'the repository top could not be found';
  // Submodule settings such as `ignore = dirty` must not hide an edit inside a submodule.
  const diff = gitList(['diff', '--no-relative', '--ignore-submodules=none', '--name-status', '-z', base], root);
  if (diff.status !== 0) incomplete ??= 'the changed files could not be listed';
  // From the repository top with no pathspec, so a setting such as GIT_LITERAL_PATHSPECS cannot narrow it.
  const untracked = toplevel && gitList(['ls-files', '--others', '--exclude-standard', '-z'], toplevel);
  if (untracked?.status !== 0) incomplete ??= 'the untracked files could not be listed';
  // An untracked file counts when its kind can change a page (code, a stylesheet, a design
  // config). Other new files, such as this command's own redirected output (`> verdict.json`),
  // cannot change a page unless changed code imports them.
  // Parse only after both listings succeeded: a Git that fails to start leaves stdout undefined.
  let deleted;
  let renamedFrom = new Map();
  let same = new Set();
  if (!incomplete) {
    const allNew = untracked.stdout.split('\0').filter(Boolean);
    // Git lists an untracked nested repository as one folder entry, so its files cannot be judged.
    const nested = allNew.find((f) => f.endsWith('/'));
    if (nested)
      incomplete = `${logSafeName(nested)} is an untracked nested repository, so its files could not be listed`;
    ({ deleted, renamedFrom } = deletionsAndRenames(diff.stdout));
    // A path gone from the index (deleted, or a rename's source) that is back on disk was in the
    // base, so a page may still read it: it counts whatever its kind, unless its bytes are the base's.
    const removed = new Set([...deleted, ...renamedFrom.values()]);
    same = unchangedOnDisk(base, removed, allNew, toplevel);
    // A file committed since the base but then removed from the index only (`git rm --cached`) has no
    // record in the diff, as it is in neither the base nor the index; it is in HEAD, so it counts too.
    const others = allNew.filter((f) => !isRenderInput(f) && !removed.has(f));
    const headFiles = others.length
      ? gitList(['ls-tree', '-r', '-z', '--name-only', '--full-tree', 'HEAD'], toplevel)
      : undefined;
    if (headFiles && headFiles.status !== 0) incomplete ??= 'the committed files could not be listed';
    const inHead = new Set(headFiles?.status === 0 ? headFiles.stdout.split('\0') : []);
    const newFiles = allNew.filter((f) => isRenderInput(f) || removed.has(f) || inHead.has(f));
    const listed = [...changedPathsFromNameStatus(diff.stdout), ...newFiles].filter((f) => !same.has(f));
    changedFiles = [...new Set(listed)];
  }
  // The operating system's realpath: Node's own collapses `link/..` before following `link`.
  const realpath = (p) => {
    try {
      return fs.realpathSync.native(p);
    } catch {
      return path.resolve(p);
    }
  };
  const top = toplevel ? realpath(toplevel) : realpath(root);
  const prefix = toplevel ? path.relative(top, realpath(root)).split(path.sep).join('/') : '';
  // Rebase every repository path onto --root: an outside file becomes `../shared/x`, so it can
  // never be read as the root's own `shared/x`.
  const rebases = prefix && prefix !== '..' && !prefix.startsWith('../');
  const onRoot = (f) => (rebases ? path.posix.relative(prefix, f) : f);
  // The dependency graph is this command's own input, often regenerated in the working tree just
  // before it runs. Skip that uncommitted regeneration only: a committed change is judged as on
  // `main`, and so is a graph that is a symlink or that the graph itself lists as a page's input.
  const graphFile = fromTop(top, root, graphPath, realpath);
  if (
    !isSymlink(path.resolve(root, graphPath)) &&
    !inGraph.has(canonicalPath(onRoot(graphFile))) &&
    !committedChange(base, graphFile, top)
  ) {
    changedFiles = changedFiles.filter((f) => f !== graphFile);
  }
  // A file renamed onto the graph path was removed from where the app read it, whether or not the
  // graph is skipped: keep its old path, unless it is back on disk with the base's bytes.
  const source = renamedFrom.get(graphFile);
  if (source && !same.has(source)) changedFiles = [...new Set([...changedFiles, source])];
  // A changed surfaces map may point a key at a different page, whatever imports the map. Git may
  // list the map by any name it is read through, so check each symlink on the way too. A map from
  // the config file's `affected.surfaces` lives in that file.
  const surfacesSource =
    opts.surfaces || (affectedConfig.surfaces && configFile ? path.join(configDir, configFile) : undefined);
  const surfacesFiles = surfacesSource
    ? [fromTop(top, root, surfacesSource, realpath), ...linkChain(top, root, surfacesSource, realpath)]
    : [];
  if (surfacesFiles.some((f) => changedFiles.includes(f))) {
    incomplete ??= `${logSafeName(opts.surfaces || configFile)} changed, so a capture key may name a different page`;
  }
  // Any other changed symlink, such as a repointed folder link, can redirect what a page or the
  // surfaces map reads under names the graph does not list.
  const changedLink = changedFiles.find((f) => isSymlink(path.join(top, f)));
  if (changedLink)
    incomplete ??= `${logSafeName(changedLink)} is a symlink that changed, so it may redirect what a page reads`;
  changedFiles = changedFiles.map(onRoot);
}

// Read against the physical root: `../shared/x` was computed from it, and through a symlinked
// root it would name a different file.
const readRoot = (() => {
  try {
    return fs.realpathSync(root);
  } catch {
    return root;
  }
})();
const readFile = (p) => fs.readFileSync(path.resolve(readRoot, p), 'utf8');
const result = incomplete ? 'all' : affectedSurfaces({ changedFiles, surfaces, graph, files, readFile });
const culprit = result === 'all' && !incomplete ? unboundedStyleChange(changedFiles, readFile) : undefined;
// Otherwise name a changed file the graph does not list, when the planner gives 'all' only because it
// cannot place such files. The planner places dependency targets too, so a target counts as listed.
const isListed = (f) => inGraph.has(canonicalPath(f));
const unlisted =
  result === 'all' &&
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
