/**
 * Digital Capacity Inventory Engine (Moving Weighted Average + Deficit Isolation).
 *
 * Strict invariants:
 * 1. Physical stock (availableGb) NEVER goes negative.
 * 2. Deficit (deficitGb) is strictly isolated from physical stock and NEVER corrupts avgCostPerGb.
 * 3. Buying capacity first covers existing deficit, then adds the remainder to physical stock
 *    and recalculates the Moving Weighted Average cost.
 */

import { assertNonNegative, assertPositive, roundCost, roundMoney, roundQty } from './money.ts';

export interface CapacityState {
  availableGb: number;
  avgCostPerGb: number;
  totalValue: number;
  deficitGb: number;
  deficitAvgCost: number;
}

export interface CapacityPurchaseResult {
  newState: CapacityState;
  coveredDeficitGb: number;
  addedToStockGb: number;
  purchaseTotalCost: number;
  coveredDeficitLiabilityValue: number;
  deficitCostVariance: number;
  stockValueAdded: number;
}

export interface CapacitySaleResult {
  newState: CapacityState;
  fromStockGb: number;
  deficitCreatedGb: number;
  unitCostUsed: number;
  stockCostOut: number;
  deficitCostBooked: number;
  totalCostOfSale: number;
}

export interface CapacityReturnInResult {
  newState: CapacityState;
  coveredDeficitGb: number;
  addedToStockGb: number;
  totalValueRestored: number;
}

export interface CapacityHistoryEvent {
  type: 'PURCHASE' | 'SALE' | 'SALE_RETURN' | 'PURCHASE_RETURN';
  qtyGb: number;
  unitCost?: number;
  fallbackCost?: number;
}

export function createInitialCapacityState(): CapacityState {
  return {
    availableGb: 0,
    avgCostPerGb: 0,
    totalValue: 0,
    deficitGb: 0,
    deficitAvgCost: 0,
  };
}

export function applyCapacityPurchase(
  state: CapacityState,
  qtyGbInput: number,
  unitCostInput: number
): CapacityPurchaseResult {
  const qtyGb = roundQty(assertPositive(qtyGbInput, 'كمية السعة المشتراة'));
  const unitCost = roundCost(assertNonNegative(unitCostInput, 'تكلفة الجيجابايت'));
  const purchaseTotalCost = roundMoney(qtyGb * unitCost);

  let remainingDeficit = roundQty(state.deficitGb);
  const coveredDeficitGb = roundQty(Math.min(remainingDeficit, qtyGb));
  const addedToStockGb = roundQty(qtyGb - coveredDeficitGb);

  // Liability value relieved for covered deficit
  const coveredDeficitLiabilityValue = roundMoney(coveredDeficitGb * state.deficitAvgCost);
  const actualCostOfCoveredDeficit = roundMoney(coveredDeficitGb * unitCost);
  // Variance = actual purchase cost - previously booked deficit estimate
  const deficitCostVariance = roundMoney(actualCostOfCoveredDeficit - coveredDeficitLiabilityValue);

  remainingDeficit = roundQty(remainingDeficit - coveredDeficitGb);
  const newDeficitAvgCost = remainingDeficit > 0 ? state.deficitAvgCost : 0;

  // Moving Weighted Average on the remainder entering physical stock
  let newAvailableGb = roundQty(state.availableGb);
  let newAvgCost = state.avgCostPerGb;
  let newTotalValue = roundMoney(state.totalValue);
  let stockValueAdded = 0;

  if (addedToStockGb > 0) {
    stockValueAdded = roundMoney(addedToStockGb * unitCost);
    const prevValue = roundMoney(state.availableGb * state.avgCostPerGb);
    newAvailableGb = roundQty(state.availableGb + addedToStockGb);
    newTotalValue = roundMoney(prevValue + stockValueAdded);
    newAvgCost = newAvailableGb > 0 ? roundCost(newTotalValue / newAvailableGb) : 0;
  }

  return {
    newState: {
      availableGb: newAvailableGb,
      avgCostPerGb: newAvgCost,
      totalValue: newTotalValue,
      deficitGb: remainingDeficit,
      deficitAvgCost: newDeficitAvgCost,
    },
    coveredDeficitGb,
    addedToStockGb,
    purchaseTotalCost,
    coveredDeficitLiabilityValue,
    deficitCostVariance,
    stockValueAdded,
  };
}

