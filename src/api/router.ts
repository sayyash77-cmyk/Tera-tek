/**
 * Tera Pro REST API Router (/api/*).
 * Delegates all business logic to transactional service modules.
 */

import { Router, type Request, type Response } from 'express';
import { getDb } from '../db/database.ts';
import * as master from '../services/masterService.ts';
import * as inventory from '../services/inventoryService.ts';
import * as commerce from '../services/commerceService.ts';
import * as finance from '../services/financeService.ts';
import * as analytics from '../services/analyticsService.ts';

function handle(fn: (req: Request, res: Response) => unknown) {
  return (req: Request, res: Response) => {
    try {
      const data = fn(req, res);
      if (!res.headersSent) {
        res.json({ ok: true, data });
      }
    } catch (err: unknown) {
      const e = err as Error & { code?: string; duplicates?: unknown };
      const status = e.code === 'POTENTIAL_DUPLICATE' ? 409 : 400;
      res.status(status).json({
        ok: false,
        error: e.message || 'حدث خطأ غير متوقع أثناء تنفيذ العملية.',
        code: e.code,
        duplicates: e.duplicates,
      });
    }
  };
}

export function createApiRouter(): Router {
  const router = Router();
  const db = () => getDb();

  // Dashboard
  router.get(
    '/dashboard',
    handle((req) =>
      analytics.getDashboardSummary(
        db(),
        String(req.query.period || 'month'),
        req.query.fromDate ? String(req.query.fromDate) : undefined,
        req.query.toDate ? String(req.query.toDate) : undefined
      )
    )
  );

  // Settings & Offline Activation
  router.get('/settings', handle(() => analytics.getSettingsBundle(db())));
  router.put('/settings', handle((req) => analytics.updateSettingsBundle(db(), req.body || {})));
  router.post('/activation', handle((req) => analytics.activateApplicationOffline(db(), String(req.body?.code || ''))));

  // Customers
  router.get(
    '/customers',
    handle((req) =>
      master.listCustomers(db(), {
        search: String(req.query.search || ''),
        includeArchived: req.query.includeArchived === '1',
      })
    )
  );
  router.post('/customers', handle((req) => master.createCustomer(db(), req.body || {})));
  router.put('/customers/:id', handle((req) => master.updateCustomer(db(), Number(req.params.id), req.body || {})));
  router.get(
    '/customers/:id/statement',
    handle((req) =>
      master.getCustomerStatement(
        db(),
        Number(req.params.id),
        String(req.query.fromDate || ''),
        String(req.query.toDate || '')
      )
    )
  );

  // Suppliers
  router.get(
    '/suppliers',
    handle((req) =>
      master.listSuppliers(db(), {
        search: String(req.query.search || ''),
        includeArchived: req.query.includeArchived === '1',
      })
    )
  );
  router.post('/suppliers', handle((req) => master.createSupplier(db(), req.body || {})));
  router.put('/suppliers/:id', handle((req) => master.updateSupplier(db(), Number(req.params.id), req.body || {})));
  router.get(
    '/suppliers/:id/statement',
    handle((req) =>
      master.getSupplierStatement(
        db(),
        Number(req.params.id),
        String(req.query.fromDate || ''),
        String(req.query.toDate || '')
      )
    )
  );

  // Card Types
  router.get(
    '/card-types',
    handle((req) =>
      master.listCardTypes(db(), {
        search: String(req.query.search || ''),
        includeArchived: req.query.includeArchived === '1',
      })
    )
  );
  router.post('/card-types', handle((req) => master.createCardType(db(), req.body || {})));
  router.put('/card-types/:id', handle((req) => master.updateCardType(db(), Number(req.params.id), req.body || {})));

  // Warehouses
  router.get('/warehouses', handle(() => master.listWarehouses(db())));
  router.post('/warehouses', handle((req) => master.createWarehouse(db(), req.body || {})));

  // Digital Capacity Inventory
  router.get('/capacity/state', handle(() => inventory.getCapacityState(db())));
  router.get(
    '/capacity/movements',
    handle((req) =>
      inventory.listCapacityMovements(db(), {
        fromDate: String(req.query.fromDate || ''),
        toDate: String(req.query.toDate || ''),
        type: String(req.query.type || ''),
      })
    )
  );
  router.get('/capacity/deficit', handle(() => inventory.getCapacityDeficitReport(db())));
  router.post(
    '/capacity/recalculate',
    handle((req) => inventory.recalculateCapacityFromHistory(db(), String(req.body?.reason || 'إعادة احتساب يدوي موثق')))
  );

  // Printed Cards Inventory
  router.get('/printed-cards/types', handle(() => inventory.listPrintedCardTypes(db())));
  router.post('/printed-cards/types', handle((req) => inventory.createPrintedCardType(db(), req.body || {})));
  router.get(
    '/printed-cards/stocks',
    handle((req) => inventory.listPrintedCardStocks(db(), req.query.warehouseId ? Number(req.query.warehouseId) : undefined))
  );
  router.post('/printed-cards/movements', handle((req) => inventory.receiveOrIssuePrintedCards(db(), req.body || {})));
  router.get('/printed-cards/movements', handle(() => inventory.listPrintedCardMovements(db())));
  router.post('/printed-cards/transfer', handle((req) => inventory.transferPrintedCards(db(), req.body || {})));
  router.post('/printed-cards/stocktake', handle((req) => inventory.recordPrintedCardStocktake(db(), req.body || {})));
  router.get('/printed-cards/stocktakes', handle(() => inventory.listPrintedCardStocktakes(db())));

  // Sales
  router.get(
    '/sales',
    handle((req) =>
      commerce.listSalesInvoices(db(), {
        fromDate: String(req.query.fromDate || ''),
        toDate: String(req.query.toDate || ''),
        customerId: req.query.customerId ? Number(req.query.customerId) : undefined,
        status: String(req.query.status || ''),
        search: String(req.query.search || ''),
      })
    )
  );
  router.get('/sales/:id', handle((req) => commerce.getSalesInvoiceById(db(), Number(req.params.id))));
  router.post('/sales', handle((req) => commerce.createSalesInvoice(db(), req.body || {})));
  router.post(
    '/sales/:id/cancel',
    handle((req) => commerce.cancelSalesInvoice(db(), Number(req.params.id), String(req.body?.reason || '')))
  );
  router.put(
    '/sales/:id',
    handle((req) => commerce.editSalesInvoice(db(), Number(req.params.id), req.body?.revised || req.body, String(req.body?.reason || '')))
  );

  // Purchases
  router.get(
    '/purchases',
    handle((req) =>
      commerce.listPurchaseInvoices(db(), {
        fromDate: String(req.query.fromDate || ''),
        toDate: String(req.query.toDate || ''),
        supplierId: req.query.supplierId ? Number(req.query.supplierId) : undefined,
        status: String(req.query.status || ''),
      })
    )
  );
  router.post('/purchases', handle((req) => commerce.createPurchaseInvoice(db(), req.body || {})));
  router.post(
    '/purchases/:id/cancel',
    handle((req) => commerce.cancelPurchaseInvoice(db(), Number(req.params.id), String(req.body?.reason || '')))
  );

  // Returns
  router.get('/returns', handle((req) => commerce.listReturns(db(), { returnType: String(req.query.returnType || '') })));
  router.post('/returns/sales', handle((req) => commerce.createSalesReturn(db(), req.body || {})));
  router.post('/returns/purchases', handle((req) => commerce.createPurchaseReturn(db(), req.body || {})));

  // Payments (Receipts & Disbursements)
  router.get(
    '/payments',
    handle((req) =>
      finance.listPayments(db(), {
        voucherType: String(req.query.voucherType || ''),
        fromDate: String(req.query.fromDate || ''),
        toDate: String(req.query.toDate || ''),
      })
    )
  );
  router.post('/payments', handle((req) => finance.createPayment(db(), req.body || {})));
  router.post(
    '/payments/:id/cancel',
    handle((req) => finance.cancelPayment(db(), Number(req.params.id), String(req.body?.reason || '')))
  );

  // Treasuries
  router.get('/treasuries', handle(() => finance.listTreasuries(db())));
  router.post('/treasuries', handle((req) => finance.createTreasury(db(), req.body || {})));
  router.post('/treasuries/transfer', handle((req) => finance.transferBetweenTreasuries(db(), req.body || {})));
  router.get('/treasuries/transfers', handle(() => finance.listTreasuryTransfers(db())));
  router.get(
    '/treasuries/:id/statement',
    handle((req) =>
      finance.getTreasuryStatement(
        db(),
        Number(req.params.id),
        String(req.query.fromDate || ''),
        String(req.query.toDate || '')
      )
    )
  );

  // Expenses
  router.get('/expense-categories', handle(() => finance.listExpenseCategories(db())));
  router.post('/expense-categories', handle((req) => finance.createExpenseCategory(db(), req.body || {})));
  router.get(
    '/expenses',
    handle((req) =>
      finance.listExpenses(db(), {
        fromDate: String(req.query.fromDate || ''),
        toDate: String(req.query.toDate || ''),
        categoryId: req.query.categoryId ? Number(req.query.categoryId) : undefined,
        treasuryId: req.query.treasuryId ? Number(req.query.treasuryId) : undefined,
      })
    )
  );
  router.post('/expenses', handle((req) => finance.createExpense(db(), req.body || {})));
  router.post(
    '/expenses/:id/cancel',
    handle((req) => finance.cancelExpense(db(), Number(req.params.id), String(req.body?.reason || '')))
  );

  // Accounting
  router.get('/accounts', handle(() => master.listAccounts(db())));
  router.post('/accounts', handle((req) => master.createAccount(db(), req.body || {})));
  router.get(
    '/journals',
    handle((req) =>
      finance.listJournalEntries(db(), {
        fromDate: String(req.query.fromDate || ''),
        toDate: String(req.query.toDate || ''),
        entryType: String(req.query.entryType || ''),
      })
    )
  );
  router.post('/journals', handle((req) => finance.createManualJournalEntry(db(), req.body || {})));
  router.get(
    '/ledger/:accountId',
    handle((req) =>
      finance.getAccountLedger(
        db(),
        Number(req.params.accountId),
        String(req.query.fromDate || ''),
        String(req.query.toDate || '')
      )
    )
  );
  router.get(
    '/trial-balance',
    handle((req) => finance.getTrialBalance(db(), String(req.query.fromDate || ''), String(req.query.toDate || '')))
  );
  router.get(
    '/income-statement',
    handle((req) => finance.getIncomeStatement(db(), String(req.query.fromDate || ''), String(req.query.toDate || '')))
  );

  // Fixed Assets & Depreciation
  router.get('/assets', handle(() => finance.listFixedAssets(db())));
  router.post('/assets', handle((req) => finance.createFixedAsset(db(), req.body || {})));
  router.post(
    '/assets/:id/depreciate',
    handle((req) =>
      finance.runAssetDepreciation(
        db(),
        Number(req.params.id),
        String(req.body?.periodKey || ''),
        req.body?.depreciationDate ? String(req.body.depreciationDate) : undefined
      )
    )
  );
  router.get(
    '/assets/depreciations',
    handle((req) => finance.listAssetDepreciations(db(), req.query.assetId ? Number(req.query.assetId) : undefined))
  );

  // Reports Center & Audit Logs
  router.get(
    '/reports/:reportType',
    handle((req) =>
      analytics.getComprehensiveReport(
        db(),
        String(req.params.reportType),
        String(req.query.fromDate || ''),
        String(req.query.toDate || '')
      )
    )
  );
  router.get('/audit-logs', handle((req) => analytics.listAuditLogs(db(), req.query.limit ? Number(req.query.limit) : 200)));

  // Backup & Restore
  router.get('/backup/export', handle(() => analytics.exportFullBackup(db())));
  router.post('/backup/validate', handle((req) => analytics.previewBackupValidation(req.body)));
  router.post('/backup/restore', handle((req) => analytics.restoreFromBackup(db(), req.body)));

  return router;
}
