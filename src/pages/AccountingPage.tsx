import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, Plus, Printer, Trash2 } from 'lucide-react';
import { apiRequest, exportToCsv, formatMoney, monthStartIso, todayIso } from '../lib/api.ts';
import { Field, Modal, PageHeader, SegmentedTabs, btnPrimary, btnSecondary, inputClass } from '../components/UI.tsx';
import type { AppPageProps } from './DashboardPage.tsx';

interface AccountRow {
  id: number;
  code: string;
  name: string;
  type: 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE';
  normal_side: 'DEBIT' | 'CREDIT';
  opening_balance: number;
  balance: number;
  is_system: number;
}

interface JournalRow {
  id: number;
  entry_no: string;
  entry_date: string;
  entry_type: string;
  description: string;
  total_debit: number;
  total_credit: number;
  status: string;
  lines: Array<{ account_code: string; account_name: string; debit: number; credit: number; memo: string }>;
}

interface TrialBalanceData {
  rows: Array<{
    code: string;
    name: string;
    openingDebit: number;
    openingCredit: number;
    periodDebit: number;
    periodCredit: number;
    closingDebit: number;
    closingCredit: number;
  }>;
  totals: {
    openingDebit: number;
    openingCredit: number;
    periodDebit: number;
    periodCredit: number;
    closingDebit: number;
    closingCredit: number;
  };
  isBalanced: boolean;
  difference: number;
}

interface IncomeStatementData {
  fromDate: string;
  toDate: string;
  grossSalesRevenue: number;
  otherRevenue: number;
  salesReturns: number;
  salesDiscounts: number;
  netRevenue: number;
  capacityCogs: number;
  printedCardsCogs: number;
  totalCogs: number;
  grossProfit: number;
  operatingExpenses: number;
  depreciationExpense: number;
  inventoryAdjustmentExpense: number;
  totalOperatingAndOtherExpenses: number;
  netProfit: number;
  formulas: Record<string, string>;
}

const ACC_TYPE_AR: Record<string, string> = {
  ASSET: 'أصول',
  LIABILITY: 'خصوم',
  EQUITY: 'حقوق ملكية',
  REVENUE: 'إيرادات',
  EXPENSE: 'مصروفات وتكاليف',
};

