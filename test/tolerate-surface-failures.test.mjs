import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isSelfCheckCaptureFailure } from '../dist/runner.js';
import { withSurfaceFailureTolerance } from '../dist/runner/self-check.js';
import { generateStyleMapReport as renderReportWithoutLayoutDefault } from '../dist/report.js';
import { withLegacyReportLayout } from './with-legacy-report-layout.mjs';
import { withLayoutNeutralReportFacts } from './assert-layout-neutral-report-facts.mjs';
import { removeSurfaceCaptureArtifacts } from '../dist/crawl-surfaces.js';
import {
  MAP_MANIFEST,
  SURFACE_CAPTURE_FAILURES_DIR,
  clearSurfaceCaptureFailure,
  recordSurfaceCaptureFailure,
  readSurfaceCaptureFailures,
  writeMapManifest,
  baselineFailureMatchesSurface,
} from '../dist/map-store.js';
import {
  fixtureCommitSha,
  fixtureCompatibilityKey,
  fixtureContentHash,
  makeMap,
  mkTmp,
  rmTmp,
  writeCapture,
} from './helpers.mjs';

const renderReport = withLegacyReportLayout(renderReportWithoutLayoutDefault);

const generateStyleMapReport = withLayoutNeutralReportFacts(renderReport);

const here = path.dirname(fileURLToPath(import.meta.url));
const MAP = path.join(here, '..', 'bin', 'styleproof-map.mjs');
const DIFF = path.join(here, '..', 'bin', 'styleproof-diff.mjs');
const REPORT = path.join(here, '..', 'bin', 'styleproof-report.mjs');
const CI = path.join(here, '..', 'bin', 'styleproof-ci.mjs');
const SELF_CHECK = path.join(here, '..', 'dist', 'runner', 'self-check.js');

function run(script, args, env = {}, cwd = process.cwd()) {
  const childEnv = { ...process.env, ...env };
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete childEnv[key];
  }
  return spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env: childEnv, cwd });
}

function writeManifest(dir, sha, compatibilityKey, extra = {}) {
  fs.writeFileSync(
    path.join(dir, MAP_MANIFEST),
    JSON.stringify(
      {
        version: 1,
        packageVersion: 'test',
        sha: fixtureCommitSha(sha),
        dirty: false,
        spec: 'e2e/styleproof.spec.ts',
        specHash: fixtureContentHash('test'),
        platform: process.platform,
        arch: process.arch,
        nodeMajor: process.versions.node.split('.')[0],
        screenshots: true,
        har: false,
        compatibilityKey: fixtureCompatibilityKey(compatibilityKey),
        createdAt: '2026-01-01T00:00:00.000Z',
        ...extra,
      },
      null,
      2,
    ),
  );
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

test('removeSurfaceCaptureArtifacts deletes partial widths and state screenshots only for the failed surface', () => {
  const root = mkTmp();
  try {
    for (const file of [
      'failed@900.json.gz',
      'failed@900.png',
      'failed@900.hover.png',
      'failed@1440.json',
      'failed@1440.active.png',
      'good@900.json.gz',
    ])
      fs.writeFileSync(path.join(root, file), 'partial');
    removeSurfaceCaptureArtifacts(root, 'failed', [900, 1440]);
    assert.deepEqual(fs.readdirSync(root), ['good@900.json.gz']);
  } finally {
    rmTmp(root);
  }
});

test('isSelfCheckCaptureFailure distinguishes nondeterminism from ordinary capture errors', () => {
  assert.equal(isSelfCheckCaptureFailure('styleproof self-check failed: home is non-deterministic'), true);
  assert.equal(isSelfCheckCaptureFailure('Timeout 30000ms exceeded'), false);
});

test('baselineFailureMatchesSurface: @auto matches any width for same surface only', () => {
  assert.equal(baselineFailureMatchesSurface('about@auto', 'about@1280'), true);
  assert.equal(baselineFailureMatchesSurface('about@auto', 'about@390'), true);
  assert.equal(baselineFailureMatchesSurface('about@auto', 'about-loaded@1280'), false);
  assert.equal(baselineFailureMatchesSurface('about@1280', 'about@1280'), true);
  assert.equal(baselineFailureMatchesSurface('about@1280', 'about@900'), false);
  assert.equal(baselineFailureMatchesSurface('about@1280', 'about@auto'), false);
});

test('recordSurfaceCaptureFailures merge into writeMapManifest', () => {
  const root = mkTmp();
  const dir = path.join(root, 'maps');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'home@900.json'), '{}');
  spawnSync('git', ['init', '-q'], { cwd: root });
  spawnSync('git', ['config', 'user.email', 't@test'], { cwd: root });
  spawnSync('git', ['config', 'user.name', 't'], { cwd: root });
  recordSurfaceCaptureFailure(dir, { key: 'about@900', reason: 'navigation failed', kind: 'capture' });
  const manifest = writeMapManifest({
    dir,
    spec: 'e2e/styleproof.spec.ts',
    sha: 'a'.repeat(40),
    screenshots: true,
    cwd: root,
  });
  assert.deepEqual(manifest.surfaceCaptureFailures, [
    { key: 'about@900', reason: 'navigation failed', kind: 'capture' },
  ]);
  assert.deepEqual(readSurfaceCaptureFailures(dir), manifest.surfaceCaptureFailures);
  rmTmp(root);
});

test('writeMapManifest rejects source identities its strict reader cannot consume', () => {
  const root = mkTmp();
  try {
    for (const sha of ['0123abcd', 'local', 'A'.repeat(40)]) {
      const dir = path.join(root, sha.slice(0, 8));
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'home@900.json'), '{}');
      assert.throws(
        () =>
          writeMapManifest({
            dir,
            spec: 'e2e/styleproof.spec.ts',
            sha,
            screenshots: false,
            cwd: root,
          }),
        /invalid .*manifest/i,
      );
      assert.equal(fs.existsSync(path.join(dir, MAP_MANIFEST)), false);
    }
    const hostileDirtyAllowDir = path.join(root, 'hostile-dirty-allow');
    fs.mkdirSync(hostileDirtyAllowDir, { recursive: true });
    fs.writeFileSync(path.join(hostileDirtyAllowDir, 'home@900.json'), '{}');
    assert.throws(
      () =>
        writeMapManifest({
          dir: hostileDirtyAllowDir,
          spec: 'e2e/styleproof.spec.ts',
          sha: 'a'.repeat(40),
          screenshots: false,
          dirtyAllow: ['generated\tPRIVATE-CONTROL-MARKER'],
          cwd: root,
        }),
      /invalid .*manifest/i,
    );
    assert.equal(fs.existsSync(path.join(hostileDirtyAllowDir, MAP_MANIFEST)), false);
  } finally {
    rmTmp(root);
  }
});

test('styleproof-map rejects a noncanonical explicit source SHA before capture', () => {
  const root = mkTmp();
  try {
    const spec = path.join(root, 'e2e/styleproof.spec.ts');
    fs.mkdirSync(path.dirname(spec), { recursive: true });
    fs.writeFileSync(spec, '// fake spec');
    for (const sha of ['0123abcd', 'local', 'A'.repeat(40)]) {
      const result = run(MAP, ['--spec', spec, '--sha', sha, '--no-upload'], {}, root);
      assert.equal(result.status, 2, result.stderr + result.stdout);
      assert.match(result.stderr, /sha.*40.*lowercase|full lowercase.*sha/i);
    }
  } finally {
    rmTmp(root);
  }
});

test('recordSurfaceCaptureFailure: keys that sanitize identically do not clobber each other', () => {
  const root = mkTmp();
  const dir = path.join(root, 'maps');
  fs.mkdirSync(dir, { recursive: true });
  // Both keys collapse to "about_x@900" under the filename sanitizer — the digest
  // suffix must keep them as two distinct ledger entries.
  recordSurfaceCaptureFailure(dir, { key: 'about?x@900', reason: 'first', kind: 'capture' });
  recordSurfaceCaptureFailure(dir, { key: 'about#x@900', reason: 'second', kind: 'capture' });
  const failures = readSurfaceCaptureFailures(dir);
  assert.equal(failures.length, 2);
  assert.deepEqual(new Set(failures.map((f) => f.key)), new Set(['about?x@900', 'about#x@900']));
  rmTmp(root);
});

