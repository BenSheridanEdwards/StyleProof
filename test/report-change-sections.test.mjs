import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { sectionTitle } from '../dist/report/section-title.js';

import { generateStructuralStyleMapReportForTesting as report } from '../dist/report.js';
import { makeMap, pairFixture, solidPng, rmTmp, writeCapture } from './helpers.mjs';

for (const screenshots of [true, false]) {
  test(`visual-first JSON explains missing crops when ${screenshots ? 'an element is hidden' : 'screenshots are absent'}`, () => {
    const map = (color) =>
      makeMap({
        elements: {
          button: {
            tag: 'button',
            ...(screenshots ? {} : { rect: [20, 20, 100, 30] }),
            style: { color, display: screenshots ? 'none' : 'block' },
          },
        },
      });
    const png = screenshots ? solidPng(400, 300) : null;
    const fixture = pairFixture({
      surface: 'home@1280',
      before: map('#000000'),
      after: map('#ff0000'),
      beforePng: png,
      afterPng: png,
    });
    try {
      const surface = (layout) =>
        JSON.parse(fs.readFileSync(report({ ...fixture, layout }).reportJsonPath, 'utf8')).surfaces[0];
      const hiddenReason =
        'The changed element is not visible in the captured page (it is outside the screenshot canvas, hidden at this breakpoint, or background content behind an active modal), so a before/after crop would be misleading.';
      const legacy = surface('legacy');
      if (screenshots) {
        assert.equal(legacy.visualEvidence, 'not-rendered');
        assert.equal(legacy.reason, hiddenReason);
        assert.deepEqual(legacy.regions, []);
      } else {
        assert.deepEqual(legacy.regions[0].images, {});
        assert.equal(legacy.regions[0].reason, undefined);
      }
      const region = surface('visual-first').regions[0];
      assert.deepEqual(region.images, {});
      assert.equal(
        region.reason,
        screenshots
          ? hiddenReason
          : 'No screenshots in these capture sets (run captures with `screenshots: true` for side-by-side crops).',
      );
      if (screenshots) assert.equal(region.visualEvidence, 'not-rendered');
    } finally {
      rmTmp(fixture.root);
    }
  });
}

