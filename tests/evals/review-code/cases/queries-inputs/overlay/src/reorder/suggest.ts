export const USAGE_WINDOW_DAYS = 28;
export const SAFETY_DAYS = 3;
export const DEFAULT_LEAD_TIME_DAYS = 7;

export interface SupplyTerms {
  readonly packSize: number;
  readonly leadTimeDays: number;
}

export interface Demand {
  readonly quantity: number;
  readonly reorderPoint: number;
  readonly unitsUsed: number;
}

export const SINGLE_UNIT_TERMS: SupplyTerms = { packSize: 1, leadTimeDays: DEFAULT_LEAD_TIME_DAYS };

export function coverUnits(unitsUsed: number, leadTimeDays: number): number {
  const dailyUse = unitsUsed / USAGE_WINDOW_DAYS;
  return Math.ceil(dailyUse * (leadTimeDays + SAFETY_DAYS));
}

export function suggestQuantity(demand: Demand, terms: SupplyTerms): number {
  const target = demand.reorderPoint + coverUnits(demand.unitsUsed, terms.leadTimeDays);
  const shortfall = Math.max(target - demand.quantity, 0);
  const packs = Math.max(Math.ceil(shortfall / terms.packSize), 1);
  return packs * terms.packSize;
}
