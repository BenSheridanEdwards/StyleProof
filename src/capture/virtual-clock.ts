import type { CDPSession, Page } from '@playwright/test';
import filesystem from 'node:fs';

const VIRTUAL_BUDGET_MILLISECONDS = 16;
const PROTOCOL_TIMEOUT_MILLISECONDS = 2_000;

type VirtualClockBoundary = {
  protocolSession: CDPSession;
  active: boolean;
  closed: boolean;
  pumpTimer?: ReturnType<typeof setTimeout>;
  pendingGrant?: Promise<void>;
  screenshot?: Buffer;
  close: () => Promise<void>;
};

const virtualClocks = new WeakMap<Page, VirtualClockBoundary>();

async function boundedProtocol<Value>(operation: Promise<Value>): Promise<Value> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(
          () => reject(new Error('styleproof: virtual-clock protocol timed out')),
          PROTOCOL_TIMEOUT_MILLISECONDS,
        );
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

async function grantVirtualBudget(boundary: VirtualClockBoundary): Promise<void> {
  const expired = new Promise<void>((resolve) =>
    boundary.protocolSession.once('Emulation.virtualTimeBudgetExpired', () => resolve()),
  );
  await boundedProtocol(
    boundary.protocolSession.send('Emulation.setVirtualTimePolicy', {
      policy: 'advance',
      budget: VIRTUAL_BUDGET_MILLISECONDS,
    }),
  );
  await boundedProtocol(expired);
}

function scheduleVirtualClockPump(boundary: VirtualClockBoundary): void {
  if (boundary.active || boundary.closed) return;
  boundary.pumpTimer = setTimeout(() => {
    const started = performance.now();
    boundary.pendingGrant = grantVirtualBudget(boundary);
    void boundary.pendingGrant
      .then(() => {
        if (boundary.active || boundary.closed) return;
        const delay = Math.max(0, VIRTUAL_BUDGET_MILLISECONDS - (performance.now() - started));
        boundary.pumpTimer = setTimeout(() => scheduleVirtualClockPump(boundary), delay);
        boundary.pumpTimer.unref();
      })
      .catch(() => boundary.close());
  }, 0);
  boundary.pumpTimer.unref();
}

/** Stop the previous lifetime pump before the next capture starts. */
export async function stopVirtualClockPump(page: Page): Promise<void> {
  const boundary = virtualClocks.get(page);
  if (!boundary || boundary.closed) return;
  boundary.active = true;
  clearTimeout(boundary.pumpTimer);
  await boundary.pendingGrant;
  await boundedProtocol(boundary.protocolSession.send('Emulation.setVirtualTimePolicy', { policy: 'pause' }));
}

/** Enable only after asynchronous settling; an unavailable clock fails the capture loudly. */
export async function beginVirtualClockCapture(page: Page): Promise<void> {
  let boundary = virtualClocks.get(page);
  if (!boundary || boundary.closed) {
    const protocolSession = await boundedProtocol(page.context().newCDPSession(page));
    const created: VirtualClockBoundary = {
      protocolSession,
      active: true,
      closed: false,
      close: async () => {
        if (created.closed) return;
        created.closed = true;
        clearTimeout(created.pumpTimer);
        page.off('close', dispose);
        page.context().off('close', dispose);
        await protocolSession.detach().catch(() => undefined);
      },
    };
    const dispose = (): void => {
      void created.close();
    };
    page.once('close', dispose);
    page.context().once('close', dispose);
    virtualClocks.set(page, created);
    boundary = created;
  }
  await stopVirtualClockPump(page);
  boundary.screenshot = undefined;
}

/** One fixed grant between capture steps; no work is advanced on the opt-out path. */
export async function advanceVirtualClock(page: Page): Promise<void> {
  const boundary = virtualClocks.get(page);
  if (boundary?.active && !boundary.closed) await grantVirtualBudget(boundary);
}

/** Two fixed grants prepare a complete frame without awaiting a paused page promise. */
export async function alignVirtualClockFrame(page: Page): Promise<void> {
  const boundary = virtualClocks.get(page);
  if (!boundary?.active || boundary.closed) return;
  const { result } = await boundedProtocol(
    boundary.protocolSession.send('Runtime.evaluate', {
      expression: 'new Promise(resolve => requestAnimationFrame(() => resolve(true)))',
      returnByValue: false,
    }),
  );
  if (!result.objectId) throw new Error('styleproof: virtual-clock frame request unavailable');
  try {
    await grantVirtualBudget(boundary);
    await grantVirtualBudget(boundary);
    const properties = await boundedProtocol(
      boundary.protocolSession.send('Runtime.getProperties', { objectId: result.objectId }),
    );
    const state = properties.internalProperties?.find((property) => property.name === '[[PromiseState]]');
    if (state?.value?.value !== 'fulfilled') throw new Error('styleproof: virtual-clock frame did not complete');
  } finally {
    await boundary.protocolSession.send('Runtime.releaseObject', { objectId: result.objectId });
  }
}

/** Save the resting map's pixels before later state steps advance the clock. */
export async function recordVirtualClockScreenshot(page: Page): Promise<void> {
  const boundary = virtualClocks.get(page);
  if (!boundary?.active || boundary.closed) return;
  const layout = await boundedProtocol(boundary.protocolSession.send('Page.getLayoutMetrics'));
  const { data } = await boundedProtocol(
    boundary.protocolSession.send('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width: layout.cssContentSize.width, height: layout.cssContentSize.height, scale: 1 },
    }),
  );
  boundary.screenshot = Buffer.from(data, 'base64');
}

/** The first surface shot consumes the map-aligned image; later shots use raw protocol reads. */
export async function captureVirtualClockScreenshot(page: Page, path: string): Promise<boolean> {
  const boundary = virtualClocks.get(page);
  if (!boundary || boundary.closed) return false;
  if (!boundary.screenshot) {
    const wasActive = boundary.active;
    await stopVirtualClockPump(page);
    try {
      await alignVirtualClockFrame(page);
      await recordVirtualClockScreenshot(page);
    } finally {
      if (!wasActive) finishVirtualClockCapture(page);
    }
  }
  filesystem.writeFileSync(path, boundary.screenshot!);
  boundary.screenshot = undefined;
  return true;
}

/** Virtual time cannot be disabled: pace fixed grants for the remainder of this page's life. */
export function finishVirtualClockCapture(page: Page): void {
  const boundary = virtualClocks.get(page);
  if (!boundary || boundary.closed) return;
  boundary.active = false;
  scheduleVirtualClockPump(boundary);
}
