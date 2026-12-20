import test from 'node:test';
import { generateStyleMapReport } from '../dist/report.js';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { COVERAGE_LEDGER } from '../dist/coverage.js';
import { makeMap, mkTmp, rmTmp, solidPng, writeCapture } from './helpers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIFF = path.join(ROOT, 'bin/styleproof-diff.mjs');
const REPORT = path.join(ROOT, 'bin/styleproof-report.mjs');
const BASE_SHA = 'a'.repeat(40);
const HEAD_SHA = 'b'.repeat(40);

function stampManifest(dir, sha, { exclude = {} } = {}) {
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
    JSON.stringify({ version: 1, expected: ['home'], exclude, determinism: 'self-checked' }),
  );
}

function fixture({ productState, exclude, headColor } = {}) {
  const root = mkTmp('styleproof-critical-states-cli-');
  const before = path.join(root, 'before');
  const after = path.join(root, 'after');
  const map = {
    ...makeMap({
      elements: {
        'body > button:nth-child(1)': { tag: 'button', style: { color: 'black' } },
      },
    }),
    ...(productState ? { metadata: { productState } } : {}),
  };
  writeCapture(before, 'home@1280', map, null);
  if (headColor) map.elements['body > button:nth-child(1)'].style.color = headColor;
  writeCapture(after, 'home@1280', map, null);
  stampManifest(before, BASE_SHA, { exclude });
  stampManifest(after, HEAD_SHA, { exclude });
  return { root, before, after };
}

function writeObligations(root, obligations, name = 'styleproof.critical-states.json') {
  const file = path.join(root, name);
  fs.writeFileSync(file, `${JSON.stringify(obligations, null, 2)}\n`);
  return file;
}

function runDiff(capture, extra = [], env = {}) {
  const json = path.join(capture.root, `diff-${extra.join('-') || 'default'}.json`);
  const result = spawnSync(
    process.execPath,
    [
      DIFF,
      capture.before,
      capture.after,
      '--json',
      json,
      '--expected-before-sha',
      BASE_SHA,
      '--expected-after-sha',
      HEAD_SHA,
      ...extra,
    ],
    { cwd: capture.root, encoding: 'utf8', env: { ...process.env, ...env } },
  );
  return {
    ...result,
    json: fs.existsSync(json) ? JSON.parse(fs.readFileSync(json, 'utf8')) : null,
  };
}

test('declared critical obligation on an unproven pair fails closed', () => {
  const capture = fixture();
  writeObligations(capture.root, {
    home: { owner: 'checkout team', reason: 'release-blocking state' },
  });
  const result = runDiff(capture);
  assert.equal(result.status, 1, result.stderr || result.stdout);
  assert.equal(result.json.comparison.blocksCertification, true);
  assert.equal(result.json.certifiesFully, false);
  assert.deepEqual(result.json.criticalStates.failing, ['home']);
  assert.deepEqual(result.json.criticalStates.certified, []);
  assert.match(result.stdout, /critical obligation home is not certifying/);
  assert.match(result.stdout, /checkout team/);
  const audit = JSON.parse(fs.readFileSync(path.join(capture.root, 'styleproof-audit.json'), 'utf8'));
  assert.equal(audit.trustDecision.finalState, 'CERTIFICATION_FAILED');
  rmTmp(capture.root);
});

test('declared critical obligation on a comparable pair certifies', () => {
  const capture = fixture({ productState: { id: 'home-ready', revision: 'fixture-v1' } });
  writeObligations(capture.root, {
    home: { owner: 'checkout team', reason: 'release-blocking state' },
  });
  const result = runDiff(capture);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(result.json.certifiesFully, true);
  assert.deepEqual(result.json.criticalStates.certified, ['home']);
  assert.deepEqual(result.json.criticalStates.failing, []);
  rmTmp(capture.root);
});

