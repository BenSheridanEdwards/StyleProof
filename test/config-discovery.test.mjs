import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import {
  loadStyleProofConfig,
  loadStyleProofConfigAsync,
  discoverStyleProofConfig,
  resolveStyleProofConfigPath,
  resolveStyleProofConfigFilePaths,
  resolveProjectSpec,
  unloadableStyleProofConfigMessage,
} from '../dist/config.js';
import { mkTmp, rmTmp } from './helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const MAP = path.join(here, '..', 'bin', 'styleproof-map.mjs');
const CONFIG_DIST = path.join(here, '..', 'dist', 'config.js');

const NESTED_SPEC = 'hud/tests/e2e/styleproof.spec.ts';

/** styleproof-init typed scaffold: imports `defineConfig` from the package. */
const INIT_TS_SCAFFOLD = `import { defineConfig } from 'styleproof';

export default defineConfig({
  blocking: 'advisory',
  requireApproval: true,
});
`;

/** Nested-package root config: relative spec into a package subdirectory, no package import. */
const LOADABLE_TS = `export default { spec: '${NESTED_SPEC}', blocking: true };\n`;

/**
 * Load config in a child Node that type-strips `.ts` (Node 22.6+ flag;
 * Node 22.18+ default). Mirrors CI worktrees that have the init scaffold
 * but no resolvable `styleproof` package.
 */
function loadConfigAsyncWithTypeStripping(dir) {
  return spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      '--no-warnings',
      '--input-type=module',
      '-e',
      `
        import { loadStyleProofConfigAsync } from ${JSON.stringify(pathToFileURL(CONFIG_DIST).href)};
        const config = await loadStyleProofConfigAsync(${JSON.stringify(dir)});
        process.stdout.write(JSON.stringify(config));
      `,
    ],
    { encoding: 'utf8', cwd: dir },
  );
}

/** Node 18/20 reject `--experimental-strip-types`; skip those spawn cases. */
const TYPE_STRIPPING_UNAVAILABLE = (() => {
  const probe = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '-e', '0'], {
    encoding: 'utf8',
  });
  const text = `${probe.stderr ?? ''}${probe.stdout ?? ''}`;
  return probe.status !== 0 || /bad option|unknown option|is not allowed/i.test(text)
    ? 'Node does not support --experimental-strip-types'
    : false;
})();

/** Isolated git repo so upward walk stops at this root, not the StyleProof checkout. */
function mkRepoTree(symlinked = false) {
  const temp = mkTmp('styleproof-config-discover-');
  let root = temp;
  if (symlinked) {
    const real = path.join(temp, 'real');
    fs.mkdirSync(real);
    root = path.join(temp, 'linked');
    fs.symlinkSync(real, root, 'dir');
  }
  execFileSync('git', ['init', '-q'], { cwd: root, stdio: 'pipe' });
  const nested = path.join(root, 'hud');
  fs.mkdirSync(path.join(nested, 'tests', 'e2e'), { recursive: true });
  return { root, nested, temp };
}

function writeJsonConfig(dir, config) {
  fs.writeFileSync(path.join(dir, 'styleproof.config.json'), JSON.stringify(config, null, 2));
}

function writeSpec(root, specRel = NESTED_SPEC) {
  const specAbs = path.join(root, specRel);
  fs.mkdirSync(path.dirname(specAbs), { recursive: true });
  fs.writeFileSync(specAbs, '// styleproof spec\n');
  return specAbs;
}

// --- #645: upward discovery from a package subdirectory ---

test('loadStyleProofConfig: nested cwd discovers the root styleproof.config.json', () => {
  const { root, nested } = mkRepoTree();
  try {
    writeJsonConfig(root, { spec: NESTED_SPEC, blocking: true });
    const config = loadStyleProofConfig(nested);
    assert.equal(config.spec, NESTED_SPEC);
    assert.equal(config.blocking, true);
  } finally {
    rmTmp(root);
  }
});

test('loadStyleProofConfigAsync: nested cwd discovers the root ESM config', async () => {
  const { root, nested } = mkRepoTree();
  try {
    fs.writeFileSync(
      path.join(root, 'styleproof.config.mjs'),
      `export default { spec: '${NESTED_SPEC}', roots: ['hud'] };\n`,
    );
    const config = await loadStyleProofConfigAsync(nested);
    assert.equal(config.spec, NESTED_SPEC);
    assert.deepEqual(config.roots, ['hud']);
  } finally {
    rmTmp(root);
  }
});

test('discoverStyleProofConfig: walks upward and records every candidate path', () => {
  const { root, nested } = mkRepoTree();
  try {
    writeJsonConfig(root, { spec: NESTED_SPEC });
    const discovery = discoverStyleProofConfig(nested);
    assert.ok(discovery.location, 'expected a config file above the package cwd');
    assert.equal(discovery.location.dir, root);
    assert.equal(discovery.location.filename, 'styleproof.config.json');
    assert.equal(discovery.location.path, path.join(root, 'styleproof.config.json'));
    assert.ok(
      discovery.searched.some((candidate) => candidate === path.join(nested, 'styleproof.config.ts')),
      'searched paths must include the package cwd',
    );
    assert.ok(
      discovery.searched.some((candidate) => candidate === path.join(root, 'styleproof.config.json')),
      'searched paths must include the repo-root config',
    );
  } finally {
    rmTmp(root);
  }
});

test('discoverStyleProofConfig: nearest config wins over a parent', () => {
  const { root, nested } = mkRepoTree();
  try {
    writeJsonConfig(root, { spec: 'root.spec.ts' });
    writeJsonConfig(nested, { spec: 'tests/e2e/styleproof.spec.ts' });
    const discovery = discoverStyleProofConfig(nested);
    assert.equal(discovery.location?.dir, nested);
    const config = loadStyleProofConfig(nested);
    assert.equal(config.spec, 'tests/e2e/styleproof.spec.ts');
  } finally {
    rmTmp(root);
  }
});

test('discoverStyleProofConfig: does not walk past the git root', () => {
  const wrapper = mkTmp('styleproof-config-outside-');
  try {
    writeJsonConfig(wrapper, { spec: 'outside.spec.ts' });
    const root = path.join(wrapper, 'repo');
    fs.mkdirSync(root);
    execFileSync('git', ['init', '-q'], { cwd: root, stdio: 'pipe' });
    const nested = path.join(root, 'hud');
    fs.mkdirSync(nested, { recursive: true });
    const discovery = discoverStyleProofConfig(nested);
    assert.equal(discovery.location, undefined);
    assert.equal(loadStyleProofConfig(nested).spec, undefined);
  } finally {
    rmTmp(wrapper);
  }
});

test('resolveStyleProofConfigPath: joins a relative spec to the config dir, not process cwd', () => {
  const { root, nested } = mkRepoTree();
  const previous = process.cwd();
  try {
    const specAbs = writeSpec(root);
    process.chdir(nested);
    const resolved = resolveStyleProofConfigPath(NESTED_SPEC, root);
    assert.equal(resolved, specAbs);
    assert.notEqual(resolved, path.resolve(nested, NESTED_SPEC));
  } finally {
    process.chdir(previous);
    rmTmp(root);
  }
});

test('resolveStyleProofConfigFilePaths: resolves spec and similar file fields from the config dir', () => {
  const { root } = mkRepoTree();
  try {
    const resolved = resolveStyleProofConfigFilePaths(
      {
        spec: NESTED_SPEC,
        crawl: {
          setup: 'styleproof.setup.json',
          authBoundaryExclude: 'styleproof.auth-boundary-exclude.json',
          incompleteUiExclude: 'styleproof.incomplete-ui-exclude.json',
          out: 'styleproof.variants.generated.json',
        },
        coverage: { manifest: 'styleproof.surfaces.json' },
        affected: { graph: 'dc.json' },
        productState: { legacyPairs: 'example/styleproof.product-state.json' },
      },
      root,
    );
    assert.equal(resolved.spec, path.join(root, NESTED_SPEC));
    assert.equal(resolved.crawl.setup, path.join(root, 'styleproof.setup.json'));
    assert.equal(resolved.crawl.authBoundaryExclude, path.join(root, 'styleproof.auth-boundary-exclude.json'));
    assert.equal(resolved.crawl.incompleteUiExclude, path.join(root, 'styleproof.incomplete-ui-exclude.json'));
    assert.equal(resolved.crawl.out, path.join(root, 'styleproof.variants.generated.json'));
    assert.equal(resolved.coverage.manifest, path.join(root, 'styleproof.surfaces.json'));
    // Selective remap reads the graph: its folder is resolved as the operating system opens it.
    assert.equal(resolved.affected.graph, path.join(fs.realpathSync.native(root), 'dc.json'));
    assert.equal(resolved.productState.legacyPairs, path.join(root, 'example/styleproof.product-state.json'));
  } finally {
    rmTmp(root);
  }
});

