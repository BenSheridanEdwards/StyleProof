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
function writeMaps(mapsRoot, { declared = false, determinism = 'self-checked', pages = PAGES } = {}) {
  for (const [side, sha, color] of [
    ['base', BASE, 'red'],
    ['head', HEAD, 'blue'],
  ]) {
    const dir = path.join(mapsRoot, side);
    fs.mkdirSync(dir, { recursive: true });
    for (const page of pages)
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

const generated = new Map();
/** The one-job workflow styleproof-init writes for `gate`. */
function generatedJob(gate) {
  if (!generated.has(gate)) {
    const dir = mkTmp('styleproof-page-list-init-');
    try {
      fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: { build: 'true', start: 'true' } }));
      const result = spawnSync(
        process.execPath,
        [INIT, '--workflow', 'single', '--storage', 'artifact', '--mode', gate],
        { cwd: dir, encoding: 'utf8' },
      );
      assert.equal(result.status, 0, result.stderr);
      generated.set(
        gate,
        yaml.load(fs.readFileSync(path.join(dir, '.github/workflows/styleproof.yml'), 'utf8')).jobs.styleproof,
      );
    } finally {
      rmTmp(dir);
    }
  }
  return generated.get(gate);
}

/** One pull request's run in `mode`: what the status, the comment and report.json say. */
async function run(mode, maps = {}) {
  const gate = mode === 'migration' ? 'review-gate' : mode;
  const work = mkTmp('styleproof-page-list-');
  const runnerTemp = runnerTempDir();
  try {
    const workspace = path.join(work, 'checkout');
    fs.mkdirSync(workspace, { recursive: true });
    spawnSync('git', ['init', '-q'], { cwd: workspace });
    fs.writeFileSync(path.join(workspace, 'styleproof.config.ts'), 'export default {};\n');
    fs.mkdirSync(path.join(workspace, 'node_modules'), { recursive: true });
    fs.symlinkSync(root, path.join(workspace, 'node_modules', 'styleproof'), 'dir');
    writeMaps(path.join(runnerTemp, 'styleproof-maps'), maps);
    const values = {
      'runner.temp': runnerTemp,
      'steps.maps.outputs.base-capture-failed': 'false',
      'steps.maps.outcome': 'success',
    };
    const step = generatedJob(gate).steps.find((entry) => entry.uses === 'BenSheridanEdwards/StyleProof@v10');
    const inputs = Object.fromEntries(
      Object.entries(step.with).map(([name, value]) => [name, resolveExpressions(String(value), values)]),
    );
    if (mode === 'migration') {
      inputs.mode = 'migration';
      delete inputs['require-approval'];
    }
    const api = fakeGitHub({ headSha: HEAD, baseSha: BASE, repository: REPOSITORY, prNumber: PR });
    const event = {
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
    const result = await runAction({ workspace, runnerTemp, inputs, event, api });
    const reportJson = path.join(workspace, 'styleproof-report/report.json');
    return {
      state: result.outputs('verdict', 'state'),
      failed: result.failed,
      status: api.statuses[0],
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
  assert.match(
    result.comment,
    new RegExp(
      `That is the first ${shown} of 600 page keys; report\\.json in the report artifact lists all of them under \`pageList\\.pages\`\\.`,
    ),
  );
  assert.ok(result.comment.length < 20000, `${result.comment.length}`);
});
