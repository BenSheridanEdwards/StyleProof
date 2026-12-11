import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { generateStructuralStyleMapReportForTesting as report } from '../dist/report.js';
import { reportCommentSummary } from '../dist/report-comment.js';
import { decodeSectionMeta } from '../dist/report/section-meta.js';
import { makeMap, solidPng, rmTmp, tmpDirs, writeCapture } from './helpers.mjs';
import { folderManifest } from './fold-elements-reference-fixture.mjs';
import { mainLayoutManifest } from './fold-main-layout.mjs';
import {
  CHOOSE_BUTTON,
  FOLD_CHROME_CAPTURES,
  SHARED_BUTTON,
  link as pageLink,
  primary as pageButton,
  writePages,
} from './fold-chrome-reference-fixture.mjs';

/**
 * #1543: home and about share a template and change identically, so they form the shared-chrome
 * group; pricing has the same header and its own buttons. The same change folds into one section
 * across the chrome tier and pricing's own sections: an identical copy into the chrome section (its
 * elements are chrome on every page), the same change on different elements outside the chrome tier
 * (pricing's buttons are not chrome). Every test runs the report folded and unfolded
 * (`foldPages: false`, main's output) and checks report.json and the crop files are the same bytes.
 */

const BLUE = '#2563eb';
const PURPLE = '#7c3aed';
const RED = '#dc2626';
const BLUE_2 = '#16a34a';
const PAGES = ['about', 'home', 'pricing'];
const ALL_PAGES = '_On about @ 1280, home @ 1280 and pricing @ 1280_';

/** A primary button: padding 12px 20px → `pad`, blue → purple, 8px wider and 4px taller. */
const primary = (text, [x, y], head, { pad = ['14px', '24px'] } = {}) => ({
  tag: 'button',
  cls: 'btn',
  text,
  rect: head ? [x, y, 108, 44] : [x, y, 100, 40],
  style: {
    'padding-top': head ? pad[0] : '12px',
    'padding-bottom': head ? pad[0] : '12px',
    'padding-left': head ? pad[1] : '20px',
    'padding-right': head ? pad[1] : '20px',
    'background-color': head ? PURPLE : BLUE,
  },
});

/** A link recoloured from blue to `to`. */
const link = (cls, text, [x, y], head, to = PURPLE) => ({
  tag: 'a',
  cls,
  text,
  rect: [x, y, 50, 20],
  style: { color: head ? to : BLUE },
});

/** The shared header: the Acme link and three nav links; `nav` is the nav links' new colour on `page`. */
const header = (page, head, nav) => ({
  'body > header > a:nth-child(1)': link('brand', 'Acme', [10, 10], head),
  ...Object.fromEntries(
    ['Home', 'Pricing', 'About'].map((text, i) => [
      `body > header > nav > a:nth-child(${i + 1})`,
      link('nav-link', text, [200 + i * 60, 10], head, nav(page)),
    ]),
  ),
});

const GET_STARTED = 'body > main > button:nth-child(1)';
const CHOOSE = [
  'body > main > div:nth-child(1) > button:nth-child(3)',
  'body > main > div:nth-child(2) > button:nth-child(3)',
];

/**
 * Home and about: the header and a Get started button. Pricing: the header, two Choose buttons
 * changed by `choose`, and (`badge`) a Sale badge above them that changes on pricing only.
 */
