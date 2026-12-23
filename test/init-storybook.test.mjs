// `styleproof-init --storybook` (and `styleproof setup --storybook`) set up a repository whose
// interface is a Storybook. Without the flag a .storybook folder only earns a one-line hint.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { storybookSpecTemplate } from '../bin/init/templates.mjs';
import { mkTmp, rmTmp } from './helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const INIT = path.join(here, '..', 'bin', 'styleproof-init.mjs');
const CLI = path.join(here, '..', 'bin', 'styleproof.mjs');
const HINT =
  'styleproof-init: found a .storybook folder; to capture every story instead of app pages, rerun with --storybook';

const init = (cwd, args = [], env = {}) =>
  spawnSync(process.execPath, [INIT, ...args], { cwd, encoding: 'utf8', env: { ...process.env, ...env } });
const read = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8');

function project({ lockfile = 'package-lock.json', storybookFolder = true } = {}) {
  const root = mkTmp('styleproof-init-storybook-');
  spawnSync('git', ['init', '-q'], { cwd: root });
  fs.writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({
      name: 'library',
      private: true,
      scripts: { build: 'vite build' },
      devDependencies: { vite: '^8.0.0', storybook: '^11.0.0' },
    }),
  );
  fs.writeFileSync(path.join(root, lockfile), '');
  if (storybookFolder) fs.mkdirSync(path.join(root, '.storybook'));
  return root;
}

/** Every file init wrote, by path. */
function written(root) {
  const files = {};
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === '.git') continue;
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else files[path.relative(root, file)] = fs.readFileSync(file, 'utf8');
    }
  };
  walk(root);
  return files;
}

test('a .storybook folder without the flag prints one hint and changes nothing init writes', () => {
  const withFolder = project();
  const withoutFolder = project({ storybookFolder: false });
  try {
    const hinted = init(withFolder);
    const plain = init(withoutFolder);
    assert.equal(hinted.status, 0, hinted.stderr);
    assert.equal(plain.status, 0, plain.stderr);
    assert.equal(hinted.stderr, `${HINT}\n`);
    assert.equal(plain.stderr, '');
    assert.equal(hinted.stdout, plain.stdout);
    assert.deepEqual(written(withFolder), written(withoutFolder));
    assert.match(read(withFolder, 'playwright.styleproof.config.ts'), /npm run build && npx vite preview/);
    assert.doesNotMatch(read(withFolder, 'e2e/styleproof.spec.ts'), /storybookSurfaces/);
    // --check and --upgrade audit machine-owned files; they do not repeat the hint.
    assert.equal(init(withFolder, ['--check']).stderr, '');
  } finally {
    rmTmp(withFolder);
    rmTmp(withoutFolder);
  }
});

test('--storybook writes the story spec, a build-and-serve command, and ignores the build folder', () => {
  const root = project();
  try {
    const res = init(root, ['--storybook']);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stderr, '', 'no hint once the flag is given');
    assert.match(res.stdout, /wrote a Storybook spec: every story in storybook-static\/index\.json is one surface/);
    assert.equal(read(root, 'e2e/styleproof.spec.ts'), storybookSpecTemplate());
    const config = read(root, 'playwright.styleproof.config.ts');
    assert.match(
      config,
      /command: "npx storybook build --output-dir storybook-static && npx styleproof serve storybook-static --port 3000"/,
    );
    assert.doesNotMatch(config, /vite preview/);
    const workflow = read(root, '.github/workflows/styleproof.yml');
    assert.match(workflow, /STYLEPROOF_SERVER_MODE: custom/);
    const encoded = workflow.match(/STYLEPROOF_SERVER_COMMAND_B64: (\S+)/)[1];
    assert.equal(
      Buffer.from(encoded, 'base64').toString('utf8'),
      'npx storybook build --output-dir storybook-static && npx styleproof serve storybook-static --port 3000',
    );
    assert.match(read(root, '.gitignore'), /^storybook-static\/$/m);
    // The workflow's own check step runs without the flag; its env carries the command.
    const check = init(root, ['--check'], { STYLEPROOF_SERVER_MODE: 'custom', STYLEPROOF_SERVER_COMMAND_B64: encoded });
    assert.equal(check.status, 0, check.stdout + check.stderr);
    assert.equal(init(root, ['--check', '--storybook']).status, 0);
  } finally {
    rmTmp(root);
  }
});

