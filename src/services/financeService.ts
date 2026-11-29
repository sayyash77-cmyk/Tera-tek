/**
 * Finance & Accounting Service:
 * - Payments (Receipt & Payment Vouchers, Invoice Allocation, Cancellation)
 * - Treasuries (CRUD, Statement, Balanced Transfers)
 * - Expenses (System + Custom Categories, Record, Cancel)
 * - Accounting (Manual Journal, General Ledger, Trial Balance, Income Statement)
 * - Fixed Assets & Periodic Depreciation (Straight-Line & Declining Balance)
 */

import type Database from 'better-sqlite3';
import {
  computeIncomeStatement,
  computeTrialBalance,
  type AccountType,
  type IncomeStatementAccountItem,
  type JournalLineDraft,
  type NormalSide,
  type TrialBalanceInputRow,
} from '../domain/accountingEngine.ts';
import { calculateMonthlyDepreciation, type DepreciationMethod } from '../domain/depreciationEngine.ts';
import { assertNonNegative, assertPositive, roundMoney } from '../domain/money.ts';
import {
  adjustTreasuryBalance,
  generateDocNo,
  getAccountByCode,
  getTodayDate,
  logAudit,
  postJournalEntry,
  reverseJournalEntry,
} from './helpers.ts';

// ========================= TREASURIES =========================

export function listTreasuries(db: Database.Database) {
  return db
    .prepare(
      `SELECT t.*, a.code as account_code
       FROM treasuries t
       JOIN accounts a ON a.id = t.account_id
       ORDER BY t.is_main DESC, t.name ASC`
    )
    .all();
}

export function createTreasury(db: Database.Database, input: { name: string; openingBalance?: number; notes?: string }) {
  const name = (input.name ?? '').trim();
  if (!name) throw new Error('اسم الصندوق مطلوب.');
  const opening = roundMoney(assertNonNegative(input.openingBalance ?? 0, 'الرصيد الافتتاحي'));

  return db.transaction(() => {
    const parentAcc = getAccountByCode(db, '1110');
    const countRow = db.prepare(`SELECT COUNT(*) as c FROM accounts WHERE code LIKE '111%'`).get() as { c: number };
    let codeNum = 1111 + countRow.c;
    while (db.prepare('SELECT 1 FROM accounts WHERE code = ?').get(String(codeNum))) {
      codeNum++;
    }

    const accRes = db
      .prepare(
        `INSERT INTO accounts (code, name, type, normal_side, parent_id, is_system, opening_balance)
         VALUES (?, ?, 'ASSET', 'DEBIT', ?, 0, ?)`
      )
      .run(String(codeNum), name, parentAcc.id, 0);
    const accountId = Number(accRes.lastInsertRowid);

    const trRes = db
      .prepare(
        `INSERT INTO treasuries (name, account_id, is_main, opening_balance, current_balance, notes)
         VALUES (?, ?, 0, ?, ?, ?)`
      )
      .run(name, accountId, opening, opening, (input.notes ?? '').trim());
    const treasuryId = Number(trRes.lastInsertRowid);

    if (opening > 0) {
      const eqAcc = getAccountByCode(db, '3300');
      postJournalEntry(db, {
        entryDate: getTodayDate(),
        entryType: 'OPENING',
        referenceType: 'TREASURY_OPENING',
        referenceId: treasuryId,
        description: `رصيد افتتاحي للصندوق: ${name}`,
        lines: [
          { accountId, debit: opening, credit: 0, memo: `رصيد افتتاحي ${name}` },
          { accountId: eqAcc.id, debit: 0, credit: opening, memo: `مقابل رصيد افتتاحي ${name}` },
        ],
      });
    }

    logAudit(db, { actionType: 'CREATE', entityType: 'TREASURY', entityId: treasuryId, summary: `إنشاء صندوق جديد: ${name}` });
    return db.prepare('SELECT * FROM treasuries WHERE id = ?').get(treasuryId);
  })();
}