test('resolveProjectSpec: nested cwd finds the root config and resolves spec under the config dir', () => {
  const { root, nested } = mkRepoTree();
  try {
    const specAbs = writeSpec(root);
    writeJsonConfig(root, { spec: NESTED_SPEC });
    const resolved = resolveProjectSpec({ startDir: nested });
    assert.equal(resolved.spec, specAbs);
    assert.equal(resolved.specDeclared, NESTED_SPEC);
    assert.equal(resolved.configDir, root);
    assert.equal(resolved.configFile, 'styleproof.config.json');
  } finally {
    rmTmp(root);
  }
});

test('resolveProjectSpec: missing spec fails closed and names the searched config locations', () => {
  const { root, nested } = mkRepoTree();
  try {
    writeJsonConfig(root, { spec: NESTED_SPEC });
    assert.throws(
      () => resolveProjectSpec({ startDir: nested }),
      (error) => {
        assert.match(error.message, /hud\/tests\/e2e\/styleproof\.spec\.ts/);
        assert.match(error.message, /styleproof\.config\.json/);
        assert.match(error.message, new RegExp(nested.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
        return true;
      },
    );
  } finally {
    rmTmp(root);
  }
});

test('resolveProjectSpec: missing config fails closed and lists every searched candidate', () => {
  const { root, nested } = mkRepoTree();
  try {
    assert.throws(
      () => resolveProjectSpec({ startDir: nested, requireConfig: true }),
      (error) => {
        assert.match(error.message, /no styleproof\.config/);
        assert.match(error.message, /searched/i);
        assert.match(error.message, /styleproof\.config\.ts/);
        assert.match(error.message, /styleproof\.config\.json/);
        assert.ok(error.message.includes(path.join(nested, 'styleproof.config.ts')));
        assert.ok(error.message.includes(path.join(root, 'styleproof.config.json')));
        return true;
      },
    );
  } finally {
    rmTmp(root);
  }
});

test('resolveProjectSpec: does not soft-fallback to e2e/styleproof.spec.ts when a parent config exists', () => {
  const { root, nested } = mkRepoTree();
  try {
    writeJsonConfig(root, { spec: NESTED_SPEC });
    fs.mkdirSync(path.join(nested, 'e2e'), { recursive: true });
    fs.writeFileSync(path.join(nested, 'e2e', 'styleproof.spec.ts'), '// decoy default spec\n');
    assert.throws(() => resolveProjectSpec({ startDir: nested }), /hud\/tests\/e2e\/styleproof\.spec\.ts/);
    const decoy = resolveProjectSpec({ startDir: nested, requireSpec: false });
    assert.equal(decoy.specDeclared, NESTED_SPEC);
    assert.notEqual(decoy.spec, path.join(nested, 'e2e', 'styleproof.spec.ts'));
  } finally {
    rmTmp(root);
  }
});

const INIT_SPECLESS_JSON = { blocking: 'advisory', requireApproval: true };

function assertNoSoftDefaultSpec(errorOrMessage) {
  const message = errorOrMessage instanceof Error ? errorOrMessage.message : String(errorOrMessage);
  assert.doesNotMatch(message, /no StyleProof spec at .*e2e\/styleproof\.spec\.ts/);
  assert.doesNotMatch(message, /declared as "e2e\/styleproof\.spec\.ts"/);
}

function assertLoadedOrFailClosedOnDiscoveredTs(startDir, expectedSpec) {
  let loaded;
  try {
    loaded = loadStyleProofConfig(startDir);
  } catch (error) {
    assert.match(error.message, /styleproof\.config\.ts/);
    assert.match(error.message, /could not be evaluated|cannot evaluate|sync loader/i);
    assertNoSoftDefaultSpec(error);
    return { threw: true };
  }
  assert.notDeepEqual(loaded, {});
  assert.equal(loaded.spec, expectedSpec);
  return { threw: false, loaded };
}

test('loadStyleProofConfig / resolveProjectSpec: discovered .ts + spec-less sibling JSON must not soft-default to e2e/styleproof.spec.ts', async () => {
  const { root, nested } = mkRepoTree();
  try {
    const specAbs = writeSpec(root);
    fs.writeFileSync(path.join(root, 'styleproof.config.ts'), LOADABLE_TS);
    writeJsonConfig(root, INIT_SPECLESS_JSON);
    fs.mkdirSync(path.join(nested, 'e2e'), { recursive: true });
    fs.writeFileSync(path.join(nested, 'e2e', 'styleproof.spec.ts'), '// decoy default spec\n');

    const syncLoad = assertLoadedOrFailClosedOnDiscoveredTs(nested, NESTED_SPEC);
    assert.equal(
      syncLoad.threw,
      false,
      'JS-shaped styleproof.config.ts must load on every supported Node; sibling JSON must not win',
    );
    assert.equal(resolveStyleProofConfigPath(syncLoad.loaded.spec, root), specAbs);

    try {
      const asyncLoaded = await loadStyleProofConfigAsync(nested);
      assert.notDeepEqual(asyncLoaded, {});
      assert.equal(asyncLoaded.spec, NESTED_SPEC);
    } catch (error) {
      assert.match(error.message, /styleproof\.config\.ts/);
      assertNoSoftDefaultSpec(error);
    }

    let resolved;
    try {
      resolved = resolveProjectSpec({ startDir: nested, requireSpec: false });
    } catch (error) {
      assert.match(error.message, /styleproof\.config\.ts/);
      assertNoSoftDefaultSpec(error);
      return;
    }
    assert.equal(resolved.configFile, 'styleproof.config.ts');
    assert.equal(resolved.specDeclared, NESTED_SPEC);
    assert.equal(resolved.spec, specAbs);
    assert.notEqual(resolved.spec, path.join(nested, 'e2e', 'styleproof.spec.ts'));
    assert.notEqual(resolved.specDeclared, 'e2e/styleproof.spec.ts');
  } finally {
    rmTmp(root);
  }
});

test('styleproof-map: discovered .ts + spec-less sibling JSON must not soft-default to e2e/styleproof.spec.ts', () => {
  const { root, nested } = mkRepoTree();
  try {
    writeSpec(root);
    fs.writeFileSync(path.join(root, 'styleproof.config.ts'), LOADABLE_TS);
    writeJsonConfig(root, INIT_SPECLESS_JSON);
    fs.mkdirSync(path.join(nested, 'e2e'), { recursive: true });
    fs.writeFileSync(path.join(nested, 'e2e', 'styleproof.spec.ts'), '// decoy default spec\n');

    const map = spawnSync(process.execPath, [MAP], { cwd: nested, encoding: 'utf8' });
    const text = `${map.stderr}${map.stdout}`;
    assert.doesNotMatch(
      text,
      /no StyleProof spec at e2e\/styleproof\.spec\.ts/,
      'must not invent the default spec while a parent .ts config exists',
    );
    assert.doesNotMatch(text, /declared as "e2e\/styleproof\.spec\.ts"/);
    assert.doesNotMatch(
      text,
      /using sibling styleproof\.config\.json/,
      'must not prefer spec-less sibling JSON over a discovered .ts config',
    );
    if (/could not be evaluated|could not load|Unknown file extension|Cannot find package|sync loader/i.test(text)) {
      assert.match(text, /styleproof\.config\.ts/);
    }
  } finally {
    rmTmp(root);
  }
});

test('styleproof-map --help: unloadable .ts plus spec-less sibling JSON still prints help', () => {
  const { root, nested } = mkRepoTree();
  try {
    fs.writeFileSync(path.join(root, 'styleproof.config.ts'), INIT_TS_SCAFFOLD);
    writeJsonConfig(root, INIT_SPECLESS_JSON);
    const map = spawnSync(process.execPath, [MAP, '--help'], { cwd: nested, encoding: 'utf8' });
    const text = `${map.stderr}${map.stdout}`;
    assert.equal(map.status, 0, text);
    assert.match(map.stdout, /usage: styleproof-map/);
    assert.doesNotMatch(text, /using sibling styleproof\.config\.json/);
    assert.doesNotMatch(text, /could not be evaluated/);
  } finally {
    rmTmp(root);
  }
});

test('loadStyleProofConfig: Action-shaped sync load of .ts + spec-less init JSON must not return empty policy', () => {
  const { root, nested } = mkRepoTree();
  try {
    writeSpec(root);
    fs.writeFileSync(path.join(root, 'styleproof.config.ts'), LOADABLE_TS);
    writeJsonConfig(root, INIT_SPECLESS_JSON);
    const syncLoad = assertLoadedOrFailClosedOnDiscoveredTs(nested, NESTED_SPEC);
    assert.equal(syncLoad.threw, false, 'Action-shaped sync load must read the .ts, not fail closed or prefer JSON');
    assert.equal(syncLoad.loaded.blocking, true);
    assert.notEqual(syncLoad.loaded.requireApproval, true);
  } finally {
    rmTmp(root);
  }
});

test('loadStyleProofConfig: sync loader does not soft-empty a found .ts', () => {
  const { root, nested } = mkRepoTree();
  try {
    fs.writeFileSync(path.join(root, 'styleproof.config.ts'), LOADABLE_TS);
    assertLoadedOrFailClosedOnDiscoveredTs(nested, NESTED_SPEC);
  } finally {
    rmTmp(root);
  }
});

test('loadStyleProofConfigAsync: unloadable .ts without sibling JSON fails closed', async () => {
  const { root, nested } = mkRepoTree();
  try {
    fs.writeFileSync(path.join(root, 'styleproof.config.ts'), INIT_TS_SCAFFOLD);
    await assert.rejects(
      () => loadStyleProofConfigAsync(nested),
      (error) => {
        assert.match(error.message, /styleproof\.config\.ts/);
        assert.match(error.message, /could not be evaluated|could not load|Unknown file extension|Cannot find package/);
        return true;
      },
    );
  } finally {
    rmTmp(root);
  }
});

test(
  'loadStyleProofConfigAsync: type-stripping an unresolved styleproof import fails closed, not empty config',
  { skip: TYPE_STRIPPING_UNAVAILABLE },
  () => {
    const { root, nested } = mkRepoTree();
    try {
      fs.writeFileSync(path.join(root, 'styleproof.config.ts'), INIT_TS_SCAFFOLD);
      const loaded = loadConfigAsyncWithTypeStripping(nested);
      assert.notEqual(loaded.status, 0, loaded.stderr + loaded.stdout);
      assert.match(`${loaded.stderr}${loaded.stdout}`, /styleproof\.config\.ts/);
      assert.match(
        `${loaded.stderr}${loaded.stdout}`,
        /could not be evaluated|could not load|Cannot find package 'styleproof'/,
      );
      assert.doesNotMatch(`${loaded.stdout}`, /"spec"\s*:\s*"e2e\/styleproof\.spec\.ts"/);
    } finally {
      rmTmp(root);
    }
  },
);

test(
  'loadStyleProofConfigAsync: nested cwd loads a root .ts and resolves spec from the config dir',
  { skip: TYPE_STRIPPING_UNAVAILABLE },
  () => {
    const { root, nested } = mkRepoTree();
    try {
      const specAbs = writeSpec(root);
      fs.writeFileSync(path.join(root, 'styleproof.config.ts'), LOADABLE_TS);
      const loaded = loadConfigAsyncWithTypeStripping(nested);
      assert.equal(loaded.status, 0, loaded.stderr + loaded.stdout);
      const config = JSON.parse(loaded.stdout);
      assert.equal(config.spec, NESTED_SPEC);
      assert.equal(config.blocking, true);
      assert.equal(resolveStyleProofConfigPath(config.spec, root), specAbs);
      assert.notEqual(resolveStyleProofConfigPath(config.spec, root), path.resolve(nested, NESTED_SPEC));
    } finally {
      rmTmp(root);
    }
  },
);

test('loadStyleProofConfigAsync: unloadable init .ts fails closed even when sibling JSON exists', async () => {
  const { root, nested } = mkRepoTree();
  try {
    writeSpec(root);
    writeJsonConfig(root, { spec: NESTED_SPEC, blocking: true });
    fs.writeFileSync(path.join(root, 'styleproof.config.ts'), INIT_TS_SCAFFOLD);
    await assert.rejects(
      () => loadStyleProofConfigAsync(nested),
      (error) => {
        assert.match(error.message, /styleproof\.config\.ts/);
        assert.match(error.message, /could not be evaluated|could not load|Unknown file extension|Cannot find package/);
        assert.doesNotMatch(error.message, /e2e\/styleproof\.spec\.ts/);
        return true;
      },
    );
  } finally {
    rmTmp(root);
  }
});

test(
  'loadStyleProofConfigAsync: unloadable init .ts fails closed under type stripping even with sibling JSON',
  { skip: TYPE_STRIPPING_UNAVAILABLE },
  () => {
    const { root, nested } = mkRepoTree();
    try {
      writeSpec(root);
      writeJsonConfig(root, { spec: NESTED_SPEC, blocking: true });
      fs.writeFileSync(path.join(root, 'styleproof.config.ts'), INIT_TS_SCAFFOLD);
      const loaded = loadConfigAsyncWithTypeStripping(nested);
      assert.notEqual(loaded.status, 0, loaded.stderr + loaded.stdout);
      assert.match(`${loaded.stderr}${loaded.stdout}`, /styleproof\.config\.ts/);
      assert.match(
        `${loaded.stderr}${loaded.stdout}`,
        /could not be evaluated|could not load|Cannot find package 'styleproof'/,
      );
      assert.doesNotMatch(`${loaded.stdout}`, /"spec"\s*:\s*"e2e\/styleproof\.spec\.ts"/);
    } finally {
      rmTmp(root);
    }
  },
);

test('resolveProjectSpec: unloadable .ts fails closed and does not default to e2e/styleproof.spec.ts', () => {
  const { root, nested } = mkRepoTree();
  try {
    fs.writeFileSync(path.join(root, 'styleproof.config.ts'), INIT_TS_SCAFFOLD);
    fs.mkdirSync(path.join(nested, 'e2e'), { recursive: true });
    fs.writeFileSync(path.join(nested, 'e2e', 'styleproof.spec.ts'), '// decoy default spec\n');
    assert.throws(
      () => resolveProjectSpec({ startDir: nested }),
      (error) => {
        assert.match(error.message, /styleproof\.config\.ts/);
        assert.match(error.message, /could not be evaluated|cannot evaluate|sync loader/i);
        assert.doesNotMatch(error.message, /no StyleProof spec at .*e2e\/styleproof\.spec\.ts/);
        return true;
      },
    );
  } finally {
    rmTmp(root);
  }
});

test('styleproof-map: missing config from a nested cwd fails closed and lists searched locations', () => {
  const { root, nested } = mkRepoTree();
  try {
    const map = spawnSync(process.execPath, [MAP], { cwd: nested, encoding: 'utf8' });
    assert.equal(map.status, 2, map.stderr + map.stdout);
    assert.match(map.stderr, /searched/i);
    assert.match(map.stderr, /styleproof\.config\.ts/);
    assert.match(map.stderr, /styleproof\.config\.json/);
    assert.ok(map.stderr.includes(path.join(fs.realpathSync(nested), 'styleproof.config.ts')));
    assert.ok(map.stderr.includes(path.join(fs.realpathSync(root), 'styleproof.config.json')));
  } finally {
    rmTmp(root);
  }
});

test('styleproof-map: unloadable root .ts from a nested cwd fails closed, not the default spec', () => {
  const { root, nested } = mkRepoTree();
  try {
    fs.writeFileSync(path.join(root, 'styleproof.config.ts'), INIT_TS_SCAFFOLD);
    fs.mkdirSync(path.join(nested, 'e2e'), { recursive: true });
    fs.writeFileSync(path.join(nested, 'e2e', 'styleproof.spec.ts'), '// decoy default spec\n');
    const map = spawnSync(process.execPath, [MAP], { cwd: nested, encoding: 'utf8' });
    assert.equal(map.status, 2, map.stderr + map.stdout);
    assert.match(map.stderr, /styleproof\.config\.ts/);
    assert.match(map.stderr, /could not be evaluated|could not load|Unknown file extension|Cannot find package/);
    assert.doesNotMatch(map.stderr, /no StyleProof spec at e2e\/styleproof\.spec\.ts/);
  } finally {
    rmTmp(root);
  }
});

test(
  'styleproof-map: nested cwd uses a loadable root .ts spec, not the default e2e path',
  { skip: TYPE_STRIPPING_UNAVAILABLE },
  () => {
    const { root, nested } = mkRepoTree();
    try {
      writeSpec(root);
      fs.writeFileSync(path.join(root, 'styleproof.config.ts'), LOADABLE_TS);
      const map = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', MAP], {
        cwd: nested,
        encoding: 'utf8',
      });
      assert.doesNotMatch(
        map.stderr,
        /no StyleProof spec at e2e\/styleproof\.spec\.ts/,
        'must not soft-fallback to the default spec when a parent .ts config exists',
      );
      assert.doesNotMatch(
        map.stderr,
        /no StyleProof spec at hud\/tests\/e2e\/styleproof\.spec\.ts/,
        'must resolve the .ts spec from the config dir, not join it onto the package cwd',
      );
    } finally {
      rmTmp(root);
    }
  },
);

