import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkTmp, rmTmp } from './helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const cli = path.join(root, 'bin', 'styleproof.mjs');
const init = path.join(root, 'bin', 'styleproof-init.mjs');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const pinnedStyleproofInstall = new RegExp(
  `npm install .*styleproof@${manifest.version.replaceAll('.', '\\.')}.*@playwright\\/test`,
);

function run(args, cwd = root, env = {}) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
}

test('package exposes one primary styleproof command', () => {
  assert.equal(manifest.bin.styleproof, './bin/styleproof.mjs');
});

test('the @playwright/test peer floor covers every Playwright API the capture path calls', () => {
  // page.clock (freezeClock, on by default) shipped in Playwright 1.45; an older peer throws at capture time.
  const surfaceCapture = fs.readFileSync(path.join(root, 'src', 'runner', 'surface-capture.ts'), 'utf8');
  assert.match(surfaceCapture, /page\.clock\.setFixedTime/);
  const floor = /^>=1\.(\d+)$/.exec(manifest.peerDependencies['@playwright/test']);
  assert.ok(floor, `unexpected peer range ${manifest.peerDependencies['@playwright/test']}`);
  assert.ok(Number(floor[1]) >= 45, `peer floor 1.${floor[1]} predates page.clock (1.45)`);
});

test('styleproof help presents the complete workflow instead of implementation bins', () => {
  const result = run(['--help']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /usage: styleproof <command>/);
  for (const command of [
    'setup',
    'capture',
    'crawl',
    'compare',
    'report',
    'variants',
    'affected',
    'ci',
    'publish-report',
    'prune-reports',
    'prune-maps',
  ]) {
    assert.match(result.stdout, new RegExp(`\\b${command}\\b`), `help omitted ${command}`);
  }
  assert.match(result.stdout, /styleproof setup/);
  assert.match(result.stdout, /styleproof capture/);
  assert.match(result.stdout, /styleproof report/);
});

test('styleproof routes public command names to existing implementation CLIs', () => {
  for (const [command, expectedUsage] of [
    ['setup', 'usage: styleproof setup'],
    ['capture', 'usage: styleproof-map'],
    ['crawl', 'usage: styleproof-capture'],
    ['compare', 'usage: styleproof-diff'],
    ['report', 'usage: styleproof-report'],
    ['variants', 'usage: styleproof-variants'],
    ['affected', 'usage: styleproof-affected'],
    ['ci', 'usage: styleproof-ci'],
    ['publish-report', 'usage: styleproof-publish-report'],
    ['prune-reports', 'usage: styleproof-prune-reports'],
    ['prune-maps', 'usage: styleproof-prune-maps'],
  ]) {
    const result = run([command, '--help']);
    assert.equal(result.status, 0, `${command}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`);
    assert.match(result.stdout, new RegExp(expectedUsage));
  }
});

test('styleproof setup dry-run plans installation, browser, scaffold, and verification without writing', () => {
  const project = mkTmp('styleproof-setup-plan-');
  try {
    fs.writeFileSync(
      path.join(project, 'package.json'),
      JSON.stringify({ name: 'consumer', private: true, scripts: { start: 'serve' } }),
    );
    fs.writeFileSync(path.join(project, 'package-lock.json'), '{}');

    const result = run(['setup', '--dry-run', '--dir=apps/web'], project);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, pinnedStyleproofInstall);
    assert.match(result.stdout, /'@playwright\/test@>=1\.45'(\s|$)/m, 'setup installs the peer-range Playwright floor');
    assert.match(result.stdout, /npm exec playwright install chromium/);
    assert.match(result.stdout, /styleproof-init --dir=apps\/web$/m);
    assert.match(result.stdout, /styleproof-init --dir=apps\/web --check$/m);
    assert.equal(fs.existsSync(path.join(project, 'e2e/styleproof.spec.ts')), false);
  } finally {
    rmTmp(project);
  }
});