function threePages({ header: withHeader = true, choose = {}, nav = () => PURPLE, badge = false } = {}) {
  const dirs = tmpDirs();
  const elements = (page, head) => ({
    ...(withHeader ? header(page, head, nav) : {}),
    ...(page === 'pricing'
      ? {
          ...(badge
            ? { 'body > main > p:nth-child(1)': { ...link('badge', 'Sale', [20, 300], head, RED), tag: 'p' } }
            : {}),
          [CHOOSE[0]]: primary('Choose', [20, 600], head, choose),
          [CHOOSE[1]]: primary('Choose', [220, 600], head, choose),
        }
      : { [GET_STARTED]: primary('Get started', [20, 500], head) }),
  });
  for (const page of PAGES)
    for (const [dir, head] of [
      [dirs.beforeDir, false],
      [dirs.afterDir, true],
    ])
      writeCapture(dir, `${page}@1280`, makeMap({ elements: elements(page, head) }), solidPng(400, 800));
  return dirs;
}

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
function both(fixture) {
  const folded = run(fixture, path.join(fixture.root, 'folded'), {});
  const unfolded = run(fixture, path.join(fixture.root, 'unfolded'), { foldPages: false });
  assert.equal(folded.json, unfolded.json, 'report.json is what main writes');
  assert.deepEqual(Object.keys(folded.crops).sort(), Object.keys(unfolded.crops).sort());
  for (const [name, bytes] of Object.entries(folded.crops)) assert.ok(bytes.equals(unfolded.crops[name]), name);
  return { folded, unfolded };
}

