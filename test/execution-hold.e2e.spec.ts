import { test, expect } from '@playwright/test';
import { holdPageExecution, evaluateCapture } from '../dist/capture/execution-hold.js';

test('synchronous capture reads work while page tasks wait and resume after release', async ({ page }) => {
  await page.setContent('<button>button</button>');
  await page.evaluate(() => {
    const state = { timers: 0, frames: 0, mutations: 0, events: 0 };
    Object.assign(window, { executionHoldProbe: state });
    setTimeout(() => state.timers++, 100);
    const frame = () => {
      state.frames++;
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    new MutationObserver(() => state.mutations++).observe(document.body, { attributes: true });
    document.addEventListener('execution-hold-probe', () => state.events++);
  });
  const release = await holdPageExecution(page);
  try {
    expect(release.established).toBe(true);
    expect(await evaluateCapture(page, (value: number) => value + 1, 41)).toBe(42);
    const first = await evaluateCapture(page, '({ ...window.executionHoldProbe })');
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await evaluateCapture(page, '({ ...window.executionHoldProbe })')).toEqual(first);
    await evaluateCapture(page, 'document.body.setAttribute("data-test", "changed"); void 0;');
    expect(await evaluateCapture(page, 'window.executionHoldProbe.mutations')).toBe(0);
  } finally {
    expect(await release()).toBe(true);
  }
  await page.waitForTimeout(100);
  expect(await page.evaluate('window.executionHoldProbe.timers')).toBe(1);
  expect(await page.evaluate('window.executionHoldProbe.mutations')).toBe(1);
  await page.evaluate(() => document.dispatchEvent(new Event('execution-hold-probe')));
  expect(await page.evaluate('window.executionHoldProbe.events')).toBe(1);
});

test('native synchronous evaluations share the hold transport and restore afterward', async ({ page }) => {
  const originalEvaluate = page.evaluate;
  const release = await holdPageExecution(page);
  try {
    expect(release.established).toBe(true);
    expect(
      await Promise.race([
        page.evaluate((value: number) => value + 1, 41),
        new Promise<string>((resolve) => setTimeout(() => resolve('blocked until resume'), 1_000)),
      ]),
    ).toBe(42);
  } finally {
    await release();
  }
  expect(page.evaluate).toBe(originalEvaluate);
});
