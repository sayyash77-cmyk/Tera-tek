/**
 * Inventory Service:
 * 1. Digital Capacity Inventory (Moving Weighted Average + Deficit Isolation + Historical Recalculation)
 * 2. Printed Cards Inventory (Strictly separate: Types, Warehouses, Receive, Issue, Transfer, Stocktake & Adjustment)
 */

import type Database from 'better-sqlite3';
import {
  applyCapacityPurchase,
  applyCapacityReturnIn,
  applyCapacitySale,
  applyCapacityPurchaseReturn,
  createInitialCapacityState,
  type CapacityState,
} from '../domain/capacityEngine.ts';
import { assertNonNegative, assertPositive, roundMoney, roundQty } from '../domain/money.ts';
import { getAccountByCode, getSetting, getTodayDate, logAudit, postJournalEntry } from './helpers.ts';

// ========================= DIGITAL CAPACITY INVENTORY =========================

export function getCapacityState(db: Database.Database): CapacityState & { updatedAt: string } {
  const row = db.prepare('SELECT * FROM capacity_state WHERE id = 1').get() as {
    available_gb: number;
    avg_cost_per_gb: number;
    total_value: number;
    deficit_gb: number;
    deficit_avg_cost: number;
    updated_at: string;
  };
  return {
    availableGb: roundQty(row.available_gb),
    avgCostPerGb: row.avg_cost_per_gb,
    totalValue: roundMoney(row.total_value),
    deficitGb: roundQty(row.deficit_gb),
    deficitAvgCost: row.deficit_avg_cost,
    updatedAt: row.updated_at,
  };
}

export function saveCapacityState(db: Database.Database, state: CapacityState): void {
  db.prepare(
    `UPDATE capacity_state
     SET available_gb = ?, avg_cost_per_gb = ?, total_value = ?, deficit_gb = ?, deficit_avg_cost = ?, updated_at = datetime('now')
     WHERE id = 1`
  ).run(
    Math.max(0, roundQty(state.availableGb)),
    Math.max(0, state.avgCostPerGb),
    Math.max(0, roundMoney(state.totalValue)),
    Math.max(0, roundQty(state.deficitGb)),
    Math.max(0, state.deficitAvgCost)
  );
}

export function listCapacityMovements(
  db: Database.Database,
  opts?: { fromDate?: string; toDate?: string; type?: string; limit?: number }
) {
  return db
    .prepare(
      `SELECT cm.*, s.name as supplier_name
       FROM capacity_movements cm
       LEFT JOIN suppliers s ON s.id = cm.supplier_id
       WHERE (? = '' OR cm.movement_date >= ?)
         AND (? = '' OR cm.movement_date <= ?)
         AND (? = '' OR cm.movement_type = ?)
       ORDER BY cm.movement_date DESC, cm.id DESC
       LIMIT ?`
    )
    .all(
      opts?.fromDate ?? '',
      opts?.fromDate ?? '',
      opts?.toDate ?? '',
      opts?.toDate ?? '',
      opts?.type ?? '',
      opts?.type ?? '',
      opts?.limit ?? 200
    );
}

export function getCapacityDeficitReport(db: Database.Database) {
  const state = getCapacityState(db);
  const events = db
    .prepare(
      `SELECT * FROM capacity_movements
       WHERE movement_type IN ('DEFICIT_CREATE', 'DEFICIT_COVER')
       ORDER BY movement_date DESC, id DESC`
    )
    .all();
  return {
    currentDeficitGb: state.deficitGb,
    deficitAvgCost: state.deficitAvgCost,
    estimatedDeficitLiability: roundMoney(state.deficitGb * state.deficitAvgCost),
    allowDeficitEnabled: getSetting(db, 'allow_capacity_deficit', '0') === '1',
    events,
  };
}

/**
 * Chronologically recalculates digital capacity inventory from active (non-reversed) source movements.
 * Guarantees balanced state and zero negative physical stock.
 */