test('unresolved critical obligation with no paired evidence fails closed', () => {
  const capture = fixture({ productState: { id: 'home-ready', revision: 'fixture-v1' } });
  writeObligations(capture.root, {
    cart: { owner: 'payments team', reason: 'checkout must certify' },
  });
  const result = runDiff(capture);
  assert.equal(result.status, 1, result.stderr || result.stdout);
  assert.equal(result.json.comparison.blocksCertification, false, 'no pair may fail for other reasons');
  assert.equal(result.json.certifiesFully, false);
  assert.deepEqual(result.json.criticalStates.unresolved, ['cart']);
  assert.match(result.stdout, /unresolved critical obligation cart/);
  const audit = JSON.parse(fs.readFileSync(path.join(capture.root, 'styleproof-audit.json'), 'utf8'));
  assert.equal(audit.trustDecision.exitReason, 'required evidence failed');
  assert.equal(
    audit.trustDecision.finalState,
    'CERTIFICATION_FAILED',
    'unresolved obligations must reach the shared verdict, not only the exit code',
  );
  rmTmp(capture.root);
});

for (const extension of ['mjs', 'js']) {
  test(`JavaScript config ${extension}: diff and report enforce configured critical obligations`, () => {
    const capture = fixture({ productState: { id: 'home-ready', revision: 'fixture-v1' } });
    try {
      fs.writeFileSync(path.join(capture.root, 'package.json'), '{"type":"module"}');
      fs.mkdirSync(path.join(capture.root, '.git'));
      fs.writeFileSync(path.join(capture.root, 'styleproof.config.json'), '{"productState":{}}');
      const nested = path.join(capture.root, 'packages', 'widgets');
      fs.mkdirSync(nested, { recursive: true });
      fs.writeFileSync(
        path.join(capture.root, `styleproof.config.${extension}`),
        "export default { productState: { critical: 'required.json' } };",
      );
      writeObligations(
        capture.root,
        { cart: { owner: 'payments team', reason: 'checkout must certify' } },
        'required.json',
      );
      const compareArgs = [
        capture.before,
        capture.after,
        '--expected-before-sha',
        BASE_SHA,
        '--expected-after-sha',
        HEAD_SHA,
      ];
      const json = path.join(capture.root, 'diff.json');
      const diff = spawnSync(process.execPath, [DIFF, ...compareArgs, '--json', json], {
        cwd: nested,
        encoding: 'utf8',
      });
      const report = spawnSync(process.execPath, [REPORT, ...compareArgs, '--out', path.join(capture.root, 'report')], {
        cwd: nested,
        encoding: 'utf8',
      });
      assert.deepEqual([diff.status, report.status], [1, 1], diff.stderr || report.stderr || diff.stdout);
      const result = { ...diff, json: JSON.parse(fs.readFileSync(json, 'utf8')) };
      assert.equal(result.json.criticalStates.armed, true);
      assert.deepEqual(result.json.criticalStates.unresolved, ['cart']);
      assert.equal(result.json.certifiesFully, false);

      const receipt = JSON.parse(fs.readFileSync(path.join(capture.root, 'report', 'report.json'), 'utf8'));
      assert.equal(receipt.criticalStates.armed, true);
      assert.deepEqual(receipt.criticalStates.unresolved, ['cart']);
      for (const file of ['report.md', 'report.html']) {
        const opening = fs.readFileSync(path.join(capture.root, 'report', file), 'utf8').split('<details')[0];
        assert.match(opening, /Certification failed.*Missing required evidence.*cart/s);
        assert.doesNotMatch(opening, /✓ No reviewable/);
      }
      assert.match(report.stdout, /^✗ Certification failed.*cart/);
      fs.unlinkSync(path.join(capture.root, 'required.json'));
      const missing = spawnSync(process.execPath, [DIFF, ...compareArgs], { cwd: nested, encoding: 'utf8' });
      assert.equal(missing.status, 2, missing.stderr || missing.stdout);
      assert.match(missing.stderr, /required.json.*not readable/);
    } finally {
      rmTmp(capture.root);
    }
  });
}

test('contradictory critical obligation that is also coverage-excluded fails closed', () => {
  const capture = fixture({
    productState: { id: 'home-ready', revision: 'fixture-v1' },
    exclude: { home: 'intentionally skipped' },
  });
  writeObligations(capture.root, {
    home: { owner: 'checkout team', reason: 'release-blocking state' },
  });
  const result = runDiff(capture);
  assert.equal(result.status, 1, result.stderr || result.stdout);
  assert.deepEqual(result.json.criticalStates.contradictory, ['home']);
  assert.match(result.stdout, /contradictory critical obligation home/);
  rmTmp(capture.root);
});