test('loadStyleProofConfigAsync: a .mjs that cannot resolve styleproof still fails closed', async () => {
  const { root } = mkRepoTree();
  try {
    fs.writeFileSync(
      path.join(root, 'styleproof.config.mjs'),
      `import { defineConfig } from 'styleproof';\nexport default defineConfig({ spec: '${NESTED_SPEC}' });\n`,
    );
    await assert.rejects(
      () => loadStyleProofConfigAsync(root),
      (error) => {
        assert.match(error.message, /could not load/);
        assert.match(error.message, /styleproof/);
        return true;
      },
    );
  } finally {
    rmTmp(root);
  }
});

function writeInstalledPackage(packageRoot, name, source) {
  const dir = path.join(packageRoot, 'node_modules', name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({ name, type: 'module', exports: { '.': './index.js' } }),
  );
  fs.writeFileSync(path.join(dir, 'index.js'), source);
}

function writeDefineConfigPackage(packageRoot) {
  writeInstalledPackage(packageRoot, 'styleproof', 'export function defineConfig(config) { return config; }\n');
}

function writePackageRootApp(root) {
  fs.writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({ name: 'app', type: 'module', private: true }, null, 2),
  );
}

const PACKAGE_ROOT_TS = `import { defineConfig } from 'styleproof';
import { marker } from 'styleproof-peer-fixture';

export default defineConfig({
  blocking: true,
  spec: 'tests/e2e/styleproof.spec.ts',
  dirtyAllow: [marker],
});
`;

