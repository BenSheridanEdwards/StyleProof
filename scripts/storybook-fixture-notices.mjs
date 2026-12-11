// Third-party notices for the recorded Storybook builds (scripts/build-storybook-fixtures.mjs).
// A preview bundle holds code from the packages Vite bundled and from the packages those
// packages had already bundled into their own dist files. Each licence is read from the package:
// the installed copy, or, for an already-bundled package, the release `npm pack` fetches for the
// range its bundling package declares. A package that ships no licence text gets the text from
// its own repository at the release tag, and the notice says so. Needs the network.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const LICENCE_FILE = /^(?:licen[cs]e|copying|notice)(?:[.-].*)?$/i;
// esbuild and tsup keep each bundled file's path as a comment: `// ../node_modules/<package>/…`.
const BUNDLED_PATH = /^\s*\/\/ (?:\.\.\/)*node_modules\/((?:@[^/\s]+\/)?[^/\s]+)\//gm;

function npm(args, cwd) {
  const result = spawnSync('npm', args, { cwd, encoding: 'utf8', shell: process.platform === 'win32' });
  if (result.status !== 0) throw new Error(`npm ${args.join(' ')} failed: ${result.stderr}`);
  return result.stdout;
}

/** `<root>/node_modules/<name>` for a module id under node_modules, with the package name. */
function packageOf(moduleId) {
  const file = moduleId.split('?')[0].replace(/^\0/, '');
  const at = file.lastIndexOf('/node_modules/');
  if (at === -1) return undefined;
  const parts = file.slice(at + '/node_modules/'.length).split('/');
  const name = parts[0].startsWith('@') ? `${parts[0]}/${parts[1]}` : parts[0];
  return { name, dir: `${file.slice(0, at)}/node_modules/${name}`, file };
}

/** Licence texts at a package's root, in name order. */
function licenceTexts(dir) {
  return fs
    .readdirSync(dir)
    .filter((name) => LICENCE_FILE.test(name) && fs.statSync(path.join(dir, name)).isFile())
    .sort()
    .map((name) => ({ file: name, text: fs.readFileSync(path.join(dir, name), 'utf8').trim() }));
}

function readPackage(dir, how) {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  return {
    dir,
    version: manifest.version,
    licence: manifest.license,
    repository: manifest.repository,
    texts: licenceTexts(dir),
    how,
  };
}

/** The release of `name` that `npm pack` fetches for `range`, unpacked under `cache`. */
function fetchRelease(name, range, cache, why) {
  const versions = JSON.parse(npm(['view', `${name}@${range}`, 'version', '--json'], cache));
  const version = Array.isArray(versions) ? versions.at(-1) : versions;
  const dir = path.join(cache, `${name.replace('/', '__')}@${version}`);
  if (!fs.existsSync(dir)) {
    const [{ filename }] = JSON.parse(
      npm(['pack', `${name}@${version}`, '--json', '--pack-destination', cache], cache),
    );
    fs.mkdirSync(dir, { recursive: true });
    const untar = spawnSync('tar', ['-xzf', path.join(cache, filename), '-C', dir, '--strip-components', '1']);
    if (untar.status !== 0) throw new Error(`could not unpack ${filename}`);
  }
  return readPackage(dir, `npm pack ${name}@${version} (${why})`);
}

/**
 * The package and range `ownerDir` declares for `name`: a plain range, or the release an `npm:`
 * alias names (also inside a Yarn `patch:` spec, which bundles the aliased package).
 */
