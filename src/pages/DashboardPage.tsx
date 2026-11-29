import React, { useEffect, useState, useCallback } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Plus,
  Receipt,
  RefreshCw,
  ShoppingCart,
  Wallet,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiRequest, formatMoney, formatQty, monthStartIso, todayIso } from '../lib/api.ts';
import { PageHeader, SegmentedTabs, StatTile, btnPrimary, btnSecondary, inputClass } from '../components/UI.tsx';

export interface AppPageProps {
  settings: Record<string, string>;
  onNavigate: (page: string) => void;
  onNotify: (type: 'success' | 'error', text: string) => void;
  onPrint: (doc: import('../pdf/PrintDocumentModal.tsx').PrintableDocument) => void;
  onSettingsChanged?: () => void;
}

interface DashboardData {
  period: string;
  fromDate: string;
  toDate: string;
  kpis: {
    todaySales: number;
    periodSales: number;
    periodSalesCount: number;
    todayCollected: number;
    periodCollected: number;
    periodCreditSales: number;
    totalCustomerDebt: number;
    totalSupplierPayables: number;
    totalCashBalance: number;
    periodExpenses: number;
    estimatedNetProfit: number;
    estimatedGrossProfit: number;
    capacityAvailableGb: number;
    capacityAvgCost: number;
    capacityValue: number;
    capacityDeficitGb: number;
    printedCardsTotalQty: number;
  };
  kpiDefinitions: Record<string, string>;
  treasuries: Array<{ id: number; name: string; current_balance: number }>;
  recentInvoices: Array<{
    id: number;
    invoice_no: string;
    invoice_date: string;
    total: number;
    paid_amount: number;
    remaining_amount: number;
    payment_type: string;
    status: string;
    customer_name: string;
  }>;
  recentPayments: Array<{
    id: number;
    voucher_no: string;
    voucher_type: string;
    payment_date: string;
    amount: number;
    status: string;
    party_name: string;
    treasury_name: string;
  }>;
  recentExpenses: Array<{
    id: number;
    expense_no: string;
    expense_date: string;
    amount: number;
    status: string;
    category_name: string;
    treasury_name: string;
  }>;
  alerts: Array<{ severity: 'warning' | 'danger' | 'info'; title: string; detail: string; targetPage: string }>;
  chartSeries: Array<{ date: string; sales: number; receipts: number; expenses: number }>;
}

