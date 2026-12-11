import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

/**
 * The Action's shell steps must survive `set -u` on bash 3.2 — what macOS
 * ships, and therefore what every self-hosted macOS runner executes.
 *
 * Regression (#457): the report step ran `set -euo pipefail` and then expanded
 * `"${state_identity_arguments[@]}"`. That array is EMPTY whenever
 * `require-state-identity` is false — the default — and bash 3.2 treats an
 * empty array expansion under `set -u` as an unbound variable (bash 4.4 fixed
 * this). Every macOS consumer's report step died with
 *
 *     line 16: state_identity_arguments[@]: unbound variable
 *
 * which skipped publication and terminated the run as CERTIFICATION_FAILED —
 * a total visual-gate outage that looked like a certification problem rather
 * than a shell portability bug.
 *
 * This test executes the REAL step bodies from action.yml under the system
 * bash with the empty-array configuration, so the guard cannot regress.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const actionYml = fs.readFileSync(path.join(here, '..', 'action.yml'), 'utf8');

/** Pull a `run: |` block out of action.yml by a line it uniquely contains. */
function runBlockContaining(uniqueLine) {
  const lines = actionYml.split('\n');
  const anchor = lines.findIndex((line) => line.includes(uniqueLine));
  assert.notEqual(anchor, -1, `action.yml no longer contains: ${uniqueLine}`);
  let start = anchor;
  while (start >= 0 && !/^\s+run: \|/.test(lines[start])) start -= 1;
  assert.notEqual(start, -1, `no run block above: ${uniqueLine}`);
  const indent = lines[start].match(/^(\s+)/)[1] + '  ';
  const body = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (line.trim() !== '' && !line.startsWith(indent)) break;
    body.push(line.slice(indent.length));
  }
  return body.join('\n');
}

/**
 * Make a step body runnable off-CI: neutralise the GitHub `${{ }}` expressions
 * and replace the node invocation with a recorder, so the test exercises the
 * SHELL semantics (which is where the bug lived) and nothing else.
 */
function runnableStep(body) {
  return (
    body
      .replace(/\$\{\{[^}]*\}\}/g, 'placeholder')
      // Replace only the COMMAND, never its arguments: the array expansions are
      // exactly what is under test, so stripping the whole line would make this
      // test vacuous (it did, on the first attempt).
      .replace(/node "\$GITHUB_ACTION_PATH\/bin\/[a-z-]+\.mjs"/g, 'true')
  );
}

const EMPTY_ARRAY_ENVIRONMENT = {
  ...process.env,
  // Both defaults produce EMPTY argument arrays — the exact configuration that
  // broke every macOS consumer.
  STYLEPROOF_REQUIRE_STATE_IDENTITY: 'false',
  REPORT_STORAGE: 'artifact',
  REPORT_MAX_BYTES: '2000000',
  STYLEPROOF_INCLUDE_CONTENT: 'false',
  STYLEPROOF_MODE: 'certify', // default mode produces empty migration_arguments array
  STYLEPROOF_EXPECTED_BASE_SHA: 'a'.repeat(40),
  STYLEPROOF_EXPECTED_HEAD_SHA: 'b'.repeat(40),
  STYLEPROOF_BASELINE_DIR: 'base',
  STYLEPROOF_FRESH_DIR: 'head',
  GITHUB_ACTION_PATH: path.join(here, '..'),
  GITHUB_OUTPUT: '/dev/null',
};

for (const [stepName, uniqueLine] of [
  ['diff', 'styleproof-diff.mjs'],
  ['report', 'styleproof-report.mjs'],
]) {
  test(`the ${stepName} step survives empty argument arrays under set -u (bash 3.2)`, () => {
    const script = runnableStep(runBlockContaining(uniqueLine));
    // `set -u` is forced on regardless of what the step itself sets, so this
    // stays a portability test even if a step's own flags change.
    const result = spawnSync('bash', ['-u', '-c', script], {
      encoding: 'utf8',
      env: EMPTY_ARRAY_ENVIRONMENT,
      cwd: fs.mkdtempSync(path.join(process.env.TMPDIR ?? '/tmp', 'styleproof-action-step-')),
    });
    assert.doesNotMatch(
      result.stderr ?? '',
      /unbound variable/,
      `${stepName} step tripped set -u on an empty array — guard it as ` +
        '${arr[@]+"${arr[@]}"}, which expands to nothing on bash 3.2 ' +
        `instead of erroring.\n${result.stderr}`,
    );
  });
}

