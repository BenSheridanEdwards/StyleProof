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

// #1446: the changed-file list and the contents it is judged by come from the same tree, the
// working tree, which is what a capture renders.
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
    const verdict = () => {
      const res = run(
        ['--graph', 'graph.depcruise.json', '--surfaces', 'surfaces.json', '--base', 'main~1', '--json'],
        repo,
      );
      return { status: res.status, stderr: res.stderr, ...JSON.parse(res.stdout || '{}') };
    };
    fn({ repo, git, verdict });
  } finally {
    rmTmp(repo);
  }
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

test('styleproof-affected: --base sees a global style edit that is not committed yet', () => {
  withBaseRepo('styleproof-affected-uncommitted-', ({ repo, verdict }) => {
    fs.writeFileSync(path.join(repo, 'src/components/Hero.tsx'), GLOBAL_HERO);
    const res = verdict();
    assert.equal(res.status, 3, res.stderr);
    assert.deepEqual(res.changed, ['src/components/Hero.tsx']);
    assert.deepEqual(res.reuse, []);
  });
});

test('styleproof-affected: --base sees an untracked global stylesheet an uncommitted edit imports', () => {
  withBaseRepo('styleproof-affected-untracked-', ({ repo, verdict }) => {
    fs.writeFileSync(path.join(repo, 'src/reset.css'), 'body { margin: 0 }\n');
    const home = path.join(repo, 'src/pages/Home.tsx');
    fs.writeFileSync(home, `import '../reset.css';\n${fs.readFileSync(home, 'utf8')}`);
    const res = verdict();
    assert.equal(res.status, 3, res.stderr);
    assert.deepEqual([...res.changed].sort(), ['src/pages/Home.tsx', 'src/reset.css']);
    assert.deepEqual(res.reuse, []);
  });
});

test('styleproof-affected: --base judges a committed change by the file on disk, not a stale list', () => {
  withBaseRepo('styleproof-affected-restored-', ({ repo, git, verdict }) => {
    // HEAD adds a global rule; the working copy is restored to the base text, uncommitted.
    const hero = path.join(repo, 'src/components/Hero.tsx');
    const original = fs.readFileSync(hero, 'utf8');
    fs.writeFileSync(hero, GLOBAL_HERO);
    git('add', '-A');
    git('commit', '-q', '--amend', '-m', 'head adds a global rule');
    fs.writeFileSync(hero, original);
    const restored = verdict();
    // The list and the contents both come from the working tree: nothing differs from the base.
    assert.equal(restored.status, 0, restored.stderr);
    assert.deepEqual(restored.changed, []);

    // Once the working copy matches HEAD again, the committed global rule forces every surface.
    git('checkout', '--', 'src/components/Hero.tsx');
    const committed = verdict();
    assert.equal(committed.status, 3, committed.stderr);
    assert.deepEqual(committed.changed, ['src/components/Hero.tsx']);
    assert.deepEqual(committed.reuse, []);
  });
});

test('styleproof-affected: --base never reuses a capture key whose surface entry changed', () => {
  withBaseRepo('styleproof-affected-remapped-key-', ({ repo, verdict }) => {
    // home now names the dashboard page; its base map belongs to a different page.
    fs.writeFileSync(path.join(repo, 'surfaces.json'), JSON.stringify({ ...SURFACES, home: SURFACES.dashboard }));
    const res = verdict();
    assert.equal(res.status, 3, res.stderr);
    assert.ok(!res.reuse.includes('home'), JSON.stringify(res));
  });
});

test('styleproof-affected: --base fails closed when git cannot list the changed files', () => {
  withBaseRepo('styleproof-affected-unlistable-', ({ repo }) => {
    // An unreadable index stops git listing working-tree changes; the commits still resolve.
    const res = spawnSync(
      process.execPath,
      [AFFECTED, '--graph', 'graph.depcruise.json', '--surfaces', 'surfaces.json', '--base', 'main~1', '--json'],
      { cwd: repo, encoding: 'utf8', env: { ...process.env, GIT_INDEX_FILE: '/dev/null' } },
    );
    assert.equal(res.status, 3, res.stderr);
    const verdict = JSON.parse(res.stdout);
    assert.equal(verdict.verdict, 'all');
    assert.match(verdict.reason, /could not be listed/);
  });
});

test('styleproof-affected: --base skips a regenerated graph that lives outside --root', () => {
  const repo = mkTmp('styleproof-affected-outside-graph-');
  const app = path.join(repo, 'packages', 'app');
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  try {
    fs.mkdirSync(app, { recursive: true });
    fs.cpSync(FIXTURE, app, { recursive: true });
    fs.rmSync(path.join(app, 'graph.depcruise.json'));
    fs.writeFileSync(path.join(app, 'surfaces.json'), JSON.stringify(SURFACES));
    // The base commit tracks an older graph at the repository top: the same modules, other bytes.
    const graph = fs.readFileSync(path.join(FIXTURE, 'graph.depcruise.json'), 'utf8');
    fs.writeFileSync(path.join(repo, 'graph.json'), JSON.stringify(JSON.parse(graph)));
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'a@b.c');
    git('config', 'user.name', 'test');
    git('add', '-A');
    git('commit', '-q', '-m', 'base');
    git('commit', '-q', '--allow-empty', '-m', 'head');
    // The graph is regenerated after the commits, so git lists it as a tracked change.
    fs.copyFileSync(path.join(FIXTURE, 'graph.depcruise.json'), path.join(repo, 'graph.json'));
    const res = run(['--graph', '../../graph.json', '--surfaces', 'surfaces.json', '--base', 'main~1', '--json'], app);
    assert.equal(res.status, 0, res.stderr);
    const verdict = JSON.parse(res.stdout);
    assert.deepEqual(verdict.changed, []);
    assert.deepEqual(verdict.recapture, []);
  } finally {
    rmTmp(repo);
  }
});