export function transferBetweenTreasuries(
  db: Database.Database,
  input: {
    fromTreasuryId: number;
    toTreasuryId: number;
    amount: number;
    transferDate?: string;
    referenceNo?: string;
    notes?: string;
  }
) {
  if (input.fromTreasuryId === input.toTreasuryId) {
    throw new Error('لا يمكن التحويل من الصندوق إلى نفسه.');
  }
  const amount = roundMoney(assertPositive(input.amount, 'مبلغ التحويل'));
  const date = input.transferDate || getTodayDate();

  return db.transaction(() => {
    const fromTr = adjustTreasuryBalance(db, input.fromTreasuryId, -amount);
    const toTr = adjustTreasuryBalance(db, input.toTreasuryId, amount);
    const transferNo = generateDocNo(db, 'treasury_transfers', 'transfer_no', 'TRF');

    const jeId = postJournalEntry(db, {
      entryDate: date,
      entryType: 'AUTO',
      referenceType: 'TREASURY_TRANSFER',
      description: `تحويل بين الصناديق (${transferNo})`,
      lines: [
        { accountId: toTr.accountId, debit: amount, credit: 0, memo: `تحويل وارد ${transferNo}` },
        { accountId: fromTr.accountId, debit: 0, credit: amount, memo: `تحويل صادر ${transferNo}` },
      ],
    });

    const res = db
      .prepare(
        `INSERT INTO treasury_transfers (
          transfer_no, from_treasury_id, to_treasury_id, amount, transfer_date, reference_no, notes, status, journal_entry_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'POSTED', ?)`
      )
      .run(transferNo, input.fromTreasuryId, input.toTreasuryId, amount, date, (input.referenceNo ?? '').trim(), (input.notes ?? '').trim(), jeId);
    const id = Number(res.lastInsertRowid);

    logAudit(db, {
      actionType: 'TRANSFER',
      entityType: 'TREASURY_TRANSFER',
      entityId: id,
      referenceNo: transferNo,
      summary: `تحويل مبلغ ${amount} بين الصناديق (${transferNo})`,
    });

    return db.prepare('SELECT * FROM treasury_transfers WHERE id = ?').get(id);
  })();
}

export function listTreasuryTransfers(db: Database.Database) {
  return db
    .prepare(
      `SELECT tt.*, tf.name as from_treasury_name, tto.name as to_treasury_name
       FROM treasury_transfers tt
       JOIN treasuries tf ON tf.id = tt.from_treasury_id
       JOIN treasuries tto ON tto.id = tt.to_treasury_id
       ORDER BY tt.transfer_date DESC, tt.id DESC`
    )
    .all();
}

export function getTreasuryStatement(db: Database.Database, treasuryId: number, fromDate: string, toDate: string) {
  const tr = db.prepare('SELECT * FROM treasuries WHERE id = ?').get(treasuryId) as
    | { id: number; name: string; account_id: number; current_balance: number }
    | undefined;
  if (!tr) throw new Error('الصندوق غير موجود.');
  const ledger = getAccountLedger(db, tr.account_id, fromDate, toDate);
  return { treasury: tr, ...ledger };
}

// ========================= PAYMENTS (RECEIPTS & DISBURSEMENTS) =========================

export function listPayments(db: Database.Database, opts?: { voucherType?: string; fromDate?: string; toDate?: string }) {
  const rows = db
    .prepare(
      `SELECT p.*, c.name as customer_name, s.name as supplier_name, t.name as treasury_name
       FROM payments p
       LEFT JOIN customers c ON c.id = p.customer_id
       LEFT JOIN suppliers s ON s.id = p.supplier_id
       JOIN treasuries t ON t.id = p.treasury_id
       WHERE (? = '' OR p.voucher_type = ?)
         AND (? = '' OR p.payment_date >= ?)
         AND (? = '' OR p.payment_date <= ?)
       ORDER BY p.payment_date DESC, p.id DESC`
    )
    .all(
      opts?.voucherType ?? '',
      opts?.voucherType ?? '',
      opts?.fromDate ?? '',
      opts?.fromDate ?? '',
      opts?.toDate ?? '',
      opts?.toDate ?? ''
    ) as Array<Record<string, unknown>>;

  const getAllocs = db.prepare(
    `SELECT pa.*, si.invoice_no as sales_invoice_no, pi.invoice_no as purchase_invoice_no
     FROM payment_allocations pa
     LEFT JOIN sales_invoices si ON si.id = pa.sales_invoice_id
     LEFT JOIN purchase_invoices pi ON pi.id = pa.purchase_invoice_id
     WHERE pa.payment_id = ?`
  );
  return rows.map((r) => ({ ...r, allocations: getAllocs.all(r.id) }));
}

