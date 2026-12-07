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