// The documented recipe: a regenerated, untracked graph and the JSON verdict redirected to a file
// inside the repository, which the shell creates before the command starts.
function recipe(repo, extraEnv = {}) {
  fs.copyFileSync(path.join(repo, 'graph.depcruise.json'), path.join(repo, 'dc.json'));
  const out = fs.openSync(path.join(repo, 'verdict.json'), 'w');
  try {
    const res = spawnSync(
      process.execPath,
      [AFFECTED, '--graph', 'dc.json', '--surfaces', 'surfaces.json', '--base', 'main~1', '--json'],
      { cwd: repo, encoding: 'utf8', stdio: ['ignore', out, 'pipe'], env: { ...process.env, ...extraEnv } },
    );
    return {
      status: res.status,
      stderr: res.stderr,
      ...JSON.parse(fs.readFileSync(path.join(repo, 'verdict.json'), 'utf8') || '{}'),
    };
  } finally {
    fs.closeSync(out);
  }
}

test('styleproof-affected: the documented recipe stays scoped with its verdict redirected into the repository', () => {
  withBaseRepo('styleproof-affected-recipe-', ({ repo, git }) => {
    const clean = recipe(repo);
    assert.equal(clean.status, 0, clean.stderr);
    assert.deepEqual(clean.changed, []);
    assert.deepEqual(clean.recapture, []);

    fs.appendFileSync(path.join(repo, 'src/components/Chart.tsx'), '\nexport const tick = 1;\n');
    git('commit', '-q', '-am', 'chart');
    git('commit', '-q', '--allow-empty', '-m', 'later');
    // A surfaces map generated in CI is untracked too, and is not a change to judge.
    fs.writeFileSync(path.join(repo, 'styleproof.surfaces.json'), JSON.stringify(SURFACES));
    fs.writeFileSync(path.join(repo, 'notes.txt'), 'scratch\n');
    const res = spawnSync(
      process.execPath,
      [AFFECTED, '--graph', 'graph.depcruise.json', '--surfaces', 'surfaces.json', '--base', 'main~2', '--json'],
      { cwd: repo, encoding: 'utf8' },
    );
    assert.equal(res.status, 0, res.stderr);
    const verdict = JSON.parse(res.stdout);
    assert.deepEqual(verdict.changed, ['src/components/Chart.tsx']);
    assert.deepEqual(verdict.recapture, ['dashboard']);
  });
});

test('styleproof-affected: an untracked code file outside the graph forces all and is named', () => {
  withBaseRepo('styleproof-affected-unlisted-', ({ repo, verdict }) => {
    fs.writeFileSync(path.join(repo, 'src/scratch.ts'), 'export const x = 1;\n');
    const res = verdict();
    assert.equal(res.status, 3, res.stderr);
    assert.deepEqual(res.changed, ['src/scratch.ts']);
    assert.match(res.reason, /src\/scratch\.ts is not in the dependency graph/);
  });
});

test('styleproof-affected: --base lists untracked files whatever the pathspec settings', () => {
  withBaseRepo('styleproof-affected-literal-', ({ repo }) => {
    fs.writeFileSync(path.join(repo, 'src/scratch.ts'), 'export const x = 1;\n');
    const res = spawnSync(
      process.execPath,
      [AFFECTED, '--graph', 'graph.depcruise.json', '--surfaces', 'surfaces.json', '--base', 'main~1', '--json'],
      { cwd: repo, encoding: 'utf8', env: { ...process.env, GIT_LITERAL_PATHSPECS: '1' } },
    );
    assert.equal(res.status, 3, res.stderr);
    assert.deepEqual(JSON.parse(res.stdout).changed, ['src/scratch.ts']);
  });
});

test('styleproof-affected: a file only removed from the index, unchanged on disk, changes nothing', () => {
  withBaseRepo('styleproof-affected-rm-cached-', ({ git, verdict }) => {
    git('rm', '-q', '--cached', 'src/components/Hero.module.css');
    const res = verdict();
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(res.changed, []);
    assert.deepEqual(res.recapture, []);
  });
});

test('styleproof-affected: index-only removals are judged by every untracked file, each listed once', () => {
  withBaseRepo('styleproof-affected-rm-cached-map-', ({ git, verdict }) => {
    // The surfaces map is not a render input, but its unchanged bytes still cancel its deletion.
    git('rm', '-q', '--cached', 'surfaces.json');
    const res = verdict();
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(res.changed, []);
  });
  withBaseRepo('styleproof-affected-rm-cached-edit-', ({ repo, git, verdict }) => {
    git('rm', '-q', '--cached', 'src/components/Hero.module.css');
    fs.appendFileSync(path.join(repo, 'src/components/Hero.module.css'), '.extra { color: red; }\n');
    assert.deepEqual(verdict().changed, ['src/components/Hero.module.css']);
  });
});