export const AccountingPage: React.FC<AppPageProps> = ({ settings, onNotify, onPrint }) => {
  const sym = settings.currency_symbol || 'ر.ي';
  const [tab, setTab] = useState('income');
  const [fromDate, setFromDate] = useState(monthStartIso());
  const [toDate, setToDate] = useState(todayIso());

  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [journals, setJournals] = useState<JournalRow[]>([]);
  const [selectedAccId, setSelectedAccId] = useState('');
  const [ledger, setLedger] = useState<{
    account: AccountRow;
    openingBalance: number;
    periodDebit: number;
    periodCredit: number;
    closingBalance: number;
    lines: Array<{ entry_date: string; entry_no: string; description: string; debit: number; credit: number; runningBalance: number }>;
  } | null>(null);
  const [trialBalance, setTrialBalance] = useState<TrialBalanceData | null>(null);
  const [incomeStmt, setIncomeStmt] = useState<IncomeStatementData | null>(null);

  // Modals
  const [openAccModal, setOpenAccModal] = useState(false);
  const [accForm, setAccForm] = useState({ code: '', name: '', type: 'EXPENSE' as AccountRow['type'], openingBalance: 0 });
  const [openJeModal, setOpenJeModal] = useState(false);
  const [jeDesc, setJeDesc] = useState('');
  const [jeDate, setJeDate] = useState(todayIso());
  const [jeLines, setJeLines] = useState<Array<{ accountId: string; debit: number; credit: number; memo: string }>>([
    { accountId: '', debit: 0, credit: 0, memo: '' },
    { accountId: '', debit: 0, credit: 0, memo: '' },
  ]);

  const loadBase = useCallback(async () => {
    try {
      const [accs, jrn, tb, inc] = await Promise.all([
        apiRequest<AccountRow[]>('/api/accounts'),
        apiRequest<JournalRow[]>(`/api/journals?fromDate=${fromDate}&toDate=${toDate}`),
        apiRequest<TrialBalanceData>(`/api/trial-balance?fromDate=${fromDate}&toDate=${toDate}`),
        apiRequest<IncomeStatementData>(`/api/income-statement?fromDate=${fromDate}&toDate=${toDate}`),
      ]);
      setAccounts(accs);
      setJournals(jrn);
      setTrialBalance(tb);
      setIncomeStmt(inc);
      if (accs.length && !selectedAccId) {
        const cash = accs.find((a) => a.code === '1111') || accs[0];
        setSelectedAccId(String(cash.id));
      }
    } catch (e: unknown) {
      onNotify('error', (e as Error).message);
    }
  }, [fromDate, toDate, onNotify, selectedAccId]);

  const loadLedger = useCallback(async () => {
    if (!selectedAccId) return;
    try {
      const res = await apiRequest<typeof ledger>(`/api/ledger/${selectedAccId}?fromDate=${fromDate}&toDate=${toDate}`);
      setLedger(res);
    } catch (e: unknown) {
      onNotify('error', (e as Error).message);
    }
  }, [selectedAccId, fromDate, toDate, onNotify]);

  useEffect(() => {
    loadBase();
  }, [loadBase]);

  useEffect(() => {
    if (tab === 'ledger') loadLedger();
  }, [tab, loadLedger]);

  const jeDebitSum = jeLines.reduce((s, l) => s + Number(l.debit || 0), 0);
  const jeCreditSum = jeLines.reduce((s, l) => s + Number(l.credit || 0), 0);
  const jeBalanced = Math.abs(jeDebitSum - jeCreditSum) < 0.01 && jeDebitSum > 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="المحاسبة والتقارير المالية"
        subtitle="دليل الحسابات، دفتر اليومية المتوازن، دفتر الأستاذ، ميزان المراجعة، وقائمة الدخل"
        actions={
          <>
            <button type="button" onClick={() => setOpenJeModal(true)} className={btnPrimary}>
              <Plus className="w-4 h-4" />
              قيد يومية يدوي
            </button>
            <button type="button" onClick={() => setOpenAccModal(true)} className={btnSecondary}>
              حساب جديد
            </button>
          </>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedTabs
          active={tab}
          onChange={setTab}
          tabs={[
            { id: 'income', label: 'قائمة الدخل' },
            { id: 'trial', label: 'ميزان المراجعة' },
            { id: 'ledger', label: 'دفتر الأستاذ' },
            { id: 'journal', label: 'دفتر اليومية' },
            { id: 'coa', label: 'دليل الحسابات' },
          ]}
        />
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className={`${inputClass} !w-auto`} />
          <span className="text-slate-500">إلى</span>
          <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className={`${inputClass} !w-auto`} />
        </div>
      </div>

      {/* INCOME STATEMENT */}
      {tab === 'income' && incomeStmt && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">قائمة الدخل ({fromDate} — {toDate})</h2>
              <p className="text-xs text-slate-500 mt-0.5">مبنية بالكامل على القيود المحاسبية المرحلة (تفصل بدقة بين الإيرادات والمقبوضات النقدية)</p>
            </div>
            <button
              type="button"
              onClick={() =>
                onPrint({
                  title: `قائمة الدخل (${fromDate} إلى ${toDate})`,
                  docNo: 'IS-RPT',
                  date: todayIso(),
                  columns: [
                    { key: 'label', label: 'البند' },
                    { key: 'formula', label: 'طريقة الاحتساب' },
                    { key: 'amount', label: 'المبلغ', align: 'left', isMoney: true },
                  ],
                  rows: [
                    { label: 'إجمالي إيرادات المبيعات', formula: 'حساب 4100', amount: incomeStmt.grossSalesRevenue },
                    { label: '(-) مردودات المبيعات', formula: 'حساب 4200', amount: -incomeStmt.salesReturns },
                    { label: '(-) الخصم المسموح به', formula: 'حساب 4300', amount: -incomeStmt.salesDiscounts },
                    { label: 'صافي الإيرادات', formula: incomeStmt.formulas.netRevenue, amount: incomeStmt.netRevenue },
                    { label: '(-) تكلفة السعة الرقمية المباعة', formula: 'حساب 5100', amount: -incomeStmt.capacityCogs },
                    { label: '(-) تكلفة الكروت المطبوعة المباعة', formula: 'حساب 5110', amount: -incomeStmt.printedCardsCogs },
                    { label: 'إجمالي الربح', formula: incomeStmt.formulas.grossProfit, amount: incomeStmt.grossProfit },
                    { label: '(-) المصروفات التشغيلية', formula: 'حسابات 52xx', amount: -incomeStmt.operatingExpenses },
                    { label: '(-) مصروف الإهلاك', formula: 'حساب 5300', amount: -incomeStmt.depreciationExpense },
                    { label: 'صافي الربح / الخسارة', formula: incomeStmt.formulas.netProfit, amount: incomeStmt.netProfit },
                  ],
                  summaryRows: [{ label: 'صافي الربح للفترة', value: incomeStmt.netProfit, highlight: true }],
                  tafqeetValue: Math.abs(incomeStmt.netProfit),
                  allow80mm: false,
                })
              }
              className={btnSecondary}
            >
              <Printer className="w-4 h-4" />
              طباعة PDF
            </button>
          </div>

          <div className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
            <div className="py-2.5 flex justify-between"><span>إيرادات مبيعات السعة والبطاقات</span><span className="font-mono-num">{formatMoney(incomeStmt.grossSalesRevenue, sym)}</span></div>
            <div className="py-2.5 flex justify-between text-slate-600 dark:text-slate-400"><span>(-) مردودات ومسموحات المبيعات</span><span className="font-mono-num">({formatMoney(incomeStmt.salesReturns, sym)})</span></div>
            <div className="py-2.5 flex justify-between text-slate-600 dark:text-slate-400"><span>(-) خصم مسموح به</span><span className="font-mono-num">({formatMoney(incomeStmt.salesDiscounts, sym)})</span></div>
            <div className="py-3 flex justify-between font-bold bg-slate-50 dark:bg-slate-950/50 px-3 rounded">
              <span>صافي الإيرادات</span>
              <span className="font-mono-num">{formatMoney(incomeStmt.netRevenue, sym)}</span>
            </div>
            <div className="py-2.5 flex justify-between text-slate-600 dark:text-slate-400"><span>(-) تكلفة السعة الرقمية المباعة</span><span className="font-mono-num">({formatMoney(incomeStmt.capacityCogs, sym)})</span></div>
            <div className="py-2.5 flex justify-between text-slate-600 dark:text-slate-400"><span>(-) تكلفة الكروت المطبوعة المباعة</span><span className="font-mono-num">({formatMoney(incomeStmt.printedCardsCogs, sym)})</span></div>
            <div className="py-3 flex justify-between font-bold bg-slate-50 dark:bg-slate-950/50 px-3 rounded">
              <span>إجمالي الربح (Gross Profit)</span>
              <span className="font-mono-num">{formatMoney(incomeStmt.grossProfit, sym)}</span>
            </div>
            <div className="py-2.5 flex justify-between text-slate-600 dark:text-slate-400"><span>(-) المصروفات التشغيلية</span><span className="font-mono-num">({formatMoney(incomeStmt.operatingExpenses, sym)})</span></div>
            <div className="py-2.5 flex justify-between text-slate-600 dark:text-slate-400"><span>(-) مصروف الإهلاك</span><span className="font-mono-num">({formatMoney(incomeStmt.depreciationExpense, sym)})</span></div>
            {incomeStmt.inventoryAdjustmentExpense !== 0 && (
              <div className="py-2.5 flex justify-between text-slate-600 dark:text-slate-400"><span>(-) تسويات فروقات الجرد</span><span className="font-mono-num">({formatMoney(incomeStmt.inventoryAdjustmentExpense, sym)})</span></div>
            )}
            <div className="py-4 flex justify-between text-base font-extrabold">
              <span>صافي الربح المحاسبي</span>
              <span className={`font-mono-num ${incomeStmt.netProfit >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
                {formatMoney(incomeStmt.netProfit, sym)}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* TRIAL BALANCE */}
      {tab === 'trial' && trialBalance && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className={`inline-flex items-center gap-2 text-sm font-semibold ${trialBalance.isBalanced ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
              {trialBalance.isBalanced ? <CheckCircle2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
              {trialBalance.isBalanced
                ? 'ميزان المراجعة متوازن تماماً (مجموع المدين يساوي مجموع الدائن)'
                : `تنبيه هام: ميزان المراجعة غير متوازن! الفرق: ${formatMoney(trialBalance.difference, sym)}`}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() =>
                  exportToCsv(
                    'trial-balance',
                    [
                      { key: 'code', label: 'الرمز' },
                      { key: 'name', label: 'الحساب' },
                      { key: 'openingDebit', label: 'افتتاحي مدين' },
                      { key: 'openingCredit', label: 'افتتاحي دائن' },
                      { key: 'periodDebit', label: 'حركة مدين' },
                      { key: 'periodCredit', label: 'حركة دائن' },
                      { key: 'closingDebit', label: 'رصيد مدين' },
                      { key: 'closingCredit', label: 'رصيد دائن' },
                    ],
                    trialBalance.rows as unknown as Array<Record<string, unknown>>
                  )
                }
                className={btnSecondary}
              >
                <Download className="w-4 h-4" />
                CSV
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-slate-600 dark:text-slate-400">
                  <th className="py-3 px-3 text-right">الرمز</th>
                  <th className="py-3 px-3 text-right">اسم الحساب</th>
                  <th className="py-3 px-3 text-left">افتتاحي مدين</th>
                  <th className="py-3 px-3 text-left">افتتاحي دائن</th>
                  <th className="py-3 px-3 text-left">حركة مدين</th>
                  <th className="py-3 px-3 text-left">حركة دائن</th>
                  <th className="py-3 px-3 text-left">رصيد مدين</th>
                  <th className="py-3 px-3 text-left">رصيد دائن</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {trialBalance.rows.map((r) => (
                  <tr key={r.code}>
                    <td className="py-2.5 px-3 font-mono-num">{r.code}</td>
                    <td className="py-2.5 px-3 font-medium">{r.name}</td>
                    <td className="py-2.5 px-3 text-left font-mono-num">{formatMoney(r.openingDebit)}</td>
                    <td className="py-2.5 px-3 text-left font-mono-num">{formatMoney(r.openingCredit)}</td>
                    <td className="py-2.5 px-3 text-left font-mono-num">{formatMoney(r.periodDebit)}</td>
                    <td className="py-2.5 px-3 text-left font-mono-num">{formatMoney(r.periodCredit)}</td>
                    <td className="py-2.5 px-3 text-left font-mono-num font-semibold">{formatMoney(r.closingDebit)}</td>
                    <td className="py-2.5 px-3 text-left font-mono-num font-semibold">{formatMoney(r.closingCredit)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-slate-100 dark:bg-slate-800 font-bold border-t-2 border-slate-300 dark:border-slate-700">
                  <td colSpan={2} className="py-3 px-3">الإجمالي</td>
                  <td className="py-3 px-3 text-left font-mono-num">{formatMoney(trialBalance.totals.openingDebit)}</td>
                  <td className="py-3 px-3 text-left font-mono-num">{formatMoney(trialBalance.totals.openingCredit)}</td>
                  <td className="py-3 px-3 text-left font-mono-num">{formatMoney(trialBalance.totals.periodDebit)}</td>
                  <td className="py-3 px-3 text-left font-mono-num">{formatMoney(trialBalance.totals.periodCredit)}</td>
                  <td className="py-3 px-3 text-left font-mono-num">{formatMoney(trialBalance.totals.closingDebit)}</td>
                  <td className="py-3 px-3 text-left font-mono-num">{formatMoney(trialBalance.totals.closingCredit)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* GENERAL LEDGER */}
      {tab === 'ledger' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="min-w-[260px]">
              <Field label="اختر الحساب">
                <select value={selectedAccId} onChange={(e) => setSelectedAccId(e.target.value)} className={inputClass}>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code} — {a.name}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            {ledger && (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() =>
                    onPrint({
                      title: `دفتر الأستاذ: ${ledger.account.code} - ${ledger.account.name}`,
                      docNo: `GL-${ledger.account.code}`,
                      date: todayIso(),
                      columns: [
                        { key: 'entry_date', label: 'التاريخ' },
                        { key: 'entry_no', label: 'رقم القيد' },
                        { key: 'description', label: 'البيان' },
                        { key: 'debit', label: 'مدين', align: 'left', isMoney: true },
                        { key: 'credit', label: 'دائن', align: 'left', isMoney: true },
                        { key: 'runningBalance', label: 'الرصيد', align: 'left', isMoney: true },
                      ],
                      rows: ledger.lines as unknown as Array<Record<string, unknown>>,
                      summaryRows: [
                        { label: 'الرصيد الافتتاحي', value: ledger.openingBalance },
                        { label: 'الرصيد الختامي', value: ledger.closingBalance, highlight: true },
                      ],
                      allow80mm: false,
                    })
                  }
                  className={btnSecondary}
                >
                  <Printer className="w-4 h-4" />
                  PDF
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportToCsv(
                      `ledger-${ledger.account.code}`,
                      [
                        { key: 'entry_date', label: 'التاريخ' },
                        { key: 'entry_no', label: 'رقم القيد' },
                        { key: 'description', label: 'البيان' },
                        { key: 'debit', label: 'مدين' },
                        { key: 'credit', label: 'دائن' },
                        { key: 'runningBalance', label: 'الرصيد المتحرك' },
                      ],
                      ledger.lines as unknown as Array<Record<string, unknown>>
                    )
                  }
                  className={btnSecondary}
                >
                  <Download className="w-4 h-4" />
                  CSV
                </button>
              </div>
            )}
          </div>

          {ledger && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                    <th className="py-3 px-4 text-right">التاريخ</th>
                    <th className="py-3 px-4 text-right">رقم القيد</th>
                    <th className="py-3 px-4 text-right">البيان</th>
                    <th className="py-3 px-4 text-left">مدين</th>
                    <th className="py-3 px-4 text-left">دائن</th>
                    <th className="py-3 px-4 text-left">الرصيد المتحرك</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  <tr className="bg-slate-50/50 dark:bg-slate-900/50 font-semibold">
                    <td className="py-2.5 px-4 font-mono-num">{fromDate}</td>
                    <td className="py-2.5 px-4">—</td>
                    <td className="py-2.5 px-4">الرصيد الافتتاحي للفترة</td>
                    <td className="py-2.5 px-4 text-left">—</td>
                    <td className="py-2.5 px-4 text-left">—</td>
                    <td className="py-2.5 px-4 text-left font-mono-num">{formatMoney(ledger.openingBalance, sym)}</td>
                  </tr>
                  {ledger.lines.map((l, idx) => (
                    <tr key={idx}>
                      <td className="py-2.5 px-4 font-mono-num">{l.entry_date}</td>
                      <td className="py-2.5 px-4 font-mono-num">{l.entry_no}</td>
                      <td className="py-2.5 px-4">{l.description}</td>
                      <td className="py-2.5 px-4 text-left font-mono-num">{l.debit > 0 ? formatMoney(l.debit) : '—'}</td>
                      <td className="py-2.5 px-4 text-left font-mono-num">{l.credit > 0 ? formatMoney(l.credit) : '—'}</td>
                      <td className="py-2.5 px-4 text-left font-mono-num font-semibold">{formatMoney(l.runningBalance, sym)}</td>
                    </tr>
                  ))}
                  <tr className="bg-slate-100 dark:bg-slate-800 font-bold">
                    <td colSpan={3} className="py-2.5 px-4">الرصيد الختامي</td>
                    <td className="py-2.5 px-4 text-left font-mono-num">{formatMoney(ledger.periodDebit)}</td>
                    <td className="py-2.5 px-4 text-left font-mono-num">{formatMoney(ledger.periodCredit)}</td>
                    <td className="py-2.5 px-4 text-left font-mono-num">{formatMoney(ledger.closingBalance, sym)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* JOURNAL ENTRIES */}
      {tab === 'journal' && (
        <div className="space-y-4">
          {journals.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center text-sm text-slate-500">
              لا توجد قيود يومية خلال الفترة المحددة.
            </div>
          ) : (
            journals.map((je) => (
              <div key={je.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <strong className="font-mono-num text-slate-900 dark:text-slate-100">{je.entry_no}</strong> ·{' '}
                    <span className="font-mono-num text-slate-500">{je.entry_date}</span> ·{' '}
                    <span className="font-medium">{je.description}</span>
                  </div>
                  <div className="text-slate-500">
                    {je.entry_type} · {je.status === 'POSTED' ? 'مرحل' : 'معكوس'}
                  </div>
                </div>
                <table className="w-full text-xs">
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {je.lines.map((l, idx) => (
                      <tr key={idx}>
                        <td className="py-2 px-4 font-mono-num w-20 text-slate-500">{l.account_code}</td>
                        <td className="py-2 px-4 font-medium">{l.account_name}</td>
                        <td className="py-2 px-4 text-slate-500">{l.memo}</td>
                        <td className="py-2 px-4 text-left font-mono-num w-28">{l.debit > 0 ? formatMoney(l.debit) : '—'}</td>
                        <td className="py-2 px-4 text-left font-mono-num w-28">{l.credit > 0 ? formatMoney(l.credit) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))
          )}
        </div>
      )}

      {/* CHART OF ACCOUNTS */}
      {tab === 'coa' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-xs text-slate-600 dark:text-slate-400">
                <th className="py-3 px-4 text-right font-semibold">الرمز</th>
                <th className="py-3 px-4 text-right font-semibold">اسم الحساب</th>
                <th className="py-3 px-4 text-right font-semibold">التصنيف</th>
                <th className="py-3 px-4 text-right font-semibold">الطبيعة</th>
                <th className="py-3 px-4 text-left font-semibold">الرصيد الحالي</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {accounts.map((a) => (
                <tr key={a.id}>
                  <td className="py-2.5 px-4 font-mono-num font-semibold">{a.code}</td>
                  <td className="py-2.5 px-4 font-medium">{a.name}</td>
                  <td className="py-2.5 px-4 text-xs text-slate-500">{ACC_TYPE_AR[a.type]}</td>
                  <td className="py-2.5 px-4 text-xs">{a.normal_side === 'DEBIT' ? 'مدين' : 'دائن'}</td>
                  <td className="py-2.5 px-4 text-left font-mono-num font-semibold">{formatMoney(a.balance, sym)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Add Account Modal */}
      <Modal open={openAccModal} onClose={() => setOpenAccModal(false)} title="إضافة حساب في دليل الحسابات" size="md">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await apiRequest('/api/accounts', { method: 'POST', body: { ...accForm, openingBalance: Number(accForm.openingBalance) } });
              onNotify('success', 'تمت إضافة الحساب بنجاح.');
              setOpenAccModal(false);
              setAccForm({ code: '', name: '', type: 'EXPENSE', openingBalance: 0 });
              await loadBase();
            } catch (err: unknown) {
              onNotify('error', (err as Error).message);
            }
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-2 gap-3">
            <Field label="التصنيف" required>
              <select value={accForm.type} onChange={(e) => setAccForm({ ...accForm, type: e.target.value as AccountRow['type'] })} className={inputClass}>
                <option value="ASSET">أصول (يبدأ بـ 1)</option>
                <option value="LIABILITY">خصوم (يبدأ بـ 2)</option>
                <option value="EQUITY">حقوق ملكية (يبدأ بـ 3)</option>
                <option value="REVENUE">إيرادات (يبدأ بـ 4)</option>
                <option value="EXPENSE">مصروفات (يبدأ بـ 5)</option>
              </select>
            </Field>
            <Field label="رمز الحساب" required>
              <input type="text" required value={accForm.code} onChange={(e) => setAccForm({ ...accForm, code: e.target.value })} placeholder="مثال: 5280" className={inputClass} />
            </Field>
          </div>
          <Field label="اسم الحساب" required>
            <input type="text" required value={accForm.name} onChange={(e) => setAccForm({ ...accForm, name: e.target.value })} className={inputClass} />
          </Field>
          <Field label="الرصيد الافتتاحي">
            <input type="number" step="any" value={accForm.openingBalance} onChange={(e) => setAccForm({ ...accForm, openingBalance: Number(e.target.value) })} className={inputClass} />
          </Field>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setOpenAccModal(false)} className={btnSecondary}>إلغاء</button>
            <button type="submit" className={btnPrimary}>حفظ الحساب</button>
          </div>
        </form>
      </Modal>

      {/* Manual Journal Entry Modal */}
      <Modal open={openJeModal} onClose={() => setOpenJeModal(false)} title="إنشاء قيد يومية يدوي متوازن" size="xl">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await apiRequest('/api/journals', {
                method: 'POST',
                body: {
                  entryDate: jeDate,
                  description: jeDesc,
                  lines: jeLines
                    .filter((l) => l.accountId && (Number(l.debit) > 0 || Number(l.credit) > 0))
                    .map((l) => ({
                      accountId: Number(l.accountId),
                      debit: Number(l.debit || 0),
                      credit: Number(l.credit || 0),
                      memo: l.memo,
                    })),
                },
              });
              onNotify('success', 'تم ترحيل القيد اليدوي المتوازن بنجاح.');
              setOpenJeModal(false);
              setJeDesc('');
              setJeLines([
                { accountId: '', debit: 0, credit: 0, memo: '' },
                { accountId: '', debit: 0, credit: 0, memo: '' },
              ]);
              await loadBase();
            } catch (err: unknown) {
              onNotify('error', (err as Error).message);
            }
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Field label="التاريخ" required>
              <input type="date" required value={jeDate} onChange={(e) => setJeDate(e.target.value)} className={inputClass} />
            </Field>
            <div className="sm:col-span-2">
              <Field label="البيان / الوصف" required>
                <input type="text" required value={jeDesc} onChange={(e) => setJeDesc(e.target.value)} placeholder="مثال: إيداع رأس مال نقدي في الصندوق الرئيسي" className={inputClass} />
              </Field>
            </div>
          </div>

          <div className="space-y-2">
            {jeLines.map((l, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <select
                  value={l.accountId}
                  onChange={(e) => setJeLines((p) => p.map((x, i) => (i === idx ? { ...x, accountId: e.target.value } : x)))}
                  className={`${inputClass} col-span-5`}
                >
                  <option value="">اختر الحساب...</option>
                  {accounts.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}
                </select>
                <input
                  type="number"
                  min="0"
                  step="any"
                  placeholder="مدين"
                  value={l.debit || ''}
                  onChange={(e) => setJeLines((p) => p.map((x, i) => (i === idx ? { ...x, debit: Number(e.target.value), credit: Number(e.target.value) > 0 ? 0 : x.credit } : x)))}
                  className={`${inputClass} col-span-2`}
                />
                <input
                  type="number"
                  min="0"
                  step="any"
                  placeholder="دائن"
                  value={l.credit || ''}
                  onChange={(e) => setJeLines((p) => p.map((x, i) => (i === idx ? { ...x, credit: Number(e.target.value), debit: Number(e.target.value) > 0 ? 0 : x.debit } : x)))}
                  className={`${inputClass} col-span-2`}
                />
                <input
                  type="text"
                  placeholder="ملاحظة"
                  value={l.memo}
                  onChange={(e) => setJeLines((p) => p.map((x, i) => (i === idx ? { ...x, memo: e.target.value } : x)))}
                  className={`${inputClass} col-span-2`}
                />
                <button
                  type="button"
                  onClick={() => jeLines.length > 2 && setJeLines((p) => p.filter((_, i) => i !== idx))}
                  className="col-span-1 p-1.5 text-rose-600 flex justify-center"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
            <button
              type="button"
              onClick={() => setJeLines((p) => [...p, { accountId: '', debit: 0, credit: 0, memo: '' }])}
              className="text-xs text-teal-700 dark:text-teal-400 hover:underline"
            >
              + إضافة سطر جديد
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200 dark:border-slate-800 text-sm">
            <div>
              المدين: <strong className="font-mono-num">{formatMoney(jeDebitSum)}</strong> · الدائن:{' '}
              <strong className="font-mono-num">{formatMoney(jeCreditSum)}</strong> ·{' '}
              <span className={jeBalanced ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : 'text-rose-600 font-semibold'}>
                {jeBalanced ? 'متوازن' : 'غير متوازن'}
              </span>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => setOpenJeModal(false)} className={btnSecondary}>إلغاء</button>
              <button type="submit" disabled={!jeBalanced} className={btnPrimary}>ترحيل القيد</button>
            </div>
          </div>
        </form>
      </Modal>
    </div>
  );
};
