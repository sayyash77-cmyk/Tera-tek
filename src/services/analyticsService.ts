/**
 * Analytics, Dashboard, Comprehensive Reports Center, Backup & Restore, Settings & Offline Activation Service.
 */

import type Database from 'better-sqlite3';
import { verifyOfflineActivationCode } from '../domain/activationEngine.ts';
import {
  BACKUP_SCHEMA_VERSION,
  computeBackupChecksum,
  REQUIRED_BACKUP_TABLES,
  validateBackupPayload,
  type BackupPayload,
} from '../domain/backupValidator.ts';
import { roundMoney } from '../domain/money.ts';
import { getAllSettings, getSetting, getTodayDate, logAudit, setSetting } from './helpers.ts';
import { getCapacityState, listPrintedCardStocks } from './inventoryService.ts';
import { listCustomers, listSuppliers } from './masterService.ts';
import { getIncomeStatement, listTreasuries } from './financeService.ts';

// ========================= DASHBOARD =========================

export function resolvePeriodRange(period: string, customFrom?: string, customTo?: string): { fromDate: string; toDate: string } {
  const now = new Date();
  const fmt = (d: Date) => d.toISOString().slice(0, 10);
  const today = fmt(now);

  if (period === 'yesterday') {
    const y = new Date(now);
    y.setDate(y.getDate() - 1);
    const ys = fmt(y);
    return { fromDate: ys, toDate: ys };
  }
  if (period === 'week') {
    const w = new Date(now);
    w.setDate(w.getDate() - 6);
    return { fromDate: fmt(w), toDate: today };
  }
  if (period === 'month') {
    const m = new Date(now.getFullYear(), now.getMonth(), 1);
    return { fromDate: fmt(m), toDate: today };
  }
  if (period === 'custom' && customFrom && customTo) {
    return { fromDate: customFrom, toDate: customTo };
  }
  return { fromDate: today, toDate: today };
}

