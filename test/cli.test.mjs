import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { saveStyleMap } from '../dist/capture.js';
import {
  DEFAULT_MAP_STORE_BRANCH,
  MAP_MANIFEST,
  expectedCompatibilityKey,
  expectedHarnessHash,
  isMapFile,
} from '../dist/map-store.js';
import {
  fixtureCommitSha,
  fixtureCompatibilityKey,
  makeMap,
  mkTmp,
  rmTmp,
  spawnSyncBounded as spawnSync,
  writeCapture,
} from './helpers.mjs';
import { writeConfidenceLedger, buildConfidenceLedger } from '../dist/confidence-ledger.js';
import { renderReportHtml } from '../dist/report/html.js';
import { classifyStyleProofVerdict } from '../dist/verdict.js';
import { stampCertifyingFixture } from './certifying-fixture.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const MAP = path.join(here, '..', 'bin', 'styleproof-map.mjs');
const DIFF = path.join(here, '..', 'bin', 'styleproof-diff.mjs');
const REPORT = path.join(here, '..', 'bin', 'styleproof-report.mjs');
const INIT = path.join(here, '..', 'bin', 'styleproof-init.mjs');
const VARIANTS = path.join(here, '..', 'bin', 'styleproof-variants.mjs');

function makeInitProject() {
  const dir = mkTmp();
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({ name: 'fixture', private: true, scripts: { build: 'build', start: 'serve' } }),
  );
  return dir;
}

function run(script, args) {
  // Isolate from this repo's discovered styleproof.config.ts (live ledger armed).
  return spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', cwd: os.tmpdir() });
}

// Two surfaces that differ in one longhand, and an identical pair.
// A real capture always carries a manifest (v4 refuses a map-bearing side without one),
// so the fixtures stamp one on both sides by default. Pass `{ bare: true }` for the
// manifest-refusal tests that deliberately ship maps with no manifest (a legacy bundle).
function differingPair({ bare = false } = {}) {
  const root = mkTmp();
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');
  writeCapture(
    A,
    'home@1280',
    makeMap({ elements: { 'body > div:nth-child(1)': { tag: 'div', cls: 'x', style: { color: 'rgb(0, 0, 0)' } } } }),
    null,
  );
  writeCapture(
    B,
    'home@1280',
    makeMap({ elements: { 'body > div:nth-child(1)': { tag: 'div', cls: 'x', style: { color: 'rgb(255, 0, 0)' } } } }),
    null,
  );
  if (!bare) {
    writeManifest(A, 'base-sha', 'same-env-key');
    writeManifest(B, 'head-sha', 'same-env-key');
  }
  return { root, A, B };
}

function identicalPair({ bare = false } = {}) {
  const root = mkTmp();
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');
  const m = makeMap({
    elements: { 'body > div:nth-child(1)': { tag: 'div', cls: 'x', style: { color: 'rgb(0, 0, 0)' } } },
  });
  writeCapture(A, 'home@1280', m, null);
  writeCapture(B, 'home@1280', m, null);
  if (!bare) {
    writeManifest(A, 'base-sha', 'same-env-key');
    writeManifest(B, 'head-sha', 'same-env-key');
  }
  return { root, A, B };
}

test('Change Reach CLI gate holds blind-channel and unmeasured changes despite identical computed styles', (t) => {
  const { root, A, B } = identicalPair();
  t.after(() => rmTmp(root));
  for (const [dir, hash, sha] of [
    [A, 'base', 'base-sha'],
    [B, 'head', 'head-sha'],
  ]) {
    writeCapture(
      dir,
      'home@1280',
      {
        ...makeMap({ elements: { body: { tag: 'body', style: { color: 'rgb(0, 0, 0)' } } } }),
        reach: {
          version: 2,
          scope: 'compared',
          sheets: ['/app.css'],
          rules: [
            { key: '@keyframes pulse', hash, sheet: 0 },
            { key: '.badge', hash: 'same', sheet: 0, used: true, refs: ['pulse'] },
            { key: '.ignored', hash, sheet: 0, outside: true },
          ],
        },
      },
      null,
    );
    stampCertifyingFixture(dir, fixtureCommitSha(sha));
  }
  fs.writeFileSync(path.join(root, 'styleproof.config.json'), JSON.stringify({ changeReach: 'gate' }));
  const jsonPath = path.join(root, 'diff.json');
  const args = [
    A,
    B,
    '--expected-before-sha',
    fixtureCommitSha('base-sha'),
    '--expected-after-sha',
    fixtureCommitSha('head-sha'),
  ];
  const diff = spawnSync(process.execPath, [DIFF, ...args, '--json', jsonPath], { cwd: root, encoding: 'utf8' });
  assert.equal(diff.status, 1, diff.stdout + diff.stderr);
  const receipt = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  assert.equal(receipt.reach.blocking, 2);
  assert.equal(receipt.reach.counts['blind-channel'], 1);
  assert.equal(receipt.reach.counts.unmeasured, 1);
  assert.equal(receipt.certifiesFully, false);
  assert.match(diff.stdout, /1 blind-channel/);
  assert.match(diff.stdout, /1 unmeasured/);
  assert.doesNotMatch(diff.stdout, /✓ 0 reviewable computed-style changes/);
  const report = spawnSync(process.execPath, [REPORT, ...args, '--out', path.join(root, 'report')], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.equal(report.status, 1, report.stdout + report.stderr);
  assert.match(report.stdout, /✗ reach gate/);
  assert.doesNotMatch(report.stdout, /✓/);
});

test('Change Reach CLI gate holds a bare first-adoption base instead of exit 3', (t) => {
  const { root, A, B } = identicalPair();
  t.after(() => rmTmp(root));
  fs.rmSync(A, { recursive: true });
  fs.mkdirSync(A);
  fs.writeFileSync(path.join(root, 'styleproof.config.json'), JSON.stringify({ changeReach: 'gate' }));
  const jsonPath = path.join(root, 'diff.json');
  const diff = spawnSync(process.execPath, [DIFF, A, B, '--json', jsonPath], { cwd: root, encoding: 'utf8' });
  assert.equal(diff.status, 1, diff.stdout + diff.stderr);
  const receipt = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  assert.equal(receipt.reach.blocking, 2);
  assert.equal(receipt.certifiesFully, false);
  assert.match(diff.stdout, /2 evidence gap\(s\)/);
});

function correspondenceCollapsedPair() {
  const root = mkTmp();
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');
  const button = {
    tag: 'button',
    rect: [10, 10, 80, 24],
    ownTextLength: 3,
    style: { color: 'rgb(0, 0, 0)' },
  };
  const label = {
    tag: 'span',
    rect: [10, 50, 80, 20],
    ownTextLength: 4,
    style: { color: 'rgb(0, 0, 0)' },
  };
  const shell = { tag: 'div', rect: [0, 0, 200, 100], ownTextLength: 0, style: {} };
  writeCapture(
    A,
    'home@400',
    makeMap({
      elements: {
        'body > div:nth-child(1)': shell,
        'body > div:nth-child(1) > button:nth-child(1)': button,
        'body > div:nth-child(1) > span:nth-child(2)': label,
      },
    }),
    null,
  );
  writeCapture(
    B,
    'home@400',
    makeMap({
      elements: {
        'body > div:nth-child(1)': shell,
        'body > div:nth-child(1) > span:nth-child(1)': label,
        'body > div:nth-child(1) > button:nth-child(2)': button,
      },
    }),
    null,
  );
  writeManifest(A, 'base-sha', 'same-env-key');
  writeManifest(B, 'head-sha', 'same-env-key');
  return { root, A, B };
}

// ---------------------------------------------------------------- styleproof-map

test('styleproof-map runs Playwright with local cache defaults', () => {
  const root = mkTmp();
  try {
    const spec = path.join(root, 'e2e/styleproof.spec.ts');
    fs.mkdirSync(path.dirname(spec), { recursive: true });
    fs.writeFileSync(spec, '// fake spec');
    const binDir = path.join(root, 'fake-bin');
    fs.mkdirSync(binDir);
    const fakePlaywright = path.join(binDir, 'playwright');
    fs.writeFileSync(
      fakePlaywright,
      '#!/bin/sh\nmkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR"; touch "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/home@1280.json" "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/home@1280.har"; printf "%s|%s|%s|%s\\n" "$STYLEMAP_DIR" "$STYLEPROOF_BASEDIR" "$STYLEPROOF_SCREENSHOTS" "$*"\n',
    );
    fs.chmodSync(fakePlaywright, 0o755);
    const r = spawnSync(process.execPath, [MAP], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, PATH: `${binDir}${path.delimiter}${process.env.PATH}` },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.match(
      r.stdout,
      /current\|\.styleproof\/maps\|1\|test --grep \/\(\?:\^\|\\s\)styleproof capture\(\?:\\s\|\$\)\//,
    );
    assert.equal(fs.existsSync(path.join(root, '.styleproof/maps/current/home@1280.har')), false);
    assert.ok(fs.existsSync(path.join(root, '.styleproof/maps/current', MAP_MANIFEST)));
  } finally {
    rmTmp(root);
  }
});

test('styleproof-map keeps HAR files only when explicitly requested', () => {
  const root = mkTmp();
  try {
    const spec = path.join(root, 'e2e/styleproof.spec.ts');
    fs.mkdirSync(path.dirname(spec), { recursive: true });
    fs.writeFileSync(spec, '// fake spec');
    const binDir = path.join(root, 'fake-bin');
    fs.mkdirSync(binDir);
    const fakePlaywright = path.join(binDir, 'playwright');
    fs.writeFileSync(
      fakePlaywright,
      '#!/bin/sh\nmkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR"; touch "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/home@1280.json" "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/home@1280.har"\n',
    );
    fs.chmodSync(fakePlaywright, 0o755);
    const r = spawnSync(process.execPath, [MAP, '--keep-har'], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, PATH: `${binDir}${path.delimiter}${process.env.PATH}` },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.existsSync(path.join(root, '.styleproof/maps/current/home@1280.har')), true);
    assert.ok(fs.existsSync(path.join(root, '.styleproof/maps/current', MAP_MANIFEST)));
  } finally {
    rmTmp(root);
  }
});

test('styleproof-map cleans failed capture HARs unless explicitly retained', async (t) => {
  for (const survivingMap of [false, true]) {
    for (const keepHar of [false, true]) {
      await t.test(`surviving map: ${survivingMap}, keep HAR: ${keepHar}`, () => {
        const root = mkTmp();
        try {
          const spec = path.join(root, 'e2e/styleproof.spec.ts');
          fs.mkdirSync(path.dirname(spec), { recursive: true });
          fs.writeFileSync(spec, '// fake spec');
          // Model Playwright flushing HARs before returning a failed capture. Stub Git too,
          // so this regression needs neither a browser nor a repository in its fixture.
          const bootstrap = `
            import childProcess from 'node:child_process';
            import fs from 'node:fs';
            import path from 'node:path';
            import { EventEmitter } from 'node:events';
            import { PassThrough } from 'node:stream';
            import { syncBuiltinESMExports } from 'node:module';
            childProcess.spawnSync = (command) => {
              if (command === 'git') return { status: null, error: new Error('git unavailable') };
              throw new Error('unexpected synchronous subprocess: ' + command);
            };
            childProcess.spawn = (command, args, options) => {
              if (command !== 'playwright' && command !== 'playwright.cmd') {
                throw new Error('unexpected subprocess: ' + command);
              }
              const dir = path.join(options.env.STYLEPROOF_BASEDIR, options.env.STYLEMAP_DIR);
              fs.mkdirSync(dir, { recursive: true });
              for (const name of ['away@auto-1280x720.har', 'home@720.har']) {
                fs.writeFileSync(path.join(dir, name), '{}');
              }
              if (${survivingMap}) fs.writeFileSync(path.join(dir, 'home@720.json'), '{}');
              const child = new EventEmitter();
              child.stdout = new PassThrough();
              child.stderr = new PassThrough();
              process.nextTick(() => child.emit('close', 1, null));
              return child;
            };
            syncBuiltinESMExports();
            process.argv = [process.execPath, ${JSON.stringify(MAP)}, ...process.argv.slice(1)];
            await import(${JSON.stringify(new URL('../bin/styleproof-map.mjs', import.meta.url).href)});
          `;
          const result = spawnSync(
            process.execPath,
            ['--input-type=module', '--eval', bootstrap, '--', '--no-upload', ...(keepHar ? ['--keep-har'] : [])],
            { cwd: root, encoding: 'utf8', env: { ...process.env, STYLEPROOF_KEEP_HAR: '0' } },
          );
          assert.equal(result.status, 1, result.stderr);
          const maps = path.join(root, '.styleproof/maps/current');
          for (const name of ['away@auto-1280x720.har', 'home@720.har']) {
            assert.equal(fs.existsSync(path.join(maps, name)), keepHar, name);
          }
          assert.equal(fs.existsSync(path.join(maps, 'home@720.json')), survivingMap);
          assert.equal(fs.existsSync(path.join(maps, MAP_MANIFEST)), false, 'a failed capture cannot publish');
        } finally {
          rmTmp(root);
        }
      });
    }
  }
});

test('styleproof-map writes no manifest when the capture produced zero surfaces', () => {
  // A manifest over an empty bundle would read as "a bundle that claims to exist
  // yet holds nothing", which the diff refuses as a missing base map (exit 2). A
  // bare dir instead means "no baseline yet" — on a first adoption the base
  // commit predates the spec, and the diff takes the exit-3 review path.
  const root = mkTmp();
  try {
    const spec = path.join(root, 'e2e/styleproof.spec.ts');
    fs.mkdirSync(path.dirname(spec), { recursive: true });
    fs.writeFileSync(spec, '// fake spec');
    const binDir = path.join(root, 'fake-bin');
    fs.mkdirSync(binDir);
    const fakePlaywright = path.join(binDir, 'playwright');
    fs.writeFileSync(fakePlaywright, '#!/bin/sh\nmkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR"\n');
    fs.chmodSync(fakePlaywright, 0o755);
    const r = spawnSync(process.execPath, [MAP], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, PATH: `${binDir}${path.delimiter}${process.env.PATH}` },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /0 surfaces captured — no manifest written/);
    assert.equal(fs.existsSync(path.join(root, '.styleproof/maps/current', MAP_MANIFEST)), false);
  } finally {
    rmTmp(root);
  }
});

test('styleproof-map clears stale surface maps from a reused capture directory', () => {
  const root = mkTmp();
  try {
    const spec = path.join(root, 'e2e/styleproof.spec.ts');
    fs.mkdirSync(path.dirname(spec), { recursive: true });
    fs.writeFileSync(spec, '// fake spec');
    const maps = path.join(root, '.styleproof', 'maps', 'current');
    fs.mkdirSync(maps, { recursive: true });
    fs.writeFileSync(path.join(maps, 'old@900.json'), '{"stale":true}');
    fs.writeFileSync(path.join(maps, 'old@900.png'), 'png');
    fs.writeFileSync(path.join(maps, MAP_MANIFEST), '{"version":1}');
    fs.writeFileSync(path.join(maps, 'notes.txt'), 'keep-me');

    const binDir = path.join(root, 'fake-bin');
    fs.mkdirSync(binDir);
    const fakePlaywright = path.join(binDir, 'playwright');
    fs.writeFileSync(
      fakePlaywright,
      '#!/bin/sh\nmkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR"; printf \'{}\' > "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/new@900.json"\n',
    );
    fs.chmodSync(fakePlaywright, 0o755);

    const r = spawnSync(process.execPath, [MAP], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, PATH: `${binDir}${path.delimiter}${process.env.PATH}` },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.existsSync(path.join(maps, 'old@900.json')), false, 'stale surface map must not survive reuse');
    assert.equal(fs.existsSync(path.join(maps, 'old@900.png')), false, 'stale screenshot must not survive reuse');
    assert.equal(fs.existsSync(path.join(maps, 'new@900.json')), true);
    assert.equal(fs.readFileSync(path.join(maps, 'notes.txt'), 'utf8'), 'keep-me');
    assert.ok(fs.existsSync(path.join(maps, MAP_MANIFEST)));
  } finally {
    rmTmp(root);
  }
});

test('styleproof-map --upload: platform warning suppressed by default (#600)', () => {
  // #600: The platform warning is now suppressed by default to reduce adopter noise.
  // Adopters should not need STYLEPROOF_SUPPRESS_PLATFORM_WARNING=1.
  const root = mkTmp();
  const binDir = mkTmp('styleproof-fakebin-');
  try {
    gitInit(root);
    spawnSync('git', ['checkout', '-qb', 'main'], { cwd: root });
    fs.writeFileSync(path.join(root, '.gitignore'), '.styleproof/\n');
    writeSpec(root);
    addBareOrigin(root);
    const headSha = commitAll(root, 'base');

    const fakePlaywright = path.join(binDir, 'playwright');
    fs.writeFileSync(
      fakePlaywright,
      '#!/bin/sh\nmkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR"; touch "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/home@1280.json"\n',
    );
    fs.chmodSync(fakePlaywright, 0o755);
    const withEnv = (extra = {}) => cliEnv({ PATH: `${binDir}${path.delimiter}${process.env.PATH}`, ...extra });

    const r = spawnSync(process.execPath, [MAP, '--upload', '--sha', headSha], {
      cwd: root,
      encoding: 'utf8',
      env: withEnv(),
    });
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stderr, /ubuntu-latest/, 'warning suppressed by default');
  } finally {
    rmTmp(root);
    rmTmp(binDir);
  }
});

test('styleproof-map --upload: suppressPlatformWarning: false enables warning', () => {
  // #600: Setting suppressPlatformWarning: false in config re-enables the warning.
  const root = mkTmp();
  const binDir = mkTmp('styleproof-fakebin-');
  try {
    gitInit(root);
    spawnSync('git', ['checkout', '-qb', 'main'], { cwd: root });
    fs.writeFileSync(path.join(root, '.gitignore'), '.styleproof/\n');
    writeSpec(root);
    fs.writeFileSync(path.join(root, 'styleproof.config.json'), JSON.stringify({ suppressPlatformWarning: false }));
    addBareOrigin(root);
    const headSha = commitAll(root, 'base');

    const fakePlaywright = path.join(binDir, 'playwright');
    fs.writeFileSync(
      fakePlaywright,
      '#!/bin/sh\nmkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR"; touch "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/home@1280.json"\n',
    );
    fs.chmodSync(fakePlaywright, 0o755);
    const withEnv = (extra = {}) => cliEnv({ PATH: `${binDir}${path.delimiter}${process.env.PATH}`, ...extra });

    const r = spawnSync(process.execPath, [MAP, '--upload', '--sha', headSha], {
      cwd: root,
      encoding: 'utf8',
      env: withEnv(),
    });
    assert.equal(r.status, 0, r.stderr);
    if (process.platform === 'linux') assert.doesNotMatch(r.stderr, /ubuntu-latest/);
    else assert.match(r.stderr, /ubuntu-latest.*captures on linux/s, 'warning enabled via config');
  } finally {
    rmTmp(root);
    rmTmp(binDir);
  }
});