test('clearSurfaceCaptureFailure removes only its own key, never a key that sanitizes identically', () => {
  const root = mkTmp();
  const dir = path.join(root, 'maps');
  fs.mkdirSync(dir, { recursive: true });
  recordSurfaceCaptureFailure(dir, { key: 'about?x@900', reason: 'first', kind: 'capture' });
  recordSurfaceCaptureFailure(dir, { key: 'about#x@900', reason: 'second', kind: 'capture' });
  clearSurfaceCaptureFailure(dir, 'about?x@900');
  assert.deepEqual(
    readSurfaceCaptureFailures(dir).map((f) => f.key),
    ['about#x@900'],
  );
  // Clearing a key that was never ledgered (the common first-attempt success) is a no-op.
  clearSurfaceCaptureFailure(path.join(root, 'empty'), 'home@900');
  rmTmp(root);
});

test('clearSurfaceCaptureFailure refuses an actual filename hash collision without changing the ledger', async () => {
  const root = mkTmp();
  try {
    const failedKey = 'surface??????##?##??#####?#@640';
    const capturedKey = 'surface????###??###??????##@640';
    const failure = { key: failedKey, reason: 'navigation failed', kind: 'capture' };
    recordSurfaceCaptureFailure(root, failure);
    assert.deepEqual(fs.readdirSync(path.join(root, SURFACE_CAPTURE_FAILURES_DIR)), ['surface_@640-d7d15760.json']);
    assert.throws(() => clearSurfaceCaptureFailure(root, capturedKey), /capture failure.*key mismatch/i);
    assert.deepEqual(readSurfaceCaptureFailures(root), [failure]);
    // Cleanup errors must not be swallowed or overwrite the other key's failure, even in tolerate/crawl mode.
    for (const tolerateSurfaceFailures of [false, true]) {
      const aggregated = [];
      await assert.rejects(
        withSurfaceFailureTolerance(
          { outDir: root, tolerateSurfaceFailures },
          capturedKey,
          async () => {},
          (line) => aggregated.push(line),
        ),
        /capture failure.*key mismatch/i,
      );
      assert.deepEqual(aggregated, []);
      assert.deepEqual(readSurfaceCaptureFailures(root), [failure]);
    }
  } finally {
    rmTmp(root);
  }
});

test('styleproof-map: tolerate flag publishes partial baseline when Playwright exits non-zero', () => {
  const root = mkTmp();
  try {
    const spec = path.join(root, 'e2e/styleproof.spec.ts');
    fs.mkdirSync(path.dirname(spec), { recursive: true });
    fs.writeFileSync(spec, '// fake spec');
    spawnSync('git', ['init', '-q'], { cwd: root });
    spawnSync('git', ['config', 'user.email', 't@test'], { cwd: root });
    spawnSync('git', ['config', 'user.name', 't'], { cwd: root });
    const binDir = path.join(root, 'fake-bin');
    fs.mkdirSync(binDir);
    const fakePlaywright = path.join(binDir, 'playwright');
    fs.writeFileSync(
      fakePlaywright,
      `#!/bin/sh
mkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR"
touch "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/home@900.json"
mkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/styleproof-surface-capture-failures"
printf '%s\\n' '{"key":"about@900","reason":"boom","kind":"capture"}' > "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/styleproof-surface-capture-failures/about@900.json"
printf '%s\\n' '{"title":"home @ 900","status":"passed"}' > "$STYLEPROOF_CAPTURE_OUTCOMES_DIR/home.json"
printf '%s\\n' '{"title":"about @ 900","status":"failed"}' > "$STYLEPROOF_CAPTURE_OUTCOMES_DIR/about.json"
exit 1
`,
    );
    fs.chmodSync(fakePlaywright, 0o755);
    const maps = path.join(root, 'maps');
    const r = run(
      MAP,
      ['--spec', spec, '--dir', 'base', '--base-dir', maps, '--tolerate-surface-failures', '--no-upload'],
      {
        PATH: `${binDir}${path.delimiter}${process.env.PATH}`,
        STYLEPROOF_SHA: undefined,
        GITHUB_HEAD_SHA: undefined,
        GITHUB_BASE_SHA: undefined,
        GITHUB_EVENT_PATH: undefined,
        GITHUB_EVENT_NAME: undefined,
        GITHUB_SHA: undefined,
      },
      root,
    );
    assert.equal(r.status, 0, r.stderr + r.stdout);
    const manifest = JSON.parse(fs.readFileSync(path.join(maps, 'base', MAP_MANIFEST), 'utf8'));
    assert.equal(manifest.sha, 'uncommitted');
    assert.equal(manifest.dirty, true);
    assert.equal(manifest.surfaceCaptureFailures?.length, 1);
    assert.match(r.stderr, /partial baseline/);
  } finally {
    rmTmp(root);
  }
});

for (const [label, outcomes, expected] of [
  [
    'a failed coverage-ledger test',
    `printf '%s\\n' '{"title":"about @ 900","status":"failed"}' > "$STYLEPROOF_CAPTURE_OUTCOMES_DIR/about.json"
printf '%s\\n' '{"title":"styleproof coverage ledger","status":"failed"}' > "$STYLEPROOF_CAPTURE_OUTCOMES_DIR/ledger.json"`,
    /"styleproof coverage ledger" \(failed\)/,
  ],
  [
    'a capture test that never finished (crashed worker)',
    `printf '%s\\n' '{"title":"about @ 900","status":"failed"}' > "$STYLEPROOF_CAPTURE_OUTCOMES_DIR/about.json"
printf '%s\\n' '{"title":"pricing @ 900","status":"running"}' > "$STYLEPROOF_CAPTURE_OUTCOMES_DIR/pricing.json"`,
    /"pricing @ 900" \(running\)/,
  ],
  ['no recorded failed test at all (hook or config error)', ':', /no failed capture test was recorded/],
]) {
  test(`styleproof-map: a tolerated surface failure does NOT mask ${label}`, () => {
    const root = mkTmp();
    try {
      const spec = path.join(root, 'e2e/styleproof.spec.ts');
      fs.mkdirSync(path.dirname(spec), { recursive: true });
      fs.writeFileSync(spec, '// fake spec');
      spawnSync('git', ['init', '-q'], { cwd: root });
      const binDir = path.join(root, 'fake-bin');
      fs.mkdirSync(binDir);
      const fakePlaywright = path.join(binDir, 'playwright');
      fs.writeFileSync(
        fakePlaywright,
        `#!/bin/sh
mkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/styleproof-surface-capture-failures"
touch "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/home@900.json"
printf '%s\\n' '{"key":"about@900","reason":"boom","kind":"capture"}' > "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/styleproof-surface-capture-failures/about@900.json"
${outcomes}
exit 1
`,
      );
      fs.chmodSync(fakePlaywright, 0o755);
      const maps = path.join(root, 'maps');
      const r = run(
        MAP,
        ['--spec', spec, '--dir', 'base', '--base-dir', maps, '--tolerate-surface-failures', '--no-upload'],
        { PATH: `${binDir}${path.delimiter}${process.env.PATH}` },
        root,
      );
      assert.equal(r.status, 1, r.stderr + r.stdout);
      assert.doesNotMatch(r.stderr, /publishing partial baseline/);
      assert.match(r.stderr, /failure the ledger does not explain/);
      assert.match(r.stderr, expected);
      assert.equal(fs.existsSync(path.join(maps, 'base', MAP_MANIFEST)), false);
    } finally {
      rmTmp(root);
    }
  });
}