const headings = (md) => md.match(/^##+ .+$/gm) ?? [];
/** The section titled `title`, from its heading to its end marker. */
const section = (md, title) => {
  const lines = md.split('\n');
  const start = lines.indexOf(`### ${title}`);
  if (start < 0) return undefined;
  const end = lines.indexOf('<!-- styleproof-section-end -->', start);
  return lines.slice(start, end + 1);
};
/**
 * A section's lines without its metadata (its id and crop names), and its "On" line and the "Shown on"
 * line of its images (#1544), each with the blank line before it.
 */
const pageLine = (line) => line?.startsWith('_On ') || line?.startsWith('_Shown on ');
const withoutMetaOrOn = (lines) =>
  lines.filter(
    (line, i) =>
      !line.startsWith('<!-- styleproof-section ') && !pageLine(line) && !(line === '' && pageLine(lines[i + 1])),
  );
const chromeBanner = (span) => `## The same change on ${span} captured pages`;

test('the same change on a shared template and on another page is one section per change', () => {
  const fixture = threePages();
  try {
    const { folded, unfolded } = both(fixture);
    // Main: home and about are the chrome group, and pricing repeats the header and keeps its buttons apart.
    assert.deepEqual(headings(unfolded.md).slice(1), [
      '## Changes',
      chromeBanner('2 of 3'),
      '### Acme link',
      '### Nav links',
      '### Get started button',
      '### Acme link',
      '### Nav links',
      '### Choose buttons',
    ]);
    assert.deepEqual(headings(folded.md).slice(1), [
      '## Changes',
      chromeBanner('all 3'),
      '### Acme link',
      '### Nav links',
      '### Get started and Choose buttons',
    ]);
    // The header's sections stay in the chrome tier and name every page.
    for (const title of ['Acme link', 'Nav links']) {
      const lines = section(folded.md, title);
      assert.ok(lines.includes(ALL_PAGES), lines.join('\n'));
      assert.deepEqual(withoutMetaOrOn(lines), withoutMetaOrOn(section(unfolded.md, title)), title);
    }
    // The buttons fold as #1537 folds them, naming every page and both kinds of button.
    const buttons = section(folded.md, 'Get started and Choose buttons');
    assert.ok(
      buttons.includes(
        'The Get started button and both Choose buttons change padding from `12px 20px` to `14px 24px` and ' +
          'background from blue to purple. Each is now 4px taller and 8px wider.',
      ),
      buttons.join('\n'),
    );
    assert.ok(buttons.includes(ALL_PAGES), buttons.join('\n'));
    assert.deepEqual(decodeSectionMeta(buttons[1]).paths, [GET_STARTED, ...CHOOSE]);
    assert.equal(buttons.filter((line) => line.startsWith('| <img ')).length, 2, buttons.join('\n'));
    // Each folded change counts once; the header's elements count once.
    assert.match(
      unfolded.md,
      /^\*\*6 changes to review\*\* on `about`, `home` and `pricing` at 1280px wide: 11 elements\.$/m,
    );
    assert.match(
      folded.md,
      /^\*\*3 changes to review\*\* on `about`, `home` and `pricing` at 1280px wide: 7 elements\.$/m,
    );
    // report.html and the PR comment are built from the same folded Markdown.
    assert.equal((folded.html.match(/<section class="change"/g) ?? []).length, 3);
    assert.match(folded.html, /<h2>The same change on all 3 captured pages<\/h2>/);
    assert.equal(
      (folded.html.match(/<p class="page">On about @ 1280, home @ 1280 and pricing @ 1280<\/p>/g) ?? []).length,
      3,
    );
    const comment = reportCommentSummary(folded.md);
    assert.deepEqual(
      comment.match(/^### .+$/gm) ?? [],
      ['### Acme link', '### Nav links', '### Get started and Choose buttons'],
      comment,
    );
    // The unfolded twin is main's report.md.
    assert.equal(folded.unfoldedMd, unfolded.md);
  } finally {
    rmTmp(fixture.root);
  }
});

test('a different button change on the other page keeps the buttons apart and the chrome sections as main shows them', () => {
  const fixture = threePages({ choose: { pad: ['16px', '28px'] } });
  try {
    const { folded, unfolded } = both(fixture);
    assert.deepEqual(headings(folded.md).slice(1), [
      '## Changes',
      chromeBanner('all 3'),
      '### Acme link',
      '### Nav links',
      '### Get started button',
      '### Choose buttons',
    ]);
    // The Get started button stays in the chrome tier exactly as main shows it; Choose stays on pricing.
    for (const title of ['Get started button', 'Choose buttons'])
      assert.deepEqual(section(folded.md, title), section(unfolded.md, title), title);
    // The header still folds, since it is the same change on every page.
    for (const title of ['Acme link', 'Nav links']) assert.ok(section(folded.md, title).includes(ALL_PAGES), title);
    assert.match(folded.md, /^\*\*4 changes to review\*\*/m);
    assert.equal(folded.unfoldedMd, unfolded.md);
  } finally {
    rmTmp(fixture.root);
  }
});

test('a chrome section takes in only an identical copy, never a content section that matches by its change', () => {
  // Pricing's nav links turn red, not purple: the same elements, a different change.
  const fixture = threePages({ nav: (page) => (page === 'pricing' ? RED : PURPLE), badge: true });
  try {
    const { folded, unfolded } = both(fixture);
    assert.deepEqual(headings(unfolded.md).slice(1), [
      '## Changes',
      chromeBanner('2 of 3'),
      '### Acme link',
      '### Nav links',
      '### Get started button',
      '### Acme link',
      '### Nav links',
      '### Badge',
      '### Choose buttons',
    ]);
    // The Acme link folds into the chrome tier; the buttons fold after pricing's badge, in
    // pricing's own sections, not the chrome tier; the differently changed nav links stay apart.
    assert.deepEqual(headings(folded.md).slice(1), [
      '## Changes',
      chromeBanner('all 3'),
      '### Acme link',
      '### Nav links',
      '### Nav links',
      '### Badge',
      '### Get started and Choose buttons',
    ]);
    assert.ok(section(folded.md, 'Acme link').includes(ALL_PAGES), folded.md);
    assert.ok(section(folded.md, 'Get started and Choose buttons').includes(ALL_PAGES), folded.md);
    assert.ok(!folded.md.split('\n').some((line) => line.startsWith('_On ') && line.includes('Nav')), folded.md);
    const nav = (md) => md.split('\n').filter((line) => line.startsWith('### Nav links') || line.includes('nav links'));
    assert.deepEqual(nav(folded.md), nav(unfolded.md));
    assert.equal(folded.unfoldedMd, unfolded.md);
  } finally {
    rmTmp(fixture.root);
  }
});

test('when every chrome section folds out of the chrome tier, the chrome banner goes', () => {
  const fixture = threePages({ header: false });
  try {
    const { folded, unfolded } = both(fixture);
    assert.deepEqual(headings(unfolded.md).slice(1), [
      '## Changes',
      chromeBanner('2 of 3'),
      '### Get started button',
      '### Choose buttons',
    ]);
    assert.deepEqual(headings(folded.md).slice(1), ['## Changes', '### Get started and Choose buttons']);
    assert.ok(!/The same changes? on/.test(folded.md), folded.md);
    assert.ok(!/The same changes? on/.test(folded.html), folded.html);
    assert.ok(section(folded.md, 'Get started and Choose buttons').includes(ALL_PAGES), folded.md);
    assert.match(folded.md, /^\*\*1 change to review\*\*/m);
    assert.equal(folded.unfoldedMd, unfolded.md);
  } finally {
    rmTmp(fixture.root);
  }
});

test('two chrome groups with the same change on different elements fold inside the chrome tier', () => {
  // Home and about share a Get started button, docs and blog a Sign up button; both are chrome.
  const dirs = tmpDirs();
  const buttonOf = (page, head) =>
    ['home', 'about'].includes(page)
      ? { [GET_STARTED]: primary('Get started', [20, 500], head) }
      : { 'body > aside > button:nth-child(1)': primary('Sign up', [220, 500], head) };
  for (const page of ['about', 'blog', 'docs', 'home'])
    for (const [dir, head] of [
      [dirs.beforeDir, false],
      [dirs.afterDir, true],
    ])
      writeCapture(dir, `${page}@1280`, makeMap({ elements: buttonOf(page, head) }), solidPng(400, 800));
  try {
    const { folded, unfolded } = both(dirs);
    assert.deepEqual(headings(unfolded.md).slice(1), [
      '## Changes',
      // Each button's change is on 2 of the 4 pages, so the banner names no count for the two.
      '## The same changes on more than one captured page',
      '### Get started button',
      '### Sign up button',
    ]);
    assert.deepEqual(headings(folded.md).slice(1), [
      '## Changes',
      '## The same change on all 4 captured pages',
      '### Get started and Sign up buttons',
    ]);
    assert.ok(
      folded.md.includes('\n_This change is the same on all 4 captured pages, so it is shown once here'),
      folded.md,
    );
    assert.ok(
      section(folded.md, 'Get started and Sign up buttons').includes(
        '_On about @ 1280, home @ 1280, blog @ 1280 and docs @ 1280_',
      ),
      folded.md,
    );
    assert.equal(folded.unfoldedMd, unfolded.md);
  } finally {
    rmTmp(dirs.root);
  }
});

/** Main's output folder for a reference capture (`test/fixtures/fold-chrome-main-reference`, from main 9ad52b3ff). */
const mainFiles = (name) =>
  JSON.parse(
    fs.readFileSync(new URL(`./fixtures/fold-chrome-main-reference/${name}/files.json`, import.meta.url), 'utf8'),
  );

/** This build's report for a reference capture: its output folder (name → sha256) and report.md. */
function reference(name) {
  const dirs = tmpDirs();
  try {
    const result = report({ ...FOLD_CHROME_CAPTURES[name](dirs.root), outDir: dirs.outDir, layout: 'visual-first' });
    return {
      files: folderManifest(dirs.outDir),
      // Folded sections laid out as main laid them out before #1544 (page labels).
      asMain: mainLayoutManifest(dirs.outDir),
      md: fs.readFileSync(result.reportMdPath, 'utf8'),
      html: fs.readFileSync(path.join(dirs.outDir, 'report.html'), 'utf8'),
    };
  } finally {
    rmTmp(dirs.root);
  }
}

test("a chrome section never stops a fold made without the chrome tier: every output is main's", () => {
  // Get started (home and about, chrome) repeats Subscribe's path (news), so it cannot join
  // Subscribe and Choose (pricing); they still fold, as on main, and Get started stays in the chrome tier.
  const { asMain, md, html } = reference('four-pages');
  assert.deepEqual(headings(md).slice(1), [
    '## Changes',
    chromeBanner('2 of 4'),
    '### Get started button',
    '### Feed link',
    '### Subscribe and Choose buttons',
  ]);
  assert.ok(md.includes('_On news @ 1280 and pricing @ 1280_'), md);
  assert.match(md, /^\*\*3 changes to review\*\* on 4 pages at 1280px wide: 4 elements\.$/m);
  // Every output is main's, apart from the folded section's page labels and the order they bring (#1544).
  assert.deepEqual(asMain, mainFiles('four-pages'));
  // The report.html written to disk shows the folded section's groups: each page's label, then its Where map.
  const card = html.slice(html.indexOf('<h2>Subscribe and Choose buttons</h2>'));
  const groups = card.slice(0, card.indexOf('</section>')).split('<h3 class="page">Shown on ').slice(1);
  assert.deepEqual(
    groups.map((group) => [group.slice(0, group.indexOf('</h3>')), /aria-label="Where on ([^:"]+):/.exec(group)?.[1]]),
    [
      ['news @ 1280', 'news @ 1280'],
      ['pricing @ 1280', 'pricing @ 1280'],
    ],
  );
  assert.equal((card.match(/<div class="pair">/g) ?? []).length, 2 + 2, 'two crop pairs and two whole-page pairs');
});

