// A pointer-only focus change has a CSS row but no screenshot, so the sentence must state it (#1636).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { generateStyleMapReport } from '../dist/report.js';
import { makeMap, pairFixture, rmTmp } from './helpers.mjs';

const POINTER = 'focus:not(:focus-visible)';
const [BLACK, RED] = ['rgb(0, 0, 0)', 'rgb(255, 0, 0)'];

function capture({ keyboard, pointer }) {
  const own = (color) => ({ button: { color } });
  return makeMap({
    elements: { button: { tag: 'button', text: 'Save', rect: [20, 20, 100, 30], style: { color: 'rgb(0, 0, 255)' } } },
    states: { button: { focus: own(keyboard), [POINTER]: own(pointer) } },
    stateTargets: { [POINTER]: ['button'] },
  });
}

function reportFor(t, before, after) {
  const fixture = pairFixture({ surface: 'home@1280', before: capture(before), after: capture(after) });
  t.after(() => rmTmp(fixture.root));
  const result = generateStyleMapReport({ ...fixture, layout: 'visual-first' });
  const dir = path.dirname(result.reportJsonPath);
  return fs.readFileSync(path.join(dir, 'report.md'), 'utf8').split('<summary>Show the CSS</summary>');
}

for (const [name, after, says, silent] of [
  ['pointer-only', { keyboard: BLACK, pointer: RED }, ['when focused with a pointer'], /when focused[,.]/],
  ['keyboard-only', { keyboard: RED, pointer: BLACK }, ['when focused.'], /with a pointer/],
  ['mixed', { keyboard: RED, pointer: 'rgb(0, 128, 0)' }, ['when focused,', 'when focused with a pointer'], null],
]) {
  test(`the sentence above the fold states a ${name} focus change`, (t) => {
    const [visible] = reportFor(t, { keyboard: BLACK, pointer: BLACK }, after);
    assert.match(visible, /On the Save button, the text colour changes/);
    for (const text of says) assert.ok(visible.includes(text), `${text}\n${visible}`);
    if (silent) assert.doesNotMatch(visible, silent);
  });
}

test('an unchanged control stays quiet', (t) => {
  const same = { keyboard: BLACK, pointer: RED };
  assert.doesNotMatch(reportFor(t, same, same).join(''), /with a pointer|Save button/);
});