test('styleproof-map --upload: env STYLEPROOF_SUPPRESS_PLATFORM_WARNING=0 enables warning', () => {
  // #600: Env '0' overrides the default suppression.
  const root = mkTmp();
  const binDir = mkTmp('styleproof-fakebin-');
  try {
    gitInit(root);
    spawnSync('git', ['checkout', '-qb', 'main'], { cwd: root });
    fs.writeFileSync(path.join(root, '.gitignore'), '.styleproof/\n');
    writeSpec(root);
    addBareOrigin(root);
    const headSha = commitAll(root, 'base');

    const fakePlaywright = path.join(binDir, 'playwright');
    fs.writeFileSync(
      fakePlaywright,
      '#!/bin/sh\nmkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR"; touch "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/home@1280.json"\n',
    );
    fs.chmodSync(fakePlaywright, 0o755);
    const withEnv = (extra = {}) => cliEnv({ PATH: `${binDir}${path.delimiter}${process.env.PATH}`, ...extra });

    const r = spawnSync(process.execPath, [MAP, '--upload', '--sha', headSha], {
      cwd: root,
      encoding: 'utf8',
      env: withEnv({ STYLEPROOF_SUPPRESS_PLATFORM_WARNING: '0' }),
    });
    assert.equal(r.status, 0, r.stderr);
    if (process.platform === 'linux') assert.doesNotMatch(r.stderr, /ubuntu-latest/);
    else assert.match(r.stderr, /ubuntu-latest.*captures on linux/s, 'env=0 enables warning');
  } finally {
    rmTmp(root);
    rmTmp(binDir);
  }
});

test('styleproof-map --upload: config suppressPlatformWarning takes precedence over env', () => {
  // #600: Explicit config key takes precedence over env var.
  const root = mkTmp();
  const binDir = mkTmp('styleproof-fakebin-');
  try {
    gitInit(root);
    spawnSync('git', ['checkout', '-qb', 'main'], { cwd: root });
    fs.writeFileSync(path.join(root, '.gitignore'), '.styleproof/\n');
    writeSpec(root);
    fs.writeFileSync(path.join(root, 'styleproof.config.json'), JSON.stringify({ suppressPlatformWarning: true }));
    addBareOrigin(root);
    const headSha = commitAll(root, 'base');

    const fakePlaywright = path.join(binDir, 'playwright');
    fs.writeFileSync(
      fakePlaywright,
      '#!/bin/sh\nmkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR"; touch "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/home@1280.json"\n',
    );
    fs.chmodSync(fakePlaywright, 0o755);
    const withEnv = (extra = {}) => cliEnv({ PATH: `${binDir}${path.delimiter}${process.env.PATH}`, ...extra });

    const r = spawnSync(process.execPath, [MAP, '--upload', '--sha', headSha], {
      cwd: root,
      encoding: 'utf8',
      env: withEnv({ STYLEPROOF_SUPPRESS_PLATFORM_WARNING: '0' }),
    });
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stderr, /ubuntu-latest/, 'config true overrides env=0');
  } finally {
    rmTmp(root);
    rmTmp(binDir);
  }
});

test('styleproof-map --upload exit codes: store fault is 5 (retryable), dirty tree is 2 (fix the tree)', () => {
  const root = mkTmp();
  const binDir = mkTmp('styleproof-fakebin-');
  try {
    gitInit(root);
    spawnSync('git', ['checkout', '-qb', 'main'], { cwd: root });
    fs.writeFileSync(path.join(root, '.gitignore'), '.styleproof/\n');
    writeSpec(root);
    const originDir = addBareOrigin(root);
    const headSha = commitAll(root, 'base');
    const fakePlaywright = path.join(binDir, 'playwright');
    fs.writeFileSync(
      fakePlaywright,
      '#!/bin/sh\nmkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR"; touch "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/home@1280.json"\n',
    );
    fs.chmodSync(fakePlaywright, 0o755);
    const env = cliEnv({ PATH: `${binDir}${path.delimiter}${process.env.PATH}` });

    // Store/network fault (origin gone): the retryable class — 5, like the
    // restore side, NEVER the usage code 2 (retry-on-2 would re-run misconfigured jobs).
    fs.rmSync(originDir, { recursive: true, force: true });
    const fault = spawnSync(process.execPath, [MAP, '--upload', '--sha', headSha], {
      cwd: root,
      encoding: 'utf8',
      env,
    });
    assert.equal(fault.status, 5, fault.stderr);
    assert.match(fault.stderr, /upload failed/);

    // Consumer-state precondition (dirty tree): retrying can never succeed — 2.
    fs.appendFileSync(path.join(root, 'e2e/styleproof.spec.ts'), '\n// dirty edit\n');
    const dirty = spawnSync(process.execPath, [MAP, '--upload', '--sha', headSha], {
      cwd: root,
      encoding: 'utf8',
      env,
    });
    assert.equal(dirty.status, 2, dirty.stderr);
    assert.match(dirty.stderr, /dirty/);

    // HEAD is readable even when a corrupt index makes git status fail.
    fs.writeFileSync(path.join(root, '.git/index'), 'corrupt index');
    const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
    assert.equal(head.status, 0, head.stderr);
    assert.equal(head.stdout.trim(), headSha);
    const status = spawnSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' });
    assert.notEqual(status.status, 0, 'the corrupt index must make status fail');
    const unreadable = spawnSync(process.execPath, [MAP, '--upload', '--sha', headSha], {
      cwd: root,
      encoding: 'utf8',
      env,
    });
    assert.equal(unreadable.status, 2, unreadable.stderr);
    assert.match(unreadable.stderr, /dirty/);
    const manifest = JSON.parse(fs.readFileSync(path.join(root, '.styleproof/maps/current', MAP_MANIFEST), 'utf8'));
    assert.equal(manifest.dirty, true);
  } finally {
    rmTmp(root);
    rmTmp(binDir);
  }
});

test('styleproof-map --upload from a package subdirectory: the Next shim and map output stay clean (#961)', () => {
  // `working-directory: web`. `.styleproof/` is not gitignored, so the output-dir allowance is exercised too.
  const root = mkTmp();
  const web = path.join(root, 'web');
  const binDir = mkTmp('styleproof-fakebin-');
  try {
    gitInit(root);
    spawnSync('git', ['checkout', '-qb', 'main'], { cwd: root });
    writeSpec(web);
    fs.writeFileSync(path.join(web, 'next-env.d.ts'), '/// <reference types="next" />\n');
    addBareOrigin(root);
    const headSha = commitAll(root, 'base');
    // The capture's web server (`next build`) rewrites the shim while the map is written.
    const fakePlaywright = path.join(binDir, 'playwright');
    fs.writeFileSync(
      fakePlaywright,
      '#!/bin/sh\nmkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR"; touch "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/home@1280.json"\n' +
        'echo "/// <reference types=\\"next/image-types/global\\" />" >> next-env.d.ts\n',
    );
    fs.chmodSync(fakePlaywright, 0o755);
    const upload = () =>
      spawnSync(process.execPath, [MAP, '--upload', '--sha', headSha], {
        cwd: web,
        encoding: 'utf8',
        env: cliEnv({ PATH: `${binDir}${path.delimiter}${process.env.PATH}` }),
      });

    const clean = upload();
    assert.equal(clean.status, 0, clean.stderr);
    assert.doesNotMatch(clean.stderr, /dirty/);

    // A real source edit from the same subdirectory still refuses the upload.
    fs.rmSync(path.join(web, '.styleproof'), { recursive: true, force: true });
    fs.appendFileSync(path.join(web, 'e2e/styleproof.spec.ts'), '\n// dirty edit\n');
    const dirty = upload();
    assert.equal(dirty.status, 2, dirty.stderr);
    assert.match(dirty.stderr, /dirty/);
  } finally {
    rmTmp(root);
    rmTmp(binDir);
  }
});

test('styleproof-map runs configured variant crawl before Playwright capture', () => {
  const cpus = os.availableParallelism();
  const inherited = { ...process.env };
  delete inherited.STYLEPROOF_WORKERS;
  const root = mkTmp();
  try {
    const spec = path.join(root, 'e2e/styleproof.spec.ts');
    const log = path.join(root, 'order.log');
    fs.mkdirSync(path.dirname(spec), { recursive: true });
    fs.writeFileSync(spec, '// fake spec');
    const binDir = path.join(root, 'fake-bin');
    fs.mkdirSync(binDir);
    const fakeVariants = path.join(binDir, 'styleproof-variants');
    fs.writeFileSync(fakeVariants, '#!/bin/sh\nprintf "crawl:%s\\n" "$*" >> "$STYLEPROOF_TEST_LOG"\n');
    fs.chmodSync(fakeVariants, 0o755);
    const fakePlaywright = path.join(binDir, 'playwright');
    fs.writeFileSync(
      fakePlaywright,
      '#!/bin/sh\nmkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR"; printf "map:%s\\n" "$*" >> "$STYLEPROOF_TEST_LOG"\n',
    );
    fs.chmodSync(fakePlaywright, 0o755);
    const r = spawnSync(
      process.execPath,
      [
        MAP,
        '--crawl-base-url',
        'http://127.0.0.1:3000',
        '--crawl-route',
        '/',
        '--crawl-route',
        'settings=/settings',
        '--crawl-out',
        'styleproof.variants.generated.json',
        '--crawl-strict',
      ],
      {
        cwd: root,
        encoding: 'utf8',
        env: {
          ...inherited,
          PATH: `${binDir}${path.delimiter}${process.env.PATH}`,
          STYLEPROOF_TEST_LOG: log,
        },
      },
    );
    assert.equal(r.status, 0, r.stderr);

    assert.deepEqual(fs.readFileSync(log, 'utf8').trim().split('\n'), [
      'crawl:--base-url http://127.0.0.1:3000 --out styleproof.variants.generated.json --route / --route settings=/settings --strict',
      `map:test --grep /(?:^|\\s)styleproof capture(?:\\s|$)/ --workers=${Math.max(Math.ceil(cpus / 2), cpus - 2)}`,
    ]);
  } finally {
    rmTmp(root);
  }
});

test('styleproof-map exits 2 when the default spec is missing', () => {
  const root = mkTmp();
  try {
    const r = spawnSync(process.execPath, [MAP], { cwd: root, encoding: 'utf8' });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /run styleproof-init/);
    assert.match(r.stderr, /Next: run styleproof-init/);
  } finally {
    rmTmp(root);
  }
});

test('styleproof-variants documents the required running-app input', () => {
  const r = run(VARIANTS, ['--help']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /--base-url <url>/);
  assert.match(r.stdout, /--route <route>/);
  assert.match(r.stdout, /--max-state-actions <n>/);
  assert.match(r.stdout, /--strict/);

  const invalid = run(VARIANTS, ['--base-url', 'http://127.0.0.1:1', '--route', '/', '--max-state-actions', '201']);
  assert.equal(invalid.status, 2);
  assert.match(invalid.stderr, /integer from 0 to 200/);
});

// ---------------------------------------------------------------- styleproof-diff

for (const count of [1, 2]) {
  test(`diff CLI warns once about UA drift on ${count} ${count === 1 ? 'surface' : 'surfaces'} without suppressing findings or changing JSON`, (t) => {
    const root = mkTmp();
    t.after(() => rmTmp(root));
    const A = path.join(root, 'a');
    const B = path.join(root, 'b');

    for (const surface of ['home@1280', 'search@1280'].slice(0, count)) {
      for (const [dir, width, color] of [
        [A, '22px', 'red'],
        [B, '18px', 'blue'],
      ]) {
        writeCapture(
          dir,
          surface,
          makeMap({
            defaults: { select: { width } },
            elements: { input: { tag: 'input', style: { color } } },
          }),
          null,
        );
      }
    }

    const jsonPath = path.join(root, 'diff.json');
    writeManifest(A, 'base-sha', 'same-env-key');
    writeManifest(B, 'head-sha', 'same-env-key');
    const result = run(DIFF, [A, B, '--json', jsonPath]);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    const warnings = result.stderr.split('\n').filter((line) => line.startsWith('warning:'));
    assert.deepEqual(warnings, [
      `warning: stylesheet-free UA defaults changed between base and head on ${count} ${count === 1 ? 'surface' : 'surfaces'} (select.width 22px->18px); findings on those surfaces may be environmental`,
    ]);
    const receipt = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    assert.equal(receipt.counts.style, count);
    assert.equal(Object.hasOwn(receipt, 'hostUaDrift'), false);
    assert.doesNotMatch(run(DIFF, [A, A]).stderr, /stylesheet-free UA defaults/);
  });
}

test('diff CLI caps the stylesheet-free UA defaults warning at three distinct changes across surfaces', (t) => {
  const root = mkTmp();
  t.after(() => rmTmp(root));
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');

  for (const surface of ['home@1280', 'search@1280']) {
    for (const [dir, value] of [
      [A, '22px'],
      [B, '18px'],
    ]) {
      const select = Object.fromEntries(
        ['width', 'height', 'inline-size', 'block-size', 'min-width'].map((prop) => [prop, value]),
      );

      writeCapture(dir, surface, makeMap({ defaults: { select } }), null);
    }
  }

  writeManifest(A, 'base-sha', 'same-env-key');
  writeManifest(B, 'head-sha', 'same-env-key');
  const result = run(DIFF, [A, B]);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const warnings = result.stderr.split('\n').filter((line) => line.startsWith('warning:'));
  assert.deepEqual(warnings, [
    'warning: stylesheet-free UA defaults changed between base and head on 2 surfaces (select.block-size 22px->18px, select.height 22px->18px, select.inline-size 22px->18px (+2 more)); findings on those surfaces may be environmental',
  ]);
});

test('diff CLI exits 0 when captures are identical', () => {
  const { root, A, B } = identicalPair();
  const r = run(DIFF, [A, B]);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /0 reviewable computed-style changes across 1 paired capture\(s\)/);
  assert.match(r.stdout, /content\/structure not evaluated/);
  rmTmp(root);
});

test('diff CLI --pixels fails closed when neither side has a screenshot (nothing compared)', () => {
  // identicalPair writes no PNGs — as a capture with screenshots off would.
  const { root, A, B } = identicalPair();
  const r = run(DIFF, [A, B, '--pixels']);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout, /every screenshot layer compared/);
  assert.match(r.stdout, /home@1280: ✗ no screenshot on either side — nothing compared, surface uncertified/);
  assert.match(r.stdout, /pixel gate: 0 changed region\(s\) in 0 surface\(s\), 1 uncertified layer\(s\)/);
  rmTmp(root);
});

test('diff CLI --pixels passes when identical screenshots were compared', () => {
  const { root, A, B } = identicalPair();
  const png = PNG.sync.write(new PNG({ width: 8, height: 8 }));
  fs.writeFileSync(path.join(A, 'home@1280.png'), png);
  fs.writeFileSync(path.join(B, 'home@1280.png'), png);
  const r = run(DIFF, [A, B, '--pixels']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(
    r.stdout,
    /pixel gate: 0 changed region\(s\) across 1 paired capture\(s\), every screenshot layer compared/,
  );
  rmTmp(root);
});

test('diff CLI exits 1 when captures differ', () => {
  const { root, A, B } = differingPair();
  const r = run(DIFF, [A, B]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /computed-style difference\(s\)/);
  rmTmp(root);
});

test('diff CLI exits 2 on wrong argument count', () => {
  const r = run(DIFF, ['a', 'b', 'c']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage: styleproof-diff/);
});

test('diff CLI exits 2 on an unknown flag', () => {
  const r = run(DIFF, ['a', 'b', '--bogus']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /unknown flag: --bogus/);
  assert.match(r.stderr, /Next: run styleproof-diff --help/);
});

test('diff CLI exits 2 when a capture dir does not exist', () => {
  const r = run(DIFF, ['/no/such/before', '/no/such/after']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /no capture at/);
  assert.match(r.stderr, /Next: pass existing capture directories/);
});

test('diff CLI exits 2 (never 3) when the before dir has a manifest but zero captures', () => {
  // A restore/capture that CLAIMS success (the bundle manifest is there) yet
  // delivered no maps — a corrupt bundle. Without the guard every after surface
  // marks `missing: 'before'` → exit 3 ("only new surfaces") → an approvable
  // all-new report that bakes in a full regression.
  const root = mkTmp();
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');
  fs.mkdirSync(A, { recursive: true });
  writeManifest(A, 'base-sha', 'same-env-key'); // a valid manifest but the bundle holds zero maps
  writeCapture(B, 'home@1280', makeMap({ elements: { body: { tag: 'body' } } }), null);
  writeManifest(B, 'head-sha', 'same-env-key'); // the head side is a real capture with a manifest
  const r = run(DIFF, [A, B]);
  assert.equal(r.status, 2, `expected exit 2, got ${r.status}: ${r.stderr}`);
  assert.notEqual(r.status, 3);
  assert.match(r.stderr, /base map missing: restore it from the map store or recapture both sides/);
  assert.match(r.stderr, /refusing to treat every surface as new/);
  rmTmp(root);
});

test('diff CLI keeps exit 3 for a truly bare before dir — no baseline was ever captured', () => {
  // The first-adoption flow: the recapture fallback checks out a base commit that
  // predates the capture spec, so the base side legitimately yields zero surfaces
  // AND no manifest. That is "no baseline exists yet", not breakage — the head's
  // surfaces show as new for review before baselining.
  const root = mkTmp();
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');
  fs.mkdirSync(A, { recursive: true });
  writeCapture(B, 'home@1280', makeMap({ elements: { body: { tag: 'body' } } }), null);
  writeManifest(B, 'head-sha', 'same-env-key'); // head is a real capture; base is genuinely bare
  const r = run(DIFF, [A, B]);
  assert.equal(r.status, 3, `expected exit 3, got ${r.status}: ${r.stderr}`);
  assert.match(r.stdout, /new surface\(s\) captured with no baseline/);
  rmTmp(root);
});

test('diff CLI exits 2 (never 3) when the after dir has zero captures but the before dir has some', () => {
  // The mirror case: a head capture/restore that produced nothing. Without the
  // guard every base surface marks `missing: 'after'`, the new-surface count
  // (which tallies both directions) exits 3, and a head that rendered nothing
  // becomes an approvable "all new" report — and, once approved, the next base.
  const root = mkTmp();
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');
  writeCapture(A, 'home@1280', makeMap({ elements: { body: { tag: 'body' } } }), null);
  writeManifest(A, 'base-sha', 'same-env-key'); // the base side is a real capture with a manifest
  fs.mkdirSync(B, { recursive: true });
  const r = run(DIFF, [A, B]);
  assert.equal(r.status, 2, `expected exit 2, got ${r.status}: ${r.stderr}`);
  assert.notEqual(r.status, 3);
  assert.match(r.stderr, /head map missing: the head capture produced zero surfaces/);
  assert.match(r.stderr, /refusing to treat every surface as removed\/new/);
  rmTmp(root);
});

test('diff CLI keeps exit 3 when a baseline exists and only specific surfaces are new', () => {
  // Before is NON-empty (home matches) and about is new → genuinely new surface,
  // exit 3 keeps its meaning. This is the case the exit-2 guard must NOT swallow.
  const root = mkTmp();
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');
  const m = makeMap({ elements: { body: { tag: 'body' } } });
  writeCapture(A, 'home@1280', m, null);
  writeCapture(B, 'home@1280', m, null);
  writeCapture(B, 'about@1280', m, null);
  writeManifest(A, 'base-sha', 'same-env-key');
  writeManifest(B, 'head-sha', 'same-env-key');
  const r = run(DIFF, [A, B]);
  assert.equal(r.status, 3, `expected exit 3, got ${r.status}: ${r.stderr}`);
  assert.match(r.stdout, /new surface\(s\) captured with no baseline/);
  rmTmp(root);
});

test('diff CLI --json writes the structured diff to a file', () => {
  const { root, A, B } = differingPair();
  const jsonPath = path.join(root, 'out.json');
  const r = run(DIFF, [A, B, '--json', jsonPath]);
  assert.equal(r.status, 1);
  const parsed = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  assert.equal(parsed.counts.style, 1);
  assert.ok(Array.isArray(parsed.surfaces));
  rmTmp(root);
});

test('diff CLI --json=PATH equals form is accepted', () => {
  const { root, A, B } = differingPair();
  const jsonPath = path.join(root, 'out.json');
  const r = run(DIFF, [A, B, `--json=${jsonPath}`]);
  assert.equal(r.status, 1);
  assert.ok(fs.existsSync(jsonPath));
  rmTmp(root);
});

test('diff CLI exits 2 (not 1) when --json cannot be written', () => {
  // A bad --json path is a usage/setup error, not "reviewable differences". The
  // write throws (ENOENT: no such directory) and must surface as exit 2 — never the
  // exit 1 that CI reads as a real diff.
  const { root, A, B } = differingPair();
  const jsonPath = path.join(root, 'no', 'such', 'dir', 'out.json');
  const r = run(DIFF, [A, B, '--json', jsonPath]);
  assert.equal(r.status, 2, `expected exit 2, got ${r.status}: ${r.stderr}`);
  assert.notEqual(r.status, 1);
  assert.match(r.stderr, /could not write --json/);
  rmTmp(root);
});

test('diff CLI --max truncates the per-surface listing and prints a hint', () => {
  const root = mkTmp();
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');
  // Several differing elements so the listing exceeds --max 1.
  const mk = (c) =>
    makeMap({
      elements: {
        'body > div:nth-child(1)': { tag: 'div', style: { color: c } },
        'body > div:nth-child(2)': { tag: 'div', style: { color: c } },
        'body > div:nth-child(3)': { tag: 'div', style: { color: c } },
      },
    });
  writeCapture(A, 'home@1280', mk('rgb(0, 0, 0)'), null);
  writeCapture(B, 'home@1280', mk('rgb(1, 1, 1)'), null);
  writeManifest(A, 'base-sha', 'same-env-key');
  writeManifest(B, 'head-sha', 'same-env-key');
  const r = run(DIFF, [A, B, '--max', '1']);
  assert.equal(r.status, 1);
  // Three restyled elements make six listing lines (a path and its color row each);
  // --max 1 keeps only the first and says how many were held back.
  assert.match(
    r.stdout,
    /home@1280: 3 elements restyled\n {2}body > div:nth-child\(1\)\n {2}\.\.\. and 5 more lines \(re-run with --max 6\)\n/,
  );
  assert.doesNotMatch(r.stdout, /div:nth-child\(2\)/);
  rmTmp(root);
});

test('diff CLI refuses different canonical compatibility keys even when runtime fields match', () => {
  const { root, A, B } = differingPair();
  writeManifest(A, 'base-sha', 'base-spec-key');
  writeManifest(B, 'head-sha', 'head-spec-key');
  const r = run(DIFF, [A, B]);
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /different capture compatibility contracts/);
  rmTmp(root);
});

