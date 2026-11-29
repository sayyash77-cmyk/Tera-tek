/**
 * Commerce Service:
 * - Purchases (Capacity MWA + Deficit Coverage, Printed Cards, Other)
 * - Sales (Quick, Multi-Item, Detailed; Credit Limit check; Capacity/Deficit; Optional Printed Cards; Edit & Reversal Cancel)
 * - Independent Returns (Sales Return & Purchase Return; Cash/Credit; Anti-duplication)
 */

import type Database from 'better-sqlite3';
import {
  applyCapacityPurchase,
  applyCapacityPurchaseReturn,
  applyCapacityReturnIn,
  applyCapacitySale,
  type CapacityState,
} from '../domain/capacityEngine.ts';
import { assertPositive, calculateInvoiceTotals, roundCost, roundMoney, roundQty } from '../domain/money.ts';
import type { JournalLineDraft } from '../domain/accountingEngine.ts';
import {
  adjustTreasuryBalance,
  generateDocNo,
  getAccountByCode,
  getSetting,
  getTodayDate,
  logAudit,
  postJournalEntry,
  reverseJournalEntry,
} from './helpers.ts';
import {
  adjustPrintedCardStockInternal,
  getCapacityState,
  recalculateCapacityFromHistory,
  saveCapacityState,
} from './inventoryService.ts';
import { getCustomerById } from './masterService.ts';

// ========================= PURCHASES =========================

export interface PurchaseItemInput {
  itemType: 'CAPACITY' | 'PRINTED_CARDS' | 'OTHER';
  description: string;
  quantity: number;
  unitCost: number;
  printedCardTypeId?: number | null;
  warehouseId?: number | null;
}

export interface CreatePurchaseInput {
  supplierId: number;
  purchaseType: 'CAPACITY' | 'PRINTED_CARDS' | 'OTHER';
  invoiceDate?: string;
  items: PurchaseItemInput[];
  discount?: number;
  paidAmount?: number;
  paymentMethod?: string;
  treasuryId?: number | null;
  notes?: string;
}

export function listPurchaseInvoices(db: Database.Database, opts?: { fromDate?: string; toDate?: string; supplierId?: number; status?: string }) {
  const rows = db
    .prepare(
      `SELECT pi.*, s.name as supplier_name, t.name as treasury_name
       FROM purchase_invoices pi
       JOIN suppliers s ON s.id = pi.supplier_id
       LEFT JOIN treasuries t ON t.id = pi.treasury_id
       WHERE (? = '' OR pi.invoice_date >= ?)
         AND (? = '' OR pi.invoice_date <= ?)
         AND (? IS NULL OR pi.supplier_id = ?)
         AND (? = '' OR pi.status = ?)
       ORDER BY pi.invoice_date DESC, pi.id DESC`
    )
    .all(
      opts?.fromDate ?? '',
      opts?.fromDate ?? '',
      opts?.toDate ?? '',
      opts?.toDate ?? '',
      opts?.supplierId ?? null,
      opts?.supplierId ?? null,
      opts?.status ?? '',
      opts?.status ?? ''
    ) as Array<Record<string, unknown>>;

  const getItems = db.prepare('SELECT * FROM purchase_invoice_items WHERE invoice_id = ?');
  return rows.map((r) => ({ ...r, items: getItems.all(r.id) }));
}

