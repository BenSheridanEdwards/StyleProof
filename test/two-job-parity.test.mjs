// Outcome parity (#1592): for the same pull request, the two-job layout, whose report job never
// checks out the repository, gives the same verdict, step outcomes, status, comment and report
// text as the one-job layout, which reads the project's settings from the head checkout. Each run
// uses the literal steps styleproof-init generates: the capture job's settings step and sidecar
// read, then every step of action.yml with the generated inputs. The settings cases are the ones
// a checkout-less report job would lose: an acknowledgement file added in the same pull request,
// a non-default `blocking`, and `gateInventoryRemovals: false`.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { COVERAGE_LEDGER } from '../dist/coverage.js';
import { READ_ONLY_RUN_NOTICE } from '../dist/action-context.js';
import { POLICY_UNREAD_LINE } from '../dist/policy-snapshot.js';
import { markedCompatibilityKey } from '../dist/map-store/manifest.js';
import { fakeGitHub, resolveExpressions, runAction, runnerTempDir } from './composite-action-runner.mjs';
import { fixtureCommitSha, mkTmp, rmTmp } from './helpers.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const INIT = path.join(root, 'bin', 'styleproof-init.mjs');
const REPOSITORY = 'BenSheridanEdwards/StyleProof';
const BASE = fixtureCommitSha('base-sha');
const HEAD = fixtureCommitSha('head-sha');
const PR = 7;

const KEY = '0000000000000000';
/** `specChanged`: true marks the base and writes the sidecar; 'base' or 'head' marks that side only. */
const markedSide = (specChanged) => (specChanged === true ? 'base' : specChanged || null);

const nav = (keys) => keys.map((key) => ({ key: `nav-button:${key}`, kind: 'nav-button', label: key }));
const map = (color, items, metadata) =>
  JSON.stringify({
    defaults: {},
    elements: { 'body > a': { tag: 'a', cls: 'btn', style: { color } } },
    states: {},
    inventory: nav(items),
    ...(metadata ? { metadata } : {}),
  });

/**
 * Base and head maps as the capture job leaves them; by default the head drops the pricing link and
 * may restyle. `newPages` are pages only the head has: with no base recording to replay they ran live
 * and passed their own repeat capture (#1603), so the head was replayed for every other page.
 */
function writeMaps(
  mapsRoot,
  { headColor, headItems = ['home'], newPages = [], baseCaptureFailed = false, residue = false, specChanged = false },
) {
  const expected = ['index', ...newPages];
  for (const [side, sha, color, items, pages] of [
    ['base', BASE, 'red', ['home', 'pricing'], []],
    ['head', HEAD, headColor, headItems, newPages],
  ]) {
    const dir = path.join(mapsRoot, side);
    fs.mkdirSync(dir, { recursive: true });
    // A base that could not be captured: styleproof-ci leaves its folder bare (#1615).
    if (side === 'base' && baseCaptureFailed) continue;
    const index = JSON.parse(map(color, items));
    if (side === 'head' && residue)
      index.dataResidue = [{ key: 'index·/api/prices', surface: 'index', endpoint: '/api/prices', reason: 'HTTP 503' }];
    fs.writeFileSync(path.join(dir, 'index@1280.json'), JSON.stringify(index));
    for (const page of pages)
      fs.writeFileSync(path.join(dir, `${page}@1280.json`), map(color, items, { inputs: 'live', selfChecked: true }));
    const determinism = side === 'head' && newPages.length ? 'replayed' : 'self-checked';
    fs.writeFileSync(
      path.join(dir, COVERAGE_LEDGER),
      JSON.stringify({ version: 1, expected, exclude: {}, determinism, ...(residue ? { dataResidue: 'gate' } : {}) }),
    );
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
        // #1624: the side captured with the other side's spec carries the marked key.
        compatibilityKey: markedSide(specChanged) === side ? markedCompatibilityKey(KEY) : KEY,
        createdAt: '2026-01-01T00:00:00.000Z',
      }),
    );
  }
  // A pull request that edits the capture spec: styleproof-ci ran the head's spec on both sides (#1624).
  const helper = { path: 'e2e/helper.ts', blob: 'b'.repeat(40), changed: true };
  const record =
    specChanged === true
      ? { specChanged: { spec: 'e2e/styleproof.spec.ts', base: BASE, head: HEAD, fileCount: 1, files: [helper] } }
      : {};
  fs.writeFileSync(path.join(mapsRoot, 'styleproof-ci-outputs.json'), JSON.stringify({ baseCaptureFailed, ...record }));
}

