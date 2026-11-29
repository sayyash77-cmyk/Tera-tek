/**
 * Master Data Service:
 * Customers (with statement of account & duplicate detection),
 * Suppliers (with statement of account),
 * Card Types, Warehouses, and Chart of Accounts.
 */

import type Database from 'better-sqlite3';
import { roundMoney, assertNonNegative } from '../domain/money.ts';
import { getAccountByCode, getTodayDate, logAudit, postJournalEntry } from './helpers.ts';

export interface CustomerWithStats {
  id: number;
  name: string;
  phone: string;
  address: string;
  notes: string;
  credit_limit: number;
  opening_balance: number;
  is_archived: number;
  created_at: string;
  total_sales: number;
  total_paid: number;
  total_returns: number;
  invoice_count: number;
  balance: number;
  last_activity: string | null;
}

export function listCustomers(db: Database.Database, opts?: { search?: string; includeArchived?: boolean }): CustomerWithStats[] {
  const rows = db
    .prepare(
      `SELECT * FROM customers
       WHERE (? = 1 OR is_archived = 0)
         AND (? = '' OR name LIKE '%' || ? || '%' OR phone LIKE '%' || ? || '%')
       ORDER BY name ASC`
    )
    .all(opts?.includeArchived ? 1 : 0, opts?.search ?? '', opts?.search ?? '', opts?.search ?? '') as Array<Record<string, unknown>>;

  return rows.map((c) => computeCustomerStats(db, c));
}

function computeCustomerStats(db: Database.Database, c: Record<string, unknown>): CustomerWithStats {
  const id = Number(c.id);
  const opening = roundMoney(Number(c.opening_balance ?? 0));

  const salesAgg = db
    .prepare(
      `SELECT COALESCE(SUM(total), 0) as total_sales,
              COALESCE(SUM(paid_amount), 0) as paid_on_inv,
              COUNT(*) as cnt,
              MAX(invoice_date) as last_dt
       FROM sales_invoices
       WHERE customer_id = ? AND status = 'POSTED'`
    )
    .get(id) as { total_sales: number; paid_on_inv: number; cnt: number; last_dt: string | null };

  const payAgg = db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) as total_rcpt, MAX(payment_date) as last_dt
       FROM payments
       WHERE customer_id = ? AND voucher_type = 'RECEIPT' AND status = 'POSTED'`
    )
    .get(id) as { total_rcpt: number; last_dt: string | null };

  const retAgg = db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN settlement_type = 'CREDIT' THEN total_amount ELSE 0 END), 0) as credit_ret,
              COALESCE(SUM(total_amount), 0) as all_ret,
              MAX(return_date) as last_dt
       FROM returns
       WHERE customer_id = ? AND return_type = 'SALES_RETURN' AND status = 'POSTED'`
    )
    .get(id) as { credit_ret: number; all_ret: number; last_dt: string | null };

  const totalPaid = roundMoney(salesAgg.paid_on_inv + payAgg.total_rcpt);
  const balance = roundMoney(opening + salesAgg.total_sales - totalPaid - retAgg.credit_ret);
  const dates = [salesAgg.last_dt, payAgg.last_dt, retAgg.last_dt].filter(Boolean) as string[];
  dates.sort();

  return {
    id,
    name: String(c.name),
    phone: String(c.phone ?? ''),
    address: String(c.address ?? ''),
    notes: String(c.notes ?? ''),
    credit_limit: roundMoney(Number(c.credit_limit ?? 0)),
    opening_balance: opening,
    is_archived: Number(c.is_archived ?? 0),
    created_at: String(c.created_at),
    total_sales: roundMoney(salesAgg.total_sales),
    total_paid: totalPaid,
    total_returns: roundMoney(retAgg.all_ret),
    invoice_count: salesAgg.cnt,
    balance,
    last_activity: dates.length ? dates[dates.length - 1] : null,
  };
}

