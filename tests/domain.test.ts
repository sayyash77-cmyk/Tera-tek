import { describe, expect, it } from 'vitest';
import { calculateInvoiceTotals } from '../src/domain/money.ts';
import { tafqeetAmount } from '../src/domain/tafqeet.ts';
import {
  applyCapacityPurchase,
  applyCapacitySale,
  createInitialCapacityState,
  replayCapacityHistory,
} from '../src/domain/capacityEngine.ts';
import { computeIncomeStatement, computeTrialBalance, validateJournalLines } from '../src/domain/accountingEngine.ts';
import { calculateMonthlyDepreciation } from '../src/domain/depreciationEngine.ts';
import { computePublicCheckSegment, verifyOfflineActivationCode } from '../src/domain/activationEngine.ts';

describe('Tera Pro Domain Layer — Pure Financial & Inventory Rules', () => {
  it('calculates multi-item invoice totals, discounts, paid, remaining, and payment mode accurately', () => {
    const calc = calculateInvoiceTotals(
      [
        { quantity: 10, unitPrice: 250, lineDiscount: 100 }, // 2400
        { quantity: 5, unitPrice: 500, lineDiscount: 0 }, // 2500
      ],
      150, // invoice discount
      2000 // paid
    );
    expect(calc.subtotal).toBe(4900);
    expect(calc.discount).toBe(150);
    expect(calc.total).toBe(4750);
    expect(calc.paidAmount).toBe(2000);
    expect(calc.remainingAmount).toBe(2750);
    expect(calc.paymentType).toBe('PARTIAL');
  });

  it('formats Arabic tafqeet accurately with currency and fractions', () => {
    expect(tafqeetAmount(0, 'YER')).toContain('صفر');
    expect(tafqeetAmount(1250, 'SAR')).toBe('فقط ألف ومئتان وخمسون ريال سعودي لا غير');
    expect(tafqeetAmount(25.5, 'USD')).toBe('فقط خمسة وعشرون دولار أمريكي وخمسون سنت لا غير');
  });

  it('computes Moving Weighted Average for digital capacity and blocks negative stock when deficit is disabled', () => {
    let st = createInitialCapacityState();
    // Buy 100 GB @ 10 = 1000
    st = applyCapacityPurchase(st, 100, 10).newState;
    expect(st.availableGb).toBe(100);
    expect(st.avgCostPerGb).toBe(10);

    // Buy 100 GB @ 14 = 1400 -> Total 200 GB @ avg 12
    st = applyCapacityPurchase(st, 100, 14).newState;
    expect(st.availableGb).toBe(200);
    expect(st.avgCostPerGb).toBe(12);
    expect(st.totalValue).toBe(2400);

    // Sell 50 GB -> avg cost remains 12, remaining 150 GB
    const sale = applyCapacitySale(st, 50, false);
    expect(sale.newState.availableGb).toBe(150);
    expect(sale.newState.avgCostPerGb).toBe(12);
    expect(sale.stockCostOut).toBe(600);

    // Selling more than 150 GB when deficit disabled must THROW
    expect(() => applyCapacitySale(sale.newState, 200, false)).toThrow();
  });

  it('isolates capacity deficit from physical stock and covers deficit first on subsequent purchase', () => {
    let st = createInitialCapacityState();
    st = applyCapacityPurchase(st, 100, 10).newState;

    // Sell 140 GB with deficit enabled -> 100 from stock, 40 deficit; physical stock is 0 (NEVER -40), avgCost stays 10
    const sale = applyCapacitySale(st, 140, true);
    expect(sale.newState.availableGb).toBe(0);
    expect(sale.newState.deficitGb).toBe(40);
    expect(sale.newState.avgCostPerGb).toBe(10);
    expect(sale.stockCostOut).toBe(1000);
    expect(sale.deficitCostBooked).toBe(400);

    // Purchase 100 GB @ 12 -> 40 GB covers deficit (variance = 40*(12-10)=80), 60 GB enters stock @ 12
    const cover = applyCapacityPurchase(sale.newState, 100, 12);
    expect(cover.coveredDeficitGb).toBe(40);
    expect(cover.addedToStockGb).toBe(60);
    expect(cover.deficitCostVariance).toBe(80);
    expect(cover.newState.deficitGb).toBe(0);
    expect(cover.newState.availableGb).toBe(60);
    expect(cover.newState.avgCostPerGb).toBe(12);
  });

  it('replays chronological capacity history consistently without negative physical stock', () => {
    const finalState = replayCapacityHistory(
      [
        { type: 'PURCHASE', qtyGb: 200, unitCost: 10 },
        { type: 'SALE', qtyGb: 50 },
        { type: 'PURCHASE', qtyGb: 150, unitCost: 20 },
        { type: 'SALE_RETURN', qtyGb: 10, unitCost: 10 },
      ],
      false
    );
    expect(finalState.availableGb).toBe(310);
    expect(finalState.deficitGb).toBe(0);
    // (150*10 + 150*20 + 10*10) / 310 = 4600 / 310 = 14.8387
    expect(finalState.avgCostPerGb).toBeCloseTo(14.8387, 3);
  });

  it('enforces balanced journal entries and computes Trial Balance & Income Statement', () => {
    expect(() =>
      validateJournalLines([
        { accountId: 1, debit: 500, credit: 0 },
        { accountId: 2, debit: 0, credit: 400 },
      ])
    ).toThrow(/غير متوازن/);

    const valid = validateJournalLines([
      { accountId: 1, debit: 500, credit: 0 },
      { accountId: 2, debit: 0, credit: 500 },
    ]);
    expect(valid.totalDebit).toBe(500);
    expect(valid.totalCredit).toBe(500);

    const tb = computeTrialBalance([
      { accountId: 1, code: '1111', name: 'الصندوق', type: 'ASSET', normalSide: 'DEBIT', openingDebit: 1000, openingCredit: 0, periodDebit: 500, periodCredit: 200 },
      { accountId: 2, code: '3100', name: 'رأس المال', type: 'EQUITY', normalSide: 'CREDIT', openingDebit: 0, openingCredit: 1000, periodDebit: 0, periodCredit: 0 },
      { accountId: 3, code: '4100', name: 'الإيرادات', type: 'REVENUE', normalSide: 'CREDIT', openingDebit: 0, openingCredit: 0, periodDebit: 0, periodCredit: 500 },
      { accountId: 4, code: '5210', name: 'كهرباء', type: 'EXPENSE', normalSide: 'DEBIT', openingDebit: 0, openingCredit: 0, periodDebit: 200, periodCredit: 0 },
    ]);
    expect(tb.isBalanced).toBe(true);
    expect(tb.totals.closingDebit).toBe(1500);
    expect(tb.totals.closingCredit).toBe(1500);

    const is = computeIncomeStatement([
      { code: '4100', name: 'مبيعات', type: 'REVENUE', normalSide: 'CREDIT', debit: 0, credit: 1000 },
      { code: '4200', name: 'مردودات', type: 'REVENUE', normalSide: 'DEBIT', debit: 100, credit: 0 },
      { code: '5100', name: 'تكلفة السعة', type: 'EXPENSE', normalSide: 'DEBIT', debit: 400, credit: 0 },
      { code: '5210', name: 'كهرباء', type: 'EXPENSE', normalSide: 'DEBIT', debit: 150, credit: 0 },
      { code: '5300', name: 'إهلاك', type: 'EXPENSE', normalSide: 'DEBIT', debit: 50, credit: 0 },
    ]);
    expect(is.netRevenue).toBe(900);
    expect(is.grossProfit).toBe(500);
    expect(is.netProfit).toBe(300);
  });

  it('computes fixed asset depreciation without exceeding salvage value', () => {
    const dep = calculateMonthlyDepreciation({
      cost: 1200,
      salvageValue: 200,
      usefulLifeMonths: 10,
      method: 'STRAIGHT_LINE',
      accumulatedDepreciation: 950,
    });
    expect(dep.amount).toBe(50); // Capped at remaining depreciable (1000 - 950)
    expect(dep.bookValueAfter).toBe(200);
    expect(dep.isFullyDepreciated).toBe(true);
  });

  it('validates offline activation code bound to machine ID', () => {
    const machineId = 'TP-A1B2C3D4';
    const payload = 'PR202612';
    const { check, bind } = computePublicCheckSegment(payload, machineId);
    const validCode = `TERA-${payload}-${check}-${bind}`;
    expect(verifyOfflineActivationCode(validCode, machineId).valid).toBe(true);
    expect(verifyOfflineActivationCode(validCode, 'TP-OTHER001').valid).toBe(false);
    expect(verifyOfflineActivationCode('TERA-INVALID', machineId).valid).toBe(false);
  });
});