test('styleproof setup targets a nested project without conflating it with the capture spec path', () => {
  const workspace = mkTmp('styleproof-setup-project-');
  const project = path.join(workspace, 'apps/web');
  try {
    fs.mkdirSync(project, { recursive: true });
    fs.writeFileSync(
      path.join(project, 'package.json'),
      JSON.stringify({ name: 'consumer', private: true, scripts: { start: 'serve' } }),
    );
    fs.writeFileSync(path.join(project, 'package-lock.json'), '{}');

    const result = run(
      [
        'setup',
        '--dry-run',
        '--project-dir=apps/web',
        '--dir=e2e/styleproof.custom.spec.ts',
        '--base-url=http://127.0.0.1:4173',
      ],
      workspace,
    );
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, new RegExp(`Project: ${fs.realpathSync(project).replaceAll('\\', '\\\\')}`));
    assert.match(result.stdout, pinnedStyleproofInstall);
    assert.match(
      result.stdout,
      /styleproof-init --dir=e2e\/styleproof\.custom\.spec\.ts --base-url=http:\/\/127\.0\.0\.1:4173$/m,
    );
    assert.match(
      result.stdout,
      /styleproof-init --dir=e2e\/styleproof\.custom\.spec\.ts --base-url=http:\/\/127\.0\.0\.1:4173 --check$/m,
    );
  } finally {
    rmTmp(workspace);
  }
});

test('styleproof setup refuses ambiguous package-manager lockfiles without an explicit packageManager field', () => {
  const project = mkTmp('styleproof-setup-ambiguous-');
  try {
    fs.writeFileSync(
      path.join(project, 'package.json'),
      JSON.stringify({ name: 'consumer', private: true, scripts: { start: 'serve' } }),
    );
    fs.writeFileSync(path.join(project, 'package-lock.json'), '{}');
    fs.writeFileSync(path.join(project, 'pnpm-lock.yaml'), 'lockfileVersion: 9');

    const result = run(['setup', '--dry-run'], project);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /multiple package-manager lockfiles/i);
    assert.match(result.stderr, /packageManager/);
  } finally {
    rmTmp(project);
  }
});

test('styleproof setup plans exact commands for npm, pnpm, Yarn, and Bun', () => {
  const fixtures = [
    ['package-lock.json', '{}', /npm install --save-dev/, /npm exec playwright install chromium/],
    ['pnpm-lock.yaml', 'lockfileVersion: 9', /pnpm add --save-dev/, /pnpm exec playwright install chromium/],
    ['yarn.lock', '', /yarn add --dev/, /yarn exec playwright install chromium/],
    ['bun.lockb', '', /bun add --dev/, /bunx playwright install chromium/],
  ];

  for (const [lockfile, contents, installPattern, browserPattern] of fixtures) {
    const project = mkTmp(`styleproof-setup-${lockfile.replaceAll('.', '-')}-`);
    try {
      fs.writeFileSync(
        path.join(project, 'package.json'),
        JSON.stringify({ name: 'consumer', private: true, scripts: { start: 'serve' } }),
      );
      fs.writeFileSync(path.join(project, lockfile), contents);
      const result = run(['setup', '--dry-run'], project);
      assert.equal(result.status, 0, `${lockfile}\n${result.stderr}`);
      assert.match(result.stdout, installPattern, lockfile);
      assert.match(result.stdout, browserPattern, lockfile);
    } finally {
      rmTmp(project);
    }
  }
});

test('styleproof setup uses packageManager to resolve intentionally mixed lockfiles', () => {
  const project = mkTmp('styleproof-setup-declared-manager-');
  try {
    fs.writeFileSync(
      path.join(project, 'package.json'),
      JSON.stringify({ name: 'consumer', private: true, packageManager: 'pnpm@10.0.0', scripts: { start: 'serve' } }),
    );
    fs.writeFileSync(path.join(project, 'package-lock.json'), '{}');
    fs.writeFileSync(path.join(project, 'pnpm-lock.yaml'), 'lockfileVersion: 9');

    const result = run(['setup', '--dry-run'], project);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /pnpm add --save-dev/);
    assert.doesNotMatch(result.stdout, /npm install --save-dev/);
  } finally {
    rmTmp(project);
  }
});

