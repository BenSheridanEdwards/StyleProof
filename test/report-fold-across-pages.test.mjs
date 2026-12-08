import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';

import { generateStructuralStyleMapReportForTesting as report } from '../dist/report.js';
import { reportCommentSummary } from '../dist/report-comment.js';
import { decodeSectionMeta } from '../dist/report/section-meta.js';
import { replaceFile } from '../dist/report/sections.js';

const entryExists = (file) => {
  try {
    fs.lstatSync(file);
    return true;
  } catch {
    return false;
  }
};
import { sha256 } from '../dist/node-util.js';
import { makeMap, pairFixture, solidPng, rmTmp, writeCapture } from './helpers.mjs';
import { stampCertifyingFixture } from './certifying-fixture.mjs';
import { writeFoldReferenceCaptures } from './fold-reference-fixture.mjs';
import { mainLayout } from './fold-main-layout.mjs';

/**
 * Gap 4: a change identical on several pages shows as one section. Every page renders as without
 * folding; only the rendered Markdown (report.md, report.html, the PR comment) is folded. Every
 * test runs the report folded and unfolded (`foldPages: false`, which renders as main does) and
 * checks report.json and the crop files are byte for byte the same.
 */

/**
 * Two pages, home and pricing at 1280px. `elements(page, head)` and `states(page, head)` give each
 * side's map, `metadata(page, head)` its metadata, and `screenshot(page, suffix)` its PNG for each
 * screenshot suffix ('' at rest, '.hover', …) or null.
 */
function pagePair(
  elements,
  {
    states = () => ({}),
    metadata = () => undefined,
    screenshot = (_, suffix) => (suffix ? null : solidPng(400, 300)),
  } = {},
) {
  const side = (page, head) => {
    const map = makeMap({ elements: elements(page, head), states: states(page, head) });
    const meta = metadata(page, head);
    return meta ? { ...map, metadata: meta } : map;
  };
  const fixture = pairFixture({ surface: 'home@1280', before: side('home', false), after: side('home', true) });
  writeCapture(fixture.beforeDir, 'pricing@1280', side('pricing', false), null);
  writeCapture(fixture.afterDir, 'pricing@1280', side('pricing', true), null);
  for (const page of ['home', 'pricing'])
    for (const suffix of ['', '.hover']) {
      const png = screenshot(page, suffix);
      if (png)
        for (const dir of [fixture.beforeDir, fixture.afterDir])
          fs.writeFileSync(path.join(dir, `${page}@1280${suffix}.png`), png);
    }
  return fixture;
}

/** Each page's own change, so the two pages are two change groups. */
const ownChange = (page, head, y = 220) => ({
  [page === 'home' ? 'body > h1' : 'body > p']: {
    tag: page === 'home' ? 'h1' : 'p',
    rect: [20, y, 300, 40],
    style: { 'font-size': head ? '20px' : '16px' },
  },
});

const saveButton = (head, extra = {}) => ({
  tag: 'button',
  cls: 'btn',
  text: 'Save',
  rect: [20, 20, 100, 30],
  style: { color: head ? '#ff0000' : '#000000' },
  ...extra,
});

/** A Save button changed the same way on both pages, plus each page's own change. */
const sharedSave = (page, head) => ({ ...ownChange(page, head), 'body > button': saveButton(head) });

function filesIn(dir) {
  return fs.existsSync(dir)
    ? Object.fromEntries(fs.readdirSync(dir).map((name) => [name, fs.readFileSync(path.join(dir, name))]))
    : {};
}