/** The pull request's head checkout: its settings files, and StyleProof installed. */
function writeCheckout(dir, files) {
  fs.mkdirSync(dir, { recursive: true });
  spawnSync('git', ['init', '-q'], { cwd: dir });
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  fs.mkdirSync(path.join(dir, 'node_modules'), { recursive: true });
  fs.symlinkSync(root, path.join(dir, 'node_modules', 'styleproof'), 'dir');
}

const generated = new Map();
/** The workflow styleproof-init writes for this layout and gate. */
function generatedWorkflow(workflow, gate) {
  const key = `${workflow} ${gate}`;
  if (!generated.has(key)) {
    const dir = mkTmp('styleproof-parity-init-');
    try {
      fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: { build: 'true', start: 'true' } }));
      const result = spawnSync(
        process.execPath,
        [INIT, '--workflow', workflow, '--storage', 'artifact', '--mode', gate],
        { cwd: dir, encoding: 'utf8' },
      );
      assert.equal(result.status, 0, result.stderr);
      generated.set(key, yaml.load(fs.readFileSync(path.join(dir, '.github/workflows/styleproof.yml'), 'utf8')));
    } finally {
      rmTmp(dir);
    }
  }
  return generated.get(key);
}

const actionInputs = (job, values) =>
  Object.fromEntries(
    Object.entries(job.steps.find((step) => step.uses === 'BenSheridanEdwards/StyleProof@v10').with).map(
      ([name, value]) => [name, resolveExpressions(String(value), values)],
    ),
  );

/** Run a generated bash step's literal script in `cwd`, returning its outputs and exit code. */
function runWorkflowStep(step, cwd, values, { mayFail = false } = {}) {
  const outputFile = path.join(values['runner.temp'], `workflow-output-${Math.random()}`);
  const result = spawnSync(
    'bash',
    ['--noprofile', '--norc', '-eo', 'pipefail', '-c', resolveExpressions(step.run, values)],
    {
      cwd,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: process.env.HOME, GITHUB_OUTPUT: outputFile },
    },
  );
  if (!mayFail) assert.equal(result.status, 0, `${step.name ?? step.id}: ${result.stdout}${result.stderr}`);
  const outputs = {};
  if (fs.existsSync(outputFile))
    for (const line of fs.readFileSync(outputFile, 'utf8').split('\n').filter(Boolean))
      outputs[line.slice(0, line.indexOf('='))] = line.slice(line.indexOf('=') + 1);
  return { outputs, stdout: result.stdout, stderr: result.stderr, status: result.status };
}

const pullRequestEvent = {
  eventName: 'pull_request',
  sha: HEAD,
  payload: {
    repository: { private: false, default_branch: 'main', full_name: REPOSITORY },
    pull_request: {
      number: PR,
      base: { sha: BASE, repo: { full_name: REPOSITORY } },
      head: { sha: HEAD, repo: { full_name: REPOSITORY } },
    },
  },
};

