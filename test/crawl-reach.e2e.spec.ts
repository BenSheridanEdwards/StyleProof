import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { defineCrawlCapture, loadStyleMap } from '../dist/index.js';
import { generateStyleMapReport } from '../dist/report.js';
import { rmTmp } from './helpers.mjs';

// With Playwright 1.65.2, the unfixed crawl counts stale stylesheet IDs across the two reads.
const directory = path.join(os.tmpdir(), `styleproof-crawl-reach-${randomUUID()}`);
let color = 'navy';
const serve: http.RequestListener = (req, res) => {
  res.setHeader('cache-control', 'no-cache');
  const etag = `"${color}"`;
  res.setHeader('etag', etag);
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304).end();
    return;
  }
  if (req.url === '/app.js') {
    res.setHeader('content-type', 'text/javascript');
    res.end('');
    return;
  }
  if (req.url === '/app.css') {
    res.setHeader('content-type', 'text/css');
    res.end(
      `h1 { color: ${color}; } a:hover { color: red; } a:focus-visible { color: green; } @media (prefers-color-scheme: dark) { body { color: white; } }`,
    );
    return;
  }
  res.setHeader('content-type', 'text/html');
  res.end(
    '<!doctype html><html><head><script type="module" crossorigin src="/app.js"></script><link rel="stylesheet" crossorigin href="/app.css"></head><body><nav><a href="/">Home</a> <a href="/pricing.html">Pricing</a></nav><h1>Shop</h1><button>Buy</button></body></html>',
  );
};
let server: http.Server;
let baseURL: string;
test.beforeAll(async () => {
  fs.mkdirSync(directory);
  server = http.createServer(serve);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  baseURL = `http://localhost:${(server.address() as AddressInfo).port}/`;
});
test.afterAll(async () => {
  if (server?.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
  rmTmp(directory);
});

const shared = {
  from: '/',
  baseDir: directory,
  captureReach: true,
  inventory: true,
  selfCheck: true,
  expected: ['index', 'pricing-html'],
  settle: async (page: import('@playwright/test').Page) => {
    await page.addStyleTag({ content: '.reveal { opacity: 1 !important; }' });
    await page.waitForTimeout(60);
  },
};

test.describe.serial('crawl reach', () => {
  test.use({
    contextOptions: async ({ contextOptions }, use) => use({ ...contextOptions, baseURL }),
  });
  test.describe('base', () => {
    defineCrawlCapture({ ...shared, dir: 'base' });
  });
  test.describe('head', () => {
    test.beforeAll(() => {
      color = 'maroon';
    });
    defineCrawlCapture({ ...shared, dir: 'head' });
  });
  test('reports the changed served CSS rule on both pages', () => {
    for (const side of ['base', 'head']) {
      for (const page of ['index', 'pricing-html']) {
        const { reach } = loadStyleMap(path.join(directory, side, `${page}@1280.json.gz`));
        expect(
          reach?.rules.some(
            (rule) => rule.key === 'h1' && rule.used === true && reach.sheets[rule.sheet] === '/app.css',
          ),
        ).toBe(true);
      }
    }
    const result = generateStyleMapReport({
      beforeDir: path.join(directory, 'base'),
      afterDir: path.join(directory, 'head'),
      outDir: path.join(directory, 'report'),
      layout: 'visual-first',
    });
    const markdown = fs.readFileSync(result.reportMdPath, 'utf8');
    expect(markdown).toContain('on `index` and `pricing-html` at 1280px wide: 1 element, 1 changed CSS rule.');
  });
});
