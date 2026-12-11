import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { diffStyleMaps } from '../dist/diff.js';
import { assessComparisonTruth } from '../dist/findings-clean.js';
import { reviewDiffDigest } from '../dist/review-digest.js';
import { makeMap, mkTmp, rmTmp, spawnSyncBounded as spawnSync } from './helpers.mjs';
import { compare, reportFor, sectionOf } from './own-box-harness.mjs';
import { declared, withEvidence } from './own-box-reference-fixture.mjs';

/**
 * #1569 review rounds 1 and 2. The own-change rule must not show a reviewer more than an approval
 * binds (a row paired by geometry across keys stays folded), must not take a size whose winning
 * declaration held (`15rem`, `15em`, a `calc()` term) for the element's own, and must not let
 * declared live text drop a row the element's own CSS changed. The maps carry the box
 * declarations a captureReach capture records (`reach.boxDeclarations`).
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const BLUE = 'rgb(37, 99, 235)';
const PURPLE = 'rgb(124, 58, 237)';
/** Typed OM computed values a capture records for a box with an authored width and height. */
const SIZED = { 'transform-origin': '50% 50%', 'perspective-origin': '50% 50%' };
/** …and for a box whose size the layout decides. */
const AUTO = { width: 'auto', 'inline-size': 'auto', height: 'auto', 'block-size': 'auto', ...SIZED };
/** Per-tag defaults as a capture reads them: the browser's 16px font size. */
const DEFAULTS = Object.fromEntries(
  ['html', 'body', 'div', 'span', 'button', 'ul', 'li', 'aside'].map((tag) => [tag, { 'font-size': '16px' }]),
);

const CARD = 'body > div:nth-child(1)';
const BUTTON = 'body > button:nth-child(2)';

/** A page at 768px: the root (`rootFont` px), `elements`, a Go button with background `button`, and
 *  the capture's winning box declarations `evidence` (path → longhands). */
function page({ rootFont = 16, button = BLUE, elements = {}, metadata, evidence = {} } = {}) {
  return withEvidence(
    {
      ...makeMap({
        defaults: DEFAULTS,
        elements: {
          html: {
            tag: 'html',
            rect: [0, 0, 768, 600],
            style: rootFont === 16 ? {} : { 'font-size': `${rootFont}px` },
            computedValueStyle: AUTO,
          },
          body: { tag: 'body', rect: [0, 0, 768, 600], ownTextLength: 0, computedValueStyle: AUTO },
          ...elements,
          [BUTTON]: {
            tag: 'button',
            cls: 'btn',
            text: 'Go',
            ownTextLength: 2,
            rect: [20, 200, 80, 40],
            style: { 'background-color': button },
            computedValueStyle: AUTO,
          },
        },
      }),
      ...(metadata ? { metadata } : {}),
    },
    evidence,
  );
}

/** The Card's recorded winners: `width` as declared, its authored 40px height. */
const cardEvidence = (width, at = CARD) => ({ [at]: declared({ width, height: '40px' }) });

/** The Card at `CARD`: used width `width`, Typed OM width `computed` (absent when it equals the used one). */
const card = ({ width = 240, computed, font, extra = {} } = {}) => ({
  [CARD]: {
    tag: 'div',
    cls: 'card',
    text: 'Card',
    ownTextLength: 4,
    rect: [20, 20, width, 40],
    style: { width: `${width}px`, 'inline-size': `${width}px`, height: '40px', ...(font ? { 'font-size': font } : {}) },
    computedValueStyle: { ...SIZED, ...(computed ? { width: computed, 'inline-size': computed } : {}) },
  },
  ...extra,
});

// ── finding 1: a row paired by geometry across keys ───────────────────────────

const ROW = (key) => `body > ul:nth-child(1) > li:sp-key(${key})`;
/** A list whose one row changed key and height; captured without text, so only geometry pairs it. */
const list = (key, height) => ({
  'body > ul:nth-child(1)': {
    tag: 'ul',
    cls: 'list',
    rect: [20, 20, 300, height],
    ownTextLength: 0,
    computedValueStyle: AUTO,
  },
  [ROW(key)]: {
    tag: 'li',
    cls: 'row',
    ownTextLength: 3,
    rect: [20, 20, 300, height],
    style: { height: `${height}px`, 'block-size': `${height}px` },
    computedValueStyle: SIZED,
  },
});

// Main 9f6e00370's review digest for this run (`STYLE_REVIEW_REQUIRED`): only the button is hashed.
const MAIN_DIGEST_ACROSS_ROW_IDS = 'bf302c785738d4a8e6711aaf234dfab33978c2dfcbf3bb2756bec1bca95fb1d5';

