import { expect, test } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineCrawlCapture, diffStyleMapDirs, loadStyleMap } from '../dist/index.js';
import { generateStyleMapReport } from '../dist/report.js';
import { rmTmp } from './helpers.mjs';

/**
 * #1565: served CSS that differs between the two self-check loads, while computed styles agree,
 * never fails a capture. A `<style>` with a random class that matches nothing is injected on every
 * load, so the served-rule ledgers of the two reads differ. The capture goes on and the map's reach
 * is unknown with the reason; the default `changeReach` drops the changed-CSS-rules count and
 * keeps the verdict, and `changeReach: 'gate'` holds the run at diff and report. A page whose
 * served CSS is stable keeps its reach evidence and its count.
 */

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin');
const DIFF = path.join(BIN, 'styleproof-diff.mjs');
const REPORT = path.join(BIN, 'styleproof-report.mjs');
const directory = path.join(os.tmpdir(), `styleproof-reach-unstable-${randomUUID()}`);
let color = 'navy';
let unstable = true;
const serve: http.RequestListener = (req, res) => {
  res.setHeader('cache-control', 'no-store');
  if (req.url === '/app.css') {
    res.setHeader('content-type', 'text/css');
    res.end(`h1 { color: ${color}; } main { padding: 16px; }`);
    return;
  }
  // A rule for a class no element has: served CSS changes on every load, computed styles never do.
  const inject = unstable
    ? `<script>document.head.append(Object.assign(document.createElement('style'), { textContent: '.r' + Math.random().toString(36).slice(2) + ' { color: red; }' }));</script>`
    : '';
  res.setHeader('content-type', 'text/html');
  res.end(
    `<!doctype html><html><head><link rel="stylesheet" href="/app.css">${inject}</head><body><nav><a href="/">Home</a></nav><main><h1>Shop</h1></main></body></html>`,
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

const shared = { from: '/', baseDir: directory, selfCheck: true, expected: ['index'], widths: [1280] };
const map = (dir: string) => loadStyleMap(path.join(directory, dir, 'index@1280.json.gz'));
const report = (base: string, head: string, out: string, changeReach?: 'gate') =>
  generateStyleMapReport({
    beforeDir: path.join(directory, base),
    afterDir: path.join(directory, head),
    outDir: path.join(directory, out),
    layout: 'visual-first',
    ...(changeReach ? { changeReach } : {}),
  });
const summary = (reportMdPath: string) =>
  fs
    .readFileSync(reportMdPath, 'utf8')
    .split('\n')
    .find((line) => /changes? to review\*\*/.test(line));
const UNSTABLE = /^not reproducible across self-check reads: rule (?:added|removed): \.r[a-z0-9]+$/;

test.describe.serial('served CSS that differs between self-check loads', () => {
  test.use({
    contextOptions: async ({ contextOptions }, use) => use({ ...contextOptions, baseURL }),
  });
  for (const [reach, suffix] of [
    [true, ''],
    [false, '-off'],
  ] as const) {
    test.describe(`base, captureReach ${reach}`, () => {
      test.beforeAll(() => {
        color = 'navy';
        unstable = true;
      });
      defineCrawlCapture({ ...shared, captureReach: reach, dir: `base${suffix}` });
    });
    test.describe(`head, captureReach ${reach}`, () => {
      test.beforeAll(() => {
        color = 'maroon';
        unstable = true;
      });
      defineCrawlCapture({ ...shared, captureReach: reach, dir: `head${suffix}` });
    });
  }
  // Two unstable captures of the same page with no visible change: only reach can decide the exit.
  for (const dir of ['same-a', 'same-b'])
    test.describe(`unchanged ${dir}`, () => {
      test.beforeAll(() => {
        color = 'navy';
        unstable = true;
      });
      defineCrawlCapture({ ...shared, captureReach: true, dir });
    });
  test.describe('stable base', () => {
    test.beforeAll(() => {
      color = 'navy';
      unstable = false;
    });
    defineCrawlCapture({ ...shared, captureReach: true, dir: 'base-stable' });
  });
  test.describe('stable head', () => {
    test.beforeAll(() => {
      color = 'maroon';
      unstable = false;
    });
    defineCrawlCapture({ ...shared, captureReach: true, dir: 'head-stable' });
  });

  test('the capture goes on, and the map keeps its ledger marked unknown with the reason', () => {
    for (const dir of ['base', 'head']) {
      const { reach } = map(dir);
      expect(reach?.unknown, dir).toMatch(UNSTABLE);
      expect(reach?.rules.some((rule) => rule.key === 'h1' && rule.used === true)).toBe(true);
    }
  });

  test('under the default changeReach the report has no rule count and the verdict reach off gives', () => {
    const on = report('base', 'head', 'report');
    const off = report('base-off', 'head-off', 'report-off');
    expect(summary(on.reportMdPath)).toBe(summary(off.reportMdPath));
    expect(summary(on.reportMdPath)).not.toContain('changed CSS rule');
    expect(summary(on.reportMdPath)).toContain('1 element.');
    expect(on.reach?.blocking).toBe(0);
    expect(on.reach?.counts).toBeUndefined();
    // The reason is in report.json, not report.md.
    const json = JSON.parse(fs.readFileSync(on.reportJsonPath, 'utf8'));
    expect(
      json.reach.gaps.some((gap: { reason: string }) => /not reproducible across self-check reads/.test(gap.reason)),
    ).toBe(true);
    expect(fs.readFileSync(on.reportMdPath, 'utf8')).not.toContain('not reproducible');
    // The computed-style verdict is the one reach off gives.
    const diffOn = diffStyleMapDirs(path.join(directory, 'base'), path.join(directory, 'head'));
    const diffOff = diffStyleMapDirs(path.join(directory, 'base-off'), path.join(directory, 'head-off'));
    expect(diffOn.counts).toEqual(diffOff.counts);
    expect(diffOn.counts.style).toBeGreaterThan(0);
  });

  test("under changeReach: 'gate' the diff and the report hold the run", () => {
    const gated = report('base', 'head', 'report-gate', 'gate');
    expect(gated.reach?.blocking).toBeGreaterThan(0);
    // The held gap is named for what happened: the CSS was read, but not the same twice.
    expect(fs.readFileSync(gated.reportMdPath, 'utf8')).toContain("changed between StyleProof's two reads of the page");
    expect(gated.reach?.gaps.some((gap) => gap.kind === 'ledger' && /not reproducible/.test(gap.reason))).toBe(true);
    const cwd = path.join(directory, 'gate');
    fs.mkdirSync(cwd, { recursive: true });
    fs.writeFileSync(path.join(cwd, 'styleproof.config.mjs'), "export default { changeReach: 'gate' };\n");
    const diff = spawnSync(process.execPath, [DIFF, path.join(directory, 'base'), path.join(directory, 'head')], {
      cwd,
      encoding: 'utf8',
    });
    expect(diff.status, diff.stderr).toBe(1);
    // One evidence gap on each side: both reads differed on base and on head.
    expect(diff.stdout).toContain(
      "2 evidence gap(s) — certify fails; review-gate needs approval (changeReach: 'gate')",
    );
  });

  test("with no visible change, only reach decides: held under changeReach: 'gate', not under the default", () => {
    const [a, b] = ['same-a', 'same-b'].map((dir) => path.join(directory, dir));
    for (const dir of [a, b]) expect(map(path.basename(dir)).reach?.unknown).toMatch(UNSTABLE);
    expect(diffStyleMapDirs(a, b).counts).toEqual({ dom: 0, style: 0, state: 0 });
    for (const level of ['gate', 'default'] as const) {
      // A folder of its own, outside any repository, with or without the gate in its config.
      const cwd = path.join(directory, `cli-${level}`);
      fs.mkdirSync(cwd, { recursive: true });
      if (level === 'gate')
        fs.writeFileSync(path.join(cwd, 'styleproof.config.mjs'), "export default { changeReach: 'gate' };\n");
      const diff = spawnSync(process.execPath, [DIFF, a, b], { cwd, encoding: 'utf8' });
      expect(diff.status, `${level} diff: ${diff.stdout}${diff.stderr}`).toBe(level === 'gate' ? 1 : 0);
      // These maps carry no trusted source SHA, so the report CLI exits 1 as an unverified diagnostic
      // either way; its verdict line shows whether reach held the run. The cli-flow e2e checks both
      // CLIs' exit codes on source-bound captures.
      const report = spawnSync(process.execPath, [REPORT, a, b, '--out', path.join(cwd, 'out')], {
        cwd,
        encoding: 'utf8',
      });
      if (level === 'gate')
        expect(report.stdout).toContain('✗ reach gate — 2 changed CSS rule(s) or reach evidence gap(s)');
      else expect(report.stdout).toContain('no reviewable computed-style changes');
      expect(report.stdout.includes('reach gate'), report.stdout).toBe(level === 'gate');
    }
  });

  test('a page whose served CSS is stable keeps its reach evidence and its count', () => {
    for (const dir of ['base-stable', 'head-stable']) {
      const { reach } = map(dir);
      expect(reach?.unknown, dir).toBeUndefined();
      expect(reach?.rules.some((rule) => rule.key === 'h1' && rule.used === true)).toBe(true);
    }
    const stable = report('base-stable', 'head-stable', 'report-stable');
    expect(summary(stable.reportMdPath)).toContain('1 element, 1 changed CSS rule.');
    expect(stable.reach?.counts?.reached).toBe(1);
  });
});

test('a popup whose served CSS differs between self-check opens keeps its ledger, marked unknown', async ({
  page,
}, testInfo) => {
  const { captureSurface } = await import('../dist/runner/surface-capture.js');
  const { resolveSettings } = await import('../dist/runner/settings.js');
  // Each open injects a rule for a class no element has: the popup's served CSS differs between
  // the two self-check opens, its computed styles do not. The page itself is the same every load.
  await page.route('https://reach.test/', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><head><style>h1 { color: navy; }</style></head><body><h1>Shop</h1><button type="button" onclick="document.head.append(Object.assign(document.createElement('style'), { textContent: '.r' + Math.random().toString(36).slice(2) + ' { color: red; }' })); document.querySelector('dialog').showModal()">Open panel</button><dialog>Panel</dialog></body>`,
    }),
  );
  const settings = resolveSettings({
    dir: testInfo.outputPath('maps'),
    captureReach: true,
    freezeClock: false,
    selfCheck: true,
    screenshots: false,
    popups: true,
  });
  await captureSurface(
    page,
    {
      key: 'popup',
      async go() {
        await page.goto('https://reach.test/');
      },
    },
    800,
    settings,
    { index: 1, total: 1 },
  );
  expect(loadStyleMap(testInfo.outputPath('maps/popup@800.json.gz')).reach?.unknown).toBeUndefined();
  const { reach } = loadStyleMap(testInfo.outputPath('maps/popup-popup-01@800.json.gz'));
  expect(reach?.unknown).toMatch(UNSTABLE);
  expect(reach?.rules.some((rule) => rule.key === 'h1')).toBe(true);
});
