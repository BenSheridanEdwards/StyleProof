import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { generateStructuralStyleMapReportForTesting as report } from '../dist/report.js';
import { reportCommentSummary } from '../dist/report-comment.js';
import { decodeSectionMeta } from '../dist/report/section-meta.js';
import { makeMap, pairFixture, solidPng, rmTmp, writeCapture } from './helpers.mjs';

/**
 * #1512: the same change on different elements on two pages is one section, named for every kind
 * of element, with every page's elements, crops and Where maps. Changes that differ in anything
 * else stay apart. Every test runs the report folded and unfolded (`foldPages: false`, main's
 * output) and checks report.json and the crop files are byte for byte the same.
 */

/** Home and pricing at 1280px; `elements(page, head)` gives each side's map. */
function pagePair(elements) {
  const side = (page, head) => makeMap({ elements: elements(page, head) });
  const fixture = pairFixture({ surface: 'home@1280', before: side('home', false), after: side('home', true) });
  writeCapture(fixture.beforeDir, 'pricing@1280', side('pricing', false), null);
  writeCapture(fixture.afterDir, 'pricing@1280', side('pricing', true), null);
  for (const page of ['home', 'pricing'])
    for (const dir of [fixture.beforeDir, fixture.afterDir])
      fs.writeFileSync(path.join(dir, `${page}@1280.png`), solidPng(400, 300));
  return fixture;
}

const BLUE = '#2563eb';
const PURPLE = '#7c3aed';

/** A primary button: padding 12px 20px → 14px 24px, blue → `to`, and `grow` px wider (half that taller). */
const primary = (text, [x, y], head, { to = PURPLE, grow = 8 } = {}) => ({
  tag: 'button',
  cls: 'btn',
  text,
  rect: head ? [x, y, 100 + grow, 40 + grow / 2] : [x, y, 100, 40],
  style: {
    'padding-top': head ? '14px' : '12px',
    'padding-bottom': head ? '14px' : '12px',
    'padding-left': head ? '24px' : '20px',
    'padding-right': head ? '24px' : '20px',
    'background-color': head ? to : BLUE,
  },
});

/** One Get started button on home and two Choose buttons on pricing; `choose` changes pricing's. */
const buttons =
  (choose = {}) =>
  (page, head) =>
    page === 'home'
      ? { 'body > main > button:nth-child(1)': primary('Get started', [20, 100], head) }
      : {
          'body > div:nth-child(1) > button:nth-child(3)': primary('Choose', [20, 180], head, choose),
          'body > div:nth-child(2) > button:nth-child(3)': primary('Choose', [220, 180], head, choose),
        };

/** A nav link recoloured the same way on each page: Docs on home, Blog on pricing (the control). */
const navLink = (page, head) => ({
  [`body > nav > a:nth-child(${page === 'home' ? 1 : 2})`]: {
    tag: 'a',
    cls: 'nav-link',
    text: page === 'home' ? 'Docs' : 'Blog',
    rect: [page === 'home' ? 20 : 120, 20, 60, 20],
    style: { color: head ? '#dc2626' : '#111827' },
  },
});

function filesIn(dir) {
  return fs.existsSync(dir)
    ? Object.fromEntries(fs.readdirSync(dir).map((name) => [name, fs.readFileSync(path.join(dir, name))]))
    : {};
}

function run(fixture, outDir, options) {
  const result = report({ ...fixture, outDir, layout: 'visual-first', ...options });
  const twin = path.join(outDir, 'report.unfolded.md');
  return {
    md: fs.readFileSync(result.reportMdPath, 'utf8'),
    html: fs.readFileSync(path.join(outDir, 'report.html'), 'utf8'),
    json: fs.readFileSync(result.reportJsonPath, 'utf8'),
    crops: filesIn(path.join(outDir, 'crops')),
    unfoldedMd: fs.existsSync(twin) ? fs.readFileSync(twin, 'utf8') : undefined,
  };
}

/** The folded and unfolded reports; report.json and the crops are always the same bytes. */
function both(fixture, options = {}) {
  const folded = run(fixture, path.join(fixture.root, 'folded'), options);
  const unfolded = run(fixture, path.join(fixture.root, 'unfolded'), { ...options, foldPages: false });
  assert.equal(folded.json, unfolded.json, 'report.json is what main writes');
  assert.deepEqual(Object.keys(folded.crops).sort(), Object.keys(unfolded.crops).sort());
  for (const [name, bytes] of Object.entries(folded.crops)) assert.ok(bytes.equals(unfolded.crops[name]), name);
  return { folded, unfolded };
}