test('#1569 a row paired by geometry across keys stays folded, so the review digest is still main’s', (t) => {
  const out = reportFor(
    t,
    page({ elements: list('aaa111', 40), evidence: { [ROW('aaa111')]: declared({ height: '40px' }) } }),
    page({ button: PURPLE, elements: list('bbb222', 60), evidence: { [ROW('bbb222')]: declared({ height: '60px' }) } }),
  );
  assert.equal(sectionOf(out.md, 'Row'), undefined, `the row got a section:\n${out.md}`);
  assert.doesNotMatch(out.md, /`height` from `40px` to `60px`/);
  assert.match(sectionOf(out.md, 'Folded size/position rows outside the crops') ?? '', /`height` \| `40px` \| `60px`/);
  assert.ok(sectionOf(out.md, 'Go button'));
  const { stdout, json } = compare(out);
  // The key change itself is a structure change compare lists as before; its height is never a row.
  assert.doesNotMatch(stdout, /height: 40px → 60px/);
  assert.equal(reviewDiffDigest(json, 'STYLE_REVIEW_REQUIRED'), MAIN_DIGEST_ACROSS_ROW_IDS);
});

test('#1569 a moved element’s own width shows only where the digest’s certifier pairs it too', (t) => {
  // A banner is inserted above the Card, so the Card's path moves; its own text pairs it back.
  const moved = {
    'body > div:nth-child(1)': {
      tag: 'div',
      cls: 'banner',
      text: 'New',
      ownTextLength: 3,
      rect: [20, 0, 728, 20],
      computedValueStyle: AUTO,
    },
    'body > div:nth-child(2)': card({ width: 260 })[CARD],
  };
  const before = page({ elements: card({ width: 240 }), evidence: cardEvidence('240px') });
  const after = page({ button: PURPLE, elements: moved, evidence: cardEvidence('260px', 'body > div:nth-child(2)') });
  // The certifier pairs it by its own text (structure excluded): the digest hashes the tagged row.
  assert.match(sectionOf(reportFor(t, before, after).md, 'Card') ?? '', /`width` from `240px` to `260px`/);
  // In migration the digest compares same paths (structure included), so the row folds.
  const sameNewPath = diffStyleMaps(before, after, { includeStructure: true }).filter(
    (f) => f.path === 'body > div:nth-child(2)' && f.kind === 'style',
  );
  assert.equal(
    sameNewPath.some((f) => f.ownBoxProps),
    false,
    'same paths never pair the moved Card',
  );
  const migration = reportFor(t, before, after, { migration: true });
  assert.doesNotMatch(migration.md, /`width` from `240px` to `260px`/, migration.md);
});

// ── finding 2: sizes whose winning declaration held ───────────────────────────

test('#1569 a size whose winning declaration held folds although its computed width moved', (t) => {
  // 15rem after the root's font size changed, and calc(100% - 2rem) with it.
  for (const [winner, from, to, computed] of [
    ['15rem', 240, 270],
    ['calc(100% - 2rem)', 736, 732, ['calc(100% - 32px)', 'calc(100% - 36px)']],
  ]) {
    const out = reportFor(
      t,
      page({ elements: card({ width: from, computed: computed?.[0] }), evidence: cardEvidence(winner) }),
      page({
        rootFont: 18,
        button: PURPLE,
        elements: card({ width: to, computed: computed?.[1] }),
        evidence: cardEvidence(winner),
      }),
    );
    assert.equal(sectionOf(out.md, 'Card'), undefined, `${winner}: the card got a section:\n${out.md}`);
    assert.match(
      sectionOf(out.md, 'Folded size/position rows outside the crops') ?? '',
      new RegExp(`\\| \`${from}px\` \\| \`${to}px\` \\|`),
    );
    assert.doesNotMatch(compare(out).stdout, /\(\.card\)/);
  }
});

test('#1569 an em width after an ancestor font-size change folds; the font size stays shown', (t) => {
  // `.panel { font-size: 16px → 20px }` holds `.card { width: 15em }`: the card inherits 20px.
  const panel = (font) => ({
    'body > div:nth-child(1) > section:nth-child(1)': {
      tag: 'section',
      cls: 'panel',
      ownTextLength: 0,
      rect: [0, 0, 768, 100],
      style: font === '16px' ? {} : { 'font-size': font },
      computedValueStyle: AUTO,
    },
  });
  const out = reportFor(
    t,
    page({ elements: card({ width: 240, extra: panel('16px') }), evidence: cardEvidence('15em') }),
    page({
      button: PURPLE,
      elements: card({ width: 300, font: '20px', extra: panel('20px') }),
      evidence: cardEvidence('15em'),
    }),
  );
  const [shown, folded = ''] = (sectionOf(out.md, 'Card') ?? '').split('Folded size/position rows:');
  assert.match(shown, /The card \(Card\) changes text size from `16px` to `20px`\./);
  assert.match(shown, /`font-size` \| `16px` \| `20px`/, 'the inherited font size is still a change');
  assert.doesNotMatch(shown, /`width`/);
  assert.match(folded, /\| `width` \| `240px` \| `300px` \|/);
  const stdout = compare(out).stdout;
  assert.match(stdout, /\(\.card\)\n {4}font-size: 16px → 20px/);
  assert.doesNotMatch(stdout, /width: 240px → 300px/);
});

