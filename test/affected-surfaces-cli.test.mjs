import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tryComputeAffectedVerdict } from '../dist/selective-remap.js';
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

function withOutsideRootChange(changed, runCase) {
  const repo = mkTmp('styleproof-affected-outside-');
  const root = path.join(repo, 'packages/app');
  const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
  const local = 'shared/Theme.tsx';
  const outside = '../shared/Theme.tsx';
  // Older git-path mapping can also mistake the repo-relative spelling for a local module.
  const repoRelative = 'packages/shared/Theme.tsx';
  const surfaces = { home: 'Home.tsx', about: 'About.tsx' };
  const modules = [
    { source: local },
    { source: repoRelative },
    { source: outside },
    { source: surfaces.home, dependencies: [local, repoRelative, outside].map((resolved) => ({ resolved })) },
    { source: surfaces.about },
  ];
  const write = (file, contents) => {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, contents);
  };
  const commit = () => {
    git('add', '-A');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '-qm', 'test snapshot');
    return git('rev-parse', 'HEAD');
  };
  try {
    git('init', '-q');
    for (const { source } of modules) write(source, 'export const theme = {};\n');
    write(changed, 'export const value = 0;\n');
    write('graph.json', JSON.stringify({ modules }));
    const baseSha = commit();
    write(changed, changed === outside ? 'createGlobalStyle`body { color: red; }`;\n' : 'export const value = 1;\n');
    const headSha = commit();
    runCase({ root, baseSha, headSha, surfaces });
  } finally {
    rmTmp(repo);
  }
}

for (const changed of ['../shared/Theme.tsx', '../shared/Unused.tsx']) {
  test(`outside capture root: CI planner fully recaptures for ${changed}`, () => {
    withOutsideRootChange(changed, ({ root, baseSha, headSha, surfaces }) => {
      const { verdict, reason } = tryComputeAffectedVerdict({
        root,
        baseSha,
        headSha,
        configDir: root,
        affected: { graph: 'graph.json', surfaces },
      });
      assert.equal(verdict, 'all');
      if (changed.endsWith('/Theme.tsx')) assert.match(reason, /\.\.\/shared\/Theme\.tsx/);
    });
  });

  for (const source of ['--changed', '--base']) {
    test(`outside capture root: CLI ${source} fully recaptures for ${changed}`, () => {
      withOutsideRootChange(changed, ({ root, baseSha, surfaces }) => {
        const res = run(
          [
            '--graph',
            'graph.json',
            ...Object.entries(surfaces).flatMap(([key, file]) => ['--surface', `${key}=${file}`]),
            source,
            source === '--base' ? baseSha : changed,
            '--json',
          ],
          root,
        );
        const verdict = JSON.parse(res.stdout);
        assert.deepEqual(verdict.reuse, []);
        assert.equal(verdict.verdict, 'all');
        assert.equal(res.status, 3, res.stderr);
        if (changed.endsWith('/Theme.tsx')) assert.match(verdict.reason, /\.\.\/shared\/Theme\.tsx/);
      });
    });
  }
}
