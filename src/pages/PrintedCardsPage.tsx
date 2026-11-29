import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeftRight, ClipboardCheck, Plus, Warehouse } from 'lucide-react';
import { apiRequest, formatMoney, formatQty } from '../lib/api.ts';
import { EmptyState, Field, Modal, PageHeader, SegmentedTabs, btnPrimary, btnSecondary, inputClass } from '../components/UI.tsx';
import type { AppPageProps } from './DashboardPage.tsx';

export const PrintedCardsPage: React.FC<AppPageProps> = ({ settings, onNotify }) => {
  const sym = settings.currency_symbol || 'ر.ي';
  const [tab, setTab] = useState('stocks');
  const [types, setTypes] = useState<Array<{ id: number; name: string; face_value: number; category: string; sale_price: number; unit_cost: number; min_stock: number; total_stock: number }>>([]);
  const [warehouses, setWarehouses] = useState<Array<{ id: number; name: string; location: string; is_main: number }>>([]);
  const [stocks, setStocks] = useState<Array<{ warehouse_id: number; warehouse_name: string; printed_card_type_id: number; card_name: string; unit_cost: number; min_stock: number; quantity: number }>>([]);
  const [movements, setMovements] = useState<Array<{ id: number; movement_date: string; warehouse_name: string; card_name: string; movement_type: string; quantity: number; balance_after: number; notes: string }>>([]);
  const [stocktakes, setStocktakes] = useState<Array<{ id: number; stocktake_date: string; warehouse_name: string; card_name: string; book_qty: number; actual_qty: number; difference: number; reason: string }>>([]);

  // Modals
  const [openTypeModal, setOpenTypeModal] = useState(false);
  const [openWhModal, setOpenWhModal] = useState(false);
  const [openMoveModal, setOpenMoveModal] = useState(false);
  const [openTransferModal, setOpenTransferModal] = useState(false);
  const [openStocktakeModal, setOpenStocktakeModal] = useState(false);

  // Form States
  const [typeForm, setTypeForm] = useState({ name: '', faceValue: 500, category: 'عام', salePrice: 500, unitCost: 15, minStock: 20 });
  const [whForm, setWhForm] = useState({ name: '', location: '' });
  const [moveForm, setMoveForm] = useState({ warehouseId: '', printedCardTypeId: '', action: 'RECEIVE' as 'RECEIVE' | 'ISSUE', quantity: 50, notes: '' });
  const [trForm, setTrForm] = useState({ fromWarehouseId: '', toWarehouseId: '', printedCardTypeId: '', quantity: 10, notes: '' });
  const [stForm, setStForm] = useState({ warehouseId: '', printedCardTypeId: '', actualQty: 0, reason: '' });

  const load = useCallback(async () => {
    try {
      const [t, w, s, m, st] = await Promise.all([
        apiRequest<typeof types>('/api/printed-cards/types'),
        apiRequest<typeof warehouses>('/api/warehouses'),
        apiRequest<typeof stocks>('/api/printed-cards/stocks'),
        apiRequest<typeof movements>('/api/printed-cards/movements'),
        apiRequest<typeof stocktakes>('/api/printed-cards/stocktakes'),
      ]);
      setTypes(t);
      setWarehouses(w);
      setStocks(s);
      setMovements(m);
      setStocktakes(st);
      if (w.length) {
        setMoveForm((p) => (p.warehouseId ? p : { ...p, warehouseId: String(w[0].id) }));
        setStForm((p) => (p.warehouseId ? p : { ...p, warehouseId: String(w[0].id) }));
        setTrForm((p) => (p.fromWarehouseId ? p : { ...p, fromWarehouseId: String(w[0].id), toWarehouseId: String(w[1]?.id ?? '') }));
      }
      if (t.length) {
        setMoveForm((p) => (p.printedCardTypeId ? p : { ...p, printedCardTypeId: String(t[0].id) }));
        setStForm((p) => (p.printedCardTypeId ? p : { ...p, printedCardTypeId: String(t[0].id) }));
        setTrForm((p) => (p.printedCardTypeId ? p : { ...p, printedCardTypeId: String(t[0].id) }));
      }
    } catch (e: unknown) {
      onNotify('error', (e as Error).message);
    }
  }, [onNotify]);

  useEffect(() => {
    load();
  }, [load]);

  const submitType = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/printed-cards/types', { method: 'POST', body: typeForm });
      onNotify('success', 'تم تعريف نوع الكرت المطبوع بنجاح.');
      setOpenTypeModal(false);
      setTypeForm({ name: '', faceValue: 500, category: 'عام', salePrice: 500, unitCost: 15, minStock: 20 });
      await load();
    } catch (err: unknown) {
      onNotify('error', (err as Error).message);
    }
  };

  const submitWarehouse = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/warehouses', { method: 'POST', body: whForm });
      onNotify('success', 'تم إنشاء المستودع بنجاح.');
      setOpenWhModal(false);
      setWhForm({ name: '', location: '' });
      await load();
    } catch (err: unknown) {
      onNotify('error', (err as Error).message);
    }
  };

  const submitMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/printed-cards/movements', {
        method: 'POST',
        body: {
          warehouseId: Number(moveForm.warehouseId),
          printedCardTypeId: Number(moveForm.printedCardTypeId),
          action: moveForm.action,
          quantity: Number(moveForm.quantity),
          notes: moveForm.notes,
        },
      });
      onNotify('success', 'تم تسجيل حركة الكروت المطبوعة بنجاح.');
      setOpenMoveModal(false);
      await load();
    } catch (err: unknown) {
      onNotify('error', (err as Error).message);
    }
  };

  const submitTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/printed-cards/transfer', {
        method: 'POST',
        body: {
          fromWarehouseId: Number(trForm.fromWarehouseId),
          toWarehouseId: Number(trForm.toWarehouseId),
          printedCardTypeId: Number(trForm.printedCardTypeId),
          quantity: Number(trForm.quantity),
          notes: trForm.notes,
        },
      });
      onNotify('success', 'تم تحويل الكروت بين المستودعات بنجاح.');
      setOpenTransferModal(false);
      await load();
    } catch (err: unknown) {
      onNotify('error', (err as Error).message);
    }
  };

  const submitStocktake = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/printed-cards/stocktake', {
        method: 'POST',
        body: {
          warehouseId: Number(stForm.warehouseId),
          printedCardTypeId: Number(stForm.printedCardTypeId),
          actualQty: Number(stForm.actualQty),
          reason: stForm.reason,
        },
      });
      onNotify('success', 'تم تسجيل الجرد الفعلي وتسوية الفرق محاسبياً ومخزنياً بنجاح.');
      setOpenStocktakeModal(false);
      setStForm((p) => ({ ...p, reason: '' }));
      await load();
    } catch (err: unknown) {
      onNotify('error', (err as Error).message);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="مخزون الكروت المطبوعة والمستودعات"
        subtitle="نظام مستقل تماماً عن السعة الرقمية لإدارة أنواع الكروت المطبوعة والمستودعات والتحويلات والجرد"
        actions={
          <>
            <button type="button" onClick={() => setOpenTypeModal(true)} className={btnPrimary}>
              <Plus className="w-4 h-4" />
              نوع كرت مطبوع
            </button>
            <button type="button" onClick={() => setOpenMoveModal(true)} className={btnSecondary}>
              استلام / صرف
            </button>
            <button type="button" onClick={() => setOpenTransferModal(true)} className={btnSecondary}>
              <ArrowLeftRight className="w-4 h-4" />
              تحويل مستودع
            </button>
            <button type="button" onClick={() => setOpenStocktakeModal(true)} className={btnSecondary}>
              <ClipboardCheck className="w-4 h-4" />
              جرد وتسوية
            </button>
            <button type="button" onClick={() => setOpenWhModal(true)} className={btnSecondary}>
              <Warehouse className="w-4 h-4" />
              مستودع جديد
            </button>
          </>
        }
      />

      <SegmentedTabs
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'stocks', label: 'الأرصدة بالمستودعات' },
          { id: 'types', label: 'أنواع الكروت المطبوعة' },
          { id: 'movements', label: 'حركة المخزون' },
          { id: 'stocktakes', label: 'سجل الجرد والتسويات' },
          { id: 'warehouses', label: 'المستودعات' },
        ]}
      />

      {tab === 'stocks' && (
        stocks.length === 0 ? (
          <EmptyState
            title="لا توجد أرصدة كروت مطبوعة"
            description="ابدأ بتعريف أنواع الكروت المطبوعة ثم قم باستلامها أو شرائها للمستودع الرئيسي."
            action={
              <button type="button" onClick={() => setOpenTypeModal(true)} className={btnPrimary}>
                تعريف نوع كرت مطبوع
              </button>
            }
          />
        ) : (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-xs text-slate-600 dark:text-slate-400">
                  <th className="py-3 px-4 text-right font-semibold">المستودع</th>
                  <th className="py-3 px-4 text-right font-semibold">نوع الكرت</th>
                  <th className="py-3 px-4 text-left font-semibold">الرصيد المتاح</th>
                  <th className="py-3 px-4 text-left font-semibold">الحد الأدنى</th>
                  <th className="py-3 px-4 text-left font-semibold">تكلفة الوحدة</th>
                  <th className="py-3 px-4 text-right font-semibold">التقييم</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {stocks.map((s) => (
                  <tr key={`${s.warehouse_id}-${s.printed_card_type_id}`}>
                    <td className="py-3 px-4 font-medium">{s.warehouse_name}</td>
                    <td className="py-3 px-4">{s.card_name}</td>
                    <td className={`py-3 px-4 text-left font-mono-num font-bold ${s.min_stock > 0 && s.quantity < s.min_stock ? 'text-rose-600 dark:text-rose-400' : ''}`}>
                      {formatQty(s.quantity, 0)}
                    </td>
                    <td className="py-3 px-4 text-left font-mono-num text-slate-500">{s.min_stock}</td>
                    <td className="py-3 px-4 text-left font-mono-num">{formatMoney(s.unit_cost, sym)}</td>
                    <td className="py-3 px-4 font-mono-num">{formatMoney(s.quantity * s.unit_cost, sym)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      {tab === 'types' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-xs text-slate-600 dark:text-slate-400">
                <th className="py-3 px-4 text-right font-semibold">الاسم</th>
                <th className="py-3 px-4 text-right font-semibold">الفئة</th>
                <th className="py-3 px-4 text-left font-semibold">القيمة الاسمية</th>
                <th className="py-3 px-4 text-left font-semibold">تكلفة الطباعة/الشراء</th>
                <th className="py-3 px-4 text-left font-semibold">سعر البيع</th>
                <th className="py-3 px-4 text-left font-semibold">إجمالي المخزون</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {types.map((t) => (
                <tr key={t.id}>
                  <td className="py-3 px-4 font-semibold">{t.name}</td>
                  <td className="py-3 px-4 text-xs text-slate-500">{t.category}</td>
                  <td className="py-3 px-4 text-left font-mono-num">{formatMoney(t.face_value, sym)}</td>
                  <td className="py-3 px-4 text-left font-mono-num">{formatMoney(t.unit_cost, sym)}</td>
                  <td className="py-3 px-4 text-left font-mono-num">{formatMoney(t.sale_price, sym)}</td>
                  <td className="py-3 px-4 text-left font-mono-num font-bold">{t.total_stock}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'movements' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-xs text-slate-600 dark:text-slate-400">
                <th className="py-3 px-4 text-right font-semibold">التاريخ</th>
                <th className="py-3 px-4 text-right font-semibold">المستودع</th>
                <th className="py-3 px-4 text-right font-semibold">الكرت</th>
                <th className="py-3 px-4 text-right font-semibold">الحركة</th>
                <th className="py-3 px-4 text-left font-semibold">الكمية</th>
                <th className="py-3 px-4 text-left font-semibold">الرصيد بعد</th>
                <th className="py-3 px-4 text-right font-semibold">ملاحظات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {movements.map((m) => (
                <tr key={m.id}>
                  <td className="py-2.5 px-4 font-mono-num text-xs">{m.movement_date}</td>
                  <td className="py-2.5 px-4">{m.warehouse_name}</td>
                  <td className="py-2.5 px-4">{m.card_name}</td>
                  <td className="py-2.5 px-4 text-xs">{m.movement_type}</td>
                  <td className={`py-2.5 px-4 text-left font-mono-num font-semibold ${m.quantity >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
                    {m.quantity > 0 ? `+${m.quantity}` : m.quantity}
                  </td>
                  <td className="py-2.5 px-4 text-left font-mono-num">{m.balance_after}</td>
                  <td className="py-2.5 px-4 text-xs text-slate-500">{m.notes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'stocktakes' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-xs text-slate-600 dark:text-slate-400">
                <th className="py-3 px-4 text-right font-semibold">التاريخ</th>
                <th className="py-3 px-4 text-right font-semibold">المستودع</th>
                <th className="py-3 px-4 text-right font-semibold">نوع الكرت</th>
                <th className="py-3 px-4 text-left font-semibold">الرصيد الدفتري</th>
                <th className="py-3 px-4 text-left font-semibold">الرصيد الفعلي</th>
                <th className="py-3 px-4 text-left font-semibold">الفرق</th>
                <th className="py-3 px-4 text-right font-semibold">سبب الفرق</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {stocktakes.map((st) => (
                <tr key={st.id}>
                  <td className="py-2.5 px-4 font-mono-num text-xs">{st.stocktake_date}</td>
                  <td className="py-2.5 px-4">{st.warehouse_name}</td>
                  <td className="py-2.5 px-4">{st.card_name}</td>
                  <td className="py-2.5 px-4 text-left font-mono-num">{st.book_qty}</td>
                  <td className="py-2.5 px-4 text-left font-mono-num">{st.actual_qty}</td>
                  <td className={`py-2.5 px-4 text-left font-mono-num font-bold ${st.difference < 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
                    {st.difference > 0 ? `+${st.difference}` : st.difference}
                  </td>
                  <td className="py-2.5 px-4 text-xs">{st.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'warehouses' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {warehouses.map((w) => (
            <div key={w.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <div className="font-bold text-slate-900 dark:text-slate-100">{w.name}</div>
              <div className="mt-1 text-xs text-slate-500">{w.location || 'بدون موقع محدد'} · {w.is_main ? 'مستودع رئيسي' : 'مستودع فرعي'}</div>
            </div>
          ))}
        </div>
      )}

      {/* Modals */}
      <Modal open={openTypeModal} onClose={() => setOpenTypeModal(false)} title="تعريف نوع كرت مطبوع" size="md">
        <form onSubmit={submitType} className="space-y-4">
          <Field label="اسم الكرت" required>
            <input type="text" required value={typeForm.name} onChange={(e) => setTypeForm({ ...typeForm, name: e.target.value })} placeholder="مثال: كرت مطبوع فئة 500" className={inputClass} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="القيمة الاسمية">
              <input type="number" value={typeForm.faceValue} onChange={(e) => setTypeForm({ ...typeForm, faceValue: Number(e.target.value) })} className={inputClass} />
            </Field>
            <Field label="الفئة">
              <input type="text" value={typeForm.category} onChange={(e) => setTypeForm({ ...typeForm, category: e.target.value })} className={inputClass} />
            </Field>
            <Field label="سعر البيع">
              <input type="number" value={typeForm.salePrice} onChange={(e) => setTypeForm({ ...typeForm, salePrice: Number(e.target.value) })} className={inputClass} />
            </Field>
            <Field label="تكلفة الطباعة / الشراء">
              <input type="number" value={typeForm.unitCost} onChange={(e) => setTypeForm({ ...typeForm, unitCost: Number(e.target.value) })} className={inputClass} />
            </Field>
            <Field label="الحد الأدنى للتنبيه">
              <input type="number" value={typeForm.minStock} onChange={(e) => setTypeForm({ ...typeForm, minStock: Number(e.target.value) })} className={inputClass} />
            </Field>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setOpenTypeModal(false)} className={btnSecondary}>إلغاء</button>
            <button type="submit" className={btnPrimary}>حفظ</button>
          </div>
        </form>
      </Modal>

      <Modal open={openWhModal} onClose={() => setOpenWhModal(false)} title="إضافة مستودع جديد" size="md">
        <form onSubmit={submitWarehouse} className="space-y-4">
          <Field label="اسم المستودع" required>
            <input type="text" required value={whForm.name} onChange={(e) => setWhForm({ ...whForm, name: e.target.value })} className={inputClass} />
          </Field>
          <Field label="الموقع">
            <input type="text" value={whForm.location} onChange={(e) => setWhForm({ ...whForm, location: e.target.value })} className={inputClass} />
          </Field>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setOpenWhModal(false)} className={btnSecondary}>إلغاء</button>
            <button type="submit" className={btnPrimary}>إنشاء</button>
          </div>
        </form>
      </Modal>

      <Modal open={openMoveModal} onClose={() => setOpenMoveModal(false)} title="استلام أو صرف كروت مطبوعة" size="md">
        <form onSubmit={submitMovement} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="العملية">
              <select value={moveForm.action} onChange={(e) => setMoveForm({ ...moveForm, action: e.target.value as 'RECEIVE' | 'ISSUE' })} className={inputClass}>
                <option value="RECEIVE">استلام مخزني</option>
                <option value="ISSUE">صرف مخزني</option>
              </select>
            </Field>
            <Field label="المستودع" required>
              <select required value={moveForm.warehouseId} onChange={(e) => setMoveForm({ ...moveForm, warehouseId: e.target.value })} className={inputClass}>
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="نوع الكرت" required>
              <select required value={moveForm.printedCardTypeId} onChange={(e) => setMoveForm({ ...moveForm, printedCardTypeId: e.target.value })} className={inputClass}>
                {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </Field>
            <Field label="الكمية" required>
              <input type="number" min="1" required value={moveForm.quantity} onChange={(e) => setMoveForm({ ...moveForm, quantity: Number(e.target.value) })} className={inputClass} />
            </Field>
          </div>
          <Field label="ملاحظات">
            <input type="text" value={moveForm.notes} onChange={(e) => setMoveForm({ ...moveForm, notes: e.target.value })} className={inputClass} />
          </Field>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setOpenMoveModal(false)} className={btnSecondary}>إلغاء</button>
            <button type="submit" className={btnPrimary}>تسجيل الحركة</button>
          </div>
        </form>
      </Modal>

      <Modal open={openTransferModal} onClose={() => setOpenTransferModal(false)} title="تحويل كروت بين المستودعات" size="md">
        <form onSubmit={submitTransfer} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="من مستودع" required>
              <select required value={trForm.fromWarehouseId} onChange={(e) => setTrForm({ ...trForm, fromWarehouseId: e.target.value })} className={inputClass}>
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </Field>
            <Field label="إلى مستودع" required>
              <select required value={trForm.toWarehouseId} onChange={(e) => setTrForm({ ...trForm, toWarehouseId: e.target.value })} className={inputClass}>
                <option value="">اختر مستودع الوجهة...</option>
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="نوع الكرت" required>
              <select required value={trForm.printedCardTypeId} onChange={(e) => setTrForm({ ...trForm, printedCardTypeId: e.target.value })} className={inputClass}>
                {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </Field>
            <Field label="الكمية المحولة" required>
              <input type="number" min="1" required value={trForm.quantity} onChange={(e) => setTrForm({ ...trForm, quantity: Number(e.target.value) })} className={inputClass} />
            </Field>
          </div>
          <Field label="ملاحظات">
            <input type="text" value={trForm.notes} onChange={(e) => setTrForm({ ...trForm, notes: e.target.value })} className={inputClass} />
          </Field>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setOpenTransferModal(false)} className={btnSecondary}>إلغاء</button>
            <button type="submit" className={btnPrimary}>تنفيذ التحويل</button>
          </div>
        </form>
      </Modal>

      <Modal open={openStocktakeModal} onClose={() => setOpenStocktakeModal(false)} title="جرد وتسوية الكروت المطبوعة" size="md">
        <form onSubmit={submitStocktake} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="المستودع" required>
              <select required value={stForm.warehouseId} onChange={(e) => setStForm({ ...stForm, warehouseId: e.target.value })} className={inputClass}>
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </Field>
            <Field label="نوع الكرت" required>
              <select required value={stForm.printedCardTypeId} onChange={(e) => setStForm({ ...stForm, printedCardTypeId: e.target.value })} className={inputClass}>
                {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </Field>
          </div>
          <Field label="الرصيد الفعلي المعدود" required>
            <input type="number" min="0" required value={stForm.actualQty} onChange={(e) => setStForm({ ...stForm, actualQty: Number(e.target.value) })} className={inputClass} />
          </Field>
          <Field label="سبب الفرق / التسوية" required>
            <input type="text" required value={stForm.reason} onChange={(e) => setStForm({ ...stForm, reason: e.target.value })} placeholder="مثال: جرد شهري دوري أو تلف كروت" className={inputClass} />
          </Field>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setOpenStocktakeModal(false)} className={btnSecondary}>إلغاء</button>
            <button type="submit" className={btnPrimary}>اعتماد الجرد والتسوية</button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
