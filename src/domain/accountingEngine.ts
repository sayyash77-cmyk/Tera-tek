/**
 * Double-Entry Accounting Domain Engine.
 * Enforces strict Debit == Credit balance, account normal sides,
 * Trial Balance verification, and Income Statement computation.
 */

import { isBalanced, roundMoney } from './money.ts';

export type AccountType = 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE';
export type NormalSide = 'DEBIT' | 'CREDIT';

export interface JournalLineDraft {
  accountCode?: string;
  accountId: number;
  debit: number;
  credit: number;
  memo?: string;
  partyType?: 'CUSTOMER' | 'SUPPLIER' | null;
  partyId?: number | null;
}

export interface ValidatedJournal {
  lines: JournalLineDraft[];
  totalDebit: number;
  totalCredit: number;
}

export function validateJournalLines(lines: JournalLineDraft[]): ValidatedJournal {
  if (!lines || lines.length < 2) {
    throw new Error('يجب أن يحتوي القيد المحاسبي على سطرين على الأقل (طرف مدين وطرف دائن).');
  }

  const normalized: JournalLineDraft[] = [];
  let totalDebit = 0;
  let totalCredit = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const debit = roundMoney(Number(line.debit) || 0);
    const credit = roundMoney(Number(line.credit) || 0);

    if (debit < 0 || credit < 0) {
      throw new Error(`سطر القيد رقم ${i + 1} يحتوي على قيمة سالبة غير مسموح بها.`);
    }
    if (debit > 0 && credit > 0) {
      throw new Error(`سطر القيد رقم ${i + 1} لا يمكن أن يحتوي على مبلغ مدين ودائن معاً.`);
    }
    if (debit === 0 && credit === 0) {
      continue; // Skip zero-amount lines cleanly
    }

    totalDebit = roundMoney(totalDebit + debit);
    totalCredit = roundMoney(totalCredit + credit);
    normalized.push({ ...line, debit, credit });
  }

  if (normalized.length < 2) {
    throw new Error('يجب أن يحتوي القيد المحاسبي على سطرين فعّالين بقيم أكبر من الصفر.');
  }

  if (totalDebit <= 0 || totalCredit <= 0) {
    throw new Error('يجب أن يكون إجمالي القيد أكبر من الصفر.');
  }

  if (!isBalanced(totalDebit, totalCredit)) {
    throw new Error(
      `القيد المحاسبي غير متوازن! إجمالي المدين (${totalDebit}) لا يساوي إجمالي الدائن (${totalCredit}).`
    );
  }

  return { lines: normalized, totalDebit, totalCredit };
}

export function calculateSignedBalance(
  normalSide: NormalSide,
  openingBalance: number,
  debitSum: number,
  creditSum: number
): number {
  const open = roundMoney(openingBalance);
  const d = roundMoney(debitSum);
  const c = roundMoney(creditSum);
  return normalSide === 'DEBIT' ? roundMoney(open + d - c) : roundMoney(open + c - d);
}

export interface TrialBalanceInputRow {
  accountId: number;
  code: string;
  name: string;
  type: AccountType;
  normalSide: NormalSide;
  openingDebit: number;
  openingCredit: number;
  periodDebit: number;
  periodCredit: number;
}

export interface TrialBalanceRow extends TrialBalanceInputRow {
  closingDebit: number;
  closingCredit: number;
}

export interface TrialBalanceReport {
  rows: TrialBalanceRow[];
  totals: {
    openingDebit: number;
    openingCredit: number;
    periodDebit: number;
    periodCredit: number;
    closingDebit: number;
    closingCredit: number;
  };
  isBalanced: boolean;
  difference: number;
}

export function computeTrialBalance(inputs: TrialBalanceInputRow[]): TrialBalanceReport {
  let sumOpenD = 0;
  let sumOpenC = 0;
  let sumMoveD = 0;
  let sumMoveC = 0;
  let sumCloseD = 0;
  let sumCloseC = 0;

  const rows: TrialBalanceRow[] = inputs.map((r) => {
    const net = roundMoney((r.openingDebit + r.periodDebit) - (r.openingCredit + r.periodCredit));
    const closingDebit = net > 0 ? net : 0;
    const closingCredit = net < 0 ? Math.abs(net) : 0;

    sumOpenD = roundMoney(sumOpenD + r.openingDebit);
    sumOpenC = roundMoney(sumOpenC + r.openingCredit);
    sumMoveD = roundMoney(sumMoveD + r.periodDebit);
    sumMoveC = roundMoney(sumMoveC + r.periodCredit);
    sumCloseD = roundMoney(sumCloseD + closingDebit);
    sumCloseC = roundMoney(sumCloseC + closingCredit);

    return {
      ...r,
      closingDebit,
      closingCredit,
    };
  });

  const difference = roundMoney(sumCloseD - sumCloseC);
  return {
    rows,
    totals: {
      openingDebit: sumOpenD,
      openingCredit: sumOpenC,
      periodDebit: sumMoveD,
      periodCredit: sumMoveC,
      closingDebit: sumCloseD,
      closingCredit: sumCloseC,
    },
    isBalanced: Math.abs(difference) <= 0.01,
    difference,
  };
}

