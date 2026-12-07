/**
 * When selective remap may trust a verdict (#1446, #1485, #1487, #1491, #1492, #1494). Over-capture
 * is the only acceptable cost of doubt, so the rule is strict: a scoped verdict needs everything it
 * reads to be committed, inside the capture root, read under its own name and declared in plain
 * data. Each check returns the one-line reason that makes the verdict `all`, or undefined.
 */
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { logSafeName } from './affected-surfaces.js';
import { openedStyleProofConfigPath } from './config/load.js';
import type { AffectedConfig } from './config/schema.js';
import type { ModuleEdge } from './affected-surfaces.js';

// Room for the changed-file and status lists of a large repository (the default is 1 MiB).
const GIT_LIST_BYTES = 256 * 1024 * 1024;

/** Run Git with literal pathspecs, so a path is never read as a pattern. */
export function runGit(args: string[], cwd: string): SpawnSyncReturns<string> {
  return spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: GIT_LIST_BYTES,
    env: { ...process.env, GIT_LITERAL_PATHSPECS: '1' },
  });
}

/** The operating system's realpath (Node's own collapses `link/..` before following `link`), or undefined. */
export function osRealpath(p: string): string | undefined {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return undefined;
  }
}

/** `file` as the operating system opens it from `dir`: `link/..` climbs from where `link` points. */
export function openedPath(file: string, dir: string): string {
  return openedStyleProofConfigPath(file, dir);
}

function isSymlink(abs: string): boolean {
  try {
    return fs.lstatSync(abs).isSymbolicLink();
  } catch {
    return false;
  }
}

const isOutside = (rel: string) => rel === '..' || rel.startsWith('../') || path.isAbsolute(rel);
const posix = (p: string) => p.split(path.sep).join('/');

/** One record of `git diff --raw -z`: both modes, the status, and its one or two paths. */
export type DiffRecord = { modes: [string, string]; status: string; paths: string[] };

export function parseRawDiff(output: string): DiffRecord[] {
  const fields = output.split('\0');
  const records: DiffRecord[] = [];
  for (let i = 0; i < fields.length - 1;) {
    const meta = fields[i++]!;
    if (!meta.startsWith(':')) continue;
    const [oldMode = '', newMode = '', , , status = ''] = meta.slice(1).split(' ');
    const count = /^[RC]/.test(status) ? 2 : 1;
    records.push({ modes: [oldMode, newMode], status, paths: fields.slice(i, i + count) });
    i += count;
  }
  return records;
}

/** The records as `git diff --name-status -z` output, for `changedPathsFromNameStatus`. */
export function nameStatusOf(records: DiffRecord[]): string {
  return records.map((r) => `${[r.status, ...r.paths].join('\0')}\0`).join('');
}

/** A dependency-cruiser module list. */
export type CruiseModules = Array<{ source: string; dependencies?: Array<{ resolved: string; dynamic?: boolean }> }>;

/** The graph's edges and modules, and every path it names as it spells them (modules and targets). */
export function graphOf(modules: CruiseModules): { graph: ModuleEdge[]; files: string[]; graphNames: string[] } {
  const graph = modules.flatMap((m) =>
    (m.dependencies ?? []).map((d) => ({ from: m.source, to: d.resolved, dynamic: d.dynamic })),
  );
  const files = modules.map((m) => m.source);
  return { graph, files, graphNames: [...files, ...graph.map((e) => e.to)].filter(Boolean) };
}

/** Where the physical capture root sits in its repository, or why that cannot be established. */
export type RootPlacement = { top: string; prefix: string } | { reason: string };

export function placeRoot(root: string): RootPlacement {
  // Strip only Git's closing newline: a folder name may end in a space.
  const run = runGit(['rev-parse', '--show-toplevel'], root);
  const top = run.status === 0 ? osRealpath(run.stdout.replace(/\n$/, '')) : undefined;
  if (!top) return { reason: 'the repository top could not be found' };
  const prefix = posix(path.relative(top, root));
  if (isOutside(prefix))
    return { reason: 'the capture root is outside the Git worktree, so changed paths cannot be placed in it' };
  return { top, prefix };
}

/** A Git path (from the repository top) as a path from the capture root. */
export function rootRelative(prefix: string, file: string): string {
  return prefix ? path.posix.relative(prefix, file) : file;
}

/** `abs` as a path from the repository top, folders resolved, the last name kept as given. */
export function topRelative(top: string, abs: string): string {
  const dir = osRealpath(path.dirname(abs)) ?? path.dirname(abs);
  return posix(path.relative(top, path.join(dir, path.basename(abs))));
}

/** Whether `name` names a StyleProof config file in any folder. */
export const isStyleProofConfig = (name: string) => /(^|\/)styleproof\.config\.[^/]+$/.test(name);

/** Where the surfaces map comes from, for the trust checks. */
export type SurfacesSource =
  /** A JSON file: `--surfaces`, `affected.surfaces` as a path, or `styleproof.config.json` holding an inline map. */
  | { kind: 'file'; file: string; name: string }
  /** An inline map in a config that runs code. */
  | { kind: 'code'; name: string }
  /** Only inline `--surface` entries. */
  | { kind: 'inline' };

export type SurfacesLoad = { surfaces: Record<string, string>; source: SurfacesSource } | { error: string };