export function getDashboardSummary(db: Database.Database, period = 'month', customFrom?: string, customTo?: string) {
  const today = getTodayDate();
  const { fromDate, toDate } = resolvePeriodRange(period, customFrom, customTo);

  // Today's sales (strictly posted)
  const todaySales = db
    .prepare(
      `SELECT COALESCE(SUM(total), 0) as total, COALESCE(SUM(paid_amount), 0) as paid, COALESCE(SUM(remaining_amount), 0) as credit
       FROM sales_invoices WHERE invoice_date = ? AND status = 'POSTED'`
    )
    .get(today) as { total: number; paid: number; credit: number };

  const todayReceipts = db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) as amt FROM payments
       WHERE payment_date = ? AND voucher_type = 'RECEIPT' AND status = 'POSTED'`
    )
    .get(today) as { amt: number };

  // Period sales
  const periodSales = db
    .prepare(
      `SELECT COALESCE(SUM(total), 0) as total, COALESCE(SUM(paid_amount), 0) as paid, COALESCE(SUM(remaining_amount), 0) as credit, COUNT(*) as count
       FROM sales_invoices WHERE invoice_date >= ? AND invoice_date <= ? AND status = 'POSTED'`
    )
    .get(fromDate, toDate) as { total: number; paid: number; credit: number; count: number };

  const periodReceipts = db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) as amt FROM payments
       WHERE payment_date >= ? AND payment_date <= ? AND voucher_type = 'RECEIPT' AND status = 'POSTED'`
    )
    .get(fromDate, toDate) as { amt: number };

  const periodExpenses = db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) as total FROM expenses
       WHERE expense_date >= ? AND expense_date <= ? AND status = 'POSTED'`
    )
    .get(fromDate, toDate) as { total: number };

  // Live Customer Debts & Supplier Payables
  const customers = listCustomers(db, { includeArchived: true });
  const totalCustomerDebt = roundMoney(customers.reduce((s, c) => s + Math.max(0, c.balance), 0));

  const suppliers = listSuppliers(db, { includeArchived: true });
  const totalSupplierPayables = roundMoney(suppliers.reduce((s, sp) => s + Math.max(0, sp.balance), 0));

  // Treasuries
  const treasuries = listTreasuries(db) as Array<{ id: number; name: string; current_balance: number }>;
  const totalCashBalance = roundMoney(treasuries.reduce((s, t) => s + Number(t.current_balance || 0), 0));

  // Accounting-backed Income Statement for exact Estimated Profit (NEVER mixes cash receipts with profit!)
  const income = getIncomeStatement(db, fromDate, toDate);

  // Capacity & Printed Cards Inventory
  const capacity = getCapacityState(db);
  const printedStocks = listPrintedCardStocks(db) as Array<{
    warehouse_name: string;
    card_name: string;
    quantity: number;
    min_stock: number;
  }>;
  const totalPrintedCardsQty = printedStocks.reduce((s, st) => s + Number(st.quantity || 0), 0);

  // Recent items
  const recentInvoices = db
    .prepare(
      `SELECT si.id, si.invoice_no, si.invoice_date, si.total, si.paid_amount, si.remaining_amount, si.payment_type, si.status,
              COALESCE(c.name, 'عميل نقدي') as customer_name
       FROM sales_invoices si LEFT JOIN customers c ON c.id = si.customer_id
       ORDER BY si.id DESC LIMIT 6`
    )
    .all();

  const recentPayments = db
    .prepare(
      `SELECT p.id, p.voucher_no, p.voucher_type, p.payment_date, p.amount, p.status,
              COALESCE(c.name, s.name) as party_name, t.name as treasury_name
       FROM payments p
       LEFT JOIN customers c ON c.id = p.customer_id
       LEFT JOIN suppliers s ON s.id = p.supplier_id
       JOIN treasuries t ON t.id = p.treasury_id
       ORDER BY p.id DESC LIMIT 6`
    )
    .all();

  const recentExpenses = db
    .prepare(
      `SELECT e.id, e.expense_no, e.expense_date, e.amount, e.status, ec.name as category_name, t.name as treasury_name
       FROM expenses e
       JOIN expense_categories ec ON ec.id = e.category_id
       JOIN treasuries t ON t.id = e.treasury_id
       ORDER BY e.id DESC LIMIT 6`
    )
    .all();

  // Alerts (real conditions only)
  const alerts: Array<{ severity: 'warning' | 'danger' | 'info'; title: string; detail: string; targetPage: string }> = [];
  const lowCapThreshold = Number(getSetting(db, 'low_capacity_threshold', '100'));
  if (capacity.deficitGb > 0) {
    alerts.push({
      severity: 'danger',
      title: 'يوجد عجز في مخزون السعة الرقمية',
      detail: `العجز الحالي ${capacity.deficitGb} جيجابايت — يجب شراء سعة لتغطية العجز.`,
      targetPage: 'capacity',
    });
  } else if (capacity.availableGb < lowCapThreshold) {
    alerts.push({
      severity: 'warning',
      title: 'انخفاض مخزون السعة الرقمية',
      detail: `المتاح حالياً ${capacity.availableGb} جيجابايت (أقل من الحد الأدنى ${lowCapThreshold} جيجابايت).`,
      targetPage: 'capacity',
    });
  }

  for (const st of printedStocks) {
    if (st.min_stock > 0 && st.quantity < st.min_stock) {
      alerts.push({
        severity: 'warning',
        title: `انخفاض مخزون كروت: ${st.card_name}`,
        detail: `المستودع (${st.warehouse_name}): المتبقي ${st.quantity} كرت (الحد الأدنى ${st.min_stock}).`,
        targetPage: 'printed_cards',
      });
    }
  }

  const overdueDays = Number(getSetting(db, 'overdue_days_threshold', '30'));
  const cutoffDate = new Date();
  cutoffDate.setDate(cutoffDate.getDate() - overdueDays);
  const cutoffStr = cutoffDate.toISOString().slice(0, 10);

  for (const c of customers) {
    if (c.balance > 0 && c.last_activity && c.last_activity < cutoffStr) {
      alerts.push({
        severity: 'danger',
        title: `دين متأخر للعميل: ${c.name}`,
        detail: `الرصيد المستحق ${c.balance} منذ ${c.last_activity}.`,
        targetPage: 'customers',
      });
    }
  }

  // Daily chart series for the period (sales vs receipts)
  const chartRows = db
    .prepare(
      `SELECT d.dt as date,
              COALESCE((SELECT SUM(total) FROM sales_invoices WHERE invoice_date = d.dt AND status = 'POSTED'), 0) as sales,
              COALESCE((SELECT SUM(paid_amount) FROM sales_invoices WHERE invoice_date = d.dt AND status = 'POSTED'), 0)
              + COALESCE((SELECT SUM(amount) FROM payments WHERE payment_date = d.dt AND voucher_type = 'RECEIPT' AND status = 'POSTED'), 0) as receipts,
              COALESCE((SELECT SUM(amount) FROM expenses WHERE expense_date = d.dt AND status = 'POSTED'), 0) as expenses
       FROM (
         SELECT invoice_date as dt FROM sales_invoices WHERE invoice_date >= ? AND invoice_date <= ?
         UNION
         SELECT payment_date as dt FROM payments WHERE payment_date >= ? AND payment_date <= ?
         UNION
         SELECT expense_date as dt FROM expenses WHERE expense_date >= ? AND expense_date <= ?
       ) d
       ORDER BY d.dt ASC`
    )
    .all(fromDate, toDate, fromDate, toDate, fromDate, toDate);

  return {
    period,
    fromDate,
    toDate,
    kpis: {
      todaySales: roundMoney(todaySales.total),
      periodSales: roundMoney(periodSales.total),
      periodSalesCount: periodSales.count,
      todayCollected: roundMoney(todaySales.paid + todayReceipts.amt),
      periodCollected: roundMoney(periodSales.paid + periodReceipts.amt),
      periodCreditSales: roundMoney(periodSales.credit),
      totalCustomerDebt,
      totalSupplierPayables,
      totalCashBalance,
      periodExpenses: roundMoney(periodExpenses.total),
      estimatedNetProfit: income.netProfit,
      estimatedGrossProfit: income.grossProfit,
      capacityAvailableGb: capacity.availableGb,
      capacityAvgCost: capacity.avgCostPerGb,
      capacityValue: capacity.totalValue,
      capacityDeficitGb: capacity.deficitGb,
      printedCardsTotalQty: totalPrintedCardsQty,
    },
    kpiDefinitions: {
      periodSales: 'مجموع صافي فواتير المبيعات المرحلة خلال الفترة (إيراد مستحق وليس مقبوضات).',
      todayCollected: 'المبالغ المقبوضة نقداً اليوم (المدفوع مع فواتير اليوم + سندات القبض اليوم).',
      periodCreditSales: 'إجمالي المبالغ المتبقية (الآجلة) على فواتير المبيعات خلال الفترة.',
      estimatedNetProfit: 'صافي الربح المحاسبي = صافي الإيرادات - تكلفة السعة والكروت - المصروفات - الإهلاك.',
    },
    treasuries,
    recentInvoices,
    recentPayments,
    recentExpenses,
    alerts,
    chartSeries: chartRows,
  };
}

// ========================= COMPREHENSIVE REPORTS CENTER =========================

export function getComprehensiveReport(
  db: Database.Database,
  reportType: string,
  fromDate: string,
  toDate: string
) {
  switch (reportType) {
    case 'sales_by_card_type': {
      const rows = db
        .prepare(
          `SELECT sii.card_type_id, sii.card_type_name,
                  SUM(sii.quantity) as total_qty,
                  SUM(sii.total_capacity_gb) as total_gb,
                  ROUND(SUM(sii.line_total), 2) as total_sales,
                  ROUND(SUM(sii.total_cost_at_sale + (CASE WHEN sii.printed_card_type_id IS NOT NULL THEN sii.quantity * sii.printed_card_unit_cost ELSE 0 END)), 2) as total_cost,
                  ROUND(SUM(sii.line_total) - SUM(sii.total_cost_at_sale + (CASE WHEN sii.printed_card_type_id IS NOT NULL THEN sii.quantity * sii.printed_card_unit_cost ELSE 0 END)), 2) as estimated_profit
           FROM sales_invoice_items sii
           JOIN sales_invoices si ON si.id = sii.invoice_id
           WHERE si.status = 'POSTED'
             AND (? = '' OR si.invoice_date >= ?)
             AND (? = '' OR si.invoice_date <= ?)
           GROUP BY sii.card_type_id, sii.card_type_name
           ORDER BY total_sales DESC`
        )
        .all(fromDate, fromDate, toDate, toDate);
      return { reportType, fromDate, toDate, rows };
    }

    case 'sales_by_customer': {
      const rows = db
        .prepare(
          `SELECT COALESCE(c.id, 0) as customer_id,
                  COALESCE(c.name, 'عميل نقدي') as customer_name,
                  COUNT(si.id) as invoice_count,
                  ROUND(SUM(si.total), 2) as total_sales,
                  ROUND(SUM(si.paid_amount), 2) as paid_on_invoices,
                  ROUND(SUM(si.remaining_amount), 2) as credit_sales,
                  ROUND(SUM((SELECT COALESCE(SUM(total_cost_at_sale), 0) FROM sales_invoice_items WHERE invoice_id = si.id)), 2) as total_cost,
                  ROUND(SUM(si.total) - SUM((SELECT COALESCE(SUM(total_cost_at_sale), 0) FROM sales_invoice_items WHERE invoice_id = si.id)), 2) as estimated_profit
           FROM sales_invoices si
           LEFT JOIN customers c ON c.id = si.customer_id
           WHERE si.status = 'POSTED'
             AND (? = '' OR si.invoice_date >= ?)
             AND (? = '' OR si.invoice_date <= ?)
           GROUP BY COALESCE(c.id, 0), COALESCE(c.name, 'عميل نقدي')
           ORDER BY total_sales DESC`
        )
        .all(fromDate, fromDate, toDate, toDate);
      return { reportType, fromDate, toDate, rows };
    }

    case 'sales_vs_receipts': {
      const rows = db
        .prepare(
          `SELECT d.dt as date,
                  ROUND(COALESCE((SELECT SUM(total) FROM sales_invoices WHERE invoice_date = d.dt AND status = 'POSTED'), 0), 2) as total_sales,
                  ROUND(COALESCE((SELECT SUM(paid_amount) FROM sales_invoices WHERE invoice_date = d.dt AND status = 'POSTED'), 0), 2) as invoice_cash,
                  ROUND(COALESCE((SELECT SUM(amount) FROM payments WHERE payment_date = d.dt AND voucher_type = 'RECEIPT' AND status = 'POSTED'), 0), 2) as voucher_receipts,
                  ROUND(
                    COALESCE((SELECT SUM(paid_amount) FROM sales_invoices WHERE invoice_date = d.dt AND status = 'POSTED'), 0) +
                    COALESCE((SELECT SUM(amount) FROM payments WHERE payment_date = d.dt AND voucher_type = 'RECEIPT' AND status = 'POSTED'), 0), 2
                  ) as total_collected
           FROM (
             SELECT invoice_date as dt FROM sales_invoices WHERE status = 'POSTED' AND (? = '' OR invoice_date >= ?) AND (? = '' OR invoice_date <= ?)
             UNION
             SELECT payment_date as dt FROM payments WHERE voucher_type = 'RECEIPT' AND status = 'POSTED' AND (? = '' OR payment_date >= ?) AND (? = '' OR payment_date <= ?)
           ) d
           ORDER BY d.dt DESC`
        )
        .all(fromDate, fromDate, toDate, toDate, fromDate, fromDate, toDate, toDate);
      return { reportType, fromDate, toDate, rows };
    }

    case 'purchases_by_supplier': {
      const rows = db
        .prepare(
          `SELECT s.id as supplier_id, s.name as supplier_name,
                  COUNT(pi.id) as invoice_count,
                  ROUND(SUM(pi.total), 2) as total_purchases,
                  ROUND(SUM(pi.paid_amount), 2) as paid_amount,
                  ROUND(SUM(pi.remaining_amount), 2) as remaining_amount
           FROM purchase_invoices pi
           JOIN suppliers s ON s.id = pi.supplier_id
           WHERE pi.status = 'POSTED'
             AND (? = '' OR pi.invoice_date >= ?)
             AND (? = '' OR pi.invoice_date <= ?)
           GROUP BY s.id, s.name
           ORDER BY total_purchases DESC`
        )
        .all(fromDate, fromDate, toDate, toDate);
      return { reportType, fromDate, toDate, rows };
    }

    case 'expenses_by_category': {
      const rows = db
        .prepare(
          `SELECT ec.name as category_name, a.code as account_code,
                  COUNT(e.id) as count,
                  ROUND(SUM(e.amount), 2) as total_amount
           FROM expenses e
           JOIN expense_categories ec ON ec.id = e.category_id
           JOIN accounts a ON a.id = e.account_id
           WHERE e.status = 'POSTED'
             AND (? = '' OR e.expense_date >= ?)
             AND (? = '' OR e.expense_date <= ?)
           GROUP BY ec.id, ec.name, a.code
           ORDER BY total_amount DESC`
        )
        .all(fromDate, fromDate, toDate, toDate);
      return { reportType, fromDate, toDate, rows };
    }

    case 'overdue_debts': {
      const overdueDays = Number(getSetting(db, 'overdue_days_threshold', '30'));
      const cutoff = new Date();
      cutoff.setDate(cutoff.getDate() - overdueDays);
      const cutoffStr = cutoff.toISOString().slice(0, 10);
      const customers = listCustomers(db, { includeArchived: true })
        .filter((c) => c.balance > 0)
        .map((c) => ({
          ...c,
          is_overdue: Boolean(c.last_activity && c.last_activity < cutoffStr),
        }))
        .sort((a, b) => b.balance - a.balance);
      return { reportType, overdueDays, rows: customers };
    }

    case 'cancelled_operations': {
      const sales = db
        .prepare(`SELECT 'فاتورة بيع' as doc_type, invoice_no as doc_no, invoice_date as doc_date, total as amount, cancel_reason, cancelled_at FROM sales_invoices WHERE status = 'CANCELLED'`)
        .all();
      const purchases = db
        .prepare(`SELECT 'فاتورة شراء' as doc_type, invoice_no as doc_no, invoice_date as doc_date, total as amount, cancel_reason, cancelled_at FROM purchase_invoices WHERE status = 'CANCELLED'`)
        .all();
      const payments = db
        .prepare(`SELECT CASE WHEN voucher_type='RECEIPT' THEN 'سند قبض' ELSE 'سند صرف' END as doc_type, voucher_no as doc_no, payment_date as doc_date, amount, cancel_reason, created_at as cancelled_at FROM payments WHERE status = 'CANCELLED'`)
        .all();
      const expenses = db
        .prepare(`SELECT 'مصروف' as doc_type, expense_no as doc_no, expense_date as doc_date, amount, cancel_reason, created_at as cancelled_at FROM expenses WHERE status = 'CANCELLED'`)
        .all();
      return { reportType, rows: [...sales, ...purchases, ...payments, ...expenses] };
    }

    case 'daily_comprehensive': {
      const targetDate = fromDate || getTodayDate();
      const dash = getDashboardSummary(db, 'custom', targetDate, targetDate);
      const income = getIncomeStatement(db, targetDate, targetDate);
      return { reportType, date: targetDate, summary: dash.kpis, income, treasuries: dash.treasuries };
    }

    default:
      throw new Error(`نوع التقرير غير معروف: ${reportType}`);
  }
}

// ========================= AUDIT LOGS =========================

export function listAuditLogs(db: Database.Database, limit = 200) {
  return db
    .prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?')
    .all(limit);
}

// ========================= BACKUP & SAFE RESTORE =========================

export function exportFullBackup(db: Database.Database): BackupPayload {
  const tables: Record<string, Array<Record<string, unknown>>> = {};
  for (const tbl of REQUIRED_BACKUP_TABLES) {
    tables[tbl] = db.prepare(`SELECT * FROM ${tbl}`).all() as Array<Record<string, unknown>>;
  }
  const checksum = computeBackupChecksum(tables);
  const payload: BackupPayload = {
    app: 'Tera Pro',
    schemaVersion: BACKUP_SCHEMA_VERSION,
    createdAt: new Date().toISOString(),
    checksum,
    tables,
  };
  logAudit(db, { actionType: 'BACKUP', entityType: 'SYSTEM', summary: 'تصدير نسخة احتياطية كاملة (JSON)' });
  return payload;
}

export function previewBackupValidation(raw: unknown) {
  return validateBackupPayload(raw);
}

export function restoreFromBackup(
  db: Database.Database,
  raw: unknown,
  onSafetySnapshot?: (snapshotJson: string, filename: string) => void
) {
  const validation = validateBackupPayload(raw);
  if (!validation.valid) {
    throw new Error(`فشل التحقق من سلامة النسخة الاحتياطية: ${validation.errors.join(' | ')}`);
  }

  const backup = raw as BackupPayload;

  // Save an automatic pre-restore safety snapshot (via caller hook or browser localStorage)
  let safetyFile = '';
  try {
    const currentSnapshot = exportFullBackup(db);
    const snapshotJson = JSON.stringify(currentSnapshot);
    safetyFile = `pre_restore_${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    if (onSafetySnapshot) {
      onSafetySnapshot(snapshotJson, safetyFile);
    } else if (typeof globalThis.localStorage !== 'undefined') {
      globalThis.localStorage.setItem('tera_pro_last_safety_snapshot', snapshotJson);
      globalThis.localStorage.setItem('tera_pro_last_safety_snapshot_name', safetyFile);
    }
  } catch {
    // Best-effort snapshot (e.g., quota or in-memory test environments)
  }

  // Atomic restore with FK disabled temporarily, then verified via PRAGMA foreign_key_check
  db.pragma('foreign_keys = OFF');
  try {
    const tx = db.transaction(() => {
      // Clear tables in reverse dependency order
      for (const tbl of [...REQUIRED_BACKUP_TABLES].reverse()) {
        db.prepare(`DELETE FROM ${tbl}`).run();
      }

      // Re-insert rows per table using parameterized prepared statements
      for (const tbl of REQUIRED_BACKUP_TABLES) {
        const rows = backup.tables[tbl] ?? [];
        if (rows.length === 0) continue;
        // Validate column names strictly against actual table pragma
        const validCols = new Set(
          (db.prepare(`PRAGMA table_info(${tbl})`).all() as Array<{ name: string }>).map((c) => c.name)
        );
        const cols = Object.keys(rows[0]).filter((c) => validCols.has(c));
        if (cols.length === 0) continue;

        const placeholders = cols.map(() => '?').join(', ');
        const stmt = db.prepare(`INSERT INTO ${tbl} (${cols.join(', ')}) VALUES (${placeholders})`);
        for (const row of rows) {
          stmt.run(...cols.map((c) => (row[c] === undefined ? null : row[c])));
        }
      }
    });
    tx();

    const fkIssues = db.pragma('foreign_key_check') as unknown[];
    if (fkIssues.length > 0) {
      throw new Error(`فشل التحقق من العلاقات المرجعية بعد الاستعادة (${fkIssues.length} مخالفة).`);
    }
  } finally {
    db.pragma('foreign_keys = ON');
  }

  logAudit(db, {
    actionType: 'RESTORE',
    entityType: 'SYSTEM',
    summary: `تمت استعادة النسخة الاحتياطية المؤرخة ${backup.createdAt} بنجاح`,
    payload: { safetyFile, counts: validation.summary.counts },
  });

  return { restored: true, safetyFile, summary: validation.summary };
}

