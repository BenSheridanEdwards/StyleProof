import { warn } from '../capture/shared.js';

type TeardownStep = [operation: string, run: () => void | Promise<void>];

export async function teardownCapture(key: string, failed: boolean, steps: TeardownStep[]): Promise<void> {
  let firstFailure: string | undefined;
  for (const [operation, run] of steps) {
    try {
      await run();
    } catch {
      const message = `styleproof: ${operation} failed for ${key}`;
      warn(message);
      firstFailure ??= message;
    }
  }
  if (!failed && firstFailure) throw new Error(firstFailure);
}
