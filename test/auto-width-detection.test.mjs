import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { execFileSync } from 'node:child_process';
import { AsyncResource } from 'node:async_hooks';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { captureSurface, detectSurfaceWidths } from '../dist/runner/surface-capture.js';

import { assertDeterministic } from '../dist/runner/self-check.js';
import { capturePopupSurfaces } from '../dist/runner/popups.js';
import { expandSurfaceVariants } from '../dist/runner/variants.js';
import { applyStateRecipe, stateRecipeGo } from '../dist/state-recipes.js';
import { UndrainedSurfaceTimeoutError } from '../dist/surface-progress.js';

const VIEWPORT = { width: 1280, height: 720 };
const REPLAY_URL = '**/api/**';

function fixture(t, { recordings = [], replay = true, viewport = { width: 720, height: 800 } } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-auto-width-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const outDir = path.join(root, 'head');
  const replayFrom = path.join(root, 'base');
  fs.mkdirSync(outDir);
  fs.mkdirSync(replayFrom);
  for (const name of recordings) fs.writeFileSync(path.join(replayFrom, name), '{}');
  const calls = [];
  const warnings = t.mock.method(console, 'warn', () => {});
  const page = Object.assign(new EventEmitter(), {
    viewportSize: () => viewport,
    async emulateMedia(options) {
      calls.push(['emulateMedia', options]);
    },
    async setViewportSize(size) {
      viewport = size;
      calls.push(['setViewportSize', size]);
    },
    async routeFromHAR(file, options) {
      calls.push(['routeFromHAR', file, options]);
    },
    async route(url) {
      calls.push(['route', url]);
    },
    async unroute(url) {
      calls.push(['unroute', url]);
    },
    clock: {
      async setFixedTime(time) {
        calls.push(['setFixedTime', time]);
      },
    },
    async evaluate() {
      calls.push(['evaluate']);
      // The review's head-only band mounts only above the base's widest (720px) capture.
      return {
        mediaTexts: ['(min-width: 720px)', ...(viewport?.width >= 1000 ? ['(min-width: 1100px)'] : [])],
        unreadable: [],
      };
    },
  });
  const surface = {
    key: 'widget',
    async go() {
      calls.push(['go']);
    },
  };
  const settings = {
    outDir,
    replayFrom: replay ? replayFrom : undefined,
    replayUrl: REPLAY_URL,
    freezeClock: true,
    clockTime: 0,
    surfaceTimeoutMs: 1000,
  };
  return { page, surface, settings, calls, warnings };
}

test('replay detects a head-only band at the fixed viewport using its own recording', async (t) => {
  const { page, surface, settings, calls } = fixture(t, {
    recordings: ['widget@auto-1280x720.har', 'widget@720.har', 'widget@360.har'],
  });
  assert.deepEqual(await detectSurfaceWidths(page, surface, settings, VIEWPORT), [360, 720, 1100]);
  assert.deepEqual(calls, [
    ['emulateMedia', { reducedMotion: 'reduce' }],
    ['setViewportSize', VIEWPORT],
    ['unroute', REPLAY_URL],
    [
      'routeFromHAR',
      path.join(settings.replayFrom, 'widget@auto-1280x720.har'),
      { url: REPLAY_URL, update: false, notFound: 'abort' },
    ],
    ['route', REPLAY_URL],
    ['setFixedTime', new Date(0)],
    ['go'],
    ['evaluate'],
    ['unroute', REPLAY_URL],
  ]);
});

