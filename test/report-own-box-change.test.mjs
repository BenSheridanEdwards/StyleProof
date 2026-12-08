import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { generateStructuralStyleMapReportForTesting as report } from '../dist/report.js';
import { reportCommentSummary } from '../dist/report-comment.js';
import { foldedGeometryFindings } from '../dist/report/markdown.js';
import { cleanFindingsForDisplay, derivedLonghandCount, isGeometryOnlyGroup } from '../dist/findings-clean.js';
import { diffStyleMaps } from '../dist/diff.js';
import { MAP_MANIFEST } from '../dist/map-store.js';
import { reviewDiffDigest } from '../dist/review-digest.js';
import {
  fixtureCommitSha,
  fixtureCompatibilityKey,
  mkTmp,
  rmTmp,
  solidPng,
  spawnSyncBounded as spawnSync,
  writeCapture,
} from './helpers.mjs';
import { CARD, WRAP, scene, writeOwnBoxReferenceCaptures } from './own-box-reference-fixture.mjs';

/**
 * #1569: a size/position change from the element's own CSS is a reviewable change. Its CSS Typed
 * OM computed value changed (`240px` → `260px`), where a knock-on resize only moves the used pixels
 * of an `auto` box. It gets a section with a name, a sentence, a Where map and a crop pair, and
 * `compare` names the element and property. A knock-on stays folded, and a capture without Typed
 * OM values proves nothing, so it folds as main does.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const DIFF = path.join(here, '..', 'bin', 'styleproof-diff.mjs');
const PURPLE = 'rgb(124, 58, 237)';

/** report.md, report.html and the PR comment for base → head scenes on `index@768`. */
function run(t, base, head, edit = (map) => map) {
  const root = mkTmp();
  t.after(() => rmTmp(root));
  const dirs = { beforeDir: path.join(root, 'before'), afterDir: path.join(root, 'after') };
  // `edit` reshapes both maps, for example a capture with no Typed OM values for one element.
  writeCapture(dirs.beforeDir, 'index@768', edit(scene(base)), solidPng(768, 600, [200, 200, 200]));
  writeCapture(dirs.afterDir, 'index@768', edit(scene(head)), solidPng(768, 600, [220, 220, 220]));
  const outDir = path.join(root, 'out');
  const result = report({ ...dirs, outDir, layout: 'visual-first' });
  const md = fs.readFileSync(result.reportMdPath, 'utf8');
  return {
    ...dirs,
    md,
    html: fs.readFileSync(path.join(outDir, 'report.html'), 'utf8'),
    comment: reportCommentSummary(md),
  };
}

/** A section's lines in an output, from its heading to the next heading. */
function sectionOf(text, title) {
  const lines = text.split('\n');
  const from = lines.indexOf(`### ${title}`);
  if (from < 0) return undefined;
  const next = lines.findIndex((line, i) => i > from && line.startsWith('#'));
  return lines.slice(from, next < 0 ? lines.length : next).join('\n');
}

/** compare's lines for the Card, ending with `row`. */
const cardRow = (row) =>
  new RegExp(`^ {2}body > main > div:nth-child\\(1\\) {2}\\(\\.card\\)\\n(?: {4}.+\\n)* {4}${row}$`, 'm');

/** `styleproof compare` (the diff CLI) over a fixture's base and head, with a manifest on each side. */
function compare({ beforeDir, afterDir }) {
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
  const r = spawnSync(process.execPath, [DIFF, beforeDir, afterDir], { encoding: 'utf8', cwd: here });
  assert.equal(r.status, 1, r.stderr);
  return r.stdout;
}