// --- #659: resolve styleproof from the config file's package root ---

test('loadStyleProofConfig: .ts under a package subdir resolves styleproof from that package, not process.cwd()', () => {
  const { root, nested } = mkRepoTree();
  const previous = process.cwd();
  const decoy = mkTmp('styleproof-config-cwd-decoy-');
  try {
    writePackageRootApp(root);
    writeDefineConfigPackage(root);
    writeInstalledPackage(root, 'styleproof-peer-fixture', "export const marker = 'from-package-root';\n");
    writeDefineConfigPackage(decoy);
    writeInstalledPackage(decoy, 'styleproof-peer-fixture', "export const marker = 'from-process-cwd';\n");
    fs.writeFileSync(path.join(nested, 'styleproof.config.ts'), PACKAGE_ROOT_TS);
    fs.mkdirSync(path.join(nested, 'tests', 'e2e'), { recursive: true });
    fs.writeFileSync(path.join(nested, 'tests', 'e2e', 'styleproof.spec.ts'), '// spec\n');
    process.chdir(decoy);

    const loaded = loadStyleProofConfig(nested);
    assert.equal(loaded.blocking, true);
    assert.equal(loaded.spec, 'tests/e2e/styleproof.spec.ts');
    assert.deepEqual(loaded.dirtyAllow, ['from-package-root']);
    assert.notDeepEqual(loaded.dirtyAllow, ['from-process-cwd']);
  } finally {
    process.chdir(previous);
    rmTmp(decoy);
    rmTmp(root);
  }
});

test('loadStyleProofConfig: package-root styleproof wins over a broken config-dir node_modules shadow', () => {
  const { root, nested } = mkRepoTree();
  try {
    writePackageRootApp(root);
    writeDefineConfigPackage(root);
    writeInstalledPackage(root, 'styleproof-peer-fixture', "export const marker = 'from-package-root';\n");
    fs.mkdirSync(path.join(nested, 'node_modules', 'styleproof'), { recursive: true });
    fs.writeFileSync(path.join(nested, 'styleproof.config.ts'), PACKAGE_ROOT_TS);
    fs.mkdirSync(path.join(nested, 'tests', 'e2e'), { recursive: true });
    fs.writeFileSync(path.join(nested, 'tests', 'e2e', 'styleproof.spec.ts'), '// spec\n');

    const loaded = loadStyleProofConfig(nested);
    assert.equal(loaded.blocking, true);
    assert.equal(loaded.spec, 'tests/e2e/styleproof.spec.ts');
    assert.deepEqual(loaded.dirtyAllow, ['from-package-root']);
  } finally {
    rmTmp(root);
  }
});

test('loadStyleProofConfigAsync: package-root styleproof evaluates .ts from a nested cwd', async () => {
  const { root, nested } = mkRepoTree();
  try {
    writePackageRootApp(root);
    writeDefineConfigPackage(root);
    writeInstalledPackage(root, 'styleproof-peer-fixture', "export const marker = 'from-package-root';\n");
    fs.writeFileSync(path.join(nested, 'styleproof.config.ts'), PACKAGE_ROOT_TS);
    fs.mkdirSync(path.join(nested, 'tests', 'e2e'), { recursive: true });
    fs.writeFileSync(path.join(nested, 'tests', 'e2e', 'styleproof.spec.ts'), '// spec\n');

    const loaded = await loadStyleProofConfigAsync(nested);
    assert.equal(loaded.blocking, true);
    assert.deepEqual(loaded.dirtyAllow, ['from-package-root']);
  } finally {
    rmTmp(root);
  }
});

test('styleproof-map: unresolved styleproof from a nested cwd lists searched package roots', () => {
  const { root, nested } = mkRepoTree();
  try {
    writePackageRootApp(root);
    fs.writeFileSync(path.join(nested, 'styleproof.config.ts'), INIT_TS_SCAFFOLD);
    const map = spawnSync(process.execPath, [MAP], { cwd: nested, encoding: 'utf8' });
    assert.equal(map.status, 2, map.stderr + map.stdout);
    assert.match(map.stderr, /styleproof\.config\.ts/);
    assert.match(map.stderr, /searched package roots/i);
    assert.ok(map.stderr.includes(fs.realpathSync(nested)), map.stderr);
    assert.ok(map.stderr.includes(fs.realpathSync(root)), map.stderr);
    assert.doesNotMatch(map.stderr, /no StyleProof spec at e2e\/styleproof\.spec\.ts/);
  } finally {
    rmTmp(root);
  }
});

test('loadStyleProofConfig: unresolved styleproof fails closed and lists searched package roots', () => {
  const { root, nested } = mkRepoTree();
  try {
    writePackageRootApp(root);
    fs.writeFileSync(path.join(nested, 'styleproof.config.ts'), INIT_TS_SCAFFOLD);
    assert.throws(
      () => loadStyleProofConfig(nested),
      (error) => {
        assert.match(error.message, /styleproof\.config\.ts/);
        assert.match(error.message, /could not be evaluated|Cannot find package/);
        assert.match(error.message, /searched package roots/i);
        assertSearchedRoots(error.message, [nested, root]);
        assertNoSoftDefaultSpec(error);
        return true;
      },
    );
  } finally {
    rmTmp(root);
  }
});

function assertSearchedRoots(message, expected) {
  const section = message.split('  searched package roots:\n')[1];
  assert.ok(section, message);
  const roots = section
    .split('\n')
    .filter((line) => line.startsWith('    '))
    .map((line) => line.trim());
  assert.equal(roots.length, new Set(roots).size, message);
  for (const root of roots) assert.equal(root, fs.realpathSync(root), message);
  for (const root of expected) assert.ok(roots.includes(fs.realpathSync(root)), message);
}

function commitHostApp(root) {
  execFileSync('git', ['config', 'user.email', 'styleproof@example.test'], { cwd: root, stdio: 'pipe' });
  execFileSync('git', ['config', 'user.name', 'StyleProof Test'], { cwd: root, stdio: 'pipe' });
  execFileSync('git', ['add', 'package.json', 'hud/styleproof.config.ts', 'hud/tests/e2e/styleproof.spec.ts'], {
    cwd: root,
    stdio: 'pipe',
  });
  execFileSync('git', ['commit', '-qm', 'test: host app with typed config'], { cwd: root, stdio: 'pipe' });
}

function addDetachedProbeWorktree(root) {
  const probe = path.join(mkTmp('styleproof-config-probe-'), 'worktree');
  execFileSync('git', ['worktree', 'add', '--detach', probe, 'HEAD'], { cwd: root, stdio: 'pipe' });
  return probe;
}