test('an explicitly requested but missing obligation file exits 2', () => {
  const capture = fixture();
  const result = runDiff(capture, ['--critical-states', 'missing.json']);
  assert.equal(result.status, 2, result.stdout);
  assert.match(result.stderr, /not readable/);
  rmTmp(capture.root);
});

test('a malformed obligation file exits 2', () => {
  const capture = fixture();
  fs.writeFileSync(path.join(capture.root, 'styleproof.critical-states.json'), '{ not json');
  const result = runDiff(capture);
  assert.equal(result.status, 2, result.stdout);
  assert.match(result.stderr, /not valid JSON/);
  rmTmp(capture.root);
});

test('an obligation entry without bounded owner and reason exits 2', () => {
  const capture = fixture();
  writeObligations(capture.root, { home: 'just a reason string' });
  const result = runDiff(capture);
  assert.equal(result.status, 2, result.stdout);
  assert.match(result.stderr, /owner|reason/);
  rmTmp(capture.root);
});

test('config productState.critical stays armed with an empty environment override', () => {
  const capture = fixture();
  const obligations = writeObligations(
    capture.root,
    { home: { owner: 'checkout team', reason: 'release-blocking state' } },
    'obligations.json',
  );
  fs.writeFileSync(
    path.join(capture.root, 'styleproof.config.json'),
    `${JSON.stringify({ productState: { critical: obligations } }, null, 2)}\n`,
  );
  const armed = runDiff(capture);
  assert.equal(armed.status, 1, armed.stderr || armed.stdout);
  assert.deepEqual(armed.json.criticalStates.failing, ['home']);

  const blank = runDiff(capture, [], { STYLEPROOF_CRITICAL_STATES: '' });
  assert.equal(blank.status, 1, blank.stderr || blank.stdout);
  assert.equal(blank.json.certifiesFully, false);
  assert.deepEqual(blank.json.criticalStates, armed.json.criticalStates);
  rmTmp(capture.root);
});

for (const headColor of [undefined, 'red']) {
  test('critical failure retains source warning and ' + (headColor ? 'colour finding' : 'unchanged summary'), (t) => {
    const pair = fixture({ productState: { id: 'home', revision: 'v1' }, headColor });
    t.after(() => rmTmp(pair.root));
    writeObligations(pair.root, { cart: { owner: 'QA', reason: 'required' } });
    if (headColor) {
      assert.equal(runDiff(pair).status, 1);
      const audit = JSON.parse(fs.readFileSync(path.join(pair.root, 'styleproof-audit.json'), 'utf8'));
      assert.equal(audit.trustDecision.exitReason, 'required evidence failed and reviewable differences found');
      assert.ok(audit.trustDecision.reasons.some((reason) => reason.check === 'reviewable-changes'));
    }
    for (const pinned of [false, true]) {
      const args = pinned ? ['--expected-before-sha', BASE_SHA, '--expected-after-sha', HEAD_SHA] : [];
      const out = path.join(pair.root, pinned ? 'bound' : 'unbound');
      const report = spawnSync(process.execPath, [REPORT, pair.before, pair.after, '--out', out, ...args], {
        cwd: pair.root,
        encoding: 'utf8',
      });
      assert.equal(report.status, 1, report.stderr);
      assert.match(report.stdout, /^✗ Certification failed.*cart/);
      assert.equal(report.stdout.match(/UNVERIFIED DIAGNOSTIC/g)?.length ?? 0, pinned ? 0 : 1, report.stdout);
      assert.match(report.stdout, headColor ? /1 changed surface.*1 finding/ : /no reviewable computed-style changes/);
      const md = fs.readFileSync(path.join(out, 'report.md'), 'utf8');
      assert.equal(md.includes('UNVERIFIED DIAGNOSTIC'), !pinned);
      if (headColor) assert.match(md, /Certification failed.*cart.*color.*black.*red/s);
    }
  });
}

