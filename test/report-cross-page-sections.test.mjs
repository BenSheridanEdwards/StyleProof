import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { generateStructuralStyleMapReportForTesting as report } from '../dist/report.js';
import { makeMap, pairFixture, solidPng, rmTmp, writeCapture } from './helpers.mjs';

/**
 * Gap 4: one change = one section across pages. Two pages share a restyled button; each page also
 * has a change of its own, so the pages' findings differ and they are two change groups.
 */
function twoPages({ homeButton = '#ff0000', pricingButton = '#ff0000', pricingText = 'Save' } = {}) {
  const png = solidPng(400, 300);
  const page = (own, ownStyle, buttonColor, text) =>
    makeMap({
      elements: {
        'body > button': {
          tag: 'button',
          cls: 'btn',
          text,
          rect: [20, 20, 100, 30],
          style: { color: buttonColor },
        },
        [`body > ${own}`]: { tag: own, rect: [20, 100, 300, 40], style: ownStyle },
      },
    });
  const fixture = pairFixture({
    surface: 'home@1280',
    before: page('h1', { 'font-size': '40px' }, '#000000', 'Save'),
    after: page('h1', { 'font-size': '44px' }, homeButton, 'Save'),
    beforePng: png,
    afterPng: png,
  });
  writeCapture(fixture.beforeDir, 'pricing@1280', page('p', { 'font-size': '16px' }, '#000000', pricingText), png);
  writeCapture(fixture.afterDir, 'pricing@1280', page('p', { 'font-size': '18px' }, pricingButton, pricingText), png);
  return fixture;
}