test('missing or mismatched detection recordings warn and detect live without narrowing', async (t) => {
  for (const recordings of [
    ['widget@720.har', 'widget@360.har'],
    ['widget@auto-1280x800.har', 'widget@auto-720x720.har'],
  ]) {
    const { page, surface, settings, calls, warnings } = fixture(t, { recordings });
    assert.deepEqual(await detectSurfaceWidths(page, surface, settings, VIEWPORT), [360, 720, 1100]);
    assert.deepEqual(
      calls.filter(([name]) => name === 'setViewportSize'),
      [['setViewportSize', VIEWPORT]],
    );
    assert.equal(
      calls.some(([name]) => name === 'routeFromHAR'),
      false,
    );
    assert.ok(calls.findIndex(([name]) => name === 'unroute') < calls.findIndex(([name]) => name === 'go'));
    assert.deepEqual(calls.at(-1), ['unroute', REPLAY_URL]);
    assert.match(warnings.mock.calls.at(-1).arguments[0], /no replay HAR.*widget@auto-1280x720.har.*NON-deterministic/);
  }
});

test('record mode pins the detection load at the fixed viewport', async (t) => {
  const { page, surface, settings, calls } = fixture(t, { replay: false });
  assert.deepEqual(await detectSurfaceWidths(page, surface, settings, VIEWPORT), [360, 720, 1100]);
  assert.equal(fs.existsSync(path.join(settings.outDir, 'widget@auto-1280x720.har')), true);
  assert.equal(
    calls.some(([name]) => name === 'routeFromHAR'),
    false,
  );
  assert.ok(calls.findIndex(([name]) => name === 'setFixedTime') < calls.findIndex(([name]) => name === 'go'));
  assert.deepEqual(calls.at(-1), ['unroute', REPLAY_URL]);
});

test('the default detection viewport is the fresh page viewport', async (t) => {
  const { page, surface, settings, calls } = fixture(t, { replay: false, viewport: VIEWPORT });
  await detectSurfaceWidths(page, surface, settings);
  assert.deepEqual(
    calls.find(([name]) => name === 'setViewportSize'),
    ['setViewportSize', VIEWPORT],
  );
  assert.equal(fs.existsSync(path.join(settings.outDir, 'widget@auto-1280x720.har')), true);
});

test('null viewport uses the auto HAR without resizing', async (t) => {
  const { page, surface, settings, calls } = fixture(t, { recordings: ['widget@auto.har'], viewport: null });
  await detectSurfaceWidths(page, surface, settings, null);
  assert.equal(
    calls.some(([name]) => name === 'setViewportSize'),
    false,
  );
  assert.equal(calls.find(([name]) => name === 'routeFromHAR')[1], path.join(settings.replayFrom, 'widget@auto.har'));
  assert.deepEqual(calls.at(-1), ['unroute', REPLAY_URL]);
});

test('a null detection viewport fails explicitly after an earlier capture resized the page', async (t) => {
  const { page, surface, settings, calls } = fixture(t, { recordings: ['widget@auto.har'], viewport: null });
  await page.setViewportSize({ width: 720, height: 800 });
  await assert.rejects(
    detectSurfaceWidths(page, surface, settings, null),
    /cannot restore the original null viewport.*Configure a project viewport or explicit surface widths/,
  );
  assert.equal(
    calls.some(([name]) => name === 'go' || name === 'routeFromHAR'),
    false,
  );
});

test('input, navigation and detection errors propagate after clearing replay routes', async (t) => {
  for (const phase of ['routeFromHAR', 'go', 'evaluate']) {
    const { page, surface, settings, calls } = fixture(t, { recordings: ['widget@auto-1280x720.har'] });
    const failure = new Error(`${phase} failed`);
    (phase === 'go' ? surface : page)[phase] = async () => {
      throw failure;
    };
    await assert.rejects(detectSurfaceWidths(page, surface, settings, VIEWPORT), (error) => error === failure);
    assert.deepEqual(calls.at(-1), ['unroute', REPLAY_URL]);
    assert.equal(calls.filter(([name]) => name === 'unroute').length, 2);
    assert.deepEqual(page.eventNames(), []);
  }
});

const dataRequest = (url) => ({
  url: () => url,
  resourceType: () => 'fetch',
  isNavigationRequest: () => false,
  failure: () => ({ errorText: 'net::ERR_FAILED' }),
});

