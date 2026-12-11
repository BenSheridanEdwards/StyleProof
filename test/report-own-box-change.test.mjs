import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { generateStructuralStyleMapReportForTesting as report } from '../dist/report.js';
import { foldedGeometryFindings } from '../dist/report/markdown.js';
import { cleanFindingsForDisplay, derivedLonghandCount, isGeometryOnlyGroup } from '../dist/findings-clean.js';
import { diffStyleMaps } from '../dist/diff.js';
import { reviewDiffDigest } from '../dist/review-digest.js';
import { mkTmp, rmTmp } from './helpers.mjs';
import { compare, reportFor, sectionOf } from './own-box-harness.mjs';
import {
  CARD,
  WRAP,
  declared,
  scene,
  withEvidence,
  writeOwnBoxReferenceCaptures,
} from './own-box-reference-fixture.mjs';

/**
 * #1569: a size/position change from the element's own CSS is a reviewable change. Its CSS Typed
 * OM computed value changed (`240px` → `260px`), where a knock-on resize only moves the used pixels
 * of an `auto` box. It gets a section with a name, a sentence, a Where map and a crop pair, and
 * `compare` names the element and property. A knock-on stays folded, and a capture without Typed
 * OM values proves nothing, so it folds as main does.
 */

const PURPLE = 'rgb(124, 58, 237)';

/** report.md, report.html and the PR comment for base → head scenes on `index@768`; `edit`
 *  reshapes both maps, for example a capture with no Typed OM values for one element. */
const run = (t, base, head, edit = (map) => map) =>
  reportFor(t, edit(scene({ evidence: true, ...base })), edit(scene({ evidence: true, ...head })));

/** compare's lines for the Card, ending with `row`. */
const cardRow = (row) =>
  new RegExp(`^ {2}body > main > div:nth-child\\(1\\) {2}\\(\\.card\\)\\n(?: {4}.+\\n)* {4}${row}$`, 'm');

/** `styleproof compare`'s stdout for a run. */
const compareOut = (out) => compare(out).stdout;

/** The Card's section in report.md, report.html's section list and the PR comment. */
function assertCardSection(out, sentence) {
  const section = sectionOf(out.md, 'Card');
  assert.ok(section, `report.md has no Card section:\n${out.md}`);
  assert.match(section, sentence);
  assert.match(section, /<sub>Where: Card on index @ 768<\/sub>/);
  assert.match(
    section,
    /alt="Before: the card"> \| <img src="crops\/[^"]+-after\.png" width="320" alt="After: the card">/,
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
  const stdout = compareOut(out);
  assert.match(stdout, cardRow('width: 240px → 260px'));
  assert.doesNotMatch(stdout, /derived longhand/);
});

test('#1569 an own height change gets a section, and compare names it', (t) => {
  const out = run(t, {}, { cardHeight: 60, buttonColor: PURPLE });
  assertCardSection(out, /`height` from `40px` to `60px`/);
  const stdout = compareOut(out);
  assert.match(stdout, cardRow('height: 40px → 60px'));
  // The wrap's `auto` height grew with the Card: a knock-on, never named.
  assert.doesNotMatch(stdout, /main\.wrap/);
  assert.equal(sectionOf(out.md, 'Wrap'), undefined);
});

test('#1569 neighbour: an own padding change keeps its section', (t) => {
  const out = run(t, {}, { cardPadding: 12, buttonColor: PURPLE });
  assertCardSection(out, /The card \(Card\) changes padding from `8px` to `12px`/);
  assert.match(compareOut(out), cardRow('padding: 8px → 12px'));
});

