/**
 * Precise monetary and quantity rounding utilities.
 * Independent of UI and database layers.
 */

export function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function roundCost(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 10000) / 10000;
}

export function roundQty(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 1000) / 1000;
}

export function isBalanced(debit: number, credit: number, tolerance = 0.01): boolean {
  return Math.abs(roundMoney(debit) - roundMoney(credit)) <= tolerance - 0.0001 || roundMoney(debit) === roundMoney(credit);
}

export function assertPositive(value: number, label: string): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) {
    throw new Error(`يجب أن تكون قيمة "${label}" أكبر من الصفر.`);
  }
  return num;
}

export function assertNonNegative(value: number, label: string): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) {
    throw new Error(`لا يمكن أن تكون قيمة "${label}" سالبة.`);
  }
  return num;
}

export interface InvoiceLineInput {
  quantity: number;
  unitPrice: number;
  lineDiscount?: number;
}

export interface InvoiceCalculationResult {
  lineTotals: number[];
  subtotal: number;
  discount: number;
  total: number;
  paidAmount: number;
  remainingAmount: number;
  paymentType: 'CASH' | 'CREDIT' | 'PARTIAL';
}

export function calculateInvoiceTotals(
  items: InvoiceLineInput[],
  invoiceDiscount = 0,
  paidAmount = 0
): InvoiceCalculationResult {
  if (!items.length) {
    throw new Error('يجب إضافة صنف واحد على الأقل إلى الفاتورة.');
  }
  const lineTotals = items.map((item, idx) => {
    const qty = assertPositive(item.quantity, `الكمية في السطر ${idx + 1}`);
    const price = assertNonNegative(item.unitPrice, `السعر في السطر ${idx + 1}`);
    const lDisc = assertNonNegative(item.lineDiscount ?? 0, `الخصم في السطر ${idx + 1}`);
    const gross = roundMoney(qty * price);
    if (lDisc > gross) {
      throw new Error(`خصم السطر ${idx + 1} يتجاوز إجمالي السطر.`);
    }
    return roundMoney(gross - lDisc);
  });

  const subtotal = roundMoney(lineTotals.reduce((a, b) => a + b, 0));
  const discount = roundMoney(assertNonNegative(invoiceDiscount, 'الخصم'));
  if (discount > subtotal) {
    throw new Error('لا يمكن أن يتجاوز خصم الفاتورة إجمالي الفاتورة.');
  }
  const total = roundMoney(subtotal - discount);
  const paid = roundMoney(assertNonNegative(paidAmount, 'المبلغ المدفوع'));
  if (paid > total + 0.001) {
    throw new Error('لا يمكن أن يتجاوز المبلغ المدفوع صافي الفاتورة.');
  }
  const remaining = roundMoney(Math.max(0, total - paid));

  let paymentType: 'CASH' | 'CREDIT' | 'PARTIAL' = 'CREDIT';
  if (total === 0 || remaining === 0) {
    paymentType = 'CASH';
  } else if (paid > 0) {
    paymentType = 'PARTIAL';
  } else {
    paymentType = 'CREDIT';
  }

  return {
    lineTotals,
    subtotal,
    discount,
    total,
    paidAmount: paid,
    remainingAmount: remaining,
    paymentType,
  };
}