test('styleproof-map: tolerate flag does NOT promote a failure with no ledger entry', () => {
  const root = mkTmp();
  try {
    const spec = path.join(root, 'e2e/styleproof.spec.ts');
    fs.mkdirSync(path.dirname(spec), { recursive: true });
    fs.writeFileSync(spec, '// fake spec');
    spawnSync('git', ['init', '-q'], { cwd: root });
    spawnSync('git', ['config', 'user.email', 't@test'], { cwd: root });
    spawnSync('git', ['config', 'user.name', 't'], { cwd: root });
    const binDir = path.join(root, 'fake-bin');
    fs.mkdirSync(binDir);
    const fakePlaywright = path.join(binDir, 'playwright');
    // Maps captured, exit 1, but NOTHING in the failure ledger — the failure class
    // (self-check, nondeterminism, harness crash) was never recorded as tolerable,
    // so promotion here would publish a lying "partial baseline".
    fs.writeFileSync(
      fakePlaywright,
      `#!/bin/sh
mkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR"
touch "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/home@900.json"
exit 1
`,
    );
    fs.chmodSync(fakePlaywright, 0o755);
    const maps = path.join(root, 'maps');
    const r = run(
      MAP,
      ['--spec', spec, '--dir', 'base', '--base-dir', maps, '--tolerate-surface-failures', '--no-upload'],
      { PATH: `${binDir}${path.delimiter}${process.env.PATH}` },
      root,
    );
    assert.equal(r.status, 1, r.stderr + r.stdout);
    assert.match(r.stderr, /NO ledgered surface failure/);
    assert.equal(fs.existsSync(path.join(maps, 'base', MAP_MANIFEST)), false);
  } finally {
    rmTmp(root);
  }
});

test('styleproof-map: fatal self-check failure cannot be laundered by a tolerated failure', () => {
  const root = mkTmp();
  try {
    const spec = path.join(root, 'e2e/styleproof.spec.ts');
    fs.mkdirSync(path.dirname(spec), { recursive: true });
    fs.writeFileSync(spec, '// fake spec');
    spawnSync('git', ['init', '-q'], { cwd: root });
    spawnSync('git', ['config', 'user.email', 't@test'], { cwd: root });
    spawnSync('git', ['config', 'user.name', 't'], { cwd: root });
    const binDir = path.join(root, 'fake-bin');
    fs.mkdirSync(binDir);
    const fakePlaywright = path.join(binDir, 'playwright');
    fs.writeFileSync(
      fakePlaywright,
      `#!/bin/sh
mkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR"
touch "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/home@900.json"
mkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/styleproof-surface-capture-failures"
printf '%s\\n' '{"key":"about@900","reason":"boom","kind":"capture"}' > "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/styleproof-surface-capture-failures/about@900.json"
printf '%s\\n' 'styleproof self-check failed: home is non-deterministic' > "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/styleproof-fatal-capture.flag"
exit 1
`,
    );
    fs.chmodSync(fakePlaywright, 0o755);
    const maps = path.join(root, 'maps');
    const targetDir = path.join(maps, 'base');
    const r = run(
      MAP,
      ['--spec', spec, '--dir', 'base', '--base-dir', maps, '--tolerate-surface-failures', '--no-upload'],
      { PATH: `${binDir}${path.delimiter}${process.env.PATH}` },
      root,
    );
    assert.equal(r.status, 1, r.stderr + r.stdout);
    assert.match(r.stderr, /fatal self-check failure/i);
    assert.equal(fs.existsSync(targetDir), false, 'fatal capture output must be discarded');
  } finally {
    rmTmp(root);
  }
});

/** A checkout whose stub Playwright writes one map and a fatal self-check marker, then fails. */
function fatalCaptureCheckout(root) {
  const spec = path.join(root, 'e2e/styleproof.spec.ts');
  fs.mkdirSync(path.dirname(spec), { recursive: true });
  fs.writeFileSync(spec, '// fake spec');
  spawnSync('git', ['init', '-q'], { cwd: root });
  const binDir = path.join(root, 'fake-bin');
  fs.mkdirSync(binDir);
  const fakePlaywright = path.join(binDir, 'playwright');
  fs.writeFileSync(
    fakePlaywright,
    `#!/bin/sh
case "$STYLEMAP_DIR" in /*) out="$STYLEMAP_DIR" ;; *) out="$STYLEPROOF_BASEDIR/$STYLEMAP_DIR" ;; esac
mkdir -p "$out"
touch "$out/home@900.json"
printf '%s\\n' 'styleproof self-check failed: home is non-deterministic' > "$out/styleproof-fatal-capture.flag"
exit 1
`,
  );
  fs.chmodSync(fakePlaywright, 0o755);
  return { spec, env: { PATH: `${binDir}${path.delimiter}${process.env.PATH}` } };
}

test('styleproof-map: a --dir that holds the checkout exits 2 before capture, so a fatal failure cannot delete it (#1065)', () => {
  const root = mkTmp();
  try {
    const { spec, env } = fatalCaptureCheckout(root);
    fs.writeFileSync(path.join(root, 'NOTES.txt'), 'uncommitted work\n');
    const r = run(MAP, ['--spec', spec, '--dir', root, '--no-upload'], env, root);
    assert.ok(fs.existsSync(path.join(root, '.git')), 'the checkout keeps .git');
    assert.ok(fs.existsSync(path.join(root, 'NOTES.txt')), 'the checkout keeps the uncommitted file');
    assert.equal(r.status, 2, r.stderr + r.stdout);
    assert.match(r.stderr, /is or contains the working directory/);
    assert.doesNotMatch(r.stderr, /fatal self-check failure/, 'refused before any capture ran');
  } finally {
    rmTmp(root);
  }
});

test('styleproof-map: a fatal self-check failure discards only the files the capture wrote (#1065)', () => {
  const root = mkTmp();
  try {
    const { spec, env } = fatalCaptureCheckout(root);
    const targetDir = path.join(root, 'maps', 'base');
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(path.join(targetDir, 'NOTES.txt'), 'kept\n');
    // A map from an earlier run that the diff would still read.
    fs.writeFileSync(path.join(targetDir, 'row@800.json'), '{}');
    fs.writeFileSync(path.join(targetDir, 'row.png'), 'an earlier screenshot');
    const r = run(
      MAP,
      ['--spec', spec, '--dir', 'base', '--base-dir', path.join(root, 'maps'), '--no-upload'],
      env,
      root,
    );
    assert.equal(r.status, 1, r.stderr + r.stdout);
    assert.match(r.stderr, /fatal self-check failure/i);
    assert.deepEqual(fs.readdirSync(targetDir), ['NOTES.txt'], 'the maps go, the file StyleProof did not write stays');
  } finally {
    rmTmp(root);
  }
});

test('styleproof-map: HAR cleanup removes only the recordings the capture wrote, not nested HAR fixtures (#1065)', () => {
  const root = mkTmp();
  try {
    const spec = path.join(root, 'e2e/styleproof.spec.ts');
    fs.mkdirSync(path.dirname(spec), { recursive: true });
    fs.writeFileSync(spec, '// fake spec');
    spawnSync('git', ['init', '-q'], { cwd: root });
    // A --dir inside the checkout that already holds the consumer's own recorded HAR fixtures.
    const targetDir = path.join(root, 'e2e', 'fixtures');
    const fixture = path.join(targetDir, 'recorded', 'session.har');
    fs.mkdirSync(path.dirname(fixture), { recursive: true });
    fs.writeFileSync(fixture, '{"log":{}}\n');
    const binDir = path.join(root, 'fake-bin');
    fs.mkdirSync(binDir);
    const fakePlaywright = path.join(binDir, 'playwright');
    // Captures write HAR recordings beside the maps; this run then fails without a ledger.
    fs.writeFileSync(
      fakePlaywright,
      `#!/bin/sh
case "$STYLEMAP_DIR" in /*) out="$STYLEMAP_DIR" ;; *) out="$STYLEPROOF_BASEDIR/$STYLEMAP_DIR" ;; esac
mkdir -p "$out"
touch "$out/home@900.json" "$out/home@900.har"
test -f "$out/home@900.har" && touch "$HAR_WRITTEN"
exit 1
`,
    );
    fs.chmodSync(fakePlaywright, 0o755);
    const harWritten = path.join(root, 'har-written');
    const r = run(
      MAP,
      ['--spec', spec, '--dir', targetDir, '--base-dir', path.join(root, 'maps'), '--no-upload'],
      { PATH: `${binDir}${path.delimiter}${process.env.PATH}`, HAR_WRITTEN: harWritten },
      root,
    );
    assert.equal(r.status, 1, r.stderr + r.stdout);
    assert.ok(fs.existsSync(harWritten), 'the stub really wrote its HAR into --dir');
    assert.ok(fs.existsSync(path.join(targetDir, 'home@900.json')), 'the stub wrote into --dir');
    assert.match(r.stderr, /with 1 surface map\(s\)/);
    assert.equal(fs.existsSync(path.join(targetDir, 'home@900.har')), false, 'the capture’s own HAR is removed');
    assert.equal(fs.existsSync(fixture), true, 'a nested HAR the capture did not write survives');
  } finally {
    rmTmp(root);
  }
});

