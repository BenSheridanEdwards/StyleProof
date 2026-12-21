import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import yaml from 'js-yaml';
import { fileURLToPath } from 'node:url';
import { APPROVE_WORKFLOW } from '../bin/init/templates.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const approveYml = fs.readFileSync(path.join(root, 'example/styleproof-approve.yml'), 'utf8');
const reusableApproveYml = fs.readFileSync(
  path.join(root, '.github/workflows/styleproof-approve-reusable.yml'),
  'utf8',
);
const actionYml = fs.readFileSync(path.join(root, 'action.yml'), 'utf8');
const examplePage = fs.readFileSync(path.join(root, 'docs/example-report.md'), 'utf8');
const reference = fs.readFileSync(path.join(root, 'docs/REFERENCE.md'), 'utf8');
const liveReportScript = fs.readFileSync(path.join(root, 'scripts/live-readme-report.mjs'), 'utf8');
const liveComment = fs.readFileSync(path.join(root, 'docs/readme/live-report/comment.md'), 'utf8');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

const REPORT_SHA = 'a'.repeat(40);
const PUBLICATION_SHA = 'c'.repeat(40);
const RUN_ID = '9001';
const RUN_ATTEMPT = '2';
const REPORT_URL = `https://github.com/acme/app/blob/${PUBLICATION_SHA}/pr-7/report.md`;
const WITHDRAWN = 'Approval withdrawn by @a-reviewer — re-run StyleProof for a verdict';
const AUTHOR = 'pr-author';
const REVIEWER = 'a-reviewer';
const GRANT_LEVELS = { none: 0, read: 1, write: 2 };
const CONTENTS_INLINE_LIMIT = 1024 * 1024;
const blobSha = (source) =>
  createHash('sha1')
    .update(`blob ${Buffer.byteLength(source)}\0${source}`)
    .digest('hex');

/** The dedented github-script program a workflow file runs. */
function programSource(yml, file) {
  const step = yaml.load(yml).jobs.approve.steps.find((step) => step.with?.script);
  assert.ok(step, `${file} should contain a github-script program`);

  return step.with.script;
}

/** Compile the workflow's real github-script program — never a copy of it. */
function approveScript() {
  return reusableApproveScript({ workflowYml: approveYml });
}

/**
 * Compile the reusable workflow's program — the one adopter callers run. Its
 * inputs arrive through env, as the workflow passes them: status-context here,
 * allow-self-approval from runApprove's allowSelfApproval.
 */
