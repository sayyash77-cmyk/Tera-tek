import React, { useCallback, useEffect, useState } from 'react';
import { Download, Printer, RefreshCw } from 'lucide-react';
import { apiRequest, exportToCsv, formatMoney, formatQty } from '../lib/api.ts';
import { EmptyState, PageHeader, SegmentedTabs, StatTile, btnPrimary, btnSecondary } from '../components/UI.tsx';
import type { AppPageProps } from './DashboardPage.tsx';

interface CapacityState {
  availableGb: number;
  avgCostPerGb: number;
  totalValue: number;
  deficitGb: number;
  deficitAvgCost: number;
}

interface CapacityMovement {
  id: number;
  movement_date: string;
  movement_type: string;
  qty_gb: number;
  unit_cost: number;
  total_cost: number;
  available_after_gb: number;
  avg_cost_after: number;
  deficit_after_gb: number;
  supplier_name: string | null;
  notes: string;
  is_reversed: number;
}

const MOVE_LABELS: Record<string, string> = {
  PURCHASE: 'شراء سعة',
  SALE: 'بيع سعة',
  DEFICIT_CREATE: 'تسجيل عجز',
  DEFICIT_COVER: 'تغطية عجز',
  SALE_RETURN: 'مرتجع بيع',
  PURCHASE_RETURN: 'مرتجع شراء',
  CANCEL_REVERSAL: 'عكس إلغاء',
  ADJUSTMENT: 'تسوية',
};

