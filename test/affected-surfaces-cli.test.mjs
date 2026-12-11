import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkTmp, rmTmp } from './helpers.mjs';

// The CLI over affectedSurfaces — the packaged form of the selective-remap recipe
// (see selective-remap-recipe.test.mjs for the library-level proof). These tests
// drive the same committed dependency-cruiser fixture through the binary, so the
// CLI's input assembly (surface map, graph mapping, git diff) is what's on trial,
// not the graph logic itself.

const here = path.dirname(fileURLToPath(import.meta.url));
const AFFECTED = path.join(here, '..', 'bin', 'styleproof-affected.mjs');
const FIXTURE = path.join(here, 'fixtures', 'selective-remap');
const GRAPH = path.join(FIXTURE, 'graph.depcruise.json');

const SURFACES = {
  home: 'src/pages/Home.tsx',
  pricing: 'src/pages/Pricing.tsx',
  dashboard: 'src/pages/Dashboard.tsx',
};

function run(args, cwd = FIXTURE) {
  return spawnSync(process.execPath, [AFFECTED, ...args], { cwd, encoding: 'utf8' });
}

function withSurfacesFile(fn) {
  const dir = mkTmp('styleproof-affected-');
  try {
    const file = path.join(dir, 'surfaces.json');
    fs.writeFileSync(file, JSON.stringify(SURFACES));
    return fn(file);
  } finally {
    rmTmp(dir);
  }
}