function removeProbeWorktree(root, probe) {
  try {
    execFileSync('git', ['worktree', 'remove', '--force', probe], { cwd: root, stdio: 'pipe' });
  } catch {
    // leftover scratch still deleted below
  }
  rmTmp(path.dirname(probe));
}

test('loadStyleProofConfig: probe worktree without node_modules resolves styleproof from the host package root', () => {
  const { root, nested } = mkRepoTree();
  let probe;
  try {
    writePackageRootApp(root);
    writeDefineConfigPackage(root);
    writeInstalledPackage(root, 'styleproof-peer-fixture', "export const marker = 'from-host-package-root';\n");
    fs.writeFileSync(path.join(nested, 'styleproof.config.ts'), PACKAGE_ROOT_TS);
    fs.mkdirSync(path.join(nested, 'tests', 'e2e'), { recursive: true });
    fs.writeFileSync(path.join(nested, 'tests', 'e2e', 'styleproof.spec.ts'), '// spec\n');
    commitHostApp(root);
    probe = addDetachedProbeWorktree(root);
    const probeNested = path.join(probe, 'hud');
    assert.equal(fs.existsSync(path.join(probe, 'node_modules')), false, 'probe worktree must not carry node_modules');
    assert.equal(fs.existsSync(path.join(probeNested, 'styleproof.config.ts')), true);

    const loaded = loadStyleProofConfig(probeNested);
    assert.equal(loaded.blocking, true);
    assert.equal(loaded.spec, 'tests/e2e/styleproof.spec.ts');
    assert.deepEqual(loaded.dirtyAllow, ['from-host-package-root']);
    assertNoSoftDefaultSpec('');
  } finally {
    if (probe) removeProbeWorktree(root, probe);
    rmTmp(root);
  }
});

test('loadStyleProofConfigAsync: probe worktree without node_modules resolves styleproof from the host package root', async () => {
  const { root, nested } = mkRepoTree();
  let probe;
  try {
    writePackageRootApp(root);
    writeDefineConfigPackage(root);
    writeInstalledPackage(root, 'styleproof-peer-fixture', "export const marker = 'from-host-package-root';\n");
    fs.writeFileSync(path.join(nested, 'styleproof.config.ts'), PACKAGE_ROOT_TS);
    fs.mkdirSync(path.join(nested, 'tests', 'e2e'), { recursive: true });
    fs.writeFileSync(path.join(nested, 'tests', 'e2e', 'styleproof.spec.ts'), '// spec\n');
    commitHostApp(root);
    probe = addDetachedProbeWorktree(root);
    const loaded = await loadStyleProofConfigAsync(path.join(probe, 'hud'));
    assert.equal(loaded.blocking, true);
    assert.deepEqual(loaded.dirtyAllow, ['from-host-package-root']);
  } finally {
    if (probe) removeProbeWorktree(root, probe);
    rmTmp(root);
  }
});

test('styleproof-map: probe worktree without node_modules does not invent e2e/styleproof.spec.ts', () => {
  const { root, nested } = mkRepoTree();
  let probe;
  try {
    writePackageRootApp(root);
    writeDefineConfigPackage(root);
    writeInstalledPackage(root, 'styleproof-peer-fixture', "export const marker = 'from-host-package-root';\n");
    fs.writeFileSync(path.join(nested, 'styleproof.config.ts'), PACKAGE_ROOT_TS);
    fs.mkdirSync(path.join(nested, 'tests', 'e2e'), { recursive: true });
    fs.writeFileSync(path.join(nested, 'tests', 'e2e', 'styleproof.spec.ts'), '// spec\n');
    commitHostApp(root);
    probe = addDetachedProbeWorktree(root);
    const map = spawnSync(process.execPath, [MAP], { cwd: path.join(probe, 'hud'), encoding: 'utf8' });
    assert.doesNotMatch(map.stderr, /could not be evaluated/);
    assert.doesNotMatch(map.stderr, /Cannot find package 'styleproof'/);
    assert.doesNotMatch(map.stderr, /no StyleProof spec at e2e\/styleproof\.spec\.ts/);
    assert.doesNotMatch(`${map.stderr}${map.stdout}`, /using sibling styleproof\.config\.json/);
  } finally {
    if (probe) removeProbeWorktree(root, probe);
    rmTmp(root);
  }
});

test('loadStyleProofConfig: probe worktree without a host styleproof install fails closed and names searched roots', () => {
  const { root, nested, temp } = mkRepoTree(true);
  let probe;
  try {
    writePackageRootApp(root);
    fs.writeFileSync(path.join(nested, 'styleproof.config.ts'), INIT_TS_SCAFFOLD);
    fs.mkdirSync(path.join(nested, 'tests', 'e2e'), { recursive: true });
    fs.writeFileSync(path.join(nested, 'tests', 'e2e', 'styleproof.spec.ts'), '// spec\n');
    commitHostApp(root);
    probe = addDetachedProbeWorktree(root);
    fs.symlinkSync(path.dirname(probe), path.join(temp, 'probe-link'), 'dir');
    const linkedProbe = path.join(temp, 'probe-link', 'worktree');
    const probeConfig = path.join(linkedProbe, 'hud', 'styleproof.config.ts');
    assert.equal(fs.existsSync(path.join(probe, 'node_modules')), false);
    assert.throws(
      () => loadStyleProofConfig(path.join(linkedProbe, 'hud')),
      (error) => {
        assert.match(error.message, /could not be evaluated/);
        assert.match(error.message, /searched package roots/i);
        assertSearchedRoots(error.message, [path.dirname(probeConfig), probe, root]);
        assertNoSoftDefaultSpec(error);
        return true;
      },
    );
  } finally {
    if (probe) removeProbeWorktree(root, probe);
    rmTmp(temp);
  }
});

test('unloadableStyleProofConfigMessage: probe worktree names the host package root among searched roots', () => {
  const { root, nested, temp } = mkRepoTree(true);
  let probe;
  try {
    writePackageRootApp(root);
    fs.writeFileSync(path.join(nested, 'styleproof.config.ts'), INIT_TS_SCAFFOLD);
    fs.mkdirSync(path.join(nested, 'tests', 'e2e'), { recursive: true });
    fs.writeFileSync(path.join(nested, 'tests', 'e2e', 'styleproof.spec.ts'), '// spec\n');
    commitHostApp(root);
    probe = addDetachedProbeWorktree(root);
    fs.symlinkSync(path.dirname(probe), path.join(temp, 'probe-link'), 'dir');
    const linkedProbe = path.join(temp, 'probe-link', 'worktree');
    const error = new Error("Cannot find package 'styleproof' imported from styleproof.config.ts");
    error.code = 'ERR_MODULE_NOT_FOUND';
    const message = unloadableStyleProofConfigMessage(path.join(linkedProbe, 'hud', 'styleproof.config.ts'), error);
    assert.match(message, /could not be evaluated/);
    assert.match(message, /searched package roots/i);
    assertSearchedRoots(message, [path.join(linkedProbe, 'hud'), probe, root]);
    assertNoSoftDefaultSpec(message);
  } finally {
    if (probe) removeProbeWorktree(root, probe);
    rmTmp(temp);
  }
});

test('unloadableStyleProofConfigMessage: names searched package roots for an unresolved styleproof import', () => {
  const { root, nested } = mkRepoTree();
  try {
    writePackageRootApp(root);
    const filePath = path.join(nested, 'styleproof.config.ts');
    const error = new Error("Cannot find package 'styleproof' imported from styleproof.config.ts");
    error.code = 'ERR_MODULE_NOT_FOUND';
    const message = unloadableStyleProofConfigMessage(filePath, error);
    assert.match(message, /could not be evaluated/);
    assert.match(message, /searched package roots/i);
    assertSearchedRoots(message, [nested, root]);
    assertNoSoftDefaultSpec(message);
  } finally {
    rmTmp(root);
  }
});

test('styleproof-map: nested cwd uses the root config spec, not the default e2e path', () => {
  const { root, nested } = mkRepoTree();
  try {
    writeSpec(root);
    writeJsonConfig(root, { spec: NESTED_SPEC });
    const map = spawnSync(process.execPath, [MAP], { cwd: nested, encoding: 'utf8' });
    assert.doesNotMatch(
      map.stderr,
      /no StyleProof spec at e2e\/styleproof\.spec\.ts/,
      'must not soft-fallback to the default spec when a parent config exists',
    );
    assert.doesNotMatch(
      map.stderr,
      /no StyleProof spec at hud\/tests\/e2e\/styleproof\.spec\.ts/,
      'must resolve the config spec from the config dir, not join it onto the package cwd',
    );
  } finally {
    rmTmp(root);
  }
});

