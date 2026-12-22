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
const DIFF = path.join(root, 'bin', 'styleproof-diff.mjs');
const REPORT = path.join(root, 'bin', 'styleproof-report.mjs');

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

// A loaded config is never swapped for the defaults: a setting the snapshot cannot carry fails
// the capture job, and its report then says the capture failed (#1592 review).
for (const [key, configured, reason] of [
  ['critical', '../outside.json', /it leaves the repository/],
  ['legacyPairs', '.styleproof/pairs.json', /it is or is inside a dot-file or dot-folder/],
  ['critical', 'node_modules/x/critical.json', /it is inside node_modules/],
]) {
  test(`styleproof-policy fails, naming the setting and the path, when productState.${key} is ${configured}`, (t) => {
    const dir = checkout(t, {
      'styleproof.config.json': JSON.stringify({ blocking: 'advisory', productState: { [key]: configured } }),
    });
    const out = path.join(dir, 'out');
    const result = spawnSync(process.execPath, [POLICY, '--out', out], { cwd: dir, encoding: 'utf8' });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /settings cannot be carried to the report job, so the capture stops here/);
    assert.ok(result.stderr.includes(`productState.${key} names ${JSON.stringify(configured)}`), result.stderr);
    assert.match(result.stderr, reason);
    assert.doesNotMatch(result.stdout, /::warning::/);
    assert.equal(fs.existsSync(out), false);
  });
}

