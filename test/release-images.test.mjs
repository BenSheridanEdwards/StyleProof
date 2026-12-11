// Release storage (#1592): the images the pull request comment shows live on one shared
// pre-release of the project. These tests run the literal Action steps and the module against a
// fake GitHub that keeps the release's state, the way GitHub answers each call.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { runActionComment } from './action-comment-harness.mjs';
import { makeMap, mkTmp, rmTmp, writeCapture } from './helpers.mjs';
import { reportCommentSummary } from '../dist/report-comment.js';
import { generateStructuralStyleMapReportForTesting as generateStyleMapReport } from '../dist/report.js';
import {
  RELEASE_ASSET_LIMIT,
  attachReleaseImages,
  pruneReleaseImages,
  releaseImageBase,
  releaseImagePrefix,
  releaseImagesFallbackLine,
} from '../dist/release-images.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const actionYml = fs.readFileSync(path.join(root, 'action.yml'), 'utf8');
const nativeRequire = createRequire(import.meta.url);
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

const MARKER = '<!-- styleproof-report -->';
const repo = { owner: 'BenSheridanEdwards', repo: 'StyleProof' };
const repository = `${repo.owner}/${repo.repo}`;
const DOWNLOAD = `https://github.com/${repository}/releases/download/styleproof-images/`;
const run = { prNumber: 42, runId: '9001', runAttempt: '1', marker: MARKER };
const BASE = releaseImageBase({ ...run, repository });
const PREFIX = releaseImagePrefix(run);
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

const SECTION_REPORT = [
  '## 🗺️ StyleProof report',
  '',
  '**1 change to review** on `shop` at 1280px wide: 2 elements.',
  '',
  '## Changes',
  '',
  '### Card titles',
  '',
  '<!-- styleproof-section shop · 1280 -->',
  '',
  'Both card titles (Lamp, Chair) change text colour from dark indigo to dark red.',
  '',
  '<img src="crops/shop-1-where.png" alt="Where" width="520"><br><sub>Where: 2 card titles on shop @ 1280</sub>',
  '',
  '| Before | After |',
  '| --- | --- |',
  '| <img src="crops/shop-1-before.png" alt="Before" width="400"> | <img src="crops/shop-1-after.png" alt="After" width="400"> |',
  '<!-- styleproof-section-end -->',
  '',
].join('\n');
const SHOWN = ['shop-1-where.png', 'shop-1-before.png', 'shop-1-after.png'];

const pngBytes = () => {
  const png = new PNG({ width: 2, height: 2 });
  png.data.fill(200);
  return PNG.sync.write(png);
};

/** A report directory as the Action leaves it: report.md, report.json and the crops. */
function reportDirectory(t, { crops = [...SHOWN, 'shop-1-unused.png'], notPng = [] } = {}) {
  const workdir = mkTmp('styleproof-release-images-');
  t.after(() => rmTmp(workdir));
  const dir = path.join(workdir, 'styleproof-report');
  fs.mkdirSync(path.join(dir, 'crops'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'report.md'), SECTION_REPORT);
  fs.writeFileSync(path.join(dir, 'report.json'), '{}');
  for (const crop of crops) {
    fs.writeFileSync(path.join(dir, 'crops', crop), notPng.includes(crop) ? 'not an image' : pngBytes());
  }
  return { workdir, reportDir: dir };
}

const httpError = (status, message) => Object.assign(new Error(message), { status });
/** The run receipt the comment step writes into every comment body. */
const receipt = (runId, runAttempt = '1') => `<!-- styleproof-run-id:${runId} run-attempt:${runAttempt} -->`;