export function createPurchaseInvoice(db: Database.Database, input: CreatePurchaseInput) {
  const supplier = db.prepare('SELECT id, name FROM suppliers WHERE id = ?').get(input.supplierId) as
    | { id: number; name: string }
    | undefined;
  if (!supplier) throw new Error('المورد المحدد غير موجود.');

  const calc = calculateInvoiceTotals(
    input.items.map((it) => ({ quantity: it.quantity, unitPrice: it.unitCost })),
    input.discount ?? 0,
    input.paidAmount ?? 0
  );

  if (calc.paidAmount > 0 && !input.treasuryId) {
    throw new Error('يجب تحديد الصندوق عند وجود مبلغ مدفوع.');
  }

  const invoiceDate = input.invoiceDate || getTodayDate();

  return db.transaction(() => {
    const invoiceNo = generateDocNo(db, 'purchase_invoices', 'invoice_no', 'PUR');

    const invRes = db
      .prepare(
        `INSERT INTO purchase_invoices (
          invoice_no, invoice_date, supplier_id, purchase_type, subtotal, discount, total,
          paid_amount, remaining_amount, payment_type, payment_method, treasury_id, notes, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'POSTED')`
      )
      .run(
        invoiceNo,
        invoiceDate,
        input.supplierId,
        input.purchaseType,
        calc.subtotal,
        calc.discount,
        calc.total,
        calc.paidAmount,
        calc.remainingAmount,
        calc.paymentType,
        input.paymentMethod || 'نقدي',
        calc.paidAmount > 0 ? input.treasuryId : null,
        (input.notes ?? '').trim()
      );
    const invoiceId = Number(invRes.lastInsertRowid);

    const insertItem = db.prepare(
      `INSERT INTO purchase_invoice_items (
        invoice_id, item_type, description, quantity, unit_cost, line_total, printed_card_type_id, warehouse_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );

    const journalLines: JournalLineDraft[] = [];
    const capInvAcc = getAccountByCode(db, '1130');
    const printedInvAcc = getAccountByCode(db, '1140');
    const deficitLiabAcc = getAccountByCode(db, '2200');
    const cogsCapAcc = getAccountByCode(db, '5100');
    const otherExpAcc = getAccountByCode(db, '5260');
    const apAcc = getAccountByCode(db, '2100');

    // Proportional discount factor across items so journal strictly balances to calc.total
    const discountRatio = calc.subtotal > 0 ? calc.total / calc.subtotal : 1;

    let capState: CapacityState = getCapacityState(db);
    let totalAssetOrExpenseBooked = 0;

    for (let i = 0; i < input.items.length; i++) {
      const it = input.items[i];
      const lineTotal = calc.lineTotals[i];
      const netLineCost =
        i === input.items.length - 1
          ? roundMoney(calc.total - totalAssetOrExpenseBooked)
          : roundMoney(lineTotal * discountRatio);
      totalAssetOrExpenseBooked = roundMoney(totalAssetOrExpenseBooked + netLineCost);
      const effectiveUnitCost = roundCost(netLineCost / it.quantity);

      insertItem.run(
        invoiceId,
        it.itemType,
        it.description || (it.itemType === 'CAPACITY' ? 'شراء سعة رقمية (GB)' : 'مشتريات'),
        it.quantity,
        it.unitCost,
        lineTotal,
        it.printedCardTypeId ?? null,
        it.warehouseId ?? null
      );

      if (it.itemType === 'CAPACITY') {
        const capRes = applyCapacityPurchase(capState, it.quantity, effectiveUnitCost);
        capState = capRes.newState;
        saveCapacityState(db, capState);

        // Record primary capacity purchase movement
        db.prepare(
          `INSERT INTO capacity_movements (
            movement_date, movement_type, qty_gb, unit_cost, total_cost,
            available_after_gb, avg_cost_after, deficit_after_gb,
            reference_type, reference_id, supplier_id, notes
          ) VALUES (?, 'PURCHASE', ?, ?, ?, ?, ?, ?, 'PURCHASE_INVOICE', ?, ?, ?)`
        ).run(
          invoiceDate,
          roundQty(it.quantity),
          effectiveUnitCost,
          netLineCost,
          capState.availableGb,
          capState.avgCostPerGb,
          capState.deficitGb,
          invoiceId,
          input.supplierId,
          `شراء سعة بفاتورة ${invoiceNo}`
        );

        // If deficit was covered, log explicit DEFICIT_COVER movement & settle liability 2200
        if (capRes.coveredDeficitGb > 0) {
          db.prepare(
            `INSERT INTO capacity_movements (
              movement_date, movement_type, qty_gb, unit_cost, total_cost,
              available_after_gb, avg_cost_after, deficit_after_gb,
              reference_type, reference_id, supplier_id, notes
            ) VALUES (?, 'DEFICIT_COVER', ?, ?, ?, ?, ?, ?, 'PURCHASE_INVOICE', ?, ?, ?)`
          ).run(
            invoiceDate,
            capRes.coveredDeficitGb,
            effectiveUnitCost,
            roundMoney(capRes.coveredDeficitGb * effectiveUnitCost),
            capState.availableGb,
            capState.avgCostPerGb,
            capState.deficitGb,
            invoiceId,
            input.supplierId,
            `تغطية عجز سعة من فاتورة ${invoiceNo}`
          );

          if (capRes.coveredDeficitLiabilityValue > 0) {
            journalLines.push({
              accountId: deficitLiabAcc.id,
              debit: capRes.coveredDeficitLiabilityValue,
              credit: 0,
              memo: `تسوية عجز سعة (${capRes.coveredDeficitGb} GB)`,
            });
          }
          if (capRes.deficitCostVariance > 0) {
            journalLines.push({
              accountId: cogsCapAcc.id,
              debit: capRes.deficitCostVariance,
              credit: 0,
              memo: `فرق تكلفة تغطية عجز سعة`,
            });
          } else if (capRes.deficitCostVariance < 0) {
            journalLines.push({
              accountId: cogsCapAcc.id,
              debit: 0,
              credit: Math.abs(capRes.deficitCostVariance),
              memo: `وفر تكلفة تغطية عجز سعة`,
            });
          }
        }

        // Remainder added to physical capacity stock (exact remainder so debits == netLineCost)
        const netDebitsAlready = roundMoney(capRes.coveredDeficitLiabilityValue + capRes.deficitCostVariance);
        const stockDebit = roundMoney(netLineCost - netDebitsAlready);
        if (stockDebit > 0) {
          journalLines.push({
            accountId: capInvAcc.id,
            debit: stockDebit,
            credit: 0,
            memo: `إضافة مخزون سعة (${capRes.addedToStockGb} GB)`,
          });
        }
      } else if (it.itemType === 'PRINTED_CARDS') {
        if (!it.printedCardTypeId || !it.warehouseId) {
          throw new Error('يجب تحديد نوع الكرت المطبوع والمستودع عند شراء كروت مطبوعة.');
        }
        const qtyInt = Math.floor(assertPositive(it.quantity, 'كمية الكروت المطبوعة'));
        adjustPrintedCardStockInternal(db, {
          warehouseId: it.warehouseId,
          printedCardTypeId: it.printedCardTypeId,
          deltaQty: qtyInt,
          movementType: 'RECEIVE',
          unitCost: effectiveUnitCost,
          movementDate: invoiceDate,
          referenceType: 'PURCHASE_INVOICE',
          referenceId: invoiceId,
          notes: `شراء كروت مطبوعة فاتورة ${invoiceNo}`,
        });
        // Update card type reference unit cost
        db.prepare('UPDATE printed_card_types SET unit_cost = ? WHERE id = ?').run(roundMoney(effectiveUnitCost), it.printedCardTypeId);

        if (netLineCost > 0) {
          journalLines.push({
            accountId: printedInvAcc.id,
            debit: netLineCost,
            credit: 0,
            memo: `شراء كروت مطبوعة × ${qtyInt}`,
          });
        }
      } else {
        if (netLineCost > 0) {
          journalLines.push({
            accountId: otherExpAcc.id,
            debit: netLineCost,
            credit: 0,
            memo: it.description || 'مشتريات تشغيلية',
          });
        }
      }
    }

    // Credit Treasury for paid amount and AP for remaining
    if (calc.paidAmount > 0 && input.treasuryId) {
      const tr = adjustTreasuryBalance(db, input.treasuryId, -calc.paidAmount);
      journalLines.push({
        accountId: tr.accountId,
        debit: 0,
        credit: calc.paidAmount,
        memo: `سداد فاتورة شراء ${invoiceNo}`,
      });
    }
    if (calc.remainingAmount > 0) {
      journalLines.push({
        accountId: apAcc.id,
        debit: 0,
        credit: calc.remainingAmount,
        partyType: 'SUPPLIER',
        partyId: input.supplierId,
        memo: `متبقي فاتورة شراء ${invoiceNo} — ${supplier.name}`,
      });
    }

    const jeId =
      calc.total > 0
        ? postJournalEntry(db, {
            entryDate: invoiceDate,
            entryType: 'AUTO',
            referenceType: 'PURCHASE_INVOICE',
            referenceId: invoiceId,
            description: `فاتورة شراء رقم ${invoiceNo} — المورد: ${supplier.name}`,
            lines: journalLines,
          })
        : null;

    if (jeId) {
      db.prepare('UPDATE purchase_invoices SET journal_entry_id = ? WHERE id = ?').run(jeId, invoiceId);
    }

    logAudit(db, {
      actionType: 'CREATE',
      entityType: 'PURCHASE_INVOICE',
      entityId: invoiceId,
      referenceNo: invoiceNo,
      summary: `إنشاء فاتورة شراء ${invoiceNo} بقيمة ${calc.total} من المورد ${supplier.name}`,
      payload: { total: calc.total, paid: calc.paidAmount, remaining: calc.remainingAmount, purchaseType: input.purchaseType },
    });

    return db.prepare('SELECT * FROM purchase_invoices WHERE id = ?').get(invoiceId);
  })();
}

export function cancelPurchaseInvoice(db: Database.Database, invoiceId: number, reason: string) {
  const cleanReason = (reason ?? '').trim();
  if (!cleanReason) throw new Error('يجب إدخال سبب إلغاء فاتورة الشراء.');

  return db.transaction(() => {
    const inv = db.prepare('SELECT * FROM purchase_invoices WHERE id = ?').get(invoiceId) as
      | {
          id: number;
          invoice_no: string;
          status: string;
          paid_amount: number;
          treasury_id: number | null;
          journal_entry_id: number | null;
          purchase_type: string;
        }
      | undefined;
    if (!inv) throw new Error('فاتورة الشراء غير موجودة.');
    if (inv.status === 'CANCELLED') throw new Error('فاتورة الشراء ملغاة بالفعل.');

    const hasReturns = db
      .prepare(`SELECT COUNT(*) as c FROM returns WHERE original_invoice_id = ? AND return_type = 'PURCHASE_RETURN' AND status = 'POSTED'`)
      .get(invoiceId) as { c: number };
    if (hasReturns.c > 0) {
      throw new Error('لا يمكن إلغاء فاتورة شراء مرتبطة بمرتجعات مرحلة.');
    }

    const today = getTodayDate();

    // Reverse printed card stock if any
    const items = db.prepare('SELECT * FROM purchase_invoice_items WHERE invoice_id = ?').all(invoiceId) as Array<{
      item_type: string;
      quantity: number;
      unit_cost: number;
      printed_card_type_id: number | null;
      warehouse_id: number | null;
    }>;

    let touchedCapacity = false;
    for (const it of items) {
      if (it.item_type === 'CAPACITY') {
        touchedCapacity = true;
      } else if (it.item_type === 'PRINTED_CARDS' && it.printed_card_type_id && it.warehouse_id) {
        adjustPrintedCardStockInternal(db, {
          warehouseId: it.warehouse_id,
          printedCardTypeId: it.printed_card_type_id,
          deltaQty: -Math.floor(it.quantity),
          movementType: 'CANCEL_REVERSAL',
          unitCost: it.unit_cost,
          movementDate: today,
          referenceType: 'PURCHASE_INVOICE_CANCEL',
          referenceId: invoiceId,
          notes: `إلغاء فاتورة شراء ${inv.invoice_no}: ${cleanReason}`,
        });
      }
    }

    if (touchedCapacity) {
      db.prepare(`UPDATE capacity_movements SET is_reversed = 1 WHERE reference_type = 'PURCHASE_INVOICE' AND reference_id = ?`).run(
        invoiceId
      );
      recalculateCapacityFromHistory(db, `إعادة حساب السعة بعد إلغاء فاتورة شراء ${inv.invoice_no}`);
    }

    // Refund treasury if paid
    if (inv.paid_amount > 0 && inv.treasury_id) {
      adjustTreasuryBalance(db, inv.treasury_id, inv.paid_amount);
    }

    // Reverse journal entry
    if (inv.journal_entry_id) {
      reverseJournalEntry(db, inv.journal_entry_id, today, cleanReason);
    }

    db.prepare(
      `UPDATE purchase_invoices SET status = 'CANCELLED', cancel_reason = ?, cancelled_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`
    ).run(cleanReason, invoiceId);

    logAudit(db, {
      actionType: 'CANCEL',
      entityType: 'PURCHASE_INVOICE',
      entityId: invoiceId,
      referenceNo: inv.invoice_no,
      summary: `إلغاء فاتورة شراء ${inv.invoice_no}`,
      reason: cleanReason,
    });

    return { cancelled: true, invoiceNo: inv.invoice_no };
  })();
}

// ========================= SALES =========================

export interface SalesItemInput {
  cardTypeId: number;
  quantity: number;
  unitPrice?: number;
  lineDiscount?: number;
  /** Strictly OPTIONAL — printed cards are ONLY deducted when explicitly provided! */
  printedCardTypeId?: number | null;
  warehouseId?: number | null;
}

export interface CreateSaleInput {
  customerId?: number | null;
  saleMode?: 'QUICK' | 'MULTI' | 'DETAILED';
  invoiceDate?: string;
  items: SalesItemInput[];
  discount?: number;
  paidAmount?: number;
  paymentMethod?: string;
  treasuryId?: number | null;
  notes?: string;
}

export function listSalesInvoices(
  db: Database.Database,
  opts?: { fromDate?: string; toDate?: string; customerId?: number; status?: string; search?: string }
) {
  const rows = db
    .prepare(
      `SELECT si.*, c.name as customer_name, c.phone as customer_phone, t.name as treasury_name
       FROM sales_invoices si
       LEFT JOIN customers c ON c.id = si.customer_id
       LEFT JOIN treasuries t ON t.id = si.treasury_id
       WHERE (? = '' OR si.invoice_date >= ?)
         AND (? = '' OR si.invoice_date <= ?)
         AND (? IS NULL OR si.customer_id = ?)
         AND (? = '' OR si.status = ?)
         AND (? = '' OR si.invoice_no LIKE '%' || ? || '%' OR COALESCE(c.name, 'عميل نقدي') LIKE '%' || ? || '%')
       ORDER BY si.invoice_date DESC, si.id DESC`
    )
    .all(
      opts?.fromDate ?? '',
      opts?.fromDate ?? '',
      opts?.toDate ?? '',
      opts?.toDate ?? '',
      opts?.customerId ?? null,
      opts?.customerId ?? null,
      opts?.status ?? '',
      opts?.status ?? '',
      opts?.search ?? '',
      opts?.search ?? '',
      opts?.search ?? ''
    ) as Array<Record<string, unknown>>;

  const getItems = db.prepare('SELECT * FROM sales_invoice_items WHERE invoice_id = ?');
  return rows.map((r) => ({ ...r, items: getItems.all(r.id) }));
}

export function getSalesInvoiceById(
  db: Database.Database,
  id: number
): Record<string, unknown> & { id: number; invoice_no: string; items: unknown[] } {
  const row = db
    .prepare(
      `SELECT si.*, c.name as customer_name, c.phone as customer_phone, c.address as customer_address, t.name as treasury_name
       FROM sales_invoices si
       LEFT JOIN customers c ON c.id = si.customer_id
       LEFT JOIN treasuries t ON t.id = si.treasury_id
       WHERE si.id = ?`
    )
    .get(id) as (Record<string, unknown> & { id: number; invoice_no: string }) | undefined;
  if (!row) throw new Error('فاتورة البيع غير موجودة.');
  const items = db.prepare('SELECT * FROM sales_invoice_items WHERE invoice_id = ?').all(id);
  return { ...row, items };
}

export function createSalesInvoice(db: Database.Database, input: CreateSaleInput) {
  if (!input.items || input.items.length === 0) {
    throw new Error('يجب إضافة صنف واحد على الأقل إلى فاتورة البيع.');
  }

  // Resolve card types
  const resolvedItems = input.items.map((it) => {
    const ct = db.prepare('SELECT * FROM card_types WHERE id = ?').get(it.cardTypeId) as
      | {
          id: number;
          name: string;
          capacity_gb: number;
          sale_price: number;
          estimated_cost: number;
          optional_fee: number;
        }
      | undefined;
    if (!ct) throw new Error(`نوع البطاقة المحدد (#${it.cardTypeId}) غير موجود.`);
    const unitPrice = it.unitPrice !== undefined ? it.unitPrice : roundMoney(ct.sale_price + ct.optional_fee);
    return { ...it, cardType: ct, unitPrice };
  });

  const calc = calculateInvoiceTotals(
    resolvedItems.map((it) => ({ quantity: it.quantity, unitPrice: it.unitPrice, lineDiscount: it.lineDiscount ?? 0 })),
    input.discount ?? 0,
    input.paidAmount ?? 0
  );

  // Credit / Partial sales REQUIRE a registered customer
  if (calc.remainingAmount > 0 && !input.customerId) {
    throw new Error('البيع الآجل أو الجزئي يتطلب اختيار عميل مسجل.');
  }
  if (calc.paidAmount > 0 && !input.treasuryId) {
    throw new Error('يجب تحديد الصندوق لاستلام المبلغ المدفوع.');
  }

  // Credit Limit check
  let customerName = 'عميل نقدي';
  if (input.customerId) {
    const cust = getCustomerById(db, input.customerId);
    customerName = cust.name;
    if (cust.credit_limit > 0 && calc.remainingAmount > 0) {
      const projectedBalance = roundMoney(cust.balance + calc.remainingAmount);
      if (projectedBalance > cust.credit_limit) {
        throw new Error(
          `تجاوز الحد الائتماني للعميل "${cust.name}"! الرصيد المتوقع (${projectedBalance}) يتجاوز الحد المسموح (${cust.credit_limit}).`
        );
      }
    }
  }

  const invoiceDate = input.invoiceDate || getTodayDate();
  const allowDeficit = getSetting(db, 'allow_capacity_deficit', '0') === '1';

  return db.transaction(() => {
    const invoiceNo = generateDocNo(db, 'sales_invoices', 'invoice_no', 'SAL');

    const invRes = db
      .prepare(
        `INSERT INTO sales_invoices (
          invoice_no, invoice_date, customer_id, sale_mode, subtotal, discount, total,
          paid_amount, remaining_amount, payment_type, payment_method, treasury_id, notes, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'POSTED')`
      )
      .run(
        invoiceNo,
        invoiceDate,
        input.customerId ?? null,
        input.saleMode ?? 'MULTI',
        calc.subtotal,
        calc.discount,
        calc.total,
        calc.paidAmount,
        calc.remainingAmount,
        calc.paymentType,
        input.paymentMethod || 'نقدي',
        calc.paidAmount > 0 ? input.treasuryId : null,
        (input.notes ?? '').trim()
      );
    const invoiceId = Number(invRes.lastInsertRowid);

    const insertItem = db.prepare(
      `INSERT INTO sales_invoice_items (
        invoice_id, card_type_id, card_type_name, quantity, unit_price, line_discount, line_total,
        capacity_per_unit_gb, total_capacity_gb, unit_cost_at_sale, total_cost_at_sale, deficit_gb,
        printed_card_type_id, warehouse_id, printed_card_unit_cost
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    let capState: CapacityState = getCapacityState(db);
    let totalCapStockCost = 0;
    let totalCapDeficitCost = 0;
    let totalPrintedCost = 0;
    let totalLineDiscounts = 0;

    for (let i = 0; i < resolvedItems.length; i++) {
      const it = resolvedItems[i];
      const lineTotal = calc.lineTotals[i];
      totalLineDiscounts = roundMoney(totalLineDiscounts + (it.lineDiscount ?? 0));
      const totalCapGb = roundQty(it.cardType.capacity_gb * it.quantity);

      let unitCostUsed = 0;
      let totalCostOfSale = 0;
      let deficitCreatedGb = 0;

      if (totalCapGb > 0) {
        const fallbackPerGb = it.cardType.capacity_gb > 0 ? it.cardType.estimated_cost / it.cardType.capacity_gb : 0;
        const saleCap = applyCapacitySale(capState, totalCapGb, allowDeficit, fallbackPerGb);
        capState = saleCap.newState;
        saveCapacityState(db, capState);

        unitCostUsed = saleCap.unitCostUsed;
        totalCostOfSale = saleCap.totalCostOfSale;
        deficitCreatedGb = saleCap.deficitCreatedGb;
        totalCapStockCost = roundMoney(totalCapStockCost + saleCap.stockCostOut);
        totalCapDeficitCost = roundMoney(totalCapDeficitCost + saleCap.deficitCostBooked);

        if (saleCap.fromStockGb > 0) {
          db.prepare(
            `INSERT INTO capacity_movements (
              movement_date, movement_type, qty_gb, unit_cost, total_cost,
              available_after_gb, avg_cost_after, deficit_after_gb,
              reference_type, reference_id, notes
            ) VALUES (?, 'SALE', ?, ?, ?, ?, ?, ?, 'SALES_INVOICE', ?, ?)`
          ).run(
            invoiceDate,
            -saleCap.fromStockGb,
            saleCap.unitCostUsed,
            saleCap.stockCostOut,
            capState.availableGb,
            capState.avgCostPerGb,
            capState.deficitGb,
            invoiceId,
            `بيع سعة — فاتورة ${invoiceNo} (${it.cardType.name})`
          );
        }

        if (saleCap.deficitCreatedGb > 0) {
          db.prepare(
            `INSERT INTO capacity_movements (
              movement_date, movement_type, qty_gb, unit_cost, total_cost,
              available_after_gb, avg_cost_after, deficit_after_gb,
              reference_type, reference_id, notes
            ) VALUES (?, 'DEFICIT_CREATE', ?, ?, ?, ?, ?, ?, 'SALES_INVOICE', ?, ?)`
          ).run(
            invoiceDate,
            -saleCap.deficitCreatedGb,
            saleCap.unitCostUsed,
            saleCap.deficitCostBooked,
            capState.availableGb,
            capState.avgCostPerGb,
            capState.deficitGb,
            invoiceId,
            `عجز سعة — فاتورة ${invoiceNo} (${it.cardType.name})`
          );
        }
      }

      // Strictly OPTIONAL printed cards deduction (NEVER automatic unless explicitly selected!)
      let printedUnitCost = 0;
      if (it.printedCardTypeId && it.warehouseId) {
        const pct = db.prepare('SELECT id, unit_cost FROM printed_card_types WHERE id = ?').get(it.printedCardTypeId) as
          | { id: number; unit_cost: number }
          | undefined;
        if (!pct) throw new Error('نوع الكرت المطبوع المرتبط غير موجود.');
        printedUnitCost = roundMoney(pct.unit_cost);
        const qtyInt = Math.floor(it.quantity);
        adjustPrintedCardStockInternal(db, {
          warehouseId: it.warehouseId,
          printedCardTypeId: it.printedCardTypeId,
          deltaQty: -qtyInt,
          movementType: 'SALE',
          unitCost: printedUnitCost,
          movementDate: invoiceDate,
          referenceType: 'SALES_INVOICE',
          referenceId: invoiceId,
          notes: `صرف كروت مطبوعة لفاتورة ${invoiceNo}`,
        });
        totalPrintedCost = roundMoney(totalPrintedCost + qtyInt * printedUnitCost);
      }

      insertItem.run(
        invoiceId,
        it.cardType.id,
        it.cardType.name,
        it.quantity,
        it.unitPrice,
        roundMoney(it.lineDiscount ?? 0),
        lineTotal,
        it.cardType.capacity_gb,
        totalCapGb,
        unitCostUsed,
        totalCostOfSale,
        deficitCreatedGb,
        it.printedCardTypeId ?? null,
        it.warehouseId ?? null,
        printedUnitCost
      );
    }

    // Build Balanced Accounting Journal Entry (Revenue + COGS)
    const journalLines: JournalLineDraft[] = [];
    const arAcc = getAccountByCode(db, '1120');
    const revAcc = getAccountByCode(db, '4100');
    const discAcc = getAccountByCode(db, '4300');
    const cogsCapAcc = getAccountByCode(db, '5100');
    const cogsPrintedAcc = getAccountByCode(db, '5110');
    const capInvAcc = getAccountByCode(db, '1130');
    const printedInvAcc = getAccountByCode(db, '1140');
    const deficitLiabAcc = getAccountByCode(db, '2200');

    const grossBeforeDiscounts = roundMoney(calc.subtotal + totalLineDiscounts);
    const totalDiscounts = roundMoney(calc.discount + totalLineDiscounts);

    if (calc.paidAmount > 0 && input.treasuryId) {
      const tr = adjustTreasuryBalance(db, input.treasuryId, calc.paidAmount);
      journalLines.push({
        accountId: tr.accountId,
        debit: calc.paidAmount,
        credit: 0,
        memo: `تحصيل نقدي فاتورة ${invoiceNo}`,
      });
    }
    if (calc.remainingAmount > 0) {
      journalLines.push({
        accountId: arAcc.id,
        debit: calc.remainingAmount,
        credit: 0,
        partyType: 'CUSTOMER',
        partyId: input.customerId ?? null,
        memo: `ذمة فاتورة ${invoiceNo} — ${customerName}`,
      });
    }
    if (totalDiscounts > 0) {
      journalLines.push({
        accountId: discAcc.id,
        debit: totalDiscounts,
        credit: 0,
        memo: `خصم مسموح به فاتورة ${invoiceNo}`,
      });
    }
    if (grossBeforeDiscounts > 0) {
      journalLines.push({
        accountId: revAcc.id,
        debit: 0,
        credit: grossBeforeDiscounts,
        memo: `إيراد مبيعات فاتورة ${invoiceNo}`,
      });
    }

    // Cost of Capacity Sold
    const totalCapCogs = roundMoney(totalCapStockCost + totalCapDeficitCost);
    if (totalCapCogs > 0) {
      journalLines.push({
        accountId: cogsCapAcc.id,
        debit: totalCapCogs,
        credit: 0,
        memo: `تكلفة السعة المباعة — فاتورة ${invoiceNo}`,
      });
      if (totalCapStockCost > 0) {
        journalLines.push({
          accountId: capInvAcc.id,
          debit: 0,
          credit: totalCapStockCost,
          memo: `صرف مخزون سعة — فاتورة ${invoiceNo}`,
        });
      }
      if (totalCapDeficitCost > 0) {
        journalLines.push({
          accountId: deficitLiabAcc.id,
          debit: 0,
          credit: totalCapDeficitCost,
          memo: `التزام عجز سعة — فاتورة ${invoiceNo}`,
        });
      }
    }

    // Cost of Printed Cards Sold (only if linked)
    if (totalPrintedCost > 0) {
      journalLines.push({
        accountId: cogsPrintedAcc.id,
        debit: totalPrintedCost,
        credit: 0,
        memo: `تكلفة الكروت المطبوعة — فاتورة ${invoiceNo}`,
      });
      journalLines.push({
        accountId: printedInvAcc.id,
        debit: 0,
        credit: totalPrintedCost,
        memo: `صرف مخزون كروت مطبوعة — فاتورة ${invoiceNo}`,
      });
    }

    const jeId =
      journalLines.length >= 2
        ? postJournalEntry(db, {
            entryDate: invoiceDate,
            entryType: 'AUTO',
            referenceType: 'SALES_INVOICE',
            referenceId: invoiceId,
            description: `فاتورة بيع رقم ${invoiceNo} — العميل: ${customerName}`,
            lines: journalLines,
          })
        : null;

    if (jeId) {
      db.prepare('UPDATE sales_invoices SET journal_entry_id = ? WHERE id = ?').run(jeId, invoiceId);
    }

    logAudit(db, {
      actionType: 'CREATE',
      entityType: 'SALES_INVOICE',
      entityId: invoiceId,
      referenceNo: invoiceNo,
      summary: `إنشاء فاتورة بيع ${invoiceNo} بقيمة ${calc.total} (${customerName})`,
      payload: { total: calc.total, paid: calc.paidAmount, remaining: calc.remainingAmount, itemCount: resolvedItems.length },
    });

    return getSalesInvoiceById(db, invoiceId);
  })();
}

export function cancelSalesInvoice(db: Database.Database, invoiceId: number, reason: string) {
  const cleanReason = (reason ?? '').trim();
  if (!cleanReason) throw new Error('يجب إدخال سبب إلغاء فاتورة البيع.');

  return db.transaction(() => {
    const inv = db.prepare('SELECT * FROM sales_invoices WHERE id = ?').get(invoiceId) as
      | {
          id: number;
          invoice_no: string;
          status: string;
          paid_amount: number;
          treasury_id: number | null;
          journal_entry_id: number | null;
        }
      | undefined;
    if (!inv) throw new Error('فاتورة البيع غير موجودة.');
    if (inv.status === 'CANCELLED') throw new Error('فاتورة البيع ملغاة بالفعل.');

    const hasReturns = db
      .prepare(`SELECT COUNT(*) as c FROM returns WHERE original_invoice_id = ? AND return_type = 'SALES_RETURN' AND status = 'POSTED'`)
      .get(invoiceId) as { c: number };
    if (hasReturns.c > 0) {
      throw new Error('لا يمكن إلغاء فاتورة بيع تم تسجيل مرتجع عليها.');
    }

    const hasAlloc = db
      .prepare(
        `SELECT COUNT(*) as c FROM payment_allocations pa
         JOIN payments p ON p.id = pa.payment_id
         WHERE pa.sales_invoice_id = ? AND p.status = 'POSTED'`
      )
      .get(invoiceId) as { c: number };
    if (hasAlloc.c > 0) {
      throw new Error('لا يمكن إلغاء الفاتورة لوجود سندات قبض مرتبطة بها. يرجى إلغاء السند أولاً.');
    }

    const today = getTodayDate();
    const items = db.prepare('SELECT * FROM sales_invoice_items WHERE invoice_id = ?').all(invoiceId) as Array<{
      quantity: number;
      total_capacity_gb: number;
      printed_card_type_id: number | null;
      warehouse_id: number | null;
      printed_card_unit_cost: number;
    }>;

    let touchedCapacity = false;
    for (const it of items) {
      if (it.total_capacity_gb > 0) touchedCapacity = true;
      if (it.printed_card_type_id && it.warehouse_id) {
        adjustPrintedCardStockInternal(db, {
          warehouseId: it.warehouse_id,
          printedCardTypeId: it.printed_card_type_id,
          deltaQty: Math.floor(it.quantity),
          movementType: 'CANCEL_REVERSAL',
          unitCost: it.printed_card_unit_cost,
          movementDate: today,
          referenceType: 'SALES_INVOICE_CANCEL',
          referenceId: invoiceId,
          notes: `استرجاع كروت بعد إلغاء فاتورة ${inv.invoice_no}`,
        });
      }
    }

    if (touchedCapacity) {
      db.prepare(`UPDATE capacity_movements SET is_reversed = 1 WHERE reference_type = 'SALES_INVOICE' AND reference_id = ?`).run(
        invoiceId
      );
      recalculateCapacityFromHistory(db, `إعادة حساب السعة بعد إلغاء فاتورة بيع ${inv.invoice_no}`);
    }

    if (inv.paid_amount > 0 && inv.treasury_id) {
      adjustTreasuryBalance(db, inv.treasury_id, -inv.paid_amount);
    }

    if (inv.journal_entry_id) {
      reverseJournalEntry(db, inv.journal_entry_id, today, cleanReason);
    }

    db.prepare(
      `UPDATE sales_invoices SET status = 'CANCELLED', cancel_reason = ?, cancelled_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`
    ).run(cleanReason, invoiceId);

    logAudit(db, {
      actionType: 'CANCEL',
      entityType: 'SALES_INVOICE',
      entityId: invoiceId,
      referenceNo: inv.invoice_no,
      summary: `إلغاء فاتورة بيع ${inv.invoice_no}`,
      reason: cleanReason,
    });

    return { cancelled: true, invoiceNo: inv.invoice_no };
  })();
}

/**
 * Documented Edit of a Sales Invoice:
 * Atomically reverses the original invoice with an audit reason and posts the revised invoice
 * so inventory, capacity, printed cards, treasury, customer balance, and accounting journals stay 100% consistent.
 */
export function editSalesInvoice(db: Database.Database, invoiceId: number, revisedInput: CreateSaleInput, editReason: string) {
  const reason = (editReason ?? '').trim() || 'تعديل موثق للفاتورة';
  return db.transaction(() => {
    const cancelled = cancelSalesInvoice(db, invoiceId, `تعديل الفاتورة: ${reason}`);
    const replacement = createSalesInvoice(db, {
      ...revisedInput,
      notes: `${revisedInput.notes ? revisedInput.notes + ' — ' : ''}بديلة للفاتورة الملغاة ${cancelled.invoiceNo}`,
    });
    logAudit(db, {
      actionType: 'EDIT_REISSUE',
      entityType: 'SALES_INVOICE',
      entityId: Number(replacement.id),
      referenceNo: String(replacement.invoice_no),
      summary: `تعديل فاتورة بيع (${cancelled.invoiceNo} ← ${String(replacement.invoice_no)})`,
      reason,
    });
    return replacement;
  })();
}

// ========================= INDEPENDENT RETURNS MODULE =========================

export function listReturns(db: Database.Database, opts?: { returnType?: string }) {
  const rows = db
    .prepare(
      `SELECT r.*, c.name as customer_name, s.name as supplier_name, t.name as treasury_name
       FROM returns r
       LEFT JOIN customers c ON c.id = r.customer_id
       LEFT JOIN suppliers s ON s.id = r.supplier_id
       LEFT JOIN treasuries t ON t.id = r.treasury_id
       WHERE (? = '' OR r.return_type = ?)
       ORDER BY r.return_date DESC, r.id DESC`
    )
    .all(opts?.returnType ?? '', opts?.returnType ?? '') as Array<Record<string, unknown>>;

  const getItems = db.prepare('SELECT * FROM return_items WHERE return_id = ?');
  return rows.map((r) => ({ ...r, items: getItems.all(r.id) }));
}

export function createSalesReturn(
  db: Database.Database,
  input: {
    originalInvoiceId: number;
    returnDate?: string;
    settlementType: 'CASH' | 'CREDIT';
    treasuryId?: number | null;
    items: Array<{ originalItemId: number; quantity: number }>;
    notes?: string;
  }
) {
  if (!input.items.length) throw new Error('يجب اختيار صنف واحد على الأقل للمرتجع.');

  return db.transaction(() => {
    const inv = db.prepare('SELECT * FROM sales_invoices WHERE id = ?').get(input.originalInvoiceId) as
      | { id: number; invoice_no: string; customer_id: number | null; status: string; subtotal: number; total: number }
      | undefined;
    if (!inv || inv.status !== 'POSTED') throw new Error('فاتورة البيع الأصلية غير موجودة أو ملغاة.');

    if (input.settlementType === 'CREDIT' && !inv.customer_id) {
      throw new Error('المرتجع الآجل يتطلب أن تكون الفاتورة الأصلية مرتبطة بعميل.');
    }
    if (input.settlementType === 'CASH' && !input.treasuryId) {
      throw new Error('المرتجع النقدي يتطلب تحديد الصندوق.');
    }

    const returnDate = input.returnDate || getTodayDate();
    const returnNo = generateDocNo(db, 'returns', 'return_no', 'SRET');
    const invoiceDiscountFactor = inv.subtotal > 0 ? inv.total / inv.subtotal : 1;

    let totalAmount = 0;
    let totalCapCostRestored = 0;
    let totalPrintedCostRestored = 0;
    const preparedLines: Array<{
      originalItemId: number;
      cardTypeId: number;
      printedCardTypeId: number | null;
      warehouseId: number | null;
      description: string;
      qty: number;
      unitPrice: number;
      lineTotal: number;
      capGb: number;
      unitCost: number;
      printedUnitCost: number;
    }> = [];

    for (const reqItem of input.items) {
      const qty = assertPositive(reqItem.quantity, 'كمية المرتجع');
      const orig = db
        .prepare('SELECT * FROM sales_invoice_items WHERE id = ? AND invoice_id = ?')
        .get(reqItem.originalItemId, inv.id) as
        | {
            id: number;
            card_type_id: number;
            card_type_name: string;
            quantity: number;
            line_total: number;
            capacity_per_unit_gb: number;
            unit_cost_at_sale: number;
            printed_card_type_id: number | null;
            warehouse_id: number | null;
            printed_card_unit_cost: number;
          }
        | undefined;
      if (!orig) throw new Error('أحد الأصناف المختارة لا ينتمي إلى الفاتورة الأصلية.');

      // Anti-duplication: verify already returned quantity
      const prevReturned = db
        .prepare(
          `SELECT COALESCE(SUM(ri.quantity), 0) as qty
           FROM return_items ri
           JOIN returns r ON r.id = ri.return_id
           WHERE r.original_invoice_id = ? AND r.return_type = 'SALES_RETURN' AND r.status = 'POSTED' AND ri.original_item_id = ?`
        )
        .get(inv.id, orig.id) as { qty: number };

      const remainingReturnable = roundQty(orig.quantity - prevReturned.qty);
      if (qty > remainingReturnable + 0.0001) {
        throw new Error(
          `الكمية المرتجعة (${qty}) للصنف "${orig.card_type_name}" تتجاوز الكمية المتبقية القابلة للإرجاع (${remainingReturnable}).`
        );
      }

      const netUnitPrice = roundMoney((orig.line_total / orig.quantity) * invoiceDiscountFactor);
      const lineTotal = roundMoney(qty * netUnitPrice);
      const capGb = roundQty(orig.capacity_per_unit_gb * qty);

      totalAmount = roundMoney(totalAmount + lineTotal);
      totalCapCostRestored = roundMoney(totalCapCostRestored + capGb * orig.unit_cost_at_sale);
      if (orig.printed_card_type_id && orig.warehouse_id) {
        totalPrintedCostRestored = roundMoney(totalPrintedCostRestored + Math.floor(qty) * orig.printed_card_unit_cost);
      }

      preparedLines.push({
        originalItemId: orig.id,
        cardTypeId: orig.card_type_id,
        printedCardTypeId: orig.printed_card_type_id,
        warehouseId: orig.warehouse_id,
        description: orig.card_type_name,
        qty,
        unitPrice: netUnitPrice,
        lineTotal,
        capGb,
        unitCost: orig.unit_cost_at_sale,
        printedUnitCost: orig.printed_card_unit_cost,
      });
    }

    const retRes = db
      .prepare(
        `INSERT INTO returns (
          return_no, return_type, return_date, original_invoice_id, customer_id,
          settlement_type, treasury_id, total_amount, total_cost, notes, status
        ) VALUES (?, 'SALES_RETURN', ?, ?, ?, ?, ?, ?, ?, ?, 'POSTED')`
      )
      .run(
        returnNo,
        returnDate,
        inv.id,
        inv.customer_id,
        input.settlementType,
        input.settlementType === 'CASH' ? input.treasuryId : null,
        totalAmount,
        roundMoney(totalCapCostRestored + totalPrintedCostRestored),
        (input.notes ?? '').trim()
      );
    const returnId = Number(retRes.lastInsertRowid);

    const insLine = db.prepare(
      `INSERT INTO return_items (
        return_id, original_item_id, card_type_id, printed_card_type_id, warehouse_id,
        description, quantity, unit_price, line_total, capacity_gb, unit_cost
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    let capState: CapacityState = getCapacityState(db);
    for (const pl of preparedLines) {
      insLine.run(
        returnId,
        pl.originalItemId,
        pl.cardTypeId,
        pl.printedCardTypeId,
        pl.warehouseId,
        pl.description,
        pl.qty,
        pl.unitPrice,
        pl.lineTotal,
        pl.capGb,
        pl.unitCost
      );

      if (pl.capGb > 0) {
        const capRet = applyCapacityReturnIn(capState, pl.capGb, pl.unitCost);
        capState = capRet.newState;
        saveCapacityState(db, capState);
        db.prepare(
          `INSERT INTO capacity_movements (
            movement_date, movement_type, qty_gb, unit_cost, total_cost,
            available_after_gb, avg_cost_after, deficit_after_gb,
            reference_type, reference_id, notes
          ) VALUES (?, 'SALE_RETURN', ?, ?, ?, ?, ?, ?, 'SALES_RETURN', ?, ?)`
        ).run(
          returnDate,
          pl.capGb,
          pl.unitCost,
          roundMoney(pl.capGb * pl.unitCost),
          capState.availableGb,
          capState.avgCostPerGb,
          capState.deficitGb,
          returnId,
          `مرتجع بيع ${returnNo} من فاتورة ${inv.invoice_no}`
        );
      }

      if (pl.printedCardTypeId && pl.warehouseId) {
        adjustPrintedCardStockInternal(db, {
          warehouseId: pl.warehouseId,
          printedCardTypeId: pl.printedCardTypeId,
          deltaQty: Math.floor(pl.qty),
          movementType: 'RETURN_IN',
          unitCost: pl.printedUnitCost,
          movementDate: returnDate,
          referenceType: 'SALES_RETURN',
          referenceId: returnId,
          notes: `مرتجع بيع ${returnNo}`,
        });
      }
    }

    // Balanced Journal Entry for Sales Return
    const lines: JournalLineDraft[] = [];
    const salesRetAcc = getAccountByCode(db, '4200');
    const arAcc = getAccountByCode(db, '1120');
    const capInvAcc = getAccountByCode(db, '1130');
    const printedInvAcc = getAccountByCode(db, '1140');
    const cogsCapAcc = getAccountByCode(db, '5100');
    const cogsPrintedAcc = getAccountByCode(db, '5110');

    if (totalAmount > 0) {
      lines.push({ accountId: salesRetAcc.id, debit: totalAmount, credit: 0, memo: `مرتجع بيع ${returnNo}` });
      if (input.settlementType === 'CASH' && input.treasuryId) {
        const tr = adjustTreasuryBalance(db, input.treasuryId, -totalAmount);
        lines.push({ accountId: tr.accountId, debit: 0, credit: totalAmount, memo: `رد نقدي لمرتجع ${returnNo}` });
      } else {
        lines.push({
          accountId: arAcc.id,
          debit: 0,
          credit: totalAmount,
          partyType: 'CUSTOMER',
          partyId: inv.customer_id,
          memo: `تخفيض ذمة العميل بمرتجع ${returnNo}`,
        });
      }
    }
    if (totalCapCostRestored > 0) {
      lines.push({ accountId: capInvAcc.id, debit: totalCapCostRestored, credit: 0, memo: `استعادة مخزون سعة ${returnNo}` });
      lines.push({ accountId: cogsCapAcc.id, debit: 0, credit: totalCapCostRestored, memo: `عكس تكلفة سعة مباعة ${returnNo}` });
    }
    if (totalPrintedCostRestored > 0) {
      lines.push({ accountId: printedInvAcc.id, debit: totalPrintedCostRestored, credit: 0, memo: `استعادة كروت مطبوعة ${returnNo}` });
      lines.push({ accountId: cogsPrintedAcc.id, debit: 0, credit: totalPrintedCostRestored, memo: `عكس تكلفة كروت ${returnNo}` });
    }

    const jeId =
      lines.length >= 2
        ? postJournalEntry(db, {
            entryDate: returnDate,
            entryType: 'AUTO',
            referenceType: 'SALES_RETURN',
            referenceId: returnId,
            description: `مرتجع بيع رقم ${returnNo} على الفاتورة ${inv.invoice_no}`,
            lines,
          })
        : null;
    if (jeId) db.prepare('UPDATE returns SET journal_entry_id = ? WHERE id = ?').run(jeId, returnId);

    logAudit(db, {
      actionType: 'CREATE',
      entityType: 'SALES_RETURN',
      entityId: returnId,
      referenceNo: returnNo,
      summary: `تسجيل مرتجع بيع ${returnNo} على فاتورة ${inv.invoice_no} بقيمة ${totalAmount}`,
    });

    return db.prepare('SELECT * FROM returns WHERE id = ?').get(returnId);
  })();
}

export function createPurchaseReturn(
  db: Database.Database,
  input: {
    originalInvoiceId: number;
    returnDate?: string;
    settlementType: 'CASH' | 'CREDIT';
    treasuryId?: number | null;
    items: Array<{ originalItemId: number; quantity: number }>;
    notes?: string;
  }
) {
  if (!input.items.length) throw new Error('يجب اختيار صنف واحد على الأقل لمرتجع الشراء.');

  return db.transaction(() => {
    const inv = db.prepare('SELECT * FROM purchase_invoices WHERE id = ?').get(input.originalInvoiceId) as
      | { id: number; invoice_no: string; supplier_id: number; status: string; subtotal: number; total: number }
      | undefined;
    if (!inv || inv.status !== 'POSTED') throw new Error('فاتورة الشراء الأصلية غير موجودة أو ملغاة.');

    if (input.settlementType === 'CASH' && !input.treasuryId) {
      throw new Error('مرتجع الشراء النقدي يتطلب تحديد الصندوق.');
    }

    const returnDate = input.returnDate || getTodayDate();
    const returnNo = generateDocNo(db, 'returns', 'return_no', 'PRET');
    const discFactor = inv.subtotal > 0 ? inv.total / inv.subtotal : 1;

    let totalAmount = 0;
    let totalCapRemoved = 0;
    let totalPrintedRemoved = 0;
    let totalOtherRemoved = 0;

    const preparedLines: Array<{
      originalItemId: number;
      itemType: string;
      printedCardTypeId: number | null;
      warehouseId: number | null;
      description: string;
      qty: number;
      unitCost: number;
      lineTotal: number;
    }> = [];

    for (const reqItem of input.items) {
      const qty = assertPositive(reqItem.quantity, 'كمية مرتجع الشراء');
      const orig = db
        .prepare('SELECT * FROM purchase_invoice_items WHERE id = ? AND invoice_id = ?')
        .get(reqItem.originalItemId, inv.id) as
        | {
            id: number;
            item_type: string;
            description: string;
            quantity: number;
            line_total: number;
            printed_card_type_id: number | null;
            warehouse_id: number | null;
          }
        | undefined;
      if (!orig) throw new Error('أحد الأصناف لا ينتمي إلى فاتورة الشراء الأصلية.');

      const prevReturned = db
        .prepare(
          `SELECT COALESCE(SUM(ri.quantity), 0) as qty
           FROM return_items ri
           JOIN returns r ON r.id = ri.return_id
           WHERE r.original_invoice_id = ? AND r.return_type = 'PURCHASE_RETURN' AND r.status = 'POSTED' AND ri.original_item_id = ?`
        )
        .get(inv.id, orig.id) as { qty: number };

      const remaining = roundQty(orig.quantity - prevReturned.qty);
      if (qty > remaining + 0.0001) {
        throw new Error(`الكمية المرتجعة (${qty}) تتجاوز المتبقي القابل للإرجاع (${remaining}).`);
      }

      const unitCost = roundCost((orig.line_total / orig.quantity) * discFactor);
      const lineTotal = roundMoney(qty * unitCost);
      totalAmount = roundMoney(totalAmount + lineTotal);

      preparedLines.push({
        originalItemId: orig.id,
        itemType: orig.item_type,
        printedCardTypeId: orig.printed_card_type_id,
        warehouseId: orig.warehouse_id,
        description: orig.description,
        qty,
        unitCost,
        lineTotal,
      });
    }

    const retRes = db
      .prepare(
        `INSERT INTO returns (
          return_no, return_type, return_date, original_invoice_id, supplier_id,
          settlement_type, treasury_id, total_amount, total_cost, notes, status
        ) VALUES (?, 'PURCHASE_RETURN', ?, ?, ?, ?, ?, ?, ?, ?, 'POSTED')`
      )
      .run(
        returnNo,
        returnDate,
        inv.id,
        inv.supplier_id,
        input.settlementType,
        input.settlementType === 'CASH' ? input.treasuryId : null,
        totalAmount,
        totalAmount,
        (input.notes ?? '').trim()
      );
    const returnId = Number(retRes.lastInsertRowid);

    const insLine = db.prepare(
      `INSERT INTO return_items (
        return_id, original_item_id, printed_card_type_id, warehouse_id,
        description, quantity, unit_price, line_total, capacity_gb, unit_cost
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    let capState: CapacityState = getCapacityState(db);
    for (const pl of preparedLines) {
      insLine.run(
        returnId,
        pl.originalItemId,
        pl.printedCardTypeId,
        pl.warehouseId,
        pl.description,
        pl.qty,
        pl.unitCost,
        pl.lineTotal,
        pl.itemType === 'CAPACITY' ? pl.qty : 0,
        pl.unitCost
      );

      if (pl.itemType === 'CAPACITY') {
        const rem = applyCapacityPurchaseReturn(capState, pl.qty);
        capState = rem.newState;
        saveCapacityState(db, capState);
        totalCapRemoved = roundMoney(totalCapRemoved + pl.lineTotal);
        db.prepare(
          `INSERT INTO capacity_movements (
            movement_date, movement_type, qty_gb, unit_cost, total_cost,
            available_after_gb, avg_cost_after, deficit_after_gb,
            reference_type, reference_id, supplier_id, notes
          ) VALUES (?, 'PURCHASE_RETURN', ?, ?, ?, ?, ?, ?, 'PURCHASE_RETURN', ?, ?, ?)`
        ).run(
          returnDate,
          -pl.qty,
          pl.unitCost,
          pl.lineTotal,
          capState.availableGb,
          capState.avgCostPerGb,
          capState.deficitGb,
          returnId,
          inv.supplier_id,
          `مرتجع شراء سعة ${returnNo}`
        );
      } else if (pl.itemType === 'PRINTED_CARDS' && pl.printedCardTypeId && pl.warehouseId) {
        adjustPrintedCardStockInternal(db, {
          warehouseId: pl.warehouseId,
          printedCardTypeId: pl.printedCardTypeId,
          deltaQty: -Math.floor(pl.qty),
          movementType: 'RETURN_OUT',
          unitCost: pl.unitCost,
          movementDate: returnDate,
          referenceType: 'PURCHASE_RETURN',
          referenceId: returnId,
          notes: `مرتجع شراء كروت ${returnNo}`,
        });
        totalPrintedRemoved = roundMoney(totalPrintedRemoved + pl.lineTotal);
      } else {
        totalOtherRemoved = roundMoney(totalOtherRemoved + pl.lineTotal);
      }
    }

    const lines: JournalLineDraft[] = [];
    const apAcc = getAccountByCode(db, '2100');
    const capInvAcc = getAccountByCode(db, '1130');
    const printedInvAcc = getAccountByCode(db, '1140');
    const otherExpAcc = getAccountByCode(db, '5260');

    if (totalAmount > 0) {
      if (input.settlementType === 'CASH' && input.treasuryId) {
        const tr = adjustTreasuryBalance(db, input.treasuryId, totalAmount);
        lines.push({ accountId: tr.accountId, debit: totalAmount, credit: 0, memo: `استرداد نقدي لمرتجع شراء ${returnNo}` });
      } else {
        lines.push({
          accountId: apAcc.id,
          debit: totalAmount,
          credit: 0,
          partyType: 'SUPPLIER',
          partyId: inv.supplier_id,
          memo: `تخفيض ذمة مورد بمرتجع شراء ${returnNo}`,
        });
      }

      if (totalCapRemoved > 0) lines.push({ accountId: capInvAcc.id, debit: 0, credit: totalCapRemoved, memo: `مرتجع سعة ${returnNo}` });
      if (totalPrintedRemoved > 0) lines.push({ accountId: printedInvAcc.id, debit: 0, credit: totalPrintedRemoved, memo: `مرتجع كروت ${returnNo}` });
      if (totalOtherRemoved > 0) lines.push({ accountId: otherExpAcc.id, debit: 0, credit: totalOtherRemoved, memo: `مرتجع مشتريات ${returnNo}` });
    }

    const jeId =
      lines.length >= 2
        ? postJournalEntry(db, {
            entryDate: returnDate,
            entryType: 'AUTO',
            referenceType: 'PURCHASE_RETURN',
            referenceId: returnId,
            description: `مرتجع شراء رقم ${returnNo} على فاتورة ${inv.invoice_no}`,
            lines,
          })
        : null;
    if (jeId) db.prepare('UPDATE returns SET journal_entry_id = ? WHERE id = ?').run(jeId, returnId);

    logAudit(db, {
      actionType: 'CREATE',
      entityType: 'PURCHASE_RETURN',
      entityId: returnId,
      referenceNo: returnNo,
      summary: `تسجيل مرتجع شراء ${returnNo} على فاتورة ${inv.invoice_no} بقيمة ${totalAmount}`,
    });

    return db.prepare('SELECT * FROM returns WHERE id = ?').get(returnId);
  })();
}
