// Advisory mode and a spec with no `expected` page list. A default crawl install declares none,
// so before this, every pull request after the one that added StyleProof failed its job. In
// advisory mode only, when nothing else stops certification, the run passes and says in one plain
// line which pages to declare. Everything else still fails exactly as before: the other modes, the
// CLI without the flag, and every second gap in advisory mode.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { COVERAGE_LEDGER } from '../dist/coverage.js';
import {
  formatUndeclaredPageListBlock,
  formatUndeclaredPageListLine,
  formatUndeclaredPageListStatus,
  readUndeclaredPageList,
} from '../dist/page-list.js';
import { classifyStyleProofVerdict } from '../dist/verdict.js';
import { runActionComment } from './action-comment-harness.mjs';
import { fixtureCommitSha, mkTmp, rmTmp } from './helpers.mjs';
import { reviewRun, signOffDescription } from './review-gate-test-harness.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIFF = path.join(root, 'bin', 'styleproof-diff.mjs');
const REPORT = path.join(root, 'bin', 'styleproof-report.mjs');
const actionYml = fs.readFileSync(path.join(root, 'action.yml'), 'utf8');
const action = yaml.load(actionYml);
const FLAG = '--allow-unasserted-completeness';
/** Words the plain line must never use: it is read by people who do not know the gate. */
const JARGON = /certif|evidence|registry|unasserted|surface|ledger/i;
const CRAWL_LIST = {
  declared: false,
  found: 'links',
  pages: ['about-html', 'index'],
  removed: [],
  spec: 'e2e/styleproof.spec.ts',
};
const LIMIT =
  'Without a declared list of pages, it cannot tell whether those are all of your pages; a page that was there before and is gone now is still reported.';
const CRAWL_LINE = `StyleProof compared the 2 pages it found by following your site's own links. ${LIMIT} To check that too, add \`expected: ['about-html', 'index']\` to \`e2e/styleproof.spec.ts\`.`;
const CRAWL_STATUS =
  "Compared 2 pages found from your site's links; with no declared page list, StyleProof cannot tell if these are all of your pages";
// #1611: the status is what a new user reads first, so it says there are changes to review.
const CRAWL_REVIEW_STATUS =
  'Changes to review on the 2 pages compared; no page list is declared, so other pages may be missing';
const VAGUE_FOOTER = /Repair the named evidence in the report/;
const VAGUE_STATUS = 'Evidence incomplete on named surface+SHA — not a base recapture failure';

const map = (color = 'red') =>
  JSON.stringify({
    defaults: {},
    elements: { 'body > a': { tag: 'a', cls: 'btn', style: { color } } },
    states: {},
  });

