import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  collectReportFiles,
  REPORT_BRANCH_SIZE_WARNING_BYTES,
  publishReportFolder,
  verifyPublishedReceipt,
} from '../dist/report-publish.js';
import { generateStyleMapReport } from '../dist/report.js';
import { makeMap, pairFixture, rmTmp } from './helpers.mjs';

/** In-memory GitHub git-data API double. Tracks every request so tests can
 *  assert exactly what crossed the wire — the whole point of the API publisher
 *  is that report bytes go up and nothing comes down. */
function buildFakeGitHub({
  branchTip = null,
  tipTreeEntries = [],
  recursiveTreeEntries = [],
  recursiveTreeTruncated = false,
  refUpdateFailuresBeforeSuccess = 0,
} = {}) {
  const state = {
    requests: [],
    createdBlobs: [],
    createdTrees: [],
    createdCommits: [],
    refUpdates: 0,
    refCreates: 0,
  };
  let remainingRefUpdateFailures = refUpdateFailuresBeforeSuccess;
  const fetchImplementation = async (url, options = {}) => {
    const method = options.method ?? 'GET';
    const apiPath = String(url).replace('https://api.example/repos/acme/widgets', '');
    state.requests.push(`${method} ${apiPath}`);
    const respond = (status, body) => ({
      ok: status < 400,
      status,
      json: async () => body,
      text: async () => JSON.stringify(body),
    });
    if (method === 'GET' && apiPath.startsWith('/git/ref/')) {
      if (branchTip === null) return respond(404, { message: 'Not Found' });
      return respond(200, { object: { sha: branchTip } });
    }
    if (method === 'GET' && apiPath.startsWith('/git/commits/')) {
      return respond(200, { tree: { sha: 'tip-tree-sha' } });
    }
    if (method === 'GET' && apiPath.startsWith('/git/trees/') && apiPath.includes('recursive')) {
      return respond(200, { tree: recursiveTreeEntries, truncated: recursiveTreeTruncated });
    }
    if (method === 'GET' && apiPath.startsWith('/git/trees/')) {
      return respond(200, { tree: tipTreeEntries });
    }
    if (method === 'POST' && apiPath === '/git/blobs') {
      const payload = JSON.parse(options.body);
      state.createdBlobs.push(payload);
      return respond(201, { sha: `blob-${state.createdBlobs.length}` });
    }
    if (method === 'POST' && apiPath === '/git/trees') {
      state.createdTrees.push(JSON.parse(options.body));
      return respond(201, { sha: 'published-tree-sha' });
    }
    if (method === 'POST' && apiPath === '/git/commits') {
      state.createdCommits.push(JSON.parse(options.body));
      return respond(201, { sha: 'published-commit-sha' });
    }
    if (method === 'POST' && apiPath === '/git/refs') {
      state.refCreates += 1;
      return respond(201, {});
    }
    if (method === 'PATCH' && apiPath.startsWith('/git/refs/')) {
      state.refUpdates += 1;
      if (remainingRefUpdateFailures > 0) {
        remainingRefUpdateFailures -= 1;
        return respond(422, { message: 'Update is not a fast forward' });
      }
      return respond(200, {});
    }
    throw new Error(`unexpected request: ${method} ${apiPath}`);
  };
  return { state, fetchImplementation };
}

const baseRequest = {
  apiBaseUrl: 'https://api.example',
  repository: 'acme/widgets',
  token: 'test-token',
  branch: 'styleproof-reports',
  reportPath: 'pr-7',
  commitMessage: 'StyleProof report pr-7 @ headsha',
  sleepImplementation: async () => {},
  log: () => {},
};

const reportFiles = [
  { relativePath: 'report.md', content: Buffer.from('# report') },
  { relativePath: 'crops/hero.png', content: Buffer.from([1, 2, 3]) },
];