test(
  'styleproof-affected: a symlink replaced by a file holding its target name is a change',
  { skip: process.platform === 'win32' },
  () => {
    withBaseRepo('styleproof-affected-symlink-', ({ repo, git, verdict }) => {
      // The base tracks src/theme.css as a symlink to tokens.css; Git stores the target's name.
      const link = path.join(repo, 'src/theme.css');
      fs.symlinkSync('tokens.css', link);
      git('add', '-A');
      git('commit', '-q', '-m', 'link');
      git('commit', '-q', '--allow-empty', '-m', 'head');
      // On disk it becomes a regular file whose bytes are that name: same object, lost rules.
      git('rm', '-q', '--cached', 'src/theme.css');
      fs.rmSync(link);
      fs.writeFileSync(link, 'tokens.css');
      const res = verdict();
      assert.equal(res.status, 3, res.stderr);
      assert.ok(res.changed.includes('src/theme.css'), JSON.stringify(res));
    });
  },
);

test('styleproof-affected: a changed surfaces map forces all even when a page imports it', () => {
  withBaseRepo('styleproof-affected-imported-map-', ({ repo, git, verdict }) => {
    // Pricing imports surfaces.json, so the graph could place the edit on Pricing alone.
    const graphFile = path.join(repo, 'graph.depcruise.json');
    const graph = JSON.parse(fs.readFileSync(graphFile, 'utf8'));
    graph.modules
      .find((m) => m.source === 'src/pages/Pricing.tsx')
      .dependencies.push({ resolved: 'surfaces.json', dynamic: false });
    graph.modules.push({ source: 'surfaces.json', dependencies: [] });
    fs.writeFileSync(graphFile, JSON.stringify(graph));
    git('add', '-A');
    git('commit', '-q', '--amend', '-m', 'head');
    git('commit', '-q', '--allow-empty', '-m', 'head 2');
    fs.writeFileSync(path.join(repo, 'surfaces.json'), JSON.stringify({ ...SURFACES, home: SURFACES.dashboard }));
    const res = verdict();
    assert.equal(res.status, 3, res.stderr);
    assert.deepEqual(res.reuse, []);
    assert.equal(res.reason, 'surfaces.json changed, so a capture key may name a different page');
  });
});

test('styleproof-affected: a repointed surfaces symlink forces all', { skip: process.platform === 'win32' }, () => {
  withBaseRepo('styleproof-affected-map-link-', ({ repo, git, verdict }) => {
    // surfaces.json is a tracked symlink, and Pricing imports it.
    const map = path.join(repo, 'surfaces.json');
    fs.writeFileSync(path.join(repo, 'a.json'), fs.readFileSync(map));
    fs.writeFileSync(path.join(repo, 'b.json'), JSON.stringify({ ...SURFACES, home: SURFACES.dashboard }));
    fs.rmSync(map);
    fs.symlinkSync('a.json', map);
    const graphFile = path.join(repo, 'graph.depcruise.json');
    const graph = JSON.parse(fs.readFileSync(graphFile, 'utf8'));
    graph.modules
      .find((m) => m.source === 'src/pages/Pricing.tsx')
      .dependencies.push({ resolved: 'surfaces.json', dynamic: false });
    graph.modules.push({ source: 'surfaces.json', dependencies: [] });
    fs.writeFileSync(graphFile, JSON.stringify(graph));
    git('add', '-A');
    git('commit', '-q', '--amend', '-m', 'head');
    git('commit', '-q', '--allow-empty', '-m', 'head 2');
    // Repoint the link: only the link changes, and Git lists it by its own name.
    fs.rmSync(map);
    fs.symlinkSync('b.json', map);
    const res = verdict();
    assert.equal(res.status, 3, res.stderr);
    assert.deepEqual(res.reuse, []);
    assert.match(res.reason, /surfaces\.json changed/);
  });
});

test(
  'styleproof-affected: a repointed link anywhere in the surfaces chain forces all',
  { skip: process.platform === 'win32' },
  () => {
    withBaseRepo('styleproof-affected-map-chain-', ({ repo, git, verdict }) => {
      // surfaces.json -> active.json -> maps/v1.json, all tracked; Pricing imports active.json.
      const map = path.join(repo, 'surfaces.json');
      fs.mkdirSync(path.join(repo, 'maps'));
      fs.writeFileSync(path.join(repo, 'maps/v1.json'), fs.readFileSync(map));
      fs.writeFileSync(path.join(repo, 'maps/v2.json'), JSON.stringify({ ...SURFACES, home: SURFACES.dashboard }));
      fs.symlinkSync('maps/v1.json', path.join(repo, 'active.json'));
      fs.rmSync(map);
      fs.symlinkSync('active.json', map);
      const graphFile = path.join(repo, 'graph.depcruise.json');
      const graph = JSON.parse(fs.readFileSync(graphFile, 'utf8'));
      graph.modules
        .find((m) => m.source === 'src/pages/Pricing.tsx')
        .dependencies.push({ resolved: 'active.json', dynamic: false });
      graph.modules.push({ source: 'active.json', dependencies: [] });
      fs.writeFileSync(graphFile, JSON.stringify(graph));
      git('add', '-A');
      git('commit', '-q', '--amend', '-m', 'head');
      git('commit', '-q', '--allow-empty', '-m', 'head 2');
      fs.rmSync(path.join(repo, 'active.json'));
      fs.symlinkSync('maps/v2.json', path.join(repo, 'active.json'));
      const res = verdict();
      assert.equal(res.status, 3, res.stderr);
      assert.deepEqual(res.reuse, []);
      assert.match(res.reason, /surfaces\.json changed/);
    });
  },
);

