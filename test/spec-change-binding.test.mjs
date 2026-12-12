// #1624: the report says a pull request changed the capture spec only when styleproof-ci's record is
// bound to the maps it reports on. A record for other commits, or maps captured by two different
// specs, never produce the sentence: without it the report is exactly what it was before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CI_OUTPUTS_FILE, readSpecChange, specChangeLines } from '../dist/map-store/spec-change.js';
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

const bound = { version: 1, baseCaptureFailed: false, specChanged: { spec: SPEC, base: BASE, head: HEAD } };

test('a record bound to both manifests, which ran one spec, is read', () => {
  assert.deepEqual(
    read((root) => {
      maps(root);
      record(root, bound);
    }),
    { spec: SPEC },
  );
  // An abbreviated commit in the record still names the manifest's commit.
  assert.deepEqual(
    read((root) => {
      maps(root);
      record(root, { specChanged: { spec: SPEC, base: BASE.slice(0, 12), head: HEAD.slice(0, 12) } });
    }),
    { spec: SPEC },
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

test('the sentence names a plain spec path and leaves any other unnamed', () => {
  assert.deepEqual(specChangeLines(null), []);
  assert.deepEqual(specChangeLines({ spec: SPEC }), [
    "ℹ️ **This pull request changes the capture spec (`e2e/styleproof.spec.ts`)**, so both sides were captured with the pull request's version of it. Pages the changed spec no longer captures are not compared, so read the change to the spec itself.",
    '',
  ]);
  assert.match(
    specChangeLines({ spec: 'e2e/a`b.spec.ts' })[0],
    /^ℹ️ \*\*This pull request changes the capture spec\*\*, so/,
  );
});
