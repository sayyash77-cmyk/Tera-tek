import React, { useCallback, useEffect, useState } from 'react';
import { Ban, Download, Edit3, Plus, Printer, Search, Trash2 } from 'lucide-react';
import { apiRequest, exportToCsv, formatMoney, formatQty, todayIso } from '../lib/api.ts';
import {
  EmptyState,
  Field,
  Modal,
  PageHeader,
  SegmentedTabs,
  btnDanger,
  btnPrimary,
  btnSecondary,
  inputClass,
} from '../components/UI.tsx';
import type { AppPageProps } from './DashboardPage.tsx';

interface CardType {
  id: number;
  name: string;
  capacity_gb: number;
  sale_price: number;
  optional_fee: number;
  printed_card_type_id: number | null;
}

interface SalesLineForm {
  cardTypeId: number | '';
  quantity: number;
  unitPrice: number;
  lineDiscount: number;
  deductPrintedCard: boolean;
  printedCardTypeId: number | '';
  warehouseId: number | '';
}

interface SaleInvoice {
  id: number;
  invoice_no: string;
  invoice_date: string;
  customer_id: number | null;
  customer_name: string | null;
  customer_phone: string | null;
  sale_mode: 'QUICK' | 'MULTI' | 'DETAILED';
  subtotal: number;
  discount: number;
  total: number;
  paid_amount: number;
  remaining_amount: number;
  payment_type: 'CASH' | 'CREDIT' | 'PARTIAL';
  payment_method: string;
  treasury_id: number | null;
  treasury_name: string | null;
  notes: string;
  status: 'POSTED' | 'CANCELLED';
  cancel_reason: string;
  items: Array<{
    id: number;
    card_type_id: number;
    card_type_name: string;
    quantity: number;
    unit_price: number;
    line_discount: number;
    line_total: number;
    total_capacity_gb: number;
    deficit_gb: number;
    printed_card_type_id: number | null;
    warehouse_id: number | null;
  }>;
}