test('a new Storybook install gets the two-job layout and release storage, as any new install (#1592)', () => {
  const root = project();
  try {
    const res = init(root, ['--storybook']);
    assert.equal(res.status, 0, res.stderr);
    const text = read(root, '.github/workflows/styleproof.yml');
    assert.match(text, /^# styleproof-scaffold: workflow=two-job storage=release gate=advisory$/m);
    const { capture, report } = yaml.load(text).jobs;
    // The job that builds and serves the Storybook holds a read-only token.
    assert.deepEqual(capture.permissions, { contents: 'read', actions: 'read' });
    assert.equal(capture.env.STYLEPROOF_SERVER_MODE, 'custom');
    assert.ok(capture.steps.some((step) => step.uses === 'actions/checkout@v7'));
    // The job with the write token never checks out, installs or builds the repository's code.
    assert.equal(report.permissions.contents, 'write');
    assert.equal(report.env, undefined);
    assert.ok(
      !report.steps.some((step) => step.uses === 'actions/checkout@v7' || /install|storybook/.test(step.run ?? '')),
    );
    assert.equal(report.steps.at(-1).with['report-storage'], 'release');
  } finally {
    rmTmp(root);
  }
});

test('--storybook uses the project package manager and the base URL port', () => {
  const root = project({ lockfile: 'pnpm-lock.yaml' });
  try {
    const res = init(root, ['--storybook', '--base-url', 'http://127.0.0.1:6006']);
    assert.equal(res.status, 0, res.stderr);
    assert.match(
      read(root, 'playwright.styleproof.config.ts'),
      /command: "pnpm exec storybook build --output-dir storybook-static && pnpm exec styleproof serve storybook-static --port 6006"/,
    );
  } finally {
    rmTmp(root);
  }
});

test('--storybook keeps an explicit server choice', () => {
  const root = project();
  try {
    const res = init(root, ['--storybook', '--server-command', 'npm run storybook:serve']);
    assert.equal(res.status, 0, res.stderr);
    assert.match(read(root, 'playwright.styleproof.config.ts'), /command: "npm run storybook:serve"/);
    assert.equal(read(root, 'e2e/styleproof.spec.ts'), storybookSpecTemplate());
  } finally {
    rmTmp(root);
  }
});

test('--storybook on an install whose capture file crawls the app refuses, writes nothing, and says how', () => {
  const root = project();
  try {
    assert.equal(init(root).status, 0);
    const before = written(root);
    const refusal =
      'styleproof-init: Storybook mode was not applied: e2e/styleproof.spec.ts is not a Storybook capture file, so nothing was written.\n' +
      'Next: rerun with --storybook --force to replace e2e/styleproof.spec.ts and playwright.styleproof.config.ts, ' +
      'then run styleproof-init --upgrade --storybook to update the workflow.\n';
    for (const args of [['--storybook'], ['--upgrade', '--storybook']]) {
      const res = init(root, args);
      assert.equal(res.status, 2, args.join(' '));
      assert.equal(res.stderr, refusal, args.join(' '));
      assert.deepEqual(written(root), before, `${args.join(' ')} wrote nothing`);
    }
    // --force replaces the capture file and the Playwright config; the upgrade then moves the workflow too.
    const forced = init(root, ['--storybook', '--force']);
    assert.equal(forced.status, 0, forced.stderr);
    assert.equal(read(root, 'e2e/styleproof.spec.ts'), storybookSpecTemplate());
    assert.match(read(root, 'playwright.styleproof.config.ts'), /npx storybook build --output-dir storybook-static/);
    assert.equal(init(root, ['--check', '--storybook']).status, 1, 'the workflow is still the app one');
    const upgraded = init(root, ['--upgrade', '--storybook']);
    assert.equal(upgraded.status, 0, upgraded.stderr);
    assert.equal(init(root, ['--check', '--storybook']).status, 0);
  } finally {
    rmTmp(root);
  }
});

test('plain --upgrade and --check keep a Storybook install a Storybook install', () => {
  const root = project();
  try {
    assert.equal(init(root, ['--storybook', '--base-url', 'http://127.0.0.1:6006']).status, 0);
    const workflow = read(root, '.github/workflows/styleproof.yml');
    const upgraded = init(root, ['--upgrade']);
    assert.equal(upgraded.status, 0, upgraded.stderr);
    assert.equal(
      read(root, '.github/workflows/styleproof.yml'),
      workflow,
      'the workflow still builds and serves the Storybook',
    );
    assert.match(workflow, /STYLEPROOF_SERVER_MODE: custom/);
    assert.equal(
      Buffer.from(workflow.match(/STYLEPROOF_SERVER_COMMAND_B64: (\S+)/)[1], 'base64').toString('utf8'),
      'npx storybook build --output-dir storybook-static && npx styleproof serve storybook-static --port 6006',
    );
    assert.equal(init(root, ['--check']).status, 0);
  } finally {
    rmTmp(root);
  }
});

test('plain --upgrade on a Storybook install whose workflow records no Storybook command stops and writes nothing', () => {
  const root = project();
  try {
    assert.equal(init(root, ['--storybook']).status, 0);
    const file = path.join(root, '.github/workflows/styleproof.yml');
    fs.writeFileSync(
      file,
      fs.readFileSync(file, 'utf8').replace('STYLEPROOF_SERVER_MODE: custom', 'STYLEPROOF_SERVER_MODE: infer'),
    );
    const before = written(root);
    const res = init(root, ['--upgrade']);
    assert.equal(res.status, 2);
    assert.equal(
      res.stderr,
      'styleproof-init: e2e/styleproof.spec.ts is a Storybook capture file, but .github/workflows/styleproof.yml records ' +
        'no Storybook server command, so nothing was written.\n' +
        'Next: rerun with --storybook (and the --base-url you installed with), or with --server-command.\n',
    );
    assert.deepEqual(written(root), before);
  } finally {
    rmTmp(root);
  }
});

test('styleproof setup --storybook passes the flag to the scaffold and its check', () => {
  const root = project();
  try {
    const res = spawnSync(process.execPath, [CLI, 'setup', '--dry-run', '--storybook'], {
      cwd: root,
      encoding: 'utf8',
    });
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /^styleproof-init --storybook$/m);
    assert.match(res.stdout, /^styleproof-init --storybook --check$/m);
  } finally {
    rmTmp(root);
  }
});

