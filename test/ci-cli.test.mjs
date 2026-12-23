import { test } from 'node:test';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as ciRuntime from '../dist/ci.js';
import { ciOutputLines, classifyRestoreExit, detectPackageManagerPlan } from '../dist/ci.js';
import {
  applySpecRefOverlay,
  assertSpecAtRef,
  normalizeRepoRelativeSpec,
  resolveSpecRefToSha,
  shouldApplySpecRefOverlay,
} from '../dist/ci-spec-ref.js';
import { CiWorktreeSession } from '../dist/ci-worktree.js';
import {
  BASELINE_PROVENANCE_FILE,
  MAP_MANIFEST,
  expectedCompatibilityKey,
  expectedHarnessHash,
  readBaselineProvenance,
  readMapManifest,
  workingTreeDirty,
} from '../dist/map-store.js';
import { mkTmp, rmTmp, spawnSyncToCompletion } from './helpers.mjs';
import { stampCertifyingFixture } from './certifying-fixture.mjs';

// styleproof-ci packages the workflow's restore → capture-on-miss → replay →
// publish bash. The decision rules the old init.test.mjs asserted against the
// generated bash are pinned here against the module instead.

const here = path.dirname(fileURLToPath(import.meta.url));
const CI = path.join(here, '..', 'bin', 'styleproof-ci.mjs');
const INIT = path.join(here, '..', 'bin', 'styleproof-init.mjs');

test('styleproof-ci --help documents --no-upload for untrusted capture', () => {
  const res = runCi(['--help']);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /--no-upload/);
  assert.match(res.stdout, /untrusted PR jobs|write credentials/i);
});

test('styleproof-ci: an explicit --spec must stay inside the repository', () => {
  const root = mkTmp();
  try {
    const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    git('init', '-q');
    git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'init');
    const sha = git('rev-parse', 'HEAD').stdout.trim();
    fs.writeFileSync(path.join(root, 'package.json'), '{}');
    const res = runCi(['--spec', '../outside.spec.ts', '--base', sha, '--head', sha, '--no-store'], { CI: '1' }, root);
    assert.equal(res.status, 2, res.stdout + res.stderr);
    assert.match(res.stderr, /spec path must stay inside the repository/);
  } finally {
    rmTmp(root);
  }
});

function runCi(args, env = {}, cwd) {
  const merged = { ...process.env, ...env };
  // The driver keys its CI guard on this exact variable.
  if (!('CI' in env)) delete merged.CI;
  return spawnSync(process.execPath, [CI, ...args], { encoding: 'utf8', env: merged, cwd });
}

function realGitPath() {
  const which = spawnSync('which', ['git'], { encoding: 'utf8' });
  assert.equal(which.status, 0, which.stderr);
  return which.stdout.trim();
}

function npmShim(body = 'exit 0') {
  return `#!/bin/sh
case " $* " in
  *" styleproof@"*)
    prefix=""
    previous=""
    for argument do
      if [ "$previous" = "--prefix" ]; then prefix="$argument"; fi
      case "$argument" in --prefix=*) prefix="\${argument#--prefix=}" ;; esac
      previous="$argument"
    done
    if [ -n "$prefix" ]; then
      mkdir -p "$prefix/node_modules/styleproof" "$prefix/node_modules/@playwright/test"
      printf '{"name":"styleproof","type":"module","main":"index.js"}\\n' > "$prefix/node_modules/styleproof/package.json"
      printf 'export {}\\n' > "$prefix/node_modules/styleproof/index.js"
      printf '{"name":"@playwright/test","main":"index.cjs"}\\n' > "$prefix/node_modules/@playwright/test/package.json"
      printf 'module.exports = {}\\n' > "$prefix/node_modules/@playwright/test/index.cjs"
      exit 0
    fi
    ;;
esac
${body}
`;
}

/** Prepend a git wrapper on PATH for styleproof-ci subprocesses (setup still uses real git). */
function ciEnvWithGitWrapper(root, wrapperBody, env = {}) {
  const bin = path.join(root, 'git-bin');
  fs.mkdirSync(bin, { recursive: true });
  const script = `#!/bin/sh
${wrapperBody}
exec "$STYLEPROOF_CI_REAL_GIT" "$@"
`;
  fs.writeFileSync(path.join(bin, 'git'), script);
  fs.chmodSync(path.join(bin, 'git'), 0o755);
  return {
    ...env,
    STYLEPROOF_CI_REAL_GIT: realGitPath(),
    PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}`,
  };
}

test('classifyRestoreExit: 0 hit, 4 genuine miss, anything else a loud fault', () => {
  assert.equal(classifyRestoreExit(0), 'hit');
  assert.equal(classifyRestoreExit(4), 'miss');
  // Neither 0 nor 4 is a PERSISTENT map-store/network fault (the restore CLI
  // already retried): fail loudly instead of silently paying a cold recapture.
  assert.equal(classifyRestoreExit(5), 'fault');
  assert.equal(classifyRestoreExit(1), 'fault');
  assert.equal(classifyRestoreExit(137), 'fault');
  assert.equal(classifyRestoreExit(null), 'fault', 'a killed child never reads as a verdict');
  assert.equal(classifyRestoreExit(undefined), 'fault');
});

test('ciOutputLines: the exact steps.maps.outputs.* contract the workflow bash emitted', () => {
  assert.deepEqual(ciOutputLines(true, true), [
    'base-hit=true',
    'head-hit=true',
    'capture-needed=false',
    'base-capture-failed=false',
  ]);
  assert.deepEqual(ciOutputLines(true, false), [
    'base-hit=true',
    'head-hit=false',
    'capture-needed=true',
    'base-capture-failed=false',
  ]);
  assert.deepEqual(ciOutputLines(false, false, true), [
    'base-hit=false',
    'head-hit=false',
    'capture-needed=true',
    'base-capture-failed=true',
  ]);
});

test('ciOutputLines: ancestor reuse appends its own auditable output line, never reshaping the original four', () => {
  const ancestorSha = 'a'.repeat(40);
  assert.deepEqual(ciOutputLines(true, true, false, ancestorSha), [
    'base-hit=true',
    'head-hit=true',
    'capture-needed=false',
    'base-capture-failed=false',
    `base-restored-from-ancestor=${ancestorSha}`,
  ]);
  assert.deepEqual(
    ciOutputLines(true, true, false, ''),
    ['base-hit=true', 'head-hit=true', 'capture-needed=false', 'base-capture-failed=false'],
    'no reuse → the exact prior contract, byte for byte',
  );
});

test('cold base runtime: head file artifact is absolute in npm and pnpm exact installs', () => {
  const root = mkTmp();
  try {
    for (const manager of ['npm', 'pnpm']) {
      if (manager === 'pnpm') fs.writeFileSync(path.join(root, 'pnpm-lock.yaml'), '');
      const spec = ciRuntime.styleProofRuntimeSpec(
        { devDependencies: { styleproof: 'file:vendor/styleproof.tgz' } },
        root,
        '8.0.1',
      );
      const command = detectPackageManagerPlan(root).installExactStyleProof(spec, '/tmp/runtime');
      assert.equal(command.at(-1), `styleproof@file:${path.join(root, 'vendor/styleproof.tgz')}`);
    }
  } finally {
    rmTmp(root);
  }
});

test('cold base runtime: non-registry artifacts survive every package-manager plan', () => {
  const root = mkTmp();
  try {
    const artifacts = [
      ['file:vendor/runtime', '8.0.1'],
      ['link:../runtime', '8.0.1'],
      ['./runtime', '8.0.1'],
      ['file:runtime.tgz', `file:${path.join(root, 'runtime.tgz')}`],
      ['link:runtime.tgz', '8.0.1'],
      ['vendor/runtime.tgz', `file:${path.join(root, 'vendor/runtime.tgz')}`],
      ['/tmp/runtime.tgz', 'file:/tmp/runtime.tgz'],
      ['git+https://github.com/owner/repo.git#build', 'git+https://github.com/owner/repo.git#build'],
      ['https://github.com/owner/repo.git', 'https://github.com/owner/repo.git'],
      ['https://example.test/runtime.tgz', 'https://example.test/runtime.tgz'],
      ['git@github.com:example/runtime.git', 'git@github.com:example/runtime.git'],
      ['github:example/runtime#build', 'github:example/runtime#build'],
      ['example/runtime#build', 'example/runtime#build'],
    ];
    for (const lock of [null, 'yarn.lock', '.yarnrc.yml', 'pnpm-lock.yaml', 'bun.lock']) {
      if (lock) fs.writeFileSync(path.join(root, lock), '');
      const plan = detectPackageManagerPlan(root);
      for (const [declared, expected] of artifacts) {
        const spec = ciRuntime.styleProofRuntimeSpec({ dependencies: { styleproof: declared } }, root, '8.0.1');
        assert.equal(plan.installExactStyleProof(spec, '/tmp/runtime').at(-1), `styleproof@${expected}`, plan.name);
      }
    }
    assert.equal(ciRuntime.styleProofRuntimeSpec({}, root, '8.0.1'), '8.0.1');
  } finally {
    rmTmp(root);
  }
});

test('cold base installer reads the consumer manifest and logs the installed runtime, including without a manifest', () => {
  const root = mkTmp();
  try {
    const consumerCwd = path.join(root, 'consumer');
    const coldBaseCwd = path.join(root, 'base');
    fs.mkdirSync(consumerCwd);
    fs.mkdirSync(coldBaseCwd);
    fs.writeFileSync(
      path.join(coldBaseCwd, 'package.json'),
      JSON.stringify({ dependencies: { styleproof: 'file:wrong.tgz' } }),
    );
    const source = fs.readFileSync(CI, 'utf8');
    const installer = source.slice(
      source.indexOf('function installExactStyleProof('),
      source.indexOf('// ── Nearest-ancestor'),
    );
    for (const declared of [null, 'file:head.tgz', 'file:directory']) {
      if (declared === null) fs.rmSync(path.join(consumerCwd, 'package.json'), { force: true });
      else
        fs.writeFileSync(
          path.join(consumerCwd, 'package.json'),
          JSON.stringify({ devDependencies: { styleproof: declared } }),
        );
      const calls = [];
      const logs = [];
      const context = vm.createContext({
        fs,
        path,
        consumerCwd,
        OWN_VERSION: '8.0.1',
        styleProofRuntimeSpec: ciRuntime.styleProofRuntimeSpec,
        worktrees: { scratchRoot: () => root },
        log: (message) => logs.push(`styleproof-ci: ${message}`),
        runOrDie: (argv, label, options) => calls.push({ argv, label, options }),
      });
      vm.runInContext(`${installer}; globalThis.install = installExactStyleProof`, context);
      const pm = detectPackageManagerPlan(consumerCwd);
      context.install({ ...pm, isolatedStyleProofPackage: () => null }, coldBaseCwd);
      const expected = declared === 'file:head.tgz' ? `file:${path.join(consumerCwd, 'head.tgz')}` : '8.0.1';
      assert.equal(calls[0].argv.at(-1), `styleproof@${expected}`);
      assert.equal(calls[0].options.cwd, coldBaseCwd);
      assert.equal(logs[0], `styleproof-ci: cold base runtime: styleproof@${expected}`);
    }
  } finally {
    rmTmp(root);
  }
});

test('cold base runtime: registry specs keep the running version', () => {
  const root = mkTmp();
  try {
    for (const declared of ['8.0.0', '^8.0.0', 'latest']) {
      const spec = ciRuntime.styleProofRuntimeSpec({ dependencies: { styleproof: declared } }, root, '8.0.1');
      assert.equal(
        detectPackageManagerPlan(root).installExactStyleProof(spec, '/tmp/runtime').at(-1),
        'styleproof@8.0.1',
      );
    }
  } finally {
    rmTmp(root);
  }
});

test('detectPackageManagerPlan: lockfile detection at RUN time, commands as argv (no shell)', () => {
  const root = mkTmp('styleproof-ci-pm-');
  try {
    // npm by default. Its exact runtime install is isolated from the adopter.
    const npm = detectPackageManagerPlan(root);
    assert.equal(npm.name, 'npm');
    assert.deepEqual(npm.install, ['npm', 'ci']);
    assert.deepEqual(npm.installExactStyleProof('9.9.9', '/tmp/styleproof-runtime'), [
      'npm',
      'install',
      '--prefix',
      '/tmp/styleproof-runtime',
      '--no-save',
      '--package-lock=false',
      'styleproof@9.9.9',
    ]);
    assert.equal(
      npm.isolatedStyleProofPackage('/tmp/styleproof-runtime'),
      '/tmp/styleproof-runtime/node_modules/styleproof',
    );
    assert.deepEqual(npm.packageMetadataFiles, []);

    fs.writeFileSync(path.join(root, 'yarn.lock'), '');
    const yarn = detectPackageManagerPlan(root);
    assert.equal(yarn.name, 'yarn');
    assert.deepEqual(yarn.install, ['npx', '-y', 'yarn@1.22.22', 'install', '--frozen-lockfile', '--non-interactive']);
    assert.ok(yarn.installExactStyleProof('9.9.9', '/unused').includes('styleproof@9.9.9'));
    assert.equal(yarn.isolatedStyleProofPackage('/unused'), null);
    assert.deepEqual(yarn.packageMetadataFiles, ['package.json', 'yarn.lock']);

    // pnpm outranks yarn when both lockfiles exist.
    fs.writeFileSync(path.join(root, 'pnpm-lock.yaml'), '');
    const pnpm = detectPackageManagerPlan(root);
    assert.equal(pnpm.name, 'pnpm');
    assert.deepEqual(pnpm.installExactStyleProof('1.2.3', '/unused'), [
      'pnpm',
      'add',
      '--save-dev',
      '--save-exact',
      'styleproof@1.2.3',
    ]);
    assert.deepEqual(pnpm.packageMetadataFiles, ['package.json', 'pnpm-lock.yaml']);

    // Yarn Berry: a .yarnrc.yml (or packageManager yarn@2+) must NOT get the
    // pinned yarn 1 — Berry repos refuse it / can't parse the lockfile. Corepack
    // reads the repo's own pin and provisions the right release.
    fs.rmSync(path.join(root, 'pnpm-lock.yaml'));
    fs.writeFileSync(path.join(root, '.yarnrc.yml'), 'nodeLinker: node-modules\n');
    const berry = detectPackageManagerPlan(root);
    assert.equal(berry.name, 'yarn-berry');
    assert.deepEqual(berry.install, ['corepack', 'yarn', 'install', '--immutable']);
    assert.deepEqual(berry.installExactStyleProof('9.9.9', '/unused'), [
      'corepack',
      'yarn',
      'add',
      '--dev',
      '--exact',
      'styleproof@9.9.9',
    ]);
    assert.deepEqual(berry.packageMetadataFiles, ['package.json', 'yarn.lock']);
    fs.rmSync(path.join(root, '.yarnrc.yml'));

    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ packageManager: 'yarn@4.5.0' }));
    assert.equal(detectPackageManagerPlan(root).name, 'yarn-berry');
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ packageManager: 'yarn@1.22.22' }));
    assert.equal(detectPackageManagerPlan(root).name, 'yarn', 'a yarn 1 pin keeps the classic plan');
    fs.rmSync(path.join(root, 'package.json'));
    fs.writeFileSync(path.join(root, 'pnpm-lock.yaml'), '');

    // bun outranks everything; only the bun lockfile that actually exists is restored.
    fs.writeFileSync(path.join(root, 'bun.lockb'), '');
    const bun = detectPackageManagerPlan(root);
    assert.equal(bun.name, 'bun');
    assert.deepEqual(bun.install, ['bun', 'install', '--frozen-lockfile']);
    assert.deepEqual(bun.packageMetadataFiles, ['package.json', 'bun.lockb']);
  } finally {
    rmTmp(root);
  }
});

test(
  'styleproof-ci: exact npm runtime preserves locked dependencies and a valid Playwright baseline',
  { timeout: 30_000 },
  () => {
    const root = mkTmp('styleproof-ci-npm-isolation-');
    const remote = path.join(root, 'remote.git');
    const repo = path.join(root, 'consumer');
    const mapRoot = path.join(root, 'maps');
    const githubOutput = path.join(root, 'github-output');
    const playwrightFixture = path.join(root, 'playwright-fixture');
    const git = (cwd, args) => {
      const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim();
    };
    try {
      fs.mkdirSync(repo);
      git(root, ['init', '--bare', '-q', remote]);
      git(repo, ['init', '-q', '-b', 'main']);
      git(repo, ['config', 'user.email', 'styleproof@example.test']);
      git(repo, ['config', 'user.name', 'StyleProof Test']);
      git(repo, ['remote', 'add', 'origin', remote]);
      fs.writeFileSync(
        path.join(repo, 'package.json'),
        JSON.stringify({ private: true, dependencies: { 'rendering-library': '^1.0.0' } }),
      );
      fs.writeFileSync(path.join(repo, 'package-lock.json'), '{"lockfileVersion":3}\n');
      fs.writeFileSync(path.join(repo, 'styleproof.spec.ts'), '// capture fixture\n');
      fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules/\n.styleproof/\n');
      fs.writeFileSync(path.join(repo, 'app.txt'), 'base\n');
      git(repo, ['add', '-A']);
      git(repo, ['commit', '-qm', 'test: base']);
      const base = git(repo, ['rev-parse', 'HEAD']);
      fs.writeFileSync(path.join(repo, 'app.txt'), 'head\n');
      git(repo, ['add', 'app.txt']);
      git(repo, ['commit', '-qm', 'test: head']);
      const head = git(repo, ['rev-parse', 'HEAD']);
      git(repo, ['push', '-q', '-u', 'origin', 'main']);

      fs.writeFileSync(
        playwrightFixture,
        `#!/bin/sh
if [ "$1" = "install" ]; then exit 0; fi
runtime_styleproof=$(realpath node_modules/styleproof)
runtime_node_modules=$(dirname "$runtime_styleproof")
if [ "$(realpath "$runtime_node_modules/@playwright/test")" != "$(realpath node_modules/@playwright/test)" ]; then
  echo "StyleProof runner and adopter config would load different @playwright/test packages" >&2
  exit 42
fi
mkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR"
printf '{}' > "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/home@900.json"
cat node_modules/rendering-library/version > "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/rendering-version.txt"
`,
      );
      fs.chmodSync(playwrightFixture, 0o755);

      const bin = path.join(repo, 'node_modules', '.bin');
      fs.mkdirSync(bin, { recursive: true });
      fs.writeFileSync(
        path.join(bin, 'npm'),
        `#!/bin/sh
case " $* " in
  *" styleproof@"*)
    prefix=""
    previous=""
    for argument do
      if [ "$previous" = "--prefix" ]; then prefix="$argument"; fi
      case "$argument" in --prefix=*) prefix="\${argument#--prefix=}" ;; esac
      previous="$argument"
    done
    if [ -n "$prefix" ]; then
      mkdir -p "$prefix/node_modules/styleproof" "$prefix/node_modules/@playwright/test"
      printf '{"name":"styleproof","type":"module"}\\n' > "$prefix/node_modules/styleproof/package.json"
      printf '{"name":"@playwright/test"}\\n' > "$prefix/node_modules/@playwright/test/package.json"
    else
      printf 'range-resolved' > node_modules/rendering-library/version
    fi
    exit 0
    ;;
