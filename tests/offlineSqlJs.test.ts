import { describe, expect, it } from 'vitest';
import { createOfflineSqlJsDatabase } from '../src/db/sqlJsAdapter.ts';
import { dispatchOnDatabase } from '../src/lib/localApi.ts';
import { computePublicCheckSegment } from '../src/domain/activationEngine.ts';
import type { BackupPayload } from '../src/domain/backupValidator.ts';

describe('Tera Pro Serverless Offline SQLite (sql.js) Engine', () => {
  it('initializes clean SQLite WASM schema with zero fake operational data and executes full lifecycle', async () => {
    const handle = await createOfflineSqlJsDatabase({ inMemoryOnly: true });
    const db = handle.db;

    try {
      // 1. Clean empty initial dashboard
      const dash0 = dispatchOnDatabase(db, 'GET', '/api/dashboard?period=month', undefined) as {
        kpis: { periodSales: number; totalCashBalance: number; capacityAvailableGb: number };
      };
      expect(dash0.kpis.periodSales).toBe(0);
      expect(dash0.kpis.totalCashBalance).toBe(0);
      expect(dash0.kpis.capacityAvailableGb).toBe(0);

      // 2. Seed master entities via localApi dispatcher
      const supplier = dispatchOnDatabase(db, 'POST', '/api/suppliers', {
        name: 'مورد سعة أوفلاين',
        phone: '777111222',
      }) as { id: number };
      const customer = dispatchOnDatabase(db, 'POST', '/api/customers', {
        name: 'عميل أوفلاين 1',
        phone: '777333444',
        creditLimit: 50000,
      }) as { id: number };
      const cardType = dispatchOnDatabase(db, 'POST', '/api/card-types', {
        name: 'فئة 10 جيجا',
        capacityGb: 10,
        salePrice: 1000,
        estimatedCost: 200,
      }) as { id: number };
      const treasuries = dispatchOnDatabase(db, 'GET', '/api/treasuries', undefined) as Array<{ id: number }>;
      const mainTreasuryId = treasuries[0].id;

      // 3. Purchase 100 GB @ 20/GB on credit
      dispatchOnDatabase(db, 'POST', '/api/purchases', {
        supplierId: supplier.id,
        purchaseType: 'CAPACITY',
        invoiceDate: '2026-11-10',
        items: [{ itemType: 'CAPACITY', description: 'شراء سعة 100 جيجا', quantity: 100, unitCost: 20 }],
        paidAmount: 0,
      });

      const capAfterPurchase = dispatchOnDatabase(db, 'GET', '/api/capacity/state', undefined) as {
        availableGb: number;
        avgCostPerGb: number;
      };
      expect(capAfterPurchase.availableGb).toBe(100);
      expect(capAfterPurchase.avgCostPerGb).toBe(20);

      // 4. Create Sale (2 cards = 20 GB) then test nested SAVEPOINT transaction via Documented Edit (3 cards = 30 GB)
      const sale1 = dispatchOnDatabase(db, 'POST', '/api/sales', {
        customerId: customer.id,
        invoiceDate: '2026-11-12',
        items: [{ cardTypeId: cardType.id, quantity: 2, unitPrice: 1000 }],
        paidAmount: 1000,
        treasuryId: mainTreasuryId,
      }) as { id: number };

      expect(
        (dispatchOnDatabase(db, 'GET', '/api/capacity/state', undefined) as { availableGb: number }).availableGb
      ).toBe(80);

      dispatchOnDatabase(db, 'PUT', `/api/sales/${sale1.id}`, {
        reason: 'تعديل الكمية من 2 إلى 3 كروت',
        revised: {
          customerId: customer.id,
          invoiceDate: '2026-11-12',
          items: [{ cardTypeId: cardType.id, quantity: 3, unitPrice: 1000 }],
          paidAmount: 1500,
          treasuryId: mainTreasuryId,
        },
      });

      expect(
        (dispatchOnDatabase(db, 'GET', '/api/capacity/state', undefined) as { availableGb: number }).availableGb
      ).toBe(70);

      // 5. Trial balance strictly balanced
      const tb = dispatchOnDatabase(db, 'GET', '/api/trial-balance?fromDate=2026-11-01&toDate=2026-11-30', undefined) as {
        isBalanced: boolean;
        difference: number;
      };
      expect(tb.isBalanced).toBe(true);
      expect(tb.difference).toBe(0);

      // 6. Offline activation works with pure-TS SHA-256
      const settings = dispatchOnDatabase(db, 'GET', '/api/settings', undefined) as Record<string, string>;
      const machineId = settings.activation_machine_id;
      const payload = 'PR202999';
      const { check, bind } = computePublicCheckSegment(payload, machineId);
      const actRes = dispatchOnDatabase(db, 'POST', '/api/activation', {
        code: `TERA-${payload}-${check}-${bind}`,
      }) as { valid: boolean; edition: string };
      expect(actRes.valid).toBe(true);
      expect(actRes.edition).toBe('PRO');

      // 7. Full Backup & Atomic Restore on sql.js
      const backup = dispatchOnDatabase(db, 'GET', '/api/backup/export', undefined) as BackupPayload;
      const validation = dispatchOnDatabase(db, 'POST', '/api/backup/validate', backup) as { valid: boolean };
      expect(validation.valid).toBe(true);

      const restoreRes = dispatchOnDatabase(db, 'POST', '/api/backup/restore', backup) as { restored: boolean };
      expect(restoreRes.restored).toBe(true);

      // 8. Exported binary is a real SQLite 3 database header
      const bytes = handle.exportBytes();
      const header = new TextDecoder().decode(bytes.slice(0, 15));
      expect(header).toBe('SQLite format 3');
    } finally {
      handle.close();
    }
  });
});