/** Base and head bundles (two pages each unless given), the head ledger as given. */
function bundles({
  expected = null,
  discovery = 'crawl',
  determinism = 'self-checked',
  headColor = 'red',
  basePages = ['index', 'about-html'],
  headPages = basePages,
  manifestSpec = 'e2e/styleproof.spec.ts',
} = {}) {
  const dir = mkTmp('styleproof-page-list-');
  for (const side of ['base', 'head']) {
    const sideDir = path.join(dir, side);
    fs.mkdirSync(sideDir);
    for (const key of side === 'base' ? basePages : headPages) {
      fs.writeFileSync(path.join(sideDir, `${key}@1280.json`), map(side === 'head' ? headColor : 'red'));
    }
    const ledger = { version: 1, expected, exclude: {}, ...(determinism ? { determinism } : {}) };
    if (discovery) ledger.discovery = discovery;
    fs.writeFileSync(path.join(sideDir, COVERAGE_LEDGER), JSON.stringify(ledger));
    fs.writeFileSync(
      path.join(sideDir, 'styleproof-manifest.json'),
      JSON.stringify({
        version: 1,
        packageVersion: 'test',
        sha: fixtureCommitSha(`${side}-sha`),
        dirty: false,
        spec: manifestSpec,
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
  return { dir, base: path.join(dir, 'base'), head: path.join(dir, 'head') };
}

function runCli(bin, args, cwd) {
  try {
    return { code: 0, out: execFileSync('node', [bin, ...args], { encoding: 'utf8', cwd }) };
  } catch (error) {
    return { code: error.status, out: `${error.stdout ?? ''}${error.stderr ?? ''}` };
  }
}

// ── the plain line ────────────────────────────────────────────────────────────

test('a crawl with no page list reads its pages, the spec and the crawl marker from the head capture', (t) => {
  const crawl = bundles();
  t.after(() => rmTmp(crawl.dir));
  assert.deepEqual(readUndeclaredPageList(crawl.head), CRAWL_LIST);

  const listed = bundles({ discovery: null });
  t.after(() => rmTmp(listed.dir));
  assert.deepEqual(readUndeclaredPageList(listed.head), { ...CRAWL_LIST, found: 'captured' });

  const declared = bundles({ expected: ['about-html', 'index'] });
  t.after(() => rmTmp(declared.dir));
  assert.equal(readUndeclaredPageList(declared.head), null, 'a declared page list has nothing to add');

  // A one-shot capture's manifest names itself, not a spec the reader can edit.
  const oneShot = bundles({ manifestSpec: 'styleproof-manifest.json' });
  t.after(() => rmTmp(oneShot.dir));
  const oneShotList = readUndeclaredPageList(oneShot.head, oneShot.base);
  assert.equal(oneShotList.spec, null);
  assert.match(formatUndeclaredPageListLine(oneShotList), /to your StyleProof spec\.$/);
  assert.doesNotMatch(formatUndeclaredPageListLine(oneShotList), /styleproof-manifest/);
});

test('a page on the base and gone from the head is named, not silently written out of the list', (t) => {
  const { dir, base, head } = bundles({ headPages: ['index'] });
  t.after(() => rmTmp(dir));
  const list = readUndeclaredPageList(head, base);
  assert.deepEqual(list, { ...CRAWL_LIST, pages: ['index'], removed: ['about-html'] });
  assert.equal(
    formatUndeclaredPageListLine(list),
    `StyleProof compared the 1 page it found by following your site's own links. ${LIMIT} To check that too, add \`expected: ['index']\` to \`e2e/styleproof.spec.ts\`. This run removed \`about-html\`, so the list leaves it out; add it back if that page should still exist.`,
  );
  assert.doesNotMatch(formatUndeclaredPageListLine(list), /cannot tell if a page went missing/);
  assert.doesNotMatch(formatUndeclaredPageListStatus(list), /missing page would go unnoticed/);
});

test('past twelve pages every key sits in a folded block the line points to, never in an unpublished file', () => {
  const pages = Array.from({ length: 15 }, (_, i) => `page-${String(i).padStart(2, '0')}`);
  const list = { ...CRAWL_LIST, pages };
  const line = formatUndeclaredPageListLine(list);
  assert.match(
    line,
    /add `expected` with all 15 page keys, listed under “All 15 page keys” below, to `e2e\/styleproof\.spec\.ts`\./,
  );
  assert.doesNotMatch(line, /report\.json/);
  const block = formatUndeclaredPageListBlock(list);
  assert.equal(block[0], '<details>');
  assert.equal(block[1], '<summary>All 15 page keys</summary>');
  const snippet = block.find((entry) => entry.startsWith('expected:'));
  for (const page of pages) assert.ok(snippet.includes(`'${page}'`), page);
  assert.deepEqual(formatUndeclaredPageListBlock(CRAWL_LIST), [], 'a short list is in the line itself');
});

test('the line says what was compared, what cannot be told and exactly what to add, in plain words', () => {
  assert.equal(formatUndeclaredPageListLine(CRAWL_LIST), CRAWL_LINE);
  const captured = formatUndeclaredPageListLine({ ...CRAWL_LIST, found: 'captured' });
  assert.equal(
    captured,
    `StyleProof compared the 2 pages it captured. ${LIMIT} To check that too, add \`expected: ['about-html', 'index']\` to \`e2e/styleproof.spec.ts\`.`,
  );
  assert.doesNotMatch(captured, /links/, 'a declared list was not found from links');
  const many = { ...CRAWL_LIST, pages: Array.from({ length: 1_000_000 }, (_, i) => `p${i}`) };
  for (const list of [
    CRAWL_LIST,
    { ...CRAWL_LIST, found: 'captured' },
    { ...CRAWL_LIST, spec: null, pages: [] },
    { ...CRAWL_LIST, removed: ['old'] },
    many,
  ]) {
    assert.doesNotMatch(formatUndeclaredPageListLine(list), JARGON);
    const status = formatUndeclaredPageListStatus(list);
    assert.doesNotMatch(status, JARGON);
    assert.ok(status.length <= 140, `GitHub's status limit: ${status}`);
    const review = formatUndeclaredPageListStatus(list, { review: true });
    assert.doesNotMatch(review, JARGON);
    assert.ok(review.length <= 140, `GitHub's status limit: ${review}`);
  }
  assert.equal(formatUndeclaredPageListStatus(CRAWL_LIST), CRAWL_STATUS);
  assert.equal(formatUndeclaredPageListStatus(CRAWL_LIST, { review: true }), CRAWL_REVIEW_STATUS);
});

// ── the shared verdict ───────────────────────────────────────────────────────

const unasserted = (overrides = {}) => ({
  sourceBinding: { status: 'bound' },
  coverage: { basis: 'unasserted' },
  determinism: { status: 'proven' },
  confidence: { counts: { inaccessible: 0 } },
  comparison: { blocksCertification: false },
  reportConsistency: { ok: true, reason: 'aligned' },
  statesUncertified: 0,
  reviewableCounts: { dom: 0, style: 1, state: 0 },
  surfaces: [],
  inventory: { added: [], removed: [], unacknowledged: [], staleAcknowledgements: [] },
  dataResidue: { blocking: 0, unacknowledged: [] },
  ...overrides,
});
const ADVISORY = {
  gateInventoryRemovals: true,
  baseCaptureFailed: false,
  changed: true,
  allowUnassertedCompleteness: true,
};

test('advisory: an undeclared page list alone is flagged, not failed', () => {
  assert.deepEqual(classifyStyleProofVerdict(unasserted(), ADVISORY), {
    state: 'STYLE_REVIEW_REQUIRED',
    reviewableChanged: true,
    dataResidueKeys: [],
    pageListUndeclared: true,
  });
  const quiet = classifyStyleProofVerdict(unasserted({ reviewableCounts: { dom: 0, style: 0, state: 0 } }), {
    ...ADVISORY,
    changed: false,
  });
  assert.equal(quiet.state, 'NO_REVIEWABLE_STYLE_CHANGES');
  assert.equal(quiet.pageListUndeclared, true);
});

test('without the advisory option an undeclared page list still fails certification', () => {
  const strict = { gateInventoryRemovals: true, baseCaptureFailed: false, changed: true };
  for (const options of [
    strict,
    { ...strict, certifyGate: true },
    { ...ADVISORY, allowUnassertedCompleteness: false },
  ]) {
    const verdict = classifyStyleProofVerdict(unasserted(), options);
    assert.equal(verdict.state, 'CERTIFICATION_FAILED');
    assert.equal(verdict.pageListUndeclared, false);
  }
});

// Each second gap: re-checked with coverage counted as complete, it still fails as before.
const SECOND_GAPS = [
  ['determinism unknown', { determinism: { status: 'unknown' } }, 'CERTIFICATION_FAILED'],
  ['determinism not proven', { determinism: { status: 'unproven' } }, 'CERTIFICATION_FAILED'],
  [
    'report and diff disagree',
    { reportConsistency: { ok: false, reason: 'raw_only_no_reviewable' } },
    'CERTIFICATION_FAILED',
  ],
  ['Change Reach gate held', { reach: { blocking: 2 } }, 'CERTIFICATION_FAILED'],
  ['unbound source', { sourceBinding: { status: 'unbound' } }, 'CERTIFICATION_FAILED'],
  ['inaccessible page', { confidence: { counts: { inaccessible: 1 } } }, 'CERTIFICATION_FAILED'],
  ['product states not comparable', { comparison: { blocksCertification: true } }, 'CERTIFICATION_FAILED'],
  ['forced states incomplete', { statesUncertified: 1 }, 'CERTIFICATION_FAILED'],
  ['head-only volatility', { volatility: { headOnly: ['body > main'] } }, 'CERTIFICATION_FAILED'],
  ['live text freeze broken', { liveTextFreeze: { violated: true } }, 'CERTIFICATION_FAILED'],
  ['partial baseline', { partialBaseline: true }, 'CERTIFICATION_FAILED'],
  [
    'inventory removal',
    {
      inventory: { added: [], removed: ['route:/about'], unacknowledged: ['route:/about'], staleAcknowledgements: [] },
    },
    'INVENTORY_REMOVAL_UNACKNOWLEDGED',
  ],
  ['data residue', { dataResidue: { blocking: 1, unacknowledged: ['index·/api'] } }, 'DATA_RESIDUE_UNACKNOWLEDGED'],
];
for (const [name, overrides, expected] of SECOND_GAPS) {
  test(`advisory: an undeclared page list plus ${name} still fails as before`, () => {
    const verdict = classifyStyleProofVerdict(unasserted(overrides), ADVISORY);
    assert.equal(verdict.state, expected);
    assert.equal(verdict.pageListUndeclared, false);
  });
}

test('advisory: a declared page with no capture is not an undeclared page list and still fails', () => {
  const verdict = classifyStyleProofVerdict(unasserted({ coverage: { basis: 'incomplete' } }), ADVISORY);
  assert.equal(verdict.state, 'CERTIFICATION_FAILED');
  assert.equal(verdict.pageListUndeclared, false);
});

test('advisory: a failed base capture keeps its own state', () => {
  const verdict = classifyStyleProofVerdict(unasserted(), { ...ADVISORY, baseCaptureFailed: true });
  assert.equal(verdict.state, 'DEGRADED_BASELINE');
});

// ── the diff and report CLIs ─────────────────────────────────────────────────

test('styleproof-diff without the flag still exits 1 on an undeclared page list', (t) => {
  const { dir, base, head } = bundles();
  t.after(() => rmTmp(dir));
  const { code, out } = runCli(DIFF, [base, head], dir);
  assert.equal(code, 1, out);
  assert.match(out, /completeness NOT asserted — refusing certification/);
});

test('styleproof-diff with the flag exits 0, names the pages and records that it does not certify fully', (t) => {
  const { dir, base, head } = bundles();
  t.after(() => rmTmp(dir));
  const json = path.join(dir, 'diff.json');
  const { code, out } = runCli(DIFF, [base, head, FLAG, '--json', json], dir);
  assert.equal(code, 0, out);
  assert.ok(out.includes(CRAWL_LINE), out);
  assert.match(out, /does NOT certify fully/);
  const receipt = JSON.parse(fs.readFileSync(json, 'utf8'));
  assert.equal(receipt.certifiesFully, false);
  assert.equal(receipt.diagnostic, false, 'not the diagnostic --allow-unasserted mode');
  assert.deepEqual(receipt.coverage.basis, 'unasserted');
  assert.deepEqual(receipt.pageList, CRAWL_LIST);
});

/** The two trusted SHAs that bind a run to the bundles' manifests. */
const bound = () => [
  '--expected-before-sha',
  fixtureCommitSha('base-sha'),
  '--expected-after-sha',
  fixtureCommitSha('head-sha'),
];

test('a bound advisory run with no page list never writes certifiesFully: true; a declared list does', (t) => {
  const undeclared = bundles();
  const declared = bundles({ expected: ['about-html', 'index'] });
  t.after(() => [undeclared, declared].forEach(({ dir }) => rmTmp(dir)));
  const json = (dir) => path.join(dir, 'diff.json');
  const flagged = runCli(
    DIFF,
    [undeclared.base, undeclared.head, FLAG, ...bound(), '--json', json(undeclared.dir)],
    undeclared.dir,
  );
  assert.equal(flagged.code, 0, flagged.out);
  const flaggedReceipt = JSON.parse(fs.readFileSync(json(undeclared.dir), 'utf8'));
  assert.equal(flaggedReceipt.sourceBinding.status, 'bound', 'bound, so only the page list can stop it');
  assert.equal(flaggedReceipt.certifiesFully, false);

  // Control: the same clean bound run with a declared list certifies fully.
  const control = runCli(
    DIFF,
    [declared.base, declared.head, FLAG, ...bound(), '--json', json(declared.dir)],
    declared.dir,
  );
  assert.equal(control.code, 0, control.out);
  const controlReceipt = JSON.parse(fs.readFileSync(json(declared.dir), 'utf8'));
  assert.equal(controlReceipt.sourceBinding.status, 'bound');
  assert.equal(controlReceipt.certifiesFully, true);
});

test('styleproof-diff with the flag still exits 1 on a style change, unknown determinism or a missing declared page', (t) => {
  const changed = bundles({ headColor: 'blue' });
  const unknown = bundles({ determinism: null });
  const incomplete = bundles({ expected: ['about-html', 'index', 'pricing'] });
  t.after(() => [changed, unknown, incomplete].forEach(({ dir }) => rmTmp(dir)));
  const style = runCli(DIFF, [changed.base, changed.head, FLAG], changed.dir);
  assert.equal(style.code, 1, style.out);
  assert.match(style.out, /no page list declared \(advisory, does not certify fully\)/);
  const determinism = runCli(DIFF, [unknown.base, unknown.head, FLAG], unknown.dir);
  assert.equal(determinism.code, 1, determinism.out);
  assert.match(determinism.out, /determinism basis unknown — refusing certification/);
  const missing = runCli(DIFF, [incomplete.base, incomplete.head, FLAG], incomplete.dir);
  assert.equal(missing.code, 1, missing.out);
  assert.match(missing.out, /coverage INCOMPLETE/);
});

test('styleproof-report with the flag opens with the plain line and records pageList; without it, neither', (t) => {
  const { dir, base, head } = bundles({ headColor: 'blue' });
  t.after(() => rmTmp(dir));
  const flagged = runCli(REPORT, [base, head, '--out', path.join(dir, 'flagged'), FLAG], dir);
  assert.ok([0, 1].includes(flagged.code), flagged.out);
  const md = fs.readFileSync(path.join(dir, 'flagged', 'report.md'), 'utf8');
  const title = md.indexOf('## 🗺️ StyleProof report');
  const opening = md.slice(title, md.indexOf('\n## ', title + 1));
  assert.ok(opening.includes(`⚠ ${CRAWL_LINE}`), md);
  assert.ok(
    fs.readFileSync(path.join(dir, 'flagged', 'report.html'), 'utf8').includes('StyleProof compared the 2 pages'),
  );
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'flagged', 'report.json'), 'utf8')).pageList, CRAWL_LIST);

  const plain = runCli(REPORT, [base, head, '--out', path.join(dir, 'plain')], dir);
  assert.ok([0, 1].includes(plain.code), plain.out);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'plain', 'report.md'), 'utf8'), /StyleProof compared the/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'plain', 'report.json'), 'utf8')).pageList, undefined);
});