export function getCustomerById(db: Database.Database, id: number): CustomerWithStats {
  const row = db.prepare('SELECT * FROM customers WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!row) throw new Error('العميل غير موجود.');
  return computeCustomerStats(db, row);
}

export function findDuplicateCustomerSuggestions(db: Database.Database, name: string, phone: string, excludeId?: number) {
  const cleanName = name.trim();
  const cleanPhone = phone.trim();
  return db
    .prepare(
      `SELECT id, name, phone FROM customers
       WHERE id != COALESCE(?, -1)
         AND (LOWER(TRIM(name)) = LOWER(?) OR (? != '' AND TRIM(phone) = ?))`
    )
    .all(excludeId ?? null, cleanName, cleanPhone, cleanPhone) as Array<{ id: number; name: string; phone: string }>;
}

export function createCustomer(
  db: Database.Database,
  input: {
    name: string;
    phone?: string;
    address?: string;
    notes?: string;
    creditLimit?: number;
    openingBalance?: number;
    confirmDuplicate?: boolean;
  }
) {
  const name = (input.name ?? '').trim();
  if (!name) throw new Error('اسم العميل مطلوب.');
  const phone = (input.phone ?? '').trim();
  const creditLimit = roundMoney(assertNonNegative(input.creditLimit ?? 0, 'الحد الائتماني'));
  const openingBalance = roundMoney(Number(input.openingBalance ?? 0));

  if (!input.confirmDuplicate) {
    const dups = findDuplicateCustomerSuggestions(db, name, phone);
    if (dups.length > 0) {
      const err = new Error(`يوجد عميل مشابه بالفعل (${dups[0].name}). يرجى المراجعة أو تأكيد الإضافة.`) as Error & {
        code?: string;
        duplicates?: unknown;
      };
      err.code = 'POTENTIAL_DUPLICATE';
      err.duplicates = dups;
      throw err;
    }
  }

  return db.transaction(() => {
    const res = db
      .prepare(
        `INSERT INTO customers (name, phone, address, notes, credit_limit, opening_balance)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(name, phone, (input.address ?? '').trim(), (input.notes ?? '').trim(), creditLimit, openingBalance);

    const customerId = Number(res.lastInsertRowid);

    // Post opening balance journal if non-zero
    if (openingBalance !== 0) {
      const arAcc = getAccountByCode(db, '1120');
      const eqAcc = getAccountByCode(db, '3300');
      const absVal = Math.abs(openingBalance);
      postJournalEntry(db, {
        entryDate: getTodayDate(),
        entryType: 'OPENING',
        referenceType: 'CUSTOMER_OPENING',
        referenceId: customerId,
        description: `رصيد افتتاحي للعميل: ${name}`,
        lines:
          openingBalance > 0
            ? [
                { accountId: arAcc.id, debit: absVal, credit: 0, partyType: 'CUSTOMER', partyId: customerId, memo: `رصيد افتتاحي ${name}` },
                { accountId: eqAcc.id, debit: 0, credit: absVal, memo: `مقابل رصيد افتتاحي ${name}` },
              ]
            : [
                { accountId: eqAcc.id, debit: absVal, credit: 0, memo: `مقابل رصيد دائن افتتاحي ${name}` },
                { accountId: arAcc.id, debit: 0, credit: absVal, partyType: 'CUSTOMER', partyId: customerId, memo: `رصيد دائن افتتاحي ${name}` },
              ],
      });
    }

    logAudit(db, {
      actionType: 'CREATE',
      entityType: 'CUSTOMER',
      entityId: customerId,
      summary: `إضافة عميل جديد: ${name}`,
      payload: { name, phone, creditLimit, openingBalance },
    });

    return getCustomerById(db, customerId);
  })();
}

export function updateCustomer(
  db: Database.Database,
  id: number,
  input: { name?: string; phone?: string; address?: string; notes?: string; creditLimit?: number; isArchived?: boolean }
) {
  const existing = db.prepare('SELECT * FROM customers WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!existing) throw new Error('العميل غير موجود.');

  const name = input.name !== undefined ? input.name.trim() : String(existing.name);
  if (!name) throw new Error('اسم العميل لا يمكن أن يكون فارغاً.');
  const creditLimit =
    input.creditLimit !== undefined
      ? roundMoney(assertNonNegative(input.creditLimit, 'الحد الائتماني'))
      : Number(existing.credit_limit);

  db.transaction(() => {
    db.prepare(
      `UPDATE customers
       SET name = ?, phone = ?, address = ?, notes = ?, credit_limit = ?, is_archived = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      name,
      input.phone !== undefined ? input.phone.trim() : existing.phone,
      input.address !== undefined ? input.address.trim() : existing.address,
      input.notes !== undefined ? input.notes.trim() : existing.notes,
      creditLimit,
      input.isArchived !== undefined ? (input.isArchived ? 1 : 0) : existing.is_archived,
      id
    );

    logAudit(db, {
      actionType: 'UPDATE',
      entityType: 'CUSTOMER',
      entityId: id,
      summary: `تعديل بيانات العميل: ${name}`,
      payload: input,
    });
  })();

  return getCustomerById(db, id);
}

export interface StatementLine {
  date: string;
  docNo: string;
  type: string;
  description: string;
  debit: number;
  credit: number;
  runningBalance: number;
}

export function getCustomerStatement(
  db: Database.Database,
  customerId: number,
  fromDate: string,
  toDate: string
) {
  const customer = getCustomerById(db, customerId);

  // Gather ALL chronological financial events for this customer
  interface RawEvent {
    date: string;
    sortKey: string;
    docNo: string;
    type: string;
    description: string;
    debit: number;
    credit: number;
  }

  const events: RawEvent[] = [];

  const invoices = db
    .prepare(
      `SELECT id, invoice_no, invoice_date, total, paid_amount, payment_method, notes
       FROM sales_invoices WHERE customer_id = ? AND status = 'POSTED'`
    )
    .all(customerId) as Array<{
    id: number;
    invoice_no: string;
    invoice_date: string;
    total: number;
    paid_amount: number;
    payment_method: string;
    notes: string;
  }>;

  for (const inv of invoices) {
    events.push({
      date: inv.invoice_date,
      sortKey: `${inv.invoice_date}-1-${String(inv.id).padStart(8, '0')}`,
      docNo: inv.invoice_no,
      type: 'فاتورة بيع',
      description: inv.notes ? `فاتورة بيع ${inv.invoice_no} — ${inv.notes}` : `فاتورة بيع رقم ${inv.invoice_no}`,
      debit: roundMoney(inv.total),
      credit: 0,
    });
    if (inv.paid_amount > 0) {
      events.push({
        date: inv.invoice_date,
        sortKey: `${inv.invoice_date}-2-${String(inv.id).padStart(8, '0')}`,
        docNo: inv.invoice_no,
        type: 'سداد مع الفاتورة',
        description: `دفعة (${inv.payment_method}) على فاتورة ${inv.invoice_no}`,
        debit: 0,
        credit: roundMoney(inv.paid_amount),
      });
    }
  }

  const receipts = db
    .prepare(
      `SELECT id, voucher_no, payment_date, amount, payment_method, notes
       FROM payments WHERE customer_id = ? AND voucher_type = 'RECEIPT' AND status = 'POSTED'`
    )
    .all(customerId) as Array<{
    id: number;
    voucher_no: string;
    payment_date: string;
    amount: number;
    payment_method: string;
    notes: string;
  }>;

  for (const r of receipts) {
    events.push({
      date: r.payment_date,
      sortKey: `${r.payment_date}-3-${String(r.id).padStart(8, '0')}`,
      docNo: r.voucher_no,
      type: 'سند قبض',
      description: r.notes ? `سند قبض (${r.payment_method}) — ${r.notes}` : `سند قبض رقم ${r.voucher_no}`,
      debit: 0,
      credit: roundMoney(r.amount),
    });
  }

  const returns = db
    .prepare(
      `SELECT id, return_no, return_date, total_amount, settlement_type, notes
       FROM returns WHERE customer_id = ? AND return_type = 'SALES_RETURN' AND status = 'POSTED'`
    )
    .all(customerId) as Array<{
    id: number;
    return_no: string;
    return_date: string;
    total_amount: number;
    settlement_type: string;
    notes: string;
  }>;

  for (const ret of returns) {
    if (ret.settlement_type === 'CREDIT') {
      events.push({
        date: ret.return_date,
        sortKey: `${ret.return_date}-4-${String(ret.id).padStart(8, '0')}`,
        docNo: ret.return_no,
        type: 'مرتجع بيع آجل',
        description: ret.notes ? `مرتجع بيع ${ret.return_no} — ${ret.notes}` : `مرتجع بيع رقم ${ret.return_no}`,
        debit: 0,
        credit: roundMoney(ret.total_amount),
      });
    }
  }

  events.sort((a, b) => a.sortKey.localeCompare(b.sortKey));

  let openingBalance = roundMoney(customer.opening_balance);
  const lines: StatementLine[] = [];
  let periodDebit = 0;
  let periodCredit = 0;

  for (const ev of events) {
    if (fromDate && ev.date < fromDate) {
      openingBalance = roundMoney(openingBalance + ev.debit - ev.credit);
    } else if (!toDate || ev.date <= toDate) {
      periodDebit = roundMoney(periodDebit + ev.debit);
      periodCredit = roundMoney(periodCredit + ev.credit);
      const prev = lines.length ? lines[lines.length - 1].runningBalance : openingBalance;
      const runningBalance = roundMoney(prev + ev.debit - ev.credit);
      lines.push({
        date: ev.date,
        docNo: ev.docNo,
        type: ev.type,
        description: ev.description,
        debit: ev.debit,
        credit: ev.credit,
        runningBalance,
      });
    }
  }

  const closingBalance = lines.length ? lines[lines.length - 1].runningBalance : openingBalance;

  return {
    customer,
    fromDate,
    toDate,
    openingBalance,
    periodDebit,
    periodCredit,
    closingBalance,
    lines,
  };
}

// ========================= SUPPLIERS =========================

export interface SupplierWithStats {
  id: number;
  name: string;
  phone: string;
  address: string;
  notes: string;
  opening_balance: number;
  is_archived: number;
  created_at: string;
  total_purchases: number;
  total_paid: number;
  total_returns: number;
  balance: number;
  last_activity: string | null;
}

function computeSupplierStats(db: Database.Database, s: Record<string, unknown>): SupplierWithStats {
  const id = Number(s.id);
  const opening = roundMoney(Number(s.opening_balance ?? 0));

  const purAgg = db
    .prepare(
      `SELECT COALESCE(SUM(total), 0) as total_pur,
              COALESCE(SUM(paid_amount), 0) as paid_on_inv,
              MAX(invoice_date) as last_dt
       FROM purchase_invoices
       WHERE supplier_id = ? AND status = 'POSTED'`
    )
    .get(id) as { total_pur: number; paid_on_inv: number; last_dt: string | null };

  const payAgg = db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) as total_pay, MAX(payment_date) as last_dt
       FROM payments
       WHERE supplier_id = ? AND voucher_type = 'PAYMENT' AND status = 'POSTED'`
    )
    .get(id) as { total_pay: number; last_dt: string | null };

  const retAgg = db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN settlement_type = 'CREDIT' THEN total_amount ELSE 0 END), 0) as credit_ret,
              COALESCE(SUM(total_amount), 0) as all_ret,
              MAX(return_date) as last_dt
       FROM returns
       WHERE supplier_id = ? AND return_type = 'PURCHASE_RETURN' AND status = 'POSTED'`
    )
    .get(id) as { credit_ret: number; all_ret: number; last_dt: string | null };

  const totalPaid = roundMoney(purAgg.paid_on_inv + payAgg.total_pay);
  // Positive balance = amount we OWE the supplier (Credit normal side)
  const balance = roundMoney(opening + purAgg.total_pur - totalPaid - retAgg.credit_ret);
  const dates = [purAgg.last_dt, payAgg.last_dt, retAgg.last_dt].filter(Boolean) as string[];
  dates.sort();

  return {
    id,
    name: String(s.name),
    phone: String(s.phone ?? ''),
    address: String(s.address ?? ''),
    notes: String(s.notes ?? ''),
    opening_balance: opening,
    is_archived: Number(s.is_archived ?? 0),
    created_at: String(s.created_at),
    total_purchases: roundMoney(purAgg.total_pur),
    total_paid: totalPaid,
    total_returns: roundMoney(retAgg.all_ret),
    balance,
    last_activity: dates.length ? dates[dates.length - 1] : null,
  };
}

