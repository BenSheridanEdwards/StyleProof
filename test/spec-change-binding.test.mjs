// #1624: whether a pair's capture spec differs between base and head is read from the maps
// themselves: the side captured with the other side's spec carries the marked compatibility key.
// The sidecar `styleproof-ci-outputs.json` only adds the list of files taken with the spec, and only
// when it is bound to the pair. A missing, unbound or unreadable sidecar never turns a marked pair
// into an ordinary one; a sidecar without a marked pair never makes one a spec change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CI_OUTPUTS_FILE, readSpecChange, specChangeLines, specChangeRecord } from '../dist/map-store/spec-change.js';
import { markedCompatibilityKey } from '../dist/map-store/manifest.js';
import { reviewDiffDigest } from '../dist/review-digest.js';
import { fixtureCommitSha, mkTmp, rmTmp } from './helpers.mjs';

const BASE = fixtureCommitSha('base');
const HEAD = fixtureCommitSha('head');
const SPEC = 'e2e/styleproof.spec.ts';
const KEY = '1'.repeat(16);

/** Base and head manifests of one contract; `marked` names the side captured with the other's spec. */
function maps(root, { marked = 'base', baseSha = BASE, headSha = HEAD, headHash = 'a'.repeat(64) } = {}) {
  for (const [side, sha, specHash] of [
    ['base', baseSha, 'a'.repeat(64)],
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
        compatibilityKey: marked === side ? markedCompatibilityKey(KEY) : KEY,
        createdAt: '2026-01-01T00:00:00.000Z',
      }),
    );
  }
}

const record = (root, value) =>
  fs.writeFileSync(path.join(root, CI_OUTPUTS_FILE), typeof value === 'string' ? value : JSON.stringify(value));

