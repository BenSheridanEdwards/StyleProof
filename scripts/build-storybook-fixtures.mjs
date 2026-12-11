#!/usr/bin/env node
// Rebuild the recorded Storybook builds under test/fixtures/storybook/ from the fixture
// project in test/fixtures/storybook/project. Needs the network (npm install); the tests
// that read the recorded builds do not. Run: node scripts/build-storybook-fixtures.mjs
//
// Each recorded build keeps iframe.html, index.json and what a story page requests: assets/,
// services/ (story docs data, Storybook 11) and the mocker entry. Left out: the Storybook
// manager UI, which StyleProof never opens, and Storybook's own fonts (sb-common-assets/),
// which only its own error, loading and docs blocks use, so a docs page or a story showing
// Storybook's error page requests a font that is not there. Files are stored raw, after one JSON header line, and the
// whole bundle is brotli-compressed. THIRD_PARTY_NOTICES.md beside the bundles names every
// package whose code they hold, with its licence (scripts/storybook-fixture-notices.mjs).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { bundledPackages, resolveLicences } from './storybook-fixture-notices.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = path.join(root, 'test', 'fixtures', 'storybook');
const project = path.join(fixtures, 'project');

// Pinned toolchains, one per Storybook major under test (React with the Vite builder).
const STORYBOOK_FIXTURES = {
  '11.0.4': { react: '19.3.1', vite: '8.4.2', '@vitejs/plugin-react': '6.3.1' },
  '8.6.19': { react: '18.3.1', vite: '6.4.6', '@vitejs/plugin-react': '4.7.0' },
};

const KEEP = (rel) =>
  rel === 'iframe.html' ||
  rel === 'index.json' ||
  rel === 'vite-inject-mocker-entry.js' ||
  rel.startsWith('assets/') ||
  rel.startsWith('services/');
// A recorded build must not carry the machine it was built on.
const LOCAL = /\/Users\/|\/home\/[^/\s]+\/|\/private\/var\/|\/var\/folders\/|[A-Za-z]:\\Users\\/;

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed in ${cwd}`);
}

function filesUnder(dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? filesUnder(file, base) : [path.relative(base, file).split(path.sep).join('/')];
  });
}

function build(storybook, toolchain) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), `styleproof-storybook-${storybook}-`));
  fs.cpSync(project, work, { recursive: true });
  const devDependencies = {
    storybook,
    '@storybook/react-vite': storybook,
    '@storybook/addon-docs': storybook,
    react: toolchain.react,
    'react-dom': toolchain.react,
    vite: toolchain.vite,
    '@vitejs/plugin-react': toolchain['@vitejs/plugin-react'],
    typescript: '5.9.3',
  };
  fs.writeFileSync(
    path.join(work, 'package.json'),
    `${JSON.stringify({ name: 'styleproof-storybook-fixture', private: true, type: 'module', devDependencies }, null, 2)}\n`,
  );
  run('npm', ['install', '--no-audit', '--no-fund', '--ignore-scripts'], work);
  const modules = path.join(work, 'modules.json');
  const result = spawnSync('npx', ['storybook', 'build', '--quiet', '--output-dir', 'storybook-static'], {
    cwd: work,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, STYLEPROOF_FIXTURE_MODULES: modules },
  });
  if (result.status !== 0) throw new Error(`storybook build failed in ${work}`);
  const licences = resolveLicences(
    bundledPackages(JSON.parse(fs.readFileSync(modules, 'utf8'))),
    cache,
    path.join(work, 'node_modules'),
  );
  const out = path.join(work, 'storybook-static');
  const names = filesUnder(out).filter(KEEP).sort();
  const bodies = names.map((name) => fs.readFileSync(path.join(out, name)));
  names.forEach((name, i) => {
    if (LOCAL.test(bodies[i].toString('latin1')))
      throw new Error(`${name} in the ${storybook} build holds a local path`);
  });
  const header = { format: 1, storybook, devDependencies, files: names.map((name, i) => [name, bodies[i].length]) };
  const packed = zlib.brotliCompressSync(Buffer.concat([Buffer.from(`${JSON.stringify(header)}\n`), ...bodies]), {
    params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_LGWIN]: 24 },
  });
  const target = path.join(fixtures, `storybook-${storybook}.br`);
  fs.writeFileSync(target, packed);
  fs.rmSync(work, { recursive: true, force: true });
  console.log(`wrote ${path.relative(root, target)} (${names.length} files, ${packed.length} bytes)`);
  return licences;
}

/** A fence that the text cannot close early. */
const fenced = (text) => {
  const fence = text.includes('```') ? '~~~~' : '```';
  return `${fence}text\n${text}\n${fence}`;
};

function notice(byVersion) {
  const packages = new Map();
  for (const [storybook, licences] of byVersion)
    for (const [name, info] of licences) {
      const key = `${name}@${info.version}`;
      const entry = packages.get(key) ?? { name, info, builds: [] };
      entry.builds.push(storybook);
      packages.set(key, entry);
    }
  const sections = [...packages.values()]
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.info.version < b.info.version ? -1 : 1))
    .map(({ name, info, builds }) =>
      [
        `## ${name} ${info.version}`,
        '',
        `- Licence (package.json): ${typeof info.licence === 'string' ? info.licence : JSON.stringify(info.licence)}`,
        `- In: ${builds.map((storybook) => `storybook-${storybook}.br`).join(', ')}`,
        ...(info.bundledBy?.length ? [`- Bundled into: ${info.bundledBy.join(', ')}`] : []),
        `- Read from: ${info.how}`,
        '',
        ...(info.texts.length
          ? info.texts.flatMap(({ file, text }) => [`${file}:`, '', fenced(text), ''])
          : [
              'The package ships no licence text and its repository has none; the licence is the one its package.json states.',
              '',
            ]),
      ].join('\n'),
    );
  return [
    '# Third-party notices: recorded Storybook builds',
    '',
    'The `storybook-*.br` files in this folder are static Storybook builds of the fixture project in',
    '`project/`, recorded by `node scripts/build-storybook-fixtures.mjs` for the tests. They are not part',
    'of the npm package. Besides the fixture project, they hold code from the packages below, each with',
    'the licence it is distributed under and the licence text that travels with it. A package that was',
    'already bundled into another package (such as the libraries inside `storybook`) was read at the',
    "release its bundling package's declared range resolves to; that is named under each package.",
    'This file is written by the same script; do not edit it by hand.',
    '',
    ...sections,
  ].join('\n');
}

const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-storybook-licences-'));
const byVersion = Object.entries(STORYBOOK_FIXTURES).map(([storybook, toolchain]) => [
  storybook,
  build(storybook, toolchain),
]);
fs.writeFileSync(path.join(fixtures, 'THIRD_PARTY_NOTICES.md'), `${notice(byVersion).trimEnd()}\n`);
fs.rmSync(cache, { recursive: true, force: true });
console.log(`wrote ${path.relative(root, path.join(fixtures, 'THIRD_PARTY_NOTICES.md'))}`);
