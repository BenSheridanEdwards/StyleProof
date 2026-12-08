import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkTmp, rmTmp } from './helpers.mjs';

/**
 * #1565: a fresh scaffold turns `captureReach` on in the capture spec, so the first report's
 * summary counts the changed CSS rules. The spec is the one place it is set: it is a capture
 * option, and styleproof.config.ts has no such key. The spec is user-owned, so `--upgrade` and
 * `--check` never add it to a spec that lacks it.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const INIT = path.join(here, '..', 'bin', 'styleproof-init.mjs');
const CLI = path.join(here, '..', 'bin', 'styleproof.mjs');
const SPEC = 'e2e/styleproof.spec.ts';

const run = (bin, cwd, args) => spawnSync(process.execPath, [bin, ...args], { cwd, encoding: 'utf8' });

/** A project with a build and start script; `next` adds an App Router page, for the routes-aware spec. */
function project(next) {
  const root = mkTmp('styleproof-capture-reach-');
  fs.writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({ name: 'app', private: true, scripts: { build: 'build', start: 'serve' } }),
  );
  fs.writeFileSync(path.join(root, 'package-lock.json'), '{}');
  if (next) {
    fs.mkdirSync(path.join(root, 'app'), { recursive: true });
    fs.writeFileSync(path.join(root, 'app', 'page.tsx'), '');
  }
  return root;
}

const read = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8');

/** Every scaffold mode: each gate, in the one-job and the split workflow. */
const MODES = [[], ['--mode', 'certify'], ['--mode', 'review-gate']].flatMap((mode) =>
  [[], ['--workflow', 'split']].map((workflow) => [...mode, ...workflow]),
);

/** The spec turns captureReach on once, inside its capture call. */
function assertCaptureReachOn(spec, label) {
  const lines = spec.split('\n');
  const on = lines.flatMap((line, i) => (line === '  captureReach: true,' ? [i] : []));
  assert.equal(on.length, 1, `${label}: one captureReach: true\n${spec}`);
  const call = lines.findIndex((line) => /^define(?:Crawl|StyleMap)Capture\(\{$/.test(line));
  const close = lines.lastIndexOf('});');
  assert.ok(call >= 0 && call < on[0] && on[0] < close, `${label}: inside the capture call`);
  assert.equal((spec.match(/captureReach/g) ?? []).length, 1, `${label}: set nowhere else`);
}

test('styleproof-init turns captureReach on in the spec for every scaffold mode, Next.js or not', () => {
  for (const next of [false, true])
    for (const mode of MODES) {
      const root = project(next);
      const label = `${next ? 'next' : 'crawl'} ${mode.join(' ') || 'default'}`;
      try {
        const res = run(INIT, root, [...mode, '--dir', SPEC]);
        assert.equal(res.status, 0, `${label}: ${res.stderr}`);
        const spec = read(root, SPEC);
        assert.match(spec, next ? /defineStyleMapCapture\(\{/ : /defineCrawlCapture\(\{/, label);
        assertCaptureReachOn(spec, label);
        // One source of truth: the config neither sets it nor turns the reach gate on.
        const config = read(root, 'styleproof.config.ts');
        assert.doesNotMatch(config, /captureReach|changeReach/, `${label}: config`);
      } finally {
        rmTmp(root);
      }
    }
});

test('styleproof setup scaffolds a spec that turns captureReach on', () => {
  const root = project(false);
  try {
    const res = run(CLI, root, ['setup', '--skip-install', '--skip-browser']);
    assert.equal(res.status, 0, res.stderr + res.stdout);
    assertCaptureReachOn(read(root, SPEC), 'setup');
  } finally {
    rmTmp(root);
  }
});

test('styleproof-init --check passes on a fresh scaffold in every mode', () => {
  for (const mode of MODES) {
    const root = project(false);
    try {
      assert.equal(run(INIT, root, [...mode, '--dir', SPEC]).status, 0);
      const checked = run(INIT, root, [...mode, '--check', '--dir', SPEC]);
      assert.equal(checked.status, 0, `${mode.join(' ')}: ${checked.stdout}${checked.stderr}`);
    } finally {
      rmTmp(root);
    }
  }
});

test('styleproof-init --upgrade and --check leave an existing spec without captureReach byte for byte', () => {
  for (const mode of MODES) {
    const root = project(false);
    try {
      assert.equal(run(INIT, root, [...mode, '--dir', SPEC]).status, 0);
      // A spec scaffolded before #1565: the same spec without the captureReach line and its comment.
      const lines = read(root, SPEC).split('\n');
      const at = lines.indexOf('  captureReach: true,');
      // (Before #1565 the scaffold had no such line: the spec is then that older one as it is.)
      const older = (at < 0 ? lines : [...lines.slice(0, at - 4), ...lines.slice(at + 1)]).join('\n');
      assert.doesNotMatch(older, /captureReach|Change Reach/);
      fs.writeFileSync(path.join(root, SPEC), older);
      const upgraded = run(INIT, root, [...mode, '--upgrade', '--dir', SPEC]);
      assert.equal(upgraded.status, 0, upgraded.stderr);
      assert.equal(read(root, SPEC), older, `${mode.join(' ')}: --upgrade`);
      const checked = run(INIT, root, [...mode, '--check', '--dir', SPEC]);
      assert.equal(checked.status, 0, `${mode.join(' ')}: ${checked.stdout}${checked.stderr}`);
      assert.equal(read(root, SPEC), older, `${mode.join(' ')}: --check`);
    } finally {
      rmTmp(root);
    }
  }
});