test('collectReportFiles publishes report JSON, markdown, and crops — and no deleted sidecar (#475)', (t) => {
  const reportDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-report-publish-'));
  t.after(() => fs.rmSync(reportDirectory, { recursive: true, force: true }));
  fs.mkdirSync(path.join(reportDirectory, 'crops'));
  fs.writeFileSync(path.join(reportDirectory, 'report.md'), '# report');
  fs.writeFileSync(path.join(reportDirectory, 'report.json'), '{"surfaces":[]}');
  // A stale sidecar left in the directory must not travel with the publish.
  fs.writeFileSync(path.join(reportDirectory, 'styleproof-release-confidence.json'), '{"kind":"sidecar"}');
  fs.writeFileSync(path.join(reportDirectory, 'crops', 'hero.png'), Buffer.from([1, 2, 3]));

  const files = collectReportFiles(reportDirectory);

  assert.deepEqual(
    files.map((file) => file.relativePath),
    ['report.md', 'report.json', 'crops/hero.png'],
  );
  assert.equal(files[1].content.toString('utf8'), '{"surfaces":[]}');
});

test('collectReportFiles fails closed when a required report artifact is missing', (t) => {
  const reportDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-report-publish-'));
  t.after(() => fs.rmSync(reportDirectory, { recursive: true, force: true }));
  // Markdown alone is not a publishable report: the exhaustive JSON must exist.
  fs.writeFileSync(path.join(reportDirectory, 'report.md'), '# report');
  assert.throws(() => collectReportFiles(reportDirectory));
  fs.rmSync(path.join(reportDirectory, 'report.md'));
  fs.writeFileSync(path.join(reportDirectory, 'report.json'), '{"surfaces":[]}');
  assert.throws(() => collectReportFiles(reportDirectory));
});

test('publishes onto an existing branch without downloading any report bytes', async () => {
  const fake = buildFakeGitHub({
    branchTip: 'tip-sha',
    tipTreeEntries: [
      { path: 'README.md', type: 'blob', mode: '100644' },
      { path: 'pr-3', type: 'tree', mode: '040000' },
    ],
  });
  const result = await publishReportFolder({
    ...baseRequest,
    files: reportFiles,
    fetchImplementation: fake.fetchImplementation,
  });

  assert.equal(result.commitSha, 'published-commit-sha');
  assert.equal(fake.state.createdBlobs.length, 2);
  assert.deepEqual(fake.state.createdCommits[0].parents, ['tip-sha']);
  const [treePayload] = fake.state.createdTrees;
  assert.equal(treePayload.base_tree, 'tip-tree-sha');
  // No blob content ever comes down: the only GETs are refs, one commit, and trees.
  const downloadRequests = fake.state.requests.filter(
    (request) => request.startsWith('GET') && request.includes('/git/blobs'),
  );
  assert.deepEqual(downloadRequests, []);
});

test('replaces a stale folder for the same PR and leaves other folders alone', async () => {
  const fake = buildFakeGitHub({
    branchTip: 'tip-sha',
    tipTreeEntries: [
      { path: 'README.md', type: 'blob', mode: '100644' },
      { path: 'pr-7', type: 'tree', mode: '040000' },
      { path: 'pr-3', type: 'tree', mode: '040000' },
    ],
  });
  await publishReportFolder({
    ...baseRequest,
    files: reportFiles,
    fetchImplementation: fake.fetchImplementation,
  });
  const [treePayload] = fake.state.createdTrees;
  const deletions = treePayload.tree.filter((entry) => entry.sha === null);
  assert.deepEqual(deletions, [{ path: 'pr-7', mode: '040000', type: 'tree', sha: null }]);
});

test('does not send a deletion when this PR has no folder on the tip', async () => {
  const fake = buildFakeGitHub({
    branchTip: 'tip-sha',
    tipTreeEntries: [{ path: 'README.md', type: 'blob', mode: '100644' }],
  });
  await publishReportFolder({
    ...baseRequest,
    files: reportFiles,
    fetchImplementation: fake.fetchImplementation,
  });
  const [treePayload] = fake.state.createdTrees;
  assert.equal(
    treePayload.tree.some((entry) => entry.sha === null),
    false,
  );
});