esac
mkdir -p node_modules/.bin node_modules/rendering-library node_modules/styleproof node_modules/@playwright/test
printf 'locked' > node_modules/rendering-library/version
printf '{"name":"styleproof","type":"module"}\\n' > node_modules/styleproof/package.json
printf '{"name":"@playwright/test"}\\n' > node_modules/@playwright/test/package.json
cp "$PLAYWRIGHT_FIXTURE" node_modules/.bin/playwright
chmod +x node_modules/.bin/playwright
`,
      );
      fs.writeFileSync(path.join(bin, 'playwright'), fs.readFileSync(playwrightFixture));
      fs.chmodSync(path.join(bin, 'npm'), 0o755);
      fs.chmodSync(path.join(bin, 'playwright'), 0o755);

      const result = runCi(
        ['--base', base, '--head', head, '--spec', 'styleproof.spec.ts', '--base-dir', mapRoot, '--force'],
        {
          CI: '1',
          PLAYWRIGHT_FIXTURE: playwrightFixture,
          STYLEPROOF_MAP_STORE_RESTORE_ATTEMPTS: '1',
          STYLEPROOF_SKIP_BROWSER_PREFLIGHT: '1',
          GITHUB_OUTPUT: githubOutput,
        },
        repo,
      );
      assert.equal(result.status, 0, result.stderr + result.stdout);
      assert.equal(
        fs.readFileSync(path.join(mapRoot, 'base', 'rendering-version.txt'), 'utf8'),
        fs.readFileSync(path.join(mapRoot, 'head', 'rendering-version.txt'), 'utf8'),
        'base and head captures use the same locked application dependency version',
      );
      assert.match(
        fs.readFileSync(githubOutput, 'utf8'),
        /base-capture-failed=false/,
        'the baseline remains valid instead of degrading every head map into a fake new surface',
      );
    } finally {
      rmTmp(root);
    }
  },
);

test(
  'styleproof-ci: application dependency migrations use one capture contract on cold and restored paths',
  { timeout: 30_000 },
  () => {
    const root = mkTmp('styleproof-ci-dependency-migration-');
    const remote = path.join(root, 'remote.git');
    const repo = path.join(root, 'consumer');
    const mapRoot = path.join(root, 'maps');
    const captureLog = path.join(root, 'capture.log');
    const git = (cwd, args) => {
      const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim();
    };
    const lockfile = (applicationVersion) =>
      `${JSON.stringify({
        lockfileVersion: 3,
        packages: {
          '': {
            dependencies: { 'application-library': applicationVersion },
            devDependencies: { '@playwright/test': '1.52.0' },
          },
          'node_modules/@playwright/test': { version: '1.52.0' },
          'node_modules/application-library': { version: applicationVersion },
        },
      })}\n`;
    try {
      fs.mkdirSync(repo);
      git(root, ['init', '--bare', '-q', remote]);
      git(repo, ['init', '-q', '-b', 'main']);
      git(repo, ['config', 'user.email', 'styleproof@example.test']);
      git(repo, ['config', 'user.name', 'StyleProof Test']);
      git(repo, ['remote', 'add', 'origin', remote]);
      fs.writeFileSync(
        path.join(repo, 'package.json'),
        JSON.stringify({
          private: true,
          dependencies: { 'application-library': '1.0.0' },
          devDependencies: { '@playwright/test': '1.52.0' },
        }),
      );
      fs.writeFileSync(path.join(repo, 'package-lock.json'), lockfile('1.0.0'));
      fs.writeFileSync(path.join(repo, 'styleproof.spec.ts'), '// capture fixture\n');
      fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules/\n.styleproof/\n');
      git(repo, ['add', '-A']);
      git(repo, ['commit', '-qm', 'test: base dependency']);
      const base = git(repo, ['rev-parse', 'HEAD']);

      fs.writeFileSync(
        path.join(repo, 'package.json'),
        JSON.stringify({
          private: true,
          dependencies: { 'application-library': '2.0.0' },
          devDependencies: { '@playwright/test': '1.52.0' },
        }),
      );
      fs.writeFileSync(path.join(repo, 'package-lock.json'), lockfile('2.0.0'));
      git(repo, ['add', '-A']);
      git(repo, ['commit', '-qm', 'test: head dependency']);
      const head = git(repo, ['rev-parse', 'HEAD']);
      git(repo, ['push', '-q', '-u', 'origin', 'main']);

      const bin = path.join(repo, 'node_modules', '.bin');
      fs.mkdirSync(bin, { recursive: true });
      const playwrightShim = path.join(root, 'playwright-shim');
      fs.writeFileSync(
        playwrightShim,
        `#!/bin/sh
if [ "$1" = "install" ]; then exit 0; fi
git rev-parse HEAD >> "$STYLEPROOF_TEST_CAPTURE_LOG"
env | grep -Ei '^STYLEPROOF_(ONLY_SURFACES|REUSE_FROM)=' > "$STYLEPROOF_TEST_CAPTURE_LOG.$STYLEMAP_DIR"
mkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR"
printf '{}' > "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/home@900.json"
`,
      );
      fs.chmodSync(playwrightShim, 0o755);
      fs.writeFileSync(
        path.join(bin, 'npm'),
        npmShim(`
mkdir -p node_modules/.bin node_modules/@playwright/test
printf '{"name":"@playwright/test","version":"1.52.0"}\\n' > node_modules/@playwright/test/package.json
cp "$STYLEPROOF_TEST_PLAYWRIGHT_SHIM" node_modules/.bin/playwright
chmod +x node_modules/.bin/playwright
exit 0
`),
      );
      fs.copyFileSync(playwrightShim, path.join(bin, 'playwright'));
      fs.chmodSync(path.join(bin, 'npm'), 0o755);
      fs.chmodSync(path.join(bin, 'playwright'), 0o755);

      const args = ['--base', base, '--head', head, '--spec', 'styleproof.spec.ts', '--base-dir', mapRoot, '--force'];
      const sharedEnv = {
        CI: '1',
        STYLEPROOF_MAP_STORE_RESTORE_ATTEMPTS: '1',
        STYLEPROOF_SKIP_BROWSER_PREFLIGHT: '1',
        STYLEPROOF_TEST_CAPTURE_LOG: captureLog,
        STYLEPROOF_TEST_PLAYWRIGHT_SHIM: playwrightShim,
      };
      const coldOutput = path.join(root, 'cold-output');
      const cold = runCi(
        args,
        {
          ...sharedEnv,
          GITHUB_OUTPUT: coldOutput,
          STYLEPROOF_ONLY_SURFACES: 'home',
          StyleProof_Reuse_From: path.join(root, 'inherited-maps'),
        },
        repo,
      );
      assert.equal(cold.status, 0, cold.stderr + cold.stdout);
      for (const side of ['base', 'head']) {
        assert.equal(fs.readFileSync(`${captureLog}.${side}`, 'utf8'), '', `${side} capture inherited filters`);
      }
      const coldBefore = readMapManifest(path.join(mapRoot, 'base'));
      const coldAfter = readMapManifest(path.join(mapRoot, 'head'));
      assert.notEqual(coldBefore.lockfileHash, coldAfter.lockfileHash, 'the original lockfile hashes remain evidence');
      assert.equal(coldBefore.compatibilityKey, coldAfter.compatibilityKey, 'cold captures share the sensor contract');
      assert.match(fs.readFileSync(coldOutput, 'utf8'), /capture-needed=true/);
      const captureCount = fs.readFileSync(captureLog, 'utf8').trim().split('\n').length;
      assert.equal(captureCount, 2, 'the cold path captures base and head once');

      fs.rmSync(mapRoot, { recursive: true, force: true });
      const restoredOutput = path.join(root, 'restored-output');
      const restored = runCi(args, { ...sharedEnv, GITHUB_OUTPUT: restoredOutput }, repo);
      assert.equal(restored.status, 0, restored.stderr + restored.stdout);
      const outputs = fs.readFileSync(restoredOutput, 'utf8');
      assert.match(outputs, /base-hit=true/);
      assert.match(outputs, /head-hit=true/);
      assert.match(outputs, /capture-needed=false/);
      assert.equal(
        fs.readFileSync(captureLog, 'utf8').trim().split('\n').length,
        captureCount,
        'the restored path does not recapture either side',
      );
      const restoredBefore = readMapManifest(path.join(mapRoot, 'base'));
      const restoredAfter = readMapManifest(path.join(mapRoot, 'head'));
      assert.equal(restoredBefore.compatibilityKey, restoredAfter.compatibilityKey);
      assert.equal(restoredBefore.lockfileHash, coldBefore.lockfileHash);
      assert.equal(restoredAfter.lockfileHash, coldAfter.lockfileHash);
    } finally {
      rmTmp(root);
    }
  },
);

test('styleproof-ci: refuses to run outside CI without --force (it force-checkouts commits)', () => {
  const res = runCi(['--base', 'a'.repeat(40), '--head', 'b'.repeat(40)]);
  assert.equal(res.status, 2);
  assert.match(res.stderr, /refusing to run outside CI/);
  assert.match(res.stderr, /on --head and\nuses ephemeral worktrees for --base/);
  assert.doesNotMatch(res.stderr, /\\n/);
  assert.match(res.stderr, /--force/);
});

test('styleproof-ci: usage errors exit 2', () => {
  assert.equal(runCi([]).status, 2, 'missing --base/--head');
  assert.match(runCi([]).stderr, /--base <sha> and --head <sha> are required/);
  assert.equal(runCi(['--base', 'x', '--head', 'y', '--nope']).status, 2, 'unknown flag');
});

test('styleproof-ci: --help documents --spec-ref', () => {
  const res = runCi(['--help']);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /--spec-ref/);
  assert.match(res.stdout, /--spec <path>/);
});

test('styleproof-ci: --spec-ref requires a non-empty value', () => {
  const missing = runCi(['--base', 'x', '--head', 'y', '--spec-ref']);
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /--spec-ref requires a non-empty git ref/);

  const empty = runCi(['--base', 'x', '--head', 'y', '--spec-ref=']);
  assert.equal(empty.status, 2);
  assert.match(empty.stderr, /--spec-ref requires a non-empty git ref/);
});

test('styleproof-ci: --spec-ref-if-missing validates its value and exclusivity', () => {
  const missing = runCi(['--base', 'x', '--head', 'y', '--spec-ref-if-missing']);
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /--spec-ref-if-missing requires a non-empty git ref/);

  const conflicting = runCi(['--base', 'x', '--head', 'y', '--spec-ref', 'HEAD', '--spec-ref-if-missing', 'HEAD']);
  assert.equal(conflicting.status, 2);
  assert.match(conflicting.stderr, /mutually exclusive/);
});

test('styleproof-ci: explicit spec overrides malformed encoded scaffold fallback', () => {
  const result = runCi(['--spec', 'safe/spec.ts'], { STYLEPROOF_SPEC_PATH_B64: '***not-base64***' });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /--base <sha> and --head <sha> are required/);
  assert.doesNotMatch(result.stderr, /not valid base64/);
});

test('normalizeRepoRelativeSpec: rejects absolute and out-of-repo paths', () => {
  const root = mkTmp('styleproof-ci-spec-path-');
  try {
    assert.throws(() => normalizeRepoRelativeSpec('/etc/passwd', root), /--spec must be a relative path/);
    assert.throws(() => normalizeRepoRelativeSpec('../outside.spec.ts', root), /stay inside the repository/);
    assert.equal(normalizeRepoRelativeSpec('e2e/styleproof.spec.ts', root), 'e2e/styleproof.spec.ts');
  } finally {
    rmTmp(root);
  }
});

test('normalizeRepoRelativeSpec: a repository at the filesystem root accepts an in-repo spec', () => {
  const root = path.parse(process.cwd()).root;
  assert.equal(normalizeRepoRelativeSpec('e2e/styleproof.spec.ts', root), 'e2e/styleproof.spec.ts');
  assert.throws(() => normalizeRepoRelativeSpec('../outside.spec.ts', root), /stay inside the repository/);
});

test('styleproof-ci: invalid --spec-ref fails loudly before capture', () => {
  const root = mkTmp('styleproof-ci-bad-ref-');
  const remote = path.join(root, 'remote.git');
  const repo = path.join(root, 'consumer');
  const mapRoot = path.join(root, 'maps');
  const git = (cwd, args) => {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  try {
    fs.mkdirSync(repo);
    git(root, ['init', '--bare', '-q', remote]);
    git(repo, ['init', '-q', '-b', 'main']);
    git(repo, ['config', 'user.email', 'styleproof@example.test']);
    git(repo, ['config', 'user.name', 'StyleProof Test']);
    git(repo, ['remote', 'add', 'origin', remote]);
    fs.writeFileSync(path.join(repo, 'package.json'), '{"private":true}\n');
    fs.writeFileSync(path.join(repo, 'styleproof.spec.ts'), '// base\n');
    git(repo, ['add', '-A']);
    git(repo, ['commit', '-qm', 'base']);
    const base = git(repo, ['rev-parse', 'HEAD']);
    fs.writeFileSync(path.join(repo, 'styleproof.spec.ts'), '// head\n');
    git(repo, ['add', 'styleproof.spec.ts']);
    git(repo, ['commit', '-qm', 'head']);
    const head = git(repo, ['rev-parse', 'HEAD']);
    git(repo, ['push', '-q', '-u', 'origin', 'main']);

    const bin = path.join(repo, 'node_modules', '.bin');
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, 'npm'), npmShim());
    fs.writeFileSync(path.join(bin, 'playwright'), '#!/bin/sh\nif [ "$1" = "install" ]; then exit 0; fi\nexit 0\n');
    fs.chmodSync(path.join(bin, 'npm'), 0o755);
    fs.chmodSync(path.join(bin, 'playwright'), 0o755);

    const missingRef = runCi(
      [
        '--base',
        base,
        '--head',
        head,
        '--spec',
        'styleproof.spec.ts',
        '--spec-ref',
        'not-a-real-ref',
        '--base-dir',
        mapRoot,
        '--force',
      ],
      { CI: '1', STYLEPROOF_MAP_STORE_RESTORE_ATTEMPTS: '1' },
      repo,
    );
    assert.equal(missingRef.status, 2, missingRef.stderr);
    assert.match(missingRef.stderr, /could not resolve --spec-ref/);
    assert.equal(git(repo, ['rev-parse', 'HEAD']), head, 'consumer checkout never visits --base');
    assert.equal(fs.readFileSync(path.join(repo, 'styleproof.spec.ts'), 'utf8'), '// head\n');
  } finally {
    rmTmp(root);
  }
});

test(
  'styleproof-init: generated first-adoption command captures a paired base with the head harness',
  { timeout: 30_000 },
  () => {
    const root = mkTmp('styleproof-ci-spec-ref-');
    const remote = path.join(root, 'remote.git');
    const repo = path.join(root, 'consumer');
    const mapRoot = path.join(root, 'styleproof-maps');
    const output = path.join(root, 'github-output');
    const pmLog = path.join(root, 'package-managers');
    const git = (cwd, args) => {
      const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim();
    };
    try {
      fs.mkdirSync(repo);
      git(root, ['init', '--bare', '-q', remote]);
      git(repo, ['init', '-q', '-b', 'main']);
      git(repo, ['config', 'user.email', 'styleproof@example.test']);
      git(repo, ['config', 'user.name', 'StyleProof Test']);
      git(repo, ['remote', 'add', 'origin', remote]);
      fs.writeFileSync(
        path.join(repo, 'package.json'),
        JSON.stringify({ private: true, scripts: { build: 'build', start: 'serve' } }),
      );
      fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules/\n.styleproof/\n');
      fs.writeFileSync(path.join(repo, 'app.txt'), 'base-app\n');
      git(repo, ['add', '-A']);
      git(repo, ['commit', '-qm', 'test: base']);
      const base = git(repo, ['rev-parse', 'HEAD']);
      const initialized = spawnSync(process.execPath, [INIT], { cwd: repo, encoding: 'utf8' });
      assert.equal(initialized.status, 0, initialized.stderr);
      // JSON-only config: a discovered .ts must not be shadowed by sibling JSON.
      // Nodes that cannot evaluate TypeScript keep a JSON file and no .ts.
      fs.unlinkSync(path.join(repo, 'styleproof.config.ts'));
      fs.writeFileSync(
        path.join(repo, 'styleproof.config.json'),
        JSON.stringify({ blocking: 'advisory', requireApproval: true }, null, 2),
      );
      const generatedSpec = path.join(repo, 'e2e', 'styleproof.spec.ts');
      fs.writeFileSync(generatedSpec, `import './head-only-fixture';\n${fs.readFileSync(generatedSpec, 'utf8')}`);
      fs.writeFileSync(path.join(repo, 'e2e', 'head-only-fixture.ts'), 'HEAD_ONLY_FIXTURE=true\n');
      const headSpec = fs.readFileSync(generatedSpec, 'utf8');
      const headConfig = fs.readFileSync(path.join(repo, 'playwright.styleproof.config.ts'), 'utf8');
      fs.writeFileSync(path.join(repo, 'app.txt'), 'head-app\n');
      git(repo, ['add', '-A']);
      git(repo, ['commit', '-qm', 'test: head']);
      const head = git(repo, ['rev-parse', 'HEAD']);
      git(repo, ['push', '-q', '-u', 'origin', 'main']);

      const bin = path.join(repo, 'node_modules', '.bin');
      fs.mkdirSync(bin, { recursive: true });
      fs.writeFileSync(path.join(bin, 'npm'), npmShim('git rev-parse HEAD >> "$PM_LOG"\nexit 0'));
      fs.writeFileSync(
        path.join(bin, 'playwright'),
        `#!/bin/sh
if [ "$1" = "install" ]; then exit 0; fi
if [ "$(git rev-parse HEAD)" = "$BASE_FAIL_SHA" ]; then exit 1; fi
node -e "require.resolve('@playwright/test'); require.resolve('styleproof')" || exit 43
if [ "$(git rev-parse HEAD)" = "$FIRST_ADOPTION_BASE" ]; then
  runtime_styleproof=$(realpath node_modules/styleproof)
  runtime_node_modules=$(dirname "$runtime_styleproof")
  if [ "$(realpath "$runtime_node_modules/@playwright/test")" != "$(realpath node_modules/@playwright/test)" ]; then
    echo "first-adoption runner and generated config resolve different @playwright/test packages" >&2
    exit 44
  fi