// ── the Action ───────────────────────────────────────────────────────────────

/** Run one Action bash step with a stub `node` that records its arguments. */
function stepArguments(id, mode) {
  const dir = mkTmp('styleproof-page-list-step-');
  try {
    const bin = path.join(dir, 'bin');
    fs.mkdirSync(bin);
    const log = path.join(dir, 'node-args');
    fs.writeFileSync(path.join(bin, 'node'), `#!/bin/bash\necho "$*" >> "${log}"\nexit 0\n`, { mode: 0o755 });
    const step = action.runs.steps.find((entry) => entry.id === id);
    const result = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', step.run], {
      cwd: dir,
      encoding: 'utf8',
      env: {
        PATH: `${bin}:${process.env.PATH}`,
        GITHUB_ACTION_PATH: root,
        GITHUB_OUTPUT: path.join(dir, 'outputs'),
        STYLEPROOF_MODE: mode,
        STYLEPROOF_REQUIRE_STATE_IDENTITY: 'false',
        STYLEPROOF_INCLUDE_CONTENT: 'false',
        STYLEPROOF_EXPECTED_BASE_SHA: 'b'.repeat(40),
        STYLEPROOF_EXPECTED_HEAD_SHA: 'c'.repeat(40),
        STYLEPROOF_BASELINE_DIR: 'base',
        STYLEPROOF_FRESH_DIR: 'head',
        REPORT_STORAGE: 'artifact',
        REPORT_MAX_BYTES: '2000000',
      },
    });
    assert.equal(result.status, 0, `${id} ${mode}: ${result.stderr}${result.stdout}`);
    const bins = { diff: 'styleproof-diff.mjs', report: 'styleproof-report.mjs' };
    return fs
      .readFileSync(log, 'utf8')
      .split('\n')
      .find((line) => line.includes(bins[id]));
  } finally {
    rmTmp(dir);
  }
}