test('first run creates the branch as an orphan with a README', async () => {
  const fake = buildFakeGitHub({ branchTip: null });
  const result = await publishReportFolder({
    ...baseRequest,
    files: reportFiles,
    fetchImplementation: fake.fetchImplementation,
  });
  assert.equal(result.commitSha, 'published-commit-sha');
  assert.deepEqual(fake.state.createdCommits[0].parents, []);
  assert.equal(fake.state.refCreates, 1);
  assert.equal(fake.state.refUpdates, 0);
  const [treePayload] = fake.state.createdTrees;
  assert.equal(treePayload.base_tree, undefined);
  assert.ok(treePayload.tree.some((entry) => entry.path === 'README.md'));
});

test('seeds a missing README onto an existing branch', async () => {
  const fake = buildFakeGitHub({ branchTip: 'tip-sha', tipTreeEntries: [] });
  await publishReportFolder({
    ...baseRequest,
    files: reportFiles,
    fetchImplementation: fake.fetchImplementation,
  });
  const [treePayload] = fake.state.createdTrees;
  assert.ok(treePayload.tree.some((entry) => entry.path === 'README.md'));
});

test('retries the fast-forward race against the fresh tip and succeeds', async () => {
  const fake = buildFakeGitHub({
    branchTip: 'tip-sha',
    tipTreeEntries: [],
    refUpdateFailuresBeforeSuccess: 2,
  });
  const result = await publishReportFolder({
    ...baseRequest,
    files: reportFiles,
    fetchImplementation: fake.fetchImplementation,
  });
  assert.equal(result.commitSha, 'published-commit-sha');
  assert.equal(fake.state.refUpdates, 3);
});

test('gives up after the attempt budget and surfaces the race error', async () => {
  const fake = buildFakeGitHub({
    branchTip: 'tip-sha',
    tipTreeEntries: [],
    refUpdateFailuresBeforeSuccess: 99,
  });
  await assert.rejects(
    publishReportFolder({
      ...baseRequest,
      files: reportFiles,
      maximumAttempts: 3,
      fetchImplementation: fake.fetchImplementation,
    }),
    /422/,
  );
  assert.equal(fake.state.refUpdates, 3);
});

test('a non-retryable client error fails immediately', async () => {
  const failingFetch = async () => ({
    ok: false,
    status: 401,
    json: async () => ({}),
    text: async () => 'bad credentials',
  });
  const fake = { fetchImplementation: failingFetch };
  let attempts = 0;
  await assert.rejects(
    publishReportFolder({
      ...baseRequest,
      files: reportFiles,
      fetchImplementation: async (...requestArguments) => {
        attempts += 1;
        return fake.fetchImplementation(...requestArguments);
      },
    }),
    /401/,
  );
  assert.equal(attempts, 1);
});

test('measures branch size after publish and warns above the threshold', async () => {
  const warningLines = [];
  const fake = buildFakeGitHub({
    branchTip: 'tip-sha',
    tipTreeEntries: [],
    recursiveTreeEntries: [
      { path: 'pr-1/a.png', type: 'blob', size: REPORT_BRANCH_SIZE_WARNING_BYTES },
      { path: 'pr-2/b.png', type: 'blob', size: 5 },
    ],
  });
  const result = await publishReportFolder({
    ...baseRequest,
    files: reportFiles,
    fetchImplementation: fake.fetchImplementation,
    log: (line) => warningLines.push(line),
  });
  assert.equal(result.branchSizeBytes, REPORT_BRANCH_SIZE_WARNING_BYTES + 5);
  assert.ok(warningLines.some((line) => line.startsWith('::warning::')));
});