test('failed detection data cannot hide a head-only band even when navigation resolves', async (t) => {
  for (const replay of [false, true]) {
    for (const failure of ['abort', 'HTTP 503']) {
      const { page, surface, settings, calls } = fixture(t, {
        replay,
        recordings: ['widget@auto-1280x720.har'],
      });
      surface.go = async () => {
        const request = dataRequest('https://app.test/api/head-band?private=value');
        page.emit('request', request);
        if (failure === 'abort') page.emit('requestfailed', request);
        else page.emit('response', { request: () => request, status: () => 503 });
        // The app catches the fetch failure and never mounts its new 1100px band.
      };
      page.evaluate = async () => ({ mediaTexts: ['(min-width: 720px)'], unreadable: [] });
      await assert.rejects(detectSurfaceWidths(page, surface, settings, VIEWPORT), (error) => {
        assert.match(error.message, /cannot detect breakpoints for 'widget'.*\/api\/head-band/);
        assert.ok(error.message.includes(failure === 'abort' ? 'net::ERR_FAILED' : failure));
        assert.equal(error.message.includes('private=value'), false);
        return true;
      });
      assert.deepEqual(calls.at(-1), ['unroute', REPLAY_URL]);
      assert.deepEqual(page.eventNames(), []);
    }
  }
});

test('successful detection data keeps all bands and disposes the watcher', async (t) => {
  const { page, surface, settings } = fixture(t, { recordings: ['widget@auto-1280x720.har'] });
  surface.go = async () => {
    const request = dataRequest('https://app.test/api/head-band');
    page.emit('request', request);
    page.emit('response', { request: () => request, status: () => 200 });
  };
  assert.deepEqual(await detectSurfaceWidths(page, surface, settings, VIEWPORT), [360, 720, 1100]);
  assert.deepEqual(page.eventNames(), []);
});

test('detection uses the configured baseURL to match relative replay URLs', async (t) => {
  const { page, surface, settings } = fixture(t, { recordings: ['widget@auto-1280x720.har'] });
  settings.replayUrl = '/api/**';
  let origin = 'https://unrelated.test';
  surface.go = async () => {
    const request = dataRequest(`${origin}/api/head-band`);
    page.emit('request', request);
    page.emit('requestfailed', request);
  };
  assert.deepEqual(await detectSurfaceWidths(page, surface, settings, VIEWPORT, 'https://app.test'), [360, 720, 1100]);
  origin = 'https://app.test';
  await assert.rejects(
    detectSurfaceWidths(page, surface, settings, VIEWPORT, 'https://app.test'),
    /data requests failed during detection: \/api\/head-band \(net::ERR_FAILED\)\. Failed data/,
  );
  assert.deepEqual(page.eventNames(), []);
});

test('a navigation failure stays original when detection also observed a failed request', async (t) => {
  const { page, surface, settings, calls } = fixture(t, { recordings: ['widget@auto-1280x720.har'] });
  const failure = new Error('surface navigation failed');
  surface.go = async () => {
    const request = dataRequest('https://app.test/api/head-band');
    page.emit('request', request);
    page.emit('requestfailed', request);
    throw failure;
  };
  await assert.rejects(detectSurfaceWidths(page, surface, settings, VIEWPORT), (error) => error === failure);
  assert.deepEqual(calls.at(-1), ['unroute', REPLAY_URL]);
  assert.deepEqual(page.eventNames(), []);
});

