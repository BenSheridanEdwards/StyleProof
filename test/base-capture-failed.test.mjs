// #1615: when the base cannot be built or captured, styleproof-ci leaves a bare baseline and
// sets base-capture-failed. The run must say the base could not be captured — in the log, the
// report, the job summary, the comment and the status — and never list every head page or story
// as new. What the head's own captures prove without a base (a failed data request) stays shown.
// These tests run the Action's own steps in order, so the trust state is the real verdict's.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import test, { after } from 'node:test';
import { load as loadYaml } from 'js-yaml';
import { COVERAGE_LEDGER } from '../dist/coverage.js';
import { formatDegradedBaselineStatusDescription } from '../dist/map-store.js';
import { classifyStyleProofVerdict } from '../dist/verdict.js';
import { reviewRun } from './review-gate-test-harness.mjs';
import { makeMap, mkTmp, rmTmp, solidPng, writeCapture } from './helpers.mjs';

const checkout = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const actionText = fs.readFileSync(path.join(checkout, 'action.yml'), 'utf8');
const action = loadYaml(actionText);
const nativeRequire = createRequire(import.meta.url);
const evidence = mkTmp('styleproof-base-capture-failed-');
after(() => rmTmp(evidence));
const BASE = 'b'.repeat(40);
const HEAD = 'c'.repeat(40);
const STORIES = ['button--primary', 'button--small'];
const ENDPOINT_LINE = /button--primary · \/api\/prices \(HTTP 503\), unacknowledged/;
const MODES = ['advisory', 'review-gate', 'certify', 'migration'];

/** A bare baseline (what styleproof-ci leaves when the base capture failed) and a captured head,
 *  optionally with one story whose data request failed under the default data gate. */
function fixture(name, { residue = false } = {}) {
  const root = fs.mkdtempSync(path.join(evidence, `${name}-`));
  const before = path.join(root, 'before');
  const head = path.join(root, 'after');
  fs.mkdirSync(before);
  for (const story of STORIES) {
    const map = makeMap({ elements: { 'body > button': { tag: 'button', style: { color: 'black' } } } });
    if (residue && story === 'button--primary') {
      // `residue: n` gives n failed endpoints; `true` gives the one /api/prices request.
      map.dataResidue =
        residue === true
          ? [
              {
                key: 'button--primary·/api/prices',
                surface: 'button--primary',
                endpoint: '/api/prices',
                reason: 'HTTP 503',
              },
            ]
          : Array.from({ length: residue }, (_, index) => ({
              key: `button--primary·/api/item-${index + 1}`,
              surface: 'button--primary',
              endpoint: `/api/item-${index + 1}`,
              reason: 'HTTP 503',
            }));
    }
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
    JSON.stringify({ version: 1, expected: STORIES, exclude: {}, determinism: 'self-checked', dataResidue: 'gate' }),
  );
  return { root, before, head };
}

/** The Action inputs and earlier step outputs a run of `mode` has. */
function runValues(captures, { mode, untrusted, baseCaptureFailed }) {
  return {
    'inputs.mode': mode,
    'inputs.fail-on-diff': 'true',
    'inputs.require-approval': 'false',
    'inputs.base-capture-failed': String(baseCaptureFailed),
    'inputs.baseline-dir': captures.before,
    'inputs.fresh-dir': captures.head,
    'inputs.require-state-identity': 'false',
    'inputs.include-content': 'false',
    'inputs.report-storage': 'artifact',
    'inputs.report-max-bytes': '2000000',
    'steps.context.outputs.base-sha': BASE,
    'steps.context.outputs.head-sha': HEAD,
    'steps.context.outputs.untrusted-capture': String(untrusted),
    'steps.config.outputs.gate-inventory-removals': 'true',
  };
}

/** A step's `${{ … }}` expression evaluated against `values`, as GitHub would. */
function expression(source, values) {
  return String(source).replace(/\$\{\{ (.+?) \}\}/g, (_, body) =>
    String(
      Function(
        `return (${body.replace(/\b(?:inputs|steps|github)\.[\w.-]+/g, (key) => JSON.stringify(values[key] ?? ''))})`,
      )(),
    ),
  );
}

function findStep(header) {
  const [key, value] = header.split(': ');
  const step = action.runs.steps.find((entry) => entry[key] === value);
  assert.ok(step, `action.yml step: ${header}`);
  return step;
}