for (const id of ['diff', 'report']) {
  test(`the Action's ${id} step passes the page-list flag in advisory mode only`, () => {
    assert.ok(stepArguments(id, 'advisory').includes(FLAG));
    for (const mode of ['certify', 'review-gate', 'migration']) {
      assert.ok(!stepArguments(id, mode).includes(FLAG), `${mode} must keep failing on it`);
    }
  });
}

/** Run the Action's literal verdict step on a diff receipt. */
async function runVerdictStep(diff, { advisory }) {
  const step = action.runs.steps.find((entry) => entry.id === 'verdict');
  const files = {
    'styleproof-diff.json': JSON.stringify(diff),
    'styleproof-report/report.json': JSON.stringify({ pageList: diff.pageList }),
  };
  const outputs = {};
  const script = step.with.script
    .replace("'${{ steps.config.outputs.gate-inventory-removals }}'", "'true'")
    .replace("'${{ steps.diff.outputs.changed }}'", "'true'");
  const env = {
    GITHUB_ACTION_PATH: root,
    STYLEPROOF_BASE_CAPTURE_FAILED: 'false',
    STYLEPROOF_CERTIFY_GATE: 'false',
    STYLEPROOF_UNTRUSTED_CAPTURE: 'false',
    STYLEPROOF_ADVISORY_MODE: String(advisory),
  };
  assert.equal(step.env.STYLEPROOF_ADVISORY_MODE, "${{ inputs.mode == 'advisory' }}");
  const fakeFs = {
    readFileSync: (file) => files[file],
    writeFileSync: (file, body) => {
      files[file] = body;
    },
  };
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  await new AsyncFunction('require', 'core', 'process', script)(
    (name) => (name === 'fs' ? fakeFs : undefined),
    { setOutput: (key, value) => (outputs[key] = value), info() {} },
    { env },
  );
  return { outputs, report: JSON.parse(files['styleproof-report/report.json']) };
}