export function createPayment(
  db: Database.Database,
  input: {
    voucherType: 'RECEIPT' | 'PAYMENT';
    partyId: number;
    treasuryId: number;
    amount: number;
    paymentDate?: string;
    paymentMethod?: string;
    referenceNo?: string;
    notes?: string;
    allocations?: Array<{ invoiceId: number; amount: number }>;
  }
) {
  const amount = roundMoney(assertPositive(input.amount, 'مبلغ الدفعة'));
  const date = input.paymentDate || getTodayDate();
  const isReceipt = input.voucherType === 'RECEIPT';

  // Validate allocations do not exceed payment amount
  const allocations = input.allocations ?? [];
  const totalAlloc = roundMoney(allocations.reduce((s, a) => s + Number(a.amount || 0), 0));
  if (totalAlloc > amount + 0.001) {
    throw new Error('مجموع التوزيعات على الفواتير يتجاوز مبلغ السند.');
  }

  return db.transaction(() => {
    let partyName = '';
    if (isReceipt) {
      const c = db.prepare('SELECT id, name FROM customers WHERE id = ?').get(input.partyId) as { id: number; name: string } | undefined;
      if (!c) throw new Error('العميل غير موجود.');
      partyName = c.name;
    } else {
      const s = db.prepare('SELECT id, name FROM suppliers WHERE id = ?').get(input.partyId) as { id: number; name: string } | undefined;
      if (!s) throw new Error('المورد غير موجود.');
      partyName = s.name;
    }

    const voucherNo = generateDocNo(db, 'payments', 'voucher_no', isReceipt ? 'RCV' : 'PAY');
    const tr = adjustTreasuryBalance(db, input.treasuryId, isReceipt ? amount : -amount);
    const arAcc = getAccountByCode(db, '1120');
    const apAcc = getAccountByCode(db, '2100');

    const jeId = postJournalEntry(db, {
      entryDate: date,
      entryType: 'AUTO',
      referenceType: isReceipt ? 'RECEIPT_VOUCHER' : 'PAYMENT_VOUCHER',
      description: isReceipt ? `سند قبض ${voucherNo} من العميل ${partyName}` : `سند صرف ${voucherNo} للمورد ${partyName}`,
      lines: isReceipt
        ? [
            { accountId: tr.accountId, debit: amount, credit: 0, memo: `قبض ${voucherNo}` },
            { accountId: arAcc.id, debit: 0, credit: amount, partyType: 'CUSTOMER', partyId: input.partyId, memo: `دفعة من ${partyName}` },
          ]
        : [
            { accountId: apAcc.id, debit: amount, credit: 0, partyType: 'SUPPLIER', partyId: input.partyId, memo: `دفعة إلى ${partyName}` },
            { accountId: tr.accountId, debit: 0, credit: amount, memo: `صرف ${voucherNo}` },
          ],
    });

    const res = db
      .prepare(
        `INSERT INTO payments (
          voucher_no, voucher_type, payment_date, party_type, customer_id, supplier_id,
          treasury_id, amount, payment_method, reference_no, notes, status, journal_entry_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'POSTED', ?)`
      )
      .run(
        voucherNo,
        input.voucherType,
        date,
        isReceipt ? 'CUSTOMER' : 'SUPPLIER',
        isReceipt ? input.partyId : null,
        isReceipt ? null : input.partyId,
        input.treasuryId,
        amount,
        input.paymentMethod || 'نقدي',
        (input.referenceNo ?? '').trim(),
        (input.notes ?? '').trim(),
        jeId
      );
    const paymentId = Number(res.lastInsertRowid);

    // Record allocations if provided
    const insAlloc = db.prepare(
      `INSERT INTO payment_allocations (payment_id, sales_invoice_id, purchase_invoice_id, allocated_amount)
       VALUES (?, ?, ?, ?)`
    );
    for (const al of allocations) {
      if (al.amount > 0) {
        insAlloc.run(paymentId, isReceipt ? al.invoiceId : null, isReceipt ? null : al.invoiceId, roundMoney(al.amount));
      }
    }

    logAudit(db, {
      actionType: 'CREATE',
      entityType: 'PAYMENT',
      entityId: paymentId,
      referenceNo: voucherNo,
      summary: `${isReceipt ? 'سند قبض' : 'سند صرف'} ${voucherNo} بمبلغ ${amount} (${partyName})`,
    });

    return db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId);
  })();
}

export function cancelPayment(db: Database.Database, paymentId: number, reason: string) {
  const cleanReason = (reason ?? '').trim();
  if (!cleanReason) throw new Error('يجب ذكر سبب إلغاء السند.');

  return db.transaction(() => {
    const p = db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId) as
      | { id: number; voucher_no: string; voucher_type: string; treasury_id: number; amount: number; status: string; journal_entry_id: number | null }
      | undefined;
    if (!p) throw new Error('السند غير موجود.');
    if (p.status === 'CANCELLED') throw new Error('السند ملغى بالفعل.');

    const delta = p.voucher_type === 'RECEIPT' ? -p.amount : p.amount;
    adjustTreasuryBalance(db, p.treasury_id, delta);

    if (p.journal_entry_id) {
      reverseJournalEntry(db, p.journal_entry_id, getTodayDate(), cleanReason);
    }

    db.prepare(`UPDATE payments SET status = 'CANCELLED', cancel_reason = ? WHERE id = ?`).run(cleanReason, paymentId);
    logAudit(db, { actionType: 'CANCEL', entityType: 'PAYMENT', entityId: paymentId, referenceNo: p.voucher_no, summary: `إلغاء سند ${p.voucher_no}`, reason: cleanReason });
    return { cancelled: true, voucherNo: p.voucher_no };
  })();
}

