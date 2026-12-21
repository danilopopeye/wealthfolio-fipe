import type { AlternativeAssetHolding, Quote } from '@wealthfolio/addon-sdk';
import {
  classifyQuoteOnDay,
  computeQuoteDates,
  type Purchase,
  type Reference,
  type RuleFailureCode,
  type VehicleType,
} from '../fipe/rules';

/** A vehicle of the alternative assets associated with a FIPE entry. */
export interface VehicleConfig {
  assetId: string; // id of the alternative asset in alternativeAssets.getAll()
  vehicleType: VehicleType;
  fipeCode: string; // "004278-1"
  yearId: string; // "2006-1", or "32000-5" for a zero km entry
  fuelLabel: string; // fuel text of the chosen /years option, for example "Álcool"
}

export type SyncErrorCode =
  | RuleFailureCode
  // asset or configuration: no automatic retry until reviewed or the button is pressed
  | 'ASSET_MISSING'
  | 'ASSET_NOT_VEHICLE'
  | 'ASSET_NOT_BRL'
  | 'FIPE_CODE_NOT_FOUND'
  | 'PRICE_NOT_FOUND'
  | 'BAD_REQUEST'
  | 'UNEXPECTED_STATUS'
  | 'HOST_NOT_APPROVED'
  // transport or host: retried after the soft wait
  | 'NETWORK_ERROR'
  | 'HTTP_5XX'
  | 'HOST_API_ERROR'
  // request budget: every trigger waits
  | 'RATE_LIMITED';

const BLOCKING_CODES: ReadonlySet<SyncErrorCode> = new Set<SyncErrorCode>([
  'REFERENCES_UNREADABLE',
  'IDENTITY_MISMATCH',
  'MISSING_PURCHASE_DATE',
  'ASSET_MISSING',
  'ASSET_NOT_VEHICLE',
  'ASSET_NOT_BRL',
  'FIPE_CODE_NOT_FOUND',
  'PRICE_NOT_FOUND',
  'BAD_REQUEST',
  'UNEXPECTED_STATUS',
  'HOST_NOT_APPROVED',
]);

/** Blocking errors need the user; the automatic triggers skip the vehicle until it is reviewed. */
export const isBlocking = (code: SyncErrorCode): boolean => BLOCKING_CODES.has(code);

/** A reference month deliberately not written because the purchase valuation sits on its date. */
export type SkippedReason = 'MANUAL_QUOTE_PRESERVED';

export interface SyncError {
  code: SyncErrorCode;
  message: string;
  at: string;
}

/** A reference month deliberately not written because a quote already sits on its date. */
export interface SkippedReference {
  referenceKey: string; // "2026-12"
  reason: SkippedReason;
  quoteDate: string; // the date the preserved quote sits on
  at: string;
}

export interface VehicleSyncState {
  lastSyncedAt: string | null; // last write or confirmation of a FIPE quote
  lastError: SyncError | null;
  skipped: SkippedReference | null;
}

export interface SyncState {
  lastSuccessfulCheckAt: string | null; // base of the moving 24 hour guard
  lastAttemptAt: string | null;
  softRetryNotBefore: string | null; // wait after a retryable error; the manual button ignores it
  rateLimitUntil: string | null; // wait after HTTP 429; every trigger respects it
  selectedReference: Reference | null; // last reference read from /references
  lastRunError: SyncError | null; // global error of the last attempt
  vehicles: Record<string, VehicleSyncState>;
}

export const EMPTY_VEHICLE_STATE: VehicleSyncState = { lastSyncedAt: null, lastError: null, skipped: null };

export const EMPTY_SYNC_STATE: SyncState = {
  lastSuccessfulCheckAt: null,
  lastAttemptAt: null,
  softRetryNotBefore: null,
  rateLimitUntil: null,
  selectedReference: null,
  lastRunError: null,
  vehicles: {},
};

export type SyncTrigger = 'startup' | 'page' | 'manual';

