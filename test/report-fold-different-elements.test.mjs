import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { generateStructuralStyleMapReportForTesting as report } from '../dist/report.js';
import { reportCommentSummary } from '../dist/report-comment.js';
import { decodeSectionMeta } from '../dist/report/section-meta.js';
import { makeMap, mkTmp, pairFixture, solidPng, rmTmp, writeCapture } from './helpers.mjs';
import { FOLD_ELEMENTS_CAPTURES, folderManifest } from './fold-elements-reference-fixture.mjs';
import { mainLayout, mainLayoutManifest } from './fold-main-layout.mjs';

/**
 * #1512: the same change on different elements on two pages is one section, named for every kind
 * of element, with every page's elements, crops and Where maps. Changes that differ in anything
 * else stay apart. Every test runs the report folded and unfolded (`foldPages: false`, main's
 * output) and checks report.json and the crop files are byte for byte the same.
 */

/**
 * Home and pricing at 1280px; `elements(page, head)` and `states(page, head)` give each side's map,
 * on a `width` × `height` screenshot.
 */
function pagePair(elements, { states = () => ({}), width = 400, height = 300 } = {}) {
  const side = (page, head) => makeMap({ elements: elements(page, head), states: states(page, head) });
  const fixture = pairFixture({ surface: 'home@1280', before: side('home', false), after: side('home', true) });
  writeCapture(fixture.beforeDir, 'pricing@1280', side('pricing', false), null);
  writeCapture(fixture.afterDir, 'pricing@1280', side('pricing', true), null);
  for (const page of ['home', 'pricing'])
    for (const dir of [fixture.beforeDir, fixture.afterDir])
      fs.writeFileSync(path.join(dir, `${page}@1280.png`), solidPng(width, height));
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
  // Only a regular file is a twin: a directory with a twin's name is not read.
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
function assertButtonsApart(fixture, { linksInView = true } = {}) {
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
  if (linksInView) assert.ok(folded.md.includes('Also in view: `a.nav-link` (Docs and Blog links)'), folded.md);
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

test('the same CSS change on different kinds of button with a different size change stays apart', () => {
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

test('the same findings and size change on different kinds of button whose sentences differ stay apart', () => {
  // Every button's own hover recolours its text and outline alike; nothing changes at rest or in size,
  // so the findings, size change and CSS are the same on both pages. Only pricing's Choose buttons
  // draw an outline, so only their sentence names the outline colour.
  const hovered = (head) => ({ color: head ? PURPLE : BLUE, 'outline-color': head ? PURPLE : BLUE });
  const button = (text, [x, y], outline) => ({
    tag: 'button',
    cls: 'btn',
    text,
    rect: [x, y, 100, 40],
    style: {
      color: '#111827',
      'outline-color': '#111827',
      ...(outline ? { 'outline-style': 'solid', 'outline-width': '2px' } : {}),
    },
  });
  const paths = (page) => (page === 'home' ? [GET_STARTED] : CHOOSE);
  const fixture = pagePair(
    (page, head) => ({
      ...navLink(page, head),
      ...(page === 'home'
        ? { [GET_STARTED]: button('Get started', [20, 100], false) }
        : Object.fromEntries(CHOOSE.map((p, i) => [p, button('Choose', [20 + i * 200, 180], true)]))),
    }),
    {
      states: (page, head) => Object.fromEntries(paths(page).map((p) => [p, { hover: { [p]: hovered(head) } }])),
    },
  );
  try {
    // No crop is taken at rest, so the links are in no button's crop.
    const { folded } = assertButtonsApart(fixture, { linksInView: false });
    const css = (title) => {
      const lines = section(folded.md, title);
      return lines.slice(lines.indexOf('<summary>Show the CSS</summary>'));
    };
    assert.deepEqual(css('Get started button'), css('Choose buttons'), 'the CSS is the same on both pages');
    const sentence = (title) => section(folded.md, title)[3];
    assert.doesNotMatch(sentence('Get started button'), /outline/, sentence('Get started button'));
    assert.match(sentence('Choose buttons'), /outline colour/, sentence('Choose buttons'));
  } finally {
    rmTmp(fixture.root);
  }
});

/**
 * A Save button changed the same way on both pages (folded as identical, #1519), a "Start your free
 * trial today" button on home and two "Choose this plan now" buttons on pricing (folded only as the
 * same change on different elements, #1512), and 24 notes under each page's buttons, each with its own
 * change, so 24 crops on each page name the buttons in "Also in view". The combined title is longer
 * than either, so the report with both folds is larger than the one with the identical fold only.
 */
function crowdedPages() {
  const NOTES = 24;
  const wide = (text, x, head) => ({ ...primary(text, [x, 280], head), style: primary(text, [x, 280], head).style });
  return pagePair(
    (page, head) => ({
      'body > button.save': {
        tag: 'button',
        cls: 'save',
        text: 'Save',
        rect: [20, 20, 100, 30],
        style: { color: head ? '#ff0000' : '#000000' },
      },
      ...(page === 'home'
        ? { [GET_STARTED]: wide('Start your free trial today', 340, head) }
        : Object.fromEntries(CHOOSE.map((p, i) => [p, wide('Choose this plan now', 240 + i * 220, head)]))),
      ...Object.fromEntries(
        Array.from({ length: NOTES }, (_, i) => [
          `body > aside > span:nth-child(${i + 1})`,
          {
            tag: 'span',
            cls: `${page}-note-${i}`,
            rect: [(page === 'home' ? 340 : 240) + (i % 8) * 13, 326 + Math.floor(i / 8) * 12, 10, 8],
            style: {
              color: head ? `#${((page === 'home' ? 0x100000 : 0x200000) + i * 7 + 1).toString(16)}` : '#000000',
            },
          },
        ]),
      ),
    }),
    { width: 1000, height: 600 },
  );
}

/** Budgets that cut nothing but the one under test. */
const ROOMY = {
  maxCrops: 200,
  maxCropFiles: 1000,
  maxCropBytes: 1e8,
  maxReportBytes: 1e6,
  htmlMaxBytes: 1e8,
  maxArtifactBytes: 1e9,
};

/** The crowded report with no budget cut: report.md has both folds; its twins hold the other versions. */
function crowdedVersions(fixture) {
  const full = run(fixture, path.join(fixture.root, 'full'), ROOMY);
  const versions = { both: full.md, identical: full.identicalMd, main: full.unfoldedMd, json: full.json };
  assert.ok(
    versions.identical !== undefined,
    'report.identical-folded.md is written beside a report.md with both folds',
  );
  assert.deepEqual(
    [versions.both, versions.identical, versions.main].map((md) => headings(md).slice(0, 3)),
    [
      ['### Save button', '### Start your free trial today and Choose this plan now buttons', '### Home note 0'],
      ['### Save button', '### Start your free trial today button', '### Home note 0'],
      ['### Save button', '### Start your free trial today button', '### Home note 0'],
    ],
  );
  assert.equal(headings(versions.identical).filter((h) => h === '### Save button').length, 1);
  assert.equal(headings(versions.main).filter((h) => h === '### Save button').length, 2);
  return { ...versions, dir: path.join(fixture.root, 'full') };
}

test('past a budget the identical fold fits but both folds do not, report.md and report.html are the identical fold', async () => {
  const { renderArtifactHtmlChecked } = await import('../dist/report/html.js');
  const fixture = crowdedPages();
  try {
    const v = crowdedVersions(fixture);
    assert.ok(Buffer.byteLength(v.both) > Buffer.byteLength(v.identical), 'the fixture: both folds are larger');
    // report.md: the identical fold fits its Markdown budget exactly; the report with both folds is cut.
    const fits = Buffer.byteLength(v.identical);
    const md = both(fixture, { ...ROOMY, maxReportBytes: fits });
    assert.equal(md.folded.md, v.identical, 'report.md is the identical fold, with the Save button once');
    assert.equal(md.folded.unfoldedMd, md.unfolded.md, "the unfolded twin stays, main's report.md");
    assert.equal(md.folded.identicalMd, undefined, 'report.md is the identical fold: no identical twin');
    // One byte less cuts the identical fold too: every output is main's.
    const cut = both(fixture, { ...ROOMY, maxReportBytes: fits - 1 });
    assert.equal(cut.folded.md, cut.unfolded.md);
    assert.equal(cut.folded.html, cut.unfolded.html);
    assert.equal(cut.folded.unfoldedMd, undefined);
    assert.equal(cut.folded.identicalMd, undefined);
    // report.html: the smallest HTML limit the identical fold's page fits is too small for both folds'.
    const html = (text, limit) => {
      try {
        return renderArtifactHtmlChecked(text.replace(/\n$/, ''), {
          outDir: v.dir,
          maxBytes: ROOMY.maxArtifactBytes,
          htmlMaxBytes: limit,
          receiptBytes: Buffer.byteLength(text) + Buffer.byteLength(v.json) + 256,
          recovery: { beforeDir: fixture.beforeDir, afterDir: fixture.afterDir },
        });
      } catch {
        return { cut: true };
      }
    };
    let [low, high] = [1000, ROOMY.htmlMaxBytes];
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (html(v.identical, mid).cut) low = mid + 1;
      else high = mid;
    }
    assert.ok(html(v.both, low).cut, 'the fixture: both folds need a larger HTML limit');
    const paired = both(fixture, { ...ROOMY, htmlMaxBytes: low });
    assert.equal(paired.folded.md, v.identical, 'report.md and report.html fold together, as the identical fold');
    assert.equal(paired.folded.html, html(v.identical, low).html);
    assert.equal(paired.folded.unfoldedMd, paired.unfolded.md);
    assert.equal(paired.folded.identicalMd, undefined);
    // One byte less cuts the identical fold's page too: report.md and report.html are main's.
    const mains = both(fixture, { ...ROOMY, htmlMaxBytes: low - 1 });
    assert.equal(mains.folded.md, mains.unfolded.md);
    assert.equal(mains.folded.html, mains.unfolded.html);
    assert.equal(mains.folded.unfoldedMd, undefined);
  } finally {
    rmTmp(fixture.root);
  }
});

test('past a comment budget the identical fold fits but both folds do not, the comment is the identical fold', () => {
  const fixture = crowdedPages();
  try {
    const v = crowdedVersions(fixture);
    const whole = (md) => reportCommentSummary(md, { maxChars: 1e6 });
    // The smallest budget the identical fold's comment is whole at; both folds' comment is cut there.
    let [low, high] = [1000, 1e6];
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (reportCommentSummary(v.identical, { maxChars: mid }) === whole(v.identical)) high = mid;
      else low = mid + 1;
    }
    assert.notEqual(reportCommentSummary(v.both, { maxChars: low }), whole(v.both), 'the fixture: both folds are cut');
    const options = { maxChars: low, identical: v.identical, unfolded: v.main };
    assert.equal(reportCommentSummary(v.both, options), whole(v.identical));
    assert.equal(headings(reportCommentSummary(v.both, options)).filter((h) => h === '### Save button').length, 1);
    // One character less cuts the identical fold's comment too: the comment is main's.
    const less = { ...options, maxChars: low - 1 };
    assert.equal(reportCommentSummary(v.both, less), reportCommentSummary(v.main, { maxChars: low - 1 }));
    // Uncut, the comment has both folds.
    assert.equal(reportCommentSummary(v.both, { ...options, maxChars: 1e6 }), whole(v.both));
  } finally {
    rmTmp(fixture.root);
  }
});

/** The Action's "Bound the artifact report size" script, run in `cwd` as the Action runs it. */
function runActionHtmlStep(cwd, maxBytes) {
  const yml = fs.readFileSync(new URL('../action.yml', import.meta.url), 'utf8');
  const step = yml.slice(yml.indexOf('- name: Bound the artifact report size'));
  const script = /node --input-type=module <<'NODE'\n([\s\S]*?)\n\s*NODE\n/.exec(step)[1];
  const result = spawnSync(process.execPath, ['--input-type=module'], {
    cwd,
    input: script,
    encoding: 'utf8',
    env: {
      ...process.env,
      GITHUB_ACTION_PATH: fileURLToPath(new URL('..', import.meta.url)),
      REPORT_STORAGE: 'artifact',
      REPORT_MAX_BYTES: String(maxBytes),
    },
  });
  assert.equal(result.status, 0, result.stderr);
}

test("the Action's re-render past a limit the identical fold fits ships the identical fold and main's twin", async () => {
  const { renderArtifactHtmlChecked } = await import('../dist/report/html.js');
  const fixture = crowdedPages();
  try {
    const v = crowdedVersions(fixture);
    // The full report's folder as the Action finds it: report.md with both folds and both twins.
    const action = (limit) => {
      const dir = path.join(fixture.root, `action-${limit}`, 'styleproof-report');
      fs.mkdirSync(path.join(dir, 'crops'), { recursive: true });
      for (const name of ['report.md', 'report.json', 'report.unfolded.md', 'report.identical-folded.md'])
        fs.copyFileSync(path.join(v.dir, name), path.join(dir, name));
      for (const name of fs.readdirSync(path.join(v.dir, 'crops')))
        fs.copyFileSync(path.join(v.dir, 'crops', name), path.join(dir, 'crops', name));
      runActionHtmlStep(path.dirname(dir), limit);
      const read = (name) =>
        fs.existsSync(path.join(dir, name)) ? fs.readFileSync(path.join(dir, name), 'utf8') : undefined;
      return {
        dir,
        md: read('report.md'),
        html: read('report.html'),
        twin: read('report.unfolded.md'),
        identical: read('report.identical-folded.md'),
      };
    };
    // The Action's own render: one limit for the artifact and its HTML, receipts from report.md.
    const render = (text, limit, outDir = v.dir) => {
      try {
        return renderArtifactHtmlChecked(text, {
          outDir,
          maxBytes: limit,
          htmlMaxBytes: limit,
          receiptBytes: Buffer.byteLength(text) + Buffer.byteLength(v.json),
        });
      } catch {
        return { cut: true };
      }
    };
    let [low, high] = [1000, 1e8];
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (render(v.identical, mid).cut) low = mid + 1;
      else high = mid;
    }
    assert.ok(render(v.both, low).cut, 'the fixture: both folds need a larger limit');
    const fits = action(low);
    assert.equal(fits.md, v.identical, 'report.md is the identical fold');
    assert.equal(fits.html, render(v.identical, low, fits.dir).html);
    assert.equal(fits.twin, v.main, "main's twin stays");
    assert.equal(fits.identical, undefined, 'the identical twin is now report.md');
    const cut = action(low - 1);
    assert.equal(cut.md, v.main, "report.md is main's");
    assert.equal(cut.twin, undefined);
    assert.equal(cut.identical, undefined);
  } finally {
    rmTmp(fixture.root);
  }
});

/** The Get started and Choose buttons (both folds) and a Save button on both pages (the identical fold). */
function savedButtons() {
  const save = (head) => ({
    tag: 'button',
    cls: 'save',
    text: 'Save',
    rect: [800, 500, 60, 30],
    style: { color: head ? '#ff0000' : '#000000' },
  });
  return pagePair((page, head) => ({ 'body > button.save': save(head), ...buttons()(page, head) }), {
    width: 1000,
    height: 600,
  });
}

test('report.identical-folded.md is written only beside both folds, never shipped, and never over a directory', async () => {
  const { collectReportFiles } = await import('../dist/report-publish.js');
  const fixture = savedButtons();
  try {
    const plain = run(fixture, path.join(fixture.root, 'plain'), {});
    assert.deepEqual(headings(plain.md), ['### Get started and Choose buttons', '### Save button']);
    assert.deepEqual(headings(plain.identicalMd), ['### Get started button', '### Save button', '### Choose buttons']);
    const outDir = path.join(fixture.root, 'plain');
    for (const name of ['report.md', 'report.json', 'report.html'])
      assert.equal(
        fs.readFileSync(path.join(outDir, name), 'utf8').includes('report.identical-folded.md'),
        false,
        name,
      );
    const published = collectReportFiles(outDir).map((file) => file.relativePath);
    assert.equal(published.includes('report.identical-folded.md'), false, published.join(', '));
    // A report that does not fold both ways removes a stale identical twin.
    run(fixture, outDir, { foldPages: false });
    assert.equal(fs.existsSync(path.join(outDir, 'report.identical-folded.md')), false);
    // A directory with its name is left alone, and report.md is the identical fold.
    const blocked = path.join(fixture.root, 'blocked');
    fs.mkdirSync(path.join(blocked, 'report.identical-folded.md'), { recursive: true });
    const r = run(fixture, blocked, {});
    assert.equal(r.md, plain.identicalMd);
    assert.equal(r.unfoldedMd, plain.unfoldedMd);
    assert.ok(fs.statSync(path.join(blocked, 'report.identical-folded.md')).isDirectory());
  } finally {
    rmTmp(fixture.root);
  }
});

test('a report.identical-folded.md hard-linked to a file outside the output folder is replaced, never written through', () => {
  const fixture = savedButtons();
  try {
    const outside = path.join(fixture.root, 'outside.txt');
    fs.writeFileSync(outside, 'keep me\n');
    const outDir = path.join(fixture.root, 'linked');
    const twin = path.join(outDir, 'report.identical-folded.md');
    fs.mkdirSync(outDir, { recursive: true });
    fs.linkSync(outside, twin);
    const r = run(fixture, outDir, {});
    assert.equal(fs.readFileSync(outside, 'utf8'), 'keep me\n');
    assert.equal(fs.statSync(twin).nlink, 1);
    assert.ok(r.identicalMd.includes('### Get started button'), r.identicalMd);
    // A later report with no identical twin removes only its own entry, never the outside file.
    fs.rmSync(twin);
    fs.linkSync(outside, twin);
    run(fixture, outDir, { foldPages: false });
    assert.equal(fs.existsSync(twin), false);
    assert.equal(fs.readFileSync(outside, 'utf8'), 'keep me\n');
  } finally {
    rmTmp(fixture.root);
  }
});

test('past a budget both folds fit but the identical fold does not, no identical twin is written or used', async () => {
  const { renderArtifactHtmlChecked } = await import('../dist/report/html.js');
  const fixture = savedButtons();
  try {
    // Unbudgeted, both folds are smaller than the identical fold (one section fewer).
    const full = run(fixture, path.join(fixture.root, 'full'), {});
    assert.ok(Buffer.byteLength(full.md) < Buffer.byteLength(full.identicalMd), 'the fixture: both folds are smaller');
    // A Markdown budget both folds fit exactly: the identical fold is cut, so it is never written.
    const maxReportBytes = Buffer.byteLength(full.md);
    const fits = both(fixture, { maxReportBytes });
    assert.equal(fits.folded.md, full.md, 'report.md has both folds');
    assert.equal(fits.folded.identicalMd, undefined, 'a cut identical fold is never a twin');
    assert.equal(fits.folded.unfoldedMd, fits.unfolded.md, "the unfolded twin is main's report.md");
    // An HTML limit both folds' page is cut at: the fallback is main's, never a cut identical fold.
    const json = fits.folded.json;
    const cut = (text, limit) => {
      try {
        return renderArtifactHtmlChecked(text.replace(/\n$/, ''), {
          outDir: path.join(fixture.root, 'folded'),
          maxBytes: 50_000_000,
          htmlMaxBytes: limit,
          receiptBytes: Buffer.byteLength(text) + Buffer.byteLength(json) + 256,
        }).cut;
      } catch {
        return true;
      }
    };
    let [low, high] = [1000, 1e8];
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (cut(full.md, mid)) low = mid + 1;
      else high = mid;
    }
    const html = both(fixture, { maxReportBytes, htmlMaxBytes: low - 1 });
    assert.equal(html.folded.md, html.unfolded.md, "report.md is main's");
    assert.equal(html.folded.html, html.unfolded.html, "report.html is main's");
    assert.equal(html.folded.identicalMd, undefined);
    assert.equal(html.folded.unfoldedMd, undefined);
    // A directory at the identical twin's path: report.md is still both folds, not a cut identical fold.
    const blocked = path.join(fixture.root, 'blocked');
    fs.mkdirSync(path.join(blocked, 'report.identical-folded.md'), { recursive: true });
    const dir = run(fixture, blocked, { maxReportBytes });
    assert.equal(dir.md, full.md, 'report.md has both folds');
    assert.equal(dir.unfoldedMd, fits.unfolded.md, "the unfolded twin is main's report.md");
    assert.ok(fs.statSync(path.join(blocked, 'report.identical-folded.md')).isDirectory());
  } finally {
    rmTmp(fixture.root);
  }
});