test('styleproof-affected: a repointed folder symlink forces all', { skip: process.platform === 'win32' }, () => {
  withBaseRepo('styleproof-affected-dir-link-', ({ repo, git, verdict }) => {
    // src/theme is a tracked link to one of two style folders.
    for (const dir of ['themes/a', 'themes/b']) fs.mkdirSync(path.join(repo, dir), { recursive: true });
    fs.writeFileSync(path.join(repo, 'themes/a/x.txt'), 'a\n');
    fs.writeFileSync(path.join(repo, 'themes/b/x.txt'), 'b\n');
    fs.symlinkSync('../themes/a', path.join(repo, 'src/theme'));
    git('add', '-A');
    git('commit', '-q', '--amend', '-m', 'head');
    git('commit', '-q', '--allow-empty', '-m', 'head 2');
    fs.rmSync(path.join(repo, 'src/theme'));
    fs.symlinkSync('../themes/b', path.join(repo, 'src/theme'));
    const res = verdict();
    assert.equal(res.status, 3, res.stderr);
    assert.equal(res.reason, 'src/theme is a symlink that changed, so it may redirect what a page reads');
  });
});

test(
  'styleproof-affected: a repointed graph symlink is judged, not skipped',
  { skip: process.platform === 'win32' },
  () => {
    withBaseRepo('styleproof-affected-graph-link-', ({ repo, git }) => {
      const graph = fs.readFileSync(path.join(repo, 'graph.depcruise.json'));
      fs.writeFileSync(path.join(repo, 'g1.json'), graph);
      fs.writeFileSync(path.join(repo, 'g2.json'), graph);
      fs.symlinkSync('g1.json', path.join(repo, 'graph.json'));
      git('add', '-A');
      git('commit', '-q', '--amend', '-m', 'head');
      git('commit', '-q', '--allow-empty', '-m', 'head 2');
      fs.rmSync(path.join(repo, 'graph.json'));
      fs.symlinkSync('g2.json', path.join(repo, 'graph.json'));
      const res = spawnSync(
        process.execPath,
        [AFFECTED, '--graph', 'graph.json', '--surfaces', 'surfaces.json', '--base', 'main~1', '--json'],
        { cwd: repo, encoding: 'utf8' },
      );
      // A symlinked graph is never skipped: the link may be what a page reads.
      assert.equal(res.status, 3, res.stderr);
      assert.equal(
        JSON.parse(res.stdout).reason,
        'graph.json is a symlink that changed, so it may redirect what a page reads',
      );
    });
  },
);

test(
  'styleproof-affected: a graph symlink through alias/.. skips only the file it reads',
  { skip: process.platform === 'win32' },
  () => {
    withBaseRepo('styleproof-affected-graph-dotdot-', ({ repo, git }) => {
      // graph.json -> alias/../theme.json, alias -> build/nested: the graph read is build/theme.json.
      // The repository's own theme.json is app data that Home imports.
      fs.mkdirSync(path.join(repo, 'build/nested'), { recursive: true });
      const graph = JSON.parse(fs.readFileSync(path.join(repo, 'graph.depcruise.json'), 'utf8'));
      graph.modules
        .find((m) => m.source === 'src/pages/Home.tsx')
        .dependencies.push({ resolved: 'theme.json', dynamic: false });
      graph.modules.push({ source: 'theme.json', dependencies: [] });
      fs.writeFileSync(path.join(repo, 'build/theme.json'), JSON.stringify(graph));
      fs.symlinkSync('build/nested', path.join(repo, 'alias'));
      fs.symlinkSync('alias/../theme.json', path.join(repo, 'graph.json'));
      fs.writeFileSync(path.join(repo, 'theme.json'), '{"brand":"blue"}\n');
      git('add', '-A');
      git('commit', '-q', '--amend', '-m', 'head');
      git('commit', '-q', '--allow-empty', '-m', 'head 2');
      fs.writeFileSync(path.join(repo, 'theme.json'), '{"brand":"purple"}\n');
      const res = spawnSync(
        process.execPath,
        [AFFECTED, '--graph', 'graph.json', '--surfaces', 'surfaces.json', '--base', 'main~1', '--json'],
        { cwd: repo, encoding: 'utf8' },
      );
      assert.equal(res.status, 0, res.stderr);
      const verdict = JSON.parse(res.stdout);
      assert.deepEqual(verdict.changed, ['theme.json']);
      assert.deepEqual(verdict.recapture, ['home']);
    });
  },
);

test('styleproof-affected: an untracked nested repository forces all', () => {
  withBaseRepo('styleproof-affected-nested-repo-', ({ repo, verdict }) => {
    const nested = path.join(repo, 'vendor/theme');
    fs.mkdirSync(nested, { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: nested });
    fs.writeFileSync(path.join(nested, 'reset.css'), 'body { margin: 0 }\n');
    const res = verdict();
    assert.equal(res.status, 3, res.stderr);
    assert.equal(res.reason, 'vendor/theme/ is an untracked nested repository, so its files could not be listed');
  });
});

