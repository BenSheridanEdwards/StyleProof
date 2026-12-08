import { test } from 'node:test';
import assert from 'node:assert/strict';

import { diffStyleMaps } from '../dist/diff.js';
import { reconcileBoxDeclarations, reconcileReach } from '../dist/runner/self-check.js';
import { declared, withEvidence } from './own-box-reference-fixture.mjs';

/**
 * #1569: box declarations live under `StyleMap.reach` and follow #1576's self-check rule: a
 * disagreement only loses evidence, never fails the capture. Per element: the element (or, when a
 * read failed or is missing, the whole map) becomes unknown and its size/position rows fold as on
 * main. The served-rule ledger is judged without them.
 */

const CARD = 'body > div:nth-child(1)';
const NOTE = 'body > p:nth-child(2)';
const map = (elements) =>
  withEvidence(
    {
      defaults: {},
      states: {},
      elements: {
        [CARD]: { tag: 'div', cls: 'card', style: { width: '260px' }, computedValueStyle: { height: 'auto' } },
        [NOTE]: { tag: 'p', cls: 'note', style: { width: '100px' }, computedValueStyle: { height: 'auto' } },
      },
    },
    elements,
  );
const both = { [CARD]: declared({ width: '260px' }), [NOTE]: declared({ width: '100px' }) };

test('#1569 self-check: reads that disagree on one element leave that element without evidence, not a failure', () => {
  const first = map(both);
  const again = map({ ...both, [CARD]: declared({ width: 'var(--w)' }) });
  assert.doesNotThrow(() => reconcileReach(first, again));
  assert.equal(first.reach.boxDeclarations.elements[CARD], null);
  assert.deepEqual(
    first.reach.boxDeclarations.elements[NOTE],
    declared({ width: '100px' }),
    'agreeing elements keep theirs',
  );
  // The disagreeing element's width then folds: no evidence on the saved side.
  const base = map({ ...both, [CARD]: declared({ width: '240px' }) });
  base.elements[CARD].style.width = '240px';
  const card = diffStyleMaps(base, first, { includeStructure: false }).find((f) => f.path === CARD);
  assert.equal(card?.ownBoxProps, undefined);
});

test('#1569 self-check: a read that failed or lacks evidence makes the whole map unknown, not a failure', () => {
  const failed = map(both);
  failed.reach.boxDeclarations = { unknown: 'read failed', elements: {} };
  const missing = map(both);
  delete missing.reach.boxDeclarations;
  for (const again of [failed, missing]) {
    const first = map(both);
    assert.doesNotThrow(() => reconcileReach(first, again));
    assert.deepEqual(first.reach.boxDeclarations, {
      unknown: 'not reproducible across self-check reads: box declarations',
      elements: {},
    });
  }
});

test('#1569 self-check: a second read that read no element leaves every element without evidence', () => {
  const first = map(both);
  assert.doesNotThrow(() => reconcileReach(first, map({})));
  assert.deepEqual(first.reach.boxDeclarations.elements, { [CARD]: null, [NOTE]: null });
});

test('#1569 self-check: agreeing box declarations are kept, and a ledger disagreement is judged apart from them', () => {
  const first = map(both);
  reconcileBoxDeclarations(first, map(both));
  assert.deepEqual(first.reach.boxDeclarations.elements, both);
  // Box declarations that differ do not make the served-rule ledger unknown…
  const boxOnly = map(both);
  reconcileReach(boxOnly, map({ ...both, [NOTE]: declared({ width: '15rem' }) }));
  assert.equal(boxOnly.reach.unknown, undefined);
  assert.equal(boxOnly.reach.boxDeclarations.elements[NOTE], null);
  // …and a ledger that differs is marked unknown as #1576 marks it, keeping agreeing box evidence.
  const again = map(both);
  again.reach.rules = [{ key: '.card', hash: 'abc', sheet: 0, used: true }];
  const ledger = map(both);
  assert.doesNotThrow(() => reconcileReach(ledger, again));
  assert.equal(ledger.reach.unknown, 'not reproducible across self-check reads: rule added: .card');
  assert.deepEqual(ledger.reach.boxDeclarations.elements, both);
});
