import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadStyleMap } from '../dist/index.js';
import { CLI_SPAWN_TIMEOUT_MS, childTimeoutError, spawnSyncToCompletion } from './helpers.mjs';
import { nodeTestEnv } from '../scripts/run-node-test.mjs';

// Every test here builds its own fixture (mkdtemp / own page); none reads another
// test's output. Declare the file parallel so its tests spread across workers —
// serial-in-one-worker made this file the long pole of the e2e wall time.
test.describe.configure({ mode: 'parallel' });

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const CLI = path.join(root, 'bin/styleproof.mjs');
const INIT = path.join(root, 'bin/styleproof-init.mjs');
const MAP = path.join(root, 'bin/styleproof-map.mjs');
const DIFF = path.join(root, 'bin/styleproof-diff.mjs');
const REPORT = path.join(root, 'bin/styleproof-report.mjs');
const PLAYWRIGHT_BIN = path.join(root, 'node_modules/.bin');

// Ports are handed to child processes/servers only AFTER this returns, so the
// obvious "bind :0, close, reuse the number" probe races the other workers under
// `workers: '100%'` — a sibling can grab the port inside the close→rebind window
// (a rare, unreproducible e2e flake). Instead each worker owns a DISJOINT range
// keyed by Playwright's TEST_PARALLEL_INDEX and hands out sequential candidates,
// binding each once only to skip ports held by unrelated processes. No two
// workers ever probe the same port, so the close→rebind window cannot race.
// The ranges also sit below every OS's ephemeral port range (Linux starts at
// 32768, macOS and Windows at 49152). Inside it, the OS can hand a probed port to
// any outgoing connection or listen(0) before the child server binds it (#798).
const EPHEMERAL_PORT_FLOOR = 32768;
const PORTS_PER_WORKER = 200;
// Concurrent worktrees can select separate blocks without changing the fixtures.
const WORKER_PORT_BASE =
  Number(process.env.STYLEPROOF_E2E_PORT_BASE ?? 20000) +
  Number(process.env.TEST_PARALLEL_INDEX ?? 0) * PORTS_PER_WORKER;
let nextPortOffset = 0;
async function freePort(): Promise<number> {
  if (WORKER_PORT_BASE + PORTS_PER_WORKER > EPHEMERAL_PORT_FLOOR) {
    throw new Error(`worker port range ${WORKER_PORT_BASE}+ reaches the OS ephemeral range at ${EPHEMERAL_PORT_FLOOR}`);
  }
  for (let attempts = 0; attempts < PORTS_PER_WORKER; attempts++) {
    const candidate = WORKER_PORT_BASE + (nextPortOffset++ % PORTS_PER_WORKER);
    const usable = await new Promise<boolean>((resolve) => {
      const server = net.createServer();
      server.once('error', () => resolve(false));
      server.listen(candidate, '127.0.0.1', () => server.close(() => resolve(true)));
    });
    if (usable) return candidate;
  }
  throw new Error(`no free port in this worker's range ${WORKER_PORT_BASE}-${WORKER_PORT_BASE + PORTS_PER_WORKER - 1}`);
}

// Poll until a spawned server accepts connections, instead of sleeping a fixed interval
// that a loaded CI runner can outlast. Bounded so a server that never binds fails loudly.
async function waitForPort(port: number, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const open = await new Promise<boolean>((resolve) => {
      const socket = net.connect(port, '127.0.0.1');
      socket.once('connect', () => {
        socket.destroy();
        resolve(true);
      });
      socket.once('error', () => resolve(false));
    });
    if (open) return;
    if (Date.now() > deadline)
      throw new Error(`server on 127.0.0.1:${port} did not accept connections in ${timeoutMs}ms`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

function commandEnv(env: NodeJS.ProcessEnv = {}) {
  // Apply the same V8 teardown-deadlock mitigation as the unit harness to
  // nested Playwright runners and all of their CLI/server children.
  const merged = {
    ...nodeTestEnv(process.env),
    PATH: `${PLAYWRIGHT_BIN}${path.delimiter}${process.env.PATH}`,
    CI: '1',
    ...env,
  };
  for (const key of ['GITHUB_BASE_REF', 'GITHUB_SHA', 'GITHUB_HEAD_SHA', 'GITHUB_EVENT_NAME', 'GITHUB_EVENT_PATH']) {
    if (!Object.prototype.hasOwnProperty.call(env, key)) delete merged[key];
  }
  return merged;
}

// Bounded: a blocking spawnSync cannot be interrupted by the test timeout, so a hung
// CLI would hold this worker forever. One past the bound is killed and fails by name.
function run(cwd: string, command: string, args: string[], env: NodeJS.ProcessEnv = {}) {
  return spawnSyncToCompletion(command, args, {
    cwd,
    encoding: 'utf8',
    env: commandEnv(env),
  });
}

// Non-blocking variant: use when an HTTP server hosted IN THIS PROCESS must keep
// serving while the CLI runs (spawnSync blocks the event loop, starving it).
// Same bound and failure as run(), so a hung child is killed rather than leaked.
function runAsync(
  cwd: string,
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv = {},
): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env: commandEnv(env) });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(childTimeoutError(command, args, CLI_SPAWN_TIMEOUT_MS, stdout + stderr));
    }, CLI_SPAWN_TIMEOUT_MS);
    child.on('close', (status) => {
      clearTimeout(timer);
      resolve({ status, stdout, stderr });
    });
  });
}

function git(cwd: string, args: string[]) {
  const result = run(cwd, 'git', args);
  expect(result.status, result.stderr).toBe(0);
  return result;
}

function writeFixtureApp(dir: string, port: number) {
  fs.mkdirSync(path.join(dir, 'node_modules/@playwright'), { recursive: true });
  fs.symlinkSync(root, path.join(dir, 'node_modules/styleproof'), 'dir');
  fs.symlinkSync(
    path.join(root, 'node_modules/@playwright/test'),
    path.join(dir, 'node_modules/@playwright/test'),
    'dir',
  );
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify(
      {
        type: 'module',
        scripts: {
          build: 'node -e ""',
          start: `node server.mjs ${port}`,
        },
      },
      null,
      2,
    ),
  );
  // Give the generated crawler a real nav link immediately. A link-less fixture
  // spends its entire 15 s hydration allowance waiting before each capture,
  // needlessly consuming the bounded CLI runtime under parallel browser load.
  fs.writeFileSync(
    path.join(dir, 'server.mjs'),
    `import http from 'node:http';
const port = Number(process.argv[2]);
http.createServer((req, res) => {
  res.setHeader('content-type', 'text/html');
  res.end(\`<!doctype html><html><head><meta charset="utf-8"><style>
    body { margin: 0; color: rgb(0, 0, 0); }
    main { padding: 32px; }
  </style></head><body><nav><a href="/">Home</a></nav><main>StyleProof fixture</main></body></html>\`);
}).listen(port, '127.0.0.1');
`,
  );
}

test('styleproof setup infers a production server and the generated capture runs it in a real browser', async () => {
  const app = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-cli-flow-'));
  const remote = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-cli-flow-remote-'));
  const port = await freePort();
  try {
    writeFixtureApp(app, port);
    git(app, ['init', '-q']);
    git(app, ['config', 'user.email', 'styleproof@example.test']);
    git(app, ['config', 'user.name', 'StyleProof Test']);
    git(app, ['checkout', '-qb', 'main']);
    git(remote, ['init', '--bare', '-q']);
    git(app, ['remote', 'add', 'origin', remote]);

    const setup = run(app, process.execPath, [
      CLI,
      'setup',
      '--skip-install',
      '--skip-browser',
      '--base-url',
      `http://127.0.0.1:${port}`,
    ]);
    expect(setup.status, setup.stderr + setup.stdout).toBe(0);
    expect(setup.stdout).toContain('StyleProof setup complete');
    expect(fs.readFileSync(path.join(app, 'playwright.styleproof.config.ts'), 'utf8')).toContain(
      'command: "npm run build && npm run start"',
    );
    git(app, ['add', '-A']);
    git(app, ['commit', '-qm', 'styleproof setup']);

    const baseMap = run(app, process.execPath, [CLI, 'capture'], { STYLEPROOF_UPLOAD: '1' });
    expect(baseMap.status, baseMap.stderr + baseMap.stdout).toBe(0);
    // Crawl-by-default keys the root '/' as `index`; the self-link is deduplicated.
    expect(
      fs.readdirSync(path.join(app, '.styleproof/maps/current')).filter((file) => file.endsWith('.json.gz')),
    ).toEqual(['index@1280.json.gz']);

    git(app, ['checkout', '-qb', 'feature']);
    fs.writeFileSync(path.join(app, 'feature.txt'), 'feature');
    git(app, ['add', '-A']);
    git(app, ['commit', '-qm', 'feature']);

    const headMap = run(app, process.execPath, [CLI, 'capture'], { STYLEPROOF_UPLOAD: '1' });
    expect(headMap.status, headMap.stderr + headMap.stdout).toBe(0);

    const blocked = run(app, process.execPath, [CLI, 'compare']);
    expect(blocked.status, blocked.stderr + blocked.stdout).toBe(1);
    expect(blocked.stdout).toContain('completeness NOT asserted');

    const diagnosticJson = path.join(app, 'styleproof-diagnostic.json');
    const diff = run(app, process.execPath, [CLI, 'compare', '--allow-unasserted', '--json', diagnosticJson]);
    expect(diff.status, diff.stderr + diff.stdout).toBe(0);
    const diagnostic = JSON.parse(fs.readFileSync(diagnosticJson, 'utf8'));
    expect(diagnostic.certifiesFully).toBe(false);
    expect(diagnostic.diagnostic).toBe(true);
    expect(diff.stdout).toContain('content/structure not evaluated');

    // Playwright owns the inferred webServer lifecycle. Once capture exits, the
    // same port must be bindable so setup cannot leave a consumer server behind.
    const cleanupProbe = http.createServer();
    await listen(cleanupProbe, port);
    await new Promise<void>((resolve, reject) => cleanupProbe.close((error) => (error ? reject(error) : resolve())));
  } finally {
    fs.rmSync(app, { recursive: true, force: true });
    fs.rmSync(remote, { recursive: true, force: true });
  }
});

