import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  authoringSurfaceKeysInMapDir,
  classifySelectiveColdReason,
  copyReuseSurfaceArtifacts,
  decideSelectiveRemap,
  formatSelectiveRemapPlan,
  resolveSelectiveRemapOptIn,
  scopedBaseAuthoringKeys,
  selectiveCaptureEnv,
  headCaptureEnv,
  withoutCaptureFilters,
  surfaceKeyFromArtifactName,
  surfaceMatchesOnlySet,
  tryComputeAffectedVerdict,
} from '../dist/selective-remap.js';
import { extractColdReasonFromLog, isColdReason } from '../dist/map-hit-observability.js';
import { nextPageExtensions } from '../dist/remap-trust.js';
import { makeMap, mkTmp, rmTmp, writeCapture } from './helpers.mjs';
import { STATE_LAYER_NAMES } from '../dist/capture/forced-states.js';

const ALL = ['dashboard', 'home', 'pricing'];

test('CI capture plan re-captures all surfaces for a local-only CSS Module edit', () => {
  const root = mkTmp();
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const file = 'Card.module.css';
  const surfaces = { Home: 'Home.tsx', About: 'About.tsx' };
  const write = (name, content) => fs.writeFileSync(path.join(root, name), content);
  const commit = () => {
    git('add', '.');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '-qm', 'test snapshot');
    return git('rev-parse', 'HEAD');
  };
  try {
    git('init', '-q');
    write('Home.tsx', '');
    write('About.tsx', '');
    write(
      'graph.json',
      JSON.stringify({
        modules: [
          { source: 'Home.tsx', dependencies: [{ resolved: file }] },
          { source: 'About.tsx' },
          { source: file },
        ],
      }),
    );
    write(file, '.card { color: blue }');
    const baseSha = commit();
    write(file, '.card { color: red }');
    const headSha = commit();
    const { verdict, reason } = tryComputeAffectedVerdict({
      root,
      baseSha,
      headSha,
      configDir: root,
      affected: { graph: 'graph.json', surfaces },
    });
    const log = formatSelectiveRemapPlan(
      decideSelectiveRemap({
        verdict,
        verdictReason: reason,
        optIn: true,
        basePresent: true,
        allSurfaces: Object.keys(surfaces),
      }),
    );
    assert.match(log, /re-capture all 2/);
    assert.match(log, /Card\.module\.css is treated as a CSS Module/);
  } finally {
    rmTmp(root);
  }
});

for (const [checkout, pkg, link] of [
  ['repo', 'app'],
  ['repo', '..app'],
  ['repo ', 'app'],
  ['repo\r', 'app'],
  ['repo', 'packages/app', 'alias'],
])
  test(`CI capture plan never reads a changed file outside the root as the package file (${JSON.stringify(checkout)}/${link ?? pkg})`, () => {
    const repo = path.join(mkTmp(), checkout);
    fs.mkdirSync(repo);
    // `link` is a symlink to the package: the capture root as the CI job names it.
    const root = path.join(repo, link ?? pkg);
    const outside = path.posix.normalize(`${pkg}/../shared/Theme.tsx`);
    const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
    const write = (name, content) => {
      fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true });
      fs.writeFileSync(path.join(repo, name), content);
    };
    const commit = () => {
      git('add', '.');
      git('-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '-qm', 'test snapshot');
      return git('rev-parse', 'HEAD');
    };
    try {
      git('init', '-q');
      write(`${pkg}/Home.tsx`, '');
      write(`${pkg}/About.tsx`, '');
      write(`${pkg}/shared/Theme.tsx`, 'export const t = 1;\n');
      write(outside, 'export const s = 1;\n');
      // Through a symlinked root, `../shared/Theme.tsx` read from the link would name this file.
      if (outside !== 'shared/Theme.tsx') write('shared/Theme.tsx', 'export const plain = 1;\n');
      if (link) fs.symlinkSync(path.join(repo, pkg), root);
      write(
        `${pkg}/graph.json`,
        JSON.stringify({
          modules: [
            { source: 'Home.tsx', dependencies: [{ resolved: 'shared/Theme.tsx' }] },
            { source: 'About.tsx', dependencies: [{ resolved: '../shared/Theme.tsx' }] },
            { source: 'shared/Theme.tsx' },
            { source: '../shared/Theme.tsx' },
          ],
        }),
      );
      const baseSha = commit();
      write(
        outside,
        "import { createGlobalStyle } from 'styled-components';\nexport const G = createGlobalStyle`body { margin: 0 }`;\n",
      );
      const headSha = commit();
      const { verdict } = tryComputeAffectedVerdict({
        root,
        baseSha,
        headSha,
        configDir: root,
        affected: { graph: 'graph.json', surfaces: { Home: 'Home.tsx', About: 'About.tsx' } },
      });
      assert.equal(verdict, 'all');
    } finally {
      rmTmp(path.dirname(repo));
    }
  });

// ── resolveSelectiveRemapOptIn ───────────────────────────────────────────────

test('resolveSelectiveRemapOptIn: default is OFF (fail-closed full remap)', () => {
  assert.equal(resolveSelectiveRemapOptIn({}, undefined), false);
  assert.equal(resolveSelectiveRemapOptIn({}, {}), false);
  assert.equal(resolveSelectiveRemapOptIn({}, { selectiveRemap: false }), false);
});

test('resolveSelectiveRemapOptIn: STYLEPROOF_SELECTIVE_REMAP=1 opts in', () => {
  assert.equal(resolveSelectiveRemapOptIn({ STYLEPROOF_SELECTIVE_REMAP: '1' }, undefined), true);
  assert.equal(resolveSelectiveRemapOptIn({ STYLEPROOF_SELECTIVE_REMAP: 'true' }, undefined), true);
});

test('resolveSelectiveRemapOptIn: STYLEPROOF_SELECTIVE_REMAP=0 forces OFF even when config opts in', () => {
  assert.equal(resolveSelectiveRemapOptIn({ STYLEPROOF_SELECTIVE_REMAP: '0' }, { selectiveRemap: true }), false);
  assert.equal(resolveSelectiveRemapOptIn({ STYLEPROOF_SELECTIVE_REMAP: 'false' }, { selectiveRemap: true }), false);
});

test('resolveSelectiveRemapOptIn: config affected.selectiveRemap opts in when env unset', () => {
  assert.equal(resolveSelectiveRemapOptIn({}, { selectiveRemap: true }), true);
});

// ── decideSelectiveRemap ─────────────────────────────────────────────────────

test('decideSelectiveRemap: opt-in OFF → full remap (default path unchanged)', () => {
  const plan = decideSelectiveRemap({
    optIn: false,
    basePresent: true,
    allSurfaces: ALL,
    verdict: new Set(['dashboard']),
  });
  assert.equal(plan.mode, 'full');
  assert.equal(plan.optIn, false);
  assert.deepEqual(plan.recapture, [...ALL].sort());
  assert.deepEqual(plan.reuse, []);
  assert.match(plan.reason, /opt-in off/i);
  assert.equal(plan.coldReason, 'opt_in_selective_off');
});

test('decideSelectiveRemap: a base surface outside affected.surfaces forces a full remap', () => {
  const plan = decideSelectiveRemap({
    optIn: true,
    basePresent: true,
    allSurfaces: ALL,
    verdict: new Set(['dashboard']),
    baseSurfaceKeys: new Set([...ALL, 'dashboard-loading', 'settings']),
  });
  assert.equal(plan.mode, 'full');
  assert.match(plan.reason, /outside affected\.surfaces: settings$/);
});

test('formatSelectiveRemapPlan: a full remap forced by unlisted base surfaces counts them', () => {
  const plan = decideSelectiveRemap({
    optIn: true,
    basePresent: true,
    allSurfaces: ['dashboard'],
    verdict: new Set(['dashboard']),
    baseSurfaceKeys: new Set(['dashboard', 'settings']),
    baseAuthoringKeys: new Set(['dashboard', 'settings']),
  });
  assert.deepEqual(plan.recapture, ['dashboard', 'settings']);
  assert.match(formatSelectiveRemapPlan(plan), /^selective remap: OFF → re-capture all 2 surface\(s\)/);
});

test('decideSelectiveRemap: opt-in + scoped + base present → selective', () => {
  const plan = decideSelectiveRemap({
    optIn: true,
    basePresent: true,
    allSurfaces: ALL,
    verdict: new Set(['dashboard']),
    baseSurfaceKeys: new Set(ALL),
  });
  assert.equal(plan.mode, 'selective');
  assert.equal(plan.optIn, true);
  assert.deepEqual(plan.recapture, ['dashboard']);
  assert.deepEqual(plan.reuse, ['home', 'pricing']);
  assert.equal(plan.reason, '');
  assert.equal(plan.coldReason, undefined);
});