test("with a chrome group and nothing to fold, every output is main's byte for byte", () => {
  // Pricing's Acme link turns red, not purple, so it does not fold into the chrome tier's Acme link.
  const { files, md } = reference('chrome-no-fold');
  assert.deepEqual(headings(md).slice(1), [
    '## Changes',
    chromeBanner('2 of 3'),
    '### Acme link',
    '### Acme link',
    '### Choose button',
  ]);
  assert.ok(!('report.unfolded.md' in files) && !('report.identical-folded.md' in files), Object.keys(files).join());
  assert.deepEqual(files, mainFiles('chrome-no-fold'));
});

test('a fold made without the chrome tier joins a chrome section whole, its pages in render order', () => {
  // The four-page case with a shared header: news's and pricing's Acme links fold without the chrome
  // tier, and that fold joins the chrome tier's Acme link; Subscribe and Choose still fold as on main.
  const dirs = tmpDirs();
  writePages(dirs.root, ['about', 'home', 'news', 'pricing'], (page, head) => ({
    'body > header > a:nth-child(1)': pageLink('brand', 'Acme', [10, 10], head),
    ...(page === 'pricing'
      ? { [CHOOSE_BUTTON]: pageButton('Choose', [220, 500], head) }
      : { [SHARED_BUTTON]: pageButton(page === 'news' ? 'Subscribe' : 'Get started', [20, 500], head) }),
    // Home and about also recolour a footer link, so news is not in their chrome group.
    ...(page === 'home' || page === 'about'
      ? { 'body > footer > a:nth-child(1)': pageLink('docs', 'Docs', [20, 700], head, '#dc2626') }
      : {}),
  }));
  try {
    const { folded, unfolded } = both(dirs);
    assert.deepEqual(headings(unfolded.md).slice(1), [
      '## Changes',
      chromeBanner('2 of 4'),
      '### Acme link',
      '### Get started button',
      '### Docs link',
      '### Acme link',
      '### Subscribe button',
      '### Acme link',
      '### Choose button',
    ]);
    assert.deepEqual(headings(folded.md).slice(1), [
      '## Changes',
      chromeBanner('all 4'),
      '### Acme link',
      '### Get started button',
      '### Docs link',
      '### Subscribe and Choose buttons',
    ]);
    assert.ok(
      section(folded.md, 'Acme link').includes('_On about @ 1280, home @ 1280, news @ 1280 and pricing @ 1280_'),
      folded.md,
    );
    assert.ok(section(folded.md, 'Subscribe and Choose buttons').includes('_On news @ 1280 and pricing @ 1280_'));
    assert.match(folded.md, /^\*\*4 changes to review\*\*/m);
    assert.equal(folded.unfoldedMd, unfolded.md);
  } finally {
    rmTmp(dirs.root);
  }
});

