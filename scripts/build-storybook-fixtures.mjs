#!/usr/bin/env node
// Rebuild the recorded Storybook builds under test/fixtures/storybook/ from the fixture
// project in test/fixtures/storybook/project. Needs the network (npm install); the tests
// that read the recorded builds do not. Run: node scripts/build-storybook-fixtures.mjs
//
// Each recorded build keeps only what Storybook's iframe.html loads (iframe.html,
// index.json, assets/, sb-common-assets/ and the mocker entry). The Storybook manager UI
// is left out: StyleProof never opens it. Files are stored raw, after one JSON header
// line, and the whole bundle is brotli-compressed.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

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
  rel.startsWith('sb-common-assets/');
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
  run('npx', ['storybook', 'build', '--quiet', '--output-dir', 'storybook-static'], work);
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
}

for (const [storybook, toolchain] of Object.entries(STORYBOOK_FIXTURES)) build(storybook, toolchain);