export function listSuppliers(db: Database.Database, opts?: { search?: string; includeArchived?: boolean }): SupplierWithStats[] {
  const rows = db
    .prepare(
      `SELECT * FROM suppliers
       WHERE (? = 1 OR is_archived = 0)
         AND (? = '' OR name LIKE '%' || ? || '%' OR phone LIKE '%' || ? || '%')
       ORDER BY name ASC`
    )
    .all(opts?.includeArchived ? 1 : 0, opts?.search ?? '', opts?.search ?? '', opts?.search ?? '') as Array<Record<string, unknown>>;

  return rows.map((s) => computeSupplierStats(db, s));
}

export function getSupplierById(db: Database.Database, id: number): SupplierWithStats {
  const row = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!row) throw new Error('المورد غير موجود.');
  return computeSupplierStats(db, row);
}

export function createSupplier(
  db: Database.Database,
  input: { name: string; phone?: string; address?: string; notes?: string; openingBalance?: number }
) {
  const name = (input.name ?? '').trim();
  if (!name) throw new Error('اسم المورد مطلوب.');
  const openingBalance = roundMoney(Number(input.openingBalance ?? 0));

  return db.transaction(() => {
    const res = db
      .prepare(
        `INSERT INTO suppliers (name, phone, address, notes, opening_balance)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(name, (input.phone ?? '').trim(), (input.address ?? '').trim(), (input.notes ?? '').trim(), openingBalance);
    const supplierId = Number(res.lastInsertRowid);

    if (openingBalance !== 0) {
      const apAcc = getAccountByCode(db, '2100');
      const eqAcc = getAccountByCode(db, '3300');
      const absVal = Math.abs(openingBalance);
      postJournalEntry(db, {
        entryDate: getTodayDate(),
        entryType: 'OPENING',
        referenceType: 'SUPPLIER_OPENING',
        referenceId: supplierId,
        description: `رصيد افتتاحي للمورد: ${name}`,
        lines:
          openingBalance > 0
            ? [
                { accountId: eqAcc.id, debit: absVal, credit: 0, memo: `مقابل رصيد افتتاحي مورد ${name}` },
                { accountId: apAcc.id, debit: 0, credit: absVal, partyType: 'SUPPLIER', partyId: supplierId, memo: `رصيد افتتاحي ${name}` },
              ]
            : [
                { accountId: apAcc.id, debit: absVal, credit: 0, partyType: 'SUPPLIER', partyId: supplierId, memo: `رصيد مدين افتتاحي ${name}` },
                { accountId: eqAcc.id, debit: 0, credit: absVal, memo: `مقابل رصيد مدين مورد ${name}` },
              ],
      });
    }

    logAudit(db, {
      actionType: 'CREATE',
      entityType: 'SUPPLIER',
      entityId: supplierId,
      summary: `إضافة مورد جديد: ${name}`,
      payload: input,
    });

    return getSupplierById(db, supplierId);
  })();
}

export function updateSupplier(
  db: Database.Database,
  id: number,
  input: { name?: string; phone?: string; address?: string; notes?: string; isArchived?: boolean }
) {
  const existing = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!existing) throw new Error('المورد غير موجود.');
  const name = input.name !== undefined ? input.name.trim() : String(existing.name);
  if (!name) throw new Error('اسم المورد لا يمكن أن يكون فارغاً.');

  db.transaction(() => {
    db.prepare(
      `UPDATE suppliers SET name = ?, phone = ?, address = ?, notes = ?, is_archived = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      name,
      input.phone !== undefined ? input.phone.trim() : existing.phone,
      input.address !== undefined ? input.address.trim() : existing.address,
      input.notes !== undefined ? input.notes.trim() : existing.notes,
      input.isArchived !== undefined ? (input.isArchived ? 1 : 0) : existing.is_archived,
      id
    );
    logAudit(db, { actionType: 'UPDATE', entityType: 'SUPPLIER', entityId: id, summary: `تعديل بيانات المورد: ${name}`, payload: input });
  })();

  return getSupplierById(db, id);
}

