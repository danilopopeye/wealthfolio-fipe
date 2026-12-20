import type { AlternativeAssetHolding, Quote } from '@wealthfolio/addon-sdk';
import { describe, expect, it } from 'bun:test';
import { EMPTY_SYNC_STATE, type SyncState, type VehicleConfig } from '../sync/plan';
import { FakeHostApi } from '../testing/fakeHostApi';
import { HostApiError, createHostPort } from './port';

const config: VehicleConfig = {
  assetId: 'asset-1',
  vehicleType: 'cars',
  fipeCode: '004278-1',
  yearId: '2006-1',
  fuelLabel: 'Gasolina',
};

const asset: AlternativeAssetHolding = {
  id: 'asset-1',
  kind: 'vehicle',
  name: 'Corsa',
  symbol: 'CORSA',
  currency: 'BRL',
  marketValue: '15000',
  purchaseDate: '2020-03-10',
  valuationDate: '2026-12-01',
};

const quote: Quote = {
  id: 'asset-1_2026-12-01_MANUAL',
  createdAt: '2026-12-19T22:07:00Z',
  dataSource: 'MANUAL',
  timestamp: '2026-12-01T12:00:00.000Z',
  assetId: 'asset-1',
  open: 17199,
  high: 17199,
  low: 17199,
  close: 17199,
  adjclose: 17199,
  volume: 0,
  currency: 'BRL',
  notes: 'wealthfolio-fipe ref=2026-12 fipe=004278-1 year=2006-1 · consultado em 2026-12-19T22:07:00Z',
};

const state: SyncState = {
  lastSuccessfulCheckAt: '2026-12-20T12:00:00.000Z',
  lastAttemptAt: '2026-12-20T12:00:00.000Z',
  softRetryNotBefore: null,
  rateLimitUntil: null,
  selectedReference: { code: '340', year: 2026, month: 12, key: '2026-12' },
  lastRunError: null,
  vehicles: {
    'asset-1': {
      lastSyncedAt: '2026-12-20T12:00:00.000Z',
      lastError: null,
      skipped: {
        referenceKey: '2026-11',
        reason: 'MANUAL_QUOTE_PRESERVED',
        quoteDate: '2026-11-01',
        at: '2026-11-20T12:00:00.000Z',
      },
    },
  },
};

/** The error a failed call left behind; a call that succeeds fails the test instead. */
const failure = async (promise: Promise<unknown>): Promise<HostApiError> => {
  try {
    await promise;
  } catch (error) {
    return error as HostApiError;
  }
  throw new Error('expected the call to fail');
};

describe('createHostPort', () => {
  it('lists the alternative assets and reads and writes quotes through the host', async () => {
    const host = new FakeHostApi();
    host.assets = [asset];
    host.history.set('asset-1', [quote]);
    const port = createHostPort(host);

    expect(await port.listVehicles()).toEqual([asset]);
    expect(await port.getHistory('asset-1')).toEqual([quote]);
    await port.updateQuote('asset-1', quote);
    expect(host.quoteUpdates).toEqual([{ assetId: 'asset-1', quote }]);
  });

  it('stores the vehicle configurations under "vehicles" as JSON', async () => {
    const host = new FakeHostApi();
    const port = createHostPort(host);

    expect(await port.getVehicles()).toEqual([]);
    await port.setVehicles([config]);
    expect(host.stored.get('vehicles')).toBe(JSON.stringify([config]));
    expect(await port.getVehicles()).toEqual([config]);
  });

  it('starts from an empty sync state and round-trips the state under "sync"', async () => {
    const host = new FakeHostApi();
    const port = createHostPort(host);

    expect(await port.getSync()).toEqual({ ...EMPTY_SYNC_STATE, vehicles: {} });
    await port.setSync(state);
    expect(JSON.parse(host.stored.get('sync') ?? 'null')).toEqual(state);
    expect(await port.getSync()).toEqual(state);
  });

  it('resets unreadable stored values and says so, instead of failing or guessing', async () => {
    const host = new FakeHostApi();
    const port = createHostPort(host);

    host.stored.set('vehicles', '{not json');
    expect(await port.getVehicles()).toEqual([]);
    host.stored.set(
      'vehicles',
      JSON.stringify([config, { assetId: 'asset-2' }, { ...config, assetId: 'asset-3', fipeCode: 'abc' }]),
    );
    expect(await port.getVehicles()).toEqual([config]);

    host.stored.set('sync', '[]');
    expect(await port.getSync()).toEqual({ ...EMPTY_SYNC_STATE, vehicles: {} });
    host.stored.set(
      'sync',
      JSON.stringify({
        ...state,
        lastSuccessfulCheckAt: 'yesterday',
        vehicles: { 'asset-1': { lastSyncedAt: 42, lastError: { code: 7 }, skipped: null } },
      }),
    );
    expect(await port.getSync()).toEqual({
      ...state,
      lastSuccessfulCheckAt: null,
      vehicles: { 'asset-1': { lastSyncedAt: null, lastError: null, skipped: null } },
    });

    expect(host.logs.filter((entry) => entry.level === 'warn').map((entry) => entry.message)).toEqual([
      expect.stringContaining('vehicles'),
      expect.stringContaining('vehicles[1]'),
      expect.stringContaining('vehicles[2]'),
      expect.stringContaining('sync'),
      expect.stringContaining('lastSuccessfulCheckAt'),
      expect.stringContaining('lastSyncedAt'),
      expect.stringContaining('lastError'),
    ]);
  });

  it('wraps a host rejection as a retryable HostApiError that names the operation', async () => {
    const host = new FakeHostApi();
    host.fail('assets', new Error('database is locked'));
    const error = await failure(createHostPort(host).listVehicles());

    expect(error).toBeInstanceOf(HostApiError);
    expect(error.code).toBe('HOST_API_ERROR');
    expect(error.message).toContain('alternativeAssets.getAll');
    expect(error.message).toContain('database is locked');
  });

  it('answers the approved hosts, or wraps the failure', async () => {
    const host = new FakeHostApi();
    const port = createHostPort(host);
    host.approvedHosts = ['fipe.parallelum.com.br'];
    expect(await port.getApprovedHosts()).toEqual(['fipe.parallelum.com.br']);

    host.fail('approvedHosts', new Error('not available'));
    expect((await failure(port.getApprovedHosts())).message).toContain('network.getApprovedHosts');
  });
});
