import type { AddonContext } from '@wealthfolio/addon-sdk';

/**
 * Storage keys of the proof of concept, one per kind of background task, so
 * that the startup write of every `enable()` cannot be mistaken for a write of
 * the user-triggered pending task.
 */
export const STARTUP_KEY = 'poc-startup-runs';
export const PENDING_KEY = 'poc-pending-runs';

export type TaskResult = 'written' | 'aborted';

export interface TaskCount {
  runs: number;
  lastRunAt: string | null;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function readTaskCount(ctx: AddonContext, key: string): Promise<TaskCount> {
  const raw = await ctx.api.storage.get(key);
  if (raw === null) {
    return { runs: 0, lastRunAt: null };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<TaskCount>;
    return {
      runs: typeof parsed.runs === 'number' ? parsed.runs : 0,
      lastRunAt: typeof parsed.lastRunAt === 'string' ? parsed.lastRunAt : null,
    };
  } catch {
    return { runs: 0, lastRunAt: null };
  }
}

/**
 * Waits `delayMs`, then records one run under `key`. The wait stands for a slow
 * operation; the signal check before the write is what keeps a disabled addon
 * from changing state: an aborted task writes nothing at all.
 */
export async function runBackgroundTask(
  ctx: AddonContext,
  signal: AbortSignal,
  key: string,
  delayMs: number,
): Promise<TaskResult> {
  await sleep(delayMs);
  const current = await readTaskCount(ctx, key);
  if (signal.aborted) {
    ctx.api.logger.info(`[fipe-vehicles] background task aborted before write (key ${key})`);
    return 'aborted';
  }
  const now = new Date().toISOString();
  const next: TaskCount = { runs: current.runs + 1, lastRunAt: now };
  await ctx.api.storage.set(key, JSON.stringify(next));
  ctx.api.logger.info(`[fipe-vehicles] background task wrote run ${next.runs} (key ${key})`);
  return 'written';
}