// #690: report-retention-days must be a positive integer — 0 selects the
// repository default, unbounded by the bounded-retention contract. Branch mode
// validates it too: the value is rendered, so it is never passed through raw.
// The validate step is executed for real, not pattern-matched.
for (const [storage, days, expectedExit] of [
  ['artifact', '30', 0],
  ['artifact', '365', 0], // legal where repository settings allow more than 90
  ['artifact', '0', 2],
  ['artifact', '00', 2],
  ['artifact', '-1', 2],
  ['artifact', 'abc', 2],
  ['artifact', '', 2],
  ['branch', '30', 0],
  ['branch', '0', 2],
  ['branch', 'abc', 2],
  ['branch', '1;id', 2],
  ['release', '30', 0],
  ['release', '0', 2],
  ['bogus', '30', 2],
]) {
  test(`report-storage=${storage} report-retention-days='${days}' exits ${expectedExit} (#690)`, () => {
    const script = runBlockContaining('report-storage must be artifact, branch or release');
    const result = spawnSync('bash', ['-u', '-c', script], {
      encoding: 'utf8',
      env: {
        ...process.env,
        REPORT_MAX_BYTES: '2000000',
        REPORT_STORAGE: storage,
        REPORT_RETENTION_DAYS: days,
        COMMENT_MARKER: '<!-- styleproof-report -->',
        PR_OR_RUN: '42',
        GITHUB_OUTPUT: '/dev/null',
      },
      cwd: fs.mkdtempSync(path.join(process.env.TMPDIR ?? '/tmp', 'styleproof-validate-')),
    });
    assert.equal(result.status, expectedExit, `validate step output: ${result.stderr}`);
  });
}

// #709: artifact mode discloses the storage flip where it would otherwise be
// silent — a ::notice annotation names the mode, the expiry bound, and the
// branch-mode remediation. Branch mode has no surprise to disclose.
for (const [storage, upload, expectNotice] of [
  ['artifact', 'true', true],
  ['branch', 'true', false],
  ['artifact', 'false', false],
  // Release storage's comment shows the images; the notice's branch remedy is not its story.
  ['release', 'true', false],
]) {
  test(`report-storage=${storage} upload=${upload} ${expectNotice ? 'emits' : 'omits'} the storage notice (#709)`, () => {
    const script = runBlockContaining('report-storage must be artifact, branch or release');
    const result = spawnSync('bash', ['-u', '-c', script], {
      encoding: 'utf8',
      env: {
        ...process.env,
        REPORT_MAX_BYTES: '2000000',
        REPORT_STORAGE: storage,
        REPORT_RETENTION_DAYS: '45',
        REPORT_UPLOAD: upload,
        COMMENT_MARKER: '<!-- styleproof-report -->',
        PR_OR_RUN: '42',
        GITHUB_OUTPUT: '/dev/null',
      },
      cwd: fs.mkdtempSync(path.join(process.env.TMPDIR ?? '/tmp', 'styleproof-validate-')),
    });
    assert.equal(result.status, 0, `validate step output: ${result.stderr}`);
    const notice = result.stdout.match(/^::notice title=StyleProof report storage::(.*)$/m);
    if (!expectNotice) {
      assert.equal(notice, null, `${storage} mode must stay silent: ${result.stdout}`);
      return;
    }
    assert.ok(notice, `expected a ::notice annotation: ${result.stdout}`);
    assert.match(notice[1], /report-storage is 'artifact'/);
    assert.match(notice[1], /expires after 45 days/);
    assert.match(notice[1], /report-storage: branch/);
  });
}