export function getSupplierStatement(db: Database.Database, supplierId: number, fromDate: string, toDate: string) {
  const supplier = getSupplierById(db, supplierId);
  interface RawEvent {
    date: string;
    sortKey: string;
    docNo: string;
    type: string;
    description: string;
    debit: number;
    credit: number;
  }
  const events: RawEvent[] = [];

  const purchases = db
    .prepare(`SELECT id, invoice_no, invoice_date, total, paid_amount, payment_method, notes FROM purchase_invoices WHERE supplier_id = ? AND status = 'POSTED'`)
    .all(supplierId) as Array<{ id: number; invoice_no: string; invoice_date: string; total: number; paid_amount: number; payment_method: string; notes: string }>;

  for (const p of purchases) {
    events.push({
      date: p.invoice_date,
      sortKey: `${p.invoice_date}-1-${String(p.id).padStart(8, '0')}`,
      docNo: p.invoice_no,
      type: 'فاتورة شراء',
      description: p.notes ? `فاتورة شراء ${p.invoice_no} — ${p.notes}` : `فاتورة شراء رقم ${p.invoice_no}`,
      debit: 0,
      credit: roundMoney(p.total),
    });
    if (p.paid_amount > 0) {
      events.push({
        date: p.invoice_date,
        sortKey: `${p.invoice_date}-2-${String(p.id).padStart(8, '0')}`,
        docNo: p.invoice_no,
        type: 'سداد مع الشراء',
        description: `دفعة (${p.payment_method}) لفاتورة شراء ${p.invoice_no}`,
        debit: roundMoney(p.paid_amount),
        credit: 0,
      });
    }
  }

  const payments = db
    .prepare(`SELECT id, voucher_no, payment_date, amount, payment_method, notes FROM payments WHERE supplier_id = ? AND voucher_type = 'PAYMENT' AND status = 'POSTED'`)
    .all(supplierId) as Array<{ id: number; voucher_no: string; payment_date: string; amount: number; payment_method: string; notes: string }>;

  for (const pay of payments) {
    events.push({
      date: pay.payment_date,
      sortKey: `${pay.payment_date}-3-${String(pay.id).padStart(8, '0')}`,
      docNo: pay.voucher_no,
      type: 'سند صرف',
      description: pay.notes ? `سند صرف (${pay.payment_method}) — ${pay.notes}` : `سند صرف رقم ${pay.voucher_no}`,
      debit: roundMoney(pay.amount),
      credit: 0,
    });
  }

  const returns = db
    .prepare(`SELECT id, return_no, return_date, total_amount, settlement_type, notes FROM returns WHERE supplier_id = ? AND return_type = 'PURCHASE_RETURN' AND status = 'POSTED'`)
    .all(supplierId) as Array<{ id: number; return_no: string; return_date: string; total_amount: number; settlement_type: string; notes: string }>;

  for (const ret of returns) {
    if (ret.settlement_type === 'CREDIT') {
      events.push({
        date: ret.return_date,
        sortKey: `${ret.return_date}-4-${String(ret.id).padStart(8, '0')}`,
        docNo: ret.return_no,
        type: 'مرتجع شراء آجل',
        description: ret.notes ? `مرتجع شراء ${ret.return_no} — ${ret.notes}` : `مرتجع شراء رقم ${ret.return_no}`,
        debit: roundMoney(ret.total_amount),
        credit: 0,
      });
    }
  }

  events.sort((a, b) => a.sortKey.localeCompare(b.sortKey));

  let openingBalance = roundMoney(supplier.opening_balance);
  const lines: StatementLine[] = [];
  let periodDebit = 0;
  let periodCredit = 0;

  for (const ev of events) {
    if (fromDate && ev.date < fromDate) {
      openingBalance = roundMoney(openingBalance + ev.credit - ev.debit);
    } else if (!toDate || ev.date <= toDate) {
      periodDebit = roundMoney(periodDebit + ev.debit);
      periodCredit = roundMoney(periodCredit + ev.credit);
      const prev = lines.length ? lines[lines.length - 1].runningBalance : openingBalance;
      const runningBalance = roundMoney(prev + ev.credit - ev.debit);
      lines.push({
        date: ev.date,
        docNo: ev.docNo,
        type: ev.type,
        description: ev.description,
        debit: ev.debit,
        credit: ev.credit,
        runningBalance,
      });
    }
  }

  const closingBalance = lines.length ? lines[lines.length - 1].runningBalance : openingBalance;

  return {
    supplier,
    fromDate,
    toDate,
    openingBalance,
    periodDebit,
    periodCredit,
    closingBalance,
    lines,
  };
}