test('decideSelectiveRemap: opt-in + missing base → full remap (never silent under-capture)', () => {
  const plan = decideSelectiveRemap({
    optIn: true,
    basePresent: false,
    allSurfaces: ALL,
    verdict: new Set(['dashboard']),
  });
  assert.equal(plan.mode, 'full');
  assert.match(plan.reason, /base/i);
  assert.equal(plan.coldReason, undefined);
});

test('decideSelectiveRemap: opt-in + unbounded verdict → full remap with reason', () => {
  const plan = decideSelectiveRemap({
    optIn: true,
    basePresent: true,
    allSurfaces: ALL,
    verdict: 'all',
    verdictReason: 'src/tokens.css could not be proven local',
    baseSurfaceKeys: new Set(ALL),
  });
  assert.equal(plan.mode, 'full');
  assert.match(plan.reason, /tokens\.css|unbounded|all/i);
  assert.equal(plan.coldReason, 'selective_all');
});

test('decideSelectiveRemap: opt-in + null verdict (missing graph/surfaces) → full remap', () => {
  const plan = decideSelectiveRemap({
    optIn: true,
    basePresent: true,
    allSurfaces: ALL,
    verdict: null,
    verdictReason: 'affected.graph missing or unreadable',
  });
  assert.equal(plan.mode, 'full');
  assert.match(plan.reason, /graph|unreadable|unavailable|missing/i);
  assert.equal(plan.coldReason, undefined);
});

test('decideSelectiveRemap: opt-in + empty surfaces map → full remap', () => {
  const plan = decideSelectiveRemap({
    optIn: true,
    basePresent: true,
    allSurfaces: [],
    verdict: new Set(),
  });
  assert.equal(plan.mode, 'full');
  assert.match(plan.reason, /surface/i);
  assert.equal(plan.coldReason, undefined);
});

test('decideSelectiveRemap: opt-in + scoped but base missing a reuse map → full remap', () => {
  const plan = decideSelectiveRemap({
    optIn: true,
    basePresent: true,
    allSurfaces: ALL,
    verdict: new Set(['dashboard']),
    // base has dashboard (recapture) but not home — cannot reuse home safely
    baseSurfaceKeys: new Set(['dashboard', 'pricing']),
  });
  assert.equal(plan.mode, 'full');
  assert.match(plan.reason, /base|reuse|home/i);
  assert.equal(plan.coldReason, undefined);
});

test('decideSelectiveRemap: empty scoped verdict (nothing affected) reuses all from base', () => {
  const plan = decideSelectiveRemap({
    optIn: true,
    basePresent: true,
    allSurfaces: ALL,
    verdict: new Set(),
    baseSurfaceKeys: new Set(ALL),
  });
  assert.equal(plan.mode, 'selective');
  assert.deepEqual(plan.recapture, []);
  assert.deepEqual(plan.reuse, [...ALL].sort());
  assert.equal(plan.coldReason, undefined);
});

// ── formatSelectiveRemapPlan ─────────────────────────────────────────────────

test('formatSelectiveRemapPlan: OFF logs selective OFF, counts, and reason', () => {
  const lines = formatSelectiveRemapPlan({
    mode: 'full',
    optIn: false,
    recapture: ALL,
    reuse: [],
    reason: 'opt-in off',
    coldReason: 'opt_in_selective_off',
  });
  assert.match(lines, /selective remap: OFF/i);
  assert.match(lines, /re-capture all 3/);
  assert.match(lines, /opt-in off/i);
  assert.match(lines, /\bcold_reason=opt_in_selective_off\b/);
  assert.equal(extractColdReasonFromLog(lines), 'opt_in_selective_off');
});

test('formatSelectiveRemapPlan: ON logs recapture and reuse counts', () => {
  const lines = formatSelectiveRemapPlan({
    mode: 'selective',
    optIn: true,
    recapture: ['dashboard'],
    reuse: ['home', 'pricing'],
    reason: '',
  });
  assert.match(lines, /selective remap: ON/i);
  assert.match(lines, /re-capture 1/);
  assert.match(lines, /reuse 2/);
  assert.doesNotMatch(lines, /\bcold_reason=/);
});

test('formatSelectiveRemapPlan: fail-closed full with opt-in ON still says OFF and names reason', () => {
  const lines = formatSelectiveRemapPlan({
    mode: 'full',
    optIn: true,
    recapture: ALL,
    reuse: [],
    reason: 'unbounded affected verdict — src/tokens.css',
    coldReason: 'selective_all',
  });
  assert.match(lines, /selective remap: OFF/i);
  assert.match(lines, /tokens\.css|unbounded/i);
  assert.match(lines, /\bcold_reason=selective_all\b/);
  assert.equal(extractColdReasonFromLog(lines), 'selective_all');
});

// ── classifySelectiveColdReason / #775 observe-only emit ─────────────────────

test('classifySelectiveColdReason: opt-in off → opt_in_selective_off', () => {
  assert.equal(
    classifySelectiveColdReason({ mode: 'full', optIn: false, reason: 'opt-in off' }),
    'opt_in_selective_off',
  );
  assert.ok(isColdReason('opt_in_selective_off'));
});

test('classifySelectiveColdReason: unbounded / selective_all-class → selective_all', () => {
  assert.equal(
    classifySelectiveColdReason({
      mode: 'full',
      optIn: true,
      reason: 'unbounded affected verdict',
      coldReason: 'selective_all',
    }),
    'selective_all',
  );
  assert.ok(isColdReason('selective_all'));
});

test('classifySelectiveColdReason: selective ON → no cold_reason invent', () => {
  assert.equal(classifySelectiveColdReason({ mode: 'selective', optIn: true, reason: '' }), undefined);
});

test('classifySelectiveColdReason: other full reasons stay free-text-only (no false selective token)', () => {
  assert.equal(
    classifySelectiveColdReason({ mode: 'full', optIn: true, reason: 'base missing or unusable' }),
    undefined,
  );
  assert.equal(
    classifySelectiveColdReason({
      mode: 'full',
      optIn: true,
      reason: 'affected surfaces map empty or missing',
    }),
    undefined,
  );
});

test('formatSelectiveRemapPlan: decide(opt-in off) → greppable cold_reason=opt_in_selective_off', () => {
  const plan = decideSelectiveRemap({
    optIn: false,
    basePresent: true,
    allSurfaces: ALL,
    verdict: new Set(['dashboard']),
  });
  const lines = formatSelectiveRemapPlan(plan);
  assert.match(lines, /\bcold_reason=opt_in_selective_off\b/);
  assert.equal(extractColdReasonFromLog(lines), 'opt_in_selective_off');
});

test('formatSelectiveRemapPlan: decide(unbounded) → greppable cold_reason=selective_all', () => {
  const plan = decideSelectiveRemap({
    optIn: true,
    basePresent: true,
    allSurfaces: ALL,
    verdict: 'all',
    verdictReason: 'src/tokens.css could not be proven local',
    baseSurfaceKeys: new Set(ALL),
  });
  const lines = formatSelectiveRemapPlan(plan);
  assert.match(lines, /\bcold_reason=selective_all\b/);
  assert.equal(extractColdReasonFromLog(lines), 'selective_all');
});

test('formatSelectiveRemapPlan: decide(selective ON) → no false selective cold_reason', () => {
  const plan = decideSelectiveRemap({
    optIn: true,
    basePresent: true,
    allSurfaces: ALL,
    verdict: new Set(['dashboard']),
    baseSurfaceKeys: new Set(ALL),
  });
  const lines = formatSelectiveRemapPlan(plan);
  assert.doesNotMatch(lines, /\bcold_reason=/);
});

// ── surface key helpers ──────────────────────────────────────────────────────

test('surfaceKeyFromArtifactName: strips @width and extensions', () => {
  assert.equal(surfaceKeyFromArtifactName('home@1280.json.gz'), 'home');
  assert.equal(surfaceKeyFromArtifactName('dashboard-loading@768.png'), 'dashboard-loading');
  assert.equal(surfaceKeyFromArtifactName('pricing@1024.hover.png'), 'pricing');
  for (const stateName of STATE_LAYER_NAMES)
    assert.equal(surfaceKeyFromArtifactName(`home@1280.${stateName}.png`), 'home');
  assert.equal(surfaceKeyFromArtifactName('home@1280.unknown.png'), null);
  assert.equal(surfaceKeyFromArtifactName('home@1280.checked.extra.png'), null);
});