/** One layout's whole run for the pull request: what a reviewer, the status and the job show. */
async function runLayout(
  layout,
  scenario,
  gate,
  { mode, snapshot = true, headRepository = REPOSITORY, readOnly = false, actor } = {},
) {
  const work = mkTmp(`styleproof-parity-${layout}-`);
  const runnerTemp = runnerTempDir();
  try {
    const checkout = path.join(work, 'checkout');
    writeCheckout(checkout, scenario.files);
    const mapsRoot = path.join(runnerTemp, 'styleproof-maps');
    writeMaps(mapsRoot, scenario);
    const values = { 'runner.temp': runnerTemp };
    let workspace = checkout;
    let job;
    let captureError = null;
    if (layout === 'single') {
      job = generatedWorkflow('single', gate).jobs.styleproof;
      Object.assign(values, {
        'steps.maps.outputs.base-capture-failed': String(scenario.baseCaptureFailed === true),
        'steps.maps.outcome': 'success',
      });
    } else {
      const jobs = generatedWorkflow('two-job', gate).jobs;
      job = jobs.report;
      // Capture job: the generated settings step, in the checkout, after capture.
      const record = jobs.capture.steps.find((step) => /styleproof-policy\.mjs/.test(step.run ?? ''));
      // A failed step ends the capture job: the artifact is not uploaded, and report sees the failure.
      const recorded = snapshot ? runWorkflowStep(record, checkout, values, { mayFail: true }) : { status: 0 };
      captureError = recorded.status === 0 ? null : recorded.stderr;
      // Report job: an empty workspace, the artifact downloaded, the generated sidecar read.
      workspace = path.join(work, 'report-workspace');
      fs.mkdirSync(workspace);
      const meta = job.steps.find((step) => step.id === 'capture-meta');
      Object.assign(
        values,
        captureError === null
          ? {
              'needs.capture.result': 'success',
              'steps.download.outcome': 'success',
              'steps.capture-meta.outputs.base-capture-failed': runWorkflowStep(meta, workspace, values).outputs[
                'base-capture-failed'
              ],
            }
          : { 'needs.capture.result': 'failure', 'steps.download.outcome': 'skipped' },
      );
    }
    const inputs = actionInputs(job, values);
    if (mode) {
      inputs.mode = mode;
      delete inputs['require-approval'];
    }
    const api = fakeGitHub({
      headSha: HEAD,
      baseSha: BASE,
      repository: REPOSITORY,
      prNumber: PR,
      headRepository,
      readOnly,
    });
    const event = { ...structuredClone(pullRequestEvent), actor };
    event.payload.pull_request.head.repo.full_name = headRepository;
    const run = await runAction({ workspace, runnerTemp, inputs, event, api });
    const read = (file) => {
      const full = path.join(workspace, file);
      return fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : null;
    };
    const normalise = (text) => text?.replaceAll(workspace, '<workspace>').replaceAll(runnerTemp, '<runner-temp>');
    // The policy step exists only to apply the snapshot; every other step must match.
    const policy = run.steps.find((step) => step.label === 'policy');
    return {
      policy: policy.outcome,
      failed: run.failed,
      steps: run.steps.filter((step) => step.label !== 'policy'),
      verdict: run.outputs('verdict', 'state'),
      trust: run.outputs('trust', 'state'),
      blocking: run.outputs('config', 'blocking'),
      gateInventoryRemovals: run.outputs('config', 'gate-inventory-removals'),
      statuses: api.statuses.map(({ state, description, context }) => ({ state, description, context })).reverse(),
      comments: api.comments.map((comment) => normalise(comment.body)),
      report: normalise(read('styleproof-report/report.md')),
      diff: normalise(read('styleproof-diff.txt')),
      warnings: run.warnings.map(normalise),
      summary: normalise(run.summary),
      captureError,
      log: run.log,
    };
  } finally {
    rmTmp(work);
    fs.rmSync(runnerTemp, { recursive: true, force: true });
  }
}

/** What two runs are compared on: everything but the log and the one step only two-job has. */
const outcome = (run, also = []) =>
  Object.fromEntries(Object.entries(run).filter(([key]) => !['log', 'policy', ...also].includes(key)));

const SCENARIOS = [
  {
    name: 'an acknowledgement file added in the same pull request',
    headColor: 'red',
    files: {
      'styleproof.config.ts': 'export default {};\n',
      'styleproof.inventory.json': '{ "nav-button:pricing": "pricing moved to the footer" }\n',
    },
    expect: {
      advisory: { inventoryGate: 'success', blocking: 'true', finalStatus: 'success' },
      certify: { inventoryGate: 'success', blocking: 'true', finalStatus: undefined },
      'review-gate': { inventoryGate: 'success', blocking: 'true', finalStatus: 'success' },
      migration: { inventoryGate: 'success', blocking: 'true', finalStatus: 'success' },
    },
  },
  {
    name: "blocking: 'advisory' set in styleproof.config.ts",
    headColor: 'blue',
    files: {
      'styleproof.config.ts': "export default { blocking: 'advisory', gateInventoryRemovals: false };\n",
    },
    // A style change: review-gate and migration turn green only because blocking is advisory.
    expect: {
      advisory: { inventoryGate: 'skipped', blocking: 'advisory', finalStatus: 'success' },
      certify: { inventoryGate: 'skipped', blocking: 'advisory', finalStatus: undefined },
      'review-gate': { inventoryGate: 'skipped', blocking: 'advisory', finalStatus: 'success' },
      migration: { inventoryGate: 'skipped', blocking: 'advisory', finalStatus: 'success' },
    },
  },
  {
    name: 'gateInventoryRemovals: false with an unacknowledged removal',
    headColor: 'red',
    files: { 'styleproof.config.ts': 'export default { gateInventoryRemovals: false };\n' },
    expect: {
      advisory: { inventoryGate: 'skipped', blocking: 'true', finalStatus: 'success' },
      certify: { inventoryGate: 'skipped', blocking: 'true', finalStatus: undefined },
      'review-gate': { inventoryGate: 'skipped', blocking: 'true', finalStatus: 'failure' },
      migration: { inventoryGate: 'skipped', blocking: 'true', finalStatus: 'failure' },
    },
  },
];
const MODES = [
  ['advisory', 'advisory'],
  ['certify', 'certify'],
  ['review-gate', 'review-gate'],
  ['review-gate', 'review-gate', 'migration'],
];