// v4: a two-directory diff/report REFUSES a side without a manifest — the
// same-environment guard can't be enforced, so it exits 2 (usage/capture error)
// naming the bare side(s), rather than the legacy "compare anyway" tolerance (#198).
// A both-present pair stays silent and compares normally.
test('diff CLI exits 2 when the before dir is a legacy bundle (maps, no manifest)', () => {
  const { root, A, B } = differingPair({ bare: true });
  writeManifest(B, 'head-sha', 'head-spec-key'); // only the after side has one
  const r = run(DIFF, [A, B]);
  assert.equal(r.status, 2, r.stderr); // v4 refuses — never the exit-1 real-diff path
  assert.match(r.stderr, /before carries no styleproof-manifest\.json/);
  assert.match(r.stderr, /unsupported since v4/);
  rmTmp(root);
});

test('diff CLI exits 2 naming the after dir when only it lacks a manifest', () => {
  const { root, A, B } = differingPair({ bare: true });
  writeManifest(A, 'base-sha', 'base-spec-key'); // only the before side has one
  const r = run(DIFF, [A, B]);
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /after carries no styleproof-manifest\.json/);
  rmTmp(root);
});

test('diff CLI exits 2 naming both sides when neither dir has a manifest', () => {
  const { root, A, B } = identicalPair({ bare: true });
  const r = run(DIFF, [A, B]);
  assert.equal(r.status, 2, r.stderr); // refused even though the maps are identical
  assert.match(r.stderr, /before and after carry no styleproof-manifest\.json/);
  rmTmp(root);
});

test('diff CLI compares normally when both dirs carry a manifest', () => {
  const { root, A, B } = differingPair(); // helper stamps both manifests
  const r = run(DIFF, [A, B]);
  assert.equal(r.status, 1, r.stderr); // real diff → exit 1, not the manifest refusal
  assert.doesNotMatch(r.stderr, /no styleproof-manifest\.json/);
  rmTmp(root);
});

test('diff CLI reads a plain .json capture against a .json.gz capture', () => {
  const root = mkTmp();
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');
  fs.mkdirSync(A, { recursive: true });
  fs.mkdirSync(B, { recursive: true });
  saveStyleMap(
    path.join(A, 'home@1280.json'),
    makeMap({ elements: { 'body > p:nth-child(1)': { tag: 'p', style: { color: 'rgb(0, 0, 0)' } } } }),
  );
  saveStyleMap(
    path.join(B, 'home@1280.json.gz'),
    makeMap({ elements: { 'body > p:nth-child(1)': { tag: 'p', style: { color: 'rgb(9, 9, 9)' } } } }),
  );
  writeManifest(A, 'base-sha', 'same-env-key');
  writeManifest(B, 'head-sha', 'same-env-key');
  const r = run(DIFF, [A, B]);
  assert.equal(r.status, 1);
  rmTmp(root);
});

// ------------------------------------------------- cached styleproof-diff/report

function gitInit(dir) {
  spawnSync('git', ['init', '-q'], { cwd: dir });
  spawnSync('git', ['config', 'user.email', 't@example.test'], { cwd: dir });
  spawnSync('git', ['config', 'user.name', 'Test'], { cwd: dir });
}
function cliEnv(overrides = {}) {
  const env = { ...process.env, ...overrides };
  for (const key of ['GITHUB_BASE_REF', 'GITHUB_SHA', 'GITHUB_HEAD_SHA', 'GITHUB_EVENT_NAME', 'GITHUB_EVENT_PATH']) {
    if (!Object.prototype.hasOwnProperty.call(overrides, key)) delete env[key];
  }
  return env;
}
const runIn = (cwd, script, a, opts = {}) =>
  spawnSync(process.execPath, [script, ...a], {
    cwd,
    encoding: 'utf8',
    env: cliEnv(opts.env),
  });
const mapWith = (color) => makeMap({ elements: { 'body > div:nth-child(1)': { tag: 'div', style: { color } } } });

function writeSpec(repo) {
  fs.mkdirSync(path.join(repo, 'e2e'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'e2e/styleproof.spec.ts'), '// styleproof spec');
}

function commitAll(repo, message) {
  spawnSync('git', ['add', '-A'], { cwd: repo });
  spawnSync('git', ['commit', '-qm', message], { cwd: repo });
  return spawnSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).stdout.trim();
}

function addBareOrigin(repo) {
  const remote = mkTmp('styleproof-remote-');
  spawnSync('git', ['init', '--bare', '-q'], { cwd: remote });
  spawnSync('git', ['remote', 'add', 'origin', remote], { cwd: repo });
  return remote;
}

function writeManifest(dir, sha, compatibilityKey, lockfileProvenance, harnessHash) {
  fs.writeFileSync(
    path.join(dir, MAP_MANIFEST),
    JSON.stringify(
      {
        version: 1,
        packageVersion: 'test',
        sha: fixtureCommitSha(sha),
        dirty: false,
        spec: 'e2e/styleproof.spec.ts',
        specHash: '1'.repeat(64),
        harnessHash,
        ...(lockfileProvenance
          ? { lockfile: lockfileProvenance.lockfile, lockfileHash: lockfileProvenance.lockfileHash }
          : {}),
        platform: process.platform,
        arch: process.arch,
        nodeMajor: process.versions.node.split('.')[0],
        screenshots: true,
        har: false,
        compatibilityKey: fixtureCompatibilityKey(compatibilityKey),
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      null,
      2,
    ),
  );
  // Certifying fixtures need asserted coverage + proven determinism ledgers.
  const expected = [
    ...new Set(
      fs
        .readdirSync(dir)
        .filter((name) => /@\d+\.json(?:\.gz)?$/.test(name))
        .map((name) => name.replace(/@\d+\.json(?:\.gz)?$/, '')),
    ),
  ];
  fs.writeFileSync(
    path.join(dir, 'styleproof-coverage.json'),
    JSON.stringify({ version: 1, expected, exclude: {}, determinism: 'self-checked' }),
  );
}

function seedMapStore(repo, bundles) {
  const remoteUrl = spawnSync('git', ['remote', 'get-url', 'origin'], { cwd: repo, encoding: 'utf8' }).stdout.trim();
  const store = mkTmp('styleproof-map-store-');
  try {
    spawnSync('git', ['init', '-q', '-b', DEFAULT_MAP_STORE_BRANCH], { cwd: store });
    spawnSync('git', ['config', 'user.email', 'styleproof@example.test'], { cwd: store });
    spawnSync('git', ['config', 'user.name', 'StyleProof Test'], { cwd: store });
    fs.writeFileSync(path.join(store, 'README.md'), '# StyleProof maps\n');
    for (const bundle of bundles) {
      const dest = path.join(store, bundle.sha, bundle.compatibilityKey);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.cpSync(bundle.dir, dest, { recursive: true });
    }
    spawnSync('git', ['add', '-A'], { cwd: store });
    spawnSync('git', ['commit', '-qm', 'seed maps'], { cwd: store });
    spawnSync('git', ['remote', 'add', 'origin', remoteUrl], { cwd: store });
    spawnSync('git', ['push', '-q', 'origin', `HEAD:${DEFAULT_MAP_STORE_BRANCH}`], { cwd: store });
  } finally {
    rmTmp(store);
  }
}

function setupCachedComparison({
  headColor = 'rgb(0, 0, 0)',
  baseBranch = 'main',
  changeLockfile = false,
  seedBase = () => {},
  seedHead = () => {},
} = {}) {
  const repo = mkTmp();
  gitInit(repo);
  addBareOrigin(repo);
  spawnSync('git', ['checkout', '-qb', 'main'], { cwd: repo });
  writeSpec(repo);
  if (changeLockfile) fs.writeFileSync(path.join(repo, 'package-lock.json'), '{"fixture":"base"}\n');
  const baseSha = commitAll(repo, 'base');
  if (baseBranch !== 'main') {
    spawnSync('git', ['checkout', '-qb', baseBranch], { cwd: repo });
    fs.writeFileSync(path.join(repo, 'stack.txt'), baseBranch);
    commitAll(repo, baseBranch);
  }
  const baseRefSha = spawnSync('git', ['rev-parse', baseBranch], { cwd: repo, encoding: 'utf8' }).stdout.trim();
  const baseLockfileHash = changeLockfile
    ? createHash('sha256')
        .update(fs.readFileSync(path.join(repo, 'package-lock.json')))
        .digest('hex')
    : undefined;
  const baseCompatibilityKey = expectedCompatibilityKey({ cwd: repo, spec: 'e2e/styleproof.spec.ts' });
  spawnSync('git', ['checkout', '-qb', 'feature'], { cwd: repo });
  fs.writeFileSync(path.join(repo, 'feature.txt'), 'feature');
  if (changeLockfile) fs.writeFileSync(path.join(repo, 'package-lock.json'), '{"fixture":"head"}\n');
  const headSha = commitAll(repo, 'feature');

  const headLockfileHash = changeLockfile
    ? createHash('sha256')
        .update(fs.readFileSync(path.join(repo, 'package-lock.json')))
        .digest('hex')
    : undefined;
  const headCompatibilityKey = expectedCompatibilityKey({ cwd: repo, spec: 'e2e/styleproof.spec.ts' });
  const baseDir = path.join(repo, 'seed-base');
  const headDir = path.join(repo, 'seed-head');
  writeCapture(baseDir, 'home@1280', mapWith('rgb(0, 0, 0)'), null);
  writeCapture(headDir, 'home@1280', mapWith(headColor), null);
  const baseLockfileProvenance = baseLockfileHash
    ? { lockfile: 'package-lock.json', lockfileHash: baseLockfileHash }
    : undefined;
  const headLockfileProvenance = headLockfileHash
    ? { lockfile: 'package-lock.json', lockfileHash: headLockfileHash }
    : undefined;

  writeManifest(baseDir, baseRefSha, baseCompatibilityKey, baseLockfileProvenance, expectedHarnessHash({ cwd: repo }));
  writeManifest(headDir, headSha, headCompatibilityKey, headLockfileProvenance, expectedHarnessHash({ cwd: repo }));
  seedBase(baseDir);
  seedHead(headDir);
  seedMapStore(repo, [
    {
      sha: baseRefSha,
      compatibilityKey: baseCompatibilityKey,
      dir: baseDir,
    },
    { sha: headSha, compatibilityKey: headCompatibilityKey, dir: headDir },
  ]);
  fs.rmSync(baseDir, { recursive: true, force: true });
  fs.rmSync(headDir, { recursive: true, force: true });
  return {
    repo,
    baseSha,
    headSha,
    baseCompatibilityKey,
    headCompatibilityKey,
    baseLockfileHash,
    headLockfileHash,
  };
}

test('diff defaults to cached maps against the inferred main branch', () => {
  const { repo } = setupCachedComparison();
  const r = runIn(repo, DIFF, []);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /0 reviewable computed-style changes across 1 paired capture\(s\)/);
  rmTmp(repo);
});

test('diff elevates a visible element added between cached maps (restored dirs read before cleanup)', () => {
  const board = (child) =>
    makeMap({
      elements: {
        body: { tag: 'body', rect: [0, 0, 400, 300], style: { display: 'block' } },
        'body > button.setup:nth-child(1)': {
          tag: 'button',
          cls: 'setup',
          rect: [10, 10, 120, 32],
          style: { display: 'flex' },
          text: 'Setup',
        },
        ...child,
      },
    });
  const { repo } = setupCachedComparison({
    seedBase: (baseDir) =>
      writeCapture(
        baseDir,
        'home@1280',
        board({
          'body > button.setup:nth-child(1) > span.ok:nth-child(1)': {
            tag: 'span',
            cls: 'ok',
            rect: [100, 16, 12, 12],
            style: { display: 'inline-block' },
          },
        }),
        null,
      ),
    seedHead: (headDir) =>
      writeCapture(
        headDir,
        'home@1280',
        board({
          'body > button.setup:nth-child(1) > i.warn:nth-child(1)': {
            tag: 'i',
            cls: 'warn',
            rect: [100, 16, 12, 12],
            style: { display: 'inline-block' },
          },
        }),
        null,
      ),
  });
  const jsonPath = path.join(repo, 'diff.json');
  const r = runIn(repo, DIFF, ['main', '--json', jsonPath]);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  const json = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  assert.ok((json.elevatedVisibleStructure ?? 0) >= 1, JSON.stringify(json));
  rmTmp(repo);
});

test('cached styleproof-diff <baseRef> exits 1 when head adds a visible element', (t) => {
  const elements = {
    body: { tag: 'body', rect: [0, 0, 400, 300], style: { display: 'block' } },
  };
  const { repo } = setupCachedComparison({
    seedBase: (dir) => writeCapture(dir, 'home@1280', makeMap({ elements }), null),
    seedHead: (dir) =>
      writeCapture(
        dir,
        'home@1280',
        makeMap({
          elements: {
            ...elements,
            'body > button:nth-child(1)': {
              tag: 'button',
              rect: [10, 10, 120, 32],
              ownTextLength: 6,
              style: { display: 'inline-block' },
            },
          },
        }),
        null,
      ),
  });
  t.after(() => rmTmp(repo));
  const jsonPath = path.join(repo, 'diff.json');
  const r = runIn(repo, DIFF, ['main', '--json', jsonPath]);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  const json = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  assert.equal(json.elevatedVisibleStructure, 1, JSON.stringify(json));
});

for (const [label, seedHead, prepare, reason] of [
  [
    'a corrupt head coverage ledger',
    (headDir) => fs.writeFileSync(path.join(headDir, 'styleproof-coverage.json'), '{not json'),
    () => {},
    /corrupt coverage ledger/,
  ],
  [
    'a corrupt inventory acknowledgement ledger',
    (headDir) => {
      const map = mapWith('rgb(0, 0, 0)');
      map.inventory = [{ key: 'route:/pricing', kind: 'link', label: 'Pricing', href: '/pricing' }];
      writeCapture(headDir, 'home@1280', map, null);
    },
    (repo) => fs.writeFileSync(path.join(repo, 'styleproof.inventory.json'), '{not json'),
    /styleproof\.inventory\.json/,
  ],
]) {
  test(`diff removes restored cached-map temp dirs when it exits 2 on ${label}`, () => {
    const { repo } = setupCachedComparison({ seedHead });
    prepare(repo);
    const tmp = path.join(repo, 'private-tmp');
    fs.mkdirSync(tmp);
    const r = runIn(repo, DIFF, ['main'], { env: { TMPDIR: tmp, TMP: tmp, TEMP: tmp } });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, reason);
    assert.deepEqual(
      fs.readdirSync(tmp).filter((name) => name.startsWith('styleproof-cache-')),
      [],
      `restored map-store dirs leaked (exit ${r.status}): ${r.stderr}`,
    );
    rmTmp(repo);
  });
}