fi
mkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR"
printf '{}' > "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/home@900.json"
if [ -f e2e/styleproof.spec.ts ]; then cp e2e/styleproof.spec.ts "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/captured-spec.ts"; fi
if [ -f e2e/head-only-fixture.ts ]; then cp e2e/head-only-fixture.ts "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/captured-fixture.ts"; fi
if [ -f playwright.styleproof.config.ts ]; then cp playwright.styleproof.config.ts "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/captured-config.ts"; fi
if [ -f app.txt ]; then cp app.txt "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/captured-app.txt"; fi
git status --porcelain --untracked-files=all > "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/git-status.txt" || true
`,
      );
      const installedPlaywrightPackage = path.join(repo, 'node_modules', '@playwright', 'test', 'package.json');
      fs.mkdirSync(path.dirname(installedPlaywrightPackage), { recursive: true });
      fs.writeFileSync(
        installedPlaywrightPackage,
        '{"name":"@playwright/test","version":"1.52.0","main":"index.cjs"}\n',
      );
      fs.writeFileSync(path.join(path.dirname(installedPlaywrightPackage), 'index.cjs'), 'module.exports = {}\n');
      fs.symlinkSync(path.join(here, '..'), path.join(repo, 'node_modules', 'styleproof'), 'dir');
      fs.chmodSync(path.join(bin, 'npm'), 0o755);
      fs.chmodSync(path.join(bin, 'playwright'), 0o755);

      const workflow = fs.readFileSync(path.join(repo, '.github', 'workflows', 'styleproof.yml'), 'utf8');
      const generatedMapScript = workflow
        .match(/- id: maps[\s\S]*?run: \|\n([\s\S]*?)\n {6}- (?:uses|if|name):/)?.[1]
        ?.split('\n')
        .map((line) => line.replace(/^ {10}/, ''))
        .join('\n')
        .replaceAll('${{ github.event.pull_request.base.sha }}', base)
        .replaceAll('${{ github.event.pull_request.head.sha }}', head)
        .replaceAll('${{ runner.temp }}', root);
      assert.ok(generatedMapScript, 'the generated workflow exposes an executable map step');
      const result = spawnSync('/bin/bash', ['-c', generatedMapScript], {
        cwd: repo,
        encoding: 'utf8',
        env: {
          ...process.env,
          CI: '1',
          PM_LOG: pmLog,
          FIRST_ADOPTION_BASE: base,
          GITHUB_OUTPUT: output,
          STYLEPROOF_MAP_STORE_RESTORE_ATTEMPTS: '1',
          STYLEPROOF_SKIP_BROWSER_PREFLIGHT: '1',
        },
      });
      assert.equal(result.status, 0, result.stderr + result.stdout);
      assert.equal(git(repo, ['rev-parse', 'HEAD']), head);
      assert.equal(fs.readFileSync(path.join(repo, 'e2e', 'styleproof.spec.ts'), 'utf8'), headSpec);
      assert.ok(
        fs.existsSync(path.join(mapRoot, 'base', 'captured-spec.ts')),
        `cold base capture did not preserve the overlaid spec:\n${result.stderr}${result.stdout}`,
      );
      assert.equal(fs.readFileSync(path.join(mapRoot, 'base', 'captured-spec.ts'), 'utf8'), headSpec);
      assert.equal(
        fs.readFileSync(path.join(mapRoot, 'base', 'captured-fixture.ts'), 'utf8'),
        'HEAD_ONLY_FIXTURE=true\n',
        'cold base capture receives the head-only harness dependency',
      );
      assert.equal(
        fs.readFileSync(path.join(mapRoot, 'base', 'captured-config.ts'), 'utf8'),
        headConfig,
        'first-adoption base capture receives the head production Playwright config',
      );
      assert.equal(fs.readFileSync(path.join(mapRoot, 'base', 'captured-app.txt'), 'utf8'), 'base-app\n');
      assert.match(
        fs.readFileSync(path.join(mapRoot, 'base', 'git-status.txt'), 'utf8'),
        /e2e\/head-only-fixture\.ts/,
        'the head-only file is physically present while dirtyAllow keeps the map publishable',
      );
      const installedAt = fs.readFileSync(pmLog, 'utf8').trim().split('\n');
      assert.equal(installedAt[0], base, 'base install runs at the base commit');
      assert.equal(installedAt.at(-1), head, 'head install runs at the head commit');
      assert.match(result.stderr, /overlaying 3 spec-harness file\(s\) from/);
      assert.match(generatedMapScript, /--spec-ref-if-missing "\$HEAD_SHA"/);
      assert.match(
        generatedMapScript,
        /--no-store/,
        'the default single-workflow scaffold runs with no map-store branch and therefore no upload',
      );

      // Untrusted generated capture intentionally leaves maps local (artifact-only).
      // A second generated run therefore cannot restore from styleproof-maps.
      fs.rmSync(mapRoot, { recursive: true, force: true });
      const secondOutput = path.join(root, 'github-output-second');
      const second = spawnSync('/bin/bash', ['-c', generatedMapScript], {
        cwd: repo,
        encoding: 'utf8',
        env: {
          ...process.env,
          CI: '1',
          PM_LOG: pmLog,
          FIRST_ADOPTION_BASE: base,
          GITHUB_OUTPUT: secondOutput,
          STYLEPROOF_MAP_STORE_RESTORE_ATTEMPTS: '1',
          STYLEPROOF_SKIP_BROWSER_PREFLIGHT: '1',
        },
      });
      assert.equal(second.status, 0, second.stderr + second.stdout);
      const secondOutputs = fs.readFileSync(secondOutput, 'utf8');
      assert.match(
        secondOutputs,
        /base-hit=false/,
        'no-upload capture must not leave a map-store hit for the next PR job',
      );
      assert.match(secondOutputs, /head-hit=false/);
      assert.match(secondOutputs, /capture-needed=true/);

      // The publish/restore contract still holds when upload is allowed (the
      // trusted publish-base job on the default branch). Prove it with the same
      // first-adoption args minus the generated --no-store and --no-upload flags.
      fs.rmSync(mapRoot, { recursive: true, force: true });
      const publishOutput = path.join(root, 'github-output-publish');
      const publishScript = generatedMapScript.replace(/ --no-(store|upload)\b/g, '');
      assert.doesNotMatch(publishScript, /--no-(store|upload)/);
      const published = spawnSync('/bin/bash', ['-c', publishScript], {
        cwd: repo,
        encoding: 'utf8',
        env: {
          ...process.env,
          CI: '1',
          PM_LOG: pmLog,
          FIRST_ADOPTION_BASE: base,
          GITHUB_OUTPUT: publishOutput,
          STYLEPROOF_MAP_STORE_RESTORE_ATTEMPTS: '1',
          STYLEPROOF_SKIP_BROWSER_PREFLIGHT: '1',
        },
      });
      assert.equal(published.status, 0, published.stderr + published.stdout);

      fs.rmSync(mapRoot, { recursive: true, force: true });
      const restoreOutput = path.join(root, 'github-output-restore');
      const restored = spawnSync('/bin/bash', ['-c', publishScript], {
        cwd: repo,
        encoding: 'utf8',
        env: {
          ...process.env,
          CI: '1',
          PM_LOG: pmLog,
          FIRST_ADOPTION_BASE: base,
          GITHUB_OUTPUT: restoreOutput,
          STYLEPROOF_MAP_STORE_RESTORE_ATTEMPTS: '1',
          STYLEPROOF_SKIP_BROWSER_PREFLIGHT: '1',
        },
      });
      assert.equal(restored.status, 0, restored.stderr + restored.stdout);
      const restoreOutputs = fs.readFileSync(restoreOutput, 'utf8');
      assert.match(restoreOutputs, /base-hit=true/, 'the overlay-published base bundle restores on the next run');
      assert.match(restoreOutputs, /head-hit=true/);
      assert.match(restoreOutputs, /capture-needed=false/);
      assert.doesNotMatch(restored.stderr, /rebuilding the pair cold/, 'no silent repeat of the cold rebuild');
    } finally {
      rmTmp(root);
    }
  },
);

test(
  'styleproof-ci: symbolic --spec-ref resolves in the consumer; base spawns prefer the worktree install',
  { timeout: 30_000 },
  () => {
    const root = mkTmp('styleproof-ci-symbolic-ref-');
    const remote = path.join(root, 'remote.git');
    const repo = path.join(root, 'consumer');
    const mapRoot = path.join(root, 'maps');
    const git = (cwd, args) => {
      const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim();
    };
    try {
      fs.mkdirSync(repo);
      git(root, ['init', '--bare', '-q', remote]);
      git(repo, ['init', '-q', '-b', 'main']);
      git(repo, ['config', 'user.email', 'styleproof@example.test']);
      git(repo, ['config', 'user.name', 'StyleProof Test']);
      git(repo, ['remote', 'add', 'origin', remote]);
      fs.writeFileSync(path.join(repo, 'package.json'), '{"private":true}\n');
      fs.writeFileSync(path.join(repo, 'styleproof.spec.ts'), 'SPEC_BYTES=BASE\n');
      fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules/\n.styleproof/\n');
      git(repo, ['add', '-A']);
      git(repo, ['commit', '-qm', 'test: base']);
      const base = git(repo, ['rev-parse', 'HEAD']);
      fs.writeFileSync(path.join(repo, 'styleproof.spec.ts'), 'SPEC_BYTES=HEAD\n');
      git(repo, ['add', '-A']);
      git(repo, ['commit', '-qm', 'test: head']);
      const head = git(repo, ['rev-parse', 'HEAD']);
      git(repo, ['push', '-q', '-u', 'origin', 'main']);

      const bin = path.join(repo, 'node_modules', '.bin');
      fs.mkdirSync(bin, { recursive: true });
      // The base-side install (cwd = the cold-base worktree) plants the worktree's
      // OWN playwright, marking captures "worktree". It must never clobber the
      // consumer's install, which marks captures "consumer".
      fs.writeFileSync(
        path.join(bin, 'npm'),
        npmShim(`
if [ ! -f node_modules/.bin/playwright ]; then
  mkdir -p node_modules/.bin
  cat > node_modules/.bin/playwright <<'EOF'
#!/bin/sh
if [ "$1" = "install" ]; then exit 0; fi
mkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR"
printf '{}' > "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/home@900.json"
cp styleproof.spec.ts "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/captured-spec.ts"
printf 'worktree' > "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/resolved-from.txt"
EOF
  chmod +x node_modules/.bin/playwright
fi
exit 0
`),
      );
      fs.writeFileSync(
        path.join(bin, 'playwright'),
        `#!/bin/sh
if [ "$1" = "install" ]; then exit 0; fi
mkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR"
printf '{}' > "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/home@900.json"
cp styleproof.spec.ts "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/captured-spec.ts"
printf 'consumer' > "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/resolved-from.txt"
`,
      );
      fs.chmodSync(path.join(bin, 'npm'), 0o755);
      fs.chmodSync(path.join(bin, 'playwright'), 0o755);

      // Symbolic HEAD: in the detached base worktree HEAD *is* --base, so before
      // the fix this silently overlaid the base's own spec (SPEC_BYTES=BASE).
      const result = runCi(
        [
          '--base',
          base,
          '--head',
          head,
          '--spec',
          'styleproof.spec.ts',
          '--spec-ref',
          'HEAD',
          '--base-dir',
          mapRoot,
          '--force',
        ],
        { CI: '1', STYLEPROOF_MAP_STORE_RESTORE_ATTEMPTS: '1', STYLEPROOF_SKIP_BROWSER_PREFLIGHT: '1' },
        repo,
      );
      assert.equal(result.status, 0, result.stderr + result.stdout);
      assert.match(result.stderr, new RegExp(`--spec-ref HEAD resolved to ${head}`));
      assert.equal(
        fs.readFileSync(path.join(mapRoot, 'base', 'captured-spec.ts'), 'utf8'),
        'SPEC_BYTES=HEAD\n',
        'symbolic HEAD means the CONSUMER head, not the base worktree HEAD',
      );
      assert.equal(
        fs.readFileSync(path.join(mapRoot, 'base', 'resolved-from.txt'), 'utf8'),
        'worktree',
        'base capture resolves playwright from the worktree install first',
      );
      assert.equal(
        fs.readFileSync(path.join(mapRoot, 'head', 'resolved-from.txt'), 'utf8'),
        'consumer',
        'head capture keeps resolving from the consumer install',
      );
    } finally {
      rmTmp(root);
    }
  },
);

test(
  "styleproof-ci: the HEAD commit's styleproof.config.json governs the run, not the invoking checkout",
  { timeout: 30_000 },
  () => {
    const root = mkTmp('styleproof-ci-head-config-');
    const remote = path.join(root, 'remote.git');
    const repo = path.join(root, 'consumer');
    const mapRoot = path.join(root, 'maps');
    const git = (cwd, args) => {
      const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim();
    };
    try {
      fs.mkdirSync(repo);
      git(root, ['init', '--bare', '-q', remote]);
      git(repo, ['init', '-q', '-b', 'main']);
      git(repo, ['config', 'user.email', 'styleproof@example.test']);
      git(repo, ['config', 'user.name', 'StyleProof Test']);
      git(repo, ['remote', 'add', 'origin', remote]);
      fs.writeFileSync(path.join(repo, 'package.json'), '{"private":true}\n');
      fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules/\n.styleproof/\n');
      // Base: spec at old.spec.ts, config points there.
      fs.writeFileSync(path.join(repo, 'old.spec.ts'), '// old spec\n');
      fs.writeFileSync(path.join(repo, 'styleproof.config.json'), '{"spec":"old.spec.ts"}\n');
      git(repo, ['add', '-A']);
      git(repo, ['commit', '-qm', 'test: base']);
      const base = git(repo, ['rev-parse', 'HEAD']);
      // Head: the spec MOVED via config alone — no --spec flag anywhere.
      git(repo, ['mv', 'old.spec.ts', 'new.spec.ts']);
      fs.writeFileSync(path.join(repo, 'styleproof.config.json'), '{"spec":"new.spec.ts"}\n');
      git(repo, ['add', '-A']);
      git(repo, ['commit', '-qm', 'test: head moves the spec']);
      const head = git(repo, ['rev-parse', 'HEAD']);
      git(repo, ['push', '-q', '-u', 'origin', 'main']);
      // The invoking checkout sits at BASE — the stand-in for the PR merge
      // commit the workflow checks out, which is NOT the head.
      git(repo, ['checkout', '-q', base]);

      const bin = path.join(repo, 'node_modules', '.bin');
      fs.mkdirSync(bin, { recursive: true });
      fs.writeFileSync(path.join(bin, 'npm'), npmShim());
      fs.writeFileSync(
        path.join(bin, 'playwright'),
        `#!/bin/sh
if [ "$1" = "install" ]; then exit 0; fi
mkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR"
printf '{}' > "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/home@900.json"
`,
      );
      fs.chmodSync(path.join(bin, 'npm'), 0o755);
      fs.chmodSync(path.join(bin, 'playwright'), 0o755);

      const result = runCi(
        ['--base', base, '--head', head, '--base-dir', mapRoot, '--force'],
        { CI: '1', STYLEPROOF_MAP_STORE_RESTORE_ATTEMPTS: '1', STYLEPROOF_SKIP_BROWSER_PREFLIGHT: '1' },
        repo,
      );
      // Before the fix, config was read from the pre-checkout tree (base here):
      // spec resolved to old.spec.ts, which the head no longer has — exit 2.
      assert.equal(result.status, 0, result.stderr + result.stdout);
      assert.equal(git(repo, ['rev-parse', 'HEAD']), head);
      assert.ok(fs.existsSync(path.join(mapRoot, 'head', 'home@900.json')));

      // A spec MOVE plus --spec-ref must not die exit 2. Both sides run the ref's spec at its new
      // path: two specs could never be compared, so the pair is held for a person (#1628).
      fs.rmSync(mapRoot, { recursive: true, force: true });
      const withRef = runCi(
        ['--base', base, '--head', head, '--spec-ref', head, '--base-dir', mapRoot, '--force'],
        { CI: '1', STYLEPROOF_MAP_STORE_RESTORE_ATTEMPTS: '1', STYLEPROOF_SKIP_BROWSER_PREFLIGHT: '1' },
        repo,
      );
      assert.equal(withRef.status, 0, withRef.stderr + withRef.stdout);
      assert.match(withRef.stderr, /overlaying 1 spec-harness file\(s\) from \w+ for base capture/);
      const sidecar = JSON.parse(fs.readFileSync(path.join(mapRoot, 'styleproof-ci-outputs.json'), 'utf8'));
      assert.equal(sidecar.specChanged.spec, 'new.spec.ts');
    } finally {
      rmTmp(root);
    }
  },
);

test('styleproof-ci: --spec-ref can keep the capture harness outside product commits', { timeout: 30_000 }, () => {
  const root = mkTmp('styleproof-ci-external-spec-ref-');
  const remote = path.join(root, 'remote.git');
  const repo = path.join(root, 'consumer');
  const mapRoot = path.join(root, 'maps');
  const output = path.join(root, 'github-output');
  const git = (cwd, args, expectedStatus = 0) => {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
    assert.equal(result.status, expectedStatus, result.stderr);
    return result.stdout.trim();
  };
  try {
    fs.mkdirSync(repo);
    git(root, ['init', '--bare', '-q', remote]);
    git(repo, ['init', '-q', '-b', 'main']);
    git(repo, ['config', 'user.email', 'styleproof@example.test']);
    git(repo, ['config', 'user.name', 'StyleProof Test']);
    git(repo, ['remote', 'add', 'origin', remote]);
    fs.writeFileSync(path.join(repo, 'package.json'), '{"private":true}\n');
    fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules/\n.styleproof/\ntests/styleproof/\n');
    fs.writeFileSync(path.join(repo, 'app.txt'), 'base-app\n');
    git(repo, ['add', '-A']);
    git(repo, ['commit', '-qm', 'test: base']);
    const base = git(repo, ['rev-parse', 'HEAD']);
    fs.writeFileSync(path.join(repo, 'app.txt'), 'head-app\n');
    git(repo, ['add', 'app.txt']);
    git(repo, ['commit', '-qm', 'test: head']);
    const head = git(repo, ['rev-parse', 'HEAD']);

    git(repo, ['checkout', '-qb', 'styleproof-harness']);
    fs.mkdirSync(path.join(repo, 'tests', 'styleproof'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, 'tests', 'styleproof', 'styleproof.spec.ts'),
      "import './fixture';\nSPEC_BYTES=EXTERNAL\n",
    );
    fs.writeFileSync(path.join(repo, 'tests', 'styleproof', 'fixture.ts'), 'EXTERNAL_FIXTURE=true\n');
    git(repo, ['add', '-f', 'tests/styleproof']);
    git(repo, ['commit', '-qm', 'test: external capture harness']);
    const specRef = git(repo, ['rev-parse', 'HEAD']);
    git(repo, ['checkout', '-q', head]);
    git(repo, ['push', '-q', 'origin', `${head}:refs/heads/main`, `${specRef}:refs/heads/styleproof-harness`]);

    git(repo, ['cat-file', '-e', `${base}:tests/styleproof/styleproof.spec.ts`], 128);
    git(repo, ['cat-file', '-e', `${head}:tests/styleproof/styleproof.spec.ts`], 128);

    const bin = path.join(repo, 'node_modules', '.bin');
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, 'npm'), npmShim());
    fs.writeFileSync(
      path.join(bin, 'playwright'),
      `#!/bin/sh
if [ "$1" = "install" ]; then exit 0; fi
if [ ! -f tests/styleproof/styleproof.spec.ts ] || [ ! -f tests/styleproof/fixture.ts ]; then
  echo "external StyleProof harness is missing" >&2
  exit 42