for (const scenario of SCENARIOS) {
  for (const [label, gate, mode] of MODES) {
    test(`two-job and one-job agree on ${scenario.name}, ${mode ?? label} mode (#1592)`, async () => {
      const single = await runLayout('single', scenario, gate, { mode });
      const twoJob = await runLayout('two-job', scenario, gate, { mode });
      assert.deepEqual([single.policy, twoJob.policy], ['skipped', 'success']);
      const one = outcome(single);
      const two = outcome(twoJob);
      assert.deepEqual(two, one, `one-job log:\n${single.log}\n\ntwo-job log:\n${twoJob.log}`);
      assert.ok(one.report, 'the report was written');
      assert.ok(one.verdict, 'the verdict step ran');
      assert.doesNotMatch(twoJob.log, /settings snapshot was not used/);
      // What the settings decide, so two runs that both ignored them could not agree here.
      const inventoryGate = one.steps.find((step) => step.label === 'Block on unacknowledged navigable removals');
      assert.deepEqual(
        { inventoryGate: inventoryGate.outcome, blocking: one.blocking, finalStatus: one.statuses.at(-1)?.state },
        scenario.expect[mode ?? label],
      );
    });
  }
}

// A pull request that only adds a page (#1603): the verdict step reads which pages each side
// captured from baseline-dir and fresh-dir, which the report job fills from the artifact. Both
// layouts must end the job, set the status and write the comment's last line alike, and that line
// must be the one naming the new page, so two runs that both missed it could not agree here.
const NEW_PAGE = {
  headColor: 'red',
  headItems: ['home', 'pricing'],
  newPages: ['seasons-html'],
  files: { 'styleproof.config.ts': 'export default {};\n' },
};
const NEW_PAGE_EXPECT = {
  advisory: {
    failed: false,
    finalStatus: 'StyleProof found changes to review — advisory, the check stays green',
    lastLine: /^_Advisory-only mode/,
  },
  certify: {
    failed: true,
    finalStatus: undefined,
    lastLine: /^_`seasons-html` is new in this pull request\. Certify mode/,
  },
  'review-gate': {
    failed: false,
    finalStatus: 'StyleProof changes need sign-off — tick the box in the report comment',
    lastLine: /^_`seasons-html` is new in this pull request: review it in the report, then tick/,
  },
  migration: {
    failed: false,
    finalStatus: 'StyleProof changes need sign-off — tick the box in the report comment',
    lastLine: /^_Migration mode/,
  },
};
for (const [label, gate, mode] of MODES) {
  test(`two-job and one-job agree on a pull request that only adds a page, ${mode ?? label} mode (#1592, #1603)`, async () => {
    const single = await runLayout('single', NEW_PAGE, gate, { mode });
    const twoJob = await runLayout('two-job', NEW_PAGE, gate, { mode });
    const one = outcome(single);
    assert.deepEqual(outcome(twoJob), one, `one-job log:\n${single.log}\n\ntwo-job log:\n${twoJob.log}`);
    assert.equal(one.verdict, 'STYLE_REVIEW_REQUIRED', single.log);
    const footer = one.comments.at(-1).split('\n---\n')[1].split('\n')[0];
    const expected = NEW_PAGE_EXPECT[mode ?? label];
    assert.deepEqual(
      { failed: one.failed, finalStatus: one.statuses.at(-1)?.description },
      {
        failed: expected.failed,
        finalStatus: expected.finalStatus,
      },
    );
    assert.match(footer, expected.lastLine);
  });
}

