import type { AddonContext, AlternativeAssetHolding, Quote } from '@wealthfolio/addon-sdk';
import { describeValue, isRecord } from '../guards';
import { normalizeFipeCode, type VehicleType } from '../fipe/rules';
import {
  EMPTY_SYNC_STATE,
  EMPTY_VEHICLE_STATE,
  type SkippedReason,
  type SkippedReference,
  type SyncError,
  type SyncErrorCode,
  type SyncState,
  type VehicleConfig,
  type VehicleSyncState,
} from '../sync/plan';

/** The slice of the host API the addon uses, as narrow as the port needs, so a test can fake it whole. */
export type HostApi = Pick<AddonContext['api'], 'alternativeAssets' | 'quotes' | 'storage' | 'logger' | 'network'>;

/** The two keys of the addon storage. */
export const VEHICLES_KEY = 'vehicles';
export const SYNC_KEY = 'sync';

type Warn = (message: string) => void;

/** A host call that rejected. Retryable: nothing was written. */
export class HostApiError extends Error {
  readonly code = 'HOST_API_ERROR';

  constructor(message: string) {
    super(message);
    this.name = 'HostApiError';
  }
}

export interface HostPort {
  /** Every alternative asset; the plan keeps the vehicles. */
  listVehicles(): Promise<AlternativeAssetHolding[]>;
  getHistory(assetId: string): Promise<Quote[]>;
  updateQuote(assetId: string, quote: Quote): Promise<void>;
  getVehicles(): Promise<VehicleConfig[]>;
  setVehicles(configs: VehicleConfig[]): Promise<void>;
  getSync(): Promise<SyncState>;
  setSync(state: SyncState): Promise<void>;
  /** The hosts the user approved for network calls. */
  getApprovedHosts(): Promise<string[]>;
  log: HostApi['logger'];
}

const isInstant = (value: unknown): value is string =>
  typeof value === 'string' && !Number.isNaN(Date.parse(value));

const isDay = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);

const SKIPPED_REASONS: readonly SkippedReason[] = ['MANUAL_QUOTE_PRESERVED', 'QUOTE_DATE_COLLISION'];
const VEHICLE_TYPES: readonly VehicleType[] = ['cars'];

const parseJson = (raw: string | null, key: string, warn: Warn): unknown => {
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    warn(`stored ${key} is not JSON; starting empty`);
    return null;
  }
};

function toVehicleConfig(entry: unknown): VehicleConfig | null {
  if (!isRecord(entry)) return null;
  const { assetId, vehicleType, fipeCode, yearId, fuelLabel } = entry;
  if (typeof assetId !== 'string' || !assetId) return null;
  if (typeof vehicleType !== 'string' || !VEHICLE_TYPES.includes(vehicleType as VehicleType)) return null;
  if (typeof fipeCode !== 'string' || normalizeFipeCode(fipeCode) !== fipeCode) return null;
  if (typeof yearId !== 'string' || !/^\d+-\d+$/.test(yearId)) return null;
  if (typeof fuelLabel !== 'string' || !fuelLabel.trim()) return null;
  return { assetId, vehicleType: vehicleType as VehicleType, fipeCode, yearId, fuelLabel };
}

/** The stored vehicle configurations; an entry that is not whole is dropped with a warning. */
export function parseVehicleConfigs(raw: string | null, warn: Warn = () => {}): VehicleConfig[] {
  const parsed = parseJson(raw, VEHICLES_KEY, warn);
  if (parsed === null) return [];
  if (!Array.isArray(parsed)) {
    warn(`stored ${VEHICLES_KEY} is not a list; starting empty`);
    return [];
  }
  const configs: VehicleConfig[] = [];
  parsed.forEach((entry: unknown, index: number) => {
    const config = toVehicleConfig(entry);
    if (config) configs.push(config);
    else warn(`stored ${VEHICLES_KEY}[${index}] is not a vehicle configuration; dropped`);
  });
  return configs;
}

const emptyState = (): SyncState => ({ ...EMPTY_SYNC_STATE, vehicles: {} });

function instant(value: unknown, path: string, warn: Warn): string | null {
  if (value === undefined || value === null) return null;
  if (isInstant(value)) return value;
  warn(`stored ${path} is not an instant; reset`);
  return null;
}

function toSyncError(value: unknown, path: string, warn: Warn): SyncError | null {
  if (value === undefined || value === null) return null;
  if (isRecord(value) && typeof value.code === 'string' && value.code && isInstant(value.at)) {
    return {
      code: value.code as SyncErrorCode,
      message: typeof value.message === 'string' ? value.message : '',
      at: value.at,
    };
  }
  warn(`stored ${path} is not a sync error; reset`);
  return null;
}