test('diff defaults to the GitHub PR base for stacked local branches when gh is available', () => {
  const { repo } = setupCachedComparison({ baseBranch: 'stack-base' });
  const binDir = path.join(repo, 'fake-bin');
  fs.mkdirSync(binDir);
  const fakeGh = path.join(binDir, 'gh');
  fs.writeFileSync(fakeGh, '#!/bin/sh\nprintf "stack-base\\n"\n');
  fs.chmodSync(fakeGh, 0o755);
  const r = runIn(repo, DIFF, [], {
    env: { PATH: `${binDir}${path.delimiter}${process.env.PATH}`, GITHUB_BASE_REF: '' },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /0 reviewable computed-style changes across 1 paired capture\(s\)/);
  rmTmp(repo);
});

test('diff falls back to the default branch when gh pr view stalls, instead of hanging', () => {
  const { repo } = setupCachedComparison();
  const binDir = path.join(repo, 'fake-bin');
  fs.mkdirSync(binDir);
  const fakeGh = path.join(binDir, 'gh');
  fs.writeFileSync(fakeGh, '#!/bin/sh\nexec sleep 30\n');
  fs.chmodSync(fakeGh, 0o755);
  const started = Date.now();
  const r = runIn(repo, DIFF, [], {
    env: {
      PATH: `${binDir}${path.delimiter}${process.env.PATH}`,
      GITHUB_BASE_REF: '',
      STYLEPROOF_GH_TIMEOUT_MS: '500',
    },
  });
  const elapsed = Date.now() - started;
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /0 reviewable computed-style changes across 1 paired capture\(s\)/);
  assert.ok(elapsed < 20_000, `a stalled gh must be bounded, took ${elapsed}ms`);
  rmTmp(repo);
});

test('diff accepts a single base ref and uses cached maps', () => {
  const { repo } = setupCachedComparison({ headColor: 'rgb(255, 0, 0)' });
  const r = runIn(repo, DIFF, ['main']);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stdout, /computed-style difference/);
  rmTmp(repo);
});

// #965: the base key must read the spec inside the base worktree. An absolute --spec used to
// hash the head checkout's file there instead, so every cached compare missed the base bundle.
for (const [label, checkoutPath] of [
  ['an absolute --spec', (repo) => repo],
  [
    'an absolute --spec through a symlinked folder',
    (repo, scratch) => {
      fs.symlinkSync(repo, path.join(scratch, 'checkout'), 'dir');
      return path.join(scratch, 'checkout');
    },
  ],
]) {
  test(`diff with ${label} restores the same cached maps as the relative spec`, () => {
    const { repo } = setupCachedComparison();
    const scratch = mkTmp();
    const spec = path.join(checkoutPath(repo, scratch), 'e2e/styleproof.spec.ts');
    const r = runIn(repo, DIFF, ['main', '--spec', spec]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /0 reviewable computed-style changes across 1 paired capture\(s\)/);
    rmTmp(repo);
    rmTmp(scratch);
  });
}

test('diff rejects an absolute --spec outside the project and names it', () => {
  const { repo } = setupCachedComparison();
  const outside = mkTmp();
  writeSpec(outside);
  const spec = path.join(outside, 'e2e/styleproof.spec.ts');
  const r = runIn(repo, DIFF, ['main', '--spec', spec]);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.ok(r.stderr.includes(`--spec ${spec} is outside the project`), r.stderr);
  rmTmp(repo);
  rmTmp(outside);
});

test('cached diff preserves a retargeted spec directory symlink for every checkout spelling', () => {
  const repo = mkTmp();
  const scratch = mkTmp();
  let remote;
  try {
    gitInit(repo);
    remote = addBareOrigin(repo);
    spawnSync('git', ['checkout', '-qb', 'main'], { cwd: repo });
    for (const suite of ['suite-a', 'suite-b']) {
      fs.mkdirSync(path.join(repo, suite));
      fs.writeFileSync(path.join(repo, suite, 'styleproof.spec.ts'), '// styleproof spec');
    }
    fs.symlinkSync('suite-a', path.join(repo, 'e2e'), 'dir');
    const spec = 'e2e/styleproof.spec.ts';
    const baseKey = expectedCompatibilityKey({ cwd: repo, spec });
    const targetSpec = 'suite-b/styleproof.spec.ts';
    const targetKey = expectedCompatibilityKey({ cwd: repo, spec: targetSpec });
    const baseSha = commitAll(repo, 'base');
    spawnSync('git', ['checkout', '-qb', 'feature'], { cwd: repo });
    fs.unlinkSync(path.join(repo, 'e2e'));
    fs.symlinkSync('suite-b', path.join(repo, 'e2e'), 'dir');
    const headSha = commitAll(repo, 'retarget spec directory');
    const headKey = expectedCompatibilityKey({ cwd: repo, spec });
    const bundles = [
      [baseSha, baseKey, 'rgb(0, 0, 0)'],
      [headSha, headKey, 'rgb(255, 0, 0)'],
      // Both physical-path bundles exist and are identical: selecting them hides the change.
      [baseSha, targetKey, 'rgb(0, 0, 0)'],
      [headSha, targetKey, 'rgb(0, 0, 0)'],
    ].map(([sha, compatibilityKey, color], index) => {
      const dir = path.join(scratch, `bundle-${index}`);
      writeCapture(
        dir,
        'home@1280',
        { ...mapWith(color), metadata: { productState: { id: 'home', revision: 'fixture-v1' } } },
        null,
      );
      writeManifest(dir, sha, compatibilityKey, undefined, expectedHarnessHash({ cwd: repo, spec }));
      return { sha, compatibilityKey, dir };
    });
    seedMapStore(repo, bundles);
    const alias = path.join(scratch, 'checkout');
    fs.symlinkSync(repo, alias, 'dir');
    for (const specArg of [targetSpec, spec, path.join(repo, spec), path.join(alias, spec)]) {
      const jsonPath = path.join(scratch, 'diff.json');
      const r = runIn(repo, DIFF, [
        'main',
        '--spec',
        specArg,
        '--expected-before-sha',
        baseSha,
        '--expected-after-sha',
        headSha,
        '--require-state-identity',
        '--json',
        jsonPath,
      ]);
      const expectedChanges = specArg === targetSpec ? 0 : 1;
      assert.equal(r.status, expectedChanges, `${specArg}: ${r.stdout}${r.stderr}`);
      const receipt = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
      assert.equal(receipt.reviewableCounts.style, expectedChanges, specArg);
      assert.equal(receipt.certifiesFully, expectedChanges === 0, specArg);
    }
  } finally {
    rmTmp(repo);
    rmTmp(scratch);
    if (remote) rmTmp(remote);
  }
});

test('diff compares an application dependency migration and reports both lockfile hashes as provenance', () => {
  const { repo, baseCompatibilityKey, headCompatibilityKey, baseLockfileHash, headLockfileHash } =
    setupCachedComparison({ changeLockfile: true });
  assert.equal(baseCompatibilityKey, headCompatibilityKey, 'application dependency bytes are not a sensor contract');
  const jsonPath = path.join(repo, 'dependency-migration-diff.json');
  const r = runIn(repo, DIFF, ['main', '--json', jsonPath]);
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const receipt = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  assert.equal(receipt.sourceBinding.compatibility, 'matched');
  assert.deepEqual(receipt.sourceBinding.applicationDependencyProvenance, {
    status: 'changed',
    before: { lockfile: 'package-lock.json', lockfileHash: baseLockfileHash },
    after: { lockfile: 'package-lock.json', lockfileHash: headLockfileHash },
  });
  rmTmp(repo);
});

test('styleproof-map --restore exits 4 (cache miss) when no bundle exists for the SHA', () => {
  // A genuine miss must be exit 4 so CI recaptures on the cold path — never confused
  // with an infra fault (exit 5) that should fail the job loudly.
  const { repo } = setupCachedComparison();
  const r = runIn(repo, MAP, [
    '--restore',
    '--sha',
    'f'.repeat(40),
    '--dir',
    'head',
    '--base-dir',
    path.join(repo, 'out'),
  ]);
  assert.equal(r.status, 4, `expected exit 4, got ${r.status}: ${r.stderr}`);
  assert.match(r.stderr, /cache miss/);
  rmTmp(repo);
});

test('styleproof-map --restore exits 4 when the map store branch does not exist', () => {
  const repo = mkTmp();
  gitInit(repo);
  addBareOrigin(repo);
  spawnSync('git', ['checkout', '-qb', 'main'], { cwd: repo });
  writeSpec(repo);
  commitAll(repo, 'base');
  const r = runIn(repo, MAP, [
    '--restore',
    '--sha',
    'a'.repeat(40),
    '--dir',
    'head',
    '--base-dir',
    path.join(repo, 'out'),
  ]);
  assert.equal(r.status, 4, `expected exit 4, got ${r.status}: ${r.stderr}`);
  rmTmp(repo);
});

// #1065: a restore clears its target, so the target must be a folder that holds only maps.
const restoreInto = (repo, sha, dirArgs) =>
  runIn(repo, MAP, ['--restore', '--sha', sha, ...dirArgs], {
    env: { BASE_URL: undefined, STYLEPROOF_MAP_STORE_RESTORE_ATTEMPTS: '1' },
  });
const seedCheckoutJson = (repo) =>
  ['package.json', 'tsconfig.json'].map((name) => {
    const file = path.join(repo, name);
    fs.writeFileSync(file, `{"fixture":"${name}"}\n`);
    return [file, fs.readFileSync(file)];
  });
const assertCheckoutJsonKept = (checkoutJson, label) => {
  for (const [file, bytes] of checkoutJson)
    assert.deepEqual(fs.readFileSync(file), bytes, `${label} must keep ${path.basename(file)}`);
};

test('styleproof-map --restore refuses a --dir that holds the checkout, --base-dir or Git metadata and deletes nothing (#1065)', () => {
  const { repo, headSha } = setupCachedComparison();
  const scratch = mkTmp('styleproof-map-alias-');
  try {
    fs.writeFileSync(path.join(repo, 'NOTES.txt'), 'uncommitted work\n');
    // Top-level JSON the scoped clear would read as maps if the guard let the checkout through.
    const checkoutJson = seedCheckoutJson(repo);
    const otherLabel = path.join(repo, '.styleproof', 'maps', 'other', 'home@1280.json.gz');
    fs.mkdirSync(path.dirname(otherLabel), { recursive: true });
    fs.writeFileSync(otherLabel, 'another label\n');
    const headFile = path.join(repo, '.git', 'HEAD');
    const headBytes = fs.readFileSync(headFile);
    const alias = path.join(scratch, 'checkout');
    fs.symlinkSync(repo, alias, 'dir');
    fs.mkdirSync(path.join(scratch, 'child'));
    fs.symlinkSync(path.join(scratch, 'child'), path.join(repo, 'link'), 'dir');
    const scratchJson = seedCheckoutJson(scratch);
    for (const [dirArgs, held] of [
      [['--dir', repo], /is or contains the working directory/],
      [['--dir', alias], /is or contains the working directory/],
      [['--dir', `${repo}${path.sep}link${path.sep}..`], /is or contains the working directory/],
      [['--base-dir', '.', '--dir', '.'], /is or contains the working directory/],
      [['--dir', '.'], /is or contains --base-dir/],
      [['--base-dir', '.git', '--dir', 'maps'], /is within or contains a Git directory/],
      [['--dir', path.join(alias, '.git', 'missing')], /is within or contains a Git directory/],
    ]) {
      const label = dirArgs.join(' ');
      const r = restoreInto(repo, headSha, dirArgs);
      assert.ok(fs.existsSync(path.join(repo, 'e2e', 'styleproof.spec.ts')), `${label} must keep the checkout`);
      assert.ok(fs.existsSync(path.join(repo, 'NOTES.txt')), `${label} must keep the uncommitted file`);
      assert.ok(fs.existsSync(headFile), `${label} must keep .git`);
      assert.deepEqual(fs.readFileSync(headFile), headBytes, `${label} must keep .git/HEAD`);
      assert.ok(fs.existsSync(otherLabel), `${label} must keep every other label's maps`);
      assertCheckoutJsonKept(checkoutJson, label);
      assert.equal(r.status, 2, `${label}: ${r.stderr}`);
      assert.match(r.stderr, held, label);
    }
    assertCheckoutJsonKept(scratchJson, 'link/.. must keep the external folder');
  } finally {
    rmTmp(repo);
    rmTmp(scratch);
  }
});

// A case-insensitive filesystem (macOS, Windows) opens `<tmp>/CHECKOUT` as `<tmp>/checkout`.
const caseInsensitiveFs = (() => {
  const probe = mkTmp('styleproof-case-probe-');
  try {
    const lower = path.join(probe, 'checkout');
    fs.mkdirSync(lower);
    return fs.existsSync(path.join(probe, 'CHECKOUT'));
  } finally {
    rmTmp(probe);
  }
})();

test(
  'styleproof-map --restore refuses a differently cased spelling of the checkout and deletes nothing (#1065)',
  { skip: !caseInsensitiveFs && 'filesystem is case-sensitive' },
  () => {
    const { repo, headSha } = setupCachedComparison();
    try {
      const upper = path.join(path.dirname(repo), path.basename(repo).toUpperCase());
      assert.notEqual(upper, repo, 'the checkout name must have a different upper-case spelling');
      fs.writeFileSync(path.join(repo, 'NOTES.txt'), 'uncommitted work\n');
      const checkoutJson = seedCheckoutJson(repo);
      const headFile = path.join(repo, '.git', 'HEAD');
      const headBytes = fs.readFileSync(headFile);
      for (const [dirArgs, held] of [
        [['--dir', upper], /is or contains the working directory/],
        [['--dir', path.join(upper, '.GIT', 'missing')], /is within or contains a Git directory/],
      ]) {
        const label = dirArgs.join(' ');
        const r = restoreInto(repo, headSha, dirArgs);
        assert.equal(fs.readFileSync(path.join(repo, 'NOTES.txt'), 'utf8'), 'uncommitted work\n', label);
        assert.deepEqual(fs.readFileSync(headFile), headBytes, `${label} must keep .git/HEAD`);
        assertCheckoutJsonKept(checkoutJson, label);
        assert.equal(r.status, 2, `${label}: ${r.stderr}`);
        assert.match(r.stderr, held, label);
      }
    } finally {
      rmTmp(repo);
    }
  },
);

test('styleproof-map --restore gives a reused folder the same contents as a clean one (#1065)', () => {
  // `row` has a map but no screenshot, so the pixel gate must report its screenshot missing.
  const { repo, headSha } = setupCachedComparison({
    seedHead: (dir) => writeCapture(dir, 'row', mapWith('rgb(0, 0, 0)'), null),
  });
  try {
    const maps = path.join(repo, '.styleproof', 'maps');
    const reused = path.join(maps, 'head');
    fs.mkdirSync(reused, { recursive: true });
    for (const stale of ['row.png', 'row.hover.png', 'home@1280.png'])
      fs.writeFileSync(path.join(reused, stale), 'an earlier screenshot\n');
    const snapshot = (dir) =>
      fs
        .readdirSync(dir)
        .sort()
        .map((name) => [name, fs.readFileSync(path.join(dir, name)).toString('base64')]);
    for (const dir of ['fresh', 'head']) {
      const r = restoreInto(repo, headSha, ['--dir', dir]);
      assert.equal(r.status, 0, `${dir}: ${r.stderr}`);
    }
    assert.deepEqual(snapshot(reused), snapshot(path.join(maps, 'fresh')));
    assert.equal(fs.existsSync(path.join(reused, 'row.png')), false, 'a stale screenshot must not outlive the restore');
    assert.equal(fs.existsSync(path.join(reused, 'row.hover.png')), false);
  } finally {
    rmTmp(repo);
  }
});

test('styleproof-map --restore into a label folder replaces stale maps and keeps files it did not write (#1065)', () => {
  const { repo, headSha } = setupCachedComparison();
  try {
    const label = path.join(repo, '.styleproof', 'maps', 'head');
    fs.mkdirSync(label, { recursive: true });
    // Both plain and compressed map names must be replaced during restore.
    const staleFiles = [
      'home@1280.json.gz',
      'gone@1280.json.gz',
      'gone@1280.png',
      'gone@1280.har',
      'row@800.json',
      'legacy@800.json.gz',
      // The pixel gate would read these as row's screenshots, whatever the bundle holds.
      'row.png',
      'row.hover.png',
      'other.PNG',
      'other.hover.PNG',
      'other@800.JSON',
    ];
    for (const stale of staleFiles) fs.writeFileSync(path.join(label, stale), 'an earlier run\n');
    fs.writeFileSync(path.join(label, 'NOTES.txt'), 'kept\n');
    fs.writeFileSync(path.join(label, 'notes.json'), '{"name":"x"}');
    const r = restoreInto(repo, headSha, ['--dir', 'head']);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(fs.readdirSync(label).sort(), [
      'NOTES.txt',
      'home@1280.json.gz',
      'notes.json',
      'styleproof-coverage.json',
      MAP_MANIFEST,
    ]);
    assert.deepEqual(
      fs.readdirSync(label).filter(isMapFile),
      ['home@1280.json.gz'],
      "only the restored bundle's maps are left for the diff to read",
    );
    assert.notEqual(fs.readFileSync(path.join(label, 'home@1280.json.gz'), 'utf8'), 'an earlier run\n');
    assert.equal(fs.readFileSync(path.join(label, 'NOTES.txt'), 'utf8'), 'kept\n');
    assert.equal(fs.readFileSync(path.join(label, 'notes.json'), 'utf8'), '{"name":"x"}');
  } finally {
    rmTmp(repo);
  }
});

test(
  'styleproof-map --restore through a symlinked --dir writes into its target and keeps unowned files (#1065)',
  { skip: process.platform === 'win32' },
  () => {
    const { repo, headSha } = setupCachedComparison();
    const scratch = mkTmp('styleproof-restore-link-');
    try {
      const label = path.join(repo, '.styleproof', 'maps', 'head');
      const target = path.join(scratch, 'real-head');
      fs.mkdirSync(path.dirname(label), { recursive: true });
      fs.mkdirSync(target);
      fs.symlinkSync(target, label, 'dir');
      fs.writeFileSync(path.join(target, 'gone@1280.json.gz'), 'an earlier run\n');
      fs.writeFileSync(path.join(target, 'NOTES.txt'), 'kept\n');

      const r = restoreInto(repo, headSha, ['--dir', 'head']);

      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual(fs.readdirSync(target).sort(), [
        'NOTES.txt',
        'home@1280.json.gz',
        'styleproof-coverage.json',
        MAP_MANIFEST,
      ]);
      assert.equal(fs.readFileSync(path.join(target, 'NOTES.txt'), 'utf8'), 'kept\n');
      assert.equal(fs.lstatSync(label).isSymbolicLink(), true);
    } finally {
      rmTmp(repo);
      rmTmp(scratch);
    }
  },
);

