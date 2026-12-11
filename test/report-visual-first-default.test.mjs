import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { generateStyleMapReport } from '../dist/report.js';
import { makeMap, solidPng, pairFixture, rmTmp } from './helpers.mjs';

function caretPair({ hover = false } = {}) {
  const target = 'body > span:nth-child(1)';
  const caret = (color) =>
    makeMap({
      elements: {
        body: { tag: 'body', cls: '', rect: [0, 0, 1280, 800], style: {} },
        [target]: { tag: 'span', cls: 'caret', rect: [40, 40, 12, 16], style: { color } },
      },
      ...(hover ? { states: { [target]: { hover: { [target]: { 'background-color': color } } } } } : {}),
    });
  return pairFixture({
    surface: 'home@1280',
    before: caret('rgb(0, 0, 0)'),
    after: caret('rgb(255, 0, 0)'),
    beforePng: solidPng(1280, 800),
    afterPng: solidPng(1280, 800),
  });
}

test('omitting layout writes the visual-first report', () => {
  const { beforeDir, afterDir, outDir, root } = caretPair();
  try {
    const res = generateStyleMapReport({ beforeDir, afterDir, outDir });
    const md = fs.readFileSync(res.reportMdPath, 'utf8');
    const json = JSON.parse(fs.readFileSync(res.reportJsonPath, 'utf8'));
    assert.match(md, /styleproof-section /);
    const region = json.surfaces[0].regions[0];
    assert.ok(region.images.before);
    assert.ok(region.images.after);
    assert.equal(region.images.zoom, undefined);
    assert.equal(region.images.composite, undefined);
    assert.equal(region.images.annotated, undefined);
  } finally {
    rmTmp(root);
  }
});

test('layout: legacy still writes the previous default crops and wording', () => {
  const { beforeDir, afterDir, outDir, root } = caretPair();
  try {
    const res = generateStyleMapReport({ beforeDir, afterDir, outDir, layout: 'legacy' });
    const md = fs.readFileSync(res.reportMdPath, 'utf8');
    const region = JSON.parse(fs.readFileSync(res.reportJsonPath, 'utf8')).surfaces[0].regions[0];
    assert.match(region.images.zoom, /-zoom\.png$/);
    assert.doesNotMatch(md, /styleproof-section /);
  } finally {
    rmTmp(root);
  }
});

test('zoomBelow and foldDetailsAt affect legacy reports only', () => {
  const { beforeDir, afterDir, outDir, root } = caretPair({ hover: true });
  const render = (suffix, options) => {
    const result = generateStyleMapReport({ beforeDir, afterDir, outDir: outDir + suffix, ...options });
    return {
      markdown: fs.readFileSync(result.reportMdPath, 'utf8'),
      regions: JSON.parse(fs.readFileSync(result.reportJsonPath, 'utf8')).surfaces[0].regions,
    };
  };
  try {
    const zoomAndFold = { zoomBelow: 64, foldDetailsAt: 0 };
    const noZoomOrFold = { zoomBelow: 0, foldDetailsAt: Infinity };
    const legacy = render('-legacy', { layout: 'legacy', ...zoomAndFold });
    const legacyUnfolded = render('-legacy-unfolded', { layout: 'legacy', ...noZoomOrFold });
    assert.match(legacy.regions[0].images.zoom, /-zoom\.png$/);
    assert.equal(legacyUnfolded.regions[0].images.zoom, undefined);
    assert.match(legacy.markdown, /<summary>[^<]*propert/i);
    assert.doesNotMatch(legacyUnfolded.markdown, /<summary>[^<]*propert/i);
    const visualFirst = render('-default', zoomAndFold);
    assert.match(visualFirst.markdown, /hover/i);
    assert.equal(visualFirst.regions[0].images.zoom, undefined);
    assert.deepEqual(visualFirst, render('-default-unfolded', noZoomOrFold));
  } finally {
    rmTmp(root);
  }
});
