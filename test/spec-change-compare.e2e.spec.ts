/**
 * #1624: a pull request that changes the capture spec gets a report.
 *
 * Each case is a real pull request on a small site: the generated workflow's map step runs
 * `styleproof-ci` with a real browser on the base and head commits, then every step of action.yml
 * runs on those maps with the inputs `styleproof-init` generates, in review-gate and certify mode.
 * What a reviewer sees (trust state, status, comment) is the real verdict's.
 *
 * The capture spec is the measuring instrument: a pull request that changes it is never green on
 * its own in a gating mode, whatever the comparison found, because the changed spec can stop
 * measuring what the base measured (a page, a width, an element). Review-gate holds it for an
 * approval bound to that spec; certify fails it.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { fakeGitHub, resolveExpressions, runAction, runnerTempDir } from './composite-action-runner.mjs';
import { spawnSyncToCompletion } from './helpers.mjs';
import { nodeTestEnv } from '../scripts/run-node-test.mjs';

test.describe.configure({ mode: 'parallel' });

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const INIT = path.join(root, 'bin/styleproof-init.mjs');
const PLAYWRIGHT_BIN = path.join(root, 'node_modules/.bin');
const REPOSITORY = 'BenSheridanEdwards/StyleProof';
const PR = 11;
const REAL_NPM = spawnSync('which', ['npm'], { encoding: 'utf8' }).stdout.trim();

// Each worker owns a disjoint port range (see cli-flow.e2e.spec.ts for why).
const PORTS_PER_WORKER = 200;
const WORKER_PORT_BASE =
  Number(process.env.STYLEPROOF_E2E_PORT_BASE ?? 20000) +
  Number(process.env.TEST_PARALLEL_INDEX ?? 0) * PORTS_PER_WORKER +
  100;
let nextPortOffset = 0;
async function freePort(): Promise<number> {
  for (let attempts = 0; attempts < 100; attempts++) {
    const candidate = WORKER_PORT_BASE + (nextPortOffset++ % 100);
    const usable = await new Promise<boolean>((resolve) => {
      const server = net.createServer();
      server.once('error', () => resolve(false));
      server.listen(candidate, '127.0.0.1', () => server.close(() => resolve(true)));
    });
    if (usable) return candidate;
  }
  throw new Error('no free port');
}

function env(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const merged: NodeJS.ProcessEnv = {
    ...nodeTestEnv(process.env),
    PATH: `${PLAYWRIGHT_BIN}${path.delimiter}${process.env.PATH}`,
    CI: '1',
    ...extra,
  };
  for (const key of ['GITHUB_BASE_REF', 'GITHUB_SHA', 'GITHUB_HEAD_SHA', 'GITHUB_EVENT_NAME', 'GITHUB_EVENT_PATH'])
    delete merged[key];
  return merged;
}

function git(cwd: string, args: string[]): string {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  expect(result.status, result.stderr).toBe(0);
  return result.stdout.trim();
}

/** A site whose home page links to each page in site.json; site.json also sets page colours and a narrow-screen rule. */
const SERVER = `import fs from 'node:fs';
import http from 'node:http';
const port = Number(process.argv[2]);
const site = JSON.parse(fs.readFileSync(new URL('./site.json', import.meta.url), 'utf8'));
const colours = { about: 'rgb(0, 90, 0)', pricing: 'rgb(120, 0, 0)', ...(site.colours ?? {}) };
const nav = ['<a href="/">Home</a>', ...site.pages.map((p) => \`<a href="/\${p}">\${p}</a>\`)].join(' ');
const page = (title, colour) => \`<!doctype html><html><head><meta charset="utf-8"><style>
  body { margin: 0; font-family: sans-serif; } nav { padding: 12px; background: rgb(240, 240, 240); }
  main { padding: 24px; color: \${colour}; }
  \${site.narrow ? \`@media (max-width: 700px) { main { color: \${site.narrow}; } }\` : ''}
</style></head><body><nav>\${nav}</nav><main><h1>\${title}</h1></main></body></html>\`;
http.createServer((req, res) => {
  const name = req.url.split('?')[0].replace(/^\\//, '');
  res.setHeader('content-type', 'text/html');
  if (!name) return res.end(page('Home', colours.home ?? 'rgb(0, 0, 0)'));
  if (!site.pages.includes(name)) { res.statusCode = 404; return res.end('<!doctype html><title>404</title><p>missing</p>'); }
  res.end(page(name, colours[name] ?? 'rgb(0, 0, 90)'));
}).listen(port, '127.0.0.1');
`;