test('surfaceMatchesOnlySet: exact key and variant prefix match', () => {
  const only = new Set(['dashboard', 'home']);
  assert.equal(surfaceMatchesOnlySet('dashboard', only), true);
  assert.equal(surfaceMatchesOnlySet('dashboard-loading', only), true);
  assert.equal(surfaceMatchesOnlySet('home', only), true);
  assert.equal(surfaceMatchesOnlySet('pricing', only), false);
  assert.equal(surfaceMatchesOnlySet('hom', only), false);
});

// ── copyReuseSurfaceArtifacts ────────────────────────────────────────────────

test('copyReuseSurfaceArtifacts: copies reuse maps and skips recapture keys', () => {
  const root = mkTmp();
  try {
    const base = path.join(root, 'base');
    const head = path.join(root, 'head');
    fs.mkdirSync(base);
    fs.mkdirSync(head);
    fs.writeFileSync(path.join(base, 'home@1280.json.gz'), 'home-bytes');
    fs.writeFileSync(path.join(base, 'pricing@1280.json.gz'), 'pricing-bytes');
    fs.writeFileSync(path.join(base, 'dashboard@1280.json.gz'), 'dashboard-bytes');
    fs.writeFileSync(path.join(base, 'home@1280.png'), 'home-png');
    for (const stateName of STATE_LAYER_NAMES)
      fs.writeFileSync(path.join(base, `home@1280.${stateName}.png`), stateName);
    fs.writeFileSync(path.join(base, 'manifest.json'), 'not-a-map'); // reserved-ish name without @

    const result = copyReuseSurfaceArtifacts({
      fromDir: base,
      toDir: head,
      reuseKeys: ['home', 'pricing'],
    });
    assert.equal(result.copied, 3 + STATE_LAYER_NAMES.length);
    for (const stateName of STATE_LAYER_NAMES)
      assert.equal(fs.readFileSync(path.join(head, `home@1280.${stateName}.png`), 'utf8'), stateName);
    assert.equal(fs.readFileSync(path.join(head, 'home@1280.json.gz'), 'utf8'), 'home-bytes');
    assert.equal(fs.readFileSync(path.join(head, 'pricing@1280.json.gz'), 'utf8'), 'pricing-bytes');
    assert.equal(fs.existsSync(path.join(head, 'dashboard@1280.json.gz')), false);
    assert.equal(fs.existsSync(path.join(head, 'manifest.json')), false);
  } finally {
    rmTmp(root);
  }
});

test('selectiveCaptureEnv: full mode yields no capture env overrides', () => {
  assert.deepEqual(
    selectiveCaptureEnv({ mode: 'full', optIn: false, recapture: ALL, reuse: [], reason: 'opt-in off' }, '/tmp/base'),
    {},
  );
});

test('headCaptureEnv: a full plan drops a capture filter inherited from the caller', () => {
  const inherited = { PATH: '/bin', STYLEPROOF_ONLY_SURFACES: 'home', STYLEPROOF_REUSE_FROM: '/old/base' };
  const env = headCaptureEnv(
    inherited,
    { mode: 'full', optIn: true, recapture: ALL, reuse: [], reason: 'a CSS Module changed' },
    '/maps/base',
  );
  assert.deepEqual(env, { PATH: '/bin' });
  assert.equal(inherited.STYLEPROOF_ONLY_SURFACES, 'home', 'the caller env is not mutated');
});

test('withoutCaptureFilters: drops the filters in any letter case (Windows env is case-insensitive)', () => {
  assert.deepEqual(
    withoutCaptureFilters({ Path: 'C:\\bin', Styleproof_Only_Surfaces: 'home', styleproof_reuse_from: '/old/base' }),
    { Path: 'C:\\bin' },
  );
});

test('headCaptureEnv: a full plan drops mixed-case inherited filters', () => {
  const env = headCaptureEnv(
    { PATH: '/bin', Styleproof_Only_Surfaces: 'home', Styleproof_Reuse_From: '/old/base' },
    { mode: 'full', optIn: true, recapture: ALL, reuse: [], reason: 'a CSS Module changed' },
    '/maps/base',
  );
  assert.deepEqual(env, { PATH: '/bin' });
});

test('headCaptureEnv: a selective plan replaces an inherited capture filter', () => {
  const env = headCaptureEnv(
    { PATH: '/bin', STYLEPROOF_ONLY_SURFACES: 'home', STYLEPROOF_REUSE_FROM: '/old/base' },
    { mode: 'selective', optIn: true, recapture: ['dashboard'], reuse: ['home', 'pricing'], reason: '' },
    '/maps/base',
  );
  assert.deepEqual(env, { PATH: '/bin', STYLEPROOF_ONLY_SURFACES: 'dashboard', STYLEPROOF_REUSE_FROM: '/maps/base' });
});

test('selectiveCaptureEnv: selective mode sets ONLY_SURFACES and REUSE_FROM', () => {
  assert.deepEqual(
    selectiveCaptureEnv(
      { mode: 'selective', optIn: true, recapture: ['dashboard'], reuse: ['home', 'pricing'], reason: '' },
      '/maps/base',
    ),
    { STYLEPROOF_ONLY_SURFACES: 'dashboard', STYLEPROOF_REUSE_FROM: '/maps/base' },
  );
});

test('selectiveCaptureEnv: empty recapture still sets ONLY_SURFACES to empty string', () => {
  assert.deepEqual(
    selectiveCaptureEnv({ mode: 'selective', optIn: true, recapture: [], reuse: ALL, reason: '' }, '/maps/base'),
    { STYLEPROOF_ONLY_SURFACES: '', STYLEPROOF_REUSE_FROM: '/maps/base' },
  );
});

test('tryComputeAffectedVerdict: missing surfaces/graph fails closed with null verdict', () => {
  const root = mkTmp();
  try {
    const missingSurfaces = tryComputeAffectedVerdict({
      root,
      baseSha: 'a',
      headSha: 'b',
      affected: { graph: 'dc.json' },
      configDir: root,
    });
    assert.equal(missingSurfaces.verdict, null);
    assert.match(missingSurfaces.reason, /surfaces/i);

    const missingGraph = tryComputeAffectedVerdict({
      root,
      baseSha: 'a',
      headSha: 'b',
      affected: { surfaces: { home: 'src/Home.tsx' } },
      configDir: root,
    });
    assert.equal(missingGraph.verdict, null);
    assert.match(missingGraph.reason, /graph/i);
  } finally {
    rmTmp(root);
  }
});

test('decideSelectiveRemap: a hyphenated surface is not mistaken for a variant of a listed one', () => {
  const plan = decideSelectiveRemap({
    optIn: true,
    basePresent: true,
    allSurfaces: ['about', 'pricing'],
    verdict: new Set(['pricing']),
    baseSurfaceKeys: new Set(['about', 'about-team', 'pricing']),
    baseAuthoringKeys: new Set(['about', 'about-team', 'pricing']),
  });
  assert.equal(plan.mode, 'full');
  assert.match(plan.reason, /outside affected\.surfaces: about-team$/);
});

test('decideSelectiveRemap: a variant recorded under its parent authoring key stays selective', () => {
  const plan = decideSelectiveRemap({
    optIn: true,
    basePresent: true,
    allSurfaces: ALL,
    verdict: new Set(['dashboard']),
    baseSurfaceKeys: new Set([...ALL, 'dashboard-loading']),
    baseAuthoringKeys: new Set(ALL),
  });
  assert.equal(plan.mode, 'selective');
});

test('authoringSurfaceKeysInMapDir reads metadata.surfaceKey and falls back to the capture key', () => {
  const dir = mkTmp();
  try {
    writeCapture(dir, 'dashboard-loading@1280', { ...makeMap({}), metadata: { surfaceKey: 'dashboard' } }, null);
    writeCapture(dir, 'about-team@1280', { ...makeMap({}), metadata: { surfaceKey: 'about-team' } }, null);
    writeCapture(dir, 'legacy@1280', makeMap({}), null);
    assert.deepEqual([...authoringSurfaceKeysInMapDir(dir)].sort(), ['about-team', 'dashboard', 'legacy']);
  } finally {
    rmTmp(dir);
  }
});

test('scopedBaseAuthoringKeys parses base maps only for a scoped verdict', () => {
  const dir = mkTmp();
  try {
    writeCapture(dir, 'dashboard-loading@1280', { ...makeMap({}), metadata: { surfaceKey: 'dashboard' } }, null);
    fs.writeFileSync(path.join(dir, 'broken@1280.json'), '{ not a map');
    // A full remap never reads authoring keys, so it must not parse (or trip on) a base map.
    assert.equal(scopedBaseAuthoringKeys('all', dir), null);
    assert.equal(scopedBaseAuthoringKeys(null, dir), null);
    assert.throws(() => scopedBaseAuthoringKeys(new Set(['dashboard']), dir), /broken@1280\.json is corrupt/);
    fs.rmSync(path.join(dir, 'broken@1280.json'));
    assert.deepEqual([...scopedBaseAuthoringKeys(new Set(['dashboard']), dir)], ['dashboard']);
  } finally {
    rmTmp(dir);
  }
});