test('styleproof-map --restore of a bundle with an invalid manifest leaves the folder as it was (#1065)', () => {
  const { repo, headSha } = setupCachedComparison({
    seedHead: (dir) => fs.writeFileSync(path.join(dir, MAP_MANIFEST), '{"version":1}\n'),
  });
  try {
    const label = path.join(repo, '.styleproof', 'maps', 'head');
    fs.mkdirSync(label, { recursive: true });
    fs.writeFileSync(path.join(label, 'home@1280.json.gz'), 'the previous restore\n');
    fs.writeFileSync(path.join(label, MAP_MANIFEST), 'the previous manifest\n');
    const snapshot = () =>
      fs
        .readdirSync(label)
        .sort()
        .map((name) => [name, fs.readFileSync(path.join(label, name), 'utf8')]);
    const before = snapshot();
    const r = restoreInto(repo, headSha, ['--dir', 'head']);
    assert.equal(r.status, 5, r.stderr);
    assert.match(r.stderr, /invalid styleproof-manifest\.json/);
    assert.deepEqual(snapshot(), before, 'a bundle that fails validation must not clear the folder');
  } finally {
    rmTmp(repo);
  }
});

// #959: the upload keys the bundle by the job's BASE_URL, so the restore lookup must too.
for (const baseUrl of ['http://127.0.0.1:3000', '', undefined]) {
  test(`styleproof-map --restore finds the bundle --upload published with BASE_URL=${JSON.stringify(baseUrl)} (#959)`, () => {
    const root = mkTmp();
    const binDir = mkTmp('styleproof-fakebin-');
    try {
      gitInit(root);
      spawnSync('git', ['checkout', '-qb', 'main'], { cwd: root });
      fs.writeFileSync(path.join(root, '.gitignore'), '.styleproof/\n');
      writeSpec(root);
      addBareOrigin(root);
      const headSha = commitAll(root, 'base');
      const fakePlaywright = path.join(binDir, 'playwright');
      fs.writeFileSync(
        fakePlaywright,
        '#!/bin/sh\nmkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR"; touch "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/home@1280.json"\n',
      );
      fs.chmodSync(fakePlaywright, 0o755);
      const env = cliEnv({
        PATH: `${binDir}${path.delimiter}${process.env.PATH}`,
        BASE_URL: baseUrl,
        STYLEPROOF_MAP_STORE_RESTORE_ATTEMPTS: '1',
      });
      const restore = (extra = {}) =>
        spawnSync(
          process.execPath,
          [MAP, '--restore', '--sha', headSha, '--dir', 'base', '--base-dir', path.join(root, '.styleproof', 'out')],
          { cwd: root, encoding: 'utf8', env: { ...env, ...extra } },
        );

      const upload = spawnSync(process.execPath, [MAP, '--upload', '--sha', headSha], {
        cwd: root,
        encoding: 'utf8',
        env,
      });
      assert.equal(upload.status, 0, upload.stderr);
      const sameEnv = restore();
      assert.equal(sameEnv.status, 0, sameEnv.stderr);
      assert.match(sameEnv.stderr, /base_hit=exact/);

      for (const otherBaseUrl of ['http://127.0.0.1:4000', '', undefined]) {
        if (otherBaseUrl === baseUrl) continue;
        const otherEnv = restore({ BASE_URL: otherBaseUrl });
        assert.equal(otherEnv.status, 4, `BASE_URL=${JSON.stringify(otherBaseUrl)}: ${otherEnv.stderr}`);
        assert.match(otherEnv.stderr, /cold_reason=compat_mismatch/);
      }
    } finally {
      rmTmp(root);
      rmTmp(binDir);
    }
  });
}

/** A local origin whose upload-pack stalls, so every networked map-store git call hangs. */
function stallingOriginRepo(config) {
  const repo = mkTmp();
  gitInit(repo);
  addBareOrigin(repo);
  spawnSync('git', ['config', 'remote.origin.uploadpack', 'sleep 5; git-upload-pack'], { cwd: repo });
  spawnSync('git', ['checkout', '-qb', 'main'], { cwd: repo });
  writeSpec(repo);
  fs.writeFileSync(path.join(repo, 'styleproof.config.json'), JSON.stringify(config));
  commitAll(repo, 'base');
  return repo;
}

const restoreFromStallingOrigin = (repo, env) =>
  runIn(repo, MAP, ['--restore', '--sha', 'a'.repeat(40), '--dir', 'head', '--base-dir', path.join(repo, 'out')], {
    env: { STYLEPROOF_MAP_STORE_RESTORE_ATTEMPTS: '1', ...env },
  });

test('styleproof-map --restore bounds map-store git by mapStore.gitTimeoutMs', () => {
  const repo = stallingOriginRepo({ mapStore: { gitTimeoutMs: 500 } });
  const r = restoreFromStallingOrigin(repo, { STYLEPROOF_MAP_STORE_GIT_TIMEOUT_MS: '' });
  assert.equal(r.status, 5, `expected the stalled lookup to time out (exit 5), got ${r.status}: ${r.stderr}`);
  assert.match(r.stderr, /ETIMEDOUT/);
  rmTmp(repo);
});

test('a sub-millisecond mapStore.gitTimeoutMs still bounds map-store git', () => {
  const repo = stallingOriginRepo({ mapStore: { gitTimeoutMs: 0.5 } });
  const r = restoreFromStallingOrigin(repo, { STYLEPROOF_MAP_STORE_GIT_TIMEOUT_MS: '' });
  assert.equal(r.status, 5, `expected a bounded lookup (exit 5), got ${r.status}: ${r.stderr}`);
  assert.match(r.stderr, /ETIMEDOUT/);
  rmTmp(repo);
});

test('styleproof-diff cached compare bounds map-store git by mapStore.gitTimeoutMs', () => {
  const repo = stallingOriginRepo({ mapStore: { gitTimeoutMs: 500 } });
  const r = runIn(repo, DIFF, ['main'], {
    env: { STYLEPROOF_MAP_STORE_RESTORE_ATTEMPTS: '1', STYLEPROOF_MAP_STORE_GIT_TIMEOUT_MS: '' },
  });
  assert.equal(r.status, 2, `expected cached maps unavailable (exit 2), got ${r.status}: ${r.stderr}`);
  assert.match(r.stdout + r.stderr, /ETIMEDOUT/);
  rmTmp(repo);
});

test('STYLEPROOF_MAP_STORE_GIT_TIMEOUT_MS overrides mapStore.gitTimeoutMs', () => {
  const repo = stallingOriginRepo({ mapStore: { gitTimeoutMs: 60_000 } });
  const r = restoreFromStallingOrigin(repo, { STYLEPROOF_MAP_STORE_GIT_TIMEOUT_MS: '500' });
  assert.equal(r.status, 5, `expected the env timeout to win (exit 5), got ${r.status}: ${r.stderr}`);
  assert.match(r.stderr, /ETIMEDOUT/);
  rmTmp(repo);
});

test('diff default flow explains how to recover when cached maps are missing', () => {
  const repo = mkTmp();
  gitInit(repo);
  addBareOrigin(repo);
  spawnSync('git', ['checkout', '-qb', 'main'], { cwd: repo });
  writeSpec(repo);
  fs.writeFileSync(path.join(repo, 'readme'), 'x');
  spawnSync('git', ['add', '-A'], { cwd: repo });
  spawnSync('git', ['commit', '-qm', 'base'], { cwd: repo });
  spawnSync('git', ['checkout', '-qb', 'feature'], { cwd: repo });
  fs.writeFileSync(path.join(repo, 'feature'), 'x');
  spawnSync('git', ['add', '-A'], { cwd: repo });
  spawnSync('git', ['commit', '-qm', 'feature'], { cwd: repo });
  // Work in progress the user has not committed: it belongs to head, never to the base capture.
  fs.writeFileSync(path.join(repo, 'readme'), 'uncommitted');
  const r = runIn(repo, DIFF, ['main']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /cached maps are not available/);
  assert.match(r.stderr, /nothing was compared/);
  // This repo HAS an origin remote and still has no base map, so the hint must not send the
  // user to "a repo with the origin remote". Switching branches would carry the uncommitted
  // edit into the base capture and hide it, so the base comes from a separate clean checkout.
  assert.doesNotMatch(r.stderr, /a repo with the 'origin' remote/);
  assert.doesNotMatch(r.stderr, /git (switch|checkout)\b/);
  assert.match(r.stderr, /npx styleproof capture --dir head/);
  assert.match(r.stderr, /npx styleproof capture --base-dir \.\.\/maps --dir base/);
  assert.match(r.stderr, /npx styleproof-diff \.styleproof\/maps\/base \.styleproof\/maps\/head/);
  const worktreeAdd = r.stderr.split('\n').find((line) => line.trim().startsWith('git worktree add'));
  assert.ok(worktreeAdd, r.stderr);
  const [, ...args] = worktreeAdd.trim().split(/\s+/);
  const added = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
  assert.equal(added.status, 0, added.stderr);
  assert.equal(fs.readFileSync(path.join(repo, '.styleproof/base-checkout/readme'), 'utf8'), 'x', 'base is the commit');
  assert.equal(fs.readFileSync(path.join(repo, 'readme'), 'utf8'), 'uncommitted', 'the working tree is untouched');
  rmTmp(repo);
});