test('a new width without a HAR clears the previous width replay before its live load', async (t) => {
  const { page, surface, settings, calls, warnings } = fixture(t, { recordings: ['widget@720.har'] });
  const stopAtLoad = new Error('stop after observing the navigation inputs');
  surface.go = async () => {
    calls.push(['go']);
    throw stopAtLoad;
  };
  // Exercise two captures on the shared auto-width page, with a missing HAR only for the second.
  for (const width of [720, 1100]) {
    await assert.rejects(
      captureSurface(page, surface, width, settings, { index: 1, total: 1 }),
      (error) => error === stopAtLoad,
    );
  }
  const firstLoad = calls.findIndex(([name]) => name === 'go');
  const secondLoad = calls.findLastIndex(([name]) => name === 'go');
  const cleanup = calls.findIndex(([name]) => name === 'unroute');
  assert.ok(cleanup > firstLoad && cleanup < secondLoad, 'the old HAR route must not intercept the new width');
  assert.match(
    warnings.mock.calls.at(-1).arguments[0],
    /widget@1100.har.*capturing live; a repeat capture checks it is repeatable/,
  );
});

test('failed detection finalizes its recording before the next load', async (t) => {
  const { page, surface, settings } = fixture(t, { replay: false });
  const failure = new Error('navigation failed');

  surface.go = async () => {
    throw failure;
  };

  await assert.rejects(detectSurfaceWidths(page, surface, settings, VIEWPORT), (error) => error === failure);
  assert.deepEqual(
    JSON.parse(fs.readFileSync(path.join(settings.outDir, 'widget@auto-1280x720.har'), 'utf8')).log.entries,
    [],
  );
});

const recipe = { action: 'route', stateKey: 'unavailable', urlPattern: '**/status', status: 503 };

function routeFixture(page) {
  const handlers = new Map();
  page.mouse = { move: async () => {} };
  page.route = async (url, handler) => {
    handlers.set(url, handler);
  };
  page.unroute = async (url, handler) => {
    if (!handler || handler === handlers.get(url)) handlers.delete(url);
  };
  return async () => {
    const handler = handlers.get(recipe.urlPattern);
    if (!handler) return 202;
    handlers.delete(recipe.urlPattern);
    let status;
    await handler({
      fallback: async () => {
        status = 202;
      },
      fulfill: async (response) => {
        status = response.status;
      },
    });
    return status;
  };
}

for (const phase of ['detection resize', 'capture resize', 'final replay unroute']) {
  test(`a recipe applied during ${phase} cannot mock the next surface`, async (t) => {
    const { page, surface, settings } = fixture(t, { replay: false });
    const requestStatus = routeFixture(page);
    const [expanded] = expandSurfaceVariants(surface);
    let installation;
    page.once('load', () => {
      installation = applyStateRecipe(page, recipe);
    });
    const load = async () => {
      page.emit('load');
      await installation;
    };
    if (phase === 'final replay unroute') {
      const unroute = page.unroute;
      let replayRemovals = 0;
      page.unroute = async (url, handler) => {
        await unroute(url, handler);
        if (url === REPLAY_URL && ++replayRemovals === 2) await load();
      };
    } else {
      page.setViewportSize = load;
    }

    if (phase === 'capture resize') {
      const navigationError = new Error('navigation interrupted');
      const [interrupted] = expandSurfaceVariants({
        ...surface,
        go: async () => {
          throw navigationError;
        },
      });
      await assert.rejects(captureSurface(page, interrupted, 720, settings, { index: 1, total: 1 }), navigationError);
    } else {
      await detectSurfaceWidths(page, expanded, settings, VIEWPORT);
    }

    const [next] = expandSurfaceVariants({
      ...surface,
      async go() {
        assert.equal(await requestStatus(), 202);
      },
    });
    await detectSurfaceWidths(page, next, settings, VIEWPORT);
  });
}

