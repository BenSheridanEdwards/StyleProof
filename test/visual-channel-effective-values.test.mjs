import assert from 'node:assert/strict';
import test from 'node:test';
import { diffStyleMapsWithEvidence } from '../dist/diff.js';
import { compareChannelValues } from '../dist/visual-channels.js';
import { STATE_LAYER_NAMES } from '../dist/capture/forced-states.js';
import { makeMap } from './helpers.mjs';

const alphabet = [
  { name: 'known A', value: 'A', known: true },
  { name: 'known B', value: 'B', known: true },
  { name: 'unknown', value: '(keyframes unknown; not compared)' },
  { name: 'absent', value: undefined },
  { name: 'blob', value: '(blob URL; not compared)' },
  { name: 'unset', value: '' },
  { name: 'unproven', value: 'A', unproven: true },
  { name: 'gone', value: '(gone)', known: true },
];
const target = 'body > button';
const props = (prop, entry) => (entry.value === undefined ? {} : { [prop]: entry.value });

function generatedMap(prop, rest, state, pseudo, layer) {
  const resting = props(prop, rest);
  const result = makeMap({
    elements: {
      body: {},
      [target]: { style: pseudo ? {} : resting, ...(pseudo ? { pseudo: { [pseudo]: resting } } : {}) },
    },
    states: layer ? { body: { [layer]: { [target + pseudo]: { color: 'red', ...props(prop, state) } } } } : {},
  });
  result.stateLayers = [...STATE_LAYER_NAMES];
  if (!rest.unproven && !state?.unproven)
    result.visualChannels = {
      version: 1,
      keyframes: {
        A: { name: 'pulse', status: 'known', body: 'A' },
        B: { name: 'pulse', status: 'known', body: 'B' },
      },
    };
  return result;
}

/** An oracle over effective values; resting confidence has no independent veto. */
function expectedEntry(a, b, proven, present) {
  const compared = present && proven && !!a.known && !!b.known;
  return {
    compared: Number(compared),
    missing: Number(present && !compared),
    changes: Number(compared && a.value !== b.value),
  };
}

function checkPair(prop, restA, restB, stateA, stateB, pseudo, layer) {
  const a = generatedMap(prop, restA, stateA, pseudo, layer),
    b = generatedMap(prop, restB, stateB, pseudo, layer);
  const proven = !!a.visualChannels && !!b.visualChannels;
  const restPresent = restA.value !== undefined || restB.value !== undefined;
  const rest = expectedEntry(restA, restB, proven, restPresent);
  const effectiveA = stateA?.value === undefined ? restA : stateA,
    effectiveB = stateB?.value === undefined ? restB : stateB;
  const statePresent = !!layer && (restPresent || stateA.value !== undefined || stateB.value !== undefined);
  const state = expectedEntry(effectiveA, effectiveB, proven, statePresent);
  const result = diffStyleMapsWithEvidence(a, b);
  const changes = (kind) =>
    result.findings.filter((finding) => finding.kind === kind).flatMap((finding) => finding.props);
  return {
    actual: [
      changes('style').length,
      changes('state').length,
      result.visualChannels?.compared ?? 0,
      result.visualChannels?.notCompared ?? 0,
      result.visualChannels?.limits.length ?? 0,
    ],
    expected: [
      rest.changes,
      state.changes,
      rest.compared + state.compared,
      rest.missing + state.missing,
      rest.missing + state.missing,
    ],
  };
}

for (const pseudo of ['', '::before', '::marker'])
  for (const layer of [undefined, ...STATE_LAYER_NAMES])
    test(`effective channel oracle independently checks ${pseudo || 'element'} ${layer || 'rest'}`, () => {
      let pairs = 0,
        failures = 0,
        legacyPairs = 0,
        legacyFailures = 0;
      const samples = [];
      for (const prop of ['animation keyframes (pulse)', 'img currentSrc'])
        for (const restA of alphabet)
          for (const restB of alphabet)
            for (const stateA of layer ? alphabet : [undefined])
              for (const stateB of layer ? alphabet : [undefined]) {
                const { actual, expected } = checkPair(prop, restA, restB, stateA, stateB, pseudo, layer);
                const legacy = ![restA, restB, stateA, stateB].some((entry) => entry?.name === 'gone');
                if (legacy) legacyPairs++;
                if (JSON.stringify(actual) !== JSON.stringify(expected)) {
                  failures++;
                  if (legacy) legacyFailures++;
                  if (samples.length < 3)
                    samples.push({
                      prop,
                      restA: restA.name,
                      restB: restB.name,
                      stateA: stateA?.name,
                      stateB: stateB?.name,
                      actual,
                      expected,
                    });
                }
                pairs++;
              }
      console.log(
        JSON.stringify({ pseudo, layer: layer ?? 'rest', pairs, failures, legacyPairs, legacyFailures, samples }),
      );
      assert.equal(pairs, layer ? 8192 : 128);
      assert.equal(legacyPairs, layer ? 4802 : 98);
      assert.equal(legacyFailures, 0);
      assert.equal(failures, 0, JSON.stringify(samples));
    });

test('an explicitly queried channel with absent values is not comparable', () => {
  for (const prop of ['animation keyframes (pulse)', 'img currentSrc'])
    assert.equal(compareChannelValues(prop).status, 'not-compared');
});