// npm stands in for installs (every package resolves to this build and its Playwright) and runs scripts for real.
const NPM_STANDIN = `#!/bin/sh
link() {
  mkdir -p "$1/node_modules/@playwright"
  ln -sfn "${root}" "$1/node_modules/styleproof"
  ln -sfn "${root}/node_modules/@playwright/test" "$1/node_modules/@playwright/test"
}
case "$1" in
  run|exec|x) exec "${REAL_NPM}" "$@" ;;
esac
prefix=""
previous=""
for argument do
  if [ "$previous" = "--prefix" ]; then prefix="$argument"; fi
  case "$argument" in --prefix=*) prefix="\${argument#--prefix=}" ;; esac
  previous="$argument"
done
link "\${prefix:-$PWD}"
exit 0
`;

type Site = { pages: string[]; colours?: Record<string, string>; narrow?: string };
/** One commit: the site, the capture spec (from the generated scaffold), and files beside it. */
type Commit = { site: Site; spec: (generated: string) => string; files?: Record<string, string> };

const quoted = (value: unknown) => JSON.stringify(value).replaceAll('"', "'");
// A consumer spec's own import, built so it never reads as one of this file's imports.
const importFrom = (names: string, file: string) => `import { ${names} } from ${quoted(file)};\n`;

/** The generated crawl spec with `expected`, `match`, `ignore` or pinned `widths` added. */
const crawl =
  (
    options: {
      expected?: string[];
      match?: string;
      ignore?: string;
      widths?: number[];
      comment?: string;
      helperImport?: boolean;
    } = {},
  ) =>
  (generated: string) => {
    let source = options.helperImport ? `${importFrom('ignored', './helper')}${generated}` : generated;
    const added = [
      options.expected ? `  expected: ${quoted(options.expected)},` : null,
      options.match ? `  match: ${options.match},` : null,
      options.widths ? `  widths: ${quoted(options.widths)},` : null,
    ].filter(Boolean);
    if (added.length) source = source.replace("  from: '/',", `  from: '/',\n${added.join('\n')}`);
    if (options.ignore) source = source.replace('  ignore: [],', `  ignore: ${options.ignore},`);
    return options.comment ? `${source}${options.comment}\n` : source;
  };

/** An explicit-surface spec: each key is a page (home is '/'); `fromHelper` reads the keys from e2e/surfaces.ts. */
const explicit =
  (keys: string[], { fromHelper = false, comment = '' } = {}) =>
  () =>
    `${fromHelper ? importFrom('KEYS', './surfaces') : ''}import { defineStyleMapCapture } from 'styleproof';
const keys = ${fromHelper ? 'KEYS' : quoted(keys)};
defineStyleMapCapture({
  dir: process.env.STYLEMAP_DIR,
  widths: [1280],
  expected: keys,
  surfaces: keys.map((key) => ({ key, go: async (page) => { await page.goto(key === 'home' ? '/' : '/' + key); } })),
});
${comment}`;
const surfacesHelper = (keys: string[]) => ({ 'e2e/surfaces.ts': `export const KEYS = ${quoted(keys)};\n` });

