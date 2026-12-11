import { closeSurfaceRecipeScope, withSurfaceRecipeScope } from '../state-recipes.js';
import { teardownCapture } from './teardown.js';
import { test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { trackScriptReach } from '../capture/script-reach.js';
import fs from 'node:fs';
import path from 'node:path';
import { detectViewportWidths } from '../breakpoints.js';
import {
  captureStyleMap,
  captureSurfaceScreenshots,
  saveStyleMap,
  trackDataResidue,
  trackInflightRequests,
  trackServedRules,
} from '../capture.js';
import { warn } from '../capture/shared.js';
import type { CaptureMetadata, StyleMap } from '../capture/types.js';
import { COVERAGE_LEDGER, translateExpected, type CoverageLedger, type DeterminismBasis } from '../coverage.js';
import type { DataResidueEntry } from '../data-residue.js';
import {
  CAPTURE_OUTCOMES_ENV,
  recordCaptureTestOutcome,
  writeBrowserBuildSidecar,
  writeCaptureManifest,
} from '../map-store.js';
import { applyMediaState, restoreDeclaredMediaState, warnUndeclaredMediaStates } from '../media-states.js';
import { realNow } from '../spec-clock.js';
import { formatSurfaceHeartbeat, runWithSurfaceTimeout, type CapturePhase } from '../surface-progress.js';
import { captureArtifactStem } from '../surface-keys.js';
import { recordLoadHar } from './har-recording.js';
import { capturePopupSurfaces } from './popups.js';
import { assertDeterministic } from './self-check.js';
import { captureOptionsFor } from './settings.js';
import type { ExpandedSurface, HeartbeatOrdinal, Settings } from './types.js';

/**
 * Let SSE (EventSource) requests bypass HAR record/replay: a long-lived stream cannot
 * round-trip through a HAR entry, and aborting it on replay drops the app into a
 * DIFFERENT but stable no-stream state the settle cannot catch. Registered AFTER
 * routeFromHAR so it matches first; other requests `fallback()` to the HAR.
 */
export async function passLiveStreams(page: Page, url: string): Promise<void> {
  await page.route(url, async (route) => {
    if ((route.request().headers()['accept'] ?? '').includes('text/event-stream')) await route.continue();
    else await route.fallback();
  });
}

/**
 * Replay the baseline's recorded data (or record ours) for the data URLs only, then freeze the clock.
 * Marks inputs live when replay was requested but no HAR exists; stop finalizes recording.
 * `selfChecked`: a live capture here gets a repeat capture (a style capture; detection does not).
 */
async function pinInputs(
  page: Page,
  harName: string,
  s: Settings,
  captureKey: string,
  selfChecked = false,
): Promise<{ intercepting: boolean; stop: () => Promise<void> }> {
  let stop = async (): Promise<void> => {};
  let intercepting = true;

  if (!s.replayFrom) {
    stop = await recordLoadHar(page, s.replayUrl, path.join(s.outDir, harName));
  } else if (fs.existsSync(path.join(s.replayFrom, harName))) {
    // notFound:'abort' — an unrecorded request fails deterministically rather than hitting the live backend.
    await page.routeFromHAR(path.join(s.replayFrom, harName), { url: s.replayUrl, update: false, notFound: 'abort' });
  } else {
    // A new width must really run live, not inherit an earlier width's replay router.
    await page.unroute(s.replayUrl);
    warn(
      `styleproof: no replay HAR at ${path.join(s.replayFrom, harName)} — capturing live` +
        (selfChecked ? '; a repeat capture checks it is repeatable' : ' (NON-deterministic)'),
    );
    intercepting = false;
  }

  try {
    if (intercepting) await passLiveStreams(page, s.replayUrl);

    if (s.freezeClock) await page.clock.setFixedTime(new Date(s.clockTime));

    return { intercepting, stop };
  } catch (error) {
    await teardownCapture(captureKey, true, [['HAR finalization', stop]]);
    throw error;
  }
}

function viewportHeight(surface: ExpandedSurface, width: number): number {
  return typeof surface.height === 'function' ? surface.height(width) : (surface.height ?? 800);
}

/** A detection recording only matches a head using the same viewport as the base. */
function autoHarName(key: string, viewport: { width: number; height: number } | null): string {
  return viewport ? `${key}@auto-${viewport.width}x${viewport.height}.har` : `${key}@auto.har`;
}

/**
 * Load an auto-width surface at one fixed viewport and read its `@media` bands. Record the base's
 * detection load, then replay that same load on the head. With no matching recording, warn and
 * detect live at that viewport, never at a narrower capture width that could hide a new band.
 * Failed data requests reject detection: a fallback state may omit bands even when go() resolves.
 */
export const detectSurfaceWidths = withSurfaceRecipeScope(async function (
  page: Page,
  surface: ExpandedSurface,
  s: Settings,
  viewport: { width: number; height: number } | null = page.viewportSize(),
  baseURL?: string,
): Promise<number[]> {
  if (viewport === null && page.viewportSize() !== null) {
    throw new Error(
      'styleproof: cannot restore the original null viewport for auto-width detection after a capture resized ' +
        'the page. Configure a project viewport or explicit surface widths.',
    );
  }
  // Base and head load with the same viewport, reduced motion, pinned data and frozen clock.
  await applyMediaState(page, surface.metadata?.mediaState);
  if (viewport) await page.setViewportSize(viewport);
  // Drop routes an earlier surface left on a shared crawl page before pinning this detection load.
  await page.unroute(s.replayUrl);
  const residue = trackDataResidue(page, s.replayUrl, surface.metadata?.surfaceKey ?? surface.key, baseURL);
  let stop = async (): Promise<void> => {};

  let detectionFailed = false;
  try {
    ({ stop } = await pinInputs(page, autoHarName(surface.key, viewport), s, surface.key));
    await surface.go(page);
    const widths = await detectViewportWidths(page);
    const failures = residue.residue();
    if (failures.length) {
      throw new Error(
        `styleproof: cannot detect breakpoints for '${surface.key}' — data requests failed during detection: ` +
          failures.map(({ endpoint, reason }) => `${endpoint} (${reason})`).join('; ') +
          '. Failed data may hide viewport bands; fix the data load or set explicit widths.',
      );
    }
    return widths;
  } catch (error) {
    detectionFailed = true;
    throw error;
  } finally {
    await teardownCapture(surface.key, detectionFailed, [
      ['route cleanup', () => closeSurfaceRecipeScope(page)],
      ['route cleanup', () => surface.cleanup?.(page)],
      ['data residue tracking cleanup', () => residue.dispose()],
      ['HAR finalization', stop],
      ['replay unroute', () => page.unroute(s.replayUrl)],
    ]);
  }
});

/** One heartbeat unit per declared surface×width; an auto-width surface is ONE unit. */
export function heartbeatUnitCount(surfaces: ReadonlyArray<{ widths?: number[] }>): number {
  return surfaces.reduce((sum, surface) => sum + (surface.widths?.length || 1), 0);
}

function attachDataResidue(map: StyleMap, residue: DataResidueEntry[]): void {
  if (!residue.length) return;
  map.dataResidue = residue;
  for (const r of residue) {
    warn(
      `styleproof: surface '${r.surface}' — data request ${r.endpoint} FAILED during capture (${r.reason}). ` +
        `The captured state renders this endpoint's fallback branch; states driven by its real responses are ` +
        `uncaptured and unproven. Fixture it (page.route / liveStates) or acknowledge it in styleproof.data-residue.json.`,
    );
  }
}

/**
 * Drive one surface at one width to a settled state and save its style map (+ screenshots).
 * `baseURL` is the page context's (the `baseURL` fixture, else `contextOptions.baseURL`), so
 * the residue watcher resolves `replayUrl` exactly as the page's routes do.
 * The per-surface ceiling enforced HERE names the surface and phase when one hangs; each
 * completed capture logs one heartbeat line. The caller owns the Playwright test timeout.
 */
export const captureSurface = withSurfaceRecipeScope(async function (
  page: Page,
  declared: ExpandedSurface,
  width: number,
  s: Settings,
  ordinal: HeartbeatOrdinal,
  baseURL?: string,
  options: { pageIsShared?: boolean } = {},
): Promise<void> {
  // Declared BEFORE go(): JS animation libraries read prefers-reduced-motion at mount.
  await applyMediaState(page, declared.metadata?.mediaState);
  const height = viewportHeight(declared, width);
  await page.setViewportSize({ width, height });
  // Both trackers are armed BEFORE go() so the surface's own load requests are seen. Residue
  // is keyed on the BASE surface key so liveStates splits and widths dedupe to one entry.
  const requests = trackInflightRequests(page);
  const residue = trackDataResidue(page, s.replayUrl, declared.metadata?.surfaceKey ?? declared.key, baseURL);
  // Change Reach: Chromium keeps linked stylesheets' text only when this is armed before they load.
  const declaredMedia = declared.metadata?.mediaState;
  // Armed before navigation, the tracker session must carry the declared media type across process swaps.
  const servedRules = s.captureReach
    ? await trackServedRules(page, {
        prepareSession: declaredMedia ? (session) => applyMediaState(page, declaredMedia, session) : undefined,
      })
    : undefined;
  const captureKey = `${declared.key}@${width}`;
  const startedAtMs = realNow(); // realNow: the spec-process clock may be frozen
  let phase: CapturePhase = 'navigate';
  let selfCheckMs: number | undefined;
  let stop = async (): Promise<void> => {};

  let captureFailed = false;
  try {
    const inputs = await pinInputs(page, `${captureKey}.har`, s, captureKey, true);

    stop = inputs.stop;

    // A missing replay HAR (a page or story the base never had) stamps this capture and its popups
    // as live. With no recording to replay, each proves itself the way a recording capture does: it
    // is captured twice, the run fails naming it when the two differ, and only a map whose own repeat
    // capture matched is stamped `selfChecked`.
    const surface = inputs.intercepting
      ? declared
      : { ...declared, metadata: { ...declared.metadata, inputs: 'live' as const } };
    const checks = inputs.intercepting ? s : { ...s, selfCheck: true };

    await runWithSurfaceTimeout(
      captureKey,
      s.surfaceTimeoutMs,
      () => phase,
      async (surfaceRun) => {
        const scriptReach = s.captureScriptReach
          ? await trackScriptReach(page, {
              projectRoot: s.projectRoot,
              projectRootPrefix: s.projectRootPrefix,
              mediaState: surface.metadata?.mediaState,
            })
          : undefined;
        let map: StyleMap;
        try {
          await surface.go(page);
          map = await captureStyleMap(page, {
            scriptReach,
            ...captureOptionsFor(surface, s, requests.pending, servedRules),
            captureComponent: s.captureComponent,
            inventory: s.inventory,
            requiredVisibleState: surface.requiredVisibleState,
            metadata: surface.metadata,
            // The self-check re-run gets no callback, so a breach there is named 'self-check'.
            onPhase: (captureStylePhase) => {
              phase = captureStylePhase;
            },
          });
        } finally {
          await scriptReach?.dispose();
        }

        // Advisory only: a page that cannot be read again after capture must not fail the surface.
        await warnUndeclaredMediaStates(page, {
          ...captureOptionsFor(surface, s, requests.pending, servedRules),
          metadata: surface.metadata,
        }).catch(() => undefined);

        if (checks.selfCheck) {
          phase = 'self-check';
          const selfCheckStartedAtMs = realNow();
          await assertDeterministic(page, surface, map, s, requests.pending, servedRules, captureKey);
          if (!inputs.intercepting) map.metadata = { ...map.metadata, selfChecked: true };
          selfCheckMs = realNow() - selfCheckStartedAtMs;
          phase = 'capture';
        }
        // After the self-check so both runs' failures are folded (deduped in the watcher).
        attachDataResidue(map, residue.residue());
        if (s.liveText) map.metadata = { ...map.metadata, liveText: s.liveText };

        // Timeout fence: abandoned work must not write artifacts after rejection.
        if (!surfaceRun.isActive()) return;
        const stem = captureArtifactStem(s.outDir, surface.key, width);
        saveStyleMap(`${stem}.json.gz`, map);
        if (s.screenshots) await captureSurfaceScreenshots(page, stem, { ignore: surface.ignore ?? [] });
      },
      {
        navigateTimeoutMs: s.navigateTimeoutMs,
        pageIsShared: options.pageIsShared,
        ...(surface.timeoutHint ? { timeoutHint: surface.timeoutHint } : {}),
      },
    );
    // One stable, greppable line per completed capture (failures already name themselves).
    process.stderr.write(
      `${formatSurfaceHeartbeat({ ...ordinal, captureKey, captureMs: realNow() - startedAtMs, selfCheckMs })}\n`,
    );
    // Popup discovery runs OUTSIDE the per-surface window; each interaction is bounded by `popups.timeoutMs`.
    await capturePopupSurfaces(page, surface, { width, height }, checks);
  } catch (error) {
    captureFailed = true;
    throw error;
  } finally {
    await teardownCapture(captureKey, captureFailed, [
      ['route cleanup', () => declared.cleanup?.(page)],
      ['request tracking cleanup', () => requests.dispose()],
      ['route cleanup', () => closeSurfaceRecipeScope(page)],
      ['data residue tracking cleanup', () => residue.dispose()],
      ['served rules cleanup', () => servedRules?.dispose()],
      // Detaching a CDP session can clear Chromium's print emulation.
      [
        'media restoration',
        () =>
          restoreDeclaredMediaState(page, declared.metadata).catch(() => {
            warn(`styleproof: media restoration failed for ${captureKey}`);
          }),
      ],
      ['HAR finalization', stop],
      ['replay unroute', () => page.unroute(s.replayUrl)],
    ]);
  }
});

/**
 * Emit a test that records the coverage ledger so the GATE can state its completeness
 * basis. `expected: null` records that the spec declared no registry; `discovery` marks a crawl.
 */
export function writeCoverageLedgerTest(
  settings: Settings,
  expected: string[] | null,
  exclude: Record<string, string>,
  captureSurfaces: ReadonlyArray<{ key: string; metadata?: CaptureMetadata }>,
  discovery?: 'crawl',
): void {
  test('styleproof coverage ledger', () => {
    fs.mkdirSync(settings.outDir, { recursive: true });
    const determinism: DeterminismBasis = settings.selfCheck
      ? 'self-checked'
      : settings.replayFrom
        ? 'replayed'
        : 'unproven';
    // Pre-translated into the keys captured to disk (the gate reads map filenames only).
    // `dataResidue` travels verbatim; an absent field (older bundles) still reads as warn.
    const ledger: CoverageLedger = {
      version: 1,
      expected: expected == null ? null : translateExpected(expected, captureSurfaces),
      exclude,
      determinism,
      dataResidue: settings.dataResidue,
      ...(discovery ? { discovery } : {}),
    };
    fs.writeFileSync(path.join(settings.outDir, COVERAGE_LEDGER), JSON.stringify(ledger, null, 2));
  });
}

/**
 * Record the real browser build, then stamp the manifest in the SAME test (the manifest
 * reads the sidecar back, and parallel tests have no ordering). Stamped at the runner
 * level so a raw `npx playwright test` run also produces a manifest-bearing dir.
 */
export function writeBrowserBuildTest(settings: Settings): void {
  test('styleproof browser build', ({ page }) => {
    writeBrowserBuildSidecar(settings.outDir, page.context().browser()?.version());
    writeCaptureManifest({ dir: settings.outDir, screenshots: settings.screenshots });
  });
}

/**
 * When `styleproof-map` asks (via {@link CAPTURE_OUTCOMES_ENV}), record every capture test's
 * outcome so the CLI can tell a run whose ONLY failures are ledgered tolerated surfaces from one
 * with any other failure (ledger, manifest, crashed worker) — only the former may publish.
 */
export function recordCaptureTestOutcomes(): void {
  const dir = process.env[CAPTURE_OUTCOMES_ENV];
  if (!dir) return;
  // eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first; none are needed.
  test.beforeEach(({}, info) => recordCaptureTestOutcome(dir, info.testId, { title: info.title, status: 'running' }));
  // eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first; none are needed.
  test.afterEach(({}, info) =>
    recordCaptureTestOutcome(dir, info.testId, {
      title: info.title,
      status: info.status === info.expectedStatus ? 'passed' : 'failed',
    }),
  );
}
