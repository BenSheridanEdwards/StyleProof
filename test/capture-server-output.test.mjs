import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import { test } from 'node:test';
import {
  captureServerOutput,
  leftAsConfiguredMarker,
  markLeftAsConfigured,
  serverOutputTail,
} from '../dist/runner/capture-server.js';
import { CLI_SPAWN_TIMEOUT_MS, mkNonGitTmp, mkTmp, rmTmp } from './helpers.mjs';

// Issue #1615: Playwright drops a webServer command's standard output unless the config pipes
// it, so a Storybook or app build that fails to start showed only "Broken build, fix the error
// above." with nothing above it. The capture keeps that output in a file and shows its last lines
// when the server fails; none of it reaches the log of a run whose server starts, under any
// reporter, as on main.

const root = fileURLToPath(new URL('../', import.meta.url));
const SERVER_LINE = /SERVER-STDOUT/;

async function freePort() {
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/**
 * A project whose server command prints 70 build lines on stdout, then serves (logging each
 * request on stdout) or fails with `failure`. Five capture tests each request a page.
 */
async function project(t, { failure, stdout, reporter, quiet = false, timeout, graceful = false, env = {} }) {
  const dir = mkNonGitTmp('styleproof-server-output-');
  t.after(() => rmTmp(dir));
  const port = await freePort();
  fs.writeFileSync(path.join(dir, 'package.json'), '{}');
  fs.mkdirSync(path.join(dir, 'node_modules/@playwright'), { recursive: true });
  fs.symlinkSync(
    path.join(root, 'node_modules/@playwright/test'),
    path.join(dir, 'node_modules/@playwright/test'),
    'dir',
  );
  fs.mkdirSync(path.join(dir, 'e2e'));
  fs.writeFileSync(
    path.join(dir, 'e2e/styleproof.spec.ts'),
    `import { test } from '@playwright/test';
for (let page = 1; page <= 5; page += 1)
  test('styleproof capture ' + page, async () => { await fetch('http://127.0.0.1:${port}/page' + page); });
`,
  );
  const failures = {
    start:
      "console.log('Error: cannot resolve ./tokens.css from src/Button.css'); console.error('Broken build, fix the error above.'); process.exit(1);",
    silent: "console.error('Broken build, fix the error above.'); process.exit(1);",
    hang: 'setInterval(() => {}, 1000);',
    huge: "console.log('y'.repeat(300000)); process.exit(1);",
    long: "console.log('x'.repeat(65000)); console.log('\\u001b[31mred\\u001b[0m bell\\u0007 nul\\u0000 cr\\r done'); process.exit(1);",
  };
  fs.writeFileSync(
    path.join(dir, 'server.mjs'),
    `import http from 'node:http';
for (let line = 1; line <= 70; line += 1) console.log('build step ' + line);
${
  failure
    ? failures[failure]
    : `http.createServer((req, res) => { console.log('SERVER-STDOUT ' + req.method + ' ' + req.url); res.end('ok'); }).listen(${port}, '127.0.0.1');`
}
`,
  );
  const server = `{ command: ${JSON.stringify(`"${process.execPath}" server.mjs`)}, url: 'http://127.0.0.1:${port}/ready'${stdout ? `, stdout: '${stdout}'` : ''}${timeout ? `, timeout: ${timeout}` : ''}${graceful ? ", gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 }" : ''} }`;
  const reporterOption = reporter ? `reporter: '${reporter}', ` : '';
  fs.writeFileSync(
    path.join(dir, 'playwright.styleproof.config.ts'),
    `export default { testDir: './e2e', ${reporterOption}${quiet ? 'quiet: true, ' : ''}webServer: ${server} };`,
  );
  const result = spawnSync(process.execPath, [path.join(root, 'bin/styleproof-map.mjs')], {
    cwd: dir,
    env: { ...process.env, CI: '', BASE_URL: '', STYLEPROOF_WORKERS: '1', DEBUG: '', ...env },
    encoding: 'utf8',
    timeout: CLI_SPAWN_TIMEOUT_MS,
  });
  return {
    status: result.status,
    raw: `${result.stdout}${result.stderr}`,
    output: stripVTControlCharacters(`${result.stdout}${result.stderr}`),
  };
}

test('a server command that fails to start shows its own last output lines and a pointer to them', async (t) => {
  const { status, output } = await project(t, { failure: 'start' });
  assert.notEqual(status, 0, output);
  assert.match(output, /Process from config\.webServer was not able to start/);
  assert.match(
    output,
    /\[WebServer\] Error: cannot resolve \.\/tokens\.css from src\/Button\.css/,
    'the build error itself',
  );
  assert.match(output, /styleproof-map: the server command's output \(last 50 of 71 lines\):/);
  assert.doesNotMatch(output, /\[WebServer\] build step 21\n/, 'only the last lines');
  assert.match(output, /\[WebServer\] build step 22\n/);
  assert.match(output, /styleproof-map: the server command did not start; its own error is in its output above\./);
  const pointer = output.indexOf('styleproof-map: the server command did not start');
  assert.ok(output.indexOf('tokens.css') < pointer, 'the pointer follows the lines it points at');
});

// The reporter Playwright picks with CI set is `dot`, which writes no newline between results.
for (const [name, reporter, ci] of [
  ['CI set, default (dot) reporter', undefined, '1'],
  ['CI unset, default (list) reporter', undefined, ''],
  ['dot reporter', 'dot', '1'],
  ['list reporter', 'list', '1'],
  ['line reporter', 'line', '1'],
  ['github reporter', 'github', '1'],
]) {
  test(`${name}: a server that starts and logs every request leaves its output out of the log, as on main`, async (t) => {
    const { status, output } = await project(t, { reporter, env: { CI: ci } });
    assert.equal(status, 0, output);
    assert.match(output, /5 passed/, 'the capture tests ran and requested pages');
    assert.doesNotMatch(output, SERVER_LINE, 'no request line the server printed during the run');
    assert.doesNotMatch(output, /build step/, 'no build line the server printed before it started');
    assert.doesNotMatch(output, /the server command/);
  });
}

test('DEBUG=pw:webserver prints the server output as Playwright does on main', async (t) => {
  const { status, output } = await project(t, { env: { CI: '1', DEBUG: 'pw:webserver' } });
  assert.equal(status, 0, output);
  assert.match(output, /\[WebServer\] build step 70/);
  assert.match(output, SERVER_LINE);
});

test("a config that pipes the server's stdout itself still prints it as it runs", async (t) => {
  const { status, output } = await project(t, { stdout: 'pipe', env: { CI: '1' } });
  assert.equal(status, 0, output);
  assert.match(output, /\[WebServer\] build step 70/);
});

test('a quiet reporter config still gets a true message for a server that printed', async (t) => {
  const { status, output } = await project(t, { failure: 'start', quiet: true, env: { CI: '1' } });
  assert.notEqual(status, 0, output);
  assert.doesNotMatch(output, /printed nothing/, 'the server did print');
  assert.match(output, /Process from config\.webServer was not able to start/, 'quiet keeps the error');
  assert.match(output, /\[WebServer\] Error: cannot resolve \.\/tokens\.css/);
});

test('a server whose error is on stderr: Playwright shows that, and the stdout tail sits beside it', async (t) => {
  const { status, output } = await project(t, { failure: 'silent' });
  assert.notEqual(status, 0, output);
  assert.match(output, /\[WebServer\] Broken build, fix the error above\./, 'Playwright shows stderr itself');
  assert.match(output, /the server command's output \(last 50 of 70 lines\)/);
});

test('a server that never becomes ready is said to time out, not to fail to start', async (t) => {
  const { status, output } = await project(t, { failure: 'hang', timeout: 2000 });
  assert.notEqual(status, 0, output);
  assert.match(output, /Timed out waiting 2000ms from config\.webServer/);
  assert.match(
    output,
    /styleproof-map: the server command was not ready before its timeout; its own error is in its output above\./,
  );
  assert.doesNotMatch(output, /did not start/);
});

test('a shown server line is capped and carries no control bytes', async (t) => {
  const { status, raw, output } = await project(t, { failure: 'long' });
  assert.notEqual(status, 0, output);
  const shown = raw.split('\n').filter((line) => line.startsWith('[WebServer] '));
  const long = shown.find((line) => line.includes('xxxx'));
  assert.ok(long, raw);
  assert.match(long, /… \(64500 more characters\)$/);
  assert.ok(long.length < 600, `cut to a readable length: ${long.length}`);
  const colored = shown.find((line) => line.includes('bell'));
  assert.equal(colored, '[WebServer] red bell nul cr done');
  const controlByte = (line) =>
    [...line].some((character) => {
      const code = character.codePointAt(0);
      return (code < 0x20 && code !== 0x09) || (code >= 0x7f && code <= 0x9f);
    });
  for (const line of shown) assert.equal(controlByte(line), false, JSON.stringify(line));
});

test('a last line longer than the read window is still shown, cut, instead of no line at all', async (t) => {
  const { status, raw, output } = await project(t, { failure: 'huge' });
  assert.notEqual(status, 0, output);
  assert.match(output, /styleproof-map: the server command's output \(last 1 of 71 lines\):/);
  const shown = raw.split('\n').filter((line) => line.startsWith('[WebServer] '));
  const huge = shown.find((line) => line.includes('yyyy'));
  assert.ok(huge, raw);
  assert.match(huge, /^\[WebServer\] …y+… \(\d+ more characters\)$/);
});

test('captureServerOutput: redirects an unset stdout; leaves every config choice alone', () => {
  const file = "/tmp/it's out.log";
  const posix = { platform: 'linux', debug: '' };
  assert.deepEqual(captureServerOutput({ command: 'serve # note' }, file, posix), {
    command: "(\nserve # note\n) >> '/tmp/it'\\''s out.log'",
  });
  const two = captureServerOutput([{ command: 'a', name: 'api' }, { command: 'b' }], file, posix);
  assert.deepEqual(
    two.map((server) => server.command),
    ["(\na\n) >> '/tmp/it'\\''s out.log'", "(\nb\n) >> '/tmp/it'\\''s out.log'"],
  );
  for (const [why, webServer, options] of [
    ['stdout set', [{ command: 'a', stdout: 'ignore' }, { command: 'b' }], posix],
    ['waits on stdout', { command: 'a', wait: { stdout: /ready/ } }, posix],
    ['no command', { url: 'http://127.0.0.1:3000' }, posix],
    ['Windows', { command: 'a' }, { platform: 'win32', debug: '' }],
    ['DEBUG=pw:webserver', { command: 'a' }, { platform: 'linux', debug: 'pw:webserver' }],
    ['DEBUG=pw:*', { command: 'a' }, { platform: 'linux', debug: 'pw:*' }],
    [
      'gracefulShutdown in the config',
      [{ command: 'a 2>&1', gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 } }, { command: 'b' }],
      posix,
    ],
  ]) {
    assert.equal(captureServerOutput(webServer, file, options), webServer, why);
  }
  // StyleProof's coverage adds gracefulShutdown to a single program; the config did not set it.
  const instrumented = { command: 'node server.mjs', gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 } };
  assert.equal(
    captureServerOutput(instrumented, file, { ...posix, configured: { command: 'node server.mjs' } }).command,
    "(\nnode server.mjs\n) >> '/tmp/it'\\''s out.log'",
  );
  assert.notEqual(
    captureServerOutput({ command: 'a' }, file, { platform: 'linux', debug: 'pw:*,-pw:webserver' }).command,
    'a',
    'a skipped channel prints nothing on main either',
  );
});

test('serverOutputTail: reports only a failed or late start, from the file', () => {
  const dir = mkTmp('styleproof-server-tail-');
  try {
    const file = path.join(dir, 'server.log');
    fs.writeFileSync(file, 'vite build\n');
    const tail = serverOutputTail(file);
    tail.see('·[WebServer] a line some test printed\n');
    assert.deepEqual(tail.failureLines('styleproof-map'), [], 'no failed start, nothing to show');
    tail.see('Error: Process from config.webServer was not able to start. Exit code: 1\n');
    assert.deepEqual(tail.failureLines('styleproof-map'), [
      "styleproof-map: the server command's output (1 line):\n",
      '[WebServer] vite build\n',
      'styleproof-map: the server command did not start; its own error is in its output above.\n',
    ]);
    const empty = path.join(dir, 'empty.log');
    fs.writeFileSync(empty, '');
    const silent = serverOutputTail(empty);
    silent.see('Error: Process from config.webServer exited early.\n');
    assert.deepEqual(silent.failureLines('styleproof-map'), [
      'styleproof-map: the server command did not start and printed nothing on its standard output\n',
    ]);
    const untouched = serverOutputTail(path.join(dir, 'never-written.log'));
    untouched.see('Error: Process from config.webServer exited early.\n');
    assert.deepEqual(untouched.failureLines('styleproof-map'), [], 'output left to Playwright: nothing to add');
  } finally {
    rmTmp(dir);
  }
});

// #1620 reviews: the wrap must never change how a server stops. With `gracefulShutdown` Playwright
// signals the command's process group and waits for its pipes to close. A wrapped command that
// sends its stderr elsewhere, or has more than one part, then stopped differently from main
// (early, or not at all), whatever the wrapping shell did with the signal. So a server whose
// config sets `gracefulShutdown` is not wrapped. The one wrapped command that is still stopped by
// a signal is a single program StyleProof's own coverage gives a `gracefulShutdown`; it holds
// Playwright's pipes itself, so it is waited for under every shell.
const SHELLS = ['/bin/sh', 'bash', 'dash'].filter(
  (shell) => spawnSync(shell, ['-c', 'exit 0'], { stdio: 'ignore' }).status === 0,
);
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** A server that writes its pid, serves, and exits `exitAfter` ms after SIGTERM. */
function slowServer(dir, port, exitAfter) {
  fs.writeFileSync(
    path.join(dir, 'server.mjs'),
    `import http from 'node:http';
import fs from 'node:fs';
fs.writeFileSync('server.pid', String(process.pid));
process.on('SIGTERM', () => setTimeout(() => process.exit(0), ${exitAfter}));
http.createServer((_req, res) => res.end('ok')).listen(${port}, '127.0.0.1');
`,
  );
}

for (const shell of SHELLS) {
  for (const command of ['node server.mjs']) {
    test(`${shell}: the wrapped \`${command}\` holds Playwright's pipes until the server has exited`, async (t) => {
      const dir = mkTmp('styleproof-server-shutdown-');
      t.after(() => rmTmp(dir));
      const port = await freePort();
      slowServer(dir, port, 800);
      const wrapped = captureServerOutput({ command }, path.join(dir, 'out.log'), { platform: 'linux', debug: '' });
      // What Playwright's launchProcess does: its own process group, three pipes, wait for `close`.
      const child = spawn(shell, ['-c', wrapped.command], {
        cwd: dir,
        detached: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      const closed = new Promise((resolve) => child.on('close', resolve));
      for (let tries = 0; !fs.existsSync(path.join(dir, 'server.pid')) && tries < 200; tries += 1)
        await new Promise((resolve) => setTimeout(resolve, 25));
      const pid = Number(fs.readFileSync(path.join(dir, 'server.pid'), 'utf8'));
      const started = Date.now();
      process.kill(-child.pid, 'SIGTERM');
      await closed;
      const waited = Date.now() - started;
      // The pipes close as the server exits. Where its parent shell already died on the signal (dash),
      // it is a zombie until reaped, and a zombie still answers kill(pid, 0): give that a moment.
      for (let tries = 0; alive(pid) && tries < 20; tries += 1) await new Promise((resolve) => setTimeout(resolve, 25));
      const serverAlive = alive(pid);
      if (serverAlive) process.kill(pid, 'SIGKILL');
      assert.equal(serverAlive, false, `the pipes closed after ${waited} ms while the server still ran`);
      assert.ok(waited >= 700, `waited ${waited} ms for a server that exits 800 ms after SIGTERM`);
    });
  }
}

test("a server with its own gracefulShutdown and a stderr redirect is waited for, and the next capture's port is free", async (t) => {
  const dir = mkNonGitTmp('styleproof-server-graceful-');
  t.after(() => rmTmp(dir));
  const port = await freePort();
  fs.writeFileSync(path.join(dir, 'package.json'), '{}');
  fs.mkdirSync(path.join(dir, 'node_modules/@playwright'), { recursive: true });
  fs.symlinkSync(
    path.join(root, 'node_modules/@playwright/test'),
    path.join(dir, 'node_modules/@playwright/test'),
    'dir',
  );
  fs.mkdirSync(path.join(dir, 'e2e'));
  fs.writeFileSync(
    path.join(dir, 'e2e/styleproof.spec.ts'),
    `import { test } from '@playwright/test';\ntest('styleproof capture 1', async () => { await fetch('http://127.0.0.1:${port}/'); });\n`,
  );
  slowServer(dir, port, 1500);
  fs.writeFileSync(
    path.join(dir, 'playwright.styleproof.config.ts'),
    `export default { testDir: './e2e', webServer: { command: ${JSON.stringify(`"${process.execPath}" server.mjs 2>&1`)}, url: 'http://127.0.0.1:${port}/', gracefulShutdown: { signal: 'SIGTERM', timeout: 10000 } } };`,
  );
  const capture = () =>
    spawnSync(process.execPath, [path.join(root, 'bin/styleproof-map.mjs')], {
      cwd: dir,
      env: { ...process.env, CI: '1', BASE_URL: '', STYLEPROOF_WORKERS: '1', DEBUG: '' },
      encoding: 'utf8',
      timeout: CLI_SPAWN_TIMEOUT_MS,
    });
  const first = capture();
  assert.equal(first.status, 0, first.stdout + first.stderr);
  const pid = Number(fs.readFileSync(path.join(dir, 'server.pid'), 'utf8'));
  const serverAlive = alive(pid);
  if (serverAlive) process.kill(pid, 'SIGKILL');
  assert.equal(serverAlive, false, 'the server is gone when the capture returns, as on main');
  const second = capture();
  assert.equal(second.status, 0, second.stdout + second.stderr);
  assert.doesNotMatch(second.stdout + second.stderr, /already running/);
});

test('SIGTERM to a capture mid-run stops its wrapped server and removes the output file', async (t) => {
  const dir = mkNonGitTmp('styleproof-server-interrupt-');
  t.after(() => rmTmp(dir));
  const port = await freePort();
  fs.writeFileSync(path.join(dir, 'package.json'), '{}');
  fs.mkdirSync(path.join(dir, 'node_modules/@playwright'), { recursive: true });
  fs.symlinkSync(
    path.join(root, 'node_modules/@playwright/test'),
    path.join(dir, 'node_modules/@playwright/test'),
    'dir',
  );
  fs.mkdirSync(path.join(dir, 'e2e'));
  fs.writeFileSync(
    path.join(dir, 'e2e/styleproof.spec.ts'),
    `import { test } from '@playwright/test';\nimport fs from 'node:fs';\ntest('styleproof capture 1', async () => { fs.writeFileSync('waiting', ''); await new Promise(() => {}); });\n`,
  );
  slowServer(dir, port, 0);
  fs.writeFileSync(
    path.join(dir, 'playwright.styleproof.config.ts'),
    `export default { testDir: './e2e', webServer: { command: ${JSON.stringify(`"${process.execPath}" server.mjs 2>&1`)}, url: 'http://127.0.0.1:${port}/' } };`,
  );
  const child = spawn(process.execPath, [path.join(root, 'bin/styleproof-map.mjs')], {
    cwd: dir,
    env: { ...process.env, CI: '1', BASE_URL: '', STYLEPROOF_WORKERS: '1', DEBUG: '' },
    stdio: 'ignore',
  });
  const closed = new Promise((resolve) => child.on('close', resolve));
  for (let tries = 0; !fs.existsSync(path.join(dir, 'waiting')) && tries < 600; tries += 1)
    await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(fs.existsSync(path.join(dir, 'waiting')), 'the capture reached its test');
  const outputFile = path.join(
    os.tmpdir(),
    fs.readdirSync(os.tmpdir()).find((name) => name.startsWith(`styleproof-server-output-${child.pid}-`)) ?? 'none',
  );
  assert.ok(fs.existsSync(outputFile), 'the wrapped server writes its output file');
  const pid = Number(fs.readFileSync(path.join(dir, 'server.pid'), 'utf8'));
  child.kill('SIGTERM');
  await closed;
  for (let tries = 0; alive(pid) && tries < 100; tries += 1) await new Promise((resolve) => setTimeout(resolve, 50));
  const serverAlive = alive(pid);
  if (serverAlive) process.kill(pid, 'SIGKILL');
  assert.equal(serverAlive, false, 'Playwright stops the server it started');
  assert.equal(fs.existsSync(outputFile), false, 'the output file is removed');
});

/**
 * A project whose config sets `gracefulShutdown`, run through `styleproof-map` with `CI` set and a
 * deadline: a command that never ends fails the test instead of hanging it. Returns whether the run
 * ended, its exit code, and which of the project's helper programs are still running or ever ran.
 */
async function gracefulRun(t, { command, extra, files }) {
  const dir = mkNonGitTmp('styleproof-server-graceful-parts-');
  const port = await freePort();
  fs.writeFileSync(path.join(dir, 'package.json'), '{}');
  fs.mkdirSync(path.join(dir, 'node_modules/@playwright'), { recursive: true });
  fs.symlinkSync(
    path.join(root, 'node_modules/@playwright/test'),
    path.join(dir, 'node_modules/@playwright/test'),
    'dir',
  );
  fs.mkdirSync(path.join(dir, 'e2e'));
  fs.writeFileSync(
    path.join(dir, 'e2e/styleproof.spec.ts'),
    `import { test } from '@playwright/test';\ntest('styleproof capture 1', async () => { await fetch('http://127.0.0.1:${port}/'); });\n`,
  );
  const pidFile = (name) => `import fs from 'node:fs'; fs.writeFileSync('${name}.pid', String(process.pid));`;
  const programs = {
    'slow-build.mjs': `${pidFile('slow-build')} setTimeout(() => {}, 600000);`,
    'server.mjs': `${pidFile('server')} import http from 'node:http'; http.createServer((_q, r) => r.end('ok')).listen(${port}, '127.0.0.1');`,
    'slow-server.mjs': `${pidFile('server')} import http from 'node:http'; process.on('SIGTERM', () => setTimeout(() => process.exit(0), 1500)); http.createServer((_q, r) => r.end('ok')).listen(${port}, '127.0.0.1');`,
    'fallback.mjs': `${pidFile('fallback')} setInterval(() => {}, 1000);`,
    ...files,
  };
  for (const [name, text] of Object.entries(programs)) fs.writeFileSync(path.join(dir, name), text);
  fs.writeFileSync(
    path.join(dir, 'playwright.styleproof.config.ts'),
    `export default { testDir: './e2e', webServer: { command: ${JSON.stringify(command)}, url: 'http://127.0.0.1:${port}/', ${extra} } };`,
  );
  const child = spawn(process.execPath, [path.join(root, 'bin/styleproof-map.mjs')], {
    cwd: dir,
    env: { ...process.env, CI: '1', BASE_URL: '', STYLEPROOF_WORKERS: '1', DEBUG: '' },
    stdio: 'ignore',
  });
  const pidOf = (name) => {
    const file = path.join(dir, `${name}.pid`);
    return fs.existsSync(file) ? Number(fs.readFileSync(file, 'utf8')) : 0;
  };
  const exit = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(undefined), 20_000);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code });
    });
  });
  const names = ['slow-build', 'server', 'fallback'];
  const running = names.filter((name) => pidOf(name) && alive(pidOf(name)));
  const ran = names.filter((name) => pidOf(name));
  t.after(() => {
    if (!exit) child.kill('SIGKILL');
    for (const name of names) if (pidOf(name) && alive(pidOf(name))) process.kill(pidOf(name), 'SIGKILL');
    rmTmp(dir);
  });
  return { ended: exit !== undefined, code: exit?.code, running, ran };
}