const read = (fixture, layout = 'visual-first') => {
  const result = report({ ...fixture, layout });
  return {
    md: fs.readFileSync(result.reportMdPath, 'utf8'),
    json: JSON.parse(fs.readFileSync(result.reportJsonPath, 'utf8')),
    html: fs.readFileSync(result.reportMdPath.replace(/report\.md$/, 'report.html'), 'utf8'),
  };
};
const headings = (md) => md.match(/^### .+$/gm) ?? [];
const section = (md, title) => md.split(/^### /m).find((part) => part.startsWith(`${title}\n`)) ?? '';

test('an identical change on two pages is one section that names both pages', () => {
  const fixture = twoPages();
  try {
    const { md, html } = read(fixture);
    assert.deepEqual(
      headings(md).filter((h) => /button/i.test(h)),
      ['### Save button'],
      md,
    );
    const save = section(md, 'Save button');
    assert.match(save, /^The Save button changes text colour from black to red\.$/m);
    assert.match(save, /^_On home @ 1280 · pricing @ 1280_$/m);
    assert.match(html, /<p class="page">On home @ 1280 · pricing @ 1280<\/p>/);
  } finally {
    rmTmp(fixture.root);
  }
});

test('different elements changed the same way on two pages keep their own sections and names', () => {
  const fixture = twoPages({ pricingText: 'Buy' });
  try {
    const { md } = read(fixture);
    assert.deepEqual(
      headings(md).filter((h) => /button/i.test(h)),
      ['### Save button', '### Buy button'],
      md,
    );
    assert.doesNotMatch(md, /^_On home @ 1280 · pricing @ 1280_$/m);
  } finally {
    rmTmp(fixture.root);
  }
});

test('the same element changed the same way on two pages is counted once', () => {
  const fixture = twoPages({ pricingText: 'Save' });
  try {
    const { md } = read(fixture);
    const save = section(md, 'Save button');
    assert.match(save, /^The Save button changes text colour from black to red\.$/m, md);
    assert.match(save, /^_On home @ 1280 · pricing @ 1280_$/m);
    assert.equal(headings(md).filter((h) => h === '### Save button').length, 1, md);
  } finally {
    rmTmp(fixture.root);
  }
});

test('a change whose values differ between pages stays one section per page', () => {
  const fixture = twoPages({ pricingButton: '#00ff00' });
  try {
    const { md, json } = read(fixture);
    assert.equal(headings(md).filter((h) => /button/i.test(h)).length, 2, md);
    assert.match(md, /^\*\*4 changes to review\*\*/m);
    assert.doesNotMatch(md, /^_On home @ 1280 · pricing @ 1280_$/m);
    for (const surface of json.surfaces) for (const region of surface.regions) assert.equal(region.shownIn, undefined);
  } finally {
    rmTmp(fixture.root);
  }
});

test('the headline counts a change shown once for several pages once', () => {
  const fixture = twoPages();
  try {
    const { md } = read(fixture);
    // The shared button change, the heading and the paragraph; the button counts once.
    assert.equal(headings(md).length, 3, md);
    assert.match(md, /^\*\*3 changes to review\*\* on `home` and `pricing` at 1280px wide: 3 elements\.$/m);
  } finally {
    rmTmp(fixture.root);
  }
});

test('report.json keeps every finding per surface and says where a merged section is shown', () => {
  const fixture = twoPages();
  try {
    const { json } = read(fixture);
    const bySurface = Object.fromEntries(json.surfaces.map((s) => [s.representative, s]));
    assert.deepEqual(Object.keys(bySurface).sort(), ['home@1280', 'pricing@1280']);
    for (const [surface, own] of [
      ['home@1280', 'body > h1'],
      ['pricing@1280', 'body > p'],
    ]) {
      const paths = bySurface[surface].findings.map((f) => f.path).sort();
      assert.deepEqual(paths, ['body > button', own].sort(), surface);
    }
    const shown = bySurface['home@1280'].regions.find((r) => r.paths[0] === 'body > button');
    assert.deepEqual(shown.surfaces, ['home@1280', 'pricing@1280']);
    const folded = bySurface['pricing@1280'].regions.find((r) => r.paths[0] === 'body > button');
    assert.deepEqual(folded.shownIn, { representative: 'home@1280', paths: ['body > button'], title: 'Save button' });
  } finally {
    rmTmp(fixture.root);
  }
});

test('the legacy layout keeps one block per page', () => {
  const fixture = twoPages();
  try {
    const { md, json } = read(fixture, 'legacy');
    assert.doesNotMatch(md, /^_On /m);
    assert.equal(json.surfaces.length, 2);
    for (const surface of json.surfaces)
      for (const region of surface.regions) {
        assert.equal(region.shownIn, undefined);
        assert.equal(region.surfaces, undefined);
      }
    // The button change keeps its own block on each page.
    assert.deepEqual(md.match(/^### `button\.btn` · 1 element restyled\n\n_.+_$/gm), [
      '### `button.btn` · 1 element restyled\n\n_home @ 1280_',
      '### `button.btn` · 1 element restyled\n\n_pricing @ 1280_',
    ]);
  } finally {
    rmTmp(fixture.root);
  }
});

/**
 * Two pages with one `button.btn` each and a change of their own (a heading on home, a paragraph on
 * pricing, unless `pricingOwn` is false), so the pages are two change groups. `button(page, head)`
 * gives the button's `{ style, rect?, hover? }` on each side.
 */
function pagesWithButton(button, { pricingOwn = true } = {}) {
  const png = solidPng(400, 300);
  const page = (name, head) => {
    const b = button(name, head);
    const own = name === 'home' ? 'h1' : 'p';
    const elements = {
      'body > button': { tag: 'button', cls: 'btn', text: 'Save', rect: b.rect ?? [20, 20, 100, 30], style: b.style },
      ...(name === 'home' || pricingOwn
        ? { [`body > ${own}`]: { tag: own, rect: [20, 100, 300, 40], style: { 'font-size': head ? '20px' : '16px' } } }
        : {}),
    };
    return makeMap({ elements, states: b.hover ? { 'body > button': { hover: { 'body > button': b.hover } } } : {} });
  };
  const fixture = pairFixture({
    surface: 'home@1280',
    before: page('home', false),
    after: page('home', true),
    beforePng: png,
    afterPng: png,
  });
  writeCapture(fixture.beforeDir, 'pricing@1280', page('pricing', false), png);
  writeCapture(fixture.afterDir, 'pricing@1280', page('pricing', true), png);
  return fixture;
}

const saveSections = (md) => md.split(/^### /m).filter((part) => part.startsWith('Save button\n'));

test('a hover change from a different resting value on each page stays one section per page', () => {
  // Both buttons reach opacity 0.5 on hover only on head, from resting 1 on home and 0.8 on pricing.
  const fixture = pagesWithButton((page, head) => ({
    style: { opacity: page === 'home' ? '1' : '0.8' },
    ...(head ? { hover: { opacity: '0.5' } } : {}),
  }));
  try {
    const { md } = read(fixture);
    const sections = saveSections(md);
    assert.equal(sections.length, 2, md);
    assert.match(sections[0], /the opacity changes from `1` to `0\.5` when hovered/, sections[0]);
    assert.match(sections[1], /the opacity changes from `0\.8` to `0\.5` when hovered/, sections[1]);
  } finally {
    rmTmp(fixture.root);
  }
});

test('the same padding from four longhands on one page and eight on another stays two sections', () => {
  const sides = ['top', 'right', 'bottom', 'left'];
  const logical = ['block-start', 'block-end', 'inline-start', 'inline-end'];
  const fixture = pagesWithButton((page, head) => ({
    style: Object.fromEntries(
      (page === 'home' ? sides : [...sides, ...logical]).map((side) => [`padding-${side}`, head ? '16px' : '8px']),
    ),
  }));
  try {
    const { md } = read(fixture);
    const sections = saveSections(md);
    assert.equal(sections.length, 2, md);
    assert.match(sections[0], /^\| `padding` \(4 longhands\) \|/m);
    assert.match(sections[1], /^\| `padding` \(8 longhands\) \|/m);
  } finally {
    rmTmp(fixture.root);
  }
});

test("report.json keeps a merged page's own region fields beside shownIn", () => {
  const fixture = twoPages();
  try {
    const { json } = read(fixture);
    const pricing = json.surfaces.find((s) => s.representative === 'pricing@1280');
    const region = pricing.regions.find((r) => r.paths[0] === 'body > button');
    assert.deepEqual(region.shownIn, { representative: 'home@1280', paths: ['body > button'], title: 'Save button' });
    assert.deepEqual(region.before, { x: 8, y: 8, w: 124, h: 54 });
    assert.deepEqual(region.after, { x: 8, y: 8, w: 124, h: 54 });
    for (const side of ['before', 'after']) {
      assert.match(region.images[side], /^crops\/pricing-1280-\d+-(before|after)\.png$/);
      assert.ok(fs.existsSync(path.join(fixture.outDir, region.images[side])), region.images[side]);
    }
    assert.ok(region.size && region.where?.length, JSON.stringify(region));
  } finally {
    rmTmp(fixture.root);
  }
});

test("a later page's folded size row keeps its own section", () => {
  // The same colour change, but the pricing button also widens (a folded size/position row).
  const fixture = pagesWithButton((page, head) => ({
    style: {
      color: head ? '#ff0000' : '#000000',
      ...(page === 'pricing' ? { width: head ? '120px' : '100px' } : {}),
    },
    ...(page === 'pricing' && head ? { rect: [20, 20, 120, 30] } : {}),
  }));
  try {
    const { md } = read(fixture);
    const sections = saveSections(md);
    assert.equal(sections.length, 2, md);
    assert.match(sections[1], /^\| `width` \| `100px` \| `120px` \|$/m, sections[1]);
  } finally {
    rmTmp(fixture.root);
  }
});

test('past the Markdown budget a page whose every section merged keeps its summary line', () => {
  const fixture = pagesWithButton((_, head) => ({ style: { color: head ? '#ff0000' : '#000000' } }), {
    pricingOwn: false,
  });
  try {
    const full = read(fixture).md;
    // Only the shared button is on pricing, so its whole page is in home's section.
    assert.match(full, /^_On home @ 1280 · pricing @ 1280_$/m, full);
    const capped = fs.readFileSync(
      report({ ...fixture, layout: 'visual-first', maxReportBytes: 1400 }).reportMdPath,
      'utf8',
    );
    assert.doesNotMatch(capped, /^### /m, capped);
    assert.match(capped, /^- `home@1280` · 2 change\(s\)/m, capped);
    assert.match(capped, /^- `pricing@1280` · 1 change\(s\)/m, capped);
  } finally {
    rmTmp(fixture.root);
  }
});

test('the same padding row from different fifth longhands stays one section per page', () => {
  // Both pages move all four physical sides 8px → 16px; home adds an inline-start longhand and
  // pricing a block-start one, so both summarise to `padding` (5 longhands).
  const sides = ['top', 'right', 'bottom', 'left'];
  const fixture = pagesWithButton((page, head) => ({
    style: Object.fromEntries(
      [...sides, page === 'home' ? 'inline-start' : 'block-start'].map((side) => [
        `padding-${side}`,
        head ? '16px' : '8px',
      ]),
    ),
  }));
  try {
    const { md } = read(fixture);
    const sections = saveSections(md);
    assert.equal(sections.length, 2, md);
    for (const one of sections) assert.match(one, /^\| `padding` \(5 longhands\) \|/m, one);
  } finally {
    rmTmp(fixture.root);
  }
});

test('merging never hides a button name or element path a page section shows', () => {
  // Two identically restyled buttons per page: Save and Cancel on home, Buy and Compare on pricing,
  // and a change of each page's own (a heading or paragraph), so the pages are two change groups.
  const png = solidPng(400, 300);
  const page = (texts, head) =>
    makeMap({
      elements: Object.fromEntries([
        [
          texts[0] === 'Save' ? 'body > h1' : 'body > p',
          {
            tag: texts[0] === 'Save' ? 'h1' : 'p',
            rect: [20, 100, 300, 40],
            style: { 'font-size': head ? '20px' : '16px' },
          },
        ],
        ...texts.map((text, i) => [
          `body > button:nth-child(${i + 1})`,
          {
            tag: 'button',
            cls: 'btn',
            text,
            rect: [20 + i * 120, 20, 100, 30],
            style: { color: head ? '#ff0000' : '#000000' },
          },
        ]),
      ]),
    });
  const fixture = pairFixture({
    surface: 'home@1280',
    before: page(['Save', 'Cancel'], false),
    after: page(['Save', 'Cancel'], true),
    beforePng: png,
    afterPng: png,
  });
  writeCapture(fixture.beforeDir, 'pricing@1280', page(['Buy', 'Compare'], false), png);
  writeCapture(fixture.afterDir, 'pricing@1280', page(['Buy', 'Compare'], true), png);
  try {
    const { md, html } = read(fixture);
    for (const names of ['Save, Cancel', 'Buy, Compare'])
      assert.match(md, new RegExp(`^Both buttons \\(${names}\\) change text colour from black to red\\.$`, 'm'), md);
    // Each page keeps its own section, whose Element paths in report.html list its buttons.
    const buttonPaths = html.match(
      /<details class="paths">.*?button:nth-child\(1\).*?button:nth-child\(2\).*?<\/details>/g,
    );
    assert.equal(buttonPaths?.length, 2, html);
  } finally {
    rmTmp(fixture.root);
  }
});

test('a later page with a pair the first copy lacks keeps its own section', () => {
  // Screenshots exist only for pricing; home comes first in render order, so its copy would be shown.
  const png = solidPng(400, 300);
  const page = (own, head) =>
    makeMap({
      elements: {
        'body > button': {
          tag: 'button',
          cls: 'btn',
          text: 'Save',
          rect: [20, 20, 100, 30],
          style: { color: head ? '#ff0000' : '#000000' },
        },
        [`body > ${own}`]: { tag: own, rect: [20, 100, 300, 40], style: { 'font-size': head ? '20px' : '16px' } },
      },
    });
  const fixture = pairFixture({ surface: 'home@1280', before: page('h1', false), after: page('h1', true) });
  writeCapture(fixture.beforeDir, 'pricing@1280', page('p', false), png);
  writeCapture(fixture.afterDir, 'pricing@1280', page('p', true), png);
  try {
    const { md, json } = read(fixture);
    const saves = saveSections(md);
    assert.equal(saves.length, 2, md);
    assert.doesNotMatch(md, /^_On home @ 1280 · pricing @ 1280_$/m);
    assert.match(
      saves[1],
      /<img src="crops\/pricing-1280-\d+-before\.png"[^>]*> \| <img src="crops\/pricing-1280-\d+-after\.png"/,
      saves[1],
    );
    for (const surface of json.surfaces) for (const region of surface.regions) assert.equal(region.shownIn, undefined);
  } finally {
    rmTmp(fixture.root);
  }
});

test("report.json at main's uncapped size drops merge metadata before any finding", () => {
  const fixture = twoPages();
  try {
    const full = read(fixture).json;
    // main's report.json is this one without the merge metadata: `surfaces` on the shown region and
    // `shownIn` on the copy (each copy's other region fields are main's own).
    const asMain = {
      ...full,
      surfaces: full.surfaces.map((s) => ({
        ...s,
        regions: s.regions.map((region) =>
          Object.fromEntries(Object.entries(region).filter(([key]) => key !== 'surfaces' && key !== 'shownIn')),
        ),
      })),
    };
    const maxJsonBytes = Buffer.byteLength(JSON.stringify(asMain, null, 2));
    const capped = JSON.parse(
      fs.readFileSync(report({ ...fixture, layout: 'visual-first', maxJsonBytes }).reportJsonPath, 'utf8'),
    );
    assert.equal(capped.findingsBudget, undefined, JSON.stringify(capped.findingsBudget));
    assert.deepEqual(
      capped.surfaces.map((s) => s.findings),
      full.surfaces.map((s) => s.findings),
    );
  } finally {
    rmTmp(fixture.root);
  }
});

/**
 * Two pages, home and pricing at 1280px. `elements(page, head)` and `states(page, head)` give each
 * side's map; `screenshots` lists the pages that have screenshots.
 */
function pagePair(elements, { states = () => ({}), screenshots = ['home', 'pricing'] } = {}) {
  const png = solidPng(400, 300);
  const side = (page, head) => makeMap({ elements: elements(page, head), states: states(page, head) });
  const pngOf = (page) => (screenshots.includes(page) ? png : null);
  const fixture = pairFixture({
    surface: 'home@1280',
    before: side('home', false),
    after: side('home', true),
    beforePng: pngOf('home'),
    afterPng: pngOf('home'),
  });
  writeCapture(fixture.beforeDir, 'pricing@1280', side('pricing', false), pngOf('pricing'));
  writeCapture(fixture.afterDir, 'pricing@1280', side('pricing', true), pngOf('pricing'));
  return fixture;
}

/** Each page's own change, so the two pages are two change groups. */
const ownChange = (page, head, y = 200) => ({
  [page === 'home' ? 'body > h1' : 'body > p']: {
    tag: page === 'home' ? 'h1' : 'p',
    rect: [20, y, 300, 40],
    style: { 'font-size': head ? '20px' : '16px' },
  },
});

test('a merged section keeps each page\'s own "1 of N" count', () => {
  // Two cards per page: the same Alpha card changes on both; the unchanged card is Beta on home and
  // Gamma on pricing, so each page has 2 cards and 3 differ across them.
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
    const { md } = read(fixture);
    const card = section(md, 'Card');
    assert.match(card, /^_On home @ 1280 · pricing @ 1280_$/m, md);
    assert.match(card, /^1 of 2 cards \(Alpha\) changes padding from `8px` to `16px`\./m, card);
  } finally {
    rmTmp(fixture.root);
  }
});

test('the same target changed by hovering a different trigger on each page stays per page', () => {
  // Two "More" buttons per page; hovering the first on home, and the second on pricing, recolours
  // the panel.
  const buttons = [1, 2].map((i) => `body > button:nth-child(${i})`);
  const fixture = pagePair(
    (page, head) => ({
      ...ownChange(page, head),
      ...Object.fromEntries(
        buttons.map((p, i) => [p, { tag: 'button', cls: 'btn', text: 'More', rect: [20 + i * 120, 20, 100, 30] }]),
      ),
      'body > div': { tag: 'div', cls: 'panel', rect: [20, 80, 300, 80], style: { color: '#000000' } },
    }),
    {
      states: (page, head) => ({
        [buttons[page === 'home' ? 0 : 1]]: { hover: { 'body > div': { color: head ? '#ff0000' : '#0000ff' } } },
      }),
    },
  );
  try {
    const { md } = read(fixture);
    assert.equal(headings(md).filter((h) => h === '### Panel').length, 2, md);
    assert.doesNotMatch(md, /^_On home @ 1280 · pricing @ 1280_$/m);
  } finally {
    rmTmp(fixture.root);
  }
});

test('a copy past its page crop limit does not merge with one whose page shows its crop', () => {
  // With one crop per page, the shared button is second on home (no crop) and first on pricing.
  const fixture = pagePair((page, head) => ({
    ...ownChange(page, head, page === 'home' ? 10 : 200),
    'body > button': {
      tag: 'button',
      cls: 'btn',
      text: 'Save',
      rect: [20, page === 'home' ? 120 : 20, 100, 30],
      style: { color: head ? '#ff0000' : '#000000' },
    },
  }));
  try {
    const md = fs.readFileSync(report({ ...fixture, layout: 'visual-first', maxCrops: 1 }).reportMdPath, 'utf8');
    const saves = saveSections(md);
    assert.equal(saves.length, 2, md);
    assert.doesNotMatch(md, /^_On home @ 1280 · pricing @ 1280_$/m);
    assert.match(saves[1], /<img src="crops\/pricing-1280-\d+-before\.png"/, saves[1]);
  } finally {
    rmTmp(fixture.root);
  }
});

test('past the Markdown budget each page keeps its line when only a later page has screenshots', () => {
  // Only pricing has screenshots, so home's copy (first) cannot show pricing's pair: no merge.
  const fixture = pagePair(
    (page, head) => ({
      ...(page === 'pricing' ? ownChange(page, head) : {}),
      'body > button': {
        tag: 'button',
        cls: 'btn',
        text: 'Save',
        rect: [20, 20, 100, 30],
        style: { color: head ? '#ff0000' : '#000000' },
      },
    }),
    { screenshots: ['pricing'] },
  );
  try {
    const full = read(fixture).md;
    const saves = saveSections(full);
    assert.equal(saves.length, 2, full);
    assert.match(saves[1], /<img src="crops\/pricing-1280-/, saves[1]);
    const capped = fs.readFileSync(
      report({ ...fixture, layout: 'visual-first', maxReportBytes: 1600 }).reportMdPath,
      'utf8',
    );
    // Each page is still there: its own section in full, or its one-line summary.
    assert.match(capped, /^- `pricing@1280` · 2 change\(s\)/m, capped);
    assert.ok(saveSections(capped).length === 1 || /^- `home@1280` · 1 change\(s\)/m.test(capped), capped);
  } finally {
    rmTmp(fixture.root);
  }
});

test("below main's uncapped size report.json keeps a merged copy's region fields", () => {
  const fixture = twoPages();
  try {
    const full = read(fixture).json;
    const copyOf = (json) =>
      json.surfaces
        .find((s) => s.representative === 'pricing@1280')
        .regions.find((r) => r.paths[0] === 'body > button');
    const { shownIn, ...own } = copyOf(full);
    assert.ok(shownIn && own.before && own.images.before, JSON.stringify(own));
    // One byte under main's uncapped size (this report without `surfaces` and `shownIn`).
    const asMain = {
      ...full,
      surfaces: full.surfaces.map((s) => ({
        ...s,
        regions: s.regions.map((region) =>
          Object.fromEntries(Object.entries(region).filter(([key]) => key !== 'surfaces' && key !== 'shownIn')),
        ),
      })),
    };
    const maxJsonBytes = Buffer.byteLength(JSON.stringify(asMain, null, 2)) - 1;
    const capped = JSON.parse(
      fs.readFileSync(report({ ...fixture, layout: 'visual-first', maxJsonBytes }).reportJsonPath, 'utf8'),
    );
    assert.deepEqual(copyOf(capped), own);
  } finally {
    rmTmp(fixture.root);
  }
});

test('swapped trigger and target pairs stay one section per page', () => {
  // Two "More" buttons and two panels per page. On home each button recolours its own panel when
  // hovered; on pricing each recolours the other one, so the trigger and target sets match.
  const buttons = [1, 2].map((i) => `body > button:nth-child(${i})`);
  const panels = [3, 4].map((i) => `body > div:nth-child(${i})`);
  const fixture = pagePair(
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
      states: (page, head) =>
        Object.fromEntries(
          buttons.map((p, i) => [
            p,
            { hover: { [panels[page === 'home' ? i : 1 - i]]: { color: head ? '#ff0000' : '#0000ff' } } },
          ]),
        ),
    },
  );
  try {
    const { md } = read(fixture);
    assert.equal(headings(md).filter((h) => h === '### Panels').length, 2, md);
    assert.doesNotMatch(md, /^_On home @ 1280 · pricing @ 1280_$/m);
  } finally {
    rmTmp(fixture.root);
  }
});

test("the crop-file allowance a page's own section uses on main stays with that section", () => {
  // The Save button changes at rest and on hover. Home has only resting screenshots; pricing has
  // both. Two crop files fit home's resting pair, as on main, where it shows under home's section.
  const fixture = pagePair(
    (page, head) => ({
      ...ownChange(page, head),
      'body > button': {
        tag: 'button',
        cls: 'btn',
        text: 'Save',
        rect: [20, 20, 100, 30],
        style: { color: head ? '#ff0000' : '#000000' },
      },
    }),
    {
      states: (_, head) => ({ 'body > button': { hover: { 'body > button': { opacity: head ? '0.5' : '0.8' } } } }),
    },
  );
  const png = solidPng(400, 300);
  for (const dir of [fixture.beforeDir, fixture.afterDir])
    fs.writeFileSync(path.join(dir, 'pricing@1280.hover.png'), png);
  try {
    const md = fs.readFileSync(report({ ...fixture, layout: 'visual-first', maxCropFiles: 2 }).reportMdPath, 'utf8');
    const home = saveSections(md)[0] ?? '';
    assert.match(
      home,
      /<img src="crops\/home-1280-\d+-before\.png"[^>]*> \| <img src="crops\/home-1280-\d+-after\.png"/,
      md,
    );
  } finally {
    rmTmp(fixture.root);
  }
});

test('past the Markdown budget a page keeps a change it shares with a cut page', () => {
  // Home has its own heading change and the Save button change it shares with pricing; only pricing
  // has screenshots. The budget fits home's block in full and cuts pricing's to its summary.
  const fixture = pagePair(
    (page, head) => ({
      ...ownChange(page, head),
      'body > button': {
        tag: 'button',
        cls: 'btn',
        text: 'Save',
        rect: [20, 20, 100, 30],
        style: { color: head ? '#ff0000' : '#000000' },
      },
    }),
    { screenshots: ['pricing'] },
  );
  try {
    const capped = fs.readFileSync(
      report({ ...fixture, layout: 'visual-first', maxReportBytes: 2400 }).reportMdPath,
      'utf8',
    );
    assert.match(capped, /^### Heading$/m, capped);
    assert.match(capped, /^- `pricing@1280` · 2 change\(s\)/m, capped);
    // Home's Save button change is still there: its own section, or home's summary line.
    const homeBlock = capped.split(/^## … more changed surfaces/m)[0];
    assert.ok(saveSections(homeBlock).length === 1 || /^- `home@1280` · 2 change\(s\)/m.test(capped), capped);
  } finally {
    rmTmp(fixture.root);
  }
});

test('a page whose section another block shows keeps its summary line when that block is cut', async () => {
  const { ReportMarkdown } = await import('../dist/report/sections.js');
  const md = new ReportMarkdown(700, true);
  const shownBy = [];
  // Home's own block fits in full; the block showing one of home's sections does not.
  md.detail(['', '### Heading', '', 'The heading changes.'], '- `home@1280` · 2 change(s)', shownBy);
  shownBy.push(md.detail(['', '### Save button', '', 'x'.repeat(2000)], '- `pricing@1280` · 2 change(s)'));
  md.finish([]);
  const out = md.lines.join('\n');
  assert.match(out, /^### Heading$/m, out);
  assert.doesNotMatch(out, /^### Save button$/m, out);
  assert.match(out, /^- `pricing@1280` · 2 change\(s\)/m, out);
  assert.match(out, /^- `home@1280` · 2 change\(s\)/m, out);
});