// Fail-loud contract for the no-args inferred path in a repo with NO git remote at
// all (a fresh local clone, no `origin`): the cached-map restore can't run, so
// nothing is compared — and that MUST surface as exit 2, never a soft exit 0 that a
// newcomer reads as "certified clean". The message names both working alternatives:
// run in CI where the base is restorable, or the two-directory form.
for (const [label, script, cmd] of [
  ['diff', DIFF, 'styleproof-diff'],
  ['report', REPORT, 'styleproof-report'],
]) {
  test(`${label} no-args exits 2 (never 0) in a repo with no git remote — nothing compared`, () => {
    const repo = mkTmp();
    gitInit(repo);
    spawnSync('git', ['checkout', '-qb', 'main'], { cwd: repo });
    writeSpec(repo);
    fs.writeFileSync(path.join(repo, 'readme'), 'base');
    spawnSync('git', ['add', '-A'], { cwd: repo });
    spawnSync('git', ['commit', '-qm', 'base'], { cwd: repo });
    fs.writeFileSync(path.join(repo, 'feature'), 'head');
    spawnSync('git', ['add', '-A'], { cwd: repo });
    spawnSync('git', ['commit', '-qm', 'head'], { cwd: repo });
    const r = runIn(repo, script, []);
    assert.equal(r.status, 2, `expected exit 2, got ${r.status}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /cached maps are not available/);
    assert.match(r.stderr, /nothing was compared/);
    assert.match(r.stderr, new RegExp(`${cmd} <beforeDir> <afterDir>`));
    // The base the run inferred is printed, not a placeholder.
    assert.match(r.stderr, /git worktree add --detach \.styleproof\/base-checkout main\n/);
    rmTmp(repo);
  });
}

test('report defaults to cached maps against the inferred main branch', () => {
  const { repo } = setupCachedComparison({ headColor: 'rgb(255, 0, 0)' });
  const r = runIn(repo, REPORT, []);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stdout, /changed surface\(s\)/);
  assert.ok(fs.existsSync(path.join(repo, 'styleproof-report', 'report.json')));
  rmTmp(repo);
});

test('report accepts a single base ref and uses cached maps', () => {
  const { repo } = setupCachedComparison({ headColor: 'rgb(255, 0, 0)' });
  const out = path.join(repo, 'out');
  const r = runIn(repo, REPORT, ['main', '--out', out]);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stdout, /changed surface\(s\)/);
  assert.ok(fs.existsSync(path.join(out, 'report.md')));
  rmTmp(repo);
});

// -------------------------------------------------------------- styleproof-report

test('report CLI rejects an invalid layout without writing a report', (t) => {
  const { root, A, B } = identicalPair();
  t.after(() => rmTmp(root));
  const out = path.join(root, 'out');
  const result = run(REPORT, [A, B, '--out', out, '--layout', 'legcay']);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /--layout.*visual-first.*legacy/);
  assert.equal(fs.existsSync(path.join(out, 'report.json')), false);
});

test('report CLI blocks an unverified empty report even when nothing changed', () => {
  const { root, A, B } = identicalPair();
  const out = path.join(root, 'out');
  // No --expected-*-sha, so the source binding is `unverified`: a diagnostic, not
  // a certification. #475 states that fail-closed rule directly in the CLI instead
  // of inheriting it from the deleted release-confidence layer.
  const r = run(REPORT, [A, B, '--out', out]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /UNVERIFIED DIAGNOSTIC: no reviewable computed-style changes/);
  assert.match(r.stdout, /content\/structure not evaluated/);
  assert.ok(fs.existsSync(path.join(out, 'report.md')));
  // #475: the release-confidence line is gone from the report entirely.
  const md = fs.readFileSync(path.join(out, 'report.md'), 'utf8');
  assert.doesNotMatch(md, /Release confidence/);
  assert.doesNotMatch(r.stderr, /projection|release confidence/i);
  rmTmp(root);
});

// #964: report.html is the rendered sibling of report.md, so an unbound run's
// UNVERIFIED relabel or banner must reach it too, never the green ✓ line.
function readReportPair(out) {
  return {
    md: fs.readFileSync(path.join(out, 'report.md'), 'utf8'),
    html: fs.readFileSync(path.join(out, 'report.html'), 'utf8'),
  };
}

function assertHtmlRendersMd({ md, html }) {
  assert.equal(html, renderReportHtml(md.replace(/\n$/, '')), 'report.html renders the final report.md');
}

test('report CLI labels an unverified empty report UNVERIFIED in report.html, not with the ✓ line', () => {
  const { root, A, B } = identicalPair();
  const out = path.join(root, 'out');
  const r = run(REPORT, [A, B, '--out', out]);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  const pair = readReportPair(out);
  assert.match(pair.md, /⚠ UNVERIFIED DIAGNOSTIC: No reviewable computed-style changes/);
  assert.match(pair.html, /⚠ UNVERIFIED DIAGNOSTIC: No reviewable computed-style changes/);
  assert.doesNotMatch(pair.html, /✓ No reviewable computed-style changes/);
  assertHtmlRendersMd(pair);
  rmTmp(root);
});

test('report CLI carries the UNVERIFIED banner into report.html when the report has no ✓ line', () => {
  const { root, A, B } = differingPair();
  const out = path.join(root, 'out');
  const r = run(REPORT, [A, B, '--out', out]);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  const pair = readReportPair(out);
  assert.match(pair.md, /^> ⚠ UNVERIFIED DIAGNOSTIC: source binding was not verified\./);
  assert.match(pair.html, /UNVERIFIED DIAGNOSTIC: source binding was not verified\./);
  assertHtmlRendersMd(pair);
  rmTmp(root);
});

test('source-bound report CLI keeps the ✓ no-change line in both report.md and report.html', () => {
  const { root, A, B } = identicalPair();
  const out = path.join(root, 'out');
  const shas = [
    '--expected-before-sha',
    fixtureCommitSha('base-sha'),
    '--expected-after-sha',
    fixtureCommitSha('head-sha'),
  ];
  const r = run(REPORT, [A, B, '--out', out, ...shas]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const pair = readReportPair(out);
  for (const text of [pair.md, pair.html]) {
    assert.match(text, /✓ No reviewable computed-style changes/);
    assert.doesNotMatch(text, /UNVERIFIED/);
  }
  assertHtmlRendersMd(pair);
  rmTmp(root);
});

test('report CLI exits 1 and writes a report when surfaces changed', () => {
  const { root, A, B } = differingPair();
  const out = path.join(root, 'out');
  const r = run(REPORT, [A, B, '--out', out]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /changed surface\(s\)/);
  assert.ok(fs.existsSync(path.join(out, 'report.json')));
  rmTmp(root);
});

test('report CLI blocks uncertified structural-only path churn when content comparison is off', () => {
  const { root, A, B } = correspondenceCollapsedPair();
  const out = path.join(root, 'out');
  const r = run(REPORT, [A, B, '--out', out]);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stdout, /UNVERIFIED DIAGNOSTIC: no reviewable computed-style changes/i);
  assert.doesNotMatch(r.stdout, /✓ no reviewable computed-style changes/);
  assert.match(r.stdout, /content\/structure not evaluated/);
  const json = JSON.parse(fs.readFileSync(path.join(out, 'report.json'), 'utf8'));
  assert.deepEqual(json.rawCounts, { dom: 0, style: 0, state: 0 });
  assert.deepEqual(json.reportConsistency, { ok: true, reason: 'aligned' });
  rmTmp(root);
});

test('report CLI keeps swapped content-shift restyles aligned with certification', () => {
  const root = mkTmp();
  try {
    const A = path.join(root, 'a');
    const B = path.join(root, 'b');
    const action = {
      tag: 'button',
      cls: 'action',
      rect: [10, 10, 80, 24],
      ownTextLength: 3,
      style: { color: 'rgb(0, 0, 0)' },
    };
    const label = {
      tag: 'span',
      cls: 'label',
      rect: [10, 50, 80, 24],
      ownTextLength: 4,
      style: { color: 'rgb(255, 255, 255)' },
    };
    // The two elements swap places, but colors and boxes stay fixed at each position.
    // Presentation now shares the certifier's nth-child-shift restyles.
    for (const [dir, first, second, sha] of [
      [A, action, label, 'base-sha'],
      [
        B,
        { ...label, rect: action.rect, style: action.style },
        { ...action, rect: label.rect, style: label.style },
        'head-sha',
      ],
    ]) {
      writeCapture(
        dir,
        'home@400',
        {
          ...makeMap({
            elements: { [`body > ${first.tag}:nth-child(1)`]: first, [`body > ${second.tag}:nth-child(2)`]: second },
          }),
          metadata: { productState: { id: 'reordered-buttons', revision: 'fixture-v1' } },
        },
        null,
      );
      writeManifest(dir, sha, 'same-env-key');
    }
    const out = path.join(root, 'out');
    const r = run(REPORT, [A, B, '--out', out, '--include-content']);
    const json = JSON.parse(fs.readFileSync(path.join(out, 'report.json'), 'utf8'));
    assert.equal(r.status, 1, r.stderr);
    assert.deepEqual(json.reviewableCounts, { dom: 0, style: 2, state: 0 });
    assert.deepEqual(json.reportConsistency, { ok: true, reason: 'aligned' });
    assert.doesNotMatch(r.stdout, /report consistency failure/);
    assert.doesNotMatch(r.stdout, /0 reviewable element addition\(s\)\/removal\(s\)/);
  } finally {
    rmTmp(root);
  }
});

test('report CLI exits 2 on a manifest-less pair (v4 refuses)', () => {
  const { root, A, B } = differingPair({ bare: true });
  const out = path.join(root, 'out');
  const r = run(REPORT, [A, B, '--out', out]);
  assert.equal(r.status, 2, r.stderr); // refused, not the exit-1 report-generated path
  assert.match(r.stderr, /before and after carry no styleproof-manifest\.json/);
  assert.match(r.stderr, /unsupported since v4/);
  rmTmp(root);
});

test('report CLI compares normally when both dirs carry a manifest', () => {
  const { root, A, B } = differingPair(); // helper stamps both manifests
  const out = path.join(root, 'out');
  const r = run(REPORT, [A, B, '--out', out]);
  assert.equal(r.status, 1, r.stderr); // real diff → report generated, not refused
  assert.doesNotMatch(r.stderr, /no styleproof-manifest\.json/);
  rmTmp(root);
});

test('capture CLI prints help when -h/--help follows the URL', () => {
  const CAPTURE = path.join(here, '..', 'bin', 'styleproof-capture.mjs');
  const UNIFIED = path.join(here, '..', 'bin', 'styleproof.mjs');
  for (const args of [
    ['http://127.0.0.1:1', '--help'],
    ['http://127.0.0.1:1', '--widths', '1280', '-h'],
  ]) {
    // Direct binary and the unified `styleproof crawl` alias behave the same.
    for (const r of [run(CAPTURE, args), run(UNIFIED, ['crawl', ...args])]) {
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /-h, --help/);
    }
  }
});

test('report CLI help states current crop defaults', () => {
  const r = run(REPORT, ['--help']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /--pad <px>[\s\S]*default: 12/);
  assert.match(r.stdout, /--max-crops <n>[\s\S]*default: 8/);
  assert.match(r.stdout, /--max-crop-files <n>[^\n]*default: 60/);
  assert.match(r.stdout, /--max-crop-bytes <bytes>[^\n]*default: 900000/);
  assert.doesNotMatch(r.stdout, /default: 24/);
  assert.doesNotMatch(r.stdout, /default: 6\)/);
});

test('report CLI crop budgets require non-negative safe integers', (t) => {
  const { root, A, B } = differingPair();
  t.after(() => rmTmp(root));

  for (const flag of ['--max-crop-files', '--max-crop-bytes']) {
    for (const value of ['-1', '1.5', '9007199254740992']) {
      const r = run(REPORT, [A, B, flag, value]);
      assert.equal(r.status, 2, r.stderr);
      assert.match(r.stderr, new RegExp(`${flag} must be a non-negative safe integer`));
    }
  }
});

test('report CLI exits 2 on wrong argument count', () => {
  const r = run(REPORT, ['a', 'b', 'c']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage: styleproof-report/);
});

test('report CLI exits 2 on an unknown flag', () => {
  const r = run(REPORT, ['a', 'b', '--nope']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /unknown flag: --nope/);
  assert.match(r.stderr, /Next: run styleproof-report --help/);
});

test('committed-map compatibility flags are not supported in the v3 CLI', () => {
  const diff = run(DIFF, ['--base-ref', 'main']);
  assert.equal(diff.status, 2);
  assert.match(diff.stderr, /unknown flag: --base-ref/);

  const report = run(REPORT, ['--maps-dir', 'stylemaps/current']);
  assert.equal(report.status, 2);
  assert.match(report.stderr, /unknown flag: --maps-dir/);
});

// ------------------------------------------------------- error & validation paths

test('diff CLI exits 2 with a naming message on a corrupt .gz', () => {
  const root = mkTmp();
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');
  fs.mkdirSync(A, { recursive: true });
  fs.mkdirSync(B, { recursive: true });
  fs.writeFileSync(path.join(A, 'home@1280.json.gz'), Buffer.from('this is not gzip'));
  fs.writeFileSync(path.join(B, 'home@1280.json.gz'), Buffer.from('this is not gzip'));
  writeManifest(A, 'base-sha', 'same-env-key');
  writeManifest(B, 'head-sha', 'same-env-key');
  const r = run(DIFF, [A, B]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /corrupt or truncated/);
  rmTmp(root);
});

test('diff CLI exits 2 on a non-numeric --max', () => {
  const { root, A, B } = identicalPair();
  const r = run(DIFF, [A, B, '--max', 'abc']);
  assert.equal(r.status, 2);
  rmTmp(root);
});

test('report CLI exits 2 on a non-numeric --pad', () => {
  const { root, A, B } = differingPair();
  const out = path.join(root, 'out');
  const r = run(REPORT, [A, B, '--out', out, '--pad', 'xyz']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--pad must be a number/);
  rmTmp(root);
});

test('init scaffolds a dedicated StyleProof Playwright config that serves a PRODUCTION build', () => {
  const dir = makeInitProject();
  try {
    const r = spawnSync(process.execPath, [INIT], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const config = fs.readFileSync(path.join(dir, 'playwright.styleproof.config.ts'), 'utf8');
    // The config starts the server itself, so a consumer can't forget to — or point it at a dev server.
    assert.match(config, /webServer:/, 'scaffolds a webServer');
    // The exact command builds + serves a production build (not a dev server) — the
    // comment elsewhere mentions `next dev` as the thing to avoid, so assert the command.
    assert.match(config, /command: "npm run build && npm run start"/, 'the webServer serves a production build');
    // And it says WHY, so the choice is understood, not cargo-culted.
    assert.match(config, /PRODUCTION build/i);
    assert.match(config, /JIT-compile|timing-variable/i, 'explains why a dev server flakes');
    // Surfaces capture in parallel by default — independent, uniquely-keyed tests.
    assert.match(config, /fullyParallel: true/, 'scaffolds parallel surface capture');
    assert.match(config, /testDir: "\.\/e2e"/, 'scopes Playwright discovery to the StyleProof spec directory');
    assert.match(config, /testMatch: "styleproof\.spec\.ts"/, 'scopes Playwright discovery to the StyleProof spec');
    assert.match(config, /env: \{ PORT: "3000" \}/, 'passes the configured port to production servers');
  } finally {
    rmTmp(dir);
  }
});

test('init scaffolds a MINIMAL spec — StyleProof owns the settle, so go() is not boilerplate', () => {
  const dir = makeInitProject();
  try {
    const r = spawnSync(process.execPath, [INIT], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const spec = fs.readFileSync(path.join(dir, 'e2e', 'styleproof.spec.ts'), 'utf8');
    // go() must NOT hand-roll waits StyleProof already does — `networkidle` never
    // fires under an SSE stream, and the network-aware settle waits for data/fonts.
    assert.doesNotMatch(spec, /waitUntil: 'networkidle'/, 'go() must not wait on networkidle');
    assert.doesNotMatch(spec, /document\.fonts\.ready/, 'settle must not re-wait fonts (StyleProof does)');
    assert.doesNotMatch(spec, /animation: none/, 'settle must not re-freeze animations (StyleProof does)');
    // What it DOES keep is the one thing StyleProof can't know about: scroll-reveal.
    assert.match(spec, /window\.scrollTo/, 'settle triggers IntersectionObserver scroll-reveal');
    // And it points at the minimal one-liner for apps with no reveal-on-scroll content.
    assert.match(spec, /go: \(page\) => page\.goto\('\/'\)/, 'documents the minimal go() escape hatch');
  } finally {
    rmTmp(dir);
  }
});

test('init scaffolds auto breakpoints — no hardcoded widths, by design', () => {
  const dir = makeInitProject();
  try {
    const r = spawnSync(process.execPath, [INIT], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const spec = fs.readFileSync(path.join(dir, 'e2e', 'styleproof.spec.ts'), 'utf8');
    // The scaffold omits widths so a fresh project gets zero-config breakpoint
    // detection by default — the surface sweeps the app's real @media bands.
    assert.doesNotMatch(spec, /widths: \[/, 'no hardcoded widths — detection is the default');
    assert.match(spec, /detects your @media breakpoints/, 'explains that widths are auto-detected');
  } finally {
    rmTmp(dir);
  }
});

test('init scaffolds the out-of-the-box gate: cache-first maps + report workflow + CI base publisher', () => {
  const dir = makeInitProject();
  try {
    // Legacy architecture is opt-in since #480: split + branch + review-gate.
    const r = spawnSync(
      process.execPath,
      [INIT, '--workflow', 'split', '--storage', 'branch', '--mode', 'review-gate'],
      { cwd: dir, encoding: 'utf8' },
    );
    assert.equal(r.status, 0, r.stderr);

    assert.equal(fs.existsSync(path.join(dir, '.githooks')), false, 'StyleProof installs no git hook');
    assert.match(fs.readFileSync(path.join(dir, '.gitignore'), 'utf8'), /\.styleproof\//);

    const ci = fs.readFileSync(path.join(dir, '.github', 'workflows', 'styleproof.yml'), 'utf8');
    // Harness selection is packaged, not generated shell: the CLI treats the
    // spec and dedicated Playwright config as independent requirements.
    assert.match(
      ci,
      /styleproof-ci\.mjs --base "\$BASE_SHA" --head "\$HEAD_SHA" --spec-ref-if-missing "\$HEAD_SHA"/,
      'first adoption delegates head-harness selection to styleproof-ci',
    );
    assert.match(
      ci,
      /node node_modules\/styleproof\/bin\/styleproof-ci\.mjs --base "\$BASE_SHA" --head "\$HEAD_SHA"/,
      'CI delegates restore/capture to the packaged styleproof-ci',
    );
    assert.match(ci, /PATH="\$PWD\/node_modules\/\.bin:\$PATH" node node_modules\/styleproof\/bin\/styleproof-ci\.mjs/);
    const prJobs = ci.slice(0, ci.indexOf('\n  publish-base:'));
    assert.doesNotMatch(prJobs, /styleproof-map\.mjs/, 'no inlined restore/capture invocations remain');
    assert.doesNotMatch(ci, /Capture maps in CI on cache miss/, 'the fallback lives inside styleproof-ci now');
    assert.doesNotMatch(
      ci,
      /"styleproof@\$STYLEPROOF_VERSION"/,
      'the exact-release pin lives inside styleproof-ci now',
    );
    assert.doesNotMatch(ci, /BenSheridanEdwards\/StyleProof@v10/, 'capture workflow never holds the report action');
    assert.doesNotMatch(ci, /require-approval: true/, 'approval gate lives on the trusted report workflow');
    const report = fs.readFileSync(path.join(dir, '.github/workflows/styleproof-report.yml'), 'utf8');
    assert.match(report, /BenSheridanEdwards\/StyleProof@v10/, 'report workflow uses the current report action');
    assert.match(report, /require-approval: true/, 'report workflow enables the approval report gate');
    assert.match(report, /base-capture-failed:/, 'report workflow forwards the durable base-capture-failed sidecar');
    assert.doesNotMatch(ci, /git add stylemaps/);
    assert.doesNotMatch(ci, /core\.hooksPath/);

    assert.match(r.stdout, /Merge this scaffold PR first/, 'guidance states default-branch report activation');
    assert.match(r.stdout, /publish-base publishes each commit pushed to 'main'/, 'CI keeps the map store warm');
  } finally {
    rmTmp(dir);
  }
});

test('init in a git repo does not mutate core.hooksPath', () => {
  const dir = makeInitProject();
  try {
    spawnSync('git', ['init', '-q'], { cwd: dir });
    spawnSync('git', ['config', 'core.hooksPath', '.husky'], { cwd: dir });
    const r = spawnSync(process.execPath, [INIT], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stdout, /activated the pre-push hook/);
    const hp = spawnSync('git', ['config', '--local', '--get', 'core.hooksPath'], {
      cwd: dir,
      encoding: 'utf8',
    }).stdout.trim();
    assert.equal(hp, '.husky', 'leaves the existing hooksPath untouched');
  } finally {
    rmTmp(dir);
  }
});

// ─── grouped human output + shared-chrome tier (#188, #193) ───────────────────

// A .cta restyle (background + padding) across N home widths; the padding change
// drags derived transform/perspective-origin, width/height, and cascaded ancestor
// heights — the noise the report already folds and the CLI now folds too.
function ctaRestyleMap(after, width) {
  const cta = {
    tag: 'button',
    cls: 'cta',
    rect: [100, 200, 120, 44],
    style: {
      'background-color': after ? 'rgb(37, 99, 235)' : 'rgb(59, 130, 246)',
      'padding-top': after ? '14px' : '10px',
      'padding-right': after ? '20px' : '16px',
      'padding-bottom': after ? '14px' : '10px',
      'padding-left': after ? '20px' : '16px',
      // derived longhands that follow the padding change:
      width: after ? '160px' : '152px',
      height: after ? '52px' : '44px',
      'transform-origin': after ? '80px 26px' : '76px 22px',
      'perspective-origin': after ? '80px 26px' : '76px 22px',
    },
  };
  const box = (h) => ({ tag: 'div', cls: '', rect: [0, 0, width, 900], style: { height: h } });
  return makeMap({
    elements: {
      html: box(after ? '1240px' : '1232px'),
      'html > body': box(after ? '1240px' : '1232px'),
      'html > body > main': box(after ? '1180px' : '1172px'),
      'html > body > main > button:nth-child(1)': cta,
    },
  });
}

test('diff CLI groups a one-view restyle to one finding with a derived-longhand fold (#188)', () => {
  const root = mkTmp();
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');
  try {
    // The .cta restyle lives on `home` at four widths; `pricing` is unchanged.
    for (const w of [1280, 1080, 768, 390]) {
      writeCapture(A, `home@${w}`, ctaRestyleMap(false, w), null);
      writeCapture(B, `home@${w}`, ctaRestyleMap(true, w), null);
      const pricing = makeMap({ elements: { html: { tag: 'html', style: { height: '900px' } } } });
      writeCapture(A, `pricing@${w}`, pricing, null);
      writeCapture(B, `pricing@${w}`, pricing, null);
    }
    writeManifest(A, 'base-sha', 'same-env-key');
    writeManifest(B, 'head-sha', 'same-env-key');
    const r = run(DIFF, [A, B]);
    assert.equal(r.status, 1, r.stderr);
    // One grouped finding, not one per surface. The header carries the per-surface
    // count and the derived-longhand fold; only the meaningful props are shown.
    const groupHeaders = r.stdout.match(/1 element restyled/g) ?? [];
    assert.equal(groupHeaders.length, 1, `expected one grouped finding, got:\n${r.stdout}`);
    assert.match(r.stdout, /\(\+7 derived longhands\)/, 'folds the derived longhands behind a count');
    assert.match(r.stdout, /\+3 more surfaces: home @ 1280, 1080, 768, 390/, 'keeps per-surface counts');
    assert.match(r.stdout, /padding: 10px 16px → 14px 20px/, 'shows the padding shorthand');
    assert.match(r.stdout, /background-color: rgb\(59, 130, 246\) → rgb\(37, 99, 235\)/);
    // The derived noise is suppressed from the visible detail.
    assert.doesNotMatch(r.stdout, /transform-origin|perspective-origin/);
    assert.doesNotMatch(r.stdout, /^\s+height:/m);
    // pricing was identical → not in the grouped output at all.
    assert.doesNotMatch(r.stdout, /pricing/);
  } finally {
    rmTmp(root);
  }
});

test('diff CLI --json stays the raw, complete machine contract regardless of human grouping (#188)', () => {
  const root = mkTmp();
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');
  const jsonPath = path.join(root, 'out.json');
  try {
    for (const w of [1280, 390]) {
      writeCapture(A, `home@${w}`, ctaRestyleMap(false, w), null);
      writeCapture(B, `home@${w}`, ctaRestyleMap(true, w), null);
    }
    writeManifest(A, 'base-sha', 'same-env-key');
    writeManifest(B, 'head-sha', 'same-env-key');
    const r = run(DIFF, [A, B, '--json', jsonPath]);
    assert.equal(r.status, 1, r.stderr);
    const j = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    // The JSON keeps EVERY surface and EVERY raw longhand (transform-origin, the
    // cascaded heights) — the grouping/fold is presentation-only, never here.
    assert.equal(j.surfaces.length, 2, 'both surfaces present in JSON');
    for (const sd of j.surfaces) {
      const props = sd.findings.flatMap((f) => f.props ?? []).map((p) => p.prop);
      assert.ok(props.includes('transform-origin'), 'raw derived longhands stay in JSON');
      assert.ok(props.includes('padding-top'), 'raw longhands, not the shorthand, in JSON');
    }
    // counts are the raw per-property totals, unchanged by grouping.
    assert.ok(j.counts.style > 0);
  } finally {
    rmTmp(root);
  }
});

test('diff CLI promotes a frame-wide change to a chrome callout, leaves a one-view change alone (#193)', () => {
  const root = mkTmp();
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');
  try {
    // A persistent nav item is recoloured on EVERY view (the shared frame). One view
    // (`home`) also has a real content restyle nothing else shares.
    const nav = (color) => ({
      'html > body > nav': { tag: 'nav', cls: 'rail', style: { display: 'flex' } },
      'html > body > nav > a:nth-child(1)': { tag: 'a', cls: 'link', style: { color } },
    });
    const views = ['home', 'settings', 'reports'];
    for (const v of views) {
      const before = makeMap({ elements: nav('rgb(0, 0, 0)') });
      const after = makeMap({ elements: nav('rgb(0, 0, 255)') });
      writeCapture(A, `${v}@1280`, before, null);
      writeCapture(B, `${v}@1280`, after, null);
    }
    // home ALSO restyles its own content element (present only on home).
    const homeBefore = makeMap({
      elements: {
        ...nav('rgb(0, 0, 0)'),
        'html > body > main > h1': { tag: 'h1', cls: 'title', style: { color: 'rgb(0, 0, 0)' } },
      },
    });
    const homeAfter = makeMap({
      elements: {
        ...nav('rgb(0, 0, 255)'),
        'html > body > main > h1': { tag: 'h1', cls: 'title', style: { color: 'rgb(255, 0, 0)' } },
      },
    });
    writeCapture(A, 'home@1280', homeBefore, null);
    writeCapture(B, 'home@1280', homeAfter, null);
    writeManifest(A, 'base-sha', 'same-env-key');
    writeManifest(B, 'head-sha', 'same-env-key');

    const r = run(DIFF, [A, B]);
    assert.equal(r.status, 1, r.stderr);
    // The nav recolour is chrome (every base that hosts the nav changed it), and
    // the pure-nav surfaces group under the callout. That group spans settings and
    // reports only (home renders in place), so the banner says so (#752).
    assert.match(r.stdout, /🧱 Global chrome change\(s\) — across 2 of 3 captured surface base\(s\)/, r.stdout);
    assert.match(
      r.stdout,
      /1 change\(s\): the affected element changed on every surface base that renders it \(inside a nav, header or footer\)/,
      r.stdout,
    );
    // home entangled the nav change with its OWN h1 restyle, so it renders in place
    // (never hidden under the chrome banner) — the view-specific change stays visible.
    assert.match(r.stdout, /home@1280: 2 elements restyled/, 'the view-specific change stays visible');
    assert.match(r.stdout, /color: rgb\(0, 0, 0\) → rgb\(255, 0, 0\)/, 'home h1 restyle shown');
  } finally {
    rmTmp(root);
  }
});

test('diff CLI keeps a one-base, two-width change out of the global chrome tier (#752)', () => {
  const root = mkTmp();
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');
  try {
    // A tab strip rendered by two bases; each restyles it differently, so no single
    // change spans more than one base (settings-profile's is two widths of one base).
    const tabs = (color) => ({
      'html > body > div.tab-strip': {
        tag: 'div',
        cls: 'tab-strip',
        rect: [0, 0, 700, 40],
        style: { display: 'flex' },
      },
      'html > body > div.tab-strip > button:nth-child(1)': {
        tag: 'button',
        cls: 'tab',
        rect: [10, 4, 120, 32],
        style: { color },
      },
    });
    for (const w of [1024, 768]) {
      writeCapture(A, `settings-profile@${w}`, makeMap({ elements: tabs('rgb(0, 0, 0)') }), null);
      writeCapture(B, `settings-profile@${w}`, makeMap({ elements: tabs('rgb(255, 0, 0)') }), null);
    }
    writeCapture(A, 'settings-billing@1280', makeMap({ elements: tabs('rgb(0, 0, 0)') }), null);
    writeCapture(B, 'settings-billing@1280', makeMap({ elements: tabs('rgb(0, 0, 255)') }), null);
    const page = makeMap({ elements: { 'html > body > main': { tag: 'main', style: { display: 'block' } } } });
    for (const v of ['home', 'reports']) {
      writeCapture(A, `${v}@1280`, page, null);
      writeCapture(B, `${v}@1280`, page, null);
    }
    writeManifest(A, 'base-sha', 'same-env-key');
    writeManifest(B, 'head-sha', 'same-env-key');

    const r = run(DIFF, [A, B]);
    assert.equal(r.status, 1, r.stderr);
    assert.doesNotMatch(r.stdout, /Global chrome/, 'a change seen on one surface base is not chrome');
    assert.match(r.stdout, /settings-profile @ 1024, 768/, 'the two-width change still prints in place');
  } finally {
    rmTmp(root);
  }
});

test('diff CLI does NOT promote a change that hit only SOME surfaces (#193)', () => {
  const root = mkTmp();
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');
  try {
    // A nav present on all three views, but the change lands on only two of them —
    // so it is a partial change, never "chrome".
    const nav = (color) => ({
      'html > body > nav': { tag: 'nav', cls: 'rail', style: { display: 'flex' } },
      'html > body > nav > a:nth-child(1)': { tag: 'a', cls: 'link', style: { color } },
    });
    writeCapture(A, 'home@1280', makeMap({ elements: nav('rgb(0, 0, 0)') }), null);
    writeCapture(B, 'home@1280', makeMap({ elements: nav('rgb(255, 0, 0)') }), null);
    writeCapture(A, 'settings@1280', makeMap({ elements: nav('rgb(0, 0, 0)') }), null);
    writeCapture(B, 'settings@1280', makeMap({ elements: nav('rgb(255, 0, 0)') }), null);
    // reports has the nav too, unchanged.
    writeCapture(A, 'reports@1280', makeMap({ elements: nav('rgb(0, 0, 0)') }), null);
    writeCapture(B, 'reports@1280', makeMap({ elements: nav('rgb(0, 0, 0)') }), null);

    writeManifest(A, 'base-sha', 'same-env-key');
    writeManifest(B, 'head-sha', 'same-env-key');
    const r = run(DIFF, [A, B]);
    assert.equal(r.status, 1, r.stderr);
    assert.doesNotMatch(r.stdout, /Global chrome/, 'a change on only some hosting surfaces is not chrome');
  } finally {
    rmTmp(root);
  }
});

// A surface present only in the BEFORE set is a REMOVED surface — a deleted route
// or a dropped width. That is a change to review (exit 1), never part of the exit-3
// "only new surfaces" onboarding path, which the approve-all box waves through
// under a "new surfaces" banner.
test('diff CLI exits 1 and says REMOVED when a surface exists only in the before set', () => {
  const root = mkTmp();
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');
  const m = makeMap({ elements: { body: { tag: 'body' } } });
  writeCapture(A, 'home@1280', m, null);
  writeCapture(A, 'checkout@1280', m, null);
  writeCapture(B, 'home@1280', m, null);
  writeManifest(A, 'base-sha', 'same-env-key');
  writeManifest(B, 'head-sha', 'same-env-key');
  const r = run(DIFF, [A, B]);
  assert.equal(r.status, 1, `expected exit 1, got ${r.status}: ${r.stderr}${r.stdout}`);
  assert.match(r.stdout, /REMOVED surface/);
  assert.match(r.stdout, /checkout/);
  rmTmp(root);
});

// A ledger that EXISTS but cannot be parsed is tampering or truncation; reading it
// as "no registry" would silently disarm coverage, determinism, AND residue at once.
test('diff CLI exits 2 on a corrupt coverage ledger', () => {
  const root = mkTmp();
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');
  const m = makeMap({ elements: { body: { tag: 'body' } } });
  writeCapture(A, 'home@1280', m, null);
  writeCapture(B, 'home@1280', m, null);
  writeManifest(A, 'base-sha', 'same-env-key');
  writeManifest(B, 'head-sha', 'same-env-key');
  fs.writeFileSync(path.join(B, 'styleproof-coverage.json'), '{corrupt');
  const r = run(DIFF, [A, B]);
  assert.equal(r.status, 2, `expected exit 2, got ${r.status}: ${r.stderr}${r.stdout}`);
  assert.match(r.stderr, /corrupt coverage ledger/);
  rmTmp(root);
});

// Volatile subtrees are excluded from every layer of the comparison, so their count
// must be VISIBLE at the gate — a head-side auto-volatile region can hide a real
// change, and silence would read as "everything compared".
test('diff CLI surfaces the excluded-volatile count in output and --json', () => {
  const root = mkTmp();
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');
  writeCapture(
    A,
    'home@1280',
    makeMap({
      elements: { body: { tag: 'body' }, 'body > div:nth-child(1)': { tag: 'div', style: { color: 'rgb(0, 0, 0)' } } },
    }),
    null,
  );
  const headMap = makeMap({ elements: { body: { tag: 'body' } } });
  headMap.volatile = ['body > div:nth-child(1)'];
  writeCapture(B, 'home@1280', headMap, null);
  writeManifest(A, 'base-sha', 'same-env-key');
  writeManifest(B, 'head-sha', 'same-env-key');
  const jsonOut = path.join(root, 'out.json');
  const r = run(DIFF, [A, B, '--json', jsonOut]);
  assert.match(r.stdout, /volatile subtree\(s\) excluded/);
  assert.match(r.stdout, /NOT certified/);
  const j = JSON.parse(fs.readFileSync(jsonOut, 'utf8'));
  assert.equal(j.volatileExcluded, 1);
  rmTmp(root);
});

// Maintainer decision: NEW volatility blocks. A PR that adds an interval toggling a
// class on a container makes that subtree volatile only on the head; the union skip
// used to hide the change and a source-bound run exited 0 with certifiesFully: true.
function headVolatilityPair({ baseVolatile, headVolatile = true }) {
  const root = mkTmp();
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');
  const card = 'body > div:nth-child(1)';
  const baseMap = makeMap({
    elements: { body: { tag: 'body' }, [card]: { tag: 'div', cls: 'card', style: { color: 'rgb(0, 0, 0)' } } },
  });
  if (baseVolatile) {
    delete baseMap.elements[card];
    baseMap.volatile = [card];
  }
  // A settled head carries the card, restyled: the base never compared it, so nothing checks it.
  const headMap = makeMap({
    elements: { body: { tag: 'body' }, [card]: { tag: 'div', cls: 'card', style: { color: 'rgb(255, 0, 0)' } } },
  });
  if (headVolatile) {
    delete headMap.elements[card];
    headMap.volatile = [card];
  }
  writeCapture(A, 'home@1280', baseMap, null);
  writeCapture(B, 'home@1280', headMap, null);
  writeManifest(A, 'a'.repeat(40), 'same-env-key');
  writeManifest(B, 'b'.repeat(40), 'same-env-key');
  return { root, A, B, card };
}

function runBoundDiff(A, B, jsonOut) {
  return run(DIFF, [
    A,
    B,
    '--json',
    jsonOut,
    '--expected-before-sha',
    'a'.repeat(40),
    '--expected-after-sha',
    'b'.repeat(40),
  ]);
}

test('source-bound diff CLI blocks a subtree that became volatile only on the head', () => {
  const { root, A, B, card } = headVolatilityPair({ baseVolatile: false });
  const jsonOut = path.join(root, 'out.json');
  const r = runBoundDiff(A, B, jsonOut);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /1 subtree\(s\) newly volatile on head/);
  assert.ok(r.stdout.includes(`home@1280: ${card}`), r.stdout);
  const receipt = JSON.parse(fs.readFileSync(jsonOut, 'utf8'));
  assert.equal(receipt.certifiesFully, false);
  assert.deepEqual(receipt.volatility.headOnly, [{ surface: 'home@1280', path: card }]);
  assert.equal(
    classifyStyleProofVerdict(receipt, { gateInventoryRemovals: true, baseCaptureFailed: false, changed: true }).state,
    'CERTIFICATION_FAILED',
  );
  rmTmp(root);
});

test('source-bound diff CLI keeps certifying when the same subtree is volatile on both sides', () => {
  const { root, A, B } = headVolatilityPair({ baseVolatile: true });
  const jsonOut = path.join(root, 'out.json');
  const r = runBoundDiff(A, B, jsonOut);
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /volatile subtree\(s\) excluded/);
  const receipt = JSON.parse(fs.readFileSync(jsonOut, 'utf8'));
  assert.equal(receipt.certifiesFully, true);
  assert.deepEqual(receipt.volatility.headOnly, []);
  assert.deepEqual(receipt.volatility.baseOnly, []);
  rmTmp(root);
});

// A live region that resized the page made html and body volatile on BOTH sides. Every
// element was excluded, nothing was compared, and a bound run still certified.
test('source-bound diff CLI fails closed when html and body are volatile on both sides', () => {
  const root = mkTmp();
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');
  // What such a capture writes: the document roots listed as volatile, everything under them deleted.
  const side = { ...makeMap({ elements: {} }), volatile: ['html', 'body', 'body > ul:nth-child(3)'] };
  writeCapture(A, 'home@1280', side, null);
  writeCapture(B, 'home@1280', side, null);
  writeManifest(A, 'a'.repeat(40), 'same-env-key');
  writeManifest(B, 'b'.repeat(40), 'same-env-key');
  const jsonOut = path.join(root, 'out.json');
  const r = runBoundDiff(A, B, jsonOut);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /2 document root\(s\) volatile on head/);
  assert.ok(r.stdout.includes('home@1280: html'), r.stdout);
  assert.ok(r.stdout.includes('home@1280: body'), r.stdout);
  const receipt = JSON.parse(fs.readFileSync(jsonOut, 'utf8'));
  assert.equal(receipt.certifiesFully, false);
  assert.deepEqual(receipt.volatility.headOnly, []);
  assert.deepEqual(receipt.volatility.documentRoot, [
    { surface: 'home@1280', path: 'body' },
    { surface: 'home@1280', path: 'html' },
  ]);
  const verdict = classifyStyleProofVerdict(receipt, {
    gateInventoryRemovals: true,
    baseCaptureFailed: false,
    changed: false,
  });
  assert.equal(verdict.state, 'CERTIFICATION_FAILED');
  rmTmp(root);
});

test('source-bound report CLI refuses a clean verdict when a subtree became volatile only on the head', () => {
  const { root, A, B, card } = headVolatilityPair({ baseVolatile: false });
  const out = path.join(root, 'report');
  const r = run(REPORT, [
    A,
    B,
    '--out',
    out,
    '--expected-before-sha',
    'a'.repeat(40),
    '--expected-after-sha',
    'b'.repeat(40),
  ]);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /not certified — 1 subtree\(s\) newly volatile on head/);
  const md = fs.readFileSync(path.join(out, 'report.md'), 'utf8');
  assert.doesNotMatch(md, /✓ No reviewable computed-style changes/);
  assert.ok(md.includes(`\`home@1280\` · \`${card}\``), md);
  const json = JSON.parse(fs.readFileSync(path.join(out, 'report.json'), 'utf8'));
  assert.deepEqual(json.volatility.headOnly, [{ surface: 'home@1280', path: card }]);
  rmTmp(root);
});