test('report CLI fails closed on failing obligations and certifies comparable ones', () => {
  const failing = fixture();
  const certifying = fixture({ productState: { id: 'home-ready', revision: 'fixture-v1' } });
  try {
    const failingObligations = writeObligations(failing.root, {
      home: { owner: 'checkout team', reason: 'release-blocking state' },
    });
    const failingOut = path.join(failing.root, 'report');
    const blocked = spawnSync(
      process.execPath,
      [
        REPORT,
        failing.before,
        failing.after,
        '--out',
        failingOut,
        '--critical-states',
        failingObligations,
        '--expected-before-sha',
        BASE_SHA,
        '--expected-after-sha',
        HEAD_SHA,
      ],
      { cwd: failing.root, encoding: 'utf8' },
    );
    assert.equal(blocked.status, 1, blocked.stderr || blocked.stdout);
    const blockedMd = fs.readFileSync(path.join(failingOut, 'report.md'), 'utf8');
    assert.match(blockedMd, /Critical state obligations/);
    assert.match(blockedMd, /non-certifying pair/);
    assert.match(blockedMd, /checkout team/);

    const certifyingObligations = writeObligations(certifying.root, {
      home: { owner: 'checkout team', reason: 'release-blocking state' },
    });
    const certifyingOut = path.join(certifying.root, 'report');
    const clean = spawnSync(
      process.execPath,
      [
        REPORT,
        certifying.before,
        certifying.after,
        '--out',
        certifyingOut,
        '--critical-states',
        certifyingObligations,
        '--expected-before-sha',
        BASE_SHA,
        '--expected-after-sha',
        HEAD_SHA,
      ],
      { cwd: certifying.root, encoding: 'utf8' },
    );
    assert.equal(clean.status, 0, clean.stderr || clean.stdout);
    const cleanMd = fs.readFileSync(path.join(certifyingOut, 'report.md'), 'utf8');
    // Green certification (all ✓) stays hidden — only failures/warnings surface in Evidence.
    assert.doesNotMatch(cleanMd, /Critical state obligations/);
    assert.doesNotMatch(cleanMd, /certifying on comparable paired evidence/);
    const cleanJson = JSON.parse(fs.readFileSync(path.join(certifyingOut, 'report.json'), 'utf8'));
    assert.deepEqual(cleanJson.criticalStates.certified, ['home']);
  } finally {
    rmTmp(failing.root);
    rmTmp(certifying.root);
  }
});

