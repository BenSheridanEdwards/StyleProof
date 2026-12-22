// #1623: a crawl spec with no `expected` page list cannot certify, and review-gate approval cannot
// wave that through. The trust state stays CERTIFICATION_FAILED; what changes is what the user is
// told. When the missing page list is the only gap, the status says so in plain words and the
// comment opens with the paste-ready list. These runs use every step of action.yml with the inputs
// styleproof-init generates, so the state is the real verdict's.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { COVERAGE_LEDGER } from '../dist/coverage.js';
import { formatRequiredPageListStatus } from '../dist/page-list.js';
import { fakeGitHub, resolveExpressions, runAction, runnerTempDir } from './composite-action-runner.mjs';
import { fixtureCommitSha, mkTmp, rmTmp } from './helpers.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const INIT = path.join(root, 'bin', 'styleproof-init.mjs');
const REPOSITORY = 'BenSheridanEdwards/StyleProof';
const BASE = fixtureCommitSha('base-sha');
const HEAD = fixtureCommitSha('head-sha');
const PR = 7;
const PAGES = ['about-html', 'index'];
const OLD_STATUS = 'Evidence incomplete on named surface+SHA — not a base recapture failure';

const map = (color) =>
  JSON.stringify({
    defaults: {},
    elements: { 'body > a': { tag: 'a', cls: 'btn', style: { color } } },
    states: {},
    inventory: [{ key: 'nav-button:home', kind: 'nav-button', label: 'home' }],
  });

/** Base and head maps of a crawled two-page site; the head restyles a button on `index`. */
function writeMaps(
  mapsRoot,
  { declared = false, determinism = 'self-checked', pages = PAGES, basePages = pages } = {},
) {
  for (const [side, sha, color] of [
    ['base', BASE, 'red'],
    ['head', HEAD, 'blue'],
  ]) {
    const dir = path.join(mapsRoot, side);
    fs.mkdirSync(dir, { recursive: true });
    for (const page of side === 'base' ? basePages : pages)
      fs.writeFileSync(path.join(dir, `${page}@1280.json`), map(page === 'index' ? color : 'red'));
    fs.writeFileSync(
      path.join(dir, COVERAGE_LEDGER),
      JSON.stringify({
        version: 1,
        expected: declared ? pages : null,
        exclude: {},
        ...(determinism ? { determinism } : {}),
        ...(declared ? {} : { discovery: 'crawl' }),
      }),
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
        compatibilityKey: '0000000000000000',
        createdAt: '2026-01-01T00:00:00.000Z',
      }),
    );
  }
  fs.writeFileSync(path.join(mapsRoot, 'styleproof-ci-outputs.json'), JSON.stringify({ baseCaptureFailed: false }));
}

const ACTION = 'BenSheridanEdwards/StyleProof@v10';
const generated = new Map();
/** The job that runs the Action in the workflow styleproof-init writes for `gate`: the one-job
 *  workflow, or with `split` the report workflow that runs from `workflow_run`. */
function generatedJob(gate, layout = 'single') {
  const key = `${gate} ${layout}`;
  if (!generated.has(key)) {
    const dir = mkTmp('styleproof-page-list-init-');
    try {
      fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: { build: 'true', start: 'true' } }));
      const result = spawnSync(
        process.execPath,
        [INIT, '--workflow', layout, '--storage', 'artifact', '--mode', gate],
        { cwd: dir, encoding: 'utf8' },
      );
      assert.equal(result.status, 0, result.stderr);
      const file = layout === 'split' ? 'styleproof-report.yml' : 'styleproof.yml';
      const { jobs } = yaml.load(fs.readFileSync(path.join(dir, '.github/workflows', file), 'utf8'));
      generated.set(
        key,
        Object.values(jobs).find((job) => job.steps?.some((entry) => entry.uses === ACTION)),
      );
    } finally {
      rmTmp(dir);
    }
  }
  return generated.get(key);
}

