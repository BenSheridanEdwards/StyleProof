// #1603: a pull request that adds a page or story. The head capture has no base recording to
// replay for it, so it runs live and proves itself with its own repeat capture (the map is stamped
// `selfChecked`). Before, any live head map made determinism "unproven", so the job failed in every
// mode with the generic "evidence is incomplete" footer. Now: advisory mode ends green and shows the
// new page; certify and review-gate mode still hold it until it is accepted, and the comment's last
// line names it and the one thing to do. A live map with no passed repeat capture still fails.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { COVERAGE_LEDGER } from '../dist/coverage.js';
import { decideReviewStatus } from '../dist/review-status.js';
import { formatSurfaceNewsFooter, onlySurfaceNews } from '../dist/surface-news.js';
import { runActionComment } from './action-comment-harness.mjs';
import { fixtureCommitSha, mkTmp, rmTmp } from './helpers.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIFF = path.join(root, 'bin', 'styleproof-diff.mjs');
const REPORT = path.join(root, 'bin', 'styleproof-report.mjs');
const action = yaml.load(fs.readFileSync(path.join(root, 'action.yml'), 'utf8'));
const step = (name) => action.runs.steps.find((entry) => entry.name === name || entry.id === name);
const ADVISORY_FLAG = '--allow-unasserted-completeness';
const VAGUE_FOOTER = /evidence is incomplete|Repair the named evidence/;
const PAGES = ['about-html', 'index'];

const map = (color, metadata) =>
  JSON.stringify({
    defaults: {},
    elements: { 'body > a': { tag: 'a', cls: 'btn', style: { color } } },
    states: {},
    ...(metadata ? { metadata } : {}),
  });

/**
 * Base and head bundles as `styleproof-ci` leaves them: the base recorded and self-checked, the head
 * replayed from it. A head page the base never had ran live; `selfChecked` says whether its own
 * repeat capture passed (absent on bundles captured before #1603).
 */