test('a chrome section identical to a member of a different-elements fold joins it as that member', () => {
  // The four-page case with news's button also "Get started": the same path, change and crop as the
  // chrome tier's. Without the chrome tier, news's and pricing's buttons fold; the chrome section
  // folds into news's as its identical copy, so the group keeps its title and adds the chrome pages.
  const dirs = tmpDirs();
  writePages(dirs.root, ['about', 'home', 'news', 'pricing'], (page, head) => {
    if (page === 'pricing') return { [CHOOSE_BUTTON]: pageButton('Choose', [220, 500], head) };
    return {
      [SHARED_BUTTON]: pageButton('Get started', [20, 500], head),
      ...(page === 'news' ? { 'body > aside > a:nth-child(1)': pageLink('feed', 'Feed', [20, 100], head, RED) } : {}),
    };
  });
  try {
    const { folded, unfolded } = both(dirs);
    assert.deepEqual(headings(unfolded.md).slice(1), [
      '## Changes',
      chromeBanner('2 of 4'),
      '### Get started button',
      '### Feed link',
      '### Get started button',
      '### Choose button',
    ]);
    // The only chrome section left the chrome tier, so the banner goes.
    assert.deepEqual(headings(folded.md).slice(1), [
      '## Changes',
      '### Feed link',
      '### Get started and Choose buttons',
    ]);
    const lines = section(folded.md, 'Get started and Choose buttons');
    assert.ok(lines.includes('_On about @ 1280, home @ 1280, news @ 1280 and pricing @ 1280_'), lines.join('\n'));
    assert.deepEqual(decodeSectionMeta(lines[1]).paths, [SHARED_BUTTON, CHOOSE_BUTTON]);
    // The button change counts once, and the shared button's element once.
    assert.match(unfolded.md, /^\*\*4 changes to review\*\* on 4 pages at 1280px wide: 4 elements\.$/m);
    assert.match(folded.md, /^\*\*2 changes to review\*\* on 4 pages at 1280px wide: 3 elements\.$/m);
    assert.equal(folded.unfoldedMd, unfolded.md);
  } finally {
    rmTmp(dirs.root);
  }
});