function toSkipped(value: unknown, path: string, warn: Warn): SkippedReference | null {
  if (value === undefined || value === null) return null;
  if (
    isRecord(value) &&
    typeof value.referenceKey === 'string' &&
    SKIPPED_REASONS.includes(value.reason as SkippedReason) &&
    isDay(value.quoteDate) &&
    isInstant(value.at)
  ) {
    return {
      referenceKey: value.referenceKey,
      reason: value.reason as SkippedReason,
      quoteDate: value.quoteDate,
      at: value.at,
    };
  }
  warn(`stored ${path} is not a skipped reference; reset`);
  return null;
}

function toVehicleState(value: unknown, path: string, warn: Warn): VehicleSyncState {
  if (!isRecord(value)) {
    warn(`stored ${path} is not a vehicle state; reset`);
    return { ...EMPTY_VEHICLE_STATE };
  }
  return {
    lastSyncedAt: instant(value.lastSyncedAt, `${path}.lastSyncedAt`, warn),
    lastError: toSyncError(value.lastError, `${path}.lastError`, warn),
    skipped: toSkipped(value.skipped, `${path}.skipped`, warn),
  };
}

function toVehiclesState(value: unknown, warn: Warn): Record<string, VehicleSyncState> {
  const vehicles: Record<string, VehicleSyncState> = {};
  if (value === undefined || value === null) return vehicles;
  if (!isRecord(value)) {
    warn('stored sync.vehicles is not an object; reset');
    return vehicles;
  }
  for (const [assetId, entry] of Object.entries(value)) {
    vehicles[assetId] = toVehicleState(entry, `sync.vehicles[${assetId}]`, warn);
  }
  return vehicles;
}

function toReference(value: unknown, warn: Warn): SyncState['selectedReference'] {
  if (value === undefined || value === null) return null;
  if (
    isRecord(value) &&
    typeof value.code === 'string' &&
    typeof value.year === 'number' &&
    typeof value.month === 'number' &&
    Number.isInteger(value.year) &&
    Number.isInteger(value.month) &&
    value.month >= 1 &&
    value.month <= 12
  ) {
    return { code: value.code, year: value.year, month: value.month, key: `${value.year}-${String(value.month).padStart(2, '0')}` };
  }
  warn('stored sync.selectedReference is not a reference; reset');
  return null;
}

/**
 * The stored sync state with every missing field defaulted and every
 * malformed field reset. A corrupt value must never block a check nor make
 * it write twice: the decision to write always comes from the host history.
 */
export function parseSyncState(raw: string | null, warn: Warn = () => {}): SyncState {
  const parsed = parseJson(raw, SYNC_KEY, warn);
  if (parsed === null) return emptyState();
  if (!isRecord(parsed)) {
    warn(`stored ${SYNC_KEY} is not an object; starting empty`);
    return emptyState();
  }
  return {
    lastSuccessfulCheckAt: instant(parsed.lastSuccessfulCheckAt, 'sync.lastSuccessfulCheckAt', warn),
    lastAttemptAt: instant(parsed.lastAttemptAt, 'sync.lastAttemptAt', warn),
    softRetryNotBefore: instant(parsed.softRetryNotBefore, 'sync.softRetryNotBefore', warn),
    rateLimitUntil: instant(parsed.rateLimitUntil, 'sync.rateLimitUntil', warn),
    selectedReference: toReference(parsed.selectedReference, warn),
    lastRunError: toSyncError(parsed.lastRunError, 'sync.lastRunError', warn),
    vehicles: toVehiclesState(parsed.vehicles, warn),
  };
}

/**
 * The addon's port of the host. Every call is guarded into a HostApiError,
 * and the two stored documents are parsed on the way in.
 */
export function createHostPort(api: HostApi): HostPort {
  const guard = async <T>(operation: string, run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (error) {
      throw new HostApiError(`${operation} failed: ${describeValue(error)}`);
    }
  };
  const warn = (message: string) => api.logger.warn(message);
  return {
    listVehicles: () => guard('alternativeAssets.getAll', () => api.alternativeAssets.getAll()),
    getHistory: (assetId) => guard(`quotes.getHistory(${assetId})`, () => api.quotes.getHistory(assetId)),
    updateQuote: (assetId, quote) =>
      guard(`quotes.update(${assetId}, ${quote.timestamp})`, () => api.quotes.update(assetId, quote)),
    getVehicles: async () =>
      parseVehicleConfigs(
        await guard(`storage.get(${VEHICLES_KEY})`, () => api.storage.get(VEHICLES_KEY)),
        warn,
      ),
    setVehicles: (configs) =>
      guard(`storage.set(${VEHICLES_KEY})`, () => api.storage.set(VEHICLES_KEY, JSON.stringify(configs))),
    getSync: async () =>
      parseSyncState(await guard(`storage.get(${SYNC_KEY})`, () => api.storage.get(SYNC_KEY)), warn),
    setSync: (state) =>
      guard(`storage.set(${SYNC_KEY})`, () => api.storage.set(SYNC_KEY, JSON.stringify(state))),
    getApprovedHosts: () => guard('network.getApprovedHosts', () => api.network.getApprovedHosts()),
    log: api.logger,
  };
}
