/**
 * Fixed Assets Depreciation Engine.
 * Supports Straight-Line (القسط الثابت) and Double Declining Balance (القسط المتناقص),
 * strictly preventing depreciation below salvage value.
 */

import { assertNonNegative, assertPositive, roundMoney } from './money.ts';

export type DepreciationMethod = 'STRAIGHT_LINE' | 'DECLINING_BALANCE';

export interface AssetDepreciationInput {
  cost: number;
  salvageValue: number;
  usefulLifeMonths: number;
  method: DepreciationMethod;
  accumulatedDepreciation: number;
}

export interface DepreciationCalculationResult {
  amount: number;
  accumulatedAfter: number;
  bookValueAfter: number;
  isFullyDepreciated: boolean;
}

export function calculateMonthlyDepreciation(input: AssetDepreciationInput): DepreciationCalculationResult {
  const cost = roundMoney(assertPositive(input.cost, 'تكلفة الأصل'));
  const salvageValue = roundMoney(assertNonNegative(input.salvageValue, 'القيمة المتبقية'));
  const usefulLifeMonths = Math.floor(assertPositive(input.usefulLifeMonths, 'العمر الإنتاجي بالأشهر'));
  const accumulated = roundMoney(assertNonNegative(input.accumulatedDepreciation, 'مجمع الإهلاك'));

  if (salvageValue >= cost) {
    throw new Error('يجب أن تكون القيمة المتبقية أقل من تكلفة الأصل.');
  }

  const depreciableBase = roundMoney(cost - salvageValue);
  const remainingDepreciable = roundMoney(depreciableBase - accumulated);

  if (remainingDepreciable <= 0.009) {
    return {
      amount: 0,
      accumulatedAfter: depreciableBase,
      bookValueAfter: salvageValue,
      isFullyDepreciated: true,
    };
  }

  let rawMonthly = 0;
  if (input.method === 'STRAIGHT_LINE') {
    rawMonthly = roundMoney(depreciableBase / usefulLifeMonths);
  } else {
    // Double Declining Balance: 2 / usefulLifeMonths * current book value
    const currentBookValue = roundMoney(cost - accumulated);
    rawMonthly = roundMoney(currentBookValue * (2 / usefulLifeMonths));
    if (rawMonthly < 0.01) rawMonthly = remainingDepreciable;
  }

  const amount = roundMoney(Math.min(rawMonthly, remainingDepreciable));
  const accumulatedAfter = roundMoney(accumulated + amount);
  const bookValueAfter = roundMoney(cost - accumulatedAfter);

  return {
    amount,
    accumulatedAfter,
    bookValueAfter,
    isFullyDepreciated: roundMoney(depreciableBase - accumulatedAfter) <= 0.009,
  };
}