test('#1569 neighbour: a knock-on resize stays folded, with or without Typed OM values', (t) => {
  // The copy gains a line, so its `auto` box and the wrap around it grow. Typed OM proves both
  // are reflow: no row reaches the report or the CLI.
  const typed = run(t, {}, { copyLines: 2, buttonColor: PURPLE });
  assert.equal(sectionOf(typed.md, 'Wrap'), undefined);
  assert.doesNotMatch(typed.md, /main\.wrap|Folded size\/position rows/);
  assert.doesNotMatch(compareOut(typed), /main\.wrap/);
  // Without Typed OM values nothing proves an own change: the wrap's rows fold, as on main.
  const legacy = run(t, { typedOm: false }, { typedOm: false, copyLines: 2, buttonColor: PURPLE });
  assert.equal(sectionOf(legacy.md, 'Wrap'), undefined);
  assert.match(legacy.md, /### Folded size\/position rows outside the crops[\s\S]*`main\.wrap`/);
  const stdout = compareOut(legacy);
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
  const stdout = compareOut(out);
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

test('#1569 the diff tags a size/position row as own only when Typed OM values and the winning declarations prove it', () => {
  const card = (width, { typed = { height: 'auto' }, style = {} } = {}) => ({
    elements: {
      [CARD]: { tag: 'div', cls: 'card', style: { width, ...style }, ...(typed ? { computedValueStyle: typed } : {}) },
    },
    defaults: {},
    states: {},
  });
  const evidence = (map, entry) => withEvidence(map, { [CARD]: entry });
  const own = (a, b, includeStructure = false) =>
    diffStyleMaps(a, b, { includeStructure }).find((f) => f.path === CARD)?.ownBoxProps;
  const pair = (before, after, declaredBefore, declaredAfter) => [
    evidence(before, declared({ width: declaredBefore })),
    evidence(after, declared({ width: declaredAfter })),
  ];
  const [a, b] = pair(card('240px'), card('260px'), '240px', '260px');
  assert.deepEqual(own(a, b), ['width'], 'the winning 240px → 260px is the own CSS');
  assert.equal(own(a, b, true), undefined, 'a compare that includes structure (migration) tags nothing');
  assert.equal(own(card('240px'), card('260px')), undefined, 'no declaration evidence (captureReach off)');
  assert.equal(
    own(a, { ...b, reach: { ...b.reach, boxDeclarations: { unknown: 'read failed', elements: {} } } }),
    undefined,
  );
  assert.equal(own(a, withEvidence(card('260px'), { [CARD]: null })), undefined, 'an element with no evidence');
  assert.equal(
    own(a, withEvidence(card('260px'), { [CARD]: { ...declared({ width: '260px' }), width: null } })),
    undefined,
  );
  assert.equal(
    own(...pair(card('240px', { typed: null }), card('260px'), '240px', '260px')),
    undefined,
    'no Typed OM values',
  );
  // The winner held: 15rem after the root's font size changed is not the element's own.
  assert.equal(own(...pair(card('240px'), card('270px'), '15rem', '15rem')), undefined);
  // A var() token change resolves the same declaration differently: the element's own.
  const token = (value) => card(value, { style: { '--card-w': value } });
  assert.deepEqual(own(...pair(token('240px'), token('260px'), 'var(--card-w)', 'var(--card-w)')), ['width']);
  // `auto` → `auto`: the used width moved, the computed value did not (a box that became inline).
  const inline = (head) => ({
    elements: {
      [CARD]: {
        tag: 'div',
        cls: 'card',
        style: { width: head ? 'auto' : '240px', display: head ? 'inline' : 'block' },
        computedValueStyle: head ? { height: 'auto' } : { width: 'auto' },
      },
    },
    defaults: {},
    states: {},
  });
  assert.equal(own(evidence(inline(false), declared()), evidence(inline(true), declared())), undefined);
});

test('#1569 without declaration evidence (captureReach off) an own width change folds, as on main', (t) => {
  const out = reportFor(t, scene(), scene({ cardWidth: 260, buttonColor: PURPLE }));
  assert.equal(sectionOf(out.md, 'Card'), undefined);
  assert.match(sectionOf(out.md, 'Folded size/position rows outside the crops') ?? '', /\*\*Card\*\* `div\.card`/);
  assert.doesNotMatch(compare(out).stdout, /\(\.card\)/);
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
