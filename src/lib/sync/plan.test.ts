import type { AlternativeAssetHolding, Quote } from '@wealthfolio/addon-sdk';
import { describe, expect, it } from 'bun:test';
import type { Reference } from '../fipe/rules';
import {
  CHECK_INTERVAL_MS,
  EMPTY_SYNC_STATE,
  EMPTY_VEHICLE_STATE,
  SOFT_RETRY_MS,
  evaluateGuard,
  isVehicleAsset,
  planHistory,
  planVehicle,
  reduceState,
  type SyncErrorCode,
  type SyncState,
  type VehicleConfig,
} from './plan';

const NOW = Date.parse('2026-12-20T15:00:00Z');
const now = new Date(NOW);
const iso = (ms: number) => new Date(ms).toISOString();
const december: Reference = { code: '340', year: 2026, month: 12, key: '2026-12' };
const january: Reference = { code: '341', year: 2027, month: 1, key: '2027-01' };

const config: VehicleConfig = {
  assetId: 'asset-1',
  vehicleType: 'cars',
  fipeCode: '004278-1',
  yearId: '2006-1',
  fuelLabel: 'Gasolina',
};

/** A vehicle asset as alternativeAssets.getAll() returns it. */
const asset = (overrides: Partial<AlternativeAssetHolding> = {}): AlternativeAssetHolding => ({
  id: 'asset-1',
  kind: 'vehicle',
  name: 'Corsa',
  symbol: 'CORSA',
  currency: 'BRL',
  marketValue: '15000',
  purchaseDate: '2020-03-10',
  valuationDate: '2026-12-01',
  ...overrides,
});

/** A quote as quotes.getHistory returns it. */
const quote = (timestamp: string, notes: string | null = null): Quote => ({
  id: `q-${timestamp}`,
  createdAt: '2026-12-19T22:07:00Z',
  dataSource: 'MANUAL',
  timestamp,
  assetId: 'asset-1',
  open: 1,
  high: 1,
  low: 1,
  close: 1,
  adjclose: 1,
  volume: 0,
  currency: 'BRL',
  notes,
});

/** A quote of this addon, with the provenance it writes. */
const ourQuote = (timestamp: string, ref = '2026-12'): Quote =>
  quote(timestamp, `wealthfolio-fipe ref=${ref} fipe=004278-1 year=2006-1 · consultado em 2026-12-19T22:07:00Z`);

const error = (code: SyncErrorCode) => ({ code, message: 'something went wrong', at: iso(NOW) });
const state = (overrides: Partial<SyncState>): SyncState => ({ ...EMPTY_SYNC_STATE, ...overrides });

describe('evaluateGuard', () => {
  it('lets the first check run', () => {
    expect(evaluateGuard(EMPTY_SYNC_STATE, 'startup', NOW)).toBe('run');
  });

  it('runs automatic triggers only 24 hours after the last completed check', () => {
    const tooRecent = state({ lastSuccessfulCheckAt: iso(NOW - (CHECK_INTERVAL_MS - 60_000)) });
    const due = state({ lastSuccessfulCheckAt: iso(NOW - (CHECK_INTERVAL_MS + 60_000)) });
    expect(evaluateGuard(tooRecent, 'startup', NOW)).toBe('checked_recently');
    expect(evaluateGuard(due, 'page', NOW)).toBe('run');
  });

  it('counts the 24 hours from the last completed check, whatever the calendar day', () => {
    // 2026-12-20T23:30Z is 20:30 in Brasilia and 2026-12-21T00:30Z is 21:30 on the same local day: a
    // calendar day guard (UTC or local) would let a second check run one hour after the first.
    const sameLocalDay = Date.parse('2026-12-21T00:30:00Z');
    expect(evaluateGuard(state({ lastSuccessfulCheckAt: '2026-12-20T23:30:00.000Z' }), 'startup', sameLocalDay)).toBe(
      'checked_recently',
    );
  });

  it('waits 30 minutes after a retryable error, unless the trigger is manual', () => {
    const waiting = state({ softRetryNotBefore: iso(NOW + 60_000) });
    expect(evaluateGuard(waiting, 'startup', NOW)).toBe('soft_retry_wait');
    expect(evaluateGuard(waiting, 'manual', NOW)).toBe('run');
    expect(evaluateGuard(state({ softRetryNotBefore: iso(NOW - SOFT_RETRY_MS) }), 'startup', NOW)).toBe('run');
  });

  it('makes every trigger wait for the rate limit', () => {
    const limited = state({ rateLimitUntil: iso(NOW + 3_600_000) });
    expect(evaluateGuard(limited, 'startup', NOW)).toBe('rate_limited');
    expect(evaluateGuard(limited, 'manual', NOW)).toBe('rate_limited');
    expect(evaluateGuard(state({ rateLimitUntil: iso(NOW - 1) }), 'manual', NOW)).toBe('run');
  });
});