for (const type of [undefined, 'commonjs', 'module']) {
  test(`capture loads TypeScript config in ${type ?? 'default'} package`, () => {
    const root = mkTmp();
    try {
      fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ type }));
      fs.writeFileSync(path.join(root, 'styleproof.config.ts'), "export default { spec: 'missing.spec.ts' };\n");
      const result = spawnSync(process.execPath, [MAP], { cwd: root, encoding: 'utf8', timeout: 30000 });
      const text = `${result.stdout}${result.stderr}`;
      assert.equal(result.status, 2, text);
      assert.doesNotMatch(text, /could not load|Cannot use import statement/);
      assert.match(text, /missing.spec.ts/);
    } finally {
      rmTmp(root);
    }
  });
}

test('sync top-level throw runs TypeScript config only once and preserves hashbang line numbers', () => {
  const root = mkTmp();
  try {
    fs.writeFileSync(path.join(root, 'package.json'), '{"type":"module"}');
    fs.writeFileSync(
      path.join(root, 'styleproof.config.ts'),
      `#!/usr/bin/env node
import { appendFileSync } from 'node:fs';
appendFileSync(new URL('./marker.txt', import.meta.url), 'ran\\n');
throw new Error('boom');`,
    );
    assert.throws(
      () => loadStyleProofConfig(root),
      (error) => {
        assert.match(error.message, /boom/);
        assert.equal(fs.readFileSync(path.join(root, 'marker.txt'), 'utf8'), 'ran\n');
        assert.match(error.message, /:4:\d+/);
        assert.doesNotMatch(error.message, /Next: run on a Node/);
        return true;
      },
    );
  } finally {
    rmTmp(root);
  }
});

test('sync TypeScript config loads with a byte order mark before its hashbang', () => {
  const root = mkTmp();
  try {
    fs.writeFileSync(path.join(root, 'package.json'), '{"type":"module"}');
    fs.writeFileSync(
      path.join(root, 'styleproof.config.ts'),
      "﻿#!/usr/bin/env node\nexport default { spec: 'bom.spec.ts' };\n",
    );
    assert.equal(loadStyleProofConfig(root).spec, 'bom.spec.ts');
  } finally {
    rmTmp(root);
  }
});

test('imported CommonJS syntax failure runs TypeScript config only once', () => {
  const root = mkTmp();
  try {
    fs.writeFileSync(path.join(root, 'package.json'), '{"type":"module"}');
    fs.mkdirSync(path.join(root, 'sub'));
    fs.writeFileSync(path.join(root, 'sub/package.json'), '{"type":"commonjs"}');
    fs.writeFileSync(path.join(root, 'sub/helper.js'), 'export const value = 1;');
    fs.writeFileSync(
      path.join(root, 'styleproof.config.ts'),
      `import { appendFileSync } from 'node:fs';
appendFileSync(new URL('./marker.txt', import.meta.url), 'ran\\n');
await import('./sub/helper.js');
export default {};`,
    );
    const result = spawnSync(process.execPath, [MAP], { cwd: root, encoding: 'utf8', timeout: 30000 });
    assert.equal(result.status, 2);
    assert.equal(fs.readFileSync(path.join(root, 'marker.txt'), 'utf8'), 'ran\n');
    assert.match(result.stderr, /Unexpected token/);
    assert.doesNotMatch(result.stderr, /Next: run on a Node/);
  } finally {
    rmTmp(root);
  }
});

for (const kind of ['file', 'directory']) {
  test(`loads TypeScript config through a symlinked ${kind}`, async () => {
    const root = mkTmp();
    try {
      const real = path.join(root, 'real');
      fs.mkdirSync(real);
      fs.writeFileSync(path.join(real, 'package.json'), '{"type":"commonjs"}');
      const config = path.join(real, 'styleproof.config.ts');
      fs.writeFileSync(config, "export default { spec: 'missing.spec.ts' };\n");
      let cwd = real;
      if (kind === 'file') {
        const target = path.join(real, 'shared.ts');
        fs.renameSync(config, target);
        fs.symlinkSync(target, config);
      } else {
        cwd = path.join(root, 'linked');
        fs.symlinkSync(real, cwd, 'dir');
      }
      const loaded = await loadStyleProofConfigAsync(cwd);
      assert.equal(loaded.spec, 'missing.spec.ts');
    } finally {
      rmTmp(root);
    }
  });
}

for (const git of [false, true]) {
  test(`trusted ancestor: own non-git parent and real repo git=${git}`, async () => {
    const root = mkTmp();
    try {
      const nested = path.join(root, 'nested');
      fs.mkdirSync(nested);
      if (git) execFileSync('git', ['init', root], { timeout: 10000 });
      fs.writeFileSync(path.join(root, 'styleproof.config.mjs'), 'export default { requireApproval: true };');
      assert.equal((await loadStyleProofConfigAsync(nested)).requireApproval, true);
    } finally {
      rmTmp(root);
    }
  });
}
for (const mode of [0o777, 0o1777]) {
  for (const plantedGit of [false, true]) {
    test(
      `unsafe ancestor: mode=${mode.toString(8)} plantedGit=${plantedGit}`,
      { skip: process.platform === 'win32' },
      async () => {
        const root = mkTmp();
        try {
          const nested = path.join(root, 'nested');
          const marker = path.join(root, 'executed');
          fs.mkdirSync(nested);
          if (plantedGit) fs.mkdirSync(path.join(root, '.git'));
          fs.writeFileSync(
            path.join(root, 'styleproof.config.mjs'),
            `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(marker)}, 'bad'); export default {};`,
          );
          fs.chmodSync(root, mode);
          await loadStyleProofConfigAsync(nested);
          assert.equal(fs.existsSync(marker), false, 'library must not evaluate unsafe ancestor');
          const capture = spawnSync(
            process.execPath,
            [path.join(here, '..', 'bin', 'styleproof-capture.mjs'), 'http://127.0.0.1:9/'],
            { cwd: nested, encoding: 'utf8', timeout: 15000 },
          );
          assert.equal(fs.existsSync(marker), false, 'capture must not evaluate unsafe ancestor');
          assert.match(capture.stderr, /styleproof: warning: .*world-writable/i);
        } finally {
          fs.chmodSync(root, 0o700);
          rmTmp(root);
        }
      },
    );
  }
}

for (const mode of [0o666, 0o646]) {
  test(
    `world-writable ancestor config file: mode=${mode.toString(8)} is not evaluated`,
    { skip: process.platform === 'win32' },
    async () => {
      const root = mkTmp();
      try {
        const nested = path.join(root, 'nested');
        const marker = path.join(root, 'executed');
        const config = path.join(root, 'styleproof.config.mjs');
        fs.mkdirSync(nested);
        fs.writeFileSync(
          config,
          `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(marker)}, 'bad'); export default { requireApproval: true };`,
        );
        fs.chmodSync(root, 0o700);
        fs.chmodSync(config, mode);
        const discovery = discoverStyleProofConfig(nested);
        assert.equal(discovery.location, undefined);
        assert.equal(discovery.skippedConfig, config);
        assert.equal((await loadStyleProofConfigAsync(nested)).requireApproval, undefined);
        assert.equal(fs.existsSync(marker), false, 'library must not evaluate a world-writable ancestor config');
        const child = spawnSync(
          process.execPath,
          [
            '--input-type=module',
            '-e',
            `const c = await (await import(${JSON.stringify(pathToFileURL(CONFIG_DIST).href)})).loadStyleProofConfigAsync(); process.stdout.write(JSON.stringify(c));`,
          ],
          { cwd: nested, encoding: 'utf8', timeout: 15000 },
        );
        assert.equal(child.status, 0, child.stderr);
        assert.equal(child.stdout, '{}', child.stderr);
        const output = child.stderr;
        const real = path.join(fs.realpathSync(root), 'styleproof.config.mjs');
        assert.ok(output.includes(`${real} was not loaded (unsafe config file ${real}: world-writable)`), output);
        assert.equal(fs.existsSync(marker), false, 'child must not evaluate a world-writable ancestor config');
      } finally {
        rmTmp(root);
      }
    },
  );
}