/**
 * A Git repository with Home, Dashboard and Pricing pages and a graph in `graph.json`. Dashboard
 * imports `Viewer.tsx` and Pricing imports `Price.tsx`. `verdict` runs `tryComputeAffectedVerdict`
 * between two commits and gives a scoped verdict as its sorted keys.
 */
function withCiRepo(prefix, body) {
  const tmp = mkTmp(prefix);
  const repo = path.join(tmp, 'repo');
  fs.mkdirSync(repo);
  const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
  const write = (name, content) => {
    fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true });
    fs.writeFileSync(path.join(repo, name), content);
  };
  const commit = () => {
    git('add', '-A');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '-qm', 'test snapshot');
    return git('rev-parse', 'HEAD');
  };
  const graph = (modules) => write('graph.json', JSON.stringify({ modules }));
  try {
    git('init', '-q');
    for (const page of ['Home', 'Dashboard', 'Pricing']) write(`src/${page}.tsx`, '');
    write('src/Viewer.tsx', 'export const v = 1;\n');
    write('src/Price.tsx', 'export const p = 1;\n');
    graph([
      { source: 'src/Home.tsx' },
      { source: 'src/Dashboard.tsx', dependencies: [{ resolved: 'src/Viewer.tsx' }] },
      { source: 'src/Pricing.tsx', dependencies: [{ resolved: 'src/Price.tsx' }] },
      { source: 'src/Viewer.tsx' },
      { source: 'src/Price.tsx' },
    ]);
    const surfaces = { home: 'src/Home.tsx', dashboard: 'src/Dashboard.tsx', pricing: 'src/Pricing.tsx' };
    body({
      tmp,
      repo,
      git,
      write,
      graph,
      commit,
      surfaces,
      verdict({ baseSha, headSha, affected, configFile, root = repo }) {
        const attempt = tryComputeAffectedVerdict({ root, baseSha, headSha, configDir: repo, configFile, affected });
        const scoped = attempt.verdict instanceof Set ? [...attempt.verdict].sort() : attempt.verdict;
        return { verdict: scoped, reason: attempt.reason };
      },
    });
  } finally {
    rmTmp(tmp);
  }
}