function bundles(t, { expected = null, added = [], removed = [], headColor = 'red', selfChecked = true }) {
  const dir = mkTmp('styleproof-new-surface-');
  t.after(() => rmTmp(dir));
  const live = { inputs: 'live', ...(selfChecked ? { selfChecked: true } : {}) };

  for (const side of ['base', 'head']) {
    const sideDir = path.join(dir, side);
    fs.mkdirSync(sideDir);
    const pages = side === 'base' ? PAGES : [...PAGES.filter((key) => !removed.includes(key)), ...added];

    for (const key of pages) {
      const isNew = side === 'head' && added.includes(key);
      fs.writeFileSync(
        path.join(sideDir, `${key}@1280.json`),
        map(side === 'head' ? headColor : 'red', isNew ? live : undefined),
      );
    }

    const determinism = side === 'base' ? 'self-checked' : 'replayed';
    fs.writeFileSync(
      path.join(sideDir, COVERAGE_LEDGER),
      JSON.stringify({ version: 1, expected, exclude: {}, determinism, ...(expected ? {} : { discovery: 'crawl' }) }),
    );
    fs.writeFileSync(
      path.join(sideDir, 'styleproof-manifest.json'),
      JSON.stringify({
        version: 1,
        packageVersion: 'test',
        sha: fixtureCommitSha(`${side}-sha`),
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

  return { dir, base: path.join(dir, 'base'), head: path.join(dir, 'head') };
}

function runCli(bin, args, cwd) {
  try {
    return { code: 0, out: execFileSync('node', [bin, ...args], { encoding: 'utf8', cwd }) };
  } catch (error) {
    return { code: error.status, out: `${error.stdout ?? ''}${error.stderr ?? ''}` };
  }
}

/** Run the Action's literal verdict step on the files the diff and report steps left in `dir`. */
async function runVerdictStep(dir, { mode, changed }) {
  const script = step('verdict')
    .with.script.replace("'${{ steps.config.outputs.gate-inventory-removals }}'", "'true'")
    .replace("'${{ steps.diff.outputs.changed }}'", `'${changed}'`);

  const env = {
    GITHUB_ACTION_PATH: root,
    STYLEPROOF_BASE_CAPTURE_FAILED: 'false',
    STYLEPROOF_CERTIFY_GATE: String(mode === 'certify'),
    STYLEPROOF_UNTRUSTED_CAPTURE: 'false',
    STYLEPROOF_ADVISORY_MODE: String(mode === 'advisory'),
  };

  const at = (file) => path.join(dir, file);

  const scopedFs = {
    readFileSync: (file, encoding) => fs.readFileSync(at(file), encoding),
    writeFileSync: (file, body) => fs.writeFileSync(at(file), body),
  };

  const outputs = {};
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  await new AsyncFunction('require', 'core', 'process', script)(
    (name) => (name === 'fs' ? scopedFs : undefined),
    { setOutput: (key, value) => (outputs[key] = value), info() {} },
    { env },
  );

  return outputs;
}

/** The job's own failing steps after the comment: "Fail on diff" (certify) and the certification gate. */
function jobFails({ mode, changed, state }) {
  // The "Fail on diff" `if:` with the Action defaults (fail-on-diff true, require-approval false).
  const failOnDiff = changed && mode === 'certify';

  const gate = spawnSync(
    'bash',
    ['-e', '-o', 'pipefail', '-c', step('Block on unapprovable certification failures').run],
    {
      encoding: 'utf8',
      env: { ...process.env, STYLEPROOF_TRUST_STATE: state },
    },
  );

  return failOnDiff || gate.status !== 0;
}

/** One pull request through the Action in `mode`: diff, report, verdict, job result, status and comment. */
async function actionRun(t, mode, options) {
  const { dir, base, head } = bundles(t, options);

  const bound = [
    '--expected-before-sha',
    fixtureCommitSha('base-sha'),
    '--expected-after-sha',
    fixtureCommitSha('head-sha'),
  ];

  const advisory = mode === 'advisory' ? [ADVISORY_FLAG] : [];
  const diff = runCli(DIFF, [base, head, ...bound, ...advisory, '--json', path.join(dir, 'styleproof-diff.json')], dir);
  assert.ok([0, 1, 3].includes(diff.code), diff.out);
  const report = runCli(REPORT, [base, head, '--out', path.join(dir, 'styleproof-report'), ...bound, ...advisory], dir);
  assert.ok([0, 1].includes(report.code), report.out);
  const changed = diff.code === 1 || diff.code === 3;
  const { state } = await runVerdictStep(dir, { mode, changed });
  const reportDir = path.join(dir, 'styleproof-report');
  const comment = await runActionComment({ reportDir, mode, trustState: state, storage: 'artifact', changed });
  const footer = comment.split('\n---\n')[1].split('\n')[0];

  const status = decideReviewStatus({
    trustState: state,
    approved: false,
    advisoryMode: mode === 'advisory',
    untrustedCapture: false,
    certify: mode === 'certify',
  });

  return {
    diff,
    state,
    jobFailed: jobFails({ mode, changed, state }),
    status: status.state,
    approvable: status.approvable,
    comment,
    footer,
    reportJson: JSON.parse(fs.readFileSync(path.join(reportDir, 'report.json'), 'utf8')),
  };
}

const DECLARED = [...PAGES, 'seasons-html'];

test('advisory: a pull request that only adds a page ends with a green job and shows the page for review', async (t) => {
  for (const expected of [null, DECLARED]) {
    const run = await actionRun(t, 'advisory', { expected, added: ['seasons-html'] });
    assert.match(run.diff.out, /✓ determinism proven — base self-checked, head replayed/);
    assert.equal(run.state, 'STYLE_REVIEW_REQUIRED', run.diff.out);
    assert.equal(run.jobFailed, false);
    assert.equal(run.status, 'success');
    assert.match(run.comment, /🆕 \*\*1 new surface\*\* with no baseline to compare: `seasons-html @ 1280`/);
    assert.doesNotMatch(run.comment, VAGUE_FOOTER);
  }
});

test('advisory: a pull request that adds one page and removes another ends with a green job', async (t) => {
  const run = await actionRun(t, 'advisory', { added: ['seasons-html'], removed: ['about-html'] });
  assert.equal(run.state, 'STYLE_REVIEW_REQUIRED', run.diff.out);
  assert.equal(run.jobFailed, false);
  assert.match(run.comment, /🆕 \*\*1 new surface\*\*/);
  assert.match(run.comment, /🗑️ \*\*1 removed surface\*\*/);
  assert.doesNotMatch(run.comment, VAGUE_FOOTER);
});

test('certify: a new page still fails the job, and the last line names it and the one thing to do', async (t) => {
  const run = await actionRun(t, 'certify', { expected: DECLARED, added: ['seasons-html'] });
  assert.equal(run.state, 'STYLE_REVIEW_REQUIRED', run.diff.out);
  assert.equal(run.jobFailed, true, 'certify mode fails on any new surface');
  assert.equal(
    run.footer,
    formatSurfaceNewsFooter({ added: ['seasons-html'], removed: [] }, { mode: 'certify', statusContext: 'StyleProof' }),
  );
  assert.equal(
    run.footer,
    '_`seasons-html` is new in this pull request, so certify mode fails this job: to accept it, rebuild the map with `styleproof-map` and rerun the report._',
  );
  assert.doesNotMatch(run.comment, VAGUE_FOOTER);
});

test('review-gate: a new page still needs approval, and the last line names it and the one thing to do', async (t) => {
  const run = await actionRun(t, 'review-gate', { expected: DECLARED, added: ['seasons-html'] });
  assert.equal(run.state, 'STYLE_REVIEW_REQUIRED', run.diff.out);
  assert.equal(run.status, 'failure', 'the StyleProof status stays red until approved');
  assert.equal(run.approvable, true);
  assert.match(run.comment, /- \[ \] \*\*Approve all changes\*\*/);
  assert.equal(
    run.footer,
    '_`seasons-html` is new in this pull request: review it in the report, then tick **Approve all changes** to turn the **StyleProof** check green (write access required, and not the pull request author)._',
  );
  assert.doesNotMatch(run.comment, VAGUE_FOOTER);
});

test('a new page whose live capture has no passed repeat capture still fails, in every mode', async (t) => {
  for (const mode of ['advisory', 'certify', 'review-gate']) {
    const run = await actionRun(t, mode, { expected: DECLARED, added: ['seasons-html'], selfChecked: false });
    assert.match(run.diff.out, /✗ determinism NOT proven — base self-checked, head unproven/, mode);
    assert.equal(run.state, 'CERTIFICATION_FAILED', mode);
    assert.equal(run.jobFailed, true, mode);
    assert.equal(run.reportJson.surfaceNews, undefined, mode);
  }
});

// The footers StyleProof wrote before #1603 for a run with reviewable changes.
const footers = {
  advisory:
    '_Advisory-only mode: StyleProof is advisory for this repository. Review the changed or new surfaces in the report; the **StyleProof** check remains green._',
  certify:
    '_Certify mode: the report shows changed or new surfaces, so the certify gate fails this job. Review them; to accept, rebuild the map with `styleproof-map` and rerun the report._',
  'review-gate':
    '_Tick **Approve all changes** to turn the **StyleProof** check green — write access required, and not the pull request author. One tick signs off every changed or new surface. A new push that changes styles or surfaces re-opens it._',
};

// Passes on the code before #1603 too: it pins that a run with no new or removed page is unchanged.
test('without a new or removed page nothing changes: same state, job, footer, and no surfaceNews', async (t) => {
  for (const [mode, footer] of Object.entries(footers)) {
    const run = await actionRun(t, mode, { expected: PAGES, headColor: 'blue' });
    assert.equal(run.state, 'STYLE_REVIEW_REQUIRED', mode);
    assert.equal(run.jobFailed, mode === 'certify', mode);
    assert.equal(run.footer, footer, mode);
    assert.equal('surfaceNews' in run.reportJson, false, mode);
  }
});

test('a new page alongside a style change is not only news: certify keeps its generic footer', async (t) => {
  const mixed = await actionRun(t, 'certify', { expected: DECLARED, added: ['seasons-html'], headColor: 'blue' });
  assert.equal(mixed.footer, footers.certify);
  assert.equal('surfaceNews' in mixed.reportJson, false);
});

// ── which runs are only surface news ─────────────────────────────────────────

const newSurface = (surface) => ({ surface, missing: 'before', classification: 'genuinely-new' });

const quietDiff = (surfaces, extra = {}) => ({
  surfaces,
  reviewableCounts: { dom: 0, style: 0, state: 0 },
  inventory: null,
  volatility: { headOnly: [], baseOnly: [], documentRoot: [] },
  ...extra,
});

test('only surface news: new and removed surfaces, widths folded, everything else disqualifies', () => {
  assert.deepEqual(
    onlySurfaceNews(
      quietDiff([
        newSurface('seasons-html@1280'),
        newSurface('seasons-html@390'),
        { surface: 'about-html@1280', missing: 'after' },
      ]),
    ),
    { added: ['seasons-html'], removed: ['about-html'] },
  );
  assert.equal(onlySurfaceNews(quietDiff([])), null, 'nothing new or gone');
  assert.equal(
    onlySurfaceNews(
      quietDiff([{ surface: 'seasons-html@1280', missing: 'before', classification: 'baseline-repair-debt' }]),
    ),
    null,
    'a failed baseline capture is repair, not a new page',
  );

  for (const extra of [
    { reviewableCounts: { dom: 0, style: 1, state: 0 } },
    { elevatedVisibleStructure: 1 },
    { elevatedNavigableChromeAdds: 1 },
    { inventory: { added: ['route:/seasons'], removed: [] } },
    { volatility: { headOnly: [], baseOnly: ['body > main'], documentRoot: [] } },
    { reach: { blocking: 1 } },
  ]) {
    assert.equal(onlySurfaceNews(quietDiff([newSurface('seasons-html@1280')], extra)), null, JSON.stringify(extra));
  }

  assert.equal(
    onlySurfaceNews(quietDiff([newSurface('seasons-html@1280'), { surface: 'index@1280', missing: undefined }])),
    null,
    'a changed paired surface is other news',
  );
});

test('the footer names every new and gone surface in one plain sentence', () => {
  const certify = (added, removed) =>
    formatSurfaceNewsFooter({ added, removed }, { mode: 'certify', statusContext: 'StyleProof' });

  assert.equal(
    certify(['a', 'b'], ['c']),
    '_`a` and `b` are new and `c` is gone in this pull request, so certify mode fails this job: to accept them, rebuild the map with `styleproof-map` and rerun the report._',
  );
  assert.match(certify(['a', 'b', 'c', 'd', 'e', 'f', 'g'], []), /^_`a`, `b`, `c`, `d`, `e` and 2 more are new in/);
});
