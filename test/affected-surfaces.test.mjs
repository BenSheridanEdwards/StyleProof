import { test } from 'node:test';
import assert from 'node:assert/strict';
import { affectedSurfaces, classifyStyleChange, explainAffectedSurfaces } from '../dist/affected-surfaces.js';

// ---------------------------------------------------------------------------
// classifyStyleChange: sound global-vs-local verdict across styling systems.
// 'scope' is only ever returned for provably-scoped changes; everything else,
// and anything unrecognized, is 'all' (fail closed).
// ---------------------------------------------------------------------------
const read = (content) => () => content;

test('classify: vanilla stylesheet with a reset is global', () => {
  assert.equal(classifyStyleChange('reset.css', read(':root{--brand:#00f}\n*{box-sizing:border-box}')), 'all');
});
test('classify: vanilla stylesheet that only LOOKS local is still global (unscoped namespace)', () => {
  // A `.btn` rule in a plain .css applies document-wide — the import graph can't bound it.
  assert.equal(classifyStyleChange('legacy.css', read('.btn{padding:8px}\n.card{border:1px}')), 'all');
});
test('classify: CSS Module with only class selectors is scoped', () => {
  assert.equal(classifyStyleChange('Button.module.css', read('.btn{padding:8px}')), 'scope');
});
test('classify: CSS Module with :global escapes its scope', () => {
  assert.equal(classifyStyleChange('Themed.module.css', read(':global(.brand){color:red}\n.btn{padding:8px}')), 'all');
});
test('classify: CSS Module containing :root is global despite the .module extension', () => {
  assert.equal(classifyStyleChange('Tokens.module.css', read(':root{--brand:#00f}\n.btn{padding:8px}')), 'all');
});
test('classify: nested and selector-list global elements escape a CSS Module', () => {
  assert.equal(
    classifyStyleChange('Theme.module.css', read('@media (min-width: 900px) { body.dark, .local { color: red } }')),
    'all',
  );
  assert.equal(classifyStyleChange('Theme.module.css', read('.local, :where(BODY) { color: red }')), 'all');
});
test('classify: a comment or `;` statement before a global rule cannot hide it in a CSS Module', () => {
  for (const [file, src] of [
    ['Card.module.css', '.card{}\n/* tokens */\n:root{--b:red}'],
    ['Card.module.css', '/* reset */\n*{box-sizing:border-box}'],
    ['Card.module.css', '@charset "utf-8";\n:root{}'],
    ['Card.module.css', '@layer components;\nhtml{}'],
    ['Card.module.scss', '.card{}\n// tokens\n:root{}'],
    ['Card.module.css', '/* reset */ body/* note */ { color:red }'],
    ['Card.module.css', 'html/**/.dark{}'],
    ['Card.module.css', '*/* x */{}'],
    ['Card.module.scss', '.card{}\nbody// note\n{}'],
  ]) {
    assert.equal(classifyStyleChange(file, read(src)), 'all', src);
  }
  // Guard against over-widening: comments around class-only rules stay scoped.
  assert.equal(
    classifyStyleChange('Card.module.scss', read('/**\n * Card\n */\n.card{}\n// title\n.title{}')),
    'scope',
  );
  assert.equal(
    classifyStyleChange('Card.module.css', read('.card{}\n/* a, b; */\n.title{ color: red; /* x, */ }')),
    'scope',
  );
});
test('classify: CSS Module using `composes … from` pulls in outside scope', () => {
  assert.equal(classifyStyleChange('Btn.module.css', read('.btn{composes: base from "./shared.css"}')), 'all');
});
test('classify: colocated CSS-in-JS component is scoped', () => {
  assert.equal(
    classifyStyleChange('Button.tsx', read("import styled from 'styled-components';\nexport const B=styled.button``;")),
    'scope',
  );
});
test('classify: createGlobalStyle in a .tsx is global (the blunt fallback misses this)', () => {
  assert.equal(
    classifyStyleChange(
      'GlobalStyle.tsx',
      read("import {createGlobalStyle} from 'styled-components';\nexport const G=createGlobalStyle`:root{}`;"),
    ),
    'all',
  );
});
test('classify: an UNLISTED CSS-in-JS global API in a .tsx reads as scope — documented residual', () => {
  // BOUNDARY PIN (the one known-unsound path, accepted permanently). CSSJS_GLOBAL
  // (src/affected-surfaces.ts) is an allowlist of global CSS-in-JS APIs. An
  // allowlist is structurally incapable of failing closed on unknown members: a
  // made-up `createGlobalStyles` from a fictional library isn't in the list, so a
  // genuinely-global change in a .tsx is (mis)read as 'scope' and follows the
  // import graph. The only sound alternative is treating EVERY code file as 'all',
  // which deletes the feature. So this is caller-gated: an unsupported styling
  // system is a reason to SKIP selective remap (README "Optional: selective remap
  // (advisory)" states this). This test exists to make the boundary explicit, not
  // accidental — if you add a library, extend CSSJS_GLOBAL and move it above.
  assert.equal(
    classifyStyleChange(
      'Theme.tsx',
      read(
        "import {createGlobalStyles} from 'fictional-css-lib';\nexport const T=createGlobalStyles({body:{margin:0}});",
      ),
    ),
    'scope',
  );
});
test('classify: vanilla-extract globalStyle() is global', () => {
  assert.equal(
    classifyStyleChange(
      'theme.css.ts',
      read("import {globalStyle} from '@vanilla-extract/css';\nglobalStyle('body',{margin:0});"),
    ),
    'all',
  );
});
test('classify: a design-system config cascades everywhere', () => {
  assert.equal(classifyStyleChange('tailwind.config.js', read('module.exports={}')), 'all');
});
test('classify: a Sass partial (non-module) is global', () => {
  assert.equal(classifyStyleChange('_tokens.scss', read('$brand:#00f;')), 'all');
});
test('classify: a scoped Sass module is local', () => {
  assert.equal(classifyStyleChange('Button.module.scss', read('.btn{padding:8px}')), 'scope');
});
test('classify: a Sass module with @use pulls in a partial → global (fail closed)', () => {
  // @use/@forward loads another partial (and any global rules it carries) that
  // dependency-cruiser's JS import graph can't bound. Sound over-approximation → all.
  assert.equal(classifyStyleChange('Button.module.scss', read("@use './globals';\n.btn{padding:8px}")), 'all');
});
test('classify: a Sass module with @forward re-exports another partial → global', () => {
  assert.equal(classifyStyleChange('Button.module.sass', read("@forward 'tokens'\n.btn\n  padding: 8px")), 'all');
});
test('classify: a Sass module with @import "partial" pulls in a partial → global (fail closed)', () => {
  // Legacy Sass `@import "vars"` merges the partial's members (possibly global
  // rules) into this module exactly like `@use` — the JS import graph can't bound
  // it. The old classifier omitted `@import` and wrongly returned 'scope'.
  assert.equal(classifyStyleChange('Card.module.scss', read('@import "vars";\n.card{border:1px}')), 'all');
});
test('classify: a Sass module with a plain-CSS @import url(...) also escapes → global', () => {
  // A CSS `@import url(x.css)` composes an external sheet whose selectors are NOT
  // hashed into this module's per-file scope, so it escapes the module too → 'all'.
  // Uniform rule: ANY @import in a CSS-module Sass file fails closed.
  assert.equal(classifyStyleChange('Card.module.scss', read('@import url("theme.css");\n.card{border:1px}')), 'all');
});
test('classify: a plain .module.css with a CSS @import escapes its module scope → global', () => {
  // Same reasoning applies to a non-Sass CSS module: an @import-ed sheet is not
  // hashed, so it escapes. Only ever widens toward 'all'.
  assert.equal(classifyStyleChange('Card.module.css', read('@import "reset.css";\n.card{border:1px}')), 'all');
});
test('classify: a plain .module.scss WITHOUT any load stays scoped', () => {
  // Guard against over-widening: a module with only class selectors and no load
  // directive is still provably scoped.
  assert.equal(classifyStyleChange('Card.module.scss', read('.card{border:1px}\n.title{font-weight:600}')), 'scope');
});
test('classify: an unreadable file fails closed to global', () => {
  assert.equal(
    classifyStyleChange('missing.css', () => {
      throw new Error('nope');
    }),
    'all',
  );
});

