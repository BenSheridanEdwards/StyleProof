// #1624: the report says a pull request changed the capture spec only when styleproof-ci's record is
// bound to the maps it reports on. A record for other commits, or maps captured by two different
// specs, never produce the sentence: without it the report is exactly what it was before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CI_OUTPUTS_FILE, readSpecChange, specChangeLines } from '../dist/map-store/spec-change.js';
import { reviewDiffDigest } from '../dist/review-digest.js';
import { fixtureCommitSha, mkTmp, rmTmp } from './helpers.mjs';

const BASE = fixtureCommitSha('base');
const HEAD = fixtureCommitSha('head');
const SPEC = 'e2e/styleproof.spec.ts';

function maps(root, { baseSha = BASE, headSha = HEAD, baseHash = 'a'.repeat(64), headHash = 'a'.repeat(64) } = {}) {
  for (const [side, sha, specHash] of [
    ['base', baseSha, baseHash],
    ['head', headSha, headHash],
  ]) {
    fs.mkdirSync(path.join(root, side), { recursive: true });
    fs.writeFileSync(
      path.join(root, side, 'styleproof-manifest.json'),
      JSON.stringify({
        version: 1,
        packageVersion: 'test',
        sha,
        dirty: false,
        spec: SPEC,
        specHash,
        platform: process.platform,
        arch: process.arch,
        nodeMajor: process.versions.node.split('.')[0],
        screenshots: true,
        har: false,
        compatibilityKey: '0000000000000000',
        createdAt: '2026-01-01T00:00:00.000Z',
      }),
    );
  }
}

const record = (root, value) =>
  fs.writeFileSync(path.join(root, CI_OUTPUTS_FILE), typeof value === 'string' ? value : JSON.stringify(value));

function read(setup) {
  const root = mkTmp('styleproof-spec-change-');
  try {
    setup(root);
    return readSpecChange(path.join(root, 'base'), path.join(root, 'head'));
  } finally {
    rmTmp(root);
  }
}

const HELPER = { path: 'e2e/helper.ts', blob: 'b'.repeat(40), changed: true };
const bound = {
  version: 1,
  baseCaptureFailed: false,
  specChanged: { spec: SPEC, base: BASE, head: HEAD, fileCount: 1, files: [HELPER] },
};
const READ = { spec: SPEC, specHash: 'a'.repeat(64), fileCount: 1, files: [HELPER] };

test('a record bound to both manifests, which ran one spec, is read', () => {
  assert.deepEqual(
    read((root) => {
      maps(root);
      record(root, bound);
    }),
    READ,
  );
  // An abbreviated commit in the record still names the manifest's commit.
  assert.deepEqual(
    read((root) => {
      maps(root);
      record(root, { specChanged: { spec: SPEC, base: BASE.slice(0, 12), head: HEAD.slice(0, 12) } });
    }),
    { ...READ, fileCount: 0, files: [] },
  );
});

test('anything unbound or unproven reads as no spec change', () => {
  const other = fixtureCommitSha('other');
  const cases = {
    'no record': (root) => maps(root),
    'a record without specChanged (every unchanged-spec run)': (root) => {
      maps(root);
      record(root, { version: 1, baseCaptureFailed: false, baseHit: false, headHit: false });
    },
    'a malformed record': (root) => {
      maps(root);
      record(root, '{ not json');
    },
    'a record for another base': (root) => {
      maps(root, { baseSha: other });
      record(root, bound);
    },
    'a record for another head': (root) => {
      maps(root, { headSha: other });
      record(root, bound);
    },
    'maps captured by two specs': (root) => {
      maps(root, { headHash: 'b'.repeat(64) });
      record(root, bound);
    },
    'a too-short commit': (root) => {
      maps(root);
      record(root, { specChanged: { spec: SPEC, base: BASE.slice(0, 4), head: HEAD } });
    },
    'a spec that is not a string': (root) => {
      maps(root);
      record(root, { specChanged: { spec: ['x'], base: BASE, head: HEAD } });
    },
    'a file entry without a blob': (root) => {
      maps(root);
      record(root, { specChanged: { ...bound.specChanged, files: [{ path: 'e2e/helper.ts', changed: true }] } });
    },
    'a file count below the files listed': (root) => {
      maps(root);
      record(root, { specChanged: { ...bound.specChanged, fileCount: 0 } });
    },
    'more files than a record holds': (root) => {
      maps(root);
      record(root, { specChanged: { ...bound.specChanged, fileCount: 201, files: Array(201).fill(HELPER) } });
    },
    'no manifests': (root) => {
      fs.mkdirSync(path.join(root, 'base'));
      fs.mkdirSync(path.join(root, 'head'));
      record(root, bound);
    },
  };
  for (const [name, setup] of Object.entries(cases)) assert.equal(read(setup), null, name);
});

