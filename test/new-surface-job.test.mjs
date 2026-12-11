// #1603: a pull request that adds a page or story. The head capture has no base recording to
// replay for it, so it runs live and proves itself with its own repeat capture (the map is stamped
// `selfChecked`). Before, any live head map made determinism "unproven", so the job failed in every
// mode with the generic "evidence is incomplete" footer. Now: advisory mode ends green and shows the
// new page; certify and review-gate mode still hold it until it is accepted, and the comment's last
// line names it and says what to do. A width added or dropped on a page both sides have is never
// named as a new or gone page. A live map with no passed repeat capture still fails.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { resolveBundleConfidence } from '../dist/confidence-ledger.js';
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
const DECLARED = [...PAGES, 'seasons-html'];
const at1280 = (pages) => pages.map((key) => `${key}@1280`);

const map = (color, metadata) =>
  JSON.stringify({
    defaults: {},
    elements: { 'body > a': { tag: 'a', cls: 'btn', style: { color } } },
    states: {},
    ...(metadata ? { metadata } : {}),
  });

/**
 * Base and head bundles as `styleproof-ci` leaves them: the base recorded and self-checked, the head
 * replayed from it. `base` and `head` list capture keys (`<page>@<width>`). A head capture with no
 * base capture of the same key had no recording, so it ran live; `stamp` is the `selfChecked` value
 * its own repeat capture left (`null`: none, as on bundles captured before #1603). `replayed` lists
 * head-only captures that replayed all the same (a new popup on a page with a recording), and `popups`
 * maps a popup's capture key to its page.
 */
