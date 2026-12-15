import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { COVERAGE_LEDGER } from '../dist/coverage.js';
import { makeMap, mkTmp, rmTmp, readSpawnedJson, spawnSyncBounded as spawnSync, writeCapture } from './helpers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIFF = path.join(ROOT, 'bin/styleproof-diff.mjs');
const REPORT = path.join(ROOT, 'bin/styleproof-report.mjs');
const BASE_SHA = 'a'.repeat(40);
const HEAD_SHA = 'b'.repeat(40);

function stampManifest(dir, sha) {
  fs.writeFileSync(
    path.join(dir, 'styleproof-manifest.json'),
    JSON.stringify({
      version: 1,
      packageVersion: 'test',
      sha,
      dirty: false,
      spec: 'e2e/styleproof.spec.ts',
      specHash: '1'.repeat(64),
      platform: process.platform,
      arch: process.arch,
      nodeMajor: process.versions.node.split('.')[0],
      screenshots: true,
      har: false,
      compatibilityKey: '0000000000000000',
      createdAt: '2026-01-01T00:00:00.000Z',
    }),
  );
  fs.writeFileSync(
    path.join(dir, COVERAGE_LEDGER),
    JSON.stringify({ version: 1, expected: ['home'], exclude: {}, determinism: 'self-checked' }),
  );
}

function fixture({ beforeState, afterState, beforeColor = 'black', afterColor = beforeColor }) {
  const root = mkTmp('styleproof-product-state-cli-');
  const before = path.join(root, 'before');
  const after = path.join(root, 'after');
  const map = (color, productState) => ({
    ...makeMap({
      elements: {
        'body > button:nth-child(1)': { tag: 'button', style: { color } },
      },
    }),
    ...(productState === undefined ? {} : { metadata: { productState } }),
  });
  writeCapture(before, 'home@1280', map(beforeColor, beforeState), null);
  writeCapture(after, 'home@1280', map(afterColor, afterState), null);
  stampManifest(before, BASE_SHA);
  stampManifest(after, HEAD_SHA);
  return { root, before, after };
}

function runDiff(fixture, extra = []) {
  const json = path.join(fixture.root, `diff-${extra.length}.json`);
  const result = spawnSync(
    process.execPath,
    [
      DIFF,
      fixture.before,
      fixture.after,
      '--json',
      json,
      '--expected-before-sha',
      BASE_SHA,
      '--expected-after-sha',
      HEAD_SHA,
      ...extra,
    ],
    { cwd: fixture.root, encoding: 'utf8' },
  );
  return { ...result, json: readSpawnedJson(json, result) };
}

function runDiffRaw(fixture, extra = []) {
  return spawnSync(process.execPath, [DIFF, fixture.before, fixture.after, ...extra], {
    cwd: fixture.root,
    encoding: 'utf8',
  });
}

test('diff CLI labels an unbound clean comparison as diagnostic rather than certified success', () => {
  const capture = fixture({});
  try {
    const result = runDiffRaw(capture);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.match(result.stdout, /UNVERIFIED DIAGNOSTIC/i);
    assert.doesNotMatch(result.stdout, /✓ 0 reviewable computed-style changes/);
  } finally {
    rmTmp(capture.root);
  }
});

// Exit 0 stays for the unbound local / design-vs-build two-directory forms (they carry
// no trusted SHAs), but every surface must say it is not certification — the audit
// trail used to record `certified — no reviewable changes` for an unbound run.
test('diff CLI says an unbound exit 0 is not certified in output, --json, audit trail, and --help', () => {
  const capture = fixture({});
  try {
    const json = path.join(capture.root, 'unbound.json');
    const result = runDiffRaw(capture, ['--json', json]);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.match(result.stdout, /not certified: unbound/);
    assert.equal(JSON.parse(fs.readFileSync(json, 'utf8')).certifiesFully, false);
    const audit = JSON.parse(fs.readFileSync(path.join(capture.root, 'styleproof-audit.json'), 'utf8'));
    assert.equal(audit.trustDecision.exitCode, 0);
    assert.match(audit.trustDecision.exitReason, /^not certified: unbound/);
    const help = runDiffRaw(capture, ['--help']);
    assert.match(help.stdout, /certified only when source-bound/);
  } finally {
    rmTmp(capture.root);
  }
});