const actionDiff = (overrides = {}) => ({
  ...unasserted(),
  certifiesFully: false,
  pageList: CRAWL_LIST,
  ...overrides,
});

test("the Action's verdict step flags the page list in advisory mode and keeps certifiesFully false", async () => {
  const advisory = await runVerdictStep(actionDiff(), { advisory: true });
  assert.equal(advisory.outputs.state, 'STYLE_REVIEW_REQUIRED');
  assert.equal(advisory.outputs['page-list-undeclared'], 'true');
  assert.equal(advisory.report.certifiesFully, false);
  assert.equal(advisory.report.pageListUndeclared, true, 'the comment and status read it from report.json');
  assert.equal(advisory.report.actionTrustState, 'STYLE_REVIEW_REQUIRED');

  const other = await runVerdictStep(actionDiff(), { advisory: false });
  assert.equal(other.outputs.state, 'CERTIFICATION_FAILED');
  assert.equal(other.outputs['page-list-undeclared'], 'false');
  assert.equal(other.report.pageListUndeclared, false);

  const second = await runVerdictStep(actionDiff({ determinism: { status: 'unknown' } }), { advisory: true });
  assert.equal(second.outputs.state, 'CERTIFICATION_FAILED');
  assert.equal(second.outputs['page-list-undeclared'], 'false');
  assert.equal(second.report.pageListUndeclared, false);
  assert.equal(second.report.certifiesFully, false);
});