/** Commit `state` on top of the generated scaffold and return its SHA. */
function commit(repo: string, generatedSpec: string, state: Commit, message: string): string {
  fs.writeFileSync(path.join(repo, 'site.json'), JSON.stringify(state.site));
  fs.writeFileSync(path.join(repo, 'e2e/styleproof.spec.ts'), state.spec(generatedSpec));
  fs.writeFileSync(path.join(repo, 'e2e/helper.ts'), 'export const ignored: string[] = [];\n');
  for (const [file, text] of Object.entries(state.files ?? {})) fs.writeFileSync(path.join(repo, file), text);
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-qm', message]);
  return git(repo, ['rev-parse', 'HEAD']);
}

type PullRequest = {
  repo: string;
  mapsRoot: string;
  base: string;
  head: string;
  work: string;
  generatedSpec: string;
  captureLog: string;
};

/** Run the generated workflow's map step for base → head into a fresh map root. */
function capture(repo: string, work: string, base: string, head: string): { mapsRoot: string; log: string } {
  const mapsRoot = fs.mkdtempSync(path.join(work, 'runner-'));
  const workflow = fs.readFileSync(path.join(repo, '.github/workflows/styleproof.yml'), 'utf8');
  const script = workflow
    .match(/- id: maps[\s\S]*?run: \|\n([\s\S]*?)\n {6}- (?:uses|if|name):/)?.[1]
    ?.split('\n')
    .map((line) => line.replace(/^ {10}/, ''))
    .join('\n')
    .replaceAll('${{ github.event.pull_request.base.sha }}', base)
    .replaceAll('${{ github.event.pull_request.head.sha }}', head)
    .replaceAll('${{ runner.temp }}', mapsRoot);
  expect(script).toContain('--spec-ref-if-missing "$HEAD_SHA"');
  git(repo, ['checkout', '-q', head]);
  const run = spawnSyncToCompletion('/bin/bash', ['-c', script!], {
    cwd: repo,
    encoding: 'utf8',
    env: env({ GITHUB_OUTPUT: path.join(mapsRoot, 'github-output') }),
  });
  expect(run.status, run.stderr + run.stdout).toBe(0);
  return { mapsRoot, log: `${run.stderr}\n--- stdout\n${run.stdout}` };
}