test('the spec styleproof setup writes gives the first report a changed-CSS-rules count (#1565)', async () => {
  const app = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-cli-flow-reach-'));
  const port = await freePort();
  try {
    writeFixtureApp(app, port);
    git(app, ['init', '-q']);
    git(app, ['config', 'user.email', 'styleproof@example.test']);
    git(app, ['config', 'user.name', 'StyleProof Test']);
    git(app, ['checkout', '-qb', 'main']);
    const setup = run(app, process.execPath, [
      CLI,
      'setup',
      '--skip-install',
      '--skip-browser',
      '--base-url',
      `http://127.0.0.1:${port}`,
    ]);
    expect(setup.status, setup.stderr + setup.stdout).toBe(0);
    expect(fs.readFileSync(path.join(app, 'e2e/styleproof.spec.ts'), 'utf8')).toContain('  captureReach: true,');
    git(app, ['add', '-A']);
    git(app, ['commit', '-qm', 'styleproof setup']);
    const base = run(app, process.execPath, [CLI, 'capture', '--dir', 'base']);
    expect(base.status, base.stderr + base.stdout).toBe(0);

    // One visible CSS edit: the body text colour.
    const server = path.join(app, 'server.mjs');
    const source = fs.readFileSync(server, 'utf8');
    expect(source).toContain('color: rgb(0, 0, 0);');
    fs.writeFileSync(server, source.replace('color: rgb(0, 0, 0);', 'color: rgb(124, 58, 237);'));
    git(app, ['commit', '-qam', 'restyle']);
    const head = run(app, process.execPath, [CLI, 'capture', '--dir', 'head']);
    expect(head.status, head.stderr + head.stdout).toBe(0);

    const out = path.join(app, 'out');
    const report = run(app, process.execPath, [REPORT, '.styleproof/maps/base', '.styleproof/maps/head', '--out', out]);
    // The default verdict: changes to review, reported; reach holds nothing under the default changeReach.
    expect(report.status, report.stderr + report.stdout).toBe(1);
    expect(report.stdout).toContain('✗ 1 changed surface(s)');
    const markdown = fs.readFileSync(path.join(out, 'report.md'), 'utf8');
    // The edited body rule is inherited by the nav and main, so three elements change; one CSS rule changed.
    expect(markdown).toContain('**3 changes to review** on `index` at 1280px wide: 3 elements, 1 changed CSS rule.');
    const json = JSON.parse(fs.readFileSync(path.join(out, 'report.json'), 'utf8'));
    expect(json.reach).toMatchObject({ level: 'warn', blocking: 0, counts: { reached: 1 } });
  } finally {
    fs.rmSync(app, { recursive: true, force: true });
  }
});

test('served CSS that differs between self-check loads, with no visible change: diff and report exit 0 by default, 1 under changeReach: gate (#1565)', async () => {
  const app = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-cli-flow-unstable-'));
  const port = await freePort();
  try {
    writeFixtureApp(app, port);
    // Each load adds a rule for a class no element has: the served CSS differs, computed styles do not.
    const server = path.join(app, 'server.mjs');
    const source = fs.readFileSync(server, 'utf8');
    expect(source).toContain('</style></head>');
    fs.writeFileSync(
      server,
      source.replace(
        '</style></head>',
        "</style><script>document.head.append(Object.assign(document.createElement('style'), { textContent: '.r' + Math.random().toString(36).slice(2) + ' { color: red; }' }));</script></head>",
      ),
    );
    git(app, ['init', '-q']);
    git(app, ['config', 'user.email', 'styleproof@example.test']);
    git(app, ['config', 'user.name', 'StyleProof Test']);
    git(app, ['checkout', '-qb', 'main']);
    const setup = run(app, process.execPath, [
      CLI,
      'setup',
      '--skip-install',
      '--skip-browser',
      '--base-url',
      `http://127.0.0.1:${port}`,
    ]);
    expect(setup.status, setup.stderr + setup.stdout).toBe(0);
    // Declare the one route, as the spec's comment shows, so completeness is asserted.
    const spec = path.join(app, 'e2e/styleproof.spec.ts');
    const generated = fs.readFileSync(spec, 'utf8');
    expect(generated).toContain('  captureReach: true,');
    fs.writeFileSync(spec, generated.replace("  from: '/',", "  from: '/',\n  expected: ['index'],"));
    git(app, ['add', '-A']);
    git(app, ['commit', '-qm', 'styleproof setup']);
    const sha = git(app, ['rev-parse', 'HEAD']).stdout.trim();

    // Two captures of the same clean commit: no visible change, and each map's reach is unknown.
    for (const dir of ['a', 'b']) {
      const capture = run(app, process.execPath, [CLI, 'capture', '--dir', dir]);
      expect(capture.status, capture.stderr + capture.stdout).toBe(0);
      expect(loadStyleMap(path.join(app, '.styleproof/maps', dir, 'index@1280.json.gz')).reach?.unknown).toMatch(
        /^not reproducible across self-check reads: rule (?:added|removed): \.r/,
      );
    }
    const bound = ['--expected-before-sha', sha, '--expected-after-sha', sha];
    const maps = ['.styleproof/maps/a', '.styleproof/maps/b'];
    const clis = () => ({
      diff: run(app, process.execPath, [DIFF, ...maps, ...bound]),
      report: run(app, process.execPath, [REPORT, ...maps, ...bound, '--out', path.join(app, 'out')]),
    });
    const byDefault = clis();
    for (const [name, result] of Object.entries(byDefault))
      expect(result.status, `${name}: ${result.stdout}${result.stderr}`).toBe(0);

    const config = path.join(app, 'styleproof.config.ts');
    const configured = fs.readFileSync(config, 'utf8');
    expect(configured).toContain('export default defineConfig({');
    fs.writeFileSync(
      config,
      configured.replace('export default defineConfig({', "export default defineConfig({\n  changeReach: 'gate',"),
    );
    const gated = clis();
    for (const [name, result] of Object.entries(gated))
      expect(result.status, `${name}: ${result.stdout}${result.stderr}`).toBe(1);
    expect(gated.diff.stdout).toContain(
      "evidence gap(s) — certify fails; review-gate needs approval (changeReach: 'gate')",
    );
    expect(gated.report.stdout).toContain('✗ reach gate — 2 changed CSS rule(s) or reach evidence gap(s)');
  } finally {
    fs.rmSync(app, { recursive: true, force: true });
  }
});