test('report CLI labels unbound clean output and durable markdown as unverified diagnostics', () => {
  const capture = fixture({});
  try {
    const out = path.join(capture.root, 'report-unverified');
    const result = spawnSync(
      process.execPath,
      [REPORT, capture.before, capture.after, '--out', out, '--layout', 'legacy'],
      {
        cwd: capture.root,
        encoding: 'utf8',
      },
    );
    assert.equal(result.status, 1, result.stderr || result.stdout);
    assert.match(result.stdout, /UNVERIFIED DIAGNOSTIC/i);
    assert.doesNotMatch(result.stdout, /✓ no reviewable/i);
    const markdown = fs.readFileSync(path.join(out, 'report.md'), 'utf8');
    assert.match(markdown, /UNVERIFIED DIAGNOSTIC/i);
    assert.doesNotMatch(markdown, /✓ No reviewable computed-style changes/);
  } finally {
    rmTmp(capture.root);
  }
});

test('diff CLI binds capture manifests to explicit trusted source SHAs before diffing', () => {
  const capture = fixture({});
  try {
    const matching = runDiffRaw(capture, ['--expected-before-sha', BASE_SHA, '--expected-after-sha', HEAD_SHA]);
    assert.equal(matching.status, 0, matching.stderr || matching.stdout);

    const stale = runDiffRaw(capture, ['--expected-before-sha', BASE_SHA, '--expected-after-sha', 'c'.repeat(40)]);
    assert.equal(stale.status, 2, stale.stderr || stale.stdout);
    assert.match(stale.stderr, /after capture source does not match the trusted SHA/i);

    for (const partial of [
      ['--expected-before-sha', BASE_SHA],
      ['--expected-after-sha', HEAD_SHA],
    ]) {
      const result = runDiffRaw(capture, partial);
      assert.equal(result.status, 2, result.stderr || result.stdout);
      assert.match(result.stderr, /must be supplied together/i);
    }
  } finally {
    rmTmp(capture.root);
  }
});

test('diff and report independently emit the same canonical source-binding receipt', () => {
  const capture = fixture({});
  const out = path.join(capture.root, 'report');
  try {
    const diff = runDiff(capture);
    assert.equal(diff.status, 0, diff.stderr || diff.stdout);
    assert.deepEqual(diff.json.sourceBinding, {
      status: 'bound',
      compatibility: 'matched',
      before: { expected: BASE_SHA, observed: BASE_SHA, result: 'matched' },
      after: { expected: HEAD_SHA, observed: HEAD_SHA, result: 'matched' },
    });
    assert.equal(diff.json.evidenceBinding.version, 1);
    assert.equal(diff.json.evidenceBinding.before.mapCount, 1);
    assert.equal(diff.json.evidenceBinding.after.mapCount, 1);
    assert.match(diff.json.evidenceBinding.before.digest, /^[0-9a-f]{64}$/);

    const reportArgs = [
      REPORT,
      capture.before,
      capture.after,
      '--out',
      out,
      '--layout',
      'legacy',
      '--expected-before-sha',
      BASE_SHA,
      '--expected-after-sha',
      HEAD_SHA,
    ];
    const report = spawnSync(process.execPath, reportArgs, { cwd: capture.root, encoding: 'utf8' });
    // #475: a fully bound, clean compare is green in BOTH tools. Until the
    // release-confidence layer was deleted, styleproof-diff exited 0 here while
    // styleproof-report exited 1 on the same two directories.
    assert.equal(report.status, 0, report.stderr || report.stdout);
    assert.match(report.stdout, /✓ no reviewable computed-style changes/);
    const reportJson = JSON.parse(fs.readFileSync(path.join(out, 'report.json'), 'utf8'));
    assert.deepEqual(reportJson.sourceBinding, diff.json.sourceBinding);
    assert.deepEqual(reportJson.evidenceBinding, diff.json.evidenceBinding);

    writeCapture(
      capture.after,
      'home@1280',
      makeMap({ elements: { 'body > button:nth-child(1)': { tag: 'button', style: { color: 'blue' } } } }),
      null,
    );
    const swappedMapOut = path.join(capture.root, 'swapped-map-report');
    const swappedMap = spawnSync(
      process.execPath,
      reportArgs.map((argument) => (argument === out ? swappedMapOut : argument)),
      { cwd: capture.root, encoding: 'utf8' },
    );
    assert.equal(swappedMap.status, 1, swappedMap.stderr || swappedMap.stdout);
    const swappedMapJson = JSON.parse(fs.readFileSync(path.join(swappedMapOut, 'report.json'), 'utf8'));
    assert.notDeepEqual(swappedMapJson.evidenceBinding, diff.json.evidenceBinding);

    for (const partial of [
      ['--expected-before-sha', BASE_SHA],
      ['--expected-after-sha', HEAD_SHA],
      ['--expected-before-sha='],
      ['--expected-after-sha='],
    ]) {
      const partialReport = spawnSync(
        process.execPath,
        [
          REPORT,
          capture.before,
          capture.after,
          '--out',
          path.join(capture.root, 'partial-report'),
          '--layout',
          'legacy',
          ...partial,
        ],
        { cwd: capture.root, encoding: 'utf8' },
      );
      assert.equal(partialReport.status, 2, partialReport.stderr || partialReport.stdout);
      assert.match(partialReport.stderr, /must be supplied together|requires a full lowercase/i);
    }

    stampManifest(capture.after, 'c'.repeat(40));
    const swapped = spawnSync(process.execPath, reportArgs, { cwd: capture.root, encoding: 'utf8' });
    assert.equal(swapped.status, 2, swapped.stderr || swapped.stdout);
    assert.match(swapped.stderr, /after capture source does not match the trusted SHA/i);
  } finally {
    rmTmp(capture.root);
  }
});

