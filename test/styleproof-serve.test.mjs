// `styleproof serve` is the static server the Storybook server command runs: read-only,
// on 127.0.0.1, and never outside the folder it serves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveStatic } from '../bin/styleproof-serve.mjs';
import { mkTmp, rmTmp } from './helpers.mjs';

const bin = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'styleproof.mjs');
const serveBin = path.join(path.dirname(bin), 'styleproof-serve.mjs');

function request(port, method, url) {
  return new Promise((resolve, reject) => {
    // A raw request path, so `..` reaches the server as sent.
    const req = http.request({ host: '127.0.0.1', port, method, path: url }, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], body }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('serves files inside the folder with their content type, and nothing outside it', async () => {
  const root = mkTmp();
  const dir = path.join(root, 'site');
  fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), '<p>home</p>');
  fs.writeFileSync(path.join(dir, 'iframe.html'), '<p>frame</p>');
  fs.writeFileSync(path.join(dir, 'assets', 'app.js'), 'export {};');
  fs.writeFileSync(path.join(root, 'secret.txt'), 'outside');
  fs.symlinkSync(path.join(root, 'secret.txt'), path.join(dir, 'link.txt'));
  const server = await serveStatic(dir);
  const { port } = server.address();
  try {
    assert.deepEqual(await request(port, 'GET', '/iframe.html?id=a--b&viewMode=story'), {
      status: 200,
      type: 'text/html; charset=utf-8',
      body: '<p>frame</p>',
    });
    assert.equal((await request(port, 'GET', '/')).body, '<p>home</p>');
    assert.equal((await request(port, 'GET', '/assets/app.js')).type, 'text/javascript; charset=utf-8');
    assert.equal((await request(port, 'HEAD', '/assets/app.js')).body, '');
    assert.equal((await request(port, 'GET', '/missing.js')).status, 404);
    assert.equal((await request(port, 'GET', '/../secret.txt')).status, 404);
    assert.equal((await request(port, 'GET', '/%2e%2e/secret.txt')).status, 404);
    assert.equal((await request(port, 'GET', '/link.txt')).status, 404, 'a symlink out of the folder is not served');
    assert.equal((await request(port, 'POST', '/iframe.html')).status, 405);
  } finally {
    server.close();
    rmTmp(root);
  }
});

test('a file it cannot read answers 500, one in a folder it cannot read 404, and the server stays up', async (t) => {
  if (process.platform === 'win32' || process.getuid?.() === 0)
    return t.skip('needs POSIX permissions as a non-root user');
  const root = mkTmp();
  const dir = path.join(root, 'site');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'locked.js'), 'secret');
  fs.chmodSync(path.join(dir, 'locked.js'), 0o000);
  fs.writeFileSync(path.join(dir, 'ok.js'), 'ok');
  fs.mkdirSync(path.join(dir, 'closed'));
  fs.writeFileSync(path.join(dir, 'closed', 'x.js'), 'x');
  fs.chmodSync(path.join(dir, 'closed'), 0o000);
  const server = await serveStatic(dir);
  const { port } = server.address();
  try {
    assert.equal((await request(port, 'GET', '/locked.js')).status, 500);
    assert.equal((await request(port, 'HEAD', '/locked.js')).status, 500);
    // Looking inside a folder it cannot read throws (EACCES): not found, not a crash.
    assert.equal((await request(port, 'GET', '/closed/x.js')).status, 404);
    assert.equal((await request(port, 'GET', '/ok.js')).body, 'ok', 'the server still answers');
  } finally {
    server.close();
    fs.chmodSync(path.join(dir, 'locked.js'), 0o644);
    fs.chmodSync(path.join(dir, 'closed'), 0o755);
    rmTmp(root);
  }
});

test('a sibling folder whose name starts with the served folder name is outside it', async () => {
  const root = mkTmp();
  fs.mkdirSync(path.join(root, 'site'));
  fs.writeFileSync(path.join(root, 'site', 'index.html'), 'home');
  fs.mkdirSync(path.join(root, 'site-secret'));
  fs.writeFileSync(path.join(root, 'site-secret', 'x.txt'), 'outside');
  const server = await serveStatic(path.join(root, 'site'));
  const { port } = server.address();
  try {
    // An encoded slash survives URL parsing, so the path reaches the containment checks as ../site-secret/x.txt.
    assert.equal((await request(port, 'GET', '/..%2fsite-secret%2fx.txt')).status, 404);
  } finally {
    server.close();
    rmTmp(root);
  }
});

test('a NUL in the path is refused and the server stays up', async () => {
  const root = mkTmp();
  fs.writeFileSync(path.join(root, 'index.html'), 'home');
  const server = await serveStatic(root);
  const { port } = server.address();
  try {
    assert.equal((await request(port, 'GET', '/index.html%00')).status, 404);
    assert.equal((await request(port, 'GET', '/index.html')).body, 'home');
  } finally {
    server.close();
    rmTmp(root);
  }
});

test('it listens on the loopback address only, by default', async () => {
  const root = mkTmp();
  const server = await serveStatic(root);
  try {
    assert.equal(server.address().address, '127.0.0.1');
  } finally {
    server.close();
    rmTmp(root);
  }
});

test('the serve command uses port 6006 when none is given', async () => {
  const root = mkTmp();
  // The command itself, not the dispatcher, so killing it stops the server.
  const child = spawn(process.execPath, [serveBin, root], { stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  try {
    // Listening or, when 6006 is taken on this machine, refusing: either way it names 127.0.0.1:6006.
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no port in output: ${output}`)), 10_000);
      const read = (chunk) => {
        output += chunk;
        if (output.includes('127.0.0.1:6006')) {
          clearTimeout(timer);
          resolve();
        }
      };
      child.stdout.on('data', read);
      child.stderr.on('data', read);
    });
    assert.match(output, /127\.0\.0\.1:6006/);
  } finally {
    child.kill();
    rmTmp(root);
  }
});

test('the serve command refuses a folder that does not exist', () => {
  const result = spawnSync(process.execPath, [bin, 'serve', 'no-such-build', '--port', '0'], { encoding: 'utf8' });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /no-such-build is not a folder\. Build it first \(for a Storybook: storybook build\)/);
});

test('aborting a large GET closes its file stream', async (t) => {
  const dir = mkTmp();
  const file = path.join(dir, 'large.txt');
  fs.writeFileSync(file, '');
  fs.truncateSync(file, 32 * 1024 * 1024);
  const server = await serveStatic(dir);
  const original = fs.createReadStream;
  let input;
  t.mock.method(fs, 'createReadStream', (...args) => {
    input = original(...args);
    return input;
  });
  try {
    await new Promise((resolve, reject) => {
      http
        .get({ host: '127.0.0.1', port: server.address().port, path: '/large.txt' }, (res) => {
          res.once('data', () => {
            res.destroy();
            resolve();
          });
        })
        .on('error', reject);
    });
    for (let tries = 0; tries < 100 && !input.closed; tries++) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(input.closed, true);
  } finally {
    input?.destroy();
    server.close();
    rmTmp(dir);
  }
});
