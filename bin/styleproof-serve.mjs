#!/usr/bin/env node
// Serve a static build folder (such as the output of `storybook build`) on 127.0.0.1 for
// capture. Read-only: GET and HEAD of files inside the folder, nothing else.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { defineCli, fail, number } from './cli.mjs';

const NAME = 'styleproof serve';
const TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
};

/** Resolve a request path to a file inside `root`, or undefined. `/` and folders serve their index.html. */
function fileFor(root, requestUrl) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(requestUrl, 'http://localhost').pathname);
  } catch {
    return undefined;
  }
  if (pathname.includes('\0')) return undefined;
  let file = path.resolve(root, `.${pathname}`);
  if (file !== root && !file.startsWith(root + path.sep)) return undefined;
  try {
    if (fs.statSync(file, { throwIfNoEntry: false })?.isDirectory()) file = path.join(file, 'index.html');
    return fs.statSync(file, { throwIfNoEntry: false })?.isFile() ? file : undefined;
  } catch {
    return undefined; // EACCES on a folder on the way, NUL and the like: not a file this server can serve
  }
}

/** Start serving `dir`; resolves with the listening server. */
export function serveStatic(dir, { port = 0, host = '127.0.0.1' } = {}) {
  const root = fs.realpathSync(path.resolve(dir));
  const server = http.createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { allow: 'GET, HEAD' }).end();
      return;
    }
    const file = fileFor(root, req.url ?? '/');
    let real;
    try {
      real = file && fs.realpathSync(file);
    } catch {
      real = undefined; // gone since the stat
    }
    if (!real || !real.startsWith(root + path.sep)) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('not found');
      return;
    }
    // Open first: a file that cannot be read, or is gone by now, answers 500 and the server stays up.
    const stream = fs.createReadStream(file);
    res.once('close', () => stream.destroy());
    stream.on('error', () => {
      if (res.headersSent) res.destroy();
      else res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' }).end('could not read the file');
    });
    stream.once('open', () => {
      res.writeHead(200, {
        'content-type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
        'cache-control': 'no-store',
      });
      if (req.method === 'HEAD') {
        stream.destroy();
        res.end();
      } else stream.pipe(res);
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve(server));
  });
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href;
if (isMain) {
  const cli = defineCli({
    name: NAME,
    alias: 'serve',
    usage: [`${NAME} <dir> [--port <port>]`],
    positionals: true,
    flags: {
      port: { value: 'port', help: 'port on 127.0.0.1', default: '6006' },
    },
    notes: ['Serves a static build folder, such as storybook build output, for styleproof capture.'],
  });
  const { opts, args } = cli.parse();
  if (args.length !== 1) fail(NAME, 'expected exactly one folder to serve');
  if (!fs.statSync(args[0], { throwIfNoEntry: false })?.isDirectory())
    fail(NAME, `${args[0]} is not a folder. Build it first (for a Storybook: storybook build).`);
  const port = number(NAME, '--port', opts.port, { integer: true, min: 1, max: 65535 });
  serveStatic(args[0], { port }).then(
    () => console.log(`${NAME}: serving ${args[0]} at http://127.0.0.1:${port}/`),
    (error) => fail(NAME, `could not listen on 127.0.0.1:${port} (${error.message})`, 1),
  );
}