/** One report run: report.md, report.html, report.json text and every crop file. */
function run(fixture, outDir, options) {
  const result = report({ ...fixture, outDir, layout: 'visual-first', ...options });
  return {
    md: fs.readFileSync(result.reportMdPath, 'utf8'),
    html: fs.readFileSync(path.join(outDir, 'report.html'), 'utf8'),
    json: fs.readFileSync(result.reportJsonPath, 'utf8'),
    crops: filesIn(path.join(outDir, 'crops')),
    // Written beside a folded report.md: the PR comment and report.html fall back to it.
    unfoldedMd: fs.existsSync(path.join(outDir, 'report.unfolded.md'))
      ? fs.readFileSync(path.join(outDir, 'report.unfolded.md'), 'utf8')
      : undefined,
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
const sectionsTitled = (md, title) => md.split(/^### /m).filter((part) => part.startsWith(`${title}\n`));
const BOTH_PAGES = /^_On home @ 1280 and pricing @ 1280_$/m;

test('an identical change on the same elements on two pages is one section counted once', () => {
  const fixture = pagePair(sharedSave);
  try {
    const { folded, unfolded } = both(fixture);
    assert.equal(sectionsTitled(unfolded.md, 'Save button').length, 2, unfolded.md);
    const saves = sectionsTitled(folded.md, 'Save button');
    assert.equal(saves.length, 1, folded.md);
    assert.match(saves[0], /^The Save button changes text colour from black to red\.$/m);
    assert.match(saves[0], BOTH_PAGES);
    assert.match(folded.md, /^\*\*3 changes to review\*\* on `home` and `pricing` at 1280px wide: 3 elements\.$/m);
    assert.match(unfolded.md, /^\*\*4 changes to review\*\* on `home` and `pricing` at 1280px wide: 4 elements\.$/m);
    // report.html and the PR comment are built from the same folded Markdown.
    assert.equal((folded.html.match(/<section class="change"/g) ?? []).length, 3);
    assert.match(folded.html, /<p class="page">On home @ 1280 and pricing @ 1280<\/p>/);
    const comment = reportCommentSummary(folded.md);
    assert.equal(headings(comment).filter((h) => h === '### Save button').length, 1, comment);
    assert.match(comment, /\*\*3 changes to review\*\*/);
    assert.match(comment, BOTH_PAGES);
  } finally {
    rmTmp(fixture.root);
  }
});

test('when nothing folds, report.md and report.html are byte for byte the unfolded ones', () => {
  const fixture = pagePair((page, head) => ({
    ...ownChange(page, head),
    'body > button': saveButton(head, {
      style: { color: head ? (page === 'home' ? '#ff0000' : '#00ff00') : '#000000' },
    }),
  }));
  try {
    const { folded, unfolded } = both(fixture);
    assert.equal(folded.md, unfolded.md);
    assert.equal(folded.html, unfolded.html);
  } finally {
    rmTmp(fixture.root);
  }
});

/** A PNG of random pixels: it does not compress, so its crops are large. */
function noisyPng(width, height, seed = 1) {
  const png = new PNG({ width, height });
  let x = seed;
  for (let i = 0; i < png.data.length; i++) {
    x = (x * 1103515245 + 12345) & 0x7fffffff;
    png.data[i] = i % 4 === 3 ? 255 : x >> 16;
  }
  return PNG.sync.write(png);
}

test('with a tight crop byte limit, the second page whose crop fits keeps its pair', () => {
  // Home's screenshot is noise, so its crop does not fit 2,000 bytes even downscaled; pricing's does.
  const fixture = pagePair(sharedSave, {
    screenshot: (page, suffix) => (suffix ? null : page === 'home' ? noisyPng(400, 300) : solidPng(400, 300)),
  });
  try {
    const { folded } = both(fixture, { maxCropBytes: 2000 });
    const saves = sectionsTitled(folded.md, 'Save button');
    assert.equal(saves.length, 2, folded.md);
    assert.match(
      saves[1],
      /<img src="crops\/pricing-1280-\d+-before\.png"[^>]*> \| <img src="crops\/pricing-1280-\d+-after\.png"/,
      saves[1],
    );
    assert.doesNotMatch(folded.md, BOTH_PAGES);
  } finally {
    rmTmp(fixture.root);
  }
});

/** A screenshot with each box painted `red` (a distinct green per box), on grey. */
function paintedPng(width, height, boxes, red) {
  const png = new PNG({ width, height });
  for (let i = 0; i < png.data.length; i += 4) png.data.set([200, 200, 200, 255], i);
  boxes.forEach(([x, y, w, h], index) => {
    for (let row = y; row < y + h; row++)
      for (let col = x; col < x + w; col++) png.data.set([red, index, 0, 255], (row * width + col) * 4);
  });
  return PNG.sync.write(png);
}

test('a hover-only change keeps the pair of the only page with a hover frame', () => {
  // Two tips that show only on hover, lower down; only pricing has hover screenshots and the hover
  // location maps that say where the tips are then.
  const tips = [1, 2].map((i) => `body > span:nth-child(${i})`);
  const hoverBoxes = tips.map((_, i) => [20 + i * 130, 220, 100, 30]);
  const tipsAt = (boxes) =>
    Object.fromEntries(
      tips.map((p, i) => [p, { tag: 'span', cls: 'tip', text: 'Tip', rect: boxes[i], style: { color: '#000000' } }]),
    );
  const restBoxes = tips.map((_, i) => [20 + i * 130, 20, 100, 30]);
  const fixture = pagePair((page, head) => ({ ...ownChange(page, head, 320), ...tipsAt(restBoxes) }), {
    states: (_, head) =>
      Object.fromEntries(tips.map((p) => [p, { hover: { [p]: { color: head ? '#ff0000' : '#0000ff' } } }])),
    screenshot: (page, suffix) => (suffix ? null : solidPng(400, 400)),
  });
  for (const [dir, red] of [
    [fixture.beforeDir, 30],
    [fixture.afterDir, 150],
  ]) {
    fs.writeFileSync(path.join(dir, 'pricing@1280.hover.png'), paintedPng(400, 400, hoverBoxes, red));
    fs.writeFileSync(
      path.join(dir, 'pricing@1280.hover.json'),
      JSON.stringify(makeMap({ elements: tipsAt(hoverBoxes) })),
    );
  }
  try {
    const { folded } = both(fixture);
    const sections = sectionsTitled(folded.md, 'Tips');
    assert.equal(sections.length, 2, folded.md);
    assert.match(sections[0], /No :hover screenshot/, sections[0]);
    assert.match(
      sections[1],
      /<img src="crops\/pricing-1280-\d+-before\.png"[^>]*> \| <img src="crops\/pricing-1280-\d+-after\.png"/,
      sections[1],
    );
    assert.doesNotMatch(folded.md, BOTH_PAGES);
  } finally {
    rmTmp(fixture.root);
  }
});

test('a page whose head map has a variantKey keeps its variant label on the On line', () => {
  const fixture = pagePair(sharedSave, {
    metadata: (page, head) => (page === 'pricing' && head ? { variantKey: 'menu-open' } : undefined),
  });
  try {
    const { folded, unfolded } = both(fixture);
    assert.match(unfolded.md, /Where: Save button on pricing @ 1280 · variant `menu-open`/, unfolded.md);
    assert.match(folded.md, /^_On home @ 1280 and pricing @ 1280 · variant `menu-open`_$/m, folded.md);
  } finally {
    rmTmp(fixture.root);
  }
});

test('a report.json budget that fits a Change Reach script unit unfolded fits it folded', (t) => {
  // A script change in a real Git history gives report.json a script unit, beside a Save button
  // change that folds across the two pages.
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'fold-reach-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  git('init', '-q');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.test');
  const commit = (text) => {
    fs.writeFileSync(path.join(cwd, 'app.ts'), text);
    git('add', '.');
    git('commit', '-qm', 'fixture');
    return git('rev-parse', 'HEAD');
  };
  const before = "const value = { color: '#ffffff' };";
  const after = "const value = { color: '#fff' };";
  const shas = [commit(before), commit(after)];
  const [beforeDir, afterDir] = ['base', 'head'].map((name, i) => {
    const dir = path.join(cwd, name);
    fs.mkdirSync(dir);
    stampCertifyingFixture(dir, shas[i]);
    return dir;
  });
  const scriptReach = (text, token) => {
    const column = text.indexOf(token);
    return {
      version: 1,
      window: 'navigation',
      status: 'measured',
      projectRootPrefix: '',
      scripts: [
        {
          url: '/app.js',
          status: 'mapped',
          files: [
            {
              source: 'app.ts',
              sourceKey: 'app.ts',
              contentHash: sha256(text),
              encoding: 'line-column-tuples',
              executed: [[1, column, column]],
              unexecuted: [],
              mixed: [],
            },
          ],
        },
      ],
    };
  };
  const png = solidPng(400, 300);
  for (const [dir, head] of [
    [beforeDir, false],
    [afterDir, true],
  ])
    for (const page of ['home', 'pricing'])
      writeCapture(
        dir,
        `${page}@1280`,
        {
          ...makeMap({ elements: sharedSave(page, head) }),
          scriptReach: head ? scriptReach(after, "'#fff'") : scriptReach(before, "'#ffffff'"),
        },
        png,
      );
  const fixture = { root: cwd, beforeDir, afterDir };
  // Script changes are read from the Git history the captures came from.
  const previous = process.cwd();
  process.chdir(cwd);
  try {
    const uncapped = run(fixture, path.join(cwd, 'uncapped'), { foldPages: false });
    const reach = JSON.parse(uncapped.json).reach;
    assert.equal(reach.scripts.length, 2, JSON.stringify(reach));
    // A tight budget at which main's report.json still lists both script units: the first, in steps
    // of 25 bytes from the uncapped size, where the unfolded report does.
    const listed = (maxJsonBytes) =>
      JSON.parse(run(fixture, path.join(cwd, `probe-${maxJsonBytes}`), { foldPages: false, maxJsonBytes }).json).reach
        .scripts.length;
    let maxJsonBytes = Buffer.byteLength(uncapped.json);
    while (listed(maxJsonBytes) < 2 && maxJsonBytes < Buffer.byteLength(uncapped.json) + 1000) maxJsonBytes += 25;
    const { folded, unfolded } = both(fixture, { maxJsonBytes });
    assert.equal(JSON.parse(unfolded.json).reach.scripts.length, 2, 'the budget fits both units unfolded');
    assert.equal(sectionsTitled(folded.md, 'Save button').length, 1, folded.md);
    assert.equal(JSON.parse(folded.json).reach.scripts.length, 2);
  } finally {
    process.chdir(previous);
  }
});

/** report.md's change sections, in order: each from its heading to its section end. */
function sectionTexts(md) {
  const lines = md.split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith('### ')) continue;
    const end = lines.indexOf('<!-- styleproof-section-end -->', i);
    if (end < 0) continue;
    out.push(lines.slice(i, end + 1));
    i = end;
  }
  return out;
}

