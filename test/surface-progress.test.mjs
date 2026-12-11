import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { withSurfaceFailureTolerance } from '../dist/runner/self-check.js';
import { readFatalCaptureFailure, readSurfaceCaptureFailures } from '../dist/map-store.js';
import {
  SURFACE_TIMEOUT_DRAIN_MS,
  UndrainedSurfaceTimeoutError,
  DEFAULT_NAVIGATE_TIMEOUT_MS,
  DEFAULT_SURFACE_TIMEOUT_MS,
  captureTestBudgetMs,
  formatSurfaceHeartbeat,
  resolveNavigateTimeoutMs,
  resolveSurfaceTimeoutMs,
  runWithSurfaceTimeout,
  surfaceTimeoutErrorMessage,
} from '../dist/surface-progress.js';
import { isSelfCheckCaptureFailure } from '../dist/runner.js';

// The heartbeat line is the CI liveness signal (issue #365): one stable,
// greppable line per completed surface with index/total, the capture key, and
// the durations, so a slow run is distinguishable from a hung one.
test('formatSurfaceHeartbeat: includes index/total, capture key, and durations', () => {
  assert.equal(
    formatSurfaceHeartbeat({
      index: 17,
      total: 41,
      captureKey: 'factory@1280',
      captureMs: 42_100,
      selfCheckMs: 12_300,
    }),
    'styleproof: surface 17/41 (factory@1280) captured in 42.1s (self-check 12.3s)',
  );
});

test('formatSurfaceHeartbeat: omits the self-check clause when the self-check did not run', () => {
  assert.equal(
    formatSurfaceHeartbeat({ index: 3, total: 8, captureKey: 'pricing@768', captureMs: 900 }),
    'styleproof: surface 3/8 (pricing@768) captured in 0.9s',
  );
});

test('resolveSurfaceTimeoutMs: defaults to 5 minutes', () => {
  assert.equal(resolveSurfaceTimeoutMs(undefined, undefined), 300_000);
  assert.equal(DEFAULT_SURFACE_TIMEOUT_MS, 300_000);
});

test('resolveSurfaceTimeoutMs: STYLEPROOF_SURFACE_TIMEOUT_MS overrides the default', () => {
  assert.equal(resolveSurfaceTimeoutMs(undefined, '600000'), 600_000);
});

test('resolveSurfaceTimeoutMs: the explicit spec option beats the environment variable', () => {
  assert.equal(resolveSurfaceTimeoutMs(120_000, '600000'), 120_000);
});

test('resolveSurfaceTimeoutMs: a malformed env value fails LOUDLY, never silently falls back', () => {
  assert.throws(() => resolveSurfaceTimeoutMs(undefined, 'five minutes'), /STYLEPROOF_SURFACE_TIMEOUT_MS/);
  assert.throws(() => resolveSurfaceTimeoutMs(undefined, '-1'), /STYLEPROOF_SURFACE_TIMEOUT_MS/);
});

test('resolveSurfaceTimeoutMs: a malformed spec option fails LOUDLY too', () => {
  assert.throws(() => resolveSurfaceTimeoutMs(0), /surfaceTimeoutMs/);
  assert.throws(() => resolveSurfaceTimeoutMs(Number.NaN), /surfaceTimeoutMs/);
});

// The Playwright test budget must always exceed the per-surface ceiling, so the
// NAMED per-surface timeout fires before Playwright's anonymous test timeout.
test('captureTestBudgetMs: exceeds the per-surface ceiling and scales with units', () => {
  assert.ok(captureTestBudgetMs(300_000) > 300_000);
  assert.equal(captureTestBudgetMs(300_000, 3), 3 * 360_000);
  // Never below the historic 180s floor for tiny ceilings.
  assert.equal(captureTestBudgetMs(1_000), 180_000);
});

test('runWithSurfaceTimeout: work under the ceiling resolves with its value', async () => {
  const result = await runWithSurfaceTimeout(
    'factory@1280',
    5_000,
    () => 'navigate',
    async () => 'captured',
  );
  assert.equal(result, 'captured');
});