/** GitHub's release, tag and pull-request calls over one shared state. */
function fakeGitHub({ release = false, tag = release, assets = [], open = [42], comments = [], failures = {} } = {}) {
  let clock = 0;
  const state = {
    release: release ? { id: 1 } : null,
    tag,
    commits: [],
    refs: [],
    releases: [],
    assets: assets.map((asset, index) => ({ id: 10_000 + index, ...asset })),
    uploads: [],
    deleted: [],
    calls: 0,
  };
  let nextId = 1;
  const fail = (name) => {
    state.calls += 1;
    const failure = typeof failures[name] === 'function' ? failures[name]() : failures[name];
    if (failure) throw failure;
  };
  const rest = {
    repos: {
      getReleaseByTag: async ({ tag }) => {
        fail('getReleaseByTag');
        if (tag === 'styleproof-images' && state.release) return { data: state.release };
        throw httpError(404, 'Not Found');
      },
      createRelease: async (parameters) => {
        fail('createRelease');
        if (state.release) throw httpError(422, 'Validation Failed: already_exists');
        state.releases.push(parameters);
        state.release = { id: 1 };
        return { data: state.release };
      },
      listReleaseAssets: async () => ({ data: state.assets.map((asset) => ({ ...asset })) }),
      uploadReleaseAsset: async (parameters) => {
        fail('uploadReleaseAsset');
        if (state.assets.some((asset) => asset.name === parameters.name)) throw httpError(422, 'already_exists');
        if (state.assets.length >= RELEASE_ASSET_LIMIT) throw httpError(422, 'too many assets');
        clock += 1;
        const asset = {
          id: nextId++,
          name: parameters.name,
          created_at: `2026-12-10T00:00:${String(clock).padStart(2, '0')}Z`,
          headers: parameters.headers,
          data: parameters.data,
        };
        state.assets.push(asset);
        state.uploads.push(asset);
        return { data: asset };
      },
      deleteReleaseAsset: async ({ asset_id: id }) => {
        state.calls += 1;
        const at = state.assets.findIndex((asset) => asset.id === id);
        if (at < 0) throw httpError(404, 'Not Found');
        state.deleted.push(state.assets[at].name);
        state.assets.splice(at, 1);
        return {};
      },
    },
    git: {
      createCommit: async (parameters) => {
        fail('createCommit');
        state.commits.push(parameters);
        return { data: { sha: 'e'.repeat(40) } };
      },
      createRef: async (parameters) => {
        fail('createRef');
        if (state.tag) throw httpError(422, 'Reference already exists');
        state.tag = true;
        state.refs.push(parameters);
        return {};
      },
    },
    pulls: { list: async () => ({ data: open.map((number) => ({ number })) }) },
    issues: { listComments: async () => ({ data: comments }) },
  };
  return { state, github: { paginate: async (route, parameters) => (await route(parameters)).data, rest } };
}

const attach = (github, options = {}) =>
  attachReleaseImages({
    ...run,
    github,
    repo,
    comment: reportCommentSummary(SECTION_REPORT, { imageBase: options.imageBase ?? BASE }),
    imageBase: options.imageBase ?? BASE,
    cropsDir: options.cropsDir,
    sleep: async () => {},
    ...options,
  });

const releaseComment = (t, fake, options = {}) => {
  const { workdir, reportDir } = reportDirectory(t, options);
  return runActionComment({
    reportDir,
    workdir,
    mode: 'review-gate',
    trustState: 'STYLE_REVIEW_REQUIRED',
    storage: 'release',
    releaseApi: fake.github.rest,
    event: options.event,
    warnings: options.warnings,
  });
};