test('diff CLI fails closed on malformed manifests and mismatched compatibility contracts', () => {
  const malformed = fixture({});
  try {
    fs.writeFileSync(path.join(malformed.after, 'styleproof-manifest.json'), '{}');
    const result = runDiffRaw(malformed);
    assert.equal(result.status, 2, result.stderr || result.stdout);
    assert.match(result.stderr, /invalid styleproof-manifest\.json/i);
  } finally {
    rmTmp(malformed.root);
  }

  const incompatible = fixture({});
  try {
    const afterManifestPath = path.join(incompatible.after, 'styleproof-manifest.json');
    const afterManifest = JSON.parse(fs.readFileSync(afterManifestPath, 'utf8'));
    afterManifest.compatibilityKey = '1111111111111111';
    fs.writeFileSync(afterManifestPath, JSON.stringify(afterManifest));
    const result = runDiffRaw(incompatible);
    assert.equal(result.status, 2, result.stderr || result.stdout);
    assert.match(result.stderr, /different capture compatibility/i);
  } finally {
    rmTmp(incompatible.root);
  }
});

test('diff CLI certifies matching explicit identity and emits bounded comparison receipts', () => {
  const state = { id: 'home-ready', revision: 'fixture-v2' };
  const capture = fixture({ beforeState: state, afterState: state });
  const result = runDiff(capture, ['--require-state-identity']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.deepEqual(result.json.comparison, {
    status: 'comparable',
    requireStateIdentity: true,
    blocksCertification: false,
    counts: {
      comparable: 1,
      incomparable: 0,
      unproven: 0,
      notRequired: 0,
      requiredUnproven: 0,
      globalRequiredUnproven: 0,
    },
  });
  assert.deepEqual(result.json.comparability, [
    { surface: 'home@1280', status: 'comparable', required: true, reason: 'explicit-state-match' },
  ]);
  assert.equal(result.json.certifiesFully, true);
  rmTmp(capture.root);
});

test('diff CLI keeps pairs with no product-state declared compatible unless state identity is required', () => {
  const capture = fixture({});
  const legacy = runDiff(capture);
  assert.equal(legacy.status, 0, legacy.stderr || legacy.stdout);
  assert.equal(legacy.json.comparison.status, 'unproven');
  assert.equal(legacy.json.comparison.blocksCertification, false);
  assert.equal(legacy.json.certifiesFully, true);

  const strict = runDiff(capture, ['--require-state-identity']);
  assert.equal(strict.status, 1, strict.stderr || strict.stdout);
  assert.equal(strict.json.comparison.status, 'unproven');
  assert.equal(strict.json.comparison.blocksCertification, true);
  assert.equal(strict.json.comparison.counts.globalRequiredUnproven, 1);
  assert.equal(strict.json.certifiesFully, false);
  assert.match(strict.stdout, /product-state identity unproven|state identity unproven/i);
  rmTmp(capture.root);
});

test('diff CLI makes explicit mismatch non-certifying and never prints it as approval evidence', () => {
  const capture = fixture({
    beforeState: { id: 'home-loading', revision: 'fixture-v2' },
    afterState: { id: 'home-ready', revision: 'fixture-v2' },
    beforeColor: 'black',
    afterColor: 'red',
  });
  const result = runDiff(capture);
  assert.equal(result.status, 1, result.stderr || result.stdout);
  assert.equal(result.json.counts.style, 1, 'raw detector evidence remains diagnostic');
  assert.equal(result.json.reviewableCounts.style, 0);
  assert.equal(result.json.comparison.status, 'incomparable');
  assert.equal(result.json.comparison.blocksCertification, true);
  assert.equal(result.json.certifiesFully, false);
  assert.match(result.stdout, /incomparable|different declared product states/i);
  assert.doesNotMatch(result.stdout, /body > button/, 'suppressed raw findings must not look approvable');
  rmTmp(capture.root);
});

test('diff CLI makes asymmetric identity required-unproven even without the global flag', () => {
  const capture = fixture({ afterState: { id: 'home-ready', revision: 'fixture-v2' }, afterColor: 'red' });
  const result = runDiff(capture);
  assert.equal(result.status, 1, result.stderr || result.stdout);
  assert.equal(result.json.comparison.counts.requiredUnproven, 1);
  assert.equal(result.json.reviewableCounts.style, 0);
  assert.equal(result.json.certifiesFully, false);
  rmTmp(capture.root);
});

// An empty ledger in the working directory arms the legacy-pair gate, as a consumer's
// committed `styleproof.product-state.json` does; the pair below is on no record.
function armUndeclaredLedger(capture) {
  fs.writeFileSync(path.join(capture.root, 'styleproof.product-state.json'), '{}\n');
}

test('unbound diff CLI lists the changed properties of a pair with no product-state declared under the non-certifying banner', () => {
  const capture = fixture({ beforeColor: 'rgb(214, 228, 232)', afterColor: 'rgb(200, 228, 232)' });
  armUndeclaredLedger(capture);
  try {
    const json = path.join(capture.root, 'diagnostic.json');
    const result = runDiffRaw(capture, ['--json', json]);
    assert.equal(result.status, 1, result.stderr || result.stdout);
    assert.match(result.stdout, /pair with no product-state declared: home@1280/);
    assert.match(result.stdout, /color: rgb\(214, 228, 232\) → rgb\(200, 228, 232\)/);
    const receipt = JSON.parse(fs.readFileSync(json, 'utf8'));
    assert.equal(receipt.certifiesFully, false);
    assert.equal(receipt.comparison.blocksCertification, true);
    assert.equal(receipt.reviewableCounts.style, 0, 'advisory listing is not reviewable approval evidence');
  } finally {
    rmTmp(capture.root);
  }
});

test('unbound report lists a pair with no product-state declared advisory-only, never as reviewable evidence', () => {
  const capture = fixture({ beforeColor: 'rgb(214, 228, 232)', afterColor: 'rgb(200, 228, 232)' });
  armUndeclaredLedger(capture);
  try {
    const out = path.join(capture.root, 'report-advisory');
    const result = spawnSync(
      process.execPath,
      [REPORT, capture.before, capture.after, '--out', out, '--layout', 'legacy', '--include-layout-noise'],
      { cwd: capture.root, encoding: 'utf8' },
    );
    assert.equal(result.status, 1, result.stderr || result.stdout);
    const markdown = fs.readFileSync(path.join(out, 'report.md'), 'utf8');
    assert.doesNotMatch(markdown, /legacy/i);
    assert.match(markdown, /Product-state identity unproven\*\* \(pair with no product-state declared\)/);
    assert.match(markdown, /\| `color` \| `#d6e4e8` \| `#c8e4e8` \|/);
    const reportJson = JSON.parse(fs.readFileSync(path.join(out, 'report.json'), 'utf8'));
    assert.equal(reportJson.comparison.blocksCertification, true);
    assert.equal(reportJson.comparison.hasReviewableEvidence, false);
    assert.deepEqual(reportJson.reportConsistency, { ok: true, reason: 'aligned' });
  } finally {
    rmTmp(capture.root);
  }
});

test('--require-state-identity keeps an unbound pair with no product-state declared non-certifying with exit 1', () => {
  const capture = fixture({ beforeColor: 'rgb(214, 228, 232)', afterColor: 'rgb(200, 228, 232)' });
  armUndeclaredLedger(capture);
  try {
    const json = path.join(capture.root, 'strict.json');
    const diff = runDiffRaw(capture, ['--require-state-identity', '--json', json]);
    assert.equal(diff.status, 1, diff.stderr || diff.stdout);
    const receipt = JSON.parse(fs.readFileSync(json, 'utf8'));
    assert.equal(receipt.certifiesFully, false);
    assert.equal(receipt.comparison.blocksCertification, true);

    const out = path.join(capture.root, 'report-strict');
    const report = spawnSync(
      process.execPath,
      [REPORT, capture.before, capture.after, '--out', out, '--layout', 'legacy', '--require-state-identity'],
      { cwd: capture.root, encoding: 'utf8' },
    );
    assert.equal(report.status, 1, report.stderr || report.stdout);
    const reportJson = JSON.parse(fs.readFileSync(path.join(out, 'report.json'), 'utf8'));
    assert.equal(reportJson.comparison.blocksCertification, true);
    assert.notEqual(reportJson.sourceBinding.status, 'bound');
  } finally {
    rmTmp(capture.root);
  }
});

test('unbound diff and report keep a pair with no product-state declared hidden when it is a failing critical obligation', () => {
  const capture = fixture({ beforeColor: 'rgb(214, 228, 232)', afterColor: 'rgb(200, 228, 232)' });
  armUndeclaredLedger(capture);
  fs.writeFileSync(
    path.join(capture.root, 'styleproof.critical-states.json'),
    JSON.stringify({ home: { owner: 'checkout team', reason: 'release-blocking state' } }),
  );
  try {
    const diff = runDiffRaw(capture);
    assert.equal(diff.status, 1, diff.stderr || diff.stdout);
    assert.doesNotMatch(diff.stdout, /rgb\(200, 228, 232\)/);

    const out = path.join(capture.root, 'report-critical');
    const report = spawnSync(
      process.execPath,
      [REPORT, capture.before, capture.after, '--out', out, '--layout', 'legacy'],
      {
        cwd: capture.root,
        encoding: 'utf8',
      },
    );
    assert.equal(report.status, 1, report.stderr || report.stdout);
    assert.doesNotMatch(fs.readFileSync(path.join(out, 'report.md'), 'utf8'), /#c8e4e8/);
  } finally {
    rmTmp(capture.root);
  }
});

test('source-bound diff and report keep a pair with no product-state declared fail-closed and unlisted', () => {
  const capture = fixture({ beforeColor: 'rgb(214, 228, 232)', afterColor: 'rgb(200, 228, 232)' });
  armUndeclaredLedger(capture);
  try {
    const diff = runDiff(capture);
    assert.equal(diff.status, 1, diff.stderr || diff.stdout);
    assert.doesNotMatch(diff.stdout, /body > button/);
    assert.equal(diff.json.certifiesFully, false);

    const out = path.join(capture.root, 'report-bound');
    const report = spawnSync(
      process.execPath,
      [
        REPORT,
        capture.before,
        capture.after,
        '--out',
        out,
        '--layout',
        'legacy',
        '--expected-before-sha',
        BASE_SHA,
        '--expected-after-sha',
        HEAD_SHA,
      ],
      { cwd: capture.root, encoding: 'utf8' },
    );
    assert.equal(report.status, 1, report.stderr || report.stdout);
    const markdown = fs.readFileSync(path.join(out, 'report.md'), 'utf8');
    assert.doesNotMatch(markdown, /rgb\(200, 228, 232\)|#c8e4e8/);
  } finally {
    rmTmp(capture.root);
  }
});
test('strict height evidence compares only paired viewport heights and supports legacy maps', (t) => {
  const state = { id: 'home', revision: 'v1' };
  const pair = fixture({ beforeState: state, afterState: state });
  t.after(() => rmTmp(pair.root));
  const write = (dir, viewport) =>
    writeCapture(dir, 'home@1280', { ...makeMap(), metadata: { productState: state }, viewport }, null);
  const tall = { width: 1280, height: 844 };
  const short = { width: 1280, height: 650 };
  for (const [before, after] of [
    [tall, short],
    [short, tall],
  ]) {
    write(pair.before, before);
    write(pair.after, after);
    const blocked = runDiff(pair);
    assert.equal(blocked.status, 2);
    assert.equal(blocked.json.certifiesFully, false);
    assert.equal(blocked.json.status, 'incomplete-evidence');
    assert.match(blocked.stderr, /INCOMPLETE EVIDENCE.*viewport heights differ/);
    assert.equal(runDiffRaw(pair, ['--require-state-identity']).status, 2);
    assert.equal(runDiffRaw(pair).status, 0);
  }
  for (const [before, after] of [
    [undefined, undefined],
    [tall, undefined],
    [undefined, short],
    [short, short],
    [tall, { ...tall, documentHeight: 1300 }],
    [tall, { ...tall, screenshotHeight: 2200 }],
  ]) {
    write(pair.before, before);
    write(pair.after, after);
    const restored = runDiff(pair, ['--require-state-identity']);
    assert.equal(restored.status, 0, restored.stderr);
    assert.equal(restored.json.certifiesFully, true);
  }
});

test('--require-viewport blocks missing dimensions on either side and clears seeded success', (t) => {
  const state = { id: 'home', revision: 'v1' };
  const pair = fixture({ beforeState: state, afterState: state });
  t.after(() => rmTmp(pair.root));
  const viewport = { width: 1280, height: 844 };
  const write = (dir, dimensions) =>
    writeCapture(dir, 'home@1280', { ...makeMap(), metadata: { productState: state }, viewport: dimensions }, null);
  const strict = ['--require-viewport'];
  for (const missing of [[pair.before], [pair.after], [pair.before, pair.after]]) {
    write(pair.before, viewport);
    write(pair.after, viewport);
    assert.equal(runDiff(pair, strict).json.certifiesFully, true);
    for (const dir of missing) write(dir, undefined);
    assert.equal(runDiff(pair).json.certifiesFully, true);
    const blocked = runDiff(pair, strict);
    assert.equal(blocked.status, 2);
    assert.equal(blocked.json.certifiesFully, false);
    assert.equal(blocked.json.status, 'incomplete-evidence');
    assert.match(blocked.stderr, /INCOMPLETE EVIDENCE.*missing viewport/);
    assert.match(runDiffRaw(pair, strict).stderr, /missing viewport/);
  }
});

test('an unreadable map replaces clean outputs on either side and fresh evidence recovers', (t) => {
  const state = { id: 'home', revision: 'v1' };
  const pair = fixture({ beforeState: state, afterState: state });
  t.after(() => rmTmp(pair.root));
  const report = () =>
    spawnSync(
      process.execPath,
      [
        REPORT,
        pair.before,
        pair.after,
        '--out',
        'out',
        '--expected-before-sha',
        BASE_SHA,
        '--expected-after-sha',
        HEAD_SHA,
      ],
      { cwd: pair.root, encoding: 'utf8' },
    );
  const read = (file) => fs.readFileSync(path.join(pair.root, file), 'utf8');
  for (const dir of [pair.before, pair.after]) {
    const file = path.join(dir, 'home@1280.json.gz');
    const saved = fs.readFileSync(file);
    assert.equal(runDiff(pair).json.certifiesFully, true);
    assert.equal(report().status, 0);
    fs.writeFileSync(file, 'truncated-fixture');
    const diff = runDiff(pair);
    assert.equal(diff.status, 2);
    assert.equal(diff.json.certifiesFully, false);
    assert.equal(report().status, 2);
    assert.equal(JSON.parse(read('styleproof-audit.json')).trustDecision.finalState, 'CERTIFICATION_FAILED');
    for (const name of [
      'diff-0.json',
      'styleproof-audit.json',
      'out/report.md',
      'out/report.html',
      'out/report.json',
    ]) {
      assert.match(read(name), /UNREADABLE CAPTURE/);
      assert.doesNotMatch(read(name), /truncated-fixture|home@1280|NO_REVIEWABLE_STYLE_CHANGES/);
    }
    fs.writeFileSync(file, saved);
    assert.equal(runDiff(pair).json.certifiesFully, true);
    assert.equal(report().status, 0);
    assert.doesNotMatch(read('out/report.md'), /UNREADABLE CAPTURE/);
  }
});
