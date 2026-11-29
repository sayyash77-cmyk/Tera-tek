/**
 * Shared Transactional Helpers for Tera Pro Services.
 * All financial mutations rely on these single-source-of-truth helpers.
 */

import type Database from 'better-sqlite3';
import { validateJournalLines, type JournalLineDraft } from '../domain/accountingEngine.ts';
import { roundMoney } from '../domain/money.ts';

export function getTodayDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function getSetting(db: Database.Database, key: string, defaultValue = ''): string {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row ? row.value : defaultValue;
}

export function setSetting(db: Database.Database, key: string, value: string): void {
  db.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
  ).run(key, value);
}

export function getAllSettings(db: Database.Database): Record<string, string> {
  const rows = db.prepare('SELECT key, value FROM settings').all() as Array<{ key: string; value: string }>;
  const out: Record<string, string> = {};
  for (const r of rows) out[r.key] = r.value;
  return out;
}

export function getAccountByCode(db: Database.Database, code: string): { id: number; code: string; name: string; type: string; normal_side: string } {
  const row = db
    .prepare('SELECT id, code, name, type, normal_side FROM accounts WHERE code = ?')
    .get(code) as { id: number; code: string; name: string; type: string; normal_side: string } | undefined;
  if (!row) {
    throw new Error(`الحساب المحاسبي المطلوب (${code}) غير موجود في دليل الحسابات.`);
  }
  return row;
}

export function generateDocNo(db: Database.Database, table: string, column: string, prefix: string): string {
  // Whitelist table/column to strictly prevent SQL injection
  const allowed: Record<string, string> = {
    sales_invoices: 'invoice_no',
    purchase_invoices: 'invoice_no',
    payments: 'voucher_no',
    treasury_transfers: 'transfer_no',
    expenses: 'expense_no',
    returns: 'return_no',
    journal_entries: 'entry_no',
    fixed_assets: 'asset_code',
  };
  if (allowed[table] !== column) {
    throw new Error('Invalid document sequence target.');
  }
  const row = db
    .prepare(`SELECT COUNT(*) as c FROM ${table}`)
    .get() as { c: number };
  let seq = row.c + 1;
  while (true) {
    const candidate = `${prefix}-${String(seq).padStart(5, '0')}`;
    const exists = db.prepare(`SELECT 1 FROM ${table} WHERE ${column} = ?`).get(candidate);
    if (!exists) return candidate;
    seq++;
  }
}

export function logAudit(
  db: Database.Database,
  params: {
    actionType: string;
    entityType: string;
    entityId?: number | null;
    referenceNo?: string;
    summary: string;
    reason?: string;
    payload?: unknown;
  }
): void {
  db.prepare(
    `INSERT INTO audit_logs (action_type, entity_type, entity_id, reference_no, summary, reason, payload_json)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    params.actionType,
    params.entityType,
    params.entityId ?? null,
    params.referenceNo ?? '',
    params.summary,
    params.reason ?? '',
    JSON.stringify(params.payload ?? {})
  );
}

export function postJournalEntry(
  db: Database.Database,
  params: {
    entryDate: string;
    entryType: 'AUTO' | 'MANUAL' | 'OPENING' | 'REVERSAL' | 'DEPRECIATION';
    referenceType: string;
    referenceId?: number | null;
    description: string;
    lines: JournalLineDraft[];
    reversedEntryId?: number | null;
  }
): number {
  const validated = validateJournalLines(params.lines);
  const entryNo = generateDocNo(db, 'journal_entries', 'entry_no', 'JE');

  const res = db
    .prepare(
      `INSERT INTO journal_entries (
        entry_no, entry_date, entry_type, reference_type, reference_id,
        description, total_debit, total_credit, status, reversed_entry_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'POSTED', ?)`
    )
    .run(
      entryNo,
      params.entryDate,
      params.entryType,
      params.referenceType,
      params.referenceId ?? null,
      params.description,
      validated.totalDebit,
      validated.totalCredit,
      params.reversedEntryId ?? null
    );

  const entryId = Number(res.lastInsertRowid);
  const insertLine = db.prepare(
    `INSERT INTO journal_lines (entry_id, account_id, debit, credit, memo, party_type, party_id)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );

  for (const line of validated.lines) {
    insertLine.run(
      entryId,
      line.accountId,
      line.debit,
      line.credit,
      line.memo ?? '',
      line.partyType ?? null,
      line.partyId ?? null
    );
  }

  return entryId;
}

export function reverseJournalEntry(
  db: Database.Database,
  originalEntryId: number,
  reversalDate: string,
  reason: string
): number {
  const orig = db
    .prepare('SELECT * FROM journal_entries WHERE id = ?')
    .get(originalEntryId) as { id: number; entry_no: string; status: string; reference_type: string; reference_id: number | null; description: string } | undefined;
  if (!orig) {
    throw new Error('القيد المحاسبي الأصلي غير موجود.');
  }
  if (orig.status === 'REVERSED') {
    throw new Error('تم عكس هذا القيد المحاسبي مسبقاً.');
  }

  const origLines = db
    .prepare('SELECT account_id, debit, credit, memo, party_type, party_id FROM journal_lines WHERE entry_id = ?')
    .all(originalEntryId) as Array<{
    account_id: number;
    debit: number;
    credit: number;
    memo: string;
    party_type: 'CUSTOMER' | 'SUPPLIER' | null;
    party_id: number | null;
  }>;

  const reversedLines: JournalLineDraft[] = origLines.map((l) => ({
    accountId: l.account_id,
    debit: l.credit,
    credit: l.debit,
    memo: `عكس: ${l.memo || orig.description}`,
    partyType: l.party_type,
    partyId: l.party_id,
  }));

  const reversalId = postJournalEntry(db, {
    entryDate: reversalDate,
    entryType: 'REVERSAL',
    referenceType: orig.reference_type,
    referenceId: orig.reference_id,
    description: `قيد عكسي للقيد ${orig.entry_no} — السبب: ${reason}`,
    lines: reversedLines,
    reversedEntryId: orig.id,
  });

  db.prepare(`UPDATE journal_entries SET status = 'REVERSED' WHERE id = ?`).run(originalEntryId);
  return reversalId;
}

export function adjustTreasuryBalance(db: Database.Database, treasuryId: number, delta: number): { accountId: number; newBalance: number } {
  const tr = db
    .prepare('SELECT id, name, account_id, current_balance, is_active FROM treasuries WHERE id = ?')
    .get(treasuryId) as { id: number; name: string; account_id: number; current_balance: number; is_active: number } | undefined;

  if (!tr || !tr.is_active) {
    throw new Error('الصندوق المحدد غير موجود أو غير نشط.');
  }

  const newBalance = roundMoney(tr.current_balance + delta);
  if (newBalance < -0.001) {
    throw new Error(`رصيد الصندوق "${tr.name}" (${tr.current_balance}) غير كافٍ لإتمام هذه العملية.`);
  }

  db.prepare('UPDATE treasuries SET current_balance = ? WHERE id = ?').run(Math.max(0, newBalance), treasuryId);
  return { accountId: tr.account_id, newBalance: Math.max(0, newBalance) };
}