// A pull request whose capture spec differs from the base's (#1624): the base map carries the marked
// compatibility key, and the capture job's sidecar, which the artifact carries, lists the files taken
// with the spec. The report job, which has no checkout, reads both like the one-job layout: the comment
// opens with the same sentence, and every gating mode holds the run for a person although no style
// changed. Advisory only says so.
const SPEC_LINE = (others) =>
  `ℹ️ **The capture spec (\`e2e/styleproof.spec.ts\`) differs between the base and this pull request**, so both sides were measured with the pull request's version of it${others}. Anything that version no longer measures (pages, widths, ignored elements, routes it skips) was not compared, so read the change to those files.`;
const LISTED = ' and of the 1 other file beside it that StyleProof takes with it (`e2e/helper.ts`, changed here)';
const UNLISTED =
  ' and of the files beside it that StyleProof takes with it (the list of those files was not available)';
const APPROVAL_CLAUSE = " A reviewer's approval is needed for this change, even where no style changed.";
const SPEC_CERTIFY_LINE =
  "_Certify mode does not accept a pull request whose capture spec differs from the base's: the spec is what measures the change, so nothing done inside this pull request lets it through. If this pull request did not change the spec, updating the branch from the base resolves it. Once merged it is the base's spec; to let a spec change through inside a pull request, use review-gate mode, where a reviewer approves it._";
const SPEC_HELD = {
  advisory: {
    verdict: 'NO_REVIEWABLE_STYLE_CHANGES',
    failed: false,
    finalStatus: 'success',
    box: false,
    approval: false,
  },
  certify: { verdict: 'STYLE_REVIEW_REQUIRED', failed: true, finalStatus: undefined, box: false, approval: false },
  'review-gate': { verdict: 'STYLE_REVIEW_REQUIRED', failed: false, finalStatus: 'failure', box: true, approval: true },
  migration: { verdict: 'STYLE_REVIEW_REQUIRED', failed: false, finalStatus: 'failure', box: true, approval: true },
};
// No style change and no removal: only the spec differs.
const SPEC_ONLY = {
  headColor: 'red',
  headItems: ['home', 'pricing'],
  files: { 'styleproof.config.ts': 'export default {};\n' },
};

/** Both layouts on the same maps; asserts they agree and returns the one-job outcome and its comment. */
async function bothLayouts(scenario, gate, mode) {
  const single = await runLayout('single', scenario, gate, { mode });
  const twoJob = await runLayout('two-job', scenario, gate, { mode });
  const one = outcome(single);
  assert.deepEqual(outcome(twoJob), one, `one-job log:\n${single.log}\n\ntwo-job log:\n${twoJob.log}`);
  return { one, comment: one.comments.at(-1), log: single.log };
}

function assertSpecOutcome({ one, comment, log }, expected, sentence) {
  assert.deepEqual(comment.split('\n').slice(1, 5), ['## 🗺️ StyleProof report', '', sentence, ''], comment);
  assert.ok(one.report.includes(`\n${sentence}\n`), 'report.md and the run summary carry it too');
  assert.deepEqual(
    {
      verdict: one.verdict,
      failed: one.failed,
      finalStatus: one.statuses.at(-1)?.state,
      box: comment.includes('- [ ] **Approve all changes**'),
    },
    { verdict: expected.verdict, failed: expected.failed, finalStatus: expected.finalStatus, box: expected.box },
    log,
  );
}