test('background navigation work does not keep completed pages alive', () => {
  const result = execFileSync(
    process.execPath,
    [
      '--expose-gc',
      '--input-type=module',
      '-e',
      `
    import { expandSurfaceVariants } from ${JSON.stringify(new URL('../dist/runner/variants.js', import.meta.url).href)};
    const intervals = [];
    const [surface] = expandSurfaceVariants({
      key: 'widget',
      async go() {
        intervals.push(setInterval(() => {}, 1000).unref());
      },
    });
    async function capture() {
      const page = {};
      await surface.go(page);
      await surface.cleanup(page);
      return new WeakRef(page);
    }
    const pages = [];
    for (let index = 0; index < 50; index++) pages.push(await capture());
    await new Promise(setImmediate);
    globalThis.gc();
    console.log(pages.filter((page) => page.deref()).length);
    intervals.forEach(clearInterval);
  `,
    ],
    { encoding: 'utf8' },
  );
  assert.equal(Number(result), 0, 'completed pages retained by background work');
});

test('breakpoint detection leaves a fresh response after either recipe declaration', async (t) => {
  const { page, surface, settings } = fixture(t, { replay: false });
  const requestStatus = routeFixture(page);
  const [, declared, explicit] = expandSurfaceVariants({
    ...surface,
    variants: [{ key: 'explicit', go: stateRecipeGo(recipe) }],
    stateRecipes: [recipe],
  });
  for (const expanded of [explicit, declared]) {
    await detectSurfaceWidths(page, expanded, settings, VIEWPORT);
    assert.equal(await requestStatus(), 202, expanded.key);
  }
});

test('fatal shared-page timeout survives a recipe teardown failure', async (t) => {
  const { page, surface, settings } = fixture(t, { replay: false });
  routeFixture(page);
  const [, expanded] = expandSurfaceVariants({
    ...surface,
    go: () => new Promise(() => {}),
    stateRecipes: [recipe],
  });
  const unroute = page.unroute;
  page.unroute = async (url, handler) => {
    if (handler) throw new Error('driver teardown failed');
    await unroute(url);
  };
  await assert.rejects(
    captureSurface(page, expanded, 720, { ...settings, surfaceTimeoutMs: 10 }, { index: 1, total: 1 }, undefined, {
      pageIsShared: true,
    }),
    (error) => {
      assert.match(error.message, /shared page could not be reused/);
      return error instanceof UndrainedSurfaceTimeoutError;
    },
  );
});

test('a route cleanup failure after a failed resize warns and keeps the resize error', async (t) => {
  const { page, surface, settings, warnings } = fixture(t, { replay: false });
  routeFixture(page);
  const [expanded] = expandSurfaceVariants(surface);
  const resizeError = new Error('resize failed');
  page.setViewportSize = async () => {
    await applyStateRecipe(page, recipe);
    throw resizeError;
  };
  const unroute = page.unroute;
  page.unroute = async (url, handler) => {
    if (handler) throw new Error('driver detail: socket closed');
    await unroute(url);
  };
  await assert.rejects(captureSurface(page, expanded, 720, settings, { index: 1, total: 1 }), resizeError);
  const messages = warnings.mock.calls.map((call) => String(call.arguments[0]));
  assert.ok(messages.includes('styleproof: route cleanup failed during surface setup'), messages.join('\n'));
  assert.ok(!messages.some((message) => message.includes('socket closed')), messages.join('\n'));
});

test('an Escape-triggered request gets the fresh response during popup reset', async (t) => {
  const { page, surface, settings } = fixture(t, { replay: false });
  const requestStatus = routeFixture(page);
  const [, expanded] = expandSurfaceVariants({ ...surface, stateRecipes: [recipe] });
  page.evaluate = async (_snapshot, args) =>
    args.relocatePath
      ? { keys: [], found: false }
      : { keys: [], candidates: [{ index: 0, path: 'button', label: 'Open' }] };
  const responses = [];
  page.keyboard = {
    press: async () => {
      responses.push(await requestStatus());
    },
  };
  await capturePopupSurfaces(page, expanded, VIEWPORT, { ...settings, popups: true });
  assert.deepEqual(responses, [202]);
});