// ---------------------------------------------------------------------------
// affectedSurfaces: reverse reachability + context-module recovery + fail-closed.
// One in-memory fixture (a dependency-cruiser-shaped graph) mirrors the spike.
// ---------------------------------------------------------------------------
function fixture() {
  const sources = {
    // An SPA entry sits above the surfaces; Dashboard uses a COMPUTED import.
    'src/main.tsx': "import {App} from './App';",
    'src/App.tsx': "import {routes} from './routes';",
    'src/routes.tsx':
      "import './pages/Home';\nimport './pages/Pricing';\nimport './pages/Dashboard';\nimport './pages/Settings';",
    'src/pages/Home.tsx':
      "import {Header} from '../components/Header';\nconst P=lazy(()=>import('../components/Promo'));",
    'src/pages/Pricing.tsx':
      "import {Header} from '../components/Header';\nimport {PriceTable} from '../components/PriceTable';\nimport {Isolated} from '../widgets/Isolated';",
    'src/pages/Dashboard.tsx':
      "import {Header} from '../components/Header';\nconst name='Widget';\nconst D=lazy(()=>import(`../components/${name}`));",
    'src/pages/Settings.tsx': "import {G} from '../components/GlobalStyle';",
    'src/components/Header.tsx': "import './Header.css';\nexport function Header(){return null}",
    'src/components/Header.test.tsx': "import {Header} from './Header';",
    'src/components/Header.stories.tsx': "import {Header} from './Header';",
    'src/components/PriceTable.tsx':
      "import s from './PriceTable.module.css';\nexport function PriceTable(){return null}",
    'src/components/Promo.tsx': "import './Promo.css';\nexport default function Promo(){return null}",
    'src/components/Widget.tsx': "import './Widget.css';\nexport default function Widget(){return null}",
    'src/components/GlobalStyle.tsx':
      "import {createGlobalStyle} from 'styled-components';\nexport const G=createGlobalStyle`:root{--brand:#00f}`;",
    'src/widgets/Isolated.tsx': 'export function Isolated(){return null}',
    'src/components/Header.css': '.site-header{background:blue}',
    'src/components/PriceTable.module.css': '.tbl{border:1px}',
    'src/components/Promo.css': '.promo{color:red}',
    'src/components/Widget.css': '.widget{color:red}',
    'src/tokens.css': ':root{--brand:#00f}',
  };
  // Resolved import edges as a dependency-cruiser run would report them (the
  // computed Dashboard→Widget edge is intentionally absent — it is recovered).
  const graph = [
    { from: 'src/main.tsx', to: 'src/App.tsx' },
    { from: 'src/App.tsx', to: 'src/routes.tsx' },
    { from: 'src/routes.tsx', to: 'src/pages/Home.tsx' },
    { from: 'src/routes.tsx', to: 'src/pages/Pricing.tsx' },
    { from: 'src/routes.tsx', to: 'src/pages/Dashboard.tsx' },
    { from: 'src/routes.tsx', to: 'src/pages/Settings.tsx' },
    { from: 'src/components/Header.test.tsx', to: 'src/components/Header.tsx' },
    { from: 'src/components/Header.stories.tsx', to: 'src/components/Header.tsx' },
    { from: 'src/pages/Home.tsx', to: 'src/components/Header.tsx' },
    { from: 'src/pages/Home.tsx', to: 'src/components/Promo.tsx', dynamic: true },
    { from: 'src/pages/Pricing.tsx', to: 'src/components/Header.tsx' },
    { from: 'src/pages/Pricing.tsx', to: 'src/components/PriceTable.tsx' },
    { from: 'src/pages/Pricing.tsx', to: 'src/widgets/Isolated.tsx' },
    { from: 'src/pages/Dashboard.tsx', to: 'src/components/Header.tsx' },
    { from: 'src/pages/Settings.tsx', to: 'src/components/GlobalStyle.tsx' },
    { from: 'src/components/Header.tsx', to: 'src/components/Header.css' },
    { from: 'src/components/PriceTable.tsx', to: 'src/components/PriceTable.module.css' },
    { from: 'src/components/Promo.tsx', to: 'src/components/Promo.css' },
    { from: 'src/components/Widget.tsx', to: 'src/components/Widget.css' },
  ];
  return {
    surfaces: {
      home: 'src/pages/Home.tsx',
      pricing: 'src/pages/Pricing.tsx',
      dashboard: 'src/pages/Dashboard.tsx',
      settings: 'src/pages/Settings.tsx',
    },
    graph,
    files: Object.keys(sources),
    readFile: (p) => sources[p],
  };
}
const run = (changedFiles) => affectedSurfaces({ ...fixture(), changedFiles });
const sorted = (v) => (v === 'all' ? 'all' : [...v].sort());