// ========================= EXPENSES =========================

export function listExpenseCategories(db: Database.Database) {
  return db
    .prepare(
      `SELECT ec.*, a.code as account_code, a.name as account_name
       FROM expense_categories ec
       JOIN accounts a ON a.id = ec.account_id
       WHERE ec.is_active = 1
       ORDER BY ec.is_system DESC, ec.name ASC`
    )
    .all();
}

export function createExpenseCategory(db: Database.Database, input: { name: string; accountId?: number }) {
  const name = (input.name ?? '').trim();
  if (!name) throw new Error('اسم تصنيف المصروف مطلوب.');
  const accountId = input.accountId ?? getAccountByCode(db, '5270').id;
  const res = db
    .prepare('INSERT INTO expense_categories (name, account_id, is_system, is_active) VALUES (?, ?, 0, 1)')
    .run(name, accountId);
  return db.prepare('SELECT * FROM expense_categories WHERE id = ?').get(Number(res.lastInsertRowid));
}

export function listExpenses(db: Database.Database, opts?: { fromDate?: string; toDate?: string; categoryId?: number; treasuryId?: number }) {
  return db
    .prepare(
      `SELECT e.*, ec.name as category_name, a.code as account_code, a.name as account_name, t.name as treasury_name
       FROM expenses e
       JOIN expense_categories ec ON ec.id = e.category_id
       JOIN accounts a ON a.id = e.account_id
       JOIN treasuries t ON t.id = e.treasury_id
       WHERE (? = '' OR e.expense_date >= ?)
         AND (? = '' OR e.expense_date <= ?)
         AND (? IS NULL OR e.category_id = ?)
         AND (? IS NULL OR e.treasury_id = ?)
       ORDER BY e.expense_date DESC, e.id DESC`
    )
    .all(
      opts?.fromDate ?? '',
      opts?.fromDate ?? '',
      opts?.toDate ?? '',
      opts?.toDate ?? '',
      opts?.categoryId ?? null,
      opts?.categoryId ?? null,
      opts?.treasuryId ?? null,
      opts?.treasuryId ?? null
    );
}

export function createExpense(
  db: Database.Database,
  input: {
    categoryId: number;
    treasuryId: number;
    amount: number;
    expenseDate?: string;
    referenceNo?: string;
    notes?: string;
    attachmentName?: string;
  }
) {
  const amount = roundMoney(assertPositive(input.amount, 'مبلغ المصروف'));
  const date = input.expenseDate || getTodayDate();

  return db.transaction(() => {
    const cat = db.prepare('SELECT * FROM expense_categories WHERE id = ?').get(input.categoryId) as
      | { id: number; name: string; account_id: number }
      | undefined;
    if (!cat) throw new Error('تصنيف المصروف غير موجود.');

    const expenseNo = generateDocNo(db, 'expenses', 'expense_no', 'EXP');
    const tr = adjustTreasuryBalance(db, input.treasuryId, -amount);

    const jeId = postJournalEntry(db, {
      entryDate: date,
      entryType: 'AUTO',
      referenceType: 'EXPENSE',
      description: `مصروف ${cat.name} (${expenseNo})${input.notes ? ' — ' + input.notes : ''}`,
      lines: [
        { accountId: cat.account_id, debit: amount, credit: 0, memo: cat.name },
        { accountId: tr.accountId, debit: 0, credit: amount, memo: `صرف مصروف ${expenseNo}` },
      ],
    });

    const res = db
      .prepare(
        `INSERT INTO expenses (
          expense_no, expense_date, category_id, account_id, treasury_id, amount,
          reference_no, notes, attachment_name, status, journal_entry_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'POSTED', ?)`
      )
      .run(
        expenseNo,
        date,
        cat.id,
        cat.account_id,
        input.treasuryId,
        amount,
        (input.referenceNo ?? '').trim(),
        (input.notes ?? '').trim(),
        (input.attachmentName ?? '').trim(),
        jeId
      );
    const id = Number(res.lastInsertRowid);

    logAudit(db, { actionType: 'CREATE', entityType: 'EXPENSE', entityId: id, referenceNo: expenseNo, summary: `تسجيل مصروف ${cat.name} بمبلغ ${amount}` });
    return db.prepare('SELECT * FROM expenses WHERE id = ?').get(id);
  })();
}