/** Read a JSON surfaces map from `file`, or say why it cannot be used. */
function readSurfacesFile(file: string, declared: string): { map: Record<string, string> } | { error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    return { error: `affected.surfaces file unreadable (${declared}): ${(error as Error).message}` };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { error: `affected.surfaces file ${declared} must hold an object of capture key → entry module path` };
  }
  const bad = Object.entries(parsed).find(([, value]) => typeof value !== 'string' || !value);
  if (bad) return { error: `surface '${bad[0]}' must map to an entry module path` };
  return { map: parsed as Record<string, string> };
}

/**
 * The `affected.surfaces` map and its source. A string is the path of a JSON map, resolved from the
 * config file's folder; an object is an inline map, trusted only in `styleproof.config.json`.
 */
export function loadAffectedSurfaces(
  affected: AffectedConfig | undefined,
  configDir: string,
  configFile: string | undefined,
): SurfacesLoad {
  const declared = affected?.surfaces;
  if (typeof declared === 'string') {
    const file = openedPath(declared, configDir);
    const read = readSurfacesFile(file, declared);
    if ('error' in read) return read;
    const name = path.isAbsolute(declared) ? posix(path.relative(configDir, declared)) : declared;
    return { surfaces: read.map, source: { kind: 'file', file, name } };
  }
  const surfaces = { ...(declared ?? {}) };
  if (!declared || !configFile) return { surfaces, source: { kind: 'inline' } };
  const source: SurfacesSource = configFile.endsWith('.json')
    ? { kind: 'file', file: path.join(configDir, configFile), name: configFile }
    : { kind: 'code', name: configFile };
  return { surfaces, source };
}

export type RemapTrustInput = {
  /** Physical capture root. */
  root: string;
  top: string;
  prefix: string;
  /** The committed changes, base to head. */
  records: DiffRecord[];
  /** Every path the graph names, modules and dependency targets, as the graph spells them. */
  graphNames: string[];
  surfaces: SurfacesSource;
};

/**
 * Why a scoped verdict cannot be trusted, or undefined. Checks, in order: every change is inside the
 * capture root; nothing is read through a symlink; the surfaces map is a tracked file inside the root,
 * not a symlink, unchanged since the base, and not built by code; no StyleProof config changed.
 */
export function remapDistrust(input: RemapTrustInput): string | undefined {
  const { root, top, prefix, records } = input;
  const touched = records.flatMap((r) => r.paths);

  const outside = touched.find((f) => isOutside(rootRelative(prefix, f)));
  if (outside) return `${logSafeName(outside)} changed outside the capture root, so the graph cannot place it`;

  const link = records.find((r) => r.modes.includes('120000'));
  if (link) return `${logSafeName(link.paths.at(-1)!)} is a symlink that changed, so it may redirect what a page reads`;
  const aliased = input.graphNames.find((name) => readThroughLink(root, top, name));
  if (aliased) return `${logSafeName(aliased)} is read through a symlink, so a change may reach it under another name`;

  const source = input.surfaces;
  if (source.kind === 'code') {
    return `the surfaces map is written inline in ${logSafeName(source.name)}, which runs code; put the surfaces map in a JSON file and point affected.surfaces at it`;
  }
  if (source.kind === 'file') {
    const name = logSafeName(source.name);
    const mapTop = topRelative(top, source.file);
    if (isSymlink(source.file)) return `${name} is a symlink, so the surfaces map may be another file`;
    if (isOutside(rootRelative(prefix, mapTop))) return `${name} is outside the capture root`;
    if (runGit(['ls-files', '--error-unmatch', '--', mapTop], top).status !== 0) {
      return `${name} is not tracked, so its base version cannot be compared`;
    }
    if (touched.includes(mapTop)) return `${name} changed, so a capture key may name a different page`;
  }

  const config = touched.find(isStyleProofConfig);
  if (config) return `${logSafeName(config)} changed, so the settings this run uses may differ`;
  return undefined;
}

/**
 * Whether a graph name opens a different file than its spelling says: through a symlink, or through
 * `link/..`. A name that cannot be opened counts when a symlink lies on its path (a link whose target
 * is gone). Installed packages that a package manager links in are exempt: they are never tracked,
 * so their changes are never listed. A link from `node_modules` into tracked source still counts.
 */
function readThroughLink(root: string, top: string, name: string): boolean {
  if (!name) return false;
  const abs = path.isAbsolute(name) ? name : `${root}${path.sep}${name}`;
  const spelled = path.resolve(abs);
  const real = osRealpath(abs);
  if (real === undefined) return linkOnPath(abs);
  if (real === spelled) return false;
  const installed = (p: string) => posix(path.relative(top, p)).split('/').includes('node_modules');
  const realFromTop = posix(path.relative(top, real));
  return !(posix(name).split('/').includes('node_modules') && (isOutside(realFromTop) || installed(real)));
}

/** Whether any existing component of `abs`, as spelled, is a symlink. */
function linkOnPath(abs: string): boolean {
  // Windows takes either separator; elsewhere a backslash is part of a name.
  const parts = abs.split(process.platform === 'win32' ? /[\\/]/ : '/');
  for (let i = 2; i <= parts.length; i++) {
    const prefix = parts.slice(0, i).join(path.sep);
    if (!prefix) continue;
    try {
      if (fs.lstatSync(prefix).isSymbolicLink()) return true;
    } catch {
      return false;
    }
  }
  return false;
}
