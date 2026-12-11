// Run action.yml's literal steps locally, in order, the way a runner does: each step's `if:`
// under GitHub's status functions, `${{ }}` expressions from the inputs, step outputs and run,
// bash steps under `bash --noprofile --norc -eo pipefail`, github-script steps in process. A
// fake GitHub API records comments and statuses. Steps that install the Action's runtime or
// upload artifacts are stood in for: the build under test is the runtime, and an upload's
// outputs are fixed. Tests compare what two runs did, so every source of difference between
// them is an input the test chose.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const action = yaml.load(fs.readFileSync(path.join(root, 'action.yml'), 'utf8'));
const nativeRequire = createRequire(import.meta.url);
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const RUN_ID = '9001';

/** GitHub's expression subset action.yml uses: literals, ==, !=, &&, ||, !, toJSON() and status functions. */
function evaluate(expression, scope, status) {
  const source = expression
    .replace(/\b(success|failure|always|cancelled)\(\)/g, (_, name) => `__status.${name}`)
    .replace(/\btoJSON\(/g, 'JSON.stringify(')
    .replace(/\b(?:inputs|steps|github|needs|runner)\.[A-Za-z0-9_.-]*[A-Za-z0-9_]/g, (key) =>
      JSON.stringify(scope(key)),
    );
  return Function(
    '__status',
    `return (${source});`,
  )({
    success: !status.failed && !status.cancelled,
    failure: status.failed,
    always: true,
    cancelled: status.cancelled,
  });
}

/** Resolve a workflow's `${{ }}` expressions against fixed values, as GitHub does before a step runs. */
export const resolveExpressions = (text, values) =>
  substitute(text, (key) => values[key] ?? '', { failed: false, cancelled: false });

const substitute = (text, scope, status) =>
  String(text).replace(/\$\{\{\s*(.+?)\s*\}\}/g, (_, expression) => {
    const value = evaluate(expression, scope, status);
    return value === undefined || value === null ? '' : String(value);
  });

function parseOutputs(file) {
  const outputs = {};
  if (!fs.existsSync(file)) return outputs;
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  for (let index = 0; index < lines.length; index++) {
    const heredoc = /^([^=<]+)<<(.+)$/.exec(lines[index]);
    if (heredoc) {
      const body = [];
      while (++index < lines.length && lines[index] !== heredoc[2]) body.push(lines[index]);
      outputs[heredoc[1]] = body.join('\n');
    } else if (lines[index].includes('=')) {
      const at = lines[index].indexOf('=');
      outputs[lines[index].slice(0, at)] = lines[index].slice(at + 1);
    }
  }
  return outputs;
}

/** A GitHub API that keeps comments and statuses for one pull request. */
export function fakeGitHub({ headSha, baseSha, repository, prNumber, headRepository = repository, readOnly = false }) {
  const [owner, repo] = repository.split('/');
  const comments = [];
  const statuses = [];
  const calls = [];
  let nextId = 100;
  const bot = { type: 'Bot', login: 'github-actions[bot]' };
  const pull = {
    number: prNumber,
    state: 'open',
    head: { sha: headSha, ref: 'feature', repo: { full_name: headRepository } },
    base: { sha: baseSha, ref: 'main', repo: { full_name: repository } },
    user: { login: 'pull-request-author' },
  };
  const rest = {
    issues: {
      listComments: async () => ({ data: comments.map((comment) => ({ ...comment })) }),
      getComment: async ({ comment_id }) => ({ data: comments.find((comment) => comment.id === comment_id) }),
      createComment: async ({ body }) => {
        const comment = { id: nextId++, body, user: bot };
        comments.push(comment);
        return { data: comment };
      },
      updateComment: async ({ comment_id, body }) => {
        const comment = comments.find((entry) => entry.id === comment_id);
        comment.body = body;
        return { data: comment };
      },
    },
    repos: {
      createCommitStatus: async (parameters) => {
        const status = {
          id: nextId++,
          creator: bot,
          created_at: new Date(Date.now() + nextId).toISOString(),
          ...parameters,
        };
        statuses.unshift(status);
        return { data: status };
      },
      listCommitStatusesForRef: async () => ({ data: statuses.map((status) => ({ ...status })) }),
      listPullRequestsAssociatedWithCommit: async () => ({ data: [pull] }),
      getCollaboratorPermissionLevel: async () => ({ data: { permission: 'write' } }),
    },
    pulls: { get: async () => ({ data: pull }), list: async () => ({ data: [pull] }) },
    actions: {
      getWorkflowRun: async () => ({ data: { status: 'in_progress', conclusion: null, run_attempt: 1 } }),
      listWorkflowRunsForRepo: async () => ({ data: { workflow_runs: [] } }),
      listWorkflowRunArtifacts: async () => ({ data: { artifacts: [] } }),
    },
  };
  const record = (namespace) =>
    new Proxy(rest[namespace] ?? {}, {
      get(target, method) {
        return async (parameters) => {
          calls.push(`${namespace}.${String(method)}`);
          if (!(method in target)) throw new Error(`fake GitHub has no ${namespace}.${String(method)}`);
          // A read-only token: GitHub refuses every write with 403.
          if (readOnly && /^(create|update|delete|upload)/.test(String(method)))
            throw Object.assign(new Error('Resource not accessible by integration'), { status: 403 });
          return target[method](parameters);
        };
      },
    });
  const github = {
    rest: Object.fromEntries(Object.keys(rest).map((namespace) => [namespace, record(namespace)])),
    paginate: async (route, parameters) => {
      const { data } = await route(parameters);
      return Array.isArray(data) ? data : (data.workflow_runs ?? data.artifacts ?? data);
    },
    request: async () => ({ data: {} }),
  };
  return { github, comments, statuses, calls, pull, owner, repo };
}

/**
 * Run every step of action.yml with `inputs`, in `workspace` (GITHUB_WORKSPACE). `event` is the
 * github-script context. Returns each step's outcome and outputs, and the warnings and log.
 */
export async function runAction({ workspace, runnerTemp, inputs, event, api }) {
  const values = new Map();
  for (const [name, spec] of Object.entries(action.inputs)) values.set(`inputs.${name}`, spec.default ?? '');
  for (const [name, value] of Object.entries(inputs)) values.set(`inputs.${name}`, String(value));
  values.set('inputs.github-token', 'token');
  const repository = `${api.owner}/${api.repo}`;
  const github = {
    run_id: RUN_ID,
    run_attempt: '1',
    repository,
    sha: event.sha,
    token: 'token',
    event_name: event.eventName,
  };
  const scope = (key) => {
    if (values.has(key)) return values.get(key);
    if (key.startsWith('github.')) return github[key.slice(7)] ?? '';
    return '';
  };
  const status = { failed: false, cancelled: false };
  const steps = [];
  const warnings = [];
  const log = [];
  const summary = path.join(runnerTemp, 'step-summary.md');
  const context = {
    eventName: event.eventName,
    payload: event.payload,
    actor: event.actor ?? 'contributor',
    sha: event.sha,
    runId: Number(RUN_ID),
    runNumber: 1,
    repo: { owner: api.owner, repo: api.repo },
  };
  for (const [index, step] of action.runs.steps.entries()) {
    const id = step.id ?? `step-${index}`;
    const label = step.id ?? step.name;
    const runs = evaluate(String(step.if ?? 'success()').replace(/^\$\{\{\s*|\s*\}\}$/g, ''), scope, status);
    const hasStatusFunction = /\b(success|failure|always|cancelled)\(\)/.test(String(step.if ?? ''));
    if (!runs || (!hasStatusFunction && status.failed)) {
      steps.push({ label, outcome: 'skipped' });
      values.set(`steps.${id}.outcome`, 'skipped');
      continue;
    }
    const env = Object.fromEntries(
      Object.entries(step.env ?? {}).map(([name, value]) => [name, substitute(value, scope, status)]),
    );
    const outputFile = path.join(runnerTemp, `output-${index}`);
    let outcome = 'success';
    let outputs = {};
    if (step.name === 'Install StyleProof action runtime') {
      // The build under test is the runtime.
    } else if (step.run) {
      const script = path.join(runnerTemp, `step-${index}.sh`);
      fs.writeFileSync(script, substitute(step.run, scope, status));
      const result = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', script], {
        cwd: workspace,
        encoding: 'utf8',
        env: {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          GITHUB_ACTION_PATH: root,
          GITHUB_WORKSPACE: workspace,
          GITHUB_OUTPUT: outputFile,
          GITHUB_STEP_SUMMARY: summary,
          GITHUB_REPOSITORY: repository,
          GITHUB_RUN_ID: RUN_ID,
          GITHUB_RUN_ATTEMPT: '1',
          RUNNER_TEMP: runnerTemp,
          ...env,
        },
      });
      log.push(`## ${label}\n${result.stdout}${result.stderr}`);
      for (const line of `${result.stdout}${result.stderr}`.matchAll(/^::warning::(.*)$/gm)) warnings.push(line[1]);
      if (result.status !== 0) outcome = 'failure';
      outputs = parseOutputs(outputFile);
    } else if (step.uses?.startsWith('actions/github-script@')) {
      const script = substitute(step.with.script, scope, status);
      const set = {};
      let failedByCore = false;
      const core = {
        setOutput: (name, value) => (set[name] = String(value)),
        info: (line) => log.push(`${label}: ${line}`),
        notice: (line) => log.push(`${label}: notice ${line}`),
        debug: () => {},
        warning: (line) => warnings.push(String(line)),
        error: (line) => log.push(`${label}: error ${line}`),
        setFailed: (line) => {
          failedByCore = true;
          log.push(`${label}: failed ${line}`);
        },
        summary: {
          addRaw() {
            return this;
          },
          addHeading() {
            return this;
          },
          write: async () => {},
        },
      };
      const previous = { ...process.env };
      const directory = process.cwd();
      Object.assign(process.env, {
        GITHUB_ACTION_PATH: root,
        GITHUB_WORKSPACE: workspace,
        RUNNER_TEMP: runnerTemp,
        GITHUB_STEP_SUMMARY: summary,
        ...env,
      });
      process.chdir(workspace);
      try {
        await new AsyncFunction('require', 'github', 'context', 'core', script)(
          nativeRequire,
          api.github,
          context,
          core,
        );
        if (failedByCore) outcome = 'failure';
      } catch (error) {
        log.push(`${label}: threw ${error?.stack ?? error}`);
        outcome = 'failure';
      } finally {
        process.chdir(directory);
        for (const name of Object.keys(process.env)) if (!(name in previous)) delete process.env[name];
        Object.assign(process.env, previous);
      }
      outputs = set;
    } else if (step.uses?.startsWith('actions/upload-artifact@')) {
      outputs = {
        'artifact-id': '4451',
        'artifact-url': `https://github.com/${repository}/actions/runs/${RUN_ID}/artifacts/4451`,
        'artifact-digest': 'a'.repeat(64),
      };
    }
    if (outcome === 'failure') status.failed = true;
    steps.push({ label, outcome });
    values.set(`steps.${id}.outcome`, outcome);
    values.set(`steps.${id}.conclusion`, outcome);
    for (const [name, value] of Object.entries(outputs)) values.set(`steps.${id}.outputs.${name}`, value);
  }
  return {
    failed: status.failed,
    steps,
    outputs: (id, name) => values.get(`steps.${id}.outputs.${name}`) ?? '',
    warnings,
    log: log.join('\n'),
    summary: fs.existsSync(summary) ? fs.readFileSync(summary, 'utf8') : '',
  };
}

/** A fresh runner temp folder, removed by the caller. */
export const runnerTempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-runner-'));