export function cancelExpense(db: Database.Database, expenseId: number, reason: string) {
  const cleanReason = (reason ?? '').trim();
  if (!cleanReason) throw new Error('يجب إدخال سبب إلغاء المصروف.');

  return db.transaction(() => {
    const exp = db.prepare('SELECT * FROM expenses WHERE id = ?').get(expenseId) as
      | { id: number; expense_no: string; treasury_id: number; amount: number; status: string; journal_entry_id: number | null }
      | undefined;
    if (!exp) throw new Error('المصروف غير موجود.');
    if (exp.status === 'CANCELLED') throw new Error('المصروف ملغى بالفعل.');

    adjustTreasuryBalance(db, exp.treasury_id, exp.amount);
    if (exp.journal_entry_id) reverseJournalEntry(db, exp.journal_entry_id, getTodayDate(), cleanReason);
    db.prepare(`UPDATE expenses SET status = 'CANCELLED', cancel_reason = ? WHERE id = ?`).run(cleanReason, expenseId);

    logAudit(db, { actionType: 'CANCEL', entityType: 'EXPENSE', entityId: expenseId, referenceNo: exp.expense_no, summary: `إلغاء مصروف ${exp.expense_no}`, reason: cleanReason });
    return { cancelled: true, expenseNo: exp.expense_no };
  })();
}

// ========================= ACCOUNTING (JOURNAL, LEDGER, TRIAL BALANCE, INCOME STATEMENT) =========================

export function listJournalEntries(db: Database.Database, opts?: { fromDate?: string; toDate?: string; entryType?: string }) {
  const entries = db
    .prepare(
      `SELECT * FROM journal_entries
       WHERE (? = '' OR entry_date >= ?)
         AND (? = '' OR entry_date <= ?)
         AND (? = '' OR entry_type = ?)
       ORDER BY entry_date DESC, id DESC
       LIMIT 300`
    )
    .all(
      opts?.fromDate ?? '',
      opts?.fromDate ?? '',
      opts?.toDate ?? '',
      opts?.toDate ?? '',
      opts?.entryType ?? '',
      opts?.entryType ?? ''
    ) as Array<Record<string, unknown>>;

  const getLines = db.prepare(
    `SELECT jl.*, a.code as account_code, a.name as account_name
     FROM journal_lines jl
     JOIN accounts a ON a.id = jl.account_id
     WHERE jl.entry_id = ?
     ORDER BY jl.id ASC`
  );

  return entries.map((e) => ({ ...e, lines: getLines.all(e.id) }));
}

export function createManualJournalEntry(
  db: Database.Database,
  input: { entryDate?: string; description: string; lines: JournalLineDraft[]; entryType?: 'MANUAL' | 'OPENING' }
) {
  const desc = (input.description ?? '').trim();
  if (!desc) throw new Error('وصف القيد المحاسبي مطلوب.');
  const date = input.entryDate || getTodayDate();

  return db.transaction(() => {
    // If any line touches a treasury account, keep treasury.current_balance synced!
    const treasuryByAcc = new Map<number, number>();
    const trRows = db.prepare('SELECT id, account_id FROM treasuries').all() as Array<{ id: number; account_id: number }>;
    for (const t of trRows) treasuryByAcc.set(t.account_id, t.id);

    const id = postJournalEntry(db, {
      entryDate: date,
      entryType: input.entryType ?? 'MANUAL',
      referenceType: 'MANUAL_JOURNAL',
      description: desc,
      lines: input.lines,
    });

    for (const l of input.lines) {
      const trId = treasuryByAcc.get(l.accountId);
      if (trId) {
        const delta = roundMoney((l.debit || 0) - (l.credit || 0));
        if (delta !== 0) adjustTreasuryBalance(db, trId, delta);
      }
    }

    logAudit(db, { actionType: 'CREATE', entityType: 'JOURNAL_ENTRY', entityId: id, summary: `قيد يومية يدوي: ${desc}` });
    return db.prepare('SELECT * FROM journal_entries WHERE id = ?').get(id);
  })();
}