fi
mkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR"
printf '{}' > "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/home@900.json"
cp tests/styleproof/styleproof.spec.ts "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/captured-spec.ts"
cp tests/styleproof/fixture.ts "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/captured-fixture.ts"
cp app.txt "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/captured-app.txt"
`,
    );
    fs.chmodSync(path.join(bin, 'npm'), 0o755);
    fs.chmodSync(path.join(bin, 'playwright'), 0o755);

    const result = runCi(
      [
        '--base',
        base,
        '--head',
        head,
        '--spec',
        'tests/styleproof/styleproof.spec.ts',
        '--spec-ref',
        specRef,
        '--base-dir',
        mapRoot,
        '--force',
      ],
      {
        CI: '1',
        GITHUB_OUTPUT: output,
        STYLEPROOF_MAP_STORE_RESTORE_ATTEMPTS: '1',
        STYLEPROOF_SKIP_BROWSER_PREFLIGHT: '1',
      },
      repo,
    );

    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.equal(fs.readFileSync(path.join(mapRoot, 'base', 'captured-app.txt'), 'utf8'), 'base-app\n');
    assert.equal(fs.readFileSync(path.join(mapRoot, 'head', 'captured-app.txt'), 'utf8'), 'head-app\n');
    for (const side of ['base', 'head']) {
      assert.equal(
        fs.readFileSync(path.join(mapRoot, side, 'captured-spec.ts'), 'utf8'),
        "import './fixture';\nSPEC_BYTES=EXTERNAL\n",
      );
      assert.equal(fs.readFileSync(path.join(mapRoot, side, 'captured-fixture.ts'), 'utf8'), 'EXTERNAL_FIXTURE=true\n');
    }
    assert.equal(fs.existsSync(path.join(repo, 'tests', 'styleproof', 'styleproof.spec.ts')), false);
    assert.equal(git(repo, ['status', '--porcelain']), '', 'the product checkout has no harness residue');
    assert.match(fs.readFileSync(output, 'utf8'), /base-capture-failed=false/);
  } finally {
    rmTmp(root);
  }
});

test('CiWorktreeSession: construction prunes stale worktree registrations from a prior hard kill', () => {
  const root = mkTmp('styleproof-ci-prune-');
  try {
    const repo = path.join(root, 'repo');
    fs.mkdirSync(repo);
    const git = (args) => {
      const result = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim();
    };
    git(['init', '-q', '-b', 'main']);
    git(['config', 'user.email', 'styleproof@example.test']);
    git(['config', 'user.name', 'StyleProof Test']);
    fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n');
    git(['add', '-A']);
    git(['commit', '-qm', 'test: one']);
    // A prior run's worktree whose scratch dir a SIGKILL left deleted but registered.
    const stale = path.join(root, 'stale-wt');
    git(['worktree', 'add', '--detach', stale, 'HEAD']);
    fs.rmSync(stale, { recursive: true, force: true });
    assert.match(git(['worktree', 'list']), /stale-wt/);

    const session = new CiWorktreeSession(repo, path.join(root, 'scratch'));
    try {
      assert.doesNotMatch(git(['worktree', 'list']), /stale-wt/, 'session start reclaims the residue');
    } finally {
      session.dispose();
    }
  } finally {
    rmTmp(root);
  }
});

test('resolveSpecRefToSha: resolves refs in the given checkout, rejects the unresolvable', () => {
  const root = mkTmp('styleproof-ci-resolve-ref-');
  try {
    const git = (args) => {
      const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim();
    };
    git(['init', '-q', '-b', 'main']);
    git(['config', 'user.email', 'styleproof@example.test']);
    git(['config', 'user.name', 'StyleProof Test']);
    fs.writeFileSync(path.join(root, 'a.txt'), 'a\n');
    git(['add', '-A']);
    git(['commit', '-qm', 'test: one']);
    const sha = git(['rev-parse', 'HEAD']);
    assert.equal(resolveSpecRefToSha('HEAD', root), sha);
    assert.equal(resolveSpecRefToSha('main', root), sha);
    assert.equal(resolveSpecRefToSha(sha, root), sha, 'an explicit SHA resolves to itself');
    assert.throws(() => resolveSpecRefToSha('no-such-ref', root), /could not resolve --spec-ref no-such-ref/);
  } finally {
    rmTmp(root);
  }
});

test(
  'styleproof-ci: base capture failure still restores spec-ref overlay before head capture',
  { timeout: 30_000 },
  () => {
    const root = mkTmp('styleproof-ci-spec-ref-restore-');
    const remote = path.join(root, 'remote.git');
    const repo = path.join(root, 'consumer');
    const mapRoot = path.join(root, 'maps');
    const probe = path.join(root, 'spec-ref-probe.txt');
    const git = (cwd, args) => {
      const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim();
    };
    try {
      fs.mkdirSync(repo);
      git(root, ['init', '--bare', '-q', remote]);
      git(repo, ['init', '-q', '-b', 'main']);
      git(repo, ['config', 'user.email', 'styleproof@example.test']);
      git(repo, ['config', 'user.name', 'StyleProof Test']);
      git(repo, ['remote', 'add', 'origin', remote]);
      fs.writeFileSync(path.join(repo, 'package.json'), '{"private":true}\n');
      fs.writeFileSync(path.join(repo, 'styleproof.spec.ts'), 'SPEC_BYTES=BASE\n');
      fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules/\n.styleproof/\n');
      git(repo, ['add', '-A']);
      git(repo, ['commit', '-qm', 'base']);
      const base = git(repo, ['rev-parse', 'HEAD']);
      fs.writeFileSync(path.join(repo, 'styleproof.spec.ts'), 'SPEC_BYTES=HEAD\n');
      git(repo, ['add', 'styleproof.spec.ts']);
      git(repo, ['commit', '-qm', 'head']);
      const head = git(repo, ['rev-parse', 'HEAD']);
      git(repo, ['push', '-q', '-u', 'origin', 'main']);

      const bin = path.join(repo, 'node_modules', '.bin');
      fs.mkdirSync(bin, { recursive: true });
      fs.writeFileSync(path.join(bin, 'npm'), npmShim());
      fs.writeFileSync(
        path.join(bin, 'playwright'),
        `#!/bin/sh
if [ "$1" = "install" ]; then exit 0; fi
if [ "$(git rev-parse HEAD)" = "$BASE_FAIL_SHA" ]; then
  mkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR"
  if [ -f styleproof.spec.ts ] && [ -n "$SPEC_REF_PROBE" ]; then cp styleproof.spec.ts "$SPEC_REF_PROBE"; fi
  exit 1
fi
mkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR"
printf '{}' > "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/home@900.json"
`,
      );
      fs.chmodSync(path.join(bin, 'npm'), 0o755);
      fs.chmodSync(path.join(bin, 'playwright'), 0o755);

      const result = runCi(
        [
          '--base',
          base,
          '--head',
          head,
          '--spec',
          'styleproof.spec.ts',
          '--spec-ref',
          head,
          '--base-dir',
          mapRoot,
          '--force',
        ],
        {
          CI: '1',
          BASE_FAIL_SHA: base,
          SPEC_REF_PROBE: probe,
          STYLEPROOF_MAP_STORE_RESTORE_ATTEMPTS: '1',
          STYLEPROOF_SKIP_BROWSER_PREFLIGHT: '1',
          STYLEPROOF_SUPPRESS_PLATFORM_WARNING: '1',
        },
        repo,
      );
      assert.equal(result.status, 0, result.stderr + result.stdout);
      assert.equal(fs.readFileSync(path.join(repo, 'styleproof.spec.ts'), 'utf8'), 'SPEC_BYTES=HEAD\n');
      assert.equal(
        fs.readFileSync(probe, 'utf8'),
        'SPEC_BYTES=HEAD\n',
        'base capture saw the overlaid head spec bytes before failure cleanup',
      );
      assert.ok(fs.existsSync(path.join(mapRoot, 'head', 'home@900.json')));
    } finally {
      rmTmp(root);
    }
  },
);

test('shouldApplySpecRefOverlay: an explicit ref owns the harness even when the checkout has no spec', () => {
  assert.equal(shouldApplySpecRefOverlay(true, 'head-sha'), true);
  assert.equal(shouldApplySpecRefOverlay(false, 'head-sha'), true);
  assert.equal(shouldApplySpecRefOverlay(true, ''), false);
});

test('applySpecRefOverlay: missing spec at ref is a usage error', () => {
  const root = mkTmp('styleproof-ci-missing-spec-at-ref-');
  const git = (cwd, args) => {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  try {
    git(root, ['init', '-q', '-b', 'main']);
    git(root, ['config', 'user.email', 'styleproof@example.test']);
    git(root, ['config', 'user.name', 'StyleProof Test']);
    fs.writeFileSync(path.join(root, 'styleproof.spec.ts'), '// only on main\n');
    git(root, ['add', 'styleproof.spec.ts']);
    git(root, ['commit', '-qm', 'main']);
    const head = git(root, ['rev-parse', 'HEAD']);
    git(root, ['checkout', '-q', '--orphan', 'base']);
    fs.writeFileSync(path.join(root, 'styleproof.spec.ts'), '// base tree\n');
    git(root, ['add', 'styleproof.spec.ts']);
    git(root, ['commit', '-qm', 'base']);
    git(root, ['checkout', '-q', 'main']);
    assert.throws(
      () => assertSpecAtRef('missing.spec.ts', head, root),
      /--spec missing\.spec\.ts is missing at --spec-ref/,
    );
    assert.throws(
      () => applySpecRefOverlay({ spec: 'missing.spec.ts', specRef: head, cwd: root }),
      /missing at --spec-ref/,
    );
  } finally {
    rmTmp(root);
  }
});

test('applySpecRefOverlay: resolves a cwd-relative spec when run from a repo subdirectory', () => {
  // The consumer regression shape: `working-directory: hud` + `--spec tests/e2e/….spec.ts`.
  // Bare `<rev>:<path>` resolves from the repo ROOT, so the overlay reported a
  // spec that exists as "missing at --spec-ref". Every lookup must use git's
  // cwd-relative `<rev>:./<path>` form instead.
  const root = mkTmp('styleproof-ci-spec-ref-subdir-');
  const git = (cwd, args) => {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  try {
    git(root, ['init', '-q', '-b', 'main']);
    git(root, ['config', 'user.email', 'styleproof@example.test']);
    git(root, ['config', 'user.name', 'StyleProof Test']);
    const specAbs = path.join(root, 'hud', 'tests', 'e2e', 'styleproof.spec.ts');
    const headOnlyFixture = path.join(root, 'hud', 'tests', 'e2e', 'head-only-fixture.ts');
    fs.mkdirSync(path.dirname(specAbs), { recursive: true });
    fs.writeFileSync(specAbs, '// base spec\n');
    git(root, ['add', '-A']);
    git(root, ['commit', '-qm', 'base']);
    fs.writeFileSync(specAbs, "import './head-only-fixture';\n// head spec\n");
    fs.writeFileSync(headOnlyFixture, 'export const headOnlyFixture = true;\n');
    git(root, ['add', '-A']);
    git(root, ['commit', '-qm', 'head']);
    const head = git(root, ['rev-parse', 'HEAD']);
    git(root, ['checkout', '-q', 'HEAD~1']);

    const subdir = path.join(root, 'hud');
    const overlay = applySpecRefOverlay({ spec: 'tests/e2e/styleproof.spec.ts', specRef: head, cwd: subdir });
    assert.equal(
      fs.readFileSync(specAbs, 'utf8'),
      "import './head-only-fixture';\n// head spec\n",
      'overlays the head bytes',
    );
    assert.equal(fs.readFileSync(headOnlyFixture, 'utf8'), 'export const headOnlyFixture = true;\n');
    // Per-FILE allowances (root-relative), never the whole harness directory:
    // unrelated dirt there must still refuse to publish.
    assert.deepEqual(overlay.dirtyAllow, ['hud/tests/e2e/head-only-fixture.ts', 'hud/tests/e2e/styleproof.spec.ts']);
    assert.equal(
      workingTreeDirty(subdir, overlay.dirtyAllow),
      false,
      'cwd-relative dirty allowances cover head-only harness files when the CLI runs from a repo subdirectory',
    );
    overlay.restore();
    assert.equal(fs.readFileSync(specAbs, 'utf8'), '// base spec\n', 'restore returns the base bytes');
    assert.equal(fs.existsSync(headOnlyFixture), false, 'restore removes head-only harness files');
    const status = git(root, ['status', '--porcelain']);
    assert.equal(status, '', 'no assume-unchanged residue after restore');
  } finally {
    rmTmp(root);
  }
});

test('applySpecRefOverlay: a harness path sharing the working directory name never mis-strips', () => {
  // Adversarial coordinates: cwd is `hud/`, and the spec's own repo path is
  // `hud/hud/tests/…` — a cwd-relative listing whose entries START with `hud/`
  // used to get the prefix stripped out of them, aborting the overlay (or, with
  // a colliding sibling, silently overlaying the wrong blob). `--full-tree`
  // makes the listing root-relative so the strip is exact.
  const root = mkTmp('styleproof-ci-spec-ref-nested-');
  const git = (cwd, args) => {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  try {
    git(root, ['init', '-q', '-b', 'main']);
    git(root, ['config', 'user.email', 'styleproof@example.test']);
    git(root, ['config', 'user.name', 'StyleProof Test']);
    const specAbs = path.join(root, 'hud', 'hud', 'tests', 'styleproof.spec.ts');
    fs.mkdirSync(path.dirname(specAbs), { recursive: true });
    fs.writeFileSync(specAbs, '// base spec\n');
    git(root, ['add', '-A']);
    git(root, ['commit', '-qm', 'base']);
    fs.writeFileSync(specAbs, '// head spec\n');
    fs.writeFileSync(path.join(root, 'hud', 'hud', 'tests', 'helper.ts'), 'export const helper = true;\n');
    git(root, ['add', '-A']);
    git(root, ['commit', '-qm', 'head']);
    const head = git(root, ['rev-parse', 'HEAD']);
    git(root, ['checkout', '-q', 'HEAD~1']);

    const overlay = applySpecRefOverlay({
      spec: 'hud/tests/styleproof.spec.ts',
      specRef: head,
      cwd: path.join(root, 'hud'),
    });
    assert.equal(fs.readFileSync(specAbs, 'utf8'), '// head spec\n');
    assert.equal(
      fs.readFileSync(path.join(root, 'hud', 'hud', 'tests', 'helper.ts'), 'utf8'),
      'export const helper = true;\n',
    );
    overlay.restore();
    assert.equal(fs.readFileSync(specAbs, 'utf8'), '// base spec\n');
    assert.equal(git(root, ['status', '--porcelain']), '', 'no residue after restore');
  } finally {
    rmTmp(root);
  }
});

test('applySpecRefOverlay: includes head-only files beside the spec and restores the base harness', () => {
  const root = mkTmp('styleproof-ci-spec-ref-harness-');
  const git = (cwd, args) => {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  try {
    git(root, ['init', '-q', '-b', 'main']);
    git(root, ['config', 'user.email', 'styleproof@example.test']);
    git(root, ['config', 'user.name', 'StyleProof Test']);
    const harnessDirectory = path.join(root, 'tests', 'e2e');
    const spec = path.join(harnessDirectory, 'styleproof.spec.ts');
    const existingFixture = path.join(harnessDirectory, 'existing-fixture.ts');
    const headOnlyFixture = path.join(harnessDirectory, 'head-only-fixture.ts');
    const playwrightConfig = path.join(root, 'playwright.styleproof.config.ts');
    const baseApplication = path.join(root, 'src', 'application.ts');
    fs.mkdirSync(harnessDirectory, { recursive: true });
    fs.mkdirSync(path.dirname(baseApplication), { recursive: true });
    fs.writeFileSync(spec, "import './existing-fixture';\n");
    fs.writeFileSync(existingFixture, 'export const fixture = "base";\n');
    fs.writeFileSync(playwrightConfig, 'CONFIG_BYTES=BASE\n');
    fs.writeFileSync(baseApplication, 'export const application = "base";\n');
    git(root, ['add', '-A']);
    git(root, ['commit', '-qm', 'test: base']);
    const base = git(root, ['rev-parse', 'HEAD']);
    fs.writeFileSync(spec, "import './existing-fixture';\nimport './head-only-fixture';\n");
    fs.writeFileSync(existingFixture, 'export const fixture = "head";\n');
    fs.writeFileSync(headOnlyFixture, 'export const headOnlyFixture = true;\n');
    fs.writeFileSync(playwrightConfig, 'CONFIG_BYTES=HEAD\n');
    fs.writeFileSync(baseApplication, 'export const application = "head";\n');
    git(root, ['add', '-A']);
    git(root, ['commit', '-qm', 'test: head']);
    const head = git(root, ['rev-parse', 'HEAD']);
    git(root, ['checkout', '-q', base]);

    const overlay = applySpecRefOverlay({ spec: 'tests/e2e/styleproof.spec.ts', specRef: head, cwd: root });
    assert.equal(fs.readFileSync(existingFixture, 'utf8'), 'export const fixture = "head";\n');
    assert.equal(fs.readFileSync(headOnlyFixture, 'utf8'), 'export const headOnlyFixture = true;\n');
    assert.equal(
      fs.readFileSync(playwrightConfig, 'utf8'),
      'CONFIG_BYTES=BASE\n',
      'an existing base Playwright config stays pinned to the base commit',
    );
    assert.equal(
      fs.readFileSync(baseApplication, 'utf8'),
      'export const application = "base";\n',
      'application code stays pinned to the base commit',
    );
    assert.deepEqual(overlay.dirtyAllow, [
      'tests/e2e/existing-fixture.ts',
      'tests/e2e/head-only-fixture.ts',
      'tests/e2e/styleproof.spec.ts',
    ]);
    assert.equal(workingTreeDirty(root, overlay.dirtyAllow), false, 'the deliberate harness overlay stays publishable');
    // The allowance is scoped: OTHER dirt in the harness directory still blocks publish.
    const strayFixture = path.join(harnessDirectory, 'stray-codegen.ts');
    fs.writeFileSync(strayFixture, 'export const stray = true;\n');
    assert.equal(workingTreeDirty(root, overlay.dirtyAllow), true, 'unrelated harness dirt is NOT covered');
    fs.rmSync(strayFixture);

    overlay.restore();
    assert.equal(fs.readFileSync(spec, 'utf8'), "import './existing-fixture';\n");
    assert.equal(fs.readFileSync(existingFixture, 'utf8'), 'export const fixture = "base";\n');
    assert.equal(fs.existsSync(headOnlyFixture), false, 'head-only harness files are removed');
    assert.equal(git(root, ['status', '--porcelain']), '', 'restore leaves no index or worktree residue');
  } finally {
    rmTmp(root);
  }
});

test(
  'styleproof-ci: a base capture failure degrades to a bare baseline while head stays fail-closed',
  { timeout: 30_000 },
  () => {
    const root = mkTmp('styleproof-ci-degraded-base-');
    const remote = path.join(root, 'remote.git');
    const repo = path.join(root, 'consumer');
    const mapRoot = path.join(root, 'maps');
    const output = path.join(root, 'github-output');
    const pmLog = path.join(root, 'package-managers');
    const git = (cwd, args) => {
      const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim();
    };
    try {
      fs.mkdirSync(repo);
      git(root, ['init', '--bare', '-q', remote]);
      git(repo, ['init', '-q', '-b', 'main']);
      git(repo, ['config', 'user.email', 'styleproof@example.test']);
      git(repo, ['config', 'user.name', 'StyleProof Test']);
      git(repo, ['remote', 'add', 'origin', remote]);
      fs.writeFileSync(path.join(repo, 'package.json'), '{"private":true}\n');
      fs.writeFileSync(path.join(repo, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n');
      fs.writeFileSync(path.join(repo, 'styleproof.spec.ts'), '// capture fixture\n');
      fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules/\n.styleproof/\n');
      fs.writeFileSync(path.join(repo, 'app.txt'), 'base\n');
      git(repo, ['add', '-A']);
      git(repo, ['commit', '-qm', 'test: base']);
      const base = git(repo, ['rev-parse', 'HEAD']);
      fs.rmSync(path.join(repo, 'pnpm-lock.yaml'));
      fs.writeFileSync(path.join(repo, 'package-lock.json'), '{}\n');
      fs.writeFileSync(path.join(repo, 'app.txt'), 'head\n');
      git(repo, ['add', '-A']);
      git(repo, ['commit', '-qm', 'test: head']);
      const head = git(repo, ['rev-parse', 'HEAD']);
      git(repo, ['push', '-q', '-u', 'origin', 'main']);

      const bin = path.join(repo, 'node_modules', '.bin');
      fs.mkdirSync(bin, { recursive: true });
      fs.writeFileSync(path.join(bin, 'pnpm'), '#!/bin/sh\ngit rev-parse HEAD >> "$PM_LOG"\nexit 0\n');
      fs.writeFileSync(path.join(bin, 'npm'), npmShim('git rev-parse HEAD >> "$PM_LOG"\nexit 0'));
      fs.writeFileSync(
        path.join(bin, 'playwright'),
        `#!/bin/sh