export interface IncomeStatementAccountItem {
  code: string;
  name: string;
  type: AccountType;
  normalSide: NormalSide;
  debit: number;
  credit: number;
}

export interface IncomeStatementReport {
  grossSalesRevenue: number;
  otherRevenue: number;
  salesReturns: number;
  salesDiscounts: number;
  netRevenue: number;
  capacityCogs: number;
  printedCardsCogs: number;
  totalCogs: number;
  grossProfit: number;
  operatingExpenses: number;
  depreciationExpense: number;
  inventoryAdjustmentExpense: number;
  totalOperatingAndOtherExpenses: number;
  netProfit: number;
  breakdown: {
    revenues: Array<{ code: string; name: string; amount: number }>;
    cogs: Array<{ code: string; name: string; amount: number }>;
    expenses: Array<{ code: string; name: string; amount: number }>;
  };
  formulas: Record<string, string>;
}

export function computeIncomeStatement(items: IncomeStatementAccountItem[]): IncomeStatementReport {
  let grossSalesRevenue = 0;
  let otherRevenue = 0;
  let salesReturns = 0;
  let salesDiscounts = 0;
  let capacityCogs = 0;
  let printedCardsCogs = 0;
  let operatingExpenses = 0;
  let depreciationExpense = 0;
  let inventoryAdjustmentExpense = 0;

  const revenues: Array<{ code: string; name: string; amount: number }> = [];
  const cogs: Array<{ code: string; name: string; amount: number }> = [];
  const expenses: Array<{ code: string; name: string; amount: number }> = [];

  for (const item of items) {
    if (item.type === 'REVENUE') {
      const creditNet = roundMoney(item.credit - item.debit);
      if (item.code === '4200') {
        const ret = roundMoney(item.debit - item.credit);
        salesReturns = roundMoney(salesReturns + ret);
        if (ret !== 0) revenues.push({ code: item.code, name: item.name, amount: -ret });
      } else if (item.code === '4300') {
        const disc = roundMoney(item.debit - item.credit);
        salesDiscounts = roundMoney(salesDiscounts + disc);
        if (disc !== 0) revenues.push({ code: item.code, name: item.name, amount: -disc });
      } else if (item.code === '4100') {
        grossSalesRevenue = roundMoney(grossSalesRevenue + creditNet);
        if (creditNet !== 0) revenues.push({ code: item.code, name: item.name, amount: creditNet });
      } else {
        otherRevenue = roundMoney(otherRevenue + creditNet);
        if (creditNet !== 0) revenues.push({ code: item.code, name: item.name, amount: creditNet });
      }
    } else if (item.type === 'EXPENSE') {
      const debitNet = roundMoney(item.debit - item.credit);
      if (item.code === '5100') {
        capacityCogs = roundMoney(capacityCogs + debitNet);
        if (debitNet !== 0) cogs.push({ code: item.code, name: item.name, amount: debitNet });
      } else if (item.code === '5110') {
        printedCardsCogs = roundMoney(printedCardsCogs + debitNet);
        if (debitNet !== 0) cogs.push({ code: item.code, name: item.name, amount: debitNet });
      } else if (item.code === '5300') {
        depreciationExpense = roundMoney(depreciationExpense + debitNet);
        if (debitNet !== 0) expenses.push({ code: item.code, name: item.name, amount: debitNet });
      } else if (item.code === '5400') {
        inventoryAdjustmentExpense = roundMoney(inventoryAdjustmentExpense + debitNet);
        if (debitNet !== 0) expenses.push({ code: item.code, name: item.name, amount: debitNet });
      } else {
        operatingExpenses = roundMoney(operatingExpenses + debitNet);
        if (debitNet !== 0) expenses.push({ code: item.code, name: item.name, amount: debitNet });
      }
    }
  }

  const netRevenue = roundMoney(grossSalesRevenue + otherRevenue - salesReturns - salesDiscounts);
  const totalCogs = roundMoney(capacityCogs + printedCardsCogs);
  const grossProfit = roundMoney(netRevenue - totalCogs);
  const totalOperatingAndOtherExpenses = roundMoney(
    operatingExpenses + depreciationExpense + inventoryAdjustmentExpense
  );
  const netProfit = roundMoney(grossProfit - totalOperatingAndOtherExpenses);

  return {
    grossSalesRevenue,
    otherRevenue,
    salesReturns,
    salesDiscounts,
    netRevenue,
    capacityCogs,
    printedCardsCogs,
    totalCogs,
    grossProfit,
    operatingExpenses,
    depreciationExpense,
    inventoryAdjustmentExpense,
    totalOperatingAndOtherExpenses,
    netProfit,
    breakdown: { revenues, cogs, expenses },
    formulas: {
      netRevenue: 'إيرادات المبيعات + إيرادات أخرى - مردودات المبيعات - الخصم المسموح به',
      grossProfit: 'صافي الإيرادات - (تكلفة السعة المباعة + تكلفة الكروت المطبوعة)',
      netProfit: 'إجمالي الربح - المصروفات التشغيلية - مصروف الإهلاك - تسويات الجرد',
    },
  };
}