test('a statically-imported component outside any context-glob dir → just its surface (the win)', () => {
  assert.deepEqual(sorted(run(['src/widgets/Isolated.tsx'])), ['pricing']);
});
test("a component sharing a dir with a context import → that dir's consumer too (sound coarsening)", () => {
  // Dashboard's import(`../components/${x}`) could load PriceTable at runtime.
  assert.deepEqual(sorted(run(['src/components/PriceTable.tsx'])), ['dashboard', 'pricing']);
});
test('a string-literal lazy component → its lazy importer (edge kept by the graph)', () => {
  assert.deepEqual(sorted(run(['src/components/Promo.tsx'])), ['dashboard', 'home']);
});
test('a component reachable ONLY via a computed import fails closed without a resolved importer', () => {
  assert.equal(run(['src/components/Widget.tsx']), 'all');
});
test('a scoped CSS-module change follows its component, staying selective', () => {
  assert.deepEqual(sorted(run(['src/components/PriceTable.module.css'])), ['dashboard', 'pricing']);
});
test('a nested global selector in a CSS Module forces every surface to re-capture', () => {
  const f = fixture();
  f.readFile = (p) =>
    p === 'src/components/PriceTable.module.css'
      ? '@media (min-width: 900px) { body { color: red } .tbl { border: 1px } }'
      : fixture().readFile(p);
  assert.equal(affectedSurfaces({ ...f, changedFiles: ['src/components/PriceTable.module.css'] }), 'all');
});
test('a vanilla component stylesheet forces a full re-capture', () => {
  assert.equal(run(['src/components/Header.css']), 'all');
});
test('a global token stylesheet forces a full re-capture', () => {
  assert.equal(run(['src/tokens.css']), 'all');
});
test('a createGlobalStyle change forces a full re-capture (not a local .tsx edit)', () => {
  assert.equal(run(['src/components/GlobalStyle.tsx']), 'all');
});
test('a global style change in a .vue, .svelte or .astro component forces a full re-capture', () => {
  const affected = (file, src) => {
    const sources = { 'src/pages/Home.ts': "import '../components/Panel';", 'src/pages/Settings.ts': '', [file]: src };
    return affectedSurfaces({
      changedFiles: [file],
      surfaces: { home: 'src/pages/Home.ts', settings: 'src/pages/Settings.ts' },
      graph: [{ from: 'src/pages/Home.ts', to: file }],
      files: Object.keys(sources),
      readFile: (p) => sources[p],
    });
  };
  const panel = '<div class="panel">panel</div>';
  assert.equal(
    affected('src/components/Panel.vue', `<template>${panel}</template>\n<style>\n.panel{padding:24px}\n</style>`),
    'all',
  );
  assert.equal(
    affected('src/components/Panel.svelte', `${panel}\n<style>\n:global(.panel){padding:24px}\n</style>`),
    'all',
  );
  assert.equal(
    affected('src/components/Panel.astro', `${panel}\n<style is:global>\n.panel{padding:24px}\n</style>`),
    'all',
  );
  // A pure asset still follows the import graph.
  assert.deepEqual(sorted(affected('src/components/panel.svg', '<svg/>')), ['home']);
});
test('a shared static component → every surface that imports it', () => {
  assert.deepEqual(sorted(run(['src/components/Header.tsx'])), ['dashboard', 'home', 'pricing']);
});
test('an SPA page change stays selective through routes → App → main', () => {
  assert.deepEqual(sorted(run(['src/pages/Pricing.tsx'])), ['pricing']);
});
test('a surface importing another surface is still selected', () => {
  const f = fixture();
  f.graph.push({ from: 'src/pages/Home.tsx', to: 'src/pages/Pricing.tsx' });
  assert.deepEqual(sorted(affectedSurfaces({ ...f, changedFiles: ['src/pages/Pricing.tsx'] })), ['home', 'pricing']);
});
for (const importer of [
  'src/components/Header.test.tsx',
  'src/components/Header.spec.tsx',
  'src/components/Header.stories.tsx',
  'src/pages/Undeclared.tsx',
  'src/scripts/preview.tsx',
]) {
  test(`a component imported by ${importer} selects only declared consumers`, () => {
    const component = 'src/components/Header.tsx';
    const sources = { [component]: '', [importer]: '', 'src/pages/Home.tsx': '', 'src/pages/Settings.tsx': '' };
    const input = {
      changedFiles: [component],
      surfaces: { home: 'src/pages/Home.tsx', settings: 'src/pages/Settings.tsx' },
      graph: [{ from: importer, to: component }],
      files: Object.keys(sources),
      readFile: (p) => sources[p],
    };
    assert.deepEqual(sorted(affectedSurfaces(input)), [], 'no declared consumer needs re-capture');
    input.graph.push({ from: 'src/pages/Home.tsx', to: component });
    assert.deepEqual(sorted(affectedSurfaces(input)), ['home'], 'only the declared consumer re-captures');
  });
}
// Framework wrappers render outside page import paths, so their dependencies
// must still trigger a full re-capture even when tests import the wrapper.
const withLayout = (wrapper = 'src/app/layout.tsx') => {
  const f = fixture();
  const added = {
    [wrapper]: "import {Nav} from '../components/Nav';\nimport {Header} from '../components/Header';",
    'src/components/Nav.tsx': 'export function Nav(){return null}',
  };
  const readFile = f.readFile;
  f.readFile = (p) => added[p] ?? readFile(p);
  f.files.push(...Object.keys(added));
  f.graph.push({ from: wrapper, to: 'src/components/Nav.tsx' }, { from: wrapper, to: 'src/components/Header.tsx' });
  return f;
};
test('a change reached only through a layout no surface imports → full re-capture', () => {
  assert.equal(affectedSurfaces({ ...withLayout(), changedFiles: ['src/components/Nav.tsx'] }), 'all');
});
test('a change reached through a surface AND a layout no surface imports → full re-capture', () => {
  // Settings renders inside the layout too, so the Header change can reach it.
  assert.equal(affectedSurfaces({ ...withLayout(), changedFiles: ['src/components/Header.tsx'] }), 'all');
});
for (const wrapper of [
  'src/app/layout.tsx',
  'src/app/template.tsx',
  'src/pages/_app.jsx',
  'src/pages/_document.js',
  'src/App.tsx',
  // Wrappers other frameworks inject around every page without a page importing them.
  'app/root.tsx', // Remix, React Router 7
  'src/routes/+layout.svelte', // SvelteKit
  'src/routes/(app)/+layout@.svelte', // SvelteKit layout reset
  'src/routes/+layout.ts', // SvelteKit layout load
  'app.vue', // Nuxt
  'layouts/default.vue', // Nuxt
  'src/App.vue', // Vue SPA
  'src/main.tsx', // Vite SPA mount, e.g. <Providers><App/></Providers>
  'gatsby-browser.js', // Gatsby wrapPageElement
  'gatsby-ssr.tsx', // Gatsby wrapPageElement
]) {
  test(`a change reaching ${wrapper} outside a surface → full re-capture, even with a test importer`, () => {
    const f = withLayout(wrapper);
    f.graph.push({ from: 'src/wrapper.test.tsx', to: wrapper });
    assert.equal(affectedSurfaces({ ...f, changedFiles: ['src/components/Nav.tsx'] }), 'all');
    assert.equal(affectedSurfaces({ ...f, changedFiles: ['src/components/Header.tsx'] }), 'all');
    assert.equal(affectedSurfaces({ ...f, changedFiles: [wrapper] }), 'all');
  });
}
test('a changed file the graph cannot place → full re-capture (fail closed)', () => {
  assert.equal(run(['src/lib/orphan.ts']), 'all');
});
test('an unbounded dynamic import anywhere makes reachability untrustworthy → all', () => {
  const f = fixture();
  f.readFile = (p) =>
    p === 'src/pages/Dashboard.tsx' ? 'const which=pick;\nconst D=lazy(()=>import(which));' : fixture().readFile(p);
  assert.equal(affectedSurfaces({ ...f, changedFiles: ['src/widgets/Isolated.tsx'] }), 'all');
});
test('an empty changeset affects nothing', () => {
  assert.deepEqual(sorted(run([])), []);
});