test('maps that are not siblings under the record never read it', () => {
  const root = mkTmp('styleproof-spec-change-apart-');
  try {
    maps(path.join(root, 'one'));
    maps(path.join(root, 'two'));
    record(path.join(root, 'one'), bound);
    assert.equal(readSpecChange(path.join(root, 'one', 'base'), path.join(root, 'two', 'head')), null);
  } finally {
    rmTmp(root);
  }
});

const SENTENCE_START = 'ℹ️ **This pull request changes the capture spec (`e2e/styleproof.spec.ts`)**';
const NOT_MEASURED =
  'Anything that version no longer measures (pages, widths, ignored elements, routes it skips) was not compared';

test('the sentence names the spec and the files taken with it, changed ones first, and is bounded', () => {
  assert.deepEqual(specChangeLines(null), []);
  assert.deepEqual(specChangeLines({ ...READ, fileCount: 0, files: [] }), [
    `${SENTENCE_START}, so both sides were measured with the pull request's version of it. ${NOT_MEASURED}, so read the change to it.`,
    '',
  ]);
  const files = [
    { path: 'e2e/a.ts', blob: 'c'.repeat(40), changed: false },
    { path: 'e2e/surfaces.ts', blob: 'd'.repeat(40), changed: true },
  ];
  assert.equal(
    specChangeLines({ ...READ, fileCount: 2, files }, { approval: true })[0],
    `${SENTENCE_START}, so both sides were measured with the pull request's version of it and of the 2 other files beside it that StyleProof takes with it (\`e2e/surfaces.ts\`, changed here; \`e2e/a.ts\`). ${NOT_MEASURED}, so read the change to those files. A reviewer's approval is needed for this change, even where no style changed.`,
  );
  const many = Array.from({ length: 8 }, (_, i) => ({ path: `e2e/f${i}.ts`, blob: 'e'.repeat(40), changed: false }));
  assert.match(
    specChangeLines({ ...READ, fileCount: 30, files: many })[0],
    /of the 30 other files beside it that StyleProof takes with it \(`e2e\/f0\.ts`; `e2e\/f1\.ts`; `e2e\/f2\.ts`; `e2e\/f3\.ts`; `e2e\/f4\.ts`; and 25 more\)/,
  );
  // A path that cannot sit safely in a code span is counted, not named.
  assert.match(
    specChangeLines({ ...READ, spec: 'e2e/a`b.spec.ts' })[0],
    /^ℹ️ \*\*This pull request changes the capture spec\*\*, so/,
  );
});

test('an approval of a held spec change is bound to the spec and every file taken with it', () => {
  const held = (change) => ({ surfaces: [], specChange: { held: true, ...change } });
  const digest = (diff) => reviewDiffDigest(diff, 'STYLE_REVIEW_REQUIRED');
  const base = digest(held(READ));
  assert.equal(digest(held(READ)), base, 'the same spec and files keep the approval');
  assert.notEqual(digest(held({ ...READ, specHash: 'f'.repeat(64) })), base, 'a later edit to the spec');
  assert.notEqual(
    digest(held({ ...READ, files: [{ ...HELPER, blob: 'c'.repeat(40) }] })),
    base,
    'to a file taken with it',
  );
  assert.equal(
    digest({ surfaces: [], specChange: { held: false, ...READ } }),
    digest({ surfaces: [] }),
    'advisory records the change but binds nothing: every other digest is as before',
  );
});