// ========================= SETTINGS & OFFLINE ACTIVATION =========================

export function getSettingsBundle(db: Database.Database) {
  return getAllSettings(db);
}

export function updateSettingsBundle(db: Database.Database, updates: Record<string, string>) {
  const allowedKeys = new Set([
    'business_name',
    'business_phone',
    'business_address',
    'currency',
    'currency_symbol',
    'allow_capacity_deficit',
    'low_capacity_threshold',
    'low_cards_threshold',
    'overdue_days_threshold',
    'invoice_footer',
  ]);
  db.transaction(() => {
    for (const [k, v] of Object.entries(updates)) {
      if (allowedKeys.has(k)) {
        setSetting(db, k, String(v));
      }
    }
    logAudit(db, { actionType: 'UPDATE', entityType: 'SETTINGS', summary: 'تحديث إعدادات النظام', payload: updates });
  })();
  return getAllSettings(db);
}

export function activateApplicationOffline(db: Database.Database, code: string) {
  const machineId = getSetting(db, 'activation_machine_id', '');
  const result = verifyOfflineActivationCode(code, machineId);
  if (!result.valid) {
    throw new Error(result.message);
  }
  db.transaction(() => {
    setSetting(db, 'activation_status', 'ACTIVATED');
    setSetting(db, 'activation_edition', result.edition || 'PRO');
    setSetting(db, 'activation_code', result.normalizedCode || code.trim().toUpperCase());
    logAudit(db, { actionType: 'ACTIVATE', entityType: 'LICENSE', summary: `تفعيل التطبيق محلياً (${result.edition})` });
  })();
  return { ...result, machineId };
}
