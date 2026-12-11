import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { generateStyleMapReport as report } from '../dist/report.js';
import { reportCommentSummary } from '../dist/report-comment.js';
import { MAP_MANIFEST } from '../dist/map-store.js';
import {
  fixtureCommitSha,
  fixtureCompatibilityKey,
  mkTmp,
  rmTmp,
  solidPng,
  spawnSyncBounded as spawnSync,
  writeCapture,
} from './helpers.mjs';

/** The #1569 tests' shared runs: report.md, report.html and the comment, and `styleproof compare`. */

const here = path.dirname(fileURLToPath(import.meta.url));
const DIFF = path.join(here, '..', 'bin', 'styleproof-diff.mjs');

/** report.md, report.html and the PR comment, as `styleproof report` writes them, for a base and a head map of `index@768`. */
export function reportFor(t, before, after, options = {}) {
  const root = mkTmp();
  t.after(() => rmTmp(root));
  const dirs = { beforeDir: path.join(root, 'before'), afterDir: path.join(root, 'after') };
  writeCapture(dirs.beforeDir, 'index@768', before, solidPng(768, 600, [200, 200, 200]));
  writeCapture(dirs.afterDir, 'index@768', after, solidPng(768, 600, [220, 220, 220]));
  const outDir = path.join(root, 'out');
  const result = report({ ...dirs, outDir, layout: 'visual-first', ...options });
  const md = fs.readFileSync(result.reportMdPath, 'utf8');
  return {
    ...dirs,
    root,
    md,
    html: fs.readFileSync(path.join(outDir, 'report.html'), 'utf8'),
    comment: reportCommentSummary(md),
  };
}

/** A section's lines in an output, from its heading to the next heading. */
export function sectionOf(text, title) {
  const lines = text.split('\n');
  const from = lines.indexOf(`### ${title}`);
  if (from < 0) return undefined;
  const next = lines.findIndex((line, i) => i > from && line.startsWith('#'));
  return lines.slice(from, next < 0 ? lines.length : next).join('\n');
}

/**
 * `styleproof compare` (the diff CLI) over a run's base and head, with a manifest on each side.
 * Returns its stdout and the `--json` receipt the Action hashes for the review digest.
 */
export function compare({ beforeDir, afterDir, root }) {
  for (const [dir, sha] of [
    [beforeDir, 'base-sha'],
    [afterDir, 'head-sha'],
  ])
    fs.writeFileSync(
      path.join(dir, MAP_MANIFEST),
      JSON.stringify({
        version: 1,
        packageVersion: 'test',
        sha: fixtureCommitSha(sha),
        dirty: false,
        spec: 'e2e/styleproof.spec.ts',
        specHash: '1'.repeat(64),
        platform: process.platform,
        arch: process.arch,
        nodeMajor: process.versions.node.split('.')[0],
        screenshots: true,
        har: false,
        compatibilityKey: fixtureCompatibilityKey('same-env-key'),
        createdAt: '2026-01-01T00:00:00.000Z',
      }),
    );
  const jsonPath = path.join(root, 'diff.json');
  const r = spawnSync(process.execPath, [DIFF, beforeDir, afterDir, '--json', jsonPath], {
    encoding: 'utf8',
    cwd: here,
  });
  assert.equal(r.status, 1, r.stderr);
  return { stdout: r.stdout, json: JSON.parse(fs.readFileSync(jsonPath, 'utf8')) };
}