test('styleproof-map: a --dir that is a file exits 2 and leaves the file alone (#1065)', () => {
  const root = mkTmp();
  try {
    const spec = path.join(root, 'e2e/styleproof.spec.ts');
    fs.mkdirSync(path.dirname(spec), { recursive: true });
    fs.writeFileSync(spec, '// fake spec');
    spawnSync('git', ['init', '-q'], { cwd: root });
    const notes = path.join(root, 'NOTES.txt');
    fs.writeFileSync(notes, 'kept\n');
    const r = run(
      MAP,
      ['--restore', '--sha', 'a'.repeat(40), '--spec', spec, '--dir', notes, '--base-dir', path.join(root, 'maps')],
      {},
      root,
    );
    assert.equal(r.status, 2, r.stderr + r.stdout);
    assert.match(r.stderr, /--dir .*NOTES\.txt is a file/);
    assert.equal(fs.readFileSync(notes, 'utf8'), 'kept\n');
  } finally {
    rmTmp(root);
  }
});

test('styleproof-map: an unreadable fatal marker is still fatal, never "no failure"', () => {
  const root = mkTmp();
  try {
    const spec = path.join(root, 'e2e/styleproof.spec.ts');
    fs.mkdirSync(path.dirname(spec), { recursive: true });
    fs.writeFileSync(spec, '// fake spec');
    spawnSync('git', ['init', '-q'], { cwd: root });
    const binDir = path.join(root, 'fake-bin');
    fs.mkdirSync(binDir);
    const fakePlaywright = path.join(binDir, 'playwright');
    // The marker exists but is not a readable regular file; every other signal says "tolerable".
    fs.writeFileSync(
      fakePlaywright,
      `#!/bin/sh
mkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/styleproof-surface-capture-failures"
touch "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/home@900.json"
printf '%s\\n' '{"key":"about@900","reason":"boom","kind":"capture"}' > "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/styleproof-surface-capture-failures/about@900.json"
printf '%s\\n' '{"title":"about @ 900","status":"failed"}' > "$STYLEPROOF_CAPTURE_OUTCOMES_DIR/about.json"
mkdir "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/styleproof-fatal-capture.flag"
exit 1
`,
    );
    fs.chmodSync(fakePlaywright, 0o755);
    const maps = path.join(root, 'maps');
    const targetDir = path.join(maps, 'base');
    const r = run(
      MAP,
      ['--spec', spec, '--dir', 'base', '--base-dir', maps, '--tolerate-surface-failures', '--no-upload'],
      { PATH: `${binDir}${path.delimiter}${process.env.PATH}` },
      root,
    );
    assert.equal(r.status, 1, r.stderr + r.stdout);
    assert.doesNotMatch(r.stderr, /publishing partial baseline/);
    assert.match(r.stderr, /fatal self-check failure.*unreadable fatal capture marker/i);
    assert.equal(fs.existsSync(targetDir), false, 'fatal capture output must be discarded');
  } finally {
    rmTmp(root);
  }
});

test('styleproof-map: tolerate off keeps non-zero exit when Playwright fails', () => {
  const root = mkTmp();
  try {
    const spec = path.join(root, 'e2e/styleproof.spec.ts');
    fs.mkdirSync(path.dirname(spec), { recursive: true });
    fs.writeFileSync(spec, '// fake spec');
    spawnSync('git', ['init', '-q'], { cwd: root });
    spawnSync('git', ['config', 'user.email', 't@test'], { cwd: root });
    spawnSync('git', ['config', 'user.name', 't'], { cwd: root });
    const binDir = path.join(root, 'fake-bin');
    fs.mkdirSync(binDir);
    const fakePlaywright = path.join(binDir, 'playwright');
    fs.writeFileSync(fakePlaywright, '#!/bin/sh\nexit 1\n');
    fs.chmodSync(fakePlaywright, 0o755);
    const maps = path.join(root, 'maps');
    const r = run(
      MAP,
      ['--spec', spec, '--dir', 'base', '--base-dir', maps, '--no-upload'],
      {
        PATH: `${binDir}${path.delimiter}${process.env.PATH}`,
      },
      root,
    );
    assert.equal(r.status, 1);
    assert.equal(fs.existsSync(path.join(maps, 'base', MAP_MANIFEST)), false);
  } finally {
    rmTmp(root);
  }
});

test('styleproof-map: head/default publishes partial then exits non-zero (Soft-pass HOLD)', () => {
  const root = mkTmp();
  try {
    const spec = path.join(root, 'e2e/styleproof.spec.ts');
    fs.mkdirSync(path.dirname(spec), { recursive: true });
    fs.writeFileSync(spec, '// fake spec');
    spawnSync('git', ['init', '-q'], { cwd: root });
    spawnSync('git', ['config', 'user.email', 't@test'], { cwd: root });
    spawnSync('git', ['config', 'user.name', 't'], { cwd: root });
    const binDir = path.join(root, 'fake-bin');
    fs.mkdirSync(binDir);
    const fakePlaywright = path.join(binDir, 'playwright');
    // Survivors + ledgered failures, NO tolerate flag — must publish then stay red.
    fs.writeFileSync(
      fakePlaywright,
      `#!/bin/sh
mkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR"
touch "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/home@900.json"
mkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/styleproof-surface-capture-failures"
printf '%s\\n' '{"key":"about@900","reason":"navigate timeout","kind":"capture"}' > "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/styleproof-surface-capture-failures/about@900.json"
printf '%s\\n' '{"title":"home @ 900","status":"passed"}' > "$STYLEPROOF_CAPTURE_OUTCOMES_DIR/home.json"
printf '%s\\n' '{"title":"about @ 900","status":"failed"}' > "$STYLEPROOF_CAPTURE_OUTCOMES_DIR/about.json"
exit 1
`,
    );
    fs.chmodSync(fakePlaywright, 0o755);
    const maps = path.join(root, 'maps');
    const r = run(
      MAP,
      ['--spec', spec, '--dir', 'head', '--base-dir', maps, '--no-upload'],
      {
        PATH: `${binDir}${path.delimiter}${process.env.PATH}`,
        STYLEPROOF_SHA: undefined,
        GITHUB_HEAD_SHA: undefined,
        GITHUB_BASE_SHA: undefined,
        GITHUB_EVENT_PATH: undefined,
        GITHUB_EVENT_NAME: undefined,
        GITHUB_SHA: undefined,
      },
      root,
    );
    assert.notEqual(r.status, 0, `Soft-pass HOLD: head partial must stay red, got ${r.status}\n${r.stderr}`);
    const manifestPath = path.join(maps, 'head', MAP_MANIFEST);
    assert.equal(fs.existsSync(manifestPath), true, `expected publishable partial manifest\n${r.stderr}`);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    assert.equal(manifest.surfaceCaptureFailures?.length, 1);
    assert.match(r.stderr, /partial/);
  } finally {
    rmTmp(root);
  }
});