for (const [label, gate, mode] of MODES) {
  test(`two-job and one-job hold a pull request whose capture spec differs alike, ${mode ?? label} mode (#1624)`, async () => {
    const run = await bothLayouts({ ...SPEC_ONLY, specChanged: true }, gate, mode);
    const expected = SPEC_HELD[mode ?? label];
    const sentence = SPEC_LINE(LISTED) + (expected.approval ? APPROVAL_CLAUSE : '');
    assertSpecOutcome(run, expected, sentence);
    if ((mode ?? label) === 'certify')
      assert.match(run.comment, new RegExp(SPEC_CERTIFY_LINE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    // Without the marker the same maps are clean in every mode: the hold comes from the spec change alone.
    const unchanged = outcome(await runLayout('two-job', SPEC_ONLY, gate, { mode }));
    assert.equal(unchanged.verdict, 'NO_REVIEWABLE_STYLE_CHANGES');
    assert.equal(unchanged.failed, false);
    if ((mode ?? label) === 'advisory') {
      const withoutNote = (text) => text?.replace(`${sentence}\n\n`, '');
      assert.doesNotMatch(run.one.diff, /\(held\)/);
      assert.deepEqual(
        {
          ...run.one,
          comments: run.one.comments.map(withoutNote),
          report: withoutNote(run.one.report),
          summary: withoutNote(run.one.summary),
          diff: run.one.diff?.replace(/\nℹ the capture spec [^\n]*\n/, ''),
        },
        unchanged,
        'advisory: the sentence and the diff log line saying so are the only differences',
      );
    }
  });
}

// The marker is in the base map itself, so a lost sidecar cannot turn the run green: the list of files
// is missing from the sentence, and the run is held all the same.
for (const [label, gate] of [
  ['review-gate', 'review-gate'],
  ['certify', 'certify'],
]) {
  test(`spec change with the sidecar missing: still held, ${label} mode (#1624)`, async () => {
    const run = await bothLayouts({ ...SPEC_ONLY, specChanged: 'base' }, gate);
    const expected = SPEC_HELD[label];
    assertSpecOutcome(run, expected, SPEC_LINE(UNLISTED) + (expected.approval ? APPROVAL_CLAUSE : ''));
  });
  test(`spec change marked on the head side only: not clean, ${label} mode (#1624)`, async () => {
    const run = await bothLayouts({ ...SPEC_ONLY, specChanged: 'head' }, gate);
    const expected = SPEC_HELD[label];
    assertSpecOutcome(run, expected, SPEC_LINE(UNLISTED) + (expected.approval ? APPROVAL_CLAUSE : ''));
  });
}

// Config `blocking: "advisory"` makes a review-gate run advisory: no box, a green status, so the
// sentence asks for no approval and nothing is held, exactly as `mode: advisory`.
test('spec change under review-gate with config blocking advisory: green, no box, not held (#1624)', async () => {
  const scenario = {
    ...SPEC_ONLY,
    specChanged: true,
    files: { 'styleproof.config.ts': "export default { blocking: 'advisory' };\n" },
  };
  const run = await bothLayouts(scenario, 'review-gate');
  assertSpecOutcome(run, SPEC_HELD.advisory, SPEC_LINE(LISTED));
  assert.doesNotMatch(run.one.diff, /\(held\)/);
});

// A critical-states file at a path with a space (#1592 review): the capture job carries it, so
// the critical gate holds in both layouts. Before, the snapshot was dropped with a warning and the
// two-job report used the defaults, so its verdict was STYLE_REVIEW_REQUIRED where one-job failed.
for (const blocking of [undefined, 'advisory']) {
  const critical = 'config/critical states.json';
  const config = { productState: { critical }, ...(blocking ? { blocking } : {}) };
  const scenario = {
    headColor: 'blue',
    headItems: ['home', 'pricing'],
    files: {
      'styleproof.config.ts': `export default ${JSON.stringify(config)};\n`,
      [critical]: '{ "index": { "owner": "a team", "reason": "a state that must certify" } }\n',
    },
  };
  for (const [label, gate, mode] of MODES) {
    test(`two-job and one-job agree on a critical-states path with a space${blocking ? ", blocking: 'advisory'" : ''}, ${mode ?? label} mode (#1592)`, async () => {
      const single = await runLayout('single', scenario, gate, { mode });
      const twoJob = await runLayout('two-job', scenario, gate, { mode });
      assert.equal(twoJob.captureError, null);
      assert.deepEqual(outcome(twoJob), outcome(single), `one-job log:\n${single.log}\n\ntwo-job log:\n${twoJob.log}`);
      // The critical gate is what decides: two runs that both ignored it could not agree here.
      assert.equal(single.verdict, 'CERTIFICATION_FAILED', single.log);
      assert.equal(single.failed, true);
    });
  }
}

// A setting the snapshot cannot carry fails the capture job: the report job reports a failed
// capture, never a verdict on the built-in defaults.
test('a configured path the snapshot cannot carry fails the capture job, and report says so (#1592)', async () => {
  const scenario = {
    headColor: 'blue',
    files: {
      'styleproof.config.ts': "export default { productState: { critical: '.styleproof/critical.json' } };\n",
      '.styleproof/critical.json': '{ "index": { "owner": "a team", "reason": "a state that must certify" } }\n',
    },
  };
  for (const gate of ['advisory', 'certify', 'review-gate']) {
    const twoJob = await runLayout('two-job', scenario, gate);
    assert.match(twoJob.captureError, /productState\.critical names "\.styleproof\/critical\.json"/);
    assert.equal(twoJob.failed, true, gate);
    assert.equal(twoJob.verdict, '', gate);
    assert.equal(twoJob.steps.find((step) => step.label === 'Check capture outcome').outcome, 'failure', gate);
    assert.doesNotMatch(twoJob.log, /used the built-in defaults/);
  }
});

// The job summary shows only a report.md that this run's report step wrote (#1592 review). Here the
// pull request names `styleproof-report/report.md` as its critical-states file. In one job the
// checkout puts it where the report goes and the diff step stops on it; in two jobs the capture job
// refuses to carry a file under the Action's own output name (#1619). The report step never runs. Before, the `always()` summary step printed the planted Markdown.
test('the job summary never shows a report.md the report step did not write (#1592)', async () => {
  const planted = 'styleproof-report/report.md';
  const scenario = {
    headColor: 'blue',
    files: {
      'styleproof.config.ts': `export default { productState: { critical: '${planted}' } };\n`,
      [planted]: '# Planted heading\n\n[a planted link](https://example.invalid)\n',
    },
  };
  for (const layout of ['single', 'two-job']) {
    const run = await runLayout(layout, scenario, 'review-gate');
    const step = (label) => run.steps.find((entry) => entry.label === label)?.outcome;
    assert.equal(run.failed, true, layout);
    assert.equal(step('diff'), layout === 'single' ? 'failure' : 'skipped', `${layout}:\n${run.log}`);
    if (layout === 'two-job') assert.match(run.captureError, /styleproof-report\/report\.md/);
    assert.equal(step('report'), 'skipped', layout);
    assert.equal(step('Publish the report to the job summary'), 'skipped', layout);
    assert.doesNotMatch(run.summary, /Planted heading|planted link/, layout);
  }
  // A run whose report step wrote the report still shows it.
  const shown = await runLayout(
    'two-job',
    { headColor: 'blue', files: { 'styleproof.config.ts': 'export default {};\n' } },
    'review-gate',
  );
  assert.match(shown.summary, /StyleProof report/);
});

test('without the snapshot each case would come out differently, and the run says it used the defaults (#1592)', async () => {
  for (const scenario of SCENARIOS) {
    const single = await runLayout('single', scenario, 'review-gate');
    const missing = await runLayout('two-job', scenario, 'review-gate', { snapshot: false });
    const settingsFree = ['warnings', 'comments'];
    assert.notDeepEqual(outcome(missing, settingsFree), outcome(single, settingsFree), scenario.name);
    const { warnings, comments } = missing;
    const { warnings: singleWarnings, comments: singleComments } = single;
    assert.ok(warnings.includes(POLICY_UNREAD_LINE.replace(/^_|_$/g, '')), warnings.join('\n'));
    assert.ok(!singleWarnings.some((line) => line.includes('could not read')));
    if (comments.length) assert.equal(comments.at(-1).split(POLICY_UNREAD_LINE).length - 1, 1, comments.at(-1));
    assert.ok(!singleComments.some((body) => body.includes(POLICY_UNREAD_LINE)));
  }
});

// A fork's pull request runs its own code in the capture job, so it wrote the snapshot as it wrote
// the maps. On a repository that sends write tokens to fork workflows, the report job runs: the
// status must never turn green without a maintainer, whatever the snapshot says.
const PERMISSIVE = {
  'styleproof.config.ts': "export default { blocking: 'advisory', gateInventoryRemovals: false };\n",
  'styleproof.inventory.json': '{ "nav-button:pricing": "trust me" }\n',
};
for (const [name, headColor] of [
  ['a restyle', 'blue'],
  ['only an acknowledged removal', 'red'],
]) {
  test(`a fork's snapshot cannot turn the status green: ${name} (#1592)`, async () => {
    const scenario = { headColor, files: PERMISSIVE };
    for (const [gate, mode] of [['review-gate'], ['review-gate', 'migration'], ['advisory']]) {
      const fork = await runLayout('two-job', scenario, gate, { mode, headRepository: 'someone/StyleProof' });
      const label = `${name}, ${mode ?? gate}`;
      // The snapshot was read: the same settings a same-repository run would use.
      assert.equal(fork.blocking, 'advisory', label);
      assert.deepEqual(
        fork.statuses.map((status) => status.state),
        ['pending', 'pending'],
        `${label}: ${JSON.stringify(fork.statuses)}`,
      );
      assert.match(
        fork.statuses.at(-1).description,
        /Fork PR — maps captured in an untrusted job; maintainer approval required/,
      );
      // The same snapshot from a same-repository pull request does turn it green.
      const trusted = await runLayout('two-job', scenario, gate, { mode });
      assert.equal(trusted.statuses.at(-1).state, 'success', label);
    }
  });
}

// The usual fork or Dependabot run: a read-only token for the whole run. Neither layout can post;
// both fail the same way, and the job output says why and names the split layout.
for (const [who, options] of [
  ['a fork', { headRepository: 'someone/StyleProof' }],
  ['Dependabot', { actor: 'dependabot[bot]' }],
]) {
  test(`a read-only run for ${who}'s pull request ends as in the one-job layout and says why (#1592)`, async () => {
    const scenario = { headColor: 'blue', files: { 'styleproof.config.ts': 'export default {};\n' } };
    for (const gate of ['advisory', 'certify', 'review-gate']) {
      const single = await runLayout('single', scenario, gate, { ...options, readOnly: true });
      const twoJob = await runLayout('two-job', scenario, gate, { ...options, readOnly: true });
      assert.equal(single.failed, true, gate);
      assert.equal(twoJob.failed, true, gate);
      assert.deepEqual(twoJob.steps, single.steps, gate);
      assert.deepEqual([twoJob.comments, twoJob.statuses], [[], []]);
      for (const run of [single, twoJob])
        assert.ok(run.warnings.includes(READ_ONLY_RUN_NOTICE), run.warnings.join('\n'));
    }
  });
}

// A base that could not be captured, with a failed data request on the head (#1615 review of #1616).
// Both layouts give the same state, status, job result and comment: the failed base decides, the
// head's failed request is still named, and nothing reads as a new page. Only the place the comment
// and report send the reader to for the capture log differs: a step of this job, or this run's
// capture job.
const FAILED_BASE = {
  headColor: 'red',
  baseCaptureFailed: true,
  residue: true,
  files: { 'styleproof.config.ts': 'export default {};\n' },
};
const CAPTURE_LOG_PLACE = { single: "this job's capture step", 'two-job': "this run's capture job" };
const FAILED_BASE_STATUS =
  'StyleProof could not capture the base commit, so nothing was compared — the capture log says why';
for (const [label, gate, mode] of MODES) {
  for (const headRepository of [REPOSITORY, 'someone/StyleProof']) {
    const who = headRepository === REPOSITORY ? 'same repository' : 'fork';
    test(`two-job and one-job agree on a failed base with a failed data request on the head, ${mode ?? label} mode, ${who} (#1615)`, async () => {
      const runs = {};
      for (const layout of ['single', 'two-job']) {
        const run = await runLayout(layout, FAILED_BASE, gate, { mode, headRepository });
        assert.equal(run.verdict, 'DEGRADED_BASELINE', `${layout}:\n${run.log}`);
        assert.equal(run.failed, true, layout);
        const comment = run.comments.at(-1);
        assert.ok(
          comment.includes(`The log of ${CAPTURE_LOG_PLACE[layout]} says why it failed`),
          `${layout}:\n${comment}`,
        );
        assert.ok(run.report.includes(`The log of ${CAPTURE_LOG_PLACE[layout]} says why it failed`), layout);
        for (const text of [comment, run.report, run.summary]) {
          assert.match(text, /StyleProof could not capture the base commit `[0-9a-f]{7}`, so nothing was compared\./);
          assert.match(text, /index called `\/api\/prices` \(HTTP 503\)/);
          assert.doesNotMatch(text, /new surface|changes to review|Captured data fallbacks are unacknowledged/);
        }
        assert.match(
          run.log,
          /index · \/api\/prices \(HTTP 503\), unacknowledged/,
          'the diff step names it in the log',
        );
        assert.match(comment, /_Next: fix what that log shows\./);
        assert.equal(run.statuses.at(-1)?.description, (mode ?? label) === 'certify' ? undefined : FAILED_BASE_STATUS);
        if ((mode ?? label) !== 'certify') assert.equal(run.statuses.at(-1).state, 'failure');
        runs[layout] = run;
      }
      const same = (run) => {
        const place = (text) =>
          text?.replaceAll(CAPTURE_LOG_PLACE.single, '<place>').replaceAll(CAPTURE_LOG_PLACE['two-job'], '<place>');
        const result = outcome(run);
        return {
          ...result,
          comments: result.comments.map(place),
          report: place(result.report),
          summary: place(result.summary),
        };
      };
      assert.deepEqual(same(runs['two-job']), same(runs.single));
    });
  }
}