const headings = (md) => md.match(/^### .+$/gm) ?? [];
/** The section titled `title`, from its heading to its end marker. */
const section = (md, title) => {
  const lines = md.split('\n');
  const start = lines.indexOf(`### ${title}`);
  if (start < 0) return undefined;
  const end = lines.indexOf('<!-- styleproof-section-end -->', start);
  return lines.slice(start, end + 1);
};
const metaOf = (lines) => decodeSectionMeta(lines[1]);
const BOTH_PAGES = '_On home @ 1280 and pricing @ 1280_';
const GET_STARTED = 'body > main > button:nth-child(1)';
const CHOOSE = ['body > div:nth-child(1) > button:nth-child(3)', 'body > div:nth-child(2) > button:nth-child(3)'];

test('the same change on a Get started button and two Choose buttons on two pages is one section', () => {
  const fixture = pagePair(buttons());
  try {
    const { folded, unfolded } = both(fixture);
    assert.deepEqual(headings(unfolded.md), ['### Get started button', '### Choose buttons'], unfolded.md);
    assert.deepEqual(headings(folded.md), ['### Get started and Choose buttons'], folded.md);
    const lines = section(folded.md, 'Get started and Choose buttons');
    assert.ok(
      lines.includes(
        'The Get started button and both Choose buttons change padding from `12px 20px` to `14px 24px` and ' +
          'background from blue to purple. Each is now 4px taller and 8px wider.',
      ),
      lines.join('\n'),
    );
    assert.ok(lines.includes(BOTH_PAGES), lines.join('\n'));
    // Every page's elements, Where maps and crop pairs stay in the section.
    const meta = metaOf(lines);
    assert.deepEqual(meta.paths, [GET_STARTED, ...CHOOSE]);
    assert.ok(lines.some((line) => /^<img src="crops\/home-1280-[^"]*-where\.png".*on home @ 1280<\/sub>$/.test(line)));
    assert.ok(
      lines.some((line) => /^<img src="crops\/pricing-1280-[^"]*-where\.png".*on pricing @ 1280<\/sub>$/.test(line)),
    );
    const pairs = lines.filter((line) => line.startsWith('| <img '));
    assert.equal(pairs.length, 2, lines.join('\n'));
    assert.match(pairs[0], /crops\/home-1280-\d+-before\.png/);
    assert.match(pairs[1], /crops\/pricing-1280-\d+-before\.png/);
    assert.deepEqual(
      meta.pairs.map((pair) => pair.before),
      pairs.map((row) => /src="([^"]+-before\.png)"/.exec(row)[1]),
    );
    // Each Where map in report.html is drawn on its own page's screenshot.
    assert.deepEqual(
      meta.where.map((map) => meta.pages[map.rest].after),
      ['crops/home-1280-page-head.png', 'crops/pricing-1280-page-head.png'],
    );
    // The headline counts the section once and its elements on every page.
    assert.match(unfolded.md, /^\*\*2 changes to review\*\* on `home` and `pricing` at 1280px wide: 3 elements\.$/m);
    assert.match(folded.md, /^\*\*1 change to review\*\* on `home` and `pricing` at 1280px wide: 3 elements\.$/m);
    // report.html and the PR comment are built from the same folded Markdown.
    assert.equal((folded.html.match(/<section class="change"/g) ?? []).length, 1);
    assert.match(folded.html, /<h2>Get started and Choose buttons<\/h2>/);
    assert.match(folded.html, /<p class="page">On home @ 1280 and pricing @ 1280<\/p>/);
    for (const p of [GET_STARTED, ...CHOOSE])
      assert.ok(folded.html.includes(`<li><code>${p.replaceAll('>', '&gt;')}</code></li>`), p);
    const comment = reportCommentSummary(folded.md);
    assert.deepEqual(headings(comment), ['### Get started and Choose buttons'], comment);
    assert.ok(comment.includes(BOTH_PAGES), comment);
    // The unfolded twin is main's report.md.
    assert.equal(folded.unfoldedMd, unfolded.md);
  } finally {
    rmTmp(fixture.root);
  }
});

/**
 * Each fixture also recolours a different nav link on each page the same way, the control: it
 * folds, so the report did fold what it could, and the case under test stayed apart by the rule.
 */
function assertButtonsApart(fixture) {
  const { folded, unfolded } = both(fixture);
  assert.deepEqual(headings(unfolded.md), [
    '### Docs link',
    '### Get started button',
    '### Blog link',
    '### Choose buttons',
  ]);
  assert.deepEqual(headings(folded.md), ['### Docs and Blog links', '### Get started button', '### Choose buttons']);
  assert.ok(section(folded.md, 'Docs and Blog links').includes(BOTH_PAGES), folded.md);
  // The buttons' sections are main's, but an "Also in view" entry names the folded links' new title.
  const renamed = (line) =>
    line.startsWith('Also in view: ') ? line.replace(/\((?:Docs|Blog) link\)$/, '(Docs and Blog links)') : line;
  for (const title of ['Get started button', 'Choose buttons'])
    assert.deepEqual(section(folded.md, title), section(unfolded.md, title).map(renamed), title);
  assert.ok(folded.md.includes('Also in view: `a.nav-link` (Docs and Blog links)'), folded.md);
  assert.match(folded.md, /^\*\*3 changes to review\*\*/m);
  return { folded, unfolded };
}

test('the same change on different elements with a different value on one page stays apart', () => {
  // Pricing's Choose buttons turn a darker purple than home's Get started button.
  const choose = buttons({ to: '#6d28d9' });
  const fixture = pagePair((page, head) => ({ ...navLink(page, head), ...choose(page, head) }));
  try {
    assertButtonsApart(fixture);
  } finally {
    rmTmp(fixture.root);
  }
});

test('different kinds of button whose sentences differ beyond their names stay apart', () => {
  // The same CSS change, but pricing's Choose buttons keep their size: "Each is now …" only on home.
  const choose = buttons({ grow: 0 });
  const fixture = pagePair((page, head) => ({ ...navLink(page, head), ...choose(page, head) }));
  try {
    const { folded } = assertButtonsApart(fixture);
    assert.match(folded.md, /^The Get started button changes .*\. It is now 4px taller and 8px wider\.$/m);
    assert.match(
      folded.md,
      /^Both Choose buttons change padding from `12px 20px` to `14px 24px` and background from blue to purple\.$/m,
    );
  } finally {
    rmTmp(fixture.root);
  }
});