// ---------------------------------------------------------------------------
// Path-convention canonicalization: surfaces, changedFiles, graph edges, and
// files must resolve to one spelling. A `./`-prefixed surface entry (or a
// changed file) that reverse-reachability CAN place must still be attributed to
// its surface, not silently dropped. And a surface whose entry path is
// unplaceable after normalization fails closed to 'all'.
// ---------------------------------------------------------------------------
test('a ./-prefixed surface entry still gets attributed (no silent drop → correct subset)', () => {
  // `surfaces` spells `./src/pages/Home.tsx`; the graph spells `src/pages/Home.tsx`.
  // Before canonicalization, entryToKey missed the reached surface and returned the
  // empty set instead of {home}. Now both normalize to the same key.
  const f = fixture();
  const affected = affectedSurfaces({
    ...f,
    surfaces: { ...f.surfaces, home: './src/pages/Home.tsx' },
    changedFiles: ['src/components/Promo.tsx'],
  });
  assert.deepEqual(sorted(affected), ['dashboard', 'home']);
});
test('a ./-prefixed CHANGED file resolves to the same node as the graph spelling', () => {
  const f = fixture();
  const affected = affectedSurfaces({ ...f, changedFiles: ['./src/widgets/Isolated.tsx'] });
  assert.deepEqual(sorted(affected), ['pricing']);
});
test('a doubled-separator changed path canonicalizes and still resolves', () => {
  const f = fixture();
  const affected = affectedSurfaces({ ...f, changedFiles: ['src//widgets/Isolated.tsx'] });
  assert.deepEqual(sorted(affected), ['pricing']);
});
test('an unplaceable surface entry (in neither files nor any edge) → all (fail closed)', () => {
  // A declared surface whose entry path the graph cannot place can never receive a
  // reachability hit, so a genuine change to it would be dropped. Fail closed.
  const f = fixture();
  const affected = affectedSurfaces({
    ...f,
    surfaces: { ...f.surfaces, ghost: 'src/pages/Ghost.tsx' },
    changedFiles: ['src/widgets/Isolated.tsx'],
  });
  assert.equal(affected, 'all');
});