if [ "$1" = "install" ]; then exit 0; fi
if [ "$(git rev-parse HEAD)" = "$BASE_FAIL_SHA" ]; then
  # Leave map debris behind the failure: an untolerated failure with maps on
  # disk must be discarded, never kept as a lying "partial baseline".
  mkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR"
  printf '{}' > "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/home@900.json"
  exit 1
fi
if [ -n "$HEAD_FAIL_SHA" ] && [ "$(git rev-parse HEAD)" = "$HEAD_FAIL_SHA" ]; then exit 1; fi
mkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR"
printf '{}' > "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/home@900.json"
`,
      );
      fs.chmodSync(path.join(bin, 'pnpm'), 0o755);
      fs.chmodSync(path.join(bin, 'npm'), 0o755);
      fs.chmodSync(path.join(bin, 'playwright'), 0o755);

      const result = runCi(
        ['--base', base, '--head', head, '--spec', 'styleproof.spec.ts', '--base-dir', mapRoot],
        {
          CI: '1',
          BASE_FAIL_SHA: base,
          PM_LOG: pmLog,
          GITHUB_OUTPUT: output,
          STYLEPROOF_MAP_STORE_RESTORE_ATTEMPTS: '1',
          STYLEPROOF_SKIP_BROWSER_PREFLIGHT: '1',
        },
        repo,
      );
      assert.equal(result.status, 0, result.stderr + result.stdout);
      assert.equal(git(repo, ['rev-parse', 'HEAD']), head, 'the consumer checkout is restored to the PR head');
      assert.deepEqual(
        fs.readdirSync(path.join(mapRoot, 'base')),
        [],
        'partial base output is replaced by a bare baseline',
      );
      assert.ok(fs.existsSync(path.join(mapRoot, 'head', 'home@900.json')));
      assert.ok(fs.existsSync(path.join(mapRoot, 'head', 'styleproof-manifest.json')));
      const outputs = fs.readFileSync(output, 'utf8');
      assert.match(outputs, /base-hit=false/);
      assert.match(outputs, /head-hit=false/);
      assert.match(outputs, /capture-needed=true/);
      assert.match(outputs, /base-capture-failed=true/);
      assert.match(result.stderr, /surface map\(s\) on disk but no publishable manifest — discarding the debris/);
      assert.match(result.stderr, /base capture failed .* continuing with a bare baseline/);
      const installedAt = fs.readFileSync(pmLog, 'utf8').trim().split('\n');
      assert.ok(installedAt.includes(base), 'the base commit uses its pnpm lockfile');
      assert.equal(installedAt.at(-1), head, 'the head commit re-detects and uses its npm lockfile');

      // Repeat without the newly published cache and make the head fail too. The
      // degraded base remains useful evidence, but a missing head is never publishable.
      git(repo, ['push', '-q', 'origin', '--delete', 'styleproof-maps']);
      const failedOutput = path.join(root, 'failed-github-output');
      const headFailure = runCi(
        ['--base', base, '--head', head, '--spec', 'styleproof.spec.ts', '--base-dir', mapRoot],
        {
          CI: '1',
          BASE_FAIL_SHA: base,
          HEAD_FAIL_SHA: head,
          GITHUB_OUTPUT: failedOutput,
          PM_LOG: pmLog,
          STYLEPROOF_MAP_STORE_RESTORE_ATTEMPTS: '1',
          STYLEPROOF_SKIP_BROWSER_PREFLIGHT: '1',
        },
        repo,
      );
      assert.equal(headFailure.status, 1, headFailure.stderr + headFailure.stdout);
      assert.equal(git(repo, ['rev-parse', 'HEAD']), head);
      assert.equal(fs.existsSync(failedOutput), false, 'a failed head capture emits no successful map verdict');
    } finally {
      rmTmp(root);
    }
  },
);

test(
  'styleproof-ci: consumer dirty files outside the spec are not masked by base worktrees',
  { timeout: 30_000 },
  () => {
    const root = mkTmp('styleproof-ci-dirty-');
    const remote = path.join(root, 'remote.git');
    const repo = path.join(root, 'consumer');
    const mapRoot = path.join(root, 'maps');
    const git = (cwd, args) => {
      const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim();
    };
    try {
      fs.mkdirSync(repo);
      git(root, ['init', '--bare', '-q', remote]);
      git(repo, ['init', '-q', '-b', 'main']);
      git(repo, ['config', 'user.email', 'styleproof@example.test']);
      git(repo, ['config', 'user.name', 'StyleProof Test']);
      git(repo, ['remote', 'add', 'origin', remote]);
      fs.writeFileSync(path.join(repo, 'package.json'), '{"private":true}\n');
      fs.writeFileSync(path.join(repo, 'styleproof.spec.ts'), '// capture\n');
      fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules/\n.styleproof/\n');
      git(repo, ['add', '-A']);
      git(repo, ['commit', '-qm', 'base']);
      const base = git(repo, ['rev-parse', 'HEAD']);
      fs.writeFileSync(path.join(repo, 'styleproof.spec.ts'), '// capture head\n');
      git(repo, ['add', 'styleproof.spec.ts']);
      git(repo, ['commit', '-qm', 'head']);
      const head = git(repo, ['rev-parse', 'HEAD']);
      git(repo, ['push', '-q', '-u', 'origin', 'main']);
      fs.writeFileSync(path.join(repo, 'local-only.txt'), 'keep-me\n');

      const bin = path.join(repo, 'node_modules', '.bin');
      fs.mkdirSync(bin, { recursive: true });
      fs.writeFileSync(path.join(bin, 'npm'), npmShim());
      fs.writeFileSync(
        path.join(bin, 'playwright'),
        `#!/bin/sh
if [ "$1" = "install" ]; then exit 0; fi
mkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR"
printf '{}' > "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/home@900.json"
`,
      );
      fs.chmodSync(path.join(bin, 'npm'), 0o755);
      fs.chmodSync(path.join(bin, 'playwright'), 0o755);

      const result = runCi(
        ['--base', base, '--head', head, '--spec', 'styleproof.spec.ts', '--base-dir', mapRoot, '--force'],
        { CI: '1', STYLEPROOF_MAP_STORE_RESTORE_ATTEMPTS: '1', STYLEPROOF_SKIP_BROWSER_PREFLIGHT: '1' },
        repo,
      );
      assert.equal(result.status, 2, 'head capture stays fail-closed on a dirty consumer tree');
      assert.equal(git(repo, ['rev-parse', 'HEAD']), head);
      assert.equal(
        fs.readFileSync(path.join(repo, 'local-only.txt'), 'utf8'),
        'keep-me\n',
        'untracked local edits are not masked by base worktrees',
      );
      assert.equal(
        git(repo, ['worktree', 'list', '--porcelain'])
          .split('\n')
          .filter((line) => line.startsWith('worktree ')).length,
        1,
        'ephemeral worktrees are removed after a successful run',
      );
    } finally {
      rmTmp(root);
    }
  },
);

test('styleproof-ci: invalid --base SHA fails loudly before capture', () => {
  const root = mkTmp('styleproof-ci-bad-base-');
  const repo = path.join(root, 'consumer');
  try {
    fs.mkdirSync(repo);
    const git = (cwd, args) => {
      const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim();
    };
    git(repo, ['init', '-q', '-b', 'main']);
    git(repo, ['config', 'user.email', 'styleproof@example.test']);
    git(repo, ['config', 'user.name', 'StyleProof Test']);
    fs.writeFileSync(path.join(repo, 'README.md'), 'x\n');
    git(repo, ['add', 'README.md']);
    git(repo, ['commit', '-qm', 'head']);
    const head = git(repo, ['rev-parse', 'HEAD']);
    const bad = runCi(
      ['--base', 'not-a-real-base', '--head', head, '--base-dir', path.join(root, 'maps'), '--force'],
      { CI: '1' },
      repo,
    );
    assert.equal(bad.status, 2, bad.stderr);
    assert.match(bad.stderr, /could not resolve/);
  } finally {
    rmTmp(root);
  }
});

test('styleproof-ci: invalid --head SHA fails loudly before capture', () => {
  const root = mkTmp('styleproof-ci-bad-head-');
  const repo = path.join(root, 'consumer');
  try {
    fs.mkdirSync(repo);
    const git = (cwd, args) => {
      const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim();
    };
    git(repo, ['init', '-q', '-b', 'main']);
    git(repo, ['config', 'user.email', 'styleproof@example.test']);
    git(repo, ['config', 'user.name', 'StyleProof Test']);
    fs.writeFileSync(path.join(repo, 'README.md'), 'x\n');
    git(repo, ['add', 'README.md']);
    git(repo, ['commit', '-qm', 'base']);
    const base = git(repo, ['rev-parse', 'HEAD']);
    const bad = runCi(
      ['--base', base, '--head', 'not-a-real-head', '--base-dir', path.join(root, 'maps'), '--force'],
      { CI: '1' },
      repo,
    );
    assert.equal(bad.status, 2, bad.stderr);
    assert.match(bad.stderr, /could not resolve/);
    assert.doesNotMatch(bad.stderr, /UnhandledPromiseRejection|throw err at/i);
  } finally {
    rmTmp(root);
  }
});

test(
  'styleproof-ci --no-store: no restore probes, no upload, both sides captured in the job',
  { timeout: 30_000 },
  () => {
    const root = mkTmp('styleproof-ci-no-store-');
    const remote = path.join(root, 'remote.git');
    const repo = path.join(root, 'consumer');
    const mapRoot = path.join(root, 'maps');
    const githubOutput = path.join(root, 'github-output');
    const gitLog = path.join(root, 'git-calls.log');
    const git = (cwd, args) => {
      const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim();
    };
    try {
      fs.mkdirSync(repo);
      git(root, ['init', '--bare', '-q', remote]);
      git(repo, ['init', '-q', '-b', 'main']);
      git(repo, ['config', 'user.email', 'styleproof@example.test']);
      git(repo, ['config', 'user.name', 'StyleProof Test']);
      git(repo, ['remote', 'add', 'origin', remote]);
      fs.writeFileSync(path.join(repo, 'package.json'), '{"private":true}\n');
      fs.writeFileSync(path.join(repo, 'styleproof.spec.ts'), '// base\n');
      git(repo, ['add', '-A']);
      git(repo, ['commit', '-qm', 'base']);
      const base = git(repo, ['rev-parse', 'HEAD']);
      fs.writeFileSync(path.join(repo, 'styleproof.spec.ts'), '// head\n');
      git(repo, ['add', 'styleproof.spec.ts']);
      git(repo, ['commit', '-qm', 'head']);
      const head = git(repo, ['rev-parse', 'HEAD']);
      git(repo, ['push', '-q', '-u', 'origin', 'main']);

      const bin = path.join(repo, 'node_modules', '.bin');
      fs.mkdirSync(bin, { recursive: true });
      fs.writeFileSync(path.join(bin, 'npm'), npmShim());
      fs.writeFileSync(
        path.join(bin, 'playwright'),
        `#!/bin/sh
if [ "$1" = "install" ]; then exit 0; fi
mkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR"
printf '{}' > "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/home@900.json"
`,
      );
      fs.chmodSync(path.join(bin, 'npm'), 0o755);
      fs.chmodSync(path.join(bin, 'playwright'), 0o755);

      // Record every git invocation; --no-store must never probe restore
      // worktrees (probe-base/probe-head) nor touch the map-store branch.
      const wrapper = `echo "$@" >> "$GIT_CALLS"
`;
      const result = runCi(
        [
          '--base',
          base,
          '--head',
          head,
          '--spec',
          'styleproof.spec.ts',
          '--base-dir',
          mapRoot,
          '--no-store',
          '--force',
        ],
        ciEnvWithGitWrapper(root, wrapper, {
          CI: '1',
          GIT_CALLS: gitLog,
          GITHUB_OUTPUT: githubOutput,
          STYLEPROOF_MAP_STORE_RESTORE_ATTEMPTS: '1',
          // Capture is shimmed; skip host browser preflight so this asserts restore
          // observability without requiring a real Chromium build on the runner.
          STYLEPROOF_SKIP_BROWSER_PREFLIGHT: '1',
        }),
        repo,
      );
      assert.equal(result.status, 0, result.stderr + result.stdout);
      assert.match(result.stderr, /no map store \(--no-store\)/);
      assert.match(
        result.stderr,
        new RegExp(`styleproof: map-restore side=base sha=${base} base_hit=miss cold_reason=no_store`),
      );
      assert.match(
        result.stderr,
        new RegExp(`styleproof: map-restore side=head sha=${head} base_hit=miss cold_reason=no_store`),
      );

      const calls = fs.existsSync(gitLog) ? fs.readFileSync(gitLog, 'utf8') : '';
      assert.match(calls, /worktree add .*cold-base/, 'the git call log captured the cold capture worktree');
      assert.doesNotMatch(calls, /worktree add .*probe-(base|head)/, 'no restore-probe worktrees');
      assert.doesNotMatch(calls, /worktree add .*restore/, 'no restore worktrees');
      assert.doesNotMatch(calls, /(fetch|push) .*styleproof-maps/, 'no map-store branch access');

      const outputs = fs.readFileSync(githubOutput, 'utf8');
      assert.match(outputs, /base-hit=false/);
      assert.match(outputs, /head-hit=false/);
      assert.match(outputs, /capture-needed=true/);
      assert.ok(fs.existsSync(path.join(mapRoot, 'base', 'home@900.json')), 'base capture produced a map in this job');
      assert.ok(fs.existsSync(path.join(mapRoot, 'head', 'home@900.json')), 'head capture produced a map in this job');
    } finally {
      rmTmp(root);
    }
  },
);

/** A two-commit consumer with npm and Playwright shims; returns its path and the --no-store args. */
function noStoreConsumer(root) {
  const repo = path.join(root, 'consumer');
  const git = (args) => {
    const result = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  fs.mkdirSync(repo);
  git(['init', '-q', '-b', 'main']);
  git(['config', 'user.email', 'styleproof@example.test']);
  git(['config', 'user.name', 'StyleProof Test']);
  fs.writeFileSync(path.join(repo, 'package.json'), '{"private":true}\n');
  fs.writeFileSync(path.join(repo, 'styleproof.spec.ts'), '// base\n');
  git(['add', '-A']);
  git(['commit', '-qm', 'base']);
  const base = git(['rev-parse', 'HEAD']);
  fs.writeFileSync(path.join(repo, 'styleproof.spec.ts'), '// head\n');
  git(['commit', '-qam', 'head']);
  const head = git(['rev-parse', 'HEAD']);
  const bin = path.join(repo, 'node_modules', '.bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'npm'), npmShim());
  fs.writeFileSync(
    path.join(bin, 'playwright'),
    `#!/bin/sh
