import React, { useCallback, useEffect, useState } from 'react';
import { Ban, Download, Plus, Printer } from 'lucide-react';
import { apiRequest, exportToCsv, formatMoney, todayIso } from '../lib/api.ts';
import { EmptyState, Field, Modal, PageHeader, SegmentedTabs, btnDanger, btnPrimary, btnSecondary, inputClass } from '../components/UI.tsx';
import type { AppPageProps } from './DashboardPage.tsx';

// ========================= EXPENSES PAGE =========================

interface ExpenseRow {
  id: number;
  expense_no: string;
  expense_date: string;
  category_name: string;
  account_code: string;
  treasury_name: string;
  amount: number;
  reference_no: string;
  notes: string;
  status: string;
}

export const ExpensesPage: React.FC<AppPageProps> = ({ settings, onNotify, onPrint }) => {
  const sym = settings.currency_symbol || 'ر.ي';
  const [expenses, setExpenses] = useState<ExpenseRow[]>([]);
  const [categories, setCategories] = useState<Array<{ id: number; name: string }>>([]);
  const [treasuries, setTreasuries] = useState<Array<{ id: number; name: string; current_balance: number }>>([]);

  const [openCreate, setOpenCreate] = useState(false);
  const [openCat, setOpenCat] = useState(false);
  const [catName, setCatName] = useState('');
  const [cancelTarget, setCancelTarget] = useState<ExpenseRow | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  const [form, setForm] = useState({
    categoryId: '',
    treasuryId: '',
    amount: 0,
    expenseDate: todayIso(),
    referenceNo: '',
    notes: '',
  });

  const load = useCallback(async () => {
    try {
      const [ex, cats, trs] = await Promise.all([
        apiRequest<ExpenseRow[]>('/api/expenses'),
        apiRequest<Array<{ id: number; name: string }>>('/api/expense-categories'),
        apiRequest<Array<{ id: number; name: string; current_balance: number }>>('/api/treasuries'),
      ]);
      setExpenses(ex);
      setCategories(cats);
      setTreasuries(trs);
      if (cats.length) setForm((p) => (p.categoryId ? p : { ...p, categoryId: String(cats[0].id) }));
      if (trs.length) setForm((p) => (p.treasuryId ? p : { ...p, treasuryId: String(trs[0].id) }));
    } catch (e: unknown) {
      onNotify('error', (e as Error).message);
    }
  }, [onNotify]);

  useEffect(() => {
    load();
  }, [load]);

  const submitExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/expenses', {
        method: 'POST',
        body: { ...form, categoryId: Number(form.categoryId), treasuryId: Number(form.treasuryId), amount: Number(form.amount) },
      });
      onNotify('success', 'تم تسجيل المصروف وترحيل قيده بنجاح.');
      setOpenCreate(false);
      setForm((p) => ({ ...p, amount: 0, referenceNo: '', notes: '' }));
      await load();
    } catch (err: unknown) {
      onNotify('error', (err as Error).message);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="المصروفات التشغيلية"
        subtitle="إدارة مصروفات الكهرباء، الإيجار، الصيانة، الأجور، والتصنيفات المخصصة مع ربط مباشر بالصناديق والمحاسبة"
        actions={
          <>
            <button type="button" onClick={() => setOpenCreate(true)} className={btnPrimary}>
              <Plus className="w-4 h-4" />
              تسجيل مصروف
            </button>
            <button type="button" onClick={() => setOpenCat(true)} className={btnSecondary}>
              تصنيف مخصص
            </button>
            <button
              type="button"
              onClick={() =>
                exportToCsv(
                  'expenses',
                  [
                    { key: 'expense_no', label: 'الرقم' },
                    { key: 'expense_date', label: 'التاريخ' },
                    { key: 'category_name', label: 'التصنيف' },
                    { key: 'treasury_name', label: 'الصندوق' },
                    { key: 'amount', label: 'المبلغ' },
                    { key: 'notes', label: 'ملاحظات' },
                  ],
                  expenses as unknown as Array<Record<string, unknown>>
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

      {expenses.length === 0 ? (
        <EmptyState
          title="لا توجد مصروفات مسجلة"
          description="سجل مصروفات الشبكة التشغيلية ليتم خصمها بدقة في قائمة الدخل وأرصدة الصناديق."
          action={
            <button type="button" onClick={() => setOpenCreate(true)} className={btnPrimary}>
              تسجيل أول مصروف
            </button>
          }
        />
      ) : (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-xs text-slate-600 dark:text-slate-400">
                <th className="py-3 px-4 text-right font-semibold">الرقم</th>
                <th className="py-3 px-4 text-right font-semibold">التاريخ</th>
                <th className="py-3 px-4 text-right font-semibold">التصنيف</th>
                <th className="py-3 px-4 text-right font-semibold">الصندوق</th>
                <th className="py-3 px-4 text-left font-semibold">المبلغ</th>
                <th className="py-3 px-4 text-right font-semibold">ملاحظات</th>
                <th className="py-3 px-4 text-right font-semibold">الحالة</th>
                <th className="py-3 px-4 text-center font-semibold">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {expenses.map((e) => (
                <tr key={e.id}>
                  <td className="py-3 px-4 font-mono-num font-semibold">{e.expense_no}</td>
                  <td className="py-3 px-4 font-mono-num text-xs">{e.expense_date}</td>
                  <td className="py-3 px-4 font-medium">{e.category_name}</td>
                  <td className="py-3 px-4 text-xs">{e.treasury_name}</td>
                  <td className="py-3 px-4 text-left font-mono-num font-bold text-rose-700 dark:text-rose-400">{formatMoney(e.amount, sym)}</td>
                  <td className="py-3 px-4 text-xs text-slate-500">{e.notes || '—'}</td>
                  <td className="py-3 px-4 text-xs">{e.status === 'POSTED' ? 'مرحل' : 'ملغى'}</td>
                  <td className="py-3 px-4">
                    <div className="flex items-center justify-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          onPrint({
                            title: 'سند مصروف تشغيلي',
                            docNo: e.expense_no,
                            date: e.expense_date,
                            columns: [
                              { key: 'category_name', label: 'التصنيف' },
                              { key: 'treasury_name', label: 'الصندوق' },
                              { key: 'notes', label: 'البيان' },
                              { key: 'amount', label: 'المبلغ', align: 'left', isMoney: true },
                            ],
                            rows: [e as unknown as Record<string, unknown>],
                            summaryRows: [{ label: 'إجمالي المصروف', value: e.amount, highlight: true }],
                            tafqeetValue: e.amount,
                            allow80mm: true,
                          })
                        }
                        className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Printer className="w-4 h-4" />
                      </button>
                      {e.status === 'POSTED' && (
                        <button type="button" onClick={() => setCancelTarget(e)} className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40">
                          <Ban className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={openCreate} onClose={() => setOpenCreate(false)} title="تسجيل مصروف تشغيلي" size="md">
        <form onSubmit={submitExpense} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="التصنيف" required>
              <select required value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })} className={inputClass}>
                {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
            <Field label="الصندوق الدافع" required>
              <select required value={form.treasuryId} onChange={(e) => setForm({ ...form, treasuryId: e.target.value })} className={inputClass}>
                {treasuries.map((t) => <option key={t.id} value={t.id}>{t.name} ({formatMoney(t.current_balance)})</option>)}
              </select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="المبلغ" required>
              <input type="number" min="0.01" step="any" required value={form.amount} onChange={(e) => setForm({ ...form, amount: Number(e.target.value) })} className={inputClass} />
            </Field>
            <Field label="التاريخ" required>
              <input type="date" required value={form.expenseDate} onChange={(e) => setForm({ ...form, expenseDate: e.target.value })} className={inputClass} />
            </Field>
          </div>
          <Field label="رقم المرجع">
            <input type="text" value={form.referenceNo} onChange={(e) => setForm({ ...form, referenceNo: e.target.value })} className={inputClass} />
          </Field>
          <Field label="البيان / الملاحظات">
            <input type="text" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className={inputClass} />
          </Field>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setOpenCreate(false)} className={btnSecondary}>إلغاء</button>
            <button type="submit" className={btnPrimary}>حفظ وترحيل</button>
          </div>
        </form>
      </Modal>

      <Modal open={openCat} onClose={() => setOpenCat(false)} title="إضافة تصنيف مصروف مخصص" size="md">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await apiRequest('/api/expense-categories', { method: 'POST', body: { name: catName } });
              onNotify('success', 'تم إضافة التصنيف بنجاح.');
              setCatName('');
              setOpenCat(false);
              await load();
            } catch (err: unknown) {
              onNotify('error', (err as Error).message);
            }
          }}
          className="space-y-4"
        >
          <Field label="اسم التصنيف" required>
            <input type="text" required value={catName} onChange={(e) => setCatName(e.target.value)} placeholder="مثال: وقود مولدات" className={inputClass} />
          </Field>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setOpenCat(false)} className={btnSecondary}>إلغاء</button>
            <button type="submit" className={btnPrimary}>إضافة</button>
          </div>
        </form>
      </Modal>

      <Modal open={!!cancelTarget} onClose={() => setCancelTarget(null)} title={`إلغاء المصروف ${cancelTarget?.expense_no || ''}`} size="md">
        <div className="space-y-4">
          <Field label="سبب الإلغاء" required>
            <input type="text" value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} className={inputClass} />
          </Field>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCancelTarget(null)} className={btnSecondary}>تراجع</button>
            <button
              type="button"
              disabled={!cancelReason.trim()}
              onClick={async () => {
                if (!cancelTarget) return;
                try {
                  await apiRequest(`/api/expenses/${cancelTarget.id}/cancel`, { method: 'POST', body: { reason: cancelReason } });
                  onNotify('success', 'تم إلغاء المصروف وعكس أثره.');
                  setCancelTarget(null);
                  setCancelReason('');
                  await load();
                } catch (err: unknown) {
                  onNotify('error', (err as Error).message);
                }
              }}
              className={btnDanger}
            >
              تأكيد الإلغاء
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};

