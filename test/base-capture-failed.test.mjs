// #1615: when the base cannot be built or captured, styleproof-ci leaves a bare baseline and
// sets base-capture-failed. The run must say the base could not be captured — in the log, the
// report, the job summary and the comment — and never list every head page or story as new.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test, { after } from 'node:test';
import { COVERAGE_LEDGER } from '../dist/coverage.js';
import { runActionComment } from './action-comment-harness.mjs';
import { makeMap, mkTmp, rmTmp, solidPng, writeCapture } from './helpers.mjs';

const checkout = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const action = fs.readFileSync(path.join(checkout, 'action.yml'), 'utf8');
const evidence = mkTmp('styleproof-base-capture-failed-');
after(() => rmTmp(evidence));
const BASE = 'b'.repeat(40);
const HEAD = 'c'.repeat(40);
const STORIES = ['button--primary', 'button--small'];

/** A bare baseline (what styleproof-ci leaves when the base capture failed) and a captured head. */
function fixture(name) {
  const root = fs.mkdtempSync(path.join(evidence, `${name}-`));
  const before = path.join(root, 'before');
  const head = path.join(root, 'after');
  fs.mkdirSync(before);
  for (const story of STORIES) {
    const map = makeMap({ elements: { 'body > button': { tag: 'button', style: { color: 'black' } } } });
    writeCapture(head, `${story}@1280`, map, solidPng(2, 2));
  }
  fs.writeFileSync(
    path.join(head, 'styleproof-manifest.json'),
    JSON.stringify({
      version: 1,
      packageVersion: 'synthetic-test',
      sha: HEAD,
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
    path.join(head, COVERAGE_LEDGER),
    JSON.stringify({ version: 1, expected: STORIES, exclude: {}, determinism: 'self-checked' }),
  );
  return { root, before, head };
}

/** The literal body of one Action step, by its `- id:` or `- name:` line. */
function stepBody(header) {
  const start = action.indexOf(`\n    - ${header}\n`);
  assert.notEqual(start, -1, `action.yml step: ${header}`);
  const end = action.indexOf('\n    - ', start + 1);
  return action.slice(start, end === -1 ? undefined : end);
}

function runShellStep(header, captures, baseCaptureFailed) {
  const run = stepBody(header).split('      run: |\n')[1];
  const file = path.join(captures.root, `${header.replace(/\W+/g, '-')}.sh`);
  fs.writeFileSync(
    file,
    run
      .split('\n')
      .map((line) => line.replace(/^ {8}/, ''))
      .join('\n'),
  );
  return spawnSync('bash', ['-e', '-o', 'pipefail', file], {
    cwd: captures.root,
    encoding: 'utf8',
    timeout: 60_000,
    env: {
      ...process.env,
      GITHUB_ACTION_PATH: checkout,
      GITHUB_OUTPUT: path.join(captures.root, 'github-output'),
      STYLEPROOF_BASE_CAPTURE_FAILED: String(baseCaptureFailed),
      STYLEPROOF_EXPECTED_BASE_SHA: BASE,
      STYLEPROOF_EXPECTED_HEAD_SHA: HEAD,
      STYLEPROOF_BASELINE_DIR: captures.before,
      STYLEPROOF_FRESH_DIR: captures.head,
      STYLEPROOF_REQUIRE_STATE_IDENTITY: 'false',
      STYLEPROOF_MODE: 'advisory',
      STYLEPROOF_INCLUDE_CONTENT: 'false',
      REPORT_STORAGE: 'artifact',
      REPORT_MAX_BYTES: '2000000',
    },
  });
}

test('a failed base: the log, report and job summary say the base could not be captured, not that every story is new', () => {
  const captures = fixture('failed');
  const diff = runShellStep('id: diff', captures, true);
  assert.equal(diff.status, 0, diff.stderr);
  assert.match(diff.stdout, /^StyleProof: the base could not be captured, so nothing was compared\.$/m);
  assert.doesNotMatch(diff.stdout, /new surface/);
  assert.match(
    fs.readFileSync(path.join(captures.root, 'styleproof-diff.txt'), 'utf8'),
    /new surface/,
    'kept in the file',
  );

  const report = runShellStep('id: report', captures, true);
  assert.equal(report.status, 0, report.stderr);
  assert.doesNotMatch(report.stdout, /new surface/);
  const reportDir = path.join(captures.root, 'styleproof-report');
  assert.match(
    fs.readFileSync(path.join(reportDir, 'report.md'), 'utf8'),
    /new surface/,
    'what styleproof-report wrote',
  );
  assert.ok(fs.existsSync(path.join(reportDir, 'crops')), 'with its crops');

  const say = stepBody('name: Say the base could not be captured');
  assert.match(say, /if: inputs\.base-capture-failed == 'true'/);
  const rewrite = runShellStep('name: Say the base could not be captured', captures, true);
  assert.equal(rewrite.status, 0, rewrite.stderr);
  const markdown = fs.readFileSync(path.join(reportDir, 'report.md'), 'utf8');
  assert.match(markdown, /StyleProof could not capture the base commit `bbbbbbb`, so nothing was compared\./);
  assert.match(markdown, /above the line `styleproof-ci: base capture failed`/);
  assert.doesNotMatch(markdown, /new surface|button--primary|button--small/);
  assert.equal(fs.existsSync(path.join(reportDir, 'crops')), false, 'no head-only crops are published');
  assert.ok(fs.existsSync(path.join(reportDir, 'report.json')), 'the machine receipt stays');
  // The job summary is report.md, published after this step.
  assert.ok(
    action.indexOf('- name: Say the base could not be captured') <
      action.indexOf('- name: Publish the report to the job summary'),
  );
});

test('a base that was captured: the diff and report steps print what they always did', () => {
  const captures = fixture('captured');
  const diff = runShellStep('id: diff', captures, false);
  assert.equal(diff.status, 0, diff.stderr);
  assert.equal(diff.stdout, fs.readFileSync(path.join(captures.root, 'styleproof-diff.txt'), 'utf8'));
  assert.match(diff.stdout, /new surface/, 'an empty base with no failure is a real first capture');
  const report = runShellStep('id: report', captures, false);
  assert.equal(report.status, 0, report.stderr);
  assert.match(report.stdout, /new surface/);
});

for (const mode of ['advisory', 'review-gate', 'certify', 'migration']) {
  test(`${mode}: the comment for a failed base says so and lists no new surfaces`, async () => {
    const reportDir = fs.mkdtempSync(path.join(evidence, `comment-${mode}-`));
    // What the report step leaves before the rewrite: a head-only report of new surfaces.
    fs.writeFileSync(
      path.join(reportDir, 'report.md'),
      [
        '## 🗺️ StyleProof report',
        '',
        '**2 changes to review**',
        '',
        ...STORIES.map((s) => `### \`${s}\` · new surface 🆕\n`),
      ].join('\n'),
    );
    fs.writeFileSync(path.join(reportDir, 'report.json'), '{}');
    const body = await runActionComment({
      reportDir,
      mode,
      trustState: 'DEGRADED_BASELINE',
      baseCaptureFailed: true,
      storage: 'artifact',
      changed: true,
    });
    assert.match(body, /StyleProof could not capture the base commit, so nothing was compared\./);
    assert.match(body, /_Next: fix what that log shows\./);
    assert.doesNotMatch(body, /new surface|button--primary|changes to review/);
    assert.doesNotMatch(body, /- \[[ x]\] \*\*Approve all changes\*\*/);
    const approvalWords = /Reviewer approval cannot clear this failure\./;
    if (mode === 'review-gate' || mode === 'migration') assert.match(body, approvalWords);
    else assert.doesNotMatch(body, approvalWords);
  });
}
