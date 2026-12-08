import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import { generateStructuralStyleMapReportForTesting as report } from '../dist/report.js';
import { reportCommentSummary } from '../dist/report-comment.js';
import { makeMap, mkTmp, rmTmp, solidPng, tmpDirs, writeCapture } from './helpers.mjs';

/**
 * #1568: in a section folded across pages, whether a line shows an image is read as Markdown reads
 * it. Image-looking text inside an inline code span or a fenced code block is not an image, so it
 * never keeps a "Shown on" label over a group whose crops an output removed, and a fenced example
 * comes out of the Action job summary exactly as it went in. The text-only comment keeps the state
 * on a page's "Also in view" note. Unfolded sections and sections from one page are main's.
 */

const BLUE = '#2563eb';
const PURPLE = '#7c3aed';
const IMAGE_BASE = `https://github.com/BenSheridanEdwards/StyleProof/blob/${'c'.repeat(40)}/pr-7/`;
const SUMMARY = path.resolve('scripts/action-job-summary.mjs');

/** Each page's capture at 1280px; `elements[page](head)` and `states[page](head)` give its map. */
function pages(elements, { states = {}, hover = false } = {}) {
  const dirs = tmpDirs();
  for (const [page, at] of Object.entries(elements))
    for (const [dir, head] of [
      [dirs.beforeDir, false],
      [dirs.afterDir, true],
    ]) {
      const map = makeMap({ elements: at(head), states: states[page]?.(head) ?? {} });
      writeCapture(dir, `${page}@1280`, map, solidPng(400, 300, head ? [220, 220, 220] : [200, 200, 200]));
      if (!hover) continue;
      fs.writeFileSync(
        path.join(dir, `${page}@1280.hover.png`),
        solidPng(400, 300, head ? [150, 150, 150] : [90, 90, 90]),
      );
      fs.writeFileSync(path.join(dir, `${page}@1280.hover.json`), JSON.stringify(makeMap({ elements: at(head) })));
    }
  return dirs;
}

/** report.md, report.html and the unfolded twin of one run. */
function run(fixture, name, options = {}) {
  const outDir = path.join(fixture.root, name);
  const result = report({ ...fixture, outDir, layout: 'visual-first', ...options });
  const twin = path.join(outDir, 'report.unfolded.md');
  return {
    mdPath: result.reportMdPath,
    md: fs.readFileSync(result.reportMdPath, 'utf8'),
    html: fs.readFileSync(path.join(outDir, 'report.html'), 'utf8'),
    unfoldedMd: fs.existsSync(twin) ? fs.readFileSync(twin, 'utf8') : undefined,
  };
}