export function getAccountLedger(db: Database.Database, accountId: number, fromDate: string, toDate: string) {
  const acc = db.prepare('SELECT * FROM accounts WHERE id = ?').get(accountId) as
    | { id: number; code: string; name: string; type: AccountType; normal_side: NormalSide; opening_balance: number }
    | undefined;
  if (!acc) throw new Error('الحساب غير موجود.');

  const prior = db
    .prepare(
      `SELECT COALESCE(SUM(jl.debit), 0) as d, COALESCE(SUM(jl.credit), 0) as c
       FROM journal_lines jl
       JOIN journal_entries je ON je.id = jl.entry_id
       WHERE jl.account_id = ? AND (? != '' AND je.entry_date < ?)`
    )
    .get(accountId, fromDate || '', fromDate || '') as { d: number; c: number };

  const sign = acc.normal_side === 'DEBIT' ? 1 : -1;
  const openingBalance = roundMoney(acc.opening_balance + sign * (prior.d - prior.c));

  const rows = db
    .prepare(
      `SELECT je.entry_date, je.entry_no, je.entry_type, je.description, jl.debit, jl.credit, jl.memo
       FROM journal_lines jl
       JOIN journal_entries je ON je.id = jl.entry_id
       WHERE jl.account_id = ?
         AND (? = '' OR je.entry_date >= ?)
         AND (? = '' OR je.entry_date <= ?)
       ORDER BY je.entry_date ASC, je.id ASC, jl.id ASC`
    )
    .all(accountId, fromDate || '', fromDate || '', toDate || '', toDate || '') as Array<{
    entry_date: string;
    entry_no: string;
    entry_type: string;
    description: string;
    debit: number;
    credit: number;
    memo: string;
  }>;

  let running = openingBalance;
  let periodDebit = 0;
  let periodCredit = 0;

  const lines = rows.map((r) => {
    periodDebit = roundMoney(periodDebit + r.debit);
    periodCredit = roundMoney(periodCredit + r.credit);
    running = roundMoney(running + sign * (r.debit - r.credit));
    return { ...r, runningBalance: running };
  });

  return {
    account: acc,
    fromDate,
    toDate,
    openingBalance,
    periodDebit,
    periodCredit,
    closingBalance: running,
    lines,
  };
}

export function getTrialBalance(db: Database.Database, fromDate: string, toDate: string) {
  const accounts = db.prepare('SELECT id, code, name, type, normal_side, opening_balance FROM accounts ORDER BY code ASC').all() as Array<{
    id: number;
    code: string;
    name: string;
    type: AccountType;
    normal_side: NormalSide;
    opening_balance: number;
  }>;

  const priorStmt = db.prepare(
    `SELECT COALESCE(SUM(jl.debit), 0) as d, COALESCE(SUM(jl.credit), 0) as c
     FROM journal_lines jl
     JOIN journal_entries je ON je.id = jl.entry_id
     WHERE jl.account_id = ? AND (? != '' AND je.entry_date < ?)`
  );

  const periodStmt = db.prepare(
    `SELECT COALESCE(SUM(jl.debit), 0) as d, COALESCE(SUM(jl.credit), 0) as c
     FROM journal_lines jl
     JOIN journal_entries je ON je.id = jl.entry_id
     WHERE jl.account_id = ?
       AND (? = '' OR je.entry_date >= ?)
       AND (? = '' OR je.entry_date <= ?)`
  );

  const inputs: TrialBalanceInputRow[] = [];
  for (const a of accounts) {
    const pr = priorStmt.get(a.id, fromDate || '', fromDate || '') as { d: number; c: number };
    const per = periodStmt.get(a.id, fromDate || '', fromDate || '', toDate || '', toDate || '') as { d: number; c: number };

    const openNet = roundMoney(
      (a.normal_side === 'DEBIT' ? a.opening_balance : -a.opening_balance) + (pr.d - pr.c)
    );
    const openingDebit = openNet > 0 ? openNet : 0;
    const openingCredit = openNet < 0 ? Math.abs(openNet) : 0;

    if (openingDebit === 0 && openingCredit === 0 && per.d === 0 && per.c === 0) {
      continue;
    }

    inputs.push({
      accountId: a.id,
      code: a.code,
      name: a.name,
      type: a.type,
      normalSide: a.normal_side,
      openingDebit,
      openingCredit,
      periodDebit: roundMoney(per.d),
      periodCredit: roundMoney(per.c),
    });
  }

  return computeTrialBalance(inputs);
}

