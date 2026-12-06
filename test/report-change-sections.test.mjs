import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sectionTitle } from '../dist/report/section-title.js';

import { generateStructuralStyleMapReportForTesting as report } from '../dist/report.js';
import { makeMap, pairFixture, solidPng, rmTmp } from './helpers.mjs';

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
          style: { padding: '8px' },
        },
      },
      states: Object.fromEntries(
        [logo, ...nav].map((p) => [p, { hover: { [p]: { color: changed ? '#ff0000' : '#000000' } } }]),
      ),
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
    const result = report({ ...fixture, layout: 'visual-first', padBy: 100 });
    const md = fs.readFileSync(result.reportMdPath, 'utf8');
    const section = (title) => md.split('\n### ').find((part) => part.startsWith(`${title}\n`)) ?? '';
    const captions = (part) => part.match(/^Also in view:.*$/gm) ?? [];
    await t.test('other sections name the logo once per crop', () => {
      for (const title of ['Get started button', 'Nav links']) {
        assert.deepEqual(captions(section(title)), ['Also in view: `a.logo` (Acme link)']);
      }
    });
    await t.test('the logo caption groups nav links only in the hover crop', () => {
      const [rest, hover] = section('Acme link').split('**While hovered**');
      assert.deepEqual(captions(rest), ['Also in view: `button.btn` (Get started button)']);
      assert.deepEqual(captions(hover ?? ''), ['Also in view: `a.nav-link` ×2 (Nav links)']);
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