test('styleproof-affected: a file renamed onto the --graph path is judged as on main (all)', () => {
  withBaseRepo('styleproof-affected-rename-graph-', ({ repo, git }) => {
    // Home fetches src/data.json, whose bytes happen to be a valid graph; a commit renames it to dc.json.
    const graph = JSON.parse(fs.readFileSync(path.join(repo, 'graph.depcruise.json'), 'utf8'));
    graph.modules
      .find((m) => m.source === 'src/pages/Home.tsx')
      .dependencies.push({ resolved: 'src/data.json', dynamic: false });
    graph.modules.push({ source: 'src/data.json', dependencies: [] });
    fs.writeFileSync(path.join(repo, 'src/data.json'), JSON.stringify(graph));
    git('add', '-A');
    git('commit', '-q', '--amend', '-m', 'head');
    git('mv', 'src/data.json', 'dc.json');
    git('commit', '-q', '-m', 'rename');
    const res = spawnSync(
      process.execPath,
      [AFFECTED, '--graph', 'dc.json', '--surfaces', 'surfaces.json', '--base', 'main~1', '--json'],
      { cwd: repo, encoding: 'utf8' },
    );
    // A committed change to the graph path is not skipped, so the removal of the app input never
    // goes unseen: dc.json is not in the graph, and the verdict is all.
    assert.equal(res.status, 3, res.stderr);
    assert.deepEqual(JSON.parse(res.stdout).reuse, []);
  });
});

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

test('styleproof-affected: a graph file that a page imports is judged like any input', () => {
  withBaseRepo('styleproof-affected-graph-imported-', ({ repo, git }) => {
    // A dependency viewer: Dashboard imports the very graph.json passed to --graph.
    const graph = JSON.parse(fs.readFileSync(path.join(repo, 'graph.depcruise.json'), 'utf8'));
    graph.modules
      .find((m) => m.source === 'src/pages/Dashboard.tsx')
      .dependencies.push({ resolved: 'graph.json', dynamic: false });
    graph.modules.push({ source: 'graph.json', dependencies: [] });
    fs.writeFileSync(path.join(repo, 'graph.json'), JSON.stringify(graph));
    git('add', '-A');
    git('commit', '-q', '--amend', '-m', 'head');
    fs.writeFileSync(path.join(repo, 'graph.json'), JSON.stringify(graph, null, 2));
    git('commit', '-q', '-am', 'reformat graph');
    const res = spawnSync(
      process.execPath,
      [AFFECTED, '--graph', 'graph.json', '--surfaces', 'surfaces.json', '--base', 'main~1', '--json'],
      { cwd: repo, encoding: 'utf8' },
    );
    assert.equal(res.status, 0, res.stderr);
    const verdict = JSON.parse(res.stdout);
    assert.deepEqual(verdict.changed, ['graph.json']);
    assert.deepEqual(verdict.recapture, ['dashboard']);
  });
});

test(
  'styleproof-affected: a graph read through a link a page imports is judged at its target too',
  { skip: process.platform === 'win32' },
  () => {
    withBaseRepo('styleproof-affected-graph-link-imported-', ({ repo, git }) => {
      // Dashboard imports viewer-data.json, a link to the dc.json passed (through it) to --graph.
      const graph = JSON.parse(fs.readFileSync(path.join(repo, 'graph.depcruise.json'), 'utf8'));
      graph.modules
        .find((m) => m.source === 'src/pages/Dashboard.tsx')
        .dependencies.push({ resolved: 'viewer-data.json', dynamic: false });
      graph.modules.push({ source: 'viewer-data.json', dependencies: [] });
      fs.writeFileSync(path.join(repo, 'dc.json'), JSON.stringify(graph));
      fs.symlinkSync('dc.json', path.join(repo, 'viewer-data.json'));
      git('add', '-A');
      git('commit', '-q', '--amend', '-m', 'head');
      fs.writeFileSync(path.join(repo, 'dc.json'), JSON.stringify(graph, null, 2));
      git('commit', '-q', '-am', 'reformat graph');
      const res = spawnSync(
        process.execPath,
        [AFFECTED, '--graph', 'viewer-data.json', '--surfaces', 'surfaces.json', '--base', 'main~1', '--json'],
        { cwd: repo, encoding: 'utf8' },
      );
      const verdict = JSON.parse(res.stdout);
      assert.deepEqual(verdict.changed, ['dc.json']);
      assert.ok(!verdict.reuse.includes('dashboard'), JSON.stringify(verdict));
    });
  },
);

