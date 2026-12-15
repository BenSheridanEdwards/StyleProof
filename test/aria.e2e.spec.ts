import { expect, test } from '@playwright/test';
import { captureStyleMap, diffStyleMaps } from '../dist/index.js';

for (const width of [390, 1440]) {
  test(`pointer focus on an ARIA-disabled button at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const capture = async (colour: string) => {
      await page.setContent(`<!doctype html><style>
        button:focus:not(:focus-visible) { background-color: ${colour} }
      </style><button aria-disabled="true">Save</button>
      <button disabled>Send</button><div inert><button>Print</button></div>`);
      const events = await page.evaluateHandle(() => {
        const seen: string[] = [];
        for (const name of ['pointerdown', 'mousedown', 'focus', 'click', 'submit', 'keydown']) {
          document.addEventListener(name, () => seen.push(name), true);
        }
        return seen;
      });
      const map = await captureStyleMap(page, { stabilize: false });
      expect(await events.jsonValue()).toEqual([]);
      return map;
    };
    const before = await capture('red');
    const after = await capture('transparent');
    const findings = diffStyleMaps(before, after);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ kind: 'state', state: 'focus:not(:focus-visible)' });
    expect(after.stateTargets?.['focus:not(:focus-visible)']).toHaveLength(1);
    expect(diffStyleMaps(before, await capture('red'))).toEqual([]);
  });
}
