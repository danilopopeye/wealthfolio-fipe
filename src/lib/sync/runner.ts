import type { AlternativeAssetHolding, Quote } from '@wealthfolio/addon-sdk';
import { FipeApiError, type FipeApi } from '../fipe/api';
import { describeValue } from '../guards';
import {
  buildQuote,
  selectEarlierReferences,
  selectLatestReference,
  validatePriceResponse,
  type Purchase,
  type Reference,
} from '../fipe/rules';
import { HostApiError, type HostPort } from '../wf/port';
import {
  EMPTY_VEHICLE_STATE,
  RATE_LIMIT_DEFAULT_MS,
  evaluateGuard,
  planMonth,
  planVehicle,
  reduceState,
  type GuardVerdict,
  type RunResult,
  type SyncError,
  type SyncErrorCode,
  type SyncState,
  type SyncTrigger,
  type VehicleConfig,
  type VehicleOutcome,
} from './plan';

export interface SyncDeps {
  api: FipeApi;
  host: HostPort;
  now: () => Date;
}

/** What starts a run. `only` restricts it to those assets, like the sync that follows an association. */
export interface RunTrigger {
  kind: SyncTrigger;
  only?: string[];
}

export type RunOutcome =
  | { status: 'ran'; result: RunResult }
  | { status: 'skipped'; reason: Exclude<GuardVerdict, 'run'> | 'nothing_to_do' }
  | { status: 'aborted' };

export interface SyncRunner {
  /** Runs a sync, or joins the one in progress. */
  run(trigger: RunTrigger, signal?: AbortSignal): Promise<RunOutcome>;
  /** Records the association of an asset with a FIPE entry and syncs that vehicle right away. */
  associate(config: VehicleConfig, signal?: AbortSignal): Promise<RunOutcome>;
}

/** What became of one vehicle: its outcome, plus the two things the run as a whole needs to know. */
interface VehicleRun {
  outcome: VehicleOutcome;
  rateLimitUntil?: string;
  aborted?: true;
}

const RATE_LIMITED = 'RATE_LIMITED';

/** The code of a typed adapter failure; anything else counts as a network failure, which is retried. */
const toSyncError = (error: unknown, now: Date): SyncError => ({
  code: error instanceof FipeApiError || error instanceof HostApiError ? error.code : 'NETWORK_ERROR',
  message: describeValue(error),
  at: now.toISOString(),
});

/** When the rate limit ends, from the reset the API sent or the default wait. */
const rateLimitUntilOf = (error: unknown, now: Date): string | null => {
  if (!(error instanceof FipeApiError) || error.code !== RATE_LIMITED) return null;
  const seconds = error.rateLimitResetSecs ?? RATE_LIMIT_DEFAULT_MS / 1000;
  return new Date(now.getTime() + seconds * 1000).toISOString();
};

/**
 * The single executor of a sync. Triggers that arrive while a run is in
 * progress join it; a restricted run waits for it. The runner only performs
 * effects: every decision comes from the pure plan, and the abort signal is
 * checked before each effect, so a disabled addon writes nothing more.
 */