function bundles(t, { expected = null, base, head, headColor = 'red', stamp = true, replayed = [], popups = {} }) {
  const dir = mkTmp('styleproof-new-surface-');
  t.after(() => rmTmp(dir));
  const recorded = new Set(base);

  for (const [side, captures] of [
    ['base', base],
    ['head', head],
  ]) {
    const sideDir = path.join(dir, side);
    fs.mkdirSync(sideDir);

    for (const key of captures) {
      const live = side === 'head' && !recorded.has(key) && !replayed.includes(key);
      const liveMetadata = live ? { inputs: 'live', ...(stamp === null ? {} : { selfChecked: stamp }) } : undefined;
      // A popup map names its page, as the runner writes it (`popupMetadata`).
      const popupOf = popups[key];
      const metadata = popupOf
        ? { surfaceKey: popupOf, variantKey: 'popup-01', variantKind: 'popup', ...liveMetadata }
        : liveMetadata;
      fs.writeFileSync(path.join(sideDir, `${key}.json`), map(side === 'head' ? headColor : 'red', metadata));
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

/** Pages added and removed at 1280px, every other page unchanged on both sides. */
const pageChange = ({ added = [], removed = [], ...rest }) => ({
  ...rest,
  base: at1280(PAGES),
  head: at1280([...PAGES.filter((key) => !removed.includes(key)), ...added]),
});

function runCli(bin, args, cwd) {
  try {
    return { code: 0, out: execFileSync('node', [bin, ...args], { encoding: 'utf8', cwd }) };
  } catch (error) {
    return { code: error.status, out: `${error.stdout ?? ''}${error.stderr ?? ''}` };
  }
}

/** Run the Action's literal verdict step on the files the diff and report steps left in `dir`. */
async function runVerdictStep(dir, { mode, changed, base, head }) {
  const script = step('verdict')
    .with.script.replace("'${{ steps.config.outputs.gate-inventory-removals }}'", "'true'")
    .replace("'${{ steps.diff.outputs.changed }}'", `'${changed}'`);

  assert.equal(step('verdict').env.STYLEPROOF_BASELINE_DIR, '${{ inputs.baseline-dir }}');
  assert.equal(step('verdict').env.STYLEPROOF_FRESH_DIR, '${{ inputs.fresh-dir }}');

  const env = {
    GITHUB_ACTION_PATH: root,
    STYLEPROOF_BASE_CAPTURE_FAILED: 'false',
    STYLEPROOF_CERTIFY_GATE: String(mode === 'certify'),
    STYLEPROOF_UNTRUSTED_CAPTURE: 'false',
    STYLEPROOF_ADVISORY_MODE: String(mode === 'advisory'),
    STYLEPROOF_BASELINE_DIR: base,
    STYLEPROOF_FRESH_DIR: head,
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

/** Evaluate a step's literal `if:` expression from action.yml with the given input and output values. */
function stepCondition(name, values) {
  let expression = step(name).if;
  for (const [term, value] of Object.entries(values)) expression = expression.replaceAll(term, `'${value}'`);

  assert.doesNotMatch(expression.replace(/'[^']*'/g, ''), /[a-z]/i, `a term of "${step(name).if}" has no value`);
  const js = expression.replace(/!=/g, '!==').replace(/([^!=])==([^=])/g, '$1===$2');

  return Function(`return (${js});`)();
}

/** The job's own failing steps after the comment: "Fail on diff" and the certification gate. */
function jobFails({ mode, changed, state }) {
  // The Action's defaults: fail-on-diff true, require-approval false.
  const failOnDiff = stepCondition('Fail on diff', {
    'steps.diff.outputs.changed': String(changed),
    'inputs.fail-on-diff': 'true',
    'inputs.require-approval': 'false',
    'inputs.mode': mode,
  });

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
  const { state } = await runVerdictStep(dir, { mode, changed, base, head });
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

const CERTIFY_NEW_PAGE =
  '_`seasons-html` is new in this pull request. Certify mode accepts no difference, so this job fails; the change becomes part of the base once this pull request is merged, and review-gate or advisory mode is the way to let it through inside a pull request._';

const REVIEW_GATE_NEW_PAGE =
  '_`seasons-html` is new in this pull request: review it in the report, then tick **Approve all changes** to turn the **StyleProof** check green (write access required, and not the pull request author)._';

// The footers StyleProof wrote before #1603 for a run with reviewable changes.
const footers = {
  advisory:
    '_Advisory-only mode: StyleProof is advisory for this repository. Review the changed or new surfaces in the report; the **StyleProof** check remains green._',
  certify:
    '_Certify mode: the report shows changed or new surfaces, so the certify gate fails this job. The change becomes part of the base after merge. To allow intended changes in a pull request, use review-gate or advisory mode._',
  'review-gate':
    '_Tick **Approve all changes** to turn the **StyleProof** check green — write access required, and not the pull request author. One tick signs off every changed or new surface. A new push that changes styles or surfaces re-opens it._',
};

test('advisory: a pull request that only adds a page ends with a green job and shows the page for review', async (t) => {
  for (const expected of [null, DECLARED]) {
    const run = await actionRun(t, 'advisory', pageChange({ expected, added: ['seasons-html'] }));
    assert.match(
      run.diff.out,
      /✓ determinism proven — base self-checked, head: 2 replayed, 1 with no recording captured live and self-checked/,
    );
    assert.equal(run.state, 'STYLE_REVIEW_REQUIRED', run.diff.out);
    assert.equal(run.jobFailed, false);
    assert.equal(run.status, 'success');
    assert.match(run.comment, /🆕 \*\*1 new surface\*\* with no baseline to compare: `seasons-html @ 1280`/);
    assert.doesNotMatch(run.comment, VAGUE_FOOTER);
  }
});

test('advisory: a pull request that adds one page and removes another ends with a green job', async (t) => {
  const run = await actionRun(t, 'advisory', pageChange({ added: ['seasons-html'], removed: ['about-html'] }));
  assert.equal(run.state, 'STYLE_REVIEW_REQUIRED', run.diff.out);
  assert.equal(run.jobFailed, false);
  assert.match(run.comment, /🆕 \*\*1 new surface\*\*/);
  assert.match(run.comment, /🗑️ \*\*1 removed surface\*\*/);
  assert.doesNotMatch(run.comment, VAGUE_FOOTER);
});

test('certify: a new page still fails the job, and the last line says certify accepts no difference', async (t) => {
  const run = await actionRun(t, 'certify', pageChange({ expected: DECLARED, added: ['seasons-html'] }));
  assert.equal(run.state, 'STYLE_REVIEW_REQUIRED', run.diff.out);
  assert.equal(run.jobFailed, true, 'certify mode fails on any new surface');
  assert.deepEqual(run.reportJson.surfaceNews, { added: ['seasons-html'], removed: [] });
  assert.equal(run.footer, CERTIFY_NEW_PAGE);
  assert.doesNotMatch(run.footer, /rebuild the map/, 'rebuilding the map accepts nothing in certify mode');
  assert.doesNotMatch(run.comment, VAGUE_FOOTER);
});

test('review-gate: a new page still needs approval, and the last line names it and the tick', async (t) => {
  const run = await actionRun(t, 'review-gate', pageChange({ expected: DECLARED, added: ['seasons-html'] }));
  assert.equal(run.state, 'STYLE_REVIEW_REQUIRED', run.diff.out);
  assert.equal(run.status, 'failure', 'the StyleProof status stays red until approved');
  assert.equal(run.approvable, true);
  assert.match(run.comment, /- \[ \] \*\*Approve all changes\*\*/);
  assert.equal(run.footer, REVIEW_GATE_NEW_PAGE);
  assert.doesNotMatch(run.comment, VAGUE_FOOTER);
});

test('a new page whose live capture has no passed repeat capture still fails, in every mode', async (t) => {
  for (const mode of ['advisory', 'certify', 'review-gate']) {
    const run = await actionRun(t, mode, pageChange({ expected: DECLARED, added: ['seasons-html'], stamp: null }));
    assert.match(run.diff.out, /✗ determinism NOT proven — base self-checked, head unproven/, mode);
    assert.equal(run.state, 'CERTIFICATION_FAILED', mode);
    assert.equal(run.jobFailed, true, mode);
    assert.equal(run.reportJson.surfaceNews, undefined, mode);
  }
});

test('only the exact stamp true counts: a live map stamped "true" or 1 stays unproven', async (t) => {
  for (const stamp of ['true', 1]) {
    const run = await actionRun(t, 'advisory', pageChange({ added: ['seasons-html'], stamp }));
    assert.match(run.diff.out, /✗ determinism NOT proven — base self-checked, head unproven/, String(stamp));
    assert.equal(run.state, 'CERTIFICATION_FAILED', String(stamp));
    assert.equal(run.reportJson.confidence.counts['unproven-determinism'], 1, String(stamp));
  }
});

test('the confidence summary counts a stamped live capture as captured, not unproven', async (t) => {
  const run = await actionRun(t, 'advisory', pageChange({ expected: DECLARED, added: ['seasons-html'] }));
  assert.equal(run.reportJson.confidence.counts['unproven-determinism'], 0);
  assert.equal(run.reportJson.confidence.counts.captured, 3);
  assert.equal(run.reportJson.confidence.completeness, 'complete');

  const { head } = bundles(t, pageChange({ expected: DECLARED, added: ['seasons-html'] }));
  const statuses = Object.fromEntries(resolveBundleConfidence(head).entries.map((e) => [e.surface, e.status]));
  assert.deepEqual(statuses, { 'about-html': 'captured', index: 'captured', 'seasons-html': 'captured' });
});

// Passes on the code before #1603 too: it pins that a run with no new or removed page is unchanged.
test('without a new or removed page nothing changes: same state, job, footer, and no surfaceNews', async (t) => {
  for (const [mode, footer] of Object.entries(footers)) {
    const run = await actionRun(t, mode, pageChange({ expected: PAGES, headColor: 'blue' }));
    assert.equal(run.state, 'STYLE_REVIEW_REQUIRED', mode);
    assert.equal(run.jobFailed, mode === 'certify', mode);
    assert.equal(run.footer, footer, mode);
    assert.equal('surfaceNews' in run.reportJson, false, mode);
    assert.match(run.diff.out, /✓ determinism proven — base self-checked, head replayed\n/, mode);
  }
});

// Passes on the code before #1603 too: every head capture has a recording, so nothing changes.
test('a pull request that only removes a page keeps the footer and report.json it had', async (t) => {
  for (const [mode, footer] of Object.entries(footers)) {
    const run = await actionRun(t, mode, pageChange({ expected: ['index'], removed: ['about-html'] }));
    assert.equal(run.state, 'STYLE_REVIEW_REQUIRED', `${mode}\n${run.diff.out}`);
    assert.equal(run.jobFailed, mode === 'certify', mode);
    assert.equal(run.footer, footer, mode);
    assert.equal('surfaceNews' in run.reportJson, false, mode);
  }
});

test('a new page alongside a style change is not only news: certify keeps its generic footer', async (t) => {
  const mixed = await actionRun(
    t,
    'certify',
    pageChange({ expected: DECLARED, added: ['seasons-html'], headColor: 'blue' }),
  );
  assert.equal(mixed.footer, footers.certify);
  assert.equal('surfaceNews' in mixed.reportJson, false);
});

// ── a width added or dropped on a page both sides have ──────────────────────

const WIDTHS = (pages, widths) => pages.flatMap((key) => widths.map((width) => `${key}@${width}`));

// Case A: a new breakpoint band on one page adds one width of it.
const CASE_A = {
  expected: PAGES,
  base: WIDTHS(PAGES, [360, 601]),
  head: [...WIDTHS(PAGES, [360, 601]), 'index@1000'],
};

// Case B: a breakpoint added everywhere: every width changes, no page is added or removed.
const CASE_B = { expected: PAGES, base: WIDTHS(PAGES, [1280]), head: WIDTHS(PAGES, [360, 601]) };

for (const [name, fixture] of [
  ['one new width of a page both sides have (case A)', CASE_A],
  ['a breakpoint added, every width changes (case B)', CASE_B],
]) {
  test(`${name}: no page is named new or gone, and every footer is main's`, async (t) => {
    for (const [mode, footer] of Object.entries(footers)) {
      const run = await actionRun(t, mode, fixture);
      assert.equal(run.state, 'STYLE_REVIEW_REQUIRED', `${mode}\n${run.diff.out}`);
      assert.equal('surfaceNews' in run.reportJson, false, mode);
      assert.equal(run.footer, footer, mode);
      assert.doesNotMatch(run.comment, /is new in this pull request|is gone in this pull request/, mode);
    }
  });
}

test('the determinism line says how many head captures ran live (cases A and B)', async (t) => {
  const a = await actionRun(t, 'advisory', CASE_A);
  assert.match(
    a.diff.out,
    /✓ determinism proven — base self-checked, head: 4 replayed, 1 with no recording captured live and self-checked/,
  );
  const b = await actionRun(t, 'advisory', CASE_B);
  assert.match(
    b.diff.out,
    /✓ determinism proven — base self-checked, head: 0 replayed, 4 with no recording captured live and self-checked/,
  );
});

test('a wholly new page plus a new width of an existing page: only the new page is named', async (t) => {
  const mixed = {
    expected: DECLARED,
    base: WIDTHS(PAGES, [360, 601]),
    head: [...WIDTHS(PAGES, [360, 601]), 'index@1000', ...WIDTHS(['seasons-html'], [360, 601])],
  };
  for (const [mode, footer] of [
    ['certify', CERTIFY_NEW_PAGE],
    ['review-gate', REVIEW_GATE_NEW_PAGE],
  ]) {
    const run = await actionRun(t, mode, mixed);
    assert.deepEqual(run.reportJson.surfaceNews, { added: ['seasons-html'], removed: [] }, mode);
    assert.equal(run.footer, footer, mode);
  }
});

test('a wholly new page plus a width dropped from an existing page: nothing is named gone', async (t) => {
  const run = await actionRun(t, 'review-gate', {
    expected: DECLARED,
    base: WIDTHS(PAGES, [360, 601]),
    head: ['about-html@360', 'about-html@601', 'index@360', 'seasons-html@360'],
  });
  assert.deepEqual(run.reportJson.surfaceNews, { added: ['seasons-html'], removed: [] });
  assert.equal(run.footer, REVIEW_GATE_NEW_PAGE);
});

// A popup's capture key is its own surface, so a popup the base never had is named as new, also
// when its page is on both sides and every head capture replays: the pull request then differs from
// main in surfaceNews and in the certify and review-gate last lines (#1604 review).
test('a new popup on a page both sides have, every capture replayed, is named as new', async (t) => {
  const fixture = {
    expected: PAGES,
    base: at1280(PAGES),
    head: [...at1280(PAGES), 'index-popup-01@1280'],
    replayed: ['index-popup-01@1280'],
    popups: { 'index-popup-01@1280': 'index' },
  };
  const named = (mode) =>
    formatSurfaceNewsFooter({ added: ['index-popup-01'], removed: [] }, { mode, statusContext: 'StyleProof' });

  for (const [mode, footer] of [
    ['advisory', footers.advisory],
    ['certify', named('certify')],
    ['review-gate', named('review-gate')],
  ]) {
    const run = await actionRun(t, mode, fixture);
    assert.match(run.diff.out, /✓ determinism proven — base self-checked, head replayed\n/, mode);
    assert.equal(run.state, 'STYLE_REVIEW_REQUIRED', `${mode}\n${run.diff.out}`);
    assert.equal(run.jobFailed, mode === 'certify', mode);
    assert.deepEqual(run.reportJson.surfaceNews, { added: ['index-popup-01'], removed: [] }, mode);
    assert.equal(run.footer, footer, mode);
  }
  assert.match(named('review-gate'), /^_`index-popup-01` is new in this pull request: review it in the report/);
});

test('a new popup on a new page is named next to its page', async (t) => {
  const run = await actionRun(t, 'certify', {
    expected: DECLARED,
    base: at1280(PAGES),
    head: [...at1280(DECLARED), 'seasons-html-popup-01@1280'],
    popups: { 'seasons-html-popup-01@1280': 'seasons-html' },
  });
  assert.deepEqual(run.reportJson.surfaceNews, { added: ['seasons-html', 'seasons-html-popup-01'], removed: [] });
  assert.match(run.footer, /^_`seasons-html` and `seasons-html-popup-01` are new in this pull request\. Certify mode/);
});

test('a wholly new page at several widths is named once', async (t) => {
  const run = await actionRun(t, 'certify', {
    expected: DECLARED,
    base: WIDTHS(PAGES, [360, 601]),
    head: WIDTHS(DECLARED, [360, 601]),
  });
  assert.deepEqual(run.reportJson.surfaceNews, { added: ['seasons-html'], removed: [] });
  assert.equal(run.footer, CERTIFY_NEW_PAGE);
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

const PAGE_SETS = { base: ['about-html', 'index'], head: ['index', 'seasons-html'] };

test('only surface news: wholly new and gone pages, widths folded, everything else disqualifies', () => {
  assert.deepEqual(
    onlySurfaceNews(
      quietDiff([
        newSurface('seasons-html@1280'),
        newSurface('seasons-html@390'),
        { surface: 'about-html@1280', missing: 'after' },
      ]),
      PAGE_SETS,
    ),
    { added: ['seasons-html'], removed: ['about-html'] },
  );
  assert.equal(onlySurfaceNews(quietDiff([]), PAGE_SETS), null, 'nothing new or gone');
  assert.equal(
    onlySurfaceNews(quietDiff([{ surface: 'about-html@1280', missing: 'after' }]), PAGE_SETS),
    null,
    'a page only removed keeps the comment it had',
  );
  assert.deepEqual(
    onlySurfaceNews(
      quietDiff([newSurface('seasons-html@1280'), { surface: 'index@601', missing: 'after' }]),
      PAGE_SETS,
    ),
    { added: ['seasons-html'], removed: [] },
    'a width dropped from a page the head still has is not a gone page',
  );
  assert.equal(
    onlySurfaceNews(quietDiff([newSurface('index@1000')]), PAGE_SETS),
    null,
    'a new width of a page both sides have is not a new page',
  );
  assert.equal(
    onlySurfaceNews(
      quietDiff([{ surface: 'seasons-html@1280', missing: 'before', classification: 'baseline-repair-debt' }]),
      PAGE_SETS,
    ),
    null,
    'a failed baseline capture is repair, not a new page',
  );

  for (const extra of [
    { reviewableCounts: { dom: 1, style: 0, state: 0 } },
    { reviewableCounts: { dom: 0, style: 1, state: 0 } },
    { reviewableCounts: { dom: 0, style: 0, state: 1 } },
    { elevatedVisibleStructure: 1 },
    { elevatedNavigableChromeAdds: 1 },
    { inventory: { added: ['route:/seasons'], removed: [] } },
    { inventory: { added: [], removed: ['route:/about'] } },
    { volatility: { headOnly: [], baseOnly: ['body > main'], documentRoot: [] } },
    { reach: { blocking: 1 } },
  ]) {
    assert.equal(
      onlySurfaceNews(quietDiff([newSurface('seasons-html@1280')], extra), PAGE_SETS),
      null,
      JSON.stringify(extra),
    );
  }

  assert.equal(
    onlySurfaceNews(
      quietDiff([newSurface('seasons-html@1280'), { surface: 'index@1280', missing: undefined }]),
      PAGE_SETS,
    ),
    null,
    'a changed paired surface is other news',
  );
});

test('the footer names every new and gone page in plain words', () => {
  const certify = (added, removed) =>
    formatSurfaceNewsFooter({ added, removed }, { mode: 'certify', statusContext: 'StyleProof' });

  assert.equal(
    certify(['a', 'b'], ['c']),
    '_`a` and `b` are new and `c` is gone in this pull request. Certify mode accepts no difference, so this job fails; the change becomes part of the base once this pull request is merged, and review-gate or advisory mode is the way to let them through inside a pull request._',
  );
  assert.match(certify(['a', 'b', 'c', 'd', 'e', 'f', 'g'], []), /^_`a`, `b`, `c`, `d`, `e` and 2 more are new in/);
});

test('the failing certify step explains how to handle an intentional change', () => {
  const result = spawnSync('bash', ['-c', step('Fail on diff').run], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /accepts no difference.*part of the base after merge.*review-gate or advisory/);
  assert.doesNotMatch(result.stderr, /rebuild the map/);
});