if [ "$1" = "install" ]; then exit 0; fi
mkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR"
printf '{}' > "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/home@900.json"
`,
  );
  fs.chmodSync(path.join(bin, 'npm'), 0o755);
  fs.chmodSync(path.join(bin, 'playwright'), 0o755);
  return { repo, args: ['--base', base, '--head', head, '--spec', 'styleproof.spec.ts', '--no-store', '--force'] };
}

const installedPackages = {
  'node_modules/example': { version: '1.0.0', resolved: 'https://example.test/a.tgz', integrity: 'sha512-a' },
  'node_modules/workspace': { resolved: 'packages/workspace', link: true },
};
const npmLock = (packages) => JSON.stringify({ lockfileVersion: 3, packages });

test('npmLockfilesMatch compares every package key and identity field, excluding the root', () => {
  const hidden = npmLock(installedPackages);
  assert.equal(ciRuntime.npmLockfilesMatch(npmLock({ '': { version: '9' }, ...installedPackages }), hidden), true);
  assert.equal(
    ciRuntime.npmLockfilesMatch(npmLock(Object.fromEntries(Object.entries(installedPackages).reverse())), hidden),
    true,
  );
  for (const field of ['version', 'resolved', 'integrity', 'link']) {
    const changed = structuredClone(installedPackages);
    changed['node_modules/example'][field] = field === 'link' ? true : 'changed';
    assert.equal(ciRuntime.npmLockfilesMatch(npmLock(changed), hidden), false, field);
  }
  for (const invalid of [
    undefined,
    '{',
    'null',
    '{}',
    npmLock([]),
    npmLock({}),
    npmLock({ extra: {} }),
    npmLock({ ...installedPackages, extra: {} }),
    npmLock({ ...installedPackages, 'node_modules/example': null }),
  ]) {
    assert.equal(ciRuntime.npmLockfilesMatch(invalid, hidden), false);
    assert.equal(ciRuntime.npmLockfilesMatch(hidden, invalid), false);
  }
});

test('npmLockfilesMatch allows absent optional packages only when the platform excludes them', (t) => {
  const root = mkTmp('styleproof-ci-lock-');
  const key = 'node_modules/@example/platform';
  const optional = { version: '1.0.0', optional: true, os: ['aix'], cpu: ['x64'] };
  const lock = npmLock({ ...installedPackages, [key]: optional });
  const hidden = npmLock(installedPackages);
  const matches = (entry) => ciRuntime.npmLockfilesMatch(npmLock({ ...installedPackages, [key]: entry }), hidden, root);
  try {
    assert.equal(ciRuntime.npmLockfilesMatch(lock, hidden, root), true);
    for (const flag of [undefined, false, 'true']) {
      assert.equal(matches({ ...optional, optional: flag }), false);
    }
    for (const [constraints, skipped] of [
      [{}, false],
      [{ os: [process.platform], cpu: [process.arch] }, false],
      [{ cpu: [`!${process.arch}`] }, true],
      [{ os: [process.platform, `!${process.platform}`] }, true],
      [{ os: ['any'], cpu: [] }, false],
      [{ os: ['!aix'] }, false],
      [{ cpu: 'not-this-cpu' }, true],
      [{ os: [null] }, false],
      [{ os: '' }, false],
    ]) {
      assert.equal(matches({ optional: true, ...constraints }), skipped, JSON.stringify(constraints));
    }
    const platform = Object.getOwnPropertyDescriptor(process, 'platform');
    t.after(() => Object.defineProperty(process, 'platform', platform));
    Object.defineProperty(process, 'platform', { value: 'linux' });
    for (const [report, libc, skipped] of [
      [{ header: { glibcVersionRuntime: '2.39' } }, ['glibc'], false],
      [{ header: { glibcVersionRuntime: '2.39' } }, ['musl'], true],
      [{ sharedObjects: ['/lib/ld-musl-x86_64.so.1'] }, ['musl'], false],
      [{ sharedObjects: ['/lib/ld-musl-x86_64.so.1'] }, ['glibc'], true],
      [{}, ['musl'], false],
    ]) {
      t.mock.method(process.report, 'getReport', () => report);
      assert.equal(matches({ optional: true, libc }), skipped, JSON.stringify({ report, libc }));
      t.mock.restoreAll();
    }
    assert.equal(ciRuntime.npmLockfilesMatch(lock, npmLock({ ...installedPackages, [key]: null }), root), false);
    assert.equal(ciRuntime.npmLockfilesMatch(hidden, lock, root), false, 'reject extra installed packages');
    fs.mkdirSync(path.join(root, key), { recursive: true });
    assert.equal(ciRuntime.npmLockfilesMatch(lock, hidden, root), false);
    assert.equal(ciRuntime.npmLockfilesMatch(lock, lock, root), true);
  } finally {
    rmTmp(root);
  }
});

test('npmLockfilesMatch allows absent optionals needed only by excluded packages', () => {
  const root = mkTmp('styleproof-ci-lock-');
  const binding = 'node_modules/@example/binding-wasm32-wasi';
  const runtime = 'node_modules/@example/wasm-runtime';

  const installed = {
    ...installedPackages,
    'node_modules/example': {
      ...installedPackages['node_modules/example'],
      optionalDependencies: { '@example/binding-wasm32-wasi': '1.0.0' },
      dependencies: { tslib: '1.0.0' },
    },
    'node_modules/tslib': { version: '1.0.0' },
  };

  const packages = {
    ...installed,
    [binding]: {
      optional: true,
      cpu: ['wasm32'],
      dependencies: { '@example/wasm-runtime': '1.0.0', tslib: '1.0.0' },
    },
    [runtime]: { optional: true, dependencies: { '@example/wasi-util': '1.0.0' } },
    'node_modules/@example/wasi-util': { optional: true },
    [`${binding}/node_modules/tslib`]: { optional: true },
  };

  const hidden = npmLock(installed);
  const matches = (entries) => ciRuntime.npmLockfilesMatch(npmLock(entries), hidden, root);

  try {
    assert.equal(matches(packages), true, 'excluded binding owns the missing hoisted and nested optionals');
    const needsRuntime = { version: '1.0.0', dependencies: { '@example/wasm-runtime': '1.0.0' } };
    assert.equal(
      ciRuntime.npmLockfilesMatch(
        npmLock({ ...packages, 'node_modules/needs-runtime': needsRuntime }),
        npmLock({ ...installed, 'node_modules/needs-runtime': needsRuntime }),
        root,
      ),
      false,
      'an installed dependent needs the runtime',
    );
    assert.equal(
      matches({
        ...packages,
        'node_modules/example': {
          ...installed['node_modules/example'],
          dependencies: { tslib: '1.0.0', '@example/plain': '1.0.0' },
        },
        'node_modules/@example/plain': { optional: true },
      }),
      false,
      'an installed package needs a compatible optional',
    );
    assert.equal(matches({ ...packages, [binding]: { ...packages[binding], cpu: undefined } }), false);
    assert.equal(matches({ ...packages, 'node_modules/@example/orphan': { optional: true } }), false);
    assert.equal(
      matches({
        ...packages,
        [binding]: { ...packages[binding], dependencies: { ...packages[binding].dependencies, '@example/a': '1' } },
        'node_modules/@example/a': { optional: true, dependencies: { '@example/b': '1' } },
        'node_modules/@example/b': { optional: true, dependencies: { '@example/a': '1' } },
      }),
      false,
      'a cycle cannot prove exclusion',
    );
    fs.mkdirSync(path.join(root, runtime), { recursive: true });
    assert.equal(matches(packages), false, 'an optional folder exists on disk');
  } finally {
    rmTmp(root);
  }
});

for (const scenario of [
  'matching',
  'optional-absent',
  'optional-compatible',
  'optional-present',
  'lock-changed',
  'package-changed',
  'entry-changed',
  'missing',
  'corrupt',
  'pnpm',
  'startup-checkout',
]) {
  test(`styleproof-ci head install: ${scenario}`, () => {
    const root = mkTmp('styleproof-ci-install-');
    try {
      const { repo, args } = noStoreConsumer(root);
      const bin = path.join(repo, 'node_modules', '.bin');
      const installs = path.join(root, 'installs');
      const locked = { '': {}, ...installedPackages };
      if (scenario.startsWith('optional-')) {
        const key = 'node_modules/@example/platform';
        locked[key] = { version: '1.0.0', optional: true, os: ['aix'], cpu: ['x64'] };
        if (scenario === 'optional-compatible')
          Object.assign(locked[key], { os: [process.platform], cpu: [process.arch] });
        if (scenario === 'optional-present') fs.mkdirSync(path.join(repo, key), { recursive: true });
      }
      fs.writeFileSync(path.join(repo, 'package-lock.json'), npmLock(locked));
      if (scenario === 'startup-checkout') {
        assert.equal(spawnSync('git', ['checkout', '--force', args[1]], { cwd: repo }).status, 0);
      }
      const hidden = structuredClone(installedPackages);
      if (scenario === 'entry-changed') hidden['node_modules/example'].version = '2.0.0';
      if (scenario !== 'missing')
        fs.writeFileSync(
          path.join(repo, 'node_modules', '.package-lock.json'),
          scenario === 'corrupt' ? '{' : npmLock(hidden),
        );
      if (scenario === 'pnpm') fs.writeFileSync(path.join(repo, 'pnpm-lock.yaml'), '');
      fs.writeFileSync(path.join(bin, 'npm'), npmShim('pwd >> "$INSTALL_LOG"\nexit 0'));
      fs.writeFileSync(path.join(bin, 'pnpm'), '#!/bin/sh\npwd >> "$INSTALL_LOG"\n');
      fs.chmodSync(path.join(bin, 'pnpm'), 0o755);
      const mutations = {
        'lock-changed': 'printf " " >> "$CONSUMER/package-lock.json"',
        'package-changed': 'printf " " >> "$CONSUMER/package.json"',
      };
      fs.appendFileSync(
        path.join(bin, 'playwright'),
        `if [ "$STYLEMAP_DIR" = "base" ]; then ${mutations[scenario] ?? ':'}; fi
if [ "$STYLEMAP_DIR" = "head" ]; then printf "%s" "$STYLEPROOF_BASE_MAPS" > "$CONSUMER/base-maps-env"; fi\n`,
      );
      const result = runCi(
        [...args, '--base-dir', path.join(root, 'maps')],
        {
          CI: '1',
          CONSUMER: repo,
          INSTALL_LOG: installs,
          STYLEPROOF_BASE_MAPS: '',
          STYLEPROOF_SKIP_BROWSER_PREFLIGHT: '1',
        },
        repo,
      );
      assert.equal(result.status, 0, result.stdout + result.stderr);
      assert.equal(fs.readFileSync(path.join(repo, 'base-maps-env'), 'utf8'), path.join(root, 'maps', 'base'));
      const installDirs = fs.readFileSync(installs, 'utf8').trim().split('\n');
      const headInstalled = installDirs.includes(repo) || installDirs.includes(fs.realpathSync(repo));
      const skipped = scenario === 'matching' || scenario === 'optional-absent';
      assert.equal(headInstalled, !skipped, result.stderr);
      assert.match(
        result.stderr,
        new RegExp(`${scenario === 'pnpm' ? 'pnpm' : 'npm'} install at head: ${skipped ? 'skipped' : 'running'}`),
      );
    } finally {
      rmTmp(root);
    }
  });
}

for (const [signal, exitCode] of [
  ['TERM', 143],
  ['INT', 130],
]) {
  for (const partial of [false, true]) {
    test(`styleproof-ci: SIG${signal} during base capture stops before head installation (partial: ${partial})`, () => {
      const root = mkTmp('styleproof-ci-cancel-');
      try {
        const { repo, args } = noStoreConsumer(root);
        const mapRoot = path.join(root, 'maps');
        const runtime = path.join(root, 'runtime');
        const temp = path.join(root, 'tmp');
        const fixture = path.join(root, 'partial');
        const installs = path.join(root, 'installs');
        for (const dir of [runtime, temp, fixture]) fs.mkdirSync(dir);
        fs.writeFileSync(path.join(fixture, 'home@900.json'), '{}');
        stampCertifyingFixture(fixture, args[1]);
        const bin = path.join(repo, 'node_modules', '.bin');
        fs.writeFileSync(path.join(bin, 'npm'), npmShim('pwd >> "$INSTALL_LOG"\nexit 0'));
        fs.writeFileSync(
          path.join(bin, 'playwright'),
          `#!/bin/sh
if [ "$1" = "install" ]; then exit 0; fi
if [ "$STYLEMAP_DIR" = "base" ]; then
  if [ "$PARTIAL_CAPTURE" = "1" ]; then
    mkdir -p "$STYLEPROOF_BASEDIR/base"
    cp "$PARTIAL_FIXTURE/"* "$STYLEPROOF_BASEDIR/base/"
  fi
  # Interrupt the real map CLI while CI is synchronously waiting for it.
  kill -${signal} "$PPID"
  exit 0
fi
mkdir -p "$STYLEPROOF_BASEDIR/head"
printf '{}' > "$STYLEPROOF_BASEDIR/head/home@900.json"
`,
        );
        const result = spawnSyncToCompletion(process.execPath, [CI, ...args, '--base-dir', mapRoot], {
          encoding: 'utf8',
          cwd: repo,
          timeout: 30_000,
          env: {
            ...process.env,
            CI: '1',
            RUNNER_TEMP: runtime,
            TMPDIR: temp,
            INSTALL_LOG: installs,
            PARTIAL_FIXTURE: fixture,
            PARTIAL_CAPTURE: partial ? '1' : '0',
            STYLEPROOF_SKIP_BROWSER_PREFLIGHT: '1',
          },
        });
        const installedAt = fs.readFileSync(installs, 'utf8').trim().split('\n');
        assert.equal(installedAt.length, 1, 'cancellation must not start the head dependency installation');
        assert.equal(fs.existsSync(path.join(mapRoot, 'head')), false, 'cancellation must not start head capture');
        assert.equal(result.status, exitCode, result.stderr + result.stdout);
        assert.match(result.stderr, new RegExp(`capture interrupted by SIG${signal}`));
        assert.deepEqual(fs.readdirSync(runtime), [], 'the cancelled run cleans up its worktree and runtime');
      } finally {
        rmTmp(root);
      }
    });
  }
}

test(
  'styleproof-ci: a --base-dir that holds the checkout or the worktree scratch folder exits 2 and deletes nothing (#943)',
  { timeout: 30_000 },
  () => {
    const root = mkTmp('styleproof-ci-shared-map-root-');
    try {
      const { repo, args } = noStoreConsumer(root);
      fs.writeFileSync(path.join(repo, 'NOTES.txt'), 'uncommitted work\n');
      const runnerTemp = path.join(root, 'runner-temp');
      fs.mkdirSync(runnerTemp);
      fs.writeFileSync(path.join(runnerTemp, 'other-step.json'), '{}\n');
      fs.symlinkSync(root, path.join(root, 'alias'));
      for (const [baseDir, extraEnv, held] of [
        ['.', {}, /contains the checkout/],
        ['..', {}, /contains the checkout/],
        [path.join(root, 'alias', 'consumer'), {}, /contains the checkout/],
        [runnerTemp, { RUNNER_TEMP: runnerTemp }, /contains the temp folder that holds this run's worktrees/],
      ]) {
        const result = runCi(
          [...args, '--base-dir', baseDir],
          { CI: '1', STYLEPROOF_SKIP_BROWSER_PREFLIGHT: '1', ...extraEnv },
          repo,
        );
        assert.ok(
          fs.existsSync(path.join(repo, '.git')),
          `--base-dir ${baseDir} must keep the repository and its .git`,
        );
        assert.ok(fs.existsSync(path.join(repo, 'NOTES.txt')), `--base-dir ${baseDir} must keep the uncommitted file`);
        assert.equal(result.status, 2, result.stderr + result.stdout);
        assert.match(result.stderr, held);
      }
      assert.deepEqual(
        fs.readdirSync(runnerTemp),
        ['other-step.json'],
        'no scratch folder was created before refusing',
      );
    } finally {
      rmTmp(root);
    }
  },
);

for (const linkedWorktree of [false, true]) {
  test(`styleproof-ci: map roots inside Git metadata are rejected before mutation (linked worktree: ${linkedWorktree})`, () => {
    const root = mkTmp('styleproof-ci-git-map-root-');
    try {
      const { repo, args } = noStoreConsumer(root);
      const git = (cwd, ...gitArgs) => {
        const result = spawnSync('git', gitArgs, { cwd, encoding: 'utf8' });
        assert.equal(result.status, 0, result.stderr);
        return result.stdout.trim();
      };
      const cwd = linkedWorktree ? path.join(root, 'linked-worktree') : repo;
      if (linkedWorktree) git(repo, 'worktree', 'add', '--detach', cwd, 'HEAD');
      const headBefore = git(cwd, 'rev-parse', 'HEAD');
      // A different requested head proves rejection happens before force-checkout too.
      const ciArgs = [...args];
      ciArgs[ciArgs.indexOf('--head') + 1] = git(cwd, 'rev-parse', 'HEAD~1');
      const runnerTemp = path.join(root, 'runner-temp');
      fs.mkdirSync(runnerTemp);
      const gitDirs = new Set(
        ['--git-dir', '--git-common-dir'].map((flag) => git(cwd, 'rev-parse', '--path-format=absolute', flag)),
      );
      for (const [index, gitDir] of [...gitDirs].entries()) {
        const headFile = path.join(gitDir, 'HEAD');
        const headBytes = fs.readFileSync(headFile);
        const nested = path.join(gitDir, 'maps');
        fs.mkdirSync(path.join(nested, 'head'), { recursive: true });
        const sentinel = path.join(nested, 'head', 'keep.txt');
        fs.writeFileSync(sentinel, 'Git metadata\n');
        const alias = path.join(root, `git-alias-${index}`);
        fs.symlinkSync(gitDir, alias, 'dir');
        for (const mapRoot of [alias, gitDir, nested, path.join(alias, 'maps'), path.join(alias, 'missing')]) {
          const result = runCi([...ciArgs, '--base-dir', mapRoot], { CI: '1', RUNNER_TEMP: runnerTemp }, cwd);
          assert.deepEqual(
            fs.readFileSync(headFile),
            headBytes,
            'HEAD bytes survive, including on case-insensitive filesystems',
          );
          assert.equal(git(cwd, 'rev-parse', 'HEAD'), headBefore, 'the checkout did not move');
          assert.equal(fs.readFileSync(sentinel, 'utf8'), 'Git metadata\n');
          assert.equal(fs.lstatSync(alias).isSymbolicLink(), true, 'the map-root symlink survives');
          assert.equal(result.status, 2, result.stderr + result.stdout);
          assert.match(result.stderr, /--base-dir .* is within a Git directory/);
          assert.deepEqual(fs.readdirSync(runnerTemp), [], 'no worktree scratch directory was created');
        }
      }
    } finally {
      rmTmp(root);
    }
  });
}

test('styleproof-ci: unresolved Git directories fail closed before mutation', () => {
  const root = mkTmp('styleproof-ci-unknown-git-dir-');
  try {
    const { repo, args } = noStoreConsumer(root);
    const mapRoot = path.join(root, 'maps');
    fs.mkdirSync(path.join(mapRoot, 'head'), { recursive: true });
    const sentinel = path.join(mapRoot, 'head', 'keep.txt');
    fs.writeFileSync(sentinel, 'keep\n');
    const runnerTemp = path.join(root, 'runner-temp');
    fs.mkdirSync(runnerTemp);
    const headFile = path.join(repo, '.git', 'HEAD');
    const headBytes = fs.readFileSync(headFile);
    const ciArgs = [...args];
    ciArgs[ciArgs.indexOf('--head') + 1] = ciArgs[ciArgs.indexOf('--base') + 1];
    for (const flag of ['--git-dir', '--git-common-dir']) {
      for (const exitCode of [0, 42]) {
        const result = runCi(
          [...ciArgs, '--base-dir', mapRoot],
          ciEnvWithGitWrapper(root, `case " $* " in *" ${flag} "*) exit ${exitCode} ;; esac`, {
            CI: '1',
            RUNNER_TEMP: runnerTemp,
          }),
          repo,
        );
        assert.equal(result.status, 2, result.stderr + result.stdout);
        assert.ok(result.stderr.includes(`could not resolve ${flag}`), result.stderr);
        assert.deepEqual(fs.readFileSync(headFile), headBytes, 'the checkout did not move');
        assert.equal(fs.readFileSync(sentinel, 'utf8'), 'keep\n', 'no map cleanup ran');
        assert.deepEqual(fs.readdirSync(runnerTemp), [], 'no worktree scratch directory was created');
      }
    }
  } finally {
    rmTmp(root);
  }
});

test(
  'styleproof-ci: a map root keeps files styleproof-ci did not write and still clears stale base/ and head/ (#943)',
  { timeout: 30_000 },
  () => {
    const root = mkTmp('styleproof-ci-owned-map-root-');
    try {
      const { repo, args } = noStoreConsumer(root);
      const mapRoot = path.join(root, 'maps');
      // Named outside the capture-artifact pattern, so only styleproof-ci's own clear can remove them.
      for (const side of ['base', 'head']) {
        fs.mkdirSync(path.join(mapRoot, side), { recursive: true });
        fs.writeFileSync(path.join(mapRoot, side, 'leftover.txt'), 'stale\n');
      }
      fs.writeFileSync(path.join(mapRoot, 'keep.txt'), 'not ours\n');
      const result = runCi(
        [...args, '--base-dir', mapRoot],
        { CI: '1', STYLEPROOF_SKIP_BROWSER_PREFLIGHT: '1', GITHUB_OUTPUT: path.join(root, 'github-output') },
        repo,
      );
      assert.equal(result.status, 0, result.stderr + result.stdout);
      assert.ok(fs.existsSync(path.join(mapRoot, 'keep.txt')), 'a file styleproof-ci did not write survives');
      assert.ok(!fs.existsSync(path.join(mapRoot, 'base', 'leftover.txt')), 'stale base/ dir cleared');
      assert.ok(!fs.existsSync(path.join(mapRoot, 'head', 'leftover.txt')), 'stale head/ dir cleared');
      assert.ok(fs.existsSync(path.join(mapRoot, 'base', 'home@900.json')));
      assert.ok(fs.existsSync(path.join(mapRoot, 'head', 'home@900.json')));
    } finally {
      rmTmp(root);
    }
  },
);

test('styleproof-ci: mid-run worktree add failure exits 2 and removes ephemeral worktrees', () => {
  const root = mkTmp('styleproof-ci-wt-add-fail-');
  const remote = path.join(root, 'remote.git');
  const repo = path.join(root, 'consumer');
  try {
    fs.mkdirSync(repo);
    const git = (cwd, args) => {
      const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim();
    };
    git(root, ['init', '--bare', '-q', remote]);
    git(repo, ['init', '-q', '-b', 'main']);
    git(repo, ['config', 'user.email', 'styleproof@example.test']);
    git(repo, ['config', 'user.name', 'StyleProof Test']);
    git(repo, ['remote', 'add', 'origin', remote]);
    fs.writeFileSync(path.join(repo, 'README.md'), 'base\n');
    fs.writeFileSync(path.join(repo, 'styleproof.spec.ts'), '// probe\n');
    git(repo, ['add', 'README.md', 'styleproof.spec.ts']);
    git(repo, ['commit', '-qm', 'base']);
    const base = git(repo, ['rev-parse', 'HEAD']);
    fs.writeFileSync(path.join(repo, 'README.md'), 'head\n');
    git(repo, ['add', 'README.md']);
    git(repo, ['commit', '-qm', 'head']);
    const head = git(repo, ['rev-parse', 'HEAD']);
    git(repo, ['push', '-q', '-u', 'origin', 'main']);

    const wrapper = `case "$*" in
  *worktree\\ add*probe-head*)
    echo "deliberate probe-head worktree add failure" >&2
    exit 1
    ;;