test(
  'styleproof-affected: a committed graph edit a page reads through another link is not skipped',
  { skip: process.platform === 'win32' },
  () => {
    withBaseRepo('styleproof-affected-graph-reverse-link-', ({ repo, git }) => {
      // Dashboard imports viewer-data.json, a link to dc.json; --graph names dc.json itself.
      const graph = JSON.parse(fs.readFileSync(path.join(repo, 'graph.depcruise.json'), 'utf8'));
      graph.modules
        .find((m) => m.source === 'src/pages/Dashboard.tsx')
        .dependencies.push({ resolved: 'viewer-data.json', dynamic: false });
      graph.modules.push({ source: 'viewer-data.json', dependencies: [] });
      fs.writeFileSync(path.join(repo, 'dc.json'), JSON.stringify(graph));
      fs.symlinkSync('dc.json', path.join(repo, 'viewer-data.json'));
      git('add', '-A');
      git('commit', '-q', '--amend', '-m', 'head');
      fs.writeFileSync(path.join(repo, 'dc.json'), JSON.stringify(graph, null, 2));
      git('commit', '-q', '-am', 'reformat graph');
      const res = spawnSync(
        process.execPath,
        [AFFECTED, '--graph', 'dc.json', '--surfaces', 'surfaces.json', '--base', 'main~1', '--json'],
        { cwd: repo, encoding: 'utf8' },
      );
      const verdict = JSON.parse(res.stdout);
      assert.ok(verdict.changed.includes('dc.json'), JSON.stringify(verdict));
      assert.ok(!verdict.reuse.includes('dashboard'), JSON.stringify(verdict));
    });
  },
);

test('styleproof-affected: an uncommitted rename onto the --graph path still counts as a removal', () => {
  withBaseRepo('styleproof-affected-rename-graph-uncommitted-', ({ repo, git }) => {
    // Home reads src/data.json, whose bytes happen to be a valid graph; it is moved to dc.json, uncommitted.
    const graph = JSON.parse(fs.readFileSync(path.join(repo, 'graph.depcruise.json'), 'utf8'));
    graph.modules
      .find((m) => m.source === 'src/pages/Home.tsx')
      .dependencies.push({ resolved: 'src/data.json', dynamic: false });
    graph.modules.push({ source: 'src/data.json', dependencies: [] });
    fs.writeFileSync(path.join(repo, 'src/data.json'), JSON.stringify(graph));
    git('add', '-A');
    git('commit', '-q', '--amend', '-m', 'head');
    git('commit', '-q', '--allow-empty', '-m', 'head 2');
    git('mv', 'src/data.json', 'dc.json');
    const res = spawnSync(
      process.execPath,
      [AFFECTED, '--graph', 'dc.json', '--surfaces', 'surfaces.json', '--base', 'main~1', '--json'],
      { cwd: repo, encoding: 'utf8' },
    );
    assert.equal(res.status, 0, res.stderr);
    const verdict = JSON.parse(res.stdout);
    assert.deepEqual(verdict.changed, ['src/data.json']);
    assert.deepEqual(verdict.recapture, ['home']);
  });
});

test('styleproof-affected: a rename onto a --graph path the graph lists keeps the removed source', () => {
  withBaseRepo('styleproof-affected-rename-onto-listed-graph-', ({ repo, git }) => {
    // Home reads src/data.json; Dashboard imports dc.json, so the graph path is not skipped.
    const graph = JSON.parse(fs.readFileSync(path.join(repo, 'graph.depcruise.json'), 'utf8'));
    graph.modules
      .find((m) => m.source === 'src/pages/Home.tsx')
      .dependencies.push({ resolved: 'src/data.json', dynamic: false });
    graph.modules
      .find((m) => m.source === 'src/pages/Dashboard.tsx')
      .dependencies.push({ resolved: 'dc.json', dynamic: false });
    graph.modules.push({ source: 'src/data.json', dependencies: [] }, { source: 'dc.json', dependencies: [] });
    fs.writeFileSync(path.join(repo, 'src/data.json'), JSON.stringify(graph));
    git('add', '-A');
    git('commit', '-q', '--amend', '-m', 'head');
    git('commit', '-q', '--allow-empty', '-m', 'head 2');
    git('mv', 'src/data.json', 'dc.json');
    const res = spawnSync(
      process.execPath,
      [AFFECTED, '--graph', 'dc.json', '--surfaces', 'surfaces.json', '--base', 'main~1', '--json'],
      { cwd: repo, encoding: 'utf8' },
    );
    assert.equal(res.status, 0, res.stderr);
    const verdict = JSON.parse(res.stdout);
    assert.deepEqual(verdict.changed, ['dc.json', 'src/data.json']);
    assert.ok(verdict.recapture.includes('home'), JSON.stringify(verdict));
  });
});

test('styleproof-affected: a stylesheet renamed onto the skipped --graph path is listed once', () => {
  withBaseRepo('styleproof-affected-rename-css-graph-', ({ repo, git }) => {
    // src/theme.css holds bytes that happen to be a valid graph; it is moved to dc.json, uncommitted.
    fs.copyFileSync(path.join(repo, 'graph.depcruise.json'), path.join(repo, 'src/theme.css'));
    git('add', '-A');
    git('commit', '-q', '--amend', '-m', 'head');
    git('commit', '-q', '--allow-empty', '-m', 'head 2');
    git('mv', 'src/theme.css', 'dc.json');
    const res = spawnSync(
      process.execPath,
      [AFFECTED, '--graph', 'dc.json', '--surfaces', 'surfaces.json', '--base', 'main~1', '--json'],
      { cwd: repo, encoding: 'utf8' },
    );
    assert.deepEqual(JSON.parse(res.stdout).changed, ['src/theme.css'], res.stderr);
  });
});