// Maintainer decision: volatility on the BASE only is reviewable and approvable, not
// a hard blocker. The base never compared the subtree, so whatever the head renders
// there is unchecked; it used to be excluded silently and a bound run certified.
test('source-bound diff CLI holds a subtree volatile only on the base for review, never a clean certification', () => {
  const { root, A, B, card } = headVolatilityPair({ baseVolatile: true, headVolatile: false });
  const jsonOut = path.join(root, 'out.json');
  const r = runBoundDiff(A, B, jsonOut);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /1 subtree\(s\) volatile on the base only/);
  assert.ok(r.stdout.includes(`home@1280: ${card}`), r.stdout);
  const receipt = JSON.parse(fs.readFileSync(jsonOut, 'utf8'));
  assert.equal(receipt.certifiesFully, false);
  assert.deepEqual(receipt.volatility.baseOnly, [{ surface: 'home@1280', path: card }]);
  assert.deepEqual(receipt.volatility.headOnly, []);
  const verdict = classifyStyleProofVerdict(receipt, {
    gateInventoryRemovals: true,
    baseCaptureFailed: false,
    changed: true,
  });
  assert.equal(verdict.state, 'STYLE_REVIEW_REQUIRED', 'approvable, not CERTIFICATION_FAILED');
  assert.equal(verdict.reviewableChanged, true);
  rmTmp(root);
});

test('source-bound report CLI names a subtree volatile only on the base and holds it for review', () => {
  const { root, A, B, card } = headVolatilityPair({ baseVolatile: true, headVolatile: false });
  const out = path.join(root, 'report');
  const r = run(REPORT, [
    A,
    B,
    '--out',
    out,
    '--expected-before-sha',
    'a'.repeat(40),
    '--expected-after-sha',
    'b'.repeat(40),
  ]);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /review required — 1 subtree\(s\) volatile on the base only/);
  const md = fs.readFileSync(path.join(out, 'report.md'), 'utf8');
  assert.doesNotMatch(md, /✓ No reviewable computed-style changes/);
  assert.doesNotMatch(md, /CERTIFICATION_FAILED/);
  assert.match(md, /1 subtree\(s\) volatile on the base only/);
  assert.ok(md.includes(`\`home@1280\` · \`${card}\``), md);
  const json = JSON.parse(fs.readFileSync(path.join(out, 'report.json'), 'utf8'));
  assert.deepEqual(json.volatility, { headOnly: [], baseOnly: [{ surface: 'home@1280', path: card }] });
  rmTmp(root);
});

// Declared live text must explain only what a text reflow can move. It used to zero
// the whole run's tally as soon as any declared live text drifted and nothing
// reviewable remained — laundering unrelated offsets and cleaned state deltas.
const CARD = 'body > div:nth-child(1)';
const AGE = `${CARD} > span:nth-child(1)`;
const BUTTON = 'body > button:nth-child(2)';

function liveTextPair({ cardTop, hoverWidth }) {
  const root = mkTmp();
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');
  const side = (text, ageWidth, top, width) => ({
    ...makeMap({
      elements: {
        body: { tag: 'body' },
        [CARD]: { tag: 'div', cls: 'card', style: { position: 'absolute', top } },
        [AGE]: {
          tag: 'span',
          cls: 'age',
          style: { width: ageWidth },
          ownTextLength: text.length,
          text,
        },
        [BUTTON]: { tag: 'button', cls: 'cta', style: { color: 'rgb(0, 0, 0)' } },
      },
      states: { [BUTTON]: { hover: { [BUTTON]: { width } } } },
    }),
    metadata: { liveText: { freeze: false, selectors: ['.age'] } },
  });
  writeCapture(A, 'home@1280', side('open 102.1d', '96px', '10px', '100px'), null);
  writeCapture(B, 'home@1280', side('open 103.1d', '104px', cardTop, hoverWidth), null);
  writeManifest(A, 'a'.repeat(40), 'same-env-key');
  writeManifest(B, 'b'.repeat(40), 'same-env-key');
  return { root, A, B };
}

test('source-bound diff CLI still certifies declared live-text drift on its own', () => {
  const { root, A, B } = liveTextPair({ cardTop: '10px', hoverWidth: '100px' });
  const jsonOut = path.join(root, 'out.json');
  const r = runBoundDiff(A, B, jsonOut);
  assert.equal(r.status, 0, r.stdout);
  assert.equal(JSON.parse(fs.readFileSync(jsonOut, 'utf8')).certifiesFully, true);
  rmTmp(root);
});

test('source-bound diff CLI does not let a drifting declared timestamp hide a positioned card moving', () => {
  const { root, A, B } = liveTextPair({ cardTop: '20px', hoverWidth: '100px' });
  const jsonOut = path.join(root, 'out.json');
  const r = runBoundDiff(A, B, jsonOut);
  assert.equal(r.status, 1, r.stdout);
  const receipt = JSON.parse(fs.readFileSync(jsonOut, 'utf8'));
  assert.equal(receipt.certifiesFully, false);
  assert.equal(receipt.reviewableCounts.style, 1, 'the card offset stays reviewable');
  rmTmp(root);
});

// min-/max- sizes are authored computed values a text reflow can never move. They
// used to be excused on a drifting age label's ancestor, so the restyle certified.
test('source-bound diff CLI does not let a drifting declared timestamp hide an authored max-width change on its card', () => {
  const root = mkTmp();
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');
  const side = (text, maxWidth) => ({
    ...makeMap({
      elements: {
        body: { tag: 'body' },
        [CARD]: { tag: 'div', cls: 'card', style: { 'max-width': maxWidth } },
        [AGE]: { tag: 'span', cls: 'age', style: { width: '96px' }, ownTextLength: text.length, text },
      },
    }),
    metadata: { liveText: { freeze: false, selectors: ['.age'] } },
  });
  writeCapture(A, 'home@1280', side('edited 3m ago', '480px'), null);
  writeCapture(B, 'home@1280', side('edited 4m ago', '192px'), null);
  writeManifest(A, 'a'.repeat(40), 'same-env-key');
  writeManifest(B, 'b'.repeat(40), 'same-env-key');
  const jsonOut = path.join(root, 'out.json');
  const r = runBoundDiff(A, B, jsonOut);
  assert.equal(r.status, 1, r.stdout);
  const receipt = JSON.parse(fs.readFileSync(jsonOut, 'utf8'));
  assert.equal(receipt.certifiesFully, false);
  assert.equal(receipt.reviewableCounts.style, 1, 'the card max-width change stays reviewable');
  rmTmp(root);
});

test('source-bound diff CLI fails closed on a cleaned :hover width delta next to declared live-text drift', () => {
  const { root, A, B } = liveTextPair({ cardTop: '10px', hoverWidth: '120px' });
  const jsonOut = path.join(root, 'out.json');
  const r = runBoundDiff(A, B, jsonOut);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /report consistency/);
  const receipt = JSON.parse(fs.readFileSync(jsonOut, 'utf8'));
  assert.equal(receipt.certifiesFully, false);
  assert.equal(receipt.reportConsistency.reason, 'raw_only_no_reviewable');
  const verdict = classifyStyleProofVerdict(receipt, {
    gateInventoryRemovals: true,
    baseCaptureFailed: false,
    changed: true,
  });
  assert.equal(verdict.state, 'CERTIFICATION_FAILED');
  const policy = path.join(root, 'required.json');
  const audit = path.join(root, 'audit.json');
  fs.writeFileSync(policy, JSON.stringify({ cart: { owner: 'QA', reason: 'required' } }));
  const missing = run(DIFF, [
    A,
    B,
    '--expected-before-sha',
    'a'.repeat(40),
    '--expected-after-sha',
    'b'.repeat(40),
    '--critical-states',
    policy,
    '--audit-json',
    audit,
  ]);
  assert.equal(missing.status, 1, missing.stderr);
  const decision = JSON.parse(fs.readFileSync(audit, 'utf8')).trustDecision;
  assert.equal(decision.exitReason, 'required evidence failed');
  assert.ok(!decision.reasons.some((reason) => reason.check === 'reviewable-changes'));
  rmTmp(root);
});

