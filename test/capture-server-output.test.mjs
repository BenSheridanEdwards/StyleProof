import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import { test } from 'node:test';
import { captureServerOutput, serverOutputTail } from '../dist/runner/capture-server.js';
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
async function project(t, { failure, stdout, reporter, quiet = false, timeout, env = {} }) {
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
  const server = `{ command: ${JSON.stringify(`"${process.execPath}" server.mjs`)}, url: 'http://127.0.0.1:${port}/ready'${stdout ? `, stdout: '${stdout}'` : ''}${timeout ? `, timeout: ${timeout}` : ''} }`;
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
    command: "trap : TERM INT HUP\n{\nserve # note\n} >> '/tmp/it'\\''s out.log'",
  });
  const two = captureServerOutput([{ command: 'a', name: 'api' }, { command: 'b' }], file, posix);
  assert.deepEqual(
    two.map((server) => server.command),
    [
      "trap : TERM INT HUP\n{\na\n} >> '/tmp/it'\\''s out.log'",
      "trap : TERM INT HUP\n{\nb\n} >> '/tmp/it'\\''s out.log'",
    ],
  );
  for (const [why, webServer, options] of [
    ['stdout set', [{ command: 'a', stdout: 'ignore' }, { command: 'b' }], posix],
    ['waits on stdout', { command: 'a', wait: { stdout: /ready/ } }, posix],
    ['no command', { url: 'http://127.0.0.1:3000' }, posix],
    ['Windows', { command: 'a' }, { platform: 'win32', debug: '' }],
    ['DEBUG=pw:webserver', { command: 'a' }, { platform: 'linux', debug: 'pw:webserver' }],
    ['DEBUG=pw:*', { command: 'a' }, { platform: 'linux', debug: 'pw:*' }],
  ]) {
    assert.equal(captureServerOutput(webServer, file, options), webServer, why);
  }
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

// #1620 review: the wrap must not end a server's shutdown early. Playwright signals the server's
// process group and waits for the child's pipes to close. A server that sends its stderr
// elsewhere holds none of them, so if the shell that runs the wrap died on the signal at once,
// Playwright stopped waiting (and never sent its timeout's SIGKILL) while the server still ran.
// Where `sh` is bash (macOS) that happened; the trap keeps the shell alive until the command ends.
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
  for (const command of ['node server.mjs 2>&1', 'node server.mjs 2>/dev/null', 'true && node server.mjs 2>&1']) {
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