/** A real report directory from styleproof-report with the flag, as the verdict step leaves it. */
function advisoryReport(t, options) {
  const fixture = bundles(options);
  t.after(() => rmTmp(fixture.dir));
  const out = path.join(fixture.dir, 'styleproof-report');
  const run = runCli(REPORT, [fixture.base, fixture.head, '--out', out, FLAG], fixture.dir);
  assert.ok([0, 1].includes(run.code), run.out);
  const reportJson = path.join(out, 'report.json');
  fs.writeFileSync(
    reportJson,
    JSON.stringify({ ...JSON.parse(fs.readFileSync(reportJson, 'utf8')), pageListUndeclared: true }),
  );
  return out;
}

test('the advisory comment keeps its change section and ends with the plain line in place of the evidence footer, once', async (t) => {
  const reportDir = advisoryReport(t, { headColor: 'blue' });
  assert.ok(fs.readFileSync(path.join(reportDir, 'report.md'), 'utf8').includes(`⚠ ${CRAWL_LINE}`));
  const body = await runActionComment({
    reportDir,
    mode: 'advisory',
    trustState: 'STYLE_REVIEW_REQUIRED',
    storage: 'artifact',
  });
  assert.match(body, /\n### /, 'the comment carries a real change section');
  assert.ok(body.includes(`---\n_${CRAWL_LINE}_`), body);
  assert.equal(body.split(CRAWL_LINE).length - 1, 1, 'the line is said once, not also in the opening');
  assert.doesNotMatch(body, VAGUE_FOOTER);

  // The other modes keep their failure footer: there the verdict step records false.
  const reportJson = path.join(reportDir, 'report.json');
  fs.writeFileSync(
    reportJson,
    JSON.stringify({ ...JSON.parse(fs.readFileSync(reportJson, 'utf8')), pageListUndeclared: false }),
  );
  for (const mode of ['review-gate', 'certify', 'migration']) {
    const failed = await runActionComment({ reportDir, mode, trustState: 'CERTIFICATION_FAILED', storage: 'artifact' });
    assert.match(failed, VAGUE_FOOTER, mode);
  }
  // So does advisory mode when a second gap keeps the strict state.
  const strict = await runActionComment({
    reportDir,
    mode: 'advisory',
    trustState: 'CERTIFICATION_FAILED',
    storage: 'artifact',
  });
  assert.match(strict, VAGUE_FOOTER);
});

test('fifteen pages and no change: the comment and the run summary carry every key, and nothing points at report.json', async (t) => {
  const pages = Array.from({ length: 15 }, (_, i) => `page-${String(i).padStart(2, '0')}`);
  const reportDir = advisoryReport(t, { basePages: pages });
  // No report is uploaded on a clean run, so only the comment and the run summary (report.md) reach the reader.
  const body = await runActionComment({
    reportDir,
    mode: 'advisory',
    trustState: 'NO_REVIEWABLE_STYLE_CHANGES',
    storage: 'artifact',
    upload: false,
  });
  assert.match(body, /Nothing changed, so no report was uploaded/);
  const summary = fs.readFileSync(path.join(reportDir, 'report.md'), 'utf8');
  for (const [where, text] of [
    ['comment', body],
    ['run summary', summary],
  ]) {
    assert.doesNotMatch(text, /in report\.json/, where);
    assert.match(text, /<summary>All 15 page keys<\/summary>/, where);
    for (const page of pages) assert.ok(text.includes(`'${page}'`), `${where}: ${page}`);
  }
});

test('the advisory status is green with a plain sentence; review-gate stays red as before', async () => {
  const report = { actionTrustState: 'STYLE_REVIEW_REQUIRED', pageList: CRAWL_LIST, pageListUndeclared: true };
  const advisory = reviewRun({ mode: 'advisory', existingComment: false, reportJson: report });
  await advisory.runStep('comment');
  await advisory.runStep('status');
  assert.equal(advisory.statuses[0].state, 'success');
  assert.equal(advisory.statuses[0].description, CRAWL_REVIEW_STATUS);
  assert.notEqual(advisory.statuses[0].description, VAGUE_STATUS);

  const gate = reviewRun({
    mode: 'review-gate',
    existingComment: false,
    reportJson: { ...report, actionTrustState: 'CERTIFICATION_FAILED', pageListUndeclared: false },
  });
  gate.values['steps.verdict.outputs.state'] = 'CERTIFICATION_FAILED';
  await gate.runStep('comment');
  await gate.runStep('status');
  assert.equal(gate.statuses[0].state, 'failure');
  assert.equal(gate.statuses[0].description, VAGUE_STATUS);
  assert.notEqual(gate.statuses[0].description, signOffDescription);
});

test("the Action's last gate still fails the job on CERTIFICATION_FAILED in every mode", () => {
  const step = action.runs.steps.find((entry) => entry.name === 'Block on unapprovable certification failures');
  assert.equal(step.if, undefined, 'runs in every mode');
  for (const [state, status] of [
    ['CERTIFICATION_FAILED', 1],
    ['STYLE_REVIEW_REQUIRED', 0],
  ]) {
    const result = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', step.run], {
      encoding: 'utf8',
      env: { ...process.env, STYLEPROOF_TRUST_STATE: state },
    });
    assert.equal(result.status, status, `${state}: ${result.stdout}${result.stderr}`);
  }
});

