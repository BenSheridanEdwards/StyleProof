import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { load } from 'js-yaml';

const here = path.dirname(fileURLToPath(import.meta.url));
const ci = fs.readFileSync(path.join(here, '..', '.github/workflows/ci.yml'), 'utf8');
const playwrightConfig = fs.readFileSync(path.join(here, '..', 'playwright.ci.config.ts'), 'utf8');
const release = fs.readFileSync(path.join(here, '..', '.github/workflows/release.yml'), 'utf8');
const packageJson = JSON.parse(fs.readFileSync(path.join(here, '..', 'package.json'), 'utf8'));

test('reach-cost measurement fails on benchmark errors or missing fresh receipts', async (t) => {
  const workflow = fs.readFileSync(path.join(here, '..', '.github/workflows/reach-cost.yml'), 'utf8');
  const measure = workflow.match(/ {6}- name: Measure\n([\s\S]*?)(?=\n {6}- )/)?.[1];
  assert.ok(measure, 'reach-cost workflow must have a Measure step');
  const run = measure.match(/^ {8}run: (.+)$/m)?.[1];
  assert.ok(run, 'Measure must have a run body');
  const body = run === '|' ? measure.split('        run: |\n')[1].replace(/^ {10}/gm, '') : run;
  // Mirror Actions: the unspecified Linux shell uses bash -e without pipefail.
  const args = /shell: bash\b/.test(measure) ? ['--noprofile', '--norc', '-eo', 'pipefail'] : ['-e'];
  const cases = [
    { name: 'benchmark fails without a receipt', status: 23, receipt: undefined, passes: false },
    { name: 'benchmark writes a receipt then fails', status: 23, receipt: '{"fresh":true}', passes: false },
    {
      name: 'benchmark succeeds without replacing the committed receipt',
      status: 0,
      receipt: undefined,
      passes: false,
    },
    { name: 'benchmark writes an empty receipt', status: 0, receipt: '', passes: false },
    { name: 'benchmark succeeds with a fresh receipt', status: 0, receipt: '{"fresh":true}', passes: true },
  ];
  for (const { name, status, receipt, passes } of cases) {
    await t.test(name, () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-reach-cost-'));
      try {
        fs.mkdirSync(path.join(dir, 'bench'));
        const receiptPath = path.join(dir, 'bench/reach-cost.results.json');
        fs.writeFileSync(receiptPath, '{"stale":true}');
        fs.writeFileSync(
          path.join(dir, 'bench/reach-cost.mjs'),
          `import fs from 'node:fs';
console.log('benchmark output');
${receipt === undefined ? '' : `fs.writeFileSync('bench/reach-cost.results.json', ${JSON.stringify(receipt)});`}
process.exit(${status});
`,
        );
        const result = spawnSync('bash', [...args, '-c', body], { cwd: dir, encoding: 'utf8', timeout: 10_000 });
        assert.ifError(result.error);
        assert.equal(result.status === 0, passes, `${name}: ${result.stdout}${result.stderr}`);
        if (status !== 0) assert.equal(result.status, status, 'benchmark failure must propagate through tee');
        assert.equal(fs.readFileSync(path.join(dir, 'reach-cost.txt'), 'utf8'), 'benchmark output\n');
        if (passes) assert.equal(fs.readFileSync(receiptPath, 'utf8'), receipt);
        if (receipt === undefined) assert.equal(fs.existsSync(receiptPath), false, 'stale receipt must be removed');
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });
  }
  assert.match(measure, /shell: bash\b/);
  assert.doesNotMatch(workflow, /continue-on-error: true|if:.*(?:always\(|failure\()/);
});

test('reach-cost summary preserves benchmark output and the full receipt without artifact storage', () => {
  const workflow = fs.readFileSync(path.join(here, '..', '.github/workflows/reach-cost.yml'), 'utf8');
  const summary = workflow.match(/ {6}- name: Step summary\n([\s\S]*?)(?=\n {6}- |$)/)?.[1];
  assert.ok(summary, 'reach-cost workflow must have a Step summary step');
  const body = summary.split('        run: |\n')[1]?.replace(/^ {10}/gm, '');
  assert.ok(body, 'Step summary must have a run body');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-reach-cost-summary-'));
  try {
    const output = 'benchmark output\n';
    const receipt = `${JSON.stringify({ fresh: true, host: { ci: true }, targets: [] }, null, 2)}\n`;
    fs.mkdirSync(path.join(dir, 'bench'));
    fs.writeFileSync(path.join(dir, 'reach-cost.txt'), output);
    fs.writeFileSync(path.join(dir, 'bench/reach-cost.results.json'), receipt);
    const summaryPath = path.join(dir, 'summary.md');
    const result = spawnSync('bash', ['-e', '-c', body], {
      cwd: dir,
      env: { ...process.env, GITHUB_STEP_SUMMARY: summaryPath },
      encoding: 'utf8',
      timeout: 10_000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, `${result.stdout}${result.stderr}`);
    const rendered = fs.readFileSync(summaryPath, 'utf8');
    assert.ok(rendered.includes(`\`\`\`\n${output}\`\`\``), 'summary must preserve benchmark output');
    assert.ok(rendered.includes(`\`\`\`json\n${receipt}\`\`\``), 'summary must preserve the full JSON receipt');
    assert.doesNotMatch(workflow, /uses: actions\/upload-artifact@/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('coverage merges three shards and remains required', () => {
  const { jobs } = load(ci);
  const coverage = jobs.coverage;
  assert.equal(coverage.name, 'coverage (node 22)');
  assert.equal(coverage['runs-on'], 'ubuntu-latest');
  assert.equal(coverage.strategy, undefined);
  assert.equal(coverage.if, undefined);
  assert.equal(coverage['continue-on-error'], undefined);
  assert.equal(coverage.env, undefined);
  assert.deepEqual(
    Object.keys(jobs).filter((name) => name.startsWith('coverage')),
    ['coverage-shards', 'coverage'],
  );
  assert.ok(jobs.required.needs.includes('coverage'));
  assert.ok(coverage.steps.some((step) => step.uses === 'actions/checkout@v7'));
  assert.ok(!coverage.steps.some((step) => /pnpm|cache/.test(step.uses ?? step.run ?? '')));
  assert.ok(coverage.steps.some((step) => step.with?.['node-version'] === '22'));
  assert.equal(coverage.needs, 'coverage-shards');
  assert.deepEqual(jobs['coverage-shards'].strategy.matrix.shard, [1, 2, 3]);
  const shard = jobs['coverage-shards'];
  assert.ok(
    shard.steps.some(
      (step) =>
        step.run === 'pnpm run test:coverage --shard ${{ matrix.shard }}/3 --lcov coverage-${{ matrix.shard }}.info',
    ),
  );
  const upload = shard.steps.find((step) => step.uses === 'actions/upload-artifact@v6').with;
  const download = coverage.steps.find((step) => step.uses === 'actions/download-artifact@v6').with;
  assert.equal(upload.name, 'unit-coverage-${{ matrix.shard }}');
  assert.equal(upload.path, 'coverage-${{ matrix.shard }}.info');
  assert.equal(upload.overwrite, true);
  assert.equal(download.pattern, upload.name.replace('${{ matrix.shard }}', '*'));
  assert.equal(download.path, 'coverage');
  assert.equal(download['merge-multiple'], true);

  const gate = coverage.steps.find((step) => step.run?.startsWith('node scripts/merge-coverage.mjs'));
  assert.equal(gate.run, 'node scripts/merge-coverage.mjs --expect 3 coverage/coverage-{1,2,3}.info');
  const paths = shard.strategy.matrix.shard;
  assert.equal(Number(gate.run.match(/--expect (\d+)/)[1]), paths.length);
  assert.ok(
    gate.run.endsWith(`${download.path}/${upload.path.replace('${{ matrix.shard }}', `{${paths.join(',')}}`)}`),
  );
  assert.equal(gate.if, undefined);
  assert.equal(gate['continue-on-error'], undefined);
  assert.equal(gate.env, undefined);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-coverage-gate-'));

  try {
    fs.writeFileSync(
      path.join(dir, 'node'),
      '#!/bin/sh\n[ "$1" = "scripts/merge-coverage.mjs" ] || exit 99\nexit "$COVERAGE_EXIT"\n',
      { mode: 0o755 },
    );

    for (const status of [0, 23]) {
      const result = spawnSync('bash', ['-e', '-c', gate.run], {
        env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, COVERAGE_EXIT: String(status) },
        encoding: 'utf8',
        timeout: 10_000,
      });

      assert.ifError(result.error);
      assert.equal(result.status, status, result.stderr);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  const workflows = path.join(here, '..', '.github/workflows');

  for (const file of fs.readdirSync(workflows).filter((name) => /\.ya?ml$/.test(name))) {
    assert.doesNotMatch(
      fs.readFileSync(path.join(workflows, file), 'utf8'),
      /--expose-internals|internal\/test_runner\/coverage/,
      file,
    );
  }
});

test('CI runs E2E in parallel without deleting unit, platform, or determinism evidence', () => {
  const buildJob = ci.match(/ {2}build:[\s\S]*?(?=\n {2}coverage-shards:)/)?.[0] ?? '';
  const coverageJob = ci.match(/ {2}coverage-shards:[\s\S]*?(?=\n {2}e2e:)/)?.[0] ?? '';
  const e2eJob = ci.match(/\n {2}e2e:\n[\s\S]*?(?=\n {2}e2e-evidence:)/)?.[0] ?? '';
  const evidenceJob = ci.match(/ {2}e2e-evidence:[\s\S]*?(?=\n {2}cli-smoke:)/)?.[0] ?? '';
  const cliSmoke = ci.match(/ {2}cli-smoke:[\s\S]*?(?=\n {2}detection-corpus:)/)?.[0] ?? '';
  const detectionCorpus = ci.match(/ {2}detection-corpus:[\s\S]*?(?=\n {2}required:)/)?.[0] ?? '';
  const required = ci.match(/ {2}required:[\s\S]*$/)?.[0] ?? '';

  assert.equal(packageJson.scripts['test:unit'], 'node scripts/run-node-test.mjs');
  assert.equal(packageJson.scripts['test:coverage'], 'node scripts/check-coverage.mjs');
  assert.equal(packageJson.scripts.test, 'pnpm run build && node scripts/run-node-test.mjs');
  assert.equal(packageJson.scripts['test:watch'], 'node scripts/run-node-test.mjs --watch');
  assert.match(fs.readFileSync(path.join(here, '..', 'scripts/run-node-test.mjs'), 'utf8'), /nodeMajor >= 20/);
  assert.match(
    fs.readFileSync(path.join(here, '..', 'scripts/check-coverage.mjs'), 'utf8'),
    /COVERAGE_LINE_FLOOR = 40/,
  );
  assert.match(buildJob, /matrix:\n[\s\S]*node: \['22\.13\.0', '22', '24'\]/);
  assert.match(buildJob, /pnpm run build/);
  assert.match(buildJob, /if: matrix\.node != '22'/);
  // Full units run once, in the Node 22 coverage job; the floor and 24 legs run a quick check.
  assert.match(buildJob, /run: pnpm run test:node-compat/);
  assert.doesNotMatch(buildJob, /pnpm run test:unit/);
  assert.match(buildJob, /if: matrix\.node == '22'/);

  assert.match(coverageJob, /run: pnpm run test:coverage/);
  assert.doesNotMatch(buildJob, /pnpm run test:coverage/);
  assert.doesNotMatch(buildJob, /playwright|determinism-oracle/);
  assert.doesNotMatch(buildJob, /pnpm test|pnpm run test:e2e|pnpm run typecheck/);

  assert.match(e2eJob, /name: e2e \(node 22, shard/);
  assert.match(e2eJob, /shard: \[1, 2, 3, 4, 5, 6, 7\]/);
  assert.match(e2eJob, /node-version: '22'/);
  assert.match(e2eJob, /run: pnpm install --frozen-lockfile --ignore-scripts$/m);
  assert.match(e2eJob, /run: pnpm run build/);
  assert.match(e2eJob, /pnpm exec playwright install --with-deps chromium firefox/);
  assert.match(e2eJob, /pnpm exec playwright install chromium firefox/);
  assert.match(
    e2eJob,
    /run: pnpm exec playwright test --config=playwright\.ci\.config\.ts --shard=\$\{\{ matrix.shard \}\}\/7 --reporter=line,json/,
  );
  assert.match(e2eJob, /needs: changes/);
  assert.match(e2eJob, /if: needs\.changes\.outputs\.e2e == 'true'/);
  assert.doesNotMatch(e2eJob, /--grep/);
  assert.match(e2eJob, /STYLEPROOF_DETERMINISM_RECEIPT: .styleproof\/ci\/determinism-oracle.json/);
  assert.match(e2eJob, /name: e2e-shard-\$\{\{ matrix.shard \}\}/);
  assert.match(e2eJob, /if-no-files-found: error/);
  assert.match(e2eJob, /retention-days: 1\s*$/m);
  assert.match(e2eJob, /Collect test inventory/);
  assert.match(e2eJob, /if: matrix\.shard == 5/);
  assert.match(
    e2eJob,
    /pnpm --silent exec playwright test --config=playwright\.ci\.config\.ts --list --reporter=json > \.styleproof\/ci\/inventory\.json/,
  );
  assert.match(evidenceJob, /name: e2e \(node 22\)/);
  assert.match(evidenceJob, /needs: e2e/);
  assert.doesNotMatch(evidenceJob, /pnpm install/);
  assert.doesNotMatch(evidenceJob, /pnpm exec playwright/);
  assert.match(
    evidenceJob,
    /node scripts\/verify-e2e-shards.mjs \.styleproof\/ci\/shards\/e2e-shard-5\/inventory\.json \.styleproof\/ci\/shards 7$/m,
  );
  assert.match(evidenceJob, /uses: actions\/download-artifact@/);
  assert.match(evidenceJob, /pattern: e2e-shard-\*/);
  assert.match(evidenceJob, /path: \.styleproof\/ci\/shards\s*$/m);
  assert.doesNotMatch(evidenceJob, /actions\/upload-artifact@|browser-evidence-node-/);
  assert.match(playwrightConfig, /name: 'firefox-unsupported-state'/);
  assert.match(playwrightConfig, /testMatch: \/cross-element-state\\.e2e\\.spec\\.ts\$\//);
  assert.match(playwrightConfig, /grep: \/non-Chromium capture persists unsupported forced-state evidence\$\//);
  assert.match(playwrightConfig, /Desktop Firefox/);

  assert.match(cliSmoke, /pnpm run build/);
  assert.match(cliSmoke, /node --test test\/package-smoke\.test\.mjs/);
  assert.doesNotMatch(cliSmoke, /pnpm run typecheck|playwright/);

  // The corpus job mirrors the e2e browser setup but needs Chromium only.
  assert.match(detectionCorpus, /name: detection corpus/);
  assert.match(detectionCorpus, /node-version: '22'/);
  assert.match(detectionCorpus, /pnpm install/);
  assert.match(detectionCorpus, /pnpm run build/);
  assert.match(detectionCorpus, /Cache Playwright browsers/);
  assert.match(detectionCorpus, /pnpm exec playwright install --with-deps chromium/);
  assert.match(detectionCorpus, /pnpm exec playwright install chromium/);
  assert.doesNotMatch(detectionCorpus, /firefox/);
  assert.match(detectionCorpus, /node bench\/detection-rate\.mjs --check/);

  assert.match(required, /name: required/);
  assert.match(required, /if: always\(\)/);
  assert.match(
    required,
    /needs:\s+\[changes, build, coverage, coverage-shards, e2e, e2e-evidence, cli-smoke, detection-corpus\]/,
  );
  assert.match(required, /CHANGES_RESULT: \$\{\{ needs\.changes\.result \}\}/);
  assert.match(required, /BUILD_RESULT: \$\{\{ needs\.build\.result \}\}/);
  assert.match(required, /E2E_RESULT: \$\{\{ needs\.e2e\.result \}\}/);
  assert.match(required, /E2E_EVIDENCE_RESULT: \$\{\{ needs\.e2e-evidence\.result \}\}/);
  assert.match(required, /CLI_SMOKE_RESULT: \$\{\{ needs\.cli-smoke\.result \}\}/);
  assert.match(required, /DETECTION_CORPUS_RESULT: \$\{\{ needs\.detection-corpus\.result \}\}/);
  assert.match(required, /E2E_DECISION: \$\{\{ needs\.changes\.outputs\.e2e \}\}/);
  assert.match(required, /set -euo pipefail/);
  // The policy itself is executed case by case in test/ci-required-policy.test.mjs.
  assert.doesNotMatch(required, /actions\/checkout/);
});

test('repository workflows upload only consumed coverage, browser shards and approval receipts', () => {
  const workflowsDir = path.join(here, '..', '.github/workflows');
  for (const file of fs.readdirSync(workflowsDir).filter((name) => /\.ya?ml$/.test(name))) {
    const workflow = fs.readFileSync(path.join(workflowsDir, file), 'utf8');
    const uploads = [...workflow.matchAll(/^\s*(?:- )?uses: actions\/upload-artifact@/gm)];
    assert.equal(
      uploads.length,
      file === 'ci.yml' ? 2 : file === 'styleproof-approve-reusable.yml' ? 1 : 0,
      `${file} must not store unread artifacts`,
    );
    if (file === 'ci.yml') {
      const { jobs } = load(workflow);
      assert.ok(
        jobs.coverage.steps.some(
          (step) => step.uses === 'actions/download-artifact@v6' && step.with.pattern === 'unit-coverage-*',
        ),
      );
    }
  }
});

test('gitleaks keeps its full-history fail-closed scan without uploading an unread SARIF artifact', () => {
  const secretScan = fs.readFileSync(path.join(here, '..', '.github/workflows/secret-scan.yml'), 'utf8');
  assert.match(secretScan, /fetch-depth: 0/);
  assert.match(secretScan, /uses: gitleaks\/gitleaks-action@e0c47f4f8be36e29cdc102c57e68cb5cbf0e8d1e/);
  assert.match(secretScan, /GITHUB_TOKEN: \$\{\{ secrets.GITHUB_TOKEN \}\}/);
  assert.match(secretScan, /GITLEAKS_ENABLE_UPLOAD_ARTIFACT: "false"\s*$/m);
  assert.doesNotMatch(secretScan, /continue-on-error:/);
});

test('the Node quick check runs a few fast Node-sensitive files that exist', () => {
  const files = packageJson.scripts['test:node-compat'].split(' ').slice(2);
  assert.match(packageJson.scripts['test:node-compat'], /^node scripts\/run-node-test\.mjs test\//);
  assert.ok(files.includes('test/package-smoke.test.mjs'), 'the packed CLI is smoke-tested on every Node leg');
  for (const file of files) assert.ok(fs.existsSync(path.join(here, '..', file)), `${file} is missing`);
});

test('the build matrix tests the exact Node floor every manifest declares', () => {
  const floor = packageJson.engines.node.match(/^>=(\d+\.\d+\.\d+)$/)?.[1];
  assert.ok(floor, `engines.node must be a plain >=X.Y.Z floor (got ${packageJson.engines.node})`);
  assert.match(packageJson.packageManager, /^pnpm@\d+\.\d+\.\d+$/, 'package.json pins the exact pnpm CI installs');
  assert.equal(packageJson.devEngines.runtime.version, packageJson.engines.node);
  assert.match(ci, new RegExp(`node: \\['${floor.replaceAll('.', '\\.')}',`));
  const nvmrc = fs.readFileSync(path.join(here, '..', '.nvmrc'), 'utf8').trim();
  assert.equal(nvmrc, floor.split('.')[0], '.nvmrc selects the Node major whose CI leg runs the once-only gates');
  assert.match(ci, /node: \[[^\]]*'22'[^\]]*\]/, "the build matrix keeps the '22' leg the once-only gates run on");

  const floorMajor = Number(floor.split('.')[0]);
  const templates = fs.readFileSync(path.join(here, '..', 'bin/init/templates.mjs'), 'utf8');
  const initMajor = Number(templates.match(/node-version: '(\d+)'/)?.[1]);
  assert.ok(initMajor >= floorMajor, `styleproof-init sets up Node ${initMajor}, below the ${floorMajor} floor`);
  const workflowsDir = path.join(here, '..', '.github/workflows');
  for (const file of fs.readdirSync(workflowsDir).filter((name) => name.endsWith('.yml'))) {
    const workflow = fs.readFileSync(path.join(workflowsDir, file), 'utf8');
    for (const [, major] of workflow.matchAll(/node-version: '(\d+)/g)) {
      assert.ok(Number(major) >= floorMajor, `${file} sets up Node ${major}, below the ${floorMajor} floor`);
    }
  }
});

test('CI runs a small non-Linux CLI smoke without the browser suite', () => {
  assert.match(ci, /cli-smoke:/);
  assert.match(ci, /os: \[macos-latest, windows-latest\]/);
  assert.match(ci, /node-version: '22'/);
  assert.match(ci, /node --test test\/package-smoke\.test\.mjs/);
  assert.doesNotMatch(ci.match(/cli-smoke:[\s\S]*$/)?.[0] ?? '', /pnpm run test:e2e/);
});

test('workflows that can run on main never unconditionally cancel in-progress runs', () => {
  const dir = path.join(here, '..', '.github/workflows');
  for (const file of fs.readdirSync(dir).filter((name) => /\.ya?ml$/.test(name))) {
    const text = fs.readFileSync(path.join(dir, file), 'utf8');
    const on = text.match(/^on:[ \t]*([^\n]*)(?:\n|$)((?:[ \t]+[^\n]*(?:\n|$)|#[^\n]*(?:\n|$)|\n)*)/m);
    const inline = on?.[1].replace(/#.*/, '').trim() ?? '';
    const block = on?.[2] ?? '';
    const indent = block.match(/^([ \t]+)[\w]+:/m)?.[1];
    const triggers = inline
      ? inline.replace(/^\[|\]$/g, '').split(',')
      : [...block.matchAll(/^([ \t]+)([\w]+):/gm)].filter((match) => match[1] === indent).map((match) => match[2]);
    if (
      triggers.length > 0 &&
      triggers.every((trigger) => ['pull_request', 'workflow_call', 'issue_comment'].includes(trigger.trim()))
    ) {
      continue;
    }
    assert.doesNotMatch(text, /^\s*cancel-in-progress: true\s*(?:#.*)?$/m, `${file} must preserve main runs`);
  }
});

test('main commits get their own concurrency group so queued main runs are not dropped; manual dogfood runs stay independent', async (t) => {
  const expected = [
    [
      'ci.yml',
      "ci-${{ github.workflow }}-${{ github.ref == 'refs/heads/main' && github.sha || github.ref }}",
      "${{ github.ref != 'refs/heads/main' }}",
    ],
    [
      'codeql.yml',
      "codeql-${{ github.ref == 'refs/heads/main' && github.sha || github.ref }}",
      "${{ github.ref != 'refs/heads/main' }}",
    ],
    [
      'secret-scan.yml',
      "secret-scan-${{ github.ref == 'refs/heads/main' && github.sha || github.ref }}",
      "${{ github.ref != 'refs/heads/main' }}",
    ],
    [
      'store-dogfood.yml',
      "store-dogfood-${{ github.event_name == 'pull_request' && github.ref || github.run_id }}",
      "${{ github.event_name == 'pull_request' }}",
    ],
  ];
  for (const [file, group, cancel] of expected) {
    await t.test(file, () => {
      const text = fs.readFileSync(path.join(here, '..', '.github/workflows', file), 'utf8');
      assert.equal(text.match(/^ {2}group:.*$/m)?.[0], `  group: ${group}`, `${file} must isolate main/manual runs`);
      assert.equal(
        text.match(/^ {2}cancel-in-progress:.*$/m)?.[0],
        `  cancel-in-progress: ${cancel}`,
        `${file} must cancel only superseded PR/non-main runs`,
      );
    });
  }
});

test('release runs serialize without cancelling an in-flight publish', () => {
  assert.match(
    release,
    /concurrency:\n {2}group: styleproof-release\n {2}cancel-in-progress: false/,
    'main pushes must queue behind an active release so one version cannot publish and tag concurrently',
  );
});

test('release completion requires npm, tag, and GitHub Release receipts', () => {
  assert.match(release, /npm view "styleproof@\$\{VERSION\}" version/);
  assert.match(release, /TAG_SHA="\$\(git rev-list -n 1 "v\$VERSION"/);
  assert.match(release, /gh release view "v\$VERSION"/);
  assert.match(
    release,
    /\[ "\$PUBLISHED" = "\$VERSION" \].*\[ -n "\$TAG_SHA" \].*\[ "\$RELEASE_TAG" = "v\$VERSION" \]/s,
  );
});

test('release repair preserves an existing version tag and names the GitHub Release from notes', () => {
  const tagStep = release.match(/- name: Tag the release[\s\S]*?(?=\n {6}- name:|\n {2}# Mirror)/)?.[0] ?? '';
  assert.match(tagStep, /if git rev-parse "v\$VERSION"/);
  assert.match(tagStep, /already exists/);
  assert.match(release, /release_name=/);
  assert.match(release, /name: \$\{\{ steps\.notes\.outputs\.release_name \}\}/);
  assert.match(release, /git tag -f "\$MAJOR" "v\$\{\{ steps\.check\.outputs\.version \}\}"/);
});

// Runs release.yml's own shell against a scratch repository: a bare `origin`,
// package.json versions per commit, and fake `npm`, `gh` and `sleep` that read
// what is "published" from files.
const releaseSteps = load(release).jobs.release.steps;
const releaseStep = (name) => {
  const step = releaseSteps.find((candidate) => candidate.name === name);
  assert.ok(step, `release.yml must have a "${name}" step`);
  return step;
};

// Git exports variables such as GIT_INDEX_FILE and GIT_DIR to hooks; the fixture must not inherit them,
// or its `git add` would write to the caller's repository.
const fixtureEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));

function releaseSandbox(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-release-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const work = path.join(dir, 'work');
  const bin = path.join(dir, 'bin');
  const state = path.join(dir, 'state');
  for (const folder of [work, bin, state]) fs.mkdirSync(folder);
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd: work, encoding: 'utf8', env: fixtureEnv() });
    assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
    return result.stdout.trim();
  };
  spawnSync('git', ['init', '-q', '--bare', path.join(dir, 'origin.git')], { env: fixtureEnv() });
  git('init', '-q');
  git('config', 'user.email', 'release@example.test');
  git('config', 'user.name', 'Release Test');
  git('config', 'commit.gpgsign', 'false');
  git('config', 'tag.gpgsign', 'false');
  git('remote', 'add', 'origin', path.join(dir, 'origin.git'));
  fs.writeFileSync(
    path.join(bin, 'npm'),
    [
      '#!/bin/sh',
      'state="$STUB_STATE"',
      'if [ "$1" = install ]; then echo "$*" >> "$state/installs"; exit 0; fi',
      'if [ "$1" = --version ]; then cat "$state/npm-version" 2>/dev/null || echo 11.21.3; exit 0; fi',
      'case " $* " in *" _npmUser.name "*) cat "$state/publisher" 2>/dev/null || echo "GitHub Actions"; exit 0;; esac',
      'if [ "$1" = publish ]; then echo published >> "$state/publishes"; echo "token=${NODE_AUTH_TOKEN:-none}" >> "$state/publish-auth"; exit 0; fi',
      'n=$(($(cat "$state/views" 2>/dev/null || echo 0) + 1)); echo "$n" > "$state/views"',
      'clock=$(cat "$state/clock"); echo "$clock" >> "$state/reads"',
      'echo $((clock + $(cat "$state/read-cost" 2>/dev/null || echo 0))) > "$state/clock"',
      'spec=""; for arg in "$@"; do case "$arg" in styleproof@*) spec="${arg#styleproof@}";; esac; done',
      'visible=$(cat "$state/visible-at" 2>/dev/null || echo 0)',
      'if grep -qx "$spec" "$state/published" 2>/dev/null && [ "$clock" -ge "$visible" ]; then echo "$spec"; exit 0; fi',
      'echo "npm error 404 No match found for version $spec" >&2; exit 1',
      '',
    ].join('\n'),
  );
  fs.writeFileSync(
    path.join(bin, 'gh'),
    [
      '#!/bin/sh',
      'if [ "$1 $2" = "release view" ] && grep -qx "$3" "$STUB_STATE/releases" 2>/dev/null; then echo "$3"; exit 0; fi',
      'echo "release not found" >&2; exit 1',
      '',
    ].join('\n'),
  );
  // A fake clock: `sleep` records the seconds it was asked for and advances it; `date +%s` reads it.
  fs.writeFileSync(
    path.join(bin, 'sleep'),
    '#!/bin/sh\necho "$1" >> "$STUB_STATE/sleeps"\necho $(($(cat "$STUB_STATE/clock") + $1)) > "$STUB_STATE/clock"\n',
  );
  fs.writeFileSync(
    path.join(bin, 'date'),
    '#!/bin/sh\nif [ "$1" = +%s ]; then cat "$STUB_STATE/clock"; else exec /bin/date "$@"; fi\n',
  );
  fs.writeFileSync(path.join(state, 'clock'), '1000\n');
  for (const tool of ['npm', 'gh', 'sleep', 'date']) fs.chmodSync(path.join(bin, tool), 0o755);

  const lines = (file) =>
    fs.existsSync(path.join(state, file)) ? fs.readFileSync(path.join(state, file), 'utf8').trim().split('\n') : [];
  return {
    git,
    lines,
    commit(version) {
      fs.writeFileSync(path.join(work, 'package.json'), `${JSON.stringify({ name: 'styleproof', version })}\n`);
      git('add', 'package.json');
      git('commit', '-q', '--allow-empty', '-m', `v${version}`);
      return git('rev-parse', 'HEAD');
    },
    // A finished release: npm, the version tag and the GitHub Release exist.
    release(version, sha) {
      git('tag', `v${version}`, sha);
      fs.appendFileSync(path.join(state, 'published'), `${version}\n`);
      fs.appendFileSync(path.join(state, 'releases'), `v${version}\n`);
    },
    set(file, value) {
      fs.writeFileSync(path.join(state, file), `${value}\n`);
    },
    run(name, { sha, outputs = {}, env = {} }) {
      const step = releaseStep(name);
      git('checkout', '-q', '--detach', sha);
      const output = path.join(state, `output-${name.replace(/\W+/g, '-')}`);
      fs.writeFileSync(output, '');
      const body = step.run.replace(/\$\{\{ steps\.check\.outputs\.(\w+) \}\}/g, (_, key) => outputs[key] ?? '');
      const result = spawnSync('bash', ['-e', '-c', body], {
        cwd: work,
        encoding: 'utf8',
        env: {
          ...fixtureEnv(),
          PATH: `${bin}${path.delimiter}${process.env.PATH}`,
          STUB_STATE: state,
          GITHUB_OUTPUT: output,
          GITHUB_SHA: sha,
          GH_TOKEN: 'test-token',
          NODE_AUTH_TOKEN: 'test-token',
          ...env,
        },
      });
      const values = Object.fromEntries(
        fs
          .readFileSync(output, 'utf8')
          .trim()
          .split('\n')
          .filter(Boolean)
          .map((line) => line.split('=')),
      );
      return { status: result.status, stdout: result.stdout, stderr: result.stderr, outputs: values };
    },
    remoteTag(tag) {
      const result = spawnSync('git', ['rev-parse', `refs/tags/${tag}^{commit}`], {
        cwd: path.join(dir, 'origin.git'),
        encoding: 'utf8',
        env: fixtureEnv(),
      });
      return result.status === 0 ? result.stdout.trim() : '';
    },
  };
}

test('the release check repairs a missing or stale major alias and never moves it back (#1552)', (t) => {
  const cases = [
    // A later push to main that does not bump the version runs the same check.
    { name: 'later push, alias current', run: 'later', alias: 'v10.0.1', released: 'false', moveAlias: 'false' },
    { name: 'later push, alias behind', run: 'later', alias: 'v10.0.0', released: 'false', moveAlias: 'true' },
    { name: 'complete release, alias at its tag', alias: 'v10.0.1', released: 'false', moveAlias: 'false' },
    { name: 'complete release, alias missing', alias: null, released: 'false', moveAlias: 'true' },
    { name: 'complete release, alias at the previous release', alias: 'v10.0.0', released: 'false', moveAlias: 'true' },
    { name: 'complete release, alias on an untagged commit', alias: 'untagged', released: 'false', moveAlias: 'true' },
    { name: 'complete release, alias on the previous major', alias: 'v9.0.0', released: 'false', moveAlias: 'true' },
    { name: 'rerun of an older release', run: '10.0.0', alias: 'v10.0.1', released: 'false', moveAlias: 'false' },
    {
      name: 'new version, alias at the previous release',
      run: 'new',
      alias: 'v10.0.1',
      released: 'true',
      moveAlias: 'true',
    },
    {
      name: 'new version, alias at a newer release',
      run: 'behind',
      alias: 'v10.1.0',
      released: 'true',
      moveAlias: 'false',
    },
    // SemVer precedence: a prerelease is older than its release, and rc.2 is older than rc.10.
    {
      name: 'rerun of a prerelease, alias at its final release',
      extra: ['10.1.0-rc.1', '10.1.0'],
      run: '10.1.0-rc.1',
      alias: 'v10.1.0',
      released: 'false',
      moveAlias: 'false',
    },
    {
      name: 'complete final release, alias still at its prerelease',
      extra: ['10.1.0-rc.1', '10.1.0'],
      run: '10.1.0',
      alias: 'v10.1.0-rc.1',
      released: 'false',
      moveAlias: 'true',
    },
    {
      name: 'rerun of rc.2, alias at rc.10',
      extra: ['10.1.0-rc.2', '10.1.0-rc.10'],
      run: '10.1.0-rc.2',
      alias: 'v10.1.0-rc.10',
      released: 'false',
      moveAlias: 'false',
    },
    {
      name: 'rerun of a prerelease, alias at the next one past 2^53',
      extra: ['10.1.0-rc.9007199254740992', '10.1.0-rc.9007199254740993'],
      run: '10.1.0-rc.9007199254740992',
      alias: 'v10.1.0-rc.9007199254740993',
      released: 'false',
      moveAlias: 'false',
    },
    {
      name: 'new final release, alias at its prerelease',
      extra: ['10.1.0-rc.1'],
      run: 'new:10.1.0',
      alias: 'v10.1.0-rc.1',
      released: 'true',
      moveAlias: 'true',
    },
  ];
  for (const scenario of cases) {
    const sandbox = releaseSandbox(t);
    const shas = {
      '9.0.0': sandbox.commit('9.0.0'),
      '10.0.0': sandbox.commit('10.0.0'),
      untagged: sandbox.commit('10.0.0'),
      '10.0.1': sandbox.commit('10.0.1'),
    };
    sandbox.release('9.0.0', shas['9.0.0']);
    sandbox.release('10.0.0', shas['10.0.0']);
    sandbox.release('10.0.1', shas['10.0.1']);
    for (const version of scenario.extra ?? []) {
      shas[version] = sandbox.commit(version);
      sandbox.release(version, shas[version]);
    }
    let sha = shas['10.0.1'];
    if (shas[scenario.run]) sha = shas[scenario.run];
    if (scenario.run?.startsWith('new:')) sha = sandbox.commit(scenario.run.slice(4));
    if (scenario.run === 'later') sha = sandbox.commit('10.0.1');
    if (scenario.run === 'new') sha = sandbox.commit('10.0.2');
    if (scenario.run === 'behind') {
      sha = sandbox.commit('10.0.2');
      shas['10.1.0'] = sandbox.commit('10.1.0');
      sandbox.release('10.1.0', shas['10.1.0']);
    }
    if (scenario.alias === 'untagged') sandbox.git('tag', 'v10', shas.untagged);
    else if (scenario.alias) sandbox.git('tag', 'v10', scenario.alias);
    const result = sandbox.run('Has this version been released?', { sha });
    assert.equal(result.status, 0, `${scenario.name}: ${result.stderr}`);
    assert.equal(result.outputs.released, scenario.released, `${scenario.name}: released`);
    assert.equal(result.outputs.move_alias, scenario.moveAlias, `${scenario.name}: move_alias`);
  }
});

test('a complete release with a stale alias moves only the alias, to the version tag (#1552)', (t) => {
  const sandbox = releaseSandbox(t);
  const previous = sandbox.commit('10.0.0');
  const current = sandbox.commit('10.0.1');
  sandbox.release('10.0.0', previous);
  sandbox.release('10.0.1', current);
  sandbox.git('tag', 'v10', previous);
  sandbox.git('push', '-q', 'origin', 'refs/tags/v10.0.0', 'refs/tags/v10.0.1', 'refs/tags/v10');

  const check = sandbox.run('Has this version been released?', { sha: current });
  assert.deepEqual([check.outputs.released, check.outputs.move_alias], ['false', 'true']);
  assert.match(check.stdout, /moving only the v10 alias/);

  // Every other gated step of the release job needs a new or partial release; only the alias move runs.
  assert.equal(releaseStep('Move the major tag').if, "steps.check.outputs.move_alias == 'true'");
  const unguarded = releaseSteps.filter((step) => !step.if).map((step) => step.name ?? step.id ?? step.uses);
  assert.deepEqual(unguarded, [
    'actions/checkout@v7',
    'pnpm/action-setup@ea17c68df8912ef543352723c149a84f56e3d413',
    'node',
    'pnpm-store',
    'pnpm-cache',
    'Has this version been released?',
  ]);
  assert.equal(load(release).jobs['github-packages'].if, "needs.release.outputs.released == 'true'");
  for (const step of releaseSteps) {
    if (!step.if || step.name === 'Move the major tag') continue;
    // The Playwright cache save is skipped when its restore step was: its key is empty then.
    assert.match(step.if, /released == 'true'|playwright-cache\.outputs\.cache-primary-key != ''/, step.name);
  }

  const move = sandbox.run('Move the major tag', { sha: current, outputs: check.outputs });
  assert.equal(move.status, 0, move.stderr);
  assert.equal(sandbox.remoteTag('v10'), current);
  assert.equal(sandbox.remoteTag('v10.0.0'), previous, 'the version tags are untouched');
  assert.equal(sandbox.remoteTag('v10.0.1'), current);
  assert.deepEqual(sandbox.lines('publishes'), [], 'nothing is published');
});

test('publish reads npm every 10 s until a 10-minute deadline by the clock (#1554)', (t) => {
  // The fake clock starts at 1000, and each npm read advances it by read-cost seconds.
  for (const { name, visibleAt, readCost = 0, status } of [
    { name: 'shows after about 4 minutes, as 10.0.0 did', visibleAt: 240, status: 0 },
    { name: 'shows at the 10-minute deadline', visibleAt: 600, status: 0 },
    { name: 'never shows', visibleAt: 100000, status: 1 },
    { name: 'never shows, and each read takes 3 s', visibleAt: 100000, readCost: 3, status: 1 },
  ]) {
    const sandbox = releaseSandbox(t);
    const sha = sandbox.commit('10.0.2');
    sandbox.set('published', '10.0.2');
    sandbox.set('read-cost', readCost);
    // visibleAt counts from the start of the wait, which follows the pre-publish read.
    sandbox.set('visible-at', 1000 + readCost + visibleAt);
    const result = sandbox.run('Publish to npm', { sha, outputs: { version: '10.0.2' } });
    assert.equal(result.status, status, `${name}: ${result.stderr}`);
    assert.deepEqual(sandbox.lines('publishes'), ['published'], `${name}: publishes once`);
    const reads = sandbox.lines('reads').map(Number).slice(1);
    const sleeps = sandbox.lines('sleeps').map(Number);
    assert.ok(
      sleeps.slice(0, -1).every((seconds) => seconds === 10),
      `${name}: sleeps 10 s between reads: ${sleeps}`,
    );
    assert.ok(sleeps.at(-1) > 0 && sleeps.at(-1) <= 10, `${name}: the last sleep only reaches the deadline`);
    if (status === 0) {
      assert.match(result.stdout, /Verified styleproof@10\.0\.2 on npm/);
      assert.equal(reads.at(-1) - reads[0], visibleAt, `${name}: the read that sees it`);
    } else {
      assert.match(result.stdout, /::error::npm registry returned <empty> for styleproof@10\.0\.2/);
      // No read starts after the deadline, and the wait ends within one read of it.
      const end = Number(sandbox.lines('clock')[0]) - reads[0];
      assert.ok(reads.at(-1) - reads[0] <= 600, `${name}: last read starts by the deadline`);
      assert.ok(end >= 600 && end <= 600 + readCost, `${name}: wait ends at ${end} s`);
      if (readCost === 0) assert.equal(reads.at(-1) - reads[0], 600, `${name}: the last read is at the deadline`);
    }
  }
});

test('a pinned npm 11 is installed, with no credential, before publishing (#1585)', (t) => {
  const sandbox = releaseSandbox(t);
  const sha = sandbox.commit('10.0.2');
  const result = sandbox.run('Install npm for trusted publishing', { sha, outputs: { version: '10.0.2' } });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(sandbox.lines('installs'), ['install -g npm@11.21.3 --ignore-scripts --no-audit --no-fund']);
  const step = releaseStep('Install npm for trusted publishing');
  assert.equal(step.if, "steps.check.outputs.released == 'true'");
  assert.deepEqual(step.env, { NPM_CONFIG_USERCONFIG: '/dev/null' }, 'the install reads no .npmrc and gets no token');
  assert.ok(
    release.indexOf('- name: Install npm for trusted publishing') < release.indexOf('- name: Publish to npm'),
    'npm 11 is in place before publishing',
  );
  assert.doesNotMatch(releaseStep('Publish to npm').run, /npm install -g/);
  assert.match(release, /^permissions:\n(?: {2}.*\n)*? {2}id-token: write$/m);
});

test('an npm older than trusted publishing needs stops the release before publishing (#1585)', (t) => {
  const sandbox = releaseSandbox(t);
  const sha = sandbox.commit('10.0.2');
  sandbox.set('npm-version', '10.9.2');
  const result = sandbox.run('Install npm for trusted publishing', { sha, outputs: { version: '10.0.2' } });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /::error::npm 10\.9\.2 is older than 11\.5\.1/);
});

test('publish says when trusted publishing published, with the token kept as the fallback (#1585)', (t) => {
  const sandbox = releaseSandbox(t);
  const sha = sandbox.commit('10.0.2');
  sandbox.set('published', '10.0.2');
  sandbox.set('visible-at', 1010);
  const result = sandbox.run('Publish to npm', { sha, outputs: { version: '10.0.2' } });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(sandbox.lines('publishes'), ['published']);
  assert.deepEqual(sandbox.lines('publish-auth'), ['token=test-token'], 'the token stays as the fallback');
  assert.match(result.stdout, /::notice::styleproof@10\.0\.2 was published through trusted publishing \(OIDC\)\./);
});

test('publish says to keep NPM_TOKEN when the token published (#1585)', (t) => {
  const sandbox = releaseSandbox(t);
  const sha = sandbox.commit('10.0.2');
  sandbox.set('published', '10.0.2');
  sandbox.set('visible-at', 1010);
  sandbox.set('publisher', 'release-bot');
  const result = sandbox.run('Publish to npm', { sha, outputs: { version: '10.0.2' } });
  assert.equal(result.status, 0, result.stderr);
  assert.match(
    result.stdout,
    /::notice::styleproof@10\.0\.2 was published by release-bot, not through trusted publishing: keep NPM_TOKEN\./,
  );
});

test('a rerun says the version was published before this run (#1585)', (t) => {
  const sandbox = releaseSandbox(t);
  const sha = sandbox.commit('10.0.2');
  sandbox.set('published', '10.0.2');
  const result = sandbox.run('Publish to npm', { sha, outputs: { version: '10.0.2' } });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(sandbox.lines('publishes'), []);
  assert.match(result.stdout, /was published before this run through trusted publishing \(OIDC\)\./);
});

test('publish without NPM_TOKEN goes on with trusted publishing only (#1585)', (t) => {
  const sandbox = releaseSandbox(t);
  const sha = sandbox.commit('10.0.2');
  sandbox.set('published', '10.0.2');
  sandbox.set('visible-at', 1010);
  const result = sandbox.run('Publish to npm', { sha, outputs: { version: '10.0.2' }, env: { NODE_AUTH_TOKEN: '' } });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /::notice::NPM_TOKEN is not set — publishing with trusted publishing \(OIDC\) only\./);
  assert.deepEqual(sandbox.lines('publish-auth'), ['token=none']);
  assert.match(result.stdout, /Verified styleproof@10\.0\.2 on npm/);
});

test('shipped and generated workflows carry no stale actions/* pins (#706)', () => {
  const stalePin = /actions\/[a-z-]+@v[0-5]\b/;
  const dirs = ['.github/workflows', 'example'];
  for (const dir of dirs) {
    for (const file of fs.readdirSync(path.join(here, '..', dir))) {
      if (!file.endsWith('.yml') && !file.endsWith('.yaml')) continue;
      const text = fs.readFileSync(path.join(here, '..', dir, file), 'utf8');
      assert.doesNotMatch(text, stalePin, `${dir}/${file} carries a stale actions/* pin`);
    }
  }
});

test('release installs without dependency scripts and never persists the checkout token', () => {
  const checkout = release.match(/- uses: actions\/checkout@v7\n {8}with:\n([\s\S]*?)\n\n/)?.[1] ?? '';
  assert.match(checkout, /fetch-depth: 0/);
  assert.match(
    checkout,
    /persist-credentials: false/,
    'the write token must not sit in .git/config during pnpm install',
  );
  assert.match(
    release,
    /- name: Install dependencies\n[^\n]*\n {8}run: pnpm install --frozen-lockfile --ignore-scripts\n/,
  );
  assert.doesNotMatch(release, /run: pnpm install --frozen-lockfile\n/);
});

test('the GitHub Packages mirror installs without dependency scripts and never persists the checkout token', () => {
  const mirror = fs.readFileSync(path.join(here, '..', '.github/workflows/github-packages.yml'), 'utf8');
  assert.match(mirror, /packages: write/);
  assert.match(mirror, /- uses: actions\/checkout@v7\n {8}with:\n {10}persist-credentials: false\b/);
  assert.match(mirror, /- run: pnpm install --frozen-lockfile --ignore-scripts\b/);
  assert.doesNotMatch(mirror, /run: pnpm install --frozen-lockfile\s*\n/);
  assert.match(mirror, /- run: pnpm run build\n/, 'dist/ is still built explicitly');
});

test('every release tag push carries explicit, step-scoped credentials', () => {
  const steps = release.split(/\n(?= {6}- name: )/);
  const pushSteps = steps.filter((step) => /\bpush\b.*refs\/tags/.test(step));
  assert.deepEqual(
    pushSteps.map((step) => step.match(/- name: (.+)/)[1]),
    ['Tag the release', 'Move the major tag'],
  );
  for (const step of pushSteps) {
    assert.match(step, /env:\n {10}GH_TOKEN: \$\{\{ github\.token \}\}/);
    const pushes = step.split('\n').filter((line) => /\bgit\b.*\bpush\b/.test(line));
    assert.ok(pushes.length > 0);
    for (const line of pushes) {
      assert.match(
        line,
        /git -c credential\.helper= -c 'credential\.helper=!f\(\) \{ .*password=\$GH_TOKEN.*\}; f' push/,
      );
    }
  }
});

test('third-party actions are pinned to a full commit SHA with the tag in a comment', () => {
  const firstParty = /^(actions|github)\/|^\.\/|^BenSheridanEdwards\//;
  const dir = path.join(here, '..', '.github/workflows');
  let pinned = 0;
  for (const file of fs.readdirSync(dir).filter((name) => name.endsWith('.yml'))) {
    const text = fs.readFileSync(path.join(dir, file), 'utf8');
    for (const [, reference, comment] of text.matchAll(/^\s*(?:- )?uses: (\S+)(.*)$/gm)) {
      if (firstParty.test(reference)) continue;
      assert.match(reference, /@[0-9a-f]{40}$/, `${file}: ${reference} must be SHA-pinned`);
      assert.match(comment, /^ # v\d+\.\d+\.\d+$/, `${file}: ${reference} must name its tag`);
      pinned += 1;
    }
  }
  assert.ok(pinned >= 4, 'release, fallow, and secret-scan third-party actions are covered');
});