function reusableApproveScript({
  runAttempt = '1',
  triggeringActor = REVIEWER,
  workflowYml = reusableApproveYml,
} = {}) {
  const source = programSource(workflowYml, 'approve workflow');
  assert.doesNotMatch(source, /\$\{\{/, 'the reusable approve program must not interpolate workflow expressions');
  const program = new AsyncFunction('github', 'context', 'core', 'require', source);

  return async (github, context) => {
    const attemptEnv = { STYLEPROOF_RUN_ATTEMPT: runAttempt, STYLEPROOF_TRIGGERING_ACTOR: triggeringActor };
    const saved = Object.fromEntries(Object.keys(attemptEnv).map((key) => [key, process.env[key]]));

    for (const [key, value] of Object.entries(attemptEnv)) {
      if (value === null) delete process.env[key];
      else process.env[key] = value;
    }

    const previous = process.env.STYLEPROOF_STATUS_CONTEXT;
    process.env.STYLEPROOF_STATUS_CONTEXT = 'StyleProof';

    try {
      await program(
        github,
        context,
        {
          setOutput: (key, value) => {
            context.approvalOutputs[key] = value;
          },
        },
        () => ({ writeFileSync() {} }),
      );
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }

      if (previous === undefined) delete process.env.STYLEPROOF_STATUS_CONTEXT;
      else process.env.STYLEPROOF_STATUS_CONTEXT = previous;
    }
  };
}

/** A caller workflow's top-level `permissions:` block as { scope: level }. */
function callerGrants(yml, file) {
  const block = yml.match(/^permissions:\n((?: {2}[a-z-]+: [a-z]+\n)+)/m);
  assert.ok(block, `${file} should declare a top-level permissions block`);
  return Object.fromEntries([...block[1].matchAll(/^ {2}([a-z-]+): ([a-z]+)$/gm)].map((m) => [m[1], m[2]]));
}

// Every approval run below holds the token the scaffolded caller grants.
const CALLER_GRANTS = callerGrants(APPROVE_WORKFLOW, 'styleproof-init approve caller');

function reportComment({ ticked = false, suffix = '', sha = REPORT_SHA } = {}) {
  return [
    '<!-- styleproof-report -->',
    '## StyleProof report',
    '',
    `- [${ticked ? 'x' : ' '}] **Approve all changes**${suffix}`,
    '',
    `### 📊 [**View the side-by-side visual report →**](${REPORT_URL})`,
    '',
    '---',
    `<!-- styleproof-sha:${sha} -->`,
    `<!-- styleproof-run-id:${RUN_ID} run-attempt:${RUN_ATTEMPT} -->`,
    '',
  ].join('\n');
}

/**
 * Drive the real program once. `existingComments` models replies already on the
 * thread so the dedupe path is exercised rather than assumed.
 */
async function runApprove({
  actor,
  author = AUTHOR,
  authorMissing = false,
  permission = 'write',
  body = reportComment({ ticked: true }),
  headSha = REPORT_SHA,
  allowSelfApproval,
  existingComments = [],
  latestStatuses,
  grants = CALLER_GRANTS,
  program = approveScript(),
  reportJson = '{"surfaces":[],"actionTrustState":"STYLE_REVIEW_REQUIRED"}',
} = {}) {
  const statuses = [];
  const created = [];
  const updated = [];
  // The token check GitHub applies: every comment here is on a pull request, so
  // pull-requests authorizes it — issues: write never does.
  const need = (scope, level) => {
    if ((GRANT_LEVELS[grants[scope]] ?? 0) < GRANT_LEVELS[level]) {
      throw Object.assign(new Error('Resource not accessible by integration'), { status: 403 });
    }
  };
  const canonicalComment = {
    id: 99,
    body,
    user: { login: 'github-actions[bot]', type: 'Bot' },
  };
  const listed = [canonicalComment, ...existingComments];
  const github = {
    paginate: async (route, params) => {
      assert.equal(route, github.rest.issues.listComments);
      assert.equal(params.issue_number, 7);
      need('pull-requests', 'read');
      return listed;
    },
    rest: {
      issues: {
        listComments: () => {
          throw new Error('list comments must go through github.paginate');
        },
        getComment: async () => {
          need('pull-requests', 'read');
          return { data: canonicalComment };
        },
        createComment: async (input) => {
          need('pull-requests', 'write');
          created.push(input);
          listed.push({ body: input.body });
        },
        updateComment: async (input) => {
          need('pull-requests', 'write');
          updated.push(input);
        },
      },
      pulls: {
        get: async () => {
          need('pull-requests', 'read');
          return { data: { head: { sha: headSha }, user: authorMissing ? null : { login: author } } };
        },
      },
      repos: {
        getCollaboratorPermissionLevel: async () => {
          if (permission === 'none') throw new Error('not a collaborator');
          return { data: { permission } };
        },
        listCommitStatusesForRef: async () => {
          need('statuses', 'read');
          return {
            data: latestStatuses ?? [
              {
                context: 'StyleProof',
                state: 'failure',
                description: 'StyleProof changes need sign-off — tick the box in the report comment',
                target_url: REPORT_URL,
                creator: { login: 'github-actions[bot]', type: 'Bot' },
              },
            ],
          };
        },
        getContent: async ({ path: reportPath, ref }) => {
          need('contents', 'read');
          assert.equal(ref, PUBLICATION_SHA);
          const source = reportPath.endsWith('/report.md')
            ? `# report\n<!-- styleproof-receipt head-sha:${REPORT_SHA} run-id:${RUN_ID} run-attempt:${RUN_ATTEMPT} -->\n`
            : reportJson;
          // The contents API inlines a file only up to 1 MB; larger files come back
          // with encoding "none", empty content, and the blob sha to fetch instead.
          if (Buffer.byteLength(source) > CONTENTS_INLINE_LIMIT) {
            return {
              data: {
                type: 'file',
                encoding: 'none',
                content: '',
                size: Buffer.byteLength(source),
                sha: blobSha(source),
              },
            };
          }
          return {
            data: {
              type: 'file',
              encoding: 'base64',
              content: Buffer.from(source).toString('base64'),
            },
          };
        },
        createCommitStatus: async (input) => {
          need('statuses', 'write');
          statuses.push(input);
        },
      },
      git: {
        getBlob: async ({ file_sha: fileSha }) => {
          need('contents', 'read');
          assert.equal(fileSha, blobSha(reportJson), 'the blob is read by the sha the contents API named');
          return { data: { sha: fileSha, encoding: 'base64', content: Buffer.from(reportJson).toString('base64') } };
        },
      },
    },
  };
  const context = {
    repo: { owner: 'acme', repo: 'app' },
    runId: 123,
    approvalOutputs: {},
    payload: { sender: { login: actor }, comment: { id: 99 }, issue: { number: 7 } },
  };

  const previous = process.env.STYLEPROOF_ALLOW_SELF_APPROVAL;
  if (allowSelfApproval === undefined) delete process.env.STYLEPROOF_ALLOW_SELF_APPROVAL;
  else process.env.STYLEPROOF_ALLOW_SELF_APPROVAL = allowSelfApproval;
  try {
    await program(github, context);
  } finally {
    if (previous === undefined) delete process.env.STYLEPROOF_ALLOW_SELF_APPROVAL;
    else process.env.STYLEPROOF_ALLOW_SELF_APPROVAL = previous;
  }

  return { statuses, created, updated, outputs: context.approvalOutputs };
}

for (const [file, workflowYml] of [
  ['reusable', reusableApproveYml],
  ['example', approveYml],
]) {
  for (const [state, description] of [
    ['failure', 'StyleProof run failed — see the run'],
    ['failure', 'StyleProof evidence failed'],
    ['failure', 'CERTIFICATION_FAILED'],
    ['failure', 'StyleProof partial-baseline'],
    ['failure', 'StyleProof run cancelled'],
    ['failure', 'StyleProof capture failed'],
    ['pending', 'StyleProof evidence pending'],
    ['pending', 'StyleProof report running — no verdict yet'],
  ]) {
    test(`${file}: tick → untick → tick cannot clear ${description} (#1261)`, async () => {
      const latestStatuses = [
        {
          context: 'StyleProof',
          state,
          description,
          creator: { login: 'github-actions[bot]', type: 'Bot' },
        },
      ];
      const results = [];
      for (const ticked of [true, false, true]) {
        const result = await runApprove({
          actor: REVIEWER,
          body: reportComment({ ticked, suffix: ' — _approved by @a-reviewer_' }),
          latestStatuses,
          program: reusableApproveScript({ workflowYml }),
        });
        latestStatuses.unshift(
          ...result.statuses.map((status) => ({
            ...status,
            creator: { login: 'github-actions[bot]', type: 'Bot' },
          })),
        );
        results.push(result);
      }
      assert.notEqual(latestStatuses[0].state, 'success');
      assert.deepEqual(results[0].statuses, [], 'the first tick refuses the unfinished or failed run');
      assert.deepEqual(
        results[1].statuses.map(({ state, description, target_url }) => ({ state, description, target_url })),
        description === 'StyleProof report running — no verdict yet'
          ? [{ state: 'failure', description: WITHDRAWN, target_url: REPORT_URL }]
          : [],
        'untick preserves diagnostics and revokes receipts during the in-flight pending',
      );
      assert.deepEqual(results[2].statuses, [], 'the following tick refuses the newest status');
      assert.deepEqual(
        results.flatMap((result) => result.created),
        [],
        'no new reply wording',
      );
      assert.equal(results[1].updated[0].body, reportComment());
    });
  }
  test(`${file}: approve → re-run pending → untick revokes the receipt in the Action gate (#1261)`, async () => {
    const digest = 'd'.repeat(64);
    const canonical = { login: 'github-actions[bot]', type: 'Bot' };
    const approval = await runApprove({
      actor: REVIEWER,
      program: reusableApproveScript({ workflowYml }),
      reportJson: JSON.stringify({ actionTrustState: 'STYLE_REVIEW_REQUIRED', reviewDigest: digest }),
    });
    const prior = { ...approval.statuses[0], creator: canonical, created_at: '2026-10-20T10:00:30Z' };
    const pending = {
      context: 'StyleProof',
      state: 'pending',
      description: 'StyleProof report running — no verdict yet',
      creator: canonical,
    };
    const statuses = [pending, prior];
    const gateStep = yaml.load(actionYml).runs.steps.find((step) => step.id === 'gate');
    const script = gateStep.with.script
      .replaceAll('${{ steps.verdict.outputs.diff-digest }}', digest)
      .replaceAll('${{ steps.context.outputs.pr-number }}', '7')
      .replaceAll('${{ steps.context.outputs.head-sha }}', REPORT_SHA)
      .replaceAll('${{ steps.diff.outputs.changed }}', 'true')
      .replaceAll('${{ steps.context.outputs.untrusted-capture }}', 'false');
    assert.doesNotMatch(script, /\$\{\{/);
    const outputs = {};
    const github = {
      rest: {
        actions: {
          getWorkflowRun: async () => ({
            data: {
              status: 'completed',
              conclusion: 'success',
              event: 'issue_comment',
              head_branch: 'main',
              triggering_actor: { login: REVIEWER },
              run_started_at: '2026-10-20T10:00:00Z',
              updated_at: '2026-10-20T10:01:00Z',
            },
          }),
          listWorkflowRunArtifacts: async () => ({
            data: { artifacts: [{ name: approval.outputs['approval-artifact'], expired: false }] },
          }),
        },
        repos: { listCommitStatusesForRef: async () => ({ data: statuses }) },
      },
    };
    const gate = new AsyncFunction('github', 'context', 'core', 'process', script);
    const context = { repo: { owner: 'acme', repo: 'app' }, payload: { repository: { default_branch: 'main' } } };
    const core = {
      setOutput: (key, value) => {
        outputs[key] = value;
      },
    };
    const environment = {
      GITHUB_ACTION_PATH: new URL('../', import.meta.url).pathname,
      STYLEPROOF_STATUS_CONTEXT: 'StyleProof',
    };
    await gate(github, context, core, { env: environment });
    assert.equal(outputs.approved, 'true', 'the receipt carries forward before the untick');
    const withdrawal = await runApprove({
      actor: REVIEWER,
      body: reportComment({ suffix: ' — _approved by @a-reviewer_' }),
      latestStatuses: statuses,
      program: reusableApproveScript({ workflowYml }),
    });
    assert.deepEqual(
      withdrawal.statuses.map(({ state, description }) => ({ state, description })),
      [{ state: 'failure', description: WITHDRAWN }],
    );
    statuses.unshift(...withdrawal.statuses.map((status) => ({ ...status, creator: canonical })));
    await gate(github, context, core, { env: environment });
    assert.equal(outputs.approved, 'false', 'untick during the re-run revokes the old receipt');
    assert.equal(outputs.approver, '');
    assert.deepEqual(withdrawal.created, []);
    assert.equal(withdrawal.updated[0].body, reportComment());
  });
  test(`${file}: tick refuses the withdrawn description (#1261)`, async () => {
    const result = await runApprove({
      actor: REVIEWER,
      latestStatuses: [
        {
          context: 'StyleProof',
          state: 'failure',
          description: WITHDRAWN,
          target_url: REPORT_URL,
          creator: { login: 'github-actions[bot]', type: 'Bot' },
        },
      ],
      program: reusableApproveScript({ workflowYml }),
    });
    assert.deepEqual(result.statuses, []);
    assert.deepEqual(result.outputs, {});
  });
  test(`${file}: untick without a report URL still revokes approval (#1261)`, async () => {
    const body = reportComment({ suffix: ' — _approved by @a-reviewer_' }).replace(REPORT_URL, '');
    const result = await runApprove({
      actor: REVIEWER,
      body,
      latestStatuses: [],
      program: reusableApproveScript({ workflowYml }),
    });
    assert.equal(result.statuses[0]?.state, 'failure');
    assert.equal(result.statuses[0]?.description, WITHDRAWN);
    assert.ok(!Object.hasOwn(result.statuses[0], 'target_url'));
    assert.deepEqual(result.created, []);
    assert.equal(result.updated[0].body, reportComment().replace(REPORT_URL, ''));
  });
  test(`${file}: untick preserves diagnostics and only writes a withdrawal when needed (#1261)`, async () => {
    const canonical = { login: 'github-actions[bot]', type: 'Bot' };
    for (const [latest, allowed, withdrawn = false] of [
      [{ state: 'success', description: 'Approved by @a-reviewer (run 123)' }, true],
      [{ state: 'failure', description: 'Tick "Approve all changes" to sign off', target_url: REPORT_URL }, true],
      [
        {
          state: 'pending',
          description: 'Fork PR — maps captured in an untrusted job; maintainer approval required',
          target_url: REPORT_URL,
        },
        true,
      ],
      [{ state: 'success', description: 'No reviewable style changes' }, false],
      [{ state: 'failure', description: 'StyleProof evidence failed' }, false],
      [{ state: 'failure', description: 'StyleProof run cancelled' }, false],
      [{ state: 'pending', description: 'StyleProof report running — no verdict yet' }, false, true],
      [{ state: 'pending', description: 'StyleProof evidence pending' }, false],
      [
        {
          state: 'failure',
          description: 'Tick "Approve all changes" to sign off',
          target_url: 'https://example.com/stale',
        },
        false,
      ],
      [
        { state: 'success', description: 'Approved by @a-reviewer', creator: { login: 'other[bot]', type: 'Bot' } },
        false,
        true,
      ],
      [
        {
          state: 'success',
          description: 'Approved by @a-reviewer',
          creator: { login: 'github-actions[bot]', type: 'User' },
        },
        false,
        true,
      ],
      [null, false, true],
    ]) {
      const result = await runApprove({
        actor: AUTHOR,
        body: reportComment({ suffix: ' — _approved by @a-reviewer_' }),
        latestStatuses: latest
          ? [
              { context: 'unrelated', state: 'success' },
              { context: 'StyleProof', creator: canonical, ...latest },
            ]
          : [],
        program: reusableApproveScript({ workflowYml }),
      });
      assert.deepEqual(
        result.statuses.map(({ state, description, target_url }) => ({ state, description, target_url })),
        allowed || withdrawn
          ? [
              {
                state: 'failure',
                description: allowed
                  ? 'Tick "Approve all changes" to sign off'
                  : `Approval withdrawn by @${AUTHOR} — re-run StyleProof for a verdict`,
                target_url: REPORT_URL,
              },
            ]
          : [],
        JSON.stringify(latest),
      );
      assert.deepEqual(result.created, []);
      assert.equal(result.updated[0].body, reportComment());
    }
  });
}

test('a write-access reviewer who is not the author still signs off (#477)', async () => {
  const { statuses, created, updated } = await runApprove({ actor: REVIEWER });

  assert.deepEqual(
    statuses.map((s) => [s.state, s.description]),
    [['success', `Approved by @${REVIEWER} (run 123)`]],
  );
  assert.equal(statuses[0].sha, REPORT_SHA);
  assert.equal(created.length, 0, 'a valid approval posts no refusal reply');
  assert.match(updated[0].body, /- \[x\] \*\*Approve all changes\*\* — _approved by @a-reviewer_/);
});

test('a ticked clean-run comment without a report link makes no status write', async () => {
  const body = reportComment({ ticked: true }).replace(
    `### 📊 [**View the side-by-side visual report →**](${REPORT_URL})`,
    '_Nothing changed, so no report was uploaded. The verdict is in the run summary._',
  );
  for (const program of [approveScript, reusableApproveScript]) {
    const { statuses, created, updated } = await runApprove({ actor: REVIEWER, body, program: program() });
    assert.deepEqual(statuses, [], 'a tick without published evidence cannot grant approval');
    assert.deepEqual(created, []);
    assert.deepEqual(updated, []);
  }
});

test('a marker comment someone else posts cannot block a valid approval', async () => {
  // Anyone who can comment can paste the hidden marker. Only the bot's own comments
  // compete for it; a pasted copy, by a person or another integration, is ignored.
  const copies = [
    { id: 100, body: reportComment(), user: { login: 'passer-by', type: 'User' } },
    { id: 101, body: reportComment(), user: { login: 'other-app[bot]', type: 'Bot' } },
  ];
  for (const program of [approveScript, reusableApproveScript]) {
    const { statuses } = await runApprove({ actor: REVIEWER, existingComments: copies, program: program() });
    assert.deepEqual(
      statuses.map((s) => [s.state, s.description]),
      [['success', `Approved by @${REVIEWER} (run 123)`]],
    );
  }
});

test('a second report comment from the bot still makes the marker ambiguous', async () => {
  const superseded = { id: 100, body: reportComment(), user: { login: 'github-actions[bot]', type: 'Bot' } };
  for (const program of [approveScript, reusableApproveScript]) {
    const { statuses } = await runApprove({ actor: REVIEWER, existingComments: [superseded], program: program() });
    assert.deepEqual(statuses, []);
  }
});

test('the pull request author cannot approve their own visual changes (#477)', async () => {
  const { statuses, created, updated } = await runApprove({ actor: AUTHOR });

  assert.deepEqual(
    statuses.map((s) => [s.state, s.description]),
    [['failure', `Needs a reviewer other than @${AUTHOR}`]],
    'a self-tick must never stamp a success status',
  );
  assert.equal(statuses[0].sha, REPORT_SHA);
  assert.equal(created.length, 1, 'the refusal is said out loud on the pull request');
  assert.match(created[0].body, /@pr-author — you opened this pull request/);
  assert.match(created[0].body, /STYLEPROOF_ALLOW_SELF_APPROVAL/);
  assert.match(created[0].body, /<!-- styleproof-approve:self-approval:a{40} -->/);
  assert.match(
    updated[0].body,
    /- \[ \] \*\*Approve all changes\*\* — _self-approval by @pr-author refused_/,
    'the box is put back so it cannot read as approved beside a red check',
  );
});

test('a repeated self-tick refuses again but replies only once per commit (#477)', async () => {
  const first = await runApprove({ actor: AUTHOR });
  const second = await runApprove({ actor: AUTHOR, existingComments: [{ body: first.created[0].body }] });

  assert.equal(second.created.length, 0, 'the refusal reply must not spam the thread');
  assert.deepEqual(
    second.statuses.map((s) => s.state),
    ['failure'],
    'the gate still refuses every time, it only stays quiet',
  );
});

test('a stale refusal reply from an earlier commit does not silence this one (#477)', async () => {
  const stale = `refused\n\n<!-- styleproof-approve:self-approval:${'b'.repeat(40)} -->`;
  const { created } = await runApprove({ actor: AUTHOR, existingComments: [{ body: stale }] });

  assert.equal(created.length, 1);
  assert.match(created[0].body, new RegExp(`styleproof-approve:self-approval:a{40}`));
});

test('the author may always untick their own approval (#477)', async () => {
  const { statuses, created } = await runApprove({
    actor: AUTHOR,
    body: reportComment({ ticked: false }),
  });

  assert.deepEqual(
    statuses.map((s) => [s.state, s.description]),
    [['failure', 'Tick "Approve all changes" to sign off']],
    'withdrawing a sign-off only moves the gate red, so it is never refused',
  );
  assert.equal(created.length, 0);
});

test('the author cannot inherit a sign-off by editing a reviewer-approved comment (#477)', async () => {
  const { statuses, updated } = await runApprove({
    actor: AUTHOR,
    body: reportComment({ ticked: true, suffix: ` — _approved by @${REVIEWER}_` }),
  });

  assert.deepEqual(
    statuses.map((s) => [s.state, s.description]),
    [['failure', `Needs a reviewer other than @${AUTHOR}`]],
  );
  assert.doesNotMatch(updated[0].body, /approved by @pr-author/);
});

test('author matching is case-insensitive and an unresolvable author fails closed (#477)', async () => {
  const cased = await runApprove({ actor: 'PR-Author' });
  assert.deepEqual(
    cased.statuses.map((s) => s.state),
    ['failure'],
  );

  const unknown = await runApprove({ actor: REVIEWER, authorMissing: true });
  assert.deepEqual(
    unknown.statuses.map((s) => s.state),
    ['failure'],
  );
  assert.equal(unknown.statuses[0].description, `Needs a reviewer other than @${REVIEWER}`);
});

test('solo repositories opt in explicitly, and any other value refuses (#477)', async () => {
  for (const [file, program] of [
    ['example/styleproof-approve.yml', approveScript],
    ['.github/workflows/styleproof-approve-reusable.yml', reusableApproveScript],
  ]) {
    const optedIn = await runApprove({ actor: AUTHOR, allowSelfApproval: 'true', program: program() });
    assert.deepEqual(
      optedIn.statuses.map((s) => [s.state, s.description]),
      [['success', `Approved by @${AUTHOR} (run 123)`]],
      `${file}: STYLEPROOF_ALLOW_SELF_APPROVAL=true lets the author sign off`,
    );

    // 'false' is what the boolean input renders by default; undefined is an unset env.
    for (const typo of ['false', undefined, 'TRUE', 'True', '1', 'yes', '', ' true']) {
      const refused = await runApprove({ actor: AUTHOR, allowSelfApproval: typo, program: program() });
      assert.deepEqual(
        refused.statuses.map((s) => s.state),
        ['failure'],
        `${file}: STYLEPROOF_ALLOW_SELF_APPROVAL=${JSON.stringify(typo)} must fail closed`,
      );
    }
  }

  assert.match(
    approveYml,
    /^ {6}STYLEPROOF_ALLOW_SELF_APPROVAL: 'false'$/m,
    'the shipped default must refuse self-approval',
  );
});

test('the earlier guards still run before the author check (#477)', async () => {
  const noWrite = await runApprove({ actor: REVIEWER, permission: 'read' });
  assert.equal(noWrite.statuses.length, 0);
  assert.equal(noWrite.created.length, 1);
  assert.match(noWrite.created[0].body, /needs write access/);
  assert.match(noWrite.created[0].body, /<!-- styleproof-approve:write-access:a{40} -->/);

  const moved = await runApprove({ actor: AUTHOR, headSha: 'c'.repeat(40) });
  assert.equal(moved.statuses.length, 0, 'a moved head is left entirely to the next report run');
  assert.equal(moved.created.length, 0);

  const noBox = await runApprove({ actor: AUTHOR, body: `<!-- styleproof-sha:${REPORT_SHA} -->` });
  assert.equal(noBox.statuses.length, 0);
});

test('every rendered approval caption names the author rule (#477)', () => {
  const clause = 'write access required, and not the pull request author.';
  for (const [name, source] of [
    ['action.yml', actionYml],
    ['docs/example-report.md', examplePage],
    ['scripts/live-readme-report.mjs', liveReportScript],
    ['docs/readme/live-report/comment.md', liveComment],
  ]) {
    assert.ok(source.includes(clause), `${name} should state the approver rule in the comment caption`);
  }
  assert.match(reference, /#### Who may tick the box/);
  assert.match(reference, /STYLEPROOF_ALLOW_SELF_APPROVAL/);
});

// Reusable workflow tests (#598)
test('reusable approval workflow declares required inputs (#598)', () => {
  assert.match(reusableApproveYml, /on:\s*\n\s+workflow_call:/, 'must be a workflow_call trigger');

  assert.match(reusableApproveYml, /status-context:/, 'status-context input must exist');
  assert.match(reusableApproveYml, /status-context:[\s\S]*?type: string/, 'status-context must be string type');
  assert.match(
    reusableApproveYml,
    /status-context:[\s\S]*?default: 'StyleProof'/,
    'status-context must default to StyleProof',
  );

  assert.match(reusableApproveYml, /allow-self-approval:/, 'allow-self-approval input must exist');
  assert.match(
    reusableApproveYml,
    /allow-self-approval:[\s\S]*?type: boolean/,
    'allow-self-approval must be boolean type',
  );
  assert.match(
    reusableApproveYml,
    /allow-self-approval:[\s\S]*?default: false/,
    'allow-self-approval must default to false',
  );

  assert.match(reusableApproveYml, /secrets:\s*\n\s+token:/, 'token secret must be declared');
  assert.match(reusableApproveYml, /token:[\s\S]*?required: true/, 'token secret must be required');
});

/**
 * Evaluate the subset of GitHub Actions expression syntax a `runs-on` line uses:
 * `inputs.*` context reads, '…' string literals, `startsWith`, `fromJSON`, `&&`, `||`
 * and parentheses, with GitHub's semantics: `&&`/`||` return an operand, not a boolean;
 * '' (and null, false, 0) is falsy; `startsWith` ignores case. Anything else throws,
 * so a rewrite outside this subset fails loudly instead of passing by accident.
 */
function evaluateExpression(source, context) {
  const tokens = source.match(/'(?:[^']|'')*'|&&|\|\||[(),]|[A-Za-z_][\w.-]*|\S/g) ?? [];
  let position = 0;
  const peek = () => tokens[position];
  const take = (expected) => {
    const token = tokens[position++];
    if (expected !== undefined && token !== expected) throw new Error(`expected ${expected}, got ${token}`);
    return token;
  };
  const truthy = (value) => value !== '' && value !== null && value !== undefined && value !== false && value !== 0;
  const functions = {
    startsWith: (value, prefix) => String(value).toLowerCase().startsWith(String(prefix).toLowerCase()),
    fromJSON: (value) => JSON.parse(value),
  };
  // Each parser returns a thunk, so `&&` and `||` short-circuit as GitHub's do:
  // `startsWith(x, '[') && fromJSON(x)` never parses a non-array x.
  const primary = () => {
    const token = take();
    if (token === '(') {
      const inner = or();
      take(')');
      return inner;
    }
    if (token?.startsWith("'")) {
      const literal = token.slice(1, -1).replaceAll("''", "'");
      return () => literal;
    }
    if (token && Object.hasOwn(functions, token)) {
      take('(');
      const args = [or()];
      while (peek() === ',') {
        take(',');
        args.push(or());
      }
      take(')');
      return () => functions[token](...args.map((arg) => arg()));
    }
    if (token && /^[A-Za-z_][\w-]*(\.[\w-]+)+$/.test(token)) {
      return () => token.split('.').reduce((value, key) => value?.[key], context) ?? null;
    }
    throw new Error(`unsupported expression token: ${token}`);
  };
  const and = () => {
    let left = primary();
    while (peek() === '&&') {
      take('&&');
      const [l, r] = [left, primary()];
      left = () => {
        const value = l();
        return truthy(value) ? r() : value;
      };
    }
    return left;
  };
  const or = () => {
    let left = and();
    while (peek() === '||') {
      take('||');
      const [l, r] = [left, and()];
      left = () => {
        const value = l();
        return truthy(value) ? value : r();
      };
    }
    return left;
  };
  const expression = or();
  if (position !== tokens.length) throw new Error(`unsupported expression token: ${peek()}`);
  return expression();
}

/** The runner GitHub would schedule the approve job on, for one caller `runs-on` input. */
function approveRunner(yml, runsOnInput) {
  const jobRunsOn = yml.match(/^ {4}runs-on: (.+)$/gm);
  assert.equal(jobRunsOn?.length, 1, 'the reusable workflow must have exactly one job-level runs-on');
  const expression = jobRunsOn[0].match(/^ {4}runs-on: \$\{\{(.+)\}\}$/);
  assert.ok(expression, 'the approve job runs-on must be one ${{ }} expression over the runs-on input');
  return evaluateExpression(expression[1], { inputs: { 'runs-on': runsOnInput } });
}

test('the runs-on evaluator follows GitHub expression semantics', () => {
  const inputs = { inputs: { a: '', b: 'x' } };
  assert.equal(evaluateExpression("inputs.a || 'd'", inputs), 'd');
  assert.equal(evaluateExpression('inputs.b && inputs.a', inputs), '');
  assert.equal(evaluateExpression("inputs.a && 'never' || inputs.b", inputs), 'x');
  assert.equal(evaluateExpression("startsWith('ABC', 'ab')", inputs), true);
  assert.deepEqual(evaluateExpression('fromJSON(\'["l"]\')', inputs), ['l']);
  assert.equal(evaluateExpression("('it''s')", inputs), "it's");
  assert.equal(evaluateExpression("inputs.a && fromJSON(inputs.a) || 'short-circuit'", inputs), 'short-circuit');
  assert.throws(() => evaluateExpression("inputs.a == ''", inputs), /unsupported expression token/);
});

test('reusable approval workflow lets callers choose the approve runner', () => {
  // GitHub-hosted runners bill the CALLER's account, so a private consumer with no
  // minutes (or a billing / spending-limit block) needs its own runners here.
  const input = reusableApproveYml.match(/\n {6}runs-on:\n((?: {8}.*\n)+)/);
  assert.ok(input, 'runs-on input must be declared under workflow_call inputs');
  assert.match(input[1], /^ {8}type: string$/m, 'runs-on must be a string input');
  assert.match(input[1], /^ {8}default: 'ubuntu-latest'$/m, 'runs-on must default to ubuntu-latest');

  // Behaviour, not text (#829): evaluate the job's runs-on expression for each kind of
  // caller value. A JSON array is a label set, any other value is one label, and an
  // empty value (an unset `vars.*` passed through, #825) falls back to ubuntu-latest.
  const cases = [
    ['', 'ubuntu-latest'],
    ['ubuntu-latest', 'ubuntu-latest'],
    ['self-hosted', 'self-hosted'],
    ['["self-hosted", "linux"]', ['self-hosted', 'linux']],
  ];
  for (const [runsOnInput, runner] of cases) {
    assert.deepEqual(
      approveRunner(reusableApproveYml, runsOnInput),
      runner,
      `runs-on input ${JSON.stringify(runsOnInput)}`,
    );
  }

  // The description's array example must be valid JSON, since callers copy it.
  const example = input[1].match(/e\.g\. '(\[[^']*\])'/);
  assert.ok(example, 'runs-on description must show a JSON array example');
  assert.deepEqual(JSON.parse(example[1]), ['self-hosted', 'linux']);
});

test('reusable approval workflow has the same job guard as the reference (#598)', () => {
  // Extract the if condition (the multiline string after >-), stopping at the first non-indented line
  // that isn't part of the condition (typically a comment or the next key like runs-on)
  const extractIfCondition = (yml) => {
    const ifMatch = yml.match(/jobs:\s*\n\s+approve:\s*\n[^]*?if:\s*>-\s*\n((?:\s{6}[^\n]+\n?)+)/);
    if (!ifMatch) return null;
    return ifMatch[1]
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'))
      .join(' ')
      .trim();
  };
  const refIf = extractIfCondition(approveYml);
  const reusableIf = extractIfCondition(reusableApproveYml);
  assert.ok(refIf, 'reference workflow must have job guard');
  assert.ok(reusableIf, 'reusable workflow must have job guard');
  assert.equal(
    reusableIf,
    `${refIf} && contains(github.event.comment.body, inputs.comment-marker)`,
    'the reusable job must keep the reference trust guard and filter its instance marker',
  );
  assert.match(approveYml, /if: contains\(github\.event\.comment\.body, env\.STYLEPROOF_COMMENT_MARKER\)/);
  assert.match(approveYml, /STYLEPROOF_COMMENT_MARKER: '<!-- styleproof-report -->'/);
});

test('reusable approval workflow uses the input status-context (#598)', () => {
  // The string input reaches the script through env — splicing it into the source
  // would let a crafted status-context execute as JavaScript.
  assert.match(reusableApproveYml, /STYLEPROOF_STATUS_CONTEXT: \$\{\{ inputs\.status-context \}\}/);
  assert.match(reusableApproveYml, /const STATUS = process\.env\.STYLEPROOF_STATUS_CONTEXT;/);
  assert.doesNotMatch(reusableApproveYml, /'\$\{\{ inputs\.status-context \}\}'/);
});

test('reusable approval workflow uses the input allow-self-approval (#598)', () => {
  assert.match(reusableApproveYml, /STYLEPROOF_ALLOW_SELF_APPROVAL: \$\{\{ inputs\.allow-self-approval \}\}/);
  assert.match(
    reusableApproveYml,
    /const allowSelfApproval = process\.env\.STYLEPROOF_ALLOW_SELF_APPROVAL === 'true';/,
    'the boolean input arrives through env, never spliced into the script',
  );
});

/** Every `run: |` / `script: |` block body in a YAML file, with its 1-based header line. */
function scriptBlocks(yml) {
  const blocks = [];
  const lines = yml.split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    const header = lines[index].match(/^(\s+)(?:- )?(?:run|script): \|/);
    if (!header) continue;
    const line = index + 1;
    const body = [];
    for (index += 1; index < lines.length; index += 1) {
      if (lines[index].trim() !== '' && !lines[index].startsWith(`${header[1]}  `)) {
        index -= 1;
        break;
      }
      body.push(lines[index].slice(header[1].length + 2));
    }
    blocks.push({ line, text: body.join('\n') });
  }
  return blocks;
}