test("the Action's report merge refuses a report whose page list disagrees with the diff's", (t) => {
  const { dir, base, head } = bundles();
  t.after(() => rmTmp(dir));
  const diff = runCli(DIFF, [base, head, FLAG, ...bound(), '--json', path.join(dir, 'styleproof-diff.json')], dir);
  assert.equal(diff.code, 0, diff.out);
  const report = runCli(REPORT, [base, head, '--out', path.join(dir, 'styleproof-report'), FLAG, ...bound()], dir);
  assert.ok([0, 1].includes(report.code), report.out);
  const step = action.runs.steps.find((entry) => entry.id === 'report');
  const script = step.run.match(/node --input-type=module <<'NODE'\n([\s\S]*?)\nNODE/)?.[1];
  assert.ok(script, 'the report step carries the merge program');
  fs.writeFileSync(path.join(dir, 'merge.mjs'), script);
  const merge = () =>
    spawnSync(process.execPath, ['merge.mjs'], {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        STYLEPROOF_INCLUDE_CONTENT: 'false',
        STYLEPROOF_EXPECTED_BASE_SHA: fixtureCommitSha('base-sha'),
        STYLEPROOF_EXPECTED_HEAD_SHA: fixtureCommitSha('head-sha'),
        GITHUB_ACTION_PATH: root,
        GITHUB_OUTPUT: path.join(dir, 'github-output'),
      },
    });
  const accepted = merge();
  assert.equal(accepted.status, 0, accepted.stderr || accepted.stdout);

  const reportJson = path.join(dir, 'styleproof-report', 'report.json');
  const generated = JSON.parse(fs.readFileSync(reportJson, 'utf8'));
  for (const pageList of [{ ...generated.pageList, pages: ['index'] }, undefined]) {
    fs.writeFileSync(reportJson, JSON.stringify({ ...generated, pageList }));
    const refused = merge();
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /StyleProof page-list receipts disagree with the validated diff/);
  }
});