export function createSyncRunner(deps: SyncDeps): SyncRunner {
  const { api, host, now } = deps;
  let current: Promise<RunOutcome> | null = null;

  const track = (promise: Promise<RunOutcome>): Promise<RunOutcome> => {
    const tracked = promise.finally(() => {
      if (current === tracked) current = null;
    });
    current = tracked;
    return tracked;
  };

  /** Folds the result into the state and saves it, unless the addon was disabled on the way. */
  const persist = async (
    state: SyncState,
    configs: VehicleConfig[],
    result: RunResult,
    signal?: AbortSignal,
  ): Promise<RunOutcome> => {
    if (signal?.aborted) return { status: 'aborted' };
    try {
      await host.setSync(reduceState(state, configs, result, now()));
    } catch (error) {
      host.log.error(`FIPE sync: the state could not be saved: ${describeValue(error)}`);
    }
    return { status: 'ran', result };
  };

  const syncVehicle = async (
    state: SyncState,
    config: VehicleConfig,
    asset: AlternativeAssetHolding | undefined,
    reference: Reference,
    earlier: Reference[],
    trigger: SyncTrigger,
    signal?: AbortSignal,
  ): Promise<VehicleRun> => {
    const { assetId } = config;
    const at = now();
    const failed = (code: SyncErrorCode, message: string): VehicleRun => ({
      outcome: { assetId, status: 'error', error: { code, message, at: at.toISOString() } },
    });
    const failedWith = (error: unknown): VehicleRun => ({
      outcome: { assetId, status: 'error', error: toSyncError(error, at) },
    });

    // The page names these codes itself; the message stays empty unless it adds something the code does not say.
    const plan = planVehicle({ config, state: state.vehicles[assetId], reference, asset, trigger });
    switch (plan.action) {
      case 'skip':
        return { outcome: { assetId, status: 'not_attempted' } };
      case 'block':
        return failed(plan.code, '');
      case 'proceed':
        break;
    }
    const vehicle = plan.asset;

    let history: Quote[];
    try {
      history = await host.getHistory(assetId);
    } catch (error) {
      return failedWith(error);
    }

    const purchase: Purchase = { date: vehicle.purchaseDate, price: vehicle.purchasePrice };

    // The selected month comes first: it is the one the page reports.
    const monthPlan = planMonth({ history, reference, purchase });
    let outcome: VehicleOutcome;
    if (monthPlan.action === 'imported' || monthPlan.action === 'before_purchase') {
      outcome = { assetId, status: 'imported' };
    } else if (monthPlan.action === 'skip_month') {
      outcome = { assetId, status: 'skipped', reason: 'MANUAL_QUOTE_PRESERVED', quoteDate: monthPlan.quoteDate };
    } else if (monthPlan.action === 'block') {
      return failed(monthPlan.code, '');
    } else {
      let body: unknown;
      try {
        body = await api.getPrice(config.fipeCode, config.yearId, reference.code);
      } catch (error) {
        return { ...failedWith(error), rateLimitUntil: rateLimitUntilOf(error, now()) ?? undefined };
      }

      const validation = validatePriceResponse(body, { ...config, reference, fetchedAt: now().toISOString() });
      if (!validation.ok) return failed(validation.code, validation.message);

      if (signal?.aborted) return { outcome: { assetId, status: 'not_attempted' }, aborted: true };
      try {
        await host.updateQuote(assetId, buildQuote({ assetId, valuation: validation.value, quoteDate: monthPlan.quoteDate }));
      } catch (error) {
        return failedWith(error);
      }
      outcome = { assetId, status: 'written' };
    }

    // Then the two months before it, which the free plan still prices: a month missed
    // while the app stayed closed is filled best effort. Nothing here fails the vehicle,
    // and the loop gives up at the first refusal; only the rate limit ends the whole run,
    // since every other request would hit it too.
    for (const month of earlier) {
      const plan = planMonth({ history, reference: month, purchase });
      if (plan.action !== 'fetch_price') continue;

      let body: unknown;
      try {
        body = await api.getPrice(config.fipeCode, config.yearId, month.code);
      } catch (error) {
        const rateLimitUntil = rateLimitUntilOf(error, now());
        return rateLimitUntil ? { outcome, rateLimitUntil } : { outcome };
      }

      const validation = validatePriceResponse(body, { ...config, reference: month, fetchedAt: now().toISOString() });
      if (!validation.ok) return { outcome };
      if (signal?.aborted) return { outcome, aborted: true };
      try {
        await host.updateQuote(assetId, buildQuote({ assetId, valuation: validation.value, quoteDate: plan.quoteDate }));
      } catch (error) {
        host.log.error(`FIPE sync: ${month.key} could not be recorded for ${assetId}: ${describeValue(error)}`);
        return { outcome };
      }
    }
    return { outcome };
  };

  const execute = async (trigger: RunTrigger, signal?: AbortSignal): Promise<RunOutcome> => {
    const aborted = () => signal?.aborted === true;
    if (aborted()) return { status: 'aborted' };

    let state: SyncState;
    try {
      state = await host.getSync();
    } catch (error) {
      host.log.error(`FIPE sync: the sync state could not be read: ${describeValue(error)}`);
      return { status: 'ran', result: { ok: false, error: toSyncError(error, now()), rateLimitUntil: null } };
    }

    // A restricted run re-evaluates its vehicles on purpose, so, like the button, it ignores the guard and the soft wait.
    const verdict = evaluateGuard(state, trigger.only ? 'manual' : trigger.kind, now().getTime());
    if (verdict !== 'run') return { status: 'skipped', reason: verdict };

    let allConfigs: VehicleConfig[];
    try {
      allConfigs = await host.getVehicles();
    } catch (error) {
      return persist(state, [], { ok: false, error: toSyncError(error, now()), rateLimitUntil: null }, signal);
    }
    const only = trigger.only;
    const configs = only ? allConfigs.filter((config) => only.includes(config.assetId)) : allConfigs;
    if (configs.length === 0) return { status: 'skipped', reason: 'nothing_to_do' };

    let reference: Reference;
    let earlier: Reference[] = [];
    try {
      const entries = await api.getReferences();
      const selected = selectLatestReference(entries);
      if (!selected.ok) {
        return persist(
          state,
          [],
          { ok: false, error: { code: selected.code, message: selected.message, at: now().toISOString() }, rateLimitUntil: null },
          signal,
        );
      }
      reference = selected.value;
      earlier = selectEarlierReferences(entries, reference);
    } catch (error) {
      return persist(
        state,
        [],
        { ok: false, error: toSyncError(error, now()), rateLimitUntil: rateLimitUntilOf(error, now()) },
        signal,
      );
    }

    let assets: AlternativeAssetHolding[];
    try {
      assets = await host.listVehicles();
    } catch (error) {
      return persist(state, [], { ok: false, error: toSyncError(error, now()), rateLimitUntil: null }, signal);
    }
    const byId = new Map(assets.map((asset) => [asset.id, asset]));

    const outcomes: VehicleOutcome[] = [];
    let limitedUntil: string | null = null;
    for (const config of configs) {
      if (aborted()) return { status: 'aborted' };
      const run = await syncVehicle(state, config, byId.get(config.assetId), reference, earlier, trigger.kind, signal);
      if (run.aborted) return { status: 'aborted' };
      outcomes.push(run.outcome);
      if (run.rateLimitUntil) {
        // Every other vehicle would hit the same limit: stop spending the quota.
        limitedUntil = run.rateLimitUntil;
        break;
      }
    }
    if (aborted()) return { status: 'aborted' };
    return persist(
      state,
      allConfigs,
      { ok: true, reference, outcomes, rateLimitUntil: limitedUntil, partial: only ? true : undefined },
      signal,
    );
  };

  const run = (trigger: RunTrigger, signal?: AbortSignal): Promise<RunOutcome> => {
    if (current) {
      if (!trigger.only) return current;
      return track(current.then(() => execute(trigger, signal), () => execute(trigger, signal)));
    }
    return track(execute(trigger, signal));
  };

  const associate = async (config: VehicleConfig, signal?: AbortSignal): Promise<RunOutcome> => {
    const configs = await host.getVehicles();
    await host.setVehicles([...configs.filter((existing) => existing.assetId !== config.assetId), config]);
    const state = await host.getSync();
    const cleared = { ...(state.vehicles[config.assetId] ?? EMPTY_VEHICLE_STATE), lastError: null, skipped: null };
    await host.setSync({ ...state, vehicles: { ...state.vehicles, [config.assetId]: cleared } });
    return run({ kind: 'manual', only: [config.assetId] }, signal);
  };

  return { run, associate };
}
