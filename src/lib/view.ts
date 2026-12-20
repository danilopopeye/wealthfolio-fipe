import type { AlternativeAssetHolding } from '@wealthfolio/addon-sdk';
import { modelYearOf } from './fipe/rules';
import { isVehicleAsset, type VehicleConfig } from './sync/plan';

/** The model year the FIPE table uses for a vehicle that has never been registered. */
export const ZERO_KM_YEAR = 32000;

/** The vehicle assets in BRL that have no association yet, in the order the host lists them. */
export const unassociatedAssets = (
  assets: AlternativeAssetHolding[],
  configs: VehicleConfig[],
): AlternativeAssetHolding[] =>
  assets.filter((asset) => isVehicleAsset(asset) && !configs.some((config) => config.assetId === asset.id));

/** How a vehicle's FIPE year is shown: the model year and the fuel, the zero km entry by its name. */
export const modelYearLabel = (yearId: string, fuelLabel: string): string => {
  const year = modelYearOf(yearId);
  return year === ZERO_KM_YEAR ? `Zero km · ${fuelLabel}` : `${year} · ${fuelLabel}`;
};