test('changing the path, losing the spec or mentioning Storybook in a comment cannot convert an app install', () => {
  const root = project();
  try {
    assert.equal(init(root).status, 0);
    const spec = path.join(root, 'e2e/styleproof.spec.ts');
    for (const args of [['--dir', 'other/sb.spec.ts'], [], []]) {
      const before = written(root);
      const result = init(root, ['--storybook', ...args]);
      assert.equal(result.status, 2, result.stderr);
      assert.deepEqual(written(root), before);
      if (args.length) fs.appendFileSync(spec, '\n// storybookSurfaces()\n');
      else fs.rmSync(spec, { force: true });
    }
  } finally {
    rmTmp(root);
  }
});

test('a pnpm workspace installs at the root and runs the capture from the package', () => {
  const root = mkTmp();
  try {
    const pkg = path.join(root, 'apps', 'web');
    fs.mkdirSync(pkg, { recursive: true });
    assert.equal(spawnSync('git', ['init', '-q'], { cwd: root }).status, 0);
    fs.writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({ packageManager: 'pnpm@10.0.0', workspaces: ['apps/*'] }),
    );
    fs.writeFileSync(path.join(root, 'pnpm-lock.yaml'), 'lockfileVersion: 9');
    fs.writeFileSync(path.join(pkg, 'package.json'), '{"name":"web"}');
    const setup = (args) =>
      spawnSync(process.execPath, [CLI, 'setup', '--project-dir', 'apps/web', '--storybook', ...args], {
        cwd: root,
        encoding: 'utf8',
      });
    const plan = setup(['--dry-run']);
    assert.equal(plan.status, 0, plan.stderr);
    assert.match(plan.stdout, /pnpm add --save-dev/);
    const result = setup(['--skip-install', '--skip-browser']);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(fs.existsSync(path.join(pkg, '.github')), false);
    assert.equal(read(pkg, 'e2e/styleproof.spec.ts'), storybookSpecTemplate());
    const workflow = yaml.load(read(root, '.github/workflows/styleproof.yml'));
    const steps = workflow.jobs.capture.steps;
    const install = steps.find((s) => s.run === 'pnpm install --frozen-lockfile');
    assert.equal(install['working-directory'], undefined);
    for (const cmd of ['styleproof-init', 'styleproof-ci', 'styleproof-policy']) {
      const capture = steps.find((s) => s.run?.includes(cmd + '.mjs'));
      assert.equal(capture['working-directory'], 'apps/web');
      assert.equal(spawnSync('bash', ['-n'], { input: capture.run }).status, 0);
    }
    assert.equal(init(pkg, ['--check']).status, 0);
  } finally {
    rmTmp(root);
  }
});

test('setup checks the lockfile and Storybook tooling before it writes files', (t) => {
  const root = mkTmp();
  t.after(() => rmTmp(root));
  assert.equal(spawnSync('git', ['init', '-q'], { cwd: root }).status, 0);
  const manifest = (deps) =>
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ devDependencies: deps }));
  const run = () => init(root, ['--storybook']);
  manifest({});
  fs.writeFileSync(path.join(root, '.gitignore'), 'package-lock.json\n');
  fs.writeFileSync(path.join(root, 'package-lock.json'), '{}');
  assert.match(run().stderr, /Git ignores package-lock.json/);
  fs.unlinkSync(path.join(root, 'package-lock.json'));
  fs.writeFileSync(path.join(root, 'pnpm-lock.yaml'), 'lockfileVersion: 9');
  for (const tool of ['histoire', '@ladle/react']) {
    manifest({ [tool]: '1' });
    const result = run();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Histoire or Ladle/);
    assert.equal(fs.existsSync(path.join(root, 'e2e')), false);
  }
  manifest({ '@storybook/angular': '9' });
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /Angular.*--server-command/);
  assert.match(read(root, '.github/workflows/styleproof.yml'), /corepack install --global pnpm@11\.7\.0/);
  assert.match(read(root, 'playwright.styleproof.config.ts'), /workers: '100%'/);
});
