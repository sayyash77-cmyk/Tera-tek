/**
 * Backup Integrity Validator.
 * Validates schema version, checksum, journal entry balance, non-negative physical stock,
 * and referential integrity BEFORE any restore touches the live database.
 */

import { isBalanced, roundMoney } from './money.ts';
import { sha256Hex } from './sha256.ts';

export const BACKUP_SCHEMA_VERSION = 1;

export const REQUIRED_BACKUP_TABLES = [
  'settings',
  'accounts',
  'treasuries',
  'warehouses',
  'customers',
  'suppliers',
  'card_types',
  'printed_card_types',
  'printed_card_stocks',
  'printed_card_movements',
  'printed_card_stocktakes',
  'capacity_state',
  'capacity_movements',
  'sales_invoices',
  'sales_invoice_items',
  'purchase_invoices',
  'purchase_invoice_items',
  'payments',
  'payment_allocations',
  'treasury_transfers',
  'expense_categories',
  'expenses',
  'returns',
  'return_items',
  'journal_entries',
  'journal_lines',
  'fixed_assets',
  'asset_depreciations',
  'audit_logs',
] as const;

export interface BackupPayload {
  app: 'Tera Pro';
  schemaVersion: number;
  createdAt: string;
  checksum: string;
  tables: Record<string, Array<Record<string, unknown>>>;
}

export interface BackupValidationReport {
  valid: boolean;
  errors: string[];
  warnings: string[];
  summary: {
    createdAt: string;
    schemaVersion: number;
    counts: Record<string, number>;
    journalEntriesChecked: number;
    unbalancedEntries: number;
  };
}

export function computeBackupChecksum(tables: Record<string, Array<Record<string, unknown>>>): string {
  const canonical = JSON.stringify(tables);
  return sha256Hex(canonical);
}

export function validateBackupPayload(raw: unknown): BackupValidationReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  const counts: Record<string, number> = {};

  if (!raw || typeof raw !== 'object') {
    return {
      valid: false,
      errors: ['ملف النسخة الاحتياطية غير صالح أو فارغ.'],
      warnings,
      summary: { createdAt: '', schemaVersion: 0, counts, journalEntriesChecked: 0, unbalancedEntries: 0 },
    };
  }

  const data = raw as Partial<BackupPayload>;
  if (data.app !== 'Tera Pro') {
    errors.push('هذا الملف ليس نسخة احتياطية خاصة بنظام Tera Pro.');
  }
  if (data.schemaVersion !== BACKUP_SCHEMA_VERSION) {
    errors.push(`إصدار المخطط (${String(data.schemaVersion)}) غير متوافق مع الإصدار الحالي (${BACKUP_SCHEMA_VERSION}).`);
  }
  if (!data.tables || typeof data.tables !== 'object') {
    errors.push('بيانات الجداول مفقودة من ملف النسخة الاحتياطية.');
    return {
      valid: false,
      errors,
      warnings,
      summary: {
        createdAt: String(data.createdAt ?? ''),
        schemaVersion: Number(data.schemaVersion ?? 0),
        counts,
        journalEntriesChecked: 0,
        unbalancedEntries: 0,
      },
    };
  }

  // 1. Check required tables
  for (const tbl of REQUIRED_BACKUP_TABLES) {
    if (!Array.isArray(data.tables[tbl])) {
      errors.push(`الجدول المطلوب "${tbl}" مفقود أو تالف.`);
    } else {
      counts[tbl] = data.tables[tbl].length;
    }
  }

  // 2. Checksum verification
  if (data.checksum) {
    const calculated = computeBackupChecksum(data.tables);
    if (calculated !== data.checksum) {
      errors.push('فشل التحقق من البصمة الرقمية (Checksum) — تم تعديل الملف أو تعرض للتلف.');
    }
  } else {
    warnings.push('ملف النسخة لا يحتوي على بصمة رقمية (Checksum).');
  }

  // 3. Capacity stock non-negative check
  const capRows = data.tables.capacity_state ?? [];
  if (capRows.length !== 1) {
    errors.push('جدول حالة مخزون السعة الرقمية يجب أن يحتوي على سجل واحد بالضبط.');
  } else {
    const avail = Number(capRows[0].available_gb ?? 0);
    const deficit = Number(capRows[0].deficit_gb ?? 0);
    if (avail < 0) errors.push('النسخة تحتوي على مخزون سعة رقمية سالب غير مسموح به.');
    if (deficit < 0) errors.push('النسخة تحتوي على قيمة عجز سعة سالبة.');
  }

  // 4. Printed card stocks non-negative check
  for (const row of data.tables.printed_card_stocks ?? []) {
    if (Number(row.quantity ?? 0) < 0) {
      errors.push('النسخة تحتوي على رصيد كروت مطبوعة سالب.');
      break;
    }
  }

  // 5. Account IDs set + Journal Entry Balance & Foreign Key integrity
  const accountIds = new Set((data.tables.accounts ?? []).map((a) => Number(a.id)));
  const customerIds = new Set((data.tables.customers ?? []).map((c) => Number(c.id)));
  const supplierIds = new Set((data.tables.suppliers ?? []).map((s) => Number(s.id)));

  const linesByEntry = new Map<number, { debit: number; credit: number }>();
  for (const line of data.tables.journal_lines ?? []) {
    const entryId = Number(line.entry_id);
    const accId = Number(line.account_id);
    if (!accountIds.has(accId)) {
      errors.push(`سطر قيد يومية يشير إلى حساب غير موجود (ID: ${accId}).`);
      break;
    }
    const curr = linesByEntry.get(entryId) ?? { debit: 0, credit: 0 };
    curr.debit = roundMoney(curr.debit + Number(line.debit ?? 0));
    curr.credit = roundMoney(curr.credit + Number(line.credit ?? 0));
    linesByEntry.set(entryId, curr);
  }

  let unbalancedEntries = 0;
  const entries = data.tables.journal_entries ?? [];
  for (const entry of entries) {
    const id = Number(entry.id);
    const sums = linesByEntry.get(id) ?? { debit: 0, credit: 0 };
    if (!isBalanced(sums.debit, sums.credit)) {
      unbalancedEntries++;
    }
  }
  if (unbalancedEntries > 0) {
    errors.push(`تحتوي النسخة الاحتياطية على ${unbalancedEntries} قيد محاسبي غير متوازن.`);
  }

  // 6. Verify invoice party references
  for (const inv of data.tables.sales_invoices ?? []) {
    if (inv.customer_id !== null && inv.customer_id !== undefined && !customerIds.has(Number(inv.customer_id))) {
      errors.push(`فاتورة بيع (${String(inv.invoice_no)}) مرتبطة بعميل غير موجود.`);
      break;
    }
  }
  for (const pinv of data.tables.purchase_invoices ?? []) {
    if (pinv.supplier_id !== null && pinv.supplier_id !== undefined && !supplierIds.has(Number(pinv.supplier_id))) {
      errors.push(`فاتورة شراء (${String(pinv.invoice_no)}) مرتبطة بمورد غير موجود.`);
      break;
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    summary: {
      createdAt: String(data.createdAt ?? ''),
      schemaVersion: Number(data.schemaVersion ?? 0),
      counts,
      journalEntriesChecked: entries.length,
      unbalancedEntries,
    },
  };
}