export function getIncomeStatement(db: Database.Database, fromDate: string, toDate: string) {
  const rows = db
    .prepare(
      `SELECT a.code, a.name, a.type, a.normal_side,
              COALESCE(SUM(jl.debit), 0) as debit,
              COALESCE(SUM(jl.credit), 0) as credit
       FROM accounts a
       LEFT JOIN journal_lines jl ON jl.account_id = a.id
       LEFT JOIN journal_entries je ON je.id = jl.entry_id
         AND (? = '' OR je.entry_date >= ?)
         AND (? = '' OR je.entry_date <= ?)
       WHERE a.type IN ('REVENUE', 'EXPENSE')
         AND (je.id IS NOT NULL)
       GROUP BY a.id
       ORDER BY a.code ASC`
    )
    .all(fromDate || '', fromDate || '', toDate || '', toDate || '') as Array<{
    code: string;
    name: string;
    type: AccountType;
    normal_side: NormalSide;
    debit: number;
    credit: number;
  }>;

  const items: IncomeStatementAccountItem[] = rows.map((r) => ({
    code: r.code,
    name: r.name,
    type: r.type,
    normalSide: r.normal_side,
    debit: roundMoney(r.debit),
    credit: roundMoney(r.credit),
  }));

  return { fromDate, toDate, ...computeIncomeStatement(items) };
}

// ========================= FIXED ASSETS & DEPRECIATION =========================

export function listFixedAssets(db: Database.Database) {
  return db
    .prepare(
      `SELECT fa.*, s.name as supplier_name, a.code as asset_account_code, a.name as asset_account_name,
              ROUND(fa.cost - fa.accumulated_depreciation, 2) as book_value
       FROM fixed_assets fa
       LEFT JOIN suppliers s ON s.id = fa.supplier_id
       JOIN accounts a ON a.id = fa.asset_account_id
       ORDER BY fa.id DESC`
    )
    .all();
}

