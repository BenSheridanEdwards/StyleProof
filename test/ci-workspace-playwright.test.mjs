// In a workspace, npm keeps one @playwright/test beside the root lockfile. The base capture must use that
// copy: the newest release, which StyleProof's own runtime install brings, would open a different browser
// from the head capture (#1615).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { mkTmp, rmTmp } from './helpers.mjs';

const CI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'styleproof-ci.mjs');
const packageAt = (dir, name, version) =>
  `mkdir -p "${dir}/node_modules/${name}" && printf '{"name":"${name}","version":"${version}"}' > "${dir}/node_modules/${name}/package.json"`;

const NPM = `#!/bin/sh
prefix=""
previous=""
for argument do
  if [ "$previous" = "--prefix" ]; then prefix="$argument"; fi
  case "$argument" in --prefix=*) prefix="\${argument#--prefix=}" ;; esac
  previous="$argument"
done
if [ -n "$prefix" ]; then
  ${packageAt('$prefix', 'styleproof', '10.0.0')}
  ${packageAt('$prefix', '@playwright/test', '1.99.0-newest')}
  exit 0
fi
${packageAt('.', '@playwright/test', '1.52.0-pinned')}
`;

const PLAYWRIGHT = `#!/bin/sh
if [ "$1" = "install" ]; then exit 0; fi
out="$STYLEPROOF_BASEDIR/$STYLEMAP_DIR"
mkdir -p "$out"
printf '{}' > "$out/home@900.json"
node -p "require('@playwright/test/package.json').version" > "$out/project.txt"
[ -e node_modules/styleproof ] || exit 0
node -p "require(require('path').join(require('fs').realpathSync('node_modules/styleproof'), '../@playwright/test/package.json')).version" > "$out/runtime.txt"
`;

test(
  'a workspace base capture uses the Playwright hoisted to the workspace root',
  {
    skip: process.platform === 'win32',
  },
  (t) => {
    const root = mkTmp('styleproof-ci-workspace-');
    t.after(() => rmTmp(root));
    const repo = path.join(root, 'consumer');
    const app = path.join(repo, 'apps', 'web');
    const bin = path.join(root, 'bin');
    const git = (...args) => {
      const result = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim();
    };
    fs.mkdirSync(app, { recursive: true });
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'npm'), NPM, { mode: 0o755 });
    fs.writeFileSync(path.join(bin, 'playwright'), PLAYWRIGHT, { mode: 0o755 });
    fs.writeFileSync(path.join(repo, 'package.json'), '{"private":true,"workspaces":["apps/*"]}\n');
    fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules\n');
    fs.writeFileSync(
      path.join(app, 'package.json'),
      '{"name":"web","devDependencies":{"@playwright/test":"1.52.0"}}\n',
    );
    fs.writeFileSync(path.join(app, 'styleproof.spec.ts'), '// spec\n');
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'styleproof@example.test');
    git('config', 'user.name', 'StyleProof Test');
    git('add', '-A');
    git('commit', '-qm', 'base');
    const base = git('rev-parse', 'HEAD');
    fs.writeFileSync(path.join(app, 'app.css'), 'a{color:red}\n');
    git('add', '-A');
    git('commit', '-qm', 'head');

    const maps = path.join(root, 'maps');
    const args = ['--base', base, '--head', git('rev-parse', 'HEAD'), '--spec', 'styleproof.spec.ts'];
    const result = spawnSync(process.execPath, [CI, ...args, '--base-dir', maps, '--no-store', '--force'], {
      cwd: app,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${bin}${path.delimiter}${process.env.PATH}`,
        STYLEPROOF_SKIP_BROWSER_PREFLIGHT: '1',
      },
    });
    assert.equal(result.status, 0, result.stderr + result.stdout);
    for (const file of ['project.txt', 'runtime.txt'])
      assert.equal(fs.readFileSync(path.join(maps, 'base', file), 'utf8').trim(), '1.52.0-pinned', file);
  },
);
