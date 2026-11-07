import { test, expect } from '@playwright/test';
import { captureStyleMap, type StyleMap } from '../dist/capture.js';
import { diffStyleMapsWithEvidence } from '../dist/diff.js';

const pseudo = '.a::before{content:"*";display:inline-block;animation:pulse 1s linear 100s infinite paused both}';
const cases = [
  ['hover removes an animation', '', '.a:hover{animation:none}'],
  ['hover restores an animation', '.a:hover{animation:none}', ''],
  ['disabled removes an animation', '', '.a:disabled{animation:none}'],
  ['hover swaps the animation name', '', '.a:hover{animation:other 1s linear 100s infinite paused both}'],
  ['hover restores the original name', '.a:hover{animation:other 1s linear 100s infinite paused both}', ''],
  ['hover removes an animated pseudo', pseudo, pseudo + '.a:hover::before{content:none}'],
  ['identical proven absence is clean', '.a:hover{animation:none}', '.a:hover{animation:none}'],
] as const;

for (const [name, before, after] of cases)
  test(name, async ({ page }) => {
    const maps: StyleMap[] = [];
    for (const extra of [before, after]) {
      await page.goto('about:blank');
      await page.setContent(
        `<style>@keyframes pulse{to{opacity:.5}}@keyframes other{to{opacity:.3}}.a{width:40px;height:40px;animation:pulse 1s linear 100s infinite paused both}${extra}</style><button class=a>x</button>`,
      );
      maps.push(await captureStyleMap(page, { captureVisualChannels: true }));
    }
    const result = diffStyleMapsWithEvidence(maps[0]!, maps[1]!);
    const channels = result.findings
      .flatMap((finding) => (finding.kind === 'dom' ? [] : finding.props))
      .filter((change) => change.prop.startsWith('animation keyframes ('));
    expect(channels).toHaveLength(before === after ? 0 : 1);
    if (before === after) {
      expect(result.findings).toHaveLength(0);
      expect(result.visualChannels!.notCompared).toBe(0);
    } else {
      expect(channels.some((change) => change.before === '(gone)' || change.after === '(gone)')).toBe(true);
    }
  });