// #1620 maintainer review: under `gracefulShutdown` Playwright signals the group and waits. A shell
// kept alive through that signal went on to the command's next part; one that dies at once lets go
// of Playwright's pipes while a background server still stops. Unwrapped, each ends as on main.
for (const [name, command, extra, expected] of [
  [
    'a `;` command whose first part never ends',
    'node slow-build.mjs; node server.mjs',
    "timeout: 2000, gracefulShutdown: { signal: 'SIGTERM', timeout: 0 }",
    { code: 1, ran: ['slow-build'] },
  ],
  [
    'a two-line command whose first line never ends',
    'node slow-build.mjs\nnode server.mjs',
    "timeout: 2000, gracefulShutdown: { signal: 'SIGTERM', timeout: 0 }",
    { code: 1, ran: ['slow-build'] },
  ],
  [
    'an `||` command on a passing run',
    'node server.mjs || node fallback.mjs',
    "gracefulShutdown: { signal: 'SIGTERM', timeout: 0 }",
    { code: 0, ran: ['server'] },
  ],
  [
    'a background server and `wait`',
    'node slow-server.mjs 2>&1 & wait',
    "gracefulShutdown: { signal: 'SIGTERM', timeout: 10000 }",
    { code: 0, ran: ['server'] },
  ],
]) {
  test(`gracefulShutdown with ${name}: the run ends, nothing is left running, no later part starts`, async (t) => {
    const run = await gracefulRun(t, { command, extra });
    assert.equal(run.ended, true, 'the capture ends');
    assert.equal(run.code, expected.code);
    assert.deepEqual(run.running, [], 'nothing it started is still running when it returns');
    assert.deepEqual(run.ran, expected.ran, 'no part after the stop signal started');
  });
}

