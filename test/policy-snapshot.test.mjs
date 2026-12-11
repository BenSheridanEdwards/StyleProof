// The settings snapshot the two-job layout's capture job writes and its report job reads (#1592).
// The report side takes it as untrusted data: one bounded file, an exact shape, nothing run.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  MAX_POLICY_SNAPSHOT_BYTES,
  POLICY_SNAPSHOT_FILE,
  applyPolicySnapshot,
  collectPolicySnapshot,
  parsePolicySnapshot,
  readPolicyConfigFile,
  readPolicySnapshot,
} from '../dist/policy-snapshot.js';
import { mkTmp, rmTmp } from './helpers.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const POLICY = path.join(root, 'bin', 'styleproof-policy.mjs');

function checkout(t, files) {
  const dir = mkTmp('styleproof-policy-');
  t.after(() => rmTmp(dir));
  spawnSync('git', ['init', '-q'], { cwd: dir });
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  return dir;
}
const snapshotText = (value) => JSON.stringify(value);
const valid = { version: 1, config: { blocking: 'advisory' }, files: { 'styleproof.inventory.json': '{}' } };

test('the capture side records the policy keys and every acknowledgement file, as written', (t) => {
  const dir = checkout(t, {
    'styleproof.config.ts':
      "export default { blocking: false, gateInventoryRemovals: false, changeReach: 'gate', spec: 'e2e/x.spec.ts', productState: { requireIdentity: true, legacyPairs: 'state/pairs.json' } };\n",
    'styleproof.inventory.json': '{ "nav-button:pricing": "moved" }\n',
    'styleproof.data-residue.json': 'not json, carried as written\n',
    'state/pairs.json': '{}\n',
  });
  assert.deepEqual(collectPolicySnapshot(dir), {
    version: 1,
    // Only what the report stage reads: `spec` is the capture's business.
    config: {
      blocking: false,
      gateInventoryRemovals: false,
      changeReach: 'gate',
      productState: { requireIdentity: true, legacyPairs: 'state/pairs.json' },
    },
    files: {
      'styleproof.inventory.json': '{ "nav-button:pricing": "moved" }\n',
      'styleproof.data-residue.json': 'not json, carried as written\n',
      'state/pairs.json': '{}\n',
    },
  });
});

test('styleproof-policy writes the snapshot, and says so; a config that cannot load fails it', (t) => {
  const dir = checkout(t, { 'styleproof.config.ts': "export default { blocking: 'advisory' };\n" });
  const out = path.join(dir, 'out');
  const written = spawnSync(process.execPath, [POLICY, '--out', out], { cwd: dir, encoding: 'utf8' });
  assert.equal(written.status, 0, written.stderr);
  assert.match(written.stdout, /recorded the StyleProof config settings and no acknowledgement files/);
  assert.deepEqual(readPolicySnapshot(out), { version: 1, config: { blocking: 'advisory' }, files: {} });

  fs.writeFileSync(path.join(dir, 'styleproof.config.ts'), "export default { blocking: 'sometimes' };\n");
  const broken = spawnSync(process.execPath, [POLICY, '--out', path.join(dir, 'out2')], { cwd: dir, encoding: 'utf8' });
  assert.equal(broken.status, 1, broken.stdout);
  assert.match(broken.stderr, /blocking/);
});