test('styleproof-affected: a changed affected.surfaces map in the config file forces all', () => {
  withBaseRepo('styleproof-affected-config-surfaces-', ({ repo, git }) => {
    // The map comes from styleproof.config.json, which Dashboard imports; a commit remaps home.
    const graph = JSON.parse(fs.readFileSync(path.join(repo, 'graph.depcruise.json'), 'utf8'));
    graph.modules
      .find((m) => m.source === 'src/pages/Dashboard.tsx')
      .dependencies.push({ resolved: 'styleproof.config.json', dynamic: false });
    graph.modules.push({ source: 'styleproof.config.json', dependencies: [] });
    fs.writeFileSync(path.join(repo, 'graph.depcruise.json'), JSON.stringify(graph));
    const config = (surfaces) => JSON.stringify({ affected: { surfaces } });
    fs.writeFileSync(path.join(repo, 'styleproof.config.json'), config(SURFACES));
    git('add', '-A');
    git('commit', '-q', '--amend', '-m', 'head');
    fs.writeFileSync(
      path.join(repo, 'styleproof.config.json'),
      config({ ...SURFACES, home: 'src/pages/Dashboard.tsx' }),
    );
    git('commit', '-q', '-am', 'remap home');
    const res = spawnSync(
      process.execPath,
      [AFFECTED, '--graph', 'graph.depcruise.json', '--base', 'main~1', '--json'],
      {
        cwd: repo,
        encoding: 'utf8',
      },
    );
    assert.equal(res.status, 3, res.stderr);
    const verdict = JSON.parse(res.stdout);
    assert.equal(verdict.reason, 'styleproof.config.json changed, so a capture key may name a different page');
    assert.deepEqual(verdict.reuse, []);
  });
});

test('styleproof-affected: a staged rename source recreated on disk with new bytes is a change', () => {
  withBaseRepo('styleproof-affected-rename-recreated-', ({ repo, git }) => {
    // Home reads theme.json; Dashboard reads archive.json. A commit edits the palette, then the file
    // is moved to archive.json (staged) and theme.json is written again with the edited palette.
    const graph = JSON.parse(fs.readFileSync(path.join(repo, 'graph.depcruise.json'), 'utf8'));
    graph.modules
      .find((m) => m.source === 'src/pages/Home.tsx')
      .dependencies.push({ resolved: 'theme.json', dynamic: false });
    graph.modules
      .find((m) => m.source === 'src/pages/Dashboard.tsx')
      .dependencies.push({ resolved: 'archive.json', dynamic: false });
    graph.modules.push({ source: 'theme.json', dependencies: [] }, { source: 'archive.json', dependencies: [] });
    fs.writeFileSync(path.join(repo, 'graph.depcruise.json'), JSON.stringify(graph));
    const theme = (brand) =>
      JSON.stringify({ brand, ...Object.fromEntries([...Array(30).keys()].map((i) => [`tone${i}`, i])) }, null, 2);
    fs.writeFileSync(path.join(repo, 'theme.json'), theme('blue'));
    git('add', '-A');
    git('commit', '-q', '--amend', '-m', 'head');
    fs.writeFileSync(path.join(repo, 'theme.json'), theme('red'));
    git('commit', '-q', '-am', 'red palette');
    git('mv', 'theme.json', 'archive.json');
    fs.writeFileSync(path.join(repo, 'theme.json'), theme('red'));
    const res = spawnSync(
      process.execPath,
      [AFFECTED, '--graph', 'graph.depcruise.json', '--surfaces', 'surfaces.json', '--base', 'main~1', '--json'],
      { cwd: repo, encoding: 'utf8' },
    );
    assert.equal(res.status, 0, res.stderr);
    const verdict = JSON.parse(res.stdout);
    assert.ok(verdict.changed.includes('theme.json'), JSON.stringify(verdict));
    assert.ok(verdict.recapture.includes('home'), JSON.stringify(verdict));
  });
});

test('styleproof-affected: an unlisted file is not blamed when the planner gives all for another cause', () => {
  withBaseRepo('styleproof-affected-reason-other-cause-', ({ repo, git, verdict }) => {
    // Pricing loads a module by a computed name, so reachability cannot be trusted whatever changed.
    fs.appendFileSync(path.join(repo, 'src/pages/Pricing.tsx'), '\nexport const load = (name) => import(name);\n');
    git('commit', '-q', '-am', 'computed import');
    fs.writeFileSync(path.join(repo, 'src/scratch.ts'), 'export const x = 1;\n');
    const res = verdict();
    assert.equal(res.status, 3, res.stderr);
    assert.ok(!(res.reason ?? '').includes('scratch'), JSON.stringify(res));
  });
});

