import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { assessCertificationEvidence, classifyStyleProofVerdict } from '../dist/verdict.js';
import test from 'node:test';
import {
  readMapManifest,
  MAX_CAPTURE_EVIDENCE_FILES,
  MAX_CAPTURE_EVIDENCE_FILE_BYTES,
  MAX_CAPTURE_EVIDENCE_TOTAL_BYTES,
} from '../dist/map-store.js';
import { makeMap, writeCapture } from './helpers.mjs';
import { stampCertifyingFixture } from './certifying-fixture.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const actionYml = fs.readFileSync(path.join(here, '..', 'action.yml'), 'utf8');
const dogfoodYml = fs.readFileSync(path.join(here, '..', '.github/workflows/action-dogfood.yml'), 'utf8');
const publishBin = fs.readFileSync(path.join(here, '..', 'bin', 'styleproof-publish-report.mjs'), 'utf8');
const publishModule = fs.readFileSync(path.join(here, '..', 'src', 'report-publish.ts'), 'utf8');
const gitDataModule = fs.readFileSync(path.join(here, '..', 'src', 'github-git-data.ts'), 'utf8');

test('artifact size step preserves receipts with tiny, zero and negative remaining budgets', (t) => {
  const step = actionYml.match(/- name: Bound the artifact report size[\s\S]*?(?=\n\s{4}- id: publish)/);
  assert.ok(step);

  const program = step[0].match(/node --input-type=module <<'NODE'\n([\s\S]*?) {8}NODE/)[1].replace(/^ {8}/gm, '');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-action-budget-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const dir = path.join(root, 'styleproof-report');
  fs.mkdirSync(dir);
  const markdown = '# Receipt report\n';
  const json = JSON.stringify({ receipt: 'x'.repeat(5000) });
  fs.writeFileSync(path.join(dir, 'report.md'), markdown);
  fs.writeFileSync(path.join(dir, 'report.json'), json);

  for (const remaining of [100, 0, -100]) {
    const child = spawnSync(process.execPath, ['--input-type=module'], {
      input: program,
      cwd: root,
      encoding: 'utf8',
      env: {
        ...process.env,
        GITHUB_ACTION_PATH: path.join(here, '..'),
        REPORT_STORAGE: 'artifact',
        REPORT_MAX_BYTES: String(Buffer.byteLength(markdown + json) + remaining),
      },
    });

    assert.equal(child.status, 0, child.stderr);
    assert.match(fs.readFileSync(path.join(dir, 'report.html'), 'utf8'), /Receipt report/);

    assert.equal(fs.readFileSync(path.join(dir, 'report.json'), 'utf8'), json);
  }
});

test('artifact HTML can use a budget above 2 MB', (t) => {
  const step = actionYml.match(/- name: Bound the artifact report size[\s\S]*?(?=\n\s{4}- id: publish)/)[0];
  const program = step.match(/node --input-type=module <<'NODE'\n([\s\S]*?) {8}NODE/)[1].replace(/^ {8}/gm, '');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-large-budget-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, 'styleproof-report');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'report.md'), '# Large report\n' + 'Report text. '.repeat(180_000));
  fs.writeFileSync(path.join(dir, 'report.json'), '{}');

  const child = spawnSync(process.execPath, ['--input-type=module'], {
    input: program,
    cwd: root,
    encoding: 'utf8',
    env: {
      ...process.env,
      GITHUB_ACTION_PATH: path.join(here, '..'),
      REPORT_STORAGE: 'artifact',
      REPORT_MAX_BYTES: '5000000',
    },
  });

  assert.equal(child.status, 0, child.stderr);
  assert.ok(fs.statSync(path.join(dir, 'report.html')).size > 2_000_000);
});

test('report generation only passes the budget in artifact mode', () => {
  const step = actionYml.match(/- id: report\n[\s\S]*?node .*styleproof-report.mjs.*\n/)[0];
  const script = step.split('      run: |\n')[1].replace(/^ {8}/gm, '');
  const setup = script.slice(script.indexOf('report_budget_arguments=()'));

  for (const storage of ['branch', 'artifact']) {
    const child = spawnSync('bash', ['-c', 'node() { printf "%s\\n" "$@"; };\n' + setup], {
      encoding: 'utf8',
      env: {
        ...process.env,
        GITHUB_ACTION_PATH: '.',
        STYLEPROOF_BASELINE_DIR: 'before',
        STYLEPROOF_FRESH_DIR: 'after',
        REPORT_STORAGE: storage,
        REPORT_MAX_BYTES: 'invalid',
        STYLEPROOF_EXPECTED_BASE_SHA: 'base',
        STYLEPROOF_EXPECTED_HEAD_SHA: 'head',
        STYLEPROOF_INCLUDE_CONTENT: 'false',
        STYLEPROOF_REQUIRE_STATE_IDENTITY: 'false',
        STYLEPROOF_MODE: 'advisory',
      },
    });

    assert.equal(child.status, 0, child.stderr);
    assert.equal(child.stdout.includes('--report-max-bytes'), storage === 'artifact');
  }
});

function extractActionStep(stepStartPattern, stepEndPattern) {
  return actionYml.match(new RegExp(`${stepStartPattern}[\\s\\S]*?(?=${stepEndPattern})`));
}

// Execute the exact trusted github-script program and its declared environment.
async function runActionProgram(stepName, values, { files = {}, github = {} } = {}) {
  const step = extractActionStep(`- (?:id|name): ${stepName}`, '\\n\\s{4}#|\\n\\s{4}- id:|\\n\\s{4}- name:');
  assert.ok(step, `action.yml should contain ${stepName}`);
  const resolve = (_, expression) => {
    assert.ok(Object.hasOwn(values, expression), `missing fixture value: ${expression}`);
    return values[expression];
  };
  const env = { GITHUB_ACTION_PATH: path.join(here, '..') };
  for (const [, name, expression] of step[0].matchAll(/^ {8}([A-Z_]+): \$\{\{ (.+?) \}\}$/gm)) {
    env[name] = resolve(null, expression);
  }
  const script = step[0].split('script: |\n')[1].replace(/\$\{\{ (.+?) \}\}/g, resolve);
  const outputs = {};
  const core = { setOutput: (name, value) => (outputs[name] = String(value)), info() {}, warning() {} };
  const require = (name) => {
    assert.equal(name, 'fs');
    return { existsSync: (file) => Object.hasOwn(files, file), readFileSync: (file) => files[file] };
  };
  const context = { repo: { owner: 'acme', repo: 'app' }, payload: { repository: { private: false } } };
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  await new AsyncFunction('require', 'process', 'github', 'context', 'core', script)(
    require,
    { env },
    github,
    context,
    core,
  );
  return outputs;
}

