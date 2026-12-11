// #1611: "1 visible element was added or removed" said how many but not which. The report, its
// HTML page and the PR comment now name each one and its pages, in the words a restyled element
// gets ("the Start a log link"), while the count, the verdict and report.json stay as they were.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { generateStyleMapReport } from '../dist/report.js';
import { reportCommentSummary } from '../dist/report-comment.js';
import { makeMap, rmTmp, solidPng, tmpDirs, writeCapture } from './helpers.mjs';

const NAV = 'body > header:nth-child(1) > nav:nth-child(2)';
const CTA = 'body > main:nth-child(2) > a:nth-child(1)';
const link = (n, text) => ({
  [`${NAV} > a:nth-child(${n})`]: {
    tag: 'a',
    cls: 'top-link',
    rect: [900 + n * 80, 20, 60, 20],
    style: { display: 'inline-block' },
    text,
  },
});

/** A page with a header nav of `links` and a call-to-action link in `ctaColour`. */
function page(links, ctaColour) {
  return {
    ...makeMap({
      elements: {
        body: { tag: 'body', rect: [0, 0, 1280, 800], style: { display: 'block' } },
        'body > header:nth-child(1)': { tag: 'header', cls: 'top', rect: [0, 0, 1280, 60] },
        [NAV]: { tag: 'nav', rect: [900, 10, 380, 40] },
        ...Object.assign({}, ...links.map((text, i) => link(i + 1, text))),
        [CTA]: {
          tag: 'a',
          cls: 'cta',
          rect: [40, 200, 160, 44],
          style: { display: 'inline-block', 'background-color': ctaColour },
          text: 'Start a log',
        },
      },
    }),
    viewport: { width: 1280, height: 800 },
  };
}

function report(t, pages) {
  const dirs = tmpDirs();
  t.after(() => rmTmp(dirs.root));
  for (const [key, [before, after]] of Object.entries(pages)) {
    writeCapture(dirs.beforeDir, key, before, solidPng(1280, 800, [240, 240, 240]));
    writeCapture(dirs.afterDir, key, after, solidPng(1280, 800, [230, 230, 230]));
  }
  const result = generateStyleMapReport(dirs);
  return {
    md: fs.readFileSync(result.reportMdPath, 'utf8'),
    html: fs.readFileSync(path.join(dirs.outDir, 'report.html'), 'utf8'),
    json: JSON.parse(fs.readFileSync(result.reportJsonPath, 'utf8')),
  };
}

const GREEN = 'rgb(21, 128, 61)';
const TEAL = 'rgb(15, 118, 110)';

test('a new nav link beside a restyle is named with its page in the report, its HTML and the comment', (t) => {
  const { md, html, json } = report(t, {
    'index@1280': [page(['Home', 'About'], GREEN), page(['Home', 'About', 'Rows'], TEAL)],
    'about@1280': [page(['Home', 'About'], GREEN), page(['Home', 'About'], TEAL)],
  });
  const named =
    '🧱 **1 visible element was added or removed** — it needs review.\n- The Rows link was added on index @ 1280.';
  assert.ok(md.includes(named), md);
  assert.ok(reportCommentSummary(md).includes(named), 'the comment names it too');
  assert.match(html, /<li>The Rows link was added on index @ 1280\.<\/li>/);
  // Named, not recounted: the count and the verdict's inputs are what they were.
  assert.equal(json.reviewableCounts.dom, 1);
  assert.equal(json.content.elevatedVisibleStructure, 1);
});

test('one element added or removed on several pages is counted once and named with every page', (t) => {
  const { md } = report(t, {
    'index@1280': [page(['Home', 'About', 'Help'], GREEN), page(['Home', 'About'], GREEN)],
    'about@1280': [page(['Home', 'About', 'Help'], GREEN), page(['Home', 'About'], GREEN)],
  });
  assert.ok(
    md.includes(
      '🧱 **1 visible element was added or removed** — it needs review.\n- The Help link was removed from about @ 1280 and index @ 1280.',
    ),
    md,
  );
});
