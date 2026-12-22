import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AlternativeAssetHolding, Quote } from '@wealthfolio/addon-sdk';
import { describe, expect, it } from 'vitest';
import { createFipeApi, FIPE_API_BASE_URL } from '../fipe/api';
import { FakeHostApi } from '../testing/fakeHostApi';
import { FakeRequest } from '../testing/fakeRequest';
import { createHostPort } from '../wf/port';
import { EMPTY_SYNC_STATE, type SyncState, type VehicleConfig } from './plan';
import { createSyncRunner } from './runner';

const SAMPLES = join(import.meta.dirname, '..', '..', '..', 'docs', 'samples', 'fipe');
const sample = (name: string) => readFileSync(join(SAMPLES, name), 'utf8');

const NOW = Date.parse('2026-12-20T15:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString();
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const REFERENCES_URL = `${FIPE_API_BASE_URL}/references`;
const CORSA_PRICE_URL = `${FIPE_API_BASE_URL}/cars/004278-1/years/2006-1?reference=340`;

const corsa: VehicleConfig = {
  assetId: 'asset-1',
  vehicleType: 'cars',
  fipeCode: '004278-1',
  yearId: '2006-1',
  fuelLabel: 'Gasolina',
};

const suv: VehicleConfig = {
  assetId: 'asset-2',
  vehicleType: 'cars',
  fipeCode: '002182-2',
  yearId: '2020-6',
  fuelLabel: 'Híbrido',
};

const asset = (id: string, overrides: Partial<AlternativeAssetHolding> = {}): AlternativeAssetHolding => ({
  id,
  kind: 'vehicle',
  name: `Vehicle ${id}`,
  symbol: id.toUpperCase(),
  currency: 'BRL',
  marketValue: '15000',
  purchaseDate: '2026-12-01',
  valuationDate: '2026-12-01',
  ...overrides,
});

const quote = (timestamp: string, notes: string | null = null): Quote => ({
  id: `q-${timestamp}`,
  createdAt: '2026-12-01T12:00:00.000Z',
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

/** A vehicle bought in the middle of December with a purchase price, as the quick add form registers it. */
const boughtInDecember = (id: string): AlternativeAssetHolding =>
  asset(id, { purchaseDate: '2026-12-15', purchasePrice: '1' });

/** A vehicle bought years ago: every month of the free window is worth recording. */
const boughtLongAgo = (id: string): AlternativeAssetHolding => asset(id, { purchaseDate: '2020-03-10' });

const corsaPriceUrl = (code: string) => `${FIPE_API_BASE_URL}/cars/004278-1/years/2006-1?reference=${code}`;
const priceSample = (file: string) => ({ status: 200, headers: {}, body: sample(file) });
const references = () => ({ status: 200, headers: {}, body: sample('references.json') });
const corsaPrice = () => ({ status: 200, headers: {}, body: sample('cars-004278-1-years-2006-1.json') });
const suvPrice = () => ({ status: 200, headers: {}, body: sample('cars-002182-2-years-2020-6.json') });

const until = async (condition: () => boolean): Promise<void> => {
  for (let i = 0; i < 500 && !condition(); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
};

/** A runner over scripted network and an in-memory host, with a clock the test moves. */
function harness() {
  let clock = NOW;
  const request = new FakeRequest();
  const host = new FakeHostApi();
  const runner = createSyncRunner({
    api: createFipeApi(request.request),
    host: createHostPort(host),
    now: () => new Date(clock),
  });
  return {
    request,
    host,
    runner,
    advance: (ms: number) => {
      clock += ms;
    },
    state: (): SyncState => JSON.parse(host.stored.get('sync') ?? 'null') as SyncState,
    vehicles: (): VehicleConfig[] => JSON.parse(host.stored.get('vehicles') ?? '[]') as VehicleConfig[],
    configure: (configs: VehicleConfig[], sync: Partial<SyncState> = {}) => {
      host.stored.set('vehicles', JSON.stringify(configs));
      host.stored.set('sync', JSON.stringify({ ...EMPTY_SYNC_STATE, ...sync }));
    },
  };
}

describe('createSyncRunner', () => {
  it('records a missing month with one quote, dated at noon UTC on the first day', async () => {
    const h = harness();
    h.configure([corsa]);
    h.host.assets = [asset('asset-1')];
    h.request.enqueue(references()).enqueue(corsaPrice());

    const outcome = await h.runner.run({ kind: 'startup' });

    expect(outcome.status).toBe('ran');
    expect(h.request.urls).toEqual([REFERENCES_URL, CORSA_PRICE_URL]);
    expect(h.host.quoteUpdates).toHaveLength(1);
    const { assetId, quote: written } = h.host.quoteUpdates[0];
    expect(assetId).toBe('asset-1');
    expect(written).toMatchObject({
      id: 'asset-1_2026-12-01_MANUAL',
      timestamp: '2026-12-01T12:00:00.000Z',
      dataSource: 'MANUAL',
      currency: 'BRL',
      close: 17199,
    });
    expect(written.notes).toBeNull();
    expect(h.state()).toMatchObject({
      lastSuccessfulCheckAt: iso(NOW),
      lastAttemptAt: iso(NOW),
      lastRunError: null,
      selectedReference: { code: '340', key: '2026-12' },
      vehicles: { 'asset-1': { lastSyncedAt: iso(NOW), lastError: null, skipped: null } },
    });
  });

  it('writes nothing when the month is already recorded, whoever asks again', async () => {
    const h = harness();
    h.configure([corsa]);
    h.host.assets = [asset('asset-1')];
    h.request.enqueue(references()).enqueue(corsaPrice()).enqueue(references());
    await h.runner.run({ kind: 'startup' });

    const again = await h.runner.run({ kind: 'manual' });

    expect(h.request.urls).toEqual([REFERENCES_URL, CORSA_PRICE_URL, REFERENCES_URL]);
    expect(h.host.quoteUpdates).toHaveLength(1);
    expect(again).toMatchObject({
      status: 'ran',
      result: { ok: true, outcomes: [{ assetId: 'asset-1', status: 'imported' }] },
    });
  });

  it('takes the month as recorded when any quote sits on its date, and asks for no price', async () => {
    const h = harness();
    h.configure([corsa]);
    h.host.assets = [asset('asset-1')];
    h.host.history.set('asset-1', [quote('2026-12-01T12:00:00.000Z', 'Manual valuation')]);
    h.request.enqueue(references());

    const outcome = await h.runner.run({ kind: 'manual' });

    expect(h.request.urls).toEqual([REFERENCES_URL]);
    expect(h.host.quoteUpdates).toEqual([]);
    expect(outcome).toMatchObject({
      status: 'ran',
      result: { ok: true, outcomes: [{ assetId: 'asset-1', status: 'imported' }] },
    });
    expect(h.state().vehicles['asset-1']).toEqual({ lastSyncedAt: iso(NOW), lastError: null, skipped: null });
  });

  it('leaves the month to the purchase valuation the host recorded on the purchase day', async () => {
    const h = harness();
    h.configure([corsa]);
    h.host.assets = [boughtInDecember('asset-1')];
    h.host.history.set('asset-1', [quote('2026-12-15T12:00:00.000Z')]);
    h.request.enqueue(references());

    const outcome = await h.runner.run({ kind: 'manual' });

    expect(h.request.urls).toEqual([REFERENCES_URL]);
    expect(h.host.quoteUpdates).toEqual([]);
    expect(outcome).toMatchObject({
      status: 'ran',
      result: {
        ok: true,
        outcomes: [{ assetId: 'asset-1', status: 'skipped', reason: 'MANUAL_QUOTE_PRESERVED', quoteDate: '2026-12-15' }],
      },
    });
    expect(h.state()).toMatchObject({
      lastSuccessfulCheckAt: iso(NOW),
      vehicles: {
        'asset-1': {
          lastError: null,
          skipped: { referenceKey: '2026-12', reason: 'MANUAL_QUOTE_PRESERVED', quoteDate: '2026-12-15' },
        },
      },
    });
  });

  it('does not look at a skipped month again on an automatic trigger', async () => {
    const h = harness();
    h.configure([corsa]);
    h.host.assets = [boughtInDecember('asset-1')];
    h.host.history.set('asset-1', [quote('2026-12-15T12:00:00.000Z')]);
    h.request.enqueue(references()).enqueue(references());
    await h.runner.run({ kind: 'manual' });

    h.advance(25 * HOUR);
    const outcome = await h.runner.run({ kind: 'startup' });

    expect(outcome).toMatchObject({ status: 'ran', result: { ok: true, outcomes: [{ status: 'not_attempted' }] } });
    expect(h.request.urls).toEqual([REFERENCES_URL, REFERENCES_URL]);
    expect(h.host.historyReads).toEqual(['asset-1']);
  });

  it('re-evaluates a skipped month on the button, and writes once the purchase valuation is gone', async () => {
    const h = harness();
    h.configure([corsa]);
    h.host.assets = [boughtInDecember('asset-1')];
    h.host.history.set('asset-1', [quote('2026-12-15T12:00:00.000Z')]);
    h.request.enqueue(references()).enqueue(references()).enqueue(references()).enqueue(corsaPrice());
    await h.runner.run({ kind: 'manual' });

    const kept = await h.runner.run({ kind: 'manual' });
    expect(kept).toMatchObject({ result: { outcomes: [{ status: 'skipped' }] } });
    expect(h.host.quoteUpdates).toEqual([]);

    h.advance(HOUR);
    h.host.history.set('asset-1', []);
    const cleared = await h.runner.run({ kind: 'manual' });
    expect(cleared).toMatchObject({ result: { outcomes: [{ status: 'written' }] } });
    expect(h.host.quoteUpdates).toHaveLength(1);
    expect(h.state().vehicles['asset-1']).toEqual({ lastSyncedAt: iso(NOW + HOUR), lastError: null, skipped: null });
  });

  it('never dates a quote before the purchase', async () => {
    const h = harness();
    h.configure([corsa]);
    h.host.assets = [asset('asset-1', { purchaseDate: '2026-12-15' })];
    h.request.enqueue(references()).enqueue(corsaPrice());

    await h.runner.run({ kind: 'manual' });

    expect(h.host.quoteUpdates[0].quote.timestamp).toBe('2026-12-15T12:00:00.000Z');
  });

  it('blocks a vehicle without a purchase date until the user completes it', async () => {
    const h = harness();
    h.configure([corsa]);
    h.host.assets = [asset('asset-1', { purchaseDate: null })];
    h.request.enqueue(references()).enqueue(references()).enqueue(references());

    await h.runner.run({ kind: 'manual' });
    expect(h.request.urls).toEqual([REFERENCES_URL]);
    expect(h.state().vehicles['asset-1'].lastError).toMatchObject({ code: 'MISSING_PURCHASE_DATE' });

    h.advance(25 * HOUR);
    await h.runner.run({ kind: 'startup' });
    expect(h.host.historyReads).toEqual(['asset-1']);

    await h.runner.run({ kind: 'manual' });
    expect(h.host.historyReads).toEqual(['asset-1', 'asset-1']);
  });

  it('keeps going when one vehicle fails, and records the failure', async () => {
    const h = harness();
    h.configure([corsa, suv]);
    h.host.assets = [asset('asset-1'), asset('asset-2')];
    h.request
      .enqueue(references())
      .enqueue({ status: 404, headers: {}, body: sample('error-404-fuel-not-found.json') })
      .enqueue(suvPrice());

    const outcome = await h.runner.run({ kind: 'startup' });

    expect(h.host.quoteUpdates.map(({ assetId }) => assetId)).toEqual(['asset-2']);
    expect(h.state()).toMatchObject({
      lastSuccessfulCheckAt: iso(NOW),
      vehicles: {
        'asset-1': { lastError: { code: 'PRICE_NOT_FOUND' } },
        'asset-2': { lastSyncedAt: iso(NOW), lastError: null },
      },
    });
    expect(outcome).toMatchObject({
      result: {
        outcomes: [
          { assetId: 'asset-1', status: 'error', error: { code: 'PRICE_NOT_FOUND' } },
          { assetId: 'asset-2', status: 'written' },
        ],
      },
    });
  });

  it('treats a failed price request as retryable and keeps what was there', async () => {
    const h = harness();
    h.configure([corsa]);
    h.host.assets = [asset('asset-1')];
    h.request.enqueue(references()).enqueue({ rejects: new Error('request timed out') });

    await h.runner.run({ kind: 'startup' });

    expect(h.host.quoteUpdates).toEqual([]);
    expect(h.state()).toMatchObject({
      lastSuccessfulCheckAt: null,
      softRetryNotBefore: iso(NOW + 30 * MINUTE),
      lastRunError: null,
      vehicles: { 'asset-1': { lastError: { code: 'NETWORK_ERROR', message: expect.stringContaining('timed out') } } },
    });
  });

  it('retries a failed check only after the soft wait', async () => {
    const h = harness();
    h.configure([corsa]);
    h.host.assets = [asset('asset-1')];
    h.request
      .enqueue(references())
      .enqueue({ rejects: new Error('request timed out') })
      .enqueue(references())
      .enqueue(corsaPrice());
    await h.runner.run({ kind: 'startup' });

    h.advance(29 * MINUTE);
    expect(await h.runner.run({ kind: 'page' })).toEqual({ status: 'skipped', reason: 'soft_retry_wait' });
    expect(h.request.urls).toHaveLength(2);

    h.advance(2 * MINUTE);
    await h.runner.run({ kind: 'page' });
    expect(h.request.urls).toHaveLength(4);
    expect(h.state()).toMatchObject({
      lastSuccessfulCheckAt: iso(NOW + 31 * MINUTE),
      softRetryNotBefore: null,
      vehicles: { 'asset-1': { lastSyncedAt: iso(NOW + 31 * MINUTE), lastError: null } },
    });
  });

  it('waits for the rate limit on every trigger', async () => {
    const h = harness();
    h.configure([corsa]);
    h.host.assets = [asset('asset-1')];
    h.request
      .enqueue(references())
      .enqueue({ status: 429, headers: { 'x-ratelimit-reset': '3600' }, body: '' })
      .enqueue(references())
      .enqueue(corsaPrice());
    await h.runner.run({ kind: 'startup' });
    expect(h.state()).toMatchObject({ rateLimitUntil: iso(NOW + HOUR), lastSuccessfulCheckAt: null });

    h.advance(30 * MINUTE);
    expect(await h.runner.run({ kind: 'manual' })).toEqual({ status: 'skipped', reason: 'rate_limited' });
    expect(h.request.urls).toHaveLength(2);

    h.advance(31 * MINUTE);
    await h.runner.run({ kind: 'manual' });
    expect(h.request.urls).toHaveLength(4);
    expect(h.host.quoteUpdates).toHaveLength(1);
    expect(h.state().rateLimitUntil).toBeNull();
  });

  it('skips an automatic trigger inside the 24 hours of the last completed check', async () => {
    const h = harness();
    h.configure([corsa], { lastSuccessfulCheckAt: iso(NOW - HOUR) });
    h.host.assets = [asset('asset-1')];
    h.request.enqueue(references()).enqueue(corsaPrice());

    expect(await h.runner.run({ kind: 'startup' })).toEqual({ status: 'skipped', reason: 'checked_recently' });
    expect(h.request.urls).toEqual([]);

    expect((await h.runner.run({ kind: 'manual' })).status).toBe('ran');
    expect(h.request.urls).toHaveLength(2);
  });

  it('runs once when two triggers arrive together', async () => {
    const h = harness();
    h.configure([corsa]);
    h.host.assets = [asset('asset-1')];
    h.request.enqueue(references()).enqueue(corsaPrice());

    const [first, second] = await Promise.all([
      h.runner.run({ kind: 'startup' }),
      h.runner.run({ kind: 'page' }),
    ]);

    expect(h.request.urls).toEqual([REFERENCES_URL, CORSA_PRICE_URL]);
    expect(h.host.quoteUpdates).toHaveLength(1);
    expect(second).toEqual(first);
  });

  it('writes nothing once the addon has been disabled', async () => {
    const h = harness();
    h.configure([corsa]);
    h.host.assets = [asset('asset-1')];
    const syncBefore = h.host.stored.get('sync');
    h.request.enqueue(references());
    let release = (): void => {};
    h.request.enqueue(
      () =>
        new Promise((resolve) => {
          release = () => resolve(corsaPrice());
        }),
    );
    const controller = new AbortController();

    const pending = h.runner.run({ kind: 'startup' }, controller.signal);
    await until(() => h.request.calls.length === 2);
    controller.abort();
    release();

    expect(await pending).toEqual({ status: 'aborted' });
    expect(h.host.quoteUpdates).toEqual([]);
    expect(h.host.stored.get('sync')).toBe(syncBefore);
  });

  it('reports a host the user has not approved, and tries again next time', async () => {
    const h = harness();
    h.configure([corsa]);
    h.host.assets = [asset('asset-1')];
    h.request
      .enqueue({ rejects: { code: 'ADDON_HOST_NOT_APPROVED', message: 'not approved' } })
      .enqueue(references())
      .enqueue(corsaPrice());

    await h.runner.run({ kind: 'startup' });
    expect(h.state()).toMatchObject({
      lastSuccessfulCheckAt: null,
      softRetryNotBefore: null,
      lastRunError: { code: 'HOST_NOT_APPROVED' },
    });

    await h.runner.run({ kind: 'startup' });
    expect(h.request.urls).toHaveLength(3);
    expect(h.state()).toMatchObject({ lastSuccessfulCheckAt: iso(NOW), lastRunError: null });
  });

  it('reports an unreadable reference without touching any vehicle', async () => {
    const h = harness();
    h.configure([corsa]);
    h.host.assets = [asset('asset-1')];
    h.request.enqueueJson(200, []);

    await h.runner.run({ kind: 'startup' });

    expect(h.request.urls).toEqual([REFERENCES_URL]);
    expect(h.host.historyReads).toEqual([]);
    expect(h.state()).toMatchObject({
      lastSuccessfulCheckAt: null,
      lastRunError: { code: 'REFERENCES_UNREADABLE' },
    });
  });

  it('reports a failed holdings read as retryable', async () => {
    const h = harness();
    h.configure([corsa]);
    h.host.fail('assets', new Error('database is locked'));
    h.request.enqueue(references());

    await h.runner.run({ kind: 'startup' });

    expect(h.state()).toMatchObject({
      lastSuccessfulCheckAt: null,
      softRetryNotBefore: iso(NOW + 30 * MINUTE),
      lastRunError: { code: 'HOST_API_ERROR', message: expect.stringContaining('database is locked') },
    });
  });

  it('has nothing to do without vehicles', async () => {
    const h = harness();
    h.configure([]);

    expect(await h.runner.run({ kind: 'startup' })).toEqual({ status: 'skipped', reason: 'nothing_to_do' });
    expect(h.request.urls).toEqual([]);
    expect(h.host.stored.get('sync')).toBe(JSON.stringify(EMPTY_SYNC_STATE));
  });

  it('associates a vehicle, replacing the previous association, and syncs only that vehicle', async () => {
    const h = harness();
    const stale: VehicleConfig = { ...suv, assetId: 'asset-2', fuelLabel: 'Flex' };
    h.configure([corsa, stale], {
      lastSuccessfulCheckAt: iso(NOW - HOUR),
      vehicles: {
        'asset-1': { lastSyncedAt: iso(NOW - HOUR), lastError: null, skipped: null },
        'asset-2': { lastSyncedAt: null, lastError: { code: 'IDENTITY_MISMATCH', message: 'other car', at: iso(NOW) }, skipped: null },
      },
    });
    h.host.assets = [asset('asset-1'), asset('asset-2')];
    h.request.enqueue(references()).enqueue(suvPrice());

    const outcome = await h.runner.associate(suv);

    expect(h.vehicles()).toEqual([corsa, suv]);
    expect(h.host.historyReads).toEqual(['asset-2']);
    expect(h.host.quoteUpdates.map(({ assetId }) => assetId)).toEqual(['asset-2']);
    expect(outcome).toMatchObject({ status: 'ran', result: { ok: true, outcomes: [{ assetId: 'asset-2', status: 'written' }] } });
    expect(h.state()).toMatchObject({
      lastSuccessfulCheckAt: iso(NOW - HOUR),
      vehicles: {
        'asset-1': { lastSyncedAt: iso(NOW - HOUR) },
        'asset-2': { lastSyncedAt: iso(NOW), lastError: null, skipped: null },
      },
    });
  });

  it('waits for a run in progress before the sync of a new association', async () => {
    const h = harness();
    h.configure([corsa]);
    h.host.assets = [asset('asset-1'), asset('asset-2')];
    h.request.enqueue(references()).enqueue(corsaPrice()).enqueue(references()).enqueue(suvPrice());

    const first = h.runner.run({ kind: 'startup' });
    const association = h.runner.associate(suv);
    expect((await first).status).toBe('ran');
    expect((await association).status).toBe('ran');

    expect(h.host.quoteUpdates.map(({ assetId }) => assetId)).toEqual(['asset-1', 'asset-2']);
    expect(h.request.urls).toHaveLength(4);
  });

  it('fills the two months before the selected one for a vehicle bought long ago', async () => {
    const h = harness();
    h.configure([corsa]);
    h.host.assets = [boughtLongAgo('asset-1')];
    h.request
      .enqueue(references())
      .enqueue(corsaPrice())
      .enqueue(priceSample('cars-004278-1-years-2006-1-reference-339.json'))
      .enqueue(priceSample('cars-004278-1-years-2006-1-reference-338.json'));

    const outcome = await h.runner.run({ kind: 'startup' });

    expect(h.request.urls).toEqual([REFERENCES_URL, CORSA_PRICE_URL, corsaPriceUrl('339'), corsaPriceUrl('338')]);
    expect(h.host.quoteUpdates.map(({ quote }) => [quote.timestamp, quote.close])).toEqual([
      ['2026-12-01T12:00:00.000Z', 17199],
      ['2026-11-01T12:00:00.000Z', 17322],
      ['2026-10-01T12:00:00.000Z', 17480],
    ]);
    expect(outcome).toMatchObject({
      status: 'ran',
      result: { ok: true, outcomes: [{ assetId: 'asset-1', status: 'written' }] },
    });
    expect(h.state().vehicles['asset-1']).toEqual({ lastSyncedAt: iso(NOW), lastError: null, skipped: null });
  });

  it('does not ask again for an earlier month that is already recorded', async () => {
    const h = harness();
    h.configure([corsa]);
    h.host.assets = [boughtLongAgo('asset-1')];
    h.host.history.set('asset-1', [quote('2026-11-01T12:00:00.000Z'), quote('2026-12-01T12:00:00.000Z')]);
    h.request.enqueue(references()).enqueue(priceSample('cars-004278-1-years-2006-1-reference-338.json'));

    await h.runner.run({ kind: 'startup' });

    expect(h.request.urls).toEqual([REFERENCES_URL, corsaPriceUrl('338')]);
    expect(h.host.quoteUpdates.map(({ quote }) => quote.timestamp)).toEqual(['2026-10-01T12:00:00.000Z']);
    expect(h.state().vehicles['asset-1']).toEqual({ lastSyncedAt: iso(NOW), lastError: null, skipped: null });
  });

  it('stops at the purchase: an earlier month is dated on the purchase day, and none before it', async () => {
    const h = harness();
    h.configure([corsa]);
    h.host.assets = [asset('asset-1', { purchaseDate: '2026-11-20' })];
    h.request.enqueue(references()).enqueue(corsaPrice()).enqueue(priceSample('cars-004278-1-years-2006-1-reference-339.json'));

    await h.runner.run({ kind: 'startup' });

    expect(h.request.urls).toEqual([REFERENCES_URL, CORSA_PRICE_URL, corsaPriceUrl('339')]);
    expect(h.host.quoteUpdates.map(({ quote }) => quote.timestamp)).toEqual([
      '2026-12-01T12:00:00.000Z',
      '2026-11-20T12:00:00.000Z',
    ]);
  });

  it('leaves an earlier month to the purchase valuation, without recording a skipped month', async () => {
    const h = harness();
    h.configure([corsa]);
    h.host.assets = [asset('asset-1', { purchaseDate: '2026-10-15', purchasePrice: '1' })];
    h.host.history.set('asset-1', [quote('2026-10-15T12:00:00.000Z')]);
    h.request.enqueue(references()).enqueue(corsaPrice()).enqueue(priceSample('cars-004278-1-years-2006-1-reference-339.json'));

    await h.runner.run({ kind: 'startup' });

    expect(h.request.urls).toEqual([REFERENCES_URL, CORSA_PRICE_URL, corsaPriceUrl('339')]);
    expect(h.state().vehicles['asset-1']).toEqual({ lastSyncedAt: iso(NOW), lastError: null, skipped: null });
  });

  it('gives up on an earlier month the API refuses, without failing the vehicle', async () => {
    const h = harness();
    h.configure([corsa]);
    h.host.assets = [boughtLongAgo('asset-1')];
    h.request
      .enqueue(references())
      .enqueue(corsaPrice())
      .enqueue({ status: 402, headers: {}, body: sample('error-402-extended-history.json') });

    const outcome = await h.runner.run({ kind: 'startup' });

    expect(h.request.urls).toEqual([REFERENCES_URL, CORSA_PRICE_URL, corsaPriceUrl('339')]);
    expect(h.host.quoteUpdates).toHaveLength(1);
    expect(outcome).toMatchObject({
      status: 'ran',
      result: { ok: true, outcomes: [{ assetId: 'asset-1', status: 'written' }] },
    });
    expect(h.state().vehicles['asset-1']).toEqual({ lastSyncedAt: iso(NOW), lastError: null, skipped: null });
  });

  it('stops spending the quota when the rate limit hits on an earlier month', async () => {
    const h = harness();
    h.configure([corsa, suv]);
    h.host.assets = [boughtLongAgo('asset-1'), boughtLongAgo('asset-2')];
    h.request
      .enqueue(references())
      .enqueue(corsaPrice())
      .enqueue({ status: 429, headers: { 'x-ratelimit-reset': '3600' }, body: '' });

    const outcome = await h.runner.run({ kind: 'startup' });

    expect(h.request.urls).toEqual([REFERENCES_URL, CORSA_PRICE_URL, corsaPriceUrl('339')]);
    expect(h.state()).toMatchObject({ rateLimitUntil: iso(NOW + HOUR) });
    expect(h.state().vehicles['asset-2']).toEqual({ lastSyncedAt: null, lastError: null, skipped: null });
    expect(outcome).toMatchObject({ status: 'ran', result: { rateLimitUntil: iso(NOW + HOUR) } });
  });

  it('gives up on an earlier month whose price is for another month, without failing the vehicle', async () => {
    const h = harness();
    h.configure([corsa]);
    h.host.assets = [boughtLongAgo('asset-1')];
    // November's URL answered with December's price: the cache lag of a month rollover.
    h.request.enqueue(references()).enqueue(corsaPrice()).enqueue(corsaPrice());

    await h.runner.run({ kind: 'startup' });

    expect(h.request.urls).toEqual([REFERENCES_URL, CORSA_PRICE_URL, corsaPriceUrl('339')]);
    expect(h.host.quoteUpdates).toHaveLength(1);
    expect(h.state().vehicles['asset-1']).toEqual({ lastSyncedAt: iso(NOW), lastError: null, skipped: null });
  });

  it('keeps the vehicle clean when the host refuses an earlier month', async () => {
    const h = harness();
    h.configure([corsa]);
    h.host.assets = [boughtLongAgo('asset-1')];
    h.request.enqueue(references()).enqueue(corsaPrice());
    // The host starts refusing writes while November's price is in flight: December made it, November does not.
    h.request.enqueue(
      () =>
        new Promise((resolve) => {
          h.host.fail('updateQuote', new Error('database is locked'));
          resolve(priceSample('cars-004278-1-years-2006-1-reference-339.json'));
        }),
    );

    const outcome = await h.runner.run({ kind: 'startup' });

    expect(h.request.urls).toEqual([REFERENCES_URL, CORSA_PRICE_URL, corsaPriceUrl('339')]);
    expect(h.host.quoteUpdates).toHaveLength(1);
    expect(outcome).toMatchObject({
      status: 'ran',
      result: { ok: true, outcomes: [{ assetId: 'asset-1', status: 'written' }] },
    });
    expect(h.state().vehicles['asset-1']).toEqual({ lastSyncedAt: iso(NOW), lastError: null, skipped: null });
  });

  it('writes nothing more once the addon has been disabled while filling an earlier month', async () => {
    const h = harness();
    h.configure([corsa]);
    h.host.assets = [boughtLongAgo('asset-1')];
    const syncBefore = h.host.stored.get('sync');
    h.request.enqueue(references()).enqueue(corsaPrice());
    let release = (): void => {};
    h.request.enqueue(
      () =>
        new Promise((resolve) => {
          release = () => resolve(priceSample('cars-004278-1-years-2006-1-reference-339.json'));
        }),
    );
    const controller = new AbortController();

    const pending = h.runner.run({ kind: 'startup' }, controller.signal);
    await until(() => h.request.calls.length === 3);
    controller.abort();
    release();

    expect(await pending).toEqual({ status: 'aborted' });
    expect(h.host.quoteUpdates.map(({ quote }) => quote.timestamp)).toEqual(['2026-12-01T12:00:00.000Z']);
    expect(h.host.stored.get('sync')).toBe(syncBefore);
  });
});