test('runWithSurfaceTimeout: a breach rejects naming the surface AND the phase in flight', async () => {
  const never = () => new Promise(() => {});
  await assert.rejects(
    runWithSurfaceTimeout('factory@1280', 25, () => 'settle', never),
    (error) => {
      assert.match(error.message, /surface 'factory@1280' timed out/);
      assert.match(error.message, /'settle' phase in flight/);
      assert.match(error.message, /surfaceTimeoutMs/);
      assert.match(error.message, /STYLEPROOF_SURFACE_TIMEOUT_MS/);
      return true;
    },
  );
});

test('runWithSurfaceTimeout: the phase is read at breach time, not at start', async () => {
  let phase = 'navigate';
  const work = async () => {
    phase = 'self-check';
    await new Promise(() => {});
  };
  await assert.rejects(
    runWithSurfaceTimeout('home@768', 25, () => phase, work),
    /'self-check' phase in flight/,
  );
});

test('runWithSurfaceTimeout: a work failure under the ceiling propagates unchanged', async () => {
  await assert.rejects(
    runWithSurfaceTimeout(
      'home@768',
      5_000,
      () => 'capture',
      async () => {
        throw new Error('navigation refused');
      },
    ),
    /navigation refused/,
  );
});

// Timed-out work can still resolve later. The run token must flip inactive at the
// deadline so callers can refuse artifact writes after rejection (#420).
test('runWithSurfaceTimeout: abandoned work is marked inactive and cannot claim a live write fence', async () => {
  /** @type {{ isActive: () => boolean } | undefined} */
  let run;
  let wroteAfterTimeout = false;
  let observedActiveAfterTimeout = true;

  await assert.rejects(
    runWithSurfaceTimeout(
      'factory@1280',
      25,
      () => 'capture',
      async (surfaceRun) => {
        run = surfaceRun;
        await new Promise((resolve) => setTimeout(resolve, 80));
        observedActiveAfterTimeout = surfaceRun.isActive();
        if (surfaceRun.isActive()) wroteAfterTimeout = true;
        return 'late-write';
      },
    ),
    /surface 'factory@1280' timed out/,
  );

  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(run?.isActive(), false);
  assert.equal(observedActiveAfterTimeout, false);
  assert.equal(wroteAfterTimeout, false);
});

// A timeout during the self-check PHASE is slowness or a hang, not proof of
// nondeterminism — it must stay tolerable on a baseline run instead of being
// escalated to a fatal self-check capture failure (#276 semantics).
test('surfaceTimeoutErrorMessage: never classified as a self-check capture failure', () => {
  for (const phase of ['navigate', 'settle', 'capture', 'self-check']) {
    assert.equal(isSelfCheckCaptureFailure(surfaceTimeoutErrorMessage('factory@1280', phase, 300_000)), false);
  }
});

// --- #728 phase-aware navigate budget ---

test('resolveNavigateTimeoutMs: defaults to 60s under a 300s ceiling', () => {
  assert.equal(resolveNavigateTimeoutMs(undefined, 300_000, undefined), 60_000);
  assert.equal(DEFAULT_NAVIGATE_TIMEOUT_MS, 60_000);
});

test('resolveNavigateTimeoutMs: never exceeds the overall surface ceiling', () => {
  assert.equal(resolveNavigateTimeoutMs(undefined, 30_000, undefined), 30_000);
  assert.equal(resolveNavigateTimeoutMs(90_000, 45_000, undefined), 45_000);
  assert.equal(resolveNavigateTimeoutMs(undefined, 45_000, '90000'), 45_000);
});

test('resolveNavigateTimeoutMs: STYLEPROOF_NAVIGATE_TIMEOUT_MS overrides the default', () => {
  assert.equal(resolveNavigateTimeoutMs(undefined, 300_000, '90000'), 90_000);
});

test('resolveNavigateTimeoutMs: the explicit spec option beats the environment variable', () => {
  assert.equal(resolveNavigateTimeoutMs(15_000, 300_000, '90000'), 15_000);
});

