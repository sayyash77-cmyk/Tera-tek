import React, { useCallback, useEffect, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import { apiRequest, exportToCsv, formatMoney, monthStartIso, todayIso } from '../lib/api.ts';
import { PageHeader, btnPrimary, btnSecondary, inputClass } from '../components/UI.tsx';
import type { AppPageProps } from './DashboardPage.tsx';

const REPORT_CATALOG: Array<{
  id: string;
  title: string;
  description: string;
  columns: Array<{ key: string; label: string; isMoney?: boolean }>;
}> = [
  {
    id: 'sales_by_card_type',
    title: 'المبيعات والأرباح حسب نوع البطاقة',
    description: 'الكميات، السعة المباعة، المبيعات، التكلفة، والربح التقديري لكل نوع بطاقة',
    columns: [
      { key: 'card_type_name', label: 'نوع البطاقة' },
      { key: 'total_qty', label: 'الكمية' },
      { key: 'total_gb', label: 'السعة (GB)' },
      { key: 'total_sales', label: 'المبيعات', isMoney: true },
      { key: 'total_cost', label: 'التكلفة', isMoney: true },
      { key: 'estimated_profit', label: 'الربح التقديري', isMoney: true },
    ],
  },
  {
    id: 'sales_by_customer',
    title: 'المبيعات والأرباح حسب العميل',
    description: 'عدد الفواتير، المبيعات، المدفوع، الآجل، والربح التقديري لكل عميل',
    columns: [
      { key: 'customer_name', label: 'العميل' },
      { key: 'invoice_count', label: 'الفواتير' },
      { key: 'total_sales', label: 'المبيعات', isMoney: true },
      { key: 'paid_on_invoices', label: 'المدفوع', isMoney: true },
      { key: 'credit_sales', label: 'الآجل', isMoney: true },
      { key: 'estimated_profit', label: 'الربح التقديري', isMoney: true },
    ],
  },
  {
    id: 'sales_vs_receipts',
    title: 'المبيعات مقابل المقبوضات اليومية',
    description: 'مقارنة دقيقة بين الإيراد المستحق والمقبوضات النقدية اليومية',
    columns: [
      { key: 'date', label: 'التاريخ' },
      { key: 'total_sales', label: 'إجمالي المبيعات', isMoney: true },
      { key: 'invoice_cash', label: 'نقدي بالفواتير', isMoney: true },
      { key: 'voucher_receipts', label: 'سندات القبض', isMoney: true },
      { key: 'total_collected', label: 'إجمالي المقبوضات', isMoney: true },
    ],
  },
  {
    id: 'purchases_by_supplier',
    title: 'المشتريات حسب المورد',
    description: 'ملخص المشتريات والمدفوع والمتبقي لكل مورد خلال الفترة',
    columns: [
      { key: 'supplier_name', label: 'المورد' },
      { key: 'invoice_count', label: 'الفواتير' },
      { key: 'total_purchases', label: 'إجمالي المشتريات', isMoney: true },
      { key: 'paid_amount', label: 'المدفوع', isMoney: true },
      { key: 'remaining_amount', label: 'المتبقي', isMoney: true },
    ],
  },
  {
    id: 'expenses_by_category',
    title: 'المصروفات حسب التصنيف',
    description: 'توزيع المصروفات التشغيلية حسب التصنيف والحساب المحاسبي',
    columns: [
      { key: 'category_name', label: 'التصنيف' },
      { key: 'account_code', label: 'رمز الحساب' },
      { key: 'count', label: 'العمليات' },
      { key: 'total_amount', label: 'الإجمالي', isMoney: true },
    ],
  },
  {
    id: 'overdue_debts',
    title: 'أرصدة وديون العملاء المتأخرة',
    description: 'العملاء المدينون حالياً مع تمييز الديون التي تجاوزت مدة الاستحقاق',
    columns: [
      { key: 'name', label: 'العميل' },
      { key: 'phone', label: 'الهاتف' },
      { key: 'total_sales', label: 'المبيعات', isMoney: true },
      { key: 'total_paid', label: 'المدفوع', isMoney: true },
      { key: 'balance', label: 'الدين القائم', isMoney: true },
      { key: 'last_activity', label: 'آخر حركة' },
    ],
  },
  {
    id: 'cancelled_operations',
    title: 'تقرير العمليات الملغاة',
    description: 'كافة الفواتير والسندات والمصروفات الملغاة مع أسباب الإلغاء الموثقة',
    columns: [
      { key: 'doc_type', label: 'نوع المستند' },
      { key: 'doc_no', label: 'الرقم' },
      { key: 'doc_date', label: 'التاريخ' },
      { key: 'amount', label: 'المبلغ', isMoney: true },
      { key: 'cancel_reason', label: 'سبب الإلغاء' },
    ],
  },
];

export const ReportsPage: React.FC<AppPageProps> = ({ settings, onNotify, onPrint }) => {
  const sym = settings.currency_symbol || 'ر.ي';
  const [selectedId, setSelectedId] = useState(REPORT_CATALOG[0].id);
  const [fromDate, setFromDate] = useState(monthStartIso());
  const [toDate, setToDate] = useState(todayIso());
  const [rows, setRows] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(false);

  const meta = REPORT_CATALOG.find((r) => r.id === selectedId) || REPORT_CATALOG[0];

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ rows: Array<Record<string, unknown>> }>(
        `/api/reports/${selectedId}?fromDate=${fromDate}&toDate=${toDate}`
      );
      setRows(res.rows || []);
    } catch (e: unknown) {
      onNotify('error', (e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [selectedId, fromDate, toDate, onNotify]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="مركز التقارير الشامل"
        subtitle="تقارير المبيعات، الأرباح، المشتريات، الديون المتأخرة، المصروفات، والعمليات الملغاة مع تصدير PDF و CSV"
        actions={
          <>
            <button
              type="button"
              onClick={() =>
                onPrint({
                  title: `${meta.title} (${fromDate} إلى ${toDate})`,
                  docNo: `RPT-${meta.id.toUpperCase()}`,
                  date: todayIso(),
                  columns: meta.columns.map((c) => ({
                    key: c.key,
                    label: c.label,
                    align: c.isMoney ? 'left' : 'right',
                    isMoney: c.isMoney,
                  })),
                  rows,
                  allow80mm: false,
                })
              }
              className={btnPrimary}
            >
              <Printer className="w-4 h-4" />
              طباعة / PDF
            </button>
            <button
              type="button"
              onClick={() => exportToCsv(`tera-report-${meta.id}`, meta.columns, rows)}
              className={btnSecondary}
            >
              <Download className="w-4 h-4" />
              تصدير CSV
            </button>
          </>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-5">
        {/* Report Selector Sidebar */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2 space-y-1 h-fit">
          {REPORT_CATALOG.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => setSelectedId(r.id)}
              className={`w-full text-right rounded-lg px-3 py-2.5 text-xs font-medium transition-colors ${
                selectedId === r.id
                  ? 'bg-teal-700 text-white'
                  : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {r.title}
            </button>
          ))}
        </div>

        {/* Report Content */}
        <div className="lg:col-span-3 space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">{meta.title}</h2>
              <p className="text-xs text-slate-500 mt-0.5">{meta.description}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className={`${inputClass} !w-auto`} />
              <span className="text-slate-500">إلى</span>
              <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className={`${inputClass} !w-auto`} />
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
            {loading ? (
              <div className="p-8 text-center text-sm text-slate-500">جاري تجهيز التقرير...</div>
            ) : rows.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">لا توجد بيانات مطابقة للفترة المختارة.</div>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-xs text-slate-600 dark:text-slate-400">
                    {meta.columns.map((c) => (
                      <th key={c.key} className={`py-3 px-4 font-semibold ${c.isMoney ? 'text-left' : 'text-right'}`}>
                        {c.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {rows.map((row, idx) => (
                    <tr key={idx}>
                      {meta.columns.map((c) => (
                        <td key={c.key} className={`py-2.5 px-4 ${c.isMoney ? 'text-left font-mono-num font-medium' : 'text-right'}`}>
                          {c.isMoney ? formatMoney(Number(row[c.key] ?? 0), sym) : String(row[c.key] ?? '—')}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