/** The Card's section in report.md, report.html's section list and the PR comment. */
function assertCardSection(out, sentence) {
  const section = sectionOf(out.md, 'Card');
  assert.ok(section, `report.md has no Card section:\n${out.md}`);
  assert.match(section, sentence);
  assert.match(section, /<sub>Where: Card on index @ 768<\/sub>/);
  assert.match(
    section,
    /alt="Before: the card"> \| <img src="crops\/[^"]+-after\.png" width="340" alt="After: the card">/,
  );
  assert.doesNotMatch(out.md, /\*\*Card\*\* `div\.card`/, 'the Card is never a folded row');
  assert.match(out.html, /<a href="#card">Card<\/a>/);
  const inComment = sectionOf(out.comment, 'Card');
  assert.ok(inComment, `the PR comment has no Card section:\n${out.comment}`);
  assert.match(inComment, sentence);
  assert.match(inComment, /<sub>Where: Card on index @ 768<\/sub>/);
}

test('#1569 an own width change gets a section in report.md, report.html and the comment, and compare names it', (t) => {
  const out = run(t, {}, { cardWidth: 260, buttonColor: PURPLE });
  assertCardSection(
    out,
    /The card \(Card\) changes `inline-size` from `240px` to `260px` and `width` from `240px` to `260px`/,
  );
  assert.doesNotMatch(sectionOf(out.md, 'Card'), /size\/position only/);
  assert.ok(sectionOf(out.md, 'Go button'), 'the other change keeps its section');
  const stdout = compare(out);
  assert.match(stdout, cardRow('width: 240px → 260px'));
  assert.doesNotMatch(stdout, /derived longhand/);
});

test('#1569 an own height change gets a section, and compare names it', (t) => {
  const out = run(t, {}, { cardHeight: 60, buttonColor: PURPLE });
  assertCardSection(out, /`height` from `40px` to `60px`/);
  const stdout = compare(out);
  assert.match(stdout, cardRow('height: 40px → 60px'));
  // The wrap's `auto` height grew with the Card: a knock-on, never named.
  assert.doesNotMatch(stdout, /main\.wrap/);
  assert.equal(sectionOf(out.md, 'Wrap'), undefined);
});

test('#1569 neighbour: an own padding change keeps its section', (t) => {
  const out = run(t, {}, { cardPadding: 12, buttonColor: PURPLE });
  assertCardSection(out, /The card \(Card\) changes padding from `8px` to `12px`/);
  assert.match(compare(out), cardRow('padding: 8px → 12px'));
});