test('styleproof-map: head/default refuses publish when a ledgered failure sits beside an unexplained one', () => {
  const root = mkTmp();
  try {
    const spec = path.join(root, 'e2e/styleproof.spec.ts');
    fs.mkdirSync(path.dirname(spec), { recursive: true });
    fs.writeFileSync(spec, '// fake spec');
    spawnSync('git', ['init', '-q'], { cwd: root });
    const binDir = path.join(root, 'fake-bin');
    fs.mkdirSync(binDir);
    const fakePlaywright = path.join(binDir, 'playwright');
    // One ledgered surface failure plus a failed coverage-ledger test: Soft-pass must not publish.
    fs.writeFileSync(
      fakePlaywright,
      `#!/bin/sh
mkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR"
touch "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/home@900.json"
mkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/styleproof-surface-capture-failures"
printf '%s\\n' '{"key":"about@900","reason":"navigate timeout","kind":"capture"}' > "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/styleproof-surface-capture-failures/about@900.json"
printf '%s\\n' '{"title":"about @ 900","status":"failed"}' > "$STYLEPROOF_CAPTURE_OUTCOMES_DIR/about.json"
printf '%s\\n' '{"title":"coverage ledger","status":"failed"}' > "$STYLEPROOF_CAPTURE_OUTCOMES_DIR/ledger.json"
exit 1
`,
    );
    fs.chmodSync(fakePlaywright, 0o755);
    const maps = path.join(root, 'maps');
    const r = run(
      MAP,
      ['--spec', spec, '--dir', 'head', '--base-dir', maps, '--no-upload'],
      {
        PATH: `${binDir}${path.delimiter}${process.env.PATH}`,
        STYLEPROOF_SHA: undefined,
        GITHUB_HEAD_SHA: undefined,
        GITHUB_BASE_SHA: undefined,
        GITHUB_EVENT_PATH: undefined,
        GITHUB_EVENT_NAME: undefined,
        GITHUB_SHA: undefined,
      },
      root,
    );
    assert.notEqual(r.status, 0, r.stderr);
    assert.equal(fs.existsSync(path.join(maps, 'head', MAP_MANIFEST)), false, r.stderr);
    assert.match(r.stderr, /failure the ledger does not explain: "coverage ledger" \(failed\)/);
  } finally {
    rmTmp(root);
  }
});

test('styleproof-map: head/default with survivors but NO ledger still refuses publish', () => {
  const root = mkTmp();
  try {
    const spec = path.join(root, 'e2e/styleproof.spec.ts');
    fs.mkdirSync(path.dirname(spec), { recursive: true });
    fs.writeFileSync(spec, '// fake spec');
    spawnSync('git', ['init', '-q'], { cwd: root });
    spawnSync('git', ['config', 'user.email', 't@test'], { cwd: root });
    spawnSync('git', ['config', 'user.name', 't'], { cwd: root });
    const binDir = path.join(root, 'fake-bin');
    fs.mkdirSync(binDir);
    const fakePlaywright = path.join(binDir, 'playwright');
    fs.writeFileSync(
      fakePlaywright,
      `#!/bin/sh
mkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR"
touch "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/home@900.json"
exit 1
`,
    );
    fs.chmodSync(fakePlaywright, 0o755);
    const maps = path.join(root, 'maps');
    const r = run(
      MAP,
      ['--spec', spec, '--dir', 'head', '--base-dir', maps, '--no-upload'],
      { PATH: `${binDir}${path.delimiter}${process.env.PATH}` },
      root,
    );
    assert.equal(r.status, 1, r.stderr + r.stdout);
    assert.equal(fs.existsSync(path.join(maps, 'head', MAP_MANIFEST)), false);
  } finally {
    rmTmp(root);
  }
});

/** A stub capture run that drives the real failure policy the way Playwright `retries: 1` does:
 *  `home@640` captures at once; `board@640` fails its first $BOARD_FAILED_ATTEMPTS attempt(s). */
function writeRetryingPlaywright(binDir) {
  const map = JSON.stringify(makeMap({ elements: { body: { tag: 'body' } } }));
  fs.mkdirSync(binDir, { recursive: true });
  const target = path.join(binDir, 'playwright');
  fs.writeFileSync(
    target,
    `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
(async () => {
  const { withSurfaceFailureTolerance } = await import(${JSON.stringify(pathToFileURL(SELF_CHECK).href)});
  const outDir = path.join(process.env.STYLEPROOF_BASEDIR, process.env.STYLEMAP_DIR);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(
    path.join(outDir, 'styleproof-coverage.json'),
    JSON.stringify({ version: 1, expected: ['board', 'home'], exclude: {}, determinism: 'self-checked' }),
  );
  const settings = { outDir, tolerateSurfaceFailures: false };
  const attempt = (key, fail, selfCheck = false) =>
    withSurfaceFailureTolerance(settings, key, async () => {
      if (selfCheck) throw new Error('styleproof self-check failed: board is non-deterministic');
      if (fail) throw new Error('page.goto: net::ERR_EMPTY_RESPONSE');
      fs.writeFileSync(path.join(outDir, key + '.json'), ${JSON.stringify(map)});
    });
  await attempt('home@640', false);
  let passed = false;
  const fatalRetry = process.env.BOARD_SELF_CHECK_RETRY === '1';
  for (let n = 1; n <= (fatalRetry ? 3 : 2) && !passed; n++) {
    passed = await attempt('board@640', n <= Number(process.env.BOARD_FAILED_ATTEMPTS ?? 0), fatalRetry && n === 2).then(
      () => true,
      () => false,
    );
  }
  if (fatalRetry) {
    const { readSurfaceCaptureFailures, readFatalCaptureFailure } = await import(${JSON.stringify(pathToFileURL(path.join(here, '..', 'dist', 'map-store.js')).href)});
    assert.equal(passed, true);
    assert.deepEqual(readSurfaceCaptureFailures(outDir), []);
    assert.match(readFatalCaptureFailure(outDir), /self-check failed/);
    console.error('retry captured successfully; failure ledger cleared; fatal marker survives');
  }
  // A retry overwrites the outcome, so a test that passes on retry reads as passed (Playwright: flaky, exit 0).
  fs.writeFileSync(
    path.join(process.env.STYLEPROOF_CAPTURE_OUTCOMES_DIR, 'board.json'),
    JSON.stringify({ title: 'board @ 640', status: passed ? 'passed' : 'failed' }),
  );
  process.exitCode = passed ? 0 : 1;
})();
`,
  );
  fs.chmodSync(target, 0o755);
}

for (const [label, failedAttempts, expected] of [
  ['passes on its Playwright retry is not ledgered', 1, { map: 0, ledger: undefined, diff: 0 }],
  ['fails on every attempt stays ledgered and blocks', 2, { map: 1, ledger: ['board@640'], diff: 1 }],
  ['fails capture, fails self-check, then captures still blocks', 1, { map: 1, fatal: true }],
]) {
  test(`styleproof-map: a surface that ${label}`, () => {
    const root = mkTmp();
    try {
      const spec = path.join(root, 'e2e/styleproof.spec.ts');
      fs.mkdirSync(path.dirname(spec), { recursive: true });
      fs.writeFileSync(spec, '// fake spec');
      spawnSync('git', ['init', '-q'], { cwd: root });
      const binDir = path.join(root, 'fake-bin');
      writeRetryingPlaywright(binDir);
      const maps = path.join(root, 'maps');
      const env = {
        PATH: `${binDir}${path.delimiter}${process.env.PATH}`,
        STYLEPROOF_SHA: undefined,
        GITHUB_HEAD_SHA: undefined,
        GITHUB_BASE_SHA: undefined,
        GITHUB_EVENT_PATH: undefined,
        GITHUB_EVENT_NAME: undefined,
        GITHUB_SHA: undefined,
      };
      const capture = (dir, extra = {}) =>
        run(MAP, ['--spec', spec, '--dir', dir, '--base-dir', maps, '--no-upload'], { ...env, ...extra }, root);
      const base = capture('base', {
        BOARD_FAILED_ATTEMPTS: String(failedAttempts),
        BOARD_SELF_CHECK_RETRY: expected.fatal ? '1' : undefined,
      });
      assert.equal(base.status, expected.map, base.stderr + base.stdout);
      if (expected.fatal) {
        assert.match(base.stderr, /retry captured successfully; failure ledger cleared; fatal marker survives/);
        assert.match(base.stderr, /fatal self-check failure; discarding/);
        assert.doesNotMatch(base.stderr + base.stdout, /wrote .* for|determinism proven|publishing partial baseline/i);
        assert.equal(fs.existsSync(path.join(maps, 'base')), false, 'fatal capture output must be discarded');
        return;
      }
      const head = capture('head');
      assert.equal(head.status, 0, head.stderr + head.stdout);
      // The head is the same app captured cleanly; only a real base gap may block it.
      const diff = run(DIFF, [path.join(maps, 'base'), path.join(maps, 'head')]);
      assert.equal(diff.status, expected.diff, diff.stderr + diff.stdout);
      assert.equal(/baseline capture failure/.test(diff.stdout), Boolean(expected.ledger), diff.stdout);
      const manifest = JSON.parse(fs.readFileSync(path.join(maps, 'base', MAP_MANIFEST), 'utf8'));
      assert.deepEqual(
        manifest.surfaceCaptureFailures?.map((f) => f.key),
        expected.ledger,
      );
    } finally {
      rmTmp(root);
    }
  });
}

