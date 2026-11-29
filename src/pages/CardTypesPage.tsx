import React, { useCallback, useEffect, useState } from 'react';
import { Archive, Edit3, Plus, Search } from 'lucide-react';
import { apiRequest, formatMoney, formatQty } from '../lib/api.ts';
import { EmptyState, Field, Modal, PageHeader, btnPrimary, btnSecondary, inputClass } from '../components/UI.tsx';
import type { AppPageProps } from './DashboardPage.tsx';

interface CardTypeRow {
  id: number;
  name: string;
  card_value: number;
  duration_days: number;
  capacity_gb: number;
  sale_price: number;
  estimated_cost: number;
  optional_fee: number;
  printed_card_type_id: number | null;
  printed_card_type_name: string | null;
  notes: string;
  is_archived: number;
}

export const CardTypesPage: React.FC<AppPageProps> = ({ settings, onNotify }) => {
  const sym = settings.currency_symbol || 'ر.ي';
  const [rows, setRows] = useState<CardTypeRow[]>([]);
  const [printedTypes, setPrintedTypes] = useState<Array<{ id: number; name: string }>>([]);
  const [search, setSearch] = useState('');
  const [showArchived, setShowArchived] = useState(false);

  const [openModal, setOpenModal] = useState(false);
  const [editing, setEditing] = useState<CardTypeRow | null>(null);
  const [form, setForm] = useState({
    name: '',
    cardValue: 500,
    durationDays: 30,
    capacityGb: 10,
    salePrice: 500,
    estimatedCost: 200,
    optionalFee: 0,
    printedCardTypeId: '' as string,
    notes: '',
  });

  const load = useCallback(async () => {
    try {
      const [cts, pts] = await Promise.all([
        apiRequest<CardTypeRow[]>(`/api/card-types?search=${encodeURIComponent(search)}&includeArchived=${showArchived ? '1' : '0'}`),
        apiRequest<Array<{ id: number; name: string }>>('/api/printed-cards/types'),
      ]);
      setRows(cts);
      setPrintedTypes(pts);
    } catch (e: unknown) {
      onNotify('error', (e as Error).message);
    }
  }, [search, showArchived, onNotify]);

  useEffect(() => {
    load();
  }, [load]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = {
        name: form.name,
        cardValue: Number(form.cardValue),
        durationDays: Number(form.durationDays),
        capacityGb: Number(form.capacityGb),
        salePrice: Number(form.salePrice),
        estimatedCost: Number(form.estimatedCost),
        optionalFee: Number(form.optionalFee),
        printedCardTypeId: form.printedCardTypeId ? Number(form.printedCardTypeId) : null,
        notes: form.notes,
      };
      if (editing) {
        await apiRequest(`/api/card-types/${editing.id}`, { method: 'PUT', body: payload });
        onNotify('success', 'تم تحديث نوع البطاقة بنجاح.');
      } else {
        await apiRequest('/api/card-types', { method: 'POST', body: payload });
        onNotify('success', 'تم تعريف نوع البطاقة بنجاح.');
      }
      setOpenModal(false);
      await load();
    } catch (err: unknown) {
      onNotify('error', (err as Error).message);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="دليل بطاقات الإنترنت"
        subtitle="تعريف باقات وفئات بطاقات الإنترنت الرقمية بسعتها ومدتها وأسعارها مع مرونة كاملة"
        actions={
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setForm({ name: '', cardValue: 500, durationDays: 30, capacityGb: 10, salePrice: 500, estimatedCost: 200, optionalFee: 0, printedCardTypeId: '', notes: '' });
              setOpenModal(true);
            }}
            className={btnPrimary}
          >
            <Plus className="w-4 h-4" />
            تعريف بطاقة جديدة
          </button>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
          <input type="text" placeholder="بحث عن بطاقة..." value={search} onChange={(e) => setSearch(e.target.value)} className={`${inputClass} pr-9`} />
        </div>
        <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
          <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
          عرض المؤرشفة
        </label>
      </div>

      {rows.length === 0 ? (
        <EmptyState
          title="لا توجد بطاقات إنترنت معرفة"
          description="أضف فئات البطاقات التي تبيعها شبكتك (مثل باقة 2 جيجا، 10 جيجا، مفتوح شهري) لتستخدمها مباشرة في فواتير البيع."
          action={
            <button type="button" onClick={() => setOpenModal(true)} className={btnPrimary}>
              <Plus className="w-4 h-4" />
              تعريف أول بطاقة
            </button>
          }
        />
      ) : (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-xs text-slate-600 dark:text-slate-400">
                <th className="py-3 px-4 text-right font-semibold">اسم البطاقة</th>
                <th className="py-3 px-4 text-left font-semibold">السعة (GB)</th>
                <th className="py-3 px-4 text-left font-semibold">المدة (يوم)</th>
                <th className="py-3 px-4 text-left font-semibold">سعر البيع</th>
                <th className="py-3 px-4 text-left font-semibold">العبء الاختياري</th>
                <th className="py-3 px-4 text-left font-semibold">التكلفة التقديرية</th>
                <th className="py-3 px-4 text-right font-semibold">ربط مطبوع اختياري</th>
                <th className="py-3 px-4 text-center font-semibold">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {rows.map((ct) => (
                <tr key={ct.id} className={ct.is_archived ? 'opacity-60' : ''}>
                  <td className="py-3 px-4 font-semibold">{ct.name}</td>
                  <td className="py-3 px-4 text-left font-mono-num">{formatQty(ct.capacity_gb)} GB</td>
                  <td className="py-3 px-4 text-left font-mono-num">{ct.duration_days}</td>
                  <td className="py-3 px-4 text-left font-mono-num font-bold text-teal-700 dark:text-teal-400">{formatMoney(ct.sale_price, sym)}</td>
                  <td className="py-3 px-4 text-left font-mono-num">{formatMoney(ct.optional_fee, sym)}</td>
                  <td className="py-3 px-4 text-left font-mono-num text-slate-500">{formatMoney(ct.estimated_cost, sym)}</td>
                  <td className="py-3 px-4 text-xs text-slate-500">{ct.printed_card_type_name || 'رقمي فقط'}</td>
                  <td className="py-3 px-4">
                    <div className="flex items-center justify-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setEditing(ct);
                          setForm({
                            name: ct.name,
                            cardValue: ct.card_value,
                            durationDays: ct.duration_days,
                            capacityGb: ct.capacity_gb,
                            salePrice: ct.sale_price,
                            estimatedCost: ct.estimated_cost,
                            optionalFee: ct.optional_fee,
                            printedCardTypeId: ct.printed_card_type_id ? String(ct.printed_card_type_id) : '',
                            notes: ct.notes,
                          });
                          setOpenModal(true);
                        }}
                        className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await apiRequest(`/api/card-types/${ct.id}`, { method: 'PUT', body: { isArchived: !ct.is_archived } });
                          await load();
                        }}
                        className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Archive className="w-4 h-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={openModal} onClose={() => setOpenModal(false)} title={editing ? 'تعديل نوع البطاقة' : 'تعريف نوع بطاقة جديد'} size="md">
        <form onSubmit={handleSubmit} className="space-y-4">
          <Field label="اسم البطاقة" required>
            <input type="text" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="مثال: باقة 10 جيجا شهري" className={inputClass} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="كمية السعة (GB)" required>
              <input type="number" min="0" step="any" required value={form.capacityGb} onChange={(e) => setForm({ ...form, capacityGb: Number(e.target.value) })} className={inputClass} />
            </Field>
            <Field label="مدة الصلاحية (أيام)">
              <input type="number" min="0" value={form.durationDays} onChange={(e) => setForm({ ...form, durationDays: Number(e.target.value) })} className={inputClass} />
            </Field>
            <Field label="سعر البيع" required>
              <input type="number" min="0" step="any" required value={form.salePrice} onChange={(e) => setForm({ ...form, salePrice: Number(e.target.value) })} className={inputClass} />
            </Field>
            <Field label="قيمة البطاقة الاسمية">
              <input type="number" min="0" step="any" value={form.cardValue} onChange={(e) => setForm({ ...form, cardValue: Number(e.target.value) })} className={inputClass} />
            </Field>
            <Field label="التكلفة التقديرية (مرجعية)">
              <input type="number" min="0" step="any" value={form.estimatedCost} onChange={(e) => setForm({ ...form, estimatedCost: Number(e.target.value) })} className={inputClass} />
            </Field>
            <Field label="العبء الاختياري">
              <input type="number" min="0" step="any" value={form.optionalFee} onChange={(e) => setForm({ ...form, optionalFee: Number(e.target.value) })} className={inputClass} />
            </Field>
          </div>
          {printedTypes.length > 0 && (
            <Field label="نوع الكرت المطبوع الافتراضي (اختياري)">
              <select value={form.printedCardTypeId} onChange={(e) => setForm({ ...form, printedCardTypeId: e.target.value })} className={inputClass}>
                <option value="">بدون ربط تلقائي</option>
                {printedTypes.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </Field>
          )}
          <Field label="ملاحظات">
            <input type="text" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className={inputClass} />
          </Field>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setOpenModal(false)} className={btnSecondary}>إلغاء</button>
            <button type="submit" className={btnPrimary}>حفظ</button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