export function applyCapacitySale(
  state: CapacityState,
  qtyGbInput: number,
  allowDeficit: boolean,
  fallbackUnitCost = 0
): CapacitySaleResult {
  const qtyGb = roundQty(assertPositive(qtyGbInput, 'كمية السعة المباعة'));
  const available = roundQty(state.availableGb);

  if (qtyGb > available && !allowDeficit) {
    throw new Error(
      `مخزون السعة الرقمية غير كافٍ. المتاح حالياً: ${available} جيجابايت، والمطلوب: ${qtyGb} جيجابايت. (خيار البيع بالعجز معطّل في الإعدادات).`
    );
  }

  const fromStockGb = roundQty(Math.min(available, qtyGb));
  const deficitCreatedGb = roundQty(qtyGb - fromStockGb);

  // Unit cost used for stock deduction is always current avgCostPerGb
  const stockUnitCost = state.avgCostPerGb;
  const deficitUnitCost = state.avgCostPerGb > 0 ? state.avgCostPerGb : roundCost(Math.max(0, fallbackUnitCost));

  const newAvailableGb = roundQty(available - fromStockGb);
  const stockCostOut = roundMoney(fromStockGb * stockUnitCost);
  const deficitCostBooked = roundMoney(deficitCreatedGb * deficitUnitCost);
  const totalCostOfSale = roundMoney(stockCostOut + deficitCostBooked);

  // Avg cost does NOT change on sale (remains preserved if stock > 0, or retains last known reference cost if 0)
  const newTotalValue = newAvailableGb > 0 ? roundMoney(newAvailableGb * stockUnitCost) : 0;

  // Update deficit weighted avg separately without touching inventory avgCostPerGb
  let newDeficitGb = roundQty(state.deficitGb);
  let newDeficitAvgCost = state.deficitAvgCost;
  if (deficitCreatedGb > 0) {
    const prevDeficitVal = roundMoney(state.deficitGb * state.deficitAvgCost);
    newDeficitGb = roundQty(state.deficitGb + deficitCreatedGb);
    newDeficitAvgCost = newDeficitGb > 0 ? roundCost((prevDeficitVal + deficitCostBooked) / newDeficitGb) : 0;
  }

  return {
    newState: {
      availableGb: newAvailableGb,
      avgCostPerGb: state.avgCostPerGb,
      totalValue: newTotalValue,
      deficitGb: newDeficitGb,
      deficitAvgCost: newDeficitAvgCost,
    },
    fromStockGb,
    deficitCreatedGb,
    unitCostUsed: fromStockGb > 0 ? stockUnitCost : deficitUnitCost,
    stockCostOut,
    deficitCostBooked,
    totalCostOfSale,
  };
}

export function applyCapacityReturnIn(
  state: CapacityState,
  qtyGbInput: number,
  unitCostInput: number
): CapacityReturnInResult {
  const res = applyCapacityPurchase(state, qtyGbInput, unitCostInput);
  return {
    newState: res.newState,
    coveredDeficitGb: res.coveredDeficitGb,
    addedToStockGb: res.addedToStockGb,
    totalValueRestored: res.purchaseTotalCost,
  };
}

export function applyCapacityPurchaseReturn(
  state: CapacityState,
  qtyGbInput: number
): { newState: CapacityState; removedGb: number; removedCost: number } {
  const qtyGb = roundQty(assertPositive(qtyGbInput, 'كمية مرتجع شراء السعة'));
  if (qtyGb > state.availableGb) {
    throw new Error(
      `لا يمكن إرجاع ${qtyGb} جيجابايت للمورد لأن المخزون المتاح حالياً هو ${state.availableGb} جيجابايت فقط.`
    );
  }
  const newAvailableGb = roundQty(state.availableGb - qtyGb);
  const removedCost = roundMoney(qtyGb * state.avgCostPerGb);
  const newTotalValue = newAvailableGb > 0 ? roundMoney(newAvailableGb * state.avgCostPerGb) : 0;

  return {
    newState: {
      ...state,
      availableGb: newAvailableGb,
      totalValue: newTotalValue,
    },
    removedGb: qtyGb,
    removedCost,
  };
}

export function replayCapacityHistory(
  events: CapacityHistoryEvent[],
  allowDeficit: boolean
): CapacityState {
  let state = createInitialCapacityState();
  for (const ev of events) {
    if (ev.type === 'PURCHASE') {
      state = applyCapacityPurchase(state, ev.qtyGb, ev.unitCost ?? 0).newState;
    } else if (ev.type === 'SALE') {
      state = applyCapacitySale(state, ev.qtyGb, allowDeficit, ev.fallbackCost ?? 0).newState;
    } else if (ev.type === 'SALE_RETURN') {
      state = applyCapacityReturnIn(state, ev.qtyGb, ev.unitCost ?? state.avgCostPerGb).newState;
    } else if (ev.type === 'PURCHASE_RETURN') {
      state = applyCapacityPurchaseReturn(state, ev.qtyGb).newState;
    }
    if (state.availableGb < 0) {
      throw new Error('فشل التحقق من سلامة المخزون: لا يمكن أن يكون المخزون الفعلي سالباً.');
    }
  }
  return state;
}