test('diff CLI: partial base manifest with failures vs full head fails closed as exit 1', () => {
  const root = mkTmp();
  const baseSha = 'a'.repeat(40);
  const headSha = 'b'.repeat(40);
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');
  const m = makeMap({ elements: { body: { tag: 'body' } } });
  writeCapture(A, 'home@1280', m, null);
  writeCapture(B, 'home@1280', m, null);
  writeCapture(B, 'about@1280', m, null);
  writeManifest(A, baseSha, 'same-env-key', {
    surfaceCaptureFailures: [{ key: 'about@1280', reason: 'timeout on base', kind: 'capture' }],
  });
  writeManifest(B, headSha, 'same-env-key');
  const jsonPath = path.join(root, 'out.json');
  const r = run(DIFF, [A, B, '--json', jsonPath, '--expected-before-sha', baseSha, '--expected-after-sha', headSha]);
  assert.equal(r.status, 1, r.stderr + r.stdout);
  assert.match(r.stdout, /baseline capture failure/);
  assert.match(r.stdout, /not a base recapture failure/);
  assert.match(r.stdout, new RegExp(baseSha));
  assert.doesNotMatch(r.stdout, /about@1280: new surface/);
  const parsed = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  assert.deepEqual(parsed.baselineFailures, [{ key: 'about@1280', reason: 'capture_failed', sha: baseSha }]);
  assert.equal(parsed.surfaces.find((s) => s.surface === 'about@1280')?.missing, 'before');
  assert.equal(parsed.certifiesFully, false);
  rmTmp(root);
});

test('diff CLI: baseline failure receipt without a head surface still blocks a clean certification', () => {
  const root = mkTmp();
  const baseSha = 'a'.repeat(40);
  const headSha = 'b'.repeat(40);
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');
  const m = makeMap({ elements: { body: { tag: 'body' } } });
  writeCapture(A, 'home@1280', m, null);
  writeCapture(B, 'home@1280', m, null);
  writeManifest(A, baseSha, 'same-env-key', {
    surfaceCaptureFailures: [{ key: 'about@1280', reason: 'timeout on base', kind: 'capture' }],
  });
  writeManifest(B, headSha, 'same-env-key');
  const jsonPath = path.join(root, 'out.json');
  const r = run(DIFF, [A, B, '--json', jsonPath, '--expected-before-sha', baseSha, '--expected-after-sha', headSha]);
  assert.equal(r.status, 1, r.stderr + r.stdout);
  assert.doesNotMatch(r.stdout, /✓ 0 reviewable computed-style changes/);
  const parsed = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  assert.equal(parsed.partialBaseline, true);
  assert.equal(parsed.certifiesFully, false);
  rmTmp(root);
});

test('diff CLI: about@auto baseline failure vs about@1280 head is repair-base not exit 3', () => {
  const root = mkTmp();
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');
  const m = makeMap({ elements: { body: { tag: 'body' } } });
  writeCapture(A, 'home@1280', m, null);
  writeCapture(B, 'home@1280', m, null);
  writeCapture(B, 'about@1280', m, null);
  writeManifest(A, 'base-sha', 'same-env-key', {
    surfaceCaptureFailures: [{ key: 'about@auto', reason: 'viewport detection failed', kind: 'capture' }],
  });
  writeManifest(B, 'head-sha', 'same-env-key');
  const jsonPath = path.join(root, 'out.json');
  const r = run(DIFF, [A, B, '--json', jsonPath]);
  assert.equal(r.status, 1, r.stderr + r.stdout);
  assert.match(r.stdout, /not a base recapture failure/);
  assert.match(r.stdout, new RegExp(fixtureCommitSha('base-sha')));
  assert.doesNotMatch(r.stdout, /review before baselining/);
  assert.doesNotMatch(r.stdout, /about@1280: new surface/);
  const parsed = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  assert.deepEqual(parsed.baselineFailures, [
    { key: 'about@auto', reason: 'capture_failed', sha: fixtureCommitSha('base-sha') },
  ]);
  assert.deepEqual(parsed.explainedMissingBaselineSurfaces, ['about@1280']);
  assert.equal(parsed.partialBaseline, true);
  rmTmp(root);
});

test('diff CLI: greenfield sibling still exits 1 when another surface has @auto repair debt', () => {
  const root = mkTmp();
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');
  const m = makeMap({ elements: { body: { tag: 'body' } } });
  writeCapture(A, 'home@1280', m, null);
  writeCapture(B, 'home@1280', m, null);
  writeCapture(B, 'about@1280', m, null);
  writeCapture(B, 'pricing@1280', m, null);
  writeManifest(A, 'base-sha', 'same-env-key', {
    surfaceCaptureFailures: [{ key: 'about@auto', reason: 'viewport detection failed', kind: 'capture' }],
  });
  writeManifest(B, 'head-sha', 'same-env-key');
  const r = run(DIFF, [A, B]);
  assert.equal(r.status, 1, r.stderr + r.stdout);
  assert.match(r.stdout, /review before baselining/);
  assert.match(r.stdout, /not a base recapture failure/);
  const jsonPath = path.join(root, 'mixed.json');
  run(DIFF, [A, B, '--json', jsonPath]);
  const mixed = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  assert.equal(mixed.partialBaseline, true);
  assert.deepEqual(mixed.explainedMissingBaselineSurfaces, ['about@1280']);
  rmTmp(root);
});

test('diff CLI: manifest with zero maps still exit 2', () => {
  const root = mkTmp();
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');
  fs.mkdirSync(A, { recursive: true });
  writeManifest(A, 'base-sha', 'same-env-key', {
    surfaceCaptureFailures: [{ key: 'home@1280', reason: 'all failed', kind: 'capture' }],
  });
  writeCapture(B, 'home@1280', makeMap({ elements: { body: { tag: 'body' } } }), null);
  writeManifest(B, 'head-sha', 'same-env-key');
  const r = run(DIFF, [A, B]);
  assert.equal(r.status, 2);
  rmTmp(root);
});

test('styleproof-report surfaces baseline capture failure callout', () => {
  const root = mkTmp();
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');
  const out = path.join(root, 'report');
  const m = makeMap({ elements: { body: { tag: 'body' } } });
  writeCapture(A, 'home@1280', m, null);
  writeCapture(B, 'home@1280', m, null);
  writeCapture(B, 'about@1280', m, null);
  writeManifest(A, 'base-sha', 'same-env-key', {
    surfaceCaptureFailures: [{ key: 'about@1280', reason: 'base nav timeout', kind: 'capture' }],
  });
  writeManifest(B, 'head-sha', 'same-env-key');
  const r = run(REPORT, [A, B, '--out', out, '--layout', 'legacy']);
  assert.equal(r.status, 1, 'new surfaces make the report exit 1');
  const md = fs.readFileSync(path.join(out, 'report.md'), 'utf8');
  assert.match(md, /baseline capture failure/i);
  assert.match(md, /do not approve indefinitely/i);
  assert.match(md, /not a base recapture failure/i);
  assert.match(md, /not first adoption/);
  assert.match(md, new RegExp(fixtureCommitSha('base-sha')));
  rmTmp(root);
});