test('sections keep joining until nothing changes: two chrome groups and a group member fold as one', () => {
  // Home/about and blog/docs share the Get started button but are separate chrome groups (their footer
  // links change differently). Both chrome button sections and news's identical one, which folds
  // with pricing's Choose button without the chrome tier, are one section, whatever joins first.
  const dirs = tmpDirs();
  writePages(dirs.root, ['about', 'blog', 'docs', 'home', 'news', 'pricing'], (page, head) => {
    if (page === 'pricing') return { [CHOOSE_BUTTON]: pageButton('Choose', [220, 500], head) };
    const footer = { about: 'Help', home: 'Help', blog: 'Docs', docs: 'Docs' }[page];
    return {
      [SHARED_BUTTON]: pageButton('Get started', [20, 500], head),
      ...(footer
        ? {
            'body > footer > a:nth-child(1)': pageLink(
              'foot',
              footer,
              [20, 700],
              head,
              footer === 'Help' ? RED : BLUE_2,
            ),
          }
        : { 'body > aside > a:nth-child(1)': pageLink('feed', 'Feed', [20, 100], head, RED) }),
    };
  });
  try {
    const { folded, unfolded } = both(dirs);
    assert.deepEqual(headings(unfolded.md).slice(1), [
      '## Changes',
      '## The same changes on more than one captured page',
      '### Get started button',
      '### Help link',
      '### Get started button',
      '### Docs link',
      '### Feed link',
      '### Get started button',
      '### Choose button',
    ]);
    assert.deepEqual(headings(folded.md).slice(1), [
      '## Changes',
      '## The same changes on more than one captured page',
      '### Help link',
      '### Docs link',
      '### Feed link',
      '### Get started and Choose buttons',
    ]);
    const lines = section(folded.md, 'Get started and Choose buttons');
    assert.ok(
      lines.includes('_On about @ 1280, home @ 1280, blog @ 1280, docs @ 1280, news @ 1280 and pricing @ 1280_'),
      lines.join('\n'),
    );
    assert.match(folded.md, /^\*\*4 changes to review\*\* on 6 pages at 1280px wide: 5 elements\.$/m);
    assert.equal(folded.unfoldedMd, unfolded.md);
  } finally {
    rmTmp(dirs.root);
  }
});

