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
  ['browser-default border', { defaults: true }],
  ['border drawn at mobile width', { mobile: true }],
  ['drawn borders driven by different controls', { hover: true, owners: true }],
  ['added hover rule', { hover: true, added: true, follows: true }],
  ['removed independent hover rule', { hover: true, removed: true }],
  ['single visual-first hover table', { hover: true, singleTable: true }],
  ['drawn border', { drawn: true }],
  ['independent border colour', { independent: true }],
  ['undrawn hover border', { hover: true, follows: true }],
  ['drawn hover border', { hover: true, drawn: true }],
  ['unchanged hover rule draws the resting colour change', { hoverDrawn: true }],
  ['folded hover width', { hover: true, width: true }],
  ['added hover rule with an independent top side', { hover: true, added: true, splitSide: true }],
  ['matching checkboxes', { hover: true, owners: true, matching: true }],
]) {
  test(`visual-first report handles ${name}`, (t) => {
    const root = mkTmp('styleproof-border-followers-');
    t.after(() => rmTmp(root));
    const beforeDir = path.join(root, 'before');
    const afterDir = path.join(root, 'after');
    const target = 'body > a';
    const second = 'body > a:nth-child(2)';
    const open = 'body > button:nth-child(3)';
    const close = 'body > button:nth-child(4)';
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
      const style = options.hover ? drawing : { ...(options.defaults ? {} : drawing), ...changes, ...border };
      const resting = { ...drawing, color: 'rgb(0, 0, 0)' };
      for (const prop of Object.keys(changes).filter((prop) => prop !== 'color')) {
        resting[prop] = options.removed ? 'rgb(0, 128, 0)' : resting.color;
      }
      if (options.splitSide) resting['border-top-color'] = 'rgb(0, 128, 0)';
      if (options.removed) delete resting.color;
      const hover =
        (options.added && before) || (options.removed && !before)
          ? {}
          : { [target]: { ...changes, ...border, ...(options.width ? { width: before ? '80px' : '100px' } : {}) } };
      const controlTag = options.matching ? 'input' : 'button';
      const map = makeMap({
        ...(options.defaults
          ? { defaults: { a: { ...drawing, 'border-top-width': '2px', 'border-top-style': 'outset' } } }
          : {}),
        ...(options.removed ? { defaults: { a: { color: 'rgb(0, 0, 0)' } } } : {}),
        elements: {
          [target]: {
            tag: 'a',
            cls: 'nav-link',
            rect: [20, 20, 100, 20],
            ...(options.pseudo
              ? { style: {}, pseudo: { '::before': style } }
              : { style: options.added || options.removed || (options.hover && options.follows) ? resting : style }),
          },
          ...(options.owners
            ? {
                [second]: { tag: 'a', cls: 'nav-link', rect: [20, 50, 100, 20], style: drawing },
                [open]: {
                  tag: controlTag,
                  cls: 'toggle',
                  text: options.matching ? '' : 'Open',
                  rect: [20, 80, 100, 20],
                },
                [close]: {
                  tag: controlTag,
                  cls: 'toggle',
                  text: options.matching ? '' : 'Close',
                  rect: [20, 110, 100, 20],
                },
              }
            : {}),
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
        ...(options.hover || options.hoverDrawn
          ? {
              states: options.owners
                ? {
                    [open]: { [options.matching ? 'checked' : 'hover']: { [target]: { ...changes, ...painted } } },
                    [close]: { [options.matching ? 'checked' : 'hover']: { [second]: { ...changes, ...painted } } },
                  }
                : { [target]: { hover: options.hoverDrawn ? { [target]: painted } : hover } },
            }
          : {}),
      });
      if (options.mobile) {
        writeCapture(dir, 'home@1280', map, solidPng(1280, 180));
        map.elements[target].style = { ...style, ...painted };
      }
      writeCapture(dir, 'home@390', map, solidPng(390, 180));
    }
    const result = generateReport({
      beforeDir,
      afterDir,
      outDir: path.join(root, 'report'),
      layout: 'visual-first',
      foldDetailsAt: 0,
    });
    const md = fs.readFileSync(result.reportMdPath, 'utf8');
    if (options.width) {
      assert.equal((md.match(/^\| .*width.*80px.*100px.*$/gm) ?? []).length, 1, md);
      return;
    }
    if (options.splitSide) {
      assert.match(md, /^\| `:hover border-top-color` \|/m);
      assert.match(md, /^\| `:hover border-right-color` \(follows/m);
      return;
    }
    if (options.singleTable) {
      assert.match(md, /Show the CSS/);
      assert.doesNotMatch(md, /Show all \d+ property changes/);
      const legacy = generateReport({
        beforeDir,
        afterDir,
        outDir: path.join(root, 'legacy'),
        layout: 'legacy',
        foldDetailsAt: 0,
      });
      assert.match(fs.readFileSync(legacy.reportMdPath, 'utf8'), /Show all \d+ property changes/);
      return;
    }
    if (options.owners) {
      const sentences = md.split('\n').filter((line) => /border colour/.test(line));
      if (options.matching) {
        assert.equal(sentences.length, 1, sentences.join('\n'));
        return;
      }
      assert.equal(sentences.length, 2, sentences.join('\n'));
      assert.match(sentences[0], /Open button/);
      assert.match(sentences[1], /Close button/);
      return;
    }
    if (options.mixed) {
      const sentences = md.split('\n').filter((line) => /changes .*text colour/.test(line));
      assert.equal(sentences.length, 2);
      assert.doesNotMatch(sentences[0], /border colour/);
      assert.match(sentences[1], /border colour/);
      return;
    }
    if (options.mobile) {
      assert.match(md, /^.*border colour.*text colour.*$|^.*text colour.*border colour.*$/m);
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
      if (!options.removed) assert.match(sentence, /border colour/);
      assert.doesNotMatch(row[1], /follows/);
    }
  });
}