test('a recipe installed during popup reset cannot mock the next surface', async (t) => {
  const { page, surface, settings } = fixture(t, { replay: false });
  const requestStatus = routeFixture(page);
  const [expanded] = expandSurfaceVariants(surface);
  page.evaluate = async (_snapshot, args) =>
    args.relocatePath
      ? { keys: [], found: false }
      : { keys: [], candidates: [{ index: 0, path: 'button', label: 'Open' }] };
  let installation;
  page.once('load', () => {
    installation = applyStateRecipe(page, recipe);
  });
  page.keyboard = {
    press: async () => {
      page.emit('load');
      await installation;
    },
  };
  await capturePopupSurfaces(page, expanded, VIEWPORT, { ...settings, popups: true });
  await expanded.cleanup(page);
  assert.equal(await requestStatus(), 202);
});

test('standalone mocks release their handlers after the caller removes them', () => {
  const result = execFileSync(
    process.execPath,
    [
      '--expose-gc',
      '--input-type=module',
      '-e',
      `
    import { applyStateRecipe } from ${JSON.stringify(new URL('../dist/state-recipes.js', import.meta.url).href)};
    const recipe = ${JSON.stringify(recipe)};
    const handlers = new Map();
    const page = {
      route: async (url, handler) => handlers.set(url, handler),
      unroute: async (url) => handlers.delete(url),
    };
    const removed = [];
    for (let index = 0; index < 50; index++) {
      await applyStateRecipe(page, recipe);
      removed.push(new WeakRef(handlers.get(recipe.urlPattern)));
      await page.unroute(recipe.urlPattern);
    }
    await new Promise(setImmediate);
    globalThis.gc();
    console.log(removed.filter((handler) => handler.deref()).length);
    await page.unroute(recipe.urlPattern);
  `,
    ],
    { encoding: 'utf8' },
  );
  assert.equal(Number(result), 0, 'removed mocks retaining their handlers');
});

test('declared recipe route registration reports only action and key', async (t) => {
  const { page, surface, settings } = fixture(t, { replay: false });
  const [, expanded] = expandSurfaceVariants({ ...surface, stateRecipes: [recipe] });
  page.route = async (url) => {
    if (url === recipe.urlPattern) throw new Error('driver registration failed');
  };
  await assert.rejects(detectSurfaceWidths(page, expanded, settings, VIEWPORT), {
    message: 'state recipe failed (route key=unavailable)',
  });
});

test('a route left installed after failed cleanup falls through on the next surface', async (t) => {
  const { page, surface, settings } = fixture(t);
  const requestStatus = routeFixture(page);
  const [plain, declared] = expandSurfaceVariants({
    ...surface,
    stateRecipes: [recipe],
    go: async () => {},
  });
  const unroute = page.unroute;
  page.unroute = async (url, handler) => {
    if (handler) throw new Error('driver removal failed');
    await unroute(url);
  };
  await assert.rejects(detectSurfaceWidths(page, declared, settings, VIEWPORT), /cleanup failed/);
  await detectSurfaceWidths(
    page,
    {
      ...plain,
      go: async () => {
        assert.equal(await requestStatus(), 202);
      },
    },
    settings,
    VIEWPORT,
  );
});

test('a declared recipe preserves a pending fixture owned by its caller', async (t) => {
  const { page, surface, settings } = fixture(t);
  const requestStatus = routeFixture(page);
  await applyStateRecipe(page, { ...recipe, status: 409 });
  const [, declared] = expandSurfaceVariants({
    ...surface,
    stateRecipes: [{ ...recipe, urlPattern: '**/other' }],
    go: async () => assert.equal(await requestStatus(), 409),
  });
  await detectSurfaceWidths(page, declared, settings, VIEWPORT);
});

test('detection preserves the navigation error when replay removal fails', async (t) => {
  const { page, surface, settings } = fixture(t, { recordings: ['widget@auto-1280x720.har'] });
  let navigationFailed = false;
  page.unroute = async () => {
    if (navigationFailed) throw new Error('driver replay removal failed');
  };
  surface.go = async () => {
    navigationFailed = true;
    throw new Error('navigation failed');
  };
  await assert.rejects(detectSurfaceWidths(page, surface, settings, VIEWPORT), { message: 'navigation failed' });
});

