// RV15-11: the summary line lists up to three widths (SPEC § Summary line), as it does pages; past
// three it counts them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { generateStructuralStyleMapReportForTesting as generateReport } from '../dist/report.js';
import { reportCommentSummary } from '../dist/report-comment.js';
import { makeMap, mkTmp, rmTmp, solidPng, writeCapture } from './helpers.mjs';

for (const [widths, expected] of [
  [[390, 768, 1280], / at 390, 768 and 1280px wide: 1 element\.$/m],
  [[390, 768, 1024, 1280], / at 4 widths: 1 element\.$/m],
]) {
  test(`${widths.length} widths ${widths.length <= 3 ? 'are listed' : 'are counted'} in the summary line (RV15-11)`, (t) => {
    const root = mkTmp('styleproof-widths-');
    t.after(() => rmTmp(root));
    for (const side of ['before', 'after'])
      for (const width of widths) {
        const map = makeMap({
          elements: {
            'body > h1': {
              tag: 'h1',
              cls: 'title',
              rect: [20, 20, 200, 40],
              style: { color: side === 'before' ? 'rgb(0, 0, 0)' : 'rgb(200, 0, 0)' },
            },
          },
        });
        writeCapture(path.join(root, side), `home@${width}`, map, solidPng(width, 300));
      }
    const result = generateReport({
      layout: 'visual-first',
      beforeDir: path.join(root, 'before'),
      afterDir: path.join(root, 'after'),
      outDir: path.join(root, 'report'),
    });
    const md = fs.readFileSync(result.reportMdPath, 'utf8');
    assert.match(md.split('\n').find((l) => l.startsWith('**')) ?? md, expected);
  });
}

test('a new or removed surface is in the summary scope its count includes (RV19-05)', (t) => {
  const root = mkTmp('styleproof-scope-one-sided-');
  t.after(() => rmTmp(root));
  const title = (color) =>
    makeMap({ elements: { 'body > h1': { tag: 'h1', cls: 'title', rect: [20, 20, 200, 40], style: { color } } } });
  writeCapture(path.join(root, 'before'), 'home@900', title('rgb(0, 0, 0)'), solidPng(900, 300));
  writeCapture(path.join(root, 'after'), 'home@900', title('rgb(200, 0, 0)'), solidPng(900, 300));
  writeCapture(path.join(root, 'after'), 'pricing@900', title('rgb(0, 0, 0)'), solidPng(900, 300));
  writeCapture(path.join(root, 'before'), 'legacy@1280', title('rgb(0, 0, 0)'), solidPng(1280, 300));
  const result = generateReport({
    layout: 'visual-first',
    beforeDir: path.join(root, 'before'),
    afterDir: path.join(root, 'after'),
    outDir: path.join(root, 'report'),
  });
  const md = fs.readFileSync(result.reportMdPath, 'utf8');
  // One restyled title on home, one new surface and one removed one: three changes on three pages.
  assert.match(
    md.split('\n').find((l) => l.startsWith('**')) ?? md,
    /^\*\*3 changes to review\*\* on `home`, `legacy` and `pricing` at 900 and 1280px wide: 1 element\.$/,
  );
});

test('a summary whose changes are all new or removed surfaces still names their pages and widths (RV20-03)', (t) => {
  const root = mkTmp('styleproof-scope-one-sided-only-');
  t.after(() => rmTmp(root));
  const title = makeMap({
    elements: { 'body > h1': { tag: 'h1', cls: 'title', rect: [20, 20, 200, 40], style: { color: 'rgb(0, 0, 0)' } } },
  });
  for (const side of ['before', 'after']) writeCapture(path.join(root, side), 'home@1280', title, solidPng(1280, 300));
  writeCapture(path.join(root, 'after'), 'pricing@900', title, solidPng(900, 300));
  const result = generateReport({
    layout: 'visual-first',
    beforeDir: path.join(root, 'before'),
    afterDir: path.join(root, 'after'),
    outDir: path.join(root, 'report'),
  });
  const md = fs.readFileSync(result.reportMdPath, 'utf8');
  assert.match(
    md.split('\n').find((l) => l.startsWith('**')) ?? md,
    /^\*\*1 change to review\*\* on `pricing` at 900px wide\.$/,
  );
});

for (const [name, before, after, expected] of [
  [
    'a removed surface, no rule change',
    { 'home@1280': [['.a', 'h1']], 'legacy@900': [['.a', 'h1']] },
    { 'home@1280': [['.a', 'h1']] },
    /^\*\*1 change to review\*\* on `legacy` at 900px wide\.$/,
  ],
  [
    'a new surface with changed rules',
    { 'home@1280': [['.a', 'h1']] },
    { 'home@1280': [['.a', 'h2']], 'pricing@900': [['.a', 'h2', true]] },
    /^\*\*1 change to review\*\* on `pricing` at 900px wide\.$/,
  ],
]) {
  test(`with Change Reach, a summary of only new or removed surfaces gives pages and widths, no element or rule count: ${name} (RV21-02)`, (t) => {
    const root = mkTmp('styleproof-scope-one-sided-reach-');
    t.after(() => rmTmp(root));
    const page = (rules) => ({
      ...makeMap({
        elements: { 'body > p': { tag: 'p', rect: [20, 100, 300, 20], style: { color: 'rgb(0, 0, 0)' } } },
      }),
      reach: {
        version: 2,
        scope: 'compared',
        sheets: ['/app.css'],
        rules: rules.map(([key, hash, used]) => ({ key, hash, sheet: 0, ...(used ? { used: true } : {}) })),
      },
    });
    for (const [side, caps] of [
      ['before', before],
      ['after', after],
    ])
      for (const [key, rules] of Object.entries(caps))
        writeCapture(path.join(root, side), key, page(rules), solidPng(Number(key.split('@')[1]), 300));
    const result = generateReport({
      layout: 'visual-first',
      beforeDir: path.join(root, 'before'),
      afterDir: path.join(root, 'after'),
      outDir: path.join(root, 'report'),
    });
    const md = fs.readFileSync(result.reportMdPath, 'utf8');
    assert.match(md.split('\n').find((l) => l.startsWith('**')) ?? md, expected);
  });
}

