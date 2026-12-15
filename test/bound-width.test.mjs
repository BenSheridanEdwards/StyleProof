import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkTmp, rmTmp } from './helpers.mjs';
import { CaptureReadError, loadSharedStyleMap, withStyleMapReadScope } from '../dist/capture/map-io.js';

test('a bound comparison checks named width even on a warm cache and releases the check on error', (t) => {
  const dir = mkTmp();
  t.after(() => rmTmp(dir));
  const map = { defaults: {}, elements: {}, states: {}, viewport: { width: 1440, height: 844 } };
  const file = path.join(dir, 'page@390.json');
  fs.writeFileSync(file, JSON.stringify(map));
  const read = () => loadSharedStyleMap(file);
  assert.deepEqual(read(), map);
  assert.throws(() => withStyleMapReadScope(read, true), CaptureReadError);
  assert.deepEqual(withStyleMapReadScope(read), map);
  const legacy = { defaults: {}, elements: {}, states: {} };
  fs.writeFileSync(file, JSON.stringify(legacy));
  assert.deepEqual(withStyleMapReadScope(read, true), legacy);
});