function declaredRange(ownerDir, name) {
  const manifest = JSON.parse(fs.readFileSync(path.join(ownerDir, 'package.json'), 'utf8'));
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
    const spec = manifest[field]?.[name];
    if (typeof spec !== 'string') continue;
    const alias = /npm(?::|%3A)((?:@[^/@]+\/)?[^/@]+)@([^#\s]+)/.exec(spec);
    if (alias) return { name: alias[1], range: decodeURIComponent(alias[2]) };
    if (/^[\w^~<>=*. |+-]+$/.test(spec)) return { name, range: spec };
  }
  return undefined;
}

/** Every package whose code the bundle holds: Vite's own modules, and what their dist files bundled. */
export function bundledPackages(moduleIds) {
  const packages = new Map();
  const add = (name, entry) => {
    const known = packages.get(name) ?? { name, owners: new Set() };
    if (entry.dir) known.dir = entry.dir;
    if (entry.owner) known.owners.add(entry.owner);
    packages.set(name, known);
  };
  for (const id of moduleIds) {
    const pkg = packageOf(id);
    if (!pkg) continue;
    add(pkg.name, { dir: pkg.dir });
    if (!fs.existsSync(pkg.file)) continue;
    for (const match of fs.readFileSync(pkg.file, 'utf8').matchAll(BUNDLED_PATH))
      if (match[1] !== pkg.name) add(match[1], { owner: pkg });
  }
  return packages;
}

/** The first package still waiting whose version some known package declares, with that declaration. */
function nextDeclared(pending, declarers) {
  for (const entry of pending) {
    if (entry.dir) return { entry };
    const owner = [...entry.owners, ...declarers].find((candidate) => declaredRange(candidate.dir, entry.name));
    if (owner) return { entry, owner, declared: declaredRange(owner.dir, entry.name) };
  }
  return undefined;
}

/** Read one package: installed, or the release its declared range resolves to. */
function readDeclared({ entry, owner, declared }, cache) {
  if (entry.dir) return readPackage(entry.dir, 'the installed package');
  const alias = declared.name !== entry.name ? `${declared.name}@` : '';
  const why = `newest release in the range ${alias}${declared.range} that ${owner.name} declares`;
  return fetchRelease(declared.name, declared.range, cache, why);
}

/** A package no read package declares: the copy installed beside it, else the latest release. */
function readUndeclared(entry, cache, nodeModules) {
  const installed = path.join(nodeModules, entry.name);
  return fs.existsSync(path.join(installed, 'package.json'))
    ? readPackage(installed, 'the copy installed beside it; no bundling package declares a version')
    : fetchRelease(entry.name, 'latest', cache, 'latest release; no bundling package declares a version');
}

/**
 * Version, licence field and licence texts for each package, by name. An already-bundled package
 * is read at the newest release in the range that a package bundling it, or any package already
 * read, declares; when none does (build helpers such as `@babel/runtime`), at the copy installed
 * beside it, else at the latest release. The notice names which.
 */
export function resolveLicences(packages, cache, nodeModules) {
  const resolved = new Map();
  const declarers = [];
  const pending = [...packages.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
  const settle = (entry, found) => {
    const fromRepository = found.texts.length ? undefined : repositoryLicence(entry.name, found);
    const info = fromRepository ? { ...found, texts: [fromRepository] } : found;
    resolved.set(entry.name, { ...info, bundledBy: [...entry.owners].map((owner) => owner.name).sort() });
    declarers.push({ name: entry.name, dir: info.dir });
    pending.splice(pending.indexOf(entry), 1);
  };
  for (let next = nextDeclared(pending, declarers); next; next = nextDeclared(pending, declarers))
    settle(next.entry, readDeclared(next, cache));
  for (const entry of [...pending]) settle(entry, readUndeclared(entry, cache, nodeModules));
  return new Map([...resolved].sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** `owner/name` of a package's GitHub repository, from its package.json `repository`. */
function githubRepository(info) {
  const repository = typeof info.repository === 'string' ? info.repository : info.repository?.url;
  const match = /github\.com[/:]([^/]+\/[^/.#]+)|^github:([^/]+\/[^/.#]+)|^([\w-]+\/[\w.-]+)$/.exec(repository ?? '');
  return match ? (match[1] ?? match[2] ?? match[3]).replace(/\.git$/, '') : undefined;
}

function rawFile(repo, tag, file) {
  const result = spawnSync('curl', ['-fsSL', `https://raw.githubusercontent.com/${repo}/${tag}/${file}`], {
    encoding: 'utf8',
  });
  return result.status === 0 && result.stdout.trim() ? result.stdout.trim() : undefined;
}

/** The licence text from the package's own repository at its release tag, for a package that ships none. */
function repositoryLicence(name, info) {
  const repo = githubRepository(info);
  if (!repo) return undefined;
  // The release tag first; a repository that tags no releases gets its default branch, and the notice says so.
  const tags = [`v${info.version}`, `${name}@${info.version}`, info.version, 'HEAD'];
  const files = ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'LICENSE-MIT', 'license', 'license.md'];
  for (const tag of tags)
    for (const file of files) {
      const text = rawFile(repo, tag, file);
      const where = tag === 'HEAD' ? 'default branch; no release tag found' : `at tag ${tag}`;
      if (text) return { file: `${file} from the package's repository (${repo}) ${where}`, text };
    }
  return undefined;
}
