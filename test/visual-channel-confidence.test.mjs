import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import * as diff from '../dist/diff.js';
import * as channels from '../dist/visual-channels.js';
import { generateStyleMapReport } from '../dist/report.js';
import { assessCertificationEvidence } from '../dist/verdict.js';
import { pairFixture, rmTmp, writeCapture } from './helpers.mjs';
import { stampCertifyingFixture } from './certifying-fixture.mjs';

const keyframe = 'animation keyframes (pulse)';
const unknown = '(keyframes unknown; not compared)';
const blob = '(blob URL; not compared)';
function map(prop, rest, state, pseudo = '', proven = true) {
  const props = (value) => (value === undefined ? {} : { [prop]: value });
  return {
    defaults: {},
    elements: {
      body: {
        tag: 'body',
        cls: '',
        style: pseudo ? {} : props(rest),
        ...(pseudo ? { pseudo: { [pseudo]: props(rest) } } : {}),
      },
    },
    states: { body: { hover: { ['body' + pseudo]: { ...props(state), color: 'red' } } } },
    ...(proven
      ? {
          visualChannels: {
            version: 1,
            keyframes: {
              A: { name: 'pulse', status: 'known', body: 'A' },
              B: { name: 'pulse', status: 'known', body: 'B' },
              [unknown]: { name: 'pulse', status: 'unknown' },
              [blob]: { name: 'pulse', status: 'known', body: blob },
              '': { name: 'pulse', status: 'unknown' },
            },
          },
        }
      : {}),
  };
}

test('a one-sided state channel without comparable resting evidence is not a change', () => {
  assert.deepEqual(diff.diffStyleMaps(map(keyframe, undefined, undefined), map(keyframe, undefined, 'A')), []);
});

test('generated channel confidence pairs obey the same rule at every property layer', () => {
  const alphabet = ['A', 'B', unknown, undefined, blob, '', '(gone)'];
  const known = (v) => v === 'A' || v === 'B' || v === '(gone)';
  let pairs = 0;
  for (const prop of [keyframe, 'img currentSrc'])
    for (const pseudo of ['', '::before', '::marker'])
      for (const ra of alphabet)
        for (const rb of alphabet)
          for (const sa of alphabet)
            for (const sb of alphabet) {
              const before = map(prop, ra, sa, pseudo),
                after = map(prop, rb, sb, pseudo);
              const result = diff.diffStyleMapsWithEvidence(before, after);
              const effectiveA = sa ?? ra,
                effectiveB = sb ?? rb;
              const comparable = known(effectiveA) && known(effectiveB);
              const restPresent = ra !== undefined || rb !== undefined;
              const statePresent = restPresent || sa !== undefined || sb !== undefined;
              const stateChanges = result.findings.filter((f) => f.kind === 'state').flatMap((f) => f.props);
              assert.equal(
                stateChanges.length,
                statePresent && comparable && effectiveA !== effectiveB ? 1 : 0,
                JSON.stringify({ prop, pseudo, ra, rb, sa, sb }),
              );
              const restCompared = restPresent && known(ra) && known(rb);
              assert.equal(
                result.findings.filter((f) => f.kind === 'style').flatMap((f) => f.props).length,
                restCompared && ra !== rb ? 1 : 0,
              );
              const expectedMissing = (restPresent && !restCompared ? 1 : 0) + (statePresent && !comparable ? 1 : 0);
              assert.equal(result.visualChannels.notCompared, expectedMissing);
              assert.equal(result.visualChannels.compared, Number(restCompared) + Number(statePresent && comparable));
              assert.equal(result.visualChannels.limits.length, expectedMissing);
              pairs++;
            }
  assert.equal(pairs, 14406);
});

