import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { defineCrawlCapture } from '../dist/index.js';
import { generateStyleMapReport } from '../dist/report.js';
import { mkTmp, rmTmp } from './helpers.mjs';

// With Playwright 1.65.2, the unfixed crawl counts stale stylesheet IDs across the two reads.
const directory = mkTmp('styleproof-crawl-reach-');
let color = 'navy';
const server = http.createServer((req, res) => {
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
});
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
test.afterAll(() => {
  server.close();
  rmTmp(directory);
});

const shared = {
  from: `http://localhost:${(server.address() as AddressInfo).port}/`,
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
  test.use({ baseURL: shared.from });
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