// #1621: a server whose config sets `gracefulShutdown` runs exactly as configured, so its standard
// output is not kept. When it fails to start, or is not ready in time, the capture says so and how to
// see that output, in one line after Playwright's own; everything else reads as on main.
const POINTER =
  "styleproof-map: this config has a server that sets `gracefulShutdown`, so its servers run exactly as configured and their standard output is not shown here. To see it, add `stdout: 'pipe'` to the `webServer` entry that did not start or was not ready in time, and run again with a reporter that prints to the terminal (`list`, `line` or `dot`) and without `quiet: true`: Playwright then prints that output.";

for (const [name, options] of [
  ['fails to start', { failure: 'start' }],
  ['is not ready in time', { failure: 'hang', timeout: 2000 }],
  ['fails to start under quiet: true', { failure: 'start', quiet: true }],
]) {
  test(`gracefulShutdown: a server that ${name} gets the pointer to stdout: 'pipe'`, async (t) => {
    const { status, output } = await project(t, { ...options, graceful: true, env: { CI: '1' } });
    assert.equal(status, 1, output);
    assert.match(
      output,
      /from config\.webServer (?:was not able to start|exited early)|Timed out waiting 2000ms from config\.webServer/,
    );
    assert.ok(output.trimEnd().endsWith(POINTER), output);
    assert.equal(output.split(POINTER).length, 2, 'one pointer');
    assert.doesNotMatch(output, /the server command's output|build step/, 'nothing of its output is claimed');
  });
}

for (const [name, options, expected] of [
  ['a gracefulShutdown server that starts', { graceful: true }, 0],
  ["a gracefulShutdown server with its own stdout: 'pipe'", { failure: 'start', graceful: true, stdout: 'pipe' }, 1],
  ['a server without gracefulShutdown', { failure: 'start' }, 1],
]) {
  test(`no pointer for ${name}`, async (t) => {
    const { status, output } = await project(t, { ...options, env: { CI: '1' } });
    assert.equal(status, expected, output);
    assert.doesNotMatch(output, /runs exactly as configured/);
  });
}

test("a gracefulShutdown server with its own stdout: 'pipe' shows its output through Playwright", async (t) => {
  const { output } = await project(t, { failure: 'start', graceful: true, stdout: 'pipe', env: { CI: '1' } });
  assert.match(output, /\[WebServer\] Error: cannot resolve \.\/tokens\.css from src\/Button\.css/);
});

test('markLeftAsConfigured: marks a gracefulShutdown server with no stdout of its own, and changes no config', () => {
  const dir = mkTmp('styleproof-left-as-configured-');
  try {
    const file = path.join(dir, 'out.log');
    const graceful = { command: 'a', gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 } };
    const before = JSON.stringify(graceful);
    for (const [why, configured, debug, marks] of [
      ['gracefulShutdown, no stdout', graceful, '', true],
      ['one of two', [{ command: 'b' }, graceful], '', true],
      ['its own stdout', { ...graceful, stdout: 'pipe' }, '', false],
      ['its own stdout, another server without', [{ ...graceful, stdout: 'pipe' }, { command: 'b' }], '', true],
      [
        'every server with its own stdout',
        [
          { ...graceful, stdout: 'pipe' },
          { command: 'b', stdout: 'pipe' },
        ],
        '',
        false,
      ],
      ['no gracefulShutdown', { command: 'a' }, '', false],
      ['DEBUG prints it', graceful, 'pw:webserver', false],
    ]) {
      fs.rmSync(leftAsConfiguredMarker(file), { force: true });
      assert.equal(markLeftAsConfigured(configured, file, { platform: 'linux', debug }), marks, why);
      assert.equal(fs.existsSync(leftAsConfiguredMarker(file)), marks, why);
    }
    assert.equal(JSON.stringify(graceful), before);
    markLeftAsConfigured(graceful, file, { platform: 'linux', debug: '' });
    assert.deepEqual(fs.readdirSync(dir), ['out.log.left-as-configured'], 'nothing else is written');
  } finally {
    rmTmp(dir);
  }
});

