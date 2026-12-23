// Source of truth — determinism at the gate. A clean diff of two NONDETERMINISTIC
// captures is meaningless: they might just happen to match. A green needs both sides
// PROVEN deterministic — self-checked (captured twice, matched) or replayed (rendered
// against a fixed HAR). An unproven capture blocks even on an empty diff.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { COVERAGE_LEDGER } from '../dist/coverage.js';
import { resolveBundleConfidence } from '../dist/confidence-ledger.js';
import { generateStyleMapReport } from '../dist/report.js';
import { fixtureCommitSha } from './helpers.mjs';

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'styleproof-diff.mjs');
const map = () => JSON.stringify({ defaults: {}, elements: {}, states: {} });

// v4: a two-directory diff refuses a map-bearing side without a manifest. These fixtures
// exercise the OTHER gates (coverage/determinism/inventory/residue), so stamp a matching
// manifest on both sides to get past the environment guard (same runtime → compatible).
function stampManifest(dir, sha) {
  fs.writeFileSync(
    path.join(dir, 'styleproof-manifest.json'),
    JSON.stringify({
      version: 1,
      packageVersion: 'test',
      sha: fixtureCommitSha(sha),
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
}

// base+head both capture one identical surface (clean style diff), each with a ledger
// carrying its determinism basis. `expected: ['home']` keeps coverage complete so only
// determinism is under test. `undefined` det = no field (an older bundle).
function fixture(baseDet, headDet) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-det-'));
  const base = path.join(root, 'base');
  const head = path.join(root, 'head');
  fs.mkdirSync(base);
  fs.mkdirSync(head);
  fs.writeFileSync(path.join(base, 'home@1440.json'), map());
  fs.writeFileSync(path.join(head, 'home@1440.json'), map());
  const ledger = (d) => ({ version: 1, expected: ['home'], exclude: {}, ...(d ? { determinism: d } : {}) });
  fs.writeFileSync(path.join(base, COVERAGE_LEDGER), JSON.stringify(ledger(baseDet)));
  fs.writeFileSync(path.join(head, COVERAGE_LEDGER), JSON.stringify(ledger(headDet)));
  stampManifest(base, 'base-sha');
  stampManifest(head, 'head-sha');
  return { root, base, head };
}
function run(base, head) {
  try {
    return { code: 0, out: execFileSync('node', [BIN, base, head], { encoding: 'utf8', cwd: path.dirname(base) }) };
  } catch (e) {
    return { code: e.status, out: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

test('both self-checked → determinism proven, clean greens (exit 0)', () => {
  const { root, base, head } = fixture('self-checked', 'self-checked');
  const { code, out } = run(base, head);
  assert.equal(code, 0, `proven determinism + clean diff = green\n${out}`);
  assert.match(out, /determinism proven/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('the record-then-replay flow — base self-checked, head replayed — is proven (exit 0)', () => {
  const { root, base, head } = fixture('self-checked', 'replayed');
  const { code, out } = run(base, head);
  assert.equal(code, 0, `record-then-replay is deterministic by construction\n${out}`);
  assert.match(out, /determinism proven/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('a replayed HEAD ledger whose capture fell back to live inputs BLOCKS (exit 1)', () => {
  // selfCheck off + replayFrom: the ledger says "replayed", but this surface had no HAR and
  // was captured live — the map records that, and the gate must not read it as proven.
  const { root, base, head } = fixture('self-checked', 'replayed');
  const live = JSON.stringify({ defaults: {}, elements: {}, states: {}, metadata: { inputs: 'live' } });
  fs.writeFileSync(path.join(head, 'home@1440.json'), live);
  fs.writeFileSync(path.join(base, 'home@1440.json'), live);
  const { code, out } = run(base, head);
  assert.equal(code, 1, `a live capture is not replay-proven\n${out}`);
  assert.match(out, /determinism NOT proven/);
  assert.doesNotMatch(out, /determinism proven/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('a live fallback marks only its own surface unproven, and the run still does not certify', () => {
  // Two surfaces under a replayed head ledger; only `pricing` had no HAR and fell back to live.
  const { root, base, head } = fixture('self-checked', 'replayed');
  const live = JSON.stringify({ defaults: {}, elements: {}, states: {}, metadata: { inputs: 'live' } });
  for (const dir of [base, head]) {
    fs.writeFileSync(path.join(dir, 'pricing@1440.json'), dir === head ? live : map());
    const ledger = JSON.parse(fs.readFileSync(path.join(dir, COVERAGE_LEDGER), 'utf8'));
    fs.writeFileSync(path.join(dir, COVERAGE_LEDGER), JSON.stringify({ ...ledger, expected: ['home', 'pricing'] }));
  }
  const { code, out } = run(base, head);
  assert.equal(code, 1, `any live surface keeps the gate closed\n${out}`);
  assert.match(out, /determinism NOT proven/);

  const statuses = Object.fromEntries(resolveBundleConfidence(head).entries.map((e) => [e.surface, e.status]));
  assert.deepEqual(statuses, { home: 'captured', pricing: 'unproven-determinism' });

  const outDir = path.join(root, 'report');
  const result = generateStyleMapReport({ beforeDir: base, afterDir: head, outDir });
  assert.equal(result.confidence.counts.captured, 1);
  assert.equal(result.confidence.counts['unproven-determinism'], 1);
  const md = fs.readFileSync(result.reportMdPath, 'utf8');
  assert.match(md, /\*\*Confidence\*\* — ⚠ limited \(1 captured, 1 unproven-determinism\)/);
  assert.match(md, /\*\*Determinism\*\* — ✗ NOT proven/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('an unproven HEAD capture BLOCKS (exit 1) even with a clean style diff', () => {
  const { root, base, head } = fixture('self-checked', 'unproven');
  const { code, out } = run(base, head);
  assert.equal(code, 1, `an unproven capture cannot certify a green\n${out}`);
  assert.match(out, /determinism NOT proven/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('an unproven BASE capture BLOCKS too (exit 1)', () => {
  const { root, base, head } = fixture('unproven', 'self-checked');
  const { code } = run(base, head);
  assert.equal(code, 1, 'both sides must be proven');
  fs.rmSync(root, { recursive: true, force: true });
});

test('an older bundle with no determinism field blocks certification (exit 1)', () => {
  const { root, base, head } = fixture(undefined, undefined);
  const { code, out } = run(base, head);
  assert.equal(code, 1, `unknown determinism must not share exit 0 with certified greens\n${out}`);
  assert.match(out, /determinism basis unknown/);
  assert.match(out, /refusing certification|--allow-unasserted/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('--allow-unasserted permits diagnostic compare when determinism is unknown', () => {
  const { root, base, head } = fixture(undefined, undefined);
  let code = 0;
  let out;
  const jsonPath = path.join(root, 'out.json');
  try {
    out = execFileSync('node', [BIN, base, head, '--allow-unasserted', '--json', jsonPath], {
      encoding: 'utf8',
      cwd: path.dirname(base),
    });
  } catch (e) {
    code = e.status;
    out = `${e.stdout ?? ''}${e.stderr ?? ''}`;
  }
  assert.equal(code, 0, `diagnostic mode must stay non-blocking\n${out}`);
  const json = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  assert.equal(json.certifiesFully, false);
  assert.equal(json.diagnostic, true);
  fs.rmSync(root, { recursive: true, force: true });
});

test('missing coverage ledger (filtered one-surface bundle) fails closed', () => {
  // Exact dogfood shape: maps + manifest only, no styleproof-coverage.json.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-filtered-'));
  const base = path.join(root, 'base');
  const head = path.join(root, 'head');
  fs.mkdirSync(base);
  fs.mkdirSync(head);
  fs.writeFileSync(path.join(base, 'home@1440.json'), map());
  fs.writeFileSync(path.join(head, 'home@1440.json'), map());
  stampManifest(base, 'base-sha');
  stampManifest(head, 'head-sha');
  const { code, out } = run(base, head);
  assert.equal(code, 1, `filtered unasserted pair must not certify\n${out}`);
  assert.match(out, /completeness NOT asserted|determinism basis unknown/);
  fs.rmSync(root, { recursive: true, force: true });
});

// #476: `oracle-proven` is the five-run basis `styleproof-map --prove-determinism` records.
// It is strictly stronger than self-checked, so it must satisfy the same gate — and it must
// still be refused when the OTHER side proved nothing.
test('an oracle-proven pair is proven determinism, clean greens (exit 0)', () => {
  const { root, base, head } = fixture('oracle-proven', 'oracle-proven');
  const { code, out } = run(base, head);
  assert.equal(code, 0, `the five-run oracle is the strongest basis\n${out}`);
  assert.match(out, /determinism proven/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('oracle-proven mixes with the weaker bases without downgrading the verdict (exit 0)', () => {
  const { root, base, head } = fixture('self-checked', 'oracle-proven');
  const { code, out } = run(base, head);
  assert.equal(code, 0, `a stronger head basis cannot make a proven pair unproven\n${out}`);
  assert.match(out, /determinism proven/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('oracle-proven on one side cannot rescue an unproven other side (exit 1)', () => {
  const { root, base, head } = fixture('oracle-proven', 'unproven');
  const { code, out } = run(base, head);
  assert.equal(code, 1, `both sides must be proven; a strong base does not cover a blind head\n${out}`);
  assert.match(out, /determinism NOT proven/);
  fs.rmSync(root, { recursive: true, force: true });
});
