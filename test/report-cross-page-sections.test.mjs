import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { generateStructuralStyleMapReportForTesting as report } from '../dist/report.js';
import { makeMap, pairFixture, solidPng, rmTmp, writeCapture } from './helpers.mjs';

/**
 * Gap 4: one change = one section across pages. Two pages share a restyled button; each page also
 * has a change of its own, so the pages' findings differ and they are two change groups.
 */
function twoPages({ homeButton = '#ff0000', pricingButton = '#ff0000', pricingText = 'Buy' } = {}) {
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

test('an identical change on two pages is one section that names both pages and every element', () => {
  const fixture = twoPages();
  try {
    const { md, html } = read(fixture);
    assert.deepEqual(
      headings(md).filter((h) => /button/i.test(h)),
      ['### Buttons'],
      md,
    );
    const buttons = section(md, 'Buttons');
    assert.match(buttons, /^Both buttons \(Save, Buy\) change text colour from black to red\.$/m);
    assert.match(buttons, /^_On home @ 1280 · pricing @ 1280_$/m);
    assert.match(html, /<p class="page">On home @ 1280 · pricing @ 1280<\/p>/);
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
    // The shared button change, the heading and the paragraph.
    assert.equal(headings(md).length, 3, md);
    assert.match(md, /^\*\*3 changes to review\*\* on `home` and `pricing` at 1280px wide: 4 elements\.$/m);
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
    assert.deepEqual(folded.shownIn, { representative: 'home@1280', paths: ['body > button'], title: 'Buttons' });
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