test('on Windows every config whose output Playwright drops gets the pointer, with the Windows reason (#1632)', () => {
  const dir = mkTmp('styleproof-left-on-windows-');
  try {
    const file = path.join(dir, 'out.log');
    const graceful = { command: 'a', gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 } };
    for (const [why, configured, debug, marks] of [
      ['no gracefulShutdown', { command: 'a' }, '', true],
      ['gracefulShutdown', graceful, '', true],
      ['its own stdout', { command: 'a', stdout: 'pipe' }, '', false],
      ['DEBUG prints it', { command: 'a' }, 'pw:webserver', false],
    ]) {
      fs.rmSync(leftAsConfiguredMarker(file), { force: true });
      assert.equal(markLeftAsConfigured(configured, file, { platform: 'win32', debug }), marks, why);
      const tail = serverOutputTail(file);
      assert.deepEqual(tail.failureLines('styleproof-map'), [], 'nothing before a failure');
      tail.see('Error: Process from config.webServer was not able to start. Exit code: 1');
      const lines = tail.failureLines('styleproof-map');
      assert.equal(lines.length, marks ? 1 : 0, why);
      if (!marks) continue;
      assert.match(
        lines[0],
        /^styleproof-map: on Windows StyleProof runs the configured servers exactly as configured/,
      );
      assert.match(lines[0], /add `stdout: 'pipe'`/);
      assert.doesNotMatch(lines[0], /gracefulShutdown/, 'not the real reason on Windows');
    }
  } finally {
    rmTmp(dir);
  }
});

