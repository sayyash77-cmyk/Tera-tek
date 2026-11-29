/**
 * 100% Serverless On-Device API Dispatcher for Tera Pro.
 * Executes all accounting, inventory, commerce, analytics, and backup services
 * directly against the on-device SQLite (sql.js + IndexedDB) database with ZERO backend server.
 */

import type Database from 'better-sqlite3';
import { createOfflineSqlJsDatabase, type OfflineDatabaseHandle } from '../db/sqlJsAdapter.ts';
import * as master from '../services/masterService.ts';
import * as inventory from '../services/inventoryService.ts';
import * as commerce from '../services/commerceService.ts';
import * as finance from '../services/financeService.ts';
import * as analytics from '../services/analyticsService.ts';

let singletonPromise: Promise<OfflineDatabaseHandle> | null = null;

export function getOfflineDbHandle(): Promise<OfflineDatabaseHandle> {
  if (!singletonPromise) {
    singletonPromise = createOfflineSqlJsDatabase();
  }
  return singletonPromise;
}

export function dispatchOnDatabase(
  db: Database.Database,
  method: string,
  rawUrl: string,
  body: unknown
): unknown {
  const upperMethod = method.toUpperCase();
  const parsed = new URL(rawUrl, 'http://local.tera');
  const pathname = parsed.pathname.replace(/^\/api/, '') || '/';
  const q = parsed.searchParams;
  const payload = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;

  // Health
  if (upperMethod === 'GET' && pathname === '/health') {
    return { ok: true, app: 'Tera Pro', db: 'sqlite-offline-wasm' };
  }

  // Dashboard
  if (upperMethod === 'GET' && pathname === '/dashboard') {
    return analytics.getDashboardSummary(
      db,
      q.get('period') || 'month',
      q.get('fromDate') || undefined,
      q.get('toDate') || undefined
    );
  }

  // Settings & Offline Activation
  if (upperMethod === 'GET' && pathname === '/settings') return analytics.getSettingsBundle(db);
  if (upperMethod === 'PUT' && pathname === '/settings') {
    return analytics.updateSettingsBundle(db, payload as Record<string, string>);
  }
  if (upperMethod === 'POST' && pathname === '/activation') {
    return analytics.activateApplicationOffline(db, String(payload.code || ''));
  }

  // Customers
  if (upperMethod === 'GET' && pathname === '/customers') {
    return master.listCustomers(db, {
      search: q.get('search') || '',
      includeArchived: q.get('includeArchived') === '1',
    });
  }
  if (upperMethod === 'POST' && pathname === '/customers') {
    return master.createCustomer(db, payload as Parameters<typeof master.createCustomer>[1]);
  }
  let m = /^\/customers\/(\d+)$/.exec(pathname);
  if (upperMethod === 'PUT' && m) {
    return master.updateCustomer(db, Number(m[1]), payload as Parameters<typeof master.updateCustomer>[2]);
  }
  m = /^\/customers\/(\d+)\/statement$/.exec(pathname);
  if (upperMethod === 'GET' && m) {
    return master.getCustomerStatement(db, Number(m[1]), q.get('fromDate') || '', q.get('toDate') || '');
  }

  // Suppliers
  if (upperMethod === 'GET' && pathname === '/suppliers') {
    return master.listSuppliers(db, {
      search: q.get('search') || '',
      includeArchived: q.get('includeArchived') === '1',
    });
  }
  if (upperMethod === 'POST' && pathname === '/suppliers') {
    return master.createSupplier(db, payload as Parameters<typeof master.createSupplier>[1]);
  }
  m = /^\/suppliers\/(\d+)$/.exec(pathname);
  if (upperMethod === 'PUT' && m) {
    return master.updateSupplier(db, Number(m[1]), payload as Parameters<typeof master.updateSupplier>[2]);
  }
  m = /^\/suppliers\/(\d+)\/statement$/.exec(pathname);
  if (upperMethod === 'GET' && m) {
    return master.getSupplierStatement(db, Number(m[1]), q.get('fromDate') || '', q.get('toDate') || '');
  }

  // Card Types
  if (upperMethod === 'GET' && pathname === '/card-types') {
    return master.listCardTypes(db, {
      search: q.get('search') || '',
      includeArchived: q.get('includeArchived') === '1',
    });
  }
  if (upperMethod === 'POST' && pathname === '/card-types') {
    return master.createCardType(db, payload as Parameters<typeof master.createCardType>[1]);
  }
  m = /^\/card-types\/(\d+)$/.exec(pathname);
  if (upperMethod === 'PUT' && m) {
    return master.updateCardType(db, Number(m[1]), payload as Parameters<typeof master.updateCardType>[2]);
  }

  // Warehouses
  if (upperMethod === 'GET' && pathname === '/warehouses') return master.listWarehouses(db);
  if (upperMethod === 'POST' && pathname === '/warehouses') {
    return master.createWarehouse(db, payload as Parameters<typeof master.createWarehouse>[1]);
  }

  // Digital Capacity Inventory
  if (upperMethod === 'GET' && pathname === '/capacity/state') return inventory.getCapacityState(db);
  if (upperMethod === 'GET' && pathname === '/capacity/movements') {
    return inventory.listCapacityMovements(db, {
      fromDate: q.get('fromDate') || '',
      toDate: q.get('toDate') || '',
      type: q.get('type') || '',
    });
  }
  if (upperMethod === 'GET' && pathname === '/capacity/deficit') return inventory.getCapacityDeficitReport(db);
  if (upperMethod === 'POST' && pathname === '/capacity/recalculate') {
    return inventory.recalculateCapacityFromHistory(db, String(payload.reason || 'إعادة احتساب يدوي موثق'));
  }

  // Printed Cards Inventory
  if (upperMethod === 'GET' && pathname === '/printed-cards/types') return inventory.listPrintedCardTypes(db);
  if (upperMethod === 'POST' && pathname === '/printed-cards/types') {
    return inventory.createPrintedCardType(db, payload as Parameters<typeof inventory.createPrintedCardType>[1]);
  }
  if (upperMethod === 'GET' && pathname === '/printed-cards/stocks') {
    return inventory.listPrintedCardStocks(db, q.get('warehouseId') ? Number(q.get('warehouseId')) : undefined);
  }
  if (upperMethod === 'POST' && pathname === '/printed-cards/movements') {
    return inventory.receiveOrIssuePrintedCards(db, payload as Parameters<typeof inventory.receiveOrIssuePrintedCards>[1]);
  }
  if (upperMethod === 'GET' && pathname === '/printed-cards/movements') return inventory.listPrintedCardMovements(db);
  if (upperMethod === 'POST' && pathname === '/printed-cards/transfer') {
    return inventory.transferPrintedCards(db, payload as Parameters<typeof inventory.transferPrintedCards>[1]);
  }
  if (upperMethod === 'POST' && pathname === '/printed-cards/stocktake') {
    return inventory.recordPrintedCardStocktake(db, payload as Parameters<typeof inventory.recordPrintedCardStocktake>[1]);
  }
  if (upperMethod === 'GET' && pathname === '/printed-cards/stocktakes') return inventory.listPrintedCardStocktakes(db);

  // Sales
  if (upperMethod === 'GET' && pathname === '/sales') {
    return commerce.listSalesInvoices(db, {
      fromDate: q.get('fromDate') || '',
      toDate: q.get('toDate') || '',
      customerId: q.get('customerId') ? Number(q.get('customerId')) : undefined,
      status: q.get('status') || '',
      search: q.get('search') || '',
    });
  }
  m = /^\/sales\/(\d+)$/.exec(pathname);
  if (upperMethod === 'GET' && m) return commerce.getSalesInvoiceById(db, Number(m[1]));
  if (upperMethod === 'POST' && pathname === '/sales') {
    return commerce.createSalesInvoice(db, payload as unknown as commerce.CreateSaleInput);
  }
  m = /^\/sales\/(\d+)\/cancel$/.exec(pathname);
  if (upperMethod === 'POST' && m) {
    return commerce.cancelSalesInvoice(db, Number(m[1]), String(payload.reason || ''));
  }
  m = /^\/sales\/(\d+)$/.exec(pathname);
  if (upperMethod === 'PUT' && m) {
    const revised = (payload.revised || payload) as unknown as commerce.CreateSaleInput;
    return commerce.editSalesInvoice(db, Number(m[1]), revised, String(payload.reason || ''));
  }

  // Purchases
  if (upperMethod === 'GET' && pathname === '/purchases') {
    return commerce.listPurchaseInvoices(db, {
      fromDate: q.get('fromDate') || '',
      toDate: q.get('toDate') || '',
      supplierId: q.get('supplierId') ? Number(q.get('supplierId')) : undefined,
      status: q.get('status') || '',
    });
  }
  if (upperMethod === 'POST' && pathname === '/purchases') {
    return commerce.createPurchaseInvoice(db, payload as unknown as commerce.CreatePurchaseInput);
  }
  m = /^\/purchases\/(\d+)\/cancel$/.exec(pathname);
  if (upperMethod === 'POST' && m) {
    return commerce.cancelPurchaseInvoice(db, Number(m[1]), String(payload.reason || ''));
  }

  // Returns
  if (upperMethod === 'GET' && pathname === '/returns') {
    return commerce.listReturns(db, { returnType: q.get('returnType') || '' });
  }
  if (upperMethod === 'POST' && pathname === '/returns/sales') {
    return commerce.createSalesReturn(db, payload as Parameters<typeof commerce.createSalesReturn>[1]);
  }
  if (upperMethod === 'POST' && pathname === '/returns/purchases') {
    return commerce.createPurchaseReturn(db, payload as Parameters<typeof commerce.createPurchaseReturn>[1]);
  }

  // Payments
  if (upperMethod === 'GET' && pathname === '/payments') {
    return finance.listPayments(db, {
      voucherType: q.get('voucherType') || '',
      fromDate: q.get('fromDate') || '',
      toDate: q.get('toDate') || '',
    });
  }
  if (upperMethod === 'POST' && pathname === '/payments') {
    return finance.createPayment(db, payload as Parameters<typeof finance.createPayment>[1]);
  }
  m = /^\/payments\/(\d+)\/cancel$/.exec(pathname);
  if (upperMethod === 'POST' && m) {
    return finance.cancelPayment(db, Number(m[1]), String(payload.reason || ''));
  }

  // Treasuries
  if (upperMethod === 'GET' && pathname === '/treasuries') return finance.listTreasuries(db);
  if (upperMethod === 'POST' && pathname === '/treasuries') {
    return finance.createTreasury(db, payload as Parameters<typeof finance.createTreasury>[1]);
  }
  if (upperMethod === 'POST' && pathname === '/treasuries/transfer') {
    return finance.transferBetweenTreasuries(db, payload as Parameters<typeof finance.transferBetweenTreasuries>[1]);
  }
  if (upperMethod === 'GET' && pathname === '/treasuries/transfers') return finance.listTreasuryTransfers(db);
  m = /^\/treasuries\/(\d+)\/statement$/.exec(pathname);
  if (upperMethod === 'GET' && m) {
    return finance.getTreasuryStatement(db, Number(m[1]), q.get('fromDate') || '', q.get('toDate') || '');
  }

  // Expenses
  if (upperMethod === 'GET' && pathname === '/expense-categories') return finance.listExpenseCategories(db);
  if (upperMethod === 'POST' && pathname === '/expense-categories') {
    return finance.createExpenseCategory(db, payload as Parameters<typeof finance.createExpenseCategory>[1]);
  }
  if (upperMethod === 'GET' && pathname === '/expenses') {
    return finance.listExpenses(db, {
      fromDate: q.get('fromDate') || '',
      toDate: q.get('toDate') || '',
      categoryId: q.get('categoryId') ? Number(q.get('categoryId')) : undefined,
      treasuryId: q.get('treasuryId') ? Number(q.get('treasuryId')) : undefined,
    });
  }
  if (upperMethod === 'POST' && pathname === '/expenses') {
    return finance.createExpense(db, payload as Parameters<typeof finance.createExpense>[1]);
  }
  m = /^\/expenses\/(\d+)\/cancel$/.exec(pathname);
  if (upperMethod === 'POST' && m) {
    return finance.cancelExpense(db, Number(m[1]), String(payload.reason || ''));
  }

  // Accounting
  if (upperMethod === 'GET' && pathname === '/accounts') return master.listAccounts(db);
  if (upperMethod === 'POST' && pathname === '/accounts') {
    return master.createAccount(db, payload as Parameters<typeof master.createAccount>[1]);
  }
  if (upperMethod === 'GET' && pathname === '/journals') {
    return finance.listJournalEntries(db, {
      fromDate: q.get('fromDate') || '',
      toDate: q.get('toDate') || '',
      entryType: q.get('entryType') || '',
    });
  }
  if (upperMethod === 'POST' && pathname === '/journals') {
    return finance.createManualJournalEntry(db, payload as Parameters<typeof finance.createManualJournalEntry>[1]);
  }
  m = /^\/ledger\/(\d+)$/.exec(pathname);
  if (upperMethod === 'GET' && m) {
    return finance.getAccountLedger(db, Number(m[1]), q.get('fromDate') || '', q.get('toDate') || '');
  }
  if (upperMethod === 'GET' && pathname === '/trial-balance') {
    return finance.getTrialBalance(db, q.get('fromDate') || '', q.get('toDate') || '');
  }
  if (upperMethod === 'GET' && pathname === '/income-statement') {
    return finance.getIncomeStatement(db, q.get('fromDate') || '', q.get('toDate') || '');
  }

  // Fixed Assets & Depreciation
  if (upperMethod === 'GET' && pathname === '/assets') return finance.listFixedAssets(db);
  if (upperMethod === 'POST' && pathname === '/assets') {
    return finance.createFixedAsset(db, payload as Parameters<typeof finance.createFixedAsset>[1]);
  }
  if (upperMethod === 'GET' && pathname === '/assets/depreciations') {
    return finance.listAssetDepreciations(db, q.get('assetId') ? Number(q.get('assetId')) : undefined);
  }
  m = /^\/assets\/(\d+)\/depreciate$/.exec(pathname);
  if (upperMethod === 'POST' && m) {
    return finance.runAssetDepreciation(
      db,
      Number(m[1]),
      String(payload.periodKey || ''),
      payload.depreciationDate ? String(payload.depreciationDate) : undefined
    );
  }

  // Reports Center & Audit Logs
  m = /^\/reports\/([a-z0-9_]+)$/.exec(pathname);
  if (upperMethod === 'GET' && m) {
    return analytics.getComprehensiveReport(db, m[1], q.get('fromDate') || '', q.get('toDate') || '');
  }
  if (upperMethod === 'GET' && pathname === '/audit-logs') {
    return analytics.listAuditLogs(db, q.get('limit') ? Number(q.get('limit')) : 200);
  }

  // Backup & Restore
  if (upperMethod === 'GET' && pathname === '/backup/export') return analytics.exportFullBackup(db);
  if (upperMethod === 'POST' && pathname === '/backup/validate') return analytics.previewBackupValidation(body);
  if (upperMethod === 'POST' && pathname === '/backup/restore') return analytics.restoreFromBackup(db, body);

  throw new Error(`المسار غير مدعوم محلياً: ${upperMethod} ${pathname}`);
}

export async function localApiRequest<T = unknown>(
  url: string,
  options?: { method?: string; body?: unknown }
): Promise<T> {
  const handle = await getOfflineDbHandle();
  const method = (options?.method ?? 'GET').toUpperCase();
  const result = dispatchOnDatabase(handle.db, method, url, options?.body);

  // Immediately persist SQLite database binary to IndexedDB on every write or backup audit log
  if (method !== 'GET' || url.includes('/backup/export')) {
    await handle.persistNow();
  }

  return result as T;
}