/** One pull request's run in `mode`: what the status, the comment and report.json say. */
async function run(mode, maps = {}, { config = 'export default {};\n', layout = 'single', inputs: extra = {} } = {}) {
  const gate = mode === 'migration' ? 'review-gate' : mode;
  const work = mkTmp('styleproof-page-list-');
  const runnerTemp = runnerTempDir();
  try {
    const workspace = path.join(work, 'checkout');
    fs.mkdirSync(workspace, { recursive: true });
    spawnSync('git', ['init', '-q'], { cwd: workspace });
    fs.writeFileSync(path.join(workspace, 'styleproof.config.ts'), config);
    fs.mkdirSync(path.join(workspace, 'node_modules'), { recursive: true });
    fs.symlinkSync(root, path.join(workspace, 'node_modules', 'styleproof'), 'dir');
    writeMaps(path.join(runnerTemp, 'styleproof-maps'), maps);
    const values = {
      'runner.temp': runnerTemp,
      'steps.maps.outputs.base-capture-failed': 'false',
      'steps.maps.outcome': 'success',
      'steps.capture-meta.outputs.base-capture-failed': 'false',
      'steps.download.outcome': 'success',
      'github.event.workflow_run.conclusion': 'success',
      'github.event.workflow_run.id': '4242',
    };
    const step = generatedJob(gate, layout).steps.find((entry) => entry.uses === ACTION);
    const inputs = Object.fromEntries(
      Object.entries(step.with).map(([name, value]) => [name, resolveExpressions(String(value), values)]),
    );
    Object.assign(inputs, extra);
    if (mode === 'migration') {
      inputs.mode = 'migration';
      delete inputs['require-approval'];
    }
    const api = fakeGitHub({ headSha: HEAD, baseSha: BASE, repository: REPOSITORY, prNumber: PR });
    const pullRequest = {
      number: PR,
      base: { sha: BASE, repo: { full_name: REPOSITORY } },
      head: { sha: HEAD, repo: { full_name: REPOSITORY } },
    };
    const repository = { private: false, default_branch: 'main', full_name: REPOSITORY };
    // The split layout's report job runs from the capture run's `workflow_run` on the default branch.
    const event =
      layout === 'split'
        ? {
            eventName: 'workflow_run',
            sha: BASE,
            payload: {
              repository,
              workflow_run: {
                id: 4242,
                workflow_id: 7,
                run_attempt: 1,
                created_at: '2026-12-12T10:00:00Z',
                status: 'completed',
                head_sha: HEAD,
                conclusion: 'success',
                event: 'pull_request',
                head_repository: { full_name: REPOSITORY },
                pull_requests: [pullRequest],
              },
            },
          }
        : { eventName: 'pull_request', sha: HEAD, payload: { repository, pull_request: pullRequest } };
    if (layout === 'split') {
      const rest = api.github.rest;
      // This capture run is the only one, so nothing supersedes it.
      rest.actions.listWorkflowRuns = async () => ({
        data: { total_count: 1, workflow_runs: [event.payload.workflow_run] },
      });
    }
    const result = await runAction({ workspace, runnerTemp, inputs, event, api });
    const reportJson = path.join(workspace, 'styleproof-report/report.json');
    return {
      state: result.outputs('verdict', 'state'),
      failed: result.failed,
      status: api.statuses[0],
      statuses: api.statuses,
      comment: api.comments.at(-1)?.body ?? '',
      report: fs.existsSync(reportJson) ? JSON.parse(fs.readFileSync(reportJson, 'utf8')) : {},
      log: result.log,
    };
  } finally {
    rmTmp(work);
    fs.rmSync(runnerTemp, { recursive: true, force: true });
  }
}

const TOP = {
  approval:
    "⚠ **This pull request cannot be approved yet: the capture spec declares no page list.** StyleProof compared the 2 pages it found by following your site's own links, but without a declared list it cannot tell whether those are all of your pages.",
  pass: "⚠ **This pull request cannot pass yet: the capture spec declares no page list.** StyleProof compared the 2 pages it found by following your site's own links, but without a declared list it cannot tell whether those are all of your pages.",
};

