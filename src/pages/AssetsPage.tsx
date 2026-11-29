import React, { useCallback, useEffect, useState } from 'react';
import { Calculator, Plus, Printer } from 'lucide-react';
import { apiRequest, formatMoney, todayIso } from '../lib/api.ts';
import { EmptyState, Field, Modal, PageHeader, btnPrimary, btnSecondary, inputClass } from '../components/UI.tsx';
import type { AppPageProps } from './DashboardPage.tsx';

interface AssetRow {
  id: number;
  asset_code: string;
  name: string;
  category: string;
  purchase_date: string;
  operation_date: string;
  cost: number;
  salvage_value: number;
  useful_life_months: number;
  depreciation_method: 'STRAIGHT_LINE' | 'DECLINING_BALANCE';
  location: string;
  accumulated_depreciation: number;
  book_value: number;
  status: string;
}

export const AssetsPage: React.FC<AppPageProps> = ({ settings, onNotify, onPrint }) => {
  const sym = settings.currency_symbol || 'ر.ي';
  const [assets, setAssets] = useState<AssetRow[]>([]);
  const [depreciations, setDepreciations] = useState<Array<{ id: number; asset_name: string; asset_code: string; period_key: string; depreciation_date: string; amount: number; accumulated_after: number; book_value_after: number }>>([]);
  const [treasuries, setTreasuries] = useState<Array<{ id: number; name: string }>>([]);
  const [suppliers, setSuppliers] = useState<Array<{ id: number; name: string }>>([]);

  const [openAdd, setOpenAdd] = useState(false);
  const [depTarget, setDepTarget] = useState<AssetRow | null>(null);
  const [periodKey, setPeriodKey] = useState(todayIso().slice(0, 7));

  const [form, setForm] = useState({
    name: '',
    category: 'معدات شبكة',
    purchaseDate: todayIso(),
    operationDate: todayIso(),
    cost: 0,
    salvageValue: 0,
    usefulLifeMonths: 36,
    depreciationMethod: 'STRAIGHT_LINE' as 'STRAIGHT_LINE' | 'DECLINING_BALANCE',
    location: '',
    treasuryId: '',
    recordPurchaseJournal: false,
    notes: '',
  });

  const load = useCallback(async () => {
    try {
      const [a, d, t, s] = await Promise.all([
        apiRequest<AssetRow[]>('/api/assets'),
        apiRequest<typeof depreciations>('/api/assets/depreciations'),
        apiRequest<typeof treasuries>('/api/treasuries'),
        apiRequest<typeof suppliers>('/api/suppliers'),
      ]);
      setAssets(a);
      setDepreciations(d);
      setTreasuries(t);
      setSuppliers(s);
    } catch (e: unknown) {
      onNotify('error', (e as Error).message);
    }
  }, [onNotify]);

  useEffect(() => {
    load();
  }, [load]);

  const submitAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/assets', {
        method: 'POST',
        body: {
          ...form,
          cost: Number(form.cost),
          salvageValue: Number(form.salvageValue),
          usefulLifeMonths: Number(form.usefulLifeMonths),
          treasuryId: form.treasuryId ? Number(form.treasuryId) : null,
        },
      });
      onNotify('success', 'تم تسجيل الأصل الثابت بنجاح.');
      setOpenAdd(false);
      await load();
    } catch (err: unknown) {
      onNotify('error', (err as Error).message);
    }
  };

  const runDepreciation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!depTarget) return;
    try {
      const res = await apiRequest<{ amount: number; bookValueAfter: number }>(`/api/assets/${depTarget.id}/depreciate`, {
        method: 'POST',
        body: { periodKey },
      });
      onNotify('success', `تم احتساب إهلاك الفترة ${periodKey} بمبلغ ${formatMoney(res.amount, sym)} وترحيل القيد المحاسبي.`);
      setDepTarget(null);
      await load();
    } catch (err: unknown) {
      onNotify('error', (err as Error).message);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="الأصول الثابتة والإهلاك"
        subtitle="إدارة أجهزة الشبكة والأبراج والطاقة الشمسية وحساب الإهلاك الدوري (القسط الثابت والمتناقص) مع قيوده المحاسبية"
        actions={
          <>
            <button type="button" onClick={() => setOpenAdd(true)} className={btnPrimary}>
              <Plus className="w-4 h-4" />
              إضافة أصل ثابت
            </button>
            <button
              type="button"
              onClick={() =>
                onPrint({
                  title: 'تقرير سجل الأصول الثابتة ومجمع الإهلاك',
                  docNo: 'AST-RPT',
                  date: todayIso(),
                  columns: [
                    { key: 'asset_code', label: 'الرمز' },
                    { key: 'name', label: 'اسم الأصل' },
                    { key: 'category', label: 'التصنيف' },
                    { key: 'cost', label: 'التكلفة', align: 'left', isMoney: true },
                    { key: 'accumulated_depreciation', label: 'مجمع الإهلاك', align: 'left', isMoney: true },
                    { key: 'book_value', label: 'القيمة الدفترية', align: 'left', isMoney: true },
                  ],
                  rows: assets as unknown as Array<Record<string, unknown>>,
                  summaryRows: [
                    { label: 'إجمالي تكلفة الأصول', value: assets.reduce((s, a) => s + a.cost, 0) },
                    { label: 'صافي القيمة الدفترية', value: assets.reduce((s, a) => s + a.book_value, 0), highlight: true },
                  ],
                  allow80mm: false,
                })
              }
              className={btnSecondary}
            >
              <Printer className="w-4 h-4" />
              تقرير الأصول PDF
            </button>
          </>
        }
      />

      {assets.length === 0 ? (
        <EmptyState
          title="لا توجد أصول ثابتة مسجلة"
          description="أضف معدات الشبكة، الراوترات، الأبراج، أو منظومات الطاقة الشمسية لاحتساب الإهلاك الشهري بدقة."
          action={
            <button type="button" onClick={() => setOpenAdd(true)} className={btnPrimary}>
              إضافة أول أصل ثابت
            </button>
          }
        />
      ) : (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-xs text-slate-600 dark:text-slate-400">
                <th className="py-3 px-4 text-right font-semibold">الرمز</th>
                <th className="py-3 px-4 text-right font-semibold">اسم الأصل</th>
                <th className="py-3 px-4 text-right font-semibold">الطريقة / العمر</th>
                <th className="py-3 px-4 text-left font-semibold">التكلفة</th>
                <th className="py-3 px-4 text-left font-semibold">القيمة المتبقية</th>
                <th className="py-3 px-4 text-left font-semibold">مجمع الإهلاك</th>
                <th className="py-3 px-4 text-left font-semibold">القيمة الدفترية</th>
                <th className="py-3 px-4 text-center font-semibold">إهلاك دوري</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {assets.map((a) => (
                <tr key={a.id}>
                  <td className="py-3 px-4 font-mono-num font-semibold">{a.asset_code}</td>
                  <td className="py-3 px-4">
                    <div className="font-semibold">{a.name}</div>
                    <div className="text-xs text-slate-500">{a.category}{a.location ? ` · ${a.location}` : ''}</div>
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-400">
                    {a.depreciation_method === 'STRAIGHT_LINE' ? 'قسط ثابت' : 'قسط متناقص'} · {a.useful_life_months} شهر
                  </td>
                  <td className="py-3 px-4 text-left font-mono-num">{formatMoney(a.cost, sym)}</td>
                  <td className="py-3 px-4 text-left font-mono-num text-slate-500">{formatMoney(a.salvage_value, sym)}</td>
                  <td className="py-3 px-4 text-left font-mono-num text-amber-700 dark:text-amber-400">{formatMoney(a.accumulated_depreciation, sym)}</td>
                  <td className="py-3 px-4 text-left font-mono-num font-bold text-teal-700 dark:text-teal-400">{formatMoney(a.book_value, sym)}</td>
                  <td className="py-3 px-4 text-center">
                    <button
                      type="button"
                      onClick={() => setDepTarget(a)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <Calculator className="w-3.5 h-3.5" />
                      إهلاك فترة
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {depreciations.length > 0 && (
        <div className="space-y-3">
          <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">سجل قيود الإهلاك الدوري</h2>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                  <th className="py-2.5 px-4 text-right">الأصل</th>
                  <th className="py-2.5 px-4 text-right">الفترة</th>
                  <th className="py-2.5 px-4 text-right">التاريخ</th>
                  <th className="py-2.5 px-4 text-left">مبلغ الإهلاك</th>
                  <th className="py-2.5 px-4 text-left">مجمع الإهلاك بعد</th>
                  <th className="py-2.5 px-4 text-left">القيمة الدفترية بعد</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {depreciations.map((d) => (
                  <tr key={d.id}>
                    <td className="py-2.5 px-4 font-medium">{d.asset_code} — {d.asset_name}</td>
                    <td className="py-2.5 px-4 font-mono-num">{d.period_key}</td>
                    <td className="py-2.5 px-4 font-mono-num">{d.depreciation_date}</td>
                    <td className="py-2.5 px-4 text-left font-mono-num font-bold">{formatMoney(d.amount, sym)}</td>
                    <td className="py-2.5 px-4 text-left font-mono-num">{formatMoney(d.accumulated_after, sym)}</td>
                    <td className="py-2.5 px-4 text-left font-mono-num">{formatMoney(d.book_value_after, sym)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal open={openAdd} onClose={() => setOpenAdd(false)} title="إضافة أصل ثابت" size="lg">
        <form onSubmit={submitAsset} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="اسم الأصل" required>
              <input type="text" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="مثال: برج اتصال 30 متر / راوتر MikroTik" className={inputClass} />
            </Field>
            <Field label="التصنيف">
              <input type="text" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className={inputClass} />
            </Field>
            <Field label="تاريخ الشراء" required>
              <input type="date" required value={form.purchaseDate} onChange={(e) => setForm({ ...form, purchaseDate: e.target.value })} className={inputClass} />
            </Field>
            <Field label="تاريخ التشغيل" required>
              <input type="date" required value={form.operationDate} onChange={(e) => setForm({ ...form, operationDate: e.target.value })} className={inputClass} />
            </Field>
            <Field label="التكلفة" required>
              <input type="number" min="0.01" step="any" required value={form.cost} onChange={(e) => setForm({ ...form, cost: Number(e.target.value) })} className={inputClass} />
            </Field>
            <Field label="القيمة المتبقية (الخردة)">
              <input type="number" min="0" step="any" value={form.salvageValue} onChange={(e) => setForm({ ...form, salvageValue: Number(e.target.value) })} className={inputClass} />
            </Field>
            <Field label="العمر الإنتاجي (بالأشهر)" required>
              <input type="number" min="1" required value={form.usefulLifeMonths} onChange={(e) => setForm({ ...form, usefulLifeMonths: Number(e.target.value) })} className={inputClass} />
            </Field>
            <Field label="طريقة الإهلاك">
              <select value={form.depreciationMethod} onChange={(e) => setForm({ ...form, depreciationMethod: e.target.value as 'STRAIGHT_LINE' | 'DECLINING_BALANCE' })} className={inputClass}>
                <option value="STRAIGHT_LINE">القسط الثابت (Straight-Line)</option>
                <option value="DECLINING_BALANCE">القسط المتناقص (Declining Balance)</option>
              </select>
            </Field>
          </div>
          <Field label="الموقع">
            <input type="text" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} className={inputClass} />
          </Field>
          <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
            <input type="checkbox" checked={form.recordPurchaseJournal} onChange={(e) => setForm({ ...form, recordPurchaseJournal: e.target.checked })} />
            ترحيل قيد إثبات شراء الأصل في دفتر اليومية
          </label>
          {form.recordPurchaseJournal && (
            <Field label="الصندوق الدافع (اتركه فارغاً لإثباته مقابل رأس المال)">
              <select value={form.treasuryId} onChange={(e) => setForm({ ...form, treasuryId: e.target.value })} className={inputClass}>
                <option value="">مقابل رأس المال (3100)</option>
                {treasuries.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </Field>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setOpenAdd(false)} className={btnSecondary}>إلغاء</button>
            <button type="submit" className={btnPrimary}>حفظ الأصل</button>
          </div>
        </form>
      </Modal>

      <Modal open={!!depTarget} onClose={() => setDepTarget(null)} title={`احتساب إهلاك دوري: ${depTarget?.name || ''}`} size="md">
        <form onSubmit={runDepreciation} className="space-y-4">
          <p className="text-xs text-slate-600 dark:text-slate-400">
            يمنع النظام تكرار إهلاك نفس الفترة كما يمنع تجاوز القيمة المتبقية للأصل، ويرحّل قيد الإهلاك تلقائياً.
          </p>
          <Field label="الفترة (YYYY-MM)" required>
            <input type="month" required value={periodKey} onChange={(e) => setPeriodKey(e.target.value)} className={inputClass} />
          </Field>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setDepTarget(null)} className={btnSecondary}>إلغاء</button>
            <button type="submit" className={btnPrimary}>احتساب وترحيل الإهلاك</button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