export const CapacityPage: React.FC<AppPageProps> = ({ settings, onNavigate, onNotify, onPrint }) => {
  const sym = settings.currency_symbol || 'ر.ي';
  const [tab, setTab] = useState('movements');
  const [state, setState] = useState<CapacityState | null>(null);
  const [movements, setMovements] = useState<CapacityMovement[]>([]);
  const [deficitReport, setDeficitReport] = useState<{
    currentDeficitGb: number;
    deficitAvgCost: number;
    estimatedDeficitLiability: number;
    allowDeficitEnabled: boolean;
    events: CapacityMovement[];
  } | null>(null);
  const [recalculating, setRecalculating] = useState(false);

  const load = useCallback(async () => {
    try {
      const [st, movs, def] = await Promise.all([
        apiRequest<CapacityState>('/api/capacity/state'),
        apiRequest<CapacityMovement[]>('/api/capacity/movements'),
        apiRequest<{
          currentDeficitGb: number;
          deficitAvgCost: number;
          estimatedDeficitLiability: number;
          allowDeficitEnabled: boolean;
          events: CapacityMovement[];
        }>('/api/capacity/deficit'),
      ]);
      setState(st);
      setMovements(movs);
      setDeficitReport(def);
    } catch (e: unknown) {
      onNotify('error', (e as Error).message);
    }
  }, [onNotify]);

  useEffect(() => {
    load();
  }, [load]);

  const handleRecalc = async () => {
    setRecalculating(true);
    try {
      await apiRequest('/api/capacity/recalculate', {
        method: 'POST',
        body: { reason: 'مراجعة وإعادة احتساب يدوية لمتوسط التكلفة والمخزون' },
      });
      onNotify('success', 'تمت إعادة احتساب حركات السعة الرقمية ومتوسط التكلفة المرجح بنجاح.');
      await load();
    } catch (e: unknown) {
      onNotify('error', (e as Error).message);
    } finally {
      setRecalculating(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="مخزون السعة الرقمية"
        subtitle="إدارة سعة الإنترنت بطريقة متوسط التكلفة المرجح المتحرك (منفصلة تماماً عن الكروت المطبوعة)"
        actions={
          <>
            <button type="button" onClick={() => onNavigate('purchases')} className={btnPrimary}>
              شراء سعة جديدة
            </button>
            <button type="button" disabled={recalculating} onClick={handleRecalc} className={btnSecondary}>
              <RefreshCw className={`w-4 h-4 ${recalculating ? 'animate-spin' : ''}`} />
              إعادة الحساب التاريخي
            </button>
            <button
              type="button"
              onClick={() =>
                onPrint({
                  title: 'تقرير حركة مخزون السعة الرقمية',
                  docNo: 'CAP-RPT',
                  date: new Date().toISOString().slice(0, 10),
                  columns: [
                    { key: 'movement_date', label: 'التاريخ' },
                    { key: 'type_label', label: 'العملية' },
                    { key: 'qty_gb', label: 'الكمية (GB)', align: 'center' },
                    { key: 'unit_cost', label: 'تكلفة GB', align: 'left', isMoney: true },
                    { key: 'available_after_gb', label: 'المتاح بعد', align: 'center' },
                    { key: 'deficit_after_gb', label: 'العجز بعد', align: 'center' },
                    { key: 'notes', label: 'ملاحظات' },
                  ],
                  rows: movements.map((m) => ({ ...m, type_label: MOVE_LABELS[m.movement_type] || m.movement_type })),
                  summaryRows: [
                    { label: 'المخزون المتاح (GB)', value: state?.availableGb ?? 0 },
                    { label: 'قيمة المخزون الحالي', value: state?.totalValue ?? 0, highlight: true },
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
                  'capacity-movements',
                  [
                    { key: 'movement_date', label: 'التاريخ' },
                    { key: 'movement_type', label: 'النوع' },
                    { key: 'qty_gb', label: 'الكمية GB' },
                    { key: 'unit_cost', label: 'تكلفة الوحدة' },
                    { key: 'total_cost', label: 'إجمالي التكلفة' },
                    { key: 'available_after_gb', label: 'المتاح بعد' },
                    { key: 'avg_cost_after', label: 'متوسط التكلفة بعد' },
                    { key: 'deficit_after_gb', label: 'العجز بعد' },
                  ],
                  movements as unknown as Array<Record<string, unknown>>
                )
              }
              className={btnSecondary}
            >
              <Download className="w-4 h-4" />
              CSV
            </button>
          </>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatTile label="المخزون المتاح الفعلي" value={`${formatQty(state?.availableGb)} GB`} hint="لا يسمح بالرصيد السالب مطلقاً" />
        <StatTile label="متوسط التكلفة المرجح المتحرك" value={`${formatMoney(state?.avgCostPerGb, sym)}`} hint="لكل 1 جيجابايت" />
        <StatTile label="القيمة الدفترية للمخزون" value={formatMoney(state?.totalValue, sym)} hint="المتاح × متوسط التكلفة" tone="positive" />
        <StatTile
          label="العجز المسجل (منفصل)"
          value={`${formatQty(state?.deficitGb)} GB`}
          hint={deficitReport?.allowDeficitEnabled ? 'خيار البيع بالعجز مُفعّل' : 'خيار البيع بالعجز متوقف (افتراضي)'}
          tone={state && state.deficitGb > 0 ? 'danger' : 'default'}
        />
      </div>

      <SegmentedTabs
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'movements', label: 'سجل حركة السعة' },
          { id: 'deficit', label: 'تقرير العجز وتغطيته' },
        ]}
      />

      {tab === 'movements' ? (
        movements.length === 0 ? (
          <EmptyState
            title="لا توجد حركات سعة رقمية بعد"
            description="سجل أول عملية شراء سعة رقمية من قسم المشتريات ليتم احتساب المخزون ومتوسط التكلفة تلقائياً."
            action={
              <button type="button" onClick={() => onNavigate('purchases')} className={btnPrimary}>
                الانتقال إلى المشتريات
              </button>
            }
          />
        ) : (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-xs text-slate-600 dark:text-slate-400">
                  <th className="py-3 px-4 text-right font-semibold">التاريخ</th>
                  <th className="py-3 px-4 text-right font-semibold">نوع الحركة</th>
                  <th className="py-3 px-4 text-left font-semibold">الكمية (GB)</th>
                  <th className="py-3 px-4 text-left font-semibold">التكلفة/GB</th>
                  <th className="py-3 px-4 text-left font-semibold">إجمالي التكلفة</th>
                  <th className="py-3 px-4 text-left font-semibold">المتاح بعد</th>
                  <th className="py-3 px-4 text-left font-semibold">المتوسط بعد</th>
                  <th className="py-3 px-4 text-left font-semibold">العجز بعد</th>
                  <th className="py-3 px-4 text-right font-semibold">ملاحظات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {movements.map((m) => (
                  <tr key={m.id} className={m.is_reversed ? 'opacity-50 line-through' : ''}>
                    <td className="py-2.5 px-4 font-mono-num text-xs">{m.movement_date}</td>
                    <td className="py-2.5 px-4 text-xs font-medium">{MOVE_LABELS[m.movement_type] || m.movement_type}</td>
                    <td className={`py-2.5 px-4 text-left font-mono-num font-semibold ${m.qty_gb >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
                      {m.qty_gb > 0 ? `+${formatQty(m.qty_gb)}` : formatQty(m.qty_gb)}
                    </td>
                    <td className="py-2.5 px-4 text-left font-mono-num">{formatMoney(m.unit_cost)}</td>
                    <td className="py-2.5 px-4 text-left font-mono-num">{formatMoney(m.total_cost, sym)}</td>
                    <td className="py-2.5 px-4 text-left font-mono-num font-medium">{formatQty(m.available_after_gb)}</td>
                    <td className="py-2.5 px-4 text-left font-mono-num">{formatMoney(m.avg_cost_after)}</td>
                    <td className="py-2.5 px-4 text-left font-mono-num text-rose-700 dark:text-rose-400">{formatQty(m.deficit_after_gb)}</td>
                    <td className="py-2.5 px-4 text-xs text-slate-600 dark:text-slate-400">{m.notes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 text-sm text-slate-700 dark:text-slate-300">
            حالة خيار البيع بالعجز:{' '}
            <strong>{deficitReport?.allowDeficitEnabled ? 'مُفعّل' : 'متوقف (الوضع الآمن الافتراضي)'}</strong> · الالتزام المالي المقدر للعجز:{' '}
            <strong className="font-mono-num">{formatMoney(deficitReport?.estimatedDeficitLiability, sym)}</strong>
          </div>
          {deficitReport && deficitReport.events.length > 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-xs text-slate-600 dark:text-slate-400">
                    <th className="py-3 px-4 text-right font-semibold">التاريخ</th>
                    <th className="py-3 px-4 text-right font-semibold">الحركة</th>
                    <th className="py-3 px-4 text-left font-semibold">الكمية (GB)</th>
                    <th className="py-3 px-4 text-left font-semibold">رصيد العجز بعد</th>
                    <th className="py-3 px-4 text-right font-semibold">المرجع / البيان</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {deficitReport.events.map((ev) => (
                    <tr key={ev.id}>
                      <td className="py-2.5 px-4 font-mono-num text-xs">{ev.movement_date}</td>
                      <td className="py-2.5 px-4 text-xs font-medium">{MOVE_LABELS[ev.movement_type]}</td>
                      <td className="py-2.5 px-4 text-left font-mono-num">{formatQty(Math.abs(ev.qty_gb))}</td>
                      <td className="py-2.5 px-4 text-left font-mono-num font-semibold">{formatQty(ev.deficit_after_gb)}</td>
                      <td className="py-2.5 px-4 text-xs text-slate-600 dark:text-slate-400">{ev.notes}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState title="لا توجد حركات عجز مسجلة" description="لم يتم تسجيل أي عمليات بيع بعجز أو تغطية عجز." />
          )}
        </div>
      )}
    </div>
  );
};