test('capture and detection teardown warnings name the operation without driver details', async (t) => {
  const { page, surface, settings, warnings } = fixture(t);
  surface.go = async () => {
    throw new Error('navigation failed');
  };
  surface.cleanup = async () => {
    throw new Error('driver cleanup detail');
  };
  await assert.rejects(detectSurfaceWidths(page, surface, settings, VIEWPORT), /navigation failed/);
  await assert.rejects(captureSurface(page, surface, 720, settings, { index: 1, total: 1 }), /navigation failed/);
  assert.deepEqual(
    warnings.mock.calls.map(({ arguments: [message] }) => message).filter((message) => message.includes('cleanup')),
    ['styleproof: route cleanup failed for widget', 'styleproof: route cleanup failed for widget@720'],
  );
});

test('reference limits its preservation claim to recipe cleanup', () => {
  const reference = fs.readFileSync(new URL('../docs/REFERENCE.md', import.meta.url), 'utf8');
  assert.ok(reference.includes('Recipe cleanup removes only its own handler'));
  assert.match(reference, /Capture and\s+breakpoint detection also clear all handlers on the replay URL glob\./);
});

test('a load callback without async context leaves a fresh response for the next surface', async (t) => {
  const { page, surface, settings } = fixture(t);
  const requestStatus = routeFixture(page);
  const load = new AsyncResource('load');
  const [first] = expandSurfaceVariants({
    ...surface,
    async go(capturePage) {
      const installed = new Promise((resolve, reject) => {
        capturePage.once('load', (loaded) => applyStateRecipe(loaded, recipe).then(resolve, reject));
      });
      load.runInAsyncScope(() => page.emit('load', page));
      await installed;
    },
  });
  await detectSurfaceWidths(page, first, settings, VIEWPORT);
  assert.equal(await requestStatus(), 202);
});

test('recipe-free navigation recognizes its page in a context load event', async (t) => {
  const { page, surface, settings } = fixture(t);
  const context = new EventEmitter();
  page.context = () => context;
  const [expanded] = expandSurfaceVariants({
    ...surface,
    async go(capturePage) {
      let matched = false;
      capturePage.context().once('pageload', (loaded) => {
        matched = loaded === capturePage;
      });
      context.emit('pageload', page);
      if (!matched) throw new Error('navigation did not recognize its loaded page');
    },
  });
  assert.deepEqual(await detectSurfaceWidths(page, expanded, settings, VIEWPORT), [360, 720, 1100]);
});

test('a late variant setup cannot mock the next surface after teardown', async (t) => {
  const { page, surface, settings } = fixture(t);
  const requestStatus = routeFixture(page);
  const gate = Promise.withResolvers();
  let lateSetup;
  const [, variant] = expandSurfaceVariants({
    ...surface,
    variants: [
      {
        key: 'late',
        async setup() {
          lateSetup = gate.promise.then(() => applyStateRecipe(page, recipe));
          await Promise.all([Promise.reject(new Error('setup failed')), lateSetup]);
        },
      },
    ],
  });
  await assert.rejects(detectSurfaceWidths(page, variant, settings, VIEWPORT), /setup failed/);
  gate.resolve();
  await lateSetup;
  assert.equal(await requestStatus(), 202);
});

test('recipe-free navigation can read its surface key through this', async (t) => {
  const { page, settings } = fixture(t);
  let destination;
  page.goto = async (url) => {
    destination = url;
  };
  const [surface] = expandSurfaceVariants({
    key: 'account',
    async go(page) {
      await page.goto('/' + this.key);
    },
  });
  await detectSurfaceWidths(page, surface, settings, VIEWPORT);
  assert.equal(destination, '/account');
});