test('a fold names every page of each group that went into it, chrome or not', () => {
  // Home/about change the header (the chrome group). News/blog change the header the same way and a
  // badge that faq hosts unchanged, so they are a group but not chrome. Their header section folds
  // into the chrome one, which then stands for all four pages, and so does the banner.
  const dirs = tmpDirs();
  const BADGE = 'body > main > p:nth-child(1)';
  writePages(dirs.root, ['about', 'blog', 'faq', 'home', 'news'], (page, head) => ({
    ...(page === 'faq' ? {} : { 'body > header > a:nth-child(1)': pageLink('brand', 'Acme', [10, 10], head) }),
    ...(page === 'blog' || page === 'news'
      ? { [BADGE]: { ...pageLink('badge', 'Sale', [20, 500], head, RED), tag: 'p' } }
      : page === 'faq'
        ? { [BADGE]: { ...pageLink('badge', 'Sale', [20, 500], false), tag: 'p' } }
        : {}),
  }));
  try {
    const { folded, unfolded } = both(dirs);
    assert.deepEqual(headings(unfolded.md).slice(1), [
      '## Changes',
      chromeBanner('2 of 5'),
      '### Acme link',
      '### Acme link',
      '### Badge',
    ]);
    assert.deepEqual(headings(folded.md).slice(1), [
      '## Changes',
      chromeBanner('4 of 5'),
      '### Acme link',
      '### Badge',
    ]);
    const lines = section(folded.md, 'Acme link');
    assert.ok(lines.includes('_On about @ 1280, home @ 1280, blog @ 1280 and news @ 1280_'), lines.join('\n'));
    assert.equal(folded.unfoldedMd, unfolded.md);
  } finally {
    rmTmp(dirs.root);
  }
});

test('a fold without a chrome group names every width of a page whose widths changed the same way', () => {
  // Home changed identically at 360 and 601px (one group, not chrome: one page); pricing at 601 has
  // the same Acme link change and its own button. The Acme link folds and names all three captures.
  const dirs = tmpDirs();
  const elements = (page, head) => ({
    'body > header > a:nth-child(1)': pageLink('brand', 'Acme', [10, 10], head),
    ...(page.startsWith('pricing') ? { [CHOOSE_BUTTON]: pageButton('Choose', [220, 500], head) } : {}),
  });
  for (const key of ['home@360', 'home@601', 'pricing@601'])
    for (const [dir, head] of [
      [dirs.beforeDir, false],
      [dirs.afterDir, true],
    ])
      writeCapture(dir, key, makeMap({ elements: elements(key, head) }), solidPng(400, 800));
  try {
    const { folded, unfolded } = both(dirs);
    assert.ok(!/The same changes? on/.test(unfolded.md), unfolded.md);
    assert.deepEqual(headings(folded.md).slice(1), ['## Changes', '### Acme link', '### Choose button']);
    const lines = section(folded.md, 'Acme link');
    assert.ok(lines.includes('_On home @ 360, home @ 601 and pricing @ 601_'), lines.join('\n'));
    assert.equal(folded.unfoldedMd, unfolded.md);
  } finally {
    rmTmp(dirs.root);
  }
});