test('source-bound diff CLI does not treat an element as live because its class is a substring of the selector', () => {
  const root = mkTmp();
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');
  const TOTAL = 'body > span:nth-child(1)';
  const side = (text, width) => ({
    ...makeMap({
      elements: {
        body: { tag: 'body' },
        [TOTAL]: {
          tag: 'span',
          cls: 'c lock',
          style: { width },
          ownTextLength: text.length,
          text,
        },
      },
    }),
    metadata: { liveText: { freeze: false, selectors: ['#clock'] } },
  });
  writeCapture(A, 'home@1280', side('Total 12', '60px'), null);
  writeCapture(B, 'home@1280', side('Total 40', '64px'), null);
  writeManifest(A, 'a'.repeat(40), 'same-env-key');
  writeManifest(B, 'b'.repeat(40), 'same-env-key');
  const jsonOut = path.join(root, 'out.json');
  const r = runBoundDiff(A, B, jsonOut);
  assert.equal(r.status, 1, r.stdout);
  assert.equal(JSON.parse(fs.readFileSync(jsonOut, 'utf8')).certifiesFully, false);
  rmTmp(root);
});

// A live path is scoped to the surface whose text drifted. It used to be merged
// across surfaces by path alone, so the same DOM path on another surface had its
// size-only change dropped and the run certified.
test('source-bound diff CLI does not let live text on one surface exempt the same path on another', () => {
  const root = mkTmp();
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');
  const side = (text, ageWidth) => ({
    ...makeMap({
      elements: {
        body: { tag: 'body' },
        [CARD]: { tag: 'div', cls: 'card' },
        [AGE]: { tag: 'span', cls: 'age', style: { width: ageWidth }, ownTextLength: text.length, text },
      },
    }),
    metadata: { liveText: { freeze: false, selectors: ['.age'] } },
  });
  // home: declared live text drifts (advisory). pricing: same path, same text, but it got wider.
  writeCapture(A, 'home@1280', side('open 102.1d', '96px'), null);
  writeCapture(B, 'home@1280', side('open 103.1d', '96px'), null);
  writeCapture(A, 'pricing@1280', side('plan 12', '96px'), null);
  writeCapture(B, 'pricing@1280', side('plan 12', '104px'), null);
  writeManifest(A, 'a'.repeat(40), 'same-env-key');
  writeManifest(B, 'b'.repeat(40), 'same-env-key');
  const jsonOut = path.join(root, 'out.json');
  const r = runBoundDiff(A, B, jsonOut);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /pricing@1280/);
  const receipt = JSON.parse(fs.readFileSync(jsonOut, 'utf8'));
  assert.equal(receipt.certifiesFully, false);
  assert.equal(receipt.reviewableCounts.style, 1, 'the pricing width change stays reviewable');
  assert.equal(
    classifyStyleProofVerdict(receipt, { gateInventoryRemovals: true, baseCaptureFailed: false, changed: true }).state,
    'STYLE_REVIEW_REQUIRED',
  );
  const out = path.join(root, 'report');
  const report = run(REPORT, [
    A,
    B,
    '--out',
    out,
    '--expected-before-sha',
    'a'.repeat(40),
    '--expected-after-sha',
    'b'.repeat(40),
  ]);
  assert.equal(report.status, 1, report.stdout);
  const md = fs.readFileSync(path.join(out, 'report.md'), 'utf8');
  assert.doesNotMatch(md, /✓ No reviewable computed-style changes/);
  assert.match(md, /\| `width` \| `96px` \| `104px` \|/);
  rmTmp(root);
});

// BOTH sides skipping the forced-state layer compares {} vs {} — certifying nothing.
// The gate must say the layer is uncertified instead of "every state matches".
test('source-bound diff CLI fails certification when either forced-state layer is incomplete', () => {
  const beforeSha = 'a'.repeat(40);
  const afterSha = 'b'.repeat(40);
  for (const [label, beforeEvidence, afterEvidence, expectedStatus, expectedUncertified] of [
    ['both skipped', { statesSkipped: true }, { statesSkipped: true }, 1, 1],
    ['before skipped', { statesSkipped: true }, {}, 1, 1],
    ['after skipped', {}, { statesSkipped: true }, 1, 1],
    ['captureStates false', { statesCaptured: false }, { statesCaptured: false }, 1, 1],
    ['neither skipped', {}, {}, 0, 0],
  ]) {
    const root = mkTmp();
    const A = path.join(root, 'a');
    const B = path.join(root, 'b');
    const map = (stateEvidence) => ({
      ...makeMap({ elements: { body: { tag: 'body' } } }),
      ...stateEvidence,
    });
    writeCapture(A, 'home@1280', map(beforeEvidence), null);
    writeCapture(B, 'home@1280', map(afterEvidence), null);
    writeManifest(A, beforeSha, 'same-env-key');
    writeManifest(B, afterSha, 'same-env-key');
    const jsonOut = path.join(root, 'out.json');
    const r = run(DIFF, [
      A,
      B,
      '--json',
      jsonOut,
      '--expected-before-sha',
      beforeSha,
      '--expected-after-sha',
      afterSha,
    ]);
    assert.equal(r.status, expectedStatus, `${label}: ${r.stderr}\n${r.stdout}`);
    const receipt = JSON.parse(fs.readFileSync(jsonOut, 'utf8'));
    assert.equal(receipt.statesUncertified, expectedUncertified, label);
    assert.equal(receipt.certifiesFully, expectedUncertified === 0, label);
    if (expectedUncertified > 0) assert.match(r.stdout, /forced-state layer uncertified on 1 surface/, label);
    rmTmp(root);
  }
});

// ── report / verdict consistency (raw derived-only vs reviewable report) ─────

/** Map pair where only body height (a derived reflow longhand) differs. */
function reflowOnlyPair() {
  const root = mkTmp();
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');
  const mk = (h) =>
    makeMap({
      elements: {
        body: { tag: 'body', rect: [0, 0, 1280, h], ownTextLength: 0, style: { height: `${h}px` } },
        'body > button:nth-child(1)': {
          tag: 'button',
          cls: 'cta',
          rect: [10, 10, 100, 32],
          style: { color: 'rgb(0, 0, 0)' },
        },
      },
    });
  writeCapture(A, 'home@1280', mk(800), null);
  writeCapture(B, 'home@1280', mk(820), null);
  writeCapture(A, 'about@1280', mk(800), null);
  writeCapture(B, 'about@1280', mk(820), null);
  writeManifest(A, 'base-sha', 'same-env-key');
  writeManifest(B, 'head-sha', 'same-env-key');
  return { root, A, B };
}

test('diff CLI: a derived-only change exits 1 WITH rendered, labelled findings (never invisible)', () => {
  const { root, A, B } = reflowOnlyPair();
  const jsonPath = path.join(root, 'out.json');
  const r = run(DIFF, [A, B, '--json', jsonPath]);
  assert.equal(r.status, 1, `expected exit 1, got ${r.status}: ${r.stderr}\n${r.stdout}`);
  assert.match(r.stdout, /computed-style difference/);
  // The change RENDERS — a reviewer sees what gates — with the content-drift hint.
  assert.match(r.stdout, /size\/position only, no styling property changed/);
  assert.doesNotMatch(r.stdout, /report consistency/i);
  const j = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  assert.ok(j.counts.style > 0, 'raw certification counts include derived longhands');
  assert.ok(j.reviewableCounts.style > 0, 'the same findings are reviewable evidence');
  assert.equal(j.reportConsistency.ok, true);
  rmTmp(root);
});

test('report CLI: a derived-only change renders labelled groups and crops; exits 1', () => {
  const { root, A, B } = reflowOnlyPair();
  const out = path.join(root, 'report-out');
  const r = run(REPORT, [A, B, '--out', out]);
  assert.equal(r.status, 1, `expected exit 1, got ${r.status}: ${r.stderr}\n${r.stdout}`);
  const md = fs.readFileSync(path.join(out, 'report.md'), 'utf8');
  assert.doesNotMatch(md, /All surfaces identical/);
  assert.match(md, /size\/position only, no styling property changed/);
  const reportJson = JSON.parse(fs.readFileSync(path.join(out, 'report.json'), 'utf8'));
  assert.equal(reportJson.reportConsistency.ok, true);
  rmTmp(root);
});

test('diff + report share one truth on a real style change (aligned reviewable)', () => {
  const { root, A, B } = differingPair();
  const jsonPath = path.join(root, 'out.json');
  const dr = run(DIFF, [A, B, '--json', jsonPath]);
  assert.equal(dr.status, 1);
  const j = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  assert.equal(j.reportConsistency.ok, true);
  assert.ok(j.reviewableCounts.style > 0);
  const out = path.join(root, 'report-out');
  const rr = run(REPORT, [A, B, '--out', out]);
  assert.equal(rr.status, 1);
  const reportJson = JSON.parse(fs.readFileSync(path.join(out, 'report.json'), 'utf8'));
  assert.equal(reportJson.reportConsistency.ok, true);
  assert.ok(reportJson.surfaces.length > 0);
  rmTmp(root);
});

test('diff CLI fails closed when head confidence names inaccessible incomplete UI', () => {
  const { root, A, B } = identicalPair();
  const jsonPath = path.join(root, 'confidence-block.json');
  writeConfidenceLedger(
    B,
    buildConfidenceLedger({
      capturedKeys: ['home@1280'],
      coverage: null,
      incompleteUi: [{ surface: 'home@1280·incomplete-ui', reasons: ['disabled-control'] }],
    }),
  );
  const r = run(DIFF, [A, B, '--allow-unasserted', '--json', jsonPath]);
  assert.equal(r.status, 1, `expected inaccessible confidence to block: ${r.stderr}\n${r.stdout}`);
  assert.match(r.stdout, /incomplete UI|inaccessible/i);
  const json = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  assert.equal(json.confidence.counts.inaccessible, 1);
  assert.equal(json.certifiesFully, false);
  rmTmp(root);
});

test('styleproof-map reads the generated spec path env below a config spec, like styleproof-ci', () => {
  const dir = mkTmp();
  try {
    spawnSync('git', ['init', '-q'], { cwd: dir });
    const env = { ...process.env, STYLEPROOF_SPEC_PATH_B64: Buffer.from('custom/visual.spec.ts').toString('base64') };
    const fromEnv = spawnSync(process.execPath, [MAP], { cwd: dir, encoding: 'utf8', env });
    assert.equal(fromEnv.status, 2, fromEnv.stderr);
    assert.match(fromEnv.stderr, /custom\/visual\.spec\.ts/);

    fs.writeFileSync(path.join(dir, 'styleproof.config.json'), JSON.stringify({ spec: 'configured.spec.ts' }));
    const fromConfig = spawnSync(process.execPath, [MAP], { cwd: dir, encoding: 'utf8', env });
    assert.equal(fromConfig.status, 2, fromConfig.stderr);
    assert.match(fromConfig.stderr, /configured\.spec\.ts/);
    assert.doesNotMatch(fromConfig.stderr, /custom\/visual/);
  } finally {
    rmTmp(dir);
  }
});

test('styleproof-map keeps a local capture local unless upload is requested', () => {
  const root = mkTmp();
  const binDir = mkTmp('styleproof-fakebin-');
  try {
    gitInit(root);
    spawnSync('git', ['checkout', '-qb', 'main'], { cwd: root });
    fs.writeFileSync(path.join(root, '.gitignore'), '.styleproof/\n');
    writeSpec(root);
    const remote = addBareOrigin(root);
    const headSha = commitAll(root, 'base');
    const fakePlaywright = path.join(binDir, 'playwright');
    fs.writeFileSync(
      fakePlaywright,
      '#!/bin/sh\nmkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR"; touch "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/home@1280.json"\n',
    );
    fs.chmodSync(fakePlaywright, 0o755);
    const env = cliEnv({ PATH: `${binDir}${path.delimiter}${process.env.PATH}` });
    delete env.CI;
    delete env.STYLEPROOF_UPLOAD;
    const storeBranch = () =>
      spawnSync('git', ['branch', '--list', 'styleproof-maps'], { cwd: remote, encoding: 'utf8' }).stdout.trim();

    const local = spawnSync(process.execPath, [MAP, '--sha', headSha], { cwd: root, encoding: 'utf8', env });
    assert.equal(local.status, 0, local.stderr);
    assert.doesNotMatch(local.stderr, /uploaded/);
    assert.equal(storeBranch(), '', 'a local capture leaves the map store untouched');

    const requested = spawnSync(process.execPath, [MAP, '--sha', headSha], {
      cwd: root,
      encoding: 'utf8',
      env: { ...env, STYLEPROOF_UPLOAD: '1' },
    });
    assert.equal(requested.status, 0, requested.stderr);
    assert.match(requested.stderr, new RegExp(`uploaded ${headSha.slice(0, 12)}`));
    assert.equal(storeBranch(), 'styleproof-maps');

    const declined = spawnSync(process.execPath, [MAP, '--sha', headSha, '--no-upload'], {
      cwd: root,
      encoding: 'utf8',
      env: { ...env, STYLEPROOF_UPLOAD: '1' },
    });
    assert.equal(declined.status, 0, declined.stderr);
    assert.doesNotMatch(declined.stderr, /uploaded/, '--no-upload wins over STYLEPROOF_UPLOAD=1');
  } finally {
    rmTmp(root);
    rmTmp(binDir);
  }
});

for (const [pair, beforeAdHoc, afterAdHoc, compatibility] of [
  ['two spec captures', false, false, 'matched'],
  ['two ad-hoc captures', true, true, 'matched'],
  ['ad-hoc before and spec after', true, false, 'runtime-only'],
  ['spec before and ad-hoc after', false, true, 'runtime-only'],
  ['missing baseline', null, false, 'not-applicable'],
]) {
  for (const script of [DIFF, REPORT]) {
    test(`${path.basename(script)} JSON source compatibility for ${pair}`, (t) => {
      const { root, A, B } = differingPair();
      t.after(() => rmTmp(root));
      let before = A;
      if (beforeAdHoc === null) {
        before = path.join(root, 'empty');
        fs.mkdirSync(before);
      }
      for (const [dir, adHoc] of [
        [A, beforeAdHoc],
        [B, afterAdHoc],
      ]) {
        if (!adHoc) continue;
        const file = path.join(dir, MAP_MANIFEST);
        const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
        manifest.spec = MAP_MANIFEST;
        manifest.compatibilityKey = fixtureCompatibilityKey('adhoc-design');
        fs.writeFileSync(file, JSON.stringify(manifest));
      }
      const output = path.join(root, script === DIFF ? 'diff.json' : 'report');
      const result = run(script, [
        before,
        B,
        ...(script === DIFF ? ['--allow-unasserted', '--json'] : ['--out']),
        output,
      ]);
      assert.equal(result.status, script === DIFF && beforeAdHoc === null ? 3 : 1, result.stderr + result.stdout);
      const receipt = JSON.parse(fs.readFileSync(script === DIFF ? output : path.join(output, 'report.json'), 'utf8'));
      assert.equal(receipt.sourceBinding.status, 'unverified');
      assert.equal(receipt.sourceBinding.compatibility, compatibility);
    });
  }
}

for (const changed of [false, true]) {
  test(`design-vs-build diagnostic reports ${changed ? 'real differences' : 'identical styles'}`, () => {
    const { root, A, B } = differingPair();
    if (!changed) {
      for (const name of fs.readdirSync(A).filter(isMapFile)) fs.copyFileSync(path.join(A, name), path.join(B, name));
    }
    const file = path.join(A, MAP_MANIFEST);
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
    manifest.spec = MAP_MANIFEST;
    manifest.compatibilityKey = fixtureCompatibilityKey('adhoc-design');
    fs.writeFileSync(file, JSON.stringify(manifest));
    const r = run(DIFF, [A, B, '--allow-unasserted']);
    assert.equal(r.status, changed ? 1 : 0, r.stderr + r.stdout);
    assert.match(r.stderr, /UNVERIFIED DIAGNOSTIC: mixed spec\/ad-hoc/);
    rmTmp(root);
  });
}

test('two ad-hoc bundles retain strict compatibility checks', () => {
  const { root, A, B } = differingPair();
  for (const dir of [A, B]) {
    const file = path.join(dir, MAP_MANIFEST);
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
    manifest.spec = MAP_MANIFEST;
    manifest.compatibilityKey = fixtureCompatibilityKey(dir === A ? 'one' : 'two');
    fs.writeFileSync(file, JSON.stringify(manifest));
  }
  const result = run(DIFF, [A, B, '--allow-unasserted']);
  assert.equal(result.status, 2, result.stderr + result.stdout);
  assert.match(result.stderr, /different capture compatibility contracts/);
  rmTmp(root);
});

test('mixed trusted-SHA comparison refuses certification', () => {
  const { root, A, B } = differingPair();
  const sha = 'a'.repeat(40);
  for (const dir of [A, B]) {
    const file = path.join(dir, MAP_MANIFEST);
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
    manifest.sha = sha;
    manifest.dirty = false;
    if (dir === A) manifest.spec = MAP_MANIFEST;
    fs.writeFileSync(file, JSON.stringify(manifest));
  }
  const result = run(DIFF, [A, B, '--expected-before-sha', sha, '--expected-after-sha', sha]);
  assert.equal(result.status, 2, result.stderr + result.stdout);
  assert.match(result.stderr, /mixed spec\/ad-hoc captures are diagnostic only/);
  rmTmp(root);
});

test('empty baseline and ad-hoc head preserve bound first-run results', () => {
  const { root, B } = differingPair();
  const sha = 'a'.repeat(40);
  const empty = path.join(root, 'empty');
  fs.mkdirSync(empty);
  const file = path.join(B, MAP_MANIFEST);
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  Object.assign(manifest, { sha, dirty: false, spec: MAP_MANIFEST });
  fs.writeFileSync(file, JSON.stringify(manifest));
  const trusted = ['--expected-before-sha', sha, '--expected-after-sha', sha];
  const first = run(DIFF, [empty, B, ...trusted]);
  assert.equal(first.status, 3, first.stderr + first.stdout);
  const missing = run(DIFF, [B, empty, ...trusted]);
  assert.equal(missing.status, 2, missing.stderr + missing.stdout);
  assert.match(missing.stderr, /head map missing/);
  rmTmp(root);
});
