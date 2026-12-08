import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { generateStructuralStyleMapReportForTesting as report } from '../dist/report.js';
import { reportCommentSummary } from '../dist/report-comment.js';
import { decodeSectionMeta } from '../dist/report/section-meta.js';
import { makeMap, solidPng, rmTmp, tmpDirs, writeCapture } from './helpers.mjs';
import { imageGroups } from './fold-main-layout.mjs';

/**
 * #1544: in a section that stands for more than one page, every image group says which page and
 * width it shows, and each page's Where map sits with that page's crop pairs: the "On" line, then
 * per page a "Shown on" line, its Where maps and its pairs. report.md, report.html and the PR comment
 * give the same order and labels. A section from one page is as main writes it. Every test runs the
 * report folded and unfolded (`foldPages: false`, main's output) and checks report.json and the crop
 * files are byte for byte the same.
 */

const BLUE = '#2563eb';
const PURPLE = '#7c3aed';

/** A primary button: padding 12px 20px → 14px 24px, blue → purple, 8px wider and 4px taller. */
const primary = (text, [x, y], head) => ({
  tag: 'button',
  cls: 'btn',
  text,
  rect: head ? [x, y, 108, 44] : [x, y, 100, 40],
  style: {
    'padding-top': head ? '14px' : '12px',
    'padding-bottom': head ? '14px' : '12px',
    'padding-left': head ? '24px' : '20px',
    'padding-right': head ? '24px' : '20px',
    'background-color': head ? PURPLE : BLUE,
  },
});

/** A link recoloured from blue to purple. */
const link = (cls, text, [x, y], head) => ({
  tag: 'a',
  cls,
  text,
  rect: [x, y, 50, 20],
  style: { color: head ? PURPLE : BLUE },
});

const GET_STARTED = { 'body > main > button:nth-child(1)': (head) => primary('Get started', [20, 100], head) };
const CHOOSE = {
  'body > div:nth-child(1) > button:nth-child(3)': (head) => primary('Choose', [20, 180], head),
  'body > div:nth-child(2) > button:nth-child(3)': (head) => primary('Choose', [220, 180], head),
};
const ACME = { 'body > header > a:nth-child(1)': (head) => link('brand', 'Acme', [10, 10], head) };
/** A heading on home only: a section from one page. */
const HOME_TITLE = {
  'body > h1': (head) => ({ tag: 'h1', rect: [20, 240, 300, 40], style: { 'font-size': head ? '20px' : '16px' } }),
};

/**
 * Each page's capture at 1280px, with a screenshot unless `screenshots` is false; `elements[page]`
 * maps each path to its element on a side.
 */
function pages(elements, { width = 400, height = 300, screenshots = true } = {}) {
  const dirs = tmpDirs();
  for (const [page, paths] of Object.entries(elements))
    for (const [dir, head] of [
      [dirs.beforeDir, false],
      [dirs.afterDir, true],
    ]) {
      const map = makeMap({ elements: Object.fromEntries(Object.entries(paths).map(([p, at]) => [p, at(head)])) });
      writeCapture(dir, `${page}@1280`, map, screenshots ? solidPng(width, height) : null);
    }
  return dirs;
}

function filesIn(dir) {
  return fs.existsSync(dir)
    ? Object.fromEntries(fs.readdirSync(dir).map((name) => [name, fs.readFileSync(path.join(dir, name))]))
    : {};
}

function run(fixture, outDir, options) {
  const result = report({ ...fixture, outDir, layout: 'visual-first', ...options });
  const read = (name) =>
    fs.statSync(path.join(outDir, name), { throwIfNoEntry: false })?.isFile()
      ? fs.readFileSync(path.join(outDir, name), 'utf8')
      : undefined;
  return {
    md: fs.readFileSync(result.reportMdPath, 'utf8'),
    html: fs.readFileSync(path.join(outDir, 'report.html'), 'utf8'),
    json: fs.readFileSync(result.reportJsonPath, 'utf8'),
    crops: filesIn(path.join(outDir, 'crops')),
    unfoldedMd: read('report.unfolded.md'),
    identicalMd: read('report.identical-folded.md'),
  };
}