test('tryComputeAffectedVerdict: a capture root outside the worktree Git reports re-captures all (#1485)', () => {
  withCiRepo('styleproof-ci-root-outside-', ({ repo, write, commit, surfaces, verdict }) => {
    const baseSha = commit();
    write('src/Price.tsx', 'export const p = 2;\n');
    const headSha = commit();
    const saved = { dir: process.env.GIT_DIR, tree: process.env.GIT_WORK_TREE };
    fs.mkdirSync(path.join(repo, 'test'));
    process.env.GIT_DIR = path.join(repo, '.git');
    process.env.GIT_WORK_TREE = path.join(repo, 'test');
    try {
      const res = verdict({
        baseSha,
        headSha,
        root: path.join(repo, 'src'),
        affected: { graph: 'graph.json', surfaces },
      });
      assert.deepEqual(res, {
        verdict: 'all',
        reason: 'the capture root is outside the Git worktree, so changed paths cannot be placed in it',
      });
    } finally {
      for (const [key, value] of [
        ['GIT_DIR', saved.dir],
        ['GIT_WORK_TREE', saved.tree],
      ])
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
  });
});

test(
  'tryComputeAffectedVerdict: a file a page imports through a symlink re-captures all (#1491)',
  { skip: process.platform === 'win32' },
  () => {
    withCiRepo('styleproof-ci-alias-', ({ repo, graph, write, commit, surfaces, verdict }) => {
      // Dashboard reads Price.tsx through `Viewer.tsx`; Pricing reads it by its own name.
      fs.rmSync(path.join(repo, 'src/Viewer.tsx'));
      fs.symlinkSync('Price.tsx', path.join(repo, 'src/Viewer.tsx'));
      graph([
        { source: 'src/Home.tsx' },
        { source: 'src/Dashboard.tsx', dependencies: [{ resolved: 'src/Viewer.tsx' }] },
        { source: 'src/Pricing.tsx', dependencies: [{ resolved: 'src/Price.tsx' }] },
        { source: 'src/Price.tsx' },
      ]);
      const baseSha = commit();
      write('src/Price.tsx', 'export const p = 2;\n');
      const headSha = commit();
      assert.deepEqual(verdict({ baseSha, headSha, affected: { graph: 'graph.json', surfaces } }), {
        verdict: 'all',
        reason: 'src/Viewer.tsx is read through a symlink, so a change may reach it under another name',
      });
    });
  },
);

test(
  'tryComputeAffectedVerdict: a node_modules link to tracked source counts even under a node_modules checkout (#1491)',
  { skip: process.platform === 'win32' },
  () => {
    const tmp = mkTmp('styleproof-ci-nm-checkout-');
    try {
      // The checkout itself sits under a folder named node_modules.
      const repo = path.join(tmp, 'node_modules', 'app');
      fs.mkdirSync(repo, { recursive: true });
      const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
      const commit = () => {
        git('add', '-A');
        git('-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '-qm', 'test snapshot');
        return git('rev-parse', 'HEAD');
      };
      git('init', '-q');
      fs.mkdirSync(path.join(repo, 'packages/theme'), { recursive: true });
      fs.mkdirSync(path.join(repo, 'src'));
      fs.mkdirSync(path.join(repo, 'node_modules'));
      fs.writeFileSync(path.join(repo, 'packages/theme/theme.ts'), 'export const t = 1;\n');
      fs.writeFileSync(path.join(repo, 'src/Home.tsx'), '');
      fs.writeFileSync(path.join(repo, 'src/Pricing.tsx'), '');
      fs.symlinkSync('../packages/theme', path.join(repo, 'node_modules/theme'));
      fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules\n');
      fs.writeFileSync(
        path.join(repo, 'graph.json'),
        JSON.stringify({
          modules: [
            { source: 'src/Home.tsx', dependencies: [{ resolved: 'node_modules/theme/theme.ts' }] },
            { source: 'src/Pricing.tsx', dependencies: [{ resolved: 'packages/theme/theme.ts' }] },
            { source: 'packages/theme/theme.ts' },
          ],
        }),
      );
      const baseSha = commit();
      fs.writeFileSync(path.join(repo, 'packages/theme/theme.ts'), 'export const t = 2;\n');
      const headSha = commit();
      const res = tryComputeAffectedVerdict({
        root: repo,
        baseSha,
        headSha,
        configDir: repo,
        affected: { graph: 'graph.json', surfaces: { home: 'src/Home.tsx', pricing: 'src/Pricing.tsx' } },
      });
      assert.equal(res.verdict, 'all');
      assert.equal(
        res.reason,
        'node_modules/theme/theme.ts is read through a symlink, so a change may reach it under another name',
      );
    } finally {
      rmTmp(tmp);
    }
  },
);

test(
  'tryComputeAffectedVerdict: a graph name that climbs through a link is checked as spelled (#1491)',
  { skip: process.platform === 'win32' },
  () => {
    withCiRepo('styleproof-ci-climb-', ({ repo, graph, write, commit, surfaces, verdict }) => {
      // `src/link/../Price.tsx` opens `src/deep/Price.tsx`, not `src/Price.tsx`.
      write('src/deep/Price.tsx', 'export const d = 1;\n');
      fs.symlinkSync('deep/inner', path.join(repo, 'src/link'));
      fs.mkdirSync(path.join(repo, 'src/deep/inner'));
      write('src/deep/inner/.keep', '');
      graph([
        { source: 'src/Home.tsx' },
        { source: 'src/Dashboard.tsx', dependencies: [{ resolved: 'src/link/../Price.tsx' }] },
        { source: 'src/Pricing.tsx', dependencies: [{ resolved: 'src/Price.tsx' }] },
        { source: 'src/Price.tsx' },
      ]);
      const baseSha = commit();
      write('src/deep/Price.tsx', 'export const d = 2;\n');
      const headSha = commit();
      assert.deepEqual(verdict({ baseSha, headSha, affected: { graph: 'graph.json', surfaces } }), {
        verdict: 'all',
        reason: 'src/link/../Price.tsx is read through a symlink, so a change may reach it under another name',
      });
    });
  },
);

const CODE_REASON = (keys) =>
  `styleproof.config.mjs runs code, so selective remap cannot trust its ${keys}; move the affected block from styleproof.config.mjs to styleproof.affected.json`;

for (const [what, surfacesValue] of [
  ['an inline surfaces map', null],
  ['a surfaces path', 'surfaces.json'],
])
  test(`tryComputeAffectedVerdict: ${what} from a config that runs code re-captures all and names the fix (#1492)`, () => {
    withCiRepo('styleproof-ci-config-code-', ({ write, commit, surfaces, verdict }) => {
      // A config that runs code can choose the map, even between two tracked, unchanged files.
      const declared = surfacesValue ?? surfaces;
      write('surfaces.json', JSON.stringify(surfaces));
      write('styleproof.config.mjs', `export default { affected: { surfaces: ${JSON.stringify(declared)} } };\n`);
      const baseSha = commit();
      write('src/Price.tsx', 'export const p = 2;\n');
      const headSha = commit();
      const affected = { graph: 'graph.json', surfaces: declared };
      assert.deepEqual(verdict({ baseSha, headSha, configFile: 'styleproof.config.mjs', affected }), {
        verdict: 'all',
        reason: CODE_REASON('affected.surfaces and affected.graph'),
      });
    });
  });

test('tryComputeAffectedVerdict: styleproof.affected.json beside a config that runs code stays scoped', () => {
  withCiRepo('styleproof-ci-settings-file-', ({ write, commit, surfaces, verdict }) => {
    write('surfaces.json', JSON.stringify(surfaces));
    write('styleproof.affected.json', JSON.stringify({ surfaces: 'surfaces.json', graph: 'graph.json' }));
    // The config's own block is overridden key by key, so nothing the verdict reads comes from code.
    const codeBlock = { surfaces: { home: 'src/Pricing.tsx' }, graph: 'elsewhere.json', selectiveRemap: true };
    write('styleproof.config.mjs', `export default { affected: ${JSON.stringify(codeBlock)} };\n`);
    const baseSha = commit();
    write('src/Price.tsx', 'export const p = 2;\n');
    const headSha = commit();
    assert.deepEqual(verdict({ baseSha, headSha, configFile: 'styleproof.config.mjs', affected: codeBlock }), {
      verdict: ['pricing'],
      reason: '',
    });
  });
});

test('tryComputeAffectedVerdict: a graph path from a config that runs code re-captures all, even with the map in styleproof.affected.json', () => {
  withCiRepo('styleproof-ci-settings-graph-code-', ({ write, commit, surfaces, verdict }) => {
    write('styleproof.affected.json', JSON.stringify({ surfaces }));
    write('styleproof.config.mjs', "export default { affected: { graph: 'graph.json' } };\n");
    const baseSha = commit();
    write('src/Price.tsx', 'export const p = 2;\n');
    const headSha = commit();
    const affected = { graph: 'graph.json' };
    assert.deepEqual(verdict({ baseSha, headSha, configFile: 'styleproof.config.mjs', affected }), {
      verdict: 'all',
      reason: CODE_REASON('affected.graph'),
    });
  });
});

for (const [name, change, reason] of [
  [
    'changed in the pull request',
    ({ write }) =>
      write('styleproof.affected.json', JSON.stringify({ graph: 'graph.json', surfaces: { home: 'src/Home.tsx' } })),
    'styleproof.affected.json changed, so a capture key may name a different page',
  ],
  [
    'not tracked',
    ({ git, write }) => {
      write('.gitignore', 'styleproof.affected.json\n');
      git('rm', '-q', '--cached', 'styleproof.affected.json');
    },
    'styleproof.affected.json is not tracked, so its base version cannot be compared',
  ],
])
  test(`tryComputeAffectedVerdict: styleproof.affected.json ${name} re-captures all`, () => {
    withCiRepo('styleproof-ci-settings-distrust-', (ctx) => {
      const { write, commit, surfaces, verdict } = ctx;
      write('styleproof.affected.json', JSON.stringify({ graph: 'graph.json', surfaces }));
      write('styleproof.config.mjs', 'export default {};\n');
      const baseSha = commit();
      write('src/Price.tsx', 'export const p = 2;\n');
      change(ctx);
      const headSha = commit();
      assert.deepEqual(verdict({ baseSha, headSha, configFile: 'styleproof.config.mjs', affected: undefined }), {
        verdict: 'all',
        reason,
      });
    });
  });

test(
  'tryComputeAffectedVerdict: styleproof.affected.json that is a symlink re-captures all',
  { skip: process.platform === 'win32' },
  () => {
    withCiRepo('styleproof-ci-settings-link-', ({ repo, write, commit, surfaces, verdict }) => {
      write('settings/affected.json', JSON.stringify({ graph: 'graph.json', surfaces }));
      fs.symlinkSync('settings/affected.json', path.join(repo, 'styleproof.affected.json'));
      const baseSha = commit();
      write('src/Price.tsx', 'export const p = 2;\n');
      const headSha = commit();
      assert.deepEqual(verdict({ baseSha, headSha, configFile: undefined, affected: undefined }), {
        verdict: 'all',
        reason: 'styleproof.affected.json is a symlink, so the surfaces map may be another file',
      });
    });
  },
);

for (const [name, change, reason] of [
  [
    'changed in the pull request',
    ({ write }) => write('surfaces.json', JSON.stringify({ home: 'src/Pricing.tsx' })),
    'surfaces.json changed, so a capture key may name a different page',
  ],
  [
    'not tracked',
    ({ git, write }) => {
      write('.gitignore', 'surfaces.json\n');
      git('rm', '-q', '--cached', 'surfaces.json');
    },
    'surfaces.json is not tracked, so its base version cannot be compared',
  ],
  [
    'a symlink',
    ({ repo, write }) => {
      write('real-surfaces.json', fs.readFileSync(path.join(repo, 'surfaces.json'), 'utf8'));
      fs.rmSync(path.join(repo, 'surfaces.json'));
      fs.symlinkSync('real-surfaces.json', path.join(repo, 'surfaces.json'));
    },
    'surfaces.json is a symlink that changed, so it may redirect what a page reads',
  ],
  [
    'unchanged while the config file changed',
    ({ write }) =>
      write('styleproof.config.json', JSON.stringify({ affected: { surfaces: 'surfaces.json', base: 'main' } })),
    'styleproof.config.json changed, so the settings this run uses may differ',
  ],
])
  test(
    `tryComputeAffectedVerdict: a surfaces map file ${name} re-captures all`,
    { skip: process.platform === 'win32' },
    () => {
      withCiRepo('styleproof-ci-surfaces-distrust-', (ctx) => {
        const { write, commit, surfaces, verdict } = ctx;
        write('surfaces.json', JSON.stringify(surfaces));
        write('styleproof.config.json', JSON.stringify({ affected: { surfaces: 'surfaces.json' } }));
        const baseSha = commit();
        write('src/Price.tsx', 'export const p = 2;\n');
        change(ctx);
        const headSha = commit();
        const affected = { graph: 'graph.json', surfaces: 'surfaces.json' };
        assert.deepEqual(verdict({ baseSha, headSha, configFile: 'styleproof.config.json', affected }), {
          verdict: 'all',
          reason,
        });
      });
    },
  );

test(
  'tryComputeAffectedVerdict: a surfaces map file that is a symlink re-captures all even when unchanged',
  { skip: process.platform === 'win32' },
  () => {
    withCiRepo('styleproof-ci-surfaces-link-', ({ repo, write, commit, surfaces, verdict }) => {
      write('real-surfaces.json', JSON.stringify(surfaces));
      fs.symlinkSync('real-surfaces.json', path.join(repo, 'surfaces.json'));
      const baseSha = commit();
      write('src/Price.tsx', 'export const p = 2;\n');
      const headSha = commit();
      const affected = { graph: 'graph.json', surfaces: 'surfaces.json' };
      assert.deepEqual(verdict({ baseSha, headSha, configFile: 'styleproof.config.json', affected }), {
        verdict: 'all',
        reason: 'surfaces.json is a symlink, so the surfaces map may be another file',
      });
    });
  },
);

test('tryComputeAffectedVerdict: an inline map in an unchanged styleproof.config.json stays scoped', () => {
  withCiRepo('styleproof-ci-config-json-', ({ write, commit, surfaces, verdict }) => {
    write('styleproof.config.json', JSON.stringify({ affected: { surfaces } }));
    const baseSha = commit();
    write('src/Price.tsx', 'export const p = 2;\n');
    const headSha = commit();
    const affected = { graph: 'graph.json', surfaces };
    assert.deepEqual(verdict({ baseSha, headSha, configFile: 'styleproof.config.json', affected }), {
      verdict: ['pricing'],
      reason: '',
    });
  });
});

test(
  'tryComputeAffectedVerdict: affected.graph through link/.. opens the file the operating system opens (#1494)',
  { skip: process.platform === 'win32' },
  () => {
    withCiRepo('styleproof-ci-graph-climb-', ({ repo, write, commit, surfaces, verdict }) => {
      // `link/../graph.json` opens `packages/graph.json`; read lexically it would be the top `graph.json`.
      fs.renameSync(path.join(repo, 'graph.json'), path.join(repo, 'packages-graph.json'));
      fs.mkdirSync(path.join(repo, 'packages/sub'), { recursive: true });
      fs.renameSync(path.join(repo, 'packages-graph.json'), path.join(repo, 'packages/graph.json'));
      write('graph.json', JSON.stringify({ note: 'not a graph' }));
      fs.symlinkSync('packages/sub', path.join(repo, 'link'));
      const baseSha = commit();
      write('src/Price.tsx', 'export const p = 2;\n');
      const headSha = commit();
      const res = verdict({ baseSha, headSha, affected: { graph: 'link/../graph.json', surfaces } });
      assert.deepEqual(res, { verdict: ['pricing'], reason: '' });
    });
  },
);

for (const spelled of ['alias/Price.tsx', 'src/Price.tsx'])
  test(
    `tryComputeAffectedVerdict: an absolute graph name re-captures all (${spelled})`,
    { skip: process.platform === 'win32' },
    () => {
      withCiRepo('styleproof-ci-absolute-', ({ repo, graph, write, commit, surfaces, verdict }) => {
        // Dashboard names Price.tsx by an absolute path; Git lists it, and Pricing imports it, as src/Price.tsx.
        fs.symlinkSync('src', path.join(repo, 'alias'));
        const absolute = `${fs.realpathSync.native(repo)}/${spelled}`;
        graph([
          { source: 'src/Home.tsx' },
          { source: 'src/Dashboard.tsx', dependencies: [{ resolved: absolute }] },
          { source: 'src/Pricing.tsx', dependencies: [{ resolved: 'src/Price.tsx' }] },
          { source: 'src/Price.tsx' },
        ]);
        const baseSha = commit();
        write('src/Price.tsx', 'export const p = 2;\n');
        const headSha = commit();
        assert.deepEqual(verdict({ baseSha, headSha, affected: { graph: 'graph.json', surfaces } }), {
          verdict: 'all',
          reason: `${absolute} is an absolute path in the graph, so a change may reach it under another name`,
        });
      });
    },
  );

test(
  'tryComputeAffectedVerdict: a graph path through an installed package link re-captures all too',
  { skip: process.platform === 'win32' },
  () => {
    withCiRepo('styleproof-ci-installed-', ({ repo, graph, write, commit, surfaces, verdict }) => {
      // A package manager's link, from node_modules into its own store. No symlink is exempt.
      write('node_modules/.store/theme/index.ts', 'export const t = 1;\n');
      fs.symlinkSync('.store/theme', path.join(repo, 'node_modules/theme'));
      write('.gitignore', 'node_modules\n');
      graph([
        { source: 'src/Home.tsx', dependencies: [{ resolved: 'node_modules/theme/index.ts' }] },
        { source: 'src/Dashboard.tsx' },
        { source: 'src/Pricing.tsx', dependencies: [{ resolved: 'src/Price.tsx' }] },
        { source: 'src/Price.tsx' },
      ]);
      const baseSha = commit();
      write('src/Price.tsx', 'export const p = 2;\n');
      const headSha = commit();
      assert.deepEqual(verdict({ baseSha, headSha, affected: { graph: 'graph.json', surfaces } }), {
        verdict: 'all',
        reason: 'node_modules/theme/index.ts is read through a symlink, so a change may reach it under another name',
      });
    });
  },
);

test(
  'tryComputeAffectedVerdict: an empty styleproof.affected.json does not vouch for a map it does not hold',
  { skip: process.platform === 'win32' },
  () => {
    withCiRepo('styleproof-ci-settings-empty-', ({ repo, write, commit, surfaces, verdict }) => {
      // The map comes from styleproof.config.json, a link to settings outside the checkout.
      write('styleproof.affected.json', '{}');
      const outside = path.join(path.dirname(repo), 'shared-config.json');
      fs.writeFileSync(outside, JSON.stringify({ affected: { surfaces } }));
      fs.symlinkSync(outside, path.join(repo, 'styleproof.config.json'));
      const baseSha = commit();
      write('src/Price.tsx', 'export const p = 2;\n');
      const headSha = commit();
      const affected = { graph: 'graph.json', surfaces };
      assert.deepEqual(verdict({ baseSha, headSha, configFile: 'styleproof.config.json', affected }), {
        verdict: 'all',
        reason: 'styleproof.config.json is a symlink, so the surfaces map may be another file',
      });
    });
  },
);

test(
  'tryComputeAffectedVerdict: a styleproof.affected.json that is not a regular file is never opened',
  { skip: process.platform === 'win32' },
  () => {
    withCiRepo('styleproof-ci-settings-fifo-', ({ repo, commit, surfaces, verdict }) => {
      const baseSha = commit();
      execFileSync('mkfifo', [path.join(repo, 'styleproof.affected.json')]);
      const res = verdict({ baseSha, headSha: baseSha, affected: { graph: 'graph.json', surfaces } });
      assert.equal(res.verdict, null);
      assert.equal(res.reason, 'styleproof.affected.json is unusable: styleproof.affected.json is not a regular file');
    });
  },
);

test(
  'tryComputeAffectedVerdict: a graph name through a symlink whose target was deleted re-captures all',
  { skip: process.platform === 'win32' },
  () => {
    withCiRepo('styleproof-ci-dangling-', ({ repo, graph, write, commit, surfaces, verdict, git }) => {
      // Dashboard loads `src/optional.tsx`, a link to Price.tsx; Pricing loads Price.tsx by name.
      fs.symlinkSync('Price.tsx', path.join(repo, 'src/optional.tsx'));
      graph([
        { source: 'src/Home.tsx' },
        { source: 'src/Dashboard.tsx', dependencies: [{ resolved: 'src/optional.tsx' }] },
        { source: 'src/Pricing.tsx', dependencies: [{ resolved: 'src/Price.tsx' }] },
        { source: 'src/Price.tsx' },
      ]);
      const baseSha = commit();
      git('rm', '-q', 'src/Price.tsx');
      write('src/Pricing.tsx', '// Price.tsx is gone\n');
      const headSha = commit();
      assert.deepEqual(verdict({ baseSha, headSha, affected: { graph: 'graph.json', surfaces } }), {
        verdict: 'all',
        reason: 'src/optional.tsx is read through a symlink, so a change may reach it under another name',
      });
    });
  },
);

test('tryComputeAffectedVerdict: affected.graph through a missing folder is unreadable, not the graph beside it', () => {
  withCiRepo('styleproof-ci-graph-missing-dir-', ({ commit, write, surfaces, verdict }) => {
    const baseSha = commit();
    write('src/Price.tsx', 'export const p = 2;\n');
    const headSha = commit();
    const res = verdict({ baseSha, headSha, affected: { graph: 'missing/../graph.json', surfaces } });
    assert.equal(res.verdict, null);
    assert.match(res.reason, /^affected\.graph unreadable \(missing\/\.\.\/graph\.json\)/);
  });
});

test('tryComputeAffectedVerdict: a graph name that climbs out of the root and back in re-captures all (#1497)', () => {
  withCiRepo('styleproof-ci-climb-back-', ({ graph, write, commit, surfaces, verdict }) => {
    // The checkout folder is `repo`: `../repo/src/Price.tsx` is the same file as `src/Price.tsx`.
    graph([
      { source: 'src/Home.tsx' },
      { source: 'src/Dashboard.tsx', dependencies: [{ resolved: '../repo/src/Price.tsx' }] },
      { source: 'src/Pricing.tsx', dependencies: [{ resolved: 'src/Price.tsx' }] },
      { source: 'src/Price.tsx' },
    ]);
    const baseSha = commit();
    write('src/Price.tsx', 'export const p = 2;\n');
    const headSha = commit();
    assert.deepEqual(verdict({ baseSha, headSha, affected: { graph: 'graph.json', surfaces } }), {
      verdict: 'all',
      reason:
        "../repo/src/Price.tsx is not one plain path from the capture root (it has a '..', '.' or empty segment), so a change may reach it under another name",
    });
  });
});

test('tryComputeAffectedVerdict: a graph name with a backslash re-captures all, since Windows reads it as a separator', () => {
  withCiRepo('styleproof-ci-backslash-', ({ graph, write, commit, surfaces, verdict }) => {
    graph([
      { source: 'src/Home.tsx' },
      { source: 'src/Dashboard.tsx', dependencies: [{ resolved: 'src\\Price.tsx' }] },
      { source: 'src/Pricing.tsx', dependencies: [{ resolved: 'src/Price.tsx' }] },
      { source: 'src/Price.tsx' },
    ]);
    const baseSha = commit();
    write('src/Price.tsx', 'export const p = 2;\n');
    const headSha = commit();
    assert.deepEqual(verdict({ baseSha, headSha, affected: { graph: 'graph.json', surfaces } }), {
      verdict: 'all',
      reason:
        'src\\Price.tsx has a backslash, which Windows reads as a separator, so a change may reach it under another name',
    });
  });
});

test('tryComputeAffectedVerdict: a Windows drive-relative graph name re-captures all (#1505)', () => {
  withCiRepo('styleproof-ci-drive-', ({ graph, write, commit, surfaces, verdict }) => {
    // On Windows, `C:src/Price.tsx` under a root on drive C: is the same file as `src/Price.tsx`.
    graph([
      { source: 'src/Home.tsx' },
      { source: 'src/Dashboard.tsx', dependencies: [{ resolved: 'C:src/Price.tsx' }] },
      { source: 'src/Pricing.tsx', dependencies: [{ resolved: 'src/Price.tsx' }] },
      { source: 'src/Price.tsx' },
    ]);
    const baseSha = commit();
    write('src/Price.tsx', 'export const p = 2;\n');
    const headSha = commit();
    assert.deepEqual(verdict({ baseSha, headSha, affected: { graph: 'graph.json', surfaces } }), {
      verdict: 'all',
      reason:
        "C:src/Price.tsx has a ':', which can make it a Windows drive name, so a change may reach it under another name",
    });
  });
});

const UNRESOLVED_REASON = (from, specifier) =>
  `${from} imports ${specifier}, which the graph could not resolve, so a page may reach a changed file through it unseen; every surface is re-captured while it stays unresolved. If it is a path alias, give dependency-cruiser your tsConfig or webpackConfig; a bundler virtual module or a URL never resolves`;

test('tryComputeAffectedVerdict: a page reaching a changed file only through an unresolved alias re-captures all (#1508)', () => {
  withCiRepo('styleproof-ci-unresolved-alias-', ({ graph, write, commit, surfaces, verdict }) => {
    // Dashboard imports Price.tsx as `@/Price` (an alias dependency-cruiser did not know); Pricing by path.
    graph([
      { source: 'src/Home.tsx' },
      { source: 'src/Dashboard.tsx', dependencies: [{ resolved: '@/Price', couldNotResolve: true }] },
      { source: 'src/Pricing.tsx', dependencies: [{ resolved: 'src/Price.tsx' }] },
      { source: 'src/Price.tsx' },
      { source: '@/Price', couldNotResolve: true },
    ]);
    const baseSha = commit();
    write('src/Price.tsx', 'export const p = 2;\n');
    const headSha = commit();
    assert.deepEqual(verdict({ baseSha, headSha, affected: { graph: 'graph.json', surfaces } }), {
      verdict: 'all',
      reason: UNRESOLVED_REASON('src/Dashboard.tsx', '@/Price'),
    });
  });
});

// One reason for every unresolved import: `virtual:theme` can be a virtual module or a tsconfig alias.
for (const specifier of ['virtual:pwa-register', 'https://cdn.example/widget.js', 'app_ui:theme']) {
  test(`tryComputeAffectedVerdict: an unresolved ${specifier} gets the unresolved-import reason (#1508)`, () => {
    withCiRepo('styleproof-ci-unresolved-scheme-', ({ graph, write, commit, surfaces, verdict }) => {
      graph([
        { source: 'src/Home.tsx', dependencies: [{ resolved: specifier, couldNotResolve: true }] },
        { source: 'src/Dashboard.tsx' },
        { source: 'src/Pricing.tsx', dependencies: [{ resolved: 'src/Price.tsx' }] },
        { source: 'src/Price.tsx' },
        { source: specifier, couldNotResolve: true },
      ]);
      const baseSha = commit();
      write('src/Price.tsx', 'export const p = 2;\n');
      const headSha = commit();
      assert.deepEqual(verdict({ baseSha, headSha, affected: { graph: 'graph.json', surfaces } }), {
        verdict: 'all',
        reason: UNRESOLVED_REASON('src/Home.tsx', specifier),
      });
    });
  });
}

test('tryComputeAffectedVerdict: Node built-ins in the graph stay scoped (#1508)', () => {
  withCiRepo('styleproof-ci-core-module-', ({ graph, write, commit, surfaces, verdict }) => {
    graph([
      // Real graphs mark a built-in coreModule only; one that also says couldNotResolve is still a built-in.
      {
        source: 'src/Home.tsx',
        dependencies: [
          { resolved: 'fs', coreModule: true },
          { resolved: 'worker_threads', coreModule: true, couldNotResolve: true },
        ],
      },
      { source: 'src/Dashboard.tsx' },
      { source: 'src/Pricing.tsx', dependencies: [{ resolved: 'src/Price.tsx' }] },
      { source: 'src/Price.tsx' },
      { source: 'fs', coreModule: true },
    ]);
    const baseSha = commit();
    write('src/Price.tsx', 'export const p = 2;\n');
    const headSha = commit();
    assert.deepEqual(verdict({ baseSha, headSha, affected: { graph: 'graph.json', surfaces } }), {
      verdict: ['pricing'],
      reason: '',
    });
  });
});

test('tryComputeAffectedVerdict: a graph name spelled differently from the file on disk re-captures all (#1497)', (t) => {
  withCiRepo('styleproof-ci-case-', ({ repo, graph, write, commit, surfaces, verdict }) => {
    if (!fs.existsSync(path.join(repo, 'SRC/Price.tsx'))) {
      t.skip('the file system is case-sensitive, so SRC/Price.tsx is another file');
      return;
    }
    graph([
      { source: 'src/Home.tsx' },
      { source: 'src/Dashboard.tsx', dependencies: [{ resolved: 'SRC/Price.tsx' }] },
      { source: 'src/Pricing.tsx', dependencies: [{ resolved: 'src/Price.tsx' }] },
      { source: 'src/Price.tsx' },
    ]);
    const baseSha = commit();
    write('src/Price.tsx', 'export const p = 2;\n');
    const headSha = commit();
    assert.deepEqual(verdict({ baseSha, headSha, affected: { graph: 'graph.json', surfaces } }), {
      verdict: 'all',
      reason: 'SRC/Price.tsx is spelled src/Price.tsx on disk, so a change may reach it under another name',
    });
  });
});

for (const [name, setup, reason, needsSymlink] of [
  [
    'a symlink to settings outside the checkout',
    ({ repo }) => {
      const outside = path.join(path.dirname(repo), 'shared-config.json');
      fs.writeFileSync(outside, JSON.stringify({ affected: { graph: 'graph.json' } }));
      fs.symlinkSync(outside, path.join(repo, 'styleproof.config.json'));
    },
    'styleproof.config.json is a symlink, so the selective-remap settings may be another file',
    true,
  ],
  [
    'not tracked',
    ({ write }) => {
      write('styleproof.config.json', JSON.stringify({ affected: { graph: 'graph.json' } }));
      write('.gitignore', 'styleproof.config.json\n');
    },
    'styleproof.config.json is not tracked, so its base version cannot be compared',
    false,
  ],
])
  test(
    `tryComputeAffectedVerdict: styleproof.config.json supplying the graph and ${name} re-captures all (#1498)`,
    // Only the symlink row needs a symlink; the untracked row runs on Windows too.
    { skip: needsSymlink && process.platform === 'win32' },
    () => {
      withCiRepo('styleproof-ci-config-json-plain-', (ctx) => {
        const { write, commit, surfaces, verdict } = ctx;
        // The map comes from styleproof.affected.json; only the graph comes from styleproof.config.json.
        write('styleproof.affected.json', JSON.stringify({ surfaces }));
        setup(ctx);
        const baseSha = commit();
        write('src/Price.tsx', 'export const p = 2;\n');
        const headSha = commit();
        const affected = { graph: 'graph.json' };
        assert.deepEqual(verdict({ baseSha, headSha, configFile: 'styleproof.config.json', affected }), {
          verdict: 'all',
          reason,
        });
      });
    },
  );

test('tryComputeAffectedVerdict: a tracked, unchanged styleproof.config.json supplying the graph stays scoped', () => {
  withCiRepo('styleproof-ci-config-json-graph-', ({ write, commit, surfaces, verdict }) => {
    write('styleproof.affected.json', JSON.stringify({ surfaces }));
    write('styleproof.config.json', JSON.stringify({ affected: { graph: 'graph.json' } }));
    const baseSha = commit();
    write('src/Price.tsx', 'export const p = 2;\n');
    const headSha = commit();
    const affected = { graph: 'graph.json' };
    assert.deepEqual(verdict({ baseSha, headSha, configFile: 'styleproof.config.json', affected }), {
      verdict: ['pricing'],
      reason: '',
    });
  });
});

test(
  'tryComputeAffectedVerdict: a symlinked styleproof.config.json that only turns selective remap on re-captures all',
  { skip: process.platform === 'win32' },
  () => {
    withCiRepo('styleproof-ci-config-json-switch-', ({ repo, write, commit, surfaces, verdict }) => {
      write('styleproof.affected.json', JSON.stringify({ graph: 'graph.json', surfaces }));
      const outside = path.join(path.dirname(repo), 'shared-config.json');
      fs.writeFileSync(outside, JSON.stringify({ affected: { selectiveRemap: true } }));
      fs.symlinkSync(outside, path.join(repo, 'styleproof.config.json'));
      const baseSha = commit();
      write('src/Price.tsx', 'export const p = 2;\n');
      const headSha = commit();
      const affected = { selectiveRemap: true };
      assert.deepEqual(verdict({ baseSha, headSha, configFile: 'styleproof.config.json', affected }), {
        verdict: 'all',
        reason: 'styleproof.config.json is a symlink, so the selective-remap settings may be another file',
      });
    });
  },
);

test('tryComputeAffectedVerdict: a styleproof.affected.json that only turns selective remap on must be tracked (#1499)', () => {
  withCiRepo('styleproof-ci-settings-switch-', ({ write, commit, surfaces, verdict }) => {
    write('styleproof.config.json', JSON.stringify({ affected: { graph: 'graph.json', surfaces } }));
    write('styleproof.affected.json', JSON.stringify({ selectiveRemap: true }));
    write('.gitignore', 'styleproof.affected.json\n');
    const baseSha = commit();
    write('src/Price.tsx', 'export const p = 2;\n');
    const headSha = commit();
    const affected = { graph: 'graph.json', surfaces };
    assert.deepEqual(verdict({ baseSha, headSha, configFile: 'styleproof.config.json', affected }), {
      verdict: 'all',
      reason: 'styleproof.affected.json is not tracked, so its base version cannot be compared',
    });
  });
});

/**
 * #1516: a Next app whose `pageExtensions` is `['page.tsx']` names its wrapper `pages/_app.page.tsx`.
 * Cart and Products are the surfaces; only the wrapper imports Nav. The graph is the head's, committed
 * with the base, so only the source edit changes between the commits.
 */
function withNextCiRepo(prefix, nextConfig, body) {
  withCiRepo(prefix, ({ write, git, graph, commit, verdict }) => {
    if (nextConfig !== undefined) write('next.config.mjs', nextConfig);
    write('pages/_app.page.tsx', "import { Nav } from '../components/Nav';\n");
    write('pages/cart.page.tsx', '');
    write('pages/products.page.tsx', '');
    write('components/Nav.tsx', 'export const Nav = 1;\n');
    const surfaces = { cart: 'pages/cart.page.tsx', products: 'pages/products.page.tsx' };
    const affected = { graph: 'graph.json', surfaces };
    body({ write, git, graph, commit, run: (baseSha, headSha) => verdict({ baseSha, headSha, affected }) });
  });
}

const PAGE_TSX = "export default { pageExtensions: ['page.tsx'] };\n";

test('tryComputeAffectedVerdict: an edit only a pageExtensions wrapper imports re-captures all (#1516)', () => {
  for (const [config, expected] of [
    [PAGE_TSX, 'all'],
    // Without pageExtensions, `_app.page.tsx` is an ordinary module that no page imports.
    [undefined, []],
  ]) {
    withNextCiRepo('styleproof-ci-page-extensions-', config, ({ write, graph, commit, run }) => {
      graph([
        { source: 'pages/_app.page.tsx', dependencies: [{ resolved: 'components/Nav.tsx' }] },
        { source: 'pages/cart.page.tsx' },
        { source: 'pages/products.page.tsx' },
        { source: 'components/Nav.tsx' },
      ]);
      const baseSha = commit();
      write('components/Nav.tsx', 'export const Nav = 2;\n');
      assert.deepEqual(run(baseSha, commit()).verdict, expected, String(config));
    });
  }
});

test('tryComputeAffectedVerdict: a pageExtensions wrapper renamed away re-captures all (#1516)', () => {
  withNextCiRepo('styleproof-ci-page-extensions-rename-', PAGE_TSX, ({ write, git, graph, commit, run }) => {
    graph([
      { source: 'pages/cart.page.tsx' },
      { source: 'pages/products.page.tsx', dependencies: [{ resolved: 'components/Frame.tsx' }] },
      { source: 'components/Frame.tsx', dependencies: [{ resolved: 'components/Nav.tsx' }] },
      { source: 'components/Nav.tsx' },
    ]);
    const baseSha = commit();
    git('mv', 'pages/_app.page.tsx', 'components/Frame.tsx');
    write('pages/products.page.tsx', "import '../components/Frame';\n");
    // Cart lost the wrapper without importing anything that changed.
    assert.deepEqual(run(baseSha, commit()).verdict, 'all');
  });
});

test('tryComputeAffectedVerdict: pageExtensions it cannot read without running the config re-captures all (#1516)', () => {
  const config = "const extensions = ['page.tsx'];\nexport default { pageExtensions: extensions };\n";
  withNextCiRepo('styleproof-ci-page-extensions-code-', config, ({ write, graph, commit, run }) => {
    graph([
      { source: 'pages/cart.page.tsx', dependencies: [{ resolved: 'components/Nav.tsx' }] },
      { source: 'pages/products.page.tsx' },
      { source: 'components/Nav.tsx' },
    ]);
    const baseSha = commit();
    write('components/Nav.tsx', 'export const Nav = 2;\n');
    assert.deepEqual(run(baseSha, commit()), {
      verdict: 'all',
      reason:
        'next.config.mjs sets pageExtensions in a form selective remap cannot read without running it, so selective remap cannot tell which files are Next wrappers such as _app and layout; write pageExtensions as a plain array of strings',
    });
  });
});

test('nextPageExtensions reads only a plain array of strings, as text (#1516)', () => {
  const dir = mkTmp('styleproof-next-config-');
  const read = (name, src) => {
    for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f), { recursive: true });
    if (src !== undefined) fs.writeFileSync(path.join(dir, name), src);
    return nextPageExtensions(dir);
  };
  try {
    assert.deepEqual(read('next.config.js'), { extensions: [] });
    assert.deepEqual(read('next.config.js', 'module.exports = { reactStrictMode: true };\n'), { extensions: [] });
    for (const [name, src, extensions] of [
      [
        'next.config.js',
        'module.exports = {\n  pageExtensions: ["page.tsx", \'page.ts\',],\n};\n',
        ['page.tsx', 'page.ts'],
      ],
      ['next.config.mjs', "export default { 'pageExtensions': ['mdx'] }\n", ['mdx']],
      ['next.config.cjs', "module.exports = { pageExtensions: [ 'page.jsx' ] }\n", ['page.jsx']],
      [
        'next.config.ts',
        "const config: NextConfig = { pageExtensions: ['page.tsx'] };\nexport default config;\n",
        ['page.tsx'],
      ],
      ['next.config.mts', "export default { pageExtensions: ['page.tsx'], };\n", ['page.tsx']],
    ]) {
      assert.deepEqual(read(name, src), { extensions }, name);
    }
    // Anything else could hold any list once the config runs.
    for (const src of [
      'const e = ["page.tsx"];\nexport default { pageExtensions: e };\n',
      'const pageExtensions = ["page.tsx"];\nexport default { pageExtensions };\n',
      "export default { pageExtensions: [...defaults, 'page.tsx'] };\n",
      "export default { pageExtensions: ['page.tsx'].concat(more) };\n",
      'export default { pageExtensions: [`page.${ext}`] };\n',
      "export default { pageExtensions: dev ? ['page.tsx'] : ['tsx'] };\n",
      "export default { pageExtensions: ['page.tsx' /* default */] };\n",
      '// pageExtensions are set by withPages\nexport default withPages({});\n',
    ]) {
      const res = read('next.config.mjs', src);
      assert.match(
        res.reason ?? '',
        /^next\.config\.mjs sets pageExtensions in a form selective remap cannot read/,
        src,
      );
    }
    fs.mkdirSync(path.join(dir, 'next.config.js'));
    assert.match(nextPageExtensions(dir).reason ?? '', /^next\.config\.js is not a regular file, so selective remap/);
  } finally {
    rmTmp(dir);
  }
});
