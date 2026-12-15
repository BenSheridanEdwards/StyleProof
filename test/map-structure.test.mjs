import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { mkTmp, rmTmp } from './helpers.mjs';
import { CaptureReadError, loadSharedStyleMap, loadStyleMap } from '../dist/capture/map-io.js';

const empty = { defaults: {}, elements: {}, states: {} };
const element = { tag: 'a', cls: '', style: {} };
for (const extension of ['json', 'json.gz']) {
  test('map structure and legacy round trip: ' + extension, (t) => {
    const dir = mkTmp();
    t.after(() => rmTmp(dir));
    const file = path.join(dir, 'home@640.' + extension);
    const write = (value) => {
      const bytes = JSON.stringify(value);
      fs.writeFileSync(file, extension === 'json' ? bytes : gzipSync(bytes));
    };
    for (const value of [
      null,
      {},
      true,
      1,
      'PRIVATE_VALUE',
      [],
      { ...empty, states: { a: { hover: { b: null } } } },
      { ...empty, defaults: { a: { color: 1 } } },
      ...['defaults', 'elements', 'states'].flatMap((key) =>
        [undefined, null, []].map((v) => ({ ...empty, [key]: v })),
      ),
      ...[
        null,
        {},
        { ...element, style: [] },
        { ...element, style: { color: null } },
        ...['tag', 'cls', 'style'].map((key) => ({ ...element, [key]: undefined })),
      ].map((a) => ({ ...empty, elements: { a } })),
    ]) {
      write(value);
      for (const load of [loadStyleMap, loadSharedStyleMap]) {
        assert.throws(
          () => load(file),
          (e) => e instanceof CaptureReadError && !e.message.includes('PRIVATE_VALUE'),
        );
      }
    }
    for (const value of [empty, { ...empty, elements: { a: element }, states: { a: { hover: {} } } }]) {
      write(value);
      assert.deepEqual(loadStyleMap(file), value);
      assert.deepEqual(loadSharedStyleMap(file), value);
    }
  });
}

test('optional viewport and state layers must be well formed when present', (t) => {
  const dir = mkTmp();
  t.after(() => rmTmp(dir));
  const file = path.join(dir, 'home@390.json');
  const viewport = { width: 390, height: 844 };
  for (const fields of [
    ...[null, {}, { hover: null }, [null], [1], [''], ['  '], 'hover'].map((stateLayers) => ({ stateLayers })),
    ...[
      null,
      [],
      {},
      { width: 390 },
      { ...viewport, width: 'broken' },
      { ...viewport, height: 0 },
      { ...viewport, width: -1 },
      { ...viewport, height: 1.2 },
      { ...viewport, scrollX: '0' },
      { ...viewport, scrollY: null },
      { ...viewport, documentHeight: -1 },
      { ...viewport, screenshotHeight: '844' },
    ].map((viewport) => ({ viewport })),
  ]) {
    fs.writeFileSync(file, JSON.stringify({ ...empty, ...fields }));
    for (const load of [loadStyleMap, loadSharedStyleMap]) assert.throws(() => load(file), CaptureReadError);
  }
  for (const fields of [
    {},
    { viewport },
    { stateLayers: [] },
    {
      stateLayers: ['hover', 'future-layer'],
      viewport: { ...viewport, scrollX: -2.5, scrollY: 1.5, documentHeight: 900, screenshotHeight: 1100 },
    },
  ]) {
    const map = { ...empty, ...fields };
    fs.writeFileSync(file, JSON.stringify(map));
    assert.deepEqual(loadSharedStyleMap(file), map);
  }
});