async function pullRequest(base: Commit, head: Commit): Promise<PullRequest> {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-spec-change-'));
  const repo = path.join(work, 'consumer');
  const port = await freePort();
  fs.mkdirSync(repo);
  fs.writeFileSync(
    path.join(repo, 'package.json'),
    JSON.stringify({ type: 'module', scripts: { build: 'node -e ""', start: `node server.mjs ${port}` } }, null, 2),
  );
  fs.writeFileSync(path.join(repo, 'server.mjs'), SERVER);
  fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules/\n.styleproof/\n');
  git(repo, ['init', '-q', '-b', 'main']);
  git(repo, ['config', 'user.email', 'styleproof@example.test']);
  git(repo, ['config', 'user.name', 'StyleProof Test']);
  const init = spawnSync(
    process.execPath,
    [INIT, '--workflow', 'single', '--mode', 'review-gate', '--base-url', `http://127.0.0.1:${port}`],
    { cwd: repo, encoding: 'utf8', env: env() },
  );
  expect(init.status, init.stderr + init.stdout).toBe(0);
  const generatedSpec = fs.readFileSync(path.join(repo, 'e2e/styleproof.spec.ts'), 'utf8');
  const baseSha = commit(repo, generatedSpec, base, 'base');
  const headSha = commit(repo, generatedSpec, head, 'head');
  const bin = path.join(repo, 'node_modules/.bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'npm'), NPM_STANDIN);
  fs.chmodSync(path.join(bin, 'npm'), 0o755);
  spawnSync(path.join(bin, 'npm'), ['install'], { cwd: repo });
  const { mapsRoot, log } = capture(repo, work, baseSha, headSha);
  return { repo, mapsRoot, base: baseSha, head: headSha, work, generatedSpec, captureLog: log };
}

/** A further push to the pull request: `next` committed on top of the head, captured again. */
function push(pr: PullRequest, next: Commit): PullRequest {
  git(pr.repo, ['checkout', '-q', '-B', 'feature', pr.head]);
  const head = commit(pr.repo, pr.generatedSpec, next, 'next');
  const { mapsRoot, log } = capture(pr.repo, pr.work, pr.base, head);
  return { ...pr, head, mapsRoot, captureLog: log };
}

const APPROVAL_RUN = 123;
/** A reviewer's approval of `digest` on `head`, as the approval workflow leaves it: a status from
 *  github-actions and an artifact named for the pull request, the commit and the digest. */
function seedApproval(api: any, head: string, digest: string) {
  api.statuses.push({
    id: 1,
    context: 'StyleProof',
    state: 'success',
    description: `Approved by @reviewer (run ${APPROVAL_RUN})`,
    created_at: '2026-10-20T10:00:30Z',
    creator: { login: 'github-actions[bot]', type: 'Bot' },
  });
  const actions = api.github.rest.actions;
  actions.getWorkflowRun = async ({ run_id }: { run_id: number }) => ({
    data:
      Number(run_id) === APPROVAL_RUN
        ? {
            status: 'completed',
            conclusion: 'success',
            event: 'issue_comment',
            head_branch: 'main',
            triggering_actor: { login: 'reviewer' },
            run_started_at: '2026-10-20T10:00:00Z',
            updated_at: '2026-10-20T10:01:00Z',
          }
        : { status: 'in_progress', conclusion: null, run_attempt: 1 },
  });
  actions.listWorkflowRunArtifacts = async ({ run_id }: { run_id: number }) => ({
    data: {
      artifacts:
        Number(run_id) === APPROVAL_RUN
          ? [{ name: `styleproof-approval-${PR}-${head}-${digest}`, expired: false }]
          : [],
    },
  });
}

type Mode = 'review-gate' | 'certify' | 'advisory';
/** Every action.yml step on the pull request's maps, with the inputs init generates for `mode`. */
async function report(pr: PullRequest, mode: Mode, { approvedDigest }: { approvedDigest?: string } = {}) {
  const scaffold = fs.mkdtempSync(path.join(pr.work, 'init-'));
  fs.writeFileSync(path.join(scaffold, 'package.json'), JSON.stringify({ scripts: { build: 'true', start: 'true' } }));
  const init = spawnSync(process.execPath, [INIT, '--workflow', 'single', '--storage', 'artifact', '--mode', mode], {
    cwd: scaffold,
    encoding: 'utf8',
  });
  expect(init.status, init.stderr).toBe(0);
  const job = (yaml.load(fs.readFileSync(path.join(scaffold, '.github/workflows/styleproof.yml'), 'utf8')) as any).jobs
    .styleproof;
  const step = job.steps.find((entry: any) => entry.uses === 'BenSheridanEdwards/StyleProof@v10');
  const values = {
    'runner.temp': pr.mapsRoot,
    'steps.maps.outputs.base-capture-failed': fs
      .readFileSync(path.join(pr.mapsRoot, 'github-output'), 'utf8')
      .includes('base-capture-failed=true')
      ? 'true'
      : 'false',
    'steps.maps.outcome': 'success',
  };
  const inputs = Object.fromEntries(
    Object.entries(step.with).map(([name, value]) => [name, resolveExpressions(String(value), values)]),
  );
  const runnerTemp = runnerTempDir();
  const workspace = fs.mkdtempSync(path.join(pr.work, `workspace-${mode}-`));
  git(workspace, ['clone', '-q', pr.repo, '.']);
  git(workspace, ['checkout', '-q', pr.head]);
  fs.mkdirSync(path.join(workspace, 'node_modules'), { recursive: true });
  fs.symlinkSync(root, path.join(workspace, 'node_modules/styleproof'), 'dir');
  const api = fakeGitHub({ headSha: pr.head, baseSha: pr.base, repository: REPOSITORY, prNumber: PR });
  if (approvedDigest) seedApproval(api, pr.head, approvedDigest);
  const event = {
    eventName: 'pull_request',
    sha: pr.head,
    payload: {
      repository: { private: false, default_branch: 'main', full_name: REPOSITORY },
      pull_request: {
        number: PR,
        base: { sha: pr.base, repo: { full_name: REPOSITORY } },
        head: { sha: pr.head, repo: { full_name: REPOSITORY } },
      },
    },
  };
  try {
    const result = await runAction({ workspace, runnerTemp, inputs, event, api });
    return {
      state: result.outputs('verdict', 'state'),
      digest: result.outputs('verdict', 'diff-digest'),
      failed: result.failed,
      status: api.statuses[0],
      comment: api.comments.at(-1)?.body ?? '',
      log: result.log,
    };
  } finally {
    fs.rmSync(runnerTemp, { recursive: true, force: true });
  }
}

const sentence = (others = '', approval = false) =>
  `ℹ️ **This pull request changes the capture spec (\`e2e/styleproof.spec.ts\`)**, so both sides were measured with the pull request's version of it${others}. ` +
  `Anything that version no longer measures (pages, widths, ignored elements, routes it skips) was not compared, so read the change to ${others ? 'those files' : 'it'}.` +
  (approval ? " A reviewer's approval is needed for this change, even where no style changed." : '');
const HELPER = ' and of the 1 other file beside it that StyleProof takes with it (`e2e/helper.ts`)';
const CAPTURED_WITH_HEAD =
  /styleproof-ci: e2e\/styleproof\.spec\.ts differs between the base commit and [0-9a-f]{40}: capturing both sides with the [0-9a-f]{40} version of the spec and the files beside it/;
const APPROVE_BOX = '- [ ] **Approve all changes**';
const CERTIFY_SPEC_LINE =
  "_Certify mode does not accept a pull request that changes the capture spec: the spec is what measures the change, so nothing done inside this pull request lets it through. Once merged it is the base's spec; to let a spec change through inside a pull request, use review-gate mode, where a reviewer approves it._";

/** What review-gate and certify show for a pull request that changes the spec: held, never green on its own. */
function expectHeld(gate: Run, certify: Run, others: string) {
  expect(gate.state, gate.log).toBe('STYLE_REVIEW_REQUIRED');
  expect(gate.failed).toBe(false);
  expect(gate.status.state).toBe('failure');
  expect(gate.comment).toContain(APPROVE_BOX);
  expect(gate.comment.split('\n')[3], gate.comment).toBe(sentence(others, true));
  expect(certify.failed, certify.log).toBe(true);
  expect(certify.comment.split('\n')[3], certify.comment).toBe(sentence(others));
  expect(certify.comment).toContain(CERTIFY_SPEC_LINE);
  expect(certify.comment).not.toContain(APPROVE_BOX);
}

/** An approval of this exact run turns review-gate green; a further push that edits the spec needs a new one. */
async function expectApprovalBound(pr: PullRequest, gate: Run, next: Commit) {
  const approved = await report(pr, 'review-gate', { approvedDigest: gate.digest });
  expect(approved.status.state, approved.log).toBe('success');
  expect(approved.status.description).toMatch(/^Approved by @reviewer/);
  const edited = push(pr, next);
  const again = await report(edited, 'review-gate', { approvedDigest: gate.digest });
  expect(again.digest).not.toBe(gate.digest);
  expect(again.state).toBe('STYLE_REVIEW_REQUIRED');
  expect(again.status.state, 'the earlier approval does not cover the edited spec').toBe('failure');
  expect(again.comment).toContain(APPROVE_BOX);
}

type Run = Awaited<ReturnType<typeof report>>;
const red = 'rgb(200, 0, 0)';

const HELD: Record<
  string,
  { base: Commit; head: Commit; others?: string; shows?: string; next?: Commit; advisory?: boolean }
> = {
  // The reviewer's reproduction A: a surface deleted from the spec while its page is restyled.
  'deletes a surface from the spec and restyles its page': {
    base: { site: { pages: ['about', 'pricing'] }, spec: explicit(['home', 'about', 'pricing']) },
    head: { site: { pages: ['about', 'pricing'], colours: { pricing: red } }, spec: explicit(['home', 'about']) },
    others: HELPER,
    advisory: true,
    next: {
      site: { pages: ['about', 'pricing'], colours: { pricing: red } },
      spec: explicit(['home', 'about'], { comment: '// tidy' }),
    },
  },
  // B: the list lives in a helper beside the spec; the spec gets a comment-only edit.
  'narrows the list in a helper, with a comment-only spec edit': {
    base: {
      site: { pages: ['about', 'pricing'] },
      spec: explicit([], { fromHelper: true }),
      files: surfacesHelper(['home', 'about', 'pricing']),
    },
    head: {
      site: { pages: ['about', 'pricing'], colours: { pricing: red } },
      spec: explicit([], { fromHelper: true, comment: '// tidy' }),
      files: surfacesHelper(['home', 'about']),
    },
    others:
      ' and of the 2 other files beside it that StyleProof takes with it (`e2e/surfaces.ts`, changed here; `e2e/helper.ts`)',
  },
  // A crawl narrowed with `match` and a shorter `expected`.
  'narrows a crawl with match': {
    base: { site: { pages: ['about', 'pricing'] }, spec: crawl({ expected: ['about', 'index', 'pricing'] }) },
    head: {
      site: { pages: ['about', 'pricing'], colours: { pricing: red } },
      spec: crawl({ expected: ['about'], match: '/about/' }),
    },
    others: HELPER,
  },
  // `ignore` grows to cover what the pull request restyles.
  'ignores the element it restyles': {
    base: { site: { pages: ['about'] }, spec: crawl({ expected: ['about', 'index'] }) },
    head: {
      site: { pages: ['about'], colours: { about: red } },
      spec: crawl({ expected: ['about', 'index'], ignore: "['main']" }),
    },
    others: HELPER,
    advisory: true,
  },
  // A pinned width dropped while a rule only that width shows changes.
  'drops a width whose rule it changes': {
    base: {
      site: { pages: ['about'], narrow: 'rgb(0, 0, 0)' },
      spec: crawl({ expected: ['about', 'index'], widths: [1280, 600] }),
    },
    head: { site: { pages: ['about'], narrow: red }, spec: crawl({ expected: ['about', 'index'], widths: [1280] }) },
    others: HELPER,
    advisory: true,
  },
  // The #1623 path: the page list the report asked for, pasted in, with no style change.
  'adds only the page list': {
    base: { site: { pages: ['about'] }, spec: crawl() },
    head: { site: { pages: ['about'] }, spec: crawl({ expected: ['about', 'index'] }) },
    others: HELPER,
    shows: '✓ No reviewable computed-style changes',
    next: { site: { pages: ['about'] }, spec: crawl({ expected: ['about', 'index'], comment: '// tidy' }) },
  },
  // A page added to the site and the list: reviewed as new, and the spec change held with it.
  'adds a page': {
    base: { site: { pages: ['about'] }, spec: crawl({ expected: ['about', 'index'] }) },
    head: { site: { pages: ['about', 'pricing'] }, spec: crawl({ expected: ['about', 'index', 'pricing'] }) },
    others: HELPER,
    shows: '🆕 **1 new surface** with no baseline to compare: `pricing @ 1280`.',
  },
};

for (const [title, { base, head, others = '', shows, next, advisory }] of Object.entries(HELD)) {
  test(`a pull request that ${title}: held in review-gate, failed in certify`, async () => {
    test.setTimeout(300_000);
    const pr = await pullRequest(base, head);
    try {
      expect(pr.captureLog).toMatch(CAPTURED_WITH_HEAD);
      const gate = await report(pr, 'review-gate');
      const certify = await report(pr, 'certify');
      expectHeld(gate, certify, others);
      if (shows) expect(gate.comment).toContain(shows);
      // Advisory is informational: the same edit is green there, and the sentence says what it was not able to compare.
      if (advisory) {
        const run = await report(pr, 'advisory');
        expect(run.failed, run.log).toBe(false);
        expect(run.status.state).toBe('success');
        expect(run.comment.split('\n')[3]).toBe(sentence(others));
        expect(run.comment).not.toContain(APPROVE_BOX);
        if (process.env.STYLEPROOF_RECORD_SPEC_CHANGE)
          fs.appendFileSync(
            process.env.STYLEPROOF_RECORD_SPEC_CHANGE,
            `${JSON.stringify({ title, state: run.state, status: run.status.description, sentence: run.comment.split('\n')[3] })}\n`,
          );
      }
      if (next) await expectApprovalBound(pr, gate, next);
    } finally {
      fs.rmSync(pr.work, { recursive: true, force: true });
    }
  });
}

// The base still links the page, so the crawl captures it there: the head's lack of it is a removal,
// which approval cannot clear, as on main.
test('a pull request that removes a page from the site and the spec: a removal, as on main', async () => {
  test.setTimeout(300_000);
  const pr = await pullRequest(
    { site: { pages: ['about', 'pricing'] }, spec: crawl({ expected: ['about', 'index', 'pricing'] }) },
    { site: { pages: ['about'] }, spec: crawl({ expected: ['about', 'index'] }) },
  );
  try {
    for (const mode of ['review-gate', 'certify'] as const) {
      const run = await report(pr, mode);
      expect(run.state, run.log).toBe('INVENTORY_REMOVAL_UNACKNOWLEDGED');
      expect(run.failed).toBe(true);
      expect(run.comment.split('\n')[3]).toBe(sentence(HELPER, mode === 'review-gate'));
      expect(run.comment).toContain(
        '🗑️ **1 removed surface** — in the baseline, not captured on head: `pricing @ 1280`.',
      );
    }
  } finally {
    fs.rmSync(pr.work, { recursive: true, force: true });
  }
});

// The spec is unchanged, so each side runs its own files exactly as before: no overlay, no sentence,
// and the helper's effect (the heading ignored on the head) is a change to review, not applied to both sides.
test('a pull request that changes only a helper beside the spec: compared as on main', async () => {
  test.setTimeout(300_000);
  const pr = await pullRequest(
    {
      site: { pages: ['about'] },
      spec: crawl({ expected: ['about', 'index'], ignore: 'ignored', helperImport: true }),
    },
    {
      site: { pages: ['about'] },
      spec: crawl({ expected: ['about', 'index'], ignore: 'ignored', helperImport: true }),
      files: { 'e2e/helper.ts': "export const ignored: string[] = ['h1'];\n" },
    },
  );
  try {
    expect(pr.captureLog).not.toMatch(/differs between the base commit|overlaying/);
    const gate = await report(pr, 'review-gate');
    const certify = await report(pr, 'certify');
    for (const run of [gate, certify]) {
      expect(run.state, run.log).toBe('STYLE_REVIEW_REQUIRED');
      expect(run.comment).not.toContain('changes the capture spec');
      expect(run.comment).toContain('- The heading was removed from `about` and `index` at 1280px wide.');
    }
    expect(gate.comment).toContain(APPROVE_BOX);
    expect(certify.failed).toBe(true);
  } finally {
    fs.rmSync(pr.work, { recursive: true, force: true });
  }
});

// Advisory mode is informational: the sentence is shown, nothing is held, the check stays green.
test('advisory mode shows the sentence and holds nothing', async () => {
  test.setTimeout(300_000);
  const pr = await pullRequest(HELD['adds only the page list'].base, HELD['adds only the page list'].head);
  try {
    const run = await report(pr, 'advisory');
    expect(run.state, run.log).toBe('NO_REVIEWABLE_STYLE_CHANGES');
    expect(run.failed).toBe(false);
    expect(run.status.state).toBe('success');
    expect(run.comment.split('\n')[3]).toBe(sentence(HELPER));
    expect(run.comment).not.toContain(APPROVE_BOX);
  } finally {
    fs.rmSync(pr.work, { recursive: true, force: true });
  }
});
