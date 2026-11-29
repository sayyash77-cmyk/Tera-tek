/**
 * System Master Seed for Tera Pro.
 * Seeds ONLY essential accounting & operational configuration:
 * Chart of Accounts, Main Treasury, Main Warehouse, Expense Categories, Settings, Capacity State.
 * ZERO fake customers, ZERO fake invoices, ZERO mock financial numbers.
 */

import type Database from 'better-sqlite3';
import { randomHex } from '../domain/sha256.ts';

interface SeedAccount {
  code: string;
  name: string;
  type: 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE';
  normalSide: 'DEBIT' | 'CREDIT';
  parentCode?: string;
}

const DEFAULT_ACCOUNTS: SeedAccount[] = [
  // Assets
  { code: '1000', name: 'الأصول', type: 'ASSET', normalSide: 'DEBIT' },
  { code: '1100', name: 'الأصول المتداولة', type: 'ASSET', normalSide: 'DEBIT', parentCode: '1000' },
  { code: '1110', name: 'النقدية والصناديق', type: 'ASSET', normalSide: 'DEBIT', parentCode: '1100' },
  { code: '1111', name: 'الصندوق الرئيسي', type: 'ASSET', normalSide: 'DEBIT', parentCode: '1110' },
  { code: '1120', name: 'ذمم العملاء', type: 'ASSET', normalSide: 'DEBIT', parentCode: '1100' },
  { code: '1130', name: 'مخزون السعة الرقمية', type: 'ASSET', normalSide: 'DEBIT', parentCode: '1100' },
  { code: '1140', name: 'مخزون الكروت المطبوعة', type: 'ASSET', normalSide: 'DEBIT', parentCode: '1100' },
  { code: '1200', name: 'الأصول الثابتة', type: 'ASSET', normalSide: 'DEBIT', parentCode: '1000' },
  { code: '1210', name: 'أجهزة ومعدات الشبكة', type: 'ASSET', normalSide: 'DEBIT', parentCode: '1200' },
  { code: '1220', name: 'أبراج وهوائيات وطاقة شمسية', type: 'ASSET', normalSide: 'DEBIT', parentCode: '1200' },
  { code: '1230', name: 'أجهزة حاسوب ومكاتب', type: 'ASSET', normalSide: 'DEBIT', parentCode: '1200' },
  { code: '1290', name: 'مجمع إهلاك الأصول الثابتة', type: 'ASSET', normalSide: 'CREDIT', parentCode: '1200' },

  // Liabilities
  { code: '2000', name: 'الخصوم', type: 'LIABILITY', normalSide: 'CREDIT' },
  { code: '2100', name: 'ذمم الموردين', type: 'LIABILITY', normalSide: 'CREDIT', parentCode: '2000' },
  { code: '2200', name: 'التزامات عجز السعة الرقمية', type: 'LIABILITY', normalSide: 'CREDIT', parentCode: '2000' },
  { code: '2300', name: 'مصروفات مستحقة', type: 'LIABILITY', normalSide: 'CREDIT', parentCode: '2000' },

  // Equity
  { code: '3000', name: 'حقوق الملكية', type: 'EQUITY', normalSide: 'CREDIT' },
  { code: '3100', name: 'رأس المال', type: 'EQUITY', normalSide: 'CREDIT', parentCode: '3000' },
  { code: '3200', name: 'الأرباح المحتجزة', type: 'EQUITY', normalSide: 'CREDIT', parentCode: '3000' },
  { code: '3300', name: 'حساب الأرصدة الافتتاحية', type: 'EQUITY', normalSide: 'CREDIT', parentCode: '3000' },

  // Revenue
  { code: '4000', name: 'الإيرادات', type: 'REVENUE', normalSide: 'CREDIT' },
  { code: '4100', name: 'إيرادات مبيعات السعة والبطاقات', type: 'REVENUE', normalSide: 'CREDIT', parentCode: '4000' },
  { code: '4200', name: 'مردودات ومسموحات المبيعات', type: 'REVENUE', normalSide: 'DEBIT', parentCode: '4000' },
  { code: '4300', name: 'خصم مسموح به', type: 'REVENUE', normalSide: 'DEBIT', parentCode: '4000' },
  { code: '4900', name: 'إيرادات تشغيلية أخرى', type: 'REVENUE', normalSide: 'CREDIT', parentCode: '4000' },

  // Costs & Expenses
  { code: '5000', name: 'التكاليف والمصروفات', type: 'EXPENSE', normalSide: 'DEBIT' },
  { code: '5100', name: 'تكلفة السعة الرقمية المباعة', type: 'EXPENSE', normalSide: 'DEBIT', parentCode: '5000' },
  { code: '5110', name: 'تكلفة الكروت المطبوعة المباعة', type: 'EXPENSE', normalSide: 'DEBIT', parentCode: '5000' },
  { code: '5200', name: 'المصروفات التشغيلية', type: 'EXPENSE', normalSide: 'DEBIT', parentCode: '5000' },
  { code: '5210', name: 'مصروف كهرباء وطاقة', type: 'EXPENSE', normalSide: 'DEBIT', parentCode: '5200' },
  { code: '5220', name: 'مصروف إيجار', type: 'EXPENSE', normalSide: 'DEBIT', parentCode: '5200' },
  { code: '5230', name: 'مصروف صيانة الشبكة', type: 'EXPENSE', normalSide: 'DEBIT', parentCode: '5200' },
  { code: '5240', name: 'مصروف أجور ورواتب', type: 'EXPENSE', normalSide: 'DEBIT', parentCode: '5200' },
  { code: '5250', name: 'مصروف اتصالات وإنترنت', type: 'EXPENSE', normalSide: 'DEBIT', parentCode: '5200' },
  { code: '5260', name: 'مصروف تشغيل', type: 'EXPENSE', normalSide: 'DEBIT', parentCode: '5200' },
  { code: '5270', name: 'مصروفات متنوعة', type: 'EXPENSE', normalSide: 'DEBIT', parentCode: '5200' },
  { code: '5300', name: 'مصروف إهلاك الأصول الثابتة', type: 'EXPENSE', normalSide: 'DEBIT', parentCode: '5000' },
  { code: '5400', name: 'تسويات فروقات الجرد', type: 'EXPENSE', normalSide: 'DEBIT', parentCode: '5000' },
];