/** main's output for a reference capture (`test/fixtures/fold-elements-main-reference`, from main fc83df69c). */
const mainReference = (name, file) =>
  fs.readFileSync(new URL(`./fixtures/fold-elements-main-reference/${name}/${file}`, import.meta.url), 'utf8');

/** This build's report for a reference capture, in a fresh folder: its folder manifest and report.md files. */
function referenceRun(name) {
  const root = mkTmp();
  const outDir = path.join(root, 'out');
  report({ ...FOLD_ELEMENTS_CAPTURES[name](root), outDir, layout: 'visual-first' });
  const read = (file) => fs.readFileSync(path.join(outDir, file), 'utf8');
  return { root, outDir, files: folderManifest(outDir), asMain: mainLayoutManifest(outDir), read };
}

test('report.identical-folded.md is byte for byte the report.md main writes for the same capture', () => {
  const { root, files, asMain, read } = referenceRun('both-folds');
  try {
    const main = JSON.parse(mainReference('both-folds', 'files.json'));
    // Main's report.md, apart from the folded section's page labels and the order they bring (#1544).
    assert.equal(mainLayout(read('report.identical-folded.md')), mainReference('both-folds', 'report.md'));
    assert.notEqual(read('report.identical-folded.md'), mainReference('both-folds', 'report.md'), 'it is labelled');
    assert.equal(asMain['report.identical-folded.md'], main['report.md']);
    // report.md folds both ways; every other file is main's, byte for byte, and the twin is new.
    assert.deepEqual(headings(read('report.md')), ['### Get started and Choose buttons', '### Save button']);
    assert.deepEqual(Object.keys(files).sort(), [...Object.keys(main), 'report.identical-folded.md'].sort());
    for (const file of Object.keys(main).filter((f) => !['report.md', 'report.html'].includes(f)))
      assert.equal(files[file], main[file], file);
  } finally {
    rmTmp(root);
  }
});

test("with no different-elements fold, the output folder's files and bytes are main's", () => {
  const { root, asMain, read } = referenceRun('no-different-fold');
  try {
    assert.match(read('report.md'), /^_On home @ 1280 and pricing @ 1280_$/m, 'the identical fold is made');
    // Every output is main's, apart from the folded section's page label and the order it brings (#1544).
    assert.deepEqual(asMain, JSON.parse(mainReference('no-different-fold', 'files.json')));
  } finally {
    rmTmp(root);
  }
});