test('styleproof-affected: a scoped change exits 0 and names re-capture vs reuse', () => {
  withSurfacesFile((surfaces) => {
    const res = run(['--graph', GRAPH, '--surfaces', surfaces, '--changed', 'src/components/Chart.tsx', '--json']);
    assert.equal(res.status, 0, res.stderr);
    const verdict = JSON.parse(res.stdout);
    assert.equal(verdict.verdict, 'scoped');
    assert.deepEqual(verdict.recapture, ['dashboard']);
    assert.deepEqual(verdict.reuse, ['home', 'pricing']);
    assert.match(res.stderr, /↻ dashboard \(re-capture/);
    assert.match(res.stderr, /✓ home \(reuse base map/);
  });
});

test('styleproof-affected: --changed re-captures all surfaces for a local-only CSS Module', () => {
  withSurfacesFile((surfaces) => {
    const res = run([
      '--graph',
      GRAPH,
      '--surfaces',
      surfaces,
      '--changed',
      'src/components/Chart.module.css',
      '--json',
    ]);
    assert.equal(res.status, 3, res.stderr);
    const verdict = JSON.parse(res.stdout);
    assert.equal(verdict.verdict, 'all');
    assert.deepEqual(verdict.recapture, ['dashboard', 'home', 'pricing']);
    assert.deepEqual(verdict.reuse, []);
    assert.match(verdict.reason, /Chart\.module\.css is treated as a CSS Module/);
    assert.match(res.stderr, /↻ dashboard \(re-capture/);
    assert.match(res.stderr, /↻ home \(re-capture/);
  });
});

test('styleproof-affected: a token/global change exits 3 (unbounded → re-capture all) with a reason', () => {
  withSurfacesFile((surfaces) => {
    const res = run(['--graph', GRAPH, '--surfaces', surfaces, '--changed', 'src/tokens.css', '--json']);
    assert.equal(res.status, 3, res.stderr);
    const verdict = JSON.parse(res.stdout);
    assert.equal(verdict.verdict, 'all');
    assert.deepEqual(verdict.recapture, ['dashboard', 'home', 'pricing']);
    assert.deepEqual(verdict.reuse, []);
    assert.match(verdict.reason, /src\/tokens\.css/);
    assert.match(res.stderr, /selective remap: OFF/);
  });
});

test('styleproof-affected: a :root rule after a comment in a CSS Module exits 3 (re-capture all)', () => {
  const dir = mkTmp('styleproof-affected-comment-');
  try {
    fs.cpSync(FIXTURE, dir, { recursive: true });
    fs.appendFileSync(
      path.join(dir, 'src/components/Chart.module.css'),
      '/* brand tokens */\n:root {\n  --brand: red;\n}\n',
    );
    const res = run(
      [
        '--graph',
        'graph.depcruise.json',
        ...Object.entries(SURFACES).flatMap(([k, p]) => ['--surface', `${k}=${p}`]),
        '--changed',
        'src/components/Chart.module.css',
        '--json',
      ],
      dir,
    );
    assert.equal(res.status, 3, res.stderr);
    const verdict = JSON.parse(res.stdout);
    assert.equal(verdict.verdict, 'all');
    assert.deepEqual(verdict.recapture, ['dashboard', 'home', 'pricing']);
    assert.deepEqual(verdict.reuse, []);
    assert.match(verdict.reason, /Chart\.module\.css/);
  } finally {
    rmTmp(dir);
  }
});

test('styleproof-affected: a global rule followed by a comment in a CSS Module exits 3 (re-capture all)', () => {
  const dir = mkTmp('styleproof-affected-trailing-comment-');
  try {
    fs.cpSync(FIXTURE, dir, { recursive: true });
    fs.appendFileSync(
      path.join(dir, 'src/components/Chart.module.css'),
      '/* reset */ body/* note */ {\n  color: red;\n}\n',
    );
    const res = run(
      [
        '--graph',
        'graph.depcruise.json',
        ...Object.entries(SURFACES).flatMap(([k, p]) => ['--surface', `${k}=${p}`]),
        '--changed',
        'src/components/Chart.module.css',
        '--json',
      ],
      dir,
    );
    assert.equal(res.status, 3, res.stderr);
    const verdict = JSON.parse(res.stdout);
    assert.equal(verdict.verdict, 'all');
    assert.deepEqual(verdict.recapture, ['dashboard', 'home', 'pricing']);
    assert.deepEqual(verdict.reuse, []);
    assert.match(verdict.reason, /Chart\.module\.css/);
  } finally {
    rmTmp(dir);
  }
});

test('styleproof-affected: an unscoped <style> change in a .vue component exits 3 (re-capture all)', () => {
  const dir = mkTmp('styleproof-affected-vue-');
  try {
    fs.mkdirSync(path.join(dir, 'src', 'components'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'src/components/Widget.vue'),
      '<template><div class="panel">widget</div></template>\n<style>\n.panel { padding: 24px; }\n</style>\n',
    );
    const modules = [
      { source: 'src/pages/Home.vue', dependencies: [{ resolved: 'src/components/Widget.vue', dynamic: false }] },
      { source: 'src/pages/Settings.vue', dependencies: [] },
      { source: 'src/components/Widget.vue', dependencies: [] },
    ];
    fs.writeFileSync(path.join(dir, 'graph.json'), JSON.stringify({ modules }));
    const res = run(
      [
        '--graph',
        'graph.json',
        '--surface',
        'home=src/pages/Home.vue',
        '--surface',
        'settings=src/pages/Settings.vue',
        '--changed',
        'src/components/Widget.vue',
        '--json',
      ],
      dir,
    );
    assert.equal(res.status, 3, res.stderr);
    const verdict = JSON.parse(res.stdout);
    assert.equal(verdict.verdict, 'all');
    assert.deepEqual(verdict.recapture, ['home', 'settings']);
    assert.deepEqual(verdict.reuse, []);
    assert.match(verdict.reason, /Widget\.vue/);
  } finally {
    rmTmp(dir);
  }
});

test('styleproof-affected: context-only styles and CSS assets never reuse an unrelated surface', () => {
  const dir = mkTmp('styleproof-affected-context-');
  const sources = {
    'src/pages/Home.tsx': 'const Theme = import(`../themes/card-${name}`);',
    'src/pages/Settings.tsx': 'import "../styles/settings.css";',
    'src/styles/settings.css':
      '.panel { background-image: url("../themes/card-bg.svg"); }\n' +
      '@font-face { font-family: Inter; src: url("../themes/card-font.woff2") format("woff2"); }',
    'src/themes/card-dark.tsx': 'export const style = { color: "red" };',
    'src/themes/card-dark.module.css': '.card { color: red; }',
    'src/themes/card-bg.svg': '<svg/>',
    'src/themes/card-font.woff2': '',
  };
  try {
    for (const [file, text] of Object.entries(sources)) {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      fs.writeFileSync(path.join(dir, file), text);
    }
    for (const changed of Object.keys(sources).filter((file) => file.startsWith('src/themes/'))) {
      for (const ignoredImporter of [false, true]) {
        const modules = Object.keys(sources).map((source) => ({
          source,
          dependencies: source === 'src/pages/Settings.tsx' ? [{ resolved: 'src/styles/settings.css' }] : [],
        }));
        if (ignoredImporter) {
          modules.push({ source: 'node_modules/pkg/index.js', dependencies: [{ resolved: changed }] });
        }
        fs.writeFileSync(path.join(dir, 'graph.json'), JSON.stringify({ modules }));
        const res = run(
          [
            '--graph',
            'graph.json',
            '--surface',
            'home=src/pages/Home.tsx',
            '--surface',
            'settings=src/pages/Settings.tsx',
            '--changed',
            changed,
            '--json',
          ],
          dir,
        );
        assert.equal(res.status, 3, `${changed}, ignored importer: ${ignoredImporter}\n${res.stderr}`);
        const verdict = JSON.parse(res.stdout);
        assert.equal(verdict.verdict, 'all');
        assert.deepEqual(verdict.recapture, ['home', 'settings']);
        assert.deepEqual(verdict.reuse, []);
        assert.match(res.stderr, /selective remap: OFF/);
      }
    }
  } finally {
    rmTmp(dir);
  }
});

test('styleproof-affected: inline --surface entries work without a surfaces file', () => {
  const res = run([
    '--graph',
    GRAPH,
    ...Object.entries(SURFACES).flatMap(([k, p]) => ['--surface', `${k}=${p}`]),
    '--changed',
    'src/components/Hero.tsx',
  ]);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /↻ home \(re-capture/); // Hero is imported only by Home
  assert.match(res.stdout, /✓ pricing \(reuse base map/);
});

test('styleproof-affected: --base re-captures all surfaces for a local-only CSS Module edit', () => {
  const repo = mkTmp('styleproof-affected-git-');
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  try {
    fs.cpSync(FIXTURE, repo, { recursive: true });
    fs.writeFileSync(path.join(repo, 'surfaces.json'), JSON.stringify(SURFACES));
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'a@b.c');
    git('config', 'user.name', 'test');
    git('add', '-A');
    git('commit', '-q', '-m', 'base');
    fs.appendFileSync(path.join(repo, 'src/components/Chart.module.css'), '.chart{margin:1px}\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'restyle chart');

    const res = run(
      ['--graph', 'graph.depcruise.json', '--surfaces', 'surfaces.json', '--base', 'main~1', '--json'],
      repo,
    );
    assert.equal(res.status, 3, res.stderr);
    const verdict = JSON.parse(res.stdout);
    assert.deepEqual(verdict.reuse, []);
    assert.deepEqual(verdict.changed, ['src/components/Chart.module.css']);
    assert.deepEqual(verdict.recapture, ['dashboard', 'home', 'pricing']);
  } finally {
    rmTmp(repo);
  }
});

test('styleproof-affected: --base sees a shared CSS Module outside --root even with diff.relative', () => {
  const repo = mkTmp('styleproof-affected-git-');
  const app = path.join(repo, 'app');
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  try {
    fs.cpSync(FIXTURE, app, { recursive: true });
    fs.writeFileSync(path.join(app, 'surfaces.json'), JSON.stringify(SURFACES));
    fs.mkdirSync(path.join(repo, 'shared'));
    fs.writeFileSync(path.join(repo, 'shared/Tokens.module.css'), '.token{color:red}\n');
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'a@b.c');
    git('config', 'user.name', 'test');
    git('config', 'diff.relative', 'true');
    git('add', '-A');
    git('commit', '-q', '-m', 'base');
    fs.appendFileSync(path.join(repo, 'shared/Tokens.module.css'), 'h1{margin:1px}\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'restyle shared tokens');

    const res = run(
      ['--graph', 'graph.depcruise.json', '--surfaces', 'surfaces.json', '--base', 'main~1', '--json'],
      app,
    );
    assert.equal(res.status, 3, res.stderr);
    assert.deepEqual(JSON.parse(res.stdout).reuse, []);
  } finally {
    rmTmp(repo);
  }
});

test('styleproof-affected: --base re-captures all surfaces when a CSS Module is renamed away', () => {
  const repo = mkTmp('styleproof-affected-rename-');
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  try {
    fs.cpSync(FIXTURE, repo, { recursive: true });
    fs.writeFileSync(path.join(repo, 'surfaces.json'), JSON.stringify(SURFACES));
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'a@b.c');
    git('config', 'user.name', 'test');
    git('add', '-A');
    git('commit', '-q', '-m', 'base');
    // The module becomes raw text an importer still loads: git reports only the rename's destination.
    git('mv', 'src/components/Chart.module.css', 'src/components/Chart.txt');
    const graphFile = path.join(repo, 'graph.depcruise.json');
    fs.writeFileSync(graphFile, fs.readFileSync(graphFile, 'utf8').replaceAll('Chart.module.css', 'Chart.txt'));
    git('add', '-A');
    git('commit', '-q', '-m', 'load chart styles as text');

    const res = run(
      ['--graph', 'graph.depcruise.json', '--surfaces', 'surfaces.json', '--base', 'main~1', '--json'],
      repo,
    );
    assert.equal(res.status, 3, res.stderr);
    const verdict = JSON.parse(res.stdout);
    assert.ok(verdict.changed.includes('src/components/Chart.module.css'), verdict.changed.join(', '));
    assert.deepEqual(verdict.reuse, []);
  } finally {
    rmTmp(repo);
  }
});

test('styleproof-affected: --base keeps a code-only rename selective and names the CSS Module that forces all', () => {
  const repo = mkTmp('styleproof-affected-code-rename-');
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  try {
    fs.cpSync(FIXTURE, repo, { recursive: true });
    fs.writeFileSync(path.join(repo, 'surfaces.json'), JSON.stringify(SURFACES));
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'a@b.c');
    git('config', 'user.name', 'test');
    git('add', '-A');
    git('commit', '-q', '-m', 'base');
    git('mv', 'src/components/Chart.tsx', 'src/components/ChartView.tsx');
    const graphFile = path.join(repo, 'graph.depcruise.json');
    fs.writeFileSync(graphFile, fs.readFileSync(graphFile, 'utf8').replaceAll('Chart.tsx', 'ChartView.tsx'));
    // The graph is regenerated outside git, as CI does; only the source rename is committed.
    git('add', 'src');
    git('commit', '-q', '-m', 'rename chart');

    const args = ['--graph', 'graph.depcruise.json', '--surfaces', 'surfaces.json', '--base', 'main~1', '--json'];
    const renamed = run(args, repo);
    assert.equal(renamed.status, 0, renamed.stderr);
    assert.deepEqual(JSON.parse(renamed.stdout).recapture, ['dashboard']);

    // A module change alongside an unrelated asset names the module, not the asset.
    fs.writeFileSync(path.join(repo, 'src/components/a.svg'), '<svg/>');
    fs.appendFileSync(path.join(repo, 'src/components/Hero.module.css'), '.hero{margin:1px}\n');
    git('add', 'src');
    git('commit', '-q', '-m', 'module and asset');
    const mixed = run(
      ['--graph', 'graph.depcruise.json', '--surfaces', 'surfaces.json', '--base', 'main~1', '--json'],
      repo,
    );
    assert.equal(mixed.status, 3, mixed.stderr);
    assert.match(JSON.parse(mixed.stdout).reason, /Hero\.module\.css is treated as a CSS Module/);
  } finally {
    rmTmp(repo);
  }
});

// #1446: a --base verdict is trusted only when everything it reads is committed, inside --root,
// read under its own name and declared in plain data. Anything else re-captures every surface.
function withBaseRepo(prefix, fn) {
  const repo = mkTmp(prefix);
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  try {
    fs.cpSync(FIXTURE, repo, { recursive: true });
    fs.writeFileSync(path.join(repo, 'surfaces.json'), JSON.stringify(SURFACES));
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'a@b.c');
    git('config', 'user.name', 'test');
    git('add', '-A');
    git('commit', '-q', '-m', 'base');
    git('commit', '-q', '--allow-empty', '-m', 'head');
    const verdict = (args = ['--surfaces', 'surfaces.json'], env = {}) => {
      const res = spawnSync(
        process.execPath,
        [AFFECTED, '--graph', 'graph.depcruise.json', ...args, '--base', 'main~1', '--json'],
        { cwd: repo, encoding: 'utf8', env: { ...process.env, ...env } },
      );
      return { status: res.status, stderr: res.stderr, ...JSON.parse(res.stdout || '{}') };
    };
    fn({ repo, git, verdict });
  } finally {
    rmTmp(repo);
  }
}

/** Add `from → to` edges to the fixture graph and write it back. */
function addEdges(repo, edges, file = 'graph.depcruise.json') {
  const graph = JSON.parse(fs.readFileSync(path.join(repo, 'graph.depcruise.json'), 'utf8'));
  for (const [from, to] of edges) {
    let mod = graph.modules.find((m) => m.source === from);
    if (!mod) graph.modules.push((mod = { source: from, dependencies: [] }));
    mod.dependencies.push({ resolved: to, dynamic: false });
    if (!graph.modules.some((m) => m.source === to)) graph.modules.push({ source: to, dependencies: [] });
  }
  fs.writeFileSync(path.join(repo, file), JSON.stringify(graph));
}

const GLOBAL_HERO = [
  "import { createGlobalStyle } from 'styled-components';",
  "import styles from './Hero.module.css';",
  '',
  'export const Global = createGlobalStyle`body { margin: 0 }`;',
  '',
  'export function Hero() {',
  '  return <section className={styles.hero}>hero</section>;',
  '}',
  '',
].join('\n');

const UNCOMMITTED = 'so a capture would read files this comparison does not list';

test('styleproof-affected: --base re-captures all when a global style edit is not committed yet', () => {
  withBaseRepo('styleproof-affected-uncommitted-', ({ repo, verdict }) => {
    fs.writeFileSync(path.join(repo, 'src/components/Hero.tsx'), GLOBAL_HERO);
    const res = verdict();
    assert.equal(res.status, 3, res.stderr);
    assert.deepEqual(res.reuse, []);
    assert.equal(res.reason, `src/components/Hero.tsx has uncommitted changes, ${UNCOMMITTED}`);
  });
});

test('styleproof-affected: --base re-captures all when any file is untracked', () => {
  withBaseRepo('styleproof-affected-untracked-', ({ repo, verdict }) => {
    // A new asset a page fetches at run time is not in the graph, so any untracked file counts.
    fs.mkdirSync(path.join(repo, 'public'));
    fs.writeFileSync(path.join(repo, 'public/theme.json'), '{"brand":"purple"}\n');
    const res = verdict();
    assert.equal(res.status, 3, res.stderr);
    assert.equal(res.reason, `public/theme.json is not tracked, ${UNCOMMITTED}`);
  });
});

test('styleproof-affected: --base re-captures all when a file is only removed from the index', () => {
  withBaseRepo('styleproof-affected-uncached-', ({ git, verdict }) => {
    git('rm', '-q', '--cached', 'src/components/Chart.tsx');
    const res = verdict();
    assert.equal(res.status, 3, res.stderr);
    assert.equal(res.reason, `src/components/Chart.tsx has uncommitted changes, ${UNCOMMITTED}`);
  });
});

test('styleproof-affected: --base re-captures all when a submodule has an uncommitted edit', () => {
  withBaseRepo('styleproof-affected-submodule-', ({ repo, git, verdict }) => {
    const sub = mkTmp('styleproof-affected-submodule-src-');
    try {
      const subGit = (...args) => execFileSync('git', args, { cwd: sub, stdio: 'pipe' });
      subGit('init', '-q', '-b', 'main');
      subGit('config', 'user.email', 'a@b.c');
      subGit('config', 'user.name', 'test');
      fs.writeFileSync(path.join(sub, 'theme.css'), 'body { color: black; }\n');
      subGit('add', '-A');
      subGit('commit', '-q', '-m', 'theme');
      git('-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub, 'theme');
      git('config', 'submodule.theme.ignore', 'dirty');
      git('commit', '-q', '-m', 'add theme');
      git('commit', '-q', '--allow-empty', '-m', 'head');
      fs.writeFileSync(path.join(repo, 'theme/theme.css'), 'body { color: red; }\n');
      const res = verdict();
      assert.equal(res.status, 3, res.stderr);
      assert.equal(res.reason, `theme has uncommitted changes, ${UNCOMMITTED}`);
    } finally {
      rmTmp(sub);
    }
  });
});

// The documented recipe: a regenerated, untracked graph and the JSON verdict redirected to a file
// inside the repository, which the shell creates before the command starts.
function recipe(repo) {
  fs.copyFileSync(path.join(repo, 'graph.depcruise.json'), path.join(repo, 'dc.json'));
  const out = fs.openSync(path.join(repo, 'verdict.json'), 'w');
  try {
    const res = spawnSync(
      process.execPath,
      [AFFECTED, '--graph', 'dc.json', '--surfaces', 'surfaces.json', '--base', 'main~1', '--json'],
      { cwd: repo, encoding: 'utf8', stdio: ['ignore', out, 'pipe'] },
    );
    return {
      status: res.status,
      stderr: res.stderr,
      ...JSON.parse(fs.readFileSync(path.join(repo, 'verdict.json'), 'utf8') || '{}'),
    };
  } finally {
    fs.closeSync(out);
    fs.rmSync(path.join(repo, 'dc.json'));
    fs.rmSync(path.join(repo, 'verdict.json'));
  }
}

test('styleproof-affected: the documented recipe stays scoped with its graph and verdict in the repository', () => {
  withBaseRepo('styleproof-affected-recipe-', ({ repo, git }) => {
    const clean = recipe(repo);
    assert.equal(clean.status, 0, clean.stderr);
    assert.deepEqual(clean.changed, []);
    assert.deepEqual(clean.recapture, []);

    fs.appendFileSync(path.join(repo, 'src/components/Chart.tsx'), '\nexport const tick = 1;\n');
    git('commit', '-q', '-am', 'chart');
    const res = recipe(repo);
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(res.changed, ['src/components/Chart.tsx']);
    assert.deepEqual(res.recapture, ['dashboard']);
  });
});

test('styleproof-affected: a tracked graph regenerated before the run stays scoped, also outside --root', () => {
  withBaseRepo('styleproof-affected-graph-regenerated-', ({ repo, git }) => {
    // The repository tracks an older graph at its top; the package is app/.
    const app = path.join(repo, 'app');
    fs.mkdirSync(app);
    for (const entry of ['src', 'surfaces.json']) fs.renameSync(path.join(repo, entry), path.join(app, entry));
    fs.writeFileSync(path.join(repo, 'graph.json'), '{"modules":[]}\n');
    fs.rmSync(path.join(repo, 'graph.depcruise.json'));
    git('add', '-A');
    git('commit', '-q', '--amend', '-m', 'head');
    git('commit', '-q', '--allow-empty', '-m', 'head 2');
    fs.copyFileSync(path.join(FIXTURE, 'graph.depcruise.json'), path.join(repo, 'graph.json'));
    const res = run(['--graph', '../graph.json', '--surfaces', 'surfaces.json', '--base', 'main~1', '--json'], app);
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(JSON.parse(res.stdout).changed, []);
  });
});

test('styleproof-affected: a regenerated graph that a page reads is an uncommitted change', () => {
  withBaseRepo('styleproof-affected-graph-input-', ({ repo, git, verdict }) => {
    addEdges(repo, [['src/pages/Home.tsx', 'graph.depcruise.json']]);
    git('commit', '-q', '-am', 'home reads the graph');
    git('commit', '-q', '--allow-empty', '-m', 'head 2');
    fs.appendFileSync(path.join(repo, 'graph.depcruise.json'), '\n');
    const res = verdict();
    assert.equal(res.status, 3, res.stderr);
    assert.equal(res.reason, `graph.depcruise.json has uncommitted changes, ${UNCOMMITTED}`);
  });
});

test('styleproof-affected: a file moved onto the --graph path is an uncommitted change', () => {
  withBaseRepo('styleproof-affected-rename-onto-graph-', ({ repo, git }) => {
    // Home reads src/data.json, whose bytes happen to be a valid graph; it is moved to dc.json.
    addEdges(repo, [['src/pages/Home.tsx', 'src/data.json']], 'src/data.json');
    git('add', '-A');
    git('commit', '-q', '--amend', '-m', 'head');
    git('commit', '-q', '--allow-empty', '-m', 'head 2');
    git('mv', 'src/data.json', 'dc.json');
    const res = run(['--graph', 'dc.json', '--surfaces', 'surfaces.json', '--base', 'main~1', '--json'], repo);
    assert.equal(res.status, 3, res.stderr);
    assert.equal(JSON.parse(res.stdout).reason, `src/data.json has uncommitted changes, ${UNCOMMITTED}`);
  });
});

test('styleproof-affected: an untracked verdict file is allowed only when it is this run’s own output', () => {
  withBaseRepo('styleproof-affected-own-output-', ({ repo, verdict }) => {
    fs.writeFileSync(path.join(repo, 'verdict.json'), '{}\n');
    const res = verdict();
    assert.equal(res.status, 3, res.stderr);
    assert.equal(res.reason, `verdict.json is not tracked, ${UNCOMMITTED}`);
  });
});

test('styleproof-affected: a committed change outside --root re-captures all', () => {
  withBaseRepo('styleproof-affected-outside-', ({ repo, git }) => {
    const app = path.join(repo, 'app');
    fs.mkdirSync(app);
    for (const entry of ['src', 'surfaces.json', 'graph.depcruise.json'])
      fs.renameSync(path.join(repo, entry), path.join(app, entry));
    fs.writeFileSync(path.join(repo, 'NOTES.md'), 'notes\n');
    git('add', '-A');
    git('commit', '-q', '--amend', '-m', 'head');
    fs.appendFileSync(path.join(repo, 'NOTES.md'), 'more\n');
    git('commit', '-q', '-am', 'notes');
    const res = run(
      ['--graph', 'graph.depcruise.json', '--surfaces', 'surfaces.json', '--base', 'main~1', '--json'],
      app,
    );
    assert.equal(res.status, 3, res.stderr);
    assert.equal(
      JSON.parse(res.stdout).reason,
      'NOTES.md changed outside the capture root, so the graph cannot place it',
    );
  });
});

test('styleproof-affected: --root outside the worktree Git reports re-captures all', () => {
  withBaseRepo('styleproof-affected-root-outside-git-', ({ repo, verdict }) => {
    fs.mkdirSync(path.join(repo, 'other'));
    const res = verdict(['--surfaces', 'surfaces.json'], {
      GIT_DIR: path.join(repo, '.git'),
      GIT_WORK_TREE: path.join(repo, 'other'),
    });
    assert.equal(res.status, 3, res.stderr);
    assert.equal(res.reason, 'the capture root is outside the Git worktree, so changed paths cannot be placed in it');
  });
});

test('styleproof-affected: a committed symlink change re-captures all', { skip: process.platform === 'win32' }, () => {
  withBaseRepo('styleproof-affected-symlink-', ({ repo, git, verdict }) => {
    fs.symlinkSync('components', path.join(repo, 'src/parts'));
    git('add', '-A');
    git('commit', '-q', '--amend', '-m', 'head');
    fs.rmSync(path.join(repo, 'src/parts'));
    fs.symlinkSync('pages', path.join(repo, 'src/parts'));
    git('commit', '-q', '-am', 'repoint');
    const res = verdict();
    assert.equal(res.status, 3, res.stderr);
    assert.equal(res.reason, 'src/parts is a symlink that changed, so it may redirect what a page reads');
  });
});

test(
  'styleproof-affected: a file a page reads through a symlink re-captures all',
  { skip: process.platform === 'win32' },
  () => {
    withBaseRepo('styleproof-affected-aliased-', ({ repo, git, verdict }) => {
      // Dashboard imports viewer-data.json, a link to data.json, which Pricing imports by name.
      fs.writeFileSync(path.join(repo, 'src/data.json'), '{"rows":1}\n');
      fs.symlinkSync('data.json', path.join(repo, 'src/viewer-data.json'));
      addEdges(repo, [
        ['src/pages/Pricing.tsx', 'src/data.json'],
        ['src/pages/Dashboard.tsx', 'src/viewer-data.json'],
      ]);
      git('add', '-A');
      git('commit', '-q', '--amend', '-m', 'head');
      fs.writeFileSync(path.join(repo, 'src/data.json'), '{"rows":2}\n');
      git('commit', '-q', '-am', 'more rows');
      const res = verdict();
      assert.equal(res.status, 3, res.stderr);
      assert.equal(
        res.reason,
        'src/viewer-data.json is read through a symlink, so a change may reach it under another name',
      );
    });
  },
);

test('styleproof-affected: a committed change to the surfaces map re-captures all, even when a page imports it', () => {
  withBaseRepo('styleproof-affected-surfaces-changed-', ({ repo, git, verdict }) => {
    addEdges(repo, [['src/pages/Dashboard.tsx', 'surfaces.json']]);
    git('commit', '-q', '-am', 'dashboard reads the map');
    fs.writeFileSync(
      path.join(repo, 'surfaces.json'),
      JSON.stringify({ ...SURFACES, home: 'src/pages/Dashboard.tsx' }),
    );
    git('commit', '-q', '-am', 'remap home');
    const res = verdict();
    assert.equal(res.status, 3, res.stderr);
    assert.equal(res.reason, 'surfaces.json changed, so a capture key may name a different page');
  });
});

test('styleproof-affected: a surfaces map that is not tracked re-captures all, even when ignored', () => {
  withBaseRepo('styleproof-affected-surfaces-untracked-', ({ repo, git, verdict }) => {
    // Generated in CI and ignored, so it has no base version to compare.
    fs.writeFileSync(path.join(repo, '.gitignore'), 'styleproof.surfaces.json\n');
    git('add', '.gitignore');
    git('commit', '-q', '--amend', '-m', 'head');
    fs.writeFileSync(path.join(repo, 'styleproof.surfaces.json'), JSON.stringify(SURFACES));
    const res = verdict(['--surfaces', 'styleproof.surfaces.json']);
    assert.equal(res.status, 3, res.stderr);
    assert.equal(res.reason, 'styleproof.surfaces.json is not tracked, so its base version cannot be compared');
  });
});

test(
  'styleproof-affected: a surfaces map read through a symlink re-captures all',
  { skip: process.platform === 'win32' },
  () => {
    withBaseRepo('styleproof-affected-surfaces-link-', ({ repo, git, verdict }) => {
      fs.symlinkSync('surfaces.json', path.join(repo, 'map.json'));
      git('add', '-A');
      git('commit', '-q', '--amend', '-m', 'head');
      git('commit', '-q', '--allow-empty', '-m', 'head 2');
      const res = verdict(['--surfaces', 'map.json']);
      assert.equal(res.status, 3, res.stderr);
      assert.equal(res.reason, 'map.json is a symlink, so the surfaces map may be another file');
    });
  },
);

for (const [what, declared] of [
  ['an inline surfaces map', SURFACES],
  ['a surfaces path', 'surfaces.json'],
])
  test(`styleproof-affected: ${what} from a config that runs code re-captures all and names the fix`, () => {
    withBaseRepo('styleproof-affected-config-code-', ({ repo, git, verdict }) => {
      fs.writeFileSync(
        path.join(repo, 'styleproof.config.mjs'),
        `export default { affected: { surfaces: ${JSON.stringify(declared)} } };\n`,
      );
      git('add', '-A');
      git('commit', '-q', '--amend', '-m', 'head');
      git('commit', '-q', '--allow-empty', '-m', 'head 2');
      const res = verdict([]);
      assert.equal(res.status, 3, res.stderr);
      assert.equal(
        res.reason,
        'styleproof.config.mjs runs code, so selective remap cannot trust its affected.surfaces; move the affected block from styleproof.config.mjs to styleproof.affected.json',
      );
    });
  });

test('styleproof-affected: styleproof.affected.json beside a config that runs code runs bare and stays scoped', () => {
  withBaseRepo('styleproof-affected-settings-file-', ({ repo, git }) => {
    fs.writeFileSync(
      path.join(repo, 'styleproof.affected.json'),
      JSON.stringify({ surfaces: 'surfaces.json', graph: 'graph.depcruise.json', base: 'main~1' }),
    );
    fs.writeFileSync(path.join(repo, 'styleproof.config.mjs'), 'export default { blocking: true };\n');
    git('add', '-A');
    git('commit', '-q', '--amend', '-m', 'head');
    git('commit', '-q', '--allow-empty', '-m', 'head 2');
    const res = spawnSync(process.execPath, [AFFECTED, '--json'], { cwd: repo, encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(JSON.parse(res.stdout).verdict, 'scoped');
  });
});

test('styleproof-affected: a malformed styleproof.config.json is a usage error', () => {
  withBaseRepo('styleproof-affected-bad-config-', ({ repo }) => {
    fs.writeFileSync(path.join(repo, 'styleproof.config.json'), '{ not json');
    const res = spawnSync(process.execPath, [AFFECTED, '--base', 'main~1', '--json'], { cwd: repo, encoding: 'utf8' });
    assert.equal(res.status, 2, res.stderr);
    assert.match(res.stderr, /styleproof-affected/);
  });
});

test(
  'styleproof-affected: a base from a symlinked styleproof.config.json re-captures all (#1498)',
  { skip: process.platform === 'win32' },
  () => {
    withBaseRepo('styleproof-affected-config-json-link-', ({ repo, git }) => {
      // The map comes from --surfaces; the base comes from styleproof.config.json, a link outside the checkout.
      const outside = `${repo}-shared-config.json`;
      fs.writeFileSync(outside, JSON.stringify({ affected: { base: 'main~1' } }));
      fs.symlinkSync(outside, path.join(repo, 'styleproof.config.json'));
      git('add', '-A');
      git('commit', '-q', '--amend', '-m', 'head');
      git('commit', '-q', '--allow-empty', '-m', 'head 2');
      try {
        const res = spawnSync(
          process.execPath,
          [AFFECTED, '--graph', 'graph.depcruise.json', '--surfaces', 'surfaces.json', '--json'],
          { cwd: repo, encoding: 'utf8' },
        );
        assert.equal(res.status, 3, res.stderr);
        assert.equal(
          JSON.parse(res.stdout).reason,
          'styleproof.config.json is a symlink, so the selective-remap settings may be another file',
        );
      } finally {
        fs.rmSync(outside, { force: true });
      }
    });
  },
);

test('styleproof-affected: --base re-captures all when the graph has an unresolved import (#1508)', () => {
  withBaseRepo('styleproof-affected-unresolved-', ({ repo, git, verdict }) => {
    const file = path.join(repo, 'graph.depcruise.json');
    const graph = JSON.parse(fs.readFileSync(file, 'utf8'));
    const from = graph.modules[0].source;
    (graph.modules[0].dependencies ??= []).push({ resolved: '@/lib/x', couldNotResolve: true });
    graph.modules.push({ source: '@/lib/x', couldNotResolve: true, dependencies: [] });
    fs.writeFileSync(file, JSON.stringify(graph));
    git('add', '-A');
    git('commit', '-q', '--amend', '-m', 'head');
    git('commit', '-q', '--allow-empty', '-m', 'head 2');
    const res = verdict();
    assert.equal(res.status, 3, res.stderr);
    assert.equal(
      res.reason,
      `${from} imports @/lib/x, which the graph could not resolve, so a page may reach a changed file through it unseen; every surface is re-captured while it stays unresolved. If it is a path alias, give dependency-cruiser your tsConfig or webpackConfig; a bundler virtual module or a URL never resolves`,
    );
  });
});

test('styleproof-affected: flags override what a config that runs code supplies', () => {
  withBaseRepo('styleproof-affected-flags-over-code-', ({ repo, git, verdict }) => {
    fs.writeFileSync(
      path.join(repo, 'styleproof.config.mjs'),
      "export default { affected: { surfaces: 'other.json', graph: 'other.json', base: 'main' } };\n",
    );
    git('add', '-A');
    git('commit', '-q', '--amend', '-m', 'head');
    git('commit', '-q', '--allow-empty', '-m', 'head 2');
    const res = verdict();
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.verdict, 'scoped');
  });
});

test(
  'styleproof-affected: affected.graph through link/.. reads the graph the operating system opens',
  { skip: process.platform === 'win32' },
  () => {
    withBaseRepo('styleproof-affected-config-graph-climb-', ({ repo, git }) => {
      // `link/../graph.depcruise.json` opens `packages/graph.depcruise.json`; the top one is not a graph.
      fs.mkdirSync(path.join(repo, 'packages/sub'), { recursive: true });
      fs.renameSync(path.join(repo, 'graph.depcruise.json'), path.join(repo, 'packages/graph.depcruise.json'));
      fs.writeFileSync(path.join(repo, 'graph.depcruise.json'), JSON.stringify({ note: 'not a graph' }));
      fs.symlinkSync('packages/sub', path.join(repo, 'link'));
      fs.writeFileSync(
        path.join(repo, 'styleproof.config.json'),
        JSON.stringify({ affected: { graph: 'link/../graph.depcruise.json', surfaces: 'surfaces.json' } }),
      );
      git('add', '-A');
      git('commit', '-q', '--amend', '-m', 'head');
      git('commit', '-q', '--allow-empty', '-m', 'head 2');
      const res = spawnSync(process.execPath, [AFFECTED, '--base', 'main~1', '--json'], {
        cwd: repo,
        encoding: 'utf8',
      });
      assert.equal(res.status, 0, res.stderr);
      assert.equal(JSON.parse(res.stdout).verdict, 'scoped');
    });
  },
);

test('styleproof-affected: a changed affected.surfaces map in styleproof.config.json re-captures all', () => {
  withBaseRepo('styleproof-affected-config-json-', ({ repo, git, verdict }) => {
    const config = (surfaces) => JSON.stringify({ affected: { surfaces } });
    fs.writeFileSync(path.join(repo, 'styleproof.config.json'), config(SURFACES));
    git('add', '-A');
    git('commit', '-q', '--amend', '-m', 'head');
    git('commit', '-q', '--allow-empty', '-m', 'head 2');
    const clean = verdict([]);
    assert.equal(clean.status, 0, clean.stderr);
    fs.writeFileSync(
      path.join(repo, 'styleproof.config.json'),
      config({ ...SURFACES, home: 'src/pages/Dashboard.tsx' }),
    );
    git('commit', '-q', '-am', 'remap home');
    const res = verdict([]);
    assert.equal(res.status, 3, res.stderr);
    assert.equal(res.reason, 'styleproof.config.json changed, so a capture key may name a different page');
  });
});

test('styleproof-affected: a StyleProof config added, removed or renamed re-captures all', () => {
  withBaseRepo('styleproof-affected-config-renamed-', ({ repo, git, verdict }) => {
    fs.writeFileSync(path.join(repo, 'styleproof.config.ts'), 'export default {};\n');
    git('add', '-A');
    git('commit', '-q', '--amend', '-m', 'head');
    git('mv', 'styleproof.config.ts', 'src/settings.ts');
    git('commit', '-q', '-m', 'move the config away');
    const res = verdict();
    assert.equal(res.status, 3, res.stderr);
    assert.equal(res.reason, 'styleproof.config.ts changed, so the settings this run uses may differ');
  });
});

test('styleproof-affected: a regenerated graph that also holds the surfaces map is an uncommitted change', () => {
  withBaseRepo('styleproof-affected-graph-is-config-', ({ repo, git }) => {
    // styleproof.config.json holds the graph's modules, the surfaces map, and names itself as the graph.
    const graph = JSON.parse(fs.readFileSync(path.join(repo, 'graph.depcruise.json'), 'utf8'));
    const config = (surfaces) =>
      JSON.stringify({ modules: graph.modules, affected: { graph: 'styleproof.config.json', surfaces } });
    fs.writeFileSync(path.join(repo, 'styleproof.config.json'), config(SURFACES));
    git('add', '-A');
    git('commit', '-q', '--amend', '-m', 'head');
    git('commit', '-q', '--allow-empty', '-m', 'head 2');
    fs.writeFileSync(
      path.join(repo, 'styleproof.config.json'),
      config({ ...SURFACES, home: 'src/pages/Dashboard.tsx' }),
    );
    const res = spawnSync(process.execPath, [AFFECTED, '--base', 'main~1', '--json'], { cwd: repo, encoding: 'utf8' });
    assert.equal(res.status, 3, res.stderr);
    assert.equal(JSON.parse(res.stdout).reason, `styleproof.config.json has uncommitted changes, ${UNCOMMITTED}`);
  });
});

test(
  'styleproof-affected: a graph path outside --root read through a symlink re-captures all',
  { skip: process.platform === 'win32' },
  () => {
    withBaseRepo('styleproof-affected-aliased-outside-', ({ repo, git }) => {
      // The package is app/; Home imports ../shared/Chart.tsx, where shared links to app/src/components.
      const app = path.join(repo, 'app');
      fs.mkdirSync(app);
      for (const entry of ['src', 'surfaces.json', 'graph.depcruise.json'])
        fs.renameSync(path.join(repo, entry), path.join(app, entry));
      fs.symlinkSync('app/src/components', path.join(repo, 'shared'));
      addEdges(app, [['src/pages/Home.tsx', '../shared/Chart.tsx']]);
      git('add', '-A');
      git('commit', '-q', '--amend', '-m', 'head');
      fs.appendFileSync(path.join(app, 'src/components/Chart.tsx'), '\nexport const tick = 1;\n');
      git('commit', '-q', '-am', 'chart');
      const res = run(
        ['--graph', 'graph.depcruise.json', '--surfaces', 'surfaces.json', '--base', 'main~1', '--json'],
        app,
      );
      assert.equal(res.status, 3, res.stderr);
      assert.equal(
        JSON.parse(res.stdout).reason,
        '../shared/Chart.tsx is read through a symlink, so a change may reach it under another name',
      );
    });
  },
);

test(
  'styleproof-affected: a --root through link/.. reads its graph from where Git runs',
  { skip: process.platform === 'win32' },
  () => {
    withBaseRepo('styleproof-affected-root-dotdot-', ({ repo, git }) => {
      // The package is packages/; link points at packages/sub, so link/.. is packages/ for Git and the
      // operating system. The repository top holds a different graph that places Chart under Home.
      const pkg = path.join(repo, 'packages');
      fs.mkdirSync(path.join(pkg, 'sub'), { recursive: true });
      fs.writeFileSync(path.join(pkg, 'sub/.keep'), '');
      for (const entry of ['src', 'surfaces.json', 'graph.depcruise.json'])
        fs.renameSync(path.join(repo, entry), path.join(pkg, entry));
      fs.copyFileSync(path.join(pkg, 'surfaces.json'), path.join(repo, 'surfaces.json'));
      const top = JSON.parse(fs.readFileSync(path.join(pkg, 'graph.depcruise.json'), 'utf8'));
      for (const m of top.modules) m.dependencies = m.dependencies.filter((d) => !d.resolved.endsWith('Chart.tsx'));
      top.modules
        .find((m) => m.source === 'src/pages/Home.tsx')
        .dependencies.push({ resolved: 'src/components/Chart.tsx' });
      fs.writeFileSync(path.join(repo, 'graph.depcruise.json'), JSON.stringify(top));
      fs.symlinkSync('packages/sub', path.join(repo, 'link'));
      git('add', '-A');
      git('commit', '-q', '--amend', '-m', 'head');
      fs.appendFileSync(path.join(pkg, 'src/components/Chart.tsx'), '\nexport const tick = 1;\n');
      git('commit', '-q', '-am', 'chart');
      const viaLink = run(
        [
          '--root',
          'link/..',
          '--graph',
          'graph.depcruise.json',
          '--surfaces',
          'surfaces.json',
          '--base',
          'main~1',
          '--json',
        ],
        repo,
      );
      const direct = run(
        [
          '--root',
          'packages',
          '--graph',
          'graph.depcruise.json',
          '--surfaces',
          'surfaces.json',
          '--base',
          'main~1',
          '--json',
        ],
        repo,
      );
      assert.equal(viaLink.status, direct.status, viaLink.stderr);
      assert.deepEqual(JSON.parse(viaLink.stdout).recapture, JSON.parse(direct.stdout).recapture);
      assert.deepEqual(JSON.parse(direct.stdout).recapture, ['dashboard']);
    });
  },
);

test(
  'styleproof-affected: --graph and --surfaces through link/.. are read where the operating system opens them',
  { skip: process.platform === 'win32' },
  () => {
    withBaseRepo('styleproof-affected-flag-dotdot-', ({ repo, git }) => {
      // link points at packages/sub, so link/../graph.json is packages/graph.json; the repository
      // top holds a graph.json and a map.json that are not valid inputs.
      fs.mkdirSync(path.join(repo, 'packages/sub'), { recursive: true });
      fs.writeFileSync(path.join(repo, 'packages/sub/.keep'), '');
      fs.copyFileSync(path.join(repo, 'graph.depcruise.json'), path.join(repo, 'packages/graph.json'));
      fs.copyFileSync(path.join(repo, 'surfaces.json'), path.join(repo, 'packages/map.json'));
      fs.writeFileSync(path.join(repo, 'graph.json'), '{}\n');
      fs.writeFileSync(path.join(repo, 'map.json'), '{}\n');
      fs.symlinkSync('packages/sub', path.join(repo, 'link'));
      git('add', '-A');
      git('commit', '-q', '--amend', '-m', 'head');
      git('commit', '-q', '--allow-empty', '-m', 'head 2');
      const res = run(
        ['--graph', 'link/../graph.json', '--surfaces', 'link/../map.json', '--base', 'main~1', '--json'],
        repo,
      );
      assert.equal(res.status, 0, res.stderr);
      assert.deepEqual(JSON.parse(res.stdout).recapture, []);
    });
  },
);

test(
  'styleproof-affected: a node_modules link to tracked workspace source re-captures all',
  { skip: process.platform === 'win32' },
  () => {
    withBaseRepo('styleproof-affected-workspace-link-', ({ repo, git, verdict }) => {
      // Home imports packages/theme/colors.json; Pricing imports it through node_modules/theme.
      fs.mkdirSync(path.join(repo, 'packages/theme'), { recursive: true });
      fs.writeFileSync(path.join(repo, 'packages/theme/colors.json'), '{"brand":"blue"}\n');
      fs.mkdirSync(path.join(repo, 'node_modules'));
      fs.symlinkSync('../packages/theme', path.join(repo, 'node_modules/theme'));
      fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules/\n');
      addEdges(repo, [
        ['src/pages/Home.tsx', 'packages/theme/colors.json'],
        ['src/pages/Pricing.tsx', 'node_modules/theme/colors.json'],
      ]);
      git('add', '-A');
      git('commit', '-q', '--amend', '-m', 'head');
      fs.writeFileSync(path.join(repo, 'packages/theme/colors.json'), '{"brand":"red"}\n');
      git('commit', '-q', '-am', 'red');
      const res = verdict();
      assert.equal(res.status, 3, res.stderr);
      assert.equal(
        res.reason,
        'node_modules/theme/colors.json is read through a symlink, so a change may reach it under another name',
      );
    });
  },
);

test('styleproof-affected: --base fails closed when Git cannot check the working tree', () => {
  withBaseRepo('styleproof-affected-unlistable-', ({ verdict }) => {
    // An unreadable index stops `git status`; the commits still resolve.
    const res = verdict(['--surfaces', 'surfaces.json'], { GIT_INDEX_FILE: '/dev/null' });
    assert.equal(res.status, 3, res.stderr);
    assert.equal(res.reason, 'the working tree could not be checked');
  });
});

test(
  'styleproof-affected: --base fails closed when Git cannot list the committed changes',
  { skip: process.platform === 'win32' },
  () => {
    withBaseRepo('styleproof-affected-diff-fails-', ({ repo, verdict }) => {
      // A git wrapper that fails `diff` only; every other git command runs as usual.
      const bin = path.join(repo, '.fake-git');
      fs.mkdirSync(bin);
      fs.writeFileSync(path.join(repo, '.git/info/exclude'), '.fake-git/\n');
      const realGit = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
      fs.writeFileSync(
        path.join(bin, 'git'),
        `#!/bin/sh\nfor a in "$@"; do [ "$a" = diff ] && { echo 'diff failed' >&2; exit 128; }; done\nexec "${realGit}" "$@"\n`,
        { mode: 0o755 },
      );
      const res = verdict(['--surfaces', 'surfaces.json'], { PATH: `${bin}${path.delimiter}${process.env.PATH}` });
      assert.equal(res.status, 3, res.stderr);
      assert.equal(res.reason, 'the changed files could not be listed');
    });
  },
);

test(
  'styleproof-affected: a checkout whose folder name ends in a space reads as clean',
  { skip: process.platform === 'win32' },
  () => {
    const tmp = mkTmp('styleproof-affected-space-');
    const repo = path.join(tmp, 'app ');
    const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
    try {
      fs.cpSync(FIXTURE, repo, { recursive: true });
      fs.writeFileSync(path.join(repo, 'surfaces.json'), JSON.stringify(SURFACES));
      git('init', '-q', '-b', 'main');
      git('config', 'user.email', 'a@b.c');
      git('config', 'user.name', 'test');
      git('add', '-A');
      git('commit', '-q', '-m', 'base');
      git('commit', '-q', '--allow-empty', '-m', 'head');
      const res = run(
        ['--graph', 'graph.depcruise.json', '--surfaces', 'surfaces.json', '--base', 'main~1', '--json'],
        repo,
      );
      assert.equal(res.status, 0, res.stderr);
      assert.deepEqual(JSON.parse(res.stdout).changed, []);
    } finally {
      rmTmp(tmp);
    }
  },
);

test('styleproof-affected: a committed file the graph does not list forces all and is named', () => {
  withBaseRepo('styleproof-affected-unlisted-', ({ repo, git, verdict }) => {
    fs.writeFileSync(path.join(repo, 'src/scratch.ts'), 'export const x = 1;\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'scratch');
    const res = verdict();
    assert.equal(res.status, 3, res.stderr);
    assert.deepEqual(res.changed, ['src/scratch.ts']);
    assert.equal(res.reason, 'src/scratch.ts is not in the dependency graph');
  });
});

test('styleproof-affected: the reason names the unlisted file, not a listed dependency target', () => {
  withBaseRepo('styleproof-affected-target-', ({ repo, git, verdict }) => {
    // Home imports palette.json, which the graph lists only as a target.
    addEdges(repo, [['src/pages/Home.tsx', 'src/palette.json']]);
    const graph = JSON.parse(fs.readFileSync(path.join(repo, 'graph.depcruise.json'), 'utf8'));
    graph.modules = graph.modules.filter((m) => m.source !== 'src/palette.json');
    fs.writeFileSync(path.join(repo, 'graph.depcruise.json'), JSON.stringify(graph));
    fs.writeFileSync(path.join(repo, 'src/palette.json'), '{"brand":"red"}\n');
    git('add', '-A');
    git('commit', '-q', '--amend', '-m', 'head');
    fs.writeFileSync(path.join(repo, 'src/palette.json'), '{"brand":"blue"}\n');
    fs.writeFileSync(path.join(repo, 'src/scratch.ts'), 'export const x = 1;\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'palette and scratch');
    const res = verdict();
    assert.equal(res.status, 3, res.stderr);
    assert.deepEqual(res.changed, ['src/palette.json', 'src/scratch.ts']);
    assert.equal(res.reason, 'src/scratch.ts is not in the dependency graph');
  });
});

test('styleproof-affected: an unlisted file is not blamed when the planner gives all for another cause', () => {
  withBaseRepo('styleproof-affected-reason-other-cause-', ({ repo, git, verdict }) => {
    // Pricing loads a module by a computed name, so reachability cannot be trusted whatever changed.
    fs.appendFileSync(path.join(repo, 'src/pages/Pricing.tsx'), '\nexport const load = (name) => import(name);\n');
    git('commit', '-q', '-am', 'computed import');
    fs.writeFileSync(path.join(repo, 'src/scratch.ts'), 'export const x = 1;\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'scratch');
    const res = verdict();
    assert.equal(res.status, 3, res.stderr);
    assert.ok(!(res.reason ?? '').includes('scratch'), JSON.stringify(res));
  });
});

test(
  'styleproof-affected: a reason escapes control characters in a file name',
  { skip: process.platform === 'win32' },
  () => {
    withBaseRepo('styleproof-affected-newline-name-', ({ repo, verdict }) => {
      fs.writeFileSync(path.join(repo, 'src/odd\nname.ts'), 'export const x = 1;\n');
      const res = verdict();
      assert.equal(res.status, 3, res.stderr);
      assert.equal(res.reason, `src/odd\\u000aname.ts is not tracked, ${UNCOMMITTED}`);
    });
  },
);

test('styleproof-affected: --base never reads a changed file outside --root as the package file of the same name', () => {
  const repo = mkTmp('styleproof-affected-outside-root-');
  const app = path.join(repo, 'app');
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  try {
    fs.cpSync(FIXTURE, app, { recursive: true });
    fs.writeFileSync(path.join(app, 'surfaces.json'), JSON.stringify(SURFACES));
    // The package has its own shared/Theme.tsx; the repository has another one outside the package.
    fs.mkdirSync(path.join(app, 'shared'));
    fs.writeFileSync(path.join(app, 'shared/Theme.tsx'), 'export const t = 1;\n');
    fs.mkdirSync(path.join(repo, 'shared'));
    fs.writeFileSync(path.join(repo, 'shared/Theme.tsx'), 'export const s = 1;\n');
    const graphFile = path.join(app, 'graph.depcruise.json');
    const cruise = JSON.parse(fs.readFileSync(graphFile, 'utf8'));
    cruise.modules.push(
      { source: 'shared/Theme.tsx', dependencies: [] },
      { source: '../shared/Theme.tsx', dependencies: [] },
    );
    const dependOn = (source, resolved) =>
      cruise.modules.find((m) => m.source === source).dependencies.push({ resolved, dynamic: false });
    dependOn('src/pages/Home.tsx', 'shared/Theme.tsx');
    dependOn('src/pages/Pricing.tsx', '../shared/Theme.tsx');
    fs.writeFileSync(graphFile, JSON.stringify(cruise));
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'a@b.c');
    git('config', 'user.name', 'test');
    git('add', '-A');
    git('commit', '-q', '-m', 'base');
    fs.appendFileSync(
      path.join(repo, 'shared/Theme.tsx'),
      "import { createGlobalStyle } from 'styled-components';\nexport const G = createGlobalStyle`body { margin: 0 }`;\n",
    );
    git('commit', '-q', '-am', 'global style in the shared package');

    const res = run(
      ['--graph', 'graph.depcruise.json', '--surfaces', 'surfaces.json', '--base', 'main~1', '--json'],
      app,
    );
    assert.equal(res.status, 3, res.stderr);
    const verdict = JSON.parse(res.stdout);
    assert.deepEqual(verdict.changed, ['../shared/Theme.tsx']);
    assert.deepEqual(verdict.reuse, []);
  } finally {
    rmTmp(repo);
  }
});

test('styleproof-affected: monorepo --root remaps repo-root-relative git paths onto the package', () => {
  const repo = mkTmp('styleproof-affected-monorepo-');
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  try {
    // The package lives in a SUBDIRECTORY of the git repo — git prints
    // 'packages/web/src/…' while the graph knows only 'src/…'.
    const pkg = path.join(repo, 'packages', 'web');
    fs.mkdirSync(pkg, { recursive: true });
    fs.cpSync(FIXTURE, pkg, { recursive: true });
    fs.writeFileSync(path.join(pkg, 'surfaces.json'), JSON.stringify(SURFACES));
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'a@b.c');
    git('config', 'user.name', 'test');
    git('add', '-A');
    git('commit', '-q', '-m', 'base');
    fs.appendFileSync(path.join(pkg, 'src/components/Chart.tsx'), '\n// Changed chart\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'restyle chart');

    const res = run(
      ['--graph', 'graph.depcruise.json', '--surfaces', 'surfaces.json', '--base', 'main~1', '--root', pkg, '--json'],
      repo,
    );
    assert.equal(res.status, 0, res.stderr);
    const verdict = JSON.parse(res.stdout);
    assert.deepEqual(verdict.changed, ['src/components/Chart.tsx'], 'the --root prefix is stripped');
    assert.deepEqual(verdict.recapture, ['dashboard'], 'the scoped verdict survives — not a blanket all');
    assert.deepEqual(verdict.reuse, ['home', 'pricing']);
  } finally {
    rmTmp(repo);
  }
});

test('styleproof-affected: usage errors exit 2 and never fake a verdict', () => {
  assert.equal(run([]).status, 2);
  assert.equal(run(['--graph', GRAPH, '--changed', 'src/tokens.css']).status, 2, 'no surfaces');
  assert.equal(run(['--graph', GRAPH, '--surface', 'home=src/pages/Home.tsx']).status, 2, 'no change source');
  const badGraph = run(['--graph', 'nope.json', '--surface', 'home=src/pages/Home.tsx', '--changed', 'x']);
  assert.equal(badGraph.status, 2);
  assert.match(badGraph.stderr, /could not read/);
  const badRef = run(['--graph', GRAPH, '--surface', 'home=src/pages/Home.tsx', '--base', 'no-such-ref']);
  assert.equal(badRef.status, 2);
});

test('styleproof-affected: every state sharing an entry is recaptured for entry and dependency edits', () => {
  for (const changed of ['src/pages/Home.tsx', 'src/components/Hero.tsx']) {
    const res = run([
      '--graph',
      GRAPH,
      '--surface',
      'home=src/pages/Home.tsx',
      '--surface',
      'home-open=./src/pages/Home.tsx',
      '--surface',
      'pricing=src/pages/Pricing.tsx',
      '--changed',
      changed,
      '--json',
    ]);
    assert.equal(res.status, 0, res.stderr);
    const verdict = JSON.parse(res.stdout);
    assert.deepEqual(verdict.recapture, ['home', 'home-open'], changed);
    assert.deepEqual(verdict.reuse, ['pricing'], changed);
    assert.match(res.stderr, /↻ home \(re-capture/);
    assert.match(res.stderr, /↻ home-open \(re-capture/);
    assert.doesNotMatch(res.stderr, /✓ home(?:-open)? \(reuse base map/);
  }
});

/**
 * #1516: a Next app with Cart and Products pages, committed twice. `modules` is the head's graph, committed
 * with the base so only the source edit changes. `edit` makes the head commit; the verdict is returned.
 * `surfaces` replaces the default Cart and Products surfaces map.
 */
function nextAppVerdict({
  files,
  modules,
  setup = () => {},
  edit,
  surfaces = { cart: 'pages/cart.page.tsx', products: 'pages/products.page.tsx' },
}) {
  const repo = mkTmp('styleproof-affected-next-');
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  const write = (name, content) => {
    fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true });
    fs.writeFileSync(path.join(repo, name), content);
  };
  try {
    for (const [name, content] of Object.entries(files)) write(name, content);
    setup({ repo });
    write('styleproof.surfaces.json', JSON.stringify(surfaces));
    write('dc.json', JSON.stringify({ modules }));
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'a@b.c');
    git('config', 'user.name', 'test');
    git('add', '-A');
    git('commit', '-q', '-m', 'base');
    edit({ git, write });
    git('add', '-A');
    git('commit', '-q', '-m', 'head');
    const res = run(
      ['--graph', 'dc.json', '--surfaces', 'styleproof.surfaces.json', '--base', 'HEAD~1', '--json'],
      repo,
    );
    return { status: res.status, stderr: res.stderr, ...JSON.parse(res.stdout || '{}') };
  } finally {
    rmTmp(repo);
  }
}

const NEXT_APP = {
  'pages/_app.page.tsx': "import { Nav } from '../components/Nav';\n",
  'pages/cart.page.tsx': '',
  'pages/products.page.tsx': '',
  'components/Nav.tsx': 'export const Nav = 1;\n',
};
const NEXT_GRAPH = [
  { source: 'pages/_app.page.tsx', dependencies: [{ resolved: 'components/Nav.tsx' }] },
  { source: 'pages/cart.page.tsx', dependencies: [] },
  { source: 'pages/products.page.tsx', dependencies: [] },
  { source: 'components/Nav.tsx', dependencies: [] },
];
const editNav = ({ write }) => write('components/Nav.tsx', 'export const Nav = 2;\n');

test('styleproof-affected: an edit only pages/_app.page.tsx imports re-captures all, with no Next config (#1516)', () => {
  const res = nextAppVerdict({ files: NEXT_APP, modules: NEXT_GRAPH, edit: editNav });
  assert.equal(res.status, 3, res.stderr);
  assert.deepEqual(res.recapture, ['cart', 'products']);
  assert.deepEqual(res.changed, ['components/Nav.tsx']);
});

// The Next configs from the first review of #1516: reading text could not tell what each one sets.
// No config is read now, so the wrapper's place decides and every one re-captures all.
const SETTINGS_GRAPH = [
  ...NEXT_GRAPH.filter((m) => m.source !== 'pages/cart.page.tsx'),
  { source: 'pages/cart.page.tsx', dependencies: [{ resolved: 'settings.mjs' }] },
  { source: 'settings.mjs', dependencies: [] },
];
for (const [name, files, modules, setup, edit] of [
  [
    'a list changed after the literal',
    {
      'next.config.mjs':
        "const cfg = { pageExtensions: ['tsx'] };\nObject.values(cfg)[0].push('page.tsx');\nexport default cfg;\n",
    },
    NEXT_GRAPH,
  ],
  ['an escaped key', { 'next.config.mjs': "export default { 'page\\u0045xtensions': ['page.tsx'] };\n" }, NEXT_GRAPH],
  [
    'a symlink to a list only Cart imports',
    { 'settings.mjs': "export default { pageExtensions: ['page.tsx'] };\n" },
    SETTINGS_GRAPH,
    ({ repo }) => fs.symlinkSync('settings.mjs', path.join(repo, 'next.config.mjs')),
    (ctx) => {
      editNav(ctx);
      // The list Next would read drops `page.tsx`; only Cart imports the file that holds it.
      ctx.write('settings.mjs', "export default { pageExtensions: ['tsx'] };\n");
    },
  ],
]) {
  test(`styleproof-affected: a Nav edit under _app.page.tsx re-captures all whatever the Next config, ${name} (#1516)`, () => {
    const res = nextAppVerdict({ files: { ...NEXT_APP, ...files }, modules, setup, edit: edit ?? editNav });
    assert.equal(res.status, 3, res.stderr);
    assert.deepEqual(res.reuse, []);
  });
}

test('styleproof-affected: pages/_app.page.tsx renamed away re-captures all (#1516)', () => {
  const res = nextAppVerdict({
    files: NEXT_APP,
    modules: [
      { source: 'pages/cart.page.tsx', dependencies: [] },
      { source: 'pages/products.page.tsx', dependencies: [{ resolved: 'components/Frame.tsx' }] },
      { source: 'components/Frame.tsx', dependencies: [{ resolved: 'components/Nav.tsx' }] },
      { source: 'components/Nav.tsx', dependencies: [] },
    ],
    edit: ({ git, write }) => {
      git('mv', 'pages/_app.page.tsx', 'components/Frame.tsx');
      write('pages/products.page.tsx', "import '../components/Frame';\n");
    },
  });
  assert.equal(res.status, 3, res.stderr);
  assert.deepEqual(res.reuse, []);
  assert.ok(res.changed.includes('pages/_app.page.tsx'), res.changed.join(', '));
});

test('styleproof-affected: a page-imported styles/layout.css.ts stays scoped (#1516)', () => {
  const res = nextAppVerdict({
    files: {
      ...NEXT_APP,
      'pages/cart.page.tsx': "import { root } from '../styles/layout.css';\n",
      'styles/layout.css.ts':
        "import { style } from '@vanilla-extract/css';\nexport const root = style({ padding: 8 });\n",
    },
    modules: [
      ...NEXT_GRAPH.filter((m) => m.source !== 'pages/cart.page.tsx'),
      { source: 'pages/cart.page.tsx', dependencies: [{ resolved: 'styles/layout.css.ts' }] },
      { source: 'styles/layout.css.ts', dependencies: [] },
    ],
    edit: ({ write }) =>
      write(
        'styles/layout.css.ts',
        "import { style } from '@vanilla-extract/css';\nexport const root = style({ padding: 12 });\n",
      ),
  });
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual([res.recapture, res.reuse], [['cart'], ['products']]);
});

// #1518: plain Next names, with a `preview` surface on `pages/_app.tsx` itself. Nav renders around Cart
// and Products through `_app`, so a Nav edit must not let them reuse their maps.
const PREVIEW_APP = {
  'pages/_app.tsx': "import { Nav } from '../components/Nav';\n",
  'pages/cart.tsx': "import { Badge } from '../components/Badge';\n",
  'pages/products.tsx': '',
  'components/Nav.tsx': 'export const Nav = 1;\n',
  'components/Badge.tsx': 'export const Badge = 1;\n',
};
const PREVIEW_GRAPH = [
  { source: 'pages/_app.tsx', dependencies: [{ resolved: 'components/Nav.tsx' }] },
  { source: 'pages/cart.tsx', dependencies: [{ resolved: 'components/Badge.tsx' }] },
  { source: 'pages/products.tsx', dependencies: [] },
  { source: 'components/Nav.tsx', dependencies: [] },
  { source: 'components/Badge.tsx', dependencies: [] },
];
const PREVIEW_SURFACES = { preview: 'pages/_app.tsx', cart: 'pages/cart.tsx', products: 'pages/products.tsx' };

test('styleproof-affected: a Nav edit under pages/_app.tsx re-captures all when _app is a surface (#1518)', () => {
  const res = nextAppVerdict({ files: PREVIEW_APP, modules: PREVIEW_GRAPH, surfaces: PREVIEW_SURFACES, edit: editNav });
  assert.equal(res.status, 3, res.stderr);
  assert.deepEqual([res.recapture, res.reuse], [['cart', 'preview', 'products'], []]);
  assert.equal(
    res.reason,
    'components/Nav.tsx reaches pages/_app.tsx, a conventional wrapper and the entry of surface preview, which can render around every page without a page importing it, so every surface is re-captured',
  );
});

test('styleproof-affected: an edit only Cart imports stays scoped beside an _app surface (#1518)', () => {
  const res = nextAppVerdict({
    files: PREVIEW_APP,
    modules: PREVIEW_GRAPH,
    surfaces: PREVIEW_SURFACES,
    edit: ({ write }) => write('components/Badge.tsx', 'export const Badge = 2;\n'),
  });
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual([res.recapture, res.reuse], [['cart'], ['preview', 'products']]);
});

test('styleproof-affected: an SPA with src/App.tsx as a surface re-captures all for a Nav edit App imports (#1518)', () => {
  const res = nextAppVerdict({
    files: {
      'src/App.tsx': "import { Nav } from './Nav';\nimport './pages/Cart';\n",
      'src/Nav.tsx': 'export const Nav = 1;\n',
      'src/pages/Cart.tsx': '',
    },
    modules: [
      { source: 'src/App.tsx', dependencies: [{ resolved: 'src/Nav.tsx' }, { resolved: 'src/pages/Cart.tsx' }] },
      { source: 'src/Nav.tsx', dependencies: [] },
      { source: 'src/pages/Cart.tsx', dependencies: [] },
    ],
    surfaces: { home: 'src/App.tsx', cart: 'src/pages/Cart.tsx' },
    edit: ({ write }) => write('src/Nav.tsx', 'export const Nav = 2;\n'),
  });
  assert.equal(res.status, 3, res.stderr);
  assert.deepEqual(res.reuse, []);
  assert.match(
    res.reason,
    /^src\/Nav\.tsx reaches src\/App\.tsx, a conventional wrapper and the entry of surface home,/,
  );
});