test('release storage: the comment shows each change’s before, after and Where from the images release', async (t) => {
  const fake = fakeGitHub();
  const body = await releaseComment(t, fake);

  for (const file of SHOWN) assert.ok(body.includes(`<img src="${BASE}${file}"`), `${file} in ${body}`);
  assert.match(BASE, /^https:\/\/github\.com\/BenSheridanEdwards\/StyleProof\/releases\/download\/styleproof-images\//);
  assert.doesNotMatch(body, /\?raw=1|src="crops\/|The crops are in the full report\.|could not add/);
  // The full report is still the artifact, bound by its digest and expiry, exactly as artifact storage.
  assert.equal(body.split(`https://github.com/${repository}/actions/runs/9001/artifacts/4451`).length - 1, 1);
  assert.match(body, /<!-- styleproof-artifact-digest:sha256:d{64} -->/);
  assert.match(body, /_The report artifact expires 30 days after upload\._/);
  assert.match(body, /- \[ \] \*\*Approve all changes\*\*/);

  // Only the images the comment shows, under this run's names, as PNGs.
  assert.deepEqual(
    fake.state.uploads.map((asset) => asset.name),
    SHOWN.map((file) => `${PREFIX}${file}`),
  );
  for (const asset of fake.state.uploads) assert.equal(asset.headers['content-type'], 'image/png');
});

/**
 * A real visual-first report as the Action leaves it, for a button restyled under a heading: the
 * crop's top edge moves to the plain gap below the heading (#1593), so the crop is 320 x 168.
 */
function realReportDirectory(t) {
  const workdir = mkTmp('styleproof-release-real-');
  t.after(() => rmTmp(workdir));
  const button = 'body > main:nth-child(1) > a:nth-child(2)';
  for (const [side, rgb] of [
    ['before', [37, 99, 235]],
    ['after', [124, 58, 237]],
  ]) {
    const png = new PNG({ width: 800, height: 600 });
    const fill = ([x0, y0, w, h], color) => {
      for (let y = y0; y < y0 + h; y++)
        for (let x = x0; x < x0 + w; x++) png.data.set([...color, 255], (y * 800 + x) * 4);
    };
    fill([0, 0, 800, 600], [255, 255, 255]);
    fill([200, 170, 240, 30], [20, 20, 20]);
    fill([300, 260, 96, 36], rgb);
    const map = makeMap({
      elements: {
        'body > main:nth-child(1)': { tag: 'main', cls: 'hero', rect: [0, 0, 800, 600] },
        [button]: {
          tag: 'a',
          cls: 'btn',
          text: 'Get started',
          rect: [300, 260, 96, 36],
          style: { 'background-color': `rgb(${rgb.join(', ')})` },
        },
      },
    });
    writeCapture(path.join(workdir, side), 'home@800', map, PNG.sync.write(png));
  }
  const reportDir = path.join(workdir, 'styleproof-report');
  generateStyleMapReport({
    beforeDir: path.join(workdir, 'before'),
    afterDir: path.join(workdir, 'after'),
    outDir: reportDir,
    layout: 'visual-first',
  });
  return { workdir, reportDir };
}

test('release storage: a crop sized by its own content is shown at its width from the release, and cleanup keeps it', async (t) => {
  const { workdir, reportDir } = realReportDirectory(t);
  const fake = fakeGitHub();
  const body = await runActionComment({
    reportDir,
    workdir,
    mode: 'review-gate',
    trustState: 'STYLE_REVIEW_REQUIRED',
    storage: 'release',
    releaseApi: fake.github.rest,
  });

  // Every image comes from this run's release names, with the width its own PNG has (capped at 340).
  const images = [...body.matchAll(/<img src="([^"]+)" width="(\d+)"/g)];
  const pair = images.filter(([, src]) => /-(?:before|after)\.png$/.test(src));
  assert.equal(pair.length, 2, body);
  for (const [, src, width] of images) {
    assert.ok(src.startsWith(BASE), src);
    const png = PNG.sync.read(fs.readFileSync(path.join(reportDir, 'crops', src.slice(BASE.length))));
    if (pair.some(([, own]) => own === src)) {
      assert.deepEqual([png.width, png.height], [320, 168], 'the crop the snap framed');
      assert.equal(Number(width), png.width, `${src} is shown at its own width`);
    }
  }
  assert.doesNotMatch(body, /\?raw=1|src="crops\//);
  // What was uploaded is exactly what the comment shows, under this run's names.
  const shown = images.map(([, src]) => src.slice(BASE.length));
  assert.deepEqual(
    fake.state.uploads.map((asset) => asset.name),
    shown.map((file) => `${PREFIX}${file}`),
  );

  // The cleanup step reads those names back from the live comment: it keeps every image the comment
  // shows and removes only an older run's.
  const older = `${releaseImagePrefix({ ...run, runId: '8000' })}home-800-1-before.png`;
  const later = fakeGitHub({
    release: true,
    assets: [...fake.state.uploads.map((asset) => ({ name: asset.name })), { name: older }],
    comments: [{ body, user: { type: 'Bot' } }],
  });
  assert.deepEqual(await runPruneStep(later), []);
  assert.deepEqual(later.state.deleted, [older]);
});

test('release storage: the shared pre-release is made once, on a tag that sits on no branch', async (t) => {
  const fake = fakeGitHub();
  await releaseComment(t, fake);
  assert.deepEqual(fake.state.commits, [
    { ...repo, message: 'StyleProof report images', tree: EMPTY_TREE, parents: [] },
  ]);
  assert.deepEqual(fake.state.refs, [{ ...repo, ref: 'refs/tags/styleproof-images', sha: 'e'.repeat(40) }]);
  assert.equal(fake.state.releases.length, 1);
  const [release] = fake.state.releases;
  assert.equal(release.tag_name, 'styleproof-images');
  assert.equal(release.prerelease, true);
  assert.equal(release.draft, false);
  assert.equal(release.make_latest, 'false');
  assert.equal(release.name, 'StyleProof report images');
  // A reader of the Releases page learns what it is, who manages it, and that deleting it is safe.
  assert.match(release.body, /^The before and after images in StyleProof's pull request comments\./);
  assert.match(release.body, /StyleProof manages this pre-release/);
  assert.match(release.body, /Deleting it is safe: it only removes the images from older comments\./);

  // The next run reuses it.
  const again = fakeGitHub({ release: true });
  await releaseComment(t, again);
  assert.equal(again.state.commits.length + again.state.refs.length + again.state.releases.length, 0);
  assert.equal(again.state.uploads.length, SHOWN.length);
});

test('release storage: two runs that create the pre-release at once both end with their images', async (t) => {
  const { reportDir } = reportDirectory(t);
  const fake = fakeGitHub({ open: [42, 43] });
  const other = { ...run, prNumber: 43, runId: '9002' };
  const otherBase = releaseImageBase({ ...other, repository });
  const results = await Promise.all([
    attach(fake.github, { cropsDir: path.join(reportDir, 'crops') }),
    attach(fake.github, { ...other, imageBase: otherBase, cropsDir: path.join(reportDir, 'crops') }),
  ]);
  assert.deepEqual(results, [{ attached: 3 }, { attached: 3 }]);
  assert.equal(fake.state.releases.length, 1);
  assert.equal(fake.state.refs.length, 1);
  for (const prefix of [PREFIX, releaseImagePrefix(other)]) {
    for (const file of SHOWN) assert.ok(fake.state.assets.some((asset) => asset.name === `${prefix}${file}`));
  }

  // Each then removes only its own older images: both comments keep working.
  const comment = (base, identity) => [
    { body: `${MARKER}\n<img src="${base}shop-1-before.png">\n${receipt(identity.runId)}`, user: { type: 'Bot' } },
  ];
  for (const [identity, base] of [
    [run, BASE],
    [other, otherBase],
  ]) {
    fake.github.rest.issues.listComments = async () => ({ data: comment(base, identity) });
    await pruneReleaseImages({ ...identity, github: fake.github, repo });
  }
  for (const prefix of [PREFIX, releaseImagePrefix(other)]) {
    assert.ok(
      fake.state.assets.some((asset) => asset.name === `${prefix}shop-1-before.png`),
      prefix,
    );
  }
});

const FALLBACKS = [
  ['a read-only token', { createCommit: httpError(403, 'Resource not accessible by integration') }, 'read-only'],
  ['a tag rule', { createRef: httpError(422, 'Repository rule violations found') }, 'blocked'],
  ['a failed upload', { uploadReleaseAsset: httpError(502, 'Bad Gateway') }, 'failed'],
];

for (const [cause, failures, reason] of FALLBACKS) {
  test(`release storage: ${cause} posts artifact storage’s comment plus one line, and never fails the job`, async (t) => {
    const fake = fakeGitHub({ failures });
    const body = await releaseComment(t, fake);
    assert.doesNotMatch(body, /<img|releases\/download/);
    assert.match(body, /^The crops are in the full report\.$/m);
    const line = releaseImagesFallbackLine(reason);
    assert.equal(body.split(line).length - 1, 1, body);
    assert.match(body, /<!-- styleproof-artifact-digest:sha256:d{64} -->/);
  });
}

test('release storage: an existing pre-release with a read-only token says what to grant', async (t) => {
  const fake = fakeGitHub({
    release: true,
    failures: { uploadReleaseAsset: httpError(403, 'Resource not accessible by integration') },
  });
  const body = await releaseComment(t, fake);
  assert.ok(body.includes(releaseImagesFallbackLine('read-only')));
  assert.match(releaseImagesFallbackLine('read-only'), /`contents: write`/);
});

const READ_ONLY = { createCommit: httpError(403, 'Resource not accessible by integration') };
const pullRequestRun = (headRepository, actor = 'contributor') => ({
  eventName: 'pull_request',
  actor,
  payload: { pull_request: { head: { repo: headRepository === null ? null : { full_name: headRepository } } } },
});
const SPLIT_FIX = 'Run `styleproof-init --upgrade --workflow split` to show them here.';

for (const [cause, event] of [
  ['a fork pull request', pullRequestRun('someone/StyleProof')],
  ['a deleted fork', pullRequestRun(null)],
  ['a Dependabot pull request', pullRequestRun(repository, 'dependabot[bot]')],
]) {
  test(`release storage: ${cause}'s read-only token names the split layout, not a permission`, async (t) => {
    const warnings = [];
    const body = await releaseComment(t, fakeGitHub({ failures: READ_ONLY }), { event, warnings });
    const line = releaseImagesFallbackLine('read-only', { readOnlyRun: true });
    assert.equal(body.split(line).length - 1, 1, body);
    assert.match(
      line,
      /a fork or Dependabot pull request's workflow a read-only token, whatever the workflow asks for/,
    );
    assert.ok(line.includes(SPLIT_FIX), line);
    assert.doesNotMatch(body, /contents: write/);
    // The run cannot post the comment, so the job output carries the same line.
    assert.ok(warnings.includes(line), warnings.join('\n'));
  });
}

for (const [cause, event] of [
  ['a same-repository pull request', pullRequestRun(repository)],
  ['a workflow_run report stage for a fork', { ...pullRequestRun('someone/StyleProof'), eventName: 'workflow_run' }],
  ["a person's push to a Dependabot branch", pullRequestRun(repository, 'maintainer')],
]) {
  test(`release storage: ${cause}'s read-only token still asks for contents: write`, async (t) => {
    const body = await releaseComment(t, fakeGitHub({ failures: READ_ONLY }), { event });
    assert.ok(body.includes(releaseImagesFallbackLine('read-only')), body);
    assert.doesNotMatch(body, /--workflow split/);
  });
}

test('release storage: each fallback line is plain and names the one fix', () => {
  const lines = [
    ...['read-only', 'blocked', 'failed'].map((reason) => releaseImagesFallbackLine(reason)),
    releaseImagesFallbackLine('read-only', { readOnlyRun: true }),
  ];
  assert.equal(new Set(lines).size, 4);
  for (const line of lines) {
    assert.match(line, /^_StyleProof could not add the before and after images to this comment: [^\n]+\._$/);
    assert.doesNotMatch(line, /asset|crop|storage|imageBase|artifact|octokit|\b4\d\d\b/i);
  }
  assert.match(lines[0], /Give the StyleProof workflow `contents: write` permission/);
  assert.match(lines[1], /Allow the `styleproof-images` tag and its release/);
  assert.match(lines[2], /Re-run the workflow/);
  assert.match(lines[3], /Run `styleproof-init --upgrade --workflow split`/);
});

for (const storage of ['artifact', 'branch']) {
  test(`${storage} storage makes no release call and adds no images line`, async (t) => {
    const fake = fakeGitHub();
    const { workdir, reportDir } = reportDirectory(t);
    const body = await runActionComment({
      reportDir,
      workdir,
      mode: 'review-gate',
      trustState: 'STYLE_REVIEW_REQUIRED',
      storage,
      releaseApi: fake.github.rest,
    });
    assert.equal(fake.state.calls, 0);
    assert.doesNotMatch(body, /releases\/download|could not add the before and after images/);
  });
}

test('release storage: a missing or non-image crop uploads nothing and falls back', async (t) => {
  for (const options of [{ crops: ['shop-1-where.png', 'shop-1-before.png'] }, { notPng: ['shop-1-after.png'] }]) {
    const fake = fakeGitHub();
    const body = await releaseComment(t, fake, options);
    assert.equal(fake.state.uploads.length, 0);
    assert.ok(body.includes(releaseImagesFallbackLine('failed')));
  }
});

test('release storage: a retried step replaces its own images instead of failing on the name', async (t) => {
  const { reportDir } = reportDirectory(t);
  const fake = fakeGitHub({
    release: true,
    assets: [{ name: `${PREFIX}shop-1-before.png`, created_at: '2026-12-09T00:00:00Z' }],
  });
  assert.deepEqual(await attach(fake.github, { cropsDir: path.join(reportDir, 'crops') }), { attached: 3 });
  assert.deepEqual(fake.state.deleted, [`${PREFIX}shop-1-before.png`]);
  assert.equal(fake.state.assets.length, 3);
});

const assetsOf = (prNumber, runId, count, { createdAt = '2026-12-01T00:00:00Z', marker = MARKER } = {}) => {
  const prefix = releaseImagePrefix({ prNumber, runId: String(runId), runAttempt: '1', marker });
  return Array.from({ length: count }, (_, i) => ({ name: `${prefix}image-${i}.png`, created_at: createdAt }));
};

test('release storage: at GitHub’s 1000-image limit, closed pull requests’ images go first', async (t) => {
  const { reportDir } = reportDirectory(t);
  const fake = fakeGitHub({
    release: true,
    open: [7, 42],
    assets: [...assetsOf(5, 100, 400), ...assetsOf(7, 200, 600)],
  });
  assert.deepEqual(await attach(fake.github, { cropsDir: path.join(reportDir, 'crops') }), { attached: 3 });
  assert.equal(fake.state.deleted.length, 400);
  assert.ok(fake.state.deleted.every((name) => name.startsWith('pr-5-')));
  assert.equal(fake.state.assets.filter((asset) => asset.name.startsWith('pr-7-')).length, 600);
});

test('release storage: when open pull requests fill the limit, the least recently run one gives way', async (t) => {
  const { reportDir } = reportDirectory(t);
  const fake = fakeGitHub({
    release: true,
    open: [7, 8, 42],
    assets: [
      ...assetsOf(7, 200, 500, { createdAt: '2026-12-01T00:00:00Z' }),
      ...assetsOf(8, 300, 500, { createdAt: '2026-12-05T00:00:00Z' }),
    ],
  });
  assert.deepEqual(await attach(fake.github, { cropsDir: path.join(reportDir, 'crops') }), { attached: 3 });
  assert.ok(fake.state.deleted.every((name) => name.startsWith('pr-7-')));
  assert.equal(fake.state.assets.filter((asset) => asset.name.startsWith('pr-8-')).length, 500);
  assert.equal(fake.state.assets.length, 503);
});

test('release storage: a full release never fails the run, and never takes this pull request’s live images', async (t) => {
  const fake = fakeGitHub({ release: true, assets: assetsOf(42, 100, RELEASE_ASSET_LIMIT) });
  const body = await releaseComment(t, fake);
  assert.equal(fake.state.deleted.length, 0);
  assert.ok(body.includes(releaseImagesFallbackLine('failed')));
});

/** The literal "Remove images no comment shows" step, run against the fake GitHub. */
async function runPruneStep(fake, { runId = '9001', runAttempt = '1', prNumber = '42' } = {}) {
  const step = actionYml.match(
    /- name: Remove images no comment shows[\s\S]*?script: \|\n([\s\S]*?)(?=\n\s{4}#|\n\s{4}- name:)/,
  );
  assert.ok(step, 'action.yml has no image cleanup step');
  const script = step[1]
    .split('\n')
    .map((line) => line.replace(/^ {10}/, ''))
    .join('\n');
  const warnings = [];
  const saved = { ...process.env };
  Object.assign(process.env, {
    GITHUB_ACTION_PATH: root,
    GITHUB_RUN_ATTEMPT: runAttempt,
    STYLEPROOF_COMMENT_MARKER: MARKER,
    STYLEPROOF_PR_NUMBER: prNumber,
  });
  try {
    await new AsyncFunction('require', 'github', 'context', 'core', script)(
      nativeRequire,
      fake.github,
      { repo, runId: Number(runId) },
      { info: () => {}, warning: (line) => warnings.push(line) },
    );
  } finally {
    for (const name of Object.keys(process.env)) if (!(name in saved)) delete process.env[name];
    Object.assign(process.env, saved);
  }
  return warnings;
}

test('release storage: cleanup runs after the comment, never fails the job, and only in release storage', () => {
  const step = actionYml.match(/ {4}- name: Remove images no comment shows\n([\s\S]*?)\n {8}script:/)?.[1] ?? '';
  assert.match(
    step,
    /if: "!cancelled\(\) && inputs\.report-storage == 'release' && steps\.context\.outputs\.pr-number != ''"/,
  );
  assert.match(step, /continue-on-error: true/);
  assert.ok(
    actionYml.indexOf('- name: Upsert PR comment') < actionYml.indexOf('- name: Remove images no comment shows'),
  );
});

test('release storage: a new run removes its pull request’s older images only once the comment shows the new ones', async () => {
  const name = (runId, file, marker = MARKER) =>
    `${releaseImagePrefix({ prNumber: 42, runId, runAttempt: '1', marker })}${file}`;
  const assets = [
    { name: name('8000', 'old.png') },
    { name: name('9001', 'shop-1-before.png') },
    { name: name('9001', 'not-shown.png') },
    { name: name('9500', 'newer.png') },
    { name: name('8000', 'other-instance.png', '<!-- styleproof-second -->') },
    ...assetsOf(7, 300, 1),
    ...assetsOf(5, 100, 2),
    { name: 'logo.png' },
  ];
  const liveComment = {
    body: `${MARKER}\n<img src="${BASE}shop-1-before.png">\n${receipt('9001')}`,
    user: { type: 'Bot' },
  };
  // A person quoting an old image is not the live comment.
  const quote = { body: `${MARKER} ${DOWNLOAD}${name('8000', 'old.png')}`, user: { type: 'User' } };
  const fake = fakeGitHub({ release: true, assets, open: [7, 42], comments: [quote, liveComment] });
  assert.deepEqual(await runPruneStep(fake), []);
  assert.deepEqual(
    fake.state.deleted.sort(),
    [name('8000', 'old.png'), name('9001', 'not-shown.png'), ...assetsOf(5, 100, 2).map((asset) => asset.name)].sort(),
  );

  // Before the comment moves on, nothing it shows is taken, even by a later run.
  const later = fakeGitHub({ release: true, assets, open: [7, 42], comments: [liveComment] });
  await runPruneStep(later, { runId: '9600' });
  assert.ok(later.state.assets.some((asset) => asset.name === name('9001', 'shop-1-before.png')));
});

const ownName = (runId, file, runAttempt = '1') =>
  `${releaseImagePrefix({ prNumber: 42, runId, runAttempt, marker: MARKER })}${file}`;
const liveAt = (runId, files, runAttempt = '1') => ({
  body: [
    MARKER,
    ...files.map((file) => `<img src="${DOWNLOAD}${ownName(runId, file, runAttempt)}">`),
    receipt(runId, runAttempt),
  ].join('\n'),
  user: { type: 'Bot' },
});
const names = (fake) => fake.state.assets.map((asset) => asset.name).sort();

test('release storage: a comment read from before this run’s write keeps this run’s images (stale read)', async () => {
  // This run (9001) uploaded and wrote its comment, but the list still returns run 8000's body.
  const assets = [
    { name: ownName('8000', 'a.png') },
    { name: ownName('8000', 'b.png') },
    { name: ownName('9001', 'a.png') },
  ];
  const fake = fakeGitHub({ release: true, assets, comments: [liveAt('8000', ['a.png'])] });
  assert.deepEqual(await runPruneStep(fake), []);
  assert.deepEqual(fake.state.deleted, []);
  assert.deepEqual(names(fake), assets.map((asset) => asset.name).sort());
});

test('release storage: when an older run’s comment overtook this one, this run’s images stay', async () => {
  // Run 9001 wrote after run 9500; run 9500's cleanup reads 9001's comment.
  const assets = [{ name: ownName('9001', 'a.png') }, { name: ownName('9500', 'a.png') }];
  const fake = fakeGitHub({ release: true, assets, comments: [liveAt('9001', ['a.png'])] });
  await runPruneStep(fake, { runId: '9500' });
  assert.deepEqual(fake.state.deleted, []);
  // Its own later cleanup, reading its own comment, leaves the newer run's images for that run.
  await runPruneStep(fake, { runId: '9001' });
  assert.deepEqual(fake.state.deleted, []);
});

test('release storage: when a newer run owns the comment, this run’s unshown images go', async () => {
  const assets = [
    { name: ownName('9001', 'a.png') },
    { name: ownName('9500', 'a.png') },
    { name: ownName('9500', 'not-yet-shown.png') },
  ];
  const fake = fakeGitHub({ release: true, assets, comments: [liveAt('9500', ['a.png'])] });
  await runPruneStep(fake, { runId: '9001' });
  assert.deepEqual(fake.state.deleted, [ownName('9001', 'a.png')]);
});

test('release storage: cleanup leaves a later attempt of the same run alone', async () => {
  const assets = [{ name: ownName('9001', 'a.png', '2') }, { name: ownName('9001', 'b.png', '2') }];
  const fake = fakeGitHub({ release: true, assets, comments: [liveAt('9001', ['a.png'], '2')] });
  await runPruneStep(fake, { runId: '9001', runAttempt: '1' });
  assert.deepEqual(fake.state.deleted, []);
});

test('release storage: an image another run already removed does not stop cleanup', async () => {
  const fake = fakeGitHub({ release: true, open: [42], assets: assetsOf(5, 100, 2) });
  const remove = fake.github.rest.repos.deleteReleaseAsset;
  let first = true;
  fake.github.rest.repos.deleteReleaseAsset = async (parameters) => {
    await remove(parameters);
    if (!first) return {};
    first = false;
    throw httpError(404, 'Not Found');
  };
  assert.deepEqual(await runPruneStep(fake), []);
  assert.equal(fake.state.assets.length, 0);
});

test('release storage: a deleted release whose tag is still there is made again on that tag', async (t) => {
  const { reportDir } = reportDirectory(t);
  // What the release notes' "Deleting it is safe" leaves behind: the tag without its release.
  const fake = fakeGitHub({ release: false, tag: true });
  assert.deepEqual(await attach(fake.github, { cropsDir: path.join(reportDir, 'crops') }), { attached: 3 });
  assert.equal(fake.state.refs.length, 0);
  assert.equal(fake.state.releases.length, 1);
  assert.equal(fake.state.releases[0].tag_name, 'styleproof-images');
  assert.equal(fake.state.uploads.length, 3);
});

test('release storage: a symlinked crop is refused before any GitHub call', async (t) => {
  const { reportDir } = reportDirectory(t);
  const crop = path.join(reportDir, 'crops', 'shop-1-before.png');
  fs.renameSync(crop, path.join(reportDir, 'real.png'));
  fs.symlinkSync(path.join(reportDir, 'real.png'), crop);
  const fake = fakeGitHub({ release: true });
  assert.deepEqual(await attach(fake.github, { cropsDir: path.join(reportDir, 'crops') }), { reason: 'failed' });
  assert.equal(fake.state.calls, 0);
});

test('release storage: an image base from another run is refused before any GitHub call', async (t) => {
  const { reportDir } = reportDirectory(t);
  const fake = fakeGitHub({ release: true });
  const imageBase = releaseImageBase({ ...run, runId: '9002', repository });
  assert.deepEqual(await attach(fake.github, { imageBase, cropsDir: path.join(reportDir, 'crops') }), {
    reason: 'failed',
  });
  assert.equal(fake.state.calls, 0);
});

test('release storage: a rate-limit refusal is not read as a read-only token', async (t) => {
  const { reportDir } = reportDirectory(t);
  for (const message of ['You have exceeded a secondary rate limit', 'API rate limit exceeded for installation']) {
    const fake = fakeGitHub({ release: true, failures: { uploadReleaseAsset: httpError(403, message) } });
    assert.deepEqual(
      await attach(fake.github, { cropsDir: path.join(reportDir, 'crops') }),
      { reason: 'failed' },
      message,
    );
  }
});

test('release storage: cleanup with no release, or a failing API, only warns', async () => {
  assert.deepEqual(await runPruneStep(fakeGitHub()), []);
  const failing = fakeGitHub({ release: true, assets: assetsOf(42, 1, 1) });
  failing.github.rest.issues.listComments = async () => {
    throw httpError(502, 'Bad Gateway');
  };
  const warnings = await runPruneStep(failing);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /older comment images were not removed/);
  assert.equal(failing.state.deleted.length, 0);
});

test('release storage: comment image addresses are only this run’s release names', () => {
  const summary = reportCommentSummary(SECTION_REPORT, { imageBase: BASE });
  assert.ok(summary.includes(`<img src="${BASE}shop-1-before.png"`));
  // Another tag, another run's prefix shape, or a path cannot become an image base.
  for (const imageBase of [
    `https://github.com/${repository}/releases/download/v1.0.0/${PREFIX}`,
    `https://github.com/${repository}/releases/download/styleproof-images/`,
    `https://github.com/${repository}/releases/download/styleproof-images/../${PREFIX}`,
  ]) {
    assert.doesNotMatch(reportCommentSummary(SECTION_REPORT, { imageBase }), /<img/, imageBase);
  }
  // A report that already carries a foreign release address keeps it out of the comment.
  const foreign = SECTION_REPORT.replace('crops/shop-1-before.png', `${DOWNLOAD}pr-1-run-1-1-00000000-x.png`);
  assert.doesNotMatch(reportCommentSummary(foreign, { imageBase: BASE }), /pr-1-run-1-1-00000000-x\.png/);
  assert.throws(() => releaseImagePrefix({ ...run, prNumber: 0 }), /pull-request number/);
  assert.throws(() => releaseImagePrefix({ ...run, runId: '1;rm' }), /run identity/);
});