test('styleproof-report persists the complete bounded baseline-failure receipt without relabeling unrelated new surfaces', () => {
  const root = mkTmp();
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');
  const out = path.join(root, 'report');
  const m = makeMap({ elements: { body: { tag: 'body' } } });
  writeCapture(A, 'home@1280', m, null);
  writeCapture(B, 'home@1280', m, null);
  for (const key of ['new-a@1280', 'new-b@1280', 'new-c@1280']) writeCapture(B, key, m, null);
  const failures = ['failed-a@1280', 'failed-b@1280', 'failed-c@1280', 'failed-d@1280', 'failed-e@1280'].map((key) => ({
    key,
    reason: `private exception for ${key}`,
    kind: 'capture',
  }));
  writeManifest(A, 'base-sha', 'same-env-key', { surfaceCaptureFailures: failures });
  writeManifest(B, 'head-sha', 'same-env-key');

  const r = run(REPORT, [A, B, '--out', out, '--layout', 'legacy']);
  assert.equal(r.status, 1, r.stderr + r.stdout);
  const md = fs.readFileSync(path.join(out, 'report.md'), 'utf8');
  const json = JSON.parse(fs.readFileSync(path.join(out, 'report.json'), 'utf8'));

  assert.deepEqual(
    json.baselineFailures,
    failures.map(({ key }) => ({ key, reason: 'capture_failed', sha: fixtureCommitSha('base-sha') })),
  );
  assert.equal(json.partialBaseline, true);
  const diffPath = path.join(root, 'diff.json');
  const diff = run(DIFF, [A, B, '--json', diffPath]);
  assert.equal(diff.status, 1, diff.stderr + diff.stdout);
  const diffReceipt = JSON.parse(fs.readFileSync(diffPath, 'utf8'));
  assert.equal(diffReceipt.partialBaseline, true);
  assert.equal(diffReceipt.certifiesFully, false);
  assert.equal(json.surfaces.filter((surface) => surface.isNew === true).length, 3);
  assert.deepEqual(
    json.surfaces
      .filter((surface) => surface.isNew === true)
      .map((surface) => surface.surface)
      .sort(),
    ['new-a@1280', 'new-b@1280', 'new-c@1280'],
  );
  for (const { key } of failures) assert.match(md, new RegExp(key.replace('@', '@')));
  assert.match(md, /5 baseline capture failure\(s\)/i);
  assert.match(md, /3 new surface\(s\).*review.*first[- ]adoption/is);
  assert.doesNotMatch(md, /private exception/i);
  rmTmp(root);
});

test('styleproof-report marks only a matching failed baseline surface as repair debt', () => {
  const root = mkTmp();
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');
  const out = path.join(root, 'report');
  const m = makeMap({ elements: { body: { tag: 'body' } } });
  writeCapture(A, 'home@1280', m, null);
  writeCapture(B, 'home@1280', m, null);
  writeCapture(B, 'failed@1280', m, null);
  writeCapture(B, 'genuinely-new@1280', m, null);
  writeManifest(A, 'base-sha', 'same-env-key', {
    surfaceCaptureFailures: [{ key: 'failed@auto', reason: 'private viewport exception', kind: 'capture' }],
  });
  writeManifest(B, 'head-sha', 'same-env-key');

  const r = run(REPORT, [A, B, '--out', out, '--layout', 'legacy']);
  assert.equal(r.status, 1, r.stderr + r.stdout);
  assert.match(r.stdout, /1 new surface\(s\) with no baseline/);
  assert.doesNotMatch(r.stdout, /2 new surface\(s\)/);
  const md = fs.readFileSync(path.join(out, 'report.md'), 'utf8');
  const json = JSON.parse(fs.readFileSync(path.join(out, 'report.json'), 'utf8'));
  const failed = json.surfaces.find((surface) => surface.surface === 'failed@1280');
  const genuinelyNew = json.surfaces.find((surface) => surface.surface === 'genuinely-new@1280');

  assert.deepEqual(failed, {
    ...failed,
    isNew: false,
    baselineStatus: 'capture-failed',
  });
  assert.equal(genuinelyNew.isNew, true);
  assert.equal(genuinelyNew.baselineStatus, 'new');
  assert.match(md, /failed@1280.*baseline repair needed/is);
  assert.match(md, /genuinely-new@1280.*reviewable first-adoption surface/is);
  assert.doesNotMatch(md, /private viewport exception/i);
  rmTmp(root);
});

test('styleproof-report fails closed for repair debt without misreporting it as new', () => {
  const root = mkTmp();
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');
  const out = path.join(root, 'report');
  const m = makeMap({ elements: { body: { tag: 'body' } } });
  writeCapture(A, 'home@1280', m, null);
  writeCapture(B, 'home@1280', m, null);
  writeCapture(B, 'failed@1280', m, null);
  writeManifest(A, 'base-sha', 'same-env-key', {
    surfaceCaptureFailures: [{ key: 'failed@auto', reason: 'private exception', kind: 'capture' }],
  });
  writeManifest(B, 'head-sha', 'same-env-key');

  const r = run(REPORT, [A, B, '--out', out, '--layout', 'legacy']);
  assert.equal(r.status, 1, r.stderr + r.stdout);
  assert.match(r.stdout, /1 removed or baseline-repair-debt surface\(s\)/);
  assert.doesNotMatch(r.stdout, /new surface\(s\)/);
  rmTmp(root);
});

test('styleproof-report keeps large baseline-failure receipts inside the markdown display budget', () => {
  const root = mkTmp();
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');
  const out = path.join(root, 'report');
  const m = makeMap({ elements: { body: { tag: 'body' } } });
  writeCapture(A, 'home@1280', m, null);
  writeCapture(B, 'home@1280', m, null);
  const failures = Array.from({ length: 10_000 }, (_, index) => ({
    key: `failed-${String(index).padStart(5, '0')}@1280`,
    reason: 'private exception',
    kind: 'capture',
  }));
  writeManifest(A, 'base-sha', 'same-env-key', { surfaceCaptureFailures: failures });
  writeManifest(B, 'head-sha', 'same-env-key');

  generateStyleMapReport({ beforeDir: A, afterDir: B, outDir: out, maxReportBytes: 400_000 });
  const md = fs.readFileSync(path.join(out, 'report.md'), 'utf8');
  const json = JSON.parse(fs.readFileSync(path.join(out, 'report.json'), 'utf8'));
  assert.ok(Buffer.byteLength(md) <= 400_000, `markdown bytes: ${Buffer.byteLength(md)}`);
  assert.match(md, /display budget/);
  assert.match(md, /full bounded identities are in report\.json/);
  assert.equal(json.baselineFailures.length, failures.length);
  assert.deepEqual(json.baselineFailures[0], {
    key: 'failed-00000@1280',
    reason: 'capture_failed',
    sha: fixtureCommitSha('base-sha'),
  });
  assert.deepEqual(json.baselineFailures.at(-1), {
    key: 'failed-09999@1280',
    reason: 'capture_failed',
    sha: fixtureCommitSha('base-sha'),
  });
  rmTmp(root);
});

test('styleproof-report treats maxReportBytes as a strict UTF-8 ceiling for every report shape', () => {
  const cases = [
    { budget: 0, kind: 'empty' },
    { budget: 1, kind: 'empty' },
    { budget: 64, kind: 'one-sided' },
    { budget: 64, kind: 'changed' },
    { budget: 256, kind: 'unicode' },
  ];
  for (const { budget, kind } of cases) {
    const root = mkTmp();
    const A = path.join(root, 'a');
    const B = path.join(root, 'b');
    const out = path.join(root, 'report');
    const baseText = kind === 'unicode' ? 'é'.repeat(40) : 'before';
    const headText = kind === 'unicode' ? '界'.repeat(40) : 'after';
    const base = makeMap({ elements: { body: { tag: 'body' }, 'body > p': { tag: 'p', text: baseText } } });
    const head =
      kind === 'one-sided'
        ? makeMap({
            elements: {
              body: { tag: 'body' },
              'body > p': { tag: 'p', text: baseText },
              'body > aside': { tag: 'aside', text: headText },
            },
          })
        : kind === 'changed' || kind === 'unicode'
          ? makeMap({ elements: { body: { tag: 'body' }, 'body > p': { tag: 'p', text: headText } } })
          : base;
    writeCapture(A, 'home@1280', base, null);
    writeCapture(B, 'home@1280', head, null);
    writeManifest(A, 'base-sha', 'same-env-key');
    writeManifest(B, 'head-sha', 'same-env-key');

    generateStyleMapReport({ beforeDir: A, afterDir: B, outDir: out, includeContent: true, maxReportBytes: budget });
    const md = fs.readFileSync(path.join(out, 'report.md'), 'utf8');
    assert.ok(
      Buffer.byteLength(md, 'utf8') <= budget,
      `${kind} report used ${Buffer.byteLength(md, 'utf8')} of ${budget} bytes`,
    );
    rmTmp(root);
  }
});

