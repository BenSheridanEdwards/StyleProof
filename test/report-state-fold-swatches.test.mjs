import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { generateStructuralStyleMapReportForTesting as generateReport } from '../dist/report.js';
import { makeMap, mkTmp, rmTmp, solidPng, writeCapture } from './helpers.mjs';
import * as sections from '../dist/report/change-sections.js';

test('resting CSS folds longhands and labels color followers', () => {
  const props = [
    'color',
    'caret-color',
    ...['top', 'right', 'bottom', 'left'].map((side) => `border-${side}-color`),
  ].map((prop) => ({ prop, before: 'rgb(0, 0, 0)', after: 'rgb(255, 0, 0)' }));
  assert.equal(typeof sections.cssRows, 'function');
  const rows = sections.cssRows([{ kind: 'style', path: 'p', props }]);
  assert.equal(rows[0][0], '`color`');
  assert.match(JSON.stringify(rows), /follows `color`/);
});

for (const [name, options] of [
  ['undrawn border', { follows: true }],
  ['undrawn pseudo-element border', { pseudo: true, follows: true }],
  ['grouped links with different border visibility', { mixed: true }],
  ['drawn border', { drawn: true }],
  ['independent border colour', { independent: true }],
  ['undrawn hover border', { hover: true, follows: true }],
  ['drawn hover border', { hover: true, drawn: true }],
]) {
  test(`visual-first report handles ${name}`, (t) => {
    const root = mkTmp('styleproof-border-followers-');
    t.after(() => rmTmp(root));
    const beforeDir = path.join(root, 'before');
    const afterDir = path.join(root, 'after');
    const target = 'body > a';
    for (const dir of [beforeDir, afterDir]) {
      const before = dir === beforeDir;
      const color = before ? 'rgb(37, 99, 235)' : 'rgb(124, 58, 237)';
      const borderColor = options.independent && !before ? 'rgb(204, 0, 0)' : color;
      const changes = { color };
      const drawing = {};
      for (const side of ['top', 'right', 'bottom', 'left']) {
        changes[`border-${side}-color`] = borderColor;
        drawing[`border-${side}-style`] = 'none';
        drawing[`border-${side}-width`] = '0px';
      }
      for (const side of ['block-start', 'block-end', 'inline-start', 'inline-end']) {
        changes[`border-${side}-color`] = borderColor;
      }
      const painted = { 'border-top-style': 'solid', 'border-top-width': '1px' };
      const border = options.drawn && !before ? painted : {};
      const style = options.hover ? drawing : { ...drawing, ...changes, ...border };
      const map = makeMap({
        elements: {
          [target]: {
            tag: 'a',
            cls: 'nav-link',
            rect: [20, 20, 100, 20],
            ...(options.pseudo ? { style: {}, pseudo: { '::before': style } } : { style }),
          },
          ...(options.mixed
            ? {
                'body > a:nth-child(2)': {
                  tag: 'a',
                  cls: 'nav-link',
                  rect: [20, 50, 100, 20],
                  style: { ...drawing, ...changes, ...painted },
                },
              }
            : {}),
        },
        ...(options.hover ? { states: { [target]: { hover: { [target]: { ...changes, ...border } } } } } : {}),
      });
      writeCapture(dir, 'home@390', map, solidPng(390, 180));
    }
    const result = generateReport({ beforeDir, afterDir, outDir: path.join(root, 'report'), layout: 'visual-first' });
    const md = fs.readFileSync(result.reportMdPath, 'utf8');
    if (options.mixed) {
      const sentences = md.split('\n').filter((line) => /changes .*text colour/.test(line));
      assert.equal(sentences.length, 2);
      assert.doesNotMatch(sentences[0], /border colour/);
      assert.match(sentences[1], /border colour/);
      return;
    }
    const section = md.split(/^### Nav link\b/m)[1]?.split(/^### /m)[0] ?? '';
    const sentence = section.split('\n').find((line) => line.includes('text colour')) ?? '';
    assert.match(sentence, /text colour/);
    const row = new RegExp(
      '^\\| `' + (options.hover ? ':hover ' : options.pseudo ? '::before ' : '') + 'border-color`([^|]*)\\|',
      'm',
    ).exec(section);
    assert.ok(row, section);
    if (options.follows) {
      assert.doesNotMatch(sentence, /border colour/);
      assert.match(row[1], /follows `color`/);
    } else {
      assert.match(sentence, /border colour/);
      assert.doesNotMatch(row[1], /follows/);
    }
  });
}