// RV22-01: the summary never states a count of 0. A change whose only section is a state layer captured
// on one side has no element; with Change Reach on both sides the scope gives pages and widths only.
for (const [name, before, after, expected] of [
  [
    'a checked layer on head only, no rule change',
    [['hover'], [['.a', 'h1']]],
    [['hover', 'checked'], [['.a', 'h1']]],
    /^\*\*1 change to review\*\* on `home` at 1280px wide\.$/,
  ],
  [
    'a focus layer on base only, a rule changed',
    [['hover', 'focus'], [['.a', 'h1']]],
    [['hover'], [['.a', 'h2', true]]],
    /^\*\*1 change to review\*\* on `home` at 1280px wide\.$/,
  ],
]) {
  test(`with Change Reach, a state layer captured on one side states no zero count: ${name} (RV22-01)`, (t) => {
    const root = mkTmp('styleproof-scope-state-layer-');
    t.after(() => rmTmp(root));
    const capture = ([layers, rules]) => ({
      ...makeMap({
        elements: {
          'body > h1': { tag: 'h1', cls: 'title', rect: [20, 20, 300, 60], style: { color: 'rgb(0, 0, 0)' } },
        },
      }),
      stateLayers: layers,
      reach: {
        version: 2,
        scope: 'compared',
        sheets: ['/app.css'],
        rules: rules.map(([key, hash, used]) => ({ key, hash, sheet: 0, ...(used ? { used: true } : {}) })),
      },
    });
    writeCapture(path.join(root, 'before'), 'home@1280', capture(before), solidPng(1280, 300));
    writeCapture(path.join(root, 'after'), 'home@1280', capture(after), solidPng(1280, 300));
    const result = generateReport({
      layout: 'visual-first',
      beforeDir: path.join(root, 'before'),
      afterDir: path.join(root, 'after'),
      outDir: path.join(root, 'report'),
    });
    const md = fs.readFileSync(result.reportMdPath, 'utf8');
    const summary = md.split('\n').find((l) => l.startsWith('**')) ?? md;
    assert.match(summary, expected);
    assert.doesNotMatch(summary, /\b0 (elements?|changed CSS rules?)\b/);
  });
}

function renderTwoChangeGroups(t, layout) {
  const root = mkTmp('styleproof-summary-count-');
  t.after(() => rmTmp(root));
  const beforeDir = path.join(root, 'before');
  const afterDir = path.join(root, 'after');
  for (const [dir, changed] of [
    [beforeDir, false],
    [afterDir, true],
  ]) {
    const map = makeMap({
      elements: {
        'body > h1': {
          tag: 'h1',
          rect: [20, 20, 200, 40],
          style: { color: changed ? 'rgb(200, 0, 0)' : 'rgb(0, 0, 0)' },
        },
        'body > p': {
          tag: 'p',
          rect: [20, 100, 200, 40],
          style: { 'background-color': changed ? 'rgb(0, 0, 200)' : 'rgb(255, 255, 255)' },
        },
      },
    });
    const { 'body > h1': heading, 'body > p': paragraph } = map.elements;
    writeCapture(dir, 'home@900', makeMap({ elements: { 'body > h1': heading } }), solidPng(900, 300));
    writeCapture(dir, 'about@900', makeMap({ elements: { 'body > p': paragraph } }), solidPng(900, 300));
  }
  return generateReport({ layout, beforeDir, afterDir, outDir: path.join(root, 'report') });
}

test('visual-first summary has one change count across Markdown, HTML and the PR comment', (t) => {
  const result = renderTwoChangeGroups(t, 'visual-first');
  const md = fs.readFileSync(result.reportMdPath, 'utf8');
  const html = fs.readFileSync(result.reportHtmlPath, 'utf8');
  const comment = reportCommentSummary(md, { imageBase: '' });
  for (const output of [md, html, comment]) {
    assert.match(output, /2 changes to review/);
    assert.doesNotMatch(output, /\d+ distinct changes?/);
  }
});

test('legacy summaries keep the distinct-changes line', (t) => {
  for (const layout of [undefined, 'legacy']) {
    const result = renderTwoChangeGroups(t, layout);
    const md = fs.readFileSync(result.reportMdPath, 'utf8');
    assert.match(
      md,
      /^\*\*2 distinct changes\*\* \(2 computed-style difference\(s\)\) in 2 changed surface bases with an existing baseline\.$/m,
    );
  }
});