// Artifact names follow comment-marker (#692-followup): the default marker must
// yield exactly styleproof-report-pr-<n> — the name the approval workflow
// resolves — while a distinct marker gets a distinct name, so two Action
// instances on one PR cannot collide on the immutable artifact name.
for (const [marker, expected] of [
  ['<!-- styleproof-report -->', 'styleproof-report-pr-42'],
  ['<!-- styleproof-dogfood-report -->', 'styleproof-dogfood-report-pr-42'],
  ['<!-- ci: secondary sweep -->', 'ci-secondary-sweep-pr-42'],
  ['<!-- !!! -->', null],
]) {
  test(`comment-marker '${marker}' produces artifact name '${expected}'`, () => {
    const script = runBlockContaining('report-storage must be artifact, branch or release');
    const dir = fs.mkdtempSync(path.join(process.env.TMPDIR ?? '/tmp', 'styleproof-validate-'));
    const outputFile = path.join(dir, 'github-output');
    const result = spawnSync('bash', ['-u', '-c', script], {
      encoding: 'utf8',
      env: {
        ...process.env,
        REPORT_MAX_BYTES: '2000000',
        REPORT_STORAGE: 'artifact',
        REPORT_RETENTION_DAYS: '30',
        COMMENT_MARKER: marker,
        PR_OR_RUN: '42',
        GITHUB_OUTPUT: outputFile,
      },
      cwd: dir,
    });
    if (expected === null) {
      assert.equal(result.status, 2, `expected validation failure: ${result.stderr}`);
      return;
    }
    assert.equal(result.status, 0, `validate step output: ${result.stderr}`);
    assert.match(fs.readFileSync(outputFile, 'utf8'), new RegExp(`^artifact-name=${expected}$`, 'm'));
  });
}

// Release storage uploads the report artifact under the name the approval workflow resolves.
test('report-storage=release names the report artifact as artifact storage does', () => {
  const script = runBlockContaining('report-storage must be artifact, branch or release');
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR ?? '/tmp', 'styleproof-validate-'));
  const outputFile = path.join(dir, 'github-output');
  const result = spawnSync('bash', ['-u', '-c', script], {
    encoding: 'utf8',
    env: {
      ...process.env,
      REPORT_MAX_BYTES: '2000000',
      REPORT_STORAGE: 'release',
      REPORT_RETENTION_DAYS: '30',
      COMMENT_MARKER: '<!-- styleproof-report -->',
      PR_OR_RUN: '42',
      GITHUB_OUTPUT: outputFile,
    },
    cwd: dir,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(fs.readFileSync(outputFile, 'utf8'), /^artifact-name=styleproof-report-pr-42$/m);
});

// #696: artifact-mode report.md must carry the same run receipt the branch
// publisher appends — the approval readback fails closed without it. The real
// step body is executed, not pattern-matched.
const RECEIPT_HEAD_SHA = 'b'.repeat(40);
const RECEIPT_FALLBACK_SHA = 'c'.repeat(40);
for (const [headSha, expectedSha, label] of [
  [RECEIPT_HEAD_SHA, RECEIPT_HEAD_SHA, 'context head-sha'],
  ['', RECEIPT_FALLBACK_SHA, 'github.sha fallback'],
]) {
  test(`the receipt step binds ${label} into artifact-mode report.md (#696)`, () => {
    const dir = fs.mkdtempSync(path.join(process.env.TMPDIR ?? '/tmp', 'styleproof-receipt-'));
    fs.mkdirSync(path.join(dir, 'styleproof-report'));
    fs.writeFileSync(path.join(dir, 'styleproof-report/report.md'), '# report\n');
    const script = runBlockContaining('styleproof-receipt head-sha:%s')
      .replace(/\$\{\{ steps\.context\.outputs\.head-sha \}\}/g, headSha)
      .replace(/\$\{\{ github\.sha \}\}/g, RECEIPT_FALLBACK_SHA)
      .replace(/\$\{\{ github\.run_id \}\}/g, '4242')
      .replace(/\$\{\{ github\.run_attempt \}\}/g, '3');
    const result = spawnSync('bash', ['-u', '-c', script], { encoding: 'utf8', cwd: dir });
    assert.equal(result.status, 0, `receipt step output: ${result.stderr}`);
    const report = fs.readFileSync(path.join(dir, 'styleproof-report/report.md'), 'utf8');
    assert.equal(
      report,
      `# report\n\n<!-- styleproof-receipt head-sha:${expectedSha} run-id:4242 run-attempt:3 -->\n`,
      'receipt must match the branch publisher marker byte-for-byte',
    );
  });
}

test('the receipt step fails closed when report.md is missing (#696)', () => {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR ?? '/tmp', 'styleproof-receipt-'));
  // The report directory exists (the report step created it) but report.md does not.
  fs.mkdirSync(path.join(dir, 'styleproof-report'));
  const script = runBlockContaining('styleproof-receipt head-sha:%s').replace(/\$\{\{[^}]*\}\}/g, 'x');
  const result = spawnSync('bash', ['-u', '-c', script], { encoding: 'utf8', cwd: dir });
  assert.notEqual(result.status, 0, 'a missing report.md must not produce a receipt-only artifact');
  assert.equal(fs.existsSync(path.join(dir, 'styleproof-report/report.md')), false, 'no receipt-only report.md');
});

