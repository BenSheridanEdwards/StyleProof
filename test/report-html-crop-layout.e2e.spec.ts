import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { test, expect } from '@playwright/test';
import { renderReportHtml } from '../dist/report/html.js';
import { generateStructuralStyleMapReportForTesting as generateStyleMapReport } from '../dist/report.js';
import { makeMap, mkTmp, rmTmp, solidPng, writeCapture } from './helpers.mjs';

const markdown = [
  '## 🗺️ StyleProof report',
  '',
  '### Content changes',
  '',
  '| Before | After |',
  '| --- | --- |',
  '| <img src="crops/text-before.png" width="340" alt="Before"> | <img src="crops/text-after.png" width="340" alt="After"> |',
].join('\n');

for (const [variant, maxBytes] of [
  ['full', 20_000],
  ['compact', 4_000],
] as const) {
  test(`${variant} crop pairs sit side by side on desktop and stack on phones`, async ({ page }) => {
    const outDir = mkTmp();
    try {
      const crops = path.join(outDir, 'crops');
      fs.mkdirSync(crops);
      for (const side of ['before', 'after']) {
        fs.writeFileSync(path.join(crops, `text-${side}.png`), solidPng(32, 16));
      }
      const html = renderReportHtml(markdown, { outDir, maxBytes });
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.setContent(html);
      const before = page.locator('figure').filter({ has: page.getByRole('img', { name: 'Before', exact: true }) });
      const after = page.locator('figure').filter({ has: page.getByRole('img', { name: 'After', exact: true }) });
      await expect(before).toBeVisible({ timeout: 2000 });
      await expect(after).toBeVisible();
      await expect(page.getByRole('group', { name: 'Colour theme' })).toHaveCount(variant === 'full' ? 1 : 0);
      const desktopBefore = (await before.boundingBox())!;
      const desktopAfter = (await after.boundingBox())!;
      expect(desktopAfter.y).toBeCloseTo(desktopBefore.y);
      expect(desktopAfter.x).toBeGreaterThanOrEqual(desktopBefore.x + desktopBefore.width);

      await page.setViewportSize({ width: 390, height: 900 });
      const phoneBefore = (await before.boundingBox())!;
      const phoneAfter = (await after.boundingBox())!;
      expect(phoneAfter.x).toBeCloseTo(phoneBefore.x);
      expect(phoneAfter.y).toBeGreaterThanOrEqual(phoneBefore.y + phoneBefore.height);
    } finally {
      rmTmp(outDir);
    }
  });
}

// #1593: a crop is shown at the size it was captured (stretching it to its column blurs it), and
// the Where map is a labelled block of its own, not a column over the After crop.
test('a visual-first section shows sharp crops and a separate Where map', async ({ page }) => {
  const root = mkTmp();
  try {
    const rect = [300, 260, 96, 36];
    for (const [i, side] of ['before', 'after'].entries()) {
      const map = makeMap({
        elements: {
          'body > main:nth-child(1)': { tag: 'main', cls: 'hero', rect: [0, 0, 800, 600] },
          'body > main:nth-child(1) > a:nth-child(2)': {
            tag: 'a',
            cls: 'btn',
            text: 'Get started',
            rect,
            style: { 'background-color': i ? 'rgb(124, 58, 237)' : 'rgb(37, 99, 235)' },
          },
        },
      });
      writeCapture(path.join(root, side), 'home@800', map, solidPng(800, 600, i ? [250, 250, 250] : [255, 255, 255]));
    }
    const outDir = path.join(root, 'out');
    generateStyleMapReport({
      beforeDir: path.join(root, 'before'),
      afterDir: path.join(root, 'after'),
      outDir,
      layout: 'visual-first',
    });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(pathToFileURL(path.join(outDir, 'report.html')).href);
    const before = page.getByRole('img', { name: /^Before: / });
    const after = page.getByRole('img', { name: /^After: / });
    await expect(after).toBeVisible({ timeout: 2000 });
    for (const shot of [before, after]) {
      const size = await shot.evaluate((img: HTMLImageElement) => ({
        natural: [img.naturalWidth, img.naturalHeight],
        shown: [img.getBoundingClientRect().width, img.getBoundingClientRect().height],
      }));
      expect(size.natural).toEqual([320, 180]);
      expect(size.shown).toEqual(size.natural);
    }
    const where = page.locator('figure.where');
    await expect(where.locator('figcaption .side')).toHaveText('Where');
    const whereBox = (await where.boundingBox())!;
    const captionBox = (await where.locator('figcaption').boundingBox())!;
    const mapBox = (await where.locator('.map').boundingBox())!;
    const afterFigure = (await page.locator('.pair figure').nth(1).boundingBox())!;
    // Its label sits above its own map, and the whole block ends before the pair starts.
    expect(captionBox.y + captionBox.height).toBeLessThanOrEqual(mapBox.y);
    expect(whereBox.y + whereBox.height).toBeLessThan(afterFigure.y);
    // It is a narrow block at the section's edge, not the After crop's column.
    expect(whereBox.width).toBeLessThanOrEqual(320);
    expect(whereBox.x - afterFigure.x).toBeGreaterThan(100);

    // On a phone everything stacks, and a crop wider than the screen scales down without distortion.
    await page.setViewportSize({ width: 300, height: 900 });
    const phone = await after.evaluate((img: HTMLImageElement) => img.getBoundingClientRect());
    expect(phone.width).toBeLessThan(320);
    expect(phone.width / phone.height).toBeCloseTo(320 / 180, 1);
  } finally {
    rmTmp(root);
  }
});

// #1593: a section with two Where maps (a member past the after screenshot's end gets a map on the
// before page) shows both in the narrow column at one size, not the second across the wide column.
test('two Where maps in one section render at the same size', async ({ page }) => {
  const root = mkTmp();
  try {
    const rects = [
      [
        [100, 100, 96, 36],
        [100, 400, 96, 36],
      ],
      [
        [100, 100, 96, 36],
        [100, 700, 96, 36],
      ],
    ];
    for (const [i, side] of ['before', 'after'].entries()) {
      const elements = Object.fromEntries(
        rects[i].map((rect, k) => [
          `body > main:nth-child(1) > button:nth-child(${k + 1})`,
          {
            tag: 'button',
            cls: 'btn',
            text: 'Save',
            rect,
            style: { 'background-color': i ? 'rgb(124, 58, 237)' : 'rgb(37, 99, 235)' },
          },
        ]),
      );
      writeCapture(
        path.join(root, side),
        'home@800',
        makeMap({ elements }),
        solidPng(800, 600, i ? [250, 250, 250] : [255, 255, 255]),
      );
    }
    const outDir = path.join(root, 'out');
    generateStyleMapReport({
      beforeDir: path.join(root, 'before'),
      afterDir: path.join(root, 'after'),
      outDir,
      layout: 'visual-first',
    });
    await page.goto(pathToFileURL(path.join(outDir, 'report.html')).href);
    const where = page.locator('figure.where');
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(where).toHaveCount(2, { timeout: 2000 });
      const [first, second] = [(await where.nth(0).boundingBox())!, (await where.nth(1).boundingBox())!];
      expect(second.width).toBeCloseTo(first.width, 0);
      expect(second.x).toBeCloseTo(first.x, 0);
      if (width === 1280) expect(first.width).toBeLessThanOrEqual(320);
    }
  } finally {
    rmTmp(root);
  }
});