test('ancestor config file owned by another user is not evaluated', { skip: process.platform === 'win32' }, (t) => {
  const root = mkTmp();
  const nested = path.join(root, 'nested');
  const config = path.join(root, 'styleproof.config.mjs');
  fs.mkdirSync(nested);
  fs.writeFileSync(config, 'throw new Error("must not execute");');
  fs.chmodSync(root, 0o700);
  t.after(() => {
    t.mock.restoreAll();
    rmTmp(root);
  });
  const statSync = fs.statSync;
  t.mock.method(fs, 'statSync', (candidate, ...args) => {
    const stat = statSync(candidate, ...args);
    return candidate === config
      ? Object.assign(Object.create(Object.getPrototypeOf(stat)), stat, { uid: 12345 })
      : stat;
  });
  const discovery = discoverStyleProofConfig(nested);
  assert.equal(discovery.location, undefined);
  assert.equal(discovery.skippedConfig, config);
  assert.deepEqual(loadStyleProofConfig(nested), {});
});

test('refusal names the refused config path, not a later sibling', { skip: process.platform === 'win32' }, () => {
  const root = mkTmp();
  try {
    const nested = path.join(root, 'nested');
    const refused = path.join(root, 'styleproof.config.ts');
    fs.mkdirSync(nested);
    fs.mkdirSync(refused);
    fs.writeFileSync(path.join(root, 'styleproof.config.mjs'), 'throw new Error("must not execute");');
    fs.chmodSync(refused, 0o777);
    fs.chmodSync(root, 0o700);
    const discovery = discoverStyleProofConfig(nested);
    assert.equal(discovery.location, undefined);
    assert.equal(discovery.skippedConfig, refused);
  } finally {
    fs.chmodSync(path.join(root, 'styleproof.config.ts'), 0o700);
    rmTmp(root);
  }
});

test('a world-writable config in the start folder still loads', { skip: process.platform === 'win32' }, async () => {
  const root = mkTmp();
  try {
    const config = path.join(root, 'styleproof.config.mjs');
    fs.writeFileSync(config, 'export default { requireApproval: true };');
    fs.chmodSync(config, 0o666);
    assert.equal(discoverStyleProofConfig(root).location?.path, config);
    assert.equal((await loadStyleProofConfigAsync(root)).requireApproval, true);
  } finally {
    rmTmp(root);
  }
});

test('group writable repo and start config load; shared inner repo bounds discovery', async () => {
  const root = mkTmp();
  try {
    execFileSync('git', ['init', root], { timeout: 10000 });
    fs.chmodSync(root, 0o775);
    const config = path.join(root, 'styleproof.config.mjs');
    fs.writeFileSync(config, 'export default { requireApproval: true };');
    fs.chmodSync(config, 0o664);
    const nested = path.join(root, 'nested');
    fs.mkdirSync(nested);
    assert.equal((await loadStyleProofConfigAsync(root)).requireApproval, true);
    assert.equal((await loadStyleProofConfigAsync(nested)).requireApproval, true);
    execFileSync('git', ['init', '--shared=group', nested], { timeout: 10000 });
    const sub = path.join(nested, 'sub');
    fs.mkdirSync(sub);
    assert.deepEqual(await loadStyleProofConfigAsync(sub), {});
  } finally {
    rmTmp(root);
  }
});

test(
  'refusal notice requires a skipped config and is emitted once per process',
  { skip: process.platform === 'win32' },
  async () => {
    const root = mkTmp();
    const originalWrite = process.stderr.write;
    let output = '';
    try {
      const nested = path.join(root, 'nested');
      fs.mkdirSync(nested);
      fs.chmodSync(root, 0o777);
      process.stderr.write = (chunk) => {
        output += chunk;
        return true;
      };
      await loadStyleProofConfigAsync(nested);
      assert.equal(output, '');
      fs.writeFileSync(path.join(root, 'styleproof.config.mjs'), 'throw new Error("must not execute");');
      await loadStyleProofConfigAsync(nested);
      await loadStyleProofConfigAsync(nested);
      assert.match(output, /styleproof: warning: .*world-writable/);
      assert.equal(output.split('styleproof: warning:').length - 1, 1);
    } finally {
      process.stderr.write = originalWrite;
      fs.chmodSync(root, 0o700);
      rmTmp(root);
    }
  },
);

test('refusal notice stops at the git boundary', { skip: process.platform === 'win32' }, async () => {
  const root = mkTmp();
  const originalWrite = process.stderr.write;
  let output = '';
  try {
    const repo = path.join(root, 'repo');
    const unsafe = path.join(repo, 'unsafe');
    const nested = path.join(unsafe, 'nested');
    fs.mkdirSync(nested, { recursive: true });
    fs.mkdirSync(path.join(repo, '.git'));
    fs.chmodSync(unsafe, 0o777);
    fs.writeFileSync(path.join(root, 'styleproof.config.mjs'), 'throw new Error("must not execute");');
    process.stderr.write = (chunk) => {
      output += chunk;
      return true;
    };
    await loadStyleProofConfigAsync(nested);
    assert.equal(output, '');
    fs.writeFileSync(path.join(repo, 'styleproof.config.mjs'), 'throw new Error("must not execute");');
    await loadStyleProofConfigAsync(nested);
    assert.ok(output.includes(path.join(repo, 'styleproof.config.mjs')));
  } finally {
    process.stderr.write = originalWrite;
    fs.chmodSync(path.join(root, 'repo', 'unsafe'), 0o700);
    rmTmp(root);
  }
});

test('nested start searches up to the .git root (win32)', async (t) => {
  const root = mkTmp();
  const repo = path.join(root, 'repo');
  const parent = path.join(repo, 'a');
  const start = path.join(parent, 'b');
  const configPath = path.join(repo, 'styleproof.config.mjs');
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  t.after(() => {
    Object.defineProperty(process, 'platform', platform);
    t.mock.restoreAll();
    rmTmp(root);
  });
  fs.mkdirSync(start, { recursive: true });
  fs.mkdirSync(path.join(repo, '.git'));
  fs.writeFileSync(configPath, "export default { blocking: 'advisory' };");
  Object.defineProperty(process, 'platform', { value: 'win32' });
  const statSync = fs.statSync;
  t.mock.method(fs, 'statSync', (candidate, ...args) => {
    const stat = statSync(candidate, ...args);
    return candidate === parent || candidate === repo
      ? Object.assign(Object.create(Object.getPrototypeOf(stat)), stat, { uid: 12345, mode: 0o777 })
      : stat;
  });
  let output = '';
  t.mock.method(process.stderr, 'write', (chunk) => {
    output += chunk;
    return true;
  });
  const discovery = discoverStyleProofConfig(start);
  assert.equal(discovery.location?.path, configPath);
  assert.deepEqual(discovery.searched, [
    path.join(start, 'styleproof.config.ts'),
    path.join(start, 'styleproof.config.mjs'),
    path.join(start, 'styleproof.config.js'),
    path.join(start, 'styleproof.config.json'),
    path.join(parent, 'styleproof.config.ts'),
    path.join(parent, 'styleproof.config.mjs'),
    path.join(parent, 'styleproof.config.js'),
    path.join(parent, 'styleproof.config.json'),
    path.join(repo, 'styleproof.config.ts'),
    path.join(repo, 'styleproof.config.mjs'),
    path.join(repo, 'styleproof.config.js'),
    path.join(repo, 'styleproof.config.json'),
  ]);
  assert.equal((await loadStyleProofConfigAsync(start)).blocking, 'advisory');
  assert.doesNotMatch(output, /styleproof: warning:/);
});

test('the walk stops at the nearest .git (win32)', async (t) => {
  const root = mkTmp();
  const outer = path.join(root, 'outer');
  const inner = path.join(outer, 'inner');
  const start = path.join(inner, 'sub');
  const configPath = path.join(outer, 'styleproof.config.mjs');
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  t.after(() => {
    Object.defineProperty(process, 'platform', platform);
    t.mock.restoreAll();
    rmTmp(root);
  });
  fs.mkdirSync(start, { recursive: true });
  fs.mkdirSync(path.join(outer, '.git'));
  fs.writeFileSync(path.join(inner, '.git'), 'gitdir: x\n');
  fs.writeFileSync(configPath, 'throw new Error("must not execute");');
  Object.defineProperty(process, 'platform', { value: 'win32' });
  let output = '';
  t.mock.method(process.stderr, 'write', (chunk) => {
    output += chunk;
    return true;
  });
  const discovery = discoverStyleProofConfig(start);
  assert.equal(discovery.location, undefined);
  assert.deepEqual(discovery.searched, [
    path.join(start, 'styleproof.config.ts'),
    path.join(start, 'styleproof.config.mjs'),
    path.join(start, 'styleproof.config.js'),
    path.join(start, 'styleproof.config.json'),
    path.join(inner, 'styleproof.config.ts'),
    path.join(inner, 'styleproof.config.mjs'),
    path.join(inner, 'styleproof.config.js'),
    path.join(inner, 'styleproof.config.json'),
  ]);
  assert.equal(discovery.skippedConfig, undefined);
  assert.deepEqual(await loadStyleProofConfigAsync(start), {});
  assert.doesNotMatch(output, /styleproof: warning:/);
});

