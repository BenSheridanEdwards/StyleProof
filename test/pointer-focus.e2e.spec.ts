import { test, expect } from '@playwright/test';
import { captureStyleMap, diffStyleMaps } from '../dist/index.js';

const state = 'focus:not(:focus-visible)';
for (const width of [390, 1440]) {
  test(width + 'px automatic CSS focus leaves controls untouched', async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.setContent(`<!doctype html><style>
      button:focus:not(:focus-visible) + output {background-color:rgb(7,8,9)}
      button:focus-visible + output {background-color:rgb(10,11,12)}
      button:active + output {background-color:rgb(13,14,15)}
    </style><form><button>Submit</button><output>Ready</output><button disabled>Unavailable</button>
    <input type="checkbox"><a href="#changed">Navigate</a><details><summary>Open</summary>Text</details></form>`);
    const events = await page.evaluateHandle(() => {
      const seen: string[] = [];
      for (const name of [
        'click',
        'pointerdown',
        'pointerup',
        'mousedown',
        'mouseup',
        'submit',
        'input',
        'change',
        'toggle',
        'focus',
        'blur',
        'keydown',
        'keyup',
      ]) {
        document.addEventListener(
          name,
          (e) => {
            seen.push(name);
            if (name === 'submit') e.preventDefault();
          },
          true,
        );
      }
      return seen;
    });
    const capture = () => captureStyleMap(page, { stabilize: false });
    const original = await capture();
    const [owner] = Object.keys(original.states).filter((key) => original.elements[key].text === 'Submit');
    const layers = original.states[owner];
    for (const [key, color] of [
      [state, 'rgb(7, 8, 9)'],
      ['focus', 'rgb(10, 11, 12)'],
      ['active', 'rgb(13, 14, 15)'],
    ]) {
      expect(Object.values(layers[key]).some((p) => p['background-color'] === color)).toBe(true);
    }
    expect(
      original.stateTargets?.[state]?.map((path) => original.elements[path].text || original.elements[path].tag),
    ).toEqual(['Submit', 'input', 'Navigate', 'Open']);
    expect(diffStyleMaps(original, await capture())).toEqual([]);
    await page.addStyleTag({ content: 'button:focus:not(:focus-visible) + output {background-color:rgb(16,17,18)}' });
    const changed = await capture();
    expect(diffStyleMaps(original, changed)).toMatchObject([
      {
        kind: 'state',
        state,
        path: owner,
        props: [{ prop: 'background-color', before: 'rgb(7, 8, 9)', after: 'rgb(16, 17, 18)' }],
      },
    ]);
    expect(await events.jsonValue()).toEqual([]);
    expect(await page.evaluate(() => document.activeElement === document.body && !location.hash)).toBe(true);
    await expect(page.locator('details[open], :checked, :focus, [data-styleproof-state-id]')).toHaveCount(0);
    await expect(page.locator('output')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await page.keyboard.press('Tab');
    await expect(page.locator('button').first()).toBeFocused();
    await expect(page.locator('output')).toHaveCSS('background-color', 'rgb(10, 11, 12)');
  });
}

test('an exhausted pointer budget preserves earlier layers and signals incomplete coverage', async ({ page }) => {
  await page.setContent(
    '<style>button:focus:not(:focus-visible){background-color:red}button:active{color:blue}</style><button>Save</button>',
  );
  const full = await captureStyleMap(page, { stabilize: false });
  const limited = await captureStyleMap(page, { stabilize: false, maxForcedStateScanWork: 16 });
  expect(limited.statesSkipped).toBeFalsy();
  expect(limited.stateLayerOmissions?.[state]).toBe('pointer-incomplete');
  expect(limited.stateTargets?.[state]).toBeUndefined();
  expect(diffStyleMaps(limited, full)).toMatchObject([
    { kind: 'state', state: 'forced-state capture', props: [{ prop: 'forced :' + state + ' layer' }] },
  ]);
  await expect(page.locator(':focus, [data-styleproof-state-id]')).toHaveCount(0);
});

test('a new pointer focus rule is detected after a verified no-rule sweep', async ({ page }) => {
  await page.setContent('<button>Upgrade</button>');
  const before = await captureStyleMap(page, { stabilize: false });
  expect(before.stateTargets?.[state]).toHaveLength(1);
  expect(before.pointerFocusNoRules).toBe(true);
  await page.addStyleTag({ content: 'button:focus:not(:focus-visible) { background-color: red }' });
  const after = await captureStyleMap(page, { stabilize: false });
  expect(after.pointerFocusNoRules).toBeUndefined();
  expect(diffStyleMaps(before, after)).toMatchObject([
    { kind: 'state', state, props: [{ prop: 'background-color', after: 'rgb(255, 0, 0)' }] },
  ]);
});
