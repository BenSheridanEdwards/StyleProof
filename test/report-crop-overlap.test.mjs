import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeMap, pairFixture, solidPng, rmTmp } from './helpers.mjs';
import { generateStructuralStyleMapReportForTesting as reportWithoutLayoutDefault } from '../dist/report.js';
import { withLegacyReportLayout } from './with-legacy-report-layout.mjs';

const report = withLegacyReportLayout(reportWithoutLayoutDefault);

const caret = 'body > header:nth-child(1) > span:nth-child(1)';
const cta = 'body > main:nth-child(2) > button:nth-child(1)';
test('visual-first crops name foreign changes inside the expanded window', () => {
  const map = (after) =>
    makeMap({
      elements: {
        'body > header:nth-child(1)': { tag: 'header', rect: [0, 0, 900, 48] },
        [caret]: {
          tag: 'span',
          cls: 'caret',
          rect: [150, 16, 12, 16],
          style: { color: after ? '#2563eb' : '#9ca3af' },
        },
        [cta]: {
          tag: 'button',
          cls: 'cta',
          rect: [40, 110, 180, 52],
          style: { 'background-color': after ? '#dc2626' : '#2563eb' },
        },
      },
    });
  const dirs = pairFixture({
    surface: 'page@900',
    before: map(false),
    after: map(true),
    beforePng: solidPng(900, 400),
    afterPng: solidPng(900, 400),
  });
  try {
    for (const layout of ['legacy', undefined, 'visual-first']) {
      const result = report({ ...dirs, padBy: 0, layout });
      const md = fs.readFileSync(result.reportMdPath, 'utf8');
      if (layout !== 'visual-first') {
        assert.doesNotMatch(md, /Also in view/);
        continue;
      }
      const regions = JSON.parse(fs.readFileSync(result.reportJsonPath, 'utf8')).surfaces[0].regions;
      assert.ok(regions.length >= 2);
      assert.ok(regions.some((r) => r.paths.includes(caret)));
      assert.ok(regions.some((r) => r.paths.includes(cta)));
      const section = md
        .split('\n### ')
        .slice(1)
        .find((s) => s.includes('caret'));
      assert.match(section, /Also in view:.*button\.cta/);
    }
  } finally {
    rmTmp(dirs.root);
  }
});

test('a crop names the changed label only when the label is in view', async (t) => {
  // The checkbox owns a `:checked` rule that restyles the label: the caption names the target
  // (the label), never the owner, and only in a crop of that state.
  const checkbox = 'body > input:nth-child(2)';
  const label = 'body > label:nth-child(3)';
  for (const labelY of [30, 350])
    await t.test(`label at y=${labelY}`, () => {
      const map = (after) =>
        makeMap({
          elements: {
            [caret]: { tag: 'span', cls: 'caret', rect: [150, 16, 12, 16], style: { color: after ? 'blue' : 'red' } },
            [checkbox]: { tag: 'input', cls: 'opt', rect: [110, 18, 16, 16] },
            [label]: { tag: 'label', cls: 'choice', rect: [130, labelY, 60, 20], style: { color: 'black' } },
          },
          states: {
            [caret]: { checked: { [caret]: { color: after ? 'orange' : 'gray' } } },
            [checkbox]: { checked: { [label]: { color: after ? 'green' : 'purple' } } },
          },
        });
      const png = solidPng(900, 500);
      const dirs = pairFixture({
        surface: 'page@900',
        before: map(false),
        after: map(true),
        beforePng: png,
        afterPng: png,
      });
      try {
        for (const dir of [dirs.beforeDir, dirs.afterDir]) fs.writeFileSync(`${dir}/page@900.checked.png`, png);
        const result = report({ ...dirs, layout: 'visual-first' });
        const section = fs
          .readFileSync(result.reportMdPath, 'utf8')
          .split(/^### /m)
          .find((part) => part.startsWith('Caret'));
        const [rest, checked] = section.split(/\*\*While checked\*\*/);
        assert.ok(checked, 'the caret section has a :checked crop');
        assert.doesNotMatch(section, /Also in view:.*input\.opt/);
        assert.doesNotMatch(rest, /Also in view:.*label\.choice/, 'a resting crop never names a :checked change');
        if (labelY === 30) assert.match(checked, /Also in view:.*label\.choice/);
        else assert.doesNotMatch(checked, /Also in view:.*label\.choice/);
      } finally {
        rmTmp(dirs.root);
      }
    });
});
