/**
 * #1624: a pull request that changes the capture spec gets a report.
 *
 * Each case is a real pull request on a small crawled site: the generated workflow's map step
 * runs `styleproof-ci` with a real browser on the base and head commits, then every step of
 * action.yml runs on those maps with the inputs `styleproof-init` generates, in review-gate and
 * in certify mode. What a reviewer sees (trust state, status, comment) is the real verdict's.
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

/** A site whose home page links to each page in site.json; every page has its own colour. */
const SERVER = `import fs from 'node:fs';
import http from 'node:http';
const port = Number(process.argv[2]);
const { pages } = JSON.parse(fs.readFileSync(new URL('./site.json', import.meta.url), 'utf8'));
const colours = { about: 'rgb(0, 90, 0)', pricing: 'rgb(120, 0, 0)' };
const nav = ['<a href="/">Home</a>', ...pages.map((p) => \`<a href="/\${p}">\${p}</a>\`)].join(' ');
const page = (title, colour) => \`<!doctype html><html><head><meta charset="utf-8"><style>
  body { margin: 0; font-family: sans-serif; } nav { padding: 12px; background: rgb(240, 240, 240); }
  main { padding: 24px; color: \${colour}; }
</style></head><body><nav>\${nav}</nav><main><h1>\${title}</h1></main></body></html>\`;
http.createServer((req, res) => {
  const name = req.url.split('?')[0].replace(/^\\//, '');
  res.setHeader('content-type', 'text/html');
  if (!name) return res.end(page('Home', 'rgb(0, 0, 0)'));
  if (!pages.includes(name)) { res.statusCode = 404; return res.end('<!doctype html><title>404</title><p>missing</p>'); }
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

type Spec = { expected?: string[]; helper?: boolean };
type Commit = { pages: string[]; spec: Spec; helper?: string };

function specSource(generated: string, spec: Spec): string {
  let source = generated;
  if (spec.helper) {
    // The consumer spec's own import, built so it never reads as one of this file's imports.
    const helper = JSON.stringify('./helper').replaceAll('"', "'");
    source = `import { ignored } from ${helper};\n${source}`.replace('  ignore: [],', '  ignore: ignored,');
  }
  if (spec.expected) {
    source = source.replace(
      "  from: '/',",
      `  from: '/',\n  expected: ${JSON.stringify(spec.expected).replaceAll('"', "'")},`,
    );
  }
  return source;
}

/** Commit `state` on top of the generated scaffold and return its SHA. */
function commit(repo: string, generatedSpec: string, state: Commit, message: string): string {
  fs.writeFileSync(path.join(repo, 'site.json'), JSON.stringify({ pages: state.pages }));
  fs.writeFileSync(path.join(repo, 'e2e/styleproof.spec.ts'), specSource(generatedSpec, state.spec));
  fs.writeFileSync(
    path.join(repo, 'e2e/helper.ts'),
    `export const ignored: string[] = ${JSON.stringify(state.helper ? [state.helper] : [])};\n`,
  );
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-qm', message]);
  return git(repo, ['rev-parse', 'HEAD']);
}

type PullRequest = { repo: string; mapsRoot: string; base: string; head: string; work: string; captureLog: string };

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

  const mapsRoot = path.join(work, 'runner');
  const workflow = fs.readFileSync(path.join(repo, '.github/workflows/styleproof.yml'), 'utf8');
  const script = workflow
    .match(/- id: maps[\s\S]*?run: \|\n([\s\S]*?)\n {6}- (?:uses|if|name):/)?.[1]
    ?.split('\n')
    .map((line) => line.replace(/^ {10}/, ''))
    .join('\n')
    .replaceAll('${{ github.event.pull_request.base.sha }}', baseSha)
    .replaceAll('${{ github.event.pull_request.head.sha }}', headSha)
    .replaceAll('${{ runner.temp }}', mapsRoot);
  expect(script).toContain('--spec-ref-if-missing "$HEAD_SHA"');
  fs.mkdirSync(mapsRoot, { recursive: true });
  const capture = spawnSyncToCompletion('/bin/bash', ['-c', script!], {
    cwd: repo,
    encoding: 'utf8',
    env: env({ GITHUB_OUTPUT: path.join(work, 'github-output') }),
  });
  expect(capture.status, capture.stderr + capture.stdout).toBe(0);
  return {
    repo,
    mapsRoot,
    base: baseSha,
    head: headSha,
    work,
    captureLog: `${capture.stderr}\n--- stdout\n${capture.stdout}`,
  };
}

/** Every action.yml step on the pull request's maps, with the inputs init generates for `mode`. */
async function report(pr: PullRequest, mode: 'review-gate' | 'certify') {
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
      .readFileSync(path.join(pr.work, 'github-output'), 'utf8')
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
      failed: result.failed,
      status: api.statuses[0],
      comment: api.comments.at(-1)?.body ?? '',
      log: result.log,
    };
  } finally {
    fs.rmSync(runnerTemp, { recursive: true, force: true });
  }
}

const NOTE =
  "ℹ️ **This pull request changes the capture spec (`e2e/styleproof.spec.ts`)**, so both sides were captured with the pull request's version of it. Pages the changed spec no longer captures are not compared, so read the change to the spec itself.";
const CAPTURED_WITH_HEAD =
  /styleproof-ci: e2e\/styleproof\.spec\.ts differs between the base commit and [0-9a-f]{40}: capturing both sides with the [0-9a-f]{40} version of the spec and the files beside it/;
const APPROVE_BOX = '- [ ] **Approve all changes**';

type Run = Awaited<ReturnType<typeof report>>;
type Case = {
  base: Commit;
  head: Commit;
  /** The trust state both modes reach: the verdict does not depend on the mode. */
  state: string;
  /** What the comment names besides the note. */
  shows: string;
  check: (gate: Run, certify: Run) => void;
};

const CASES: Record<string, Case> = {
  // The #1623 path: the list the report asked for, pasted into the pull request.
  'adds only the page list': {
    base: { pages: ['about'], spec: {} },
    head: { pages: ['about'], spec: { expected: ['about', 'index'] } },
    state: 'NO_REVIEWABLE_STYLE_CHANGES',
    shows: '✓ No reviewable computed-style changes',
    check: (gate, certify) => {
      expect(gate.failed).toBe(false);
      expect(gate.status.state).toBe('success');
      expect(certify.failed).toBe(false);
    },
  },
  // The base runs the head's list against base pages: the new page is reviewed as new.
  'adds a page': {
    base: { pages: ['about'], spec: { expected: ['about', 'index'] } },
    head: { pages: ['about', 'pricing'], spec: { expected: ['about', 'index', 'pricing'] } },
    state: 'STYLE_REVIEW_REQUIRED',
    shows: '🆕 **1 new surface** with no baseline to compare: `pricing @ 1280`.',
    check: (gate, certify) => {
      expect(gate.failed).toBe(false);
      expect(gate.status.state).toBe('failure');
      expect(gate.comment).toContain(APPROVE_BOX);
      expect(certify.failed).toBe(true);
    },
  },
  // The base still links the page, so the crawl captures it there and the head's lack of it is a removal.
  'removes a page': {
    base: { pages: ['about', 'pricing'], spec: { expected: ['about', 'index', 'pricing'] } },
    head: { pages: ['about'], spec: { expected: ['about', 'index'] } },
    state: 'INVENTORY_REMOVAL_UNACKNOWLEDGED',
    shows: '🗑️ **1 removed surface** — in the baseline, not captured on head: `pricing @ 1280`.',
    check: (gate, certify) => {
      expect(gate.failed).toBe(true);
      expect(gate.status.state).toBe('failure');
      expect(gate.comment).not.toContain(APPROVE_BOX);
      expect(certify.failed).toBe(true);
    },
  },
  // The spec is unchanged, so each side runs its own helper exactly as before: the helper's
  // effect (the heading ignored on the head) is a change to review, never hidden by running it on both sides.
  'changes only a helper beside the spec': {
    base: { pages: ['about'], spec: { expected: ['about', 'index'], helper: true } },
    head: { pages: ['about'], spec: { expected: ['about', 'index'], helper: true }, helper: 'h1' },
    state: 'STYLE_REVIEW_REQUIRED',
    shows: '- The heading was removed from `about` and `index` at 1280px wide.',
    check: (gate, certify) => {
      expect(gate.failed).toBe(false);
      expect(gate.status.state).toBe('failure');
      expect(gate.comment).toContain(APPROVE_BOX);
      expect(certify.failed).toBe(true);
    },
  },
};

for (const [title, { base, head, state, shows, check }] of Object.entries(CASES)) {
  test(`a pull request that ${title}: ${state}`, async () => {
    test.setTimeout(300_000);
    const pr = await pullRequest(base, head);
    try {
      const specChanged = !title.includes('helper');
      if (specChanged) expect(pr.captureLog).toMatch(CAPTURED_WITH_HEAD);
      else expect(pr.captureLog).not.toMatch(/differs between the base commit|overlaying/);
      const gate = await report(pr, 'review-gate');
      const certify = await report(pr, 'certify');
      for (const run of [gate, certify]) {
        expect(run.state, run.log).toBe(state);
        const lines = run.comment.split('\n');
        expect(lines[1]).toBe('## 🗺️ StyleProof report');
        if (specChanged) expect(lines[3], run.comment).toBe(NOTE);
        else expect(run.comment).not.toContain('changes the capture spec');
        expect(run.comment).toContain(shows);
      }
      check(gate, certify);
    } finally {
      fs.rmSync(pr.work, { recursive: true, force: true });
    }
  });
}