// ========================= CARD TYPES (DIGITAL PACKAGES) =========================

export function listCardTypes(db: Database.Database, opts?: { includeArchived?: boolean; search?: string }) {
  return db
    .prepare(
      `SELECT ct.*, pct.name as printed_card_type_name
       FROM card_types ct
       LEFT JOIN printed_card_types pct ON pct.id = ct.printed_card_type_id
       WHERE (? = 1 OR ct.is_archived = 0)
         AND (? = '' OR ct.name LIKE '%' || ? || '%')
       ORDER BY ct.sale_price ASC, ct.name ASC`
    )
    .all(opts?.includeArchived ? 1 : 0, opts?.search ?? '', opts?.search ?? '');
}

export function createCardType(
  db: Database.Database,
  input: {
    name: string;
    cardValue?: number;
    durationDays?: number;
    capacityGb?: number;
    salePrice: number;
    estimatedCost?: number;
    optionalFee?: number;
    printedCardTypeId?: number | null;
    notes?: string;
  }
) {
  const name = (input.name ?? '').trim();
  if (!name) throw new Error('اسم نوع البطاقة مطلوب.');
  const salePrice = roundMoney(assertNonNegative(input.salePrice, 'سعر البيع'));
  const capacityGb = assertNonNegative(input.capacityGb ?? 0, 'كمية السعة');
  const durationDays = Math.floor(assertNonNegative(input.durationDays ?? 30, 'المدة'));
  const cardValue = roundMoney(assertNonNegative(input.cardValue ?? salePrice, 'قيمة البطاقة'));
  const estimatedCost = roundMoney(assertNonNegative(input.estimatedCost ?? 0, 'التكلفة التقديرية'));
  const optionalFee = roundMoney(assertNonNegative(input.optionalFee ?? 0, 'العبء الاختياري'));

  const res = db
    .prepare(
      `INSERT INTO card_types (name, card_value, duration_days, capacity_gb, sale_price, estimated_cost, optional_fee, printed_card_type_id, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(name, cardValue, durationDays, capacityGb, salePrice, estimatedCost, optionalFee, input.printedCardTypeId ?? null, (input.notes ?? '').trim());

  const id = Number(res.lastInsertRowid);
  logAudit(db, { actionType: 'CREATE', entityType: 'CARD_TYPE', entityId: id, summary: `تعريف نوع بطاقة جديد: ${name}`, payload: input });
  return db.prepare('SELECT * FROM card_types WHERE id = ?').get(id);
}

export function updateCardType(
  db: Database.Database,
  id: number,
  input: {
    name?: string;
    cardValue?: number;
    durationDays?: number;
    capacityGb?: number;
    salePrice?: number;
    estimatedCost?: number;
    optionalFee?: number;
    printedCardTypeId?: number | null;
    notes?: string;
    isArchived?: boolean;
  }
) {
  const ex = db.prepare('SELECT * FROM card_types WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!ex) throw new Error('نوع البطاقة غير موجود.');

  db.prepare(
    `UPDATE card_types
     SET name = ?, card_value = ?, duration_days = ?, capacity_gb = ?, sale_price = ?,
         estimated_cost = ?, optional_fee = ?, printed_card_type_id = ?, notes = ?, is_archived = ?, updated_at = datetime('now')
     WHERE id = ?`
  ).run(
    input.name !== undefined ? input.name.trim() : ex.name,
    input.cardValue !== undefined ? roundMoney(assertNonNegative(input.cardValue, 'قيمة البطاقة')) : ex.card_value,
    input.durationDays !== undefined ? Math.floor(assertNonNegative(input.durationDays, 'المدة')) : ex.duration_days,
    input.capacityGb !== undefined ? assertNonNegative(input.capacityGb, 'كمية السعة') : ex.capacity_gb,
    input.salePrice !== undefined ? roundMoney(assertNonNegative(input.salePrice, 'سعر البيع')) : ex.sale_price,
    input.estimatedCost !== undefined ? roundMoney(assertNonNegative(input.estimatedCost, 'التكلفة التقديرية')) : ex.estimated_cost,
    input.optionalFee !== undefined ? roundMoney(assertNonNegative(input.optionalFee, 'العبء الاختياري')) : ex.optional_fee,
    input.printedCardTypeId !== undefined ? input.printedCardTypeId : ex.printed_card_type_id,
    input.notes !== undefined ? input.notes.trim() : ex.notes,
    input.isArchived !== undefined ? (input.isArchived ? 1 : 0) : ex.is_archived,
    id
  );
  logAudit(db, { actionType: 'UPDATE', entityType: 'CARD_TYPE', entityId: id, summary: `تحديث نوع بطاقة #${id}`, payload: input });
  return db.prepare('SELECT * FROM card_types WHERE id = ?').get(id);
}

// ========================= WAREHOUSES =========================

export function listWarehouses(db: Database.Database) {
  return db.prepare('SELECT * FROM warehouses ORDER BY is_main DESC, name ASC').all();
}

export function createWarehouse(db: Database.Database, input: { name: string; location?: string }) {
  const name = (input.name ?? '').trim();
  if (!name) throw new Error('اسم المستودع مطلوب.');
  const res = db
    .prepare('INSERT INTO warehouses (name, location, is_main, is_active) VALUES (?, ?, 0, 1)')
    .run(name, (input.location ?? '').trim());
  const id = Number(res.lastInsertRowid);
  logAudit(db, { actionType: 'CREATE', entityType: 'WAREHOUSE', entityId: id, summary: `إنشاء مستودع جديد: ${name}` });
  return db.prepare('SELECT * FROM warehouses WHERE id = ?').get(id);
}

// ========================= CHART OF ACCOUNTS =========================

export function listAccounts(db: Database.Database) {
  return db
    .prepare(
      `SELECT a.*,
              COALESCE((SELECT SUM(jl.debit) FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id WHERE jl.account_id = a.id), 0) as total_debit,
              COALESCE((SELECT SUM(jl.credit) FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id WHERE jl.account_id = a.id), 0) as total_credit
       FROM accounts a
       ORDER BY a.code ASC`
    )
    .all()
    .map((row) => {
      const r = row as Record<string, unknown>;
      const open = roundMoney(Number(r.opening_balance ?? 0));
      const d = roundMoney(Number(r.total_debit ?? 0));
      const c = roundMoney(Number(r.total_credit ?? 0));
      const balance = r.normal_side === 'DEBIT' ? roundMoney(open + d - c) : roundMoney(open + c - d);
      return { ...r, balance };
    });
}

export function createAccount(
  db: Database.Database,
  input: {
    code: string;
    name: string;
    type: 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE';
    parentId?: number | null;
    openingBalance?: number;
  }
) {
  const code = (input.code ?? '').trim();
  const name = (input.name ?? '').trim();
  if (!code || !name) throw new Error('رمز الحساب واسمه مطلوبان.');

  const expectedPrefix: Record<string, string> = {
    ASSET: '1',
    LIABILITY: '2',
    EQUITY: '3',
    REVENUE: '4',
    EXPENSE: '5',
  };
  if (!code.startsWith(expectedPrefix[input.type])) {
    throw new Error(`يجب أن يبدأ رمز حساب من نوع ${input.type} بالرقم ${expectedPrefix[input.type]}.`);
  }

  const normalSide = input.type === 'ASSET' || input.type === 'EXPENSE' ? 'DEBIT' : 'CREDIT';
  const opening = roundMoney(Number(input.openingBalance ?? 0));

  return db.transaction(() => {
    const res = db
      .prepare(
        `INSERT INTO accounts (code, name, type, normal_side, parent_id, is_system, opening_balance)
         VALUES (?, ?, ?, ?, ?, 0, ?)`
      )
      .run(code, name, input.type, normalSide, input.parentId ?? null, opening);
    const id = Number(res.lastInsertRowid);

    if (opening !== 0) {
      const eqAcc = getAccountByCode(db, '3300');
      const absVal = Math.abs(opening);
      const isDebitEntry = (normalSide === 'DEBIT' && opening > 0) || (normalSide === 'CREDIT' && opening < 0);
      postJournalEntry(db, {
        entryDate: getTodayDate(),
        entryType: 'OPENING',
        referenceType: 'ACCOUNT_OPENING',
        referenceId: id,
        description: `رصيد افتتاحي للحساب ${code} - ${name}`,
        lines: isDebitEntry
          ? [
              { accountId: id, debit: absVal, credit: 0, memo: 'رصيد افتتاحي' },
              { accountId: eqAcc.id, debit: 0, credit: absVal, memo: 'مقابل رصيد افتتاحي' },
            ]
          : [
              { accountId: eqAcc.id, debit: absVal, credit: 0, memo: 'مقابل رصيد افتتاحي' },
              { accountId: id, debit: 0, credit: absVal, memo: 'رصيد افتتاحي' },
            ],
      });
    }

    logAudit(db, { actionType: 'CREATE', entityType: 'ACCOUNT', entityId: id, referenceNo: code, summary: `إضافة حساب: ${code} - ${name}` });
    return db.prepare('SELECT * FROM accounts WHERE id = ?').get(id);
  })();
}
