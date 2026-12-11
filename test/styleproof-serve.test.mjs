// `styleproof serve` is the static server the Storybook server command runs: read-only,
// on 127.0.0.1, and never outside the folder it serves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveStatic } from '../bin/styleproof-serve.mjs';
import { mkTmp, rmTmp } from './helpers.mjs';

const bin = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'styleproof.mjs');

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

test('the serve command refuses a folder that does not exist', () => {
  const result = spawnSync(process.execPath, [bin, 'serve', 'no-such-build', '--port', '0'], { encoding: 'utf8' });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /no-such-build is not a folder\. Build it first \(for a Storybook: storybook build\)/);
});