test('a long server line is cut between whole characters', () => {
  const dir = mkTmp('styleproof-server-emoji-');
  try {
    const file = path.join(dir, 'out.log');
    fs.writeFileSync(file, `x${'🎨'.repeat(600)}\n`);
    const tail = serverOutputTail(file);
    tail.see('Process from config.webServer was not able to start. Exit code: 1');
    assert.ok(tail.failureLines('m').includes(`[WebServer] x${'🎨'.repeat(499)}… (101 more characters)\n`));
  } finally {
    rmTmp(dir);
  }
});

// Two servers, one of them with `gracefulShutdown`: as on main, neither is wrapped, so a failed start
// shows main's lines and then only the pointer, whichever server failed, and nothing claims anything
// about a server's output. Following the pointer (adding `stdout: 'pipe'` to the failing entry) shows
// that server's own error.
async function twoServers(t, { failing, gracefulFirst, pipeFailing = false }) {
  const dir = mkNonGitTmp('styleproof-server-two-');
  t.after(() => rmTmp(dir));
  const ports = [await freePort(), await freePort()];
  fs.writeFileSync(path.join(dir, 'package.json'), '{}');
  fs.mkdirSync(path.join(dir, 'node_modules/@playwright'), { recursive: true });
  fs.symlinkSync(
    path.join(root, 'node_modules/@playwright/test'),
    path.join(dir, 'node_modules/@playwright/test'),
    'dir',
  );
  fs.mkdirSync(path.join(dir, 'e2e'));
  fs.writeFileSync(
    path.join(dir, 'e2e/styleproof.spec.ts'),
    "import { test } from '@playwright/test';\ntest('styleproof capture 1', async () => {});\n",
  );
  fs.writeFileSync(
    path.join(dir, 'srv.mjs'),
    `import http from 'node:http';
const [name, port, mode] = process.argv.slice(2);
for (let i = 1; i <= 3; i += 1) console.log(name + ' build step ' + i);
if (mode === 'fail') { console.log(name + ' Error: cannot resolve ./tokens.css'); console.error(name + ' Broken build'); process.exit(1); }
http.createServer((_q, r) => r.end('ok')).listen(Number(port), '127.0.0.1');
`,
  );
  const node = JSON.stringify(`"${process.execPath}"`).slice(1, -1);
  const entry = (name, index, graceful) =>
    `{ command: '${node} srv.mjs ${name} ${ports[index]} ${failing === name ? 'fail' : 'up'}', url: 'http://127.0.0.1:${ports[index]}/'${graceful ? ", gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 }" : ''}${pipeFailing && failing === name ? ", stdout: 'pipe'" : ''} }`;
  const [first, second] = gracefulFirst
    ? [
        ['G', true],
        ['W', false],
      ]
    : [
        ['W', false],
        ['G', true],
      ];
  fs.writeFileSync(
    path.join(dir, 'playwright.styleproof.config.ts'),
    `export default { testDir: './e2e', webServer: [${entry(first[0], 0, first[1])}, ${entry(second[0], 1, second[1])}] };`,
  );
  const result = spawnSync(process.execPath, [path.join(root, 'bin/styleproof-map.mjs')], {
    cwd: dir,
    env: { ...process.env, CI: '1', BASE_URL: '', STYLEPROOF_WORKERS: '1', DEBUG: '' },
    encoding: 'utf8',
    timeout: CLI_SPAWN_TIMEOUT_MS,
  });
  return { status: result.status, output: stripVTControlCharacters(`${result.stdout}${result.stderr}`) };
}

for (const gracefulFirst of [true, false])
  for (const failing of ['G', 'W']) {
    const order = gracefulFirst ? 'gracefulShutdown server first' : 'gracefulShutdown server second';
    const which = failing === 'G' ? 'the gracefulShutdown server fails' : 'the other server fails';
    test(`two servers, ${order}, ${which}: main's lines and only the pointer`, async (t) => {
      const { status, output } = await twoServers(t, { failing, gracefulFirst });
      assert.equal(status, 1, output);
      assert.match(output, new RegExp(`\\[WebServer\\] ${failing} Broken build`));
      assert.ok(output.trimEnd().endsWith(POINTER), output);
      assert.equal(output.split(POINTER).length, 2, 'one pointer');
      assert.doesNotMatch(output, /the server command|its own error|printed nothing|build step|tokens\.css/);
    });
    test(`two servers, ${order}, ${which}: stdout: 'pipe' on the failing entry shows its error`, async (t) => {
      const { output } = await twoServers(t, { failing, gracefulFirst, pipeFailing: true });
      assert.match(output, new RegExp(`\\[WebServer\\] ${failing} Error: cannot resolve \\./tokens\\.css`));
    });
  }
