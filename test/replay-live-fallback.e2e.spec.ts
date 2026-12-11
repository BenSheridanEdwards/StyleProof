import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadStyleMap } from '../dist/capture.js';
import { withCaptureDeterminism } from '../dist/confidence-ledger.js';
import { auditDeterminism } from '../dist/coverage.js';
import { captureSurface } from '../dist/runner/surface-capture.js';
import { resolveSettings } from '../dist/runner/settings.js';

// Replay requested (selfCheck off) but no HAR recorded for the surface: a page or story the base
// never had. The capture falls back to the live backend, so it proves itself the way a recording
// capture does, with its own repeat capture (#1603). The ledger is written from settings
// ("replayed"), so the map carries the per-surface reality for the gate to read.
const surface = {
  key: 'home',
  go: (page: import('@playwright/test').Page) =>
    page.setContent('<!doctype html><html><body><main style="color: rgb(0, 0, 0)">home</main></body></html>'),
};

function liveFallbackSettings(root: string) {
  const replayFrom = path.join(root, 'baseline'); // holds no HAR for the surface
  fs.mkdirSync(replayFrom);
  return resolveSettings({
    dir: path.join(root, 'out'),
    replayFrom,
    selfCheck: false,
    screenshots: false,
    freezeClock: false,
  });
}

test('a live fallback under replay runs its own repeat capture and counts as proven', async ({ page }) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-replay-live-'));
  try {
    const settings = liveFallbackSettings(root);
    let loads = 0;
    await captureSurface(
      page,
      { ...surface, go: (p: import('@playwright/test').Page) => (loads++, surface.go(p)) },
      400,
      settings,
      { index: 1, total: 1 },
    );
    expect(loads, 'captured, then captured again to check it repeats').toBe(2);

    const map = loadStyleMap(path.join(settings.outDir, 'home@400.json.gz'));
    expect(map.metadata?.inputs).toBe('live');
    expect(map.metadata?.selfChecked).toBe(true);

    const replayedLedger = { version: 1 as const, expected: ['home'], exclude: {}, determinism: 'replayed' as const };
    const head = withCaptureDeterminism(settings.outDir, replayedLedger);
    expect(head?.determinism).toBe('replayed');
    expect(auditDeterminism({ ...replayedLedger, determinism: 'self-checked' }, head).status).toBe('proven');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('an unstable new surface under replay fails its repeat capture, names itself and saves no map', async ({
  page,
}) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-replay-unstable-'));
  try {
    const settings = liveFallbackSettings(root);
    let loads = 0;
    const unstable = {
      key: 'fresh',
      // Each load renders a different colour, as unseeded randomness or drifting live data would.
      go: (p: import('@playwright/test').Page) =>
        p.setContent(
          `<!doctype html><html><body><main style="color: rgb(${loads++ * 40}, 0, 0)">fresh</main></body></html>`,
        ),
    };
    await expect(captureSurface(page, unstable, 400, settings, { index: 1, total: 1 })).rejects.toThrow(
      /styleproof self-check failed: fresh is non-deterministic/,
    );
    expect(fs.existsSync(path.join(settings.outDir, 'fresh@400.json.gz'))).toBe(false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

/** A page with one dialog; `tint` is evaluated on every open and colours the dialog. */
function pageWithDialog(key: string, tint: string) {
  return {
    key,
    popups: true,
    go: (p: import('@playwright/test').Page) =>
      p.setContent(
        `<!doctype html><html><body><main><button id="open" type="button">Open</button>` +
          `<dialog id="d">Details</dialog></main><script>` +
          `document.getElementById('open').onclick = () => { const d = document.getElementById('d'); ` +
          `d.style.backgroundColor = ${tint}; d.showModal(); };</script></body></html>`,
      ),
  };
}

test('a popup of a new page runs its own repeat capture and is stamped only after it', async ({ page }) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-replay-popup-'));
  try {
    const settings = liveFallbackSettings(root);
    await captureSurface(page, pageWithDialog('tips', "'rgb(240, 240, 255)'"), 400, settings, { index: 1, total: 1 });

    for (const key of ['tips@400', 'tips-popup-01@400']) {
      const map = loadStyleMap(path.join(settings.outDir, `${key}.json.gz`));
      expect(map.metadata?.inputs, key).toBe('live');
      expect(map.metadata?.selfChecked, key).toBe(true);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('an unstable popup of a new page fails its repeat capture and names the popup', async ({ page }) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-replay-popup-unstable-'));
  try {
    const settings = liveFallbackSettings(root);
    // The page itself is stable; only its dialog takes a random colour on every open.
    const unstable = pageWithDialog(
      'tips',
      "'rgb(' + [0, 0, 0].map(() => Math.floor(Math.random() * 256)).join(', ') + ')'",
    );
    await expect(captureSurface(page, unstable, 400, settings, { index: 1, total: 1 })).rejects.toThrow(
      /styleproof self-check failed: tips-popup-01 is non-deterministic/,
    );
    expect(fs.existsSync(path.join(settings.outDir, 'tips-popup-01@400.json.gz'))).toBe(false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a pinned (recorded) capture carries no live stamp', async ({ page }) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-replay-pinned-'));
  try {
    const outDir = path.join(root, 'out');
    const settings = resolveSettings({ dir: outDir, selfCheck: false, screenshots: false, freezeClock: false });
    await captureSurface(page, surface, 400, settings, { index: 1, total: 1 });
    expect(loadStyleMap(path.join(outDir, 'home@400.json.gz')).metadata?.inputs).toBeUndefined();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