test('#1569 an authored width whose ratio matches a root font-size change keeps its section', (t) => {
  // The root goes 16px → 20px and the icon's own rule 32px → 40px: the same 1.25 ratio.
  const out = reportFor(
    t,
    page({ elements: card({ width: 32 }), evidence: cardEvidence('32px') }),
    page({ rootFont: 20, button: PURPLE, elements: card({ width: 40 }), evidence: cardEvidence('40px') }),
  );
  assert.match(sectionOf(out.md, 'Card') ?? '', /`width` from `32px` to `40px`/);
  assert.match(compare(out).stdout, /\(\.card\)\n(?: {4}.+\n)* {4}width: 32px → 40px$/m);
});

// ── finding 3: declared live text and the element's own size ──────────────────

const AGE = `${CARD} > span:nth-child(1)`;
/** A declared live timestamp inside the Card: its text and `auto` width drift on every capture. */
const age = (text) => ({
  [AGE]: {
    tag: 'span',
    cls: 'age',
    text,
    ownTextLength: text.length,
    rect: [24, 24, 8 * text.length, 18],
    style: { width: `${8 * text.length}px` },
    computedValueStyle: AUTO,
  },
});
const LIVE = { liveText: { freeze: false, selectors: ['.age'] } };

test('#1569 declared live text never drops the element’s own width: the comparison keeps reviewable evidence', () => {
  const aside = (height) => ({
    'body > aside:nth-child(3)': {
      tag: 'aside',
      cls: 'aside',
      rect: [400, 20, 200, 100],
      computedValueStyle: AUTO,
      pseudo: { '::before': { height } },
    },
  });
  const before = page({
    elements: card({ width: 240, extra: { ...age('open 102.1d'), ...aside('10px') } }),
    evidence: cardEvidence('240px'),
  });
  const after = page({
    elements: card({ width: 260, extra: { ...age('open 103.1d'), ...aside('20px') } }),
    evidence: cardEvidence('260px'),
  });
  const findings = diffStyleMaps(before, after, { includeStructure: false });
  const liveText = {
    declared: true,
    freeze: false,
    selectors: ['.age'],
    livePaths: [AGE],
    surfaceLivePaths: [{ surface: 'index@768', path: AGE }],
    violations: [],
  };
  const truth = assessComparisonTruth([{ surface: 'index@768', findings }], undefined, [], { liveText });
  assert.equal(truth.rawOnlyNoReviewable, false);
  assert.equal(truth.hasReviewableEvidence, true);
  assert.equal(truth.reviewableCounts.style, 2, 'the card’s width and inline-size stay reviewable');
});

test('#1569 a card holding a declared live timestamp keeps its authored width section', (t) => {
  const out = reportFor(
    t,
    page({
      metadata: LIVE,
      elements: card({ width: 240, extra: age('open 102.1d') }),
      evidence: cardEvidence('240px'),
    }),
    page({
      metadata: LIVE,
      elements: card({ width: 260, extra: age('open 103.1d') }),
      evidence: cardEvidence('260px'),
    }),
  );
  assert.match(sectionOf(out.md, 'Card') ?? '', /`width` from `240px` to `260px`/, out.md);
});

// ── should fix 5: the digest does not depend on the order of ownBoxProps ──────

test('#1569 the review digest does not depend on the order of ownBoxProps', () => {
  const finding = (ownBoxProps) => ({
    kind: 'style',
    path: CARD,
    cls: 'card',
    pseudo: null,
    props: [
      { prop: 'height', before: '40px', after: '60px' },
      { prop: 'width', before: '240px', after: '260px' },
    ],
    ownBoxProps,
  });
  const digest = (own) =>
    reviewDiffDigest({ surfaces: [{ surface: 'index@768', findings: [finding(own)] }] }, 'STYLE_REVIEW_REQUIRED');
  assert.equal(digest(['width', 'height']), digest(['height', 'width']));
});

// ── finding 4: the reference generator never writes through a link ────────────

test('#1569 the reference generator replaces a link at its destination instead of writing through it', (t) => {
  const root = mkTmp();
  t.after(() => rmTmp(root));
  const out = path.join(root, 'out');
  const outside = path.join(root, 'outside.md');
  fs.mkdirSync(out);
  fs.writeFileSync(outside, 'not the generator’s\n');
  fs.symlinkSync(outside, path.join(out, 'report.md'));
  const generator = path.join(here, 'own-box-reference-fixture.mjs');
  const r = spawnSync(process.execPath, [generator, path.join(here, '..'), out], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.readFileSync(outside, 'utf8'), 'not the generator’s\n');
  assert.equal(fs.lstatSync(path.join(out, 'report.md')).isSymbolicLink(), false);
  assert.match(fs.readFileSync(path.join(out, 'report.md'), 'utf8'), /^## 🗺️ StyleProof report/);
  assert.deepEqual(fs.readdirSync(out).sort(), ['report.html', 'report.json', 'report.md']);
});