test('styleproof-affected: a committed page input removed only from the index is still a change', () => {
  withBaseRepo('styleproof-affected-committed-uncached-', ({ repo, git, verdict }) => {
    // Home fetches public/theme.json; the head commit adds it, then it is removed from the index only.
    const graph = JSON.parse(fs.readFileSync(path.join(repo, 'graph.depcruise.json'), 'utf8'));
    graph.modules
      .find((m) => m.source === 'src/pages/Home.tsx')
      .dependencies.push({ resolved: 'public/theme.json', dynamic: false });
    graph.modules.push({ source: 'public/theme.json', dependencies: [] });
    fs.writeFileSync(path.join(repo, 'graph.depcruise.json'), JSON.stringify(graph));
    git('add', '-A');
    git('commit', '-q', '--amend', '-m', 'head');
    fs.mkdirSync(path.join(repo, 'public'));
    fs.writeFileSync(path.join(repo, 'public/theme.json'), '{"brand":"purple"}\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'add theme');
    git('rm', '-q', '--cached', 'public/theme.json');
    const res = verdict();
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(res.changed, ['public/theme.json']);
    assert.deepEqual(res.recapture, ['home']);
  });
});

test('styleproof-affected: a rename source copied back unchanged after a move onto --graph is no change', () => {
  withBaseRepo('styleproof-affected-rename-graph-copied-back-', ({ repo, git }) => {
    // seed.json holds a valid graph; it is moved onto dc.json (staged) and copied back byte for byte.
    fs.copyFileSync(path.join(repo, 'graph.depcruise.json'), path.join(repo, 'seed.json'));
    git('add', '-A');
    git('commit', '-q', '--amend', '-m', 'head');
    git('commit', '-q', '--allow-empty', '-m', 'head 2');
    git('mv', 'seed.json', 'dc.json');
    fs.copyFileSync(path.join(repo, 'dc.json'), path.join(repo, 'seed.json'));
    const res = spawnSync(
      process.execPath,
      [AFFECTED, '--graph', 'dc.json', '--surfaces', 'surfaces.json', '--base', 'main~1', '--json'],
      { cwd: repo, encoding: 'utf8' },
    );
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(JSON.parse(res.stdout).changed, []);
  });
});

test('styleproof-affected: an edit inside a submodule is seen whatever its ignore setting', () => {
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
      assert.ok(res.changed.includes('theme'), JSON.stringify(res));
    } finally {
      rmTmp(sub);
    }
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
      assert.equal(res.reason, 'src/odd\\u000aname.ts is not in the dependency graph');
    });
  },
);

test(
  'styleproof-affected: an index-only removal of a file with a tab in its name changes nothing',
  { skip: process.platform === 'win32' },
  () => {
    withBaseRepo('styleproof-affected-tab-name-', ({ repo, git, verdict }) => {
      fs.writeFileSync(path.join(repo, 'src/odd\tname.module.css'), '.a { color: red; }\n');
      git('add', '-A');
      git('commit', '-q', '--amend', '-m', 'head');
      git('commit', '-q', '--allow-empty', '-m', 'head 2');
      git('rm', '-q', '--cached', 'src/odd\tname.module.css');
      const res = verdict();
      assert.equal(res.status, 0, res.stderr);
      assert.deepEqual(res.changed, []);
    });
  },
);

test('styleproof-affected: the reason names the unlisted file, not a listed dependency target', () => {
  withBaseRepo('styleproof-affected-target-', ({ repo, git }) => {
    // Home imports palette.json, which the regenerated (untracked) graph lists only as a target.
    const graph = JSON.parse(fs.readFileSync(path.join(repo, 'graph.depcruise.json'), 'utf8'));
    graph.modules
      .find((m) => m.source === 'src/pages/Home.tsx')
      .dependencies.push({ resolved: 'src/palette.json', dynamic: false });
    fs.writeFileSync(path.join(repo, 'dc.json'), JSON.stringify(graph));
    fs.writeFileSync(path.join(repo, 'src/palette.json'), '{"brand":"red"}\n');
    git('add', 'src/palette.json');
    git('commit', '-q', '--amend', '-m', 'head');
    fs.writeFileSync(path.join(repo, 'src/scratch.ts'), 'export const x = 1;\n');
    const run = spawnSync(
      process.execPath,
      [AFFECTED, '--graph', 'dc.json', '--surfaces', 'surfaces.json', '--base', 'main~1', '--json'],
      { cwd: repo, encoding: 'utf8' },
    );
    const res = { status: run.status, stderr: run.stderr, ...JSON.parse(run.stdout || '{}') };
    assert.equal(res.status, 3, res.stderr);
    assert.deepEqual(res.changed, ['src/palette.json', 'src/scratch.ts']);
    assert.match(res.reason, /^src\/scratch\.ts is not in the dependency graph$/);
  });
});

test(
  'styleproof-affected: --base fails closed when only the untracked listing fails',
  { skip: process.platform === 'win32' },
  () => {
    withBaseRepo('styleproof-affected-untracked-fails-', ({ repo }) => {
      // A git wrapper that fails `ls-files` only; every other git command runs as usual.
      const bin = path.join(repo, '.fake-git');
      fs.mkdirSync(bin);
      const realGit = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
      fs.writeFileSync(
        path.join(bin, 'git'),
        `#!/bin/sh\nfor a in "$@"; do [ "$a" = ls-files ] && { echo 'ls-files failed' >&2; exit 128; }; done\nexec "${realGit}" "$@"\n`,
        { mode: 0o755 },
      );
      const res = spawnSync(
        process.execPath,
        [AFFECTED, '--graph', 'graph.depcruise.json', '--surfaces', 'surfaces.json', '--base', 'main~1', '--json'],
        { cwd: repo, encoding: 'utf8', env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` } },
      );
      assert.equal(res.status, 3, res.stderr);
      const out = JSON.parse(res.stdout);
      assert.equal(out.verdict, 'all');
      assert.equal(out.reason, 'the untracked files could not be listed');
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