export function recalculateCapacityFromHistory(db: Database.Database, reason = 'إعادة احتساب تاريخي لمخزون السعة') {
  return db.transaction(() => {
    const allowDeficit = getSetting(db, 'allow_capacity_deficit', '0') === '1';

    // Pull active primary movements chronologically
    const rows = db
      .prepare(
        `SELECT * FROM capacity_movements
         WHERE is_reversed = 0
           AND movement_type IN ('PURCHASE', 'SALE', 'DEFICIT_CREATE', 'SALE_RETURN', 'PURCHASE_RETURN')
         ORDER BY movement_date ASC, id ASC`
      )
      .all() as Array<{
      id: number;
      movement_type: string;
      qty_gb: number;
      unit_cost: number;
      reference_type: string;
      reference_id: number | null;
    }>;

    let state = createInitialCapacityState();
    const updateRow = db.prepare(
      `UPDATE capacity_movements
       SET available_after_gb = ?, avg_cost_after = ?, deficit_after_gb = ?
       WHERE id = ?`
    );

    // Group sale + deficit_create belonging to same reference so we replay cleanly
    for (const r of rows) {
      if (r.movement_type === 'PURCHASE') {
        const res = applyCapacityPurchase(state, Math.abs(r.qty_gb), r.unit_cost);
        state = res.newState;
      } else if (r.movement_type === 'SALE' || r.movement_type === 'DEFICIT_CREATE') {
        const res = applyCapacitySale(state, Math.abs(r.qty_gb), allowDeficit || r.movement_type === 'DEFICIT_CREATE', r.unit_cost);
        state = res.newState;
      } else if (r.movement_type === 'SALE_RETURN') {
        const res = applyCapacityReturnIn(state, Math.abs(r.qty_gb), r.unit_cost);
        state = res.newState;
      } else if (r.movement_type === 'PURCHASE_RETURN') {
        const res = applyCapacityPurchaseReturn(state, Math.abs(r.qty_gb));
        state = res.newState;
      }
      updateRow.run(state.availableGb, state.avgCostPerGb, state.deficitGb, r.id);
    }

    saveCapacityState(db, state);
    logAudit(db, {
      actionType: 'RECALCULATE',
      entityType: 'CAPACITY_INVENTORY',
      summary: 'إعادة حساب مخزون السعة الرقمية ومتوسط التكلفة',
      reason,
      payload: state,
    });

    return state;
  })();
}

// ========================= PRINTED CARDS INVENTORY (STRICTLY SEPARATE) =========================

export function listPrintedCardTypes(db: Database.Database) {
  return db
    .prepare(
      `SELECT pct.*,
              COALESCE((SELECT SUM(quantity) FROM printed_card_stocks pcs WHERE pcs.printed_card_type_id = pct.id), 0) as total_stock
       FROM printed_card_types pct
       ORDER BY pct.name ASC`
    )
    .all();
}