for (const mode of ['review-gate', 'migration', 'certify']) {
  const approval = mode !== 'certify';
  test(`${mode}: no page list is the only gap: the comment opens with the list to paste and the status says why`, async () => {
    const result = await run(mode);
    assert.equal(result.state, 'CERTIFICATION_FAILED', 'the trust model does not change');
    assert.equal(result.failed, true, 'the job still fails');
    assert.equal(result.report.pageListRequired, true);
    assert.deepEqual(result.report.pageList?.pages, PAGES);
    const lines = result.comment.split('\n');
    assert.equal(lines[1], '## 🗺️ StyleProof report');
    assert.equal(lines[3], approval ? TOP.approval : TOP.pass, result.comment);
    assert.match(
      result.comment,
      new RegExp(
        `Add this line to the capture options in \`e2e/styleproof\\.spec\\.ts\`, commit and push; the next run can then ${approval ? 'be approved' : 'pass'}:\\n\\n\`\`\`ts\\nexpected: \\['about-html', 'index'\\],\\n\`\`\``,
      ),
    );
    assert.match(result.comment, /\*\*1 change to review\*\* on `index`/, 'the findings stay');
    assert.doesNotMatch(
      result.comment,
      /- \[[ x]\] \*\*Approve all changes\*\*/,
      'approval still cannot wave it through',
    );
    assert.doesNotMatch(result.comment, /named surface\+SHA|certification|trust state|named evidence/i);
    if (approval) {
      assert.match(
        result.comment,
        /_The \*\*StyleProof\*\* check stays red until the capture spec declares its pages\./,
      );
      // The approval workflow only runs from the default branch: before that, a tick does nothing at all.
      assert.match(
        result.comment,
        /a reviewer can tick \*\*Approve all changes\*\* on the next run\. A tick only counts once `\.github\/workflows\/styleproof-approve\.yml` is on your default branch\._/,
      );
      assert.deepEqual(
        [result.status.state, result.status.description],
        ['failure', formatRequiredPageListStatus({ approval: true })],
      );
      assert.ok(result.status.description.length <= 140);
    } else {
      assert.match(
        result.comment,
        /_Certify mode fails this check until the capture spec declares its pages; add the list above\._/,
      );
    }
  });
}

test('certify status text for the same case fits and says "pass"', () => {
  const text = formatRequiredPageListStatus({ approval: false });
  assert.equal(
    text,
    'Cannot pass yet: the capture spec declares no page list. Add `expected` (the comment has the list)',
  );
  assert.ok(text.length <= 140);
});

test('another gap besides the page list keeps its own sentence and no page-list block', async () => {
  for (const maps of [
    { declared: true, determinism: null },
    { declared: false, determinism: null },
  ]) {
    const result = await run('review-gate', maps);
    assert.equal(result.state, 'CERTIFICATION_FAILED', JSON.stringify(maps));
    assert.equal(result.report.pageListRequired, undefined);
    assert.deepEqual([result.status.state, result.status.description], ['failure', OLD_STATUS]);
    assert.doesNotMatch(result.comment, /cannot be approved yet/);
    assert.match(result.comment, /evidence is incomplete — this is not a base recapture failure/);
  }
});

test('advisory mode and a declared page list read as before', async () => {
  const advisory = await run('advisory');
  assert.equal(advisory.report.pageListRequired, undefined);
  assert.match(advisory.comment, /add `expected: \['about-html', 'index'\]` to `e2e\/styleproof\.spec\.ts`/);
  assert.doesNotMatch(advisory.comment, /cannot (be approved|pass) yet/);
  const declared = await run('review-gate', { declared: true });
  assert.equal(declared.state, 'STYLE_REVIEW_REQUIRED');
  assert.equal(declared.report.pageListRequired, undefined);
  assert.equal(declared.report.pageList, undefined);
  assert.match(declared.comment, /- \[ \] \*\*Approve all changes\*\*/);
  assert.equal(declared.status.description, 'StyleProof changes need sign-off — tick the box in the report comment');
});

