import type { AlternativeAssetHolding } from '@wealthfolio/addon-sdk';
import { describe, expect, it } from 'bun:test';
import type { VehicleConfig } from './sync/plan';
import { modelYearLabel, unassociatedAssets } from './view';

const asset = (id: string, overrides: Partial<AlternativeAssetHolding> = {}): AlternativeAssetHolding => ({
  id,
  kind: 'vehicle',
  name: `Vehicle ${id}`,
  symbol: id.toUpperCase(),
  currency: 'BRL',
  marketValue: '15000',
  purchaseDate: '2020-03-10',
  valuationDate: '2026-12-01',
  ...overrides,
});

describe('unassociatedAssets', () => {
  it('lists the vehicle assets in BRL that have no configuration yet', () => {
    const configs: VehicleConfig[] = [
      { assetId: 'a', vehicleType: 'cars', fipeCode: '004278-1', yearId: '2006-1', fuelLabel: 'Gasolina' },
    ];
    const assets = [asset('a'), asset('b'), asset('c', { kind: 'property' }), asset('d', { currency: 'USD' })];
    expect(unassociatedAssets(assets, configs).map(({ id }) => id)).toEqual(['b']);
  });
});

describe('modelYearLabel', () => {
  it('names the model year and the fuel, and the zero km entry as such', () => {
    expect(modelYearLabel('2006-1', 'Gasolina')).toBe('2006 · Gasolina');
    expect(modelYearLabel('32000-5', 'Flex')).toBe('Zero km · Flex');
  });
});