test('styleproof-diff passes criticalStates into classifyStyleProofVerdict so Action and CLI share one truth', () => {
  const source = fs.readFileSync(DIFF, 'utf8');
  assert.match(source, /classifyStyleProofVerdict\(/);
  assert.match(
    source,
    /classifyStyleProofVerdict\(\s*\{[\s\S]*?criticalStates:\s*criticalAudit/,
    'the CLI verdict receipt must include the critical-obligation audit, not only comparison.blocksCertification',
  );
});

test('explicit empty and malformed critical files warn about stale outputs without replacing them', (t) => {
  const capture = fixture({ productState: { id: 'home-ready', revision: 'fixture-v1' } });
  t.after(() => rmTmp(capture.root));
  const policy = path.join(capture.root, 'required.json');
  for (const [tool, file, flags] of [
    [DIFF, 'diff.json', ['--json', 'diff.json']],
    [REPORT, 'report.md', ['--out', '.']],
  ]) {
    const output = path.join(capture.root, file);
    fs.writeFileSync(output, 'preserve previous result');
    for (const value of ['{}', '{']) {
      fs.writeFileSync(policy, value);
      const args = [tool, capture.before, capture.after, '--critical-states', policy, ...flags];
      const result = spawnSync(process.execPath, args, { cwd: capture.root, encoding: 'utf8' });
      assert.equal(result.status, 2, result.stdout);
      assert.match(result.stderr, /stale.*unchanged/);
      assert.doesNotMatch(result.stdout, /✓/);
      assert.equal(fs.readFileSync(output, 'utf8'), 'preserve previous result');
      assert.equal(fs.readFileSync(policy, 'utf8'), value);
    }
  }
});

test('discovered empty critical policy fails closed while absent and empty acknowledgement templates work', (t) => {
  const capture = fixture({ productState: { id: 'home-ready', revision: 'fixture-v1' } });
  t.after(() => rmTmp(capture.root));
  const file = path.join(capture.root, 'styleproof.critical-states.json');
  fs.writeFileSync(path.join(capture.root, 'styleproof.product-state.json'), '{}');
  for (const tool of [DIFF, REPORT]) {
    const args = [
      tool,
      capture.before,
      capture.after,
      '--expected-before-sha',
      BASE_SHA,
      '--expected-after-sha',
      HEAD_SHA,
    ];
    const run = () =>
      spawnSync(process.execPath, args, {
        cwd: capture.root,
        encoding: 'utf8',
        env: { ...process.env, STYLEPROOF_CRITICAL_STATES: '' },
      });
    assert.equal(run().status, 0);
    fs.writeFileSync(file, '{}');
    const blocked = run();
    assert.equal(blocked.status, 2);
    assert.match(blocked.stderr, /styleproof\.critical-states\.json.*empty/);
    assert.match(blocked.stderr, /stale.*unchanged/);
    assert.doesNotMatch(blocked.stdout, /✓/);
    fs.writeFileSync(file, JSON.stringify({ cart: { owner: 'QA', reason: 'required' } }));
    assert.equal(run().status, 1);
    fs.renameSync(file, path.join(capture.root, tool === DIFF ? 'diff.example.json' : 'report.example.json'));
  }
});

for (const issue of [
  'coverage.critical',
  'duplicate owner',
  'dangling link',
  'missing value',
  'empty value',
  'blank value',
  'mixed keys',
]) {
  test(issue + ' cannot replace earlier evidence with a clean verdict', (t) => {
    const capture = fixture({ productState: { id: 'home', revision: 'one' } });
    t.after(() => rmTmp(capture.root));
    const config = path.join(capture.root, 'styleproof.config.json');
    const policy = writeObligations(capture.root, { home: { owner: 'QA', reason: 'required' } }, 'required.json');
    const run = (command, flags, extra = []) =>
      spawnSync(
        process.execPath,
        [
          command,
          capture.before,
          capture.after,
          '--expected-before-sha',
          BASE_SHA,
          '--expected-after-sha',
          HEAD_SHA,
          ...flags,
          ...extra,
        ],
        { cwd: capture.root, encoding: 'utf8' },
      );
    const commands = [
      [DIFF, ['--json', 'diff.json', '--audit-json', 'audit.json']],
      [REPORT, ['--out', 'out']],
    ];
    const read = () =>
      ['diff.json', 'audit.json', 'out/report.html', 'out/report.md', 'out/report.json'].map((file) =>
        fs.readFileSync(path.join(capture.root, file), 'utf8'),
      );
    const proper = JSON.stringify({ productState: { critical: 'required.json' } });
    fs.writeFileSync(config, proper);
    for (const [tool, flags] of commands) assert.equal(run(tool, flags).status, 0);
    const seeded = read();
    const defaultPath = path.join(capture.root, 'styleproof.critical-states.json');
    const missing = path.join(capture.root, 'missing.json');
    const extra = ['--critical-states', policy];
    let error = /non-empty file path/;
    if (issue === 'mixed keys') {
      const obligation = { owner: 'QA', reason: 'required' };
      writeObligations(capture.root, { home: obligation, ['__proto__']: obligation }, 'required.json');
      for (const [tool, flags] of commands) assert.equal(run(tool, flags).status, 1);
      for (const output of ['diff.json', 'out/report.md']) {
        const saved = fs.readFileSync(path.join(capture.root, output), 'utf8');
        if (output.endsWith('.md')) assert.ok(saved.includes(String.raw`\_\_proto\_\_`));
        else assert.match(saved, /"__proto__"/);
      }
    } else {
      if (issue === 'duplicate owner') {
        fs.writeFileSync(policy, '{"home":{"owner":"QA","owner":"Ops","reason":"required"}}');
        error = /duplicate JSON key/;
      } else if (issue === 'coverage.critical') {
        fs.writeFileSync(config, JSON.stringify({ coverage: { critical: 'required.json' } }));
        fs.writeFileSync(policy, JSON.stringify({ cart: { owner: 'QA', reason: 'required' } }));
        extra.length = 0;
        error = /coverage\.critical/;
      } else if (issue === 'dangling link') {
        fs.writeFileSync(config, '{}');
        fs.symlinkSync(missing, defaultPath, 'file');
        extra.length = 0;
        error = /styleproof\.critical-states\.json.*not readable/;
      } else {
        extra.unshift(
          issue === 'missing value'
            ? '--critical-states'
            : issue === 'empty value'
              ? '--critical-states='
              : '--critical-states=  ',
        );
      }
      for (const [tool, flags] of commands) {
        const failure = run(tool, flags, extra);
        assert.equal(failure.status, 2, failure.stdout);
        assert.match(failure.stderr, error);
        assert.match(failure.stderr, /stale.*unchanged/);
        assert.deepEqual(read(), seeded);
      }
      if (issue === 'dangling link') {
        fs.copyFileSync(policy, missing);
        for (const [tool, flags] of commands) assert.equal(run(tool, flags).status, 0);
      }
    }
    fs.writeFileSync(config, proper);
    for (const key of ['cart', 'home']) {
      fs.writeFileSync(policy, JSON.stringify({ [key]: { owner: 'QA', reason: 'required' } }));
      for (const [tool, flags] of commands) assert.equal(run(tool, flags).status, key === 'cart' ? 1 : 0);
    }
  });
}

for (const layout of ['visual-first', 'legacy']) {
  for (const count of [49, 100]) {
    test('bounded critical headline keeps the warning and count: ' + layout + ' ' + count, (t) => {
      const pair = fixture({ headColor: 'red' });
      t.after(() => rmTmp(pair.root));
      const keys = Array.from({ length: count }, (_, i) => 'missing-page-東京-' + i);
      const result = generateStyleMapReport({
        beforeDir: pair.before,
        afterDir: pair.after,
        outDir: path.join(pair.root, 'report'),
        layout,
        maxReportBytes: 1024,
        criticalStatesArmed: true,
        criticalObligations: Object.fromEntries(keys.map((key) => [key, { owner: 'QA', reason: 'required' }])),
      });
      const md = fs.readFileSync(result.reportMdPath, 'utf8');
      assert.ok(Buffer.byteLength(md) <= 1024);
      assert.match(md, /Certification failed/);
      assert.match(md, /1 change (to|needs) review/);
      assert.match(md, /could not confirm|identity unproven/);
      const shown = md.match(/missing-page-東京-\d+/g)?.length ?? 0;
      assert.ok(shown > 0 && shown < count);
      assert.ok(md.includes('+' + (count - shown) + ' more'));
    });
  }
}

for (const [layout, maxReportBytes, count] of [
  ['visual-first', 2048, 200],
  ['visual-first', 420, 200],
  ['visual-first', 520, 200],
  ['legacy', 330, 49],
]) {
  test('required keys cannot displace findings or warnings: ' + layout + ' ' + maxReportBytes, (t) => {
    const pair = fixture({ headColor: 'red' });
    t.after(() => rmTmp(pair.root));
    const keys = Array.from({ length: count }, (_, i) => 'missing-page-' + i);
    const render = () =>
      generateStyleMapReport({
        beforeDir: pair.before,
        afterDir: pair.after,
        outDir: path.join(pair.root, 'report'),
        layout,
        maxReportBytes,
        criticalStatesArmed: true,
        criticalObligations: Object.fromEntries(keys.map((key) => [key, { owner: 'QA', reason: 'required' }])),
      });
    if (maxReportBytes < 1024) {
      assert.throws(render, /cannot show critical.*increase maxReportBytes/);
      return;
    }
    const md = fs.readFileSync(render().reportMdPath, 'utf8');
    assert.ok(Buffer.byteLength(md) <= maxReportBytes);
    assert.match(md, /Certification failed.*1 change to review.*could not confirm/s);
    assert.match(md, /\|.*color.*black.*red/s);
    assert.match(md, /Evidence .*omitted/);
  });
}

test('missing head evidence has the same review signal in both audit fields', (t) => {
  const pair = fixture({ productState: { id: 'home', revision: 'v1' } });
  t.after(() => rmTmp(pair.root));
  writeCapture(pair.before, 'extra@1280', makeMap({ elements: { body: { tag: 'body' } } }), null);
  writeObligations(pair.root, { extra: { owner: 'QA', reason: 'required' } });
  const result = runDiff(pair);
  assert.equal(result.status, 1, result.stderr);
  const { trustDecision } = JSON.parse(fs.readFileSync(path.join(pair.root, 'styleproof-audit.json'), 'utf8'));
  assert.equal(trustDecision.exitReason, 'required evidence failed and reviewable differences found');
  assert.ok(
    trustDecision.reasons.some((r) => r.check === 'reviewable-changes' && r.detail.includes('1 baseline-only')),
  );
});

test('one failed and excluded key keeps both reasons and occupies one slot', async () => {
  const { criticalFailureSummary, auditCriticalObligations } = await import('../dist/critical-obligations.js');
  const audit = auditCriticalObligations(
    [{ surface: 'home@390', status: 'unproven', required: true }],
    { home: { owner: 'QA', reason: 'required' } },
    ['home'],
    true,
  );
  assert.deepEqual(audit.failing, ['home']);
  assert.deepEqual(audit.contradictory, ['home']);
  assert.equal(criticalFailureSummary(audit, String), 'Required evidence failed and was excluded for home.');
  assert.equal(criticalFailureSummary(audit, String, 12), '(+1 more)');
});

test('critical legacy reports protect the missing crop notice alongside the verdict', (t) => {
  const pair = fixture({ headColor: 'red' });
  t.after(() => rmTmp(pair.root));
  for (const [dir, color] of [
    [pair.before, 'black'],
    [pair.after, 'red'],
  ]) {
    const button = { tag: 'button', rect: [10, 10, 50, 30], style: { color } };
    writeCapture(dir, 'home@1280', makeMap({ elements: { 'body > button:nth-child(1)': button } }), solidPng(200, 200));
  }
  const render = (maxReportBytes) =>
    generateStyleMapReport({
      beforeDir: pair.before,
      afterDir: pair.after,
      outDir: path.join(pair.root, 'report-' + maxReportBytes),
      layout: 'legacy',
      maxCropFiles: 0,
      maxReportBytes,
      criticalStatesArmed: true,
      criticalObligations: { cart: { owner: 'QA', reason: 'required' } },
    });
  for (const limit of [1024, 1536, 4096]) {
    const md = fs.readFileSync(render(limit).reportMdPath, 'utf8');
    assert.ok(Buffer.byteLength(md) <= limit);
    assert.match(md, /Certification failed/);
    assert.match(md, /black → red/);
    assert.equal(md.match(/1 crop\(s\) omitted/g)?.length, 1, md);
  }
  assert.throws(() => render(540), /cannot show critical.*increase maxReportBytes/);
});

for (const side of ['before', 'after']) {
  test('public report rejects corrupt coverage in the ' + side + ' bundle', (t) => {
    const pair = fixture();
    t.after(() => rmTmp(pair.root));
    const outDir = path.join(pair.root, 'out');
    const render = () => generateStyleMapReport({ beforeDir: pair.before, afterDir: pair.after, outDir });
    const file = path.join(pair[side], COVERAGE_LEDGER);
    for (const invalid of [
      '{PRIVATE',
      '{"version":1,"version":1,"expected":[],"exclude":{}}',
      '{"version":1,"expected":[],"exclude":{"PRIVATE":""}}',
    ]) {
      fs.writeFileSync(file, invalid);
      assert.throws(render, (err) => {
        assert.match(
          err.message,
          new RegExp('corrupt coverage ledger on ' + (side === 'before' ? 'base' : 'head') + '.*recapture'),
        );
        assert.doesNotMatch(err.message, /PRIVATE/);
        return true;
      });
      assert(!fs.existsSync(path.join(outDir, 'report.json')));
    }
    fs.renameSync(file, file + '.old');
    assert.doesNotThrow(render);
  });
}

for (const check of ['coverage', 'determinism']) {
  test('audit distinguishes ' + check + ' failure alone from one alongside a colour change', (t) => {
    for (const headColor of [undefined, 'red']) {
      const pair = fixture({ productState: { id: 'home', revision: 'v1' }, headColor });
      t.after(() => rmTmp(pair.root));
      const file = path.join(pair.after, COVERAGE_LEDGER);
      const ledger = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (check === 'coverage') ledger.expected.push('missing');
      else ledger.determinism = 'unproven';
      fs.writeFileSync(file, JSON.stringify(ledger));
      const result = runDiff(pair);
      assert.equal(result.status, 1, result.stderr);
      const { trustDecision } = JSON.parse(fs.readFileSync(path.join(pair.root, 'styleproof-audit.json'), 'utf8'));
      assert.ok(
        trustDecision.reasons.some((r) => r.check === check && r.result === 'failed'),
        JSON.stringify(trustDecision),
      );
      assert.equal(
        trustDecision.reasons.some((r) => r.check === 'reviewable-changes'),
        Boolean(headColor),
      );
      assert.equal(
        trustDecision.exitReason,
        headColor ? 'required evidence failed and reviewable differences found' : 'required evidence failed',
      );
    }
  });
}