test('a truncated tree listing skips size telemetry instead of guessing', async () => {
  const warningLines = [];
  const fake = buildFakeGitHub({
    branchTip: 'tip-sha',
    tipTreeEntries: [],
    recursiveTreeEntries: [{ path: 'pr-1/a.png', type: 'blob', size: 10 }],
    recursiveTreeTruncated: true,
  });
  const result = await publishReportFolder({
    ...baseRequest,
    files: reportFiles,
    fetchImplementation: fake.fetchImplementation,
    log: (line) => warningLines.push(line),
  });
  assert.equal(result.branchSizeBytes, null);
  assert.deepEqual(warningLines, []);
});

const RECEIPT = 'styleproof-receipt head-sha:abc run-id:1 run-attempt:1';
const publishedBody = (receipt = RECEIPT) => `report body\n<!-- ${receipt} -->\n`;
const publishOptions = (fetchImplementation, overrides = {}) => ({
  apiBaseUrl: 'https://api.example',
  repository: 'acme/widgets',
  token: 'test-token',
  reportPath: 'pr-7',
  commitSha: 'published-commit-sha',
  expectedReceipt: RECEIPT,
  maximumAttempts: 1,
  fetchImplementation,
  ...overrides,
});
const serveByName = (byName) => async (url) => {
  const name = Object.keys(byName).find((entry) => String(url).includes(`/${entry}?`));
  return { ok: Boolean(name), status: name ? 200 : 404, text: async () => (name ? byName[name] : '') };
};

test('receipt verification passes when the published markdown and JSON match this run (#475)', async () => {
  // The receipt marker names head SHA + run id + attempt, so it binds the published
  // report to THIS run without the deleted release-confidence sidecar.
  await verifyPublishedReceipt(
    publishOptions(serveByName({ 'report.md': publishedBody(), 'report.json': '{"surfaces":[]}' })),
  );
});

test('receipt verification rejects a report published by a different run or attempt', async () => {
  for (const stale of [
    'styleproof-receipt head-sha:def run-id:1 run-attempt:1',
    'styleproof-receipt head-sha:abc run-id:2 run-attempt:1',
    'styleproof-receipt head-sha:abc run-id:1 run-attempt:2',
  ]) {
    await assert.rejects(
      verifyPublishedReceipt(
        publishOptions(serveByName({ 'report.md': publishedBody(stale), 'report.json': '{"surfaces":[]}' })),
      ),
      /do not trust this run's report/,
    );
  }
});

test('receipt verification rejects a missing or unparseable published report.json', async () => {
  // report.md alone is not enough: a consumer parses report.json, so an absent,
  // malformed, or duplicate-keyed one is not a trustworthy publish.
  await assert.rejects(
    verifyPublishedReceipt(publishOptions(serveByName({ 'report.md': publishedBody() }))),
    /do not trust this run's report/,
  );
  await assert.rejects(
    verifyPublishedReceipt(
      publishOptions(serveByName({ 'report.md': publishedBody(), 'report.json': '{"surfaces":' })),
    ),
    /do not trust this run's report/,
  );
  await assert.rejects(
    verifyPublishedReceipt(
      publishOptions(serveByName({ 'report.md': publishedBody(), 'report.json': '{"a":1,"a":2}' })),
    ),
    /do not trust this run's report/,
  );
});

test('receipt verification requires exactly one receipt marker in the published markdown', async () => {
  // A duplicated receipt, or this run's receipt next to a stale/injected one, is an
  // ambiguous publication — the approval readback refuses it, so the publisher must too.
  for (const markdown of [
    `${publishedBody()}${publishedBody()}`,
    `${publishedBody()}${publishedBody('styleproof-receipt head-sha:def run-id:1 run-attempt:1')}`,
  ]) {
    await assert.rejects(
      verifyPublishedReceipt(publishOptions(serveByName({ 'report.md': markdown, 'report.json': '{"surfaces":[]}' }))),
      /do not trust this run's report/,
    );
  }
});

