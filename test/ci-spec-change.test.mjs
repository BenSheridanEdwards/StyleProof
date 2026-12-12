// #1624: a pull request that edits the capture spec is compared, not failed.
//
// The spec's bytes are part of the capture compatibility key, so a base captured with its own
// spec and a head captured with the edited one can never be compared. The generated workflow
// already passes `--spec-ref-if-missing "$HEAD_SHA"`; with the spec changed, `styleproof-ci` now
// captures both sides with the head's spec and the files beside it, says so in one log line, and
// records it in the outputs sidecar. An unchanged spec, including a change to a helper beside it,
// runs exactly as before: no overlay, and the same sidecar.
//
// These runs execute the generated workflow's own map step against a real git repository; the
// browser capture is a stand-in that records which spec, helper and app each side ran.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkTmp, rmTmp } from './helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const INIT = path.join(here, '..', 'bin', 'styleproof-init.mjs');

const PLAYWRIGHT_STANDIN = `#!/bin/sh
if [ "$1" = "install" ]; then exit 0; fi
mkdir -p "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR"
printf '{}' > "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/home@900.json"
cp e2e/styleproof.spec.ts "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/captured-spec.ts"
if [ -f e2e/helper.ts ]; then cp e2e/helper.ts "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/captured-helper.ts"; fi
cp app.txt "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/captured-app.txt"
printf '%s' "\${STYLEPROOF_HEAD_SPEC_ON_BASE:-unset}" > "$STYLEPROOF_BASEDIR/$STYLEMAP_DIR/captured-page-list-check.txt"
`;

// npm stands in for installs; the exact-StyleProof install under --prefix gets resolvable packages.
const NPM_STANDIN = `#!/bin/sh
case " $* " in
  *" styleproof@"*)
    prefix=""
    previous=""
    for argument do
      if [ "$previous" = "--prefix" ]; then prefix="$argument"; fi
      case "$argument" in --prefix=*) prefix="\${argument#--prefix=}" ;; esac
      previous="$argument"
    done
    if [ -n "$prefix" ]; then
      mkdir -p "$prefix/node_modules/styleproof" "$prefix/node_modules/@playwright/test"
      printf '{"name":"styleproof","type":"module","main":"index.js"}\\n' > "$prefix/node_modules/styleproof/package.json"
      printf 'export {}\\n' > "$prefix/node_modules/styleproof/index.js"
      printf '{"name":"@playwright/test","main":"index.cjs"}\\n' > "$prefix/node_modules/@playwright/test/package.json"
      printf 'module.exports = {}\\n' > "$prefix/node_modules/@playwright/test/index.cjs"
    fi
    ;;
esac
exit 0
`;

const git = (cwd, args) => {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
};