const DEFAULT_EXPENSE_CATEGORIES: Array<{ name: string; accountCode: string }> = [
  { name: 'كهرباء', accountCode: '5210' },
  { name: 'إيجار', accountCode: '5220' },
  { name: 'صيانة', accountCode: '5230' },
  { name: 'أجور', accountCode: '5240' },
  { name: 'اتصالات', accountCode: '5250' },
  { name: 'تشغيل', accountCode: '5260' },
  { name: 'مصروفات متنوعة', accountCode: '5270' },
];

export function seedSystemDefaults(db: Database.Database): void {
  const tx = db.transaction(() => {
    const existingAcc = db.prepare('SELECT COUNT(*) as c FROM accounts').get() as { c: number };
    if (existingAcc.c === 0) {
      const insertAcc = db.prepare(
        `INSERT INTO accounts (code, name, type, normal_side, parent_id, is_system)
         VALUES (?, ?, ?, ?, ?, 1)`
      );
      const idByCode = new Map<string, number>();
      for (const acc of DEFAULT_ACCOUNTS) {
        const parentId = acc.parentCode ? (idByCode.get(acc.parentCode) ?? null) : null;
        const info = insertAcc.run(acc.code, acc.name, acc.type, acc.normalSide, parentId);
        idByCode.set(acc.code, Number(info.lastInsertRowid));
      }
    }

    // Main Treasury linked to 1111
    const existingTreasury = db.prepare('SELECT COUNT(*) as c FROM treasuries').get() as { c: number };
    if (existingTreasury.c === 0) {
      const acc1111 = db.prepare('SELECT id FROM accounts WHERE code = ?').get('1111') as { id: number };
      db.prepare(
        `INSERT INTO treasuries (name, account_id, is_main, opening_balance, current_balance, notes)
         VALUES ('الصندوق الرئيسي', ?, 1, 0, 0, 'الصندوق النقدي الرئيسي للنظام')`
      ).run(acc1111.id);
    }

    // Main Warehouse
    const existingWarehouse = db.prepare('SELECT COUNT(*) as c FROM warehouses').get() as { c: number };
    if (existingWarehouse.c === 0) {
      db.prepare(
        `INSERT INTO warehouses (name, location, is_main, is_active)
         VALUES ('المستودع الرئيسي', 'المقر الرئيسي', 1, 1)`
      ).run();
    }

    // Expense Categories
    const existingCats = db.prepare('SELECT COUNT(*) as c FROM expense_categories').get() as { c: number };
    if (existingCats.c === 0) {
      const findAcc = db.prepare('SELECT id FROM accounts WHERE code = ?');
      const insCat = db.prepare(
        `INSERT INTO expense_categories (name, account_id, is_system, is_active) VALUES (?, ?, 1, 1)`
      );
      for (const cat of DEFAULT_EXPENSE_CATEGORIES) {
        const acc = findAcc.get(cat.accountCode) as { id: number };
        insCat.run(cat.name, acc.id);
      }
    }

    // Capacity state singleton
    const existingCap = db.prepare('SELECT COUNT(*) as c FROM capacity_state').get() as { c: number };
    if (existingCap.c === 0) {
      db.prepare(
        `INSERT INTO capacity_state (id, available_gb, avg_cost_per_gb, total_value, deficit_gb, deficit_avg_cost)
         VALUES (1, 0, 0, 0, 0, 0)`
      ).run();
    }

    // Default Settings
    const machineId = `TP-${randomHex(4).toUpperCase()}`;
    const defaults: Record<string, string> = {
      business_name: 'شبكة تيرا برو للإنترنت',
      business_phone: '',
      business_address: '',
      currency: 'YER',
      currency_symbol: 'ر.ي',
      allow_capacity_deficit: '0',
      low_capacity_threshold: '100',
      low_cards_threshold: '20',
      overdue_days_threshold: '30',
      invoice_footer: 'شكراً لتعاملكم معنا — Tera Pro',
      activation_machine_id: machineId,
      activation_status: 'TRIAL',
      activation_edition: 'PRO',
      activation_code: '',
    };
    const upsertSetting = db.prepare(
      `INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)`
    );
    for (const [k, v] of Object.entries(defaults)) {
      upsertSetting.run(k, v);
    }
  });

  tx();
}
