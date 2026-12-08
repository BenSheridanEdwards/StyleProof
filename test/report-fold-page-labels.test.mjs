import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';

import { generateStructuralStyleMapReportForTesting as report } from '../dist/report.js';
import { reportCommentSummary } from '../dist/report-comment.js';
import { decodeSectionMeta, encodeSectionMeta, isSectionMetaLine } from '../dist/report/section-meta.js';
import { spawnSync } from 'node:child_process';
import { renderReportHtml } from '../dist/report/html.js';
import { makeMap, rmTmp, tmpDirs, writeCapture } from './helpers.mjs';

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
 * A screenshot whose every pixel differs with its place and `seed`: crops from different places,
 * pages or sides never have the same bytes, so an image report.html inlines names its crop file.
 */
function gradientPng(width, height, seed) {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) png.data.set([x % 256, y % 256, seed, 255], (y * width + x) * 4);
  return PNG.sync.write(png);
}

/**
 * Each page's capture at 1280px, with a screenshot unless `screenshots` is false; `elements[page]`
 * maps each path to its element on a side.
 */
function pages(elements, { width = 400, height = 300, screenshots = true, states = {} } = {}) {
  const dirs = tmpDirs();
  let seed = 0;
  for (const [page, paths] of Object.entries(elements))
    for (const [dir, head] of [
      [dirs.beforeDir, false],
      [dirs.afterDir, true],
    ]) {
      const map = makeMap({
        elements: Object.fromEntries(Object.entries(paths).map(([p, at]) => [p, at(head)])),
        states: states[page]?.(head) ?? {},
      });
      writeCapture(dir, `${page}@1280`, map, screenshots ? gradientPng(width, height, (seed += 40)) : null);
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

/** The alt texts of a group's Where maps (an image's alt, or an SVG map's label) and of its Before crops. */
const altsOf = (lines) => {
  const alts = (pattern) => lines.flatMap((line) => [...line.matchAll(pattern)].map((m) => m[1]));
  return { where: alts(/(?:alt|aria-label)="(Where on [^"]*)"/g), pairs: alts(/alt="(Before: [^"]*)"/g) };
};

/** A verified image base: a commit-bound public blob folder, as the Action passes it. */
const IMAGE_BASE = `https://github.com/BenSheridanEdwards/StyleProof/blob/${'c'.repeat(40)}/pr-7/`;
const CROP_FILE = /crops\/([\w.-]+\.png)/g;
const IMAGE_ITEM = /^(?:where|before|after) /;

/** An "Also in view" line or a note as report.html writes it: its code spans as `<code>`. */
const htmlCaption = (line) =>
  line
    .split('`')
    .map((part, i) => (i % 2 ? `<code>${part}</code>` : part))
    .join('');

/** A note line's words as report.html shows them: an italic line without its underscores. */
const noteText = (line) => htmlCaption(line.startsWith('_') && line.endsWith('_') ? line.slice(1, -1) : line);

/** Whether a line is a page's note (`_On pricing @ 1280: …_`), not a section's "On" line. */
const isPageNote = (line) => line.startsWith('_On ') && line.endsWith('_') && line.includes(': ');

/**
 * A folded section in report.md or a PR comment, from its "On" line to its CSS, as blocks in order:
 * a labelled group (`shown`: its page, its images and "Also in view" lines in order, and its notes),
 * a page's note (`pageNote`), a Where caption kept without its map (`caption`), an image outside any
 * labelled group (`stray`), or a note outside its page's group (`loose`). An image is a Where map's
 * crop file or a pair's before and after crop files.
 */
function markdownLayout(lines) {
  const on = lines.find((line) => /^_On [^:]+_$/.test(line));
  const blocks = [];
  let group = null;
  const add = (item, note = false) => {
    if (group) (note ? group.notes : group.images).push(item);
    else blocks.push(note ? { loose: item } : { stray: item });
  };
  for (const line of lines.slice(lines.indexOf(on) + 1)) {
    if (line === '<details>') break;
    const files = [...line.matchAll(CROP_FILE)].map((m) => m[1]);
    if (line.startsWith('_Shown on ')) {
      group = { shown: line.slice('_Shown on '.length, -1), images: [], notes: [] };
      blocks.push(group);
    } else if (isPageNote(line)) {
      blocks.push({ pageNote: noteText(line) });
      group = null;
    } else if (line.includes('<br><sub>Where: ')) for (const f of files) add(`where ${f}`);
    else if (line.startsWith('<sub>Where: ')) {
      // A Where caption names its own page, so it ends the group above it.
      blocks.push({ caption: line });
      group = null;
    } else if (line.startsWith('| <img ')) for (const [k, f] of files.entries()) add(`${k ? 'after' : 'before'} ${f}`);
    else if (line.startsWith('Also in view: ')) add(line);
    else if (line && !line.startsWith('|') && !line.startsWith('**While ')) add(noteText(line), true);
  }
  return { on, blocks };
}

/** Each crop file by its bytes as report.html inlines them (every crop's bytes differ, gradientPng). */
function cropNames(crops) {
  const byData = new Map(
    Object.entries(crops).map(([name, bytes]) => [`data:image/png;base64,${bytes.toString('base64')}`, name]),
  );
  assert.equal(byData.size, Object.keys(crops).length, 'every crop file has its own bytes');
  return (src) => (src.startsWith('crops/') ? src.slice('crops/'.length) : byData.get(src));
}

/** A section's card in report.html, up to its Show the CSS and Show the whole page folds. */
function htmlCard(html, id) {
  const start = html.indexOf(`<section class="change" id="${id}">`);
  const card = html.slice(start, html.indexOf('</section>', start));
  return { card, body: card.slice(0, card.indexOf('<details class="more')) };
}

/**
 * The same blocks in report.html, each inlined image named by its crop file. report.html shows a
 * group's notes ahead of its pairs, as main does, so a group's notes are kept apart from the order
 * of its images.
 */
function htmlLayout(html, id, crops, mdLines) {
  const name = cropNames(crops);
  const captions = new Map(mdLines.filter((l) => l.startsWith('Also in view: ')).map((l) => [htmlCaption(l), l]));
  const item =
    /data-fallback="crops\/([\w.-]+)"|<img class="map" src="([^"]+)"|<img class="shot (before|after)" src="([^"]+)"|<p>(Also in view: .*?)<\/p>|<p><em>(.*?)<\/em><\/p>|<h3 class="page">Shown on (.*?)<\/h3>/g;
  const { body } = htmlCard(html, id);
  const on = /<p class="page">On (.*?)<\/p>/.exec(body)?.[1];
  const blocks = [];
  let group = null;
  const add = (image) => (group ? group.images.push(image) : blocks.push({ stray: image }));
  for (const [, fallback, map, side, shot, caption, note, shown] of body.matchAll(item)) {
    if (shown !== undefined) {
      group = { shown, images: [], notes: [] };
      blocks.push(group);
    } else if (fallback) add(`where ${fallback}`);
    else if (map) add(`where ${name(map)}`);
    else if (side) add(`${side} ${name(shot)}`);
    else if (caption !== undefined) add(captions.get(caption) ?? `unknown caption ${caption}`);
    else if (note.startsWith('On ') && note.includes(': ')) {
      blocks.push({ pageNote: note });
      group = null;
    } else if (group) group.notes.push(note);
    else blocks.push({ loose: note });
  }
  return { on: on === undefined ? undefined : `_On ${on}_`, blocks };
}

/** A section of the PR comment, which drops the section markers: it runs to the next heading. */
function commentSection(comment, title) {
  const from = comment.indexOf(`### ${title}`);
  const next = comment.findIndex((line, i) => i > from && line.startsWith('#'));
  return comment.slice(from, next < 0 ? comment.length : next);
}

/** The page a page's note names: `On pricing @ 1280, while hovered: …` → `pricing @ 1280`. */
const notePage = (note) => note.slice('On '.length, note.indexOf(': ')).split(', ')[0];

/**
 * The rule in one output's blocks (#1544): a "Shown on" label stands only over a group in which
 * the output shows an image, and every image of a group is from the page its label names; no image
 * sits outside a labelled group; a note outside its page's group is a line naming its page, and
 * every page named is one the section's "On" line names.
 */
function assertRule({ on, blocks }, output) {
  assert.ok(on, `${output}: the "On" line`);
  for (const block of blocks) {
    assert.ok(!('stray' in block), `${output}: an image outside a labelled group: ${block.stray}`);
    assert.ok(!('loose' in block), `${output}: a note naming no page outside its page's group: ${block.loose}`);
    if ('pageNote' in block) assert.ok(on.includes(notePage(block.pageNote)), `${output}: ${block.pageNote}`);
    if (!('shown' in block)) continue;
    const images = block.images.filter((item) => IMAGE_ITEM.test(item));
    assert.ok(images.length > 0, `${output}: "Shown on ${block.shown}" stands over no image: ${JSON.stringify(block)}`);
    for (const image of images) assert.ok(image.split(' ')[1].startsWith(stem(block.shown)), `${output}: ${image}`);
  }
}

/** The blocks of a section in the PR comment, with images (a verified image base) or without. */
const commentLayout = (md, title, options = {}) =>
  markdownLayout(commentSection(reportCommentSummary(md, options).split('\n'), title));

/**
 * A folded section in all four outputs: report.md, report.html, the PR comment with images and the
 * PR comment without images. Each keeps the rule (assertRule). report.html and the comment with
 * images give report.md's blocks; the comment without images shows no image, so it has no label,
 * and its "On" line is report.md's. Returns report.md's blocks and the text-only comment's.
 */
function layoutsOf(folded, title) {
  const lines = section(folded.md, title);
  const md = markdownLayout(lines);
  const html = htmlLayout(folded.html, decodeSectionMeta(lines[1]).id, folded.crops, lines);
  const withImages = commentLayout(folded.md, title, { imageBase: IMAGE_BASE });
  const textOnly = commentLayout(folded.md, title);
  for (const [layout, output] of [
    [md, 'report.md'],
    [html, 'report.html'],
    [withImages, 'the PR comment with images'],
    [textOnly, 'the PR comment without images'],
  ])
    assertRule(layout, `${output}: ${title}`);
  assert.deepEqual(html, md, `report.html: ${title}`);
  assert.deepEqual(withImages, md, `the PR comment with images: ${title}`);
  assert.deepEqual(
    textOnly.blocks.filter((block) => 'shown' in block),
    [],
    `the PR comment without images: ${title}`,
  );
  assert.equal(textOnly.on, md.on, `the PR comment without images: ${title}`);
  return { ...md, textOnly: textOnly.blocks };
}

/**
 * Every section folded across pages (its "On" line names several pages), each with its groups:
 * the page of each label and the alt texts of its Where maps and pairs. Every output keeps the rule
 * and gives the same layout (layoutsOf).
 */
function foldedGroups(folded) {
  return sectionTitles(folded.md).flatMap((title) => {
    const lines = section(folded.md, title);
    if (!lines.some((line) => /^_On .+ and .+_$/.test(line))) return [];
    layoutsOf(folded, title);
    const starts = lines.flatMap((line, at) => (line.startsWith('_Shown on ') ? [at] : []));
    const groups = starts.map((at, i) => ({
      page: lines[at].slice('_Shown on '.length, -1),
      ...altsOf(lines.slice(at, starts[i + 1] ?? lines.indexOf('<details>', at))),
    }));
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

/** A link on home and a badge on pricing, each beside that page's buttons and changed its own way. */
const DOCS_LINK = {
  'body > main > a:nth-child(2)': (head) => ({
    tag: 'a',
    cls: 'docs',
    text: 'Docs',
    rect: [150, 110, 40, 20],
    style: { color: head ? '#dc2626' : '#111827' },
  }),
};
const SALE_BADGE = {
  'body > p:nth-child(1)': (head) => ({
    tag: 'p',
    cls: 'badge',
    text: 'Sale',
    rect: [150, 150, 40, 20],
    style: { color: head ? '#16a34a' : '#111827' },
  }),
};

/** The fixtures every folded-section check runs on. */
const FIXTURES = {
  captions: () => pages({ home: { ...GET_STARTED, ...DOCS_LINK }, pricing: { ...CHOOSE, ...SALE_BADGE } }),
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
    // Its note names the page it is from, on one line under the "On" line, never under "Shown on".
    const lines = section(folded.md, 'Get started button');
    const on = lines.indexOf('_On home @ 1280 and pricing @ 1280_');
    assert.match(lines[on + 2], /^_On home @ 1280: No screenshots in these capture sets/);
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

test('with images, each page\'s Where map, pair and "Also in view" line sit under its own label in every output', () => {
  // Each page's buttons have another element in view: the Docs link on home, the Sale badge on
  // pricing. With 11 crop files, pricing's Where map is left out and its pair stays.
  const home = ['home-1280-1-1-where.png', 'home-1280-1-before.png', 'home-1280-1-after.png'];
  const pricing = ['pricing-1280-4-1-where.png', 'pricing-1280-4-before.png', 'pricing-1280-4-after.png'];
  const expected = (maps) => [
    {
      shown: 'home @ 1280',
      images: [`where ${home[0]}`, `before ${home[1]}`, `after ${home[2]}`, 'Also in view: `a.docs` (Docs link)'],
      notes: [],
    },
    {
      shown: 'pricing @ 1280',
      images: [
        ...(maps ? [`where ${pricing[0]}`] : []),
        `before ${pricing[1]}`,
        `after ${pricing[2]}`,
        'Also in view: `p.badge` (Badge)',
      ],
      notes: [],
    },
  ];
  for (const [options, maps] of [
    [{}, true],
    [{ maxCropFiles: 11 }, false],
  ])
    withFixture('captions', (fixture) => {
      const { folded } = both(fixture, options);
      assert.deepEqual(sectionTitles(folded.md), ['Get started and Choose buttons', 'Docs link', 'Badge'], folded.md);
      assert.deepEqual(
        layoutsOf(folded, 'Get started and Choose buttons').blocks,
        expected(maps),
        JSON.stringify(options),
      );
      assert.equal(pricing[0] in folded.crops, maps, "pricing's Where map file");
    });
});

/** A button whose background turns purple when hovered; `color` its text colour on each side. */
const hoverButton =
  (text, [x, y], color = () => '#000000') =>
  (head) => ({
    ...primary(text, [x, y], false),
    style: { color: color(head) },
  });
const hovered = (paths) => (head) =>
  Object.fromEntries(paths.map((p) => [p, { hover: { [p]: { 'background-color': head ? PURPLE : BLUE } } }]));
const TWO_STARTS = ['body > main > button:nth-child(1)', 'body > main > button:nth-child(2)'];
const ONE_CHOOSE = 'body > div > button:nth-child(3)';
const TITLE = 'Get started and Choose buttons';

/**
 * The same hover-only change on two Get started buttons (home) and one Choose button (pricing),
 * with no hover screenshots. Home's two buttons still get a Where map from its resting screenshot;
 * pricing's one button gets only the missing-hover note.
 */
const hoverOnly = () =>
  pages(
    {
      home: {
        [TWO_STARTS[0]]: hoverButton('Get started', [20, 100]),
        [TWO_STARTS[1]]: hoverButton('Get started', [140, 100]),
      },
      pricing: { [ONE_CHOOSE]: hoverButton('Choose', [20, 180]) },
    },
    { states: { home: hovered(TWO_STARTS), pricing: hovered([ONE_CHOOSE]) } },
  );
const NO_HOVER = 'No :hover screenshot in these capture sets (re-capture to compare both sides in :hover).';
const hoverNote = (page) => ({ pageNote: `On ${page} @ 1280, while hovered: ${NO_HOVER}` });
const caption = (things, page) => ({ caption: `<sub>Where: ${things} on ${page} @ 1280</sub>` });
const alsoNote = (page, entry) => ({ pageNote: `On ${page} @ 1280: ${htmlCaption(`Also in view: ${entry}`)}` });

test('a page whose group holds only a missing-crop note gets one line naming its page, never "Shown on", in every output', () => {
  const fixture = hoverOnly();
  try {
    const { folded, unfolded } = both(fixture);
    assert.deepEqual(sectionTitles(unfolded.md), ['Get started buttons', 'Choose button']);
    // Home shows its Where map (and no pair): its label stays. Pricing shows nothing: its note names it.
    const layout = layoutsOf(folded, TITLE);
    assert.deepEqual(layout.blocks, [
      { shown: 'home @ 1280', images: ['where home-1280-1-1-where.png'], notes: [NO_HOVER] },
      hoverNote('pricing'),
    ]);
    assert.ok(section(folded.md, TITLE).includes(`_On pricing @ 1280, while hovered: ${NO_HOVER}_`));
    // Without images, home's map is its caption: no label is left, and each note names its page.
    assert.deepEqual(layout.textOnly, [
      caption('Get started buttons', 'home'),
      hoverNote('home'),
      hoverNote('pricing'),
    ]);
  } finally {
    rmTmp(fixture.root);
  }
});

test('a page with a map and a pair beside a page whose images are gone: report.html and the comment label only the page they show', () => {
  withFixture('captions', (fixture) => {
    const { folded } = both(fixture);
    // report.md as an output gets it when pricing's Where map and pair are gone: their whole lines
    // dropped, and their entries dropped from the section's metadata, which report.html draws from.
    const gone = (file) => file.startsWith('crops/pricing-1280-4');
    const md = folded.md
      .split('\n')
      .filter((line) => !line.includes('crops/pricing-1280-4'))
      .map((line) => {
        const meta = isSectionMetaLine(line) ? decodeSectionMeta(line) : null;
        if (!meta?.where.some((map) => gone(map.image))) return line;
        const where = meta.where.filter((map) => !gone(map.image));
        return encodeSectionMeta({ ...meta, where, pairs: meta.pairs.filter((pair) => !gone(pair.before)) });
      })
      .join('\n');
    const outDir = path.join(fixture.root, 'folded');
    const html = renderReportHtml(md.slice(0, -1), { outDir });
    const lines = section(md, TITLE);
    const expected = [
      {
        shown: 'home @ 1280',
        images: [
          'where home-1280-1-1-where.png',
          'before home-1280-1-before.png',
          'after home-1280-1-after.png',
          'Also in view: `a.docs` (Docs link)',
        ],
        notes: [],
      },
      alsoNote('pricing', '`p.badge` (Badge)'),
    ];
    const inHtml = htmlLayout(html, decodeSectionMeta(lines[1]).id, folded.crops, lines);
    assertRule(inHtml, 'report.html');
    assert.deepEqual(inHtml.blocks, expected, 'report.html');
    const withImages = commentLayout(md, TITLE, { imageBase: IMAGE_BASE });
    assertRule(withImages, 'the PR comment with images');
    assert.deepEqual(withImages.blocks, expected, 'the PR comment with images');
    const textOnly = commentLayout(md, TITLE);
    assertRule(textOnly, 'the PR comment without images');
    assert.deepEqual(textOnly.blocks, [
      caption('Get started button', 'home'),
      alsoNote('home', '`a.docs` (Docs link)'),
      alsoNote('pricing', '`p.badge` (Badge)'),
    ]);
  });
});

test('a comment with an image base where one group loses its images keeps no label over that group', () => {
  withFixture('captions', (fixture) => {
    const { folded } = both(fixture);
    // Pricing's crop paths are ones the comment will not embed, so only that group loses its images.
    const md = folded.md.split('crops/pricing-1280-4').join('crops/pricing 1280-4');
    const comment = commentLayout(md, TITLE, { imageBase: IMAGE_BASE });
    assertRule(comment, 'the PR comment with images');
    assert.deepEqual(comment.blocks, [
      {
        shown: 'home @ 1280',
        images: [
          'where home-1280-1-1-where.png',
          'before home-1280-1-before.png',
          'after home-1280-1-after.png',
          'Also in view: `a.docs` (Docs link)',
        ],
        notes: [],
      },
      caption('Choose buttons', 'pricing'),
      alsoNote('pricing', '`p.badge` (Badge)'),
    ]);
  });
});

test('a text-only comment for an identical fold and for a different-elements fold has no label and names each page', () => {
  const expected = {
    identical: { 'Get started button': [caption('Get started button', 'home')] },
    different: { [TITLE]: [caption('Get started button', 'home'), caption('Choose buttons', 'pricing')] },
    captions: {
      [TITLE]: [
        caption('Get started button', 'home'),
        alsoNote('home', '`a.docs` (Docs link)'),
        caption('Choose buttons', 'pricing'),
        alsoNote('pricing', '`p.badge` (Badge)'),
      ],
    },
  };
  for (const [name, sections] of Object.entries(expected))
    withFixture(name, (fixture) => {
      const { folded } = both(fixture);
      for (const [title, blocks] of Object.entries(sections))
        assert.deepEqual(layoutsOf(folded, title).textOnly, blocks, `${name}: ${title}`);
    });
});

test('a group with a pair but no Where map keeps its label over the pair, and the comment without images drops it', () => {
  // With 11 crop files, pricing's Where map is left out and its pair stays.
  withFixture('captions', (fixture) => {
    const { folded } = both(fixture, { maxCropFiles: 11 });
    const layout = layoutsOf(folded, TITLE);
    assert.deepEqual(layout.blocks[1], {
      shown: 'pricing @ 1280',
      images: ['before pricing-1280-4-before.png', 'after pricing-1280-4-after.png', 'Also in view: `p.badge` (Badge)'],
      notes: [],
    });
    assert.deepEqual(layout.textOnly, [
      caption('Get started button', 'home'),
      alsoNote('home', '`a.docs` (Docs link)'),
      alsoNote('pricing', '`p.badge` (Badge)'),
    ]);
  });
});

test('the comment without images has no label in any folded section, and its "On" line names every page', () => {
  for (const name of Object.keys(FIXTURES))
    withFixture(name, (fixture) => {
      const { folded } = both(fixture);
      const comment = reportCommentSummary(folded.md);
      assert.doesNotMatch(comment, /^_Shown on /m, name);
      for (const { title } of foldedGroups(folded)) {
        const on = section(folded.md, title).find((line) => /^_On [^:]+_$/.test(line));
        assert.ok(commentSection(comment.split('\n'), title).includes(on), `${name}: ${title}`);
      }
    });
});

test('the Action job summary, which drops crops, keeps no label in a folded section', () => {
  withFixture('different', (fixture) => {
    const { folded } = both(fixture);
    const md = path.join(fixture.root, 'folded', 'report.md');
    const result = spawnSync(process.execPath, ['scripts/action-job-summary.mjs', md], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stdout, /^_Shown on /m, result.stdout);
    assert.match(result.stdout, /^_On home @ 1280 and pricing @ 1280_$/m);
    assert.ok(folded.md.includes('_Shown on pricing @ 1280_'), 'report.md has the labels');
  });
});

test('the comment with images near its budget falls back to the unfolded comment, as today', () => {
  withFixture('captions', (fixture) => {
    const { folded } = both(fixture);
    const options = { unfolded: folded.unfoldedMd, imageBase: IMAGE_BASE };
    const full = reportCommentSummary(folded.md, options);
    assert.match(full, /<img src="https:\/\/github\.com\//, 'the comment shows images');
    assert.equal(reportCommentSummary(folded.md, { ...options, maxChars: full.length }), full);
    for (const maxChars of [full.length - 1, full.length - 200])
      assert.equal(
        reportCommentSummary(folded.md, { ...options, maxChars }),
        reportCommentSummary(folded.unfoldedMd, { imageBase: IMAGE_BASE, maxChars }),
        String(maxChars),
      );
  });
});

test("rest and hover in one group, with no hover screenshot: the hover note stays with its page's group in every output", () => {
  const red = (head) => (head ? '#dc2626' : '#000000');
  const fixture = pages(
    {
      home: { [TWO_STARTS[0]]: hoverButton('Get started', [20, 100], red) },
      pricing: { [ONE_CHOOSE]: hoverButton('Choose', [20, 180], red) },
    },
    { states: { home: hovered([TWO_STARTS[0]]), pricing: hovered([ONE_CHOOSE]) } },
  );
  try {
    const { folded } = both(fixture);
    const layout = layoutsOf(folded, TITLE);
    assert.deepEqual(
      layout.blocks,
      ['home', 'pricing'].map((page, i) => ({
        shown: `${page} @ 1280`,
        images: [
          `where ${page}-1280-${i + 1}-1-where.png`,
          `before ${page}-1280-${i + 1}-before.png`,
          `after ${page}-1280-${i + 1}-after.png`,
        ],
        notes: [NO_HOVER],
      })),
    );
    assert.deepEqual(layout.textOnly, [
      caption('Get started button', 'home'),
      hoverNote('home'),
      caption('Choose button', 'pricing'),
      hoverNote('pricing'),
    ]);
  } finally {
    rmTmp(fixture.root);
  }
});

test("a section from one page is byte for byte main's in all four outputs", () => {
  withFixture('identical', (fixture) => {
    const { folded, unfolded } = both(fixture);
    const title = 'Heading';
    assert.deepEqual(section(folded.md, title), section(unfolded.md, title));
    const id = decodeSectionMeta(section(unfolded.md, title)[1]).id;
    assert.equal(htmlCard(folded.html, id).card, htmlCard(unfolded.html, id).card);
    for (const options of [{}, { imageBase: IMAGE_BASE }]) {
      // The section's lines, without the blank lines that part it from whatever follows it.
      const of = (md) => {
        const lines = commentSection(reportCommentSummary(md, options).split('\n'), title);
        while (lines.at(-1) === '') lines.pop();
        return lines;
      };
      assert.deepEqual(of(folded.md), of(unfolded.md), JSON.stringify(options));
    }
  });
});