function stepEnvironment(step, captures, values) {
  const environment = { GITHUB_ACTION_PATH: checkout, GITHUB_OUTPUT: path.join(captures.root, 'github-output') };
  for (const [name, source] of Object.entries(step.env ?? {})) environment[name] = expression(source, values);
  return environment;
}

/** Run one shell step of action.yml in the fixture's directory. */
function runShellStep(header, captures, values) {
  const step = findStep(header);
  const file = path.join(captures.root, `${header.replace(/\W+/g, '-')}.sh`);
  fs.writeFileSync(file, expression(step.run, values));
  fs.writeFileSync(path.join(captures.root, 'github-output'), '');
  const result = spawnSync('bash', ['-e', '-o', 'pipefail', file], {
    cwd: captures.root,
    encoding: 'utf8',
    timeout: 60_000,
    env: { ...process.env, ...stepEnvironment(step, captures, values) },
  });
  for (const line of fs.readFileSync(path.join(captures.root, 'github-output'), 'utf8').split('\n')) {
    const at = line.indexOf('=');
    if (at > 0) values[`steps.${step.id}.outputs.${line.slice(0, at)}`] = line.slice(at + 1);
  }
  return result;
}

/** Run the verdict step's script against the fixture's files. */
async function runVerdictStep(captures, values) {
  const step = findStep('id: verdict');
  const outputs = {};
  const inRoot = (file) => (path.isAbsolute(file) ? file : path.join(captures.root, file));
  const files = {
    ...fs,
    existsSync: (file) => fs.existsSync(inRoot(file)),
    readFileSync: (file, ...rest) => fs.readFileSync(inRoot(file), ...rest),
    writeFileSync: (file, ...rest) => fs.writeFileSync(inRoot(file), ...rest),
  };
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  await new AsyncFunction('require', 'core', 'process', expression(step.with.script, values))(
    (name) => (name === 'fs' ? files : nativeRequire(name)),
    { setOutput: (key, value) => (outputs[key] = value), info() {}, warning() {} },
    { env: stepEnvironment(step, captures, values) },
  );
  for (const [key, value] of Object.entries(outputs)) values[`steps.verdict.outputs.${key}`] = value;
  return outputs;
}

/** The Action's steps from diff to status, in order, on one fixture. */
async function pipeline(name, { mode, untrusted = false, residue = false, baseCaptureFailed = true }) {
  const captures = fixture(name, { residue });
  const values = runValues(captures, { mode, untrusted, baseCaptureFailed });
  const diff = runShellStep('id: diff', captures, values);
  assert.equal(diff.status, 0, diff.stderr);
  const report = runShellStep('id: report', captures, values);
  assert.equal(report.status, 0, report.stderr);
  const reportDir = path.join(captures.root, 'styleproof-report');
  const headReport = fs.readFileSync(path.join(reportDir, 'report.md'), 'utf8');
  const rewrite = findStep('name: Say the base could not be captured');
  if (expression(`\${{ ${rewrite.if} }}`, values) === 'true') {
    const result = runShellStep('name: Say the base could not be captured', captures, values);
    assert.equal(result.status, 0, result.stderr);
  }
  const verdict = await runVerdictStep(captures, values);
  const size = runShellStep('name: Bound the artifact report size', captures, values);
  assert.equal(size.status, 0, size.stderr);
  const markdown = fs.readFileSync(path.join(reportDir, 'report.md'), 'utf8');
  const html = fs.readFileSync(path.join(reportDir, 'report.html'), 'utf8');
  const review = reviewRun({
    mode,
    existingComment: false,
    untrustedCapture: untrusted,
    changed: values['steps.diff.outputs.changed'] === 'true',
    reportMarkdown: markdown,
    reportJson: JSON.parse(fs.readFileSync(path.join(reportDir, 'report.json'), 'utf8')),
  });
  review.withdraw();
  for (const key of ['steps.verdict.outputs.state', 'steps.verdict.outputs.diff-digest', 'inputs.base-capture-failed'])
    review.values[key] = values[key];
  await review.runStep('comment');
  const statusRuns = review.stepEnabled('status');
  if (statusRuns) await review.runStep('status');
  return {
    state: verdict.state,
    log: diff.stdout + report.stdout,
    headReport,
    markdown,
    html,
    comment: review.comments.at(-1)?.body ?? '',
    status: statusRuns ? review.statusWrites.at(-1) : undefined,
  };
}

const NOTICE = /StyleProof could not capture the base commit `bbbbbbb`, so nothing was compared\./;
const FOOTER = /_Next: fix what that log shows\./;