function actionRuntimeInstallScript() {
  const match = actionYml.match(
    /- name: Install StyleProof action runtime[\s\S]*?run: \|\n([\s\S]*?)(?=\n\s{4}#|\n\s{4}- id:)/,
  );
  assert.ok(match, 'action.yml should include an action runtime install script');
  return `${match[1]
    .split('\n')
    .map((line) => line.replace(/^ {8}/, ''))
    .join('\n')}\n`;
}

function actionReportMergeScript() {
  const match = actionYml.match(/ {8}node --input-type=module <<'NODE'\n([\s\S]*?)\n {8}NODE/);
  assert.ok(match, 'action.yml should contain the report merge Node program');
  return `${match[1]
    .split('\n')
    .map((line) => line.replace(/^ {8}/, ''))
    .join('\n')}\n`;
}

function actionVerdictScript({ baseCaptureFailed, changed, certifyGate = false }) {
  const match = actionYml.match(/- id: verdict[\s\S]*?script: \|\n([\s\S]*?)(?=\n\s{4}#|\n\s{4}- id:|\n\s{4}- name:)/);
  assert.ok(match, 'action.yml should contain the verdict github-script program');
  const script = match[1]
    .split('\n')
    .map((line) => line.replace(/^ {10}/, ''))
    .join('\n')
    .replace("'${{ steps.config.outputs.gate-inventory-removals }}'", "'true'")
    .replace("'${{ steps.diff.outputs.changed }}'", `'${changed ? 'true' : 'false'}'`);
  return `
const outputs = {};
const core = {
  setOutput(name, value) { outputs[name] = String(value); },
  info() {},
};
process.env.GITHUB_ACTION_PATH = ${JSON.stringify(path.join(here, '..'))};
process.env.STYLEPROOF_BASE_CAPTURE_FAILED = ${JSON.stringify(baseCaptureFailed ? 'true' : 'false')};
process.env.STYLEPROOF_CERTIFY_GATE = ${JSON.stringify(certifyGate ? 'true' : 'false')};
(async () => {
${script}
require('fs').writeFileSync(process.env.STYLEPROOF_VERDICT_OUTPUT, JSON.stringify(outputs));
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
`;
}

function certifyingVerdictReceipt(overrides = {}) {
  return {
    sourceBinding: { status: 'bound' },
    coverage: { basis: 'complete' },
    determinism: { status: 'proven' },
    confidence: { counts: { inaccessible: 0 } },
    comparison: { blocksCertification: false },
    reportConsistency: { ok: true, reason: 'aligned' },
    statesUncertified: 0,
    reviewableCounts: { dom: 0, style: 0, state: 0 },
    surfaces: [],
    inventory: { added: [], removed: [], unacknowledged: [], staleAcknowledgements: [] },
    dataResidue: { blocking: 0, unacknowledged: [] },
    ...overrides,
  };
}

test('Action source-binding validator rejects runtime-only in bound receipts', () => {
  const program = actionReportMergeScript();
  // Slice the validators out of the inline Action script; update these markers if they are renamed.
  const validators = program.slice(
    program.indexOf('const exactKeys ='),
    program.indexOf('if (!validSourceBinding(diff.sourceBinding'),
  );
  const captured = { algorithm: 'sha256', digest: 'c'.repeat(64), fileCount: 2, mapCount: 1, byteCount: 4 };
  const empty = {
    algorithm: 'sha256',
    digest: 'f48e6aba19b611a71a2cd234bf3994d257291364f54080d3ad4f1b5be79902fd',
    fileCount: 0,
    mapCount: 0,
    byteCount: 0,
  };
  for (const missing of [null, 'before', 'after', 'both']) {
    const evidence = {
      version: 1,
      before: missing === 'before' || missing === 'both' ? empty : captured,
      after: missing === 'after' || missing === 'both' ? empty : captured,
    };
    const receipt = { evidenceBinding: evidence };
    const validate = new Function(
      'isDeepStrictEqual',
      'process',
      'diff',
      'generated',
      'MAX_CAPTURE_EVIDENCE_FILES',
      'MAX_CAPTURE_EVIDENCE_FILE_BYTES',
      'MAX_CAPTURE_EVIDENCE_TOTAL_BYTES',
      `${validators}\nreturn validSourceBinding;`,
    )(
      isDeepStrictEqual,
      { env: { STYLEPROOF_EXPECTED_BASE_SHA: 'a'.repeat(40), STYLEPROOF_EXPECTED_HEAD_SHA: 'b'.repeat(40) } },
      receipt,
      receipt,
      MAX_CAPTURE_EVIDENCE_FILES,
      MAX_CAPTURE_EVIDENCE_FILE_BYTES,
      MAX_CAPTURE_EVIDENCE_TOTAL_BYTES,
    );
    const binding = {
      status: 'bound',
      before: {
        expected: 'a'.repeat(40),
        observed: evidence.before === empty ? null : 'a'.repeat(40),
        result: evidence.before === empty ? 'no-capture' : 'matched',
      },
      after: {
        expected: 'b'.repeat(40),
        observed: evidence.after === empty ? null : 'b'.repeat(40),
        result: evidence.after === empty ? 'no-capture' : 'matched',
      },
    };
    for (const compatibility of ['matched', 'runtime-only', 'not-applicable', 'unknown']) {
      assert.equal(
        validate({ ...binding, compatibility }, evidence),
        compatibility === (missing === null ? 'matched' : 'not-applicable'),
        `${compatibility}, missing=${missing}`,
      );
    }
    assert.equal(validate({ ...binding, status: 'unverified', compatibility: 'runtime-only' }, evidence), false);
  }
});

test('production diff and report receipts pass through the exact Action merge program', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-action-receipts-'));
  try {
    const before = path.join(root, 'before');
    const after = path.join(root, 'after');
    const state = { id: 'home-ready', revision: 'fixture-v2' };
    const map = {
      ...makeMap({ elements: { 'body > button:nth-child(1)': { tag: 'button', style: { color: 'black' } } } }),
      metadata: { productState: state },
    };
    writeCapture(before, 'home@1280', map, null);
    writeCapture(after, 'home@1280', map, null);
    stampCertifyingFixture(before, 'a'.repeat(40));
    stampCertifyingFixture(after, 'b'.repeat(40));

    const diff = spawnSync(
      process.execPath,
      [
        path.join(here, '..', 'bin/styleproof-diff.mjs'),
        before,
        after,
        '--json',
        'styleproof-diff.json',
        '--expected-before-sha',
        'a'.repeat(40),
        '--expected-after-sha',
        'b'.repeat(40),
      ],
      { cwd: root, encoding: 'utf8' },
    );
    assert.equal(diff.status, 0, diff.stderr || diff.stdout);
    const report = spawnSync(
      process.execPath,
      [
        path.join(here, '..', 'bin/styleproof-report.mjs'),
        before,
        after,
        '--out',
        'styleproof-report',
        '--layout',
        'legacy',
        '--expected-before-sha',
        'a'.repeat(40),
        '--expected-after-sha',
        'b'.repeat(40),
      ],
      { cwd: root, encoding: 'utf8' },
    );
    assert.equal(report.status, 0, report.stderr || report.stdout);

    const mergeScript = path.join(root, 'merge.mjs');
    const output = path.join(root, 'github-output');
    const reportMergeScript = actionReportMergeScript();
    assert.match(
      reportMergeScript,
      /MAX_CAPTURE_EVIDENCE_FILES,\s*MAX_CAPTURE_EVIDENCE_FILE_BYTES,\s*MAX_CAPTURE_EVIDENCE_TOTAL_BYTES/,
      'the Action merge must import the producer evidence bounds',
    );
    assert.doesNotMatch(
      reportMergeScript,
      /const MAX_CAPTURE_EVIDENCE_TOTAL_BYTES\s*=/,
      'the Action merge must not redeclare the aggregate evidence bound',
    );
    fs.writeFileSync(mergeScript, reportMergeScript);
    fs.writeFileSync(output, '');
    const actionEnv = {
      ...process.env,
      STYLEPROOF_INCLUDE_CONTENT: 'false',
      STYLEPROOF_EXPECTED_BASE_SHA: 'a'.repeat(40),
      STYLEPROOF_EXPECTED_HEAD_SHA: 'b'.repeat(40),
      GITHUB_ACTION_PATH: path.join(here, '..'),
      GITHUB_OUTPUT: output,
    };
    const merge = spawnSync(process.execPath, [mergeScript], {
      cwd: root,
      encoding: 'utf8',
      env: actionEnv,
    });
    assert.equal(merge.status, 0, merge.stderr || merge.stdout);

    const reportJsonPath = path.join(root, 'styleproof-report', 'report.json');
    const diffJsonPath = path.join(root, 'styleproof-diff.json');
    const honestReport = JSON.parse(fs.readFileSync(reportJsonPath, 'utf8'));
    const honestDiff = JSON.parse(fs.readFileSync(diffJsonPath, 'utf8'));

    const emptyBefore = path.join(root, 'empty-before');
    fs.mkdirSync(emptyBefore);
    const firstAdoptionDiffPath = path.join(root, 'first-adoption-diff.json');
    const firstAdoptionReportDir = path.join(root, 'first-adoption-report');
    const firstAdoptionDiffRun = spawnSync(
      process.execPath,
      [
        path.join(here, '..', 'bin/styleproof-diff.mjs'),
        emptyBefore,
        after,
        '--json',
        firstAdoptionDiffPath,
        '--expected-before-sha',
        'a'.repeat(40),
        '--expected-after-sha',
        'b'.repeat(40),
      ],
      { cwd: root, encoding: 'utf8' },
    );
    assert.equal(firstAdoptionDiffRun.status, 3, firstAdoptionDiffRun.stderr || firstAdoptionDiffRun.stdout);
    const firstAdoptionReportRun = spawnSync(
      process.execPath,
      [
        path.join(here, '..', 'bin/styleproof-report.mjs'),
        emptyBefore,
        after,
        '--out',
        firstAdoptionReportDir,
        '--layout',
        'legacy',
        '--expected-before-sha',
        'a'.repeat(40),
        '--expected-after-sha',
        'b'.repeat(40),
      ],
      { cwd: root, encoding: 'utf8' },
    );
    assert.equal(firstAdoptionReportRun.status, 1, firstAdoptionReportRun.stderr || firstAdoptionReportRun.stdout);
    const firstAdoptionReport = JSON.parse(fs.readFileSync(path.join(firstAdoptionReportDir, 'report.json'), 'utf8'));
    const firstAdoptionDiff = JSON.parse(fs.readFileSync(firstAdoptionDiffPath, 'utf8'));
    fs.writeFileSync(reportJsonPath, JSON.stringify(firstAdoptionReport));
    fs.writeFileSync(diffJsonPath, JSON.stringify(firstAdoptionDiff));
    const firstAdoption = spawnSync(process.execPath, [mergeScript], {
      cwd: root,
      encoding: 'utf8',
      env: actionEnv,
    });
    // #475: first adoption is blocked EARLIER and harder than the merge program —
    // `styleproof-diff` exits 3 and `styleproof-report` exits 1 (both asserted
    // above), so the action never reaches this step for a first adoption. The merge
    // program's own job is receipt integrity, and a first-adoption receipt is
    // structurally honest: `validNoCaptureTopology` accepts a `no-capture` side
    // whose comparison is `not-required` for exactly that reason. Until the
    // release-confidence layer was deleted, an unprojectable manifest rejected it
    // here as a side effect.
    assert.equal(firstAdoption.status, 0, firstAdoption.stderr || firstAdoption.stdout);
    const firstAdoptionMerged = JSON.parse(fs.readFileSync(diffJsonPath, 'utf8'));
    assert.equal(firstAdoptionMerged.sourceBinding.before.result, 'no-capture');
    assert.equal(firstAdoptionMerged.comparison.status, 'not-required');

    // #756: a tiled one-sided entry (every tile + honest height) passes; a tampered one does not.
    const runMergeWith = (surfacePatch) => {
      const tiledReport = structuredClone(firstAdoptionReport);
      Object.assign(tiledReport.surfaces[0], surfacePatch);
      fs.writeFileSync(reportJsonPath, JSON.stringify(tiledReport));
      fs.writeFileSync(diffJsonPath, JSON.stringify(firstAdoptionDiff));
      return spawnSync(process.execPath, [mergeScript], { cwd: root, encoding: 'utf8', env: actionEnv });
    };
    const tiles = { image: 'crops/a-1-new.png', images: ['crops/a-1-new.png', 'crops/a-1-new-2.png'] };
    const tiledMerge = runMergeWith({ ...tiles, shownHeight: 1600, capturedHeight: 2140 });
    assert.equal(tiledMerge.status, 0, tiledMerge.stderr || tiledMerge.stdout);
    const overclaimed = runMergeWith({ ...tiles, shownHeight: 2141, capturedHeight: 2140 });
    assert.equal(overclaimed.status, 1, overclaimed.stderr || overclaimed.stdout);
    assert.match(overclaimed.stderr, /missing-baseline surface receipts are missing or malformed/);

    const partialReport = structuredClone(firstAdoptionReport);
    const partialDiff = structuredClone(firstAdoptionDiff);
    const partialSurface = partialReport.surfaces[0];
    partialSurface.isNew = false;
    partialSurface.baselineStatus = 'capture-failed';
    partialReport.baselineFailures = [
      {
        key: partialSurface.surface.replace(/@[^@]+$/, '@auto'),
        reason: 'capture_failed',
        sha: 'a'.repeat(40),
      },
    ];
    partialReport.partialBaseline = true;
    partialDiff.baselineFailures = structuredClone(partialReport.baselineFailures);
    partialDiff.partialBaseline = true;
    partialDiff.explainedMissingBaselineSurfaces = [partialSurface.surface];
    fs.writeFileSync(reportJsonPath, JSON.stringify(partialReport));
    fs.writeFileSync(diffJsonPath, JSON.stringify(partialDiff));
    const honestPartial = spawnSync(process.execPath, [mergeScript], {
      cwd: root,
      encoding: 'utf8',
      env: actionEnv,
    });
    assert.equal(honestPartial.status, 0, honestPartial.stderr || honestPartial.stdout);

    const contradictoryPartial = structuredClone(partialReport);
    contradictoryPartial.surfaces[0].isNew = true;
    contradictoryPartial.surfaces[0].baselineStatus = 'new';
    fs.writeFileSync(reportJsonPath, JSON.stringify(contradictoryPartial));
    fs.writeFileSync(diffJsonPath, JSON.stringify(partialDiff));
    const rejectedPartial = spawnSync(process.execPath, [mergeScript], {
      cwd: root,
      encoding: 'utf8',
      env: actionEnv,
    });
    assert.equal(rejectedPartial.status, 1, rejectedPartial.stderr || rejectedPartial.stdout);
    assert.match(rejectedPartial.stderr, /surface classification disagrees with the validated diff/i);

    const forgedNoCapturePairedReport = structuredClone(honestReport);
    const forgedNoCapturePairedDiff = structuredClone(honestDiff);
    for (const receipt of [forgedNoCapturePairedReport, forgedNoCapturePairedDiff]) {
      receipt.evidenceBinding.before.fileCount = 0;
      receipt.evidenceBinding.before.mapCount = 0;
      receipt.evidenceBinding.before.byteCount = 0;
      receipt.evidenceBinding.before.digest = 'f48e6aba19b611a71a2cd234bf3994d257291364f54080d3ad4f1b5be79902fd';
      receipt.sourceBinding.before.observed = null;
      receipt.sourceBinding.before.result = 'no-capture';
      receipt.sourceBinding.compatibility = 'not-applicable';
    }
    fs.writeFileSync(reportJsonPath, JSON.stringify(forgedNoCapturePairedReport));
    fs.writeFileSync(diffJsonPath, JSON.stringify(forgedNoCapturePairedDiff));
    const forgedNoCapturePaired = spawnSync(process.execPath, [mergeScript], {
      cwd: root,
      encoding: 'utf8',
      env: actionEnv,
    });
    assert.equal(forgedNoCapturePaired.status, 1, forgedNoCapturePaired.stderr || forgedNoCapturePaired.stdout);
    assert.match(forgedNoCapturePaired.stderr, /comparison.*source|topology/i);

    const forgedEmptyReport = structuredClone(firstAdoptionReport);
    const forgedEmptyDiff = structuredClone(firstAdoptionDiff);
    forgedEmptyReport.evidenceBinding.before.digest = 'f'.repeat(64);
    forgedEmptyDiff.evidenceBinding.before.digest = 'f'.repeat(64);
    fs.writeFileSync(reportJsonPath, JSON.stringify(forgedEmptyReport));
    fs.writeFileSync(diffJsonPath, JSON.stringify(forgedEmptyDiff));
    const forgedEmpty = spawnSync(process.execPath, [mergeScript], {
      cwd: root,
      encoding: 'utf8',
      env: actionEnv,
    });
    assert.equal(forgedEmpty.status, 1, forgedEmpty.stderr || forgedEmpty.stdout);
    assert.match(forgedEmpty.stderr, /evidence-binding receipts are missing or malformed/i);

    fs.writeFileSync(reportJsonPath, JSON.stringify(honestReport));
    fs.writeFileSync(diffJsonPath, JSON.stringify(honestDiff));

    const impossibleFileCountReport = structuredClone(honestReport);
    const impossibleFileCountDiff = structuredClone(honestDiff);
    impossibleFileCountReport.evidenceBinding.after.fileCount = 100_001;
    impossibleFileCountDiff.evidenceBinding.after.fileCount = 100_001;
    fs.writeFileSync(reportJsonPath, JSON.stringify(impossibleFileCountReport));
    fs.writeFileSync(diffJsonPath, JSON.stringify(impossibleFileCountDiff));
    const impossibleFileCount = spawnSync(process.execPath, [mergeScript], {
      cwd: root,
      encoding: 'utf8',
      env: actionEnv,
    });
    assert.equal(impossibleFileCount.status, 1, impossibleFileCount.stderr || impossibleFileCount.stdout);
    assert.match(impossibleFileCount.stderr, /evidence-binding receipts are missing or malformed/i);

    const exactAggregateBoundaryReport = structuredClone(honestReport);
    const exactAggregateBoundaryDiff = structuredClone(honestDiff);
    for (const receipt of [exactAggregateBoundaryReport, exactAggregateBoundaryDiff]) {
      receipt.evidenceBinding.after.fileCount = 32;
      receipt.evidenceBinding.after.mapCount = 1;
      receipt.evidenceBinding.after.byteCount = 512 * 1024 * 1024;
    }
    fs.writeFileSync(reportJsonPath, JSON.stringify(exactAggregateBoundaryReport));
    fs.writeFileSync(diffJsonPath, JSON.stringify(exactAggregateBoundaryDiff));
    const exactAggregateBoundary = spawnSync(process.execPath, [mergeScript], {
      cwd: root,
      encoding: 'utf8',
      env: actionEnv,
    });
    assert.equal(exactAggregateBoundary.status, 0, exactAggregateBoundary.stderr || exactAggregateBoundary.stdout);

    const impossibleByteCountReport = structuredClone(honestReport);
    const impossibleByteCountDiff = structuredClone(honestDiff);
    for (const receipt of [impossibleByteCountReport, impossibleByteCountDiff]) {
      receipt.evidenceBinding.after.fileCount = 100;
      receipt.evidenceBinding.after.mapCount = 1;
      receipt.evidenceBinding.after.byteCount = 512 * 1024 * 1024 + 1;
    }
    fs.writeFileSync(reportJsonPath, JSON.stringify(impossibleByteCountReport));
    fs.writeFileSync(diffJsonPath, JSON.stringify(impossibleByteCountDiff));
    const impossibleByteCount = spawnSync(process.execPath, [mergeScript], {
      cwd: root,
      encoding: 'utf8',
      env: actionEnv,
    });
    assert.equal(impossibleByteCount.status, 1, impossibleByteCount.stderr || impossibleByteCount.stdout);
    assert.match(impossibleByteCount.stderr, /evidence-binding receipts are missing or malformed/i);

    const impossibleMinimumBytesReport = structuredClone(honestReport);
    const impossibleMinimumBytesDiff = structuredClone(honestDiff);
    for (const receipt of [impossibleMinimumBytesReport, impossibleMinimumBytesDiff]) {
      receipt.evidenceBinding.after.fileCount = 3;
      receipt.evidenceBinding.after.mapCount = 1;
      receipt.evidenceBinding.after.byteCount = 1;
    }
    fs.writeFileSync(reportJsonPath, JSON.stringify(impossibleMinimumBytesReport));
    fs.writeFileSync(diffJsonPath, JSON.stringify(impossibleMinimumBytesDiff));
    const impossibleMinimumBytes = spawnSync(process.execPath, [mergeScript], {
      cwd: root,
      encoding: 'utf8',
      env: actionEnv,
    });
    assert.equal(impossibleMinimumBytes.status, 1, impossibleMinimumBytes.stderr || impossibleMinimumBytes.stdout);
    assert.match(impossibleMinimumBytes.stderr, /evidence-binding receipts are missing or malformed/i);

    const populatedEmptyDigestReport = structuredClone(honestReport);
    const populatedEmptyDigestDiff = structuredClone(honestDiff);
    for (const receipt of [populatedEmptyDigestReport, populatedEmptyDigestDiff]) {
      receipt.evidenceBinding.after.digest = 'f48e6aba19b611a71a2cd234bf3994d257291364f54080d3ad4f1b5be79902fd';
    }
    fs.writeFileSync(reportJsonPath, JSON.stringify(populatedEmptyDigestReport));
    fs.writeFileSync(diffJsonPath, JSON.stringify(populatedEmptyDigestDiff));
    const populatedEmptyDigest = spawnSync(process.execPath, [mergeScript], {
      cwd: root,
      encoding: 'utf8',
      env: actionEnv,
    });
    assert.equal(populatedEmptyDigest.status, 1, populatedEmptyDigest.stderr || populatedEmptyDigest.stdout);
    assert.match(populatedEmptyDigest.stderr, /evidence-binding receipts are missing or malformed/i);

    fs.writeFileSync(reportJsonPath, JSON.stringify(honestReport));
    fs.writeFileSync(diffJsonPath, JSON.stringify(honestDiff));
    const impossiblePerFileArithmeticReport = structuredClone(honestReport);
    const impossiblePerFileArithmeticDiff = structuredClone(honestDiff);
    for (const receipt of [impossiblePerFileArithmeticReport, impossiblePerFileArithmeticDiff]) {
      receipt.evidenceBinding.after.fileCount = 2;
      receipt.evidenceBinding.after.mapCount = 1;
      receipt.evidenceBinding.after.byteCount = 128 * 1024 * 1024;
    }
    fs.writeFileSync(reportJsonPath, JSON.stringify(impossiblePerFileArithmeticReport));
    fs.writeFileSync(diffJsonPath, JSON.stringify(impossiblePerFileArithmeticDiff));
    const impossiblePerFileArithmetic = spawnSync(process.execPath, [mergeScript], {
      cwd: root,
      encoding: 'utf8',
      env: actionEnv,
    });
    assert.equal(
      impossiblePerFileArithmetic.status,
      1,
      impossiblePerFileArithmetic.stderr || impossiblePerFileArithmetic.stdout,
    );
    assert.match(impossiblePerFileArithmetic.stderr, /evidence-binding receipts are missing or malformed/i);

    fs.writeFileSync(reportJsonPath, JSON.stringify(honestReport));
    fs.writeFileSync(diffJsonPath, JSON.stringify(honestDiff));
    const emptyEvidenceReport = structuredClone(honestReport);
    const emptyEvidenceDiff = structuredClone(honestDiff);
    for (const receipt of [emptyEvidenceReport, emptyEvidenceDiff]) {
      receipt.evidenceBinding.after.fileCount = 0;
      receipt.evidenceBinding.after.mapCount = 0;
      receipt.evidenceBinding.after.byteCount = 0;
      receipt.evidenceBinding.after.digest = 'f48e6aba19b611a71a2cd234bf3994d257291364f54080d3ad4f1b5be79902fd';
    }
    fs.writeFileSync(reportJsonPath, JSON.stringify(emptyEvidenceReport));
    fs.writeFileSync(diffJsonPath, JSON.stringify(emptyEvidenceDiff));
    const emptyEvidence = spawnSync(process.execPath, [mergeScript], {
      cwd: root,
      encoding: 'utf8',
      env: actionEnv,
    });
    assert.equal(emptyEvidence.status, 1, emptyEvidence.stderr || emptyEvidence.stdout);
    assert.match(emptyEvidence.stderr, /source-binding receipts are missing, malformed/i);

    fs.writeFileSync(reportJsonPath, JSON.stringify(honestReport));
    fs.writeFileSync(diffJsonPath, JSON.stringify(honestDiff));
    const honestDigestToken = `"digest":"${honestReport.evidenceBinding.before.digest}"`;
    const duplicateDigestToken = `"digest":"${'f'.repeat(64)}",${honestDigestToken}`;
    fs.writeFileSync(reportJsonPath, JSON.stringify(honestReport).replace(honestDigestToken, duplicateDigestToken));
    fs.writeFileSync(diffJsonPath, JSON.stringify(honestDiff).replace(honestDigestToken, duplicateDigestToken));
    const duplicateDigest = spawnSync(process.execPath, [mergeScript], {
      cwd: root,
      encoding: 'utf8',
      env: actionEnv,
    });
    assert.equal(duplicateDigest.status, 1, duplicateDigest.stderr || duplicateDigest.stdout);
    assert.match(duplicateDigest.stderr, /duplicate json key|missing or malformed/i);

    fs.writeFileSync(reportJsonPath, JSON.stringify(honestReport));
    fs.writeFileSync(diffJsonPath, JSON.stringify(honestDiff));
    const digestMismatch = structuredClone(honestReport);
    digestMismatch.evidenceBinding.after.digest = 'f'.repeat(64);
    fs.writeFileSync(reportJsonPath, JSON.stringify(digestMismatch));
    const mismatchedEvidence = spawnSync(process.execPath, [mergeScript], {
      cwd: root,
      encoding: 'utf8',
      env: actionEnv,
    });
    assert.equal(mismatchedEvidence.status, 1, mismatchedEvidence.stderr || mismatchedEvidence.stdout);
    assert.match(mismatchedEvidence.stderr, /evidence-binding receipts disagree/i);

    const impossibleSourceBinding = {
      status: 'bound',
      compatibility: 'not-applicable',
      before: { expected: 'a'.repeat(40), observed: null, result: 'no-capture' },
      after: { expected: 'b'.repeat(40), observed: 'b'.repeat(40), result: 'matched' },
    };
    fs.writeFileSync(reportJsonPath, JSON.stringify({ ...honestReport, sourceBinding: impossibleSourceBinding }));
    fs.writeFileSync(diffJsonPath, JSON.stringify({ ...honestDiff, sourceBinding: impossibleSourceBinding }));
    const matchingImpossible = spawnSync(process.execPath, [mergeScript], {
      cwd: root,
      encoding: 'utf8',
      env: actionEnv,
    });
    assert.equal(matchingImpossible.status, 1, matchingImpossible.stderr || matchingImpossible.stdout);
    assert.match(matchingImpossible.stderr, /source-binding receipts are missing, malformed/i);

    fs.writeFileSync(reportJsonPath, JSON.stringify({ ...honestReport, sourceBinding: { status: 'bound' } }));
    fs.writeFileSync(diffJsonPath, JSON.stringify({ ...honestDiff, sourceBinding: { status: 'bound' } }));
    const malformedEqual = spawnSync(process.execPath, [mergeScript], {
      cwd: root,
      encoding: 'utf8',
      env: actionEnv,
    });
    assert.equal(malformedEqual.status, 1, malformedEqual.stderr || malformedEqual.stdout);
    assert.match(malformedEqual.stderr, /source-binding receipts are missing, malformed/i);

    fs.writeFileSync(reportJsonPath, JSON.stringify(honestReport));
    fs.writeFileSync(diffJsonPath, JSON.stringify(honestDiff));
    const missingBaselineReceipt = structuredClone(honestReport);
    delete missingBaselineReceipt.baselineFailures;
    fs.writeFileSync(reportJsonPath, JSON.stringify(missingBaselineReceipt));
    const missingBaseline = spawnSync(process.execPath, [mergeScript], {
      cwd: root,
      encoding: 'utf8',
      env: actionEnv,
    });
    assert.equal(missingBaseline.status, 1, missingBaseline.stderr || missingBaseline.stdout);
    assert.match(missingBaseline.stderr, /baseline-failure receipts are missing or malformed/i);

    fs.writeFileSync(reportJsonPath, JSON.stringify(honestReport));
    fs.writeFileSync(diffJsonPath, JSON.stringify(honestDiff));
    const malformedBaselineReceipt = structuredClone(honestReport);
    malformedBaselineReceipt.baselineFailures = [{ key: 'home@1280', reason: 'PRIVATE RAW EXCEPTION' }];
    fs.writeFileSync(reportJsonPath, JSON.stringify(malformedBaselineReceipt));
    const malformedBaseline = spawnSync(process.execPath, [mergeScript], {
      cwd: root,
      encoding: 'utf8',
      env: actionEnv,
    });
    assert.equal(malformedBaseline.status, 1, malformedBaseline.stderr || malformedBaseline.stdout);
    assert.match(malformedBaseline.stderr, /baseline-failure receipts are missing or malformed/i);
    assert.doesNotMatch(malformedBaseline.stderr, /PRIVATE RAW EXCEPTION/);

    fs.writeFileSync(reportJsonPath, JSON.stringify(honestReport));
    fs.writeFileSync(diffJsonPath, JSON.stringify(honestDiff));
    const contradictoryBaselineReceipt = structuredClone(honestReport);
    contradictoryBaselineReceipt.baselineFailures = [
      { key: 'home@1280', reason: 'capture_failed', sha: 'a'.repeat(40) },
    ];
    contradictoryBaselineReceipt.partialBaseline = true;
    fs.writeFileSync(reportJsonPath, JSON.stringify(contradictoryBaselineReceipt));
    const contradictoryBaseline = spawnSync(process.execPath, [mergeScript], {
      cwd: root,
      encoding: 'utf8',
      env: actionEnv,
    });
    assert.equal(contradictoryBaseline.status, 1, contradictoryBaseline.stderr || contradictoryBaseline.stdout);
    assert.match(contradictoryBaseline.stderr, /baseline-failure receipts disagree/i);

    fs.writeFileSync(reportJsonPath, JSON.stringify(honestReport));
    fs.writeFileSync(diffJsonPath, JSON.stringify(honestDiff));
    const contradictory = { ...honestReport };
    contradictory.comparison = {
      ...contradictory.comparison,
      status: 'future-state',
      blocksCertification: false,
    };
    fs.writeFileSync(reportJsonPath, JSON.stringify(contradictory));
    const rejected = spawnSync(process.execPath, [mergeScript], {
      cwd: root,
      encoding: 'utf8',
      env: actionEnv,
    });
    assert.equal(rejected.status, 1, rejected.stderr || rejected.stdout);
    assert.match(rejected.stderr, /report receipts disagree with the validated diff/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('composite action builds its checkout before running local bins', () => {
  const installStep = actionYml.match(/- name: Install StyleProof action runtime[\s\S]*?(?=\n\s{4}#|\n\s{4}- id:)/);

  assert.ok(installStep, 'action.yml should include an action runtime install step');
  assert.match(installStep[0], /npm exec --yes --package="\$package_manager" -- pnpm "\$@"/);
  assert.match(installStep[0], /pnpm install --frozen-lockfile --ignore-scripts/);
  assert.match(installStep[0], /pnpm run build/);
  assert.doesNotMatch(installStep[0], /pnpm install .*--prod/);
});

test('action runtime bootstrap installs once per exact action checkout in one job', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-action-bootstrap-'));
  try {
    const actionPath = path.join(root, "action path $() 'quoted'");
    const runnerTemp = path.join(root, 'runner-temp');
    const fakeBin = path.join(root, 'fake-bin');
    const npmLog = path.join(root, 'npm.log');
    fs.mkdirSync(actionPath, { recursive: true });
    fs.mkdirSync(runnerTemp);
    fs.mkdirSync(fakeBin);
    fs.writeFileSync(path.join(actionPath, 'package.json'), '{"packageManager":"pnpm@11.7.0"}\n');
    fs.writeFileSync(path.join(actionPath, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\n");
    const fakeNpm = path.join(fakeBin, 'npm');
    fs.writeFileSync(
      fakeNpm,
      '#!/usr/bin/env bash\nprintf \'%s\\n\' "$*" >> "$NPM_LOG"\nif [ "${FAIL_BUILD:-0}" = 1 ] && [ "$*" = "exec --yes --package=pnpm@11.7.0 -- pnpm run build" ]; then exit 9; fi\n',
    );
    fs.chmodSync(fakeNpm, 0o755);

    const env = {
      ...process.env,
      PATH: `${fakeBin}${path.delimiter}${process.env.PATH ?? ''}`,
      GITHUB_ACTION_PATH: actionPath,
      GITHUB_SHA: 'a'.repeat(40),
      NPM_LOG: npmLog,
      RUNNER_TEMP: runnerTemp,
    };
    const first = spawnSync('bash', ['-c', actionRuntimeInstallScript()], { env, encoding: 'utf8' });
    assert.equal(first.status, 0, first.stderr);
    assert.deepEqual(fs.readFileSync(npmLog, 'utf8').trim().split('\n'), [
      'exec --yes --package=pnpm@11.7.0 -- pnpm install --frozen-lockfile --ignore-scripts',
      'exec --yes --package=pnpm@11.7.0 -- pnpm run build',
    ]);

    const second = spawnSync('bash', ['-c', actionRuntimeInstallScript()], { env, encoding: 'utf8' });
    assert.equal(second.status, 0, second.stderr);
    assert.deepEqual(fs.readFileSync(npmLog, 'utf8').trim().split('\n'), [
      'exec --yes --package=pnpm@11.7.0 -- pnpm install --frozen-lockfile --ignore-scripts',
      'exec --yes --package=pnpm@11.7.0 -- pnpm run build',
    ]);
    const firstStamp = fs.readdirSync(runnerTemp).find((name) => name.endsWith('.stamp'));
    assert.ok(firstStamp);

    fs.writeFileSync(path.join(runnerTemp, firstStamp), 'malformed\n');
    const malformed = spawnSync('bash', ['-c', actionRuntimeInstallScript()], { env, encoding: 'utf8' });
    assert.equal(malformed.status, 0, malformed.stderr);
    assert.equal(fs.readFileSync(npmLog, 'utf8').trim().split('\n').length, 4);

    fs.writeFileSync(path.join(actionPath, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\nchanged: true\n");
    const changedLock = spawnSync('bash', ['-c', actionRuntimeInstallScript()], { env, encoding: 'utf8' });
    assert.equal(changedLock.status, 0, changedLock.stderr);
    assert.equal(fs.readFileSync(npmLog, 'utf8').trim().split('\n').length, 6);
    assert.equal(fs.readdirSync(runnerTemp).filter((name) => name.endsWith('.stamp')).length, 2);

    fs.writeFileSync(path.join(actionPath, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\nfailed: true\n");
    const failed = spawnSync('bash', ['-c', actionRuntimeInstallScript()], {
      env: { ...env, FAIL_BUILD: '1' },
      encoding: 'utf8',
    });
    assert.equal(failed.status, 9, failed.stderr);
    assert.equal(fs.readdirSync(runnerTemp).filter((name) => name.endsWith('.stamp')).length, 2);

    const retry = spawnSync('bash', ['-c', actionRuntimeInstallScript()], { env, encoding: 'utf8' });
    assert.equal(retry.status, 0, retry.stderr);
    assert.equal(fs.readFileSync(npmLog, 'utf8').trim().split('\n').length, 10);
    assert.equal(fs.readdirSync(runnerTemp).filter((name) => name.endsWith('.stamp')).length, 3);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('composite action gates publication and receipt binding on the trusted delivery decision', () => {
  const reportStep = extractActionStep('- id: report', '\\n\\s{4}#|\\n\\s{4}- id:');
  const publishStep = extractActionStep('- id: publish', '\\n\\s{4}- name: Upsert PR comment');
  const commentStep = extractActionStep('- name: Upsert PR comment', '\\n\\s{4}#|\\n\\s{4}- name:');

  for (const name of ['publish', 'Bind the run receipt into the report', 'report-artifact']) {
    const step = extractActionStep(`- (?:id|name): ${name}`, '\\n\\s{4}#|\\n\\s{4}- id:|\\n\\s{4}- name:');
    assert.match(step[0], /if: .*steps\.delivery\.outputs\.upload == 'true'/, name);
  }
  assert.ok(reportStep, 'action.yml should include a local report generation step');
  assert.ok(publishStep, 'action.yml should include a report publish step');
  assert.ok(commentStep, 'action.yml should include a PR comment step');
  assert.doesNotMatch(reportStep[0], /if: steps\.diff\.outputs/);
  assert.match(reportStep[0], /rm -rf styleproof-report/);
  assert.match(reportStep[0], /styleproof-report\.mjs/);
  assert.doesNotMatch(reportStep[0], /styleproof-report\.mjs[^\n]*\|\| true/);
  assert.match(reportStep[0], /report_exit_code=\$\?/);
  assert.match(reportStep[0], /"\$report_exit_code" -ne 0.*"\$report_exit_code" -ne 1/);
  // The run receipt is embedded by the API publisher before upload.
  assert.match(publishStep[0], /styleproof-publish-report\.mjs/);
  assert.match(
    publishBin,
    /styleproof-receipt head-sha:\$\{opts\['head-sha'\]\} run-id:\$\{opts\['run-id'\]\} run-attempt:\$\{opts\['run-attempt'\]\}/,
  );
  assert.match(commentStep[0], /const url =/);
  assert.doesNotMatch(commentStep[0], /if \(!report\)/);
  assert.doesNotMatch(
    dogfoodYml.match(/- id: clean[\s\S]*?(?=\n\s{6}- name: Assert clean output)/)[0],
    /fail-on-diff:/,
  );
});

const deliveryValues = {
  'inputs.mode': 'certify',
  'inputs.fail-on-diff': 'true',
  'inputs.require-approval': 'false',
  'inputs.report-upload': 'on-change',
  'inputs.include-content': 'false',
  'steps.verdict.outputs.state': 'NO_REVIEWABLE_STYLE_CHANGES',
  'steps.context.outputs.untrusted-capture': 'false',
  'steps.report.outputs.content-changes': '0',
};

for (const [label, overrides, upload] of [
  ['trusted clean', {}, 'false'],
  ...[
    'STYLE_REVIEW_REQUIRED',
    'DATA_RESIDUE_UNACKNOWLEDGED',
    'INVENTORY_REMOVAL_UNACKNOWLEDGED',
    'PARTIAL_BASELINE',
    'DEGRADED_BASELINE',
    'CERTIFICATION_FAILED',
    'REPORT_PUBLICATION_FAILED',
    '',
  ].map((state) => [state || 'missing verdict', { 'steps.verdict.outputs.state': state }, 'true']),
  ['fork clean', { 'steps.context.outputs.untrusted-capture': 'true' }, 'true'],
  ['content changes', { 'inputs.include-content': 'true', 'steps.report.outputs.content-changes': '2' }, 'true'],
  ['content enabled but unchanged', { 'inputs.include-content': 'true' }, 'false'],
  ['content not evaluated', { 'steps.report.outputs.content-changes': '2' }, 'false'],
  ['always', { 'inputs.report-upload': 'always' }, 'true'],
]) {
  test(`delivery decision: ${label}`, async () => {
    assert.equal((await runActionProgram('delivery', { ...deliveryValues, ...overrides })).upload, upload);
  });
}

test('delivery defaults to on-change, validates its policy and follows verdict and approval lookup', async () => {
  assert.match(actionYml, /report-upload:[\s\S]*?default: 'on-change'/);
  assert.ok(actionYml.indexOf('- id: delivery') > actionYml.indexOf('- id: gate'));
  assert.ok(actionYml.indexOf('- id: gate') > actionYml.indexOf('- id: verdict'));
  await assert.rejects(
    runActionProgram('delivery', { ...deliveryValues, 'inputs.report-upload': 'never' }),
    /report-upload/,
  );
});

for (const storage of ['artifact', 'branch']) {
  for (const upload of ['false', '']) {
    test(`clean ${storage} comment with upload=${JSON.stringify(upload)} needs no receipt or link`, async () => {
      const comments = [];
      const values = {
        'inputs.report-storage': storage,
        'inputs.require-approval': 'true',
        "inputs.fail-on-diff == 'true' && inputs.require-approval != 'true' && inputs.mode == 'certify'": 'false',
        'inputs.mode': 'review-gate',
        'inputs.status-context': 'StyleProof',
        'inputs.base-capture-failed': 'false',
        'inputs.include-content': 'false',
        'inputs.report-retention-days': '30',
        'steps.context.outputs.untrusted-capture': 'false',
        'steps.policy.outputs.note': '',
        'steps.context.outputs.pr-number': '42',
        'toJSON(inputs.comment-marker)': JSON.stringify('<!-- styleproof-report -->'),
        'steps.diff.outputs.changed': 'false',
        'github.run_id': '9001',
        'github.run_attempt': '1',
        'steps.delivery.outputs.upload': upload,
        'steps.report-artifact.outputs.artifact-digest': '',
        'steps.publish.outputs.url || steps.report-artifact.outputs.artifact-url': '',
        'steps.publish.outputs.sha': '',
        'steps.config.outputs.blocking': 'true',
        'steps.gate.outputs.approved': 'false',
        'steps.gate.outputs.approver': '',
        'steps.verdict.outputs.state': 'NO_REVIEWABLE_STYLE_CHANGES',
        'steps.verdict.outputs.diff-digest': 'd'.repeat(64),
        'steps.context.outputs.head-sha': 'a'.repeat(40),
        'steps.report.outputs.content-changes': '0',
      };
      await runActionProgram('Upsert PR comment', values, {
        files: { 'styleproof-report/report.md': '## StyleProof report\nNo changes detected.\n### Details\n' },
        github: {
          paginate: async () => [],
          rest: {
            issues: { createComment: async ({ body }) => comments.push(body) },
            repos: { listCommitStatusesForRef: async () => ({ data: [] }) },
            pulls: { get: async () => ({ data: { head: { sha: 'a'.repeat(40) } } }) },
          },
        },
      });
      assert.equal(comments.length, 1);
      assert.match(comments[0], /No changes detected/);
      assert.ok(
        comments[0].includes(
          '_Report publication was skipped by the upload policy. The verdict is in the run summary._',
        ),
      );
      assert.doesNotMatch(
        comments[0],
        /styleproof-artifact-digest|actions\/runs\/|\/blob\/|artifact expires|Approve all changes/,
      );
    });
  }
  test(`skipped ${storage} publication retains the clean trust verdict`, async () => {
    const outputs = await runActionProgram('trust', {
      'inputs.report-storage': storage,
      'steps.publish.outcome': 'skipped',
      'steps.report-artifact.outcome': 'skipped',
      'steps.report-size.outcome': 'skipped',
      'steps.verdict.outputs.state': 'NO_REVIEWABLE_STYLE_CHANGES',
      'steps.comment.outcome': 'success',
      'steps.status.outcome': 'success',
    });
    assert.equal(outputs.state, 'NO_REVIEWABLE_STYLE_CHANGES');
  });
}

for (const failed of ['comment', 'status']) {
  test(`clean skipped publication still reports failed ${failed} delivery`, async () => {
    const outputs = await runActionProgram('trust', {
      'inputs.report-storage': 'artifact',
      'steps.publish.outcome': 'skipped',
      'steps.report-artifact.outcome': 'skipped',
      'steps.report-size.outcome': 'skipped',
      'steps.verdict.outputs.state': 'NO_REVIEWABLE_STYLE_CHANGES',
      'steps.comment.outcome': 'success',
      'steps.status.outcome': 'success',
      [`steps.${failed}.outcome`]: 'failure',
    });
    assert.equal(outputs.state, 'REPORT_PUBLICATION_FAILED');
  });
}

test('dogfood artifact assertions and readback run only when review evidence is delivered', () => {
  const liveDogfood = fs.readFileSync(path.join(here, '..', '.github/workflows/styleproof-dogfood.yml'), 'utf8');
  for (const name of [
    'Assert PR report was published as a workflow artifact',
    'Read the report artifact back like the approval workflow',
  ]) {
    const step = liveDogfood.match(new RegExp(`- name: ${name}[\\s\\S]*?(?=\\n {6}-|$)`))[0];
    assert.match(step, /if: .*steps\.dogfood\.outputs\.trust-state != 'NO_REVIEWABLE_STYLE_CHANGES'/);
  }
  const clean = dogfoodYml.match(/- name: Assert clean output[\s\S]*?(?=\n {6}-)/)[0];
  assert.match(clean, /test -z '\$\{\{ steps\.clean\.outputs\.report-url \}\}'/);
});

test('composite action names style certification precisely and can publish advisory content evidence', () => {
  const reportStep = extractActionStep('- id: report', '\\n\\s{4}#|\\n\\s{4}- id:');
  const commentStep = extractActionStep('- name: Upsert PR comment', '\\n\\s{4}#|\\n\\s{4}- name:');
  const statusStep = extractActionStep('- name: Set review status', '\\n\\s{4}#|\\n\\s{4}- name:');

  assert.ok(reportStep, 'action.yml should include a local report generation step');
  assert.ok(commentStep, 'action.yml should include a PR comment step');
  assert.ok(statusStep, 'action.yml should include a review-status step');
  assert.match(actionYml, /include-content:[\s\S]*?default: 'false'/);
  assert.match(actionYml, /content-changes:[\s\S]*?steps\.report\.outputs\.content-changes/);
  assert.match(reportStep[0], /STYLEPROOF_INCLUDE_CONTENT/);
  assert.match(reportStep[0], /--include-content/);
  assert.match(reportStep[0], /generated\.content\.evaluated/);
  assert.match(reportStep[0], /generated\.content\.changes/);
  assert.match(actionYml, /NO_REVIEWABLE_STYLE_CHANGES/);
  assert.match(actionYml, /STYLE_REVIEW_REQUIRED/);
  assert.match(commentStep[0], /check is green; advisory content changes do not affect it/);
  assert.match(commentStep[0], /StyleProof is advisory/);
  assert.doesNotMatch(commentStep[0], /To accept: rebuild the map/);
  assert.match(statusStep[0], /No reviewable computed-style changes/);
  assert.doesNotMatch(actionYml, /NO_VISUAL_CHANGES|VISUAL_APPROVAL_REQUIRED|No visual changes/);
});

test('composite action never clones the report branch to publish', () => {
  const publishStep = extractActionStep('- id: publish', '\\n\\s{4}- name: Upsert PR comment');

  assert.ok(publishStep, 'action.yml should include a report publish step');
  // Cloning makes publish cost the size of the whole branch and dies once the
  // branch reaches a few GB; the API publisher costs the size of this report.
  assert.doesNotMatch(publishStep[0], /git clone/);
  assert.doesNotMatch(publishStep[0], /git push/);
  // Transient API failures and the fast-forward race stay inside a bounded
  // retry loop in the publisher module.
  assert.match(gitDataModule, /maximumAttempts \?\? 5/);
  assert.match(gitDataModule, /force: false/);
});

test('certify mode fails only when the difference verdict changed', () => {
  const failOnDifferenceStep = actionYml.match(/- name: Fail on diff[\s\S]*?(?=\n\s{4}#|\n\s{4}- name:)/);

  assert.ok(failOnDifferenceStep, 'action.yml should include the certify-mode difference gate');
  assert.match(failOnDifferenceStep[0], /steps\.diff\.outputs\.changed == 'true'/);
  assert.doesNotMatch(failOnDifferenceStep[0], /steps\.diff\.outputs\.report == 'true'/);
});

test('composite action only compares explicit base/head directories', () => {
  assert.match(actionYml, /baseline-dir:[\s\S]*?required: true/);
  assert.doesNotMatch(actionYml, /base-ref:/);
  assert.doesNotMatch(actionYml, /--base-ref/);
  // The directories reach bash through env, never as ${{ }} text spliced into the script.
  assert.match(actionYml, /styleproof-diff\.mjs" "\$STYLEPROOF_BASELINE_DIR" "\$STYLEPROOF_FRESH_DIR"/);
  assert.match(actionYml, /styleproof-report\.mjs" "\$STYLEPROOF_BASELINE_DIR" "\$STYLEPROOF_FRESH_DIR"/);
  // Diff, report, and the verdict step, which lists each side's captured pages (#1603).
  assert.equal((actionYml.match(/STYLEPROOF_BASELINE_DIR: \$\{\{ inputs\.baseline-dir \}\}/g) || []).length, 3);
  assert.equal((actionYml.match(/STYLEPROOF_FRESH_DIR: \$\{\{ inputs\.fresh-dir \}\}/g) || []).length, 3);
});

test('composite action publishes every generated report crop', () => {
  const publishStep = extractActionStep('- id: publish', '\\n\\s{4}- name: Upsert PR comment');

  assert.ok(publishStep, 'action.yml should include a report publish step');
  // collectReportFiles takes every crops/*.png, not a hardcoded suffix list.
  assert.match(publishBin, /collectReportFiles/);
  assert.match(publishModule, /name\.endsWith\('\.png'\)/);
  assert.doesNotMatch(publishModule, /-composite\.png|-annotated\.png|-new\.png/);
});

test('composite action binds report commits and links to the exact report revision', () => {
  const publishStep = extractActionStep('- id: publish', '\\n\\s{4}- name: Upsert PR comment');

  assert.ok(publishStep, 'action.yml should include a report publish step');
  assert.match(publishStep[0], /REPORT_SHA='\$\{\{ steps\.context\.outputs\.head-sha \}\}'/);
  // The commit message binds the folder to the exact head SHA, and the
  // advertised links pin the exact published commit.
  assert.match(publishBin, /StyleProof report \$\{reportPath\} @ \$\{opts\['head-sha'\]\}/);
  assert.match(publishBin, /blob\/\$\{commitSha\}\/\$\{reportPath\}\/report\.md/);
  assert.match(publishBin, /raw\.githubusercontent\.com\/\$\{opts\.repository\}\/\$\{commitSha\}/);
});

test('composite action marks certify-mode comments with their source head SHA', () => {
  const commentStep = extractActionStep('- name: Upsert PR comment', '\\n\\s{4}#|\\n\\s{4}- name:');

  assert.ok(commentStep, 'action.yml should include a PR comment step');
  assert.match(commentStep[0], /\.\.\.\(headSha \? \[`<!-- styleproof-sha:\$\{headSha\} -->`\] : \[\]\)/);
});

test('composite action binds the uploaded artifact digest into the comment (#702)', () => {
  const commentStep = extractActionStep('- name: Upsert PR comment', '\\n\\s{4}#|\\n\\s{4}- name:');

  assert.ok(commentStep, 'action.yml should include a PR comment step');
  assert.match(
    commentStep[0],
    /\.\.\.\(upload && artifactReport \? \[`<!-- styleproof-artifact-digest:sha256:\$\{artifactDigest\} -->`\] : \[\]\)/,
    'artifact mode must emit the upload digest as a comment marker; branch mode must not',
  );
  // Release storage uploads the same report artifact, so its comment binds the same digest.
  assert.match(commentStep[0], /const artifactReport = reportStorage !== 'branch';/);
  assert.match(
    commentStep[0],
    /!\/\^\[0-9a-f\]\{64\}\$\/\.test\(artifactDigest\)/,
    'a malformed upload-artifact digest must fail the comment, not ship an unverifiable marker',
  );
});

test('action dogfood fixtures are asserted and deterministic unless the scenario overrides trust', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-action-dogfood-'));
  const baseSha = 'a'.repeat(40);
  const headSha = 'b'.repeat(40);
  try {
    const generated = spawnSync(
      process.execPath,
      [path.join(here, '..', 'scripts/action-dogfood-fixtures.mjs'), root, baseSha, headSha],
      {
        encoding: 'utf8',
      },
    );
    assert.equal(generated.status, 0, generated.stderr);
    const baseManifest = readMapManifest(path.join(root, 'clean-base'));
    const headManifest = readMapManifest(path.join(root, 'clean-head'));
    assert.equal(baseManifest.sha, baseSha);
    assert.equal(headManifest.sha, headSha);
    assert.equal(baseManifest.compatibilityKey, headManifest.compatibilityKey);
    const clean = JSON.parse(fs.readFileSync(path.join(root, 'clean-base', 'styleproof-coverage.json'), 'utf8'));
    assert.deepEqual(clean.expected, ['home']);
    assert.equal(clean.determinism, 'self-checked');
    const newHead = JSON.parse(fs.readFileSync(path.join(root, 'new-head', 'styleproof-coverage.json'), 'utf8'));
    assert.deepEqual(newHead.expected, ['home', 'pricing']);
    const certfail = JSON.parse(fs.readFileSync(path.join(root, 'certfail-head', 'styleproof-coverage.json'), 'utf8'));
    assert.deepEqual(certfail.expected, ['home']);
    assert.equal(certfail.determinism, 'unproven');
    assert.ok(fs.existsSync(path.join(root, 'legacy-undeclared-head', 'home@320.json.gz')));
    assert.ok(fs.existsSync(path.join(root, 'legacy-declared-head', 'home@320.json.gz')));
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, 'legacy-pairs-empty.json'), 'utf8')), {});
    assert.equal(
      JSON.parse(fs.readFileSync(path.join(root, 'legacy-pairs-declared.json'), 'utf8')).home,
      'known dogfood shell pending identity stamp',
    );

    const expectedStates = {
      clean: 'NO_REVIEWABLE_STYLE_CHANGES',
      // Visible element add elevates — content fixture is no longer advisory-only.
      content: 'STYLE_REVIEW_REQUIRED',
      changed: 'STYLE_REVIEW_REQUIRED',
      // #475: with the release-confidence layer deleted, these two fixtures reach
      // the states actually designed for them instead of being swept into the
      // unapprovable CERTIFICATION_FAILED by a manifest that could never certify.
      // A new surface is reviewable ("approve it before it becomes the baseline");
      // a ledger-explained missing baseline is PARTIAL_BASELINE, which approval
      // still cannot clear.
      new: 'STYLE_REVIEW_REQUIRED',
      partial: 'PARTIAL_BASELINE',
      degraded: 'DEGRADED_BASELINE',
      residue: 'DATA_RESIDUE_UNACKNOWLEDGED',
      removed: 'INVENTORY_REMOVAL_UNACKNOWLEDGED',
      certfail: 'CERTIFICATION_FAILED',
    };
    for (const [fixture, expectedState] of Object.entries(expectedStates)) {
      const caseRoot = path.join(root, `${fixture}-case`);
      fs.mkdirSync(caseRoot);
      const beforeDir = path.join(root, `${fixture}-base`);
      const afterDir = path.join(root, `${fixture}-head`);
      const diff = spawnSync(
        process.execPath,
        [
          path.join(here, '..', 'bin/styleproof-diff.mjs'),
          beforeDir,
          afterDir,
          '--json',
          'styleproof-diff.json',
          '--expected-before-sha',
          baseSha,
          '--expected-after-sha',
          headSha,
        ],
        { cwd: caseRoot, encoding: 'utf8' },
      );
      assert.ok([0, 1, 3].includes(diff.status), `${fixture} diff: ${diff.stderr || diff.stdout}`);
      const reportArguments = [
        path.join(here, '..', 'bin/styleproof-report.mjs'),
        beforeDir,
        afterDir,
        '--out',
        'styleproof-report',
        '--expected-before-sha',
        baseSha,
        '--expected-after-sha',
        headSha,
      ];
      if (fixture === 'content') reportArguments.push('--include-content');
      const report = spawnSync(process.execPath, reportArguments, { cwd: caseRoot, encoding: 'utf8' });
      assert.ok([0, 1].includes(report.status), `${fixture} report: ${report.stderr || report.stdout}`);
      // #475: the release-confidence sidecar is gone. The report binds itself to the
      // trusted head SHA through the source-binding receipt in report.json instead.
      const reportReceipt = JSON.parse(
        fs.readFileSync(path.join(caseRoot, 'styleproof-report', 'report.json'), 'utf8'),
      );
      assert.equal(reportReceipt.sourceBinding.after.expected, headSha, fixture);
      assert.equal(reportReceipt.sourceBinding.status, 'bound', fixture);
      if (fixture === 'changed') {
        const { images } = reportReceipt.surfaces[0].regions[0];
        assert.ok(images.before);
        assert.ok(images.after);
        assert.equal(images.composite, undefined);
      }
      assert.equal(
        fs.existsSync(path.join(caseRoot, 'styleproof-report', 'styleproof-release-confidence.json')),
        false,
        `${fixture}: no release-confidence sidecar is written`,
      );

      const mergeScript = path.join(caseRoot, 'merge.mjs');
      const githubOutput = path.join(caseRoot, 'github-output');
      fs.writeFileSync(mergeScript, actionReportMergeScript());
      fs.writeFileSync(githubOutput, '');
      const merge = spawnSync(process.execPath, [mergeScript], {
        cwd: caseRoot,
        encoding: 'utf8',
        env: {
          ...process.env,
          STYLEPROOF_INCLUDE_CONTENT: fixture === 'content' ? 'true' : 'false',
          STYLEPROOF_EXPECTED_BASE_SHA: baseSha,
          STYLEPROOF_EXPECTED_HEAD_SHA: headSha,
          GITHUB_ACTION_PATH: path.join(here, '..'),
          GITHUB_OUTPUT: githubOutput,
        },
      });
      assert.equal(merge.status, 0, `${fixture} merge: ${merge.stderr || merge.stdout}`);

      const verdictScript = path.join(caseRoot, 'verdict.cjs');
      const verdictOutput = path.join(caseRoot, 'verdict.json');
      fs.writeFileSync(
        verdictScript,
        actionVerdictScript({ baseCaptureFailed: fixture === 'degraded', changed: [1, 3].includes(diff.status) }),
      );
      const verdict = spawnSync(process.execPath, [verdictScript], {
        cwd: caseRoot,
        encoding: 'utf8',
        env: { ...process.env, STYLEPROOF_VERDICT_OUTPUT: verdictOutput },
      });
      assert.equal(verdict.status, 0, `${fixture} verdict: ${verdict.stderr || verdict.stdout}`);
      const verdictReceipt = JSON.parse(fs.readFileSync(verdictOutput, 'utf8'));
      assert.equal(verdictReceipt.state, expectedState, fixture);
      const expectedReviewableChanged = ['changed', 'content', 'new', 'degraded', 'removed'].includes(fixture);
      assert.equal(verdictReceipt['reviewable-changed'], String(expectedReviewableChanged), fixture);
      assert.equal(
        JSON.parse(fs.readFileSync(path.join(caseRoot, 'styleproof-report', 'report.json'), 'utf8')).actionTrustState,
        expectedState,
        fixture,
      );
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

/** Run the Action's diff, merge and verdict with a legacy report from `cwd`. */
function runActionPipeline({ cwd, beforeDir, afterDir, baseSha, headSha, certifyGate = false }) {
  const shaArguments = ['--expected-before-sha', baseSha, '--expected-after-sha', headSha];
  const diff = spawnSync(
    process.execPath,
    [
      path.join(here, '..', 'bin/styleproof-diff.mjs'),
      beforeDir,
      afterDir,
      '--json',
      'styleproof-diff.json',
      ...shaArguments,
    ],
    { cwd, encoding: 'utf8' },
  );
  assert.ok([0, 1, 3].includes(diff.status), diff.stderr || diff.stdout);
  const report = spawnSync(
    process.execPath,
    [
      path.join(here, '..', 'bin/styleproof-report.mjs'),
      beforeDir,
      afterDir,
      '--out',
      'styleproof-report',
      '--layout',
      'legacy',
      ...shaArguments,
    ],
    { cwd, encoding: 'utf8' },
  );
  assert.ok([0, 1].includes(report.status), report.stderr || report.stdout);
  fs.writeFileSync(path.join(cwd, 'merge.mjs'), actionReportMergeScript());
  fs.writeFileSync(path.join(cwd, 'github-output'), '');
  const runMerge = () =>
    spawnSync(process.execPath, ['merge.mjs'], {
      cwd,
      encoding: 'utf8',
      env: {
        ...process.env,
        STYLEPROOF_INCLUDE_CONTENT: 'false',
        STYLEPROOF_EXPECTED_BASE_SHA: baseSha,
        STYLEPROOF_EXPECTED_HEAD_SHA: headSha,
        GITHUB_ACTION_PATH: path.join(here, '..'),
        GITHUB_OUTPUT: path.join(cwd, 'github-output'),
      },
    });
  const merge = runMerge();
  assert.equal(merge.status, 0, merge.stderr || merge.stdout);
  fs.writeFileSync(
    path.join(cwd, 'verdict.cjs'),
    actionVerdictScript({ baseCaptureFailed: false, changed: [1, 3].includes(diff.status), certifyGate }),
  );
  const verdict = spawnSync(process.execPath, ['verdict.cjs'], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, STYLEPROOF_VERDICT_OUTPUT: path.join(cwd, 'verdict.json') },
  });
  assert.equal(verdict.status, 0, verdict.stderr || verdict.stdout);
  return {
    diffProcess: diff,
    reportProcess: report,
    diff: JSON.parse(fs.readFileSync(path.join(cwd, 'styleproof-diff.json'), 'utf8')),
    audit: JSON.parse(fs.readFileSync(path.join(cwd, 'styleproof-audit.json'), 'utf8')),
    runMerge,
    state: JSON.parse(fs.readFileSync(path.join(cwd, 'verdict.json'), 'utf8')).state,
    report: JSON.parse(fs.readFileSync(path.join(cwd, 'styleproof-report', 'report.json'), 'utf8')),
  };
}

test('verdict publishes a deterministic reviewDigest into report and diff (#1262)', (t) => {
  const fixture = reachActionFixture(t, { level: 'gate' });
  const first = runActionPipeline(fixture);
  const second = runActionPipeline(fixture);
  assert.match(first.diff.reviewDigest, /^[0-9a-f]{64}$/);
  assert.equal(first.diff.reviewDigest, first.report.reviewDigest);
  assert.equal(first.diff.reviewDigest, second.diff.reviewDigest);
  assert.equal(second.diff.reviewDigest, second.report.reviewDigest);
  const outputs = JSON.parse(fs.readFileSync(path.join(fixture.cwd, 'verdict.json'), 'utf8'));
  assert.equal(outputs['diff-digest'], second.diff.reviewDigest);
});

function reachActionFixture(t, { level, legacyBase = false } = {}) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-action-reach-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const beforeDir = path.join(cwd, 'before');
  const afterDir = path.join(cwd, 'after');
  const baseSha = 'a'.repeat(40);
  const headSha = 'b'.repeat(40);
  for (const [dir, sha, hash] of [
    [beforeDir, baseSha, 'base'],
    [afterDir, headSha, 'head'],
  ]) {
    const capture = makeMap({ elements: { body: { tag: 'body', style: { color: 'black' } } } });
    capture.metadata = { productState: { id: 'home-ready', revision: 'fixture-v2' } };
    if (dir !== beforeDir || !legacyBase) {
      capture.reach = {
        version: 2,
        scope: 'compared',
        sheets: ['/app.css'],
        rules: [{ key: '.panel--fault', hash, sheet: 0 }],
      };
    }
    writeCapture(dir, 'home@1280', capture, null);
    stampCertifyingFixture(dir, sha);
  }
  if (level) fs.writeFileSync(path.join(cwd, 'styleproof.config.json'), JSON.stringify({ changeReach: level }));
  return { cwd, beforeDir, afterDir, baseSha, headSha };
}

for (const certifyGate of [true, false]) {
  test(`change reach pipeline: gate holds an unrendered change, certify=${certifyGate}`, (t) => {
    const run = runActionPipeline({ ...reachActionFixture(t, { level: 'gate' }), certifyGate });
    assert.equal(run.diffProcess.status, 1, run.diffProcess.stdout);
    assert.equal(run.reportProcess.status, 1, run.reportProcess.stdout);
    assert.equal(run.diff.reach.blocking, 1);
    assert.equal(run.diff.reach.level, 'gate');
    assert.equal(run.diff.certifiesFully, false);
    assert.equal(run.report.reach.blocking, 1);
    assert.equal(run.state, certifyGate ? 'CERTIFICATION_FAILED' : 'STYLE_REVIEW_REQUIRED');
    assert.match(run.diffProcess.stdout, /Change Reach gate/);
    assert.match(
      run.diffProcess.stdout,
      /1 changed CSS rule\(s\) or reach evidence gap\(s\) held by changeReach: 'gate'/,
    );
    assert.match(run.reportProcess.stdout, /✗ reach gate/);
    assert.doesNotMatch(run.reportProcess.stdout, /✓/);
    assert.equal(run.audit.trustDecision.finalState, 'CERTIFICATION_FAILED');
    assert.deepEqual(
      run.audit.trustDecision.reasons.find((reason) => reason.check === 'change-reach'),
      {
        check: 'change-reach',
        result: 'failed',
        detail:
          "1 never-rendered, unmeasured, or blind-channel change(s) or reach evidence gap(s) held by changeReach: 'gate'",
      },
    );
  });
}

for (const legacyBase of [false, true]) {
  test(`change reach pipeline: default warn stays clean, legacy base=${legacyBase}`, (t) => {
    const run = runActionPipeline({ ...reachActionFixture(t, { legacyBase }), certifyGate: true });
    assert.equal(run.diffProcess.status, 0, run.diffProcess.stdout);
    assert.equal(run.reportProcess.status, 0, run.reportProcess.stdout);
    assert.equal(Object.hasOwn(run.diff, 'reach'), false);
    assert.equal(run.report.reach.blocking, 0);
    assert.equal(run.state, 'NO_REVIEWABLE_STYLE_CHANGES');
    assert.doesNotMatch(run.diffProcess.stdout, /Change Reach gate/);
  });
}

test('change reach pipeline: opt-in gate names the legacy ledger remedy', (t) => {
  const fixture = reachActionFixture(t, { level: 'gate', legacyBase: true });
  const run = runActionPipeline({ ...fixture, certifyGate: true });
  assert.equal(run.diffProcess.status, 1, run.diffProcess.stdout);
  assert.equal(run.reportProcess.status, 1, run.reportProcess.stdout);
  assert.equal(run.diff.reach.blocking, 1);
  assert.equal(run.state, 'CERTIFICATION_FAILED');
  const markdown = fs.readFileSync(path.join(fixture.cwd, 'styleproof-report', 'report.md'), 'utf8');
  assert.match(markdown, /missing base ledger/);
  assert.match(markdown, /recapture with `captureReach`/);
});

test('change reach pipeline: Action merge rejects missing or mismatched gate receipts', (t) => {
  const fixture = reachActionFixture(t);
  const run = runActionPipeline(fixture);
  const reportPath = path.join(fixture.cwd, 'styleproof-report', 'report.json');
  const diffPath = path.join(fixture.cwd, 'styleproof-diff.json');
  for (const [reportReach, diffReach] of [
    [{ level: 'gate', blocking: 1 }, undefined],
    [undefined, { level: 'gate', blocking: 1 }],
    [
      { level: 'gate', blocking: 2 },
      { level: 'gate', blocking: 1 },
    ],
  ]) {
    fs.writeFileSync(reportPath, JSON.stringify({ ...run.report, reach: reportReach }));
    fs.writeFileSync(diffPath, JSON.stringify({ ...run.diff, reach: diffReach }));
    const merge = run.runMerge();
    assert.notEqual(merge.status, 0, 'reach receipt disagreement must fail closed');
    assert.match(merge.stderr, /reach receipts disagree/);
  }
});

test('Action: a surface the head spec adds is STYLE_REVIEW_REQUIRED; one declared on both sides stays PARTIAL_BASELINE', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-action-undeclared-'));
  try {
    for (const [scenario, baseKeys, expectedState] of [
      ['added', ['home'], 'STYLE_REVIEW_REQUIRED'],
      ['existing', ['home', 'about'], 'PARTIAL_BASELINE'],
    ]) {
      // The consumer repository: the fixture manifests name `scripts/action-dogfood-fixtures.mjs` as the spec.
      const repo = path.join(root, scenario);
      const spec = path.join(repo, 'scripts', 'action-dogfood-fixtures.mjs');
      fs.mkdirSync(path.dirname(spec), { recursive: true });
      const git = (...args) =>
        spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], {
          cwd: repo,
          encoding: 'utf8',
        }).stdout.trim();
      const declare = (keys) => keys.map((key) => `export const ${key} = { key: '${key}' };\n`).join('');
      git('init', '-q');
      fs.writeFileSync(spec, declare(baseKeys));
      git('add', '.');
      git('commit', '-q', '-m', 'base');
      const baseSha = git('rev-parse', 'HEAD');
      fs.writeFileSync(spec, declare(['home', 'about']));
      git('commit', '-q', '--allow-empty', '-am', 'head');
      const headSha = git('rev-parse', 'HEAD');

      const fixtures = path.join(root, `${scenario}-fixtures`);
      const generated = spawnSync(
        process.execPath,
        [path.join(here, '..', 'scripts/action-dogfood-fixtures.mjs'), fixtures, baseSha, headSha],
        { encoding: 'utf8' },
      );
      assert.equal(generated.status, 0, generated.stderr);
      // The base ran the head spec (spec overlay) and `about@320` failed there.
      // Both sides record the head spec's hash, as the overlay produces.
      const specHash = createHash('sha256').update(fs.readFileSync(spec)).digest('hex');
      for (const side of ['base', 'head']) {
        const manifestPath = path.join(fixtures, `partial-${side}`, 'styleproof-manifest.json');
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        manifest.specHash = specHash;
        if (side === 'base') {
          manifest.surfaceCaptureFailures = [{ key: 'about@320', reason: 'locator timeout', kind: 'capture' }];
        }
        fs.writeFileSync(manifestPath, JSON.stringify(manifest));
      }

      const { state, report } = runActionPipeline({
        cwd: repo,
        beforeDir: path.join(fixtures, 'partial-base'),
        afterDir: path.join(fixtures, 'partial-head'),
        baseSha,
        headSha,
      });
      assert.equal(state, expectedState, scenario);
      assert.equal(report.partialBaseline, scenario === 'existing', scenario);
      assert.deepEqual(report.undeclaredOnBase, scenario === 'added' ? ['about@320'] : undefined, scenario);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('dogfood workflow runs the local composite action against every trust-state class', () => {
  assert.doesNotMatch(dogfoodYml, /workflow_dispatch/);
  assert.match(
    dogfoodYml,
    /node scripts\/action-dogfood-fixtures\.mjs action-dogfood '\$\{\{ github\.event\.pull_request\.base\.sha \}\}' '\$\{\{ github\.event\.pull_request\.head\.sha \}\}'/,
  );
  assert.match(dogfoodYml, /uses: \.\/\n/g);
  assert.equal(dogfoodYml.match(/uses: \.\//g)?.length, 12);
  assert.match(dogfoodYml, /action-dogfood\/clean-base/);
  assert.match(dogfoodYml, /action-dogfood\/changed-base/);
  assert.match(dogfoodYml, /action-dogfood\/new-base/);
  assert.match(dogfoodYml, /action-dogfood\/residue-base/);
  assert.match(dogfoodYml, /action-dogfood\/removed-base/);
  assert.match(dogfoodYml, /action-dogfood\/degraded-base/);
  assert.match(dogfoodYml, /steps\.clean\.outputs\.report-url }}'/);
  assert.match(dogfoodYml, /steps\.changed\.outputs\.changed }}' = 'true'/);
  // #475: a new surface is reviewable, so with both gates opted out the action
  // succeeds — but `changed` must still be true, proving it is not silently green.
  assert.match(dogfoodYml, /steps\.new-surface\.outputs\.changed }}' = 'true'/);
  assert.match(dogfoodYml, /steps\.clean\.outputs\.trust-state }}' = 'NO_REVIEWABLE_STYLE_CHANGES'/);
  assert.match(dogfoodYml, /steps\.changed\.outputs\.trust-state }}' = 'STYLE_REVIEW_REQUIRED'/);
  assert.match(dogfoodYml, /steps\.new-surface\.outputs\.trust-state }}' = 'STYLE_REVIEW_REQUIRED'/);
  assert.match(dogfoodYml, /steps\.content-advisory\.outputs\.content-changes }}' = '1'/);
  assert.match(dogfoodYml, /steps\.content-advisory\.outputs\.trust-state }}' = 'STYLE_REVIEW_REQUIRED'/);
  assert.match(dogfoodYml, /steps\.content-advisory\.outputs\.changed }}' = 'true'/);
  assert.match(dogfoodYml, /Content and structure changes/);
  assert.match(dogfoodYml, /elevatedVisibleStructure/);
  assert.match(dogfoodYml, /steps\.residue\.outputs\.trust-state }}' = 'DATA_RESIDUE_UNACKNOWLEDGED'/);
  assert.match(dogfoodYml, /action-dogfood\/partial-base/);
  assert.match(dogfoodYml, /steps\.partial-baseline\.outputs\.trust-state }}' = 'PARTIAL_BASELINE'/);
  assert.match(dogfoodYml, /steps\.degraded\.outputs\.trust-state }}' = 'DEGRADED_BASELINE'/);
  // The inventory removal must FAIL the action even with fail-on-diff off.
  assert.match(dogfoodYml, /steps\.removed\.outcome }}' = 'failure'/);
  assert.match(dogfoodYml, /steps\.removed\.outputs\.trust-state }}' = 'INVENTORY_REMOVAL_UNACKNOWLEDGED'/);
  // Unproven provenance is dogfooded end-to-end as CERTIFICATION_FAILED — the
  // state 4.6.2's content-geometry bug hid in, undetected because it was never
  // exercised here.
  assert.match(dogfoodYml, /action-dogfood\/certfail-base/);
  assert.match(dogfoodYml, /steps\.certfail\.outputs\.trust-state }}' = 'CERTIFICATION_FAILED'/);
  assert.match(dogfoodYml, /steps\.certfail\.outcome }}' = 'failure'/);
  assert.match(dogfoodYml, /require-state-identity: 'true'/);
  assert.match(dogfoodYml, /action-dogfood\/legacy-declared-base/);
  assert.match(dogfoodYml, /action-dogfood\/legacy-undeclared-base/);
  assert.match(dogfoodYml, /STYLEPROOF_PRODUCT_STATE: action-dogfood\/legacy-pairs-declared.json/);
  assert.match(dogfoodYml, /STYLEPROOF_PRODUCT_STATE: action-dogfood\/legacy-pairs-empty.json/);
  assert.match(
    dogfoodYml,
    /action-dogfood:\n(?: {4}.+\n)* {4}env:\n(?: {6}.+\n)* {6}STYLEPROOF_PRODUCT_STATE: action-dogfood\/legacy-pairs-empty\.json\n(?: {6}.+\n)* {4}steps:/,
    'job-level env must isolate every synthetic Action invocation from the live ledger',
  );
  assert.doesNotMatch(
    dogfoodYml,
    /STYLEPROOF_PRODUCT_STATE:\s*example\/styleproof\.product-state\.json/,
    'synthetic action-dogfood must not inherit the live StyleProof-on-StyleProof ledger',
  );
  assert.match(dogfoodYml, /steps\.legacy-undeclared\.outputs\.trust-state }}' = 'CERTIFICATION_FAILED'/);
  assert.match(dogfoodYml, /steps\.legacy-undeclared\.outcome }}' = 'failure'/);
  // Product-state facts live in report.json (both layouts). Visible lines are
  // layout-neutral prefixes only, so they still hold after the visual-first switch.
  assert.match(dogfoodYml, /grep -E '\^⚠' styleproof-report\/report\.md/);
  assert.match(dogfoodYml, /grep -E '\^⛔ ' styleproof-report\/report\.md/);
  assert.match(dogfoodYml, /grep -F '"status": "unproven"' styleproof-report\/report\.json/);
  assert.match(dogfoodYml, /grep -F '"blocksCertification": false' styleproof-report\/report\.json/);
  assert.match(dogfoodYml, /grep -F '"blocksCertification": true' styleproof-report\/report\.json/);
  assert.match(dogfoodYml, /grep -F '"declared": \[' styleproof-report\/report\.json/);
  assert.match(dogfoodYml, /grep -F '"undeclared": \[' styleproof-report\/report\.json/);
  assert.doesNotMatch(dogfoodYml, /acknowledged pair with no product-state declared/);
  assert.doesNotMatch(dogfoodYml, /visual-only, not a certified same-state compare/);
});

test('composite action delegates closed-set certification policy to the shared typed verdict', () => {
  const verdict = actionYml.match(/- id: verdict[\s\S]*?(?=\n\s{4}- id:|\n\s{4}- name:|\n\s{4}#)/);
  assert.ok(verdict, 'action.yml should classify the diff before approval/status logic');
  assert.match(verdict[0], /dist\/verdict\.js/);
  assert.match(verdict[0], /classifyStyleProofVerdict\(diff/);
  for (const receipt of [
    certifyingVerdictReceipt({ coverage: { basis: 'incomplete' } }),
    certifyingVerdictReceipt({ coverage: { basis: 'unasserted' } }),
    certifyingVerdictReceipt({ determinism: { status: 'unproven' } }),
    certifyingVerdictReceipt({ determinism: { status: 'unknown' } }),
  ]) {
    assert.equal(
      classifyStyleProofVerdict(receipt, {
        gateInventoryRemovals: true,
        baseCaptureFailed: false,
        changed: true,
      }).state,
      'CERTIFICATION_FAILED',
    );
  }
});

test('composite action treats incomplete forced-state evidence as unapprovable certification failure', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-action-state-uncertified-'));
  try {
    const diff = {
      sourceBinding: { status: 'bound' },
      coverage: { basis: 'complete' },
      determinism: { status: 'proven' },
      confidence: { counts: { inaccessible: 0 } },
      comparison: { blocksCertification: false },
      reportConsistency: { ok: true, reason: 'aligned' },
      statesUncertified: 1,
      reviewableCounts: { dom: 0, style: 0, state: 1 },
      surfaces: [
        {
          surface: 'home@1280',
          findings: [
            {
              kind: 'state',
              path: 'body',
              cls: '',
              state: 'hover',
              sub: '',
              props: [{ prop: 'color', before: 'red', after: 'blue' }],
            },
          ],
        },
      ],
      inventory: { added: [], removed: [], unacknowledged: [], staleAcknowledgements: [] },
      dataResidue: { blocking: 0, unacknowledged: [] },
    };
    fs.writeFileSync(path.join(root, 'styleproof-diff.json'), JSON.stringify(diff));
    fs.mkdirSync(path.join(root, 'styleproof-report'));
    fs.writeFileSync(path.join(root, 'styleproof-report', 'report.json'), JSON.stringify(diff));
    const script = path.join(root, 'verdict.cjs');
    const output = path.join(root, 'verdict.json');
    fs.writeFileSync(script, actionVerdictScript({ baseCaptureFailed: false, changed: true }));
    const verdict = spawnSync(process.execPath, [script], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, STYLEPROOF_VERDICT_OUTPUT: output },
    });
    assert.equal(verdict.status, 0, verdict.stderr || verdict.stdout);
    const receipt = JSON.parse(fs.readFileSync(output, 'utf8'));
    assert.equal(receipt.state, 'CERTIFICATION_FAILED');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('composite action treats inaccessible confidence as CERTIFICATION_FAILED', () => {
  const report = actionYml.match(/- id: report[\s\S]*?(?=\n\s{4}- id: verdict)/);
  assert.ok(report, 'report step should merge confidence into the machine diff payload');
  assert.match(report[0], /diff\.confidence = generated\.confidence/);
  assert.equal(
    classifyStyleProofVerdict(certifyingVerdictReceipt({ confidence: { counts: { inaccessible: 1 } } }), {
      gateInventoryRemovals: true,
      baseCaptureFailed: false,
      changed: true,
    }).state,
    'CERTIFICATION_FAILED',
  );
});

test('composite action carries no release-confidence layer (#475)', () => {
  assert.doesNotMatch(actionYml, /releaseConfidence|release-confidence|manifest-digest/);
  assert.equal(assessCertificationEvidence(certifyingVerdictReceipt()).certifies, true);
  for (const receipt of [
    certifyingVerdictReceipt({ sourceBinding: { status: 'unbound' } }),
    certifyingVerdictReceipt({ coverage: { basis: 'unasserted' } }),
    certifyingVerdictReceipt({ determinism: { status: 'unknown' } }),
    certifyingVerdictReceipt({ confidence: { counts: { inaccessible: 1 } } }),
    certifyingVerdictReceipt({ comparison: { blocksCertification: true } }),
    certifyingVerdictReceipt({ statesUncertified: undefined }),
    certifyingVerdictReceipt({ statesUncertified: '0' }),
  ]) {
    assert.equal(assessCertificationEvidence(receipt).certifies, false);
  }
});

for (const { blocking, changed, certifyGate, expected } of [
  { blocking: 1, changed: true, certifyGate: true, expected: 'CERTIFICATION_FAILED' },
  { blocking: 1, changed: true, certifyGate: false, expected: 'STYLE_REVIEW_REQUIRED' },
  { blocking: 1, changed: false, certifyGate: false, expected: 'STYLE_REVIEW_REQUIRED' },
  { blocking: 0, changed: false, certifyGate: true, expected: 'NO_REVIEWABLE_STYLE_CHANGES' },
  { blocking: 'x', changed: false, certifyGate: true, expected: 'CERTIFICATION_FAILED' },
  { blocking: undefined, changed: false, certifyGate: false, expected: 'STYLE_REVIEW_REQUIRED' },
]) {
  test(`change reach verdict: blocking=${blocking}, changed=${changed}, certify=${certifyGate}`, () => {
    const verdict = classifyStyleProofVerdict(certifyingVerdictReceipt({ reach: { blocking } }), {
      gateInventoryRemovals: true,
      baseCaptureFailed: false,
      changed,
      certifyGate,
    });
    assert.equal(verdict.state, expected);
    assert.equal(verdict.reviewableChanged, blocking !== 0);
  });
}

test('composite action exposes one precedence-ordered machine-readable trust verdict', () => {
  assert.match(actionYml, /trust-state:[\s\S]*?steps\.trust\.outputs\.state/);
  assert.match(actionYml, /data-residue-keys:[\s\S]*?steps\.verdict\.outputs\.data-residue-keys/);
  const options = { gateInventoryRemovals: true, baseCaptureFailed: false, changed: true };
  assert.equal(
    classifyStyleProofVerdict(certifyingVerdictReceipt({ dataResidue: { blocking: 1 } }), options).state,
    'DATA_RESIDUE_UNACKNOWLEDGED',
  );
  assert.equal(
    classifyStyleProofVerdict(
      certifyingVerdictReceipt({ inventory: { unacknowledged: ['home'], staleAcknowledgements: [] } }),
      options,
    ).state,
    'INVENTORY_REMOVAL_UNACKNOWLEDGED',
  );
  assert.equal(
    classifyStyleProofVerdict(certifyingVerdictReceipt(), { ...options, baseCaptureFailed: true }).state,
    'DEGRADED_BASELINE',
  );
  assert.equal(
    classifyStyleProofVerdict(certifyingVerdictReceipt({ statesUncertified: 1 }), options).state,
    'CERTIFICATION_FAILED',
  );
  assert.equal(
    classifyStyleProofVerdict(certifyingVerdictReceipt({ partialBaseline: true }), options).state,
    'PARTIAL_BASELINE',
  );
  assert.equal(classifyStyleProofVerdict(certifyingVerdictReceipt(), options).state, 'STYLE_REVIEW_REQUIRED');
  const terminal = actionYml.match(/- id: trust[\s\S]*$/);
  assert.ok(terminal, 'action.yml should always expose a terminal trust state');
  assert.match(terminal[0], /if: always\(\)/);
  assert.match(terminal[0], /REPORT_PUBLICATION_FAILED/);
  // The trust step names failure DOMAINS, not just "publish wasn't success":
  // publish failure and delivery (comment/status) failure both mean the reviewer
  // may be looking at a stale or absent report; a merely-skipped publish must NOT
  // masquerade as a publication failure.
  assert.match(terminal[0], /publishOutcome === 'failure'/);
  assert.match(terminal[0], /publishOutcome !== 'success'/);
  assert.match(terminal[0], /steps\.comment\.outcome/);
  assert.match(terminal[0], /steps\.status\.outcome/);
  assert.match(actionYml, /- name: Upsert PR comment\n\s+id: comment/);
  assert.match(actionYml, /- name: Set review status\n\s+id: status/);
});

test('composite action hard-gates partial baseline repair debt', () => {
  assert.match(actionYml, /PARTIAL_BASELINE/);
  assert.match(actionYml, /changed:[\s\S]*?steps\.verdict\.outputs\.reviewable-changed/);
  assert.match(actionYml, /explainedMissingBaselineSurfaces/);
  assert.match(actionYml, /reviewableChanged/);
  const gate = actionYml.match(/- name: Block on partial baseline[\s\S]*?(?=\n\s{4}- name:|\n\s{4}- id:|$)/);
  assert.ok(gate, 'action.yml should fail rather than certify ledger-explained baseline gaps');
  assert.match(gate[0], /verdict\.outputs\.state == 'PARTIAL_BASELINE'/);
  assert.match(gate[0], /process\.exit\(1\)/);
  assert.doesNotMatch(gate[0], /require-approval/, 'visual approval cannot clear partial baseline');
});

test('composite action exposes and hard-gates degraded head-only evidence', () => {
  assert.match(actionYml, /base-capture-failed:[\s\S]*?default: 'false'/);
  assert.match(actionYml, /DEGRADED_BASELINE/);
  const gate = actionYml.match(/- name: Block on degraded baseline[\s\S]*?(?=\n\s{4}- name:|\n\s{4}- id:|$)/);
  assert.ok(gate, 'action.yml should fail rather than certify a head-only report');
  assert.match(gate[0], /inputs\.base-capture-failed == 'true'/);
  assert.match(gate[0], /process\.exit\(1\)/);
  assert.doesNotMatch(gate[0], /require-approval/, 'visual approval cannot turn degraded evidence into a comparison');
});

test('composite action hard-gates on unacknowledged navigable removals in both modes', () => {
  // Reads the inventory verdict the diff writes, and fails when a removal is unacknowledged
  // — independent of the style-approval box; on by default (config can opt out).
  assert.match(actionYml, /--json styleproof-diff\.json/);
  const gate = actionYml.match(
    /- name: Block on unacknowledged navigable removals[\s\S]*?(?=\n\s{4}- name:|\n\s{4}- id:|$)/,
  );
  assert.ok(gate, 'action.yml should include the inventory removal gate step');
  assert.match(gate[0], /gate-inventory-removals != 'false'/);
  assert.match(gate[0], /i\.unacknowledged/);
  assert.match(gate[0], /staleAcknowledgements/, 'stale acknowledgements gate too — the ledger must not rot');
  assert.match(gate[0], /exit 1/);
  assert.doesNotMatch(gate[0], /require-approval/, 'the removal gate must fire in BOTH modes');
});

test('composite action fails closed on unexpected diff exit codes', () => {
  // A node crash / OOM / SIGTERM (127/137/143/…) must never read as "no changes".
  const diffStep = actionYml.match(/- id: diff[\s\S]*?(?=\n\s{4}- id:|\n\s{4}- name:)/);
  assert.ok(diffStep, 'action.yml should include the diff step');
  assert.match(diffStep[0], /-ne 0.*-ne 1.*-ne 3|failing closed/s, 'unexpected exit codes hard-fail');
});

test('composite action hard-gates the canonical certification verdict the approve box cannot clear', () => {
  const gate = actionYml.match(
    /- name: Block on unapprovable certification failures[\s\S]*?(?=\n\s{4}- name:|\n\s{4}- id:|$)/,
  );
  assert.ok(gate, 'action.yml should include the provenance gate step');
  assert.match(gate[0], /STYLEPROOF_TRUST_STATE/);
  assert.match(gate[0], /steps\.verdict\.outputs\.state/);
  assert.match(gate[0], /CERTIFICATION_FAILED/);
  assert.match(gate[0], /exit 1/);
  assert.doesNotMatch(
    gate[0],
    /coverage\?\.|determinism\?\.|dataResidue\?\.|comparison\?\.|reportConsistency\?\./,
    'the terminal gate must not reimplement a narrower copy of the canonical verdict',
  );
  assert.doesNotMatch(gate[0], /require-approval/, 'the provenance gate must fire in BOTH modes');
});

test('composite action maps raw-only report inconsistency to CERTIFICATION_FAILED not style review', () => {
  const state = classifyStyleProofVerdict(
    certifyingVerdictReceipt({ reportConsistency: { ok: false, reason: 'raw_only_no_reviewable' } }),
    { gateInventoryRemovals: true, baseCaptureFailed: false, changed: true },
  ).state;
  assert.equal(state, 'CERTIFICATION_FAILED');
  const commentStep = extractActionStep('- name: Upsert PR comment', '\\n\\s{4}#|\\n\\s{4}- name:');
  assert.ok(commentStep, 'PR comment step present');
  assert.match(commentStep[0], /trustState === 'STYLE_REVIEW_REQUIRED'/);
  assert.match(commentStep[0], /formatIntegrityRepairComment|report\/diff consistency|reflow source/i);
});

test('migration mode: structure-only changes yield STYLE_REVIEW_REQUIRED when changed=true (#567)', () => {
  const receipt = certifyingVerdictReceipt({ reviewableCounts: { dom: 1, style: 0, state: 0 } });
  const migrationVerdict = classifyStyleProofVerdict(receipt, {
    gateInventoryRemovals: false,
    baseCaptureFailed: false,
    changed: true,
    migration: true,
  });
  assert.equal(
    migrationVerdict.state,
    'STYLE_REVIEW_REQUIRED',
    'migration mode with structure changes should require review',
  );
  assert.equal(migrationVerdict.reviewableChanged, true, 'structure changes should be reviewable');

  const certifyVerdict = classifyStyleProofVerdict(receipt, {
    gateInventoryRemovals: false,
    baseCaptureFailed: false,
    changed: false,
    migration: false,
  });
  assert.equal(
    certifyVerdict.state,
    'NO_REVIEWABLE_STYLE_CHANGES',
    'certify mode with structure-only should not require review',
  );
});

test('composite action does not expose raw-only findings as reviewable changes', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-action-raw-only-'));
  try {
    const diff = {
      sourceBinding: { status: 'bound' },
      coverage: { basis: 'complete' },
      determinism: { status: 'proven' },
      confidence: { counts: { inaccessible: 0 } },
      comparison: { blocksCertification: false },
      reportConsistency: { ok: false, reason: 'raw_only_no_reviewable' },
      reviewableCounts: { dom: 0, style: 0, state: 0 },
      surfaces: [
        {
          surface: 'home@320',
          findings: [
            {
              kind: 'style',
              path: '#noise',
              cls: '',
              pseudo: null,
              props: [{ prop: 'margin-left', before: '0px', after: '10px' }],
            },
          ],
        },
      ],
      inventory: { added: [], removed: [], unacknowledged: [], staleAcknowledgements: [] },
      dataResidue: { blocking: 0, unacknowledged: [] },
    };
    fs.writeFileSync(path.join(root, 'styleproof-diff.json'), JSON.stringify(diff));
    fs.mkdirSync(path.join(root, 'styleproof-report'));
    fs.writeFileSync(path.join(root, 'styleproof-report', 'report.json'), JSON.stringify(diff));
    const script = path.join(root, 'verdict.cjs');
    const output = path.join(root, 'verdict.json');
    fs.writeFileSync(script, actionVerdictScript({ baseCaptureFailed: false, changed: true }));
    const verdict = spawnSync(process.execPath, [script], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, STYLEPROOF_VERDICT_OUTPUT: output },
    });
    assert.equal(verdict.status, 0, verdict.stderr || verdict.stdout);
    const receipt = JSON.parse(fs.readFileSync(output, 'utf8'));
    assert.equal(receipt.state, 'CERTIFICATION_FAILED');
    assert.equal(receipt['reviewable-changed'], 'false');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('composite action validates baseline-failure receipt parity before trust classification', () => {
  const report = actionYml.match(/- id: report[\s\S]*?(?=\n\s{4}- id:|\n\s{4}- name:|\n\s{4}#)/);
  assert.ok(report, 'action.yml should generate and reconcile the report before trust classification');
  assert.match(report[0], /validBaselineFailures/);
  assert.match(report[0], /generated\.baselineFailures/);
  assert.match(report[0], /diff\.baselineFailures/);
  assert.match(report[0], /baseline-failure receipts are missing or malformed/i);
  assert.match(report[0], /baseline-failure receipts disagree/i);
  assert.match(report[0], /baseline-failure trust state disagrees with its receipts/i);
  assert.match(actionYml, /report\.actionTrustState = state/);
});

test('composite action classifies report-time correspondence collapse before approval or publication', () => {
  const report = actionYml.match(/- id: report[\s\S]*?(?=\n\s{4}- id:|\n\s{4}- name:|\n\s{4}#)/);
  assert.ok(report, 'action.yml should generate the report before classifying trust');
  assert.match(report[0], /styleproof-report\.mjs/);
  assert.match(report[0], /styleproof-report\/report\.json/);
  assert.match(report[0], /diff\.reportConsistency\s*=\s*generated\.reportConsistency/);
  assert.match(report[0], /isDeepStrictEqual/);
  assert.match(report[0], /report receipts disagree with the validated diff/i);
  assert.doesNotMatch(report[0], /diff\.comparison\s*=\s*generated\.comparison/);
  assert.doesNotMatch(report[0], /diff\.comparability\s*=\s*generated\.comparability/);
  assert.match(report[0], /writeFileSync\('styleproof-diff\.json'/);

  const reportIndex = actionYml.indexOf('- id: report');
  const verdictIndex = actionYml.indexOf('- id: verdict');
  const gateIndex = actionYml.indexOf('- id: gate');
  const publishIndex = actionYml.indexOf('- id: publish');
  assert.ok(
    reportIndex > 0 && verdictIndex > reportIndex,
    'report consistency must exist before verdict classification',
  );
  assert.ok(gateIndex > verdictIndex, 'approval lookup must consume the final trust verdict ordering');
  assert.ok(publishIndex > gateIndex, 'network publication follows local report generation and classification');

  const publish = actionYml.match(/- id: publish[\s\S]*?(?=\n\s{4}- id:|\n\s{4}- name:|\n\s{4}#)/);
  assert.ok(publish);
  assert.doesNotMatch(publish[0], /styleproof-report\.mjs/, 'publication must not regenerate a second report');
});

test('composite action accepts boolean blocking policy without failing unapproved review', () => {
  // Boolean policy values remain accepted for compatibility.
  const configStep = actionYml.match(/- id: config[\s\S]*?(?=\n\s{4}- id:|\n\s{4}- name:)/);

  assert.ok(configStep, 'action.yml should include a config step');
  assert.match(configStep[0], /const \{ loadStyleProofConfig \} = await import/);
  assert.doesNotMatch(configStep[0], /STYLEPROOF_CONFIG_FILE/);
  assert.match(configStep[0], /StyleProof: loaded styleproof\.config\.json policy/);
  assert.doesNotMatch(configStep[0], /ignoring unreadable styleproof\.config\.json/);
  assert.match(
    configStep[0],
    /core\.setOutput\('blocking', cfg\.blocking === 'advisory' \? 'advisory' : cfg\.blocking === false \? 'false' : 'true'\);/,
    'blocking must keep accepting true, false, and advisory',
  );

  assert.doesNotMatch(actionYml, /- name: Block on unapproved changes/);
});

test('composite action requires approval for new-surface-only reports', () => {
  const diffStep = actionYml.match(/- id: diff[\s\S]*?(?=\n\s{4}#|\n\s{4}- id:|\n\s{4}- name:)/);

  assert.ok(diffStep, 'action.yml should include a diff step');
  assert.match(diffStep[0], /\[ "\$code" -eq 1 \] \|\| \[ "\$code" -eq 3 \]/);
  assert.match(diffStep[0], /echo "changed=true"/);
});

test('dogfood workflow skips only with a tree-identity decision', () => {
  // The same-repo guard remains. The changes job verifies the merge tree before
  // permitting a skip, including for docs, changelog and unit-test changes.
  assert.match(dogfoodYml, / {2}changes:\n[\s\S]*fetch-depth: 2/);
  assert.match(dogfoodYml, /run: node scripts\/browser-lanes\.mjs --github/);
  assert.match(dogfoodYml, /needs\.changes\.outputs\.dogfood != 'false'/);
  assert.match(dogfoodYml, /github\.event\.pull_request\.head\.repo\.full_name == github\.repository/);
});

test('composite action comment-marker defaults to the product marker and accepts a distinct dogfood marker', () => {
  assert.match(
    actionYml,
    /comment-marker:\n {4}description: >-\n {6}HTML comment marker used to find and upsert the PR report comment\./,
  );
  assert.match(actionYml, /default: '<!-- styleproof-report -->'/);
  assert.match(actionYml, /const marker = \$\{\{ toJSON\(inputs\.comment-marker\) \}\};/);
  assert.match(actionYml, /comment-marker must be an HTML comment like <!-- styleproof-report -->/);
});

test('dogfood workflow asserts the PR report comment and branch artifact', () => {
  assert.ok(dogfoodYml.includes('Assert PR report was published'));
  assert.ok(dogfoodYml.includes('<!-- styleproof-report -->'));
  assert.match(dogfoodYml, /blob\/\[0-9a-f\]\{40\}\/\$\{report_path\}/);
  assert.ok(dogfoodYml.includes('/issues/${PR_NUMBER}/comments'));
  assert.ok(dogfoodYml.includes('/contents/${report_path}?ref=${REPORT_BRANCH}'));
  assert.ok(dogfoodYml.includes('Label published report as synthetic dogfood evidence'));
  assert.ok(dogfoodYml.includes('Synthetic action dogfood receipt'));
  assert.ok(dogfoodYml.includes('does not certify this pull request'));
});

test('composite action self-verifies the published receipt before advertising the report URL', () => {
  const publishStep = extractActionStep('- id: publish', '\n\\s{4}- name: Upsert PR comment');

  assert.ok(publishStep, 'action.yml should include a report publish step');
  // The read-back: fetch the report at the EXACT commit being advertised and
  // require the receipt embedded for this run (head SHA + run id + attempt).
  assert.match(publishModule, /application\/vnd\.github\.raw/);
  assert.match(publishModule, /readPublishedBytes\(options, 'report\.md'\)/);
  assert.match(publishModule, /readPublishedBytes\(options, 'report\.json'\)/);
  // #475: the receipt marker itself names head SHA + run id + attempt, so the
  // read-back still proves the published report belongs to THIS run without the
  // deleted release-confidence sidecar. report.json must still parse cleanly.
  assert.doesNotMatch(publishModule, /release-confidence|manifestDigest/);
  // Exactly one receipt marker, and it is this run's — never a mere substring match.
  assert.match(
    publishModule,
    /receiptMarkers === 1 && markdownText\.split\(`<!-- \$\{expectedReceipt\} -->`\)\.length - 1 === 1/,
  );
  assert.match(publishModule, /hasDuplicateJsonKeys\(reportSource\)/);
  // Fail CLOSED on a dead or mismatched report — never a green run with a bad URL.
  assert.match(publishModule, /do not trust this run's report/);
  // The url/raw-base outputs exist ONLY once verification passed.
  const verifiedIndex = publishBin.indexOf('await verifyPublishedReceipt(');
  const urlIndex = publishBin.indexOf('url=https://github.com/');
  assert.ok(verifiedIndex > 0 && urlIndex > verifiedIndex, 'outputs are written only after the receipt verifies');
});

/** Every `${{ inputs.* }}` expression that appears inside a run:/script: body. */
function inputsInScriptBodies(yml) {
  const found = [];
  const lines = yml.split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    const header = lines[index].match(/^(\s+)(?:run|script): \|/);
    if (!header) continue;
    for (index += 1; index < lines.length; index += 1) {
      const line = lines[index];
      if (line.trim() !== '' && !line.startsWith(`${header[1]}  `)) {
        index -= 1;
        break;
      }
      for (const match of line.matchAll(/\$\{\{[^}]*\binputs\.[^}]*\}\}/g)) found.push(match[0]);
    }
  }
  return found;
}

/** Status functions are only available in the composite action's step conditions. */
function statusChecksOutsideStepConditions(yml) {
  // Step keys are indented six spaces; condition continuations are indented at
  // least eight. In particular, an `if:` inside script text is not a step key.
  const withoutConditions = yml.replace(/^ {6}if:[^\n]*(?:\n(?: {8}[^\n]*|[ \t]*(?=\n|$)))*/gm, '');
  return [...withoutConditions.matchAll(/\$\{\{([\s\S]*?)\}\}/g)]
    .filter(([, expression]) =>
      /\b(?:always|success|failure|cancelled)\s*\(/i.test(expression.replace(/'(?:[^']|'')*'/g, '')),
    )
    .map(([expression]) => expression);
}

test('composite action uses status functions only in step if conditions', () => {
  assert.deepEqual(statusChecksOutsideStepConditions(actionYml), []);
});

test('status function validation covers script, env, input and output expressions', () => {
  for (const name of ['always', 'success', 'failure', 'cancelled']) {
    const expression = `\${{ ${name}() }}`;
    for (const source of [
      `      with:\n        script: |\n          const failed = '${expression}';`,
      `      with:\n        script: |\n          if: ${expression}`,
      `      env:\n        FAILED: ${expression}`,
      `      with:\n        result: ${expression}`,
      `inputs:\n  result:\n    default: ${expression}`,
      `outputs:\n  result:\n    value: ${expression}`,
      `      with:\n        script: |\n          const failed = '\${{\n            ${name}()\n          }}';`,
    ]) {
      assert.equal(statusChecksOutsideStepConditions(source).length, 1, source);
    }
    for (const source of [
      `      if: ${expression}\n      uses: actions/github-script@v9`,
      `      if: >-\n        ${expression}\n      uses: actions/github-script@v9`,
      `      if: |\n        \${{\n          ${name}()\n        }}\n      uses: actions/github-script@v9`,
    ]) {
      assert.deepEqual(statusChecksOutsideStepConditions(source), [], source);
    }
  }
  assert.deepEqual(statusChecksOutsideStepConditions("      env:\n        TEXT: ${{ 'failure()' }}"), []);
});

test('composite action never splices string inputs into run or script bodies', () => {
  // A crafted input spliced into bash or JavaScript source executes as code; inputs
  // travel through env: instead. toJSON() is the one safe literal form.
  assert.deepEqual(inputsInScriptBodies(actionYml), ['${{ toJSON(inputs.comment-marker) }}']);
  const reusableApprove = fs.readFileSync(
    path.join(here, '..', '.github/workflows/styleproof-approve-reusable.yml'),
    'utf8',
  );
  // Every input, the boolean allow-self-approval included, arrives through env.
  assert.deepEqual(inputsInScriptBodies(reusableApprove), []);
});

async function runGateStep(
  statuses,
  runOverrides = {},
  lookupError = false,
  artifacts = [{ name: `styleproof-approval-42-${'a'.repeat(40)}-${'d'.repeat(64)}`, expired: false }],
  digest = 'd'.repeat(64),
) {
  const match = actionYml.match(/- id: gate[\s\S]*?script: \|\n([\s\S]*?)(?=\n\s{4}#|\n\s{4}- id:|\n\s{4}- name:)/);
  assert.ok(match, 'action.yml should contain the gate github-script program');
  const script = match[1]
    .split('\n')
    .map((line) => line.replace(/^ {10}/, ''))
    .join('\n')
    .replaceAll('${{ steps.verdict.outputs.diff-digest }}', digest)
    .replaceAll('${{ steps.context.outputs.pr-number }}', '42')
    .replace("'${{ steps.diff.outputs.changed }}'", "'true'")
    .replaceAll('${{ steps.context.outputs.head-sha }}', 'a'.repeat(40))
    .replace("'${{ steps.context.outputs.untrusted-capture }}'", "'false'");
  assert.doesNotMatch(script, /\$\{\{/);
  const outputs = {};

  const github = {
    rest: {
      actions: {
        listWorkflowRunArtifacts: async () => ({ data: { artifacts } }),
        getWorkflowRun: async () => {
          if (lookupError) throw new Error('run unavailable');

          return {
            data: {
              status: 'completed',
              conclusion: 'success',
              event: 'issue_comment',
              head_branch: 'main',
              triggering_actor: { login: 'reviewer' },
              run_started_at: '2026-10-20T10:00:00Z',
              updated_at: '2026-10-20T10:01:00Z',
              ...runOverrides,
            },
          };
        },
      },
      repos: { listCommitStatusesForRef: async () => ({ data: statuses }) },
    },
  };
  const core = { setOutput: (name, value) => (outputs[name] = value) };
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  await new AsyncFunction('github', 'context', 'core', 'process', script)(
    github,
    { repo: { owner: 'o', repo: 'r' }, payload: { repository: { default_branch: 'main' } } },
    core,
    { env: { GITHUB_ACTION_PATH: new URL('../', import.meta.url).pathname, STYLEPROOF_STATUS_CONTEXT: 'StyleProof' } },
  );
  return outputs;
}

test('gate carries approval only for the current diff digest (#1262)', async () => {
  const status = {
    context: 'StyleProof',
    state: 'success',
    description: 'Approved by @reviewer (run 123)',
    created_at: '2026-10-20T10:00:30Z',
    creator: { login: 'github-actions[bot]', type: 'Bot' },
  };
  for (const [artifactDigest, currentDigest] of [
    ['e'.repeat(64), 'd'.repeat(64)],
    ['', 'd'.repeat(64)],
    ['d'.repeat(64), ''],
    ['', ''],
    ['D'.repeat(64), 'D'.repeat(64)],
  ]) {
    const name = `styleproof-approval-42-${'a'.repeat(40)}${artifactDigest ? `-${artifactDigest}` : ''}`;
    assert.deepEqual(
      await runGateStep([status], {}, false, [{ name, expired: false }], currentDigest),
      { approved: 'false', approver: '' },
      `${artifactDigest} / ${currentDigest}`,
    );
  }
  assert.equal((await runGateStep([status])).approved, 'true');
});

test('gate honours a prior approval only from the canonical github-actions[bot] creator', async () => {
  const status = (creator) => ({
    context: 'StyleProof',
    state: 'success',
    description: 'Approved by @reviewer (run 123)',
    created_at: '2026-10-20T10:00:30Z',
    creator,
  });
  const canonical = await runGateStep([status({ login: 'github-actions[bot]', type: 'Bot' })]);
  assert.deepEqual(canonical, { approved: 'true', approver: 'reviewer' });
  // Any other integration or user holding statuses:write cannot pre-approve the gate.
  for (const creator of [
    { login: 'some-app[bot]', type: 'Bot' },
    { login: 'github-actions[bot]', type: 'User' },
    null,
  ]) {
    assert.deepEqual(await runGateStep([status(creator)]), { approved: 'false', approver: '' });
  }
});

test('approval run receipts fail closed on invalid metadata or timestamps', async () => {
  const status = {
    context: 'StyleProof',
    state: 'success',
    description: 'Approved by @reviewer (run 123)',
    creator: { login: 'github-actions[bot]', type: 'Bot' },
    created_at: '2026-10-20T10:00:30Z',
  };

  const rejected = { approved: 'false', approver: '' };

  for (const run of [
    ...['status', 'conclusion', 'event', 'head_branch', 'triggering_actor', 'run_started_at', 'updated_at'].map(
      (key) => ({ [key]: undefined }),
    ),
    { status: 'in_progress' },
    { conclusion: 'failure' },
    { event: 'pull_request' },
    { head_branch: 'feature' },
    { triggering_actor: { login: 'someone-else' } },
    { run_started_at: 'invalid' },
    { updated_at: '2026-10-20T09:00:00Z' },
  ])
    assert.deepEqual(await runGateStep([status], run), rejected);

  for (const created_at of [undefined, 'invalid', '2026-10-20T09:59:59Z', '2026-10-20T10:01:06Z']) {
    assert.deepEqual(await runGateStep([{ ...status, created_at }]), rejected);
  }

  assert.equal((await runGateStep([status], { triggering_actor: { login: 'REVIEWER' } })).approved, 'true');
  assert.equal(
    (await runGateStep([status], { triggering_actor: undefined, actor: { login: 'reviewer' } })).approved,
    'false',
  );

  for (const artifacts of [
    [],
    [{ name: `styleproof-approval-42-${'a'.repeat(40)}-${'d'.repeat(64)}`, expired: true }],
    [{ name: `styleproof-approval-43-${'a'.repeat(40)}-${'d'.repeat(64)}`, expired: false }],
    [{ name: `styleproof-approval-42-${'b'.repeat(40)}-${'d'.repeat(64)}`, expired: false }],
  ]) {
    assert.deepEqual(await runGateStep([status], {}, false, artifacts), rejected);
  }
  // A later carry-forward receipt must still have the original status in history.

  const carried = { ...status, created_at: '2026-10-21T10:00:00Z' };
  assert.deepEqual(await runGateStep([carried]), rejected);
  assert.equal((await runGateStep([carried, status])).approved, 'true');
  assert.deepEqual(await runGateStep([status], {}, true), rejected);
  const revoked = { ...status, state: 'failure', description: 'Tick "Approve all changes" to sign off' };
  assert.deepEqual(await runGateStep([carried, revoked, status]), rejected);
});

test('composite action retries transient GitHub API failures on networked github-script steps', () => {
  const networkedSteps = [
    /- id: context[\s\S]*?github-token:[^\n]+\n\s+retries: 3/,
    /- name: Mark certify status pending[\s\S]*?github-token:[^\n]+\n\s+retries: 3/,
    /- id: gate[\s\S]*?github-token:[^\n]+\n\s+retries: 3/,
    /- name: Upsert PR comment[\s\S]*?github-token:[^\n]+\n\s+retries: 3/,
    /- name: Set review status[\s\S]*?github-token:[^\n]+\n\s+retries: 3/,
    /- name: Set certify failure status[\s\S]*?github-token:[^\n]+\n\s+retries: 3/,
  ];
  for (const pattern of networkedSteps) assert.match(actionYml, pattern);
});

test('composite action verdict honors the gateInventoryRemovals opt-out end to end', () => {
  const verdict = extractActionStep('- id: verdict', '\n\\s{4}- id:|\n\\s{4}- name:');
  assert.ok(verdict, 'action.yml should include the verdict step');
  // The opt-out must reach the CLASSIFICATION, not just the job-fail step:
  // without it the commit status stayed an unclearable red (the approval box is
  // only rendered for STYLE_REVIEW_REQUIRED).
  assert.match(verdict[0], /steps\.config\.outputs\.gate-inventory-removals/);
  assert.match(
    verdict[0],
    /gateInventoryRemovals\s*\n?\s*\? \(diff\.inventory|gateInventoryRemovals[\s\S]{0,120}inventory/,
  );
});

test('composite action binds diff and report receipts to trusted GitHub base and head SHAs', () => {
  const contextStep = actionYml.match(/- id: context[\s\S]*?(?=\n\s{4}#|\n\s{4}- id:)/);
  const diffStep = actionYml.match(/- id: diff[\s\S]*?(?=\n\s{4}#|\n\s{4}- id:)/);
  const reportStep = actionYml.match(/- id: report[\s\S]*?(?=\n\s{4}- id: verdict)/);
  assert.ok(contextStep);
  assert.ok(diffStep);
  assert.ok(reportStep);
  assert.match(
    contextStep[0],
    /const \{\s*prNumber,\s*baseSha,\s*headSha,\s*untrustedCapture,\s*comparisonBase = 'pull-request-base',\s*baseTipSha = baseSha,\s*\} = await resolveActionContext/,
  );
  assert.match(contextStep[0], /Boolean\(baseSha\)/);
  assert.match(contextStep[0], /core\.setOutput\('base-sha', resolved \? baseSha : ''\)/);
  for (const step of [diffStep[0], reportStep[0]]) {
    assert.match(step, /STYLEPROOF_EXPECTED_BASE_SHA: \$\{\{ steps\.context\.outputs\.base-sha \}\}/);
    assert.match(step, /STYLEPROOF_EXPECTED_HEAD_SHA: \$\{\{ steps\.context\.outputs\.head-sha \}\}/);
    assert.match(step, /--expected-before-sha/);
    assert.match(step, /--expected-after-sha/);
  }
  assert.match(diffStep[0], /trusted base\/head SHA context is required/i);
  assert.match(reportStep[0], /isDeepStrictEqual\(generated\.sourceBinding, diff\.sourceBinding\)/);
});

test('composite action exposes the selected comparison base to consumers (#830)', () => {
  // Step outputs of a composite action are invisible to the caller; only top-level outputs are readable.
  const outputs = actionYml.split('\noutputs:\n')[1].split('\nruns:\n')[0];
  for (const name of ['base-sha', 'comparison-base', 'base-tip-sha']) {
    const entry = outputs.match(new RegExp(`^  ${name}:\\n((?:    .*\\n|      .*\\n)+)`, 'm'));
    assert.ok(entry, `top-level output ${name} is declared`);
    assert.match(entry[1], /description: >-\n\s+\S/);
    assert.match(entry[1], new RegExp(`value: \\$\\{\\{ steps\\.context\\.outputs\\.${name} \\}\\}\\n`));
  }
});

test('composite action verdict fails closed on armed undeclared legacy pairs', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-action-legacy-pairs-'));
  try {
    const receipt = certifyingVerdictReceipt({
      comparison: { blocksCertification: false },
      legacyPairs: {
        armed: true,
        undeclared: ['home@1280'],
        declared: [],
        staleAcknowledgements: [],
      },
    });
    assert.equal(
      classifyStyleProofVerdict(receipt, {
        gateInventoryRemovals: true,
        baseCaptureFailed: false,
        changed: false,
      }).state,
      'CERTIFICATION_FAILED',
    );
    fs.writeFileSync(path.join(root, 'styleproof-diff.json'), JSON.stringify(receipt));
    fs.mkdirSync(path.join(root, 'styleproof-report'));
    fs.writeFileSync(path.join(root, 'styleproof-report', 'report.json'), JSON.stringify(receipt));
    const script = path.join(root, 'verdict.cjs');
    const output = path.join(root, 'verdict.json');
    fs.writeFileSync(script, actionVerdictScript({ baseCaptureFailed: false, changed: false }));
    const verdict = spawnSync(process.execPath, [script], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, STYLEPROOF_VERDICT_OUTPUT: output },
    });
    assert.equal(verdict.status, 0, verdict.stderr || verdict.stdout);
    const written = JSON.parse(fs.readFileSync(output, 'utf8'));
    assert.equal(written.state, 'CERTIFICATION_FAILED');
    assert.notEqual(written.state, 'NO_REVIEWABLE_STYLE_CHANGES');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('composite action makes required product-state identity a closed-set certification gate', () => {
  const diffStep = actionYml.match(/- id: diff[\s\S]*?(?=\n\s{4}#|\n\s{4}- id:)/);
  const reportStep = actionYml.match(/- id: report[\s\S]*?(?=\n\s{4}- id: verdict)/);
  const verdict = actionYml.match(/- id: verdict[\s\S]*?(?=\n\s{4}- id:|\n\s{4}- name:|\n\s{4}#)/);
  assert.match(actionYml, /require-state-identity:[\s\S]*?default: 'false'/);
  assert.ok(diffStep);
  assert.ok(reportStep);
  assert.ok(verdict);
  assert.match(diffStep[0], /--require-state-identity/);
  assert.match(reportStep[0], /--require-state-identity/);
  assert.match(reportStep[0], /comparisonCertificationReceipt\(generated\.comparison\)/);
  assert.match(reportStep[0], /comparisonCertificationReceipt\(diff\.comparison\)/);
  assert.match(reportStep[0], /isDeepStrictEqual\(generated\.comparability, diff\.comparability\)/);
  assert.doesNotMatch(reportStep[0], /diff\.comparison = generated\.comparison/);
  assert.doesNotMatch(reportStep[0], /diff\.comparability = generated\.comparability/);
  assert.match(verdict[0], /classifyStyleProofVerdict/);
  assert.equal(
    classifyStyleProofVerdict(certifyingVerdictReceipt({ comparison: { blocksCertification: true } }), {
      gateInventoryRemovals: true,
      baseCaptureFailed: false,
      changed: true,
    }).state,
    'CERTIFICATION_FAILED',
  );
});

test('report CLI exposes strict product-state identity mode and passes it to report generation', () => {
  const reportCli = fs.readFileSync(path.join(here, '..', 'bin', 'styleproof-report.mjs'), 'utf8');
  const compareCli = fs.readFileSync(path.join(here, '..', 'bin', 'compare.mjs'), 'utf8');
  assert.match(compareCli, /'require-state-identity'/);
  assert.match(reportCli, /requireStateIdentity/);
  assert.match(reportCli, /generateStyleMapReport\([\s\S]*?requireStateIdentity/);
});

// ─────────────────────────────────────────────────────────────────────────────
// mode input tests (#565)
// ─────────────────────────────────────────────────────────────────────────────

test('composite action exposes mode input with certify/review-gate/migration values', () => {
  assert.match(actionYml, /mode:\n\s+description:/);
  assert.match(actionYml, /default: 'certify'/);
  assert.match(actionYml, /certify.*review-gate.*migration/);
});

test('composite action passes --migration to diff step when mode=migration', () => {
  const diffStep = actionYml.match(/- id: diff[\s\S]*?(?=\n\s{4}#|\n\s{4}- id:)/);
  assert.ok(diffStep, 'action.yml should include the diff step');
  assert.match(diffStep[0], /STYLEPROOF_MODE: \$\{\{ inputs\.mode \}\}/);
  assert.match(diffStep[0], /migration\) migration_arguments\+=\(--migration\)/);
  assert.match(diffStep[0], /\$\{migration_arguments\[@\]\+"\$\{migration_arguments\[@\]\}"\}/);
});

test('composite action passes --migration to report step when mode=migration', () => {
  const reportStep = actionYml.match(/- id: report[\s\S]*?(?=\n\s{4}- id: verdict)/);
  assert.ok(reportStep, 'action.yml should include the report step');
  assert.match(reportStep[0], /STYLEPROOF_MODE: \$\{\{ inputs\.mode \}\}/);
  assert.match(reportStep[0], /migration\) migration_arguments\+=\(--migration\)/);
  assert.match(reportStep[0], /\$\{migration_arguments\[@\]\+"\$\{migration_arguments\[@\]\}"\}/);
});

test('composite action validates mode input values in diff step', () => {
  const diffStep = actionYml.match(/- id: diff[\s\S]*?(?=\n\s{4}#|\n\s{4}- id:)/);
  assert.ok(diffStep);
  assert.match(diffStep[0], /certify\|review-gate\|advisory\)/);
  assert.match(diffStep[0], /mode must be certify, review-gate, migration, or advisory/);
  assert.match(diffStep[0], /exit 2/);
});

test('composite action validates mode input values in report step', () => {
  const reportStep = actionYml.match(/- id: report[\s\S]*?(?=\n\s{4}- id: verdict)/);
  assert.ok(reportStep);
  assert.match(reportStep[0], /certify\|review-gate\|advisory\)/);
  assert.match(reportStep[0], /mode must be certify, review-gate, migration, or advisory/);
  assert.match(reportStep[0], /exit 2/);
});

test('composite action runs gate step for review-gate and migration modes', () => {
  const gateStep = actionYml.match(/- id: gate[\s\S]*?(?=\n\s{4}#|\n\s{4}- id:)/);
  assert.ok(gateStep, 'action.yml should include the gate step');
  assert.match(gateStep[0], /inputs\.require-approval == 'true'/);
  assert.match(gateStep[0], /inputs\.mode == 'review-gate'/);
  assert.match(gateStep[0], /inputs\.mode == 'migration'/);
});

test('composite action runs status step for review-gate and migration modes', () => {
  const statusStep = actionYml.match(/- name: Set review status[\s\S]*?(?=\n\s{4}#|\n\s{4}- name:)/);
  assert.ok(statusStep, 'action.yml should include the status step');
  assert.match(statusStep[0], /inputs\.require-approval == 'true'/);
  assert.match(statusStep[0], /inputs\.mode == 'review-gate'/);
  assert.match(statusStep[0], /inputs\.mode == 'migration'/);
});

test('composite action skips fail-on-diff step when mode is not certify', () => {
  const failOnDiffStep = actionYml.match(/- name: Fail on diff[\s\S]*?(?=\n\s{4}#|\n\s{4}- name:)/);
  assert.ok(failOnDiffStep, 'action.yml should include the fail-on-diff step');
  assert.match(failOnDiffStep[0], /inputs\.mode == 'certify'/);
});

test('composite action comment step handles migration mode with approval box', () => {
  const commentStep = actionYml.match(/- name: Upsert PR comment[\s\S]*?(?=\n\s{4}#|\n\s{4}- name:)/);
  assert.ok(commentStep, 'action.yml should include the comment step');
  assert.match(commentStep[0], /const migrationMode = mode === 'migration'/);
  assert.match(
    commentStep[0],
    /const useReviewGate = !advisoryMode && \(requireApproval \|\| mode === 'review-gate' \|\| migrationMode\)/,
  );
  assert.match(commentStep[0], /Migration mode:/);
  assert.match(commentStep[0], /Changed styles.*New surfaces.*New\/removed elements/);
});

test('composite action migration mode does not pass --migration without explicit mode input', () => {
  const diffStep = actionYml.match(/- id: diff[\s\S]*?(?=\n\s{4}#|\n\s{4}- id:)/);
  assert.ok(diffStep);
  assert.match(diffStep[0], /certify\|review-gate\|advisory\) ;;/);
});

// ─────────────────────────────────────────────────────────────────────────────
// advisory mode tests (#580)
// ─────────────────────────────────────────────────────────────────────────────

test('composite action exposes mode input with advisory value (#580)', () => {
  assert.match(actionYml, /mode:\n\s+description:/);
  // Advisory mode should be listed in the description alongside certify/review-gate/migration
  assert.match(actionYml, /'advisory'/);
  assert.match(actionYml, /certify.*review-gate.*migration.*advisory|advisory.*certify.*review-gate.*migration/);
});

test('composite action validates advisory as valid mode value in diff step (#580)', () => {
  const diffStep = actionYml.match(/- id: diff[\s\S]*?(?=\n\s{4}#|\n\s{4}- id:)/);
  assert.ok(diffStep, 'action.yml should include the diff step');
  // The case statement should accept advisory alongside certify/review-gate
  assert.match(diffStep[0], /certify\|review-gate\|advisory\)/);
});

test('composite action validates advisory as valid mode value in report step (#580)', () => {
  const reportStep = actionYml.match(/- id: report[\s\S]*?(?=\n\s{4}- id: verdict)/);
  assert.ok(reportStep, 'action.yml should include the report step');
  // The case statement should accept advisory alongside certify/review-gate
  assert.match(reportStep[0], /certify\|review-gate\|advisory\)/);
});

test('composite action config step outputs blocking=advisory when config has blocking: advisory (#580)', () => {
  const configStep = actionYml.match(/- id: config[\s\S]*?(?=\n\s{4}- id: diff)/);
  assert.ok(configStep, 'action.yml should include the config step');
  // Should output 'advisory' when config.blocking === 'advisory'
  assert.match(configStep[0], /cfg\.blocking === 'advisory'/);
  assert.match(configStep[0], /setOutput\('blocking'.*'advisory'/);
});

test('composite action advisory mode skips failure on style changes (#580)', () => {
  const failOnDiffStep = actionYml.match(/- name: Fail on diff[\s\S]*?(?=\n\s{4}#|\n\s{4}- name:)/);
  assert.ok(failOnDiffStep);
  // Advisory mode should not trigger fail-on-diff
  assert.match(failOnDiffStep[0], /inputs\.mode != 'advisory'|inputs\.mode == 'certify'/);
});

test('composite action advisory mode sets status to success always (#580)', () => {
  const statusStep = actionYml.match(/- name: Set review status[\s\S]*?(?=\n\s{4}#|\n\s{4}- name:)/);
  assert.ok(statusStep, 'action.yml should include the status step');
  // Advisory mode should always set green status
  assert.match(statusStep[0], /mode === 'advisory'.*success|advisory.*green/i);
});

test('composite action advisory mode comment shows advisory guidance (#580)', () => {
  const commentStep = actionYml.match(/- name: Upsert PR comment[\s\S]*?(?=\n\s{4}#|\n\s{4}- name:)/);
  assert.ok(commentStep, 'action.yml should include the comment step');
  // Advisory mode should have specific guidance text
  assert.match(commentStep[0], /const advisoryMode = mode === 'advisory'/);
  assert.match(commentStep[0], /advisory.*check remains green|advisory-only/i);
});

test('an artifact budget failure reports publication failure even when upload is skipped', async () => {
  const outputs = await runActionProgram('trust', {
    'inputs.report-storage': 'artifact',
    'steps.publish.outcome': 'skipped',
    'steps.report-artifact.outcome': 'skipped',
    'steps.report-size.outcome': 'failure',
    'steps.verdict.outputs.state': 'STYLE_REVIEW_REQUIRED',
    'steps.comment.outcome': 'skipped',
    'steps.status.outcome': 'skipped',
  });
  assert.equal(outputs.state, 'REPORT_PUBLICATION_FAILED');
});

for (const [label, overrides, upload] of [
  ['clean', {}, 'false'],
  [
    'uppercase failing boolean',
    { 'inputs.fail-on-diff': 'TRUE', 'steps.verdict.outputs.state': 'STYLE_REVIEW_REQUIRED' },
    'true',
  ],
  [
    'mixed-case certify mode',
    { 'inputs.mode': 'CeRtIfY', 'steps.verdict.outputs.state': 'STYLE_REVIEW_REQUIRED' },
    'true',
  ],
  ['advisory content', { 'inputs.include-content': 'true', 'steps.report.outputs.content-changes': '2' }, 'false'],
  ['certify style failure', { 'steps.verdict.outputs.state': 'STYLE_REVIEW_REQUIRED' }, 'true'],
  [
    'advisory style change',
    { 'inputs.mode': 'advisory', 'steps.verdict.outputs.state': 'STYLE_REVIEW_REQUIRED' },
    'false',
  ],
  [
    'non-failing certify style change',
    { 'inputs.fail-on-diff': 'false', 'steps.verdict.outputs.state': 'STYLE_REVIEW_REQUIRED' },
    'false',
  ],
  ['evidence failure', { 'inputs.mode': 'advisory', 'steps.verdict.outputs.state': 'CERTIFICATION_FAILED' }, 'true'],
  ['missing verdict', { 'steps.verdict.outputs.state': '' }, 'true'],
  ['untrusted clean capture', { 'steps.context.outputs.untrusted-capture': 'true' }, 'true'],
]) {
  test(`failure-only publication: ${label}`, async () => {
    assert.equal(
      (
        await runActionProgram('delivery', {
          ...deliveryValues,
          'inputs.report-upload': 'on-failure',
          ...overrides,
        })
      ).upload,
      upload,
    );
  });
}
for (const overrides of [
  { 'inputs.mode': 'review-gate' },
  { 'inputs.mode': 'migration' },
  { 'inputs.require-approval': 'true' },
  { 'inputs.require-approval': 'TRUE', 'inputs.fail-on-diff': 'false' },
  { 'inputs.mode': 'REVIEW-GATE' },
  { 'inputs.mode': 'MIGRATION' },
]) {
  test(`failure-only publication preserves required review evidence: ${JSON.stringify(overrides)}`, async () => {
    await assert.rejects(
      runActionProgram('delivery', {
        ...deliveryValues,
        'inputs.report-upload': 'on-failure',
        ...overrides,
      }),
      /evidence needed for approval/,
    );
  });
}
test('report upload explicitly compresses only the single bounded report bundle', () => {
  const step = actionYml.match(/- id: report-artifact[\s\S]*?(?=\n {4}-)/)[0];
  assert.match(step, /compression-level: 9/);
  assert.match(
    step,
    /path: \|\n {10}styleproof-report\/report.html\n {10}styleproof-report\/report.md\n {10}styleproof-report\/report.json\n/,
  );
});