test('styleproof-report never echoes untrusted baseline failure details', () => {
  const root = mkTmp();
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');
  const out = path.join(root, 'report');
  const marker = 'PRIVATE-BASELINE-FAILURE-MARKER';
  const m = makeMap({ elements: { body: { tag: 'body' } } });
  writeCapture(A, 'home@1280', m, null);
  writeCapture(B, 'home@1280', m, null);
  writeManifest(A, 'base-sha', 'same-env-key', {
    surfaceCaptureFailures: [{ key: `home@1280-${marker}`, reason: `**pwned** <script> ${marker}`, kind: 'capture' }],
  });
  writeManifest(B, 'head-sha', 'same-env-key');
  run(REPORT, [A, B, '--out', out, '--layout', 'legacy']);
  const md = fs.readFileSync(path.join(out, 'report.md'), 'utf8');
  const json = fs.readFileSync(path.join(out, 'report.json'), 'utf8');
  assert.match(md, /baseline capture failure/i);
  assert.doesNotMatch(md, /<script>|PRIVATE-BASELINE-FAILURE-MARKER|pwned/i);
  assert.doesNotMatch(json, /<script>|PRIVATE-BASELINE-FAILURE-MARKER|pwned/i);
  assert.match(json, /capture-[0-9a-f]{12}/);
  rmTmp(root);
});

test('styleproof-report on the default layout states the partial baseline in report.md and report.html', () => {
  const root = mkTmp();
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');
  const out = path.join(root, 'report');
  const m = makeMap({ elements: { body: { tag: 'body' } } });
  writeCapture(A, 'home@1280', m, null);
  writeCapture(B, 'home@1280', m, null);
  writeCapture(B, 'failed@1280', m, null);
  writeCapture(B, 'genuinely-new@1280', m, null);
  writeManifest(A, 'base-sha', 'same-env-key', {
    surfaceCaptureFailures: [
      { key: 'failed@auto', reason: 'private viewport exception', kind: 'capture' },
      { key: 'other@1280', reason: 'private exception', kind: 'capture' },
    ],
  });
  writeManifest(B, 'head-sha', 'same-env-key');

  // No --layout: this is the report a user gets by default.
  const r = run(REPORT, [A, B, '--out', out]);
  assert.equal(r.status, 1, r.stderr + r.stdout);
  const md = fs.readFileSync(path.join(out, 'report.md'), 'utf8');
  const html = fs.readFileSync(path.join(out, 'report.html'), 'utf8');
  const sha = fixtureCommitSha('base-sha');

  assert.match(
    md,
    /^> ⚠ UNVERIFIED DIAGNOSTIC: source binding was not verified\. StyleProof was not told which commits these captures came from, so this report certifies nothing\.\n/,
  );
  assert.match(
    html,
    /<main>\n<blockquote>⚠ UNVERIFIED DIAGNOSTIC: source binding was not verified\. StyleProof was not told which commits these captures came from, so this report certifies nothing\.<\/blockquote>/,
  );
  assert.ok(
    md.includes(
      `⚠️ **2 surfaces failed to capture on the base:** \`failed@auto\` at \`${sha}\`, \`other@1280\` at \`${sha}\`.`,
    ),
    md,
  );
  assert.ok(
    html.includes(
      `<strong>2 surfaces failed to capture on the base:</strong> <code>failed@auto</code> at <code>${sha}</code>, <code>other@1280</code> at <code>${sha}</code>.`,
    ),
  );
  assert.match(md, /^### `failed@1280` · baseline repair needed ⚠️$/m);
  assert.match(html, /<h3><code>failed@1280<\/code> · baseline repair needed ⚠️<\/h3>/);
  assert.match(md, /^### `genuinely-new@1280` · new surface/m);
  assert.doesNotMatch(md, /genuinely-new@1280` · baseline repair needed/);
  assert.doesNotMatch(md + html, /private (?:viewport )?exception/i);
  rmTmp(root);
});

test('styleproof-report on the default layout never echoes an untrusted baseline failure name', () => {
  const root = mkTmp();
  const A = path.join(root, 'a');
  const B = path.join(root, 'b');
  const out = path.join(root, 'report');
  const marker = 'PRIVATE-BASELINE-FAILURE-MARKER';
  const m = makeMap({ elements: { body: { tag: 'body' } } });
  writeCapture(A, 'home@1280', m, null);
  writeCapture(B, 'home@1280', m, null);
  writeManifest(A, 'base-sha', 'same-env-key', {
    surfaceCaptureFailures: [{ key: `home@1280-${marker}`, reason: `**pwned** <script> ${marker}`, kind: 'capture' }],
  });
  writeManifest(B, 'head-sha', 'same-env-key');
  run(REPORT, [A, B, '--out', out]);
  const md = fs.readFileSync(path.join(out, 'report.md'), 'utf8');
  const html = fs.readFileSync(path.join(out, 'report.html'), 'utf8');
  const json = fs.readFileSync(path.join(out, 'report.json'), 'utf8');
  // The failure is still stated, under a sanitised name.
  assert.match(md, /⚠️ \*\*1 surface failed to capture on the base:\*\* `capture-[0-9a-f]{12}` at /);
  assert.match(
    html,
    /<strong>1 surface failed to capture on the base:<\/strong> <code>capture-[0-9a-f]{12}<\/code> at /,
  );
  for (const text of [md, html, json]) assert.doesNotMatch(text, /PRIVATE-BASELINE-FAILURE-MARKER|pwned|<script> /i);
  // report.json keeps the failure, under the same sanitised name the human reports show.
  const shown = md.match(/`(capture-[0-9a-f]{12})`/)[1];
  assert.ok(html.includes(`<code>${shown}</code>`));
  const parsed = JSON.parse(json);
  assert.equal(parsed.baselineFailures.length, 1);
  assert.equal(parsed.baselineFailures[0].key, shown);
  rmTmp(root);
});

test('styleproof-ci passes tolerate only on cold base capture args', () => {
  const src = fs.readFileSync(CI, 'utf8');
  assert.match(src, /--tolerate-surface-failures/);
  const headCapture = src.match(/'head capture'[\s\S]*?writeOutputs\(baseCaptureFailed\);/);
  assert.ok(headCapture, 'head capture block');
  assert.doesNotMatch(headCapture[0], /tolerate-surface-failures/);
  assert.match(src, /isPublishablePartial/);
  assert.match(src, /Soft-pass HOLD/);
});

test('styleproof-map help documents tolerate is baseline-only and CI head never enables it', () => {
  const help = run(MAP, ['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /never on head/);
});

test('action.yml documents partial baseline vs DEGRADED_BASELINE', () => {
  const action = fs.readFileSync(path.join(here, '..', 'action.yml'), 'utf8');
  assert.match(action, /Partial baselines with tolerated per-surface failures keep this false/);
  assert.match(action, /PARTIAL_BASELINE/);
  assert.match(action, /Block on partial baseline/);
  assert.match(action, /explainedMissingBaselineSurfaces/);
  assert.doesNotMatch(
    action.match(/- name: Block on partial baseline[\s\S]*?(?=\n\s{4}- name:)/)?.[0] ?? '',
    /require-approval/,
  );
});
