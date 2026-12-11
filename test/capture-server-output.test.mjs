import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import { test } from 'node:test';
import { pipeServerOutput, serverOutputTail } from '../dist/runner/capture-server.js';
import { CLI_SPAWN_TIMEOUT_MS, mkNonGitTmp, mkTmp, rmTmp } from './helpers.mjs';

// Issue #1615: Playwright drops a webServer command's standard output unless the config pipes
// it, so a Storybook or app build that fails to start showed only "Broken build, fix the error
// above." with nothing above it. The capture shows that command's own last lines when it fails,
// and a run whose server starts logs what it always did.

const root = fileURLToPath(new URL('../', import.meta.url));

async function freePort() {
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** A project whose server command prints `lines` build lines on stdout, then serves or fails. */
async function project(t, { fails, stdout }) {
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
    "import { test } from '@playwright/test';\ntest('styleproof capture', () => {});\n",
  );
  fs.writeFileSync(
    path.join(dir, 'server.mjs'),
    `
import http from 'node:http';
for (let line = 1; line <= 70; line += 1) console.log('build step ' + line);
${
  fails
    ? "console.log('Error: cannot resolve ./tokens.css from src/Button.css'); console.error('Broken build, fix the error above.'); process.exit(1);"
    : `http.createServer((_req, res) => res.end('ok')).listen(${port}, '127.0.0.1');`
}
`,
  );
  const server = `{ command: ${JSON.stringify(`"${process.execPath}" server.mjs`)}, url: 'http://127.0.0.1:${port}'${stdout ? `, stdout: '${stdout}'` : ''} }`;
  fs.writeFileSync(
    path.join(dir, 'playwright.styleproof.config.ts'),
    `export default { testDir: './e2e', webServer: ${server} };`,
  );
  const result = spawnSync(process.execPath, [path.join(root, 'bin/styleproof-map.mjs')], {
    cwd: dir,
    env: { ...process.env, CI: '', BASE_URL: '', STYLEPROOF_WORKERS: '1' },
    encoding: 'utf8',
    timeout: CLI_SPAWN_TIMEOUT_MS,
  });
  return { status: result.status, output: stripVTControlCharacters(`${result.stdout}${result.stderr}`) };
}

test('a server command that fails to start shows its own last output lines and a pointer to them', async (t) => {
  const { status, output } = await project(t, { fails: true });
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

test('a server command that starts keeps its build output out of the log, as before', async (t) => {
  const { status, output } = await project(t, { fails: false });
  assert.equal(status, 0, output);
  assert.doesNotMatch(output, /build step/);
  assert.doesNotMatch(output, /the server command/);
});

test("a config that pipes the server's stdout itself still prints it as it runs", async (t) => {
  const { status, output } = await project(t, { fails: false, stdout: 'pipe' });
  assert.equal(status, 0, output);
  assert.match(output, /\[WebServer\] build step 70/);
});

test('pipeServerOutput: pipes unset stdout and records the prefixes; an explicit stdout is left alone', () => {
  const dir = mkTmp('styleproof-server-prefixes-');
  try {
    const file = path.join(dir, 'held.json');
    assert.deepEqual(pipeServerOutput({ command: 'serve' }, file), { command: 'serve', stdout: 'pipe' });
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), ['WebServer']);
    fs.rmSync(file);
    const named = pipeServerOutput([{ command: 'a', name: 'api' }, { command: 'b' }], file);
    assert.deepEqual(named, [
      { command: 'a', name: 'api', stdout: 'pipe' },
      { command: 'b', stdout: 'pipe' },
    ]);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), ['api', 'WebServer']);
    fs.rmSync(file);
    const explicit = [{ command: 'a', stdout: 'ignore' }, { command: 'b' }];
    assert.equal(pipeServerOutput(explicit, file), explicit);
    assert.equal(fs.existsSync(file), false, 'nothing is held when the config chose');
  } finally {
    rmTmp(dir);
  }
});

test('serverOutputTail: holds only recorded prefixes and reports only a failed start', () => {
  const dir = mkTmp('styleproof-server-tail-');
  try {
    const file = path.join(dir, 'held.json');
    const unwritten = serverOutputTail(file);
    assert.equal(unwritten.hold('[WebServer] early\n'), false, 'before the config records prefixes nothing is held');
    fs.writeFileSync(file, JSON.stringify(['WebServer']));
    const tail = serverOutputTail(file);
    assert.equal(tail.hold('\u001b[2m[WebServer] \u001b[22mvite build\n'), true);
    assert.equal(tail.hold('[other] a test line\n'), false);
    assert.equal(tail.hold('plain line\n'), false);
    assert.deepEqual(tail.failureLines('styleproof-map'), [], 'no failed start, nothing to show');
    tail.see('Error: Process from config.webServer was not able to start. Exit code: 1\n');
    assert.deepEqual(tail.failureLines('styleproof-map'), [
      "styleproof-map: the server command's output (1 line):\n",
      '\u001b[2m[WebServer] \u001b[22mvite build\n',
      'styleproof-map: the server command did not start; its own error is in its output above.\n',
    ]);
    const silent = serverOutputTail(file);
    silent.see('Error: Process from config.webServer exited early.\n');
    assert.deepEqual(silent.failureLines('styleproof-map'), [
      'styleproof-map: the server command did not start and printed nothing on its standard output\n',
    ]);
  } finally {
    rmTmp(dir);
  }
});