// GitHub rejects a workflow whose expression template exceeds 21,000 characters,
// and a single `${{ }}` makes the whole scalar a template. The run then fails at
// startup with "workflow file issue" and no jobs, so no test of the program sees it.
const EXPRESSION_TEMPLATE_LIMIT = 21_000;

test('the approval programs carry no workflow expression, so their size is never capped', () => {
  for (const file of ['.github/workflows/styleproof-approve-reusable.yml', 'example/styleproof-approve.yml']) {
    const programs = scriptBlocks(fs.readFileSync(path.join(root, file), 'utf8'));
    assert.ok(programs.length > 0, `${file} should contain a github-script program`);
    for (const { line, text } of programs) {
      assert.doesNotMatch(text, /\$\{\{/, `${file}:${line}: pass inputs through env:, not \${{ }} in the script`);
    }
  }
});

test('every shipped run or script block with an expression stays under the template limit', () => {
  const files = [
    'action.yml',
    ...fs.readdirSync(path.join(root, '.github/workflows')).map((name) => `.github/workflows/${name}`),
    ...fs.readdirSync(path.join(root, 'example')).map((name) => `example/${name}`),
  ].filter((file) => /\.ya?ml$/.test(file));
  let checked = 0;
  for (const file of files) {
    for (const { line, text } of scriptBlocks(fs.readFileSync(path.join(root, file), 'utf8'))) {
      if (!text.includes('${{')) continue;
      checked += 1;
      // GitHub turns the block into one format('…', …) expression: the literal text with every
      // quote and brace doubled and a placeholder per expression, then each expression as an argument.
      // A raw character count missed a block GitHub rejected (#1623).
      const expressions = [...text.matchAll(/\$\{\{\s*(.+?)\s*\}\}/g)].map((match) => match[1]);
      const literal = text.replace(/\$\{\{\s*(.+?)\s*\}\}/g, '');
      const length =
        'format('.length +
        literal.length +
        (literal.match(/['{}]/g) ?? []).length +
        2 +
        expressions.reduce((sum, expression, index) => sum + `{${index}}`.length + ', '.length + expression.length, 0) +
        ')'.length;
      assert.ok(
        length < EXPRESSION_TEMPLATE_LIMIT,
        `${file}:${line}: a block with \${{ }} expands to ${length} chars; GitHub caps it at ${EXPRESSION_TEMPLATE_LIMIT}`,
      );
    }
  }
  assert.ok(checked > 0, 'the scan should find expression blocks to check');
});

test('reusable approval workflow uses the token secret (#598)', () => {
  assert.match(reusableApproveYml, /github-token: \$\{\{ secrets\.token \}\}/, 'must use the token secret');
});

test('example approval workflow is marked as deprecated (#598)', () => {
  assert.match(approveYml, /DEPRECATED/, 'example file must be marked as deprecated');
  assert.match(approveYml, /prefer the reusable workflow/i, 'example file should point to the reusable workflow');
  assert.match(
    approveYml,
    /BenSheridanEdwards\/StyleProof\/\.github\/workflows\/styleproof-approve-reusable\.yml@v10/,
    'example file should show the reusable workflow reference',
  );
});

test('dogfood approve stub is a thin caller of the reusable at main (#644)', () => {
  const stub = fs.readFileSync(path.join(root, '.github/workflows/styleproof-approve.yml'), 'utf8');
  const executableLines = stub.split('\n').filter((line) => {
    const trimmed = line.trim();
    return trimmed && !trimmed.startsWith('#');
  });
  assert.ok(
    executableLines.length >= 5 && executableLines.length <= 20,
    `expected 5–20 non-comment lines, got ${executableLines.length}`,
  );
  assert.match(stub, /^name: StyleProof approve$/m);
  assert.match(stub, /issue_comment:/);
  assert.match(stub, /types: \[edited\]/);
  assert.match(stub, /statuses: write/);
  assert.match(stub, /actions: read/, 'artifact-published reports need actions:read readback (#587)');
  assert.match(stub, /contents: read/, 'branch-published reports need contents:read readback');
  assert.match(
    stub,
    /uses: BenSheridanEdwards\/StyleProof\/\.github\/workflows\/styleproof-approve-reusable\.yml@main/,
  );
  assert.match(stub, /status-context: StyleProof/);
  assert.match(stub, /allow-self-approval: false/);
  assert.match(stub, /token: \$\{\{ secrets\.GITHUB_TOKEN \}\}/);
  const executable = executableLines.join('\n');
  assert.doesNotMatch(executable, /script:\s*\|/, 'must not copy the github-script program');
  assert.doesNotMatch(executable, /require-approval/, 'must not enable require-approval; that is the Action input');
  assert.doesNotMatch(executable, /fail-on-diff/, 'must not change certify or advisory evidence');
  assert.match(reference, /thin caller/);
  assert.match(reference, /styleproof-approve-reusable\.yml@v10/);
  assert.match(reference, /pinned to `@main`/);
  assert.match(reference, /does not set `require-approval`/);
});

test('every shipped approval caller grants what its approval program calls on a pull request', async () => {
  const callers = [
    ['styleproof-init approve caller', APPROVE_WORKFLOW, reusableApproveScript],
    [
      '.github/workflows/styleproof-approve.yml',
      fs.readFileSync(path.join(root, '.github/workflows/styleproof-approve.yml'), 'utf8'),
      reusableApproveScript,
    ],
    ['example/styleproof-approve.yml', approveYml, approveScript],
  ];
  for (const [file, caller, program] of callers) {
    const grants = callerGrants(caller, file);

    const approval = await runApprove({ actor: REVIEWER, grants, program: program() });
    assert.deepEqual(
      approval.statuses.map((s) => s.state),
      ['success'],
      `${file}: a reviewer tick turns the gate green`,
    );
    assert.match(
      approval.updated[0].body,
      /- \[x\] \*\*Approve all changes\*\* — _approved by @a-reviewer_/,
      `${file}: the approval is written back to the report comment`,
    );

    const refusal = await runApprove({ actor: AUTHOR, grants, program: program() });
    assert.match(
      refusal.updated[0].body,
      /- \[ \] \*\*Approve all changes\*\* — _self-approval by @pr-author refused_/,
      `${file}: a refused tick is put back so it cannot read as approved beside a red check`,
    );
    assert.equal(refusal.created.length, 1, `${file}: the refusal is said out loud on the pull request`);
  }
  assert.match(reusableApproveYml, /Token with statuses:write, pull-requests:write/);
});

test('a report.json over the contents API 1 MB inline limit still lets a valid tick sign off', async () => {
  const reportJson = JSON.stringify({
    surfaces: [],
    actionTrustState: 'STYLE_REVIEW_REQUIRED',
    findings: 'x'.repeat(CONTENTS_INLINE_LIMIT + 1),
  });
  for (const [file, program] of [
    ['.github/workflows/styleproof-approve-reusable.yml', reusableApproveScript],
    ['example/styleproof-approve.yml', approveScript],
  ]) {
    const { statuses, updated } = await runApprove({ actor: REVIEWER, reportJson, program: program() });
    assert.deepEqual(
      statuses.map((s) => [s.state, s.description]),
      [['success', `Approved by @${REVIEWER} (run 123)`]],
      `${file}: a large published report must not silently drop the sign-off`,
    );
    assert.match(updated[0].body, /- \[x\] \*\*Approve all changes\*\* — _approved by @a-reviewer_/);
  }
});

test('a large report.json that is not STYLE_REVIEW_REQUIRED still writes no status', async () => {
  const reportJson = JSON.stringify({
    surfaces: [],
    actionTrustState: 'CERTIFICATION_FAILED',
    findings: 'x'.repeat(CONTENTS_INLINE_LIMIT + 1),
  });
  for (const program of [reusableApproveScript, approveScript]) {
    const { statuses } = await runApprove({ actor: REVIEWER, reportJson, program: program() });
    assert.deepEqual(statuses, [], 'the blob read path keeps every trust gate');
  }
});

test('a token without pull-requests: write names the missing permission, not a bare 403', async () => {
  // The grants callers were told to use before: issues: write cannot edit or reply
  // on a pull request, so the comment write is refused after the status is stamped.
  const grants = { statuses: 'write', 'pull-requests': 'read', issues: 'write', contents: 'read', actions: 'read' };
  for (const [file, program] of [
    ['.github/workflows/styleproof-approve-reusable.yml', reusableApproveScript],
    ['example/styleproof-approve.yml', approveScript],
  ]) {
    for (const [write, input] of [
      ['updateComment', { actor: REVIEWER }],
      ['createComment', { actor: REVIEWER, permission: 'read' }],
    ]) {
      await assert.rejects(runApprove({ ...input, grants, program: program() }), (error) => {
        assert.match(
          error.message,
          /the approval workflow requires pull-requests: write$/,
          `${file}: a refused ${write} must name the permission`,
        );
        assert.equal(error.cause?.status, 403, `${file}: the GitHub error stays attached`);
        return true;
      });
    }
  }
});

test('approval receipt names bind the published reviewDigest, with legacy fallback (#1262)', async () => {
  for (const workflowYml of [reusableApproveYml, approveYml]) {
    const upload = yaml.load(workflowYml).jobs.approve.steps.find((step) => step.uses === 'actions/upload-artifact@v6');
    assert.equal(upload.if, "steps.approval.outputs.approved-sha != ''");
    assert.equal(upload.with.path, 'styleproof-approval.txt');
    assert.equal(upload.with['retention-days'], '${{ github.retention_days }}');
    assert.equal(upload.with['if-no-files-found'], 'error');
    assert.equal(upload.with.name, '${{ steps.approval.outputs.approval-artifact }}');
    for (const reviewDigest of ['d'.repeat(64), undefined, '', 'D'.repeat(64), 'd'.repeat(63), 123]) {
      const result = await runApprove({
        actor: REVIEWER,
        program: reusableApproveScript({ workflowYml }),
        reportJson: JSON.stringify({ actionTrustState: 'STYLE_REVIEW_REQUIRED', reviewDigest }),
      });
      const digest = typeof reviewDigest === 'string' && /^[0-9a-f]{64}$/.test(reviewDigest) ? reviewDigest : '';
      assert.equal(result.statuses[0].state, 'success', 'legacy reports still approve');
      assert.equal(result.outputs['approved-pr'], '7');
      assert.equal(result.outputs['approved-sha'], REPORT_SHA);
      assert.equal(result.outputs['review-digest'], undefined);
      assert.ok(result.outputs['approval-artifact'].length < 256);
      assert.equal(
        result.outputs['approval-artifact'],
        `styleproof-approval-7-${REPORT_SHA}${digest ? `-${digest}` : ''}`,
      );
    }
  }
});

for (const [file, workflowYml] of [
  ['reusable', reusableApproveYml],
  ['example', approveYml],
]) {
  for (const [name, attempt] of [
    ['PR author rerun', { runAttempt: '2', triggeringActor: AUTHOR }],
    ['different maintainer rerun', { runAttempt: '2', triggeringActor: 'other-maintainer' }],
    ['missing triggering actor', { runAttempt: '1', triggeringActor: null }],
    ['missing run attempt', { runAttempt: null, triggeringActor: REVIEWER }],
  ]) {
    test(`${file}: approve refuses ${name} (#1204)`, async () => {
      const result = await runApprove({ actor: REVIEWER, program: reusableApproveScript({ ...attempt, workflowYml }) });
      assert.deepEqual(result.statuses, [], 'refused attempts must write no status');
      assert.deepEqual(result.outputs, {}, 'refused attempts must not report approval');
      assert.ok(result.updated.every(({ body }) => !body.includes('_approved by @')));
      assert.match(result.updated[0].body, /\[ \].*tick again/);
      assert.equal(result.created.length, 1);

      const repeated = await runApprove({
        actor: REVIEWER,
        program: reusableApproveScript({ ...attempt, workflowYml }),
        existingComments: result.created,
      });

      assert.equal(repeated.created.length, 0, 'refusals must not spam the thread');
    });
  }

  for (const runAttempt of ['1', '2']) {
    test(`${file}: original ticker approves on attempt ${runAttempt} (#1204)`, async () => {
      const result = await runApprove({
        actor: REVIEWER,
        program: reusableApproveScript({ runAttempt, triggeringActor: REVIEWER, workflowYml }),
      });

      assert.deepEqual(
        result.statuses.map(({ state, description }) => [state, description]),
        [['success', `Approved by @${REVIEWER} (run 123)`]],
      );
      assert.match(result.updated[0].body, /\[x\].*_approved by @a-reviewer_/);
      assert.equal(result.created.length, 0);
    });
  }

  test(`${file}: approval attempt metadata arrives through env (#1204)`, () => {
    const step = yaml.load(workflowYml).jobs.approve.steps.find((step) => step.with?.script);
    assert.equal(step.env.STYLEPROOF_RUN_ATTEMPT, '${{ github.run_attempt }}');
    assert.equal(step.env.STYLEPROOF_TRIGGERING_ACTOR, '${{ github.triggering_actor }}');
  });
}
