import { describe, expect, it, beforeEach } from 'vitest';
import type Database from 'better-sqlite3';
import { createDatabase } from '../src/db/database.ts';
import * as master from '../src/services/masterService.ts';
import * as inventory from '../src/services/inventoryService.ts';
import * as commerce from '../src/services/commerceService.ts';
import * as finance from '../src/services/financeService.ts';
import * as analytics from '../src/services/analyticsService.ts';
import { setSetting } from '../src/services/helpers.ts';

describe('Tera Pro End-to-End SQLite Integration Tests', () => {
  let db: Database.Database;
  let mainTreasuryId: number;
  let mainWarehouseId: number;

  beforeEach(() => {
    db = createDatabase(':memory:');
    const trs = finance.listTreasuries(db) as Array<{ id: number }>;
    mainTreasuryId = trs[0].id;
    const whs = master.listWarehouses(db) as Array<{ id: number }>;
    mainWarehouseId = whs[0].id;

    // Seed initial capital into Main Treasury via balanced manual journal so cash purchases work
    const cashAcc = db.prepare('SELECT account_id FROM treasuries WHERE id = ?').get(mainTreasuryId) as { account_id: number };
    const capAcc = db.prepare("SELECT id FROM accounts WHERE code = '3100'").get() as { id: number };
    finance.createManualJournalEntry(db, {
      entryDate: '2026-11-01',
      entryType: 'OPENING',
      description: 'إيداع رأس مال ابتدائي',
      lines: [
        { accountId: cashAcc.account_id, debit: 50000, credit: 0 },
        { accountId: capAcc.id, debit: 0, credit: 50000 },
      ],
    });
  });

  it('runs complete business lifecycle: purchase capacity -> sell cards -> receipts -> expenses -> returns -> depreciation -> balanced Trial Balance', () => {
    // 1. Create Supplier, Customer, Card Type, Printed Card Type
    const supplier = master.createSupplier(db, { name: 'مورد السعة الرئيسي', phone: '777000111' });
    const customer = master.createCustomer(db, { name: 'بقالة النور', phone: '777222333', creditLimit: 10000 });
    const cardType = master.createCardType(db, {
      name: 'باقة 10 جيجا',
      cardValue: 500,
      durationDays: 30,
      capacityGb: 10,
      salePrice: 500,
      estimatedCost: 200,
    }) as { id: number };

    const printedType = inventory.createPrintedCardType(db, {
      name: 'كرت مطبوع فئة 500',
      faceValue: 500,
      salePrice: 500,
      unitCost: 15,
      minStock: 10,
    }) as { id: number };

    // 2. Purchase 200 GB capacity @ 20/GB = 4000 (2000 cash, 2000 credit)
    commerce.createPurchaseInvoice(db, {
      supplierId: supplier.id,
      purchaseType: 'CAPACITY',
      invoiceDate: '2026-11-02',
      items: [{ itemType: 'CAPACITY', description: 'سعة ألياف 200 جيجا', quantity: 200, unitCost: 20 }],
      paidAmount: 2000,
      treasuryId: mainTreasuryId,
    });

    let cap = inventory.getCapacityState(db);
    expect(cap.availableGb).toBe(200);
    expect(cap.avgCostPerGb).toBe(20);
    expect(master.getSupplierById(db, supplier.id).balance).toBe(2000);

    // 3. Purchase 50 Printed Cards @ 15 = 750 cash into Main Warehouse (separate from capacity!)
    commerce.createPurchaseInvoice(db, {
      supplierId: supplier.id,
      purchaseType: 'PRINTED_CARDS',
      invoiceDate: '2026-11-03',
      items: [
        {
          itemType: 'PRINTED_CARDS',
          description: 'كروت 500 مطبوعة',
          quantity: 50,
          unitCost: 15,
          printedCardTypeId: printedType.id,
          warehouseId: mainWarehouseId,
        },
      ],
      paidAmount: 750,
      treasuryId: mainTreasuryId,
    });

    // Verify capacity was NOT touched by printed card purchase
    expect(inventory.getCapacityState(db).availableGb).toBe(200);

    // 4. Sell 5 digital cards WITHOUT printed card link -> deducts 50 GB capacity, leaves printed cards at 50!
    const sale1 = commerce.createSalesInvoice(db, {
      customerId: customer.id,
      invoiceDate: '2026-11-05',
      items: [{ cardTypeId: cardType.id, quantity: 5, unitPrice: 500 }], // total 2500
      paidAmount: 1000,
      treasuryId: mainTreasuryId,
    }) as { id: number; items: Array<{ id: number }> };

    expect(inventory.getCapacityState(db).availableGb).toBe(150);
    const stocksAfterSale1 = inventory.listPrintedCardStocks(db, mainWarehouseId) as Array<{ quantity: number }>;
    expect(stocksAfterSale1[0].quantity).toBe(50); // Strictly NOT deducted!
    expect(master.getCustomerById(db, customer.id).balance).toBe(1500);

    // 5. Sell 2 cards WITH explicit printed card link -> deducts 20 GB capacity AND 2 printed cards
    commerce.createSalesInvoice(db, {
      customerId: customer.id,
      invoiceDate: '2026-11-06',
      items: [
        {
          cardTypeId: cardType.id,
          quantity: 2,
          unitPrice: 500,
          printedCardTypeId: printedType.id,
          warehouseId: mainWarehouseId,
        },
      ],
      paidAmount: 1000,
      treasuryId: mainTreasuryId,
    });
    expect(inventory.getCapacityState(db).availableGb).toBe(130);
    const stocksAfterSale2 = inventory.listPrintedCardStocks(db, mainWarehouseId) as Array<{ quantity: number }>;
    expect(stocksAfterSale2[0].quantity).toBe(48);

    // 6. Sales Return of 1 card from sale1 (Credit return) -> restores 10 GB, reduces customer debt by 500
    commerce.createSalesReturn(db, {
      originalInvoiceId: sale1.id,
      returnDate: '2026-11-07',
      settlementType: 'CREDIT',
      items: [{ originalItemId: sale1.items[0].id, quantity: 1 }],
    });
    expect(inventory.getCapacityState(db).availableGb).toBe(140);
    expect(master.getCustomerById(db, customer.id).balance).toBe(1000);

    // Anti-duplication check: trying to return 5 more from same 5-qty line must fail
    expect(() =>
      commerce.createSalesReturn(db, {
        originalInvoiceId: sale1.id,
        settlementType: 'CREDIT',
        items: [{ originalItemId: sale1.items[0].id, quantity: 5 }],
      })
    ).toThrow();

    // 7. Receipt Voucher from customer (600) & Payment Voucher to supplier (1000)
    finance.createPayment(db, {
      voucherType: 'RECEIPT',
      partyId: customer.id,
      treasuryId: mainTreasuryId,
      amount: 600,
      paymentDate: '2026-11-08',
    });
    expect(master.getCustomerById(db, customer.id).balance).toBe(400);

    finance.createPayment(db, {
      voucherType: 'PAYMENT',
      partyId: supplier.id,
      treasuryId: mainTreasuryId,
      amount: 1000,
      paymentDate: '2026-11-09',
    });
    expect(master.getSupplierById(db, supplier.id).balance).toBe(1000);

    // 8. Customer Statement on an EMPTY later period must preserve exact opening & closing balance (400)
    const emptyPeriodStmt = master.getCustomerStatement(db, customer.id, '2026-12-01', '2026-12-31');
    expect(emptyPeriodStmt.lines.length).toBe(0);
    expect(emptyPeriodStmt.openingBalance).toBe(400);
    expect(emptyPeriodStmt.closingBalance).toBe(400);

    // 9. Expense (electricity 300) + Treasury Transfer (second treasury)
    const expCats = finance.listExpenseCategories(db) as Array<{ id: number }>;
    finance.createExpense(db, {
      categoryId: expCats[0].id,
      treasuryId: mainTreasuryId,
      amount: 300,
      expenseDate: '2026-11-10',
      notes: 'فاتورة كهرباء المحطة',
    });

    const secTreasury = finance.createTreasury(db, { name: 'صندوق البنك' }) as { id: number };
    finance.transferBetweenTreasuries(db, {
      fromTreasuryId: mainTreasuryId,
      toTreasuryId: secTreasury.id,
      amount: 5000,
      transferDate: '2026-11-11',
    });

    // 10. Fixed Asset + Depreciation (and duplicate period rejection)
    const asset = finance.createFixedAsset(db, {
      name: 'راوتر مايكروتيك CCR',
      category: 'معدات شبكة',
      purchaseDate: '2026-11-01',
      operationDate: '2026-11-01',
      cost: 12000,
      salvageValue: 0,
      usefulLifeMonths: 60,
      depreciationMethod: 'STRAIGHT_LINE',
      treasuryId: mainTreasuryId,
      recordPurchaseJournal: true,
    }) as { id: number };

    const dep = finance.runAssetDepreciation(db, asset.id, '2026-11', '2026-11-30');
    expect(dep.amount).toBe(200);
    expect(() => finance.runAssetDepreciation(db, asset.id, '2026-11')).toThrow(/مسبقاً/);

    // 11. Trial Balance MUST be 100% balanced!
    const tb = finance.getTrialBalance(db, '2026-11-01', '2026-11-30');
    expect(tb.isBalanced).toBe(true);
    expect(tb.difference).toBe(0);

    // 12. Income Statement math verification:
    // Gross Sales = 2500 + 1000 = 3500; Sales Return = 500 -> Net Revenue = 3000
    // COGS = (50 + 20 - 10) GB * 20 = 1200 + 2 printed cards * 15 = 30 -> Total COGS = 1230
    // Gross Profit = 3000 - 1230 = 1770
    // Operating Expenses = 300; Depreciation = 200 -> Net Profit = 1270
    // Note: Treasury Transfer (5000) does NOT pollute revenue or expenses!
    const is = finance.getIncomeStatement(db, '2026-11-01', '2026-11-30');
    expect(is.netRevenue).toBe(3000);
    expect(is.totalCogs).toBe(1230);
    expect(is.grossProfit).toBe(1770);
    expect(is.operatingExpenses).toBe(300);
    expect(is.depreciationExpense).toBe(200);
    expect(is.netProfit).toBe(1270);
  });

  it('handles sales cancellation with complete inventory, treasury, and journal reversal', () => {
    const supplier = master.createSupplier(db, { name: 'مورد 1' });
    const cardType = master.createCardType(db, { name: 'كرت 20 جيجا', capacityGb: 20, salePrice: 1000 }) as { id: number };

    commerce.createPurchaseInvoice(db, {
      supplierId: supplier.id,
      purchaseType: 'CAPACITY',
      invoiceDate: '2026-11-01',
      items: [{ itemType: 'CAPACITY', description: 'سعة', quantity: 100, unitCost: 10 }],
      paidAmount: 1000,
      treasuryId: mainTreasuryId,
    });

    const sale = commerce.createSalesInvoice(db, {
      invoiceDate: '2026-11-02',
      items: [{ cardTypeId: cardType.id, quantity: 2, unitPrice: 1000 }],
      paidAmount: 2000,
      treasuryId: mainTreasuryId,
    }) as { id: number };

    expect(inventory.getCapacityState(db).availableGb).toBe(60);

    commerce.cancelSalesInvoice(db, sale.id, 'خطأ في الكمية');
    expect(inventory.getCapacityState(db).availableGb).toBe(100);

    const tb = finance.getTrialBalance(db, '2026-11-01', '2026-11-30');
    expect(tb.isBalanced).toBe(true);
  });

  it('enforces capacity deficit toggle and covers deficit accurately when enabled', () => {
    const supplier = master.createSupplier(db, { name: 'مورد سعة' });
    const cardType = master.createCardType(db, { name: 'كرت 50 جيجا', capacityGb: 50, salePrice: 1500, estimatedCost: 500 }) as { id: number };

    // Default: deficit disabled -> must reject sale when stock is 0
    expect(() =>
      commerce.createSalesInvoice(db, {
        items: [{ cardTypeId: cardType.id, quantity: 1, unitPrice: 1500 }],
        paidAmount: 1500,
        treasuryId: mainTreasuryId,
      })
    ).toThrow(/غير كافٍ/);

    // Enable deficit
    setSetting(db, 'allow_capacity_deficit', '1');
    commerce.createSalesInvoice(db, {
      invoiceDate: '2026-11-02',
      items: [{ cardTypeId: cardType.id, quantity: 1, unitPrice: 1500 }],
      paidAmount: 1500,
      treasuryId: mainTreasuryId,
    });

    let st = inventory.getCapacityState(db);
    expect(st.availableGb).toBe(0);
    expect(st.deficitGb).toBe(50);

    // Purchase 80 GB @ 12 -> covers 50 GB deficit, adds 30 GB to physical stock
    commerce.createPurchaseInvoice(db, {
      supplierId: supplier.id,
      purchaseType: 'CAPACITY',
      invoiceDate: '2026-11-03',
      items: [{ itemType: 'CAPACITY', description: 'شراء سعة', quantity: 80, unitCost: 12 }],
      paidAmount: 960,
      treasuryId: mainTreasuryId,
    });

    st = inventory.getCapacityState(db);
    expect(st.deficitGb).toBe(0);
    expect(st.availableGb).toBe(30);
    expect(st.avgCostPerGb).toBe(12);
    expect(finance.getTrialBalance(db, '2026-11-01', '2026-11-30').isBalanced).toBe(true);
  });

  it('exports verified JSON backup, rejects corrupted backups, and safely restores intact backups', () => {
    const cust = master.createCustomer(db, { name: 'عميل النسخ الاحتياطي', phone: '777999888' });
    const backup = analytics.exportFullBackup(db);

    const validReport = analytics.previewBackupValidation(backup);
    expect(validReport.valid).toBe(true);

    // Tamper with backup checksum / corrupt journal -> must REJECT!
    const corrupted = JSON.parse(JSON.stringify(backup));
    corrupted.tables.customers[0].name = 'مخترق';
    const corruptReport = analytics.previewBackupValidation(corrupted);
    expect(corruptReport.valid).toBe(false);
    expect(() => analytics.restoreFromBackup(db, corrupted)).toThrow();

    // Add another customer, then restore original backup -> second customer disappears, original remains intact
    master.createCustomer(db, { name: 'عميل مؤقت' });
    expect(master.listCustomers(db).length).toBe(2);

    const restored = analytics.restoreFromBackup(db, backup);
    expect(restored.restored).toBe(true);
    const afterList = master.listCustomers(db);
    expect(afterList.length).toBe(1);
    expect(afterList[0].name).toBe(cust.name);
  });
});