export const SalesPage: React.FC<AppPageProps> = ({ settings, onNotify, onPrint }) => {
  const sym = settings.currency_symbol || 'ر.ي';
  const [invoices, setInvoices] = useState<SaleInvoice[]>([]);
  const [customers, setCustomers] = useState<Array<{ id: number; name: string; balance: number; credit_limit: number }>>([]);
  const [cardTypes, setCardTypes] = useState<CardType[]>([]);
  const [printedTypes, setPrintedTypes] = useState<Array<{ id: number; name: string }>>([]);
  const [warehouses, setWarehouses] = useState<Array<{ id: number; name: string }>>([]);
  const [treasuries, setTreasuries] = useState<Array<{ id: number; name: string; current_balance: number }>>([]);
  const [capState, setCapState] = useState<{ availableGb: number; deficitGb: number }>({ availableGb: 0, deficitGb: 0 });

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [openCreate, setOpenCreate] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editReason, setEditReason] = useState('');
  const [cancelTarget, setCancelTarget] = useState<SaleInvoice | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Invoice form state
  const [saleMode, setSaleMode] = useState<'QUICK' | 'MULTI' | 'DETAILED'>('MULTI');
  const [invoiceDate, setInvoiceDate] = useState(todayIso());
  const [customerId, setCustomerId] = useState<number | ''>('');
  const [treasuryId, setTreasuryId] = useState<number | ''>('');
  const [paymentMethod, setPaymentMethod] = useState('نقدي');
  const [invoiceDiscount, setInvoiceDiscount] = useState(0);
  const [paidAmount, setPaidAmount] = useState<string>('');
  const [autoFullPay, setAutoFullPay] = useState(true);
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<SalesLineForm[]>([
    { cardTypeId: '', quantity: 1, unitPrice: 0, lineDiscount: 0, deductPrintedCard: false, printedCardTypeId: '', warehouseId: '' },
  ]);

  const loadAll = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (search) qs.set('search', search);
      if (statusFilter) qs.set('status', statusFilter);
      const [invs, custs, cts, ptypes, whs, trs, cap] = await Promise.all([
        apiRequest<SaleInvoice[]>(`/api/sales?${qs.toString()}`),
        apiRequest<Array<{ id: number; name: string; balance: number; credit_limit: number }>>('/api/customers'),
        apiRequest<CardType[]>('/api/card-types'),
        apiRequest<Array<{ id: number; name: string }>>('/api/printed-cards/types'),
        apiRequest<Array<{ id: number; name: string }>>('/api/warehouses'),
        apiRequest<Array<{ id: number; name: string; current_balance: number }>>('/api/treasuries'),
        apiRequest<{ availableGb: number; deficitGb: number }>('/api/capacity/state'),
      ]);
      setInvoices(invs);
      setCustomers(custs);
      setCardTypes(cts);
      setPrintedTypes(ptypes);
      setWarehouses(whs);
      setTreasuries(trs);
      setCapState(cap);
      if (trs.length > 0 && treasuryId === '') setTreasuryId(trs[0].id);
    } catch (e: unknown) {
      onNotify('error', (e as Error).message);
    }
  }, [search, statusFilter, onNotify, treasuryId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const subtotal = lines.reduce((sum, l) => sum + Math.max(0, l.quantity * l.unitPrice - l.lineDiscount), 0);
  const netTotal = Math.max(0, subtotal - invoiceDiscount);
  const effectivePaid = autoFullPay ? netTotal : Number(paidAmount || 0);
  const remaining = Math.max(0, netTotal - effectivePaid);
  const totalReqGb = lines.reduce((sum, l) => {
    const ct = cardTypes.find((c) => c.id === l.cardTypeId);
    return sum + (ct ? ct.capacity_gb * l.quantity : 0);
  }, 0);

  const resetForm = () => {
    setEditingId(null);
    setEditReason('');
    setSaleMode('MULTI');
    setInvoiceDate(todayIso());
    setCustomerId('');
    setInvoiceDiscount(0);
    setAutoFullPay(true);
    setPaidAmount('');
    setNotes('');
    setLines([
      {
        cardTypeId: cardTypes[0]?.id ?? '',
        quantity: 1,
        unitPrice: cardTypes[0] ? cardTypes[0].sale_price + cardTypes[0].optional_fee : 0,
        lineDiscount: 0,
        deductPrintedCard: false,
        printedCardTypeId: '',
        warehouseId: warehouses[0]?.id ?? '',
      },
    ]);
  };

  const openNewSale = (mode: 'QUICK' | 'MULTI' | 'DETAILED' = 'MULTI') => {
    resetForm();
    setSaleMode(mode);
    setOpenCreate(true);
  };

  const openEditSale = (inv: SaleInvoice) => {
    setEditingId(inv.id);
    setEditReason('');
    setSaleMode(inv.sale_mode);
    setInvoiceDate(inv.invoice_date);
    setCustomerId(inv.customer_id ?? '');
    setTreasuryId(inv.treasury_id ?? treasuries[0]?.id ?? '');
    setPaymentMethod(inv.payment_method);
    setInvoiceDiscount(inv.discount);
    setAutoFullPay(false);
    setPaidAmount(String(inv.paid_amount));
    setNotes(inv.notes);
    setLines(
      inv.items.map((it) => ({
        cardTypeId: it.card_type_id,
        quantity: it.quantity,
        unitPrice: it.unit_price,
        lineDiscount: it.line_discount,
        deductPrintedCard: Boolean(it.printed_card_type_id && it.warehouse_id),
        printedCardTypeId: it.printed_card_type_id ?? '',
        warehouseId: it.warehouse_id ?? warehouses[0]?.id ?? '',
      }))
    );
    setOpenCreate(true);
  };

  const updateLine = (idx: number, patch: Partial<SalesLineForm>) => {
    setLines((prev) =>
      prev.map((l, i) => {
        if (i !== idx) return l;
        const next = { ...l, ...patch };
        if (patch.cardTypeId !== undefined) {
          const ct = cardTypes.find((c) => c.id === Number(patch.cardTypeId));
          if (ct) {
            next.unitPrice = ct.sale_price + ct.optional_fee;
            if (ct.printed_card_type_id) next.printedCardTypeId = ct.printed_card_type_id;
          }
        }
        return next;
      })
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const payload = {
        customerId: customerId === '' ? null : Number(customerId),
        saleMode,
        invoiceDate,
        discount: Number(invoiceDiscount || 0),
        paidAmount: effectivePaid,
        paymentMethod,
        treasuryId: effectivePaid > 0 ? Number(treasuryId) : null,
        notes,
        items: lines.map((l) => ({
          cardTypeId: Number(l.cardTypeId),
          quantity: Number(l.quantity),
          unitPrice: Number(l.unitPrice),
          lineDiscount: Number(l.lineDiscount || 0),
          printedCardTypeId: l.deductPrintedCard && l.printedCardTypeId ? Number(l.printedCardTypeId) : null,
          warehouseId: l.deductPrintedCard && l.warehouseId ? Number(l.warehouseId) : null,
        })),
      };

      if (editingId) {
        await apiRequest(`/api/sales/${editingId}`, {
          method: 'PUT',
          body: { revised: payload, reason: editReason || 'تعديل بيانات الفاتورة' },
        });
        onNotify('success', 'تم تعديل الفاتورة وإعادة ترحيل آثارها المحاسبية والمخزنية بنجاح.');
      } else {
        await apiRequest('/api/sales', { method: 'POST', body: payload });
        onNotify('success', 'تم ترحيل فاتورة البيع وتحديث المخزون والحسابات بنجاح.');
      }
      setOpenCreate(false);
      await loadAll();
    } catch (err: unknown) {
      onNotify('error', (err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelInvoice = async () => {
    if (!cancelTarget) return;
    setSubmitting(true);
    try {
      await apiRequest(`/api/sales/${cancelTarget.id}/cancel`, {
        method: 'POST',
        body: { reason: cancelReason },
      });
      onNotify('success', `تم إلغاء الفاتورة ${cancelTarget.invoice_no} وعكس قيودها ومخزونها بنجاح.`);
      setCancelTarget(null);
      setCancelReason('');
      await loadAll();
    } catch (err: unknown) {
      onNotify('error', (err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const triggerPrintInvoice = (inv: SaleInvoice) => {
    onPrint({
      title: inv.status === 'CANCELLED' ? 'فاتورة بيع (ملغاة)' : 'فاتورة مبيعات',
      docNo: inv.invoice_no,
      date: inv.invoice_date,
      partyLabel: 'العميل',
      partyName: inv.customer_name || 'عميل نقدي',
      partyPhone: inv.customer_phone || undefined,
      columns: [
        { key: 'card_type_name', label: 'الصنف / البطاقة' },
        { key: 'quantity', label: 'الكمية', align: 'center' },
        { key: 'unit_price', label: 'سعر الوحدة', align: 'left', isMoney: true },
        { key: 'line_discount', label: 'الخصم', align: 'left', isMoney: true },
        { key: 'line_total', label: 'الإجمالي', align: 'left', isMoney: true },
      ],
      rows: inv.items,
      summaryRows: [
        { label: 'الإجمالي قبل الخصم', value: inv.subtotal },
        ...(inv.discount > 0 ? [{ label: 'خصم الفاتورة', value: inv.discount }] : []),
        { label: 'صافي الفاتورة', value: inv.total, highlight: true },
        { label: 'المدفوع', value: inv.paid_amount },
        { label: 'المتبقي', value: inv.remaining_amount },
      ],
      tafqeetValue: inv.total,
      notes: inv.notes,
      allow80mm: true,
    });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="المبيعات وفواتير البطاقات"
        subtitle={`السعة الرقمية المتاحة حالياً: ${formatQty(capState.availableGb)} GB${capState.deficitGb > 0 ? ` · عجز قائم: ${formatQty(capState.deficitGb)} GB` : ''}`}
        actions={
          <>
            <button type="button" onClick={() => openNewSale('QUICK')} className={btnSecondary}>
              بيع سريع
            </button>
            <button type="button" onClick={() => openNewSale('MULTI')} className={btnPrimary}>
              <Plus className="w-4 h-4" />
              فاتورة بيع جديدة
            </button>
            <button
              type="button"
              onClick={() =>
                exportToCsv(
                  'sales-invoices',
                  [
                    { key: 'invoice_no', label: 'رقم الفاتورة' },
                    { key: 'invoice_date', label: 'التاريخ' },
                    { key: 'customer_name', label: 'العميل' },
                    { key: 'total', label: 'الإجمالي' },
                    { key: 'paid_amount', label: 'المدفوع' },
                    { key: 'remaining_amount', label: 'المتبقي' },
                    { key: 'status', label: 'الحالة' },
                  ],
                  invoices.map((i) => ({ ...i, customer_name: i.customer_name || 'عميل نقدي' }))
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

      {/* Search & Status Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="بحث برقم الفاتورة أو اسم العميل..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className={`${inputClass} pr-9`}
          />
        </div>
        <SegmentedTabs
          active={statusFilter}
          onChange={setStatusFilter}
          tabs={[
            { id: '', label: 'الكل' },
            { id: 'POSTED', label: 'المرحّلة' },
            { id: 'CANCELLED', label: 'الملغاة' },
          ]}
        />
      </div>

      {/* Invoices Table */}
      {invoices.length === 0 ? (
        <EmptyState
          title="لا توجد فواتير مبيعات"
          description="يمكنك إصدار فاتورة بيع سريع أو متعددة الأصناف (نقدي، آجل، أو جزئي) مع ربط مباشر بالمخزون والعملاء والمحاسبة."
          action={
            <button type="button" onClick={() => openNewSale('MULTI')} className={btnPrimary}>
              <Plus className="w-4 h-4" />
              إصدار أول فاتورة بيع
            </button>
          }
        />
      ) : (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-xs text-slate-600 dark:text-slate-400">
                <th className="py-3 px-4 text-right font-semibold">رقم الفاتورة</th>
                <th className="py-3 px-4 text-right font-semibold">التاريخ</th>
                <th className="py-3 px-4 text-right font-semibold">العميل</th>
                <th className="py-3 px-4 text-right font-semibold">السداد</th>
                <th className="py-3 px-4 text-left font-semibold">الإجمالي</th>
                <th className="py-3 px-4 text-left font-semibold">المدفوع</th>
                <th className="py-3 px-4 text-left font-semibold">المتبقي</th>
                <th className="py-3 px-4 text-right font-semibold">الحالة</th>
                <th className="py-3 px-4 text-center font-semibold">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {invoices.map((inv) => (
                <tr key={inv.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                  <td className="py-3 px-4 font-mono-num font-semibold text-slate-900 dark:text-slate-100">{inv.invoice_no}</td>
                  <td className="py-3 px-4 font-mono-num text-slate-600 dark:text-slate-400">{inv.invoice_date}</td>
                  <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100">{inv.customer_name || 'عميل نقدي'}</td>
                  <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-400">
                    {inv.payment_type === 'CASH' ? 'نقدي' : inv.payment_type === 'PARTIAL' ? 'جزئي' : 'آجل'} · {inv.payment_method}
                  </td>
                  <td className="py-3 px-4 text-left font-mono-num font-semibold">{formatMoney(inv.total, sym)}</td>
                  <td className="py-3 px-4 text-left font-mono-num text-emerald-700 dark:text-emerald-400">{formatMoney(inv.paid_amount, sym)}</td>
                  <td className="py-3 px-4 text-left font-mono-num text-amber-700 dark:text-amber-400">{formatMoney(inv.remaining_amount, sym)}</td>
                  <td className="py-3 px-4 text-xs">
                    {inv.status === 'POSTED' ? (
                      <span className="text-emerald-700 dark:text-emerald-400 font-medium">مرحّلة</span>
                    ) : (
                      <span className="text-rose-700 dark:text-rose-400 font-medium" title={inv.cancel_reason}>
                        ملغاة
                      </span>
                    )}
                  </td>
                  <td className="py-3 px-4">
                    <div className="flex items-center justify-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => triggerPrintInvoice(inv)}
                        title="طباعة / PDF"
                        className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Printer className="w-4 h-4" />
                      </button>
                      {inv.status === 'POSTED' && (
                        <>
                          <button
                            type="button"
                            onClick={() => openEditSale(inv)}
                            title="تعديل موثق للفاتورة"
                            className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setCancelTarget(inv)}
                            title="إلغاء عكسي موثق"
                            className="p-1.5 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                          >
                            <Ban className="w-4 h-4" />
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Create / Edit Sale Modal */}
      <Modal
        open={openCreate}
        onClose={() => setOpenCreate(false)}
        title={editingId ? 'تعديل موثق لفاتورة بيع' : saleMode === 'QUICK' ? 'بيع سريع' : 'إصدار فاتورة بيع جديدة'}
        size="xl"
      >
        {cardTypes.length === 0 ? (
          <div className="py-6 text-center text-sm text-slate-600 dark:text-slate-300">
            لا توجد أنواع بطاقات معرفة بعد. يرجى الانتقال إلى قسم <strong>بطاقات الإنترنت</strong> وإضافة نوع بطاقة واحد على الأقل قبل البيع.
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-5">
            {editingId && (
              <Field label="سبب التعديل (يُحفظ في سجل العمليات)" required>
                <input
                  type="text"
                  required
                  value={editReason}
                  onChange={(e) => setEditReason(e.target.value)}
                  placeholder="مثال: تعديل الكمية أو السعر بناءً على طلب العميل"
                  className={inputClass}
                />
              </Field>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <Field label="نمط البيع">
                <select value={saleMode} onChange={(e) => setSaleMode(e.target.value as 'QUICK' | 'MULTI' | 'DETAILED')} className={inputClass}>
                  <option value="QUICK">بيع سريع</option>
                  <option value="MULTI">بيع متعدد الأصناف</option>
                  <option value="DETAILED">بيع مفصل</option>
                </select>
              </Field>
              <Field label="تاريخ الفاتورة" required>
                <input type="date" required value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} className={inputClass} />
              </Field>
              <Field label="العميل" hint="مطلوب للبيع الآجل أو الجزئي">
                <select value={customerId} onChange={(e) => setCustomerId(e.target.value ? Number(e.target.value) : '')} className={inputClass}>
                  <option value="">عميل نقدي مباشر</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} (الرصيد: {formatMoney(c.balance)})
                    </option>
                  ))}
                </select>
              </Field>
            </div>

            {/* Line Items */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">أصناف الفاتورة</h3>
                <button
                  type="button"
                  onClick={() =>
                    setLines((prev) => [
                      ...prev,
                      {
                        cardTypeId: cardTypes[0]?.id ?? '',
                        quantity: 1,
                        unitPrice: cardTypes[0] ? cardTypes[0].sale_price + cardTypes[0].optional_fee : 0,
                        lineDiscount: 0,
                        deductPrintedCard: false,
                        printedCardTypeId: '',
                        warehouseId: warehouses[0]?.id ?? '',
                      },
                    ])
                  }
                  className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline inline-flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  إضافة سطر صنف
                </button>
              </div>

              <div className="space-y-3">
                {lines.map((line, idx) => (
                  <div key={idx} className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                      <div className="sm:col-span-4">
                        <Field label="نوع البطاقة" required>
                          <select
                            required
                            value={line.cardTypeId}
                            onChange={(e) => updateLine(idx, { cardTypeId: Number(e.target.value) })}
                            className={inputClass}
                          >
                            <option value="">اختر بطاقة...</option>
                            {cardTypes.map((ct) => (
                              <option key={ct.id} value={ct.id}>
                                {ct.name} ({ct.capacity_gb} GB)
                              </option>
                            ))}
                          </select>
                        </Field>
                      </div>
                      <div className="sm:col-span-2">
                        <Field label="الكمية" required>
                          <input
                            type="number"
                            min="0.01"
                            step="any"
                            required
                            value={line.quantity}
                            onChange={(e) => updateLine(idx, { quantity: Number(e.target.value) })}
                            className={inputClass}
                          />
                        </Field>
                      </div>
                      <div className="sm:col-span-2">
                        <Field label="سعر الوحدة" required>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            required
                            value={line.unitPrice}
                            onChange={(e) => updateLine(idx, { unitPrice: Number(e.target.value) })}
                            className={inputClass}
                          />
                        </Field>
                      </div>
                      <div className="sm:col-span-2">
                        <Field label="خصم السطر">
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={line.lineDiscount}
                            onChange={(e) => updateLine(idx, { lineDiscount: Number(e.target.value) })}
                            className={inputClass}
                          />
                        </Field>
                      </div>
                      <div className="sm:col-span-2 flex items-center justify-between gap-2 pb-1">
                        <div className="text-xs">
                          <span className="text-slate-500 block">الإجمالي</span>
                          <strong className="font-mono-num text-sm">
                            {formatMoney(Math.max(0, line.quantity * line.unitPrice - line.lineDiscount))}
                          </strong>
                        </div>
                        {lines.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                            className="p-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Explicit OPTIONAL Printed Card Deduction */}
                    {printedTypes.length > 0 && (
                      <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-3 text-xs">
                        <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={line.deductPrintedCard}
                            onChange={(e) => updateLine(idx, { deductPrintedCard: e.target.checked })}
                            className="rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                          />
                          خصم كرت مطبوع مادي اختياري لهذا السطر
                        </label>
                        {line.deductPrintedCard && (
                          <>
                            <select
                              required
                              value={line.printedCardTypeId}
                              onChange={(e) => updateLine(idx, { printedCardTypeId: Number(e.target.value) })}
                              className={`${inputClass} !w-auto !py-1 text-xs`}
                            >
                              <option value="">نوع الكرت المطبوع...</option>
                              {printedTypes.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.name}
                                </option>
                              ))}
                            </select>
                            <select
                              required
                              value={line.warehouseId}
                              onChange={(e) => updateLine(idx, { warehouseId: Number(e.target.value) })}
                              className={`${inputClass} !w-auto !py-1 text-xs`}
                            >
                              {warehouses.map((w) => (
                                <option key={w.id} value={w.id}>
                                  {w.name}
                                </option>
                              ))}
                            </select>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Payment & Totals */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-slate-200 dark:border-slate-800">
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <Field label="خصم على الفاتورة">
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={invoiceDiscount}
                      onChange={(e) => setInvoiceDiscount(Number(e.target.value))}
                      className={inputClass}
                    />
                  </Field>
                  <Field label="طريقة السداد">
                    <select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)} className={inputClass}>
                      <option value="نقدي">نقدي</option>
                      <option value="حوالة بنكية">حوالة بنكية</option>
                      <option value="محفظة إلكترونية">محفظة إلكترونية</option>
                      <option value="آجل">آجل</option>
                    </select>
                  </Field>
                </div>

                <div className="grid grid-cols-2 gap-3 items-end">
                  <Field label="المبلغ المدفوع">
                    <input
                      type="number"
                      min="0"
                      step="any"
                      disabled={autoFullPay}
                      value={autoFullPay ? netTotal : paidAmount}
                      onChange={(e) => setPaidAmount(e.target.value)}
                      className={inputClass}
                    />
                  </Field>
                  <label className="inline-flex items-center gap-2 pb-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoFullPay}
                      onChange={(e) => {
                        setAutoFullPay(e.target.checked);
                        if (!e.target.checked) setPaidAmount('0');
                      }}
                    />
                    سداد كامل الفاتورة نقداً
                  </label>
                </div>

                {effectivePaid > 0 && (
                  <Field label="الصندوق المستلم" required>
                    <select required value={treasuryId} onChange={(e) => setTreasuryId(Number(e.target.value))} className={inputClass}>
                      {treasuries.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name} (الرصيد: {formatMoney(t.current_balance)})
                        </option>
                      ))}
                    </select>
                  </Field>
                )}

                <Field label="ملاحظات">
                  <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)} className={inputClass} />
                </Field>
              </div>

              {/* Financial Summary Box */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4 space-y-2.5 text-sm">
                <div className="flex justify-between">
                  <span className="text-slate-600 dark:text-slate-400">إجمالي السعة المطلوبة:</span>
                  <span className={`font-mono-num font-semibold ${totalReqGb > capState.availableGb ? 'text-amber-700 dark:text-amber-400' : ''}`}>
                    {formatQty(totalReqGb)} GB (المتاح: {formatQty(capState.availableGb)} GB)
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600 dark:text-slate-400">الإجمالي الفرعي:</span>
                  <span className="font-mono-num">{formatMoney(subtotal, sym)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600 dark:text-slate-400">الخصم:</span>
                  <span className="font-mono-num">{formatMoney(invoiceDiscount, sym)}</span>
                </div>
                <div className="flex justify-between pt-2 border-t border-slate-200 dark:border-slate-800 text-base font-bold">
                  <span>صافي الفاتورة:</span>
                  <span className="font-mono-num text-teal-700 dark:text-teal-400">{formatMoney(netTotal, sym)}</span>
                </div>
                <div className="flex justify-between text-xs">
                  <span className="text-slate-600 dark:text-slate-400">المدفوع:</span>
                  <span className="font-mono-num text-emerald-700 dark:text-emerald-400">{formatMoney(effectivePaid, sym)}</span>
                </div>
                <div className="flex justify-between text-xs">
                  <span className="text-slate-600 dark:text-slate-400">المتبقي (آجل):</span>
                  <span className="font-mono-num text-amber-700 dark:text-amber-400">{formatMoney(remaining, sym)}</span>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
              <button type="button" onClick={() => setOpenCreate(false)} className={btnSecondary}>
                إلغاء
              </button>
              <button type="submit" disabled={submitting} className={btnPrimary}>
                {submitting ? 'جاري الترحيل...' : editingId ? 'حفظ التعديل الموثق' : 'ترحيل فاتورة البيع'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Cancel Invoice Confirmation Modal */}
      <Modal open={!!cancelTarget} onClose={() => setCancelTarget(null)} title={`إلغاء فاتورة البيع ${cancelTarget?.invoice_no || ''}`} size="md">
        <div className="space-y-4">
          <p className="text-sm text-slate-600 dark:text-slate-300">
            لا يتم حذف الفواتير صامتاً في Tera Pro. سيتم إنشاء قيد عكسي متوازن وإعادة السعة الرقمية والكروت المطبوعة وتصحيح رصيد العميل والصندوق مع توثيق العملية.
          </p>
          <Field label="سبب الإلغاء" required>
            <input
              type="text"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="اكتب سبب الإلغاء..."
              className={inputClass}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCancelTarget(null)} className={btnSecondary}>
              تراجع
            </button>
            <button type="button" disabled={submitting || !cancelReason.trim()} onClick={handleCancelInvoice} className={btnDanger}>
              تأكيد الإلغاء العكسي
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