test('#1569 neighbour: a knock-on resize stays folded, with or without Typed OM values', (t) => {
  // The copy gains a line, so its `auto` box and the wrap around it grow. Typed OM proves both
  // are reflow: no row reaches the report or the CLI.
  const typed = run(t, {}, { copyLines: 2, buttonColor: PURPLE });
  assert.equal(sectionOf(typed.md, 'Wrap'), undefined);
  assert.doesNotMatch(typed.md, /main\.wrap|Folded size\/position rows/);
  assert.doesNotMatch(compare(typed), /main\.wrap/);
  // Without Typed OM values nothing proves an own change: the wrap's rows fold, as on main.
  const legacy = run(t, { typedOm: false }, { typedOm: false, copyLines: 2, buttonColor: PURPLE });
  assert.equal(sectionOf(legacy.md, 'Wrap'), undefined);
  assert.match(legacy.md, /### Folded size\/position rows outside the crops[\s\S]*`main\.wrap`/);
  const stdout = compare(legacy);
  assert.match(stdout, /\(\+\d+ derived longhands?\)/);
  assert.doesNotMatch(stdout, /main\.wrap/);
});

test('#1569 mixed: an own width change and its knock-on parent, both present', (t) => {
  // The Card's own width grows; the wrap's height grows with it, and this capture recorded no
  // Typed OM values for the wrap, so its rows reach the report as a knock-on.
  const noWrapProof = (map) => {
    delete map.elements[WRAP].computedValueStyle;
    return map;
  };
  const out = run(t, {}, { cardWidth: 260, cardHeight: 60, buttonColor: PURPLE }, noWrapProof);
  assertCardSection(out, /`width` from `240px` to `260px`/);
  assert.equal(sectionOf(out.md, 'Wrap'), undefined);
  assert.match(
    sectionOf(out.md, 'Folded size/position rows outside the crops'),
    /\(\+\d+ size\/position rows? folded\)[\s\S]*\*\*Wrap\*\* `main\.wrap`/,
  );
  const stdout = compare(out);
  assert.match(stdout, cardRow('width: 240px → 260px'));
  assert.match(stdout, /\(\+\d+ derived longhands?\)/);
  assert.doesNotMatch(stdout, /main\.wrap/);
});

test('#1569 one shared test: the report fold, the CLI count and the geometry-only title agree', () => {
  const style = (path, cls, props, extra = {}) => ({ kind: 'style', path, cls, pseudo: null, props, ...extra });
  const raw = [
    style(CARD, 'card', [{ prop: 'width', before: '240px', after: '260px' }], { ownBoxProps: ['width'] }),
    style(WRAP, 'wrap', [{ prop: 'height', before: '100px', after: '120px' }]),
    style('body > button', 'btn', [{ prop: 'color', before: 'red', after: 'blue' }]),
  ];
  const shown = cleanFindingsForDisplay(raw);
  assert.deepEqual(
    shown.map((f) => [f.path, f.props.map((p) => p.prop)]),
    [
      [CARD, ['width']],
      ['body > button', ['color']],
    ],
  );
  const folded = foldedGeometryFindings(raw, shown);
  assert.deepEqual(
    folded.map((f) => [f.path, f.props.map((p) => p.prop)]),
    [[WRAP, ['height']]],
  );
  assert.equal(derivedLonghandCount(raw) - derivedLonghandCount(shown), 1, 'the CLI folds only the wrap');
  assert.equal(isGeometryOnlyGroup([raw[0]]), false, 'an own width change is not content drift');
  assert.equal(isGeometryOnlyGroup([raw[1]]), true);
});

test('#1569 the diff tags a size/position row as own only when both Typed OM computed values prove it', () => {
  const card = (head, typed) => ({
    elements: { [CARD]: { tag: 'div', cls: 'card', style: { width: head ? '260px' : '240px' }, ...typed } },
    defaults: {},
    states: {},
  });
  const own = (a, b) => diffStyleMaps(a, b).find((f) => f.path === CARD)?.ownBoxProps;
  const proof = { computedValueStyle: { height: 'auto' } };
  assert.deepEqual(own(card(false, proof), card(true, proof)), ['width'], '240px → 260px is the own CSS');
  assert.equal(own(card(false, {}), card(true, proof)), undefined, 'a side with no Typed OM values proves nothing');
  // `auto` → `auto`: the used width moved, the computed value did not (a box that became inline).
  const auto = (head) => ({
    elements: {
      [CARD]: {
        tag: 'div',
        cls: 'card',
        style: { width: head ? 'auto' : '240px', display: head ? 'inline' : 'block' },
        ...(head ? { computedValueStyle: { height: 'auto' } } : { computedValueStyle: { width: 'auto' } }),
      },
    },
    defaults: {},
    states: {},
  });
  assert.equal(own(auto(false), auto(true)), undefined);
});

test('#1569 an approval binds to which size/position rows were shown: the review digest covers ownBoxProps', () => {
  const finding = {
    kind: 'style',
    path: CARD,
    cls: 'card',
    pseudo: null,
    props: [{ prop: 'width', before: '240px', after: '260px' }],
  };
  const digest = (extra) =>
    reviewDiffDigest(
      { surfaces: [{ surface: 'index@768', findings: [{ ...finding, ...extra }] }] },
      'STYLE_REVIEW_REQUIRED',
    );
  assert.notEqual(digest({ ownBoxProps: ['width'] }), digest({}));
});

test("#1569 changes this fix leaves alone: report.md, report.html and report.json are main's, byte for byte", (t) => {
  const root = mkTmp();
  t.after(() => rmTmp(root));
  const outDir = path.join(root, 'out');
  report({ ...writeOwnBoxReferenceCaptures(root), outDir, layout: 'visual-first' });
  const reference = (name) => fs.readFileSync(new URL(`./fixtures/own-box-main-reference/${name}`, import.meta.url));
  for (const file of ['report.md', 'report.html', 'report.json'])
    assert.ok(fs.readFileSync(path.join(outDir, file)).equals(reference(file)), `${file} differs from main's`);
});