esac
`;
    const result = runCi(
      [
        '--base',
        base,
        '--head',
        head,
        '--spec',
        'styleproof.spec.ts',
        '--base-dir',
        path.join(root, 'maps'),
        '--force',
      ],
      ciEnvWithGitWrapper(root, wrapper, { CI: '1', STYLEPROOF_MAP_STORE_RESTORE_ATTEMPTS: '1' }),
      repo,
    );
    assert.equal(result.status, 2, result.stderr + result.stdout);
    assert.match(result.stderr, /could not create a detached worktree/);
    assert.doesNotMatch(result.stderr, /UnhandledPromiseRejection|Error:.*\n\s+at /);
    assert.equal(
      git(repo, ['worktree', 'list', '--porcelain'])
        .split('\n')
        .filter((line) => line.startsWith('worktree ')).length,
      1,
      'ephemeral worktrees are removed after a mid-run worktree fault',
    );
  } finally {
    rmTmp(root);
  }
});

test('styleproof-ci: mid-run cold-base worktree add failure exits 2 after cleanup', { timeout: 30_000 }, () => {
  const root = mkTmp('styleproof-ci-cold-wt-fail-');
  const remote = path.join(root, 'remote.git');
  const repo = path.join(root, 'consumer');
  const mapRoot = path.join(root, 'maps');
  const git = (cwd, args) => {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  try {
    fs.mkdirSync(repo);
    git(root, ['init', '--bare', '-q', remote]);
    git(repo, ['init', '-q', '-b', 'main']);
    git(repo, ['config', 'user.email', 'styleproof@example.test']);
    git(repo, ['config', 'user.name', 'StyleProof Test']);
    git(repo, ['remote', 'add', 'origin', remote]);
    fs.writeFileSync(path.join(repo, 'package.json'), '{"private":true}\n');
    fs.writeFileSync(path.join(repo, 'styleproof.spec.ts'), '// capture fixture\n');
    fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules/\n.styleproof/\n');
    fs.writeFileSync(path.join(repo, 'app.txt'), 'base\n');
    git(repo, ['add', '-A']);
    git(repo, ['commit', '-qm', 'test: base']);
    const base = git(repo, ['rev-parse', 'HEAD']);
    fs.writeFileSync(path.join(repo, 'app.txt'), 'head\n');
    git(repo, ['add', 'app.txt']);
    git(repo, ['commit', '-qm', 'test: head']);
    const head = git(repo, ['rev-parse', 'HEAD']);
    git(repo, ['push', '-q', '-u', 'origin', 'main']);

    const wrapper = `case "$*" in
  *worktree\\ add*cold-base*)
    echo "deliberate cold-base worktree add failure" >&2
    exit 1
    ;;
esac
`;
    const result = runCi(
      ['--base', base, '--head', head, '--spec', 'styleproof.spec.ts', '--base-dir', mapRoot],
      ciEnvWithGitWrapper(root, wrapper, { CI: '1', STYLEPROOF_MAP_STORE_RESTORE_ATTEMPTS: '1' }),
      repo,
    );
    assert.equal(result.status, 2, result.stderr + result.stdout);
    assert.match(result.stderr, /could not create a detached worktree/);
    assert.doesNotMatch(result.stderr, /UnhandledPromiseRejection|Error:.*\n\s+at /);
    assert.equal(
      git(repo, ['worktree', 'list', '--porcelain'])
        .split('\n')
        .filter((line) => line.startsWith('worktree ')).length,
      1,
      'ephemeral worktrees are removed after a mid-run worktree fault',
    );
  } finally {
    rmTmp(root);
  }
});

// ── Nearest-ancestor baseline reuse (#367, #595 — enabled by default, opt-out):
// a base miss whose diff against the nearest STORED ancestor touches nothing
// capture-relevant restores that ancestor's bundle as the baseline — with the
// reuse recorded in $GITHUB_OUTPUT and the provenance sidecar, never silently.
// Prior to #595 this was opt-in via STYLEPROOF_ANCESTOR_BASELINE=1; now default-on.
// #595: ancestor baseline is ENABLED BY DEFAULT — no env var needed. #826: roots are no
// longer implied, so the fixture declares ancestorBaseline.roots ['src'].
test(
  'styleproof-ci: ancestor baseline reuse is enabled by default without env vars (#595)',
  { timeout: 60_000 },
  () => {
    const root = mkTmp('styleproof-ci-ancestor-default-');
    const remote = path.join(root, 'remote.git');
    const repo = path.join(root, 'consumer');
    const mapRoot = path.join(root, 'maps');
    const githubOutput = path.join(root, 'github-output');
    const git = (cwd, args) => {
      const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim();
    };
    try {
      fs.mkdirSync(repo);
      git(root, ['init', '--bare', '-q', remote]);
      git(repo, ['init', '-q', '-b', 'main']);
      git(repo, ['config', 'user.email', 'styleproof@example.test']);
      git(repo, ['config', 'user.name', 'StyleProof Test']);
      git(repo, ['remote', 'add', 'origin', remote]);
      // Ancestor A: the commit whose bundle is stored.
      fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
      fs.mkdirSync(path.join(repo, 'docs'), { recursive: true });
      fs.writeFileSync(path.join(repo, 'styleproof.spec.ts'), '// capture fixture\n');
      fs.writeFileSync(path.join(repo, 'package-lock.json'), '{"lockfileVersion":3}\n');
      fs.writeFileSync(path.join(repo, 'src', 'app.css'), 'a{}\n');
      fs.writeFileSync(path.join(repo, 'docs', 'notes.md'), 'one\n');
      fs.writeFileSync(path.join(repo, 'styleproof.config.json'), '{"ancestorBaseline":{"roots":["src"]}}\n');
      git(repo, ['add', '-A']);
      git(repo, ['commit', '-qm', 'test: stored ancestor']);
      const ancestor = git(repo, ['rev-parse', 'HEAD']);
      // Base B: a docs-only merge on top of A — nothing in the declared ['src'] roots changed.
      fs.writeFileSync(path.join(repo, 'docs', 'notes.md'), 'two\n');
      git(repo, ['add', 'docs/notes.md']);
      git(repo, ['commit', '-qm', 'test: docs-only base move']);
      const base = git(repo, ['rev-parse', 'HEAD']);
      // Head H: the PR head.
      fs.writeFileSync(path.join(repo, 'src', 'app.css'), 'a{color:red}\n');
      git(repo, ['add', 'src/app.css']);
      git(repo, ['commit', '-qm', 'test: head']);
      const head = git(repo, ['rev-parse', 'HEAD']);
      git(repo, ['push', '-q', '-u', 'origin', 'main']);

      const compatibilityKey = expectedCompatibilityKey({ cwd: repo, spec: 'styleproof.spec.ts' });
      const seed = path.join(root, 'seed');
      git(root, ['clone', '-q', remote, seed]);
      git(seed, ['checkout', '-q', '-b', 'styleproof-maps']);
      git(seed, ['config', 'user.email', 'styleproof@example.test']);
      git(seed, ['config', 'user.name', 'StyleProof Test']);
      for (const seededSha of [ancestor, head]) {
        const bundle = path.join(seed, seededSha, compatibilityKey);
        fs.mkdirSync(bundle, { recursive: true });
        fs.writeFileSync(path.join(bundle, 'home@1280.json'), `{"seeded":"${seededSha}"}\n`);
        fs.writeFileSync(
          path.join(bundle, MAP_MANIFEST),
          JSON.stringify({
            version: 1,
            packageVersion: 'test',
            sha: seededSha,
            dirty: false,
            spec: 'styleproof.spec.ts',
            specHash: '1'.repeat(64),
            harnessHash: expectedHarnessHash({ cwd: repo, spec: 'styleproof.spec.ts' }),
            platform: process.platform,
            arch: process.arch,
            nodeMajor: process.versions.node.split('.')[0],
            screenshots: false,
            har: false,
            compatibilityKey,
            createdAt: '2026-01-01T00:00:00.000Z',
          }),
        );
      }
      git(seed, ['add', '-A']);
      git(seed, ['commit', '-qm', 'seed']);
      git(seed, ['push', '-q', 'origin', 'styleproof-maps']);
      git(root, ['--git-dir', remote, 'config', 'uploadpack.allowFilter', 'true']);

      // NO STYLEPROOF_ANCESTOR_BASELINE env var — default is enabled
      const result = runCi(
        ['--base', base, '--head', head, '--spec', 'styleproof.spec.ts', '--base-dir', mapRoot, '--force'],
        {
          CI: '1',
          STYLEPROOF_MAP_STORE_RESTORE_ATTEMPTS: '1',
          GITHUB_OUTPUT: githubOutput,
        },
        repo,
      );
      assert.equal(result.status, 0, result.stderr + result.stdout);
      assert.match(result.stderr, /reused the baseline of nearest ancestor/, 'ancestor reuse fires by default (#595)');
      const outputs = fs.readFileSync(githubOutput, 'utf8');
      assert.match(outputs, new RegExp(`base-restored-from-ancestor=${ancestor}`), 'default-on reuse is auditable');
    } finally {
      rmTmp(root);
    }
  },
);

// Git names changed paths from the repository root; a package-subdirectory consumer's
// spec and roots are written relative to its own directory or config file. Reuse must
// still see its changes, and re-anchoring must never drop an as-written match.
function runSubdirectoryAncestorReuse({ changed, specArg = 'e2e/styleproof.spec.ts', config, env = {} }) {
  const root = mkTmp('styleproof-ci-ancestor-monorepo-');
  const remote = path.join(root, 'remote.git');
  const repo = path.join(root, 'consumer');
  const web = path.join(repo, 'packages', 'web');
  const git = (cwd, args) => {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    fs.writeFileSync(path.join(repo, file), text);
  };
  try {
    git(root, ['init', '--bare', '-q', remote]);
    fs.mkdirSync(repo);
    git(repo, ['init', '-q', '-b', 'main']);
    git(repo, ['config', 'user.email', 'styleproof@example.test']);
    git(repo, ['config', 'user.name', 'StyleProof Test']);
    git(repo, ['remote', 'add', 'origin', remote]);
    write('packages/web/e2e/styleproof.spec.ts', '// capture fixture\n');
    write('packages/web/src/app.css', 'a{}\n');
    if (config) write('packages/web/styleproof.config.json', `${JSON.stringify(config)}\n`);
    if (changed) write(changed, '/* one */\n');
    git(repo, ['add', '-A']);
    git(repo, ['commit', '-qm', 'test: stored ancestor']);
    const ancestor = git(repo, ['rev-parse', 'HEAD']);
    // Base B changes exactly one path (none when `changed` is null); the head is a separate commit on top.
    if (changed) write(changed, '/* two */\n');
    git(repo, ['commit', '-qam', 'test: base change', ...(changed ? [] : ['--allow-empty'])]);
    const base = git(repo, ['rev-parse', 'HEAD']);
    write('packages/web/src/app.css', 'a{color:red}\n');
    git(repo, ['commit', '-qam', 'test: head']);
    const head = git(repo, ['rev-parse', 'HEAD']);
    git(repo, ['push', '-q', '-u', 'origin', 'main']);

    const spec = 'e2e/styleproof.spec.ts';
    // Seeded as `styleproof-map --upload` would key it under the run's BASE_URL.
    const compatibilityKey = expectedCompatibilityKey({ cwd: web, spec, baseUrl: env.BASE_URL });
    const seed = path.join(root, 'seed');
    git(root, ['clone', '-q', remote, seed]);
    git(seed, ['checkout', '-q', '-b', 'styleproof-maps']);
    git(seed, ['config', 'user.email', 'styleproof@example.test']);
    git(seed, ['config', 'user.name', 'StyleProof Test']);
    for (const seededSha of [ancestor, head]) {
      const bundle = path.join(seed, seededSha, compatibilityKey);
      fs.mkdirSync(bundle, { recursive: true });
      fs.writeFileSync(path.join(bundle, 'home@1280.json'), `{"seeded":"${seededSha}"}\n`);
      fs.writeFileSync(
        path.join(bundle, MAP_MANIFEST),
        JSON.stringify({
          version: 1,
          packageVersion: 'test',
          sha: seededSha,
          dirty: false,
          spec,
          specHash: '1'.repeat(64),
          harnessHash: expectedHarnessHash({ cwd: web, spec }),
          platform: process.platform,
          arch: process.arch,
          nodeMajor: process.versions.node.split('.')[0],
          screenshots: false,
          har: false,
          compatibilityKey,
          createdAt: '2026-01-01T00:00:00.000Z',
        }),
      );
    }
    git(seed, ['add', '-A']);
    git(seed, ['commit', '-qm', 'seed']);
    git(seed, ['push', '-q', 'origin', 'styleproof-maps']);
    // The same checkout reached through a symlinked folder, like a linked checkout (#962).
    fs.symlinkSync(repo, path.join(root, 'linked'), 'dir');
    const specPaths = {
      absolute: path.join(web, spec),
      symlinked: path.join(root, 'linked', 'packages', 'web', spec),
    };

    // A cold base capture cannot run in this fixture; only the reuse decision matters.
    const result = runCi(
      [
        '--base',
        base,
        '--head',
        head,
        '--spec',
        specPaths[specArg] ?? specArg,
        '--base-dir',
        path.join(root, 'maps'),
        '--force',
      ],
      { CI: '1', STYLEPROOF_MAP_STORE_RESTORE_ATTEMPTS: '1', ...env },
      web,
    );
    return result.stderr;
  } finally {
    rmTmp(root);
  }
}

const reuseBlocked = (file) =>
  new RegExp(
    `ancestor baseline reuse: taking the full capture path — 1 of 1 path\\(s\\) changed since ancestor \\w+ are capture-relevant \\(first: ${file.replaceAll('.', '\\.')}\\)`,
  );

// #826: these cases relied on the implicit ['src'] default; they now declare it so a spec
// or root rule, not the no-roots fail-closed default, is what blocks reuse.
const SRC_ROOTS = { ancestorBaseline: { roots: ['src'] } };

for (const [name, options] of [
  ['its declared src root', { changed: 'packages/web/src/theme.css', config: SRC_ROOTS }],
  ['its spec directory', { changed: 'packages/web/e2e/fixtures.ts', config: SRC_ROOTS }],
  [
    'its spec directory under an absolute --spec',
    { changed: 'packages/web/e2e/fixtures.ts', specArg: 'absolute', config: SRC_ROOTS },
  ],
  [
    'its spec directory under an absolute --spec through a symlinked checkout',
    { changed: 'packages/web/e2e/fixtures.ts', specArg: 'symlinked' },
  ],
  [
    'its spec directory under an absolute --spec through a symlinked folder (#962)',
    { changed: 'packages/web/e2e/fixtures.ts', specArg: 'symlinked', config: SRC_ROOTS },
  ],
  [
    'a config root resolved from its config file',
    { changed: 'packages/web/styles/tokens.css', config: { ancestorBaseline: { roots: ['styles'] } } },
  ],
  ['the as-written spec directory at the repository root', { changed: 'e2e/helpers.ts', config: SRC_ROOTS }],
]) {
  test(
    `styleproof-ci: a subdirectory consumer's change under ${name} blocks ancestor reuse`,
    { timeout: 60_000 },
    () => {
      const stderr = runSubdirectoryAncestorReuse(options);
      assert.doesNotMatch(stderr, /reused the baseline of nearest ancestor/, stderr);
      assert.match(stderr, reuseBlocked(options.changed), stderr);
    },
  );
}

test(
  'styleproof-ci: a subdirectory consumer still reuses an ancestor across an unrelated change',
  { timeout: 60_000 },
  () => {
    const stderr = runSubdirectoryAncestorReuse({ changed: 'docs/notes.md', config: SRC_ROOTS });
    assert.match(
      stderr,
      /reused the baseline of nearest ancestor \w+ \(depth 1; 1 changed path\(s\), none capture-relevant\)/,
      stderr,
    );
  },
);

test(
  'styleproof-ci: ancestor reuse restores a bundle published under the same BASE_URL (#959)',
  { timeout: 60_000 },
  () => {
    const stderr = runSubdirectoryAncestorReuse({
      changed: 'docs/notes.md',
      config: SRC_ROOTS,
      env: { BASE_URL: 'http://127.0.0.1:3000' },
    });
    assert.match(stderr, /reused the baseline of nearest ancestor \w+/, stderr);
  },
);

// #826: with no roots declared, every changed path invalidates the ancestor baseline.
const NO_ROOTS_LINE =
  /ancestor baseline reuse: no source roots declared — every changed path invalidates the ancestor baseline; declare ancestorBaseline\.roots in styleproof\.config or set STYLEPROOF_ANCESTOR_BASELINE_ROOTS/g;

test(
  'styleproof-ci: with no roots declared, an app/ change since the ancestor forces a fresh base capture (#826)',
  {
    timeout: 60_000,
  },
  () => {
    const changed = 'packages/web/app/page.tsx';
    const stderr = runSubdirectoryAncestorReuse({ changed });
    assert.doesNotMatch(stderr, /reused the baseline of nearest ancestor/, stderr);
    assert.match(stderr, reuseBlocked(changed), stderr);
    assert.match(
      stderr,
      /styleproof: map-restore side=base sha=\w+ base_hit=miss cold_reason=ancestor_relevant_changes/,
      stderr,
    );
    assert.equal(stderr.match(NO_ROOTS_LINE)?.length, 1, `the no-roots line is logged exactly once:\n${stderr}`);
  },
);