test('successful detection reports a sanitized teardown failure', async (t) => {
  const { page, surface, settings } = fixture(t);
  surface.cleanup = async () => {
    throw new Error('private driver detail');
  };
  await assert.rejects(detectSurfaceWidths(page, surface, settings, VIEWPORT), {
    message: 'styleproof: route cleanup failed for widget',
  });
});

test('a failed standalone installation falls through even when removal fails', async (t) => {
  const { page } = fixture(t);
  const requestStatus = routeFixture(page);
  const route = page.route;
  page.route = async (...args) => {
    await route(...args);
    throw new Error('driver rejected registration');
  };
  page.unroute = async () => {
    throw new Error('driver rejected removal');
  };
  await assert.rejects(applyStateRecipe(page, recipe), /state recipe failed/);
  assert.equal(await requestStatus(), 202);
});

test('media restoration failure warns without replacing the navigation error', async (t) => {
  const { page, surface, settings, warnings } = fixture(t);
  surface.metadata = { mediaState: { colorScheme: 'dark' } };
  let navigated = false;
  page.emulateMedia = async () => {
    if (navigated) throw new Error('private driver detail');
  };
  surface.go = async () => {
    navigated = true;
    throw new Error('navigation failed');
  };
  await assert.rejects(captureSurface(page, surface, 720, settings, { index: 1, total: 1 }), /navigation failed/);
  assert.equal(warnings.mock.calls.at(-1).arguments[0], 'styleproof: media restoration failed for widget@720');
});

test('a delayed load callback with inherited async context cannot mock a later capture on the shared page', async (t) => {
  const { page, surface, settings } = fixture(t);
  const requestStatus = routeFixture(page);
  const gate = Promise.withResolvers();
  let delayed;
  const [first, second] = expandSurfaceVariants({
    ...surface,
    async go(capturePage) {
      if (delayed) return;
      capturePage.once('load', (loaded) => {
        delayed = gate.promise.then(() => applyStateRecipe(loaded, recipe));
      });
      page.emit('load', page);
    },
    variants: [
      {
        key: 'next',
        async go() {
          gate.resolve();
          await delayed;
          assert.equal(await requestStatus(), 202);
        },
      },
    ],
  });
  await detectSurfaceWidths(page, first, settings, VIEWPORT);
  await detectSurfaceWidths(page, second, settings, VIEWPORT);
});

test('late setup completes without a recipe error after the page closes', async (t) => {
  const { page, surface, settings } = fixture(t);
  const gate = Promise.withResolvers();
  let delayed;
  const [expanded] = expandSurfaceVariants({
    ...surface,
    async go(capturePage) {
      delayed = gate.promise.then(() => applyStateRecipe(capturePage, recipe));
    },
  });
  await detectSurfaceWidths(page, expanded, settings, VIEWPORT);
  page.route = async () => {
    throw new Error('page closed');
  };
  gate.resolve();
  await assert.doesNotReject(delayed);
});

for (const reopen of ['self-check', 'popup discovery', 'popup candidate']) {
  test(`${reopen} cleanup failure identifies the capture and width`, async (t) => {
    const { page, surface, settings } = fixture(t);
    routeFixture(page);
    const [, expanded] = expandSurfaceVariants({ ...surface, stateRecipes: [recipe] });
    page.evaluate = async () => ({
      keys: [],
      candidates: [{ index: 0, path: 'button', label: 'Open' }],
    });
    page.unroute = async () => {
      throw new Error('private driver detail');
    };
    if (reopen !== 'popup candidate') await expanded.go(page);
    const viewport = { width: 720, height: 800 };
    const result =
      reopen === 'self-check'
        ? assertDeterministic(page, expanded, {}, settings, () => 0, undefined, 'widget-unavailable@720')
        : capturePopupSurfaces(page, expanded, viewport, { ...settings, popups: true });
    await assert.rejects(result, { message: 'styleproof: route cleanup failed for widget-unavailable@720' });
  });
}