// ========================= RETURNS PAGE =========================

export const ReturnsPage: React.FC<AppPageProps> = ({ settings, onNotify, onPrint }) => {
  const sym = settings.currency_symbol || 'ر.ي';
  const [returns, setReturns] = useState<Array<{ id: number; return_no: string; return_type: string; return_date: string; customer_name: string | null; supplier_name: string | null; settlement_type: string; total_amount: number; notes: string; items: Array<{ description: string; quantity: number; unit_price: number; line_total: number }> }>>([]);
  const [salesInvoices, setSalesInvoices] = useState<Array<{ id: number; invoice_no: string; customer_name: string | null; items: Array<{ id: number; card_type_name: string; quantity: number; unit_price: number }> }>>([]);
  const [purchaseInvoices, setPurchaseInvoices] = useState<Array<{ id: number; invoice_no: string; supplier_name: string; items: Array<{ id: number; description: string; quantity: number; unit_cost: number }> }>>([]);
  const [treasuries, setTreasuries] = useState<Array<{ id: number; name: string }>>([]);

  const [openModal, setOpenModal] = useState(false);
  const [retType, setRetType] = useState<'SALES_RETURN' | 'PURCHASE_RETURN'>('SALES_RETURN');
  const [selectedInvId, setSelectedInvId] = useState('');
  const [settlementType, setSettlementType] = useState<'CASH' | 'CREDIT'>('CREDIT');
  const [treasuryId, setTreasuryId] = useState('');
  const [returnQtys, setReturnQtys] = useState<Record<number, number>>({});
  const [notes, setNotes] = useState('');

  const load = useCallback(async () => {
    try {
      const [r, s, p, t] = await Promise.all([
        apiRequest<typeof returns>('/api/returns'),
        apiRequest<typeof salesInvoices>('/api/sales?status=POSTED'),
        apiRequest<typeof purchaseInvoices>('/api/purchases?status=POSTED'),
        apiRequest<typeof treasuries>('/api/treasuries'),
      ]);
      setReturns(r);
      setSalesInvoices(s);
      setPurchaseInvoices(p);
      setTreasuries(t);
      if (t.length && !treasuryId) setTreasuryId(String(t[0].id));
    } catch (e: unknown) {
      onNotify('error', (e as Error).message);
    }
  }, [onNotify, treasuryId]);

  useEffect(() => {
    load();
  }, [load]);

  const activeInv =
    retType === 'SALES_RETURN'
      ? salesInvoices.find((i) => String(i.id) === selectedInvId)
      : purchaseInvoices.find((i) => String(i.id) === selectedInvId);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const items = Object.entries(returnQtys)
      .filter(([, q]) => Number(q) > 0)
      .map(([id, q]) => ({ originalItemId: Number(id), quantity: Number(q) }));
    if (!items.length) {
      onNotify('error', 'يرجى تحديد كمية مرتجعة لصنف واحد على الأقل.');
      return;
    }
    try {
      const endpoint = retType === 'SALES_RETURN' ? '/api/returns/sales' : '/api/returns/purchases';
      await apiRequest(endpoint, {
        method: 'POST',
        body: {
          originalInvoiceId: Number(selectedInvId),
          settlementType,
          treasuryId: settlementType === 'CASH' ? Number(treasuryId) : null,
          items,
          notes,
        },
      });
      onNotify('success', 'تم تسجيل المرتجع ومعالجة المخزون والحسابات والقيود بنجاح.');
      setOpenModal(false);
      setReturnQtys({});
      setNotes('');
      await load();
    } catch (err: unknown) {
      onNotify('error', (err as Error).message);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="المرتجعات (مبيعات ومشتريات)"
        subtitle="وحدة مرتجعات مستقلة مرتبطة بالفواتير الأصلية مع منع تكرار الإرجاع ومعالجة كاملة للمخزون والحسابات"
        actions={
          <button
            type="button"
            onClick={() => {
              setSelectedInvId('');
              setReturnQtys({});
              setOpenModal(true);
            }}
            className={btnPrimary}
          >
            <Plus className="w-4 h-4" />
            تسجيل مرتجع جديد
          </button>
        }
      />

      {returns.length === 0 ? (
        <EmptyState title="لا توجد مرتجعات مسجلة" description="يمكنك تسجيل مرتجع بيع أو شراء (كلي أو جزئي، نقدي أو آجل) دون تعديل صامت على الفاتورة الأصلية." />
      ) : (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-xs text-slate-600 dark:text-slate-400">
                <th className="py-3 px-4 text-right font-semibold">رقم المرتجع</th>
                <th className="py-3 px-4 text-right font-semibold">النوع</th>
                <th className="py-3 px-4 text-right font-semibold">التاريخ</th>
                <th className="py-3 px-4 text-right font-semibold">الجهة</th>
                <th className="py-3 px-4 text-right font-semibold">التسوية</th>
                <th className="py-3 px-4 text-left font-semibold">الإجمالي</th>
                <th className="py-3 px-4 text-center font-semibold">طباعة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {returns.map((r) => (
                <tr key={r.id}>
                  <td className="py-3 px-4 font-mono-num font-semibold">{r.return_no}</td>
                  <td className="py-3 px-4 text-xs font-medium">{r.return_type === 'SALES_RETURN' ? 'مرتجع بيع' : 'مرتجع شراء'}</td>
                  <td className="py-3 px-4 font-mono-num text-xs">{r.return_date}</td>
                  <td className="py-3 px-4">{r.customer_name || r.supplier_name || 'نقدي'}</td>
                  <td className="py-3 px-4 text-xs">{r.settlement_type === 'CASH' ? 'نقدي' : 'آجل على الحساب'}</td>
                  <td className="py-3 px-4 text-left font-mono-num font-bold">{formatMoney(r.total_amount, sym)}</td>
                  <td className="py-3 px-4 text-center">
                    <button
                      type="button"
                      onClick={() =>
                        onPrint({
                          title: r.return_type === 'SALES_RETURN' ? 'إشعار مرتجع مبيعات' : 'إشعار مرتجع مشتريات',
                          docNo: r.return_no,
                          date: r.return_date,
                          partyName: r.customer_name || r.supplier_name || 'عميل نقدي',
                          columns: [
                            { key: 'description', label: 'الصنف' },
                            { key: 'quantity', label: 'الكمية', align: 'center' },
                            { key: 'unit_price', label: 'السعر', align: 'left', isMoney: true },
                            { key: 'line_total', label: 'الإجمالي', align: 'left', isMoney: true },
                          ],
                          rows: r.items as unknown as Array<Record<string, unknown>>,
                          summaryRows: [{ label: 'إجمالي المرتجع', value: r.total_amount, highlight: true }],
                          tafqeetValue: r.total_amount,
                        })
                      }
                      className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <Printer className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={openModal} onClose={() => setOpenModal(false)} title="تسجيل مرتجع مستقل" size="lg">
        <form onSubmit={handleSubmit} className="space-y-4">
          <SegmentedTabs
            active={retType}
            onChange={(v) => {
              setRetType(v as 'SALES_RETURN' | 'PURCHASE_RETURN');
              setSelectedInvId('');
              setReturnQtys({});
            }}
            tabs={[
              { id: 'SALES_RETURN', label: 'مرتجع بيع' },
              { id: 'PURCHASE_RETURN', label: 'مرتجع شراء' },
            ]}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="الفاتورة الأصلية" required>
              <select
                required
                value={selectedInvId}
                onChange={(e) => {
                  setSelectedInvId(e.target.value);
                  setReturnQtys({});
                }}
                className={inputClass}
              >
                <option value="">اختر الفاتورة...</option>
                {retType === 'SALES_RETURN'
                  ? salesInvoices.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.invoice_no} — {i.customer_name || 'عميل نقدي'}
                      </option>
                    ))
                  : purchaseInvoices.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.invoice_no} — {i.supplier_name}
                      </option>
                    ))}
              </select>
            </Field>
            <Field label="طريقة تسوية المرتجع">
              <select value={settlementType} onChange={(e) => setSettlementType(e.target.value as 'CASH' | 'CREDIT')} className={inputClass}>
                <option value="CREDIT">آجل (تخفيض رصيد الحساب)</option>
                <option value="CASH">نقدي (من/إلى الصندوق)</option>
              </select>
            </Field>
          </div>

          {settlementType === 'CASH' && (
            <Field label="الصندوق" required>
              <select required value={treasuryId} onChange={(e) => setTreasuryId(e.target.value)} className={inputClass}>
                {treasuries.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </Field>
          )}

          {activeInv && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 divide-y divide-slate-200 dark:divide-slate-800">
              {activeInv.items.map((it) => {
                const label = 'card_type_name' in it ? it.card_type_name : it.description;
                return (
                  <div key={it.id} className="p-3 flex items-center justify-between gap-3 text-sm">
                    <div>
                      <div className="font-semibold">{label}</div>
                      <div className="text-xs text-slate-500">الكمية الأصلية: {it.quantity}</div>
                    </div>
                    <input
                      type="number"
                      min="0"
                      max={it.quantity}
                      step="any"
                      placeholder="كمية المرتجع"
                      value={returnQtys[it.id] ?? ''}
                      onChange={(e) => setReturnQtys((p) => ({ ...p, [it.id]: Number(e.target.value) }))}
                      className={`${inputClass} !w-36`}
                    />
                  </div>
                );
              })}
            </div>
          )}

          <Field label="ملاحظات">
            <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)} className={inputClass} />
          </Field>

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setOpenModal(false)} className={btnSecondary}>إلغاء</button>
            <button type="submit" className={btnPrimary}>ترحيل المرتجع</button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