/** The folded and unfolded reports; report.json and the crops are always main's bytes. */
function both(fixture, options = {}) {
  const folded = run(fixture, path.join(fixture.root, 'folded'), options);
  const unfolded = run(fixture, path.join(fixture.root, 'unfolded'), { ...options, foldPages: false });
  assert.equal(folded.json, unfolded.json, 'report.json is what main writes');
  assert.deepEqual(Object.keys(folded.crops).sort(), Object.keys(unfolded.crops).sort());
  for (const [name, bytes] of Object.entries(folded.crops)) assert.ok(bytes.equals(unfolded.crops[name]), name);
  // The unfolded twin, when written, is main's report.md.
  if (folded.unfoldedMd !== undefined) assert.equal(folded.unfoldedMd, unfolded.md);
  return { folded, unfolded };
}

const headings = (md) => md.match(/^##+ .+$/gm) ?? [];
/** The section titled `title`, from its heading to its end marker. */
const section = (md, title) => {
  const lines = md.split('\n');
  const start = lines.indexOf(`### ${title}`);
  if (start < 0) return undefined;
  return lines.slice(start, lines.indexOf('<!-- styleproof-section-end -->', start) + 1);
};
/** A page label's crop file stem: `home @ 1280` → `home-1280-`. */
const stem = (label) => `${label.split(' @ ').join('-')}-`;

/**
 * The section's image groups in report.md, each its page label and the alt texts of its Where maps
 * and crop pairs. The "On" line comes first, no crop sits above the first label, and every crop of a
 * group is from the page its label names.
 */
function mdGroups(lines) {
  const groups = imageGroups(lines);
  const first = lines.findIndex((line) => line.startsWith('_Shown on '));
  if (first >= 0) {
    const on = lines.findIndex((line) => line.startsWith('_On '));
    assert.ok(on >= 0 && on < first, lines.join('\n'));
    assert.deepEqual(
      lines.slice(0, first).filter((line) => line.includes('src="crops/')),
      [],
      'no crop above the first label',
    );
  }
  for (const group of groups)
    for (const image of group.images) assert.ok(image.startsWith(stem(group.page)), `${image} under ${group.page}`);
  const starts = lines.flatMap((line, at) => (line.startsWith('_Shown on ') ? [at] : []));
  return groups.map((group, i) => ({
    page: group.page,
    ...altsOf(lines.slice(starts[i], starts[i + 1] ?? lines.indexOf('<details>', starts[i]))),
  }));
}
/** The alt texts of a group's Where maps (an image's alt, or an SVG map's label) and of its Before crops. */
const altsOf = (lines) => {
  const alts = (pattern) => lines.flatMap((line) => [...line.matchAll(pattern)].map((m) => m[1]));
  return { where: alts(/(?:alt|aria-label)="(Where on [^"]*)"/g), pairs: alts(/alt="(Before: [^"]*)"/g) };
};

/** The same in report.html: each "Shown on" heading and the alt texts of its Where maps and pairs. */
function htmlGroups(html, id) {
  const start = html.indexOf(`<section class="change" id="${id}">`);
  const card = html.slice(start, html.indexOf('</section>', start));
  return card
    .slice(0, card.indexOf('<details class="more'))
    .split('<h3 class="page">Shown on ')
    .slice(1)
    .map((part) => ({
      page: part.slice(0, part.indexOf('</h3>')),
      ...altsOf([part]),
    }));
}

/** The labels and Where captions of a section, in order, as the text-only PR comment shows them. */
const captionsOf = (lines) =>
  lines.flatMap((line) => {
    if (line.startsWith('_Shown on ')) return [line];
    const at = line.indexOf('<sub>Where: ');
    return at >= 0 ? [line.slice(at)] : [];
  });

/**
 * Every section folded across pages (its "On" line names several pages), with its groups in
 * report.md, report.html and the PR comment, which must all be the same.
 */
function foldedGroups(folded) {
  const comment = reportCommentSummary(folded.md).split('\n');
  return sectionTitles(folded.md).flatMap((title) => {
    const lines = section(folded.md, title);
    if (!lines.some((line) => /^_On .+ and .+_$/.test(line))) return [];
    const groups = mdGroups(lines);
    assert.deepEqual(htmlGroups(folded.html, decodeSectionMeta(lines[1]).id), groups, `report.html: ${title}`);
    // The comment drops the section markers: its section runs to the next heading.
    const from = comment.indexOf(`### ${title}`);
    const next = comment.findIndex((line, i) => i > from && line.startsWith('#'));
    const inComment = comment.slice(from, next < 0 ? comment.length : next);
    assert.deepEqual(captionsOf(inComment), captionsOf(lines), `the PR comment: ${title}`);
    return [{ title, groups }];
  });
}
const sectionTitles = (md) => (md.match(/^### .+$/gm) ?? []).map((h) => h.slice(4));

/** A Where map's alt text. */
const where = (page, things) => [`Where on ${page} @ 1280: ${things} highlighted`];
const GET_STARTED_GROUP = (page) => ({
  page: `${page} @ 1280`,
  where: where(page, 'Get started button'),
  pairs: ['Before: the get started button'],
});
const CHOOSE_GROUP = (maps = true) => ({
  page: 'pricing @ 1280',
  where: maps ? where('pricing', 'Choose buttons') : [],
  pairs: ['Before: the first choose button'],
});

/** The fixtures every folded-section check runs on. */
const FIXTURES = {
  identical: () => pages({ home: { ...GET_STARTED, ...HOME_TITLE }, pricing: GET_STARTED }),
  different: () => pages({ home: GET_STARTED, pricing: CHOOSE }),
  chrome: () =>
    pages(
      { about: { ...ACME, ...GET_STARTED }, home: { ...ACME, ...GET_STARTED }, pricing: { ...ACME, ...CHOOSE } },
      {
        height: 400,
      },
    ),
};

function withFixture(name, check) {
  const fixture = FIXTURES[name]();
  try {
    return check(fixture);
  } finally {
    rmTmp(fixture.root);
  }
}

test('a fold of identical sections labels the one page its Where map and crop pair show', () => {
  // The Get started button changes the same way on home and pricing: one section (#1519).
  withFixture('identical', (fixture) => {
    const { folded, unfolded } = both(fixture);
    assert.deepEqual(sectionTitles(unfolded.md), ['Get started button', 'Heading', 'Get started button']);
    assert.deepEqual(foldedGroups(folded), [{ title: 'Get started button', groups: [GET_STARTED_GROUP('home')] }]);
    // The "On" line names both pages; the label below it says the images are home's.
    const lines = section(folded.md, 'Get started button');
    const on = lines.indexOf('_On home @ 1280 and pricing @ 1280_');
    assert.deepEqual(lines.slice(on, on + 5), [
      '_On home @ 1280 and pricing @ 1280_',
      '',
      '_Shown on home @ 1280_',
      '',
      lines.find((line) => line.startsWith('<img src="crops/home-1280-1-1-where.png"')),
    ]);
  });
});

test("a fold of different elements puts each page's Where map with its own pair, under its label", () => {
  // The same change on a Get started button (home) and two Choose buttons (pricing): one section (#1537).
  withFixture('different', (fixture) => {
    const { folded, unfolded } = both(fixture);
    assert.deepEqual(sectionTitles(unfolded.md), ['Get started button', 'Choose buttons']);
    assert.deepEqual(foldedGroups(folded), [
      { title: 'Get started and Choose buttons', groups: [GET_STARTED_GROUP('home'), CHOOSE_GROUP()] },
    ]);
  });
});

test('a folded section in the chrome block and one in the change list both label every group', () => {
  // About and home share a template (the chrome group); pricing has the same header and its own
  // buttons. The Acme link folds inside the chrome block, the buttons outside it (#1543).
  withFixture('chrome', (fixture) => {
    const { folded, unfolded } = both(fixture);
    const banner = (span) => `## 🧱 Global chrome change — across ${span} captured surface base(s)`;
    assert.ok(headings(unfolded.md).includes(banner('2 of 3')), unfolded.md);
    assert.deepEqual(headings(folded.md).slice(-4), [
      '## Changes',
      banner('all 3'),
      '### Acme link',
      '### Get started and Choose buttons',
    ]);
    assert.deepEqual(foldedGroups(folded), [
      {
        title: 'Acme link',
        groups: [{ page: 'about @ 1280', where: where('about', 'Acme link'), pairs: ['Before: the acme link'] }],
      },
      { title: 'Get started and Choose buttons', groups: [GET_STARTED_GROUP('about'), CHOOSE_GROUP()] },
    ]);
  });
});

test('a section from one page is byte for byte as main writes it, beside a fold and with none', () => {
  withFixture('identical', (fixture) => {
    const { folded, unfolded } = both(fixture);
    assert.deepEqual(section(folded.md, 'Heading'), section(unfolded.md, 'Heading'));
    assert.ok(!section(folded.md, 'Heading').some((line) => line.startsWith('_Shown on ')));
  });
  // Nothing folds: pricing's Get started button changes another way. Every output is main's.
  const fixture = pages({
    home: { ...GET_STARTED, ...HOME_TITLE },
    pricing: {
      'body > main > button:nth-child(1)': (head) => ({
        ...primary('Get started', [20, 100], head),
        style: { color: head ? PURPLE : BLUE },
      }),
    },
  });
  try {
    const { folded, unfolded } = both(fixture);
    assert.equal(sectionTitles(folded.md).length, 3, folded.md);
    assert.equal(folded.md, unfolded.md);
    assert.equal(folded.html, unfolded.html);
    assert.equal(folded.unfoldedMd, undefined);
  } finally {
    rmTmp(fixture.root);
  }
});

test('with a page whose Where map or crops are missing, each label heads only the images that are there', () => {
  withFixture('different', (fixture) => {
    // A crop file limit that leaves pricing's Where map out: its pair keeps its own label, not home's map.
    const { folded } = both(fixture, { maxCropFiles: 5 });
    assert.deepEqual(foldedGroups(folded), [
      { title: 'Get started and Choose buttons', groups: [GET_STARTED_GROUP('home'), CHOOSE_GROUP(false)] },
    ]);
    // No crop at all on either page: nothing is shown, so no label stands over nothing.
    const none = both(fixture, { maxCropFiles: 1 });
    assert.deepEqual(foldedGroups(none.folded), [{ title: 'Get started and Choose buttons', groups: [] }]);
    assert.ok(
      section(none.folded.md, 'Get started and Choose buttons').includes('_On home @ 1280 and pricing @ 1280_'),
    );
  });
  // No screenshot on either page: the identical fold shows no crop, so no label stands over its note.
  const fixture = pages({ home: { ...GET_STARTED, ...HOME_TITLE }, pricing: GET_STARTED }, { screenshots: false });
  try {
    const { folded } = both(fixture);
    assert.deepEqual(foldedGroups(folded), [{ title: 'Get started button', groups: [] }]);
    const lines = section(folded.md, 'Get started button');
    const on = lines.indexOf('_On home @ 1280 and pricing @ 1280_');
    assert.match(lines[on + 2], /^_No screenshots in these capture sets/);
  } finally {
    rmTmp(fixture.root);
  }
});

test('report.md, report.html and the PR comment give every folded section the same groups in the same order', () => {
  for (const name of Object.keys(FIXTURES))
    withFixture(name, (fixture) => {
      const { folded } = both(fixture);
      const sections = foldedGroups(folded);
      assert.ok(sections.length > 0, name);
      // Every folded section that shows a crop labels it; one group per page whose crops it shows.
      for (const { title, groups } of sections) {
        const crops = section(folded.md, title).filter((line) => line.includes('src="crops/')).length;
        assert.ok(groups.length > 0 && crops > 0, `${name}: ${title}`);
        assert.equal(new Set(groups.map((g) => g.page)).size, groups.length, `${name}: ${title}`);
      }
    });
});

test('the PR comment under its budget: when it cuts the folded comment, it is the unfolded one, as today', () => {
  withFixture('different', (fixture) => {
    const { folded } = both(fixture);
    assert.equal(folded.identicalMd, undefined, 'one fold of different elements: no identical twin');
    const options = { unfolded: folded.unfoldedMd };
    const full = reportCommentSummary(folded.md, options);
    // A budget that fits the folded comment keeps it whole.
    assert.equal(reportCommentSummary(folded.md, { ...options, maxChars: full.length }), full);
    assert.notEqual(full, reportCommentSummary(folded.unfoldedMd), 'the comment folds');
    // One character less cuts it: the comment is the unfolded report's at the same budget, main's comment.
    for (const maxChars of [full.length - 1, Math.floor(full.length / 2), 400])
      assert.equal(
        reportCommentSummary(folded.md, { ...options, maxChars }),
        reportCommentSummary(folded.unfoldedMd, { maxChars }),
        String(maxChars),
      );
  });
});