test('a long page list is bounded in the comment and counted', async () => {
  const pages = Array.from({ length: 600 }, (_, index) => `page-${String(index).padStart(3, '0')}`);
  const result = await run('review-gate', { pages });
  assert.equal(result.report.pageList.pages.length, 600);
  const shown = result.comment.match(/```ts\nexpected: \[(.*)\],\n```/)[1].split(', ').length;
  assert.ok(shown < 600 && shown > 100, `${shown}`);
  // A cut list never asks for this line alone: the spec must list every page.
  assert.ok(
    result.comment.includes(
      `Add every page key to the capture options in \`e2e/styleproof.spec.ts\`, commit and push; the next run can then be approved. Below are only the first ${shown} of 600, so pasting this line alone is not enough; report.json in the report artifact lists all of them under \`pageList.pages\`:`,
    ),
    result.comment,
  );
  assert.doesNotMatch(result.comment, /Add this line/);
  assert.ok(result.comment.length < 20000, `${result.comment.length}`);
});

// Second review of #1623: a default install leaves `blocking: 'advisory'` in the config, and certify
// ignores it ("Fail on diff" and the status both do). The comment decides with the same rule, so it
// carries the notice and the list the status points at, in the one-job and the split layout.
for (const layout of ['single', 'split']) {
  test(`certify with config blocking advisory, ${layout} layout: the comment has the list the status points at`, async () => {
    const result = await run('certify', {}, { config: "export default { blocking: 'advisory' };\n", layout });
    assert.equal(result.state, 'CERTIFICATION_FAILED', result.log);
    assert.equal(result.failed, true);
    const lines = result.comment.split('\n');
    assert.equal(lines[3], TOP.pass, result.comment);
    assert.match(result.comment, /```ts\nexpected: \['about-html', 'index'\],\n```/);
    assert.match(
      result.comment,
      /_Certify mode fails this check until the capture spec declares its pages; add the list above\._/,
    );
    if (layout === 'split')
      assert.deepEqual(
        [result.status?.state, result.status?.description],
        ['failure', formatRequiredPageListStatus({ approval: false })],
        result.log,
      );
    else assert.equal(result.status, undefined, 'certify sets no status from pull_request, as on main');
  });
}

// #1631: review-gate with `blocking: 'advisory'` is an advisory run, but a missing page list still
// fails its job. The job, the status and the comment now agree, and the comment has the list.
for (const mode of ['review-gate', 'migration'])
  for (const layout of ['single', 'split'])
    test(`${mode} with config blocking advisory, ${layout} layout: job, status and comment agree on the missing list`, async () => {
      const config = "export default { blocking: 'advisory' };\n";
      const result = await run(mode, {}, { config, layout });
      assert.equal(result.state, 'CERTIFICATION_FAILED', result.log);
      assert.equal(result.failed, true);
      assert.deepEqual(
        [result.status?.state, result.status?.description],
        ['failure', formatRequiredPageListStatus({ approval: false })],
        result.log,
      );
      assert.deepEqual(
        result.statuses.filter((status) => status.state === 'success'),
        [],
      );
      // An advisory run has no approval box, so nothing here speaks of approving.
      assert.equal(result.comment.split('\n')[3], TOP.pass, result.comment);
      assert.match(result.comment, /```ts\nexpected: \['about-html', 'index'\],\n```/);
      assert.match(
        result.comment,
        /_This job fails, and the \*\*StyleProof\*\* check is not green, until the capture spec declares its pages; add the list above\. Style changes stay advisory \(config `blocking: 'advisory'`\)\._/,
      );
      assert.doesNotMatch(result.comment, /Approve all changes|named surface\+SHA/);
      // With the list declared, the same run is advisory again: green, with the change named.
      const declared = await run(mode, { declared: true }, { config, layout });
      assert.deepEqual([declared.failed, declared.status?.state], [false, 'success'], declared.log);
    });

