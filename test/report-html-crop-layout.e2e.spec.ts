import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { renderReportHtml } from '../dist/report/html.js';
import { mkTmp, rmTmp, solidPng } from './helpers.mjs';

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
