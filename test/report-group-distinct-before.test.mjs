import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { generateStructuralStyleMapReportForTesting as generateReport } from '../dist/report.js';
import { makeMap, mkTmp, rmTmp, solidPng, writeCapture } from './helpers.mjs';

// #1453: a grouped section states one before and one after value for every member, so members
// that start (or end) from different values must not share a section.
const first = 'body > button:nth-child(1)';
const second = 'body > button:nth-child(2)';
const STATES = ['hover', 'checked'];

/** Two Save buttons; `style(path)` is each one's resting style, `states(head)` the map's state layers. */
function report(t, { style, states = () => ({}), restStyle = style }) {
  const root = mkTmp('styleproof-group-before-');
  t.after(() => rmTmp(root));
  const dirs = ['before', 'after'].map((side) => path.join(root, side));
  for (const dir of dirs) {
    const head = dir === dirs[1];
    const map = makeMap({
      elements: Object.fromEntries(
        [first, second].map((p, i) => [
          p,
          {
            tag: 'button',
            cls: 'save',
            text: 'Save',
            rect: [20 + i * 120, 20, 80, 30],
            style: (head ? restStyle : style)(p),
          },
        ]),
      ),
      states: states(head),
    });
    writeCapture(dir, 'form@1280', map, solidPng(1280, 300));
    for (const state of STATES) fs.writeFileSync(path.join(dir, `form@1280.${state}.png`), solidPng(1280, 300));
  }
  const result = generateReport({
    beforeDir: dirs[0],
    afterDir: dirs[1],
    outDir: path.join(root, 'report'),
    layout: 'visual-first',
  });
  return fs.readFileSync(result.reportMdPath, 'utf8');
}