describe('planVehicle', () => {
  type Input = Parameters<typeof planVehicle>[0];
  const plan = (overrides: Partial<Input> = {}): ReturnType<typeof planVehicle> =>
    planVehicle({ config, state: undefined, asset: asset(), reference: december, trigger: 'startup', ...overrides });
  const withError = (code: SyncErrorCode) => ({ lastSyncedAt: null, lastError: error(code), skipped: null });
  const withSkipped = (referenceKey: string) => ({
    lastSyncedAt: null,
    lastError: null,
    skipped: { referenceKey, reason: 'MANUAL_QUOTE_PRESERVED' as const, quoteDate: '2026-12-01', at: iso(NOW) },
  });

  it('proceeds for a configured vehicle that is a BRL vehicle asset', () => {
    expect(plan()).toEqual({ action: 'proceed', asset: asset() });
    const oddCase = asset({ kind: 'Vehicle', currency: 'brl' });
    expect(plan({ asset: oddCase })).toEqual({ action: 'proceed', asset: oddCase });
  });

  it('skips a vehicle with a blocking error on automatic triggers, but not on the manual button', () => {
    expect(plan({ state: withError('IDENTITY_MISMATCH') })).toEqual({ action: 'skip', reason: 'blocking_error' });
    expect(plan({ state: withError('IDENTITY_MISMATCH'), trigger: 'manual' })).toEqual({ action: 'proceed', asset: asset() });
    expect(plan({ state: withError('NETWORK_ERROR') })).toEqual({ action: 'proceed', asset: asset() });
  });

  it('skips a month already recorded as skipped on automatic triggers', () => {
    expect(plan({ state: withSkipped('2026-12') })).toEqual({ action: 'skip', reason: 'month_already_skipped' });
    expect(plan({ state: withSkipped('2026-12'), trigger: 'manual' })).toEqual({ action: 'proceed', asset: asset() });
    expect(plan({ state: withSkipped('2026-12'), reference: january })).toEqual({ action: 'proceed', asset: asset() });
  });

  it('blocks when the asset is missing, not a vehicle, or not in BRL', () => {
    expect(plan({ asset: undefined })).toEqual({ action: 'block', code: 'ASSET_MISSING' });
    expect(plan({ asset: asset({ kind: 'property' }) })).toEqual({ action: 'block', code: 'ASSET_NOT_VEHICLE' });
    expect(plan({ asset: asset({ currency: 'USD' }) })).toEqual({ action: 'block', code: 'ASSET_NOT_BRL' });
  });
});

describe('planHistory', () => {
  const plan = (history: Quote[], purchaseDate: string | null = '2020-03-10') =>
    planHistory({ history, reference: december, purchaseDate });

  it('fetches the price for a month not recorded yet', () => {
    expect(plan([])).toEqual({ action: 'fetch_price', quoteDate: '2026-12-01' });
  });

  it('does not fetch when the month is already recorded', () => {
    expect(plan([ourQuote('2026-12-01T12:00:00.000Z')])).toEqual({ action: 'imported' });
    // Bought in the middle of the month: the quote of that month is dated on the purchase day.
    expect(plan([ourQuote('2026-12-15T12:00:00.000Z')])).toEqual({ action: 'imported' });
  });

  it('blocks when the asset has no purchase date', () => {
    expect(plan([], null)).toEqual({ action: 'block', code: 'MISSING_PURCHASE_DATE' });
  });

  it('preserves a valuation that already sits on the quote date', () => {
    expect(plan([quote('2026-12-01T12:00:00.000Z', 'Manual valuation')])).toEqual({
      action: 'skip_month',
      reason: 'MANUAL_QUOTE_PRESERVED',
      quoteDate: '2026-12-01',
    });
    // Bought in the middle of the month with a purchase price: the host already recorded it on the purchase day.
    expect(
      planHistory({ history: [quote('2026-12-15T12:00:00.000Z')], reference: december, purchaseDate: '2026-12-15' }),
    ).toEqual({ action: 'skip_month', reason: 'MANUAL_QUOTE_PRESERVED', quoteDate: '2026-12-15' });
  });

  it('skips the month when one of our quotes for another month sits on the quote date', () => {
    // Bought on November 15th, the November quote is dated on that day; December's quote would land on the same day.
    expect(
      planHistory({ history: [ourQuote('2026-12-15T12:00:00.000Z', '2026-11')], reference: december, purchaseDate: '2026-12-15' }),
    ).toEqual({ action: 'skip_month', reason: 'QUOTE_DATE_COLLISION', quoteDate: '2026-12-15' });
  });

  it('dates the quote on the purchase day when the vehicle was bought inside the reference month', () => {
    expect(plan([], '2026-12-15')).toEqual({ action: 'fetch_price', quoteDate: '2026-12-15' });
  });
});