export function createPrintedCardType(
  db: Database.Database,
  input: {
    name: string;
    faceValue?: number;
    category?: string;
    salePrice?: number;
    unitCost?: number;
    minStock?: number;
  }
) {
  const name = (input.name ?? '').trim();
  if (!name) throw new Error('اسم نوع الكرت المطبوع مطلوب.');

  const res = db
    .prepare(
      `INSERT INTO printed_card_types (name, face_value, category, sale_price, unit_cost, min_stock)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(
      name,
      roundMoney(assertNonNegative(input.faceValue ?? 0, 'القيمة الاسمية')),
      (input.category ?? 'عام').trim(),
      roundMoney(assertNonNegative(input.salePrice ?? 0, 'سعر البيع')),
      roundMoney(assertNonNegative(input.unitCost ?? 0, 'تكلفة الكرت')),
      Math.floor(assertNonNegative(input.minStock ?? 0, 'الحد الأدنى'))
    );
  const id = Number(res.lastInsertRowid);
  logAudit(db, { actionType: 'CREATE', entityType: 'PRINTED_CARD_TYPE', entityId: id, summary: `تعريف نوع كرت مطبوع: ${name}` });
  return db.prepare('SELECT * FROM printed_card_types WHERE id = ?').get(id);
}

export function listPrintedCardStocks(db: Database.Database, warehouseId?: number) {
  return db
    .prepare(
      `SELECT w.id as warehouse_id, w.name as warehouse_name,
              pct.id as printed_card_type_id, pct.name as card_name, pct.face_value, pct.category, pct.unit_cost, pct.sale_price, pct.min_stock,
              COALESCE(pcs.quantity, 0) as quantity
       FROM warehouses w
       CROSS JOIN printed_card_types pct
       LEFT JOIN printed_card_stocks pcs ON pcs.warehouse_id = w.id AND pcs.printed_card_type_id = pct.id
       WHERE w.is_active = 1 AND pct.is_active = 1
         AND (? IS NULL OR w.id = ?)
       ORDER BY w.is_main DESC, w.name ASC, pct.name ASC`
    )
    .all(warehouseId ?? null, warehouseId ?? null);
}

export function adjustPrintedCardStockInternal(
  db: Database.Database,
  params: {
    warehouseId: number;
    printedCardTypeId: number;
    deltaQty: number;
    movementType: 'RECEIVE' | 'ISSUE' | 'TRANSFER_IN' | 'TRANSFER_OUT' | 'SALE' | 'RETURN_IN' | 'RETURN_OUT' | 'ADJUSTMENT' | 'CANCEL_REVERSAL';
    unitCost: number;
    movementDate: string;
    referenceType: string;
    referenceId?: number | null;
    notes?: string;
  }
): { movementId: number; balanceAfter: number } {
  const curr = db
    .prepare('SELECT quantity FROM printed_card_stocks WHERE warehouse_id = ? AND printed_card_type_id = ?')
    .get(params.warehouseId, params.printedCardTypeId) as { quantity: number } | undefined;

  const currentQty = curr ? curr.quantity : 0;
  const newQty = currentQty + params.deltaQty;
  if (newQty < 0) {
    throw new Error(`رصيد الكروت المطبوعة في المستودع غير كافٍ. المتاح: ${currentQty}، والمطلوب خصمه: ${Math.abs(params.deltaQty)}.`);
  }

  db.prepare(
    `INSERT INTO printed_card_stocks (warehouse_id, printed_card_type_id, quantity)
     VALUES (?, ?, ?)
     ON CONFLICT(warehouse_id, printed_card_type_id) DO UPDATE SET quantity = excluded.quantity`
  ).run(params.warehouseId, params.printedCardTypeId, newQty);

  const info = db
    .prepare(
      `INSERT INTO printed_card_movements (
        warehouse_id, printed_card_type_id, movement_type, quantity, unit_cost,
        balance_after, reference_type, reference_id, notes, movement_date
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      params.warehouseId,
      params.printedCardTypeId,
      params.movementType,
      params.deltaQty,
      roundMoney(params.unitCost),
      newQty,
      params.referenceType,
      params.referenceId ?? null,
      params.notes ?? '',
      params.movementDate
    );

  return { movementId: Number(info.lastInsertRowid), balanceAfter: newQty };
}

export function receiveOrIssuePrintedCards(
  db: Database.Database,
  input: {
    warehouseId: number;
    printedCardTypeId: number;
    action: 'RECEIVE' | 'ISSUE';
    quantity: number;
    unitCost?: number;
    movementDate?: string;
    notes?: string;
  }
) {
  const qty = Math.floor(assertPositive(input.quantity, 'الكمية'));
  const card = db.prepare('SELECT * FROM printed_card_types WHERE id = ?').get(input.printedCardTypeId) as
    | { id: number; name: string; unit_cost: number }
    | undefined;
  if (!card) throw new Error('نوع الكرت المطبوع غير موجود.');

  const unitCost = roundMoney(input.unitCost ?? card.unit_cost);
  const date = input.movementDate || getTodayDate();

  return db.transaction(() => {
    const delta = input.action === 'RECEIVE' ? qty : -qty;
    const res = adjustPrintedCardStockInternal(db, {
      warehouseId: input.warehouseId,
      printedCardTypeId: input.printedCardTypeId,
      deltaQty: delta,
      movementType: input.action,
      unitCost,
      movementDate: date,
      referenceType: 'MANUAL_PRINTED_MOVEMENT',
      notes: input.notes ?? (input.action === 'RECEIVE' ? 'استلام كروت مطبوعة' : 'صرف كروت مطبوعة'),
    });

    const totalCost = roundMoney(qty * unitCost);
    if (totalCost > 0) {
      const invAcc = getAccountByCode(db, '1140');
      const adjAcc = getAccountByCode(db, '5400');
      postJournalEntry(db, {
        entryDate: date,
        entryType: 'AUTO',
        referenceType: 'PRINTED_MOVEMENT',
        referenceId: res.movementId,
        description: `${input.action === 'RECEIVE' ? 'استلام' : 'صرف'} كروت مطبوعة (${card.name}) × ${qty}`,
        lines:
          input.action === 'RECEIVE'
            ? [
                { accountId: invAcc.id, debit: totalCost, credit: 0, memo: card.name },
                { accountId: adjAcc.id, debit: 0, credit: totalCost, memo: 'مقابل استلام مخزني' },
              ]
            : [
                { accountId: adjAcc.id, debit: totalCost, credit: 0, memo: 'صرف مخزني كروت مطبوعة' },
                { accountId: invAcc.id, debit: 0, credit: totalCost, memo: card.name },
              ],
      });
    }

    logAudit(db, {
      actionType: input.action,
      entityType: 'PRINTED_CARDS',
      entityId: res.movementId,
      summary: `${input.action === 'RECEIVE' ? 'استلام' : 'صرف'} ${qty} كرت من نوع ${card.name}`,
      payload: input,
    });

    return res;
  })();
}

export function transferPrintedCards(
  db: Database.Database,
  input: {
    fromWarehouseId: number;
    toWarehouseId: number;
    printedCardTypeId: number;
    quantity: number;
    movementDate?: string;
    notes?: string;
  }
) {
  if (input.fromWarehouseId === input.toWarehouseId) {
    throw new Error('لا يمكن التحويل إلى نفس المستودع.');
  }
  const qty = Math.floor(assertPositive(input.quantity, 'الكمية المحولة'));
  const card = db.prepare('SELECT * FROM printed_card_types WHERE id = ?').get(input.printedCardTypeId) as
    | { id: number; name: string; unit_cost: number }
    | undefined;
  if (!card) throw new Error('نوع الكرت المطبوع غير موجود.');

  const date = input.movementDate || getTodayDate();

  return db.transaction(() => {
    const outRes = adjustPrintedCardStockInternal(db, {
      warehouseId: input.fromWarehouseId,
      printedCardTypeId: input.printedCardTypeId,
      deltaQty: -qty,
      movementType: 'TRANSFER_OUT',
      unitCost: card.unit_cost,
      movementDate: date,
      referenceType: 'WAREHOUSE_TRANSFER',
      notes: input.notes || 'تحويل صادر بين المستودعات',
    });

    const inRes = adjustPrintedCardStockInternal(db, {
      warehouseId: input.toWarehouseId,
      printedCardTypeId: input.printedCardTypeId,
      deltaQty: qty,
      movementType: 'TRANSFER_IN',
      unitCost: card.unit_cost,
      movementDate: date,
      referenceType: 'WAREHOUSE_TRANSFER',
      referenceId: outRes.movementId,
      notes: input.notes || 'تحويل وارد بين المستودعات',
    });

    logAudit(db, {
      actionType: 'TRANSFER',
      entityType: 'PRINTED_CARDS',
      entityId: outRes.movementId,
      summary: `تحويل ${qty} كرت (${card.name}) بين المستودعات`,
      payload: input,
    });

    return { outMovementId: outRes.movementId, inMovementId: inRes.movementId };
  })();
}

export function recordPrintedCardStocktake(
  db: Database.Database,
  input: {
    warehouseId: number;
    printedCardTypeId: number;
    actualQty: number;
    reason: string;
    stocktakeDate?: string;
  }
) {
  const actualQty = Math.floor(assertNonNegative(input.actualQty, 'الرصيد الفعلي'));
  const reason = (input.reason ?? '').trim();
  if (!reason) throw new Error('يجب إدخال سبب التسوية / الجرد.');

  const card = db.prepare('SELECT * FROM printed_card_types WHERE id = ?').get(input.printedCardTypeId) as
    | { id: number; name: string; unit_cost: number }
    | undefined;
  if (!card) throw new Error('نوع الكرت المطبوع غير موجود.');

  const date = input.stocktakeDate || getTodayDate();

  return db.transaction(() => {
    const curr = db
      .prepare('SELECT quantity FROM printed_card_stocks WHERE warehouse_id = ? AND printed_card_type_id = ?')
      .get(input.warehouseId, input.printedCardTypeId) as { quantity: number } | undefined;
    const bookQty = curr ? curr.quantity : 0;
    const diff = actualQty - bookQty;

    let movementId: number | null = null;
    let journalEntryId: number | null = null;

    if (diff !== 0) {
      const mov = adjustPrintedCardStockInternal(db, {
        warehouseId: input.warehouseId,
        printedCardTypeId: input.printedCardTypeId,
        deltaQty: diff,
        movementType: 'ADJUSTMENT',
        unitCost: card.unit_cost,
        movementDate: date,
        referenceType: 'STOCKTAKE',
        notes: `تسوية جرد: ${reason}`,
      });
      movementId = mov.movementId;

      const valueDiff = roundMoney(Math.abs(diff) * card.unit_cost);
      if (valueDiff > 0) {
        const invAcc = getAccountByCode(db, '1140');
        const adjAcc = getAccountByCode(db, '5400');
        journalEntryId = postJournalEntry(db, {
          entryDate: date,
          entryType: 'AUTO',
          referenceType: 'STOCKTAKE',
          referenceId: movementId,
          description: `تسوية جرد كروت مطبوعة (${card.name}) — فرق: ${diff}`,
          lines:
            diff > 0
              ? [
                  { accountId: invAcc.id, debit: valueDiff, credit: 0, memo: 'زيادة جرد كروت مطبوعة' },
                  { accountId: adjAcc.id, debit: 0, credit: valueDiff, memo: reason },
                ]
              : [
                  { accountId: adjAcc.id, debit: valueDiff, credit: 0, memo: reason },
                  { accountId: invAcc.id, debit: 0, credit: valueDiff, memo: 'عجز جرد كروت مطبوعة' },
                ],
        });
      }
    }

    const res = db
      .prepare(
        `INSERT INTO printed_card_stocktakes (
          warehouse_id, printed_card_type_id, book_qty, actual_qty, difference, reason, stocktake_date, movement_id, journal_entry_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(input.warehouseId, input.printedCardTypeId, bookQty, actualQty, diff, reason, date, movementId, journalEntryId);

    const id = Number(res.lastInsertRowid);
    logAudit(db, {
      actionType: 'STOCKTAKE',
      entityType: 'PRINTED_CARDS',
      entityId: id,
      summary: `جرد كروت (${card.name}): دفتري ${bookQty}، فعلي ${actualQty}، فرق ${diff}`,
      reason,
      payload: { bookQty, actualQty, diff },
    });

    return { id, bookQty, actualQty, difference: diff, movementId, journalEntryId };
  })();
}

export function listPrintedCardMovements(db: Database.Database, limit = 150) {
  return db
    .prepare(
      `SELECT m.*, w.name as warehouse_name, pct.name as card_name
       FROM printed_card_movements m
       JOIN warehouses w ON w.id = m.warehouse_id
       JOIN printed_card_types pct ON pct.id = m.printed_card_type_id
       ORDER BY m.movement_date DESC, m.id DESC
       LIMIT ?`
    )
    .all(limit);
}

export function listPrintedCardStocktakes(db: Database.Database) {
  return db
    .prepare(
      `SELECT st.*, w.name as warehouse_name, pct.name as card_name
       FROM printed_card_stocktakes st
       JOIN warehouses w ON w.id = st.warehouse_id
       JOIN printed_card_types pct ON pct.id = st.printed_card_type_id
       ORDER BY st.stocktake_date DESC, st.id DESC`
    )
    .all();
}