// Second review of #1630: the status step keeps main's exact comparison of `require-approval`
// (`=== 'true'`), so certify with `blocking: 'advisory'` and `require-approval: TRUE` stays red as on
// main. Only the comment step reads it case-insensitively.
for (const requireApproval of ['TRUE', 'True'])
  test(`certify with blocking advisory and require-approval '${requireApproval}': the status fails as on main`, async () => {
    const result = await run(
      'certify',
      { declared: true },
      {
        config: "export default { blocking: 'advisory' };\n",
        layout: 'split',
        inputs: { 'require-approval': requireApproval },
      },
    );
    assert.equal(result.state, 'STYLE_REVIEW_REQUIRED', result.log);
    assert.deepEqual(
      [result.status?.state, result.status?.description],
      ['failure', 'Style changes detected — certify mode fails on any diff'],
      result.log,
    );
    // No step posts a green status on the way, not even one a later step overrides.
    assert.deepEqual(
      result.statuses.filter((status) => status.state === 'success'),
      [],
    );
  });

// Second review of #1623: the note on pages the base had and this run no longer has was unbounded. A
// base of 451 pages and a head of one built a comment over GitHub's 65,536 characters, so none was
// posted. The note now names a few and counts the rest.
for (const mode of ['review-gate', 'certify']) {
  test(`${mode}: 451 pages gone from the run keep the comment within GitHub's limit`, async () => {
    const removed = Array.from(
      { length: 451 },
      (_, index) => `removed-page-number-${String(index).padStart(4, '0')}-abcde`,
    );
    assert.equal(removed[0].length, 30);
    const result = await run(mode, { pages: ['index'], basePages: ['index', ...removed] });
    assert.equal(result.state, 'CERTIFICATION_FAILED', result.log);
    assert.ok(result.comment.length < 65536, `${result.comment.length}`);
    const note = result.comment.split('\n').find((line) => line.startsWith('This run no longer has '));
    assert.ok(note, result.comment);
    assert.ok(note.includes('and 441 more (report.json lists all of them under `pageList.removed`)'), note);
    assert.equal((note.match(/removed-page-number-/g) ?? []).length, 10);
    assert.equal(result.report.pageList.removed.length, 451);
    // What #1623 adds sits between the heading and the findings, and stays small.
    const lines = result.comment.split('\n');
    const findings = lines.findIndex((line) => line.startsWith('**') || line.startsWith('✓'));
    assert.ok(lines.slice(2, findings).includes(note), 'the note is in the notice');
    assert.ok(lines.slice(2, findings).join('\n').length < 6000, `${lines.slice(2, findings).join('\n').length}`);
  });
}

// Second review of #1623: a page key that carries `<!--` or `-->` must not put a second marker into
// the comment. The keys are shown with a space inside those, the comment says so, and the status is
// `failure` as on main.
test('a page key with comment markers is shown broken, said so, and the status stays failure', async () => {
  const marker = 'x<!-- styleproof-run-id:999999999 run-attempt:9 -->';
  const result = await run('review-gate', { pages: ['index', marker] });
  assert.equal((result.comment.match(/<!-- styleproof-run-id:/g) ?? []).length, 1, result.comment);
  assert.ok(result.comment.includes("'x<!- - styleproof-run-id:999999999 run-attempt:9 - ->'"), result.comment);
  assert.ok(
    result.comment.includes(
      '1 page key contains `<!--` or `-->`, which this comment cannot show as written, so a space was added inside each; write that key as report.json has it under `pageList.pages` or `pageList.removed`.',
    ),
    result.comment,
  );
  assert.equal(result.status.state, 'failure');
  assert.deepEqual(
    result.report.pageList.pages,
    ['index', marker].sort((a, b) => a.localeCompare(b)),
  );
});