test('accepted documented Windows limit: planted ancestor .git loads its config without warning', async (t) => {
  const root = mkTmp();
  const shared = path.join(root, 'shared');
  const project = path.join(shared, 'project');
  const start = path.join(project, 'work');
  const configPath = path.join(shared, 'styleproof.config.mjs');
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  t.after(() => {
    Object.defineProperty(process, 'platform', platform);
    t.mock.restoreAll();
    rmTmp(root);
  });
  fs.mkdirSync(start, { recursive: true });
  fs.mkdirSync(path.join(shared, '.git'));
  fs.writeFileSync(configPath, "export default { blocking: 'advisory' };");
  Object.defineProperty(process, 'platform', { value: 'win32' });
  const statSync = fs.statSync;
  t.mock.method(fs, 'statSync', (candidate, ...args) => {
    const stat = statSync(candidate, ...args);
    return candidate === project || candidate === shared || candidate === configPath
      ? Object.assign(Object.create(Object.getPrototypeOf(stat)), stat, { uid: 12345, mode: 0o777 })
      : stat;
  });
  let output = '';
  t.mock.method(process.stderr, 'write', (chunk) => {
    output += chunk;
    return true;
  });
  const discovery = discoverStyleProofConfig(start);
  assert.equal(discovery.location?.path, configPath);
  assert.deepEqual(discovery.searched, [
    path.join(start, 'styleproof.config.ts'),
    path.join(start, 'styleproof.config.mjs'),
    path.join(start, 'styleproof.config.js'),
    path.join(start, 'styleproof.config.json'),
    path.join(project, 'styleproof.config.ts'),
    path.join(project, 'styleproof.config.mjs'),
    path.join(project, 'styleproof.config.js'),
    path.join(project, 'styleproof.config.json'),
    path.join(shared, 'styleproof.config.ts'),
    path.join(shared, 'styleproof.config.mjs'),
    path.join(shared, 'styleproof.config.js'),
    path.join(shared, 'styleproof.config.json'),
  ]);
  assert.equal(discovery.skippedConfig, undefined);
  assert.equal((await loadStyleProofConfigAsync(start)).blocking, 'advisory');
  assert.doesNotMatch(output, /styleproof: warning:/);
});

for (const reason of ['world-writable', 'owned by another user', 'cannot stat folder', 'Windows']) {
  test(`skipped config warning: ${reason}, defaults, remedy and stat-only dedup`, async (t) => {
    const root = mkTmp();
    const nested = path.join(root, 'nested');
    const configPath = path.join(root, 'styleproof.config.mjs');
    fs.mkdirSync(nested);
    fs.writeFileSync(configPath, 'throw new Error("must not execute");');
    const platform = Object.getOwnPropertyDescriptor(process, 'platform');
    t.after(() => {
      Object.defineProperty(process, 'platform', platform);
      t.mock.restoreAll();
      rmTmp(root);
    });
    Object.defineProperty(process, 'platform', { value: reason === 'Windows' ? 'win32' : 'linux' });
    const statSync = fs.statSync;
    t.mock.method(fs, 'statSync', (candidate, ...args) => {
      if (candidate !== root) return statSync(candidate, ...args);
      if (reason === 'cannot stat folder') throw new Error('stat denied');
      const stat = statSync(candidate, ...args);
      return {
        ...stat,
        uid: reason === 'owned by another user' ? 12345 : 0,
        mode: reason === 'world-writable' ? 0o777 : 0o700,
      };
    });
    const readFileSync = fs.readFileSync;
    t.mock.method(fs, 'readFileSync', (candidate, ...args) => {
      assert.notEqual(String(candidate), configPath, 'skipped config must never be read');
      return readFileSync(candidate, ...args);
    });
    let output = '';
    t.mock.method(process.stderr, 'write', (chunk) => {
      output += chunk;
      return true;
    });
    assert.deepEqual(loadStyleProofConfig(nested), {});
    assert.deepEqual(await loadStyleProofConfigAsync(nested), {});
    const discovery = discoverStyleProofConfig(nested);
    assert.match(output, /^styleproof: warning:/);
    assert.ok(output.includes(configPath), output);
    assert.match(output, /not loaded.*built-in defaults/);
    assert.match(output, /run.*folder that holds the config/i);
    if (reason === 'Windows') {
      assert.match(output, /parent config outside a repository on Windows/);
    } else {
      assert.ok(output.includes(`unsafe folder ${root}: ${reason}`), output);
      assert.match(output, /fix ownership or remove world-write permission/);
    }
    assert.equal(output.trim().split('\n').length, 1, output);
    assert.equal(discovery.skippedConfig, configPath, 'dedup must retain the skipped path');
  });
}

test('missing spec and required config errors name the skipped config', { skip: process.platform === 'win32' }, () => {
  const root = mkTmp();
  const nested = path.join(root, 'nested');
  const configPath = path.join(root, 'styleproof.config.mjs');
  try {
    fs.mkdirSync(nested);
    fs.writeFileSync(configPath, 'throw new Error("must not execute");');
    fs.chmodSync(root, 0o1777);
    for (const requireConfig of [false, true]) {
      assert.throws(
        () => resolveProjectSpec({ startDir: nested, requireConfig }),
        (error) => {
          assert.ok(error.message.includes(configPath), error.message);
          assert.match(error.message, /not loaded/);
          assert.doesNotMatch(error.message, /no styleproof\.config/);
          return true;
        },
      );
    }
  } finally {
    fs.chmodSync(root, 0o700);
    rmTmp(root);
  }
});

test('capture missing-spec error names the skipped config', { skip: process.platform === 'win32' }, () => {
  const root = mkTmp();
  const nested = path.join(root, 'nested');
  const configPath = path.join(root, 'styleproof.config.mjs');
  try {
    fs.mkdirSync(nested);
    fs.writeFileSync(configPath, 'throw new Error("must not execute");');
    fs.chmodSync(root, 0o1777);
    const result = spawnSync(process.execPath, [MAP], { cwd: nested, encoding: 'utf8', timeout: 30000 });
    assert.equal(result.status, 2, result.stderr);
    const missingSpec = result.stderr.slice(result.stderr.indexOf('styleproof-map:'));
    assert.ok(missingSpec.includes(configPath), missingSpec);
    assert.match(missingSpec, /not loaded/);
    assert.doesNotMatch(missingSpec, /no styleproof\.config/);
    assert.equal(result.stderr.split('styleproof: warning:').length - 1, 1, result.stderr);
  } finally {
    fs.chmodSync(root, 0o700);
    rmTmp(root);
  }
});

test(
  'parent config symlinks check the target permissions before reading JSON',
  { skip: process.platform === 'win32' },
  async () => {
    const root = mkTmp();
    try {
      const nested = path.join(root, 'nested');
      const target = path.join(root, 'data.json');
      const config = path.join(root, 'styleproof.config.json');
      fs.mkdirSync(nested);
      fs.writeFileSync(target, JSON.stringify({ requireApproval: true }));
      fs.symlinkSync(target, config);
      fs.chmodSync(target, 0o666);
      assert.equal(discoverStyleProofConfig(nested).skippedConfig, config);
      assert.equal((await loadStyleProofConfigAsync(nested)).requireApproval, undefined);
      fs.chmodSync(target, 0o600);
      assert.equal((await loadStyleProofConfigAsync(nested)).requireApproval, true);
    } finally {
      rmTmp(root);
    }
  },
);

test('JSON discovery rejects repeated decoded names within a single object before policy validation', async (t) => {
  const dir = mkTmp('duplicate-config-');
  t.after(() => rmTmp(dir));
  const file = path.join(dir, 'styleproof.config.json');
  for (const source of [
    '{"productState":{"critical":"required.json"},"productState":{}}',
    '{"productState":{"critical":"required.json","critical":"other.json"}}',
    String.raw`{"productState":{},"product\u0053tate":{}}`,
    String.raw`{"productState":{"criti\u0063al":"required.json","critical":"other.json"}}`,
  ]) {
    fs.writeFileSync(file, source);
    assert.throws(() => loadStyleProofConfig(dir), /styleproof\.config\.json.*duplicate/);
    await assert.rejects(() => loadStyleProofConfigAsync(dir), /styleproof\.config\.json.*duplicate/);
  }
  fs.writeFileSync(file, String.raw`{"productState":{"criti\u0063al":"required.json"}}`);
  assert.equal(loadStyleProofConfig(dir).productState.critical, 'required.json');
});
