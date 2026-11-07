import { test, expect } from '@playwright/test';
import { captureStyleMap, type StyleMap } from '../dist/capture.js';
import { diffStyleMapsWithEvidence } from '../dist/diff.js';

for (const duplicate of [true, false])
  test(`${duplicate ? 'known hover keyframes detect an edit over unknown duplicate rest' : 'known single-animation control retains the resting body edit'}`, async ({
    page,
  }) => {
    const maps: StyleMap[] = [];
    const prop = 'animation keyframes (g)';
    for (const opacity of ['.5', '.6']) {
      await page.goto('about:blank');
      await page.setContent(
        `<style>@keyframes g{to{opacity:${opacity}}}button{animation:g 1s linear 100s infinite paused both${duplicate ? ',g 2s linear 100s infinite paused both' : ''}}button:hover{animation:g 1s linear 100s infinite paused both}</style><button>Hover</button>`,
      );
      maps.push(await captureStyleMap(page, { captureVisualChannels: true }));
    }
    for (const map of maps) {
      const button = Object.values(map.elements).find((element) => element.tag === 'button')!;
      expect(map.visualChannels!.keyframes[button.style[prop]!]!.status).toBe(duplicate ? 'unknown' : 'known');
      const hover = Object.values(map.states).flatMap((states) => Object.values(states.hover ?? {}));
      const effective = hover.length ? hover.map((style) => style[prop] ?? button.style[prop]) : [button.style[prop]];
      expect(effective.some((ref) => map.visualChannels!.keyframes[ref ?? '']?.status === 'known')).toBe(true);
    }
    const result = diffStyleMapsWithEvidence(maps[0]!, maps[1]!);
    const layer = result.findings.filter((finding) =>
      duplicate ? finding.kind === 'state' && finding.state === 'hover' : finding.kind === 'style',
    );
    const changed = layer.flatMap((finding) => finding.props).filter((change) => change.prop === prop);
    expect(changed).toHaveLength(1);
    expect(changed[0]!.before).toContain('"opacity":"0.5"');
    expect(changed[0]!.after).toContain('"opacity":"0.6"');
    expect(result.visualChannels!.limits.some((limit) => !limit.state && limit.prop === prop)).toBe(duplicate);
    expect(result.visualChannels!.limits.filter((limit) => limit.state === 'hover')).toHaveLength(0);
    if (!duplicate) expect(result.visualChannels!.notCompared).toBe(0);
  });