for (const screenshots of [false, true]) {
  test(`each Save section names its own page once ${screenshots ? 'with' : 'without'} screenshots`, () => {
    const map = (style) =>
      makeMap({ elements: { button: { tag: 'button', text: 'Save', rect: [20, 20, 100, 30], style } } });
    const before = map({ color: '#000000', padding: '8px' });
    const png = screenshots ? solidPng(400, 300) : null;
    const fixture = pairFixture({
      surface: 'home@1280',
      before,
      after: map({ color: '#ff0000', padding: '8px' }),
      beforePng: png,
      afterPng: png,
    });
    try {
      writeCapture(fixture.beforeDir, 'pricing@768', before, png);
      writeCapture(fixture.afterDir, 'pricing@768', map({ color: '#000000', padding: '16px' }), png);
      const md = fs.readFileSync(report({ ...fixture, layout: 'visual-first' }).reportMdPath, 'utf8');
      const sections = md.split(/^### Save button$/m).slice(1);
      assert.equal(sections.length, 2, md);
      for (const section of sections) {
        const visible = section.replace(/<img [^>]*>/g, '');
        assert.deepEqual(visible.match(/(?:home|pricing) @ \d+/g) ?? [], [
          section.includes('| `color` |') ? 'home @ 1280' : 'pricing @ 768',
        ]);
      }
    } finally {
      rmTmp(fixture.root);
    }
  });
}

test('visual-first sections show one CSS toggle with each change once', () => {
  const links = [1, 2, 3].map((i) => `a:nth-child(${i})`);
  const colors = (color) => ({ color, 'caret-color': color, 'outline-color': color });
  const map = (changed) =>
    makeMap({
      elements: {
        ...Object.fromEntries(
          links.map((p, i) => [
            p,
            {
              tag: 'a',
              cls: 'card-link',
              text: 'Details',
              rect: [20 + i * 100, 20, 80, 24],
              style: {
                ...colors(changed ? '#800080' : '#0000ff'),
                'border-top-color': changed ? '#008000' : '#0000ff',
                'border-top-style': 'solid',
                'border-top-width': '1px',
              },
            },
          ]),
        ),
        ...Object.fromEntries(
          [4, 5].map((i) => [
            `button:nth-child(${i})`,
            {
              tag: 'button',
              cls: 'btn',
              text: 'Select',
              rect: [20 + (i - 4) * 100, 80, 80, 24],
              style: { padding: changed ? '16px' : '8px', 'background-color': changed ? '#800080' : '#0000ff' },
            },
          ]),
        ),
      },
      states: changed ? Object.fromEntries(links.map((p) => [p, { hover: { [p]: colors('#ff0000') } }])) : {},
    });
  const png = solidPng(400, 200);
  const fixture = pairFixture({
    surface: 'home@400',
    before: map(false),
    after: map(true),
    beforePng: png,
    afterPng: png,
  });
  try {
    const read = (layout) => fs.readFileSync(report({ ...fixture, layout }).reportMdPath, 'utf8');
    const legacy = createHash('sha256').update(read('legacy')).digest('hex');
    assert.equal(legacy, '7d780b6301cc3cd414151ac22b9ebb840a5c1f20d3783d88f1db15c4d9269482');
    const md = read('visual-first');
    const fold = (title) => {
      const section = md.split('\n### ').find((part) => part.startsWith(`${title}\n`)) ?? '';
      const toggles = section.match(/<summary>Show the CSS<\/summary>/g) ?? [];
      assert.equal(toggles.length, 1, `${title}: one Show the CSS toggle\n${section}`);
      assert.doesNotMatch(section, /property changes<\/summary>/);
      const rows =
        section
          .split(toggles[0])[1]
          .split('</details>')[0]
          .match(/^\| `.+$/gm) ?? [];
      assert.equal(new Set(rows).size, rows.length, `${title}: each CSS row once\n${rows.join('\n')}`);
      return rows;
    };
    const once = (rows, pattern) => assert.equal(rows.filter((row) => pattern.test(row)).length, 1, `${pattern}`);
    // Three identical links: the resting and hover rows appear once, not once per link.
    const links = fold('Details links');
    once(links, /^\| `color` \|/);
    once(links, /^\| `border-top-color` \|/);
    once(links, /^\| `caret-color` \(follows `color`\) \|/);
    once(links, /^\| `outline-color` \(follows `color`\) \|/);
    once(links, /^\| `:hover color` \|/);
    once(links, /^\| `:hover caret-color` \(follows `color`\) \|/);
    once(links, /^\| `:hover outline-color` \(follows `color`\) \|/);
    const buttons = fold('Select buttons');
    once(buttons, /^\| `padding` \|/);
    once(buttons, /^\| `background-color` \|/);
  } finally {
    rmTmp(fixture.root);
  }
});

/**
 * One visual-first section of matching links. `style(i, head)` gives each link's resting style and
 * `states(i, head)` its own states, `{ hover: props, ... }`, in the order its map lists them.
 */
function linkSectionFold(t, count, style, states) {
  const links = Array.from({ length: count }, (_, i) => `body > a:nth-child(${i + 1})`);
  const map = (head) =>
    makeMap({
      elements: Object.fromEntries(
        links.map((p, i) => [
          p,
          { tag: 'a', cls: 'card-link', text: 'Details', rect: [20, 20 + i * 30, 80, 24], style: style(i, head) },
        ]),
      ),
      states: states
        ? Object.fromEntries(
            links.map((p, i) => [
              p,
              Object.fromEntries(Object.entries(states(i, head)).map(([state, props]) => [state, { [p]: props }])),
            ]),
          )
        : {},
    });
  const fixture = pairFixture({ surface: 'home@400', before: map(false), after: map(true) });
  t.after(() => rmTmp(fixture.root));
  const md = fs.readFileSync(report({ ...fixture, layout: 'visual-first' }).reportMdPath, 'utf8');
  const sections = md.split('\n### ').slice(1);
  assert.equal(sections.length, 1, `one section for ${count} matching links\n${md}`);
  const toggles = sections[0].match(/<summary>Show the CSS<\/summary>/g) ?? [];
  assert.equal(toggles.length, 1, sections[0]);
  return sections[0].split(toggles[0])[1].split('</details>')[0];
}

const rowCount = (fold, pattern) => (fold.match(pattern) ?? []).length;
/** The heading line directly above the table holding the row that matches `pattern` ('' for a table with none). */
function headingAbove(fold, pattern) {
  const lines = fold.split('\n');
  let i = lines.findIndex((line) => pattern.test(line));
  assert.ok(i >= 0, `no row matches ${pattern}\n${fold}`);
  while (i > 0 && lines[i - 1].startsWith('|')) i--;
  while (i > 0 && !lines[i - 1].trim()) i--;
  return i > 0 && lines[i - 1].startsWith('**') ? lines[i - 1] : '';
}
/** The first link's four-longhand table under its own path; the eight-longhand one under the second link's, ×2. */
function assertPaddingHeadings(fold) {
  assert.equal(headingAbove(fold, /^\| `padding` \(4 longhands\) \|/), '**`body > a:nth-child(1)`**', fold);
  assert.equal(headingAbove(fold, /^\| `padding` \(8 longhands\) \|/), '**`body > a:nth-child(2)`** ×2', fold);
}
const physicalPadding = ['top', 'right', 'bottom', 'left'].map((side) => `padding-${side}`);
const logicalPadding = ['block-start', 'block-end', 'inline-start', 'inline-end'].map((side) => `padding-${side}`);
/** The first link folds four padding longhands, the others eight: one `padding` summary, two tables. */
const paddingByLink = (i, head) =>
  Object.fromEntries(
    (i ? [...physicalPadding, ...logicalPadding] : physicalPadding).map((prop) => [prop, head ? '16px' : '8px']),
  );

test('a hover row shared by grouped links appears once when their resting tables differ', (t) => {
  const fold = linkSectionFold(t, 3, paddingByLink, (_, head) => ({ hover: { opacity: head ? '0.5' : '1' } }));
  assert.equal(rowCount(fold, /^\| `:hover opacity` \|/gm), 1, fold);
  assertPaddingHeadings(fold);
});

test('a resting table shared by the second and third links appears once beside the first', (t) => {
  const fold = linkSectionFold(t, 3, paddingByLink);
  assert.equal(rowCount(fold, /^\| `padding` \(4 longhands\) \|/gm), 1, fold);
  assert.equal(rowCount(fold, /^\| `padding` \(8 longhands\) \|/gm), 1, fold);
  assertPaddingHeadings(fold);
});

test('matching links show each state row once whatever order their maps list states in', (t) => {
  const opacity = (head) => ({ opacity: head ? '0.5' : '1' });
  const fold = linkSectionFold(
    t,
    2,
    (_, head) => ({ color: head ? '#800080' : '#0000ff' }),
    (i, head) => (i ? { focus: opacity(head), hover: opacity(head) } : { hover: opacity(head), focus: opacity(head) }),
  );
  assert.equal(rowCount(fold, /^\| `:hover opacity` \|/gm), 1, fold);
  assert.equal(rowCount(fold, /^\| `:focus opacity` \|/gm), 1, fold);
});

test('a resting row shared beside different padding tables appears once', (t) => {
  const fold = linkSectionFold(t, 3, (i, head) => ({ ...paddingByLink(i, head), opacity: head ? '0.5' : '1' }));
  assert.equal(rowCount(fold, /^\| `opacity` \|/gm), 1, fold);
  assert.equal(rowCount(fold, /^\| `padding` \(4 longhands\) \|/gm), 1, fold);
  assert.equal(rowCount(fold, /^\| `padding` \(8 longhands\) \|/gm), 1, fold);
  assertPaddingHeadings(fold);
});

test('a thousand matching links show each CSS row once', (t) => {
  const color = (head) => ({ color: head ? '#800080' : '#0000ff' });
  const fold = linkSectionFold(
    t,
    1000,
    (_, head) => color(head),
    (_, head) => ({ hover: { color: head ? '#ff0000' : '#00ff00' } }),
  );
  assert.equal(rowCount(fold, /^\| `color` \|/gm), 1, fold);
  assert.equal(rowCount(fold, /^\| `:hover color` \|/gm), 1, fold);
  assert.equal(rowCount(fold, /^\*\*/gm), 1, fold);
});

test('visual-first sections describe the elements changed in each crop', async (t) => {
  const logo = 'body > a:nth-child(1)';
  const nav = ['body > a:nth-child(2)', 'body > a:nth-child(3)'];
  const map = (changed) =>
    makeMap({
      elements: {
        [logo]: {
          tag: 'a',
          cls: 'logo',
          text: 'Acme',
          rect: [20, 20, 80, 24],
          style: { opacity: changed ? '0.8' : '1' },
          pseudo: { '::before': { color: changed ? '#ff0000' : '#000000' } },
        },
        ...Object.fromEntries(nav.map((p, i) => [p, { tag: 'a', cls: 'nav-link', rect: [110 + i * 60, 20, 55, 24] }])),
        'body > button:nth-child(4)': {
          tag: 'button',
          cls: 'btn',
          text: 'Get started',
          rect: [20, 55, 90, 24],
          style: { padding: changed ? '16px' : '8px' },
        },
        'body > button:nth-child(5)': {
          tag: 'button',
          cls: 'btn',
          text: 'Learn more',
          rect: [120, 55, 90, 24],
          pseudo: { '::before': { color: changed ? '#ff0000' : '#0000ff' } },
        },
      },
      states: {
        ...Object.fromEntries(
          [logo, ...nav].map((p) => [p, { hover: { [p]: { color: changed ? '#ff0000' : '#000000' } } }]),
        ),
        ...(!changed && {
          [nav[0]]: {
            hover: { [nav[0]]: { color: '#000000' }, 'body > button:nth-child(5)::before': { color: '#ff0000' } },
          },
        }),
      },
    });
  const png = solidPng(400, 200);
  const fixture = pairFixture({
    surface: 'home@400',
    before: map(false),
    after: map(true),
    beforePng: png,
    afterPng: png,
  });
  try {
    for (const dir of [fixture.beforeDir, fixture.afterDir]) {
      fs.writeFileSync(path.join(dir, 'home@400.hover.png'), png);
    }
    const result = report({ ...fixture, layout: 'visual-first', pad: 100 });
    const md = fs.readFileSync(result.reportMdPath, 'utf8');
    const section = (title) => md.split('\n### ').find((part) => part.startsWith(`${title}\n`)) ?? '';
    const captions = (part) => part.match(/^Also in view:.*$/gm) ?? [];
    await t.test('two resting logo findings produce one caption entry', () => {
      const [rest] = section('Get started button').split('**While hovered**');
      assert.deepEqual(captions(rest), ['Also in view: `a.logo` (Acme link), `button.btn` (Learn more button)']);
    });
    await t.test('hover retains visible resting changes', () => {
      const [rest, hover] = section('Acme link').split('**While hovered**');
      // The nav links change only on hover: the resting crop does not name them.
      assert.doesNotMatch(captions(rest).join(''), /a\.nav-link/);
      assert.match(captions(hover ?? '').join(''), /Get started button/);
      assert.match(captions(hover ?? '').join(''), /`a.nav-link` ×2 \(Nav links\)/);
    });
    await t.test('hover keeps a resting change it cannot rule out', () => {
      // One hover owner sets the same colour on both sides, but capture does not record which
      // owner the cascade paints, so the hover crop keeps the resting change (#1483).
      const [rest, hover] = section('Acme link').split('**While hovered**');
      assert.match(captions(rest).join(''), /Learn more button/);
      assert.match(captions(hover ?? '').join(''), /Learn more button/);
    });
    await t.test('HTML keeps each caption after its image pair', () => {
      const html = fs.readFileSync(result.reportHtmlPath, 'utf8');
      const card = html.match(/<h2>Acme link<\/h2>[\s\S]*?<\/section>/)?.[0] ?? '';
      // Only the hover caption names the nav links, so it must follow the second (hover) pair.
      const [, afterRest, afterHover] = card
        .split('<div class="pair">')
        .map((p) => p.match(/Also in view:.*?<\/p>/)?.[0]);
      assert.doesNotMatch(afterRest ?? '', /a\.nav-link/);
      assert.match(afterHover ?? '', /<code>a\.nav-link<\/code> ×2/);
      assert.deepEqual(card.match(/<div class="pair">|Also in view:/g)?.slice(0, 4), [
        '<div class="pair">',
        'Also in view:',
        '<div class="pair">',
        'Also in view:',
      ]);
    });
    await t.test('the button line counts labels that match its text', () => {
      assert.equal(
        md.match(/^.*Get started buttons? changes? padding.*$/m)?.[0].split(' from ')[0],
        'The Get started button changes padding',
      );
      assert.doesNotMatch(md, /1 of 2 Get started/);
    });
  } finally {
    rmTmp(fixture.root);
  }
});

test('a text-named subject is counted among elements with its selector and text only', () => {
  // Two `button.btn` read "Get started" and one reads "Learn more": the changed one is 1 of 2.
  const map = (changed) =>
    makeMap({
      elements: {
        'body > button:nth-child(1)': {
          tag: 'button',
          cls: 'btn',
          text: 'Get started',
          rect: [20, 20, 90, 24],
          style: { padding: changed ? '16px' : '8px' },
        },
        'body > button:nth-child(2)': { tag: 'button', cls: 'btn', text: 'Get started', rect: [120, 20, 90, 24] },
        'body > button:nth-child(3)': { tag: 'button', cls: 'btn', text: 'Learn more', rect: [220, 20, 90, 24] },
      },
    });
  const png = solidPng(400, 200);
  const fixture = pairFixture({
    surface: 'home@400',
    before: map(false),
    after: map(true),
    beforePng: png,
    afterPng: png,
  });
  try {
    const md = fs.readFileSync(report({ ...fixture, layout: 'visual-first', pad: 100 }).reportMdPath, 'utf8');
    assert.match(md, /^1 of 2 Get started buttons changes padding from/m);
  } finally {
    rmTmp(fixture.root);
  }
});

test('a hover caption keeps a target that two hover owners set differently', () => {
  // Two owners set the label's colour on hover. Capture measures each owner apart, but the hover
  // screenshot forces both, and the cascade picks the painted value: the caption cannot rule it out.
  const caret = 'body > span:nth-child(1)';
  const menu = 'body > nav:nth-child(2)';
  const item = 'body > nav:nth-child(2) > a';
  const label = 'body > nav:nth-child(2) > a > span';
  const map = (changed) =>
    makeMap({
      elements: {
        [caret]: { tag: 'span', cls: 'caret', rect: [20, 20, 12, 12] },
        [menu]: { tag: 'nav', cls: 'menu', rect: [40, 16, 120, 24] },
        [item]: { tag: 'a', cls: 'item', rect: [44, 18, 100, 20] },
        [label]: { tag: 'span', cls: 'label', text: 'Docs', rect: [48, 20, 40, 16] },
      },
      states: {
        [caret]: { hover: { [caret]: { color: changed ? '#ff0000' : '#000000' } } },
        [menu]: { hover: { [label]: { color: changed ? '#0000ff' : '#ff0000' } } },
        [item]: { hover: { [label]: { color: '#00ff00' } } },
      },
    });
  const png = solidPng(400, 200);
  const fixture = pairFixture({
    surface: 'home@400',
    before: map(false),
    after: map(true),
    beforePng: png,
    afterPng: png,
  });
  try {
    for (const dir of [fixture.beforeDir, fixture.afterDir]) {
      fs.writeFileSync(path.join(dir, 'home@400.hover.png'), png);
    }
    const result = report({ ...fixture, layout: 'visual-first' });
    const md = fs.readFileSync(result.reportMdPath, 'utf8');
    const caretSection = md.split('\n### ').find((part) => /^Caret/.test(part)) ?? '';
    const [, hover] = caretSection.split('**While hovered**');
    assert.match((hover ?? '').match(/^Also in view:.*$/m)?.[0] ?? '', /span\.label|Docs/);
  } finally {
    rmTmp(fixture.root);
  }
});

test('section names describe repeated titles and shared button text', () => {
  const subject = { tag: 'h2', cls: 'card-title', path: 'h2', texts: ['', ''], count: 2, sameSelectorCount: 2 };
  assert.equal(sectionTitle(subject), 'Card titles');
  assert.equal(
    sectionTitle({ ...subject, tag: 'button', cls: '', texts: ['Add to basket', 'Add to basket'] }),
    'Add to basket buttons',
  );
});
for (const layout of ['visual-first', 'legacy']) {
  test(`${layout} groups identical padding changes only when requested`, () => {
    const map = (padding) =>
      makeMap({
        elements: Object.fromEntries(
          [0, 1, 2].map((i) => [
            `div:nth-child(${i + 1})`,
            { cls: 'card', rect: [20, 20 + i * 180, 100, padding === '24px' ? 96 : 80], style: { padding } },
          ]),
        ),
      });
    const fixture = pairFixture({
      surface: 'home@1280',
      before: map('16px'),
      after: map('24px'),
      beforePng: solidPng(400, 600),
      afterPng: solidPng(400, 600),
    });
    try {
      const result = report({ ...fixture, layout, padBy: 0 });
      const json = JSON.parse(fs.readFileSync(result.reportJsonPath, 'utf8'));
      const md = fs.readFileSync(result.reportMdPath, 'utf8');
      if (layout === 'visual-first')
        assert.ok(md.includes('All 3 cards change padding from `16px` to `24px`. Each is now 16px taller.'));
      assert.match(md, layout === 'visual-first' ? /### .*Cards/ : /### .*div.card/);
      assert.equal(json.surfaces[0].regions.length, layout === 'visual-first' ? 1 : 3);
      assert.equal((md.match(/^### /gm) ?? []).length, layout === 'visual-first' ? 1 : 3);
    } finally {
      rmTmp(fixture.root);
    }
  });
}

for (const layout of ['visual-first', 'legacy']) {
  for (const driven of [true, false]) {
    test(`${layout} preserves ${driven ? 'driven checked sibling' : 'parent and child'} changes once`, () => {
      const owner = driven ? 'body > input:nth-child(1)' : 'body > div:nth-child(1)';
      const target = driven ? 'body > label:nth-child(2)' : `${owner} > p:nth-child(1)`;
      const map = (changed) =>
        makeMap({
          elements: {
            [owner]: {
              tag: driven ? 'input' : 'div',
              cls: driven ? 'opt' : 'card',
              rect: [20, 20, 200, 100],
              style: driven ? {} : { padding: changed ? '16px' : '8px', height: changed ? '120px' : '100px' },
            },
            [target]: {
              tag: driven ? 'label' : 'p',
              cls: driven ? 'lbl' : 'title',
              rect: [30, 40, 100, 30],
              style: {
                color: !driven && changed ? '#ff0000' : '#000000',
                ...(!driven ? { height: changed ? '40px' : '30px' } : {}),
              },
            },
          },
          ...(driven
            ? { states: { [owner]: { checked: { [target]: { color: changed ? '#ff0000' : '#000000' } } } } }
            : {}),
        });
      const fixture = pairFixture({
        surface: 'home@1280',
        before: map(false),
        after: map(true),
        beforePng: solidPng(400, 300),
        afterPng: solidPng(400, 300),
      });
      try {
        const result = report({ ...fixture, layout, padBy: 0 });
        const md = fs.readFileSync(result.reportMdPath, 'utf8');
        const colorRow = driven && layout === 'visual-first' ? /\| `:checked color` \|/g : /\| `color` \|/g;
        assert.equal((md.match(colorRow) ?? []).length, 1, md);
        if (driven) {
          assert.match(md, /:checked/);
          if (layout === 'visual-first') assert.match(md, /### Label/);
        } else {
          assert.match(md, /16px/);
          assert.equal((md.match(/\| `height` \| `30px` \| `40px` \|/g) ?? []).length, 1, md);
        }
      } finally {
        rmTmp(fixture.root);
      }
    });
  }
}

test('crop limit names all merged sections', () => {
  const map = (changed) =>
    makeMap({
      elements: {
        'h2.card-title': {
          tag: 'h2',
          cls: 'card-title',
          rect: [20, 20, 100, 30],
          style: { color: changed ? '#ff0000' : '#000000' },
        },
        'button.cta': {
          tag: 'button',
          cls: 'cta',
          rect: [20, 200, 100, 30],
          style: { padding: changed ? '16px' : '8px' },
        },
        'p.note': { tag: 'p', cls: 'note', rect: [20, 400, 100, 30], style: { fontSize: changed ? '20px' : '16px' } },
      },
    });
  const fixture = pairFixture({
    surface: 'home@1280',
    before: map(false),
    after: map(true),
    beforePng: solidPng(400, 600),
    afterPng: solidPng(400, 600),
  });
  try {
    const headings = (layout, maxCrops) => {
      const result = report({ ...fixture, layout, padBy: 0, maxCrops });
      return fs
        .readFileSync(result.reportMdPath, 'utf8')
        .split('\n')
        .filter((line) => line.startsWith('### '));
    };
    assert.deepEqual(headings('visual-first', 8), ['### Card title', '### Cta', '### Note']);
    // Visual-first lists every section past `--max-crops` rather than merging them (Slice 15).
    const limited = headings('visual-first', 1);
    assert.deepEqual(limited, ['### Card title', '### Cta', '### Note']);
    const legacy = headings('legacy', 1);
    assert.equal(legacy.length, 1);
    assert.match(legacy[0], /### .*`button.cta` · 3 elements restyled/);
  } finally {
    rmTmp(fixture.root);
  }
});

test('a crop caption excludes elements whose padding alone overlaps the crop', () => {
  const map = (color) =>
    makeMap({
      elements: {
        'div.main-card': { cls: 'main-card', rect: [0, 20, 236, 24], style: { color } },
        'div.side-card': { cls: 'side-card', rect: [265, 20, 70, 24], style: { color } },
      },
    });
  const png = solidPng(400, 200);
  const fixture = pairFixture({
    surface: 'home@400',
    before: map('#000000'),
    after: map('#ff0000'),
    beforePng: png,
    afterPng: png,
  });
  try {
    const result = report({ ...fixture, layout: 'visual-first', pad: 12, minWidth: 260 });
    const md = fs.readFileSync(result.reportMdPath, 'utf8');
    const main = md.split('### Main card')[1]?.split('### ')[0] ?? '';
    assert.match(main, /\| Before \| After \|/);
    assert.doesNotMatch(main, /Also in view:.*Side card/);
  } finally {
    rmTmp(fixture.root);
  }
});