test('every in-repository path is carried: spaces, parentheses and non-ASCII letters', (t) => {
  const critical = 'config/critical states.json';
  const legacyPairs = 'zustände (alt)/paare.json';
  const dir = checkout(t, {
    'styleproof.config.json': JSON.stringify({ productState: { critical, legacyPairs } }),
    [critical]: '{ "index": { "owner": "a team", "reason": "a reason" } }\n',
    [legacyPairs]: '{}\n',
  });
  const out = path.join(dir, 'out');
  const result = spawnSync(process.execPath, [POLICY, '--out', out], { cwd: dir, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const snapshot = readPolicySnapshot(out);
  assert.deepEqual(snapshot.config, { productState: { critical, legacyPairs } });
  assert.deepEqual(Object.keys(snapshot.files).sort(), [critical, legacyPairs].sort());
  const workspace = path.join(dir, 'workspace');
  fs.mkdirSync(workspace);
  assert.equal(applyPolicySnapshot(out, workspace).applied, true);
  assert.equal(fs.readFileSync(path.join(workspace, critical), 'utf8'), snapshot.files[critical]);
});

test('the capture side refuses a settings file it would carry into a dot-folder, node_modules or a config name', (t) => {
  for (const configured of [
    '.npmrc',
    '.git/config',
    '.github/workflows/x.yml',
    'node_modules/styleproof/index.js',
    'styleproof.config.mjs',
    'styleproof-report/critical.json',
    'node_modules./x.json',
  ]) {
    const dir = checkout(t, { 'styleproof.config.json': JSON.stringify({ productState: { critical: configured } }) });
    assert.throws(() => collectPolicySnapshot(dir), /cannot carry to the report job/, configured);
  }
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
  ...[
    ['a configured path that climbs out', '../x.json', /leaves the repository/],
    ['an absolute configured path', '/etc/x.json', /it is absolute/],
    ['a drive-letter configured path', 'C:/x.json', /it is absolute/],
    ['a backslash in a configured path', 'state\\x.json', /backslash/],
    ['a control character in a configured path', 'state/x\u0007.json', /control character/],
    ['an empty segment in a configured path', 'state//x.json', /empty path segment/],
    ['a configured path at a StyleProof config name', 'styleproof.config.mjs', /StyleProof config file name/],
    ['a configured path inside .git', '.git/hooks/post-checkout', /dot-file or dot-folder/],
    ['a configured path at .npmrc', '.npmrc', /dot-file or dot-folder/],
    ['a configured path inside .github', '.github/workflows/x.yml', /dot-file or dot-folder/],
    ['a configured path inside node_modules', 'node_modules/styleproof/index.js', /inside node_modules/],
    ['a configured path inside Node_Modules', 'Node_Modules/styleproof/index.js', /inside node_modules/],
    ['a node_modules segment with a trailing dot', 'node_modules./x.json', /ends in a dot or a space/],
    ['a config name with a trailing space', 'styleproof.config.mjs ', /ends in a dot or a space/],
    ["the Action's own JSON", 'styleproof-diff.json', /writes its own output there/],
    ["the Action's own log", 'styleproof-diff.txt', /writes its own output there/],
    ["a file in the Action's report folder", 'StyleProof-Report/report.md', /writes its own output there/],
  ].map(([why, critical, reason]) => [
    why,
    snapshotText({ version: 1, config: { productState: { critical } }, files: { [critical]: 'x' } }),
    reason,
  ]),
  [
    'a file and a path beneath it',
    snapshotText({
      version: 1,
      config: { productState: { critical: 'styleproof.inventory.json/x' } },
      files: { 'styleproof.inventory.json': '{}', 'styleproof.inventory.json/x': '{}' },
    }),
    /"styleproof\.inventory\.json" and "styleproof\.inventory\.json\/x" cannot both be written/,
  ],
  [
    'two names one disk holds as one',
    snapshotText({
      version: 1,
      config: { productState: { critical: 'Styleproof.Inventory.json' } },
      files: { 'styleproof.inventory.json': '{}', 'Styleproof.Inventory.json': '{}' },
    }),
    /cannot both be written/,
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

  // A name the report job's tools or git would read for something else is refused when applied.
  for (const critical of ['.git/config', 'node_modules/styleproof/index.js', 'styleproof.config.mjs', '.npmrc']) {
    fs.writeFileSync(
      path.join(folder, POLICY_SNAPSHOT_FILE),
      snapshotText({ version: 1, config: { productState: { critical } }, files: { [critical]: 'planted' } }),
    );
    assert.equal(applyPolicySnapshot(folder, empty).applied, false, critical);
    assert.deepEqual(fs.readdirSync(empty), [], critical);
  }

  // Names that collide are refused before the first file is written, whatever order they come in.
  for (const files of [
    { 'state/critical.json': '# planted', 'state/critical.json/x': '{}' },
    { 'state/critical.json/x': '{}', 'state/critical.json': '# planted' },
  ]) {
    fs.writeFileSync(
      path.join(folder, POLICY_SNAPSHOT_FILE),
      snapshotText({
        version: 1,
        config: {
          productState: { critical: 'state/critical.json', legacyPairs: 'state/critical.json/x' },
        },
        files,
      }),
    );
    const applied = applyPolicySnapshot(folder, empty);
    assert.equal(applied.applied, false);
    assert.match(applied.reason, /cannot both be written/);
    assert.deepEqual(fs.readdirSync(empty), []);
  }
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

test('a file that appears after the check is never overwritten', (t) => {
  const dir = mkTmp('styleproof-policy-race-');
  t.after(() => rmTmp(dir));
  const folder = path.join(dir, 'policy');
  const workspace = path.join(dir, 'workspace');
  fs.mkdirSync(folder);
  fs.mkdirSync(workspace);
  fs.writeFileSync(
    path.join(folder, POLICY_SNAPSHOT_FILE),
    snapshotText({ version: 1, config: {}, files: { 'styleproof.reach.json': '{"from":"snapshot"}' } }),
  );
  const target = path.join(workspace, 'styleproof.reach.json');
  const { mkdirSync } = fs;
  t.mock.method(fs, 'mkdirSync', (...args) => {
    fs.writeFileSync(target, 'mine');
    return mkdirSync(...args);
  });
  assert.throws(() => applyPolicySnapshot(folder, workspace), { code: 'EEXIST' });
  assert.equal(fs.readFileSync(target, 'utf8'), 'mine');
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

/** Base and head maps of one page, the head restyled, as a capture leaves them. */
function restyledMaps(dir) {
  for (const [side, color, sha] of [
    ['base', 'red', 'a'],
    ['head', 'blue', 'b'],
  ]) {
    const sideDir = path.join(dir, side);
    fs.mkdirSync(sideDir, { recursive: true });
    const map = { defaults: {}, elements: { 'body > a': { tag: 'a', cls: 'btn', style: { color } } }, states: {} };
    fs.writeFileSync(path.join(sideDir, 'index@1280.json'), JSON.stringify(map));
    fs.writeFileSync(
      path.join(sideDir, 'styleproof-coverage.json'),
      JSON.stringify({ version: 1, expected: ['index'], exclude: {}, determinism: 'self-checked' }),
    );
    fs.writeFileSync(
      path.join(sideDir, 'styleproof-manifest.json'),
      JSON.stringify({
        version: 1,
        packageVersion: 'test',
        sha: sha.repeat(40),
        dirty: false,
        spec: 'e2e/styleproof.spec.ts',
        specHash: '1'.repeat(64),
        platform: process.platform,
        arch: process.arch,
        nodeMajor: process.versions.node.split('.')[0],
        screenshots: true,
        har: false,
        compatibilityKey: '0000000000000000',
        createdAt: '2026-01-01T00:00:00.000Z',
      }),
    );
  }
  return { base: path.join(dir, 'base'), head: path.join(dir, 'head') };
}

// --policy-config: the two-job report job hands styleproof-diff and styleproof-report the snapshot's
// settings as data. The working directory's styleproof.config.* is then never discovered or run.
test('--policy-config gives styleproof-diff and styleproof-report the settings, and no config is run', (t) => {
  const dir = mkTmp('styleproof-policy-flag-');
  t.after(() => rmTmp(dir));
  const maps = restyledMaps(dir);
  const work = path.join(dir, 'work');
  fs.mkdirSync(path.join(work, 'config'), { recursive: true });
  // Leaves a marker file if it is ever evaluated, and declares no critical states.
  fs.writeFileSync(
    path.join(work, 'styleproof.config.mjs'),
    "import fs from 'node:fs';\nfs.writeFileSync('config-was-run', 'yes');\nexport default {};\n",
  );
  fs.writeFileSync(
    path.join(work, 'config/critical states.json'),
    '{ "index": { "owner": "a team", "reason": "a state that must certify" } }\n',
  );
  const settings = path.join(dir, 'settings.json');
  fs.writeFileSync(settings, JSON.stringify({ productState: { critical: 'config/critical states.json' } }));
  const ran = () => fs.existsSync(path.join(work, 'config-was-run'));
  const run = (bin, args) =>
    spawnSync(process.execPath, [bin, maps.base, maps.head, ...args], { cwd: work, encoding: 'utf8' });

  for (const flag of [['--policy-config', settings], []]) {
    const label = flag.length ? 'with --policy-config' : 'without it';
    fs.rmSync(path.join(work, 'config-was-run'), { force: true });
    const json = path.join(dir, `diff${flag.length}.json`);
    const diff = run(DIFF, ['--json', json, ...flag]);
    assert.ok([0, 1].includes(diff.status), `${label}: ${diff.stdout}${diff.stderr}`);
    assert.deepEqual(
      JSON.parse(fs.readFileSync(json, 'utf8')).criticalStates?.failing ?? [],
      flag.length ? ['index'] : [],
      label,
    );
    assert.equal(ran(), !flag.length, `${label}: the config file was ${ran() ? '' : 'not '}run`);

    fs.rmSync(path.join(work, 'config-was-run'), { force: true });
    const out = path.join(dir, `report${flag.length}`);
    const report = run(REPORT, ['--out', out, ...flag]);
    assert.ok([0, 1].includes(report.status), `${label}: ${report.stdout}${report.stderr}`);
    const markdown = fs.readFileSync(path.join(out, 'report.md'), 'utf8');
    assert.equal(
      /index \(a team: a state that must certify\) — non-certifying pair/.test(markdown),
      flag.length > 0,
      `${label}:\n${markdown}`,
    );
    assert.equal(ran(), !flag.length, label);
  }
});

const CRITICAL = 'styleproof.critical-states.json';

test('a default critical-states link to a missing file stops the capture job instead of reading as no policy (#1638)', (t) => {
  const dir = checkout(t, {});
  fs.symlinkSync('policy.json', path.join(dir, CRITICAL));
  assert.throws(() => collectPolicySnapshot(dir), /styleproof\.critical-states\.json links to a missing file/);

  const out = path.join(dir, 'out');
  const run = spawnSync(process.execPath, [POLICY, '--out', out], { cwd: dir, encoding: 'utf8' });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /links to a missing file\. Restore its target, or delete the link/);
  // The report job then has no snapshot, so it cannot mistake the broken link for no policy.
  assert.equal(applyPolicySnapshot(out, checkout(t, {})).applied, false);

  const policy = '{ "home": "required" }\n';
  fs.writeFileSync(path.join(dir, 'policy.json'), policy);
  const restored = spawnSync(process.execPath, [POLICY, '--out', out], { cwd: dir, encoding: 'utf8' });
  assert.equal(restored.status, 0, restored.stderr);
  const workspace = checkout(t, {});
  assert.equal(applyPolicySnapshot(out, workspace).applied, true);
  assert.equal(fs.readFileSync(path.join(workspace, CRITICAL), 'utf8'), policy);
});

test('no critical-states file, an unused default link and other dangling settings links are still accepted', (t) => {
  assert.deepEqual(collectPolicySnapshot(checkout(t, {})).files, {});
  const configured = checkout(t, {
    'styleproof.config.json': '{ "productState": { "critical": "state/critical.json" } }',
    'state/critical.json': '{}\n',
  });
  fs.symlinkSync('gone.json', path.join(configured, CRITICAL));
  assert.deepEqual(Object.keys(collectPolicySnapshot(configured).files), ['state/critical.json']);
  const other = checkout(t, {});
  fs.symlinkSync('gone.json', path.join(other, 'styleproof.inventory.json'));
  assert.deepEqual(collectPolicySnapshot(other).files, {});
});