// #700: the job summary mirrors report.md so the verdict is readable on the run
// page. Crop paths are relative to the report directory and cannot resolve
// there, so image-only lines are dropped; <sub> captions still render.
test('the summary step mirrors report.md minus image-only lines (#700)', () => {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR ?? '/tmp', 'styleproof-summary-'));
  const summaryFile = path.join(dir, 'github-step-summary');
  fs.mkdirSync(path.join(dir, 'styleproof-report'));
  fs.writeFileSync(
    path.join(dir, 'styleproof-report/report.md'),
    '## StyleProof report\n\nverdict row\n\n### Card titles\n\nThe card titles change colour.\n\n<img src="crops/where.png"><br><sub>Where: Card titles</sub>\n\n| Before | After |\n| --- | --- |\n| <img src="crops/before.png"> | <img src="crops/after.png"> |\n\n![crop](crops/a.png)\n\n<sub>caption</sub>\n! 2 surfaces changed\nsee ![badge](badge.png) inline\n- after: `![Preview](crops/example.png)`\n- before: ``literal ` <img src="crops/example.png">``\nA caption with `![example](crops/example.png)` inline\n- after: literal ![Preview](crops/example.png)\n',
  );
  fs.appendFileSync(
    path.join(dir, 'styleproof-report/report.md'),
    '\n<img src="crops/popup-where.png" alt="Where on `cart`"><br><sub>Where: `cart` popup</sub>\n',
  );
  const script = runBlockContaining('if [ -f styleproof-report/report.md ]; then');
  const result = spawnSync('bash', ['-u', '-c', script], {
    encoding: 'utf8',
    env: { ...process.env, GITHUB_ACTION_PATH: path.join(here, '..'), GITHUB_STEP_SUMMARY: summaryFile },
    cwd: dir,
  });
  assert.equal(result.status, 0, `summary step output: ${result.stderr}`);
  const summary = fs.readFileSync(summaryFile, 'utf8');
  assert.ok(summary.endsWith('\n<sub>Where: `cart` popup</sub>\n'), summary);
  assert.equal(
    summary.slice(0, summary.lastIndexOf('\n<sub>Where: `cart` popup')).replace(/\n{3,}/g, '\n\n'),
    '## StyleProof report\n\nverdict row\n\n### Card titles\n\nThe card titles change colour.\n\n<sub>Where: Card titles</sub>\n\n<sub>caption</sub>\n! 2 surfaces changed\nsee ![badge](badge.png) inline\n- after: `![Preview](crops/example.png)`\n- before: ``literal ` <img src="crops/example.png">``\nA caption with `![example](crops/example.png)` inline\n- after: literal ![Preview](crops/example.png)\n',
    'the summary must carry every line except the crop shapes the report writes',
  );
});

