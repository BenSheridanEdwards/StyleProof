// #1594: the report's lines about elements added or removed on every page, each pinned as the
// reader sees it, so putting back "Global chrome", "surface base" or an "(s)" plural fails here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { generateStyleMapReport } from '../dist/report.js';
import { makeMap, rmTmp, solidPng, tmpDirs, writeCapture } from './helpers.mjs';

const SIDEBAR = 'body > nav:nth-child(1)';
const PAGES = ['home@1280', 'settings@1280', 'account@1280'];

const sidebar = (extra = {}, inventory) => ({
  ...makeMap({
    elements: {
      body: { tag: 'body', rect: [0, 0, 400, 300] },
      [SIDEBAR]: { tag: 'nav', cls: 'sidebar', rect: [0, 0, 80, 300] },
      ...extra,
    },
  }),
  ...(inventory ? { inventory } : {}),
});
const links = (n) =>
  Object.fromEntries(
    Array.from({ length: n }, (_, i) => [
      `${SIDEBAR} > a:nth-child(${i + 1})`,
      { tag: 'a', cls: 'side-link', rect: [0, i * 40, 80, 40], text: `Item ${i + 1}` },
    ]),
  );
const inventory = (n) =>
  Array.from({ length: n }, (_, i) => ({ key: `nav-link:item-${i + 1}`, kind: 'nav-link', label: `Item ${i + 1}` }));
const badge = (rect) => ({ [`${SIDEBAR} > span:nth-child(9)`]: { tag: 'span', cls: 'badge', rect, text: 'New' } });

// A link added to the sidebar on every page, with the navigable inventory captured.
const LINK_ADDED = [() => sidebar(links(1), inventory(1)), () => sidebar(links(2), inventory(2))];
// Two links added on every page.
const TWO_LINKS_ADDED = [() => sidebar(links(1)), () => sidebar(links(3))];
// A visible badge (not a link or control) added on every page.
const BADGE_ADDED = [() => sidebar(), () => sidebar(badge([0, 200, 40, 20]))];
// A zero-size badge added on every page: it cannot be seen.
const HIDDEN_BADGE_ADDED = [() => sidebar(), () => sidebar(badge([0, 0, 0, 0]))];

function reportLines([before, after], options) {
  const dirs = tmpDirs();
  for (const page of PAGES) {
    writeCapture(dirs.beforeDir, page, before(), solidPng(400, 300));
    writeCapture(dirs.afterDir, page, after(), solidPng(400, 300, [150, 150, 150]));
  }
  try {
    const result = generateStyleMapReport({
      beforeDir: dirs.beforeDir,
      afterDir: dirs.afterDir,
      outDir: dirs.outDir,
      includeContent: true,
      ...options,
    });
    return fs.readFileSync(result.reportMdPath, 'utf8').split('\n');
  } finally {
    rmTmp(dirs.root);
  }
}

const hasLine = (lines, line) => assert.ok(lines.includes(line), `missing line:\n${line}\n\nin:\n${lines.join('\n')}`);

test('a link added on every page: the section says it needs review, and Evidence says why', () => {
  const lines = reportLines(LINK_ADDED, { layout: 'visual-first' });
  hasLine(
    lines,
    '_It is listed once here, not once per page; it sits inside a nav, header or footer. 1 added link or control here needs review; an element that cannot be seen (hidden or zero-size) does not hold the check._',
  );
  hasLine(
    lines,
    '- **Inventory** — ✓ 1 navigable affordance(s) added: nav-link:item-2 (links or controls added on every page that shows their container need review)',
  );
});

test('a link added on every page, legacy layout: the intro and the headline pointer', () => {
  const lines = reportLines(LINK_ADDED, { layout: 'legacy' });
  hasLine(
    lines,
    '_Each element below was added or removed in the same way on every captured page that shows its container (inside a nav, header or footer), so it is listed once here, not once per page. Visible element additions/removals are reviewable and gate the check; approve them with the other changes. Links or controls added on every page (1) need review too; other elements that cannot be seen (hidden or zero-size) stay advisory._',
  );
  hasLine(
    lines,
    '🧱 **1 element(s) added or removed on every page** that shows the container; listed once below. Visible additions/removals need review — approve them with the other changes.',
  );
});

test('a visible badge added on every page: only an element that cannot be seen is said not to hold the check', () => {
  const lines = reportLines(BADGE_ADDED, { layout: 'visual-first' });
  hasLine(
    lines,
    '_It is listed once here, not once per page; it sits inside a nav, header or footer. An element that cannot be seen (hidden or zero-size) does not hold the check._',
  );
});

test('a zero-size badge added on every page: the headline points at the section, which says the result is unchanged', () => {
  const lines = reportLines(HIDDEN_BADGE_ADDED, { layout: 'visual-first' });
  hasLine(
    lines,
    '🧱 **1 element** added or removed on every page that shows its container, listed once below. Added and removed elements do not change the result of this check.',
  );
  hasLine(
    lines,
    '_It is listed once here, not once per page; it sits inside a nav, header or footer. Added and removed elements do not change the result of this check._',
  );
});

test('an element on every page past the crop limit is counted as one element, not one per page', () => {
  const lines = reportLines(TWO_LINKS_ADDED, { layout: 'visual-first', maxCrops: 1 });
  hasLine(
    lines,
    '✂️ **1 change is missing crops**, past the `--max-crops` limit of 1 per surface (1 element added or removed on every page that shows its container). It is still listed and counted; raise `--max-crops` to show the crops.',
  );
});

test('past the display budget, the elements on every page become one line with a written-out plural', () => {
  const lines = reportLines(TWO_LINKS_ADDED, { layout: 'visual-first', maxReportBytes: 1600 });
  hasLine(
    lines,
    '- 2 elements added or removed on every page that shows their container<!-- styleproof-section compact -->',
  );
});
