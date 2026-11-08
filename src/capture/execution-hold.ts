import type { CDPSession, Page } from '@playwright/test';
import { captureExpression } from './script-evaluation.js';

const executionSessions = new WeakMap<Page, CDPSession>();
const ESTABLISH_TIMEOUT_MILLISECONDS = 2_000;
const HOLD_TIMEOUT_MILLISECONDS = 30_000;

export type ReleasePageExecution = (() => Promise<boolean>) & { readonly established: boolean };

async function bounded<Result>(operation: Promise<Result>, milliseconds: number): Promise<Result> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('styleproof: execution hold timed out')), milliseconds);
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

/** Route caller-owned synchronous evaluations too, without changing their callbacks. */
function installEvaluationBridge(page: Page): () => boolean {
  const originalEvaluate = page.evaluate;
  const bridge = ((callback: string | ((argument: unknown) => unknown), argument?: unknown) =>
    evaluateCapture(page, callback, argument)) as Page['evaluate'];
  page.evaluate = bridge;
  return () => {
    if (page.evaluate !== bridge) return false;
    page.evaluate = originalEvaluate;
    return true;
  };
}

/** A separate debugger owner; page tasks remain queued until the returned release runs. */
export async function holdPageExecution(page: Page): Promise<ReleasePageExecution> {
  let client: CDPSession | undefined;
  let established = false;
  let intact = true;
  let releasing = false;
  let releaseOperation: Promise<boolean> | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  let restoreEvaluation: (() => boolean) | undefined;
  const release = Object.assign(
    (): Promise<boolean> => {
      releaseOperation ??= (async () => {
        releasing = true;
        clearTimeout(expiry);
        if (restoreEvaluation && !restoreEvaluation()) intact = false;
        executionSessions.delete(page);
        try {
          if (client) await bounded(client.send('Debugger.resume'), ESTABLISH_TIMEOUT_MILLISECONDS);
        } catch {
          intact = false;
        } finally {
          await client?.detach().catch(() => {});
        }
        return established && intact;
      })();
      return releaseOperation;
    },
    {
      get established() {
        return established;
      },
    },
  );
  try {
    client = await bounded(page.context().newCDPSession(page), ESTABLISH_TIMEOUT_MILLISECONDS);
    await bounded(client.send('Debugger.enable'), ESTABLISH_TIMEOUT_MILLISECONDS);
    const paused = new Promise<void>((resolve) => client!.once('Debugger.paused', () => resolve()));
    client.on('Debugger.resumed', () => {
      if (!releasing) intact = false;
    });
    await bounded(client.send('Debugger.pause'), ESTABLISH_TIMEOUT_MILLISECONDS);
    void client.send('Runtime.evaluate', { expression: 'void 0' }).catch(() => {});
    await bounded(paused, ESTABLISH_TIMEOUT_MILLISECONDS);
    established = true;
    executionSessions.set(page, client);
    restoreEvaluation = installEvaluationBridge(page);
    expiry = setTimeout(() => {
      intact = false;
      void release();
    }, HOLD_TIMEOUT_MILLISECONDS);
  } catch {
    intact = false;
    await release();
  }
  // Object.assign copies getter values, so expose establishment after the pause attempt.
  return Object.assign(release, { established });
}

/** Preserve Playwright evaluation outside the hold; inside it, never await page promises. */
export async function evaluateCapture<Result, Argument = void>(
  page: Page,
  callback: string | ((argument: Argument) => Result),
  argument?: Argument,
): Promise<Awaited<Result>> {
  const client = executionSessions.get(page);
  if (!client)
    return (await page.evaluate(callback as string | ((value: unknown) => Result), argument)) as Awaited<Result>;
  const expression =
    typeof callback === 'string'
      ? callback
      : `(${callback.toString()})(${argument === undefined ? 'undefined' : JSON.stringify(argument)})`;
  const { result, exceptionDetails } = await bounded(
    client.send('Runtime.evaluate', { expression: captureExpression(expression), returnByValue: true }),
    HOLD_TIMEOUT_MILLISECONDS,
  );
  if (exceptionDetails)
    throw new Error(
      `styleproof: held capture evaluation failed: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`,
    );
  if (result.subtype === 'promise') throw new Error('styleproof: held capture evaluation must be synchronous');
  return result.value as Awaited<Result>;
}