function read(setup, dirs = (root) => [path.join(root, 'base'), path.join(root, 'head')]) {
  const root = mkTmp('styleproof-spec-change-');
  try {
    setup(root);
    return readSpecChange(...dirs(root));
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
const LISTED = { spec: SPEC, specHash: 'a'.repeat(64), markedSide: 'base', fileCount: 1, files: [HELPER] };
const UNLISTED = { ...LISTED, fileCount: null, files: null };

test('a marked base with a bound sidecar is a spec change with its file list', () => {
  assert.deepEqual(
    read((root) => {
      maps(root);
      record(root, bound);
    }),
    LISTED,
  );
  // An abbreviated commit in the sidecar still names the manifest's commit.
  assert.deepEqual(
    read((root) => {
      maps(root);
      record(root, { specChanged: { spec: SPEC, base: BASE.slice(0, 12), head: HEAD.slice(0, 12) } });
    }),
    { ...LISTED, fileCount: 0, files: [] },
  );
});

test('a marked pair stays a spec change when the sidecar cannot supply the list', () => {
  const other = fixtureCommitSha('other');
  const cases = {
    'no sidecar': (root) => maps(root),
    'a malformed sidecar': (root) => {
      maps(root);
      record(root, '{ not json');
    },
    'a sidecar over 64 KiB': (root) => {
      maps(root);
      record(root, { ...bound, padding: 'x'.repeat(70 * 1024) });
    },
    'a sidecar for another base': (root) => {
      maps(root, { baseSha: other });
      record(root, bound);
    },
    'a file entry without a blob': (root) => {
      maps(root);
      record(root, { specChanged: { ...bound.specChanged, files: [{ path: 'e2e/helper.ts', changed: true }] } });
    },
    'a file count below the files listed': (root) => {
      maps(root);
      record(root, { specChanged: { ...bound.specChanged, fileCount: 0 } });
    },
    'more files than a sidecar holds': (root) => {
      maps(root);
      record(root, { specChanged: { ...bound.specChanged, fileCount: 201, files: Array(201).fill(HELPER) } });
    },
  };
  for (const [name, setup] of Object.entries(cases)) {
    const expected = name === 'a sidecar for another base' ? { ...UNLISTED } : UNLISTED;
    assert.deepEqual(read(setup), expected, name);
  }
  // Folders that are not siblings: the sidecar beside either is not read, the marker still is.
  assert.deepEqual(
    read(
      (root) => {
        maps(path.join(root, 'one'));
        maps(path.join(root, 'two'));
        record(path.join(root, 'one'), bound);
      },
      (root) => [path.join(root, 'one', 'base'), path.join(root, 'two', 'head')],
    ),
    UNLISTED,
  );
});

test('the marker on the head side only is a spec change too', () => {
  assert.deepEqual(
    read((root) => maps(root, { marked: 'head' })),
    { ...UNLISTED, markedSide: 'head' },
  );
});

test('an unmarked pair is never a spec change, whatever a sidecar says', () => {
  assert.equal(
    read((root) => {
      maps(root, { marked: 'none' });
      record(root, bound);
    }),
    null,
  );
  assert.equal(
    read((root) => {
      fs.mkdirSync(path.join(root, 'base'));
      fs.mkdirSync(path.join(root, 'head'));
      record(root, bound);
    }),
    null,
    'no manifests',
  );
});

const SENTENCE_START =
  'ℹ️ **The capture spec (`e2e/styleproof.spec.ts`) differs between the base and this pull request**';
const NOT_MEASURED =
  'Anything that version no longer measures (pages, widths, ignored elements, routes it skips) was not compared';

test('the sentence names the spec and the files taken with it, changed ones first, and is bounded', () => {
  assert.deepEqual(specChangeLines(null), []);
  assert.deepEqual(specChangeLines({ ...LISTED, fileCount: 0, files: [] }), [
    `${SENTENCE_START}, so both sides were measured with the pull request's version of it. ${NOT_MEASURED}, so read the change to it.`,
    '',
  ]);
  const files = [
    { path: 'e2e/a.ts', blob: 'c'.repeat(40), changed: false },
    { path: 'e2e/surfaces.ts', blob: 'd'.repeat(40), changed: true },
  ];
  assert.equal(
    specChangeLines({ ...LISTED, fileCount: 2, files }, { approval: true })[0],
    `${SENTENCE_START}, so both sides were measured with the pull request's version of it and of the 2 other files beside it that StyleProof takes with it (\`e2e/surfaces.ts\`, changed here; \`e2e/a.ts\`). ${NOT_MEASURED}, so read the change to those files. A reviewer's approval is needed for this change, even where no style changed.`,
  );
  const many = Array.from({ length: 8 }, (_, i) => ({ path: `e2e/f${i}.ts`, blob: 'e'.repeat(40), changed: false }));
  assert.match(
    specChangeLines({ ...LISTED, fileCount: 30, files: many })[0],
    /of the 30 other files beside it that StyleProof takes with it \(`e2e\/f0\.ts`; `e2e\/f1\.ts`; `e2e\/f2\.ts`; `e2e\/f3\.ts`; `e2e\/f4\.ts`; and 25 more\)/,
  );
  assert.equal(
    specChangeLines(UNLISTED)[0],
    `${SENTENCE_START}, so both sides were measured with the pull request's version of it and of the files beside it that StyleProof takes with it (the list of those files was not available). ${NOT_MEASURED}, so read the change to those files.`,
  );
  // A path that cannot sit safely in a code span is counted, not named.
  assert.match(
    specChangeLines({ ...LISTED, spec: 'e2e/a`b.spec.ts' })[0],
    /^ℹ️ \*\*The capture spec differs between the base and this pull request\*\*, so/,
  );
});

test('the sentence says when the pull request did not make the change (#1628, #1629)', () => {
  const [stale] = specChangeLines({ ...LISTED, changedBy: 'base' }, { approval: true });
  assert.match(
    stale,
    /The base branch changed the capture spec \(`e2e\/styleproof\.spec\.ts`\) after this branch started/,
  );
  assert.match(stale, /Update this branch from the base and run again/);
  assert.match(stale, /or have a reviewer approve this run as it is\.$/);
  const [pinned] = specChangeLines({ ...LISTED, specRef: BASE });
  assert.match(pinned, new RegExp(`from commit \`${BASE.slice(0, 12)}\`\\*\\* \\(\`--spec-ref\`\\), which is not`));
  assert.doesNotMatch(pinned, /differs between the base and this pull request/);
  // The sidecar is untrusted: only the known value and a commit id reach the sentence.
  for (const [extra, expected] of [
    [
      { changedBy: 'base', specRef: BASE },
      { changedBy: 'base', specRef: BASE },
    ],
    [{ changedBy: 'someone', specRef: '** bad' }, {}],
  ]) {
    const change = read((root) => {
      maps(root);
      record(root, { specChanged: { ...bound.specChanged, ...extra } });
    });
    assert.deepEqual(change, { ...LISTED, ...expected });
  }
});

test('an approval of a held spec change is bound to the spec and every file taken with it', () => {
  const held = (change) => ({ surfaces: [], specChange: { held: true, ...change } });
  const digest = (diff) => reviewDiffDigest(diff, 'STYLE_REVIEW_REQUIRED');
  const base = digest(held(LISTED));
  assert.equal(digest(held(LISTED)), base, 'the same spec and files keep the approval');
  assert.notEqual(digest(held({ ...LISTED, specHash: 'f'.repeat(64) })), base, 'a later edit to the spec');
  assert.notEqual(
    digest(held({ ...LISTED, files: [{ ...HELPER, blob: 'c'.repeat(40) }] })),
    base,
    'to a file taken with it',
  );
  assert.notEqual(digest(held(UNLISTED)), digest({ surfaces: [] }), 'without the list it still binds the spec');
  assert.equal(
    digest({ surfaces: [], specChange: { held: false, ...LISTED } }),
    digest({ surfaces: [] }),
    'an advisory (unheld) record binds nothing: every other digest is as before',
  );
});

// Finding 6 of the second review: the record lists at most 200 files, and the files the pull request
// changes come first, before the cut, so a changed helper that sorts after the 200th is still named
// in the sentence and bound into the approval.
test('more than 200 files beside the spec: a changed file that sorts last is recorded first', () => {
  const files = [
    { path: SPEC, blob: 'a'.repeat(40), changed: true },
    ...Array.from({ length: 205 }, (_, i) => ({
      path: `e2e/f${String(i).padStart(3, '0')}.ts`,
      blob: 'c'.repeat(40),
      changed: false,
    })),
    { path: 'e2e/zz-last.ts', blob: 'd'.repeat(40), changed: true },
  ];
  const record = specChangeRecord({ spec: SPEC, base: BASE, head: HEAD, files });
  assert.equal(record.fileCount, 206, 'every file but the spec');
  assert.equal(record.files.length, 200);
  assert.deepEqual(record.files[0], { path: 'e2e/zz-last.ts', blob: 'd'.repeat(40), changed: true });
  assert.match(
    specChangeLines({ ...LISTED, fileCount: record.fileCount, files: record.files })[0],
    /\(`e2e\/zz-last\.ts`, changed here; `e2e\/f000\.ts`/,
  );
  const digest = (blob) =>
    reviewDiffDigest(
      {
        surfaces: [],
        specChange: {
          held: true,
          ...LISTED,
          files: specChangeRecord({
            spec: SPEC,
            base: BASE,
            head: HEAD,
            files: files.map((f) => (f.path === 'e2e/zz-last.ts' ? { ...f, blob } : f)),
          }).files,
        },
      },
      'STYLE_REVIEW_REQUIRED',
    );
  assert.notEqual(digest('e'.repeat(40)), digest('d'.repeat(40)), 'an edit to the changed file needs a new approval');
});