/** The Action job summary of a report.md file. */
function jobSummary(mdPath) {
  const result = spawnSync(process.execPath, [SUMMARY, mdPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

/** The job summary of Markdown written to a file of its own. */
function summaryOf(md) {
  const dir = mkTmp();
  try {
    fs.writeFileSync(path.join(dir, 'report.md'), md);
    return jobSummary(path.join(dir, 'report.md'));
  } finally {
    rmTmp(dir);
  }
}

/** A section's lines in an output, from its heading to the next heading, with no blank lines at the end. */
function sectionOf(text, title) {
  const lines = text.split('\n');
  const from = lines.indexOf(`### ${title}`);
  if (from < 0) return undefined;
  const next = lines.findIndex((line, i) => i > from && line.startsWith('#'));
  const out = lines.slice(from, next < 0 ? lines.length : next);
  while (out.at(-1) === '') out.pop();
  return out;
}

const labels = (lines) => lines.filter((line) => line.startsWith('_Shown on '));

/** A folded section whose home group holds only `line`, as report.md lays one out. */
const labelled = (line) =>
  [
    '### Logo and Mark buttons',
    '',
    'The Logo and Mark buttons change background from blue to purple.',
    '',
    '_On home @ 1280 and pricing @ 1280_',
    '',
    '_Shown on home @ 1280_',
    '',
    line,
    '',
    '<details>',
    '<summary>Show the CSS</summary>',
    '',
    '</details>',
    '',
  ].join('\n');

/** A primary button, its background blue → purple. */
const button =
  (text, [x, y]) =>
  (head) => ({
    tag: 'button',
    cls: 'btn',
    text,
    rect: [x, y, 100, 40],
    style: { 'background-color': head ? PURPLE : BLUE },
  });

/**
 * The Get started button (home) and the Choose button (pricing) change the same way: one section.
 * Beside each is a span whose Tailwind class `![mask-type:luminance]` (important, arbitrary value)
 * changes another way on each page, so each page's crop lists it under "Also in view".
 */
const bangCaption = () =>
  pages({
    home: (head) => ({
      'body > main > button:nth-child(1)': button('Get started', [20, 100])(head),
      'body > main > span:nth-child(2)': {
        tag: 'span',
        cls: '![mask-type:luminance]',
        text: 'Mask',
        rect: [150, 110, 40, 20],
        style: { color: head ? '#dc2626' : '#111827' },
      },
    }),
    pricing: (head) => ({
      'body > div > button:nth-child(3)': button('Choose', [20, 180])(head),
      'body > div > span:nth-child(4)': {
        tag: 'span',
        cls: '![mask-type:luminance]',
        text: 'Mask',
        rect: [150, 190, 40, 20],
        style: { color: head ? '#16a34a' : '#111827' },
      },
    }),
  });
const BANG_TITLE = 'Get started and Choose buttons';
const BANG_ENTRY = 'Also in view: `span.![mask-type:luminance]` (Element)';

test('an "Also in view" class with ![ in a code span is text: no label stays over a group whose crops went', () => {
  const fixture = bangCaption();
  try {
    const folded = run(fixture, 'folded');
    assert.ok(labels(sectionOf(folded.md, BANG_TITLE)).length === 2, 'report.md labels both pages');
    assert.ok(folded.md.includes(BANG_ENTRY), folded.md);
    for (const [output, text] of [
      ['the PR comment without images', reportCommentSummary(folded.md)],
      ['the job summary', jobSummary(folded.mdPath)],
    ]) {
      const lines = sectionOf(text, BANG_TITLE);
      assert.deepEqual(labels(lines), [], `${output}: ${lines.join('\n')}`);
      for (const page of ['home', 'pricing'])
        assert.ok(lines.includes(`_On ${page} @ 1280: ${BANG_ENTRY}_`), `${output}: ${page}`);
    }
  } finally {
    rmTmp(fixture.root);
  }
});

test('a real image beside a code span holding ![ keeps its label', () => {
  const fixture = bangCaption();
  try {
    const folded = run(fixture, 'folded');
    // The comment with a verified image base shows each page's crops: both labels stay.
    const lines = sectionOf(reportCommentSummary(folded.md, { imageBase: IMAGE_BASE }), BANG_TITLE);
    assert.deepEqual(labels(lines), ['_Shown on home @ 1280_', '_Shown on pricing @ 1280_'], lines.join('\n'));
    assert.ok(lines.includes(BANG_ENTRY), lines.join('\n'));
  } finally {
    rmTmp(fixture.root);
  }
  // In the job summary an image that is not a crop is shown, so its label stays beside the code span.
  const md = labelled('<img src="https://example.com/logo.png" alt="Logo"> beside `span.![mask]`');
  assert.equal(summaryOf(md), md);
});

/**
 * The Save button changes only when hovered, the same on home and pricing, with hover screenshots;
 * the Docs link beside it changes at rest on both, so the hover crop lists it under "Also in view".
 * Each page has a change of its own, so the pages are not one chrome group.
 */
const hoverCaption = () => {
  const save = 'body > main > button:nth-child(1)';
  const at = (own) => (head) => ({
    ...own(head),
    [save]: { ...button('Save', [20, 100])(false) },
    'body > main > a:nth-child(2)': {
      tag: 'a',
      cls: 'docs',
      text: 'Docs',
      rect: [150, 110, 40, 20],
      style: { color: head ? '#dc2626' : '#111827' },
    },
  });
  const hovered = (head) => ({ [save]: { hover: { [save]: { 'background-color': head ? PURPLE : BLUE } } } });
  return pages(
    {
      home: at((head) => ({
        'body > h1': { tag: 'h1', rect: [20, 250, 300, 30], style: { 'font-size': head ? '22px' : '20px' } },
      })),
      pricing: at((head) => ({
        'body > p': { tag: 'p', rect: [20, 250, 300, 30], style: { 'font-size': head ? '18px' : '16px' } },
      })),
    },
    { states: { home: hovered, pricing: hovered }, hover: true },
  );
};

test('the text-only comment keeps the state on a page\'s "Also in view" note', () => {
  const fixture = hoverCaption();
  try {
    const folded = run(fixture, 'folded');
    const md = sectionOf(folded.md, 'Save button');
    assert.ok(md.includes('**While hovered**') && md.includes('Also in view: `a.docs` (Docs link)'), md.join('\n'));
    for (const [output, text] of [
      ['the PR comment without images', reportCommentSummary(folded.md)],
      ['the job summary', jobSummary(folded.mdPath)],
    ]) {
      const lines = sectionOf(text, 'Save button');
      assert.deepEqual(labels(lines), [], output);
      assert.ok(
        lines.includes('_On home @ 1280, while hovered: Also in view: `a.docs` (Docs link)_'),
        `${output}: ${lines.join('\n')}`,
      );
    }
  } finally {
    rmTmp(fixture.root);
  }
});

test('a fenced example holding a "Shown on" line leaves the job summary byte for byte as it went in', () => {
  for (const fence of ['```', '````md', '~~~'])
    for (const md of [
      [
        'Before the example.',
        '',
        fence,
        '_Shown on home @ 1280_',
        '',
        'Also in view: `a.docs` (Docs link)',
        fence.replace(/md$/, ''),
        '',
        'After.',
        '',
      ],
      // An unclosed fence runs to the end.
      ['Before the example.', '', fence, '_Shown on home @ 1280_', '', 'Text.', ''],
    ].map((lines) => lines.join('\n')))
      assert.equal(summaryOf(md), md, fence);
  // A raw HTML block is shown as written too.
  const pre = ['<pre>', '_Shown on home @ 1280_', '', 'Text.', '</pre>', '', 'After.', ''].join('\n');
  assert.equal(summaryOf(pre), pre);
});

test('image-looking text in a code span is not an image: <img, ![ and a two-backtick span', () => {
  for (const entry of ['`<img>` (Logo)', '`span.![mask]` (Mask)', '``span.![a`b]`` (Mark)']) {
    const lines = sectionOf(summaryOf(labelled(`Also in view: ${entry}`)), 'Logo and Mark buttons');
    assert.deepEqual(labels(lines), [], entry);
    assert.ok(lines.includes(`_On home @ 1280: Also in view: ${entry}_`), `${entry}: ${lines.join('\n')}`);
  }
  // A backtick with no closing run of the same length is literal, so the `![` after it is read.
  const md = labelled('Also in view: `span.![mask] (Mask)');
  assert.equal(summaryOf(md), md);
});

/**
 * A section's lines with each "Also in view" entry's section title left out: folding renames a
 * section an entry names (#1537), which is main's own behaviour, and every other line must match.
 */
const entries = (lines) =>
  lines.map((line) => (line.startsWith('Also in view: ') ? line.slice(0, line.lastIndexOf(' (')) : line));

test("an unfolded section and a section from one page are main's in every output", () => {
  for (const fixture of [bangCaption(), hoverCaption()])
    try {
      const folded = run(fixture, 'folded');
      const unfolded = run(fixture, 'unfolded', { foldPages: false });
      // report.unfolded.md is main's report.md, byte for byte.
      assert.equal(folded.unfoldedMd, unfolded.md);
      const outputs = (r) => ({
        md: r.md,
        textOnly: reportCommentSummary(r.md),
        withImages: reportCommentSummary(r.md, { imageBase: IMAGE_BASE }),
        summary: jobSummary(r.mdPath),
      });
      const before = outputs(unfolded);
      const after = outputs(folded);
      const titles = (unfolded.md.match(/^### .+$/gm) ?? []).map((h) => h.slice(4));
      for (const title of titles) {
        // A section from one page: shown folded, with no "On" line naming several pages.
        const shown = sectionOf(folded.md, title);
        const one = Boolean(shown) && !shown.some((line) => /^_On .+ and .+_$/.test(line));
        // Each section's lines in every output are the same unfolded and, for a section from one page, folded.
        for (const output of Object.keys(before)) {
          const lines = sectionOf(before[output], title);
          assert.ok(lines, `${output}: ${title}`);
          assert.deepEqual(labels(lines), [], `${output}: ${title}`);
          if (one) assert.deepEqual(entries(sectionOf(after[output], title)), entries(lines), `${output}: ${title}`);
        }
      }
    } finally {
      rmTmp(fixture.root);
    }
});