// ---------------------------------------------------------------------------
// explainAffectedSurfaces: pure formatter a CI step can print. It names
// which surfaces reuse the base map and which re-capture, so a reviewer can
// sanity-check the skip list before trusting it.
// ---------------------------------------------------------------------------
const ALL_KEYS = ['home', 'pricing', 'dashboard', 'settings'];

test('explain: a subset verdict lists re-captured and reused-from-base surfaces', () => {
  const out = explainAffectedSurfaces(new Set(['pricing']), ALL_KEYS);
  assert.match(out, /re-capture 1, reuse 3 from base/);
  assert.match(out, /↻ pricing \(re-capture — a changed file reaches it\)/);
  // The three the verdict skips are named as base-map reuse, not silently dropped.
  assert.match(out, /✓ dashboard \(reuse base map/);
  assert.match(out, /✓ home \(reuse base map/);
  assert.match(out, /✓ settings \(reuse base map/);
});

test('explain: an all verdict re-captures every surface and carries the reason', () => {
  const out = explainAffectedSurfaces('all', ALL_KEYS, 'src/tokens.css is a global stylesheet');
  assert.match(out, /re-capture all 4 surface\(s\) — src\/tokens\.css is a global stylesheet/);
  for (const k of ALL_KEYS) assert.match(out, new RegExp(`↻ ${k} \\(re-capture\\)`));
  // No surface is ever named as reusable under 'all'.
  assert.doesNotMatch(out, /reuse base map/);
});

test('explain: an all verdict without a reason still renders cleanly', () => {
  const out = explainAffectedSurfaces('all', ['home']);
  assert.match(out, /re-capture all 1 surface\(s\)$/m);
});

test('explain: an empty subset means every surface reuses its base map', () => {
  const out = explainAffectedSurfaces(new Set(), ALL_KEYS);
  assert.match(out, /re-capture 0, reuse 4 from base/);
  assert.doesNotMatch(out, /↻/);
});

test('affectedSurfaces fails closed on a computed import() it cannot place', () => {
  const run = (dashboardSrc) => {
    const sources = {
      'src/pages/Pricing.tsx': "import {Widget} from '../components/Widget';",
      'src/pages/Dashboard.tsx': dashboardSrc,
      'src/components/Widget.tsx': 'export default function Widget(){return null}',
    };
    return affectedSurfaces({
      changedFiles: ['src/components/Widget.tsx'],
      surfaces: { pricing: 'src/pages/Pricing.tsx', dashboard: 'src/pages/Dashboard.tsx' },
      graph: [{ from: 'src/pages/Pricing.tsx', to: 'src/components/Widget.tsx' }],
      files: Object.keys(sources),
      readFile: (p) => sources[p],
    });
  };
  assert.equal(run("const D = lazy(() => import('../components/' + name));"), 'all', 'string concatenation');
  assert.equal(run('const D = lazy(() => import(`@/components/${name}`));'), 'all', 'aliased template prefix');
  assert.equal(run('const D = lazy(() => import(`../components/..${s}`));'), 'all', 'a prefix ending in a .. segment');
  assert.equal(run('const D = lazy(() => import(`../components/.${s}`));'), 'all', 'a prefix ending in a . segment');
  assert.equal(
    run("const D = lazy(() => import('../components/Widget.json', { with: { type: 'json' } }));"),
    'all',
    'an import() with an options argument',
  );
  assert.deepEqual(
    [...run('const D = lazy(() => import(`../components/${name}`));')].sort(),
    ['dashboard', 'pricing'],
    'a relative template prefix is still recovered as a context module',
  );
});

test('affectedSurfaces roots a computed import() at the last / of its prefix, for any file kind', () => {
  const run = (dashboardSrc, changed) => {
    const sources = {
      'src/pages/Pricing.tsx':
        "import {Widget} from '../components/Widget';\nimport t from '../themes/dark.module.css';",
      'src/pages/Dashboard.tsx': dashboardSrc,
      'src/components/Widget.tsx': 'export default function Widget(){return null}',
      'src/themes/dark.module.css': '.panel{color:#fff}',
    };
    return affectedSurfaces({
      changedFiles: [changed],
      surfaces: { pricing: 'src/pages/Pricing.tsx', dashboard: 'src/pages/Dashboard.tsx' },
      graph: [
        { from: 'src/pages/Pricing.tsx', to: 'src/components/Widget.tsx' },
        { from: 'src/pages/Pricing.tsx', to: 'src/themes/dark.module.css' },
      ],
      files: Object.keys(sources),
      readFile: (p) => sources[p],
    });
  };
  const widget = 'src/components/Widget.tsx';
  assert.equal(
    run('const D = lazy(() => import(`../themes/..${suffix}`));', widget),
    'all',
    'a prefix ending in a .. segment can reach outside its directory',
  );
  assert.equal(
    run('const D = lazy(() => import(`../components/.${x}`));', widget),
    'all',
    'a prefix ending in a . segment can join into ..',
  );
  assert.deepEqual(
    sorted(run('const D = lazy(() => import(`../components/.W${x}`));', widget)),
    ['dashboard', 'pricing'],
    'a filename that starts with a dot stays scoped',
  );
  assert.deepEqual(
    sorted(run('const D = lazy(() => import(`../components/Wid${name}`));', widget)),
    ['dashboard', 'pricing'],
    'a prefix that ends inside a filename',
  );
  assert.deepEqual(
    sorted(run('const D = lazy(() => import(`../components/Wid${name}.tsx`));', widget)),
    ['dashboard', 'pricing'],
    'the same prefix with an extension suffix',
  );
  assert.deepEqual(
    sorted(run('const T = await import(`../themes/${t}.module.css`);', 'src/themes/dark.module.css')),
    ['dashboard', 'pricing'],
    'a stylesheet target',
  );
});

test('an asset placed only by a computed import() fails closed; one with a static importer also gets the context importer', () => {
  const run = (changed, extraGraph = []) => {
    const sources = {
      'src/pages/Home.tsx': 'const I = await import(`../assets/${name}.svg`);',
      'src/pages/Settings.tsx': 'export default function Settings(){return null}',
      'src/assets/bg.svg': '<svg/>',
      'src/assets/Inter.woff2': '',
      'src/assets/logo.svg': '<svg/>',
    };
    return affectedSurfaces({
      changedFiles: [changed],
      surfaces: { home: 'src/pages/Home.tsx', settings: 'src/pages/Settings.tsx' },
      graph: [{ from: 'src/pages/Settings.tsx', to: 'src/assets/logo.svg' }, ...extraGraph],
      files: Object.keys(sources),
      readFile: (p) => sources[p],
    });
  };
  assert.equal(run('src/assets/bg.svg'), 'all', 'an asset no module imports statically');
  assert.equal(run('src/assets/Inter.woff2'), 'all');
  assert.equal(
    run('src/assets/bg.svg', [{ from: 'node_modules/pkg/index.js', to: 'src/assets/bg.svg' }]),
    'all',
    'a node_modules importer is not a static importer',
  );
  assert.deepEqual(
    sorted(run('src/assets/logo.svg')),
    ['home', 'settings'],
    'a statically imported asset also gets the context importer',
  );
});

for (const extension of [
  'js',
  'jsx',
  'ts',
  'tsx',
  'mjs',
  'mjsx',
  'mts',
  'mtsx',
  'cjs',
  'cjsx',
  'cts',
  'ctsx',
  'module.css',
  'module.scss',
  'module.sass',
  'module.less',
  'module.styl',
]) {
  test(`a context-only .${extension} style change cannot narrow an unplaced verdict`, () => {
    const changed = `src/themes/card-dark.${extension}`;
    const sources = {
      'src/pages/Home.tsx': 'const Theme = import(`../themes/card-${name}`);',
      'src/pages/Settings.tsx': 'export default function Settings(){return null}',
      [changed]: extension.startsWith('module.') ? '.card { color: red; }' : 'export const style = { color: "red" };',
    };
    for (const graph of [[], [{ from: 'node_modules/pkg/index.js', to: changed }]]) {
      assert.equal(
        affectedSurfaces({
          changedFiles: [changed],
          surfaces: { home: 'src/pages/Home.tsx', settings: 'src/pages/Settings.tsx' },
          graph,
          files: Object.keys(sources),
          readFile: (p) => sources[p],
        }),
        'all',
        'context recovery cannot establish ownership, including an ignored node_modules importer',
      );
    }
  });
}

for (const [asset, css] of [
  ['background.svg', '.panel { background-image: url("../assets/background.svg"); }'],
  ['Inter.woff2', '@font-face { font-family: Inter; src: url("../assets/Inter.woff2") format("woff2"); }'],
]) {
  test(`a CSS-only ${asset} under a computed-import directory re-captures every surface`, () => {
    const changed = `src/assets/${asset}`;
    const sources = {
      'src/pages/Home.tsx': 'const Asset = import(`../assets/${name}`);',
      'src/pages/Settings.tsx': 'import "../styles/settings.css";',
      'src/styles/settings.css': css,
      [changed]: '',
    };
    for (const ignoredEdges of [[], [{ from: 'node_modules/pkg/index.js', to: changed }]]) {
      assert.equal(
        affectedSurfaces({
          changedFiles: [changed],
          surfaces: { home: 'src/pages/Home.tsx', settings: 'src/pages/Settings.tsx' },
          graph: [{ from: 'src/pages/Settings.tsx', to: 'src/styles/settings.css' }, ...ignoredEdges],
          files: Object.keys(sources),
          readFile: (p) => sources[p],
        }),
        'all',
        'the module graph omits CSS url()/@font-face dependencies, so Settings cannot reuse its base map',
      );
    }
  });
}

test('context recovery widens a resolved dependency even when its static importer has no surface', () => {
  const sources = {
    'src/pages/Home.tsx': 'const Theme = import(`../themes/card-${name}`);',
    'src/pages/Settings.tsx': 'export default function Settings(){return null}',
    'src/themes/card-dark.module.css': '.card { color: red; }',
    'src/themes/Orphan.tsx': 'import "./card-dark.module.css";',
  };
  assert.deepEqual(
    sorted(
      affectedSurfaces({
        changedFiles: ['src/themes/card-dark.module.css'],
        surfaces: { home: 'src/pages/Home.tsx', settings: 'src/pages/Settings.tsx' },
        graph: [{ from: 'src/themes/Orphan.tsx', to: 'src/themes/card-dark.module.css' }],
        files: Object.keys(sources),
        readFile: (p) => sources[p],
      }),
    ),
    ['home'],
    'the resolved graph selects no surface; context recovery adds the home surface',
  );
});

test('CSS Module element rules require recapturing non-importing surfaces', () => {
  const css = '.card { padding: 4px }\nh1 { font-size: 80px }\nbutton, a:hover { color: red }';
  assert.equal(classifyStyleChange('Card.module.css', read(css)), 'all');
  assert.equal(
    affectedSurfaces({
      changedFiles: ['Card.module.css'],
      surfaces: { Home: 'Home.tsx', About: 'About.tsx' },
      graph: [{ from: 'Home.tsx', to: 'Card.module.css' }],
      files: ['Home.tsx', 'About.tsx', 'Card.module.css'],
      readFile: (file) => (file === 'Card.module.css' ? css : ''),
    }),
    'all',
  );
});

test('CSS Module selector starts fail closed except local classes and ids', () => {
  for (const selector of [
    'h1',
    'button',
    'a:hover',
    'ul li',
    '[hidden]',
    '.card, button',
    'html',
    'body',
    '*',
    ':root',
  ]) {
    assert.equal(classifyStyleChange('Card.module.css', read(`${selector} { color: red }`)), 'all', selector);
  }
  assert.equal(classifyStyleChange('Card.module.css', read('.card, #title { color: red }')), 'scope');
});

for (const [name, value, localVerdict = 'scope'] of [
  ['quoted HTTPS URL', 'url("https://assets.example.test/a.png")'],
  ['unquoted HTTPS URL', 'url(https://assets.example.test/a.png)', 'all'],
  ['protocol-relative URL', 'url(//assets.example.test/a.png)', 'all'],
  ['URL containing comment markers', 'url("https://assets.example.test/a/*marker*/b.png")'],
]) {
  test('CSS Module URL preserves a later global selector: ' + name, () => {
    const css = '.card { background: ' + value + '; } h1 { font-size: 80px }';
    assert.equal(classifyStyleChange('Card.module.css', read(css)), 'all');
    assert.equal(
      affectedSurfaces({
        changedFiles: ['Card.module.css'],
        surfaces: { Home: 'Home.tsx', About: 'About.tsx' },
        graph: [{ from: 'Home.tsx', to: 'Card.module.css' }],
        files: ['Home.tsx', 'About.tsx', 'Card.module.css'],
        readFile: (file) => (file === 'Card.module.css' ? css : ''),
      }),
      'all',
    );
    assert.equal(classifyStyleChange('Card.module.css', read('.card { background: ' + value + '; }')), localVerdict);
  });
}
test('CSS Module strings cannot hide a later global selector or invent a rule header', () => {
  assert.equal(
    classifyStyleChange(
      'Card.module.css',
      read('.card::after { content: "https://assets.example.test"; } h1 { color: red }'),
    ),
    'all',
  );
  assert.equal(classifyStyleChange('Card.module.css', read('.card::after { content: "h1 { color: red }"; }')), 'scope');
});
test('ambiguous slash values and unparsed preprocessor syntax fail closed', () => {
  for (const css of [
    '.card { --endpoint: https://assets.example.test; } h1 { color: red }',
    '.card { --endpoint: //assets.example.test; } h1 { color: red }',
    '.card { background: u\\72l(//assets.example.test/a.png); } h1 { color: red }',
    '@include shared; .card { color: red }',
  ])
    assert.equal(classifyStyleChange('Card.module.css', read(css)), 'all', css);
  for (const extension of ['sass', 'styl'])
    assert.equal(
      classifyStyleChange('Card.module.' + extension, read('.card\n  color: red\nh1\n  color: blue')),
      'all',
    );
});
test('preprocessor line comments and quoted braces preserve ordinary local scope', () => {
  assert.equal(classifyStyleChange('Card.module.scss', read('// "} fake { "\n.card { color: red }')), 'scope');
  assert.equal(
    classifyStyleChange('Card.module.scss', read('.card { color: red; } // "} fake {"\nh1 { color: blue }')),
    'all',
  );
});

test('malformed quoted CSS cannot conceal global rules after newline recovery', () => {
  assert.equal(
    classifyStyleChange('Card.module.css', read('.card { content: "broken\n; } h1 { color: red } /* recovery */ "')),
    'all',
  );
});

for (const [extension, css, verdict, name] of [
  ['scss', '.card { color: red }\n// note\fh1 { color: red }', 'all', 'form feed ends a Sass comment'],
  ['less', '.card { color: ~"red } h1 { color: blue"; }', 'all', 'Less raw CSS'],
  ['scss', '.card { &:hover { color: red } }', 'scope', 'Sass nesting'],
  ['css', '.card { &:hover { color: red } }', 'scope', 'native nesting'],
  ['css', '.card:is(:hover, :focus) { color: red }', 'scope', 'functional selector commas'],
  ['css', '@media (min-width: 40rem) { .card { padding: 0 } }', 'scope', 'regression guard: media group'],
  ['css', '.card { background: url("a.png"); content: "}" }', 'scope', 'regression guard: declaration literals'],
]) {
  test(name, () => assert.equal(classifyStyleChange('Card.module.' + extension, read(css)), verdict));
}
