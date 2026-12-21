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

export const DEFAULT_TERMS: SupplyTerms = { packSize: 1, leadTimeDays: DEFAULT_LEAD_TIME_DAYS };

export function coverUnits(unitsUsed: number, leadTimeDays: number): number {
  return Math.ceil((unitsUsed * (leadTimeDays + SAFETY_DAYS)) / USAGE_WINDOW_DAYS);
}

export function suggestQuantity(demand: Demand, terms: SupplyTerms): number {
  const target = demand.reorderPoint + coverUnits(demand.unitsUsed, terms.leadTimeDays);
  const shortfall = Math.max(target - demand.quantity, 1);
  return Math.ceil(shortfall / terms.packSize) * terms.packSize;
}