test('resolveNavigateTimeoutMs: a malformed env value fails LOUDLY, never silently falls back', () => {
  assert.throws(() => resolveNavigateTimeoutMs(undefined, 300_000, 'one minute'), /STYLEPROOF_NAVIGATE_TIMEOUT_MS/);
  assert.throws(() => resolveNavigateTimeoutMs(undefined, 300_000, '-1'), /STYLEPROOF_NAVIGATE_TIMEOUT_MS/);
});

test('resolveNavigateTimeoutMs: a malformed spec option fails LOUDLY too', () => {
  assert.throws(() => resolveNavigateTimeoutMs(0, 300_000), /navigateTimeoutMs/);
  assert.throws(() => resolveNavigateTimeoutMs(Number.NaN, 300_000), /navigateTimeoutMs/);
});

test('runWithSurfaceTimeout: stuck navigate fails under the navigate budget, not the full ceiling', async () => {
  const started = Date.now();
  await assert.rejects(
    runWithSurfaceTimeout(
      'factory@1280',
      300_000,
      () => 'navigate',
      () => new Promise(() => {}),
      {
        navigateTimeoutMs: 40,
      },
    ),
    (error) => {
      assert.match(error.message, /surface 'factory@1280' timed out/);
      assert.match(error.message, /'navigate' phase in flight/);
      assert.match(error.message, /0\.0s/); // 40ms → 0.0s
      assert.match(error.message, /navigateTimeoutMs/);
      assert.match(error.message, /STYLEPROOF_NAVIGATE_TIMEOUT_MS/);
      // Overall-ceiling wording must remain available for settle breaches; navigate breach names navigate knobs.
      assert.doesNotMatch(error.message, /raise `surfaceTimeoutMs`/);
      return true;
    },
  );
  const elapsed = Date.now() - started;
  assert.ok(
    elapsed < SURFACE_TIMEOUT_DRAIN_MS + 2_000,
    `navigate breach must not wait the 300s ceiling (elapsed ${elapsed}ms)`,
  );
});

test('runWithSurfaceTimeout: after leaving navigate, settle can still use the long overall ceiling', async () => {
  let phase = /** @type {'navigate' | 'settle'} */ ('navigate');
  const result = await runWithSurfaceTimeout(
    'factory@1280',
    120,
    () => phase,
    async () => {
      phase = 'settle';
      // Longer than the navigate budget (40) but under the overall ceiling (120).
      await new Promise((resolve) => setTimeout(resolve, 70));
      return 'settled';
    },
    { navigateTimeoutMs: 40 },
  );
  assert.equal(result, 'settled');
});

test('runWithSurfaceTimeout: overall ceiling still names surfaceTimeoutMs when settle hangs', async () => {
  let phase = /** @type {'navigate' | 'settle'} */ ('navigate');
  await assert.rejects(
    runWithSurfaceTimeout(
      'home@768',
      50,
      () => phase,
      async () => {
        phase = 'settle';
        await new Promise(() => {});
      },
      { navigateTimeoutMs: 20 },
    ),
    (error) => {
      assert.match(error.message, /'settle' phase in flight/);
      assert.match(error.message, /surfaceTimeoutMs/);
      assert.match(error.message, /STYLEPROOF_SURFACE_TIMEOUT_MS/);
      assert.doesNotMatch(error.message, /navigateTimeoutMs/);
      return true;
    },
  );
});

test('surfaceTimeoutErrorMessage: navigate budget mentions navigate knobs without surfaceTimeoutMs raise wording', () => {
  const msg = surfaceTimeoutErrorMessage('factory@1280', 'navigate', 60_000, 'navigate');
  assert.match(msg, /navigateTimeoutMs/);
  assert.match(msg, /STYLEPROOF_NAVIGATE_TIMEOUT_MS/);
  assert.match(msg, /surfaceTimeoutMs/); // overall ceiling still named for context
  assert.doesNotMatch(msg, /raise `surfaceTimeoutMs`/);
  assert.equal(isSelfCheckCaptureFailure(msg), false);
});