describe('reduceState', () => {
  const runOk = (outcomes: Parameters<typeof reduceState>[2] extends infer R ? (R extends { ok: true; outcomes: infer O } ? O : never) : never, rateLimitUntil: string | null = null) =>
    ({ ok: true as const, reference: december, outcomes, rateLimitUntil });
  const syncedAgo = (ms: number): SyncState => ({
    ...EMPTY_SYNC_STATE,
    vehicles: { 'asset-1': { lastSyncedAt: iso(NOW - ms), lastError: null, skipped: null } },
  });

  it('marks the check completed and records the vehicle as synced after a write', () => {
    expect(reduceState(EMPTY_SYNC_STATE, [config], runOk([{ assetId: 'asset-1', status: 'written' }]), now)).toEqual({
      ...EMPTY_SYNC_STATE,
      lastSuccessfulCheckAt: iso(NOW),
      lastAttemptAt: iso(NOW),
      selectedReference: december,
      vehicles: { 'asset-1': { lastSyncedAt: iso(NOW), lastError: null, skipped: null } },
    });
  });

  it('counts a check with no vehicles as completed', () => {
    expect(reduceState(EMPTY_SYNC_STATE, [], runOk([]), now).lastSuccessfulCheckAt).toBe(iso(NOW));
  });

  it('does not count a retryable error as completed and waits 30 minutes', () => {
    const before = { ...syncedAgo(10 * CHECK_INTERVAL_MS), lastSuccessfulCheckAt: iso(NOW - CHECK_INTERVAL_MS - 1) };
    const next = reduceState(before, [config], runOk([{ assetId: 'asset-1', status: 'error', error: error('NETWORK_ERROR') }]), now);
    expect(next.lastSuccessfulCheckAt).toBe(before.lastSuccessfulCheckAt);
    expect(next.softRetryNotBefore).toBe(iso(NOW + SOFT_RETRY_MS));
    expect(next.vehicles['asset-1']).toEqual({
      lastSyncedAt: iso(NOW - 10 * CHECK_INTERVAL_MS),
      lastError: error('NETWORK_ERROR'),
      skipped: null,
    });
  });

  it('counts a blocking error as completed, since only the user can fix it', () => {
    const next = reduceState(EMPTY_SYNC_STATE, [config], runOk([{ assetId: 'asset-1', status: 'error', error: error('IDENTITY_MISMATCH') }]), now);
    expect(next.lastSuccessfulCheckAt).toBe(iso(NOW));
    expect(next.softRetryNotBefore).toBeNull();
    expect(next.vehicles['asset-1'].lastError).toEqual(error('IDENTITY_MISMATCH'));
  });

  it('records a skipped month and clears the previous error', () => {
    const before = { ...syncedAgo(CHECK_INTERVAL_MS), vehicles: { 'asset-1': { lastSyncedAt: iso(NOW - CHECK_INTERVAL_MS), lastError: error('NETWORK_ERROR'), skipped: null } } };
    const next = reduceState(before, [config], runOk([{ assetId: 'asset-1', status: 'skipped', reason: 'MANUAL_QUOTE_PRESERVED', quoteDate: '2026-12-01' }]), now);
    expect(next.vehicles['asset-1']).toEqual({
      lastSyncedAt: iso(NOW - CHECK_INTERVAL_MS),
      lastError: null,
      skipped: { referenceKey: '2026-12', reason: 'MANUAL_QUOTE_PRESERVED', quoteDate: '2026-12-01', at: iso(NOW) },
    });
    expect(next.lastSuccessfulCheckAt).toBe(iso(NOW));
  });

  it('leaves a vehicle that was not attempted untouched', () => {
    const before = { ...EMPTY_SYNC_STATE, vehicles: { 'asset-1': { lastSyncedAt: null, lastError: error('IDENTITY_MISMATCH'), skipped: null } } };
    const next = reduceState(before, [config], runOk([{ assetId: 'asset-1', status: 'not_attempted' }]), now);
    expect(next.vehicles['asset-1']).toEqual(before.vehicles['asset-1']);
  });

  it('applies the rate limit and does not count the check as completed', () => {
    const next = reduceState(EMPTY_SYNC_STATE, [config], runOk([{ assetId: 'asset-1', status: 'error', error: error('RATE_LIMITED') }], iso(NOW + 3_600_000)), now);
    expect(next.rateLimitUntil).toBe(iso(NOW + 3_600_000));
    expect(next.lastSuccessfulCheckAt).toBeNull();
    expect(next.softRetryNotBefore).toBeNull();
  });

  it('keeps the global error of a failed run without counting the check', () => {
    const blocked = reduceState(EMPTY_SYNC_STATE, [config], { ok: false, error: error('HOST_NOT_APPROVED'), rateLimitUntil: null }, now);
    expect(blocked.lastRunError).toEqual(error('HOST_NOT_APPROVED'));
    expect(blocked.lastSuccessfulCheckAt).toBeNull();
    expect(blocked.softRetryNotBefore).toBeNull();
    expect(reduceState(EMPTY_SYNC_STATE, [config], { ok: false, error: error('REFERENCES_UNREADABLE'), rateLimitUntil: null }, now).softRetryNotBefore).toBeNull();
  });

  it('waits 30 minutes after a global retryable failure', () => {
    const next = reduceState(EMPTY_SYNC_STATE, [config], { ok: false, error: error('HTTP_5XX'), rateLimitUntil: null }, now);
    expect(next.softRetryNotBefore).toBe(iso(NOW + SOFT_RETRY_MS));
    expect(next.lastSuccessfulCheckAt).toBeNull();
  });

  it('forgets vehicles removed from the configuration', () => {
    const before = { ...EMPTY_SYNC_STATE, vehicles: { 'asset-1': EMPTY_VEHICLE_STATE, 'asset-2': EMPTY_VEHICLE_STATE } };
    expect(reduceState(before, [config], runOk([]), now).vehicles).toEqual({ 'asset-1': EMPTY_VEHICLE_STATE });
  });

  it('does not count a restricted run as a completed check', () => {
    const before = state({ lastSuccessfulCheckAt: iso(NOW - CHECK_INTERVAL_MS) });
    const next = reduceState(before, [config], { ...runOk([{ assetId: 'asset-1', status: 'written' }]), partial: true }, now);
    expect(next.lastSuccessfulCheckAt).toBe(before.lastSuccessfulCheckAt);
    expect(next.vehicles['asset-1'].lastSyncedAt).toBe(iso(NOW));
  });

  it('keeps the vehicle states of a failed run, which learned nothing about the configuration', () => {
    const before = {
      ...EMPTY_SYNC_STATE,
      vehicles: { 'asset-1': { lastSyncedAt: iso(NOW), lastError: null, skipped: null } },
    };
    const next = reduceState(before, [], { ok: false, error: error('HOST_API_ERROR'), rateLimitUntil: null }, now);
    expect(next.vehicles).toEqual(before.vehicles);
  });
});

describe('isVehicleAsset', () => {
  it('accepts a vehicle in BRL, whatever the case of kind and currency', () => {
    expect(isVehicleAsset(asset())).toBe(true);
    expect(isVehicleAsset(asset({ kind: 'Vehicle', currency: 'brl' }))).toBe(true);
  });

  it('refuses anything else', () => {
    expect(isVehicleAsset(asset({ kind: 'property' }))).toBe(false);
    expect(isVehicleAsset(asset({ currency: 'USD' }))).toBe(false);
  });
});