test('channel markers distinguish proven absence from unavailable evidence', () => {
  for (const prop of [keyframe, 'img currentSrc']) {
    const known = prop === keyframe ? ['(gone)', '(no @keyframes)'] : ['(gone)', '(no source)'];
    for (const value of known) {
      assert.deepEqual(channels.compareChannelValues(prop, value, value), {
        status: 'compared',
        before: value,
        after: value,
        different: false,
      });
      assert.equal(channels.compareChannelValues(prop, value, 'A').different, true);
      assert.equal(channels.compareChannelValues(prop, value, unknown).status, 'not-compared');
      assert.equal(
        channels.compareChannelValues(prop, value, value, undefined, undefined, false).status,
        'not-compared',
      );
    }
    for (const value of [
      undefined,
      '',
      unknown,
      blob,
      '(unset)',
      '(state does not change it)',
      '(state no longer changes it)',
    ])
      assert.equal(channels.compareChannelValues(prop, value, 'A', value, 'A').status, 'not-compared');
    assert.equal(channels.compareChannelValues(prop, '(gone)', undefined, 'A', 'A').different, true);
  }
});

test('report help documents opted-in incomplete-channel exits without findings', () => {
  const env = { ...process.env };
  delete env.GH_TOKEN;
  const result = spawnSync(
    process.execPath,
    [fileURLToPath(new URL('../bin/styleproof-report.mjs', import.meta.url)), '--help'],
    { encoding: 'utf8', env },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /exit: 0 no changes, 1 changes or incomplete evidence, 2 usage error/i);
  assert.match(result.stdout, /opted-in captures.*exit 1.*zero findings/i);
  assert.match(result.stdout, /base map captured before opting in/i);
  assert.match(result.stdout, /base\/head.*confidence/i);
  assert.match(result.stdout, /maps without channels are unaffected/i);
});

test('the central decision treats absent, unproven and non-comparable values as limits', () => {
  for (const prop of [keyframe, 'img currentSrc']) {
    for (const [before, after] of [
      [undefined, undefined],
      ['A', undefined],
      [undefined, 'B'],
      [blob, 'A'],
      ['', 'B'],
      [unknown, 'A'],
    ]) {
      assert.equal(channels.compareChannelValues(prop, before, after).status, 'not-compared');
    }
    assert.equal(channels.compareChannelValues(prop, 'A', 'B', undefined, undefined, false).status, 'not-compared');
  }
  const result = diff.diffStyleMapsWithEvidence(map(keyframe, 'A', 'B'), map(keyframe, 'A', 'B', '', false));
  assert.equal(result.findings.length, 0);
  assert.equal(result.visualChannels.notCompared, 2);
});

test('a missing hover edit has a counted, non-certifying report explanation', () => {
  for (const kind of ['unknown', 'incomplete', 'volatile']) {
    const before = map(keyframe, 'A', 'A'),
      after = map(keyframe, 'A', 'B');
    if (kind === 'unknown') {
      before.elements.body.style[keyframe] = unknown;
      before.states.body.hover.body[keyframe] = unknown;
    }
    if (kind === 'incomplete') {
      before.statesSkipped = true;
      after.statesSkipped = true;
      before.states = {};
      after.states = {};
    }
    if (kind === 'volatile') {
      before.volatile = ['body'];
      after.volatile = ['body'];
    }
    const fixture = pairFixture({ surface: 'home@800', before, after });
    try {
      const result = generateStyleMapReport(fixture),
        md = fs.readFileSync(result.reportMdPath, 'utf8'),
        json = JSON.parse(fs.readFileSync(result.reportJsonPath, 'utf8'));
      assert.match(md, /not certified|NOT certified|not compared|incomplete|uncertified/i);
      assert.ok(
        kind === 'unknown'
          ? json.visualChannels.notCompared > 0
          : kind === 'incomplete'
            ? json.statesUncertified > 0
            : before.volatile.length,
      );
      if (kind === 'incomplete') assert.match(md, /forced.state.*not certified/i);
      if (kind === 'unknown') {
        assert.doesNotMatch(md, /✓ No reviewable computed-style changes/);
        assert.equal(
          assessCertificationEvidence({
            sourceBinding: { status: 'bound' },
            coverage: { basis: 'complete' },
            determinism: { status: 'proven' },
            statesUncertified: 0,
            visualChannels: json.visualChannels,
          }).certifies,
          false,
        );
      }
    } finally {
      rmTmp(fixture.root);
    }
  }
});