test('the summary still drops every line that opens with an image, reference-style included', () => {
  const summary = jobSummary(
    '### Card\n![Before][shot]\n![shot][]\n\n[shot]:\n  crops/before.png\n\n```md\n[demo]: crops/literal.png\n```\nText ![inline](https://example.test/x.png) stays\n',
  );
  assert.doesNotMatch(summary, /^!\[/m);
  assert.match(summary, /```md\n\[demo\]: crops\/literal\.png\n```/);
  assert.match(summary, /Text !\[inline\]\(https:\/\/example\.test\/x\.png\) stays/);
});

const jobSummary = (markdown) => {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR ?? '/tmp', 'styleproof-summary-'));
  const report = path.join(dir, 'report.md');
  try {
    fs.writeFileSync(report, markdown);
    const result = spawnSync('node', [path.join(here, '../scripts/action-job-summary.mjs'), report], {
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};
const cropTable =
  '| Before | After |\n| --- | --- |\n| <img src="crops/b.png" alt="Before"> | <img src="crops/a.png" alt="After"> |';

test('the summary keeps lines main kept and leaves fenced examples as written', () => {
  const fenced = `~~~md\nExample: <img src="crops/x.png"><br><sub>Where: x</sub>\n${cropTable}\n~~~`;
  const summary = jobSummary(`<img src="crops/a.png">![badge](badge.png) Caption stays\n\n${fenced}\n`);
  assert.match(summary, /^<img src="crops\/a\.png">!\[badge\]\(badge\.png\) Caption stays$/m);
  assert.ok(summary.includes(fenced), summary);
});

test('the summary does not join an unfinished image label to a later paragraph', () => {
  const report = 'Before ![draft\n\nKeep this paragraph](crops/a.png) after\n';
  assert.equal(jobSummary(report), report);
});

test('the summary keeps a fenced example inside a blockquote as written', () => {
  const report = '> ~~~md\n> Caption with ![literal](crops/example.png)\n> ~~~\n';
  assert.equal(jobSummary(report), report);
});

test('a code span on a line of its own does not hide the next crop table as fenced code', () => {
  const summary = jobSummary(`\`\`\`a code span\`\`\`\n\n${cropTable}\n\nAfter the table\n`);
  assert.doesNotMatch(summary, /crops\//);
  assert.match(summary, /^```a code span```$/m);
  assert.match(summary, /^After the table$/m);
});

test('a Before/After table with text beside its images, or more rows, is kept whole', () => {
  const captioned =
    '| Before | After |\n| --- | --- |\n| <img src="crops/b.png"> Old price | <img src="crops/a.png"> New price |';
  const longer = `${cropTable}\n| 10px | 20px |`;
  const pipeless = `${cropTable}\n10px | 20px`;
  for (const table of [captioned, longer, pipeless]) assert.ok(jobSummary(`${table}\n`).includes(table), table);
});

test('an image line between a table header and its delimiter keeps the table as main did', () => {
  const report = `| Before | After |\n![x](crops/a.png)\n${cropTable.split('\n').slice(1).join('\n')}\n`;
  assert.equal(jobSummary(report), report.replace('![x](crops/a.png)\n', ''));
});

test('a fence line ending in a non-breaking space does not close the fence', () => {
  const report = `~~~md\n~~~\u00a0\n\n${cropTable}\n\n~~~\n`;
  assert.equal(jobSummary(report), report);
});

test('a line of non-breaking spaces does not end a paragraph around a Where-shaped line', () => {
  const report = 'See `\n\u00a0\n<img src="crops/map.png"><br><sub>Where: Title</sub>\n\u00a0\n` for the shape.\n';
  assert.equal(jobSummary(report), report);
});

test('a Where-shaped line inside a multi-line code span is kept as written', () => {
  const report = 'See `\n<img src="crops/map.png"><br><sub>Where: Title</sub>\n` for the shape.\n';
  assert.equal(jobSummary(report), report);
});

test('a Before/After table with a hosted image is kept whole', () => {
  const hosted = cropTable.replace('crops/a.png', 'https://example.test/a.png');
  assert.ok(jobSummary(`${hosted}\n`).includes(hosted));
});

test('the summary step falls back to dropping image lines when the rewrite fails', () => {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR ?? '/tmp', 'styleproof-summary-'));
  try {
    const summaryFile = path.join(dir, 'github-step-summary');
    fs.mkdirSync(path.join(dir, 'styleproof-report'));
    fs.writeFileSync(
      path.join(dir, 'styleproof-report/report.md'),
      '## StyleProof report\n\n![crop](crops/a.png)\nverdict row\n',
    );
    // An action path whose summary script writes part of its output and then throws.
    const actionPath = path.join(dir, 'action');
    fs.mkdirSync(path.join(actionPath, 'scripts'), { recursive: true });
    fs.writeFileSync(
      path.join(actionPath, 'scripts/action-job-summary.mjs'),
      "process.stdout.write('PARTIAL');\nthrow new Error('boom');\n",
    );
    const script = runBlockContaining('if [ -f styleproof-report/report.md ]; then');
    // The runner's own flags: `bash --noprofile --norc -eo pipefail`.
    const result = spawnSync('bash', ['-u', '-e', '-o', 'pipefail', '-c', script], {
      encoding: 'utf8',
      env: { ...process.env, GITHUB_ACTION_PATH: actionPath, GITHUB_STEP_SUMMARY: summaryFile },
      cwd: dir,
    });
    assert.equal(result.status, 0, `a cosmetic step must not fail the run: ${result.stderr}`);
    assert.equal(fs.readFileSync(summaryFile, 'utf8'), '## StyleProof report\n\nverdict row\n');
    assert.match(result.stdout, /::warning::/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the summary step falls back when no temporary file can be made', { skip: process.platform === 'win32' }, () => {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR ?? '/tmp', 'styleproof-summary-'));
  try {
    const summaryFile = path.join(dir, 'github-step-summary');
    fs.mkdirSync(path.join(dir, 'styleproof-report'));
    fs.writeFileSync(
      path.join(dir, 'styleproof-report/report.md'),
      '## StyleProof report\n\n![crop](crops/a.png)\nverdict row\n',
    );
    // A mktemp that always fails, first on PATH.
    const bin = path.join(dir, 'bin');
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'mktemp'), '#!/bin/sh\necho "mktemp: no space" >&2\nexit 1\n', { mode: 0o755 });
    const script = runBlockContaining('if [ -f styleproof-report/report.md ]; then');
    const result = spawnSync('bash', ['-u', '-e', '-o', 'pipefail', '-c', script], {
      encoding: 'utf8',
      env: {
        ...process.env,
        GITHUB_ACTION_PATH: path.join(here, '..'),
        GITHUB_STEP_SUMMARY: summaryFile,
        PATH: `${bin}${path.delimiter}${process.env.PATH}`,
      },
      cwd: dir,
    });
    assert.equal(result.status, 0, `a cosmetic step must not fail the run: ${result.stderr}`);
    assert.equal(fs.readFileSync(summaryFile, 'utf8'), '## StyleProof report\n\nverdict row\n');
    // The warning shows the fallback ran, not the rewriter (which gives the same text here).
    assert.match(result.stdout, /::warning::/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the summary step fails safe when report.md is missing (#700)', () => {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR ?? '/tmp', 'styleproof-summary-'));
  const summaryFile = path.join(dir, 'github-step-summary');
  // The report directory exists but report.md does not.
  fs.mkdirSync(path.join(dir, 'styleproof-report'));
  const script = runBlockContaining('if [ -f styleproof-report/report.md ]; then');
  const result = spawnSync('bash', ['-u', '-c', script], {
    encoding: 'utf8',
    env: { ...process.env, GITHUB_ACTION_PATH: path.join(here, '..'), GITHUB_STEP_SUMMARY: summaryFile },
    cwd: dir,
  });
  assert.equal(result.status, 0, `summary step output: ${result.stderr}`);
  assert.equal(fs.existsSync(summaryFile), false, 'no report must mean no summary write');
});

for (const [prNumber, expectedPath] of [
  ['42', 'pr-42'],
  ['', 'run-17198732451'],
]) {
  test(`branch publish passes ${expectedPath} to the publisher (#878)`, () => {
    const script = runBlockContaining('REPORT_PATH=')
      .replaceAll('${{ steps.context.outputs.pr-number }}', prNumber)
      .replaceAll('${{ github.run_id }}', '17198732451')
      .replace(/\$\{\{[^}]*\}\}/g, 'placeholder');
    const result = spawnSync('bash', ['-c', 'node() { printf "%s\\n" "$@"; }\n' + script], {
      encoding: 'utf8',
      env: { ...EMPTY_ARRAY_ENVIRONMENT, STYLEPROOF_REPORT_BRANCH: 'styleproof-reports' },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.stdout.includes(`--report-path\n${expectedPath}\n`), result.stdout);
  });
}

for (const bytes of ['', '0', '00', '-1', '1.5', 'abc', '1;id', '9007199254740992', '500000']) {
  test(`report-max-bytes=${bytes} validates as a positive safe integer`, () => {
    const result = spawnSync(
      'bash',
      ['-u', '-c', runBlockContaining('report-storage must be artifact, branch or release')],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          REPORT_MAX_BYTES: bytes,
          REPORT_STORAGE: 'artifact',
          REPORT_RETENTION_DAYS: '30',
          COMMENT_MARKER: '<!-- styleproof-report -->',
          PR_OR_RUN: '42',
          GITHUB_OUTPUT: '/dev/null',
        },
      },
    );
    assert.equal(result.status, bytes === '500000' ? 0 : 2, result.stderr);
    if (result.status) assert.match(result.stderr, /report-max-bytes must be a positive integer/);
  });
}

test('a Before/After table inside a <pre> block is kept as written', () => {
  // Blank lines do not end a <pre> block, so the table shape inside it is text.
  const report = `<pre>\n\n${cropTable}\n\n</pre>\n\n${cropTable}\n\nAfter\n`;
  assert.equal(jobSummary(report), `<pre>\n\n${cropTable}\n\n</pre>\n\n\nAfter\n`);
});

test('a Before/After table that continues an HTML block such as <div> is kept as written', () => {
  const report = `<div>\n${cropTable}\n\n</div>\n`;
  assert.equal(jobSummary(report), report);
});