test('settings the snapshot cannot carry are not written, with a warning, and the capture continues', (t) => {
  const dir = checkout(t, {
    'styleproof.config.json': JSON.stringify({ productState: { critical: '../outside.json' } }),
  });
  const out = path.join(dir, 'out');
  const result = spawnSync(process.execPath, [POLICY, '--out', out], { cwd: dir, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(
    result.stdout,
    /^::warning::styleproof-policy: the StyleProof settings were not recorded \(productState\.critical/m,
  );
  assert.equal(fs.existsSync(out), false);
});

for (const [why, source, reason] of [
  ['unknown top-level key', snapshotText({ ...valid, extra: true }), /unknown key "extra"/],
  ['unknown config key', snapshotText({ ...valid, config: { spec: 'x' } }), /config has unknown key "spec"/],
  ['a wrongly typed setting', snapshotText({ ...valid, config: { blocking: 'sometimes' } }), /blocking/],
  ['another version', snapshotText({ ...valid, version: 2 }), /version is not 1/],
  ['a repeated key', '{"version":1,"version":1,"config":{},"files":{}}', /repeats a key/],
  ['not JSON', '{', /not valid JSON/],
  [
    'a file that is not a settings file',
    snapshotText({ ...valid, files: { 'package.json': '{}' } }),
    /not a StyleProof settings file/,
  ],
  ['a file that is not text', snapshotText({ ...valid, files: { 'styleproof.reach.json': {} } }), /is not text/],
  [
    'a configured path that climbs out',
    snapshotText({ version: 1, config: { productState: { critical: '../x.json' } }, files: {} }),
    /not a safe repository-relative path/,
  ],
  [
    'an absolute configured path',
    snapshotText({ version: 1, config: { productState: { legacyPairs: '/etc/x.json' } }, files: {} }),
    /not a safe repository-relative path/,
  ],
  [
    'more than the size cap',
    `{"version":1,"config":{},"files":{},"pad":"${'x'.repeat(MAX_POLICY_SNAPSHOT_BYTES)}"}`,
    /too large/,
  ],
]) {
  test(`the report side refuses a snapshot with ${why}`, () => {
    assert.throws(() => parsePolicySnapshot(source), reason);
  });
}

test('a configured settings file is allowed under the path the config names, and nowhere else', () => {
  const snapshot = {
    version: 1,
    config: { productState: { critical: 'state/critical.json' } },
    files: { 'state/critical.json': '{}' },
  };
  assert.deepEqual(parsePolicySnapshot(snapshotText(snapshot)), snapshot);
  assert.throws(
    () => parsePolicySnapshot(snapshotText({ ...snapshot, config: {} })),
    /"state\/critical.json", which is not a StyleProof settings file/,
  );
});

test('the policy folder holds the snapshot file and nothing else, and no link', (t) => {
  const dir = mkTmp('styleproof-policy-folder-');
  t.after(() => rmTmp(dir));
  const folder = path.join(dir, 'policy');
  assert.throws(() => readPolicySnapshot(folder), /policy folder is missing/);
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, POLICY_SNAPSHOT_FILE), snapshotText(valid));
  assert.deepEqual(readPolicySnapshot(folder), valid);
  fs.writeFileSync(path.join(folder, 'styleproof.config.mjs'), 'export default {}');
  assert.throws(() => readPolicySnapshot(folder), /holds "styleproof.config.mjs"/);
  fs.rmSync(path.join(folder, 'styleproof.config.mjs'));
  const elsewhere = path.join(dir, 'elsewhere.json');
  fs.renameSync(path.join(folder, POLICY_SNAPSHOT_FILE), elsewhere);
  fs.symlinkSync(elsewhere, path.join(folder, POLICY_SNAPSHOT_FILE));
  assert.throws(() => readPolicySnapshot(folder), /cannot be read/);
  const linked = path.join(dir, 'linked');
  fs.symlinkSync(folder, linked);
  assert.throws(() => readPolicySnapshot(linked), /is a link/);
});

test('applying writes the files back into the empty workspace; a refused snapshot writes nothing', (t) => {
  const dir = mkTmp('styleproof-policy-apply-');
  t.after(() => rmTmp(dir));
  const folder = path.join(dir, 'policy');
  fs.mkdirSync(folder);
  const snapshot = {
    version: 1,
    config: { changeReach: 'gate', productState: { legacyPairs: 'state/pairs.json' } },
    files: { 'styleproof.inventory.json': '{ "a": "b" }\n', 'state/pairs.json': '{}' },
  };
  fs.writeFileSync(path.join(folder, POLICY_SNAPSHOT_FILE), snapshotText(snapshot));
  const workspace = path.join(dir, 'workspace');
  fs.mkdirSync(workspace);
  assert.deepEqual(applyPolicySnapshot(folder, workspace), { applied: true, config: snapshot.config });
  assert.equal(fs.readFileSync(path.join(workspace, 'styleproof.inventory.json'), 'utf8'), '{ "a": "b" }\n');
  assert.equal(fs.readFileSync(path.join(workspace, 'state/pairs.json'), 'utf8'), '{}');

  const empty = path.join(dir, 'empty');
  fs.mkdirSync(empty);
  fs.writeFileSync(path.join(folder, POLICY_SNAPSHOT_FILE), '{"version":1}');
  assert.deepEqual(applyPolicySnapshot(folder, empty), { applied: false, reason: 'config is not an object' });
  assert.deepEqual(fs.readdirSync(empty), []);
});

test('applying into a workspace that already holds a settings file, or a link on the way, fails loudly', (t) => {
  const dir = mkTmp('styleproof-policy-taken-');
  t.after(() => rmTmp(dir));
  const folder = path.join(dir, 'policy');
  fs.mkdirSync(folder);
  fs.writeFileSync(
    path.join(folder, POLICY_SNAPSHOT_FILE),
    snapshotText({ version: 1, config: { productState: { critical: 'state/c.json' } }, files: {} }),
  );
  // A checkout's own file would be read instead of the snapshot's: never silently.
  const checkedOut = path.join(dir, 'checked-out');
  fs.mkdirSync(checkedOut);
  fs.writeFileSync(path.join(checkedOut, 'styleproof.reach.json'), '{}');
  assert.throws(() => applyPolicySnapshot(folder, checkedOut), /styleproof\.reach\.json is already in the workspace/);
  const linked = path.join(dir, 'linked');
  fs.mkdirSync(linked);
  fs.symlinkSync(dir, path.join(linked, 'state'));
  assert.throws(() => applyPolicySnapshot(folder, linked), /state\/c\.json is already in the workspace/);
});

test('the settings file the diff and report commands read is checked again, data only', (t) => {
  const dir = mkTmp('styleproof-policy-config-');
  t.after(() => rmTmp(dir));
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, JSON.stringify({ changeReach: 'gate' }));
  assert.deepEqual(readPolicyConfigFile(file), { changeReach: 'gate' });
  fs.writeFileSync(file, JSON.stringify({ changeReach: 'gate', spec: 'x' }));
  assert.throws(() => readPolicyConfigFile(file), /unknown key "spec"/);
  fs.writeFileSync(file, '{"changeReach":"gate","changeReach":"warn"}');
  assert.throws(() => readPolicyConfigFile(file), /repeats a key/);
});