/** Each change section: its members (from the section's metadata comment) and its Markdown. */
function sections(md) {
  return md
    .split(/^### /m)
    .slice(1)
    .map((text) => {
      const meta = /<!-- styleproof-section (\S+) -->/.exec(text);
      const body = text.split('<!-- styleproof-section-end -->')[0];
      return { paths: meta ? JSON.parse(decodeURIComponent(meta[1])).paths : [], text: body };
    });
}

/** The section's one change line: the first line that says what changes. */
const lineOf = (text) => text.split('\n').find((line) => / changes? /.test(line) && !line.startsWith('<')) ?? '';

const both = (delta) => (head) =>
  head ? Object.fromEntries([first, second].map((p) => [p, { hover: { [p]: delta } }])) : {};
const topBorder = (width) => ({
  'border-top-style': 'solid',
  'border-top-width': width,
  'border-top-color': 'rgb(0, 0, 0)',
});

test('a new hover width on buttons that start at 1px and 2px names each starting width (#1453)', (t) => {
  const md = report(t, {
    style: (p) => topBorder(p === first ? '1px' : '2px'),
    states: both({ 'border-top-width': '3px' }),
  });
  const found = sections(md);
  assert.deepEqual(
    found.map((s) => s.paths),
    [[first], [second]],
    'members that start from different widths get their own sections',
  );
  const [one, two] = found;
  assert.match(lineOf(one.text), /the `border-top-width` changes from `1px` to `3px` when hovered/);
  assert.match(lineOf(two.text), /the `border-top-width` changes from `2px` to `3px` when hovered/);
  // Show the CSS states the member's real resting width, as the line does.
  assert.match(one.text, /^\| `:hover border-top-width` \| `1px` \| `3px` \|$/m);
  assert.match(two.text, /^\| `:hover border-top-width` \| `2px` \| `3px` \|$/m);
  assert.doesNotMatch(md, /state does not change it/);
});

test('a removed hover width on buttons that rest at 1px and 2px names each ending width (#1453)', (t) => {
  const md = report(t, {
    style: (p) => topBorder(p === first ? '1px' : '2px'),
    states: (head) => both({ 'border-top-width': '3px' })(!head),
  });
  const found = sections(md);
  assert.deepEqual(
    found.map((s) => s.paths),
    [[first], [second]],
  );
  assert.match(lineOf(found[0].text), /changes from `3px` to `1px` when hovered/);
  assert.match(lineOf(found[1].text), /changes from `3px` to `2px` when hovered/);
  assert.doesNotMatch(md, /state no longer changes it/);
});

// The same at rest needs no fix: a resting finding carries each element's own before value. A
// state that holds at rest (`:checked`) and sets a colour whose property is not a `*-color` (an
// icon's `fill`) did group, stating the first member's starting colour for both.
test('a new checked fill on icons that start blue and green names each starting colour (#1453)', (t) => {
  const md = report(t, {
    style: (p) => ({ fill: p === first ? 'rgb(0, 0, 200)' : 'rgb(0, 200, 0)' }),
    states: (head) =>
      head ? Object.fromEntries([first, second].map((p) => [p, { checked: { [p]: { fill: 'rgb(200, 0, 0)' } } }])) : {},
  });
  const found = sections(md);
  assert.deepEqual(
    found.map((s) => s.paths),
    [[first], [second]],
  );
  assert.match(lineOf(found[0].text), /`fill` changes from `#0000c8` to `#c80000` when checked/);
  assert.match(lineOf(found[1].text), /`fill` changes from `#00c800` to `#c80000` when checked/);
  assert.match(found[0].text, /^\| `:checked fill` \| `rgb\(0, 0, 200\)` \| `rgb\(200, 0, 0\)` \|$/m);
  assert.match(found[1].text, /^\| `:checked fill` \| `rgb\(0, 200, 0\)` \| `rgb\(200, 0, 0\)` \|$/m);
});

test('a resting colour change from different starting colours keeps one section per starting colour', (t) => {
  const md = report(t, {
    style: (p) => ({ 'background-color': p === first ? 'rgb(0, 0, 200)' : 'rgb(0, 200, 0)' }),
    restStyle: () => ({ 'background-color': 'rgb(200, 0, 0)' }),
  });
  const found = sections(md);
  assert.deepEqual(
    found.map((s) => s.paths),
    [[first], [second]],
  );
  assert.match(found[0].text, /^\| `background-color` \| `rgb\(0, 0, 200\)` \| `rgb\(200, 0, 0\)` \|$/m);
  assert.match(found[1].text, /^\| `background-color` \| `rgb\(0, 200, 0\)` \| `rgb\(200, 0, 0\)` \|$/m);
});

test('members that change identically still share one section', (t) => {
  const atRest = report(t, {
    style: () => ({ 'background-color': 'rgb(0, 0, 200)' }),
    restStyle: () => ({ 'background-color': 'rgb(200, 0, 0)' }),
  });
  const [rest] = sections(atRest);
  assert.equal(sections(atRest).length, 1);
  assert.deepEqual(rest.paths, [first, second]);
  assert.equal(
    // Drop the section's metadata comment lines; every other line is compared as written.
    rest.text
      .split('\n')
      .filter((line) => !(line.startsWith('<!-- styleproof-') && line.endsWith(' -->')))
      .join('\n'),
    [
      'Save buttons',
      '',
      'Both Save buttons change background from dark indigo to dark red.',
      '',
      '<img src="crops/form-1280-1-1-where.png" width="320" alt="Where on form @ 1280: Save buttons highlighted"><br><sub>Where: Save buttons on form @ 1280</sub>',
      '',
      '| Before | After |',
      '| --- | --- |',
      '| <img src="crops/form-1280-1-before.png" width="320" alt="Before: both changed Save buttons"> | <img src="crops/form-1280-1-after.png" width="320" alt="After: both changed Save buttons"> |',
      '',
      '<details>',
      '<summary>Show the CSS</summary>',
      '',
      '| Property | Before | After |',
      '| --- | --- | --- |',
      '| `background-color` | `rgb(0, 0, 200)` | `rgb(200, 0, 0)` |',
      '',
      '</details>',
      '',
    ].join('\n'),
  );

  const hovered = sections(report(t, { style: () => topBorder('1px'), states: both({ 'border-top-width': '3px' }) }));
  assert.deepEqual(
    hovered.map((s) => s.paths),
    [[first, second]],
  );
  assert.match(lineOf(hovered[0].text), /On both Save buttons, the `border-top-width` changes from `1px` to `3px`/);
});

// Round 2 of #1453: the same element at two widths is one change only when every value the section
// states matches, including a resting value the state leaves alone (not only colours).
const save = 'body > button';
function viewports(t, widthAt) {
  const root = mkTmp('styleproof-group-widths-');
  t.after(() => rmTmp(root));
  const dirs = ['before', 'after'].map((side) => path.join(root, side));
  for (const dir of dirs) {
    for (const width of [390, 1280]) {
      const button = {
        tag: 'button',
        cls: 'save',
        text: 'Save',
        rect: [20, 20, 80, 30],
        style: topBorder(widthAt(width)),
      };
      const map = makeMap({
        elements: { [save]: button },
        states: dir === dirs[1] ? { [save]: { hover: { [save]: { 'border-top-width': '3px' } } } } : {},
      });
      writeCapture(dir, `form@${width}`, map, solidPng(width, 300));
      fs.writeFileSync(path.join(dir, `form@${width}.hover.png`), solidPng(width, 300));
    }
  }
  const result = generateReport({
    beforeDir: dirs[0],
    afterDir: dirs[1],
    outDir: path.join(root, 'report'),
    layout: 'visual-first',
  });
  const json = JSON.parse(fs.readFileSync(result.reportJsonPath, 'utf8'));
  return {
    md: fs.readFileSync(result.reportMdPath, 'utf8'),
    // Each surface group's captures, in a fixed order.
    groups: json.surfaces.map((group) => [...group.surfaces].sort()).sort(),
  };
}

/** The section whose crops come from the capture at `width`. */
const atWidth = (found, width) => found.filter((s) => s.text.includes(`crops/form-${width}-`));

test('a new hover width on a button that rests at 1px narrow and 2px wide names each width (#1453)', (t) => {
  const { md, groups } = viewports(t, (width) => (width < 1000 ? '1px' : '2px'));
  assert.deepEqual(groups, [['form@1280'], ['form@390']], 'each width is its own change');
  const found = sections(md);
  const [narrow] = atWidth(found, 390);
  const [wide] = atWidth(found, 1280);
  assert.equal(found.length, 2, 'one section per starting width');
  assert.match(lineOf(narrow.text), /changes from `1px` to `3px` when hovered/);
  assert.match(narrow.text, /^\| `:hover border-top-width` \| `1px` \| `3px` \|$/m);
  assert.match(lineOf(wide.text), /changes from `2px` to `3px` when hovered/);
  assert.match(wide.text, /^\| `:hover border-top-width` \| `2px` \| `3px` \|$/m);
});

test('a new hover width on a button that rests at 1px at both widths stays one change', (t) => {
  const { md, groups } = viewports(t, () => '1px');
  assert.deepEqual(groups, [['form@1280', 'form@390']], 'identical at both widths');
  const found = sections(md);
  assert.equal(found.length, 1);
  assert.match(lineOf(found[0].text), /changes from `1px` to `3px` when hovered/);
});

test('a new hover radius keeps elliptical corners apart from alternating circular ones (#1453)', (t) => {
  const corners = ['top-left', 'top-right', 'bottom-right', 'bottom-left'];
  // First: `border-radius: 1px / 2px` (elliptical). Second: `border-radius: 1px 2px` (alternating circles).
  const radius = (p) =>
    Object.fromEntries(
      corners.map((c, i) => [`border-${c}-radius`, p === first ? '1px 2px' : i % 2 === 0 ? '1px' : '2px']),
    );
  const md = report(t, {
    style: radius,
    states: both(Object.fromEntries(corners.map((c) => [`border-${c}-radius`, '3px']))),
  });
  const found = sections(md);
  assert.deepEqual(
    found.map((s) => s.paths),
    [[first], [second]],
    'different resting corners get their own sections',
  );
  assert.match(found[0].text, /\| `1px \/ 2px` \| `3px` \|/);
  assert.match(found[1].text, /\| `1px 2px` \| `3px` \|/);
});
