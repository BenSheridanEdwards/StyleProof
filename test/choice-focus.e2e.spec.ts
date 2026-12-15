import { test, expect } from '@playwright/test';
import { captureStyleMap, diffStyleMaps } from '../dist/index.js';

for (const width of [390, 1440]) {
  test(`automatic pointer focus preserves checkbox and radio selection at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.setContent(`<!doctype html><style>input:focus:not(:focus-visible){outline:4px solid red}</style>
      <input type="checkbox"><input type="checkbox" checked><input type="checkbox" disabled>
      <input type="radio"><input type="radio" checked><input type="radio" disabled>
      <div inert><input type="checkbox"><input type="radio"></div>`);
    const events = await page.evaluateHandle(() => {
      const seen: string[] = [];
      for (const name of ['pointerdown', 'mousedown', 'click', 'focus', 'blur', 'keydown', 'input', 'change']) {
        document.addEventListener(name, () => seen.push(name), true);
      }
      return seen;
    });
    const selection = () => page.locator('input').evaluateAll((els) => els.map((el) => el.matches(':checked')));
    const initial = await selection();
    const capture = async () => {
      const map = await captureStyleMap(page, { stabilize: false });
      expect(await selection()).toEqual(initial);
      expect(await events.jsonValue()).toEqual([]);
      return map;
    };
    const before = await capture();
    const change = await page.addStyleTag({ content: 'input:focus:not(:focus-visible){outline-color:transparent}' });
    const findings = diffStyleMaps(before, await capture());
    expect(findings).toHaveLength(4);
    for (const finding of findings) {
      expect(finding).toMatchObject({ kind: 'state', state: 'focus:not(:focus-visible)' });
    }
    await change.evaluate((el) => el.remove());
    expect(diffStyleMaps(before, await capture())).toEqual([]);
  });
}
