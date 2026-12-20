import type { AlternativeAssetHolding, NetworkRequest, NetworkResponse, Quote } from '@wealthfolio/addon-sdk';
import type { HostApi } from '../wf/port';

/** The host operations a test can make fail on demand. */
export type FakeOperation = 'assets' | 'getHistory' | 'updateQuote' | 'storageGet' | 'storageSet' | 'approvedHosts';

export interface FakeLog {
  level: 'error' | 'info' | 'warn' | 'trace' | 'debug';
  message: string;
}

const sameDay = (a: Quote, b: Quote): boolean => a.timestamp.slice(0, 10) === b.timestamp.slice(0, 10);

/**
 * A fake of the host API slice the port uses, with in-memory data and
 * on-demand failures. It never answers network.request: the FipeAPI adapter
 * takes its transport separately, through FakeRequest.
 */
export class FakeHostApi implements HostApi {
  readonly stored = new Map<string, string>();
  assets: AlternativeAssetHolding[] = [];
  readonly history = new Map<string, Quote[]>();
  readonly quoteUpdates: Array<{ assetId: string; quote: Quote }> = [];
  readonly historyReads: string[] = [];
  readonly logs: FakeLog[] = [];
  approvedHosts: string[] = [];

  private readonly failures = new Map<FakeOperation, Error>();

  /** Makes the operation reject with `error` from now on. */
  fail(operation: FakeOperation, error: Error): this {
    this.failures.set(operation, error);
    return this;
  }

  private check(operation: FakeOperation): void {
    const error = this.failures.get(operation);
    if (error) throw error;
  }

  private log(level: FakeLog['level'], message: string): void {
    this.logs.push({ level, message });
  }

  readonly alternativeAssets = {
    getAll: async (): Promise<AlternativeAssetHolding[]> => {
      this.check('assets');
      return this.assets;
    },
  };

  readonly quotes = {
    getHistory: async (assetId: string): Promise<Quote[]> => {
      this.check('getHistory');
      this.historyReads.push(assetId);
      return this.history.get(assetId) ?? [];
    },
    update: async (assetId: string, quote: Quote): Promise<void> => {
      this.check('updateQuote');
      this.quoteUpdates.push({ assetId, quote });
      // The host upserts by asset, UTC day and data source.
      const others = (this.history.get(assetId) ?? []).filter(
        (existing) => !(sameDay(existing, quote) && existing.dataSource === quote.dataSource),
      );
      this.history.set(assetId, [...others, quote]);
    },
  };

  readonly storage = {
    get: async (key: string): Promise<string | null> => {
      this.check('storageGet');
      return this.stored.get(key) ?? null;
    },
    set: async (key: string, value: string): Promise<void> => {
      this.check('storageSet');
      this.stored.set(key, value);
    },
    delete: async (key: string): Promise<void> => {
      this.check('storageSet');
      this.stored.delete(key);
    },
  };

  readonly logger = {
    error: (message: string) => this.log('error', message),
    info: (message: string) => this.log('info', message),
    warn: (message: string) => this.log('warn', message),
    trace: (message: string) => this.log('trace', message),
    debug: (message: string) => this.log('debug', message),
  };

  readonly network = {
    request: async (_request: NetworkRequest): Promise<NetworkResponse> => {
      throw new Error('FakeHostApi: network.request is not scripted; inject a FakeRequest instead');
    },
    getApprovedHosts: async (): Promise<string[]> => {
      this.check('approvedHosts');
      return this.approvedHosts;
    },
  };
}