test(
  'styleproof-ci: with ancestorBaseline.roots [src] declared, an app/ change still reuses the ancestor (#826)',
  {
    timeout: 60_000,
  },
  () => {
    const stderr = runSubdirectoryAncestorReuse({ changed: 'packages/web/app/page.tsx', config: SRC_ROOTS });
    assert.match(
      stderr,
      /reused the baseline of nearest ancestor \w+ \(depth 1; 1 changed path\(s\), none capture-relevant\)/,
      stderr,
    );
    assert.doesNotMatch(stderr, NO_ROOTS_LINE, stderr);
  },
);

test(
  'styleproof-ci: a change to an exact-file root like next.config.mjs blocks ancestor reuse (#826)',
  { timeout: 60_000 },
  () => {
    // The roots styleproof-init writes for an app/ layout with a root next.config.mjs.
    const changed = 'packages/web/next.config.mjs';
    const stderr = runSubdirectoryAncestorReuse({
      changed,
      config: { ancestorBaseline: { roots: ['app', 'next.config.mjs'] } },
    });
    assert.doesNotMatch(stderr, /reused the baseline of nearest ancestor/, stderr);
    assert.match(stderr, reuseBlocked(changed), stderr);
    assert.doesNotMatch(stderr, NO_ROOTS_LINE, stderr);
  },
);

test('styleproof-ci: STYLEPROOF_ANCESTOR_BASELINE_ROOTS wins over config roots (#826)', { timeout: 60_000 }, () => {
  const changed = 'packages/web/app/page.tsx';
  const stderr = runSubdirectoryAncestorReuse({
    changed,
    config: SRC_ROOTS,
    env: { STYLEPROOF_ANCESTOR_BASELINE_ROOTS: 'packages/web/app' },
  });
  assert.doesNotMatch(stderr, /reused the baseline of nearest ancestor/, stderr);
  assert.match(stderr, reuseBlocked(changed), stderr);
  assert.doesNotMatch(stderr, NO_ROOTS_LINE, stderr);
});

test(
  'styleproof-ci: with no roots declared, an ancestor with nothing changed since is still reused (#826)',
  {
    timeout: 60_000,
  },
  () => {
    const stderr = runSubdirectoryAncestorReuse({ changed: null });
    assert.match(
      stderr,
      /reused the baseline of nearest ancestor \w+ \(depth 1; 0 changed path\(s\), none capture-relevant\)/,
      stderr,
    );
    assert.equal(stderr.match(NO_ROOTS_LINE)?.length, 1, stderr);
  },
);

// Legacy test: env var STYLEPROOF_ANCESTOR_BASELINE=1 still enables reuse (backward compat)
test('styleproof-ci: legacy STYLEPROOF_ANCESTOR_BASELINE=1 env var enables ancestor reuse', { timeout: 60_000 }, () => {
  const root = mkTmp('styleproof-ci-ancestor-');
  const remote = path.join(root, 'remote.git');
  const repo = path.join(root, 'consumer');
  const mapRoot = path.join(root, 'maps');
  const githubOutput = path.join(root, 'github-output');
  const git = (cwd, args) => {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  try {
    fs.mkdirSync(repo);
    git(root, ['init', '--bare', '-q', remote]);
    git(repo, ['init', '-q', '-b', 'main']);
    git(repo, ['config', 'user.email', 'styleproof@example.test']);
    git(repo, ['config', 'user.name', 'StyleProof Test']);
    git(repo, ['remote', 'add', 'origin', remote]);
    // Ancestor A: the commit whose bundle is stored. Spec + lockfile stay
    // byte-identical afterwards, so A's compatibility key matches the base
    // probe's expectation.
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'docs'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'styleproof.spec.ts'), '// capture fixture\n');
    fs.writeFileSync(path.join(repo, 'package-lock.json'), '{"lockfileVersion":3}\n');
    fs.writeFileSync(path.join(repo, 'src', 'app.css'), 'a{}\n');
    fs.writeFileSync(path.join(repo, 'docs', 'notes.md'), 'one\n');
    git(repo, ['add', '-A']);
    git(repo, ['commit', '-qm', 'test: stored ancestor']);
    const ancestor = git(repo, ['rev-parse', 'HEAD']);
    // Base B: a docs-only merge on top of A — a full-tree cache miss, but
    // nothing capture-relevant changed.
    fs.writeFileSync(path.join(repo, 'docs', 'notes.md'), 'two\n');
    git(repo, ['add', 'docs/notes.md']);
    git(repo, ['commit', '-qm', 'test: docs-only base move']);
    const base = git(repo, ['rev-parse', 'HEAD']);
    // Head H: the PR head, whose exact bundle is stored (no capture needed).
    fs.writeFileSync(path.join(repo, 'src', 'app.css'), 'a{color:red}\n');
    git(repo, ['add', 'src/app.css']);
    git(repo, ['commit', '-qm', 'test: head']);
    const head = git(repo, ['rev-parse', 'HEAD']);
    git(repo, ['push', '-q', '-u', 'origin', 'main']);

    // Seed the store with bundles for A and H under the compatibility key the
    // probes will expect (spec + lockfile bytes are identical at A, B, and H).
    const compatibilityKey = expectedCompatibilityKey({ cwd: repo, spec: 'styleproof.spec.ts' });
    const seed = path.join(root, 'seed');
    git(root, ['clone', '-q', remote, seed]);
    git(seed, ['checkout', '-q', '-b', 'styleproof-maps']);
    git(seed, ['config', 'user.email', 'styleproof@example.test']);
    git(seed, ['config', 'user.name', 'StyleProof Test']);
    for (const seededSha of [ancestor, head]) {
      const bundle = path.join(seed, seededSha, compatibilityKey);
      fs.mkdirSync(bundle, { recursive: true });
      fs.writeFileSync(path.join(bundle, 'home@1280.json'), `{"seeded":"${seededSha}"}\n`);
      fs.writeFileSync(
        path.join(bundle, MAP_MANIFEST),
        JSON.stringify({
          version: 1,
          packageVersion: 'test',
          sha: seededSha,
          dirty: false,
          spec: 'styleproof.spec.ts',
          specHash: '1'.repeat(64),
          harnessHash: expectedHarnessHash({ cwd: repo, spec: 'styleproof.spec.ts' }),
          platform: process.platform,
          arch: process.arch,
          nodeMajor: process.versions.node.split('.')[0],
          screenshots: false,
          har: false,
          compatibilityKey,
          createdAt: '2026-01-01T00:00:00.000Z',
        }),
      );
    }
    git(seed, ['add', '-A']);
    git(seed, ['commit', '-qm', 'seed']);
    git(seed, ['push', '-q', 'origin', 'styleproof-maps']);
    git(root, ['--git-dir', remote, 'config', 'uploadpack.allowFilter', 'true']);

    const result = runCi(
      ['--base', base, '--head', head, '--spec', 'styleproof.spec.ts', '--base-dir', mapRoot, '--force'],
      {
        CI: '1',
        STYLEPROOF_ANCESTOR_BASELINE: '1',
        STYLEPROOF_ANCESTOR_BASELINE_ROOTS: 'src',
        STYLEPROOF_MAP_STORE_RESTORE_ATTEMPTS: '1',
        GITHUB_OUTPUT: githubOutput,
      },
      repo,
    );
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stderr, /reused the baseline of nearest ancestor/, 'reuse is stated in the run log');
    assert.match(
      result.stderr,
      new RegExp(`styleproof: map-restore side=base sha=${base} base_hit=ancestor ancestor_reuse_from=${ancestor}`),
      'structured ancestor hit line for consumer Visual grep (#734)',
    );
    assert.match(
      result.stderr,
      new RegExp(`styleproof: map-restore side=head sha=${head} base_hit=exact`),
      'structured exact head hit line (#734)',
    );
    const outputs = fs.readFileSync(githubOutput, 'utf8');
    assert.match(outputs, /base-hit=true/);
    assert.match(outputs, /head-hit=true/);
    assert.match(outputs, /capture-needed=false/, 'no capture ran — the whole point of the reuse');
    assert.match(outputs, new RegExp(`base-restored-from-ancestor=${ancestor}`), 'reuse is auditable in outputs');
    // The restored bundle is byte-honest: its manifest still names the ancestor
    // it was verified at — reuse never relabels a map to a SHA it never rendered.
    assert.equal(readMapManifest(path.join(mapRoot, 'base'))?.sha, ancestor);
    assert.equal(fs.readFileSync(path.join(mapRoot, 'base', 'home@1280.json'), 'utf8'), `{"seeded":"${ancestor}"}\n`);
    const provenance = readBaselineProvenance(path.join(mapRoot, 'base'));
    assert.ok(provenance, `expected a ${BASELINE_PROVENANCE_FILE} sidecar`);
    assert.equal(provenance.baseline, 'ancestor-reuse');
    assert.equal(provenance.requestedSha, base);
    assert.equal(provenance.restoredSha, ancestor);
    assert.equal(provenance.ancestorDepth, 1);
    assert.equal(provenance.changedPathCount, 1, 'the no-relevant-changes proof: one docs path changed');
    assert.deepEqual(provenance.sourceRoots, ['src']);
  } finally {
    rmTmp(root);
  }
});

test(
  'styleproof-ci: browser preflight self-heals or fails fast with the exact remedy before any capture',
  { timeout: 60_000 },
  () => {
    // Issue #366: a re-provisioned host with an empty ms-playwright cache used
    // to die minutes into the run at `browserType.launch: Executable doesn't
    // exist`. The preflight must fail BEFORE the first capture with the exact
    // remedy, verify with one log line on a healthy host, and stay skippable.
    const root = mkTmp('styleproof-ci-preflight-');
    const remote = path.join(root, 'remote.git');
    const repo = path.join(root, 'consumer');
    const mapRoot = path.join(root, 'maps');
    const installLog = path.join(root, 'install-log');
    const git = (cwd, args) => {
      const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim();
    };
    try {
      fs.mkdirSync(repo);
      git(root, ['init', '--bare', '-q', remote]);
      git(repo, ['init', '-q', '-b', 'main']);
      git(repo, ['config', 'user.email', 'styleproof@example.test']);
      git(repo, ['config', 'user.name', 'StyleProof Test']);
      git(repo, ['remote', 'add', 'origin', remote]);
      fs.writeFileSync(path.join(repo, 'package.json'), '{"private":true}\n');
      fs.writeFileSync(path.join(repo, 'styleproof.spec.ts'), '// capture fixture\n');
      fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules/\n.styleproof/\n');
      fs.writeFileSync(path.join(repo, 'app.txt'), 'base\n');
      git(repo, ['add', '-A']);
      git(repo, ['commit', '-qm', 'test: base']);
      const base = git(repo, ['rev-parse', 'HEAD']);
      fs.writeFileSync(path.join(repo, 'app.txt'), 'head\n');
      git(repo, ['add', 'app.txt']);
      git(repo, ['commit', '-qm', 'test: head']);
      const head = git(repo, ['rev-parse', 'HEAD']);
      git(repo, ['push', '-q', '-u', 'origin', 'main']);

      // The consumer's "installed Playwright": a fake playwright-core whose
      // documented executablePath() API points wherever the test says.
      const fakePlaywrightCore = path.join(root, 'fake-playwright-core.cjs');
      fs.writeFileSync(
        fakePlaywrightCore,
        'module.exports = { chromium: { executablePath: () => process.env.STYLEPROOF_TEST_CHROMIUM_EXECUTABLE ?? "" } };\n',
      );
      // The playwright CLI shim: `install` only logs (it can never produce the
      // executable), any other invocation is a capture and writes a map.
      const playwrightShim = path.join(root, 'playwright-shim.sh');
      fs.writeFileSync(
        playwrightShim,
        `#!/bin/sh
if [ "$1" = "install" ]; then
  echo "install $*" >> "$STYLEPROOF_TEST_INSTALL_LOG"
  exit 0
fi
mkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR"
printf '{}' > "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/home@900.json"
`,
      );
      fs.chmodSync(playwrightShim, 0o755);

      const plantConsumerModules = (checkoutRoot) => {
        const bin = path.join(checkoutRoot, 'node_modules', '.bin');
        const playwrightCoreRoot = path.join(checkoutRoot, 'node_modules', 'playwright-core');
        fs.mkdirSync(bin, { recursive: true });
        fs.mkdirSync(playwrightCoreRoot, { recursive: true });
        fs.writeFileSync(
          path.join(playwrightCoreRoot, 'package.json'),
          '{"name":"playwright-core","main":"index.cjs"}\n',
        );
        fs.copyFileSync(fakePlaywrightCore, path.join(playwrightCoreRoot, 'index.cjs'));
        fs.copyFileSync(playwrightShim, path.join(bin, 'playwright'));
        fs.chmodSync(path.join(bin, 'playwright'), 0o755);
      };
      plantConsumerModules(repo);
      // The npm shim plants the same modules into whichever checkout it
      // installs (the cold-base worktree has no node_modules of its own).
      fs.writeFileSync(
        path.join(repo, 'node_modules', '.bin', 'npm'),
        npmShim(`
mkdir -p node_modules/.bin node_modules/playwright-core
printf '{"name":"playwright-core","main":"index.cjs"}\\n' > node_modules/playwright-core/package.json
cp "$STYLEPROOF_TEST_PLAYWRIGHT_CORE" node_modules/playwright-core/index.cjs
cp "$STYLEPROOF_TEST_PLAYWRIGHT_SHIM" node_modules/.bin/playwright
chmod +x node_modules/.bin/playwright
exit 0
`),
      );
      fs.chmodSync(path.join(repo, 'node_modules', '.bin', 'npm'), 0o755);

      const ciArgs = ['--base', base, '--head', head, '--spec', 'styleproof.spec.ts', '--base-dir', mapRoot, '--force'];
      const missingExecutable = '/nonexistent/ms-playwright/chromium_headless_shell-9999/chrome-linux/headless_shell';
      const sharedEnv = {
        CI: '1',
        STYLEPROOF_MAP_STORE_RESTORE_ATTEMPTS: '1',
        STYLEPROOF_TEST_PLAYWRIGHT_CORE: fakePlaywrightCore,
        STYLEPROOF_TEST_PLAYWRIGHT_SHIM: playwrightShim,
        STYLEPROOF_TEST_INSTALL_LOG: installLog,
      };

      // 1) Empty-cache host, and the self-heal install cannot produce the
      //    executable: exit non-zero immediately, naming revision and remedy,
      //    with no capture attempted.
      const failed = runCi(ciArgs, { ...sharedEnv, STYLEPROOF_TEST_CHROMIUM_EXECUTABLE: missingExecutable }, repo);
      assert.equal(failed.status, 1, failed.stderr + failed.stdout);
      assert.match(failed.stderr, /chromium_headless_shell-9999/, 'the failure names the missing revision');
      // The project has no @playwright/test; the cold base resolves the one StyleProof's own runtime
      // brought, whose playwright-core does not load here, so the check read the project's top-level
      // copy and says so. The fix is not the install that just ran (#1615).
      assert.match(
        failed.stderr,
        /browser preflight: checked playwright-core(?: \S+)? from the project, because the playwright-core @playwright\/test loads could not be loaded \(playwright-core: Cannot find module 'playwright-core'\)\n/,
        'the log says which copy the check read, on one line',
      );
      assert.match(
        failed.stderr,
        /Next: `@playwright\/test` is installed, but the playwright-core it loads could not be loaded \(playwright-core: Cannot find module 'playwright-core'\), so this check read another copy\./,
        'the failure names a remedy that fixes this case',
      );
      assert.doesNotMatch(failed.stderr, /npx playwright install chromium|Require stack/);
      assert.match(fs.readFileSync(installLog, 'utf8'), /install/, 'the self-heal attempted a playwright install');
      assert.equal(fs.existsSync(path.join(mapRoot, 'base', 'home@900.json')), false, 'no base capture ran');
      assert.equal(fs.existsSync(path.join(mapRoot, 'head', 'home@900.json')), false, 'no head capture ran');

      // 2) Healthy host: one verified log line per browser, NO install spawned,
      //    captures proceed.
      fs.rmSync(installLog, { force: true });
      const healthy = runCi(ciArgs, { ...sharedEnv, STYLEPROOF_TEST_CHROMIUM_EXECUTABLE: playwrightShim }, repo);
      assert.equal(healthy.status, 0, healthy.stderr + healthy.stdout);
      assert.match(healthy.stderr, /browser preflight: verified chromium/, 'the healthy path logs the verification');
      assert.equal(fs.existsSync(installLog), false, 'a healthy host skips playwright install entirely');
      assert.ok(fs.existsSync(path.join(mapRoot, 'head', 'home@900.json')), 'capture proceeded after verification');

      // 3) Opt-out: STYLEPROOF_SKIP_BROWSER_PREFLIGHT=1 restores the
      //    unconditional-install behaviour with no executable verification.
      const storeBranchDelete = spawnSync('git', ['branch', '-D', 'styleproof-maps'], { cwd: remote });
      assert.equal(storeBranchDelete.status, 0, 'the published map-store branch resets so the next run goes cold');
      fs.rmSync(mapRoot, { recursive: true, force: true });
      const optedOut = runCi(
        ciArgs,
        {
          ...sharedEnv,
          STYLEPROOF_TEST_CHROMIUM_EXECUTABLE: missingExecutable,
          STYLEPROOF_SKIP_BROWSER_PREFLIGHT: '1',
        },
        repo,
      );
      assert.equal(optedOut.status, 0, optedOut.stderr + optedOut.stdout);
      assert.doesNotMatch(optedOut.stderr, /browser preflight/, 'opting out silences the preflight entirely');
      assert.match(fs.readFileSync(installLog, 'utf8'), /install/, 'opting out keeps the unconditional install');
    } finally {
      rmTmp(root);
    }
  },
);

test('applySpecRefOverlay: an empty file in the spec directory overlays as an empty file', () => {
  const root = mkTmp('styleproof-ci-spec-ref-empty-');
  const git = (args) => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  try {
    git(['init', '-q', '-b', 'main']);
    git(['config', 'user.email', 'styleproof@example.test']);
    git(['config', 'user.name', 'StyleProof Test']);
    fs.mkdirSync(path.join(root, 'e2e'));
    fs.writeFileSync(path.join(root, 'e2e', 'styleproof.spec.ts'), '// base spec\n');
    fs.writeFileSync(path.join(root, 'e2e', '.gitkeep'), '');
    git(['add', '-A']);
    git(['commit', '-qm', 'base']);
    fs.writeFileSync(path.join(root, 'e2e', 'styleproof.spec.ts'), '// head spec\n');
    git(['add', '-A']);
    git(['commit', '-qm', 'head']);
    const head = git(['rev-parse', 'HEAD']);
    git(['checkout', '-q', 'HEAD~1']);
    applySpecRefOverlay({ spec: 'e2e/styleproof.spec.ts', specRef: head, cwd: root });
    assert.equal(fs.readFileSync(path.join(root, 'e2e', 'styleproof.spec.ts'), 'utf8'), '// head spec\n');
    assert.equal(fs.readFileSync(path.join(root, 'e2e', '.gitkeep'), 'utf8'), '');
  } finally {
    rmTmp(root);
  }
});