test('styleproof-capture --crawl --require-full-coverage: exit 0 when covered, exit 4 on residue', async () => {
  const CAPTURE = path.join(root, 'bin/styleproof-capture.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-cov-cli-'));
  const covered = path.join(dir, 'covered.html');
  const withDead = path.join(dir, 'dead.html');
  const page = (extraCss: string) => `<!doctype html><html><head><meta charset="utf-8"><style>
      body { margin: 0; } .card { padding: 20px; background: rgb(240,240,245); }
      .modal { display: none; position: fixed; inset: 20% 25%; background: rgb(250,250,255); }
      .modal.open { display: block; } ${extraCss}
      button { cursor: pointer; }
    </style></head><body>
      <main class="card"><button id="open">Open</button></main>
      <div class="modal" id="m">modal content</div>
      <script>document.getElementById('open').onclick = () => document.getElementById('m').classList.add('open');</script>
    </body></html>`;
  fs.writeFileSync(covered, page(''));
  fs.writeFileSync(withDead, page('.ghost { color: rgb(9,9,9); }'));
  try {
    const ok = run(dir, 'node', [
      CAPTURE,
      'file://' + covered,
      '--crawl',
      '--no-screenshots',
      '--out',
      path.join(dir, 'a'),
      '--require-full-coverage',
    ]);
    expect(ok.stdout).toContain('✓ coverage: all');
    expect(ok.status, 'fully covered page exits 0').toBe(0);

    const gap = run(dir, 'node', [
      CAPTURE,
      'file://' + withDead,
      '--crawl',
      '--no-screenshots',
      '--out',
      path.join(dir, 'b'),
      '--require-full-coverage',
    ]);
    expect(gap.stdout).toContain('ghost');
    expect(gap.status, 'coverage residue exits 4').toBe(4);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// process.exit() straight after the crawl could deadlock Node's teardown (a V8 worker waiting for
// a main-thread GC while exit joins it): the CLI printed its whole report, then sat at 0% CPU with
// no browser left, forever. Every post-work exit drains instead, so the spies below must never fire.

/** Write a preload (for `node --import`) that reports every process.exit() call on stderr, then
 *  exits as asked. exitWhenDrained's fallback also calls process.exit(), so a CLI that lingers
 *  on a leaked handle until the fallback fires is caught too. Returns its file URL. */
function writeExitSpy(dir: string) {
  const spy = path.join(dir, 'exit-spy.mjs');
  fs.writeFileSync(
    spy,
    'const exit = process.exit;\nprocess.exit = (code) => { process.stderr.write(`process.exit(${code}) called\\n`); exit(code); };\n',
  );
  return pathToFileURL(spy).href;
}

test('styleproof-capture exits without process.exit() after a crawl, a failed crawl, or a capture', async () => {
  const CAPTURE = path.join(root, 'bin/styleproof-capture.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-capture-exit-'));
  const spy = writeExitSpy(dir);
  const page = path.join(dir, 'residue.html');
  fs.writeFileSync(
    page,
    '<!doctype html><html><head><style>.card { padding: 8px; } .ghost { color: rgb(9,9,9); }</style></head><body><main class="card">card</main></body></html>',
  );
  const cases = [
    {
      name: 'crawl with coverage residue',
      args: ['file://' + page, '--crawl', '--no-screenshots', '--require-full-coverage', '--out', path.join(dir, 'a')],
      status: 4,
    },
    {
      name: 'crawl of a missing page',
      args: ['file://' + path.join(dir, 'missing.html'), '--crawl', '--out', path.join(dir, 'b')],
      status: 3,
    },
    {
      name: 'single-state capture',
      args: ['file://' + page, '--widths', '800', '--no-screenshots', '--out', path.join(dir, 'c')],
      status: 0,
    },
  ];
  try {
    for (const { name, args, status } of cases) {
      const result = run(dir, 'node', ['--import', spy, CAPTURE, ...args]);
      expect(result.status, `${name}: ${result.stderr}`).toBe(status);
      expect(result.stderr, `${name} exited through process.exit()`).not.toContain('process.exit(');
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('styleproof-report and styleproof-diff exit without process.exit() after a clean or a changed compare', async () => {
  const CAPTURE = path.join(root, 'bin/styleproof-capture.mjs');
  const REPORT = path.join(root, 'bin/styleproof-report.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-compare-exit-'));
  const spy = writeExitSpy(dir);
  const repo = path.join(dir, 'repo');
  const page = path.join(repo, 'index.html');
  const demo = fs.readFileSync(path.join(root, 'example/demo/index.html'), 'utf8');
  const bodyColor = 'color: rgb(214, 228, 232);';
  expect(demo).toContain(bodyColor);
  try {
    fs.mkdirSync(repo);
    fs.writeFileSync(page, demo);
    git(repo, ['init', '-q']);
    git(repo, ['add', '-A']);
    git(repo, ['-c', 'user.email=styleproof@example.test', '-c', 'user.name=StyleProof Test', 'commit', '-qm', 'page']);
    const sha = git(repo, ['rev-parse', 'HEAD']).stdout.trim();
    // Captures land outside the repository, so the committed page binds both clean manifests to `sha`.
    const capture = (out: string) => {
      const result = run(repo, 'node', [CAPTURE, 'file://' + page, '--widths', '1280', '--out', path.join(dir, out)]);
      expect(result.status, result.stderr).toBe(0);
    };
    capture('base');
    capture('same');
    fs.writeFileSync(page, demo.replace(bodyColor, 'color: rgb(200, 228, 232);'));
    capture('changed');

    const trusted = ['--expected-before-sha', sha, '--expected-after-sha', sha];
    const cases = [
      {
        name: 'clean report',
        bin: REPORT,
        args: ['base', 'same', '--out', 'clean-report', '--layout', 'legacy', ...trusted],
        status: 0,
      },
      {
        name: 'changed report',
        bin: REPORT,
        args: ['base', 'changed', '--out', 'changed-report', '--layout', 'legacy'],
        status: 1,
      },
      { name: 'clean diff', bin: DIFF, args: ['base', 'same', '--allow-unasserted', ...trusted], status: 0 },
      { name: 'changed diff', bin: DIFF, args: ['base', 'changed', '--allow-unasserted'], status: 1 },
    ];
    for (const { name, bin, args, status } of cases) {
      const result = run(dir, 'node', ['--import', spy, bin, ...args]);
      expect(result.status, `${name}: ${result.stderr}${result.stdout}`).toBe(status);
      expect(result.stderr, `${name} exited through process.exit()`).not.toContain('process.exit(');
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('styleproof-report two-directory diagnostic shows a demo colour change without a legacy-pairs file', async () => {
  const CAPTURE = path.join(root, 'bin/styleproof-capture.mjs');
  const REPORT = path.join(root, 'bin/styleproof-report.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-two-dir-report-'));
  const page = path.join(dir, 'index.html');
  const demo = fs.readFileSync(path.join(root, 'example/demo/index.html'), 'utf8');
  const bodyColor = 'color: rgb(214, 228, 232);';
  expect(demo).toContain(bodyColor);
  // The empty ledger arms the legacy-pair gate, as a consumer's committed one does.
  fs.writeFileSync(path.join(dir, 'styleproof.product-state.json'), '{}\n');
  try {
    const capture = (out: string) =>
      run(dir, 'node', [CAPTURE, 'file://' + page, '--widths', '1280', '--out', path.join(dir, out)]);
    fs.writeFileSync(page, demo);
    const base = capture('base');
    expect(base.status, base.stderr).toBe(0);
    fs.writeFileSync(page, demo.replace(bodyColor, 'color: rgb(200, 228, 232);'));
    const head = capture('head');
    expect(head.status, head.stderr).toBe(0);

    const out = path.join(dir, 'report');
    const report = run(dir, 'node', [REPORT, 'base', 'head', '--out', out, '--layout', 'legacy']);
    expect(report.status, report.stderr).toBe(1);
    const markdown = fs.readFileSync(path.join(out, 'report.md'), 'utf8');
    expect(markdown).toContain('UNVERIFIED DIAGNOSTIC');
    expect(markdown).toContain('Product-state identity unproven');
    expect(markdown).toContain('`color`');
    expect(markdown).toContain('#c8e4e8');
    expect(fs.readdirSync(path.join(out, 'crops')).length).toBeGreaterThan(0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// A page whose ONLY stylesheet is served cross-origin with no CORS header: the
// browser applies it but the CSSOM can't read it (`sheet.cssRules` throws). This
// is the exact condition the fail-loud contract is about — the crawl must not
// silently sweep a single 1280px width, and --require-full-coverage must not
// certify completeness while blind to the sheet's whole vocabulary.
function listen(server: http.Server, port: number): Promise<void> {
  return new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
}

async function serveCrossOriginStyleApp(pagePort: number, cssPort: number) {
  const cssServer = http.createServer((_req, res) => {
    // No Access-Control-Allow-Origin → cross-origin CSSOM read throws.
    res.setHeader('content-type', 'text/css');
    res.end('.card{padding:20px} @media (min-width: 700px){ .card{padding:40px} }');
  });
  const pageServer = http.createServer((_req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(
      `<!doctype html><html><head><meta charset="utf-8">` +
        `<link rel="stylesheet" href="http://127.0.0.1:${cssPort}/styles.css">` +
        `</head><body><main class="card">hello</main></body></html>`,
    );
  });
  await Promise.all([listen(cssServer, cssPort), listen(pageServer, pagePort)]);
  return () => {
    cssServer.close();
    pageServer.close();
  };
}

test('styleproof-capture --crawl: fails loud on an unreadable cross-origin stylesheet (no silent 1280-only sweep)', async () => {
  const CAPTURE = path.join(root, 'bin/styleproof-capture.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-xorigin-'));
  const pagePort = await freePort();
  const cssPort = await freePort();
  const stop = await serveCrossOriginStyleApp(pagePort, cssPort);
  try {
    // No --widths → breakpoint detection runs, hits the unreadable sheet, and MUST throw.
    const res = await runAsync(dir, 'node', [
      CAPTURE,
      `http://127.0.0.1:${pagePort}/`,
      '--crawl',
      '--no-screenshots',
      '--out',
      path.join(dir, 'a'),
    ]);
    expect(res.status, 'crawl exits non-zero when breakpoints are undetectable').not.toBe(0);
    expect(res.stderr + res.stdout).toMatch(/unreadable|cross-origin/i);
    // The message advises pinning --widths, matching the one-shot path.
    expect(res.stderr + res.stdout).toMatch(/widths/);
  } finally {
    stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('styleproof-capture --crawl --require-full-coverage: exit 4 with named residue for an unreadable cross-origin sheet', async () => {
  const CAPTURE = path.join(root, 'bin/styleproof-capture.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-xorigin-cov-'));
  const pagePort = await freePort();
  const cssPort = await freePort();
  const stop = await serveCrossOriginStyleApp(pagePort, cssPort);
  try {
    // Pin --widths so breakpoint detection is skipped and the crawl reaches the
    // coverage check: the cross-origin sheet is unreadable, so its class
    // vocabulary can't be proven covered → residue → exit 4.
    const res = await runAsync(dir, 'node', [
      CAPTURE,
      `http://127.0.0.1:${pagePort}/`,
      '--crawl',
      '--no-screenshots',
      '--widths',
      '1280',
      '--out',
      path.join(dir, 'a'),
      '--require-full-coverage',
    ]);
    expect(res.stdout, 'unreadable sheet named as residue').toMatch(/stylesheet\(s\) unreadable/);
    expect(res.stdout).toMatch(new RegExp(`127\\.0\\.0\\.1:${cssPort}`));
    expect(res.status, 'unreadable-sheet residue exits 4').toBe(4);
  } finally {
    stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// An append-generator: each click appends a node with a BRAND-NEW class, so the
// structural fingerprint never repeats — dedup can NOT terminate the crawl. Only
// the --max-depth cap can. This proves the cap binds (the audit found no test
// that did). Without the cap this crawl recurses until maxStates; with a small
// cap it stops at a bounded, predictable surface count.
async function serveAppendGeneratorApp(port: number) {
  const server = http.createServer((_req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(
      `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0}</style></head><body>` +
        `<button id="add">Add</button><div id="list"></div>` +
        `<script>let n=0;document.getElementById('add').onclick=()=>{` +
        `const d=document.createElement('div');n++;d.className='row-'+n;d.textContent='row '+n;` +
        `document.getElementById('list').appendChild(d);};</script>` +
        `</body></html>`,
    );
  });
  await listen(server, port);
  return () => server.close();
}

test('styleproof-capture --crawl: the depth cap binds on an append-generator (dedup alone would not terminate)', async () => {
  const CAPTURE = path.join(root, 'bin/styleproof-capture.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-append-'));
  const port = await freePort();
  const stop = await serveAppendGeneratorApp(port);
  try {
    // Depth 3: every appended row is a fresh identity, so each click opens a new
    // surface — the crawl would run to maxStates if nothing bound it. The cap
    // stops it at a small, finite count. maxStates default is 100000, so a
    // completed crawl with a handful of surfaces proves the DEPTH cap terminated
    // it, not the state ceiling.
    const res = await runAsync(dir, 'node', [
      CAPTURE,
      `http://127.0.0.1:${port}/`,
      '--crawl',
      '--no-screenshots',
      '--max-depth',
      '3',
      '--out',
      path.join(dir, 'a'),
    ]);
    expect(res.status, res.stderr + res.stdout).toBe(0); // terminated, did not hang
    const surfaces = fs.readdirSync(path.join(dir, 'a')).filter((f) => f.endsWith('.json.gz')).length;
    // base + one surface per depth level (1..3) = 4. Bounded and small — proof the
    // cap terminated an otherwise-unbounded append chain.
    expect(surfaces, 'depth cap bounds the append chain to a small finite count').toBeLessThanOrEqual(5);
    expect(surfaces, 'the crawl did drive into the append chain').toBeGreaterThan(1);
  } finally {
    stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// A real multi-page app served over HTTP with a nav linking / → /pricing → /about,
// plus one @media band. Proves crawl-by-default captures the WHOLE surface out of the box.
function writeMultiPageApp(dir: string, port: number) {
  fs.mkdirSync(path.join(dir, 'node_modules/@playwright'), { recursive: true });
  fs.symlinkSync(root, path.join(dir, 'node_modules/styleproof'), 'dir');
  fs.symlinkSync(
    path.join(root, 'node_modules/@playwright/test'),
    path.join(dir, 'node_modules/@playwright/test'),
    'dir',
  );
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({ type: 'module', scripts: { build: 'node -e ""', start: `node server.mjs ${port}` } }, null, 2),
  );
  fs.writeFileSync(
    path.join(dir, 'server.mjs'),
    `import http from 'node:http';
const port = Number(process.argv[2]);
const nav = '<nav><a href="/">Home</a> <a href="/pricing">Pricing</a> <a href="/about">About</a></nav>';
const pages = { '/': '<h1>Home</h1>', '/pricing': '<h1>Pricing</h1>', '/about': '<h1>About</h1>' };
http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  res.setHeader('content-type', 'text/html');
  res.end(\`<!doctype html><html><head><meta charset="utf-8"><style>
    body{margin:0;font-family:system-ui} nav{padding:16px;background:rgb(240,240,245)} nav a{margin-right:12px}
    main{padding:32px} h1{color:rgb(20,20,30)}
    @media (min-width: 700px){ main{padding:48px} }
  </style></head><body>\${nav}<main>\${pages[url] ?? '<h1>404</h1>'}</main></body></html>\`);
}).listen(port, '127.0.0.1');
`,
  );
}

// The CLI crawl must follow the nav too: `styleproof-capture --crawl` on a
// multi-page site captures every same-origin page it links to, each keyed by
// route, with class coverage aggregated across the pages that share the CSS.
// (Before this pinned it, the CLI crawl drove controls but silently dropped
// links — a 3-page site reported "1/1 surfaces, coverage ✓".)
test('styleproof-capture --crawl follows same-origin nav links across pages', async () => {
  const CAPTURE = path.join(root, 'bin/styleproof-capture.mjs');
  const app = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-multipage-cli-'));
  const port = await freePort();
  try {
    writeMultiPageApp(app, port);
    const server = spawn('node', ['server.mjs', String(port)], { cwd: app });
    try {
      await waitForPort(port);
      const out = path.join(app, 'maps');
      const result = await runAsync(app, process.execPath, [
        CAPTURE,
        `http://127.0.0.1:${port}/`,
        '--crawl',
        '--no-screenshots',
        '--widths',
        '1280',
        '--out',
        out,
        '--require-full-coverage',
      ]);
      expect(result.status, result.stderr + result.stdout).toBe(0);
      const files = fs.readdirSync(out);
      expect(
        files.some((f) => /^base@1280\.json\.gz$/.test(f)),
        'entry page captured',
      ).toBe(true);
      for (const key of ['pricing', 'about']) {
        expect(
          files.some((f) => f === `${key}@1280.json.gz`),
          `${key} captured via its nav link`,
        ).toBe(true);
      }
      expect(result.stdout).toContain('across 3 page(s)');
      // Pages share the stylesheet; coverage aggregates across them instead of
      // flagging per-page "missing" classes that render elsewhere.
      expect(result.stdout).toMatch(/✓ coverage \(3 pages\)/);

      // Opt-out: --no-follow-links keeps the old single-page behaviour.
      const solo = path.join(app, 'solo');
      const soloRun = await runAsync(app, process.execPath, [
        CAPTURE,
        `http://127.0.0.1:${port}/`,
        '--crawl',
        '--no-follow-links',
        '--no-screenshots',
        '--widths',
        '1280',
        '--out',
        solo,
      ]);
      expect(soloRun.status, soloRun.stderr + soloRun.stdout).toBe(0);
      expect(fs.readdirSync(solo).some((f) => /pricing|about/.test(f))).toBe(false);
    } finally {
      server.kill();
    }
  } finally {
    fs.rmSync(app, { recursive: true, force: true });
  }
});

for (const { title, entry, landed, settings } of [
  { title: 'a hash entry that redirects', entry: '#/home', landed: '#/dashboard', settings: '#/settings' },
  { title: 'a root that lands on a hashbang route', entry: '', landed: '#!/dashboard', settings: '#!/settings' },
]) {
  test(`styleproof-capture --crawl does not recrawl ${title}`, async () => {
    const CAPTURE = path.join(root, 'bin/styleproof-capture.mjs');
    const port = await freePort();
    const app = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-hash-sweep-'));
    const server = http.createServer((_req, res) => {
      res.setHeader('content-type', 'text/html');
      res.end(`<!doctype html><html><head><style>main{padding:16px}</style></head><body>
        <nav>${entry ? `<a href="${entry}">Entry</a>` : ''}
          <a href="${landed}">Dashboard</a><a href="${settings}">Settings</a></nav>
        <main><h1>Route</h1><p>Content</p><p>Details</p></main>
        <script>
          function render() {
            if (location.hash === ${JSON.stringify(entry)}) history.replaceState(null, '', ${JSON.stringify(landed)});
            document.querySelector('main').className = location.hash === ${JSON.stringify(settings)} ? 'settings' : 'dashboard';
          }
          addEventListener('hashchange', render);
          render();
        </script></body></html>`);
    });
    await listen(server, port);
    try {
      const out = path.join(app, 'maps');
      const result = await runAsync(app, process.execPath, [
        CAPTURE,
        `http://127.0.0.1:${port}/${entry}`,
        '--crawl',
        '--follow-links',
        '--max-states',
        '2',
        '--no-data-states',
        '--no-screenshots',
        '--widths',
        '1280',
        '--out',
        out,
      ]);
      expect(result.status, result.stderr + result.stdout).toBe(0);
      const maps = fs.readdirSync(out).filter((file) => file.endsWith('.json.gz'));
      expect(maps.sort(), 'the entry and landed routes share one capture, leaving budget for settings').toEqual([
        'base@1280.json.gz',
        'settings@1280.json.gz',
      ]);
      const settingsMap = loadStyleMap(path.join(out, 'settings@1280.json.gz'));
      expect(Object.values(settingsMap.elements).map((element) => element.cls)).toContain('settings');
      expect(result.stdout).toContain('across 2 page(s)');
      expect(result.stdout).not.toContain('left uncrawled');
    } finally {
      server.close();
      fs.rmSync(app, { recursive: true, force: true });
    }
  });
}

// A sub-state key can equal a linked page's route key: the entry page's "Account"
// modal and a /account page (state found first), or the /pricing "Plans" panel and
// a /pricing/plans page (page queued first). Each surface needs its own map, or the
// later capture overwrites the earlier one and the lost state is never diffed (#944).
test('styleproof-capture --crawl never lets a sub-state and a linked page share a map', async () => {
  const CAPTURE = path.join(root, 'bin/styleproof-capture.mjs');
  const app = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-crawl-keys-'));
  const port = await freePort();
  let panel = 'rgb(10, 120, 10)';
  const opens = (cls: string, label: string) =>
    `<button onclick="document.body.insertAdjacentHTML('beforeend','<section class=${cls}>${cls}</section>');this.remove()">${label}</button>`;
  const pages: Record<string, string> = {
    '/': `<nav><a href="/account">Account page</a> <a href="/pricing">Pricing</a> <a href="/pricing/plans">All plans</a></nav>${opens('modal', 'Account')}`,
    '/account': '<main class="card">account page</main>',
    '/pricing': opens('panel', 'Plans'),
    '/pricing/plans': '<main class="grid">plan grid</main>',
  };
  // More than 5 body elements per page, so the crawl's mount wait settles at once instead of timing out.
  const header = '<header><b>a</b> <b>b</b> <b>c</b> <b>d</b> <b>e</b></header>';
  const server = http.createServer((req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(
      `<!doctype html><html><head><style>.modal,.card,.grid{height:80px;background:rgb(200,200,250)}` +
        `.panel{height:80px;background:${panel}}</style></head>` +
        `<body>${header}${pages[new URL(req.url ?? '/', 'http://x').pathname] ?? 'not found'}</body></html>`,
    );
  });
  await listen(server, port);
  const crawl = async (out: string) => {
    const args = ['--crawl', '--no-screenshots', '--widths', '1280', '--out', out];
    const result = await runAsync(app, process.execPath, [CAPTURE, `http://127.0.0.1:${port}/`, ...args]);
    expect(result.status, result.stderr + result.stdout).toBe(0);
    return result.stdout;
  };
  const classesIn = (key: string) =>
    Object.values(loadStyleMap(path.join(app, 'base', `${key}@1280.json.gz`)).elements).map((e) => e.cls);
  try {
    const keys = ['base', 'account', 'account-2', 'pricing', 'pricing-plans', 'pricing-plans-2'];
    expect(await crawl('base')).toContain('✓ 6/6 surface(s) across 4 page(s)');
    const maps = fs.readdirSync(path.join(app, 'base')).filter((f) => f.endsWith('.json.gz'));
    expect(maps.sort(), 'one map per reported surface').toEqual(keys.map((k) => `${k}@1280.json.gz`).sort());
    expect(classesIn('account'), 'the entry modal keeps its bare key').toContain('modal');
    expect(classesIn('account-2'), 'the /account page is suffixed').toContain('card');
    expect(classesIn('pricing-plans'), 'the /pricing/plans page keeps its reserved key').toContain('grid');
    expect(classesIn('pricing-plans-2'), 'the /pricing panel is suffixed').toContain('panel');
    const ledger = JSON.parse(fs.readFileSync(path.join(app, 'base', 'styleproof-confidence.json'), 'utf8'));
    const ledgerKeys = new Set(ledger.entries.map((e: { surface: string }) => e.surface));
    expect([...ledgerKeys].sort(), 'the ledger lists every surface').toEqual([...keys].sort());

    // A change to the panel state now reaches the diagnostic diff.
    panel = 'rgb(10, 10, 220)';
    await crawl('head');
    const diff = await runAsync(app, process.execPath, [DIFF, 'base', 'head', '--allow-unasserted']);
    expect(diff.stdout, diff.stderr).toContain('rgb(10, 120, 10) → rgb(10, 10, 220)');
  } finally {
    server.close();
    fs.rmSync(app, { recursive: true, force: true });
  }
});

// Every route serves one shell whose nav mounts late: 150 ms after `load`
// ('late'), or only once the --setup steps enter the unlock code ('gate').
// The entry `/start` redirects to `/`, whose nav links back to `/`.
function writeSettledNavServer(dir: string) {
  fs.writeFileSync(
    path.join(dir, 'server.mjs'),
    `import http from 'node:http';
const [port, mode] = [Number(process.argv[2]), process.argv[3]];
const shell = mode === 'late'
  ? '<h1>Shell</h1><p>Loading</p>'
  : '<input id="code"><button id="enter">Enter</button><p>Locked</p><p>Enter the code</p>';
const show = mode === 'late'
  ? "addEventListener('load', () => setTimeout(mount, 150));"
  : "document.getElementById('enter').onclick = () => { if (document.getElementById('code').value === 'open') mount(); };";
http.createServer((req, res) => {
  if (req.url === '/start') { res.statusCode = 302; res.setHeader('location', '/'); return res.end(); }
  const title = req.url.split('?')[0] === '/child' ? 'Child' : 'Home';
  res.setHeader('content-type', 'text/html');
  res.end(\`<!doctype html><html><head><meta charset="utf-8"><style>main{padding:16px;color:rgb(20,20,30)}</style></head>
<body><main>\${shell}</main><script>
function mount() { document.querySelector('main').innerHTML = '<nav><a href="/">Home</a> <a href="/child">Child</a></nav><h1>\${title}</h1>'; }
\${show}
</script></body></html>\`);
}).listen(port, '127.0.0.1');
`,
  );
}

// The sweep follows the nav the crawl SETTLED on, not a bare reload of the page:
// a client-rendered nav, or one behind the --setup gate, is followed like a
// server-rendered one (#945). Before, both linked pages went uncrawled while the
// run still reported complete confidence.
for (const { mode, title, setup } of [
  { mode: 'late', title: 'a nav that mounts after load', setup: null },
  {
    mode: 'gate',
    title: 'a nav rendered only after --setup',
    setup: [
      { action: 'fill', selector: '#code', value: 'open' },
      { action: 'click', selector: '#enter' },
    ],
  },
]) {
  test(`styleproof-capture --crawl follows ${title}`, async () => {
    const CAPTURE = path.join(root, 'bin/styleproof-capture.mjs');
    const app = fs.mkdtempSync(path.join(os.tmpdir(), `styleproof-settled-nav-${mode}-`));
    const port = await freePort();
    try {
      writeSettledNavServer(app);
      const setupFile = path.join(app, 'setup.json');
      if (setup) fs.writeFileSync(setupFile, JSON.stringify(setup));
      const server = spawn('node', ['server.mjs', String(port), mode], { cwd: app });
      try {
        await waitForPort(port);
        const out = path.join(app, 'maps');
        const result = await runAsync(app, process.execPath, [
          CAPTURE,
          `http://127.0.0.1:${port}/start`,
          '--crawl',
          '--no-screenshots',
          '--widths',
          '1280',
          '--out',
          out,
          ...(setup ? ['--setup', setupFile] : []),
        ]);
        expect(result.status, result.stderr + result.stdout).toBe(0);
        expect(fs.readdirSync(out), 'the linked page is crawled and captured').toContain('child@1280.json.gz');
        // Two pages, not three: the landed `/` is the base already, so no nav link to it is crawled again.
        expect(result.stdout).toContain('across 2 page(s)');
      } finally {
        server.kill();
      }
    } finally {
      fs.rmSync(app, { recursive: true, force: true });
    }
  });
}

// A same-origin href can still 302 off-origin (SSO, /out?url=…). External
// content is nondeterministic and must never enter a map: the CLI sweep skips
// the page loudly and continues; a spec-driven capture fails naming the surface.
test('crawls never capture an off-origin redirect target', async () => {
  const CAPTURE = path.join(root, 'bin/styleproof-capture.mjs');
  const app = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-redirect-'));
  const port = await freePort();
  const externalPort = await freePort();
  try {
    fs.writeFileSync(
      path.join(app, 'server.mjs'),
      `import http from 'node:http';
const port = Number(process.argv[2]);
// A different port is a different origin, without relying on public DNS/TLS.
http.createServer((req, res) => res.end('External fixture')).listen(${externalPort}, '127.0.0.1');
http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url === '/away') { res.statusCode = 302; res.setHeader('location', 'http://127.0.0.1:${externalPort}/'); return res.end(); }
  res.setHeader('content-type', 'text/html');
  res.end('<!doctype html><html><head><style>.k{color:rgb(20,20,30)}</style></head><body>' +
    '<nav><a href="/">Home</a> <a href="/away">Away</a></nav><h1 class="k">Home</h1></body></html>');
}).listen(port, '127.0.0.1');
`,
    );
    const server = spawn('node', ['server.mjs', String(port)], { cwd: app });
    try {
      await waitForPort(port);
      const out = path.join(app, 'maps');
      const result = await runAsync(app, process.execPath, [
        CAPTURE,
        `http://127.0.0.1:${port}/`,
        '--crawl',
        '--no-screenshots',
        '--widths',
        '1280',
        '--out',
        out,
      ]);
      expect(result.status, result.stderr + result.stdout).toBe(0);
      expect(result.stdout).toContain('redirected off-origin');
      expect(result.stdout).toContain('page skipped');
      const files = fs.readdirSync(out);
      expect(
        files.some((f) => /^away@/.test(f)),
        'external page must not be captured',
      ).toBe(false);
      expect(
        files.some((f) => /^base@1280\.json\.gz$/.test(f)),
        'entry page still captured',
      ).toBe(true);

      // An entry URL that itself redirects off-origin is a broken run, not a skip.
      const entryRedirect = await runAsync(app, process.execPath, [
        CAPTURE,
        `http://127.0.0.1:${port}/away`,
        '--crawl',
        '--no-screenshots',
        '--widths',
        '1280',
        '--out',
        path.join(app, 'maps2'),
      ]);
      expect(entryRedirect.status).toBe(3);
      expect(entryRedirect.stderr).toContain('redirected off-origin');
    } finally {
      server.kill();
    }
  } finally {
    fs.rmSync(app, { recursive: true, force: true });
  }
});

// Spec-driven counterpart: a crawl-discovered surface that redirects off-origin
// FAILS the capture naming the surface — a gate capture must never silently
// swallow (or silently skip) a surface it cannot truthfully record.
test('styleproof-map fails loudly when a crawled link redirects off-origin', async () => {
  const app = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-redirect-map-'));
  const port = await freePort();
  const externalPort = await freePort();
  try {
    writeMultiPageApp(app, port);
    // Add an off-origin redirect route + a nav link to it.
    const server = path.join(app, 'server.mjs');
    fs.writeFileSync(
      server,
      fs
        .readFileSync(server, 'utf8')
        .replace(
          "const url = req.url.split('?')[0];",
          `const url = req.url.split('?')[0];\n  if (url === '/away') { res.statusCode = 302; res.setHeader('location', 'http://127.0.0.1:${externalPort}/'); return res.end(); }`,
        )
        // A different port is a different origin, without relying on public DNS/TLS.
        .replace('<a href="/about">About</a>', '<a href="/about">About</a> <a href="/away">Away</a>') +
        `\nhttp.createServer((req, res) => res.end('External fixture')).listen(${externalPort}, '127.0.0.1');\n`,
    );
    git(app, ['init', '-q']);
    git(app, ['config', 'user.email', 'styleproof@example.test']);
    git(app, ['config', 'user.name', 'StyleProof Test']);
    git(app, ['checkout', '-qb', 'main']);
    const init = run(app, process.execPath, [INIT, '--base-url', `http://127.0.0.1:${port}`]);
    expect(init.status, init.stderr).toBe(0);
    git(app, ['add', '-A']);
    git(app, ['commit', '-qm', 'styleproof setup']);

    const map = run(app, process.execPath, [MAP]);
    expect(map.status, 'a surface that cannot be truthfully captured must fail the capture').not.toBe(0);
    expect(map.stdout + map.stderr).toContain('redirected off-origin');
    const mapsDir = path.join(app, '.styleproof/maps/current');
    const files = fs.existsSync(mapsDir) ? fs.readdirSync(mapsDir) : [];
    expect(
      files.some((f) => /^away@/.test(f)),
      'external page must not be captured',
    ).toBe(false);
  } finally {
    fs.rmSync(app, { recursive: true, force: true });
  }
});

// Captures must parallelize ACROSS WORKERS even when the consumer's config pins
// `fullyParallel: false` for its behaviour suite (a real consumer shape, where
// 150 serial surface×width captures made a ~25-minute CI step). The capture
// describe declares parallel mode itself; this pins that a parallel run still
// produces a complete bundle — every surface, ledger, and manifest present.
test('explicit-surface capture fans out across workers under fullyParallel:false', async () => {
  const app = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-parallel-'));
  const port = await freePort();
  try {
    writeMultiPageApp(app, port);
    git(app, ['init', '-q']);
    git(app, ['config', 'user.email', 'styleproof@example.test']);
    git(app, ['config', 'user.name', 'StyleProof Test']);
    git(app, ['checkout', '-qb', 'main']);
    const init = run(app, process.execPath, [INIT, '--base-url', `http://127.0.0.1:${port}`]);
    expect(init.status, init.stderr).toBe(0);
    // The serial-consumer shape: behaviour suite pins fullyParallel:false + workers.
    const configPath = path.join(app, 'playwright.styleproof.config.ts');
    const config = fs.readFileSync(configPath, 'utf8');
    expect(config).toContain('fullyParallel: true');
    fs.writeFileSync(configPath, config.replace('fullyParallel: true', 'fullyParallel: false,\n  workers: 4'));
    // Explicit surfaces (one test per surface × width) — the parallelized shape.
    fs.writeFileSync(
      path.join(app, 'e2e/styleproof.spec.ts'),
      `import { defineStyleMapCapture } from 'styleproof';
defineStyleMapCapture({
  surfaces: [
    { key: 'index', widths: [1280, 600], go: async (page) => { await page.goto('/'); } },
    { key: 'pricing', widths: [1280, 600], go: async (page) => { await page.goto('/pricing'); } },
    { key: 'about', widths: [1280, 600], go: async (page) => { await page.goto('/about'); } },
  ],
  screenshots: false,
  dir: process.env.STYLEMAP_DIR,
});
`,
    );
    git(app, ['add', '-A']);
    git(app, ['commit', '-qm', 'styleproof setup']);

    const map = run(app, process.execPath, [MAP]);
    expect(map.status, map.stderr + map.stdout).toBe(0);
    // Playwright reports the worker fan-out; a serial run would say "1 worker".
    // eslint-disable-next-line no-control-regex -- strips ANSI colour escapes from Playwright output
    const plainStdout = map.stdout.replace(/\u001b\[[0-9;]*m/g, '');
    expect(plainStdout).toMatch(/using [2-9] workers/);
    const mapsDir = path.join(app, '.styleproof/maps/current');
    const files = fs.readdirSync(mapsDir);
    for (const key of ['index', 'pricing', 'about']) {
      for (const width of [1280, 600]) {
        expect(files.includes(`${key}@${width}.json.gz`), `${key}@${width} captured`).toBe(true);
      }
    }
    expect(files.includes('styleproof-coverage.json'), 'ledger written').toBe(true);
    const ledger = JSON.parse(fs.readFileSync(path.join(mapsDir, 'styleproof-coverage.json'), 'utf8'));
    expect(ledger.discovery, 'declared surfaces are not a crawl').toBeUndefined();
    expect(files.includes('styleproof-manifest.json'), 'manifest written').toBe(true);
  } finally {
    fs.rmSync(app, { recursive: true, force: true });
  }
});

// A surface without `widths` loads and detects its breakpoints inside its `<key> @ auto`
// test. A throw from either step must be ledgered as `<key>@auto` like a per-width
// failure, so --tolerate-surface-failures still publishes the survivors (#975).
for (const [step, go, reason] of [
  [
    'go()',
    `async (page) => { await page.goto('/'); throw new Error('catalog API returned 503'); }`,
    /catalog API returned 503/,
  ],
  ['breakpoint detection', `async (page) => { await page.goto('/catalog'); }`, /unreadable \(cross-origin, no CORS\)/],
] as const) {
  test(`a failing ${step} on an auto-width surface is ledgered as <key>@auto and the survivors publish`, async () => {
    const app = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-auto-tolerate-'));
    const port = await freePort();
    const cssPort = await freePort();
    try {
      writeMultiPageApp(app, port);
      // /catalog links a cross-origin stylesheet served with no CORS header: the browser
      // applies it, but breakpoint detection cannot read its rules and throws.
      const server = path.join(app, 'server.mjs');
      fs.writeFileSync(
        server,
        fs
          .readFileSync(server, 'utf8')
          .replace(
            'const pages = {',
            `const pages = { '/catalog': '<link rel="stylesheet" href="http://127.0.0.1:${cssPort}/third.css"><h1>Catalog</h1>',`,
          ) +
          `http.createServer((req, res) => {\n  res.setHeader('content-type', 'text/css');\n  res.end('h1{color:rgb(200,0,0)}');\n}).listen(${cssPort}, '127.0.0.1');\n`,
      );
      git(app, ['init', '-q']);
      git(app, ['config', 'user.email', 'styleproof@example.test']);
      git(app, ['config', 'user.name', 'StyleProof Test']);
      git(app, ['checkout', '-qb', 'main']);
      const init = run(app, process.execPath, [INIT, '--base-url', `http://127.0.0.1:${port}`]);
      expect(init.status, init.stderr).toBe(0);
      fs.writeFileSync(
        path.join(app, 'e2e/styleproof.spec.ts'),
        `import { defineStyleMapCapture } from 'styleproof';
defineStyleMapCapture({
  surfaces: [
    { key: 'index', widths: [1280], go: async (page) => { await page.goto('/'); } },
    { key: 'catalog', go: ${go} },
  ],
  screenshots: false,
  dir: process.env.STYLEMAP_DIR,
});
`,
      );
      git(app, ['add', '-A']);
      git(app, ['commit', '-qm', 'styleproof setup']);

      const tolerated = run(app, process.execPath, [MAP, '--tolerate-surface-failures']);
      expect(tolerated.status, tolerated.stderr + tolerated.stdout).toBe(0);
      const mapsDir = path.join(app, '.styleproof/maps/current');
      const files = fs.readdirSync(mapsDir);
      expect(files.includes('index@1280.json.gz'), 'the working surface is published').toBe(true);
      expect(files.filter((f) => f.startsWith('catalog@'))).toEqual([]);
      const manifest = JSON.parse(fs.readFileSync(path.join(mapsDir, 'styleproof-manifest.json'), 'utf8'));
      expect(manifest.surfaceCaptureFailures.map((f: { key: string }) => f.key)).toEqual(['catalog@auto']);
      expect(manifest.surfaceCaptureFailures[0].reason).toMatch(reason);

      // Without the flag the same failure still fails the run (Soft-pass HOLD).
      const held = run(app, process.execPath, [MAP]);
      expect(held.status, 'an untolerated surface failure keeps the run red').not.toBe(0);
      expect(held.stderr).toContain('Soft-pass HOLD');
    } finally {
      fs.rmSync(app, { recursive: true, force: true });
    }
  });
}

test('zero-config: init on a multi-page app crawls and captures every page — no spec editing', async () => {
  const app = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-zeroconfig-'));
  const port = await freePort();
  try {
    writeMultiPageApp(app, port);
    git(app, ['init', '-q']);
    git(app, ['config', 'user.email', 'styleproof@example.test']);
    git(app, ['config', 'user.name', 'StyleProof Test']);
    git(app, ['checkout', '-qb', 'main']);

    const init = run(app, process.execPath, [INIT, '--base-url', `http://127.0.0.1:${port}`]);
    expect(init.status, init.stderr).toBe(0);
    // The generated spec CRAWLS — no hand-listed surface array to maintain.
    const spec = fs.readFileSync(path.join(app, 'e2e/styleproof.spec.ts'), 'utf8');
    expect(spec).toContain('defineCrawlCapture');
    expect(spec).not.toMatch(/key: 'home'/);

    git(app, ['add', '-A']);
    git(app, ['commit', '-qm', 'styleproof setup']);

    // Capture with ZERO edits to the generated spec.
    const map = run(app, process.execPath, [MAP]);
    expect(map.status, map.stderr + map.stdout).toBe(0);

    const mapsDir = path.join(app, '.styleproof/maps/current');
    const files = fs.readdirSync(mapsDir);
    // The crawl discovered and captured EVERY page the nav links to — index (the root),
    // pricing, and about — with nothing hand-listed.
    for (const key of ['index', 'pricing', 'about']) {
      expect(
        files.some((f) => new RegExp(`^${key}@\\d+\\.json\\.gz$`).test(f)),
        `${key} captured by the crawl`,
      ).toBe(true);
    }
    // Multi-width too: the @media (min-width:700px) band is swept automatically (no widths listed).
    const widths = new Set(
      files.filter((f) => f.endsWith('.json.gz')).map((f) => f.replace(/^.*@(\d+)\.json\.gz$/, '$1')),
    );
    expect(widths.size, 'auto-detected more than one @media band').toBeGreaterThan(1);

    // Inventory-by-default: each surface's nav affordances are harvested, so a removed
    // nav item gates — out of the box, no opt-in.
    const indexFile = files.find((f) => /^index@\d+\.json\.gz$/.test(f))!;
    const indexMap = loadStyleMap(path.join(mapsDir, indexFile));
    expect(
      indexMap.inventory?.some((i) => /pricing/.test(i.key)),
      'nav inventory harvested by default',
    ).toBe(true);

    // Coverage provenance: the capture writes the ledger into the bundle so the gate can
    // state its completeness basis. A crawl declares no registry → `expected: null`
    // (honestly "not asserted": it captured what the nav links to, not proven-every-route).
    const ledger = JSON.parse(fs.readFileSync(path.join(mapsDir, 'styleproof-coverage.json'), 'utf8'));
    expect(ledger.expected, 'crawl records completeness as not-asserted').toBe(null);
    // Determinism proven: this is a recording run (no replay) → selfCheck on → self-checked.
    expect(ledger.determinism, 'a recording run records determinism as self-checked').toBe('self-checked');
    // The crawl marks itself, so advisory mode can say the pages came from the site's own links.
    expect(ledger.discovery, 'a crawl records how it found its pages').toBe('crawl');
  } finally {
    fs.rmSync(app, { recursive: true, force: true });
  }
});

// Overwrite the generated crawl spec with one carrying `expected`, keeping the config
// styleproof-init wrote (its `@playwright/test` import resolves against the app's linked
// node_modules). Drives it through styleproof-map (which runs Playwright), proving the
// crawl coverage guard fails end-to-end on an unowned rendered link, then passes once
// `expected` covers it.
function writeCrawlSpecWithExpected(dir, expected) {
  fs.writeFileSync(
    path.join(dir, 'e2e/styleproof.spec.ts'),
    `import { defineCrawlCapture } from 'styleproof';
defineCrawlCapture({
  from: '/',
  widths: [1280],
  screenshots: false,
  expected: ${JSON.stringify(expected)},
  dir: process.env.STYLEMAP_DIR,
});
`,
  );
}

test('crawl coverage guard: a rendered link with no `expected` owner fails the capture, covering it passes', async () => {
  const app = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-crawl-cov-'));
  const port = await freePort();
  try {
    // The nav links / → /pricing → /about, so the rendered link set is {index, pricing, about}.
    writeMultiPageApp(app, port);
    git(app, ['init', '-q']);
    git(app, ['config', 'user.email', 'styleproof@example.test']);
    git(app, ['config', 'user.name', 'StyleProof Test']);
    git(app, ['checkout', '-qb', 'main']);
    const init = run(app, process.execPath, [INIT, '--base-url', `http://127.0.0.1:${port}`]);
    expect(init.status, init.stderr).toBe(0);

    // Phase 1: `expected` omits `about`, which the nav DOES render → new route with no owner.
    writeCrawlSpecWithExpected(app, ['index', 'pricing']);
    const gap = run(app, process.execPath, [MAP], { STYLEMAP_DIR: 'current' });
    expect(gap.status, 'an unowned rendered link fails the capture run').not.toBe(0);
    const gapOut = gap.stdout + gap.stderr;
    expect(gapOut).toContain('styleproof crawl coverage gap');
    expect(gapOut).toContain('new route(s) with no owner');
    expect(gapOut).toContain('about');

    // Phase 2: `expected` now covers every rendered link → the guard passes and it captures.
    writeCrawlSpecWithExpected(app, ['index', 'pricing', 'about']);
    const ok = run(app, process.execPath, [MAP], { STYLEMAP_DIR: 'current' });
    expect(ok.status, ok.stderr + ok.stdout).toBe(0);
    // The declared universe travels in the ledger now (not null, unlike a bare crawl).
    const ledger = JSON.parse(
      fs.readFileSync(path.join(app, '.styleproof/maps/current/styleproof-coverage.json'), 'utf8'),
    );
    expect(ledger.expected).toEqual(['index', 'pricing', 'about']);
  } finally {
    fs.rmSync(app, { recursive: true, force: true });
  }
});

/** A client-routed SPA: one HTML document, a BUTTON-only nav (no <a href>
 *  anywhere), and views reachable only through history.pushState — the shape
 *  link-crawl alone can never discover. The bare root replaceStates onto the
 *  home route like a router's default redirect. */
function writeSpaNavApp(dir: string, port: number) {
  writeFixtureApp(dir, port);
  fs.writeFileSync(
    path.join(dir, 'server.mjs'),
    `import http from 'node:http';
const port = Number(process.argv[2]);
http.createServer((req, res) => {
  res.setHeader('content-type', 'text/html');
  res.end(\`<!doctype html><html><head><meta charset="utf-8"><style>
    body{margin:0;font-family:system-ui} nav{padding:16px;background:rgb(240,240,245)} nav button{margin-right:12px}
    main{padding:32px} h1{color:rgb(20,20,30)}
  </style></head><body>
<nav><button data-view="home">Home</button><button data-view="reports">Reports</button></nav>
<main id="view"></main>
<script>
  const VIEWS = { home: '<h1>Home</h1>', reports: '<h1>Reports</h1>' };
  function render() {
    const view = new URL(location.href).searchParams.get('view') ?? 'home';
    document.getElementById('view').innerHTML = VIEWS[view] ?? '<h1>404</h1>';
  }
  if (!new URL(location.href).searchParams.has('view')) {
    history.replaceState({}, '', '/?view=home'); // router default-route redirect
  }
  for (const b of document.querySelectorAll('nav button')) {
    b.addEventListener('click', () => {
      history.pushState({}, '', '/?view=' + b.dataset.view);
      render();
    });
  }
  render();
</script>
</body></html>\`);
}).listen(port, '127.0.0.1');
`,
  );
}

test('SPA discovery: client-routed views observed through the history API join the crawl (#584)', async () => {
  const app = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-spa-nav-'));
  const port = await freePort();
  try {
    writeSpaNavApp(app, port);
    git(app, ['init', '-q']);
    git(app, ['config', 'user.email', 'styleproof@example.test']);
    git(app, ['config', 'user.name', 'StyleProof Test']);
    git(app, ['checkout', '-qb', 'main']);
    const init = run(app, process.execPath, [INIT, '--base-url', `http://127.0.0.1:${port}`]);
    expect(init.status, init.stderr).toBe(0);

    // No <a href> exists, so the rendered-link frontier holds only the
    // includeSelf root. `home` arrives via the app's own replaceState redirect;
    // `reports` arrives when the settle hook clicks the client-routed button —
    // both through the history API, no router adapter.
    fs.writeFileSync(
      path.join(app, 'e2e/styleproof.spec.ts'),
      `import { defineCrawlCapture } from 'styleproof';
defineCrawlCapture({
  from: '/',
  widths: [1280],
  screenshots: false,
  linkTimeout: 3000,
  settle: async (page) => {
    if (!page.url().includes('view=reports')) await page.click('nav button[data-view="reports"]');
  },
  dir: process.env.STYLEMAP_DIR,
});
`,
    );
    const map = run(app, process.execPath, [MAP], { STYLEMAP_DIR: 'current' });
    expect(map.status, map.stderr + map.stdout).toBe(0);
    expect(map.stderr).toContain('navigation observer discovered');

    // `home` covers the root twice over: the app replaceStates '/' → '/?view=home'
    // during hydration, so the includeSelf root IS the home route (the crawl keys
    // the landed URL), and the observer dedupes its own sighting of it.
    const mapsDir = path.join(app, '.styleproof/maps/current');
    const files = fs.readdirSync(mapsDir);
    for (const key of ['home', 'reports']) {
      expect(
        files.some((f) => f === `${key}@1280.json.gz`),
        `${key} captured — a route that exists only through the history API`,
      ).toBe(true);
    }

    // Opt-out: observeNavigation: false crawls rendered links only. The app's
    // own replaceState still lands the root on ?view=home, so `home` is
    // captured as self — but `reports`, reachable only via the button click,
    // is never seen.
    fs.writeFileSync(
      path.join(app, 'e2e/styleproof.spec.ts'),
      `import { defineCrawlCapture } from 'styleproof';
defineCrawlCapture({ from: '/', widths: [1280], screenshots: false, linkTimeout: 3000, observeNavigation: false, dir: process.env.STYLEMAP_DIR });
`,
    );
    fs.rmSync(mapsDir, { recursive: true, force: true });
    const off = run(app, process.execPath, [MAP], { STYLEMAP_DIR: 'current' });
    expect(off.status, off.stderr + off.stdout).toBe(0);
    const offFiles = fs.readdirSync(mapsDir);
    expect(
      offFiles.some((f) => f === 'home@1280.json.gz'),
      'landed root still captured',
    ).toBe(true);
    expect(
      offFiles.some((f) => /^reports@1280\.json\.gz$/.test(f)),
      'no observed route is captured with the observer off',
    ).toBe(false);
  } finally {
    fs.rmSync(app, { recursive: true, force: true });
  }
});

/** The generated publish-base step's shell, as the runner would execute it. */
function publishBaseScript(workflow: string) {
  const job = workflow.slice(workflow.indexOf('\n  publish-base:'));
  const script = job.match(/- name: Publish this commit's StyleProof map\n[\s\S]*?run: \|\n([\s\S]*)$/)?.[1];
  expect(script, 'the generated workflow exposes the publish-base step').toBeTruthy();
  return script!
    .split('\n')
    .map((line) => line.replace(/^ {10}/, ''))
    .join('\n');
}

test('CI base publisher: the generated push job publishes by SHA and a fresh clone restores it', async () => {
  const app = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-publisher-'));
  const remote = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-publisher-remote-'));
  const ci = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-publisher-ci-'));
  const port = await freePort();
  try {
    writeFixtureApp(app, port);
    fs.writeFileSync(path.join(app, '.gitignore'), 'node_modules/\n');
    git(app, ['init', '-q']);
    git(app, ['config', 'user.email', 'styleproof@example.test']);
    git(app, ['config', 'user.name', 'StyleProof Test']);
    git(app, ['checkout', '-qb', 'main']);
    git(remote, ['init', '--bare', '-q']);
    git(app, ['remote', 'add', 'origin', remote]);
    const init = run(app, process.execPath, [INIT, '--storage', 'branch', '--base-url', `http://127.0.0.1:${port}`]);
    expect(init.status, init.stderr).toBe(0);
    git(app, ['add', '-A']);
    git(app, ['commit', '-qm', 'app + styleproof setup']);
    git(app, ['push', '-q', 'origin', 'main']);
    const mergedSha = run(app, 'git', ['rev-parse', 'HEAD']).stdout.trim();

    // The push to the default branch: a fresh checkout runs the generated step.
    const workflow = fs.readFileSync(path.join(app, '.github/workflows/styleproof.yml'), 'utf8');
    git(ci, ['clone', '-q', '-b', 'main', remote, 'publisher']);
    const publisher = path.join(ci, 'publisher');
    linkNodeModules(publisher);
    // The runner installs Chromium as root; this host already has it, so record that call only.
    const installLog = path.join(ci, 'playwright-install.log');
    fs.mkdirSync(path.join(publisher, 'node_modules/.bin'));
    fs.writeFileSync(
      path.join(publisher, 'node_modules/.bin/playwright'),
      `#!/bin/sh\nif [ "$1" = install ]; then echo "$@" > "${installLog}"; exit 0; fi\nexec "${path.join(PLAYWRIGHT_BIN, 'playwright')}" "$@"\n`,
    );
    fs.chmodSync(path.join(publisher, 'node_modules/.bin/playwright'), 0o755);
    expect(git(remote, ['branch', '--list', 'styleproof-maps']).stdout, 'only the CI job publishes').toBe('');
    const published = spawnSyncToCompletion('/bin/bash', ['-c', publishBaseScript(workflow)], {
      cwd: publisher,
      encoding: 'utf8',
      env: commandEnv({
        GITHUB_SHA: mergedSha,
        STYLEPROOF_SPEC_PATH_B64: workflow.match(/STYLEPROOF_SPEC_PATH_B64: (\S+)/)![1],
      }),
    });
    expect(published.status, published.stderr + published.stdout).toBe(0);
    expect(fs.readFileSync(installLog, 'utf8').trim()).toBe('install --with-deps chromium');
    expect(published.stderr).toContain(`uploaded ${mergedSha.slice(0, 12)}`);
    const stored = git(remote, ['ls-tree', '-r', '--name-only', 'styleproof-maps']).stdout;
    expect(stored).toMatch(new RegExp(`${mergedSha}/[0-9a-f]{16}/index@\\d+\\.json\\.gz`));
    expect(stored).toMatch(new RegExp(`${mergedSha}/[0-9a-f]{16}/styleproof-manifest\\.json`));

    // A pull request's job restores the base map by SHA instead of capturing it.
    git(ci, ['clone', '-q', '-b', 'main', remote, 'pull-request']);
    const prCheckout = path.join(ci, 'pull-request');
    linkNodeModules(prCheckout);
    const mapRoot = path.join(ci, 'stylemaps');
    const restore = run(prCheckout, process.execPath, [
      MAP,
      '--restore',
      '--sha',
      mergedSha,
      '--dir',
      'base',
      '--base-dir',
      mapRoot,
    ]);
    expect(restore.status, restore.stderr + restore.stdout).toBe(0);
    expect(restore.stdout).toContain(`restored ${mergedSha.slice(0, 12)}`);

    const diff = run(prCheckout, process.execPath, [
      DIFF,
      path.join(publisher, '.styleproof/maps/current'),
      path.join(mapRoot, 'base'),
      '--allow-unasserted',
    ]);
    expect(diff.status, diff.stderr + diff.stdout).toBe(0);
    expect(diff.stdout).toContain('0 reviewable computed-style changes');
  } finally {
    fs.rmSync(app, { recursive: true, force: true });
    fs.rmSync(remote, { recursive: true, force: true });
    fs.rmSync(ci, { recursive: true, force: true });
  }
});

test('styleproof-map exits without process.exit() after a capture and upload, a restore, a miss, or a failed capture', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-map-exit-'));
  const app = path.join(dir, 'app');
  const remote = path.join(dir, 'remote');
  const spy = writeExitSpy(dir);
  const port = await freePort();
  try {
    fs.mkdirSync(app);
    fs.mkdirSync(remote);
    writeFixtureApp(app, port);
    fs.writeFileSync(path.join(app, '.gitignore'), 'node_modules/\n');
    git(app, ['init', '-q']);
    git(app, ['config', 'user.email', 'styleproof@example.test']);
    git(app, ['config', 'user.name', 'StyleProof Test']);
    git(app, ['checkout', '-qb', 'main']);
    git(remote, ['init', '--bare', '-q']);
    git(app, ['remote', 'add', 'origin', remote]);
    const init = run(app, process.execPath, [INIT, '--storage', 'branch', '--base-url', `http://127.0.0.1:${port}`]);
    expect(init.status, init.stderr).toBe(0);
    fs.writeFileSync(path.join(app, 'invalid.config.ts'), 'export default () => ({});');
    git(app, ['add', '-A']);
    git(app, ['commit', '-qm', 'app + styleproof setup']);
    const sha = git(app, ['rev-parse', 'HEAD']).stdout.trim();

    const cases = [
      {
        name: 'capture and upload',
        args: ['--upload'],
        status: 0,
        says: `uploaded ${sha.slice(0, 12)}`,
      },
      { name: 'restore', args: ['--restore', '--sha', sha, '--dir', 'restored'], status: 0, says: 'restored' },
      {
        name: 'restore miss',
        args: ['--restore', '--sha', 'f'.repeat(40), '--dir', 'missed'],
        status: 4,
        says: 'cache miss',
      },
      // Last: Playwright rejects an existing invalid config before writing a map.
      {
        name: 'failed capture',
        args: ['--dir', 'failed', '--', '--config', 'invalid.config.ts'],
        status: 1,
        says: 'must export a single object',
      },
    ];
    for (const { name, args, status, says } of cases) {
      const result = run(app, 'node', ['--import', spy, MAP, ...args]);
      expect(result.status, `${name}: ${result.stderr}${result.stdout}`).toBe(status);
      expect(result.stderr + result.stdout, name).toContain(says);
      expect(result.stderr, `${name} exited through process.exit()`).not.toContain('process.exit(');
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/** Symlink this checkout into `dir` the same way writeFixtureApp does, so the
 *  compatibility key (which resolves @playwright/test through the consumer's
 *  node_modules) computes identically in the CI-side clone. */
function linkNodeModules(dir: string) {
  fs.mkdirSync(path.join(dir, 'node_modules/@playwright'), { recursive: true });
  fs.symlinkSync(root, path.join(dir, 'node_modules/styleproof'), 'dir');
  fs.symlinkSync(
    path.join(root, 'node_modules/@playwright/test'),
    path.join(dir, 'node_modules/@playwright/test'),
    'dir',
  );
}

test('documented design-vs-build commands compare identical and changed styles', async () => {
  const app = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-design-build-'));
  try {
    writeFixtureApp(app, await freePort());
    const page = path.join(app, 'design.html');
    fs.writeFileSync(page, '<!doctype html><html><body><p style="color: red">Hello</p></body></html>');
    const url = pathToFileURL(page).href;
    const init = run(app, process.execPath, [INIT, '--external-server', '--base-url', url]);
    expect(init.status, init.stderr).toBe(0);
    fs.writeFileSync(
      path.join(app, 'e2e/styleproof.spec.ts'),
      `import { defineStyleMapCapture } from 'styleproof';
defineStyleMapCapture({ surfaces: [{ key: 'index', widths: [1280], go: async page => { await page.goto(${JSON.stringify(url)}); } }], dir: process.env.STYLEMAP_DIR });`,
    );
    const capture = run(app, process.execPath, [CLI, 'capture']);
    expect(capture.status, capture.stderr + capture.stdout).toBe(0);
    for (const changed of [false, true]) {
      if (changed) fs.writeFileSync(page, '<!doctype html><html><body><p style="color: blue">Hello</p></body></html>');
      const design = run(app, process.execPath, [
        path.join(root, 'bin/styleproof-capture.mjs'),
        url,
        '--key',
        'index',
        '--widths',
        '1280',
        '--out',
        'design',
      ]);
      expect(design.status, design.stderr + design.stdout).toBe(0);
      const diff = run(app, process.execPath, [DIFF, 'design', '.styleproof/maps/current', '--allow-unasserted']);
      expect(diff.status, diff.stderr + diff.stdout).toBe(changed ? 1 : 0);
      expect(diff.stderr).toContain('UNVERIFIED DIAGNOSTIC: mixed spec/ad-hoc');
      if (changed) expect(diff.stdout).toContain('color:');
    }
  } finally {
    fs.rmSync(app, { recursive: true, force: true });
  }
});