export const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const SOFT_RETRY_MS = 30 * 60 * 1000;
export const RATE_LIMIT_DEFAULT_MS = 24 * 60 * 60 * 1000;

export type GuardVerdict = 'run' | 'checked_recently' | 'soft_retry_wait' | 'rate_limited';

const isDue = (notBefore: string | null, now: number): boolean => notBefore === null || Date.parse(notBefore) <= now;

/**
 * Whether a trigger may run now. Automatic triggers run at most once every
 * CHECK_INTERVAL_MS counted from the last completed check, and wait after a
 * retryable error; the manual button ignores both waits. Every trigger
 * respects the rate limit.
 */
export function evaluateGuard(state: SyncState, trigger: SyncTrigger, now: number): GuardVerdict {
  if (!isDue(state.rateLimitUntil, now)) return 'rate_limited';
  if (trigger === 'manual') return 'run';
  const last = state.lastSuccessfulCheckAt === null ? null : Date.parse(state.lastSuccessfulCheckAt);
  if (last !== null && now - last < CHECK_INTERVAL_MS) return 'checked_recently';
  if (!isDue(state.softRetryNotBefore, now)) return 'soft_retry_wait';
  return 'run';
}

/** Whether an alternative asset is one the addon values: a vehicle in BRL, whatever the case the host writes them in. */
export const isVehicleAsset = (asset: Pick<AlternativeAssetHolding, 'kind' | 'currency'>): boolean =>
  asset.kind.toLowerCase() === 'vehicle' && asset.currency.toUpperCase() === 'BRL';

export type VehiclePlan =
  | { action: 'skip'; reason: 'blocking_error' | 'month_already_skipped' }
  | { action: 'block'; code: 'ASSET_MISSING' | 'ASSET_NOT_VEHICLE' | 'ASSET_NOT_BRL' }
  | { action: 'proceed'; asset: AlternativeAssetHolding };

/**
 * What to do for one configured vehicle before touching its history. On the
 * automatic triggers a vehicle with a blocking error, or whose selected month
 * was already skipped, is left alone without any call; the manual button
 * re-evaluates both. Then the asset has to exist, be a vehicle and be in BRL.
 */
export function planVehicle(input: {
  config: VehicleConfig;
  state: VehicleSyncState | undefined;
  asset: AlternativeAssetHolding | undefined;
  reference: Reference;
  trigger: SyncTrigger;
}): VehiclePlan {
  const { config, state, asset, reference, trigger } = input;
  if (trigger !== 'manual' && state) {
    if (state.lastError && isBlocking(state.lastError.code)) return { action: 'skip', reason: 'blocking_error' };
    if (state.skipped?.referenceKey === reference.key) return { action: 'skip', reason: 'month_already_skipped' };
  }
  if (!asset) return { action: 'block', code: 'ASSET_MISSING' };
  if (asset.kind.toLowerCase() !== 'vehicle') return { action: 'block', code: 'ASSET_NOT_VEHICLE' };
  if (asset.currency.toUpperCase() !== 'BRL') return { action: 'block', code: 'ASSET_NOT_BRL' };
  return { action: 'proceed', asset };
}

export type MonthPlan =
  | { action: 'before_purchase' } // the whole month precedes the purchase: there is nothing to record for it
  | { action: 'imported' } // a quote already sits on the date this month's quote would take
  | { action: 'skip_month'; quoteDate: string } // the purchase valuation sits on that date
  | { action: 'fetch_price'; quoteDate: string };

/**
 * What to do for one reference month once the quote history is known, before
 * any price is fetched. The quote of a month is dated on its first day, or on
 * the purchase day when the vehicle was bought inside that month, and whatever
 * already sits on that day stays: the addon never writes over it, and cannot
 * tell its own quotes from valuations entered by the user.
 */