/** A repository whose base commit already has the generated harness; `edit` makes the head commit. */
function pullRequest(root, edit) {
  const repo = path.join(root, 'consumer');
  fs.mkdirSync(repo);
  git(repo, ['init', '-q', '-b', 'main']);
  git(repo, ['config', 'user.email', 'styleproof@example.test']);
  git(repo, ['config', 'user.name', 'StyleProof Test']);
  fs.writeFileSync(
    path.join(repo, 'package.json'),
    JSON.stringify({ private: true, scripts: { build: 'b', start: 's' } }),
  );
  fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules/\n.styleproof/\n');
  fs.writeFileSync(path.join(repo, 'app.txt'), 'base-app\n');
  const init = spawnSync(process.execPath, [INIT, '--mode', 'review-gate'], { cwd: repo, encoding: 'utf8' });
  assert.equal(init.status, 0, init.stderr);
  // The stand-in StyleProof install cannot evaluate TypeScript config; keep the settings as JSON.
  fs.unlinkSync(path.join(repo, 'styleproof.config.ts'));
  fs.writeFileSync(path.join(repo, 'styleproof.config.json'), '{}\n');
  fs.writeFileSync(path.join(repo, 'e2e', 'helper.ts'), 'export const helper = "base";\n');
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-qm', 'base']);
  const base = git(repo, ['rev-parse', 'HEAD']);
  const baseSpec = fs.readFileSync(path.join(repo, 'e2e', 'styleproof.spec.ts'), 'utf8');
  fs.writeFileSync(path.join(repo, 'app.txt'), 'head-app\n');
  edit(repo);
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-qm', 'head']);
  const head = git(repo, ['rev-parse', 'HEAD']);
  const headSpec = fs.readFileSync(path.join(repo, 'e2e', 'styleproof.spec.ts'), 'utf8');

  const bin = path.join(repo, 'node_modules', '.bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'npm'), NPM_STANDIN);
  fs.writeFileSync(path.join(bin, 'playwright'), PLAYWRIGHT_STANDIN);
  fs.chmodSync(path.join(bin, 'npm'), 0o755);
  fs.chmodSync(path.join(bin, 'playwright'), 0o755);
  const playwrightPackage = path.join(repo, 'node_modules', '@playwright', 'test', 'package.json');
  fs.mkdirSync(path.dirname(playwrightPackage), { recursive: true });
  fs.writeFileSync(playwrightPackage, '{"name":"@playwright/test","version":"1.52.0","main":"index.cjs"}\n');
  fs.writeFileSync(path.join(path.dirname(playwrightPackage), 'index.cjs'), 'module.exports = {}\n');
  fs.symlinkSync(path.join(here, '..'), path.join(repo, 'node_modules', 'styleproof'), 'dir');
  return { repo, base, head, baseSpec, headSpec };
}

/** Run the generated workflow's map step for base → head. */
function runGeneratedMapStep(root, { repo, base, head }) {
  const workflow = fs.readFileSync(path.join(repo, '.github', 'workflows', 'styleproof.yml'), 'utf8');
  const script = workflow
    .match(/- id: maps[\s\S]*?run: \|\n([\s\S]*?)\n {6}- (?:uses|if|name):/)?.[1]
    ?.split('\n')
    .map((line) => line.replace(/^ {10}/, ''))
    .join('\n')
    .replaceAll('${{ github.event.pull_request.base.sha }}', base)
    .replaceAll('${{ github.event.pull_request.head.sha }}', head)
    .replaceAll('${{ runner.temp }}', root);
  assert.ok(script, 'the generated workflow exposes its map step');
  assert.match(script, /--spec-ref-if-missing "\$HEAD_SHA"/);
  const result = spawnSync('/bin/bash', ['-c', script], {
    cwd: repo,
    encoding: 'utf8',
    env: {
      ...process.env,
      CI: '1',
      GITHUB_OUTPUT: path.join(root, 'github-output'),
      STYLEPROOF_SKIP_BROWSER_PREFLIGHT: '1',
      // Only styleproof-ci decides when a base capture runs the head's changed spec.
      STYLEPROOF_HEAD_SPEC_ON_BASE: '1',
    },
  });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const maps = path.join(root, 'styleproof-maps');
  const captured = (side, file) => fs.readFileSync(path.join(maps, side, file), 'utf8');
  return {
    log: result.stderr,
    captured,
    outputs: JSON.parse(fs.readFileSync(path.join(maps, 'styleproof-ci-outputs.json'), 'utf8')),
  };
}

const withRoot = (prefix, body) => {
  const root = mkTmp(prefix);
  try {
    body(root);
  } finally {
    rmTmp(root);
  }
};

test(
  'a pull request that edits the spec captures both sides with the head spec and records it',
  { timeout: 60_000 },
  () =>
    withRoot('styleproof-ci-spec-change-', (root) => {
      const pr = pullRequest(root, (repo) => {
        const spec = path.join(repo, 'e2e', 'styleproof.spec.ts');
        fs.writeFileSync(
          spec,
          fs.readFileSync(spec, 'utf8').replace("from: '/',", "from: '/',\n  expected: ['index'],"),
        );
        fs.writeFileSync(path.join(repo, 'e2e', 'helper.ts'), 'export const helper = "head";\n');
      });
      assert.notEqual(pr.headSpec, pr.baseSpec, 'the fixture edits the spec');
      const run = runGeneratedMapStep(root, pr);

      assert.equal(run.captured('base', 'captured-spec.ts'), pr.headSpec, 'the base ran the head spec');
      assert.equal(run.captured('head', 'captured-spec.ts'), pr.headSpec);
      assert.equal(run.captured('base', 'captured-helper.ts'), 'export const helper = "head";\n');
      assert.equal(run.captured('base', 'captured-app.txt'), 'base-app\n', "the base still renders the base's app");
      assert.equal(run.captured('head', 'captured-app.txt'), 'head-app\n');
      assert.match(
        run.log,
        new RegExp(
          `styleproof-ci: e2e/styleproof\\.spec\\.ts differs between the base commit and ${pr.head}: capturing both sides with the ${pr.head} version of the spec and the files beside it`,
        ),
      );
      // The record names every other file the overlay took, its blob at the head, and whether the pull request changed it.
      const blob = (file) => git(pr.repo, ['rev-parse', `${pr.head}:${file}`]);
      assert.deepEqual(run.outputs.specChanged, {
        spec: 'e2e/styleproof.spec.ts',
        base: pr.base,
        head: pr.head,
        fileCount: 1,
        files: [{ path: 'e2e/helper.ts', blob: blob('e2e/helper.ts'), changed: true }],
      });
      // The head's page list is checked against the head's pages only: the base capture is told so.
      assert.equal(run.captured('base', 'captured-page-list-check.txt'), '1');
      assert.equal(run.captured('head', 'captured-page-list-check.txt'), 'unset');
    }),
);

for (const [title, edit] of [
  ['changes only the app', () => {}],
  [
    'changes only a helper beside the spec',
    (repo) => fs.writeFileSync(path.join(repo, 'e2e', 'helper.ts'), 'export const helper = "head";\n'),
  ],
]) {
  test(`a pull request that ${title} runs each side's own harness, as before`, { timeout: 60_000 }, () =>
    withRoot('styleproof-ci-spec-same-', (root) => {
      const pr = pullRequest(root, edit);
      assert.equal(pr.headSpec, pr.baseSpec);
      const run = runGeneratedMapStep(root, pr);
      assert.equal(run.captured('base', 'captured-helper.ts'), 'export const helper = "base";\n');
      assert.equal(run.captured('base', 'captured-app.txt'), 'base-app\n');
      assert.doesNotMatch(run.log, /differs between the base commit|overlaying/);
      assert.deepEqual(Object.keys(run.outputs), ['version', 'baseCaptureFailed', 'baseHit', 'headHit']);
      assert.equal(run.captured('base', 'captured-page-list-check.txt'), 'unset', 'an inherited value is cleared');
      assert.equal(run.captured('head', 'captured-page-list-check.txt'), 'unset');
    }),
  );
}