test('an extra "Also in view" entry on the chrome copy does not split the same change', () => {
  // About, home and pricing change a Save button the same way. About and home also change a Badge
  // that their Save crop shows ("Also in view"), so they are the chrome group; pricing's crop shows
  // only Save. The entry only one copy has names the Badge section, which stays shown, so the copies
  // fold, whichever is kept: the chrome copy, first, so the Save section stays in the chrome tier.
  const dirs = tmpDirs();
  const SAVE = 'body > form > button:nth-child(1)';
  writePages(dirs.root, ['about', 'home', 'pricing'], (page, head) => ({
    [SAVE]: { ...pageButton('Save', [20, 500], head), cls: 'save' },
    ...(page === 'pricing'
      ? {}
      : { 'body > form > span:nth-child(2)': { ...pageLink('badge', 'New', [160, 510], head, RED), tag: 'span' } }),
  }));
  try {
    const { folded, unfolded } = both(dirs);
    assert.deepEqual(headings(unfolded.md).slice(1), [
      '## Changes',
      chromeBanner('2 of 3'),
      '### Save button',
      '### Badge',
      '### Save button',
    ]);
    assert.ok(
      section(unfolded.md, 'Save button').some((line) => line.startsWith('Also in view: ')),
      unfolded.md,
    );
    // One Save section, the chrome copy, in the chrome tier, which now covers all three pages.
    assert.deepEqual(headings(folded.md).slice(1), [
      '## Changes',
      chromeBanner('all 3'),
      '### Save button',
      '### Badge',
    ]);
    const lines = section(folded.md, 'Save button');
    assert.ok(lines.includes('_On about @ 1280, home @ 1280 and pricing @ 1280_'), lines.join('\n'));
    assert.ok(
      lines.some((line) => line.includes('crops/about-1280-')),
      lines.join('\n'),
    );
    assert.match(
      folded.md,
      /^\*\*2 changes to review\*\* on `about`, `home` and `pricing` at 1280px wide: 2 elements\.$/m,
    );
    assert.equal(folded.unfoldedMd, unfolded.md);
  } finally {
    rmTmp(dirs.root);
  }
});

/**
 * About and home share a Save button (chrome); news has a Choose button with the same change; pricing
 * has the same Save button and a changed Badge (so it is not in their chrome group), beside the
 * button so its crop shows it when `inView`, else far from it. Without the chrome tier, news's
 * Choose and pricing's Save fold as different elements.
 */
function saveAndChoose(inView) {
  const dirs = tmpDirs();
  writePages(dirs.root, ['about', 'home', 'news', 'pricing'], (page, head) => {
    if (page === 'news') return { [CHOOSE_BUTTON]: pageButton('Choose', [220, 500], head) };
    return {
      [SHARED_BUTTON]: pageButton('Save', [20, 500], head),
      ...(page === 'pricing'
        ? {
            'body > main > span:nth-child(2)': {
              ...pageLink('badge', 'New', inView ? [160, 510] : [300, 40], head, RED),
              tag: 'span',
            },
          }
        : {}),
    };
  });
  return dirs;
}

test('whether identical copies fold does not depend on which is kept: a group member with an extra entry', () => {
  // Pricing's Save copy, a group member, lists the Badge "Also in view"; the chrome copy does not.
  // The Badge section stays shown, so the chrome copy joins pricing's: one section, four pages.
  const dirs = saveAndChoose(true);
  try {
    const { folded, unfolded } = both(dirs);
    assert.deepEqual(headings(unfolded.md).slice(1), [
      '## Changes',
      chromeBanner('2 of 4'),
      '### Save button',
      '### Choose button',
      '### Save button',
      '### Badge',
    ]);
    assert.deepEqual(headings(folded.md).slice(1), ['## Changes', '### Choose and Save buttons', '### Badge']);
    const lines = section(folded.md, 'Choose and Save buttons');
    assert.ok(lines.includes('_On about @ 1280, home @ 1280, news @ 1280 and pricing @ 1280_'), lines.join('\n'));
    assert.ok(lines.includes('Also in view: `span.badge` (Badge)'), lines.join('\n'));
    assert.match(folded.md, /^\*\*2 changes to review\*\*/m);
    assert.equal(folded.unfoldedMd, unfolded.md);
  } finally {
    rmTmp(dirs.root);
  }
});

test('a fold of different elements names every page of the fold in render order', () => {
  const dirs = saveAndChoose(false);
  try {
    const { folded } = both(dirs);
    assert.deepEqual(headings(folded.md).slice(1), ['## Changes', '### Choose and Save buttons', '### Badge']);
    const lines = section(folded.md, 'Choose and Save buttons');
    assert.ok(lines.includes('_On about @ 1280, home @ 1280, news @ 1280 and pricing @ 1280_'), lines.join('\n'));
  } finally {
    rmTmp(dirs.root);
  }
});