export function createFixedAsset(
  db: Database.Database,
  input: {
    name: string;
    category: string;
    purchaseDate: string;
    operationDate: string;
    cost: number;
    salvageValue?: number;
    usefulLifeMonths: number;
    depreciationMethod?: DepreciationMethod;
    location?: string;
    supplierId?: number | null;
    assetAccountId?: number;
    treasuryId?: number | null;
    recordPurchaseJournal?: boolean;
    notes?: string;
  }
) {
  const name = (input.name ?? '').trim();
  if (!name) throw new Error('اسم الأصل الثابت مطلوب.');
  const cost = roundMoney(assertPositive(input.cost, 'تكلفة الأصل'));
  const salvageValue = roundMoney(assertNonNegative(input.salvageValue ?? 0, 'القيمة المتبقية'));
  if (salvageValue >= cost) throw new Error('يجب أن تكون القيمة المتبقية أقل من التكلفة.');
  const lifeMonths = Math.floor(assertPositive(input.usefulLifeMonths, 'العمر الإنتاجي بالأشهر'));

  return db.transaction(() => {
    const assetCode = generateDocNo(db, 'fixed_assets', 'asset_code', 'AST');
    const assetAccId = input.assetAccountId ?? getAccountByCode(db, '1210').id;
    const accumAccId = getAccountByCode(db, '1290').id;
    const depExpAccId = getAccountByCode(db, '5300').id;

    const res = db
      .prepare(
        `INSERT INTO fixed_assets (
          asset_code, name, category, purchase_date, operation_date, cost, salvage_value,
          useful_life_months, depreciation_method, location, supplier_id,
          asset_account_id, accum_dep_account_id, dep_expense_account_id, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        assetCode,
        name,
        (input.category || 'معدات شبكة').trim(),
        input.purchaseDate || getTodayDate(),
        input.operationDate || input.purchaseDate || getTodayDate(),
        cost,
        salvageValue,
        lifeMonths,
        input.depreciationMethod || 'STRAIGHT_LINE',
        (input.location ?? '').trim(),
        input.supplierId ?? null,
        assetAccId,
        accumAccId,
        depExpAccId,
        (input.notes ?? '').trim()
      );
    const id = Number(res.lastInsertRowid);

    if (input.recordPurchaseJournal) {
      let creditAccId = getAccountByCode(db, '3100').id;
      if (input.treasuryId) {
        const tr = adjustTreasuryBalance(db, input.treasuryId, -cost);
        creditAccId = tr.accountId;
      } else if (input.supplierId) {
        creditAccId = getAccountByCode(db, '2100').id;
      }
      postJournalEntry(db, {
        entryDate: input.purchaseDate || getTodayDate(),
        entryType: 'AUTO',
        referenceType: 'FIXED_ASSET',
        referenceId: id,
        description: `إثبات أصل ثابت (${assetCode}) — ${name}`,
        lines: [
          { accountId: assetAccId, debit: cost, credit: 0, memo: name },
          {
            accountId: creditAccId,
            debit: 0,
            credit: cost,
            partyType: !input.treasuryId && input.supplierId ? 'SUPPLIER' : null,
            partyId: !input.treasuryId && input.supplierId ? input.supplierId : null,
            memo: `مقابل أصل ثابت ${assetCode}`,
          },
        ],
      });
    }

    logAudit(db, { actionType: 'CREATE', entityType: 'FIXED_ASSET', entityId: id, referenceNo: assetCode, summary: `إضافة أصل ثابت: ${name} بتكلفة ${cost}` });
    return db.prepare('SELECT * FROM fixed_assets WHERE id = ?').get(id);
  })();
}

export function runAssetDepreciation(db: Database.Database, assetId: number, periodKey: string, depreciationDate?: string) {
  const cleanPeriod = (periodKey ?? '').trim();
  if (!/^\d{4}-\d{2}$/.test(cleanPeriod)) {
    throw new Error('صيغة فترة الإهلاك غير صحيحة. يجب أن تكون YYYY-MM مثل 2026-11.');
  }

  return db.transaction(() => {
    const asset = db.prepare('SELECT * FROM fixed_assets WHERE id = ?').get(assetId) as
      | {
          id: number;
          asset_code: string;
          name: string;
          cost: number;
          salvage_value: number;
          useful_life_months: number;
          depreciation_method: DepreciationMethod;
          accumulated_depreciation: number;
          accum_dep_account_id: number;
          dep_expense_account_id: number;
          status: string;
        }
      | undefined;
    if (!asset || asset.status !== 'ACTIVE') throw new Error('الأصل غير موجود أو غير نشط.');

    const dup = db
      .prepare('SELECT 1 FROM asset_depreciations WHERE asset_id = ? AND period_key = ?')
      .get(assetId, cleanPeriod);
    if (dup) {
      throw new Error(`تم احتساب إهلاك الأصل "${asset.name}" للفترة ${cleanPeriod} مسبقاً.`);
    }

    const calc = calculateMonthlyDepreciation({
      cost: asset.cost,
      salvageValue: asset.salvage_value,
      usefulLifeMonths: asset.useful_life_months,
      method: asset.depreciation_method,
      accumulatedDepreciation: asset.accumulated_depreciation,
    });

    if (calc.amount <= 0) {
      throw new Error(`الأصل "${asset.name}" مهلك بالكامل وقد وصل إلى قيمته المتبقية (${asset.salvage_value}).`);
    }

    const depDate = depreciationDate || getTodayDate();
    const jeId = postJournalEntry(db, {
      entryDate: depDate,
      entryType: 'DEPRECIATION',
      referenceType: 'ASSET_DEPRECIATION',
      referenceId: assetId,
      description: `قيد إهلاك شهري للأصل ${asset.name} (${asset.asset_code}) — فترة ${cleanPeriod}`,
      lines: [
        { accountId: asset.dep_expense_account_id, debit: calc.amount, credit: 0, memo: `إهلاك ${asset.name} (${cleanPeriod})` },
        { accountId: asset.accum_dep_account_id, debit: 0, credit: calc.amount, memo: `مجمع إهلاك ${asset.name} (${cleanPeriod})` },
      ],
    });

    const res = db
      .prepare(
        `INSERT INTO asset_depreciations (
          asset_id, period_key, depreciation_date, amount, accumulated_after, book_value_after, journal_entry_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(assetId, cleanPeriod, depDate, calc.amount, calc.accumulatedAfter, calc.bookValueAfter, jeId);

    db.prepare('UPDATE fixed_assets SET accumulated_depreciation = ? WHERE id = ?').run(calc.accumulatedAfter, assetId);

    logAudit(db, {
      actionType: 'DEPRECIATE',
      entityType: 'FIXED_ASSET',
      entityId: assetId,
      referenceNo: asset.asset_code,
      summary: `احتساب إهلاك ${asset.name} لفترة ${cleanPeriod} بمبلغ ${calc.amount}`,
    });

    return { id: Number(res.lastInsertRowid), ...calc, journalEntryId: jeId, periodKey: cleanPeriod };
  })();
}

export function listAssetDepreciations(db: Database.Database, assetId?: number) {
  return db
    .prepare(
      `SELECT ad.*, fa.name as asset_name, fa.asset_code
       FROM asset_depreciations ad
       JOIN fixed_assets fa ON fa.id = ad.asset_id
       WHERE (? IS NULL OR ad.asset_id = ?)
       ORDER BY ad.period_key DESC, ad.id DESC`
    )
    .all(assetId ?? null, assetId ?? null);
}