test('styleproof init honors a declared pnpm manager over a stale npm lockfile', () => {
  const project = mkTmp('styleproof-init-declared-manager-');
  try {
    fs.writeFileSync(
      path.join(project, 'package.json'),
      JSON.stringify({ packageManager: 'pnpm@10.0.0', scripts: { start: 'serve' } }),
    );
    fs.writeFileSync(path.join(project, 'package-lock.json'), '{}');

    const result = spawnSync(process.execPath, [init], { cwd: project, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const workflow = fs.readFileSync(path.join(project, '.github/workflows/styleproof.yml'), 'utf8');
    assert.match(workflow, /pnpm install --frozen-lockfile/);
    assert.match(workflow, /cache: pnpm/);
    assert.doesNotMatch(workflow, /npm ci/);
  } finally {
    rmTmp(project);
  }
});

test('styleproof init rejects unsupported and malformed packageManager declarations', () => {
  for (const [label, packageManager, expected] of [
    ['unsupported', 'deno@2.0.0', /unsupported package\.json#packageManager/],
    ['malformed', { name: 'pnpm' }, /package\.json#packageManager must be a string/],
  ]) {
    const project = mkTmp(`styleproof-init-${label}-manager-`);
    try {
      fs.writeFileSync(
        path.join(project, 'package.json'),
        JSON.stringify({ packageManager, scripts: { start: 'serve' } }),
      );
      fs.writeFileSync(path.join(project, 'package-lock.json'), '{}');
      const result = spawnSync(process.execPath, [init], { cwd: project, encoding: 'utf8' });
      assert.equal(result.status, 2, `${label}\n${result.stdout}\n${result.stderr}`);
      assert.match(result.stderr, expected);
      assert.equal(fs.existsSync(path.join(project, '.github')), false);
    } finally {
      rmTmp(project);
    }
  }
});

test('styleproof setup refuses another option where a path or URL value is required', () => {
  const project = mkTmp('styleproof-setup-option-value-');
  try {
    fs.writeFileSync(
      path.join(project, 'package.json'),
      JSON.stringify({ name: 'consumer', private: true, scripts: { start: 'serve' } }),
    );

    for (const option of ['--project-dir', '--dir', '--base-url', '--server-command']) {
      const result = run(['setup', '--skip-install', '--skip-browser', option, '--dry-run'], project);
      assert.equal(result.status, 2, `${option}\n${result.stdout}\n${result.stderr}`);
      assert.match(result.stderr, new RegExp(`${option} requires a value`));
    }
    for (const option of ['--project-dir=', '--dir=', '--base-url=', '--server-command=']) {
      const result = run(['setup', '--skip-install', '--skip-browser', option], project);
      assert.equal(result.status, 2, `${option}\n${result.stdout}\n${result.stderr}`);
      assert.match(result.stderr, /requires a value/);
    }
  } finally {
    rmTmp(project);
  }
});

test('README leads with one-command setup and the unified CLI workflow', () => {
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  assert.match(readme, /npx styleproof setup/);
  assert.match(readme, /--project-dir/);
  for (const command of ['capture', 'crawl', 'compare', 'report', 'variants', 'affected', 'ci']) {
    assert.match(readme, new RegExp(`styleproof ${command}`), `README omitted styleproof ${command}`);
  }
});

test('styleproof rejects unknown commands with discoverable help', () => {
  const result = run(['warp-drive']);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /unknown command: warp-drive/);
  assert.match(result.stderr, /styleproof --help/);
});

test('styleproof has no prepush command: StyleProof runs in CI', () => {
  const result = run(['prepush']);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /unknown command: prepush/);
  assert.doesNotMatch(run(['--help']).stdout, /prepush/);
});

test('styleproof setup refuses an unknown app before install or scaffold work in normal and dry-run modes', () => {
  for (const args of [[], ['--dry-run']]) {
    const project = mkTmp('styleproof-setup-server-missing-');
    try {
      fs.writeFileSync(path.join(project, 'package.json'), JSON.stringify({ name: 'consumer', private: true }));
      fs.writeFileSync(path.join(project, 'package-lock.json'), '{}');
      const result = run(['setup', ...args], project);
      assert.equal(result.status, 2, `${args.join(' ')}\n${result.stdout}\n${result.stderr}`);
      assert.match(result.stderr, /could not infer a production server command/i);
      assert.match(result.stderr, /--server-command/);
      assert.match(result.stderr, /--external-server/);
      assert.doesNotMatch(result.stdout, /installing dependencies/);
      assert.equal(fs.existsSync(path.join(project, 'playwright.styleproof.config.ts')), false);
      assert.equal(fs.existsSync(path.join(project, 'node_modules')), false, 'preflight must run before installation');
    } finally {
      rmTmp(project);
    }
  }
});

test('styleproof setup carries a custom server override through dry-run, scaffold, and check without executing it', () => {
  const project = mkTmp('styleproof-setup-server-override-');
  const marker = path.join(project, 'command-ran');
  const command = `node -e "require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'bad')"`;
  try {
    fs.writeFileSync(path.join(project, 'package.json'), JSON.stringify({ name: 'consumer', private: true }));
    const dryRun = run(
      ['setup', '--dry-run', '--skip-install', '--skip-browser', '--server-command', command],
      project,
    );
    assert.equal(dryRun.status, 0, dryRun.stderr);
    assert.match(dryRun.stdout, /styleproof-init --server-command/);
    assert.match(dryRun.stdout, /--check/);
    assert.equal(fs.existsSync(marker), false);

    const setup = run(['setup', '--skip-install', '--skip-browser', '--server-command', command], project);
    assert.equal(setup.status, 0, setup.stderr);
    assert.match(setup.stdout, /StyleProof setup complete/);
    assert.equal(fs.existsSync(marker), false);
    const config = fs.readFileSync(path.join(project, 'playwright.styleproof.config.ts'), 'utf8');
    assert.ok(config.includes(`command: ${JSON.stringify(command)}`));
  } finally {
    rmTmp(project);
  }
});

test('styleproof setup supports a caller-managed external production server', () => {
  const project = mkTmp('styleproof-setup-external-server-');
  try {
    fs.writeFileSync(path.join(project, 'package.json'), JSON.stringify({ name: 'consumer', private: true }));
    const result = run(['setup', '--skip-install', '--skip-browser', '--external-server'], project);
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(fs.readFileSync(path.join(project, 'playwright.styleproof.config.ts'), 'utf8'), /webServer:/);
  } finally {
    rmTmp(project);
  }
});

test('invalid scaffold choices stop setup before either installation, including the preview', () => {
  const project = mkTmp();
  try {
    fs.writeFileSync(path.join(project, 'package.json'), '{}');
    for (const flag of ['--workflow', '--mode', '--storage']) {
      for (const options of [['--dry-run'], []]) {
        const result = run(['setup', '--external-server', ...options, flag, 'invalid'], project, {
          PATH: path.dirname(process.execPath),
        });
        assert.equal(result.status, 2, result.stderr);
        assert.ok(result.stderr.includes(flag + ' must be one of'));
        assert.doesNotMatch(result.stdout, /installing|install --save-dev/);
      }
    }
    assert.deepEqual(fs.readdirSync(project), ['package.json']);
  } finally {
    rmTmp(project);
  }
});

test('setup respects a declared Playwright and the preview preserves shell arguments', () => {
  const project = mkTmp();
  try {
    for (const devDependencies of [{ '@playwright/test': '1.54.0' }, {}]) {
      fs.writeFileSync(path.join(project, 'package.json'), JSON.stringify({ devDependencies }));
      const result = run(['setup', '--external-server', '--dry-run'], project);
      assert.equal(result.status, 0, result.stderr);
      const line = result.stdout.split('\n').find((value) => value.startsWith('npm install'));
      const parsed = spawnSync('bash', ['-c', 'set -- ' + line + '; printf "%s\\n" "$@"'], {
        cwd: project,
        encoding: 'utf8',
      });
      assert.equal(parsed.status, 0);
      const args = parsed.stdout.trim().split('\n');
      assert.deepEqual(args.slice(4), devDependencies['@playwright/test'] ? [] : ['@playwright/test@>=1.45']);
      assert.deepEqual(fs.readdirSync(project), ['package.json']);
    }
  } finally {
    rmTmp(project);
  }
});

test('styleproof --version prints the installed version and exits 0', () => {
  for (const flag of ['--version', '-v', 'version']) {
    const result = run([flag]);
    assert.deepEqual([result.status, result.stdout, result.stderr], [0, `${manifest.version}\n`, ''], flag);
  }
});