test('timeout waits for work to settle and preserves the timeout after a late work failure', async () => {
  let settled = false;
  const expected = surfaceTimeoutErrorMessage('slow@1280', 'capture', 10);
  await assert.rejects(
    runWithSurfaceTimeout(
      'slow@1280',
      10,
      () => 'capture',
      async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
        settled = true;
        throw new Error('late work failure');
      },
    ),
    (error) => {
      assert.equal(settled, true);
      assert.equal(error.message, expected);
      assert.equal(error instanceof UndrainedSurfaceTimeoutError, false);

      return true;
    },
  );
});

test('undrained timeout is fatal even with tolerance and crawl aggregation', async (t) => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'surface-drain-'));
  t.after(() => fs.rmSync(outDir, { recursive: true, force: true }));
  let aggregated = false;
  let nextSurfaceStarted = false;
  const started = Date.now();
  await assert.rejects(
    async () => {
      await withSurfaceFailureTolerance(
        { outDir, tolerateSurfaceFailures: true },
        'stuck@1280',
        () =>
          runWithSurfaceTimeout(
            'stuck@1280',
            10,
            () => 'capture',
            () => new Promise(() => {}),
            { pageIsShared: true },
          ),
        () => {
          aggregated = true;
        },
      );
      nextSurfaceStarted = true;
    },
    (error) => {
      assert.ok(error instanceof UndrainedSurfaceTimeoutError);
      assert.match(error.message, /Abandoned surface work did not settle within the 3.0s drain window/);
      assert.match(error.message, /shared page could not be reused.*tolerance was not applied/);
      assert.equal(isSelfCheckCaptureFailure(error.message), false);

      return true;
    },
  );
  assert.ok(Date.now() - started >= SURFACE_TIMEOUT_DRAIN_MS);
  assert.equal(aggregated, false);
  assert.equal(nextSurfaceStarted, false);
  assert.ok(readFatalCaptureFailure(outDir));
});

test('own-page undrained timeout stays ledgered and tolerated so survivors can continue', async (t) => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'surface-own-page-'));
  t.after(() => fs.rmSync(outDir, { recursive: true, force: true }));
  const settings = { outDir, tolerateSurfaceFailures: true };
  await withSurfaceFailureTolerance(settings, 'stuck@1280', () =>
    runWithSurfaceTimeout(
      'stuck@1280',
      10,
      () => 'navigate',
      () => new Promise(() => {}),
    ),
  );
  let survivorCaptured = false;
  await withSurfaceFailureTolerance(settings, 'survivor@1280', async () => {
    survivorCaptured = true;
  });
  assert.equal(survivorCaptured, true);
  assert.equal(readFatalCaptureFailure(outDir), undefined);
  assert.deepEqual(readSurfaceCaptureFailures(outDir), [
    { key: 'stuck@1280', reason: surfaceTimeoutErrorMessage('stuck@1280', 'navigate', 10), kind: 'capture' },
  ]);
});

test('a surface timeout hint is added to the navigate-phase message only; without one the message is unchanged', async () => {
  const plain = surfaceTimeoutErrorMessage('story--a@1280', 'navigate', 3_000, 'navigate');
  assert.equal(
    surfaceTimeoutErrorMessage('story--a@1280', 'navigate', 3_000, 'navigate', undefined),
    plain,
    'no hint, no change',
  );
  const hinted = surfaceTimeoutErrorMessage('story--a@1280', 'navigate', 3_000, 'navigate', 'Why it may hang.');
  assert.equal(hinted, plain.replace('job budget. ', 'job budget. Why it may hang. '));
  assert.equal(
    surfaceTimeoutErrorMessage('story--a@1280', 'settle', 3_000, 'surface', 'Why it may hang.'),
    surfaceTimeoutErrorMessage('story--a@1280', 'settle', 3_000, 'surface'),
    'the hint is about reaching the surface, so it stays out of later phases',
  );
  const never = () => new Promise(() => {});
  await assert.rejects(
    runWithSurfaceTimeout('story--a@1280', 60_000, () => 'navigate', never, {
      navigateTimeoutMs: 25,
      timeoutHint: 'Why it may hang.',
    }),
    (error) => error.message.includes('job budget. Why it may hang. If this surface'),
  );
});
