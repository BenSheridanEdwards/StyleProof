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

/** A page with a header nav of `links`, a call-to-action link in `ctaColour`, and `extra` elements. */
function page(links, ctaColour, extra = {}) {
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
        ...extra,
      },
    }),
    viewport: { width: 1280, height: 800 },
  };
}

function report(t, pages, options = {}) {
  const dirs = tmpDirs();
  t.after(() => rmTmp(dirs.root));
  for (const [key, [before, after]] of Object.entries(pages)) {
    writeCapture(dirs.beforeDir, key, before, solidPng(400, 300, [240, 240, 240]));
    writeCapture(dirs.afterDir, key, after, solidPng(400, 300, [230, 230, 230]));
  }
  const result = generateStyleMapReport({ ...dirs, ...options });
  return {
    md: fs.readFileSync(result.reportMdPath, 'utf8'),
    html: fs.readFileSync(path.join(dirs.outDir, 'report.html'), 'utf8'),
    json: JSON.parse(fs.readFileSync(result.reportJsonPath, 'utf8')),
  };
}

const GREEN = 'rgb(21, 128, 61)';
const TEAL = 'rgb(15, 118, 110)';
const COUNT_ONE = '🧱 **1 visible element was added or removed** — it needs review.';
/** The lines naming elements under the 🧱 count. */
const namedLines = (md) =>
  md.split('\n').filter((line) => line.startsWith('- ') && / (?:added on|removed from) /.test(line));

test('a new nav link beside a restyle is named with its page in the report, its HTML and the comment', (t) => {
  const { md, html, json } = report(t, {
    'index@1280': [page(['Home', 'About'], GREEN), page(['Home', 'About', 'Rows'], TEAL)],
    'about@1280': [page(['Home', 'About'], GREEN), page(['Home', 'About'], TEAL)],
  });
  const named = `${COUNT_ONE}\n\n- The Rows link was added on \`index\` at 1280px wide.`;
  assert.ok(md.includes(named), md);
  assert.ok(reportCommentSummary(md).includes(named), 'the comment names it too');
  assert.match(html, /<li>The Rows link was added on <code>index<\/code> at 1280px wide\.<\/li>/);
  // Named, not recounted: the count and the verdict's inputs are what they were.
  assert.equal(json.reviewableCounts.dom, 1);
  assert.equal(json.content.elevatedVisibleStructure, 1);
});

test('one element added or removed on several pages is counted once and named with every page', (t) => {
  const { md, html } = report(t, {
    'index@1280': [page(['Home', 'About', 'Help'], GREEN), page(['Home', 'About'], GREEN)],
    'about@1280': [page(['Home', 'About', 'Help'], GREEN), page(['Home', 'About'], GREEN)],
  });
  assert.ok(
    md.includes(`${COUNT_ONE}\n\n- The Help link was removed from \`about\` and \`index\` at 1280px wide.`),
    md,
  );
  // Opening the report, the count is still report.html's one-line verdict in the page header.
  assert.match(html, /<p class="summary">🧱 <strong>1 visible element was added or removed<\/strong>/);
});

test('an element with a different label on each page is named so the name holds on every page', (t) => {
  const { md } = report(t, {
    'about@1280': [page(['Home', 'About'], GREEN), page(['Home', 'About', 'Team'], GREEN)],
    'index@1280': [page(['Home', 'About'], GREEN), page(['Home', 'About', 'Rows'], GREEN)],
    'zebra@1280': [page(['Home', 'About'], GREEN), page(['Home', 'About', 'Pricing'], GREEN)],
  });
  assert.deepEqual(namedLines(md), ['- The top link was added on `about`, `index` and `zebra` at 1280px wide.']);
});

test('a link added on every page of a larger site is one bounded line', (t) => {
  const pages = {};
  for (let i = 0; i < 12; i++) {
    for (const width of [390, 768, 1280]) {
      pages[`page-${i}@${width}`] = [page(['Home', 'About'], GREEN), page(['Home', 'About', 'Help'], GREEN)];
    }
  }
  const { md } = report(t, pages);
  assert.deepEqual(namedLines(md), ['- The Help link was added on 12 pages at 390, 768 and 1280px wide.']);
});

test('elements that read the same are one counted line, and lines follow the page order', (t) => {
  const box = (n) => ({
    [`body > main:nth-child(2) > div:nth-child(${n})`]: { tag: 'div', rect: [40, 300 + n * 30, 200, 20] },
  });
  const item = (n) => ({
    [`body > main:nth-child(2) > ul:nth-child(20) > li:nth-child(${n}) > a:nth-child(1)`]: {
      tag: 'a',
      rect: [40, 500 + n * 10, 100, 8],
      text: `Item ${n}`,
    },
  });
  // Written in map order 8 to 12, then 1 to 7.
  const items = Object.assign({}, ...[8, 9, 10, 11, 12, 1, 2, 3, 4, 5, 6, 7].map(item));
  const { md } = report(t, {
    'index@1280': [page(['Home'], GREEN), page(['Home'], GREEN, { ...box(2), ...box(3), ...items })],
  });
  const lines = namedLines(md);
  assert.equal(lines[0], '- 2 elements were added on `index` at 1280px wide.');
  assert.deepEqual(
    lines.slice(1).map((line) => line.match(/Item \d+/)[0]),
    Array.from({ length: 12 }, (_, i) => `Item ${i + 1}`),
  );
  assert.equal(new Set(lines).size, lines.length, 'no line twice');
  assert.match(md, /🧱 \*\*14 visible elements were added or removed\*\*/);
});

test('the named lines go first when the comment would otherwise be cut', (t) => {
  const { md } = report(t, {
    'index@1280': [page(['Home', 'About'], GREEN), page(['Home', 'About', 'Rows'], TEAL)],
    'about@1280': [page(['Home', 'About'], GREEN), page(['Home', 'About'], TEAL)],
  });
  const full = reportCommentSummary(md);
  const tight = reportCommentSummary(md, { maxChars: full.length - 5 });
  assert.doesNotMatch(tight, /size limit/, 'nothing the comment had without the names is cut');
  assert.doesNotMatch(tight, /The Rows link/);
  for (const heading of full.split('\n').filter((line) => line.startsWith('### ')))
    assert.ok(tight.includes(heading), heading);
});