test('confidence asymmetry still fails the strict channel self-check', () => {
  const before = map(keyframe, 'A', 'A'),
    after = map(keyframe, unknown, 'A');
  assert.deepEqual(diff.diffStyleMaps(before, after), []);
  assert.throws(() => channels.assertDeterministicVisualChannels(before, after, 'confidence'), /self-check failed/);
});

test('unproven maps and unknown models cannot manufacture known body evidence', () => {
  const before = map(keyframe, 'A', 'A', '', false),
    after = map(keyframe, 'B', 'B', '', false);
  assert.equal(diff.diffStyleMapsWithEvidence(before, after).visualChannels.notCompared, 2);
  before.visualChannels = { version: 1, keyframes: { A: { name: 'pulse', status: 'unknown', body: 'A' } } };
  after.visualChannels = { version: 1, keyframes: { B: { name: 'pulse', status: 'unknown', body: 'B' } } };
  assert.deepEqual(diff.diffStyleMaps(before, after), []);
  assert.equal(diff.diffStyleMapsWithEvidence(before, after).visualChannels.notCompared, 2);
});

test('raw legacy blob URLs are not comparable image sources', () => {
  assert.equal(
    channels.compareChannelValues('img currentSrc', 'blob:http://example.test/a', '/b.png').status,
    'not-compared',
  );
});

test('both CLIs retain channel limits and cannot exit clean for unknown evidence', () => {
  const before = map(keyframe, 'A', 'A'),
    after = map(keyframe, unknown, 'A');
  before.visualChannels.keyframes = { A: before.visualChannels.keyframes.A };
  after.visualChannels.keyframes = {
    A: after.visualChannels.keyframes.A,
    [unknown]: after.visualChannels.keyframes[unknown],
  };
  const fixture = pairFixture({ surface: 'home@800', before, after });
  try {
    stampCertifyingFixture(fixture.beforeDir, 'a'.repeat(40));
    stampCertifyingFixture(fixture.afterDir, 'b'.repeat(40));
    const env = { ...process.env };
    delete env.GH_TOKEN;
    const options = { cwd: fixture.root, encoding: 'utf8', env };
    for (const mode of ['diff', 'report'])
      for (const skipped of [false, true]) {
        const a = structuredClone(before),
          b = structuredClone(skipped ? before : after);
        if (skipped)
          for (const side of [a, b]) {
            side.statesSkipped = true;
            side.states = {};
          }
        writeCapture(fixture.beforeDir, 'home@800', a);
        writeCapture(fixture.afterDir, 'home@800', b);
        const out = path.join(fixture.root, mode);
        const jsonPath = mode === 'diff' ? out + '.json' : path.join(out, 'report.json');
        const args = [
          fileURLToPath(new URL(`../bin/styleproof-${mode}.mjs`, import.meta.url)),
          fixture.beforeDir,
          fixture.afterDir,
          '--expected-before-sha',
          'a'.repeat(40),
          '--expected-after-sha',
          'b'.repeat(40),
          ...(mode === 'diff' ? ['--json', jsonPath] : ['--out', out]),
        ];
        const result = spawnSync(process.execPath, args, options);
        assert.ok(fs.existsSync(jsonPath), result.stdout + result.stderr);
        const receipt = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
        assert.equal(result.status, 1, mode + result.stdout + result.stderr);
        assert.equal(receipt.visualChannels.notCompared, skipped ? 0 : 1);
        assert.equal(receipt.statesUncertified, skipped ? 1 : 0);
        assert.match(result.stdout + result.stderr, /not compared|uncertified|not certified/i);
        if (mode === 'diff') assert.equal(receipt.certifiesFully, false);
        writeCapture(fixture.beforeDir, 'home@800', before);
        writeCapture(fixture.afterDir, 'home@800', before);
        const clean = spawnSync(process.execPath, args, options);
        const cleanReceipt = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
        assert.equal(clean.status, 0, clean.stdout + clean.stderr);
        assert.equal(cleanReceipt.visualChannels.notCompared, 0);
        if (mode === 'diff') assert.equal(cleanReceipt.certifiesFully, true);
      }
  } finally {
    rmTmp(fixture.root);
  }
});