for (const mode of MODES) {
  for (const untrusted of [false, true]) {
    const who = untrusted ? 'fork' : 'same repository';
    test(`${mode}, ${who}: a failed base with a failed data request on the head is red, says so, and names the endpoint`, async () => {
      const run = await pipeline(`residue-${mode}-${untrusted}`, { mode, untrusted, residue: true });
      assert.equal(run.state, 'DEGRADED_BASELINE', 'the failed base decides the state');

      assert.match(run.log, /^StyleProof: the base could not be captured, so nothing was compared\.$/m);
      assert.match(run.log, ENDPOINT_LINE, 'the log names the failed endpoint, as main does');
      assert.match(run.log, /→ 1 unacknowledged failing endpoint\(s\): fixture each/, 'with its fix');
      assert.doesNotMatch(run.log, /new surface/);

      assert.match(run.headReport, /new surface/, 'what the report step wrote before the rewrite');
      for (const text of [run.markdown, run.html]) {
        assert.match(text, /could not capture the base commit/);
        assert.match(text, /button--primary called (?:`|<code>)\/api\/prices/);
        assert.match(text, /HTTP 503/);
        assert.doesNotMatch(text, /new surface|button--small/);
      }

      assert.match(run.comment, NOTICE);
      assert.match(run.comment, /button--primary called `\/api\/prices` \(HTTP 503\)/);
      assert.match(run.comment, FOOTER);
      assert.doesNotMatch(run.comment, /Captured data fallbacks are unacknowledged|new surface|changes to review/);
      assert.doesNotMatch(run.comment, /- \[[ x]\] \*\*Approve all changes\*\*/);
      const approvalWords = /Reviewer approval cannot clear this failure\./;
      if (mode === 'review-gate' || mode === 'migration') assert.match(run.comment, approvalWords);
      else assert.doesNotMatch(run.comment, approvalWords);

      if (mode === 'certify') {
        assert.equal(
          run.status,
          undefined,
          'certify on a pull_request job sets no status; the failed job is the check',
        );
      } else {
        assert.equal(run.status.state, 'failure');
        assert.equal(run.status.description, formatDegradedBaselineStatusDescription(true));
      }
    });
  }
}

test("a failed base with 1,200 failed data requests: the comment names ten and stays far under GitHub's limit", async () => {
  const run = await pipeline('many-requests', { mode: 'advisory', residue: 1200 });
  assert.equal(run.state, 'DEGRADED_BASELINE');
  assert.equal(run.markdown.split(' called `/api/item-').length - 1, 1200, 'the report keeps every request');
  assert.equal(run.comment.split(' called `/api/item-').length - 1, 10, 'the comment names the first ten');
  assert.match(
    run.comment,
    /called `\/api\/item-\d+` \(HTTP 503\), and 1190 more \(all named in the report artifact\)\. Fixture the API/,
  );
  assert.ok(run.comment.length < 6000, `comment is ${run.comment.length} characters; GitHub's limit is 65536`);
});

test('a failed base with no failed data request: nothing from the head-only comparison is shown', async () => {
  const run = await pipeline('plain', { mode: 'advisory' });
  assert.equal(run.state, 'DEGRADED_BASELINE');
  assert.equal(run.log, 'StyleProof: the base could not be captured, so nothing was compared.\n');
  assert.match(run.markdown, /StyleProof could not capture the base commit `bbbbbbb`, so nothing was compared\./);
  assert.match(run.markdown, /The log of this job's capture step says why it failed/);
  assert.doesNotMatch(run.markdown, /Failed data request|new surface|button--primary/);
  assert.equal(run.status.state, 'failure');
});

test('a base that was captured: the steps print and report what they always did', async () => {
  const run = await pipeline('captured', { mode: 'advisory', residue: true, baseCaptureFailed: false });
  assert.equal(run.state, 'DATA_RESIDUE_UNACKNOWLEDGED');
  assert.match(run.log, /button--primary@1280: new surface/, 'an empty base with no failure is a real first capture');
  assert.match(run.log, ENDPOINT_LINE);
  assert.equal(run.markdown.split('<!-- styleproof-receipt')[0], run.headReport, 'the report is not rewritten');
  assert.match(run.comment, /Captured data fallbacks are unacknowledged/);
});

test('verdict: a failed base ranks above data residue and a stale inventory acknowledgement', () => {
  const receipt = {
    dataResidue: { blocking: 1, unacknowledged: ['button--primary·/api/prices'] },
    inventory: { removed: [], unacknowledged: [], staleAcknowledgements: ['nav:pricing'] },
  };
  const options = { gateInventoryRemovals: true, changed: true, certifyGate: false };
  assert.equal(
    classifyStyleProofVerdict(receipt, { ...options, baseCaptureFailed: false }).state,
    'DATA_RESIDUE_UNACKNOWLEDGED',
  );
  assert.equal(
    classifyStyleProofVerdict({ inventory: receipt.inventory }, { ...options, baseCaptureFailed: false }).state,
    'INVENTORY_REMOVAL_UNACKNOWLEDGED',
  );
  // With no base nothing was removed and no acknowledgement can be judged: the failed base decides.
  assert.equal(classifyStyleProofVerdict(receipt, { ...options, baseCaptureFailed: true }).state, 'DEGRADED_BASELINE');
  assert.equal(
    classifyStyleProofVerdict({ inventory: receipt.inventory }, { ...options, baseCaptureFailed: true }).state,
    'DEGRADED_BASELINE',
  );
});

test('the failed-base text names where the capture ran in each layout', async () => {
  const { captureLogPlaceFor, formatBaseCaptureFailedReport, formatDegradedBaselineFailEcho } =
    await import('../dist/map-store.js');
  // One job (no policy-dir), the two-job layout (its report job reads policy-dir), the split layout.
  assert.equal(captureLogPlaceFor({ eventName: 'pull_request', policyDir: '' }), 'step');
  assert.equal(
    captureLogPlaceFor({ eventName: 'pull_request', policyDir: '/runner/temp/styleproof-maps/policy' }),
    'job',
  );
  assert.equal(captureLogPlaceFor({ eventName: 'workflow_run', policyDir: '' }), 'run');
  const where = {
    step: "The log of this job's capture step says why",
    job: "The log of this run's capture job says why",
    run: "The log of the capture workflow's run that started this report says why",
  };
  for (const [place, words] of Object.entries(where)) {
    assert.ok(formatBaseCaptureFailedReport({ place }).includes(words), place);
    assert.ok(formatDegradedBaselineFailEcho(true, place).includes(words), place);
  }
  const rewrite = findStep('name: Say the base could not be captured');
  const block = findStep('name: Block on degraded baseline');
  for (const step of [rewrite, block]) {
    assert.equal(step.env.STYLEPROOF_POLICY_DIR, '${{ inputs.policy-dir }}');
    assert.match(
      step.run,
      /captureLogPlaceFor\(\{ eventName: process\.env\.GITHUB_EVENT_NAME, policyDir: process\.env\.STYLEPROOF_POLICY_DIR \}\)/,
    );
  }
});

test('formatBaseCaptureFailedComment: caps a recorded (warn) list and one over-long request, drops the receipt', async () => {
  const { formatBaseCaptureFailedComment, formatBaseCaptureFailedReport } = await import('../dist/map-store.js');
  const requests = (count, endpoint = (index) => `/api/r${index}`) =>
    Array.from({ length: count }, (_, index) => `page called \`${endpoint(index)}\` (HTTP 500)`).join('; ');
  const meaning = 'this page called an API that failed, so the screenshot is the fallback UI, not the real data.';
  const warn = `- **Failed data request**: ⚠ ${meaning} ${requests(25)} (recorded, not gating: dataResidue warn opt-out)`;
  const report = formatBaseCaptureFailedReport({ headReport: warn });
  const comment = formatBaseCaptureFailedComment(
    `${report}\n<!-- styleproof-receipt head-sha:${'c'.repeat(40)} run-id:1 run-attempt:1 -->\n`,
  );
  assert.doesNotMatch(comment, /styleproof-receipt/);
  assert.match(
    comment,
    /`\/api\/r9` \(HTTP 500\), and 15 more \(all named in the report artifact\) \(recorded, not gating: /,
  );
  const long = `- **Failed data request**: ✗ ${meaning} ${requests(2, () => `/api/${'x'.repeat(9000)}`)}. Fixture the API, or declare why the fallback is the intended capture.`;
  const capped = formatBaseCaptureFailedComment(formatBaseCaptureFailedReport({ headReport: long }));
  assert.ok(capped.length < 6000, `${capped.length}`);
  assert.match(capped, /x…, and 1 more \(all named in the report artifact\)\. Fixture the API/);
});
