/**
 * Tera Pro SQLite Schema & Migrations.
 * Enforces Foreign Keys, Unique Constraints, Check Constraints, and Performance Indexes.
 */

import type Database from 'better-sqlite3';

export const SCHEMA_VERSION = 1;

export const SCHEMA_SQL = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE')),
  normal_side TEXT NOT NULL CHECK (normal_side IN ('DEBIT', 'CREDIT')),
  parent_id INTEGER NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  is_system INTEGER NOT NULL DEFAULT 0,
  opening_balance REAL NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS treasuries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  account_id INTEGER NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE RESTRICT,
  is_main INTEGER NOT NULL DEFAULT 0,
  opening_balance REAL NOT NULL DEFAULT 0,
  current_balance REAL NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS warehouses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  location TEXT NOT NULL DEFAULT '',
  is_main INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  credit_limit REAL NOT NULL DEFAULT 0 CHECK (credit_limit >= 0),
  opening_balance REAL NOT NULL DEFAULT 0,
  is_archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS suppliers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  opening_balance REAL NOT NULL DEFAULT 0,
  is_archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS printed_card_types (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  face_value REAL NOT NULL DEFAULT 0 CHECK (face_value >= 0),
  category TEXT NOT NULL DEFAULT 'عام',
  sale_price REAL NOT NULL DEFAULT 0 CHECK (sale_price >= 0),
  unit_cost REAL NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  min_stock INTEGER NOT NULL DEFAULT 0 CHECK (min_stock >= 0),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS card_types (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  card_value REAL NOT NULL DEFAULT 0 CHECK (card_value >= 0),
  duration_days INTEGER NOT NULL DEFAULT 30 CHECK (duration_days >= 0),
  capacity_gb REAL NOT NULL DEFAULT 0 CHECK (capacity_gb >= 0),
  sale_price REAL NOT NULL CHECK (sale_price >= 0),
  estimated_cost REAL NOT NULL DEFAULT 0 CHECK (estimated_cost >= 0),
  optional_fee REAL NOT NULL DEFAULT 0 CHECK (optional_fee >= 0),
  printed_card_type_id INTEGER NULL REFERENCES printed_card_types(id) ON DELETE SET NULL,
  notes TEXT NOT NULL DEFAULT '',
  is_archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS printed_card_stocks (
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
  printed_card_type_id INTEGER NOT NULL REFERENCES printed_card_types(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  PRIMARY KEY (warehouse_id, printed_card_type_id)
);

CREATE TABLE IF NOT EXISTS journal_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_no TEXT NOT NULL UNIQUE,
  entry_date TEXT NOT NULL,
  entry_type TEXT NOT NULL CHECK (entry_type IN ('AUTO', 'MANUAL', 'OPENING', 'REVERSAL', 'DEPRECIATION')),
  reference_type TEXT NOT NULL DEFAULT '',
  reference_id INTEGER NULL,
  description TEXT NOT NULL,
  total_debit REAL NOT NULL CHECK (total_debit >= 0),
  total_credit REAL NOT NULL CHECK (total_credit >= 0),
  status TEXT NOT NULL DEFAULT 'POSTED' CHECK (status IN ('POSTED', 'REVERSED')),
  reversed_entry_id INTEGER NULL REFERENCES journal_entries(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS journal_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_id INTEGER NOT NULL REFERENCES journal_entries(id) ON DELETE RESTRICT,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  debit REAL NOT NULL DEFAULT 0 CHECK (debit >= 0),
  credit REAL NOT NULL DEFAULT 0 CHECK (credit >= 0),
  memo TEXT NOT NULL DEFAULT '',
  party_type TEXT NULL CHECK (party_type IN ('CUSTOMER', 'SUPPLIER')),
  party_id INTEGER NULL
);

CREATE TABLE IF NOT EXISTS printed_card_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
  printed_card_type_id INTEGER NOT NULL REFERENCES printed_card_types(id) ON DELETE RESTRICT,
  movement_type TEXT NOT NULL CHECK (movement_type IN ('RECEIVE', 'ISSUE', 'TRANSFER_IN', 'TRANSFER_OUT', 'SALE', 'RETURN_IN', 'RETURN_OUT', 'ADJUSTMENT', 'CANCEL_REVERSAL')),
  quantity INTEGER NOT NULL,
  unit_cost REAL NOT NULL DEFAULT 0,
  balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
  reference_type TEXT NOT NULL DEFAULT '',
  reference_id INTEGER NULL,
  notes TEXT NOT NULL DEFAULT '',
  movement_date TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS printed_card_stocktakes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
  printed_card_type_id INTEGER NOT NULL REFERENCES printed_card_types(id) ON DELETE RESTRICT,
  book_qty INTEGER NOT NULL,
  actual_qty INTEGER NOT NULL CHECK (actual_qty >= 0),
  difference INTEGER NOT NULL,
  reason TEXT NOT NULL,
  stocktake_date TEXT NOT NULL,
  movement_id INTEGER NULL REFERENCES printed_card_movements(id) ON DELETE RESTRICT,
  journal_entry_id INTEGER NULL REFERENCES journal_entries(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS capacity_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  available_gb REAL NOT NULL DEFAULT 0 CHECK (available_gb >= 0),
  avg_cost_per_gb REAL NOT NULL DEFAULT 0 CHECK (avg_cost_per_gb >= 0),
  total_value REAL NOT NULL DEFAULT 0 CHECK (total_value >= 0),
  deficit_gb REAL NOT NULL DEFAULT 0 CHECK (deficit_gb >= 0),
  deficit_avg_cost REAL NOT NULL DEFAULT 0 CHECK (deficit_avg_cost >= 0),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS capacity_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  movement_date TEXT NOT NULL,
  movement_type TEXT NOT NULL CHECK (movement_type IN ('PURCHASE', 'SALE', 'DEFICIT_CREATE', 'DEFICIT_COVER', 'SALE_RETURN', 'PURCHASE_RETURN', 'CANCEL_REVERSAL', 'ADJUSTMENT')),
  qty_gb REAL NOT NULL,
  unit_cost REAL NOT NULL DEFAULT 0,
  total_cost REAL NOT NULL DEFAULT 0,
  available_after_gb REAL NOT NULL CHECK (available_after_gb >= 0),
  avg_cost_after REAL NOT NULL DEFAULT 0,
  deficit_after_gb REAL NOT NULL DEFAULT 0 CHECK (deficit_after_gb >= 0),
  reference_type TEXT NOT NULL DEFAULT '',
  reference_id INTEGER NULL,
  supplier_id INTEGER NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
  notes TEXT NOT NULL DEFAULT '',
  is_reversed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sales_invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_no TEXT NOT NULL UNIQUE,
  invoice_date TEXT NOT NULL,
  customer_id INTEGER NULL REFERENCES customers(id) ON DELETE RESTRICT,
  sale_mode TEXT NOT NULL DEFAULT 'MULTI' CHECK (sale_mode IN ('QUICK', 'MULTI', 'DETAILED')),
  subtotal REAL NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  discount REAL NOT NULL DEFAULT 0 CHECK (discount >= 0),
  total REAL NOT NULL DEFAULT 0 CHECK (total >= 0),
  paid_amount REAL NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  remaining_amount REAL NOT NULL DEFAULT 0 CHECK (remaining_amount >= 0),
  payment_type TEXT NOT NULL CHECK (payment_type IN ('CASH', 'CREDIT', 'PARTIAL')),
  payment_method TEXT NOT NULL DEFAULT 'نقدي',
  treasury_id INTEGER NULL REFERENCES treasuries(id) ON DELETE RESTRICT,
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'POSTED' CHECK (status IN ('POSTED', 'CANCELLED')),
  cancel_reason TEXT NOT NULL DEFAULT '',
  cancelled_at TEXT NULL,
  journal_entry_id INTEGER NULL REFERENCES journal_entries(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sales_invoice_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES sales_invoices(id) ON DELETE RESTRICT,
  card_type_id INTEGER NOT NULL REFERENCES card_types(id) ON DELETE RESTRICT,
  card_type_name TEXT NOT NULL,
  quantity REAL NOT NULL CHECK (quantity > 0),
  unit_price REAL NOT NULL CHECK (unit_price >= 0),
  line_discount REAL NOT NULL DEFAULT 0 CHECK (line_discount >= 0),
  line_total REAL NOT NULL CHECK (line_total >= 0),
  capacity_per_unit_gb REAL NOT NULL DEFAULT 0,
  total_capacity_gb REAL NOT NULL DEFAULT 0,
  unit_cost_at_sale REAL NOT NULL DEFAULT 0,
  total_cost_at_sale REAL NOT NULL DEFAULT 0,
  deficit_gb REAL NOT NULL DEFAULT 0,
  printed_card_type_id INTEGER NULL REFERENCES printed_card_types(id) ON DELETE RESTRICT,
  warehouse_id INTEGER NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
  printed_card_unit_cost REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS purchase_invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_no TEXT NOT NULL UNIQUE,
  invoice_date TEXT NOT NULL,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
  purchase_type TEXT NOT NULL CHECK (purchase_type IN ('CAPACITY', 'PRINTED_CARDS', 'OTHER')),
  subtotal REAL NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  discount REAL NOT NULL DEFAULT 0 CHECK (discount >= 0),
  total REAL NOT NULL DEFAULT 0 CHECK (total >= 0),
  paid_amount REAL NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  remaining_amount REAL NOT NULL DEFAULT 0 CHECK (remaining_amount >= 0),
  payment_type TEXT NOT NULL CHECK (payment_type IN ('CASH', 'CREDIT', 'PARTIAL')),
  payment_method TEXT NOT NULL DEFAULT 'نقدي',
  treasury_id INTEGER NULL REFERENCES treasuries(id) ON DELETE RESTRICT,
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'POSTED' CHECK (status IN ('POSTED', 'CANCELLED')),
  cancel_reason TEXT NOT NULL DEFAULT '',
  cancelled_at TEXT NULL,
  journal_entry_id INTEGER NULL REFERENCES journal_entries(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS purchase_invoice_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES purchase_invoices(id) ON DELETE RESTRICT,
  item_type TEXT NOT NULL CHECK (item_type IN ('CAPACITY', 'PRINTED_CARDS', 'OTHER')),
  description TEXT NOT NULL,
  quantity REAL NOT NULL CHECK (quantity > 0),
  unit_cost REAL NOT NULL CHECK (unit_cost >= 0),
  line_total REAL NOT NULL CHECK (line_total >= 0),
  printed_card_type_id INTEGER NULL REFERENCES printed_card_types(id) ON DELETE RESTRICT,
  warehouse_id INTEGER NULL REFERENCES warehouses(id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  voucher_no TEXT NOT NULL UNIQUE,
  voucher_type TEXT NOT NULL CHECK (voucher_type IN ('RECEIPT', 'PAYMENT')),
  payment_date TEXT NOT NULL,
  party_type TEXT NOT NULL CHECK (party_type IN ('CUSTOMER', 'SUPPLIER')),
  customer_id INTEGER NULL REFERENCES customers(id) ON DELETE RESTRICT,
  supplier_id INTEGER NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
  treasury_id INTEGER NOT NULL REFERENCES treasuries(id) ON DELETE RESTRICT,
  amount REAL NOT NULL CHECK (amount > 0),
  payment_method TEXT NOT NULL DEFAULT 'نقدي',
  reference_no TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'POSTED' CHECK (status IN ('POSTED', 'CANCELLED')),
  cancel_reason TEXT NOT NULL DEFAULT '',
  journal_entry_id INTEGER NULL REFERENCES journal_entries(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS payment_allocations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  payment_id INTEGER NOT NULL REFERENCES payments(id) ON DELETE RESTRICT,
  sales_invoice_id INTEGER NULL REFERENCES sales_invoices(id) ON DELETE RESTRICT,
  purchase_invoice_id INTEGER NULL REFERENCES purchase_invoices(id) ON DELETE RESTRICT,
  allocated_amount REAL NOT NULL CHECK (allocated_amount > 0)
);

CREATE TABLE IF NOT EXISTS treasury_transfers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  transfer_no TEXT NOT NULL UNIQUE,
  from_treasury_id INTEGER NOT NULL REFERENCES treasuries(id) ON DELETE RESTRICT,
  to_treasury_id INTEGER NOT NULL REFERENCES treasuries(id) ON DELETE RESTRICT,
  amount REAL NOT NULL CHECK (amount > 0),
  transfer_date TEXT NOT NULL,
  reference_no TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'POSTED' CHECK (status IN ('POSTED', 'CANCELLED')),
  journal_entry_id INTEGER NULL REFERENCES journal_entries(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (from_treasury_id <> to_treasury_id)
);

CREATE TABLE IF NOT EXISTS expense_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  is_system INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  expense_no TEXT NOT NULL UNIQUE,
  expense_date TEXT NOT NULL,
  category_id INTEGER NOT NULL REFERENCES expense_categories(id) ON DELETE RESTRICT,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  treasury_id INTEGER NOT NULL REFERENCES treasuries(id) ON DELETE RESTRICT,
  amount REAL NOT NULL CHECK (amount > 0),
  reference_no TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  attachment_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'POSTED' CHECK (status IN ('POSTED', 'CANCELLED')),
  cancel_reason TEXT NOT NULL DEFAULT '',
  journal_entry_id INTEGER NULL REFERENCES journal_entries(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS returns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  return_no TEXT NOT NULL UNIQUE,
  return_type TEXT NOT NULL CHECK (return_type IN ('SALES_RETURN', 'PURCHASE_RETURN')),
  return_date TEXT NOT NULL,
  original_invoice_id INTEGER NOT NULL,
  customer_id INTEGER NULL REFERENCES customers(id) ON DELETE RESTRICT,
  supplier_id INTEGER NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
  settlement_type TEXT NOT NULL CHECK (settlement_type IN ('CASH', 'CREDIT')),
  treasury_id INTEGER NULL REFERENCES treasuries(id) ON DELETE RESTRICT,
  total_amount REAL NOT NULL CHECK (total_amount >= 0),
  total_cost REAL NOT NULL DEFAULT 0 CHECK (total_cost >= 0),
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'POSTED' CHECK (status IN ('POSTED', 'CANCELLED')),
  journal_entry_id INTEGER NULL REFERENCES journal_entries(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS return_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  return_id INTEGER NOT NULL REFERENCES returns(id) ON DELETE RESTRICT,
  original_item_id INTEGER NOT NULL,
  card_type_id INTEGER NULL REFERENCES card_types(id) ON DELETE RESTRICT,
  printed_card_type_id INTEGER NULL REFERENCES printed_card_types(id) ON DELETE RESTRICT,
  warehouse_id INTEGER NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
  description TEXT NOT NULL,
  quantity REAL NOT NULL CHECK (quantity > 0),
  unit_price REAL NOT NULL CHECK (unit_price >= 0),
  line_total REAL NOT NULL CHECK (line_total >= 0),
  capacity_gb REAL NOT NULL DEFAULT 0,
  unit_cost REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS fixed_assets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  asset_code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  purchase_date TEXT NOT NULL,
  operation_date TEXT NOT NULL,
  cost REAL NOT NULL CHECK (cost > 0),
  salvage_value REAL NOT NULL DEFAULT 0 CHECK (salvage_value >= 0),
  useful_life_months INTEGER NOT NULL CHECK (useful_life_months > 0),
  depreciation_method TEXT NOT NULL DEFAULT 'STRAIGHT_LINE' CHECK (depreciation_method IN ('STRAIGHT_LINE', 'DECLINING_BALANCE')),
  location TEXT NOT NULL DEFAULT '',
  supplier_id INTEGER NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
  asset_account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  accum_dep_account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  dep_expense_account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  accumulated_depreciation REAL NOT NULL DEFAULT 0 CHECK (accumulated_depreciation >= 0),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'DISPOSED')),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS asset_depreciations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  asset_id INTEGER NOT NULL REFERENCES fixed_assets(id) ON DELETE RESTRICT,
  period_key TEXT NOT NULL,
  depreciation_date TEXT NOT NULL,
  amount REAL NOT NULL CHECK (amount > 0),
  accumulated_after REAL NOT NULL,
  book_value_after REAL NOT NULL,
  journal_entry_id INTEGER NOT NULL REFERENCES journal_entries(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(asset_id, period_key)
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  action_type TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id INTEGER NULL,
  reference_no TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  payload_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Indexes for high-performance queries across thousands of records
CREATE INDEX IF NOT EXISTS idx_sales_date ON sales_invoices(invoice_date);
CREATE INDEX IF NOT EXISTS idx_sales_customer ON sales_invoices(customer_id);
CREATE INDEX IF NOT EXISTS idx_sales_status ON sales_invoices(status);
CREATE INDEX IF NOT EXISTS idx_purchases_date ON purchase_invoices(invoice_date);
CREATE INDEX IF NOT EXISTS idx_purchases_supplier ON purchase_invoices(supplier_id);
CREATE INDEX IF NOT EXISTS idx_payments_date ON payments(payment_date);
CREATE INDEX IF NOT EXISTS idx_payments_customer ON payments(customer_id);
CREATE INDEX IF NOT EXISTS idx_payments_supplier ON payments(supplier_id);
CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date);
CREATE INDEX IF NOT EXISTS idx_journal_entries_date ON journal_entries(entry_date);
CREATE INDEX IF NOT EXISTS idx_journal_lines_account ON journal_lines(account_id);
CREATE INDEX IF NOT EXISTS idx_journal_lines_entry ON journal_lines(entry_id);
CREATE INDEX IF NOT EXISTS idx_capacity_movements_date ON capacity_movements(movement_date);
CREATE INDEX IF NOT EXISTS idx_printed_movements_date ON printed_card_movements(movement_date);
CREATE INDEX IF NOT EXISTS idx_returns_date ON returns(return_date);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at);
`;

export function initializeSchema(db: Database.Database): void {
  db.pragma('foreign_keys = ON');
  db.pragma('journal_mode = WAL');
  db.exec(SCHEMA_SQL);
}