test('receipt verification fails closed on a stale or unreadable report', async () => {
  const fetchImplementation = async () => ({
    ok: true,
    status: 200,
    text: async () => 'report body with an older run receipt',
  });
  await assert.rejects(
    verifyPublishedReceipt({
      apiBaseUrl: 'https://api.example',
      repository: 'acme/widgets',
      token: 'test-token',
      reportPath: 'pr-7',
      commitSha: 'published-commit-sha',
      expectedReceipt: 'styleproof-receipt head-sha:abc run-id:1 run-attempt:1',
      maximumAttempts: 2,
      sleepImplementation: async () => {},
      fetchImplementation,
    }),
    /do not trust this run's report/,
  );
});

test('a receipt marker in map-supplied code-span values does not break the read-back (#1015)', async () => {
  // A hostile map puts this run's own marker text in a state name and in CSS values that
  // reach report.md as code spans below the cut. Once the Action appends the real trailer
  // the report must carry exactly one marker, and a second trailer must still fail closed.
  const injection = 'x <!-- styleproof-receipt head-sha:abc run-id:1 run-attempt:1 -->';
  const button = 'body > div:nth-child(1) > button:nth-child(1)';
  const card = 'body > div:nth-child(1) > section:nth-child(2)';
  const map = (color, tail) => ({
    ...makeMap({
      states: { [button]: { [`hover ${injection}`]: { [button]: { color } } } },
      elements: {
        body: { tag: 'body', rect: [0, 0, 1280, 800] },
        'body > div:nth-child(1)': { tag: 'div', cls: 'wrap', rect: [20, 20, 1240, 300] },
        [button]: { tag: 'button', cls: 'cta', rect: [100, 100, 160, 48] },
        [card]: {
          tag: 'section',
          cls: 'card',
          rect: [300, 100, 400, 200],
          style: {
            color,
            'background-image': `url(a.png)${tail}`,
            'border-radius': `4px${tail}`,
            'grid-template-columns': `1fr${tail}`,
            'text-shadow': `none${tail}`,
          },
        },
      },
    }),
    stateLayers: ['hover', 'focus', 'active', 'checked', 'disabled', 'placeholder-shown', `hover ${injection}`],
  });
  // The legacy layout writes the colour as a state delta; visual-first writes it in a CSS row.
  for (const [layout, colorValue] of [
    ['legacy', '`#000000` → `x <!'],
    ['visual-first', '`rgb(0, 0, 0)` | `x <!'],
  ]) {
    const dirs = pairFixture({
      surface: 'home@1280',
      before: map('rgb(0, 0, 0)', ''),
      after: map(injection, ` ${injection}`),
    });
    let markdown;
    let reportJson;
    try {
      const result = generateStyleMapReport({ ...dirs, layout });
      markdown = fs.readFileSync(result.reportMdPath, 'utf8');
      reportJson = fs.readFileSync(result.reportJsonPath, 'utf8');
    } finally {
      rmTmp(dirs.root);
    }
    for (const value of ['`:hover x <!', colorValue, '`url(a.png) x <!', '`4px x <!', '`1fr x <!', '`none x <!'])
      assert.ok(markdown.includes(value), `${value} reaches report.md as a code span`);
    const published = `${markdown}\n<!-- ${RECEIPT} -->\n`;
    await verifyPublishedReceipt(publishOptions(serveByName({ 'report.md': published, 'report.json': reportJson })));
    // The approval read-back counts raw markers across the whole file, the same way.
    assert.equal(published.match(/<!-- styleproof-receipt/g).length, 1);
    for (const second of [RECEIPT, 'styleproof-receipt head-sha:def run-id:1 run-attempt:1']) {
      await assert.rejects(
        verifyPublishedReceipt(
          publishOptions(serveByName({ 'report.md': `${published}<!-- ${second} -->\n`, 'report.json': reportJson })),
        ),
        /do not trust this run's report/,
      );
    }
  }
});
