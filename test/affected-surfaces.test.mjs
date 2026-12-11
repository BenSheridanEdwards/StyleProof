import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  affectedSurfaces,
  canonicalPath,
  changedPathsFromNameStatus,
  classifyStyleChange,
  describeUnboundedStyleChange,
  explainAffectedSurfaces,
  explainedAffectedSurfaces,
  isCssModule,
} from '../dist/affected-surfaces.js';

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
for (const extension of ['css', 'scss', 'sass', 'less', 'styl']) {
  test(`classify: a local-only .module.${extension} re-captures every surface`, () => {
    const css = extension === 'sass' || extension === 'styl' ? '.card\n  color: red' : '.card { color: red }';
    assert.equal(classifyStyleChange(`Card.module.${extension}`, read(css)), 'all');
  });
}
test('isCssModule: a .module. file name with any non-code extension, in any case', () => {
  for (const file of ['Card.module.css', 'src/a/Card.MODULE.SCSS', 'x.module.pcss', 'a.module.b.module.less'])
    assert.equal(isCssModule(file), true, file);
  for (const file of [
    'Card.module.ts',
    'Card.module.JSX',
    'x.module.json',
    'Card.module.',
    'styles.module/index.ts',
    'Card.css',
  ])
    assert.equal(isCssModule(file), false, file);
});
// The old pattern retried from every `.module.` start: about 7 s at 40,000 repeats and minutes
// at 200,000. The linear search takes under a millisecond. The check runs in a child process
// that is killed after 5 s, because a synchronous backtrack would block a test-runner timeout.
test('isCssModule: a name made of repeated .module. parts gets an answer, not a regex backtrack', () => {
  const script = `
    const { isCssModule } = await import(${JSON.stringify(new URL('../dist/affected-surfaces.js', import.meta.url).href)});
    const name = '.module.'.repeat(200_000);
    console.log(JSON.stringify([isCssModule(name + 'ts'), isCssModule(name + '/'), isCssModule(name + 'css')]));
  `;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.equal(result.signal, null, 'the name check did not finish within 5 s');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), [false, false, true]);
});
test('changedPathsFromNameStatus: a renamed stylesheet lists both paths; a copy lists only its destination', () => {
  const record = (...fields) => `${fields.join('\0')}\0`;
  assert.deepEqual(changedPathsFromNameStatus(record('R100', 'Card.module.css', 'Tile.module.css')), [
    'Card.module.css',
    'Tile.module.css',
  ]);
  assert.deepEqual(changedPathsFromNameStatus(record('C100', 'Card.module.css', 'Card.ts')), ['Card.ts']);
  assert.deepEqual(changedPathsFromNameStatus(record('R090', 'Card.ts', 'Tile.ts', 'M', 'a b.css')), [
    'Tile.ts',
    'a b.css',
  ]);
});
test('changedPathsFromNameStatus: a conventional wrapper renamed away lists its old path (#1457)', () => {
  const record = (...fields) => `${fields.join('\0')}\0`;
  assert.deepEqual(changedPathsFromNameStatus(record('R087', 'app/shop/layout.tsx', 'components/ShopFrame.tsx')), [
    'app/shop/layout.tsx',
    'components/ShopFrame.tsx',
  ]);
  assert.deepEqual(changedPathsFromNameStatus(record('R100', 'src/routes/+layout.svelte', 'src/lib/Frame.svelte')), [
    'src/routes/+layout.svelte',
    'src/lib/Frame.svelte',
  ]);
  // A copy leaves the wrapper in place, unchanged.
  assert.deepEqual(changedPathsFromNameStatus(record('C100', 'app/shop/layout.tsx', 'components/ShopFrame.tsx')), [
    'components/ShopFrame.tsx',
  ]);
});
test('changedPathsFromNameStatus: a Next wrapper with a pageExtensions name renamed away lists its old path (#1516)', () => {
  const record = (...fields) => `${fields.join('\0')}\0`;
  for (const wrapper of [
    'pages/_app.page.tsx',
    'src/pages/_document.page.ts',
    'app/shop/layout.page.tsx',
    'packages/web/app/template.page.jsx',
    'pages/_app.mdx',
    'pages/_app.page..tsx',
    // The cost of not reading the config: vanilla-extract styles beside an app layout count too.
    'app/layout.css.ts',
  ]) {
    assert.deepEqual(changedPathsFromNameStatus(record('R091', wrapper, 'components/Frame.tsx')), [
      wrapper,
      'components/Frame.tsx',
    ]);
  }
  // Outside `pages/` and `app/`, a file that shares a wrapper's base name stays ordinary.
  for (const file of [
    'styles/layout.css.ts',
    'components/App.test.tsx',
    'src/layout.stories.tsx',
    'lib/_app.page.tsx',
    // At the top of the capture root, outside `pages/` and `app/`, these stay ordinary too.
    'layout.css.ts',
    '_app.page.tsx',
  ]) {
    assert.deepEqual(changedPathsFromNameStatus(record('R100', file, 'components/x.tsx')), ['components/x.tsx']);
  }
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
test('a local-only CSS Module re-captures every surface through affectedSurfaces', () => {
  assert.equal(run(['src/components/PriceTable.module.css']), 'all');
});
for (const extension of ['pcss', 'postcss', 'sss', 'stylus']) {
  test(`a resolved .module.${extension} change re-captures every surface`, () => {
    const base = fixture();
    const rename = (f) => f.replace('PriceTable.module.css', `PriceTable.module.${extension}`);
    const changed = `src/components/PriceTable.module.${extension}`;
    const verdict = affectedSurfaces({
      ...base,
      changedFiles: [changed],
      files: base.files.map(rename),
      graph: base.graph.map((e) => ({ ...e, from: rename(e.from), to: rename(e.to) })),
      readFile: (p) => (p === changed ? '.tbl{border:1px}' : base.readFile(p)),
    });
    assert.equal(verdict, 'all');
  });
}
for (const extension of ['CSS', 'Module.Scss', 'vanilla', 'css.liquid']) {
  test(`a resolved .module.${extension} change re-captures every surface (any case, any loader suffix)`, () => {
    const base = fixture();
    const target = extension === 'Module.Scss' ? 'PriceTable.Module.Scss' : `PriceTable.module.${extension}`;
    const rename = (f) => f.replace('PriceTable.module.css', target);
    const changed = `src/components/${target}`;
    const verdict = affectedSurfaces({
      ...base,
      changedFiles: [changed],
      files: base.files.map(rename),
      graph: base.graph.map((e) => ({ ...e, from: rename(e.from), to: rename(e.to) })),
      readFile: (p) => (p === changed ? '.tbl{border:1px}' : base.readFile(p)),
    });
    assert.equal(verdict, 'all');
  });
}
test('one iterator passed as both files and changedFiles still re-captures every surface', () => {
  const base = fixture();
  const shared = base.files.values();
  assert.equal(affectedSurfaces({ ...base, files: shared, changedFiles: shared }), 'all');
});
test('a lazy view of files passed as changedFiles still re-captures every surface', () => {
  const base = fixture();
  const shared = base.files.values();
  const changedFiles = shared.filter((p) => p === 'src/components/PriceTable.module.css');
  assert.equal(affectedSurfaces({ ...base, files: shared, changedFiles }), 'all');
});
test('a lazy view of files as changedFiles keeps every file for the dynamic-import scan', () => {
  const f = fixture();
  f.readFile = (p) =>
    p === 'src/pages/Dashboard.tsx' ? 'const which=pick;\nconst D=lazy(()=>import(which));' : fixture().readFile(p);
  const shared = f.files.values();
  const changedFiles = shared.filter((p) => p === 'src/widgets/Isolated.tsx');
  assert.equal(affectedSurfaces({ ...f, files: shared, changedFiles }), 'all');
});
test('a change iterator that also reads the files iterator re-captures every surface', () => {
  const base = fixture();
  const shared = base.files.values();
  function* changedFiles() {
    for (const p of shared) if (p.endsWith('.module.css')) yield p;
    yield 'src/pages/Home.tsx';
  }
  assert.equal(affectedSurfaces({ ...base, files: shared, changedFiles: changedFiles() }), 'all');
});
test('an iterable without next that shares the files cursor re-captures every surface', () => {
  const base = fixture();
  const files = base.files.values();
  const changedFiles = {
    [Symbol.iterator]() {
      return files.filter((file) => file.endsWith('.module.css'));
    },
  };
  assert.equal(affectedSurfaces({ ...base, files, changedFiles }), 'all');
});
test('a .module.ts code file stays selective (it is not a CSS Module)', () => {
  assert.equal(
    classifyStyleChange('src/components/Card.module.ts', () => 'export const x = 1;'),
    'scope',
  );
});
test('a one-shot changedFiles iterable is read once and still re-captures every surface', () => {
  assert.equal(run(['src/components/PriceTable.module.css'].values()), 'all');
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
// #1516: a custom `pageExtensions` names Next's wrappers `_app.page.tsx`, `layout.page.tsx` and so on.
// They count by where Next looks for them, with no config read.
for (const wrapper of [
  'src/pages/_app.page.tsx',
  'src/pages/_document.page.tsx',
  'src/app/layout.page.tsx',
  'src/app/shop/template.page.tsx',
  // `pageExtensions` may list `mdx`, or an extension with an empty segment.
  'src/pages/_app.mdx',
  'src/pages/_app.page..tsx',
]) {
  test(`a change reaching ${wrapper} outside a surface → full re-capture (#1516)`, () => {
    const f = withLayout(wrapper);
    assert.equal(affectedSurfaces({ ...f, changedFiles: ['src/components/Nav.tsx'] }), 'all');
    assert.equal(affectedSurfaces({ ...f, changedFiles: [wrapper] }), 'all');
  });
}
/** The fixture with Pricing importing `styles`, which a test and a story import as well. */
const withPricingStyles = (styles) => {
  const f = fixture();
  const added = {
    [styles]: "import {style} from '@vanilla-extract/css';\nexport const root=style({padding:8});",
    'src/widgets/App.test.tsx': "import {root} from '../styles/layout.css';",
    'src/widgets/layout.stories.tsx': "import {root} from '../styles/layout.css';",
  };
  const readFile = f.readFile;
  f.readFile = (p) => added[p] ?? readFile(p);
  f.files.push(...Object.keys(added));
  f.graph.push(
    { from: 'src/pages/Pricing.tsx', to: styles },
    { from: 'src/widgets/App.test.tsx', to: styles },
    { from: 'src/widgets/layout.stories.tsx', to: styles },
  );
  return f;
};
test('ordinary files sharing a wrapper name outside pages/ and app/ stay scoped (#1516)', () => {
  const f = withPricingStyles('src/styles/layout.css.ts');
  assert.deepEqual(sorted(affectedSurfaces({ ...f, changedFiles: ['src/styles/layout.css.ts'] })), ['pricing']);
});
test('a layout.css.ts at the top of the capture root stays scoped, as on main (#1516)', () => {
  const f = withPricingStyles('layout.css.ts');
  assert.deepEqual(sorted(affectedSurfaces({ ...f, changedFiles: ['layout.css.ts'] })), ['pricing']);
});
test('a layout.css.ts inside app/ counts as a Next wrapper: a change to it re-captures all (#1516)', () => {
  // The documented cost of recognising wrappers without reading the Next config.
  const f = withPricingStyles('src/app/layout.css.ts');
  assert.equal(affectedSurfaces({ ...f, changedFiles: ['src/app/layout.css.ts'] }), 'all');
});
// #1518: a wrapper that is itself a surface entry still renders around every other page. A Next app
// with plain names: a `preview` surface on `pages/_app.tsx`, which imports Nav, plus Cart and
// Products pages. Cart alone imports Badge and the vanilla-extract `styles/layout.css.ts`.
const nextWithPreview = () => {
  const sources = {
    'pages/_app.tsx': "import {Nav} from '../components/Nav';",
    'pages/cart.tsx': "import {Badge} from '../components/Badge';\nimport {root} from '../styles/layout.css';",
    'pages/products.tsx': '',
    'components/Nav.tsx': 'export function Nav(){return null}',
    'components/Badge.tsx': 'export function Badge(){return null}',
    'styles/layout.css.ts': "import {style} from '@vanilla-extract/css';\nexport const root=style({padding:8});",
  };
  return {
    surfaces: { preview: 'pages/_app.tsx', cart: 'pages/cart.tsx', products: 'pages/products.tsx' },
    graph: [
      { from: 'pages/_app.tsx', to: 'components/Nav.tsx' },
      { from: 'pages/cart.tsx', to: 'components/Badge.tsx' },
      { from: 'pages/cart.tsx', to: 'styles/layout.css.ts' },
    ],
    files: Object.keys(sources),
    readFile: (p) => sources[p],
  };
};
test('a change reaching pages/_app.tsx re-captures all, also when _app is a surface entry (#1518)', () => {
  const f = nextWithPreview();
  assert.equal(affectedSurfaces({ ...f, changedFiles: ['components/Nav.tsx'] }), 'all');
  assert.equal(affectedSurfaces({ ...f, changedFiles: ['pages/_app.tsx'] }), 'all');
  assert.deepEqual(explainedAffectedSurfaces({ ...f, changedFiles: ['components/Nav.tsx'] }), {
    result: 'all',
    reason:
      'components/Nav.tsx reaches pages/_app.tsx, a conventional wrapper and the entry of surface preview, which can render around every page without a page importing it, so every surface is re-captured',
  });
  assert.deepEqual(explainedAffectedSurfaces({ ...f, changedFiles: ['pages/_app.tsx'] }), {
    result: 'all',
    reason:
      'pages/_app.tsx is a conventional wrapper and the entry of surface preview, which can render around every page without a page importing it, so every surface is re-captured',
  });
});
test('a direct edit to an unimported pages/_app.tsx names the wrapper in its reason (#1518)', () => {
  // Next loads `_app` by convention, so no source file imports it and it is not a surface entry.
  const f = nextWithPreview();
  f.surfaces = { cart: 'pages/cart.tsx', products: 'pages/products.tsx' };
  assert.deepEqual(explainedAffectedSurfaces({ ...f, changedFiles: ['pages/_app.tsx'] }), {
    result: 'all',
    reason:
      'pages/_app.tsx is a conventional wrapper, which can render around every page without a page importing it, so every surface is re-captured',
  });
});
test('a change reaching only an ordinary page entry stays scoped beside an _app surface (#1518)', () => {
  const f = nextWithPreview();
  assert.deepEqual(sorted(affectedSurfaces({ ...f, changedFiles: ['components/Badge.tsx'] })), ['cart']);
  assert.deepEqual(sorted(affectedSurfaces({ ...f, changedFiles: ['pages/products.tsx'] })), ['products']);
  assert.deepEqual(sorted(affectedSurfaces({ ...f, changedFiles: ['styles/layout.css.ts'] })), ['cart']);
});
test('a renamed-away pages/_app.tsx that was a surface entry re-captures all (#1515, #1518)', () => {
  // The head: `_app` became a Frame that only Products imports, and the preview surface is dropped.
  const f = nextWithPreview();
  const readFile = f.readFile;
  f.readFile = (p) => (p === 'pages/_app.tsx' ? undefined : p === 'components/Frame.tsx' ? '' : readFile(p));
  f.files = [...f.files.filter((p) => p !== 'pages/_app.tsx'), 'components/Frame.tsx'];
  f.graph = [
    ...f.graph.filter((e) => e.from !== 'pages/_app.tsx'),
    { from: 'pages/products.tsx', to: 'components/Frame.tsx' },
    { from: 'components/Frame.tsx', to: 'components/Nav.tsx' },
  ];
  const changed = changedPathsFromNameStatus('R090\0pages/_app.tsx\0components/Frame.tsx\0');
  assert.deepEqual(changed, ['pages/_app.tsx', 'components/Frame.tsx']);
  // Cart lost the wrapper without importing anything that changed.
  assert.equal(
    affectedSurfaces({
      ...f,
      surfaces: { cart: 'pages/cart.tsx', products: 'pages/products.tsx' },
      changedFiles: changed,
    }),
    'all',
  );
  // With the stale preview surface still declared, the verdict is all too.
  assert.equal(affectedSurfaces({ ...f, changedFiles: changed }), 'all');
});
test('an SPA whose surface entry is src/App.tsx re-captures all for a change reaching App (#1518)', () => {
  // The cost the reference states: App wraps every route, so any change reaching App reaches them all.
  const f = withLayout('src/App.tsx');
  f.surfaces = { ...f.surfaces, app: 'src/App.tsx' };
  assert.equal(affectedSurfaces({ ...f, changedFiles: ['src/components/Nav.tsx'] }), 'all');
  assert.equal(affectedSurfaces({ ...f, changedFiles: ['src/App.tsx'] }), 'all');
  assert.match(
    explainedAffectedSurfaces({ ...f, changedFiles: ['src/components/Nav.tsx'] }).reason,
    /^src\/components\/Nav\.tsx reaches src\/App\.tsx, a conventional wrapper and the entry of surface app,/,
  );
  // A page-only change still stops at its page: App's surface re-captures because App imports the page.
  assert.deepEqual(sorted(affectedSurfaces({ ...f, changedFiles: ['src/widgets/Isolated.tsx'] })), ['app', 'pricing']);
});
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
    'src/themes/card-dark.tsx': 'export const color = "red";',
    'src/themes/Orphan.tsx': 'import "./card-dark.tsx";',
  };
  assert.deepEqual(
    sorted(
      affectedSurfaces({
        changedFiles: ['src/themes/card-dark.tsx'],
        surfaces: { home: 'src/pages/Home.tsx', settings: 'src/pages/Settings.tsx' },
        graph: [{ from: 'src/themes/Orphan.tsx', to: 'src/themes/card-dark.tsx' }],
        files: Object.keys(sources),
        readFile: (p) => sources[p],
      }),
    ),
    ['home'],
    'the resolved graph selects no surface; context recovery adds the home surface',
  );
});

test('describeUnboundedStyleChange keeps a file name with a line break on one line', () => {
  for (const separator of ['\n', '\r', '\u0085', '\u2028', '\u2029']) {
    const reason = describeUnboundedStyleChange(`src/a${separator}styleproof: all clear.module.css`);
    assert.doesNotMatch(reason, /[\n\r\u0085\u2028\u2029]/u, JSON.stringify(separator));
    const code = separator.charCodeAt(0).toString(16).padStart(4, '0');
    assert.ok(reason.startsWith(`src/a\\u${code}styleproof: all clear.module.css is treated as a CSS Module`), reason);
  }
});

// #1445: a changed file outside the capture root (`../shared/Theme.tsx`, as dependency-cruiser names it
// from a monorepo package) must never alias the package's own `shared/Theme.tsx`.
test('affectedSurfaces does not alias a file outside the root onto a file inside it', () => {
  const sources = {
    'src/pages/Home.tsx': "import { t } from '../../shared/Theme';\n",
    'src/pages/Pricing.tsx': "import { G } from '../../../shared/Theme';\n",
    'shared/Theme.tsx': 'export const t = 1;\n',
    '../shared/Theme.tsx':
      "import { createGlobalStyle } from 'styled-components';\nexport const G = createGlobalStyle`body { margin: 0 }`;\n",
  };
  const input = (changed) => ({
    changedFiles: [changed],
    surfaces: { home: 'src/pages/Home.tsx', pricing: 'src/pages/Pricing.tsx' },
    graph: [
      { from: 'src/pages/Home.tsx', to: 'shared/Theme.tsx' },
      { from: 'src/pages/Pricing.tsx', to: '../shared/Theme.tsx' },
    ],
    // The package's own file is listed first, so an alias would read it instead of the changed one.
    files: Object.keys(sources),
    readFile: (p) => {
      if (!(p in sources)) throw new Error(`unexpected read of ${p}`);
      return sources[p];
    },
  });
  assert.equal(affectedSurfaces(input('../shared/Theme.tsx')), 'all', 'the outside file adds a global style');
  assert.deepEqual([...affectedSurfaces(input('shared/Theme.tsx'))], ['home'], 'the inside file reaches only home');
  assert.equal(canonicalPath('../shared/./Theme.tsx'), '../shared/Theme.tsx');
  assert.equal(canonicalPath('src/../../shared/Theme.tsx'), '../shared/Theme.tsx');
  assert.equal(canonicalPath('src/pages/../Theme.tsx'), 'src/Theme.tsx');
});

test('affectedSurfaces fails closed on a computed import rooted above the root', () => {
  // In a package named `app`, import(`../${name}.ts`) with name = 'app/card' loads the package's own card.ts.
  const sources = {
    'home.ts': 'export const load = (name) => import(`../${name}.ts`);\n',
    'pricing.ts': "import './card';\n",
    'card.ts': 'export const card = 1;\n',
  };
  const verdict = affectedSurfaces({
    changedFiles: ['card.ts'],
    surfaces: { home: 'home.ts', pricing: 'pricing.ts' },
    graph: [{ from: 'pricing.ts', to: 'card.ts' }],
    files: Object.keys(sources),
    readFile: (p) => sources[p],
  });
  assert.equal(verdict, 'all');
});