export const DashboardPage: React.FC<AppPageProps> = ({ settings, onNavigate, onNotify }) => {
  const [period, setPeriod] = useState('month');
  const [customFrom, setCustomFrom] = useState(monthStartIso());
  const [customTo, setCustomTo] = useState(todayIso());
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);

  const sym = settings.currency_symbol || 'ر.ي';

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ period });
      if (period === 'custom') {
        qs.set('fromDate', customFrom);
        qs.set('toDate', customTo);
      }
      const res = await apiRequest<DashboardData>(`/api/dashboard?${qs.toString()}`);
      setData(res);
    } catch (e: unknown) {
      onNotify('error', (e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [period, customFrom, customTo, onNotify]);

  useEffect(() => {
    load();
  }, [load]);

  const k = data?.kpis;

  return (
    <div className="space-y-6">
      <PageHeader
        title="لوحة التحكم الرئيسية"
        subtitle={
          data
            ? `ملخص فعلي من قاعدة البيانات للفترة ${data.fromDate} إلى ${data.toDate}`
            : 'جاري تحميل المؤشرات التشغيلية والمالية...'
        }
        actions={
          <>
            <button type="button" onClick={() => onNavigate('sales')} className={btnPrimary}>
              <ShoppingCart className="w-4 h-4" />
              فاتورة بيع جديدة
            </button>
            <button type="button" onClick={() => onNavigate('purchases')} className={btnSecondary}>
              <Plus className="w-4 h-4" />
              شراء سعة / كروت
            </button>
            <button type="button" onClick={() => onNavigate('payments')} className={btnSecondary}>
              <Wallet className="w-4 h-4" />
              سند قبض / صرف
            </button>
            <button type="button" onClick={() => onNavigate('expenses')} className={btnSecondary}>
              <Receipt className="w-4 h-4" />
              تسجيل مصروف
            </button>
          </>
        }
      />

      {/* Period Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedTabs
          active={period}
          onChange={setPeriod}
          tabs={[
            { id: 'today', label: 'اليوم' },
            { id: 'yesterday', label: 'أمس' },
            { id: 'week', label: 'الأسبوع' },
            { id: 'month', label: 'الشهر' },
            { id: 'custom', label: 'فترة مخصصة' },
          ]}
        />
        <div className="flex flex-wrap items-center gap-2">
          {period === 'custom' && (
            <>
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className={`${inputClass} !w-auto`}
              />
              <span className="text-xs text-slate-500">إلى</span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className={`${inputClass} !w-auto`}
              />
            </>
          )}
          <button type="button" onClick={load} className={btnSecondary} title="تحديث البيانات">
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            تحديث
          </button>
        </div>
      </div>

      {/* Primary KPI Grid — Every metric is clickable & strictly defined */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatTile
          label="إجمالي مبيعات اليوم"
          value={formatMoney(k?.todaySales, sym)}
          hint="فواتير البيع المرحلة اليوم (إيراد مستحق)"
          onClick={() => onNavigate('sales')}
        />
        <StatTile
          label="مبيعات الفترة المحددة"
          value={formatMoney(k?.periodSales, sym)}
          hint={`عدد الفواتير: ${k?.periodSalesCount ?? 0} · ${data?.kpiDefinitions.periodSales ?? ''}`}
          onClick={() => onNavigate('sales')}
        />
        <StatTile
          label="المقبوض اليوم (نقدي + سندات)"
          value={formatMoney(k?.todayCollected, sym)}
          hint={`مقبوضات الفترة: ${formatMoney(k?.periodCollected, sym)}`}
          tone="positive"
          onClick={() => onNavigate('payments')}
        />
        <StatTile
          label="المبيعات الآجلة (خلال الفترة)"
          value={formatMoney(k?.periodCreditSales, sym)}
          hint="المتبقي غير المسدد من فواتير الفترة"
          tone={k && k.periodCreditSales > 0 ? 'warning' : 'default'}
          onClick={() => onNavigate('sales')}
        />

        <StatTile
          label="إجمالي ديون العملاء"
          value={formatMoney(k?.totalCustomerDebt, sym)}
          hint="الذمم المدينة القائمة حالياً"
          tone={k && k.totalCustomerDebt > 0 ? 'warning' : 'default'}
          onClick={() => onNavigate('customers')}
        />
        <StatTile
          label="إجمالي مستحقات الموردين"
          value={formatMoney(k?.totalSupplierPayables, sym)}
          hint="الذمم الدائنة القائمة للموردين"
          onClick={() => onNavigate('suppliers')}
        />
        <StatTile
          label="أرصدة الصناديق"
          value={formatMoney(k?.totalCashBalance, sym)}
          hint={`${data?.treasuries.length ?? 0} صندوق نشط`}
          tone="positive"
          onClick={() => onNavigate('payments')}
        />
        <StatTile
          label="صافي الربح المحاسبي (للفترة)"
          value={formatMoney(k?.estimatedNetProfit, sym)}
          hint={`مجمل الربح: ${formatMoney(k?.estimatedGrossProfit, sym)} · المصروفات: ${formatMoney(k?.periodExpenses, sym)}`}
          tone={k && k.estimatedNetProfit < 0 ? 'danger' : k && k.estimatedNetProfit > 0 ? 'positive' : 'default'}
          onClick={() => onNavigate('accounting')}
        />
      </div>

      {/* Inventory Separation Strip: Digital Capacity vs Deficit vs Printed Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <StatTile
          label="مخزون السعة الرقمية المتاح"
          value={`${formatQty(k?.capacityAvailableGb)} GB`}
          hint={`متوسط التكلفة المرجح: ${formatMoney(k?.capacityAvgCost, sym)}/GB · القيمة: ${formatMoney(k?.capacityValue, sym)}`}
          onClick={() => onNavigate('capacity')}
        />
        <StatTile
          label="عجز السعة الرقمية (منفصل عن المخزون)"
          value={`${formatQty(k?.capacityDeficitGb)} GB`}
          hint={k && k.capacityDeficitGb > 0 ? 'يتطلب شراء سعة لتغطية العجز' : 'لا يوجد عجز سعة حالياً'}
          tone={k && k.capacityDeficitGb > 0 ? 'danger' : 'default'}
          onClick={() => onNavigate('capacity')}
        />
        <StatTile
          label="مخزون الكروت المطبوعة (جميع المستودعات)"
          value={`${formatQty(k?.printedCardsTotalQty, 0)} كرت`}
          hint="مستقل تماماً عن مخزون السعة الرقمية"
          onClick={() => onNavigate('printed_cards')}
        />
      </div>

      {/* Chart + Alerts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">المبيعات مقابل المقبوضات والمصروفات</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">مقارنة يومية تفصل بين الإيراد المستحق والتدفق النقدي الفعلي</p>
            </div>
          </div>
          {data && data.chartSeries.length > 0 ? (
            <div className="h-64 w-full" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.chartSeries} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.18} />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="sales" name="المبيعات" fill="#0D9488" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="receipts" name="المقبوضات" fill="#0284C7" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="expenses" name="المصروفات" fill="#E11D48" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-56 flex flex-col items-center justify-center text-center text-sm text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
              <p>لا توجد حركات مالية مسجلة في الفترة المختارة بعد.</p>
              <p className="text-xs mt-1">ابدأ بتعريف نوع بطاقة وشراء سعة ثم إصدار أول فاتورة بيع.</p>
            </div>
          )}
        </div>

        {/* Alerts & Treasuries */}
        <div className="space-y-5">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100 mb-3">التنبيهات النشطة</h2>
            {data && data.alerts.length > 0 ? (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {data.alerts.slice(0, 5).map((al, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => onNavigate(al.targetPage)}
                    className="w-full text-right py-2.5 first:pt-0 last:pb-0 hover:bg-slate-50 dark:hover:bg-slate-800/50 rounded-md px-2 -mx-2 transition-colors"
                  >
                    <div className="flex items-start gap-2">
                      <AlertTriangle
                        className={`w-4 h-4 mt-0.5 shrink-0 ${
                          al.severity === 'danger' ? 'text-rose-600 dark:text-rose-400' : 'text-amber-600 dark:text-amber-400'
                        }`}
                      />
                      <div>
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">{al.title}</div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{al.detail}</div>
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">لا توجد تنبيهات مخزون أو ديون متأخرة حالياً.</p>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100 mb-3">أرصدة الصناديق</h2>
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {(data?.treasuries ?? []).map((t) => (
                <div key={t.id} className="flex items-center justify-between py-2 text-sm">
                  <span className="text-slate-700 dark:text-slate-300">{t.name}</span>
                  <span className="font-mono-num font-semibold text-slate-900 dark:text-slate-100">
                    {formatMoney(t.current_balance, sym)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Recent Activity Strip */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Recent Invoices */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">آخر فواتير البيع</h3>
            <button type="button" onClick={() => onNavigate('sales')} className="text-xs text-teal-700 dark:text-teal-400 hover:underline">
              عرض الكل
            </button>
          </div>
          {data && data.recentInvoices.length > 0 ? (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {data.recentInvoices.map((inv) => (
                <div key={inv.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-slate-100">{inv.customer_name}</div>
                    <div className="text-slate-500 dark:text-slate-400">
                      <span className="font-mono-num">{inv.invoice_no}</span> · <span className="font-mono-num">{inv.invoice_date}</span>
                      {inv.status === 'CANCELLED' && <span className="text-rose-600 dark:text-rose-400"> · ملغاة</span>}
                    </div>
                  </div>
                  <div className="text-left">
                    <div className="font-mono-num font-semibold text-slate-900 dark:text-slate-100">{formatMoney(inv.total, sym)}</div>
                    <div className="text-slate-500">{inv.payment_type === 'CASH' ? 'نقدي' : inv.payment_type === 'PARTIAL' ? 'جزئي' : 'آجل'}</div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400">لا توجد فواتير مبيعات بعد.</p>
          )}
        </div>

        {/* Recent Payments */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">آخر السندات</h3>
            <button type="button" onClick={() => onNavigate('payments')} className="text-xs text-teal-700 dark:text-teal-400 hover:underline">
              عرض الكل
            </button>
          </div>
          {data && data.recentPayments.length > 0 ? (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {data.recentPayments.map((p) => (
                <div key={p.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    {p.voucher_type === 'RECEIPT' ? (
                      <ArrowDownLeft className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    ) : (
                      <ArrowUpRight className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                    )}
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-slate-100">{p.party_name}</div>
                      <div className="text-slate-500">
                        <span className="font-mono-num">{p.voucher_no}</span> · {p.treasury_name}
                      </div>
                    </div>
                  </div>
                  <div className={`font-mono-num font-semibold ${p.voucher_type === 'RECEIPT' ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
                    {formatMoney(p.amount, sym)}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400">لا توجد سندات قبض أو صرف بعد.</p>
          )}
        </div>

        {/* Recent Expenses */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">آخر المصروفات</h3>
            <button type="button" onClick={() => onNavigate('expenses')} className="text-xs text-teal-700 dark:text-teal-400 hover:underline">
              عرض الكل
            </button>
          </div>
          {data && data.recentExpenses.length > 0 ? (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {data.recentExpenses.map((e) => (
                <div key={e.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-slate-100">{e.category_name}</div>
                    <div className="text-slate-500">
                      <span className="font-mono-num">{e.expense_no}</span> · <span className="font-mono-num">{e.expense_date}</span>
                    </div>
                  </div>
                  <div className="font-mono-num font-semibold text-rose-700 dark:text-rose-400">{formatMoney(e.amount, sym)}</div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400">لا توجد مصروفات مسجلة بعد.</p>
          )}
        </div>
      </div>
    </div>
  );
};
