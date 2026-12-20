import type { AlternativeAssetHolding, Quote } from '@wealthfolio/addon-sdk';
import { describe, expect, it } from 'bun:test';
import { FakeHostApi } from './fakeHostApi';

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

const quote = (id: string, timestamp: string): Quote => ({
  id,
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
  notes: null,
});

const outcome = async (promise: Promise<unknown>): Promise<unknown> => {
  try {
    await promise;
    return 'resolved';
  } catch (error) {
    return error;
  }
};

describe('FakeHostApi', () => {
  it('serves the assets it was given', async () => {
    const host = new FakeHostApi();
    host.assets = [asset];
    expect(await host.alternativeAssets.getAll()).toEqual([asset]);
  });

  it('records quote updates and upserts them into the history by day and source, like the host', async () => {
    const host = new FakeHostApi();
    await host.quotes.update('asset-1', quote('q1', '2026-12-01T12:00:00.000Z'));
    await host.quotes.update('asset-1', quote('q2', '2026-12-01T15:00:00.000Z'));
    await host.quotes.update('asset-1', quote('q3', '2026-12-02T12:00:00.000Z'));
    expect(host.quoteUpdates.map(({ quote: { id } }) => id)).toEqual(['q1', 'q2', 'q3']);
    expect((await host.quotes.getHistory('asset-1')).map(({ id }) => id)).toEqual(['q2', 'q3']);
    expect(await host.quotes.getHistory('asset-2')).toEqual([]);
  });

  it('keeps storage as strings under keys', async () => {
    const host = new FakeHostApi();
    expect(await host.storage.get('missing')).toBeNull();
    await host.storage.set('k', 'v');
    expect(await host.storage.get('k')).toBe('v');
    await host.storage.delete('k');
    expect(await host.storage.get('k')).toBeNull();
  });

  it('logs every level with its message', () => {
    const host = new FakeHostApi();
    host.logger.error('e');
    host.logger.warn('w');
    host.logger.info('i');
    host.logger.debug('d');
    host.logger.trace('t');
    expect(host.logs).toEqual([
      { level: 'error', message: 'e' },
      { level: 'warn', message: 'w' },
      { level: 'info', message: 'i' },
      { level: 'debug', message: 'd' },
      { level: 'trace', message: 't' },
    ]);
  });

  it('answers the approved hosts it was given', async () => {
    const host = new FakeHostApi();
    host.approvedHosts = ['fipe.parallelum.com.br'];
    expect(await host.network.getApprovedHosts()).toEqual(['fipe.parallelum.com.br']);
  });

  it('fails an operation on demand and keeps failing until told otherwise', async () => {
    const host = new FakeHostApi();
    host.fail('storageSet', new Error('quota exceeded'));
    expect(await outcome(host.storage.set('k', 'v'))).toMatchObject({ message: 'quota exceeded' });
    expect(await outcome(host.storage.set('k', 'v'))).toBeInstanceOf(Error);
    expect(host.stored.size).toBe(0);
  });

  it('never answers network.request on its own', async () => {
    expect(await outcome(new FakeHostApi().network.request({ url: 'https://fipe.parallelum.com.br' }))).toBeInstanceOf(
      Error,
    );
  });

  it('records which histories were read', async () => {
    const host = new FakeHostApi();
    await host.quotes.getHistory('asset-1');
    await host.quotes.getHistory('asset-2');
    expect(host.historyReads).toEqual(['asset-1', 'asset-2']);
  });
});