/** A section without its page label, crop file names and section id: what two pages' copies share. */
function masked(lines, page) {
  return lines
    .map((line) => {
      if (!line.startsWith('<!-- styleproof-section ')) return line.split(page).join('PAGE');
      const meta = decodeSectionMeta(line);
      return JSON.stringify([meta.paths, meta.more, meta.pairs.map((p) => [p.state, p.width, p.height, p.what])]);
    })
    .map((line) => line.replace(/crops\/[^"')\s|]+/g, 'crops/*'))
    .join('\n');
}

const ON_LINE = /^_On (.+)_$/;
const WHERE_CAPTION = /<sub>Where: .+ on (.+?)(?: before the change)?<\/sub>$/;

/**
 * Expand each folded section back into one section per page its "On" line names: the first page
 * gets the section without the folded "On" line, exactly; each other page gets it with that page's
 * label (compared masked, since crop file names differ per page).
 */
function unfold(md) {
  return sectionTexts(md).flatMap((lines) => {
    const on = lines.findIndex((line) => ON_LINE.test(line));
    const where = lines.findLastIndex((line) => WHERE_CAPTION.test(line));
    const pages = on >= 0 ? ON_LINE.exec(lines[on])[1].split(/ and |, /) : [];
    if (pages.length < 2) return [{ exact: lines.join('\n') }];
    const first =
      where >= 0 && where < on
        ? [...lines.slice(0, on - 1), ...lines.slice(on + 1)]
        : lines.map((line, i) => (i === on ? `_On ${pages[0]}_` : line));
    return pages.map((page, i) =>
      i === 0 ? { exact: first.join('\n') } : { page, masked: masked(first, pages[0]).split('PAGE').join(page) },
    );
  });
}

/** Every unfolded section matches one expanded section, and none is left over. */
function assertUnfoldsToMain(folded, unfolded) {
  const expanded = unfold(folded);
  const main = sectionTexts(unfolded);
  assert.equal(expanded.length, main.length, `${expanded.length} expanded vs ${main.length} unfolded`);
  for (const lines of main) {
    const text = lines.join('\n');
    const at = expanded.findIndex(
      (e) => e.exact === text || (e.page && e.masked === masked(lines, e.page).split('PAGE').join(e.page)),
    );
    assert.ok(at >= 0, `no expanded section matches:\n${text}`);
    expanded.splice(at, 1);
  }
}

test('unfolding each folded section per page gives back the unfolded sections', () => {
  for (const options of [
    {},
    { metadata: (page, head) => (page === 'pricing' && head ? { variantKey: 'menu-open' } : undefined) },
    { screenshot: () => null },
  ]) {
    const fixture = pagePair(sharedSave, options);
    try {
      const { folded, unfolded } = both(fixture);
      assert.notEqual(folded.md, unfolded.md, 'the fixture folds');
      // Unfolded from main's layout: the page labels (#1544) are checked in report-fold-page-labels.
      assertUnfoldsToMain(mainLayout(folded.md), unfolded.md);
    } finally {
      rmTmp(fixture.root);
    }
  }
});

/** The sections titled `title` stay one per page: two sections and no "On" line naming both. */
function assertApart(fixture, title, options = {}) {
  const { folded, unfolded } = both(fixture, options);
  assert.equal(sectionsTitled(folded.md, title).length, 2, folded.md);
  assert.doesNotMatch(folded.md, BOTH_PAGES);
  return { folded, unfolded };
}

const PADDING_SIDES = ['top', 'right', 'bottom', 'left'];
const paddingFrom = (sides, head) =>
  Object.fromEntries(sides.map((side) => [`padding-${side}`, head ? '16px' : '8px']));

test('a change whose values differ between pages stays one section per page', () => {
  const fixture = pagePair((page, head) => ({
    ...ownChange(page, head),
    'body > button': saveButton(head, {
      style: { color: head ? (page === 'home' ? '#ff0000' : '#00ff00') : '#000000' },
    }),
  }));
  try {
    assertApart(fixture, 'Save button');
  } finally {
    rmTmp(fixture.root);
  }
});

test('the same padding from four longhands on one page and eight on the other stays apart', () => {
  const logical = ['block-start', 'block-end', 'inline-start', 'inline-end'];
  const fixture = pagePair((page, head) => ({
    ...ownChange(page, head),
    'body > button': saveButton(head, {
      style: paddingFrom(page === 'home' ? PADDING_SIDES : [...PADDING_SIDES, ...logical], head),
    }),
  }));
  try {
    const { folded } = assertApart(fixture, 'Save button');
    assert.match(folded.md, /^\| `padding` \(4 longhands\) \|/m);
    assert.match(folded.md, /^\| `padding` \(8 longhands\) \|/m);
  } finally {
    rmTmp(fixture.root);
  }
});

test('the same padding row from a different fifth longhand on each page stays apart', () => {
  // Both render `padding` (5 longhands); the fifth is inline-start on home, block-start on pricing.
  const fixture = pagePair((page, head) => ({
    ...ownChange(page, head),
    'body > button': saveButton(head, {
      style: paddingFrom([...PADDING_SIDES, page === 'home' ? 'inline-start' : 'block-start'], head),
    }),
  }));
  try {
    const { folded } = assertApart(fixture, 'Save button');
    assert.equal((folded.md.match(/^\| `padding` \(5 longhands\) \|/gm) ?? []).length, 2);
  } finally {
    rmTmp(fixture.root);
  }
});

/** Two "More" buttons and two panels; `owner(page, panel)` is the button whose hover recolours it. */
function triggerPages(owner) {
  const buttons = [1, 2].map((i) => `body > button:nth-child(${i})`);
  const panels = [3, 4].map((i) => `body > div:nth-child(${i})`);
  return pagePair(
    (page, head) => ({
      ...ownChange(page, head, 260),
      ...Object.fromEntries(
        buttons.map((p, i) => [p, { tag: 'button', cls: 'btn', text: 'More', rect: [20 + i * 120, 20, 100, 30] }]),
      ),
      ...Object.fromEntries(
        panels.map((p, i) => [
          p,
          { tag: 'div', cls: 'panel', rect: [20 + i * 160, 80, 150, 80], style: { color: '#000000' } },
        ]),
      ),
    }),
    {
      states: (page, head) => {
        const states = {};
        panels.forEach((panel, i) => {
          const by = buttons[owner(page, i)];
          if (by === undefined) return;
          states[by] = { hover: { ...(states[by]?.hover ?? {}), [panel]: { color: head ? '#ff0000' : '#0000ff' } } };
        });
        return states;
      },
    },
  );
}

test('the same panel change made by hovering a different button on each page stays apart', () => {
  // Only the first panel changes: by the first button on home, by the second on pricing.
  const fixture = triggerPages((page, panel) => (panel === 0 ? (page === 'home' ? 0 : 1) : undefined));
  try {
    assertApart(fixture, 'Panel');
  } finally {
    rmTmp(fixture.root);
  }
});

test('swapped trigger and target pairs stay apart', () => {
  // On home each button recolours its own panel; on pricing each recolours the other one.
  const fixture = triggerPages((page, panel) => (page === 'home' ? panel : 1 - panel));
  try {
    assertApart(fixture, 'Panels');
  } finally {
    rmTmp(fixture.root);
  }
});

test('the same card on two pages folds and keeps each page\'s "1 of 2" count', () => {
  // Two cards per page: the same Alpha card changes; the unchanged one is Beta on home, Gamma on pricing.
  const fixture = pagePair((page, head) => ({
    ...ownChange(page, head),
    'body > div:nth-child(1)': {
      tag: 'div',
      cls: 'card',
      text: 'Alpha',
      rect: [20, 20, 150, 80],
      style: { padding: head ? '16px' : '8px' },
    },
    'body > div:nth-child(2)': {
      tag: 'div',
      cls: 'card',
      text: page === 'home' ? 'Beta' : 'Gamma',
      rect: [200, 20, 150, 80],
      style: { padding: '8px' },
    },
  }));
  try {
    const { folded } = both(fixture);
    const cards = sectionsTitled(folded.md, 'Card');
    assert.equal(cards.length, 1, folded.md);
    assert.match(cards[0], /^1 of 2 cards \(Alpha\) changes padding from `8px` to `16px`\./m, cards[0]);
    assert.match(cards[0], BOTH_PAGES);
  } finally {
    rmTmp(fixture.root);
  }
});

test('a copy past its page crop limit stays apart from one whose page shows its crop', () => {
  // With one crop per page, the Save button is second on home (no crop) and first on pricing.
  const fixture = pagePair((page, head) => ({
    ...ownChange(page, head, page === 'home' ? 10 : 220),
    'body > button': saveButton(head, { rect: [20, page === 'home' ? 120 : 20, 100, 30] }),
  }));
  try {
    const { folded } = assertApart(fixture, 'Save button', { maxCrops: 1 });
    assert.match(sectionsTitled(folded.md, 'Save button')[1], /<img src="crops\/pricing-1280-\d+-before\.png"/);
  } finally {
    rmTmp(fixture.root);
  }
});

test('past the Markdown budget a page whose sections all folded keeps its summary line', () => {
  // Pricing's only change is the Save button, folded into home's block; the budget cuts that block.
  const fixture = pagePair((page, head) => ({
    ...(page === 'home' ? ownChange(page, head) : {}),
    'body > button': saveButton(head),
  }));
  try {
    const full = both(fixture).folded.md;
    assert.equal(sectionsTitled(full, 'Save button').length, 1, full);
    assert.match(full, BOTH_PAGES);
    const { folded } = both(fixture, { maxReportBytes: 1400, nameRecoveryDirs: false });
    assert.doesNotMatch(folded.md, /^### /m, folded.md);
    assert.match(folded.md, /^- `home@1280` · 2 change\(s\)/m, folded.md);
    assert.match(folded.md, /^- `pricing@1280` · 1 change\(s\)/m, folded.md);
  } finally {
    rmTmp(fixture.root);
  }
});

test('past the Markdown budget a page with a section folded into a cut block keeps its line', () => {
  const fixture = pagePair(sharedSave);
  try {
    const { folded } = both(fixture, { maxReportBytes: 1400, nameRecoveryDirs: false });
    assert.doesNotMatch(folded.md, /^### /m, folded.md);
    assert.match(folded.md, /^- `home@1280` · 2 change\(s\)/m, folded.md);
    assert.match(folded.md, /^- `pricing@1280` · 2 change\(s\)/m, folded.md);
  } finally {
    rmTmp(fixture.root);
  }
});

test('an extra "Also in view" entry naming a section that stays shown does not keep copies apart', () => {
  // Pricing's paragraph changes inside the Save button's crop; home's heading is out of it.
  const fixture = pagePair((page, head) => ({
    ...ownChange(page, head, page === 'home' ? 240 : 70),
    'body > button': saveButton(head),
  }));
  try {
    const { folded, unfolded } = both(fixture);
    const pricingSave = sectionsTitled(unfolded.md, 'Save button')[1];
    assert.match(pricingSave, /^Also in view: `p` \(Paragraph\)$/m, pricingSave);
    assert.doesNotMatch(sectionsTitled(unfolded.md, 'Save button')[0], /^Also in view:/m);
    const saves = sectionsTitled(folded.md, 'Save button');
    assert.equal(saves.length, 1, folded.md);
    assert.match(saves[0], BOTH_PAGES);
    assert.equal(sectionsTitled(folded.md, 'Paragraph').length, 1, 'the named section stays shown');
  } finally {
    rmTmp(fixture.root);
  }
});

test('an extra "Also in view" entry naming a section folded away keeps the copies apart', () => {
  // One crop per page: the Save button (first) gets it. The X marker (second) has no crop on either
  // page, so its two copies fold; it sits inside the Save crop on pricing only, so pricing's Save
  // copy names a section that is folded away.
  const fixture = pagePair((page, head) => ({
    ...ownChange(page, head, 300),
    'body > button': saveButton(head),
    'body > i': {
      tag: 'i',
      cls: 'marker',
      rect: [200, page === 'home' ? 250 : 60, 20, 20],
      style: { color: head ? '#ff0000' : '#000000' },
    },
  }));
  try {
    const { folded, unfolded } = both(fixture, { maxCrops: 1 });
    assert.match(sectionsTitled(unfolded.md, 'Save button')[1], /^Also in view: `i\.marker` \(Marker\)$/m, unfolded.md);
    assert.equal(sectionsTitled(folded.md, 'Marker').length, 1, folded.md);
    assert.equal(sectionsTitled(folded.md, 'Save button').length, 2, folded.md);
  } finally {
    rmTmp(fixture.root);
  }
});

test('the "Also in view" rule: an extra entry is ignored only when the one section it names stays shown', async () => {
  const { extrasStayShown } = await import('../dist/report/fold.js');
  const page = [
    { title: 'Paragraph', folded: false },
    { title: 'Marker', folded: true },
    { title: 'Twin', folded: false },
    { title: 'Twin', folded: false },
  ];
  assert.equal(extrasStayShown([], page), true);
  assert.equal(extrasStayShown(['`p` (Paragraph)'], page), true);
  assert.equal(extrasStayShown(['`i.marker` (Marker)'], page), false);
  assert.equal(extrasStayShown(['`p` (Paragraph)', '`i.marker` (Marker)'], page), false);
  assert.equal(extrasStayShown(['`b` (Twin)'], page), false, 'two sections share the title');
  assert.equal(extrasStayShown(['`q` (Missing)'], page), false, 'no section has the title');
  assert.equal(extrasStayShown(['`q` (another section)'], page), false);
});

test('the legacy layout keeps one block per page and is not folded', () => {
  const fixture = pagePair(sharedSave);
  try {
    const out = (name, options) =>
      fs.readFileSync(report({ ...fixture, outDir: path.join(fixture.root, name), ...options }).reportMdPath, 'utf8');
    const legacy = out('legacy', { layout: 'legacy' });
    assert.equal(legacy, out('legacy-unfolded', { layout: 'legacy', foldPages: false }));
    assert.equal((legacy.match(/^### `button\.btn` · 1 element restyled$/gm) ?? []).length, 2, legacy);
    assert.doesNotMatch(legacy, /^_On /m);
  } finally {
    rmTmp(fixture.root);
  }
});

test('text that looks like a crop path is compared, not masked', () => {
  // The same button path on both pages, labelled "Open crops/red" on home and "Open crops/blue" on
  // pricing; no screenshots, so only the heading and sentence carry the label.
  const fixture = pagePair(
    (page, head) => ({
      ...ownChange(page, head),
      'body > button': saveButton(head, { text: page === 'home' ? 'Open crops/red' : 'Open crops/blue' }),
    }),
    { screenshot: () => null },
  );
  try {
    const { folded } = both(fixture);
    assert.equal(sectionsTitled(folded.md, 'Open crops/red button').length, 1, folded.md);
    assert.equal(sectionsTitled(folded.md, 'Open crops/blue button').length, 1, folded.md);
    assert.doesNotMatch(folded.md, BOTH_PAGES);
  } finally {
    rmTmp(fixture.root);
  }
});

test('the missing-crop count counts a folded section once', () => {
  // One crop per page: each page's own change (at the top) gets it, so the Save button below has
  // none on either page, and its two cropless copies fold.
  const fixture = pagePair((page, head) => ({
    ...ownChange(page, head, 10),
    'body > button': saveButton(head, { rect: [20, 200, 100, 30] }),
  }));
  try {
    const { folded, unfolded } = both(fixture, { maxCrops: 1 });
    assert.match(unfolded.md, /^✂️ \*\*2 changes are missing crops\*\*/m, unfolded.md);
    assert.equal(sectionsTitled(folded.md, 'Save button').length, 1, folded.md);
    assert.match(folded.md, /^\*\*3 changes to review\*\*/m);
    assert.match(folded.md, /^✂️ \*\*1 change is missing crops\*\*, .*\(1 on `?home/m, folded.md);
    assert.match(folded.md, /It is still listed and counted/);
  } finally {
    rmTmp(fixture.root);
  }
});

test("the downscaled-crop count leaves out a folded copy's crops", () => {
  // Large, incompressible screenshots: each crop is halved to fit the per-file limit. One crop per
  // page goes to the Save button (first), which folds; each page's own change gets none.
  const fixture = pagePair(
    (page, head) => ({
      ...ownChange(page, head, 700),
      'body > button': saveButton(head, { rect: [20, 20, 760, 560] }),
    }),
    { screenshot: (page, suffix) => (suffix ? null : noisyPng(800, 800, page === 'home' ? 1 : 2)) },
  );
  try {
    const { folded, unfolded } = both(fixture, { maxCrops: 1, maxCropBytes: 20_000_000 });
    const count = (md) => Number(/^_(\d+) crop\(s\) downscaled/m.exec(md)?.[1] ?? 0);
    assert.equal(sectionsTitled(folded.md, 'Save button').length, 1, folded.md);
    assert.ok(count(folded.md) > 0, folded.md);
    assert.equal(count(unfolded.md), 2 * count(folded.md), unfolded.md);
  } finally {
    rmTmp(fixture.root);
  }
});

test('copies whose whole-page evidence differs stay apart', () => {
  // The Save button is hidden, so neither page has a crop; only the whole-page pair is shown, and
  // pricing's page is twice as tall as home's.
  const fixture = pagePair(
    (page, head) => ({
      ...ownChange(page, head),
      'body > button': saveButton(head, { style: { color: head ? '#ff0000' : '#000000', display: 'none' } }),
    }),
    { screenshot: (page, suffix) => (suffix ? null : solidPng(400, page === 'home' ? 300 : 600)) },
  );
  try {
    const { folded, unfolded } = both(fixture);
    const pages = (md) =>
      sectionsTitled(md, 'Save button').map((s) => decodeSectionMeta(s.split('\n')[1]).pages.map((p) => p.height));
    assert.deepEqual(pages(unfolded.md), [[300], [600]], unfolded.md);
    assert.deepEqual(pages(folded.md), [[300], [600]], folded.md);
  } finally {
    rmTmp(fixture.root);
  }
});

/** The smallest byte budget at which `shows(md)` holds for the report run with `options`. */
function smallestBudget(fixture, options, shows, [low, high] = [500, 20_000]) {
  let n = 0;
  const md = (maxReportBytes) =>
    run(fixture, path.join(fixture.root, `budget-${n++}`), { ...options, maxReportBytes }).md;
  assert.ok(shows(md(high)), 'the content shows at the largest budget');
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (shows(md(mid))) high = mid;
    else low = mid + 1;
  }
  return low;
}

/** Each page's section headings, from an unfolded report with no byte budget, by summary key. */
function pageHeadings(fixture) {
  const md = run(fixture, path.join(fixture.root, 'unbudgeted'), { foldPages: false }).md;
  const byPage = {};
  for (const lines of sectionTexts(md)) {
    const page = lines.map((line) => WHERE_CAPTION.exec(line)?.[1] ?? ON_LINE.exec(line)?.[1]).find(Boolean);
    const key = page.replace(' @ ', '@');
    (byPage[key] ??= []).push(lines[0]);
  }
  return byPage;
}

/**
 * Every heading and page the unfolded report shows is still in the folded report: each heading,
 * and each page's summary line, or else that page's own sections in full.
 */
function assertNothingHidden(folded, unfolded, pages) {
  for (const heading of headings(unfolded))
    assert.ok(headings(folded).includes(heading), `${heading} hidden:\n${folded}`);
  for (const line of unfolded.match(/^- `[^`]+`.*$/gm) ?? []) {
    const key = /^- `([^`]+)`/.exec(line)[1];
    const inFull = (pages[key] ?? []).every((heading) => headings(folded).includes(heading));
    assert.ok(folded.includes(line) || (pages[key] && inFull), `${line} hidden:\n${folded}`);
  }
}

test("a fold that would push the first page's block past the byte budget is not made", () => {
  // The "On" line makes home's block longer: just above the smallest budget that shows home's block
  // in full unfolded, the folded block would not fit.
  const fixture = pagePair(sharedSave);
  try {
    const shown = smallestBudget(fixture, { foldPages: false }, (md) => /^### Heading$/m.test(md));
    const pages = pageHeadings(fixture);
    for (const maxReportBytes of [shown, shown + 10, shown + 25, shown + 40]) {
      const { folded, unfolded } = both(fixture, { maxReportBytes });
      assert.match(unfolded.md, /^### Heading$/m);
      assertNothingHidden(folded.md, unfolded.md, pages);
    }
  } finally {
    rmTmp(fixture.root);
  }
});

test('a fold that set aside an "Also in view" entry is not made when the named section is cut', () => {
  // Pricing's Save copy names its Paragraph in "Also in view". At every budget that shows home's
  // block in full but not pricing's, the Paragraph is not shown, so the entry cannot be set aside.
  const fixture = pagePair((page, head) => ({
    ...ownChange(page, head, page === 'home' ? 240 : 70),
    'body > button': saveButton(head),
  }));
  try {
    // From the smallest budget that shows home's block in full to the one that shows pricing's.
    const home = smallestBudget(fixture, { foldPages: false }, (md) => /^### Save button$/m.test(md));
    const pricing = smallestBudget(fixture, { foldPages: false }, (md) => /^### Paragraph$/m.test(md));
    const pages = pageHeadings(fixture);
    const step = Math.max(25, Math.floor((pricing - home) / 12));
    const runs = [];
    for (let maxReportBytes = home; maxReportBytes <= pricing + step; maxReportBytes += step)
      runs.push({ maxReportBytes, ...both(fixture, { maxReportBytes }) });
    for (const { maxReportBytes, folded } of runs)
      if (BOTH_PAGES.test(folded.md)) assert.match(folded.md, /^### Paragraph$/m, `${maxReportBytes}:\n${folded.md}`);
    for (const { folded, unfolded } of runs) assertNothingHidden(folded.md, unfolded.md, pages);
  } finally {
    rmTmp(fixture.root);
  }
});

test('an "Also in view" entry the later copy lists more often is an extra entry', () => {
  // Two marker sections share the title "Marker": home's Save crop shows one, pricing's shows both.
  const fixture = pagePair((page, head) => ({
    ...ownChange(page, head, 270),
    'body > button': saveButton(head),
    'body > i:nth-child(3)': {
      tag: 'i',
      cls: 'marker',
      rect: [200, 60, 20, 20],
      style: { color: head ? '#ff0000' : '#000000' },
    },
    'body > i:nth-child(4)': {
      tag: 'i',
      cls: 'marker',
      rect: [240, page === 'home' ? 250 : 90, 20, 20],
      style: { padding: head ? '4px' : '2px' },
    },
  }));
  try {
    const { folded, unfolded } = both(fixture);
    const [home, pricing] = sectionsTitled(unfolded.md, 'Save button');
    assert.match(home, /^Also in view: `i\.marker` \(Marker\)$/m, home);
    assert.match(pricing, /^Also in view: `i\.marker` \(Marker\), `i\.marker` \(Marker\)$/m, pricing);
    assert.equal(sectionsTitled(folded.md, 'Save button').length, 2, folded.md);
  } finally {
    rmTmp(fixture.root);
  }
});

test("unfolded output is main's own: byte for byte what a build of main 7d795f58a wrote", () => {
  // An independent reference: a shared regression in the folded and unfolded runs cannot pass here.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fold-reference-'));
  try {
    const captures = writeFoldReferenceCaptures(root);
    const reference = (name) => fs.readFileSync(new URL(`./fixtures/fold-main-reference/${name}`, import.meta.url));
    const out = (name, options) => {
      const outDir = path.join(root, name);
      report({ ...captures, outDir, layout: 'visual-first', ...options });
      return (file) => fs.readFileSync(path.join(outDir, file));
    };
    const unfolded = out('unfolded', { foldPages: false });
    const folded = out('folded', {});
    for (const file of ['report.md', 'report.html', 'report.json'])
      assert.ok(unfolded(file).equals(reference(file)), `${file} differs from main's`);
    assert.ok(folded('report.json').equals(reference('report.json')), "folded report.json differs from main's");
    assert.match(folded('report.md').toString(), BOTH_PAGES);
  } finally {
    rmTmp(root);
  }
});

/** Pages `names` at 1280px, each with its own change first and the same Save button change second. */
function savePages(names, screenshot = () => solidPng(400, 300)) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fold-pages-'));
  const fixture = { root, beforeDir: path.join(root, 'before'), afterDir: path.join(root, 'after') };
  names.forEach((name, i) => {
    const page = (head) =>
      makeMap({
        elements: {
          [`body > h${(i % 6) + 1}`]: {
            tag: `h${(i % 6) + 1}`,
            rect: [20, 10, 300, 40],
            style: { 'font-size': head ? `${20 + i}px` : '16px' },
          },
          'body > button': saveButton(head, { rect: [20, 200, 100, 30] }),
        },
      });
    writeCapture(fixture.beforeDir, `${name}@1280`, page(false), screenshot(name));
    writeCapture(fixture.afterDir, `${name}@1280`, page(true), screenshot(name));
  });
  return fixture;
}

test('the missing-crop line names every page a folded section is on', () => {
  // One crop per page goes to each page's own change, so the Save button has none on all four; the
  // budget leaves no room for any page block or summary line, so only the missing-crop line names them.
  const pages = ['alpha', 'beta', 'gamma', 'delta'];
  const fixture = savePages(pages);
  try {
    const full = both(fixture, { maxCrops: 1 });
    assert.equal(sectionsTitled(full.folded.md, 'Save button').length, 1, full.folded.md);
    assert.match(full.folded.md, /^✂️ \*\*1 change is missing crops\*\*/m, full.folded.md);
    assert.match(full.unfolded.md, /^✂️ \*\*4 changes are missing crops\*\*/m, full.unfolded.md);
    const { folded, unfolded } = both(fixture, { maxCrops: 1, maxReportBytes: 800 });
    assert.doesNotMatch(unfolded.md, /^- `/m, 'no page summary line fits');
    for (const page of pages) {
      assert.match(unfolded.md, new RegExp(`\`${page} @ 1280\``), unfolded.md);
      assert.match(folded.md, new RegExp(`\`${page} @ 1280\``), folded.md);
    }
  } finally {
    rmTmp(fixture.root);
  }
});

test('the PR comment keeps every section its unfolded version shows at the same budget', () => {
  const fixture = pagePair(sharedSave);
  try {
    const { folded, unfolded } = both(fixture);
    assert.equal(folded.unfoldedMd, unfolded.md, 'report.unfolded.md is the unfolded report.md');
    const shows = (comment) => /^### Heading$/m.test(comment);
    // The smallest comment budget at which the unfolded comment shows the Heading.
    let [low, high] = [100, 20_000];
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (shows(reportCommentSummary(unfolded.md, { maxChars: mid }))) high = mid;
      else low = mid + 1;
    }
    const maxChars = low;
    // The folded comment alone cuts the Heading there: the longer "On" line pushes it past the cutoff.
    assert.ok(!shows(reportCommentSummary(folded.md, { maxChars })), 'the folded comment alone loses the Heading');
    const comment = reportCommentSummary(folded.md, { maxChars, unfolded: folded.unfoldedMd });
    assert.match(comment, /^### Heading$/m, comment);
    assert.match(comment, /^### Save button$/m, comment);
    // With room for everything, the folded comment is kept.
    assert.equal(reportCommentSummary(folded.md, { unfolded: folded.unfoldedMd }), reportCommentSummary(folded.md));
  } finally {
    rmTmp(fixture.root);
  }
});

/**
 * The rule for every output cut to a budget: it is either the folded output with nothing cut (byte for
 * byte the folded output with no budget at all), or byte for byte the unfolded output with the same
 * budget, which is main's.
 */
function assertFoldedWholeOrUnfolded(output, whole, unfolded, what) {
  assert.ok(output === whole || output === unfolded, `${what}: neither the whole folded output nor the unfolded one`);
}

test('at every Markdown, HTML and comment budget, each output is whole and folded, or the unfolded one', () => {
  const cases = [
    { fixture: () => pagePair(sharedSave) },
    {
      fixture: () =>
        pagePair((page, head) => ({
          ...ownChange(page, head, page === 'home' ? 240 : 70),
          'body > button': saveButton(head),
        })),
    },
    { fixture: () => savePages(['alpha', 'beta', 'gamma', 'delta']), options: { maxCrops: 1 } },
  ];
  for (const { fixture: make, options = {} } of cases) {
    const fixture = make();
    try {
      const whole = run(fixture, path.join(fixture.root, 'whole'), options);
      assert.ok(whole.unfoldedMd, 'the fixture folds');
      const wholeComment = reportCommentSummary(whole.md, { maxChars: Infinity });
      const size = Buffer.byteLength(whole.unfoldedMd);
      // Each Markdown budget with no HTML limit, and with one byte too few for the whole folded HTML.
      const htmlLimits = [undefined, Buffer.byteLength(whole.html) - 1];
      for (let step = 0; step <= 20; step++) {
        const maxReportBytes = Math.round(600 + ((size + 200 - 600) * (step >> 1)) / 10);
        const htmlMaxBytes = htmlLimits[step % 2];
        const { folded, unfolded } = both(fixture, { ...options, maxReportBytes, htmlMaxBytes });
        const what = `report.md at ${maxReportBytes}, HTML limit ${htmlMaxBytes ?? 'none'}`;
        // The artifact pair folds together or not at all.
        assert.ok(
          (folded.md === whole.md && folded.html === whole.html) ||
            (folded.md === unfolded.md && folded.html === unfolded.html),
          `${what}: report.md and report.html are neither both whole and folded nor both main's`,
        );
        if (folded.md === unfolded.md) assert.equal(folded.unfoldedMd, undefined, `${what}: no twin when unfolded`);
        else assert.equal(folded.unfoldedMd, unfolded.md, `${what}: the twin is the unfolded report.md`);
        for (let chars = 300; chars <= wholeComment.length + 400; chars += 250) {
          const comment = reportCommentSummary(folded.md, { maxChars: chars, unfolded: folded.unfoldedMd });
          const main = reportCommentSummary(unfolded.md, { maxChars: chars });
          assertFoldedWholeOrUnfolded(comment, wholeComment, main, `comment at ${chars} chars, ${what}`);
        }
      }
    } finally {
      rmTmp(fixture.root);
    }
  }
});

test('a folded report.html over its byte limit falls back to the unfolded one instead of failing', async () => {
  // At this Markdown budget the folded HTML is larger than the unfolded HTML: the first page is
  // shown in full with its "On" line while the second keeps its summary line.
  const { renderArtifactHtmlChecked, renderReportHtml } = await import('../dist/report/html.js');
  const { artifactHtml } = await import('../dist/report/sections.js');
  const fixture = pagePair(sharedSave, { screenshot: () => null });
  try {
    const maxReportBytes = 1950;
    const plain = run(fixture, path.join(fixture.root, 'plain'), { foldPages: false, maxReportBytes });
    assert.match(plain.md, /<!-- styleproof-section compact -->/, 'the Markdown budget cuts the report');
    // The smallest HTML limit the unfolded report.md fits (compacted); the folded one needs more.
    const outDir = path.join(fixture.root, 'plain');
    const fits = (maxBytes) => {
      try {
        renderReportHtml(plain.md, { outDir, maxBytes });
        return true;
      } catch {
        return false;
      }
    };
    let [low, high] = [100, 100_000];
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (fits(mid)) high = mid;
      else low = mid + 1;
    }
    const htmlMaxBytes = low + 5;
    // Through generateStyleMapReport: no error, and the unfolded HTML.
    const { folded, unfolded } = both(fixture, { maxReportBytes, htmlMaxBytes });
    assert.equal(folded.html, unfolded.html);
    // Through the Action's re-render: a folded report.md whose HTML cannot fit, beside its twin.
    const render = (text) => {
      const rendered = renderArtifactHtmlChecked(text, {
        outDir,
        maxBytes: htmlMaxBytes,
        htmlMaxBytes,
        receiptBytes: 0,
      });
      return { text: rendered.html, cut: rendered.cut };
    };
    const longer = `${plain.md}\n_On ${'a-page-with-a-long-name @ 1280 and '.repeat(40)}home @ 1280_\n`;
    const cutOrThrows = () => {
      try {
        return render(longer).cut;
      } catch {
        return true;
      }
    };
    assert.ok(cutOrThrows(), 'the longer report.md does not fit whole');
    // The longer report.md on disk beside its twin: report.md becomes the twin, the twin goes.
    const files = {
      md: path.join(fixture.root, 'pair.md'),
      twin: path.join(fixture.root, 'pair.unfolded.md'),
      html: path.join(fixture.root, 'pair.html'),
    };
    fs.writeFileSync(files.md, longer);
    fs.writeFileSync(files.twin, plain.md);
    assert.equal(artifactHtml(render, files, longer, plain.md), render(plain.md).text);
    assert.equal(fs.readFileSync(files.md, 'utf8'), plain.md);
    assert.equal(fs.existsSync(files.twin), false);
  } finally {
    rmTmp(fixture.root);
  }
});

test('two sections that share a title: a comment budget that cuts gives the unfolded comment', () => {
  // A colour change and a font-size change, both titled "Save button", on both pages.
  const fixture = pagePair((page, head) => ({
    ...ownChange(page, head, 260),
    'body > button:nth-child(1)': saveButton(head),
    'body > button:nth-child(2)': saveButton(head, {
      rect: [20, 140, 100, 30],
      style: { 'font-size': head ? '20px' : '16px' },
    }),
  }));
  try {
    const { folded, unfolded } = both(fixture);
    assert.equal(folded.unfoldedMd, unfolded.md);
    // The smallest comment budget at which the unfolded comment shows the font-size change.
    const shows = (comment) => comment.includes('`20px`');
    let [low, high] = [100, 20_000];
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (shows(reportCommentSummary(unfolded.md, { maxChars: mid }))) high = mid;
      else low = mid + 1;
    }
    assert.ok(!shows(reportCommentSummary(folded.md, { maxChars: low })), 'the folded comment alone loses it');
    const comment = reportCommentSummary(folded.md, { maxChars: low, unfolded: folded.unfoldedMd });
    assert.equal(comment, reportCommentSummary(unfolded.md, { maxChars: low }));
  } finally {
    rmTmp(fixture.root);
  }
});

test('pages whose names contain one another: a budget that cuts gives the unfolded output', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fold-new-home-'));
  const fixture = { root, beforeDir: path.join(root, 'before'), afterDir: path.join(root, 'after') };
  for (const [i, name] of ['home', 'new-home'].entries()) {
    const page = (head) =>
      makeMap({
        elements: { ...ownChange(i ? 'pricing' : 'home', head), 'body > button': saveButton(head) },
      });
    writeCapture(fixture.beforeDir, `${name}@1280`, page(false), solidPng(400, 300));
    writeCapture(fixture.afterDir, `${name}@1280`, page(true), solidPng(400, 300));
  }
  try {
    const whole = run(fixture, path.join(root, 'whole'), {});
    assert.match(whole.md, /^_On home @ 1280 and new-home @ 1280_$/m, whole.md);
    // report.md one byte short of the whole folded report.
    const maxReportBytes = Buffer.byteLength(whole.md) - 1;
    const { folded, unfolded } = both(fixture, { maxReportBytes });
    assert.equal(folded.md, unfolded.md);
    // The PR comment one character short of the whole folded comment.
    const maxChars = reportCommentSummary(whole.md, { maxChars: Infinity }).length - 1;
    assert.equal(
      reportCommentSummary(whole.md, { maxChars, unfolded: whole.unfoldedMd }),
      reportCommentSummary(whole.unfoldedMd, { maxChars }),
    );
  } finally {
    rmTmp(root);
  }
});

test('a report that does not fold removes an unfolded twin left in its directory', () => {
  const fixture = pagePair(sharedSave);
  try {
    const outDir = path.join(fixture.root, 'shared');
    const twin = path.join(outDir, 'report.unfolded.md');
    report({ ...fixture, outDir, layout: 'visual-first' });
    assert.ok(fs.existsSync(twin), 'a folded report writes its twin');
    report({ ...fixture, outDir, layout: 'visual-first', foldPages: false });
    assert.equal(fs.existsSync(twin), false, 'an unfolded report removes it');
    report({ ...fixture, outDir, layout: 'visual-first' });
    report({ ...fixture, outDir, layout: 'legacy' });
    assert.equal(fs.existsSync(twin), false, 'a legacy report removes it');
  } finally {
    rmTmp(fixture.root);
  }
});

/** Every file under `dir` (relative path → bytes), so two output folders compare file list and bytes. */
function treeOf(dir) {
  const files = {};
  const walk = (at) => {
    for (const entry of fs.readdirSync(at, { withFileTypes: true })) {
      const full = path.join(at, entry.name);
      if (entry.isDirectory()) walk(full);
      else files[path.relative(dir, full)] = fs.readFileSync(full);
    }
  };
  walk(dir);
  return files;
}

test("with no fold, the output folder's files and bytes are main's: no twin", () => {
  // The Save button changes differently on each page, so nothing folds.
  const fixture = pagePair((page, head) => ({
    ...ownChange(page, head),
    'body > button': saveButton(head, {
      style: { color: head ? (page === 'home' ? '#ff0000' : '#00ff00') : '#000000' },
    }),
  }));
  try {
    const out = (name, options) => {
      const outDir = path.join(fixture.root, name);
      report({ ...fixture, outDir, layout: 'visual-first', ...options });
      return treeOf(outDir);
    };
    const folded = out('folded', {});
    const unfolded = out('unfolded', { foldPages: false });
    assert.deepEqual(Object.keys(folded).sort(), Object.keys(unfolded).sort());
    assert.equal(Object.hasOwn(folded, 'report.unfolded.md'), false);
    for (const [name, bytes] of Object.entries(folded)) assert.ok(bytes.equals(unfolded[name]), name);
  } finally {
    rmTmp(fixture.root);
  }
});

test("a fold writes report.unfolded.md byte for byte as main's report.md, and nothing links or ships it", async () => {
  const { collectReportFiles } = await import('../dist/report-publish.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fold-twin-'));
  try {
    const outDir = path.join(root, 'out');
    report({ ...writeFoldReferenceCaptures(root), outDir, layout: 'visual-first' });
    const reference = fs.readFileSync(new URL('./fixtures/fold-main-reference/report.md', import.meta.url));
    const files = treeOf(outDir);
    assert.ok(files['report.unfolded.md'].equals(reference), "report.unfolded.md is main's report.md");
    // The folder is main's plus the twin; the report's own files never name it.
    for (const name of ['report.md', 'report.html', 'report.json'])
      assert.equal(files[name].toString().includes('report.unfolded.md'), false, `${name} names the twin`);
    // Branch delivery publishes report.md, report.json and the crops only.
    const published = collectReportFiles(outDir).map((file) => file.relativePath);
    assert.equal(published.includes('report.unfolded.md'), false, published.join(', '));
  } finally {
    rmTmp(root);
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

test("a folded report.md whose report.html is cut ships main's report.md and report.html, and no twin", async () => {
  const { renderArtifactHtml } = await import('../dist/report/html.js');
  const fixture = pagePair(sharedSave);
  try {
    const whole = run(fixture, path.join(fixture.root, 'whole'), {});
    assert.ok(whole.unfoldedMd, 'report.md folds and is not cut');
    // An HTML limit one byte short of the whole folded report.html: the folded HTML is cut.
    const htmlMaxBytes = Buffer.byteLength(whole.html) - 1;
    const { folded, unfolded } = both(fixture, { htmlMaxBytes });
    assert.equal(folded.md, unfolded.md);
    assert.equal(folded.html, unfolded.html);
    assert.equal(folded.unfoldedMd, undefined);
    // The HTML's receipts are the report.md shipped beside it.
    const receiptBytes = Buffer.byteLength(folded.md) + Buffer.byteLength(folded.json) + 256;
    const outDir = path.join(fixture.root, 'folded');
    const expected = renderArtifactHtml(folded.md.replace(/\n$/, ''), {
      outDir,
      maxBytes: 2_000_000,
      htmlMaxBytes,
      receiptBytes,
      recovery: { beforeDir: fixture.beforeDir, afterDir: fixture.afterDir },
    });
    assert.equal(folded.html, expected);

    // The Action's re-render of the whole folded report, with a limit that cuts its HTML.
    const dir = path.join(fixture.root, 'action', 'styleproof-report');
    fs.mkdirSync(path.join(dir, 'crops'), { recursive: true });
    for (const name of ['report.md', 'report.json', 'report.unfolded.md'])
      fs.copyFileSync(path.join(fixture.root, 'whole', name), path.join(dir, name));
    for (const name of fs.readdirSync(path.join(fixture.root, 'whole', 'crops')))
      fs.copyFileSync(path.join(fixture.root, 'whole', 'crops', name), path.join(dir, 'crops', name));
    const jsonBytes = Buffer.byteLength(whole.json);
    const limit = Buffer.byteLength(whole.md) + jsonBytes + Buffer.byteLength(whole.html) - 1;
    runActionHtmlStep(path.dirname(dir), limit);
    const shipped = fs.readFileSync(path.join(dir, 'report.md'), 'utf8');
    assert.equal(shipped, whole.unfoldedMd, "report.md is the twin, main's");
    assert.equal(fs.existsSync(path.join(dir, 'report.unfolded.md')), false, 'the twin is removed');
    const mainHtml = renderArtifactHtml(shipped, {
      outDir: dir,
      maxBytes: limit,
      htmlMaxBytes: limit,
      receiptBytes: Buffer.byteLength(shipped) + jsonBytes,
    });
    assert.equal(fs.readFileSync(path.join(dir, 'report.html'), 'utf8'), mainHtml);
  } finally {
    rmTmp(fixture.root);
  }
});

test('a directory named report.unfolded.md is left alone and no twin is written', () => {
  const nothingFolds = pagePair((page, head) => ({
    ...ownChange(page, head),
    'body > button': saveButton(head, {
      style: { color: head ? (page === 'home' ? '#ff0000' : '#00ff00') : '#000000' },
    }),
  }));
  const folds = pagePair(sharedSave);
  try {
    for (const [fixture, options] of [
      [nothingFolds, { layout: 'legacy' }],
      [nothingFolds, { layout: 'visual-first' }],
      [folds, { layout: 'visual-first' }],
    ]) {
      const outDir = path.join(fixture.root, `out-${options.layout}`);
      const occupied = path.join(outDir, 'report.unfolded.md');
      fs.mkdirSync(occupied, { recursive: true });
      fs.writeFileSync(path.join(occupied, 'keep.txt'), 'kept');
      const result = report({ ...fixture, outDir, ...options });
      assert.ok(fs.lstatSync(occupied).isDirectory(), 'the directory is still there');
      assert.equal(fs.readFileSync(path.join(occupied, 'keep.txt'), 'utf8'), 'kept');
      if (fixture === folds) {
        // With no place for a twin, nothing folds: report.md is main's.
        const plain = run(fixture, path.join(fixture.root, 'plain'), { foldPages: false });
        assert.equal(fs.readFileSync(result.reportMdPath, 'utf8'), plain.md);
      }
    }
  } finally {
    rmTmp(nothingFolds.root);
    rmTmp(folds.root);
  }
});

test("when report.html cannot render, report.md and report.json on disk are main's, as main writes them first", () => {
  const reference = (name) => fs.readFileSync(new URL(`./fixtures/fold-main-reference/${name}`, import.meta.url));
  // No fold: the Save button changes differently on each page.
  const nothingFolds = pagePair((page, head) => ({
    ...ownChange(page, head),
    'body > button': saveButton(head, {
      style: { color: head ? (page === 'home' ? '#ff0000' : '#00ff00') : '#000000' },
    }),
  }));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fold-html-throws-'));
  try {
    const written = (fixture, outDir, options) => {
      assert.throws(
        () => report({ ...fixture, outDir, layout: 'visual-first', htmlMaxBytes: 1, ...options }),
        /HTML byte budget cannot fit report text/,
      );
      return (name) => fs.readFileSync(path.join(outDir, name));
    };
    const plain = written(nothingFolds, path.join(nothingFolds.root, 'plain'), { foldPages: false });
    const fresh = written(nothingFolds, path.join(nothingFolds.root, 'fresh'), {});
    for (const name of ['report.md', 'report.json']) assert.ok(fresh(name).equals(plain(name)), name);
    // A fold: main's report.md and report.json (from a build of main), and no twin.
    const outDir = path.join(root, 'out');
    const folded = written(writeFoldReferenceCaptures(root), outDir, {});
    for (const name of ['report.md', 'report.json']) assert.ok(folded(name).equals(reference(name)), name);
    assert.equal(fs.existsSync(path.join(outDir, 'report.unfolded.md')), false);
  } finally {
    rmTmp(nothingFolds.root);
    rmTmp(root);
  }
});

test("a failed report.html in a reused folder leaves no earlier report.html beside this run's report.md", () => {
  const reference = (name) => fs.readFileSync(new URL(`./fixtures/fold-main-reference/${name}`, import.meta.url));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fold-html-reused-'));
  try {
    const captures = writeFoldReferenceCaptures(root);
    const outDir = path.join(root, 'out');
    report({ ...captures, outDir, layout: 'visual-first' });
    assert.ok(fs.existsSync(path.join(outDir, 'report.html')), 'the first run writes its folded report.html');
    assert.throws(
      () => report({ ...captures, outDir, layout: 'visual-first', htmlMaxBytes: 1 }),
      /HTML byte budget cannot fit report text/,
    );
    for (const name of ['report.md', 'report.json'])
      assert.ok(fs.readFileSync(path.join(outDir, name)).equals(reference(name)), name);
    assert.equal(fs.existsSync(path.join(outDir, 'report.unfolded.md')), false);
    assert.equal(fs.existsSync(path.join(outDir, 'report.html')), false, "the earlier run's report.html is gone");
  } finally {
    rmTmp(root);
  }
});

test('a failed report.html removes an earlier report.html link, not its target', () => {
  const reference = (name) => fs.readFileSync(new URL(`./fixtures/fold-main-reference/${name}`, import.meta.url));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fold-html-link-'));
  try {
    const captures = writeFoldReferenceCaptures(root);
    const outDir = path.join(root, 'out');
    fs.mkdirSync(outDir, { recursive: true });
    const target = path.join(root, 'elsewhere.html');
    fs.writeFileSync(target, 'kept\n');
    report({ ...captures, outDir, layout: 'visual-first' });
    // The link is put in place just before the failing run, so its cleanup is what this checks.
    fs.rmSync(path.join(outDir, 'report.html'));
    fs.symlinkSync(target, path.join(outDir, 'report.html'));
    assert.throws(
      () => report({ ...captures, outDir, layout: 'visual-first', htmlMaxBytes: 1 }),
      /HTML byte budget cannot fit report text/,
    );
    assert.ok(fs.readFileSync(path.join(outDir, 'report.md')).equals(reference('report.md')));
    assert.equal(fs.existsSync(path.join(outDir, 'report.unfolded.md')), false);
    assert.equal(entryExists(path.join(outDir, 'report.html')), false, 'the earlier report.html link is gone');
    assert.equal(fs.readFileSync(target, 'utf8'), 'kept\n', 'its target is not removed or changed');
  } finally {
    rmTmp(root);
  }
});

test('report files replace their entries, never written through an earlier link', () => {
  const reference = (name) => fs.readFileSync(new URL(`./fixtures/fold-main-reference/${name}`, import.meta.url));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fold-links-'));
  try {
    const captures = writeFoldReferenceCaptures(root);
    const outDir = path.join(root, 'out');
    fs.mkdirSync(outDir, { recursive: true });
    // report.json links to report.html: a failed render that removes report.html keeps this run's JSON.
    fs.writeFileSync(path.join(outDir, 'report.html'), 'earlier\n');
    fs.symlinkSync('report.html', path.join(outDir, 'report.json'));
    // report.md is hard-linked to another file, which keeps its own content.
    const other = path.join(root, 'other.md');
    fs.writeFileSync(other, 'other\n');
    fs.linkSync(other, path.join(outDir, 'report.md'));
    assert.throws(
      () => report({ ...captures, outDir, layout: 'visual-first', htmlMaxBytes: 1 }),
      /HTML byte budget cannot fit report text/,
    );
    assert.ok(fs.readFileSync(path.join(outDir, 'report.json')).equals(reference('report.json')));
    assert.ok(fs.readFileSync(path.join(outDir, 'report.md')).equals(reference('report.md')));
    assert.equal(fs.readFileSync(other, 'utf8'), 'other\n');
  } finally {
    rmTmp(root);
  }
});

test(
  'a folder that takes no new entries gives the unfolded report, not a failed run',
  { skip: process.getuid?.() === 0 },
  () => {
    const reference = (name) => fs.readFileSync(new URL(`./fixtures/fold-main-reference/${name}`, import.meta.url));
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fold-locked-'));
    const outDir = path.join(root, 'out');
    try {
      const captures = writeFoldReferenceCaptures(root);
      const unfoldedDir = path.join(root, 'unfolded');
      report({ ...captures, outDir: unfoldedDir, layout: 'visual-first', foldPages: false });
      report({ ...captures, outDir, layout: 'visual-first', foldPages: false });
      fs.writeFileSync(path.join(outDir, 'report.html'), 'earlier\n');
      fs.chmodSync(outDir, 0o555);
      report({ ...captures, outDir, layout: 'visual-first' });
      for (const name of ['report.md', 'report.json'])
        assert.ok(fs.readFileSync(path.join(outDir, name)).equals(reference(name)), name);
      assert.equal(fs.existsSync(path.join(outDir, 'report.unfolded.md')), false);
      assert.equal(
        fs.readFileSync(path.join(outDir, 'report.html'), 'utf8'),
        fs.readFileSync(path.join(unfoldedDir, 'report.html'), 'utf8'),
        "report.html is this run's unfolded one",
      );
    } finally {
      fs.chmodSync(outDir, 0o755);
      rmTmp(root);
    }
  },
);

test(
  'a folder that takes no new entries keeps a fold whose twin is already there, as main',
  { skip: process.getuid?.() === 0 },
  () => {
    const reference = (name) => fs.readFileSync(new URL(`./fixtures/fold-main-reference/${name}`, import.meta.url));
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fold-locked-twin-'));
    const outDir = path.join(root, 'out');
    try {
      const captures = writeFoldReferenceCaptures(root);
      report({ ...captures, outDir, layout: 'visual-first' });
      const folded = fs.readFileSync(path.join(outDir, 'report.md'));
      fs.writeFileSync(path.join(outDir, 'report.unfolded.md'), 'stale\n');
      fs.chmodSync(outDir, 0o555);
      report({ ...captures, outDir, layout: 'visual-first' });
      assert.ok(fs.readFileSync(path.join(outDir, 'report.md')).equals(folded), 'report.md stays folded');
      assert.ok(
        fs.readFileSync(path.join(outDir, 'report.unfolded.md')).equals(reference('report.md')),
        'the twin is current',
      );
    } finally {
      fs.chmodSync(outDir, 0o755);
      rmTmp(root);
    }
  },
);

test('replaceFile removes its temporary file when the replace fails', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'replace-file-'));
  try {
    const target = path.join(root, 'report.unfolded.md');
    fs.mkdirSync(path.join(target, 'inside'), { recursive: true });
    assert.throws(() => replaceFile(target, 'text'));
    assert.deepEqual(fs.readdirSync(root), ['report.unfolded.md']);
  } finally {
    rmTmp(root);
  }
});

test('a report.unfolded.md hard-linked to report.json is replaced, never written through', () => {
  const reference = (name) => fs.readFileSync(new URL(`./fixtures/fold-main-reference/${name}`, import.meta.url));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fold-hard-link-'));
  try {
    const outDir = path.join(root, 'out');
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'report.json'), '{}\n');
    fs.linkSync(path.join(outDir, 'report.json'), path.join(outDir, 'report.unfolded.md'));
    // The twin's own write is checked apart from report.json's: a second twin link to a sentinel.
    const sentinel = path.join(root, 'sentinel.md');
    fs.writeFileSync(sentinel, 'sentinel\n');
    const outDir2 = path.join(root, 'out2');
    fs.mkdirSync(outDir2, { recursive: true });
    fs.linkSync(sentinel, path.join(outDir2, 'report.unfolded.md'));
    report({ ...writeFoldReferenceCaptures(path.join(root, 'two')), outDir: outDir2, layout: 'visual-first' });
    assert.equal(fs.readFileSync(sentinel, 'utf8'), 'sentinel\n', 'the twin is not written through its link');
    assert.ok(fs.readFileSync(path.join(outDir2, 'report.unfolded.md')).equals(reference('report.md')));
    report({ ...writeFoldReferenceCaptures(root), outDir, layout: 'visual-first' });
    const json = fs.readFileSync(path.join(outDir, 'report.json'));
    assert.ok(json.equals(reference('report.json')), "report.json is main's");
    JSON.parse(json.toString());
    assert.ok(fs.readFileSync(path.join(outDir, 'report.unfolded.md')).equals(reference('report.md')));
  } finally {
    rmTmp(root);
  }
});