export function planMonth(input: {
  history: Quote[];
  reference: Reference;
  purchase: Purchase;
}): MonthPlan | { action: 'block'; code: 'MISSING_PURCHASE_DATE' } {
  const { history, reference, purchase } = input;
  const dates = computeQuoteDates(reference, purchase.date);
  if (!dates.ok) return { action: 'block', code: 'MISSING_PURCHASE_DATE' };
  const { referenceDate, quoteDate } = dates.value;
  if (quoteDate !== referenceDate && quoteDate.slice(0, 7) !== reference.key) return { action: 'before_purchase' };
  const onDay = classifyQuoteOnDay(history, quoteDate, purchase);
  if (onDay === 'purchase') return { action: 'skip_month', quoteDate };
  if (onDay === 'existing') return { action: 'imported' };
  return { action: 'fetch_price', quoteDate };
}

export type VehicleOutcome =
  | { assetId: string; status: 'not_attempted' } // skipped before any call: its state is left as is
  | { assetId: string; status: 'imported' } // the month was already recorded
  | { assetId: string; status: 'written' }
  | { assetId: string; status: 'skipped'; reason: SkippedReason; quoteDate: string }
  | { assetId: string; status: 'error'; error: SyncError };

/** How one run ended. `partial` marks a restricted run, which checks some vehicles and so never counts as a completed check. */
export type RunResult =
  | { ok: true; reference: Reference; outcomes: VehicleOutcome[]; rateLimitUntil: string | null; partial?: boolean }
  | { ok: false; error: SyncError; rateLimitUntil: string | null };

const notBefore = (now: Date, ms: number): string => new Date(now.getTime() + ms).toISOString();

/**
 * Folds one run into the state. A check counts as completed, and so holds the
 * automatic triggers for CHECK_INTERVAL_MS, only when the reference and the
 * holdings were read and no vehicle ended in a retryable or rate limited
 * error: blocking errors and skipped months need the user, not another
 * attempt. A failed attempt never blocks the next valid one, and keeps the
 * vehicle states, since it learned nothing about the configuration.
 */
export function reduceState(state: SyncState, configs: VehicleConfig[], run: RunResult, now: Date): SyncState {
  const at = now.toISOString();
  const vehicles: Record<string, VehicleSyncState> = {};
  for (const { assetId } of configs) vehicles[assetId] = state.vehicles[assetId] ?? EMPTY_VEHICLE_STATE;

  if (!run.ok) {
    const waits = !isBlocking(run.error.code) && run.error.code !== 'RATE_LIMITED';
    return {
      ...state,
      lastAttemptAt: at,
      softRetryNotBefore: waits ? notBefore(now, SOFT_RETRY_MS) : state.softRetryNotBefore,
      rateLimitUntil: run.rateLimitUntil ?? null,
      lastRunError: run.error,
      vehicles: state.vehicles,
    };
  }

  let incomplete = false;
  let retryable = false;
  for (const outcome of run.outcomes) {
    const current = vehicles[outcome.assetId] ?? EMPTY_VEHICLE_STATE;
    switch (outcome.status) {
      case 'not_attempted':
        break;
      case 'imported':
      case 'written':
        vehicles[outcome.assetId] = { lastSyncedAt: at, lastError: null, skipped: null };
        break;
      case 'skipped':
        vehicles[outcome.assetId] = {
          ...current,
          lastError: null,
          skipped: { referenceKey: run.reference.key, reason: outcome.reason, quoteDate: outcome.quoteDate, at },
        };
        break;
      case 'error': {
        vehicles[outcome.assetId] = { ...current, lastError: outcome.error };
        const blocking = isBlocking(outcome.error.code);
        const rateLimited = outcome.error.code === 'RATE_LIMITED';
        if (!blocking) incomplete = true;
        if (!blocking && !rateLimited) retryable = true;
        break;
      }
    }
  }

  return {
    lastSuccessfulCheckAt: incomplete || run.partial ? state.lastSuccessfulCheckAt : at,
    lastAttemptAt: at,
    softRetryNotBefore: retryable ? notBefore(now, SOFT_RETRY_MS) : null,
    rateLimitUntil: run.rateLimitUntil ?? null,
    selectedReference: run.reference,
    lastRunError: null,
    vehicles,
  };
}
