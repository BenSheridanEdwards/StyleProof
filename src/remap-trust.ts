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
import { parseConfigRecord, type AffectedConfig } from './config/schema.js';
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
export type CruiseModules = Array<{
  source: string;
  dependencies?: Array<{ resolved: string; dynamic?: boolean; couldNotResolve?: boolean; coreModule?: boolean }>;
}>;

/** An import the graph could not resolve, as its module wrote it. */
export type UnresolvedImport = { from: string; specifier: string };

/**
 * The graph's edges and modules, every path it names as it spells them (modules and targets), and the
 * imports it could not resolve (Node built-ins excluded).
 */
export function graphOf(modules: CruiseModules): {
  graph: ModuleEdge[];
  files: string[];
  graphNames: string[];
  unresolved: UnresolvedImport[];
} {
  const graph = modules.flatMap((m) =>
    (m.dependencies ?? []).map((d) => ({ from: m.source, to: d.resolved, dynamic: d.dynamic })),
  );
  const unresolved = modules.flatMap((m) =>
    (m.dependencies ?? [])
      .filter((d) => d.couldNotResolve && !d.coreModule)
      .map((d) => ({ from: m.source, specifier: d.resolved })),
  );
  const files = modules.map((m) => m.source);
  return { graph, files, graphNames: [...files, ...graph.map((e) => e.to)].filter(Boolean), unresolved };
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

/** Whether `name` names a StyleProof config file, or the selective-remap settings file, in any folder. */
export const isStyleProofConfig = (name: string) => /(^|\/)styleproof\.(config\.[^/]+|affected\.json)$/.test(name);

/** The plain-data file for selective remap's inputs, in the config file's folder. Its name is fixed, so no code chooses it. */
export const AFFECTED_FILE = 'styleproof.affected.json';

/** The `affected` keys that decide what a verdict reads. `selectiveRemap` only turns the feature on. */
export const REMAP_INPUTS = ['surfaces', 'graph', 'base'] as const;
export type RemapInput = (typeof REMAP_INPUTS)[number];

/** The `affected` settings in effect, and where they came from. */
export type AffectedInputs = {
  /** `styleproof.affected.json` over the config file's `affected` block, key by key. */
  affected: AffectedConfig;
  /** `styleproof.affected.json`, when it exists. */
  file?: { file: string; keys: string[] };
  /** The config file, when it runs code, and the inputs it supplies that nothing plainer overrides. */
  fromCode?: { name: string; keys: RemapInput[] };
  /** `styleproof.config.json`, and the inputs it supplies that the plain-data file does not override. */
  fromConfigJson?: { file: string; keys: string[] };
  configDir: string;
  configFile: string | undefined;
};

const runsCode = (configFile: string | undefined) => !!configFile && !configFile.endsWith('.json');

/**
 * What the config file supplies that `styleproof.affected.json` does not override. A config that runs
 * code is recorded for its inputs only; a JSON config, vouched for by its file, for its switch too.
 */
function configSupplies(
  configAffected: AffectedConfig | undefined,
  fromFile: AffectedConfig | undefined,
  configFile: string | undefined,
): { codeKeys: RemapInput[]; jsonKeys: string[] } {
  const supplies = (k: keyof AffectedConfig) => configAffected?.[k] !== undefined && fromFile?.[k] === undefined;
  const inputs = REMAP_INPUTS.filter(supplies);
  if (!configFile) return { codeKeys: [], jsonKeys: [] };
  if (runsCode(configFile)) return { codeKeys: inputs, jsonKeys: [] };
  return { codeKeys: [], jsonKeys: [...inputs, ...(supplies('selectiveRemap') ? ['selectiveRemap'] : [])] };
}

/**
 * Selective remap's settings: `styleproof.affected.json` in the config folder over the config file's
 * `affected` block. A config that runs code may supply `selectiveRemap` only; any other input it
 * supplies is recorded in `fromCode`, and the trust checks turn the verdict into `all`.
 */
export function loadAffectedInputs(
  configAffected: AffectedConfig | undefined,
  configDir: string,
  configFile: string | undefined,
): AffectedInputs | { error: string } {
  const file = path.join(configDir, AFFECTED_FILE);
  let fromFile: AffectedConfig | undefined;
  if (fs.existsSync(file) || isSymlink(file)) {
    const read = readJsonFile(file, AFFECTED_FILE);
    if ('error' in read) return { error: `${AFFECTED_FILE} is unusable: ${read.error}` };
    try {
      const parsed = parseConfigRecord({ affected: read.value }, AFFECTED_FILE).affected ?? {};
      // Only the keys it sets: the schema also lists omitted keys, as undefined.
      fromFile = Object.fromEntries(Object.entries(parsed).filter(([, v]) => v !== undefined));
    } catch (error) {
      return { error: `${AFFECTED_FILE} is unusable: ${(error as Error).message}` };
    }
  }
  const affected: AffectedConfig = { ...configAffected };
  Object.assign(affected, fromFile);
  const { codeKeys, jsonKeys } = configSupplies(configAffected, fromFile, configFile);
  return {
    affected,
    ...(fromFile ? { file: { file, keys: Object.keys(fromFile) } } : {}),
    ...(codeKeys.length ? { fromCode: { name: configFile!, keys: codeKeys } } : {}),
    ...(jsonKeys.length ? { fromConfigJson: { file: path.join(configDir, configFile!), keys: jsonKeys } } : {}),
    configDir,
    configFile,
  };
}

/**
 * The plain-data settings files that supply something in effect, for the trust checks.
 * `affected.json` counts when it supplies any of `keys`; `styleproof.config.json` likewise.
 */
export function settingsFilesInEffect(
  inputs: AffectedInputs,
  keys: readonly string[],
): Array<{ file: string; name: string }> {
  const used = (supplied: readonly string[]) => supplied.some((k) => keys.includes(k));
  return [
    ...(inputs.file && used(inputs.file.keys) ? [{ file: inputs.file.file, name: AFFECTED_FILE }] : []),
    ...(inputs.fromConfigJson && used(inputs.fromConfigJson.keys)
      ? [{ file: inputs.fromConfigJson.file, name: inputs.configFile! }]
      : []),
  ];
}

/** Where the surfaces map comes from, for the trust checks. */
export type SurfacesSource =
  /** A JSON file: `--surfaces`, `affected.surfaces` as a path, or the plain-data file holding an inline map. */
  | { kind: 'file'; file: string; name: string }
  /** Inline entries the trust checks cannot place in a file: `--surface` flags, or a config that runs code. */
  | { kind: 'inline' };

export type SurfacesLoad = { surfaces: Record<string, string>; source: SurfacesSource } | { error: string };

/**
 * Parse a JSON file, or say why it cannot be read. Only a regular file is opened: reading a named
 * pipe or a device would wait for a writer that never comes.
 */
function readJsonFile(file: string, name: string): { value: unknown } | { error: string } {
  try {
    if (!fs.statSync(file).isFile()) return { error: `${name} is not a regular file` };
    return { value: JSON.parse(fs.readFileSync(file, 'utf8')) as unknown };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

/** Read a JSON surfaces map from `file`, or say why it cannot be used. */
function readSurfacesFile(file: string, declared: string): { map: Record<string, string> } | { error: string } {
  const read = readJsonFile(file, declared);
  if ('error' in read) return { error: `affected.surfaces file unreadable (${declared}): ${read.error}` };
  const parsed = read.value;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { error: `affected.surfaces file ${declared} must hold an object of capture key → entry module path` };
  }
  const bad = Object.entries(parsed).find(([, value]) => typeof value !== 'string' || !value);
  if (bad) return { error: `surface '${bad[0]}' must map to an entry module path` };
  return { map: parsed as Record<string, string> };
}

/**
 * The `affected.surfaces` map in effect and its source. A string is the path of a JSON map, resolved
 * from the config file's folder; an object is an inline map in the file that supplied it.
 */
export function loadAffectedSurfaces(inputs: AffectedInputs): SurfacesLoad {
  const { configDir, configFile } = inputs;
  const declared = inputs.affected.surfaces;
  if (typeof declared === 'string') {
    const file = openedPath(declared, configDir);
    const read = readSurfacesFile(file, declared);
    if ('error' in read) return read;
    const name = path.isAbsolute(declared) ? posix(path.relative(configDir, declared)) : declared;
    return { surfaces: read.map, source: { kind: 'file', file, name } };
  }
  const surfaces = { ...(declared ?? {}) };
  if (!declared) return { surfaces, source: { kind: 'inline' } };
  if (inputs.file?.keys.includes('surfaces')) {
    return { surfaces, source: { kind: 'file', file: inputs.file.file, name: AFFECTED_FILE } };
  }
  if (!configFile || runsCode(configFile)) return { surfaces, source: { kind: 'inline' } };
  return { surfaces, source: { kind: 'file', file: path.join(configDir, configFile), name: configFile } };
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
  /** Imports the graph could not resolve; any one of them may name a file a page reaches. */
  unresolved?: UnresolvedImport[];
  surfaces: SurfacesSource;
  /** Inputs in effect from a config that runs code (after flags and the plain-data file). */
  fromCode?: { name: string; keys: readonly string[] };
  /** The plain-data settings files (`styleproof.affected.json`, `styleproof.config.json`) an input in effect comes from. */
  settingsFiles?: Array<{ file: string; name: string }>;
};

/**
 * Why an unresolved import makes the verdict `all`, and what the reader can do about it. The reason does
 * not guess what the import is: `virtual:theme` may be a bundler virtual module or a tsconfig alias.
 */
function unresolvedReason({ from, specifier }: UnresolvedImport): string {
  return `${logSafeName(from)} imports ${logSafeName(specifier)}, which the graph could not resolve, so a page may reach a changed file through it unseen; every surface is re-captured while it stays unresolved. If it is a path alias, give dependency-cruiser your tsConfig or webpackConfig; a bundler virtual module or a URL never resolves`;
}

/**
 * Why a scoped verdict cannot be trusted, or undefined. Checks, in order: every change is inside the
 * capture root; nothing is read through a symlink; no input comes from a config that runs code; the
 * surfaces map and the plain-data settings file are tracked files inside the root, not symlinks, and
 * unchanged since the base; no StyleProof config changed.
 */
export function remapDistrust(input: RemapTrustInput): string | undefined {
  const { root, prefix, records } = input;
  const touched = records.flatMap((r) => r.paths);

  const outside = touched.find((f) => isOutside(rootRelative(prefix, f)));
  if (outside) return `${logSafeName(outside)} changed outside the capture root, so the graph cannot place it`;

  const link = records.find((r) => r.modes.includes('120000'));
  if (link) return `${logSafeName(link.paths.at(-1)!)} is a symlink that changed, so it may redirect what a page reads`;
  const lost = input.unresolved?.[0];
  if (lost) return unresolvedReason(lost);
  for (const name of input.graphNames) {
    const alias = aliasOf(root, name);
    if (alias) return `${logSafeName(name)} ${alias}`;
  }

  if (input.fromCode?.keys.length) {
    const name = logSafeName(input.fromCode.name);
    const keys = input.fromCode.keys.map((k) => `affected.${k}`).join(' and ');
    return `${name} runs code, so selective remap cannot trust its ${keys}; move the affected block from ${name} to ${AFFECTED_FILE}`;
  }
  const plainFile = plainFileDistrust(input, touched);
  if (plainFile) return plainFile;

  const config = touched.find(isStyleProofConfig);
  if (config) return `${logSafeName(config)} changed, so the settings this run uses may differ`;
  return undefined;
}

/** Why the surfaces map or the plain-data settings file cannot be trusted, or undefined. */
function plainFileDistrust(input: RemapTrustInput, touched: string[]): string | undefined {
  const { top, prefix } = input;
  const plain: Array<{ file: string; name: string; what: string; changed: string }> = [];
  if (input.surfaces.kind === 'file') {
    plain.push({
      ...input.surfaces,
      what: 'the surfaces map',
      changed: 'a capture key may name a different page',
    });
  }
  for (const settings of input.settingsFiles ?? []) {
    if (plain.some((p) => p.file === settings.file)) continue;
    plain.push({ ...settings, what: 'the selective-remap settings', changed: 'the settings this run uses may differ' });
  }
  for (const { file, name: raw, what, changed } of plain) {
    const name = logSafeName(raw);
    const fileTop = topRelative(top, file);
    if (isSymlink(file)) return `${name} is a symlink, so ${what} may be another file`;
    if (isOutside(rootRelative(prefix, fileTop))) return `${name} is outside the capture root`;
    if (runGit(['ls-files', '--error-unmatch', '--', fileTop], top).status !== 0) {
      return `${name} is not tracked, so its base version cannot be compared`;
    }
    if (touched.includes(fileTop)) return `${name} changed, so ${changed}`;
  }
  return undefined;
}

/** The Next config names Next reads (`next.config.cjs` too, though Next ignores it, since reading more only widens). */
const NEXT_CONFIGS = ['next.config.js', 'next.config.mjs', 'next.config.cjs', 'next.config.ts', 'next.config.mts'];

/** `pageExtensions: [ 'a', "b", ]`, followed by the end of its property. Quoted keys are allowed. */
const PAGE_EXTENSIONS_LIST = /(['"]?)\bpageExtensions\1\s*:\s*\[([^\]]*)\](?=\s*[,}])/g;
const PLAIN_STRING = /^(['"])([^'"\\`$\n]*)\1$/;

const NOT_WRAPPERS = 'so selective remap cannot tell which files are Next wrappers such as _app and layout';

/** The strings a config's `pageExtensions` lists, or undefined when any mention is not a plain array of strings. */
function plainPageExtensions(src: string): string[] | undefined {
  const lists = [...src.matchAll(PAGE_EXTENSIONS_LIST)];
  if ((src.match(/\bpageExtensions\b/g)?.length ?? 0) !== lists.length) return undefined;

  // One trailing comma leaves an empty last item; any other empty item is not a plain list.
  const items = lists.flatMap((m) => {
    const parts = m[2]!.split(',').map((item) => item.trim());
    return parts.at(-1) === '' && parts.length > 1 ? parts.slice(0, -1) : parts;
  });
  const values = items.map((item) => PLAIN_STRING.exec(item)?.[2]);
  return values.every((v) => v !== undefined) ? (values as string[]) : undefined;
}

/** One Next config's `pageExtensions`, or why it cannot be read as plain data. */
function configPageExtensions(file: string, name: string): string[] | { reason: string } {
  let src: string;
  try {
    if (!fs.statSync(file).isFile()) return { reason: `${name} is not a regular file, ${NOT_WRAPPERS}` };
    src = fs.readFileSync(file, 'utf8');
  } catch {
    return { reason: `${name} could not be read, ${NOT_WRAPPERS}` };
  }

  return (
    plainPageExtensions(src) ?? {
      reason: `${name} sets pageExtensions in a form selective remap cannot read without running it, ${NOT_WRAPPERS}; write pageExtensions as a plain array of strings`,
    }
  );
}

/**
 * The `pageExtensions` the Next config at the capture root lists, read as text and never run, so that
 * selective remap knows `pages/_app.page.tsx` as a wrapper. A config that mentions `pageExtensions` in
 * any other form than a plain array of string literals gives a reason too: the verdict is `all`.
 */
export function nextPageExtensions(root: string): { extensions: string[]; reason?: string } {
  const extensions: string[] = [];
  for (const name of NEXT_CONFIGS) {
    const file = path.join(root, name);
    if (!fs.existsSync(file) && !isSymlink(file)) continue;
    const read = configPageExtensions(file, name);
    if (!Array.isArray(read)) return { extensions: [], ...read };
    extensions.push(...read);
  }
  return { extensions };
}

const UNDER_ANOTHER_NAME = 'so a change may reach it under another name';

/**
 * Why a graph name may reach a file under another name, or undefined. Blunt by decision: the planner
 * keys names as spelled and Git lists one spelling, so a name must be the one path from the capture
 * root to its file. An absolute name, a backslash (a separator on Windows), a `:` (a drive on Windows, as
 * in `C:src/x.js`), a `..` or `.` segment, a symlink anywhere on the path (installed packages included), or
 * a spelling that differs from the name on disk (such as its case) is refused.
 */
function aliasOf(root: string, name: string): string | undefined {
  if (!name) return undefined;
  if (path.isAbsolute(name)) return `is an absolute path in the graph, ${UNDER_ANOTHER_NAME}`;
  const abs = `${root}${path.sep}${name}`;
  if (linkOnPath(abs)) return `is read through a symlink, ${UNDER_ANOTHER_NAME}`;
  if (name.includes('\\')) return `has a backslash, which Windows reads as a separator, ${UNDER_ANOTHER_NAME}`;
  if (name.includes(':')) return `has a ':', which can make it a Windows drive name, ${UNDER_ANOTHER_NAME}`;
  const segments = name.split('/');
  if (segments.some((s) => s === '..' || s === '.' || s === ''))
    return `is not one plain path from the capture root (it has a '..', '.' or empty segment), ${UNDER_ANOTHER_NAME}`;
  const real = osRealpath(abs);
  if (real !== undefined && real !== path.join(root, name)) {
    return `is spelled ${logSafeName(posix(path.relative(root, real)))} on disk, ${UNDER_ANOTHER_NAME}`;
  }
  return undefined;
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
