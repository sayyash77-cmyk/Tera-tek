import React, { useCallback, useEffect, useState } from 'react';
import { Ban, Plus, Printer } from 'lucide-react';
import { apiRequest, formatMoney, todayIso } from '../lib/api.ts';
import { EmptyState, Field, Modal, PageHeader, btnDanger, btnPrimary, btnSecondary, inputClass } from '../components/UI.tsx';
import type { AppPageProps } from './DashboardPage.tsx';

interface PurchaseInvoice {
  id: number;
  invoice_no: string;
  invoice_date: string;
  supplier_name: string;
  purchase_type: 'CAPACITY' | 'PRINTED_CARDS' | 'OTHER';
  subtotal: number;
  discount: number;
  total: number;
  paid_amount: number;
  remaining_amount: number;
  payment_type: string;
  status: string;
  cancel_reason: string;
  notes: string;
  items: Array<{ description: string; quantity: number; unit_cost: number; line_total: number }>;
}

export const PurchasesPage: React.FC<AppPageProps> = ({ settings, onNotify, onPrint }) => {
  const sym = settings.currency_symbol || 'ر.ي';
  const [invoices, setInvoices] = useState<PurchaseInvoice[]>([]);
  const [suppliers, setSuppliers] = useState<Array<{ id: number; name: string }>>([]);
  const [treasuries, setTreasuries] = useState<Array<{ id: number; name: string; current_balance: number }>>([]);
  const [printedTypes, setPrintedTypes] = useState<Array<{ id: number; name: string; unit_cost: number }>>([]);
  const [warehouses, setWarehouses] = useState<Array<{ id: number; name: string }>>([]);

  const [openCreate, setOpenCreate] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<PurchaseInvoice | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Form
  const [purchaseType, setPurchaseType] = useState<'CAPACITY' | 'PRINTED_CARDS' | 'OTHER'>('CAPACITY');
  const [supplierId, setSupplierId] = useState<number | ''>('');
  const [invoiceDate, setInvoiceDate] = useState(todayIso());
  const [description, setDescription] = useState('شراء سعة إنترنت رقمية (GB)');
  const [quantity, setQuantity] = useState(100);
  const [unitCost, setUnitCost] = useState(0);
  const [printedCardTypeId, setPrintedCardTypeId] = useState<number | ''>('');
  const [warehouseId, setWarehouseId] = useState<number | ''>('');
  const [discount, setDiscount] = useState(0);
  const [paidAmount, setPaidAmount] = useState(0);
  const [treasuryId, setTreasuryId] = useState<number | ''>('');
  const [notes, setNotes] = useState('');

  const load = useCallback(async () => {
    try {
      const [invs, sups, trs, ptypes, whs] = await Promise.all([
        apiRequest<PurchaseInvoice[]>('/api/purchases'),
        apiRequest<Array<{ id: number; name: string }>>('/api/suppliers'),
        apiRequest<Array<{ id: number; name: string; current_balance: number }>>('/api/treasuries'),
        apiRequest<Array<{ id: number; name: string; unit_cost: number }>>('/api/printed-cards/types'),
        apiRequest<Array<{ id: number; name: string }>>('/api/warehouses'),
      ]);
      setInvoices(invs);
      setSuppliers(sups);
      setTreasuries(trs);
      setPrintedTypes(ptypes);
      setWarehouses(whs);
      if (sups.length && supplierId === '') setSupplierId(sups[0].id);
      if (trs.length && treasuryId === '') setTreasuryId(trs[0].id);
      if (whs.length && warehouseId === '') setWarehouseId(whs[0].id);
    } catch (e: unknown) {
      onNotify('error', (e as Error).message);
    }
  }, [onNotify, supplierId, treasuryId, warehouseId]);

  useEffect(() => {
    load();
  }, [load]);

  const subtotal = Math.max(0, quantity * unitCost);
  const netTotal = Math.max(0, subtotal - discount);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await apiRequest('/api/purchases', {
        method: 'POST',
        body: {
          supplierId: Number(supplierId),
          purchaseType,
          invoiceDate,
          discount: Number(discount || 0),
          paidAmount: Number(paidAmount || 0),
          treasuryId: Number(paidAmount) > 0 ? Number(treasuryId) : null,
          notes,
          items: [
            {
              itemType: purchaseType,
              description,
              quantity: Number(quantity),
              unitCost: Number(unitCost),
              printedCardTypeId: purchaseType === 'PRINTED_CARDS' ? Number(printedCardTypeId) : null,
              warehouseId: purchaseType === 'PRINTED_CARDS' ? Number(warehouseId) : null,
            },
          ],
        },
      });
      onNotify('success', 'تم ترحيل فاتورة الشراء وتحديث المخزون والحسابات بنجاح.');
      setOpenCreate(false);
      await load();
    } catch (err: unknown) {
      onNotify('error', (err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async () => {
    if (!cancelTarget) return;
    setSubmitting(true);
    try {
      await apiRequest(`/api/purchases/${cancelTarget.id}/cancel`, {
        method: 'POST',
        body: { reason: cancelReason },
      });
      onNotify('success', `تم إلغاء فاتورة الشراء ${cancelTarget.invoice_no} بنجاح.`);
      setCancelTarget(null);
      setCancelReason('');
      await load();
    } catch (err: unknown) {
      onNotify('error', (err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="المشتريات"
        subtitle="شراء السعة الرقمية، الكروت المطبوعة، والمشتريات التشغيلية مع ربط مباشر بمتوسط التكلفة والمستودعات والموردين"
        actions={
          <button type="button" onClick={() => setOpenCreate(true)} className={btnPrimary}>
            <Plus className="w-4 h-4" />
            فاتورة شراء جديدة
          </button>
        }
      />

      {invoices.length === 0 ? (
        <EmptyState
          title="لا توجد فواتير مشتريات"
          description="أضف موردًا أولاً ثم سجّل فاتورة شراء سعة رقمية لتحديث متوسط التكلفة المرجح وتغطية أي عجز، أو شراء كروت مطبوعة للمستودع."
          action={
            <button type="button" onClick={() => setOpenCreate(true)} className={btnPrimary}>
              <Plus className="w-4 h-4" />
              تسجيل أول فاتورة شراء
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
                <th className="py-3 px-4 text-right font-semibold">المورد</th>
                <th className="py-3 px-4 text-right font-semibold">النوع</th>
                <th className="py-3 px-4 text-left font-semibold">الإجمالي</th>
                <th className="py-3 px-4 text-left font-semibold">المدفوع</th>
                <th className="py-3 px-4 text-left font-semibold">المتبقي</th>
                <th className="py-3 px-4 text-right font-semibold">الحالة</th>
                <th className="py-3 px-4 text-center font-semibold">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {invoices.map((inv) => (
                <tr key={inv.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="py-3 px-4 font-mono-num font-semibold">{inv.invoice_no}</td>
                  <td className="py-3 px-4 font-mono-num text-slate-600 dark:text-slate-400">{inv.invoice_date}</td>
                  <td className="py-3 px-4 font-medium">{inv.supplier_name}</td>
                  <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-400">
                    {inv.purchase_type === 'CAPACITY' ? 'سعة رقمية' : inv.purchase_type === 'PRINTED_CARDS' ? 'كروت مطبوعة' : 'أخرى'}
                  </td>
                  <td className="py-3 px-4 text-left font-mono-num font-semibold">{formatMoney(inv.total, sym)}</td>
                  <td className="py-3 px-4 text-left font-mono-num text-emerald-700 dark:text-emerald-400">{formatMoney(inv.paid_amount, sym)}</td>
                  <td className="py-3 px-4 text-left font-mono-num text-amber-700 dark:text-amber-400">{formatMoney(inv.remaining_amount, sym)}</td>
                  <td className="py-3 px-4 text-xs">
                    {inv.status === 'POSTED' ? (
                      <span className="text-emerald-700 dark:text-emerald-400 font-medium">مرحّلة</span>
                    ) : (
                      <span className="text-rose-700 dark:text-rose-400 font-medium">ملغاة</span>
                    )}
                  </td>
                  <td className="py-3 px-4">
                    <div className="flex items-center justify-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          onPrint({
                            title: 'فاتورة مشتريات',
                            docNo: inv.invoice_no,
                            date: inv.invoice_date,
                            partyLabel: 'المورد',
                            partyName: inv.supplier_name,
                            columns: [
                              { key: 'description', label: 'البيان' },
                              { key: 'quantity', label: 'الكمية', align: 'center' },
                              { key: 'unit_cost', label: 'التكلفة', align: 'left', isMoney: true },
                              { key: 'line_total', label: 'الإجمالي', align: 'left', isMoney: true },
                            ],
                            rows: inv.items,
                            summaryRows: [
                              { label: 'صافي الفاتورة', value: inv.total, highlight: true },
                              { label: 'المدفوع', value: inv.paid_amount },
                              { label: 'المتبقي للمورد', value: inv.remaining_amount },
                            ],
                            tafqeetValue: inv.total,
                            notes: inv.notes,
                          })
                        }
                        className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Printer className="w-4 h-4" />
                      </button>
                      {inv.status === 'POSTED' && (
                        <button
                          type="button"
                          onClick={() => setCancelTarget(inv)}
                          className="p-1.5 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                        >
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

      <Modal open={openCreate} onClose={() => setOpenCreate(false)} title="فاتورة شراء جديدة" size="lg">
        {suppliers.length === 0 ? (
          <p className="text-sm text-slate-600 dark:text-slate-300 py-4">
            يرجى إضافة مورد واحد على الأقل من قسم <strong>الموردون</strong> قبل إنشاء فاتورة شراء.
          </p>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <Field label="نوع الشراء" required>
                <select
                  value={purchaseType}
                  onChange={(e) => {
                    const v = e.target.value as 'CAPACITY' | 'PRINTED_CARDS' | 'OTHER';
                    setPurchaseType(v);
                    setDescription(v === 'CAPACITY' ? 'شراء سعة رقمية (GB)' : v === 'PRINTED_CARDS' ? 'شراء كروت مطبوعة' : 'مشتريات تشغيلية');
                  }}
                  className={inputClass}
                >
                  <option value="CAPACITY">شراء سعة رقمية (GB)</option>
                  <option value="PRINTED_CARDS">شراء كروت مطبوعة</option>
                  <option value="OTHER">مشتريات أخرى</option>
                </select>
              </Field>
              <Field label="المورد" required>
                <select required value={supplierId} onChange={(e) => setSupplierId(Number(e.target.value))} className={inputClass}>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="التاريخ" required>
                <input type="date" required value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} className={inputClass} />
              </Field>
            </div>

            {purchaseType === 'PRINTED_CARDS' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field label="نوع الكرت المطبوع" required>
                  <select required value={printedCardTypeId} onChange={(e) => setPrintedCardTypeId(Number(e.target.value))} className={inputClass}>
                    <option value="">اختر نوع الكرت...</option>
                    {printedTypes.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="المستودع المستلم" required>
                  <select required value={warehouseId} onChange={(e) => setWarehouseId(Number(e.target.value))} className={inputClass}>
                    {warehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <Field label="البيان" required>
                <input type="text" required value={description} onChange={(e) => setDescription(e.target.value)} className={inputClass} />
              </Field>
              <Field label={purchaseType === 'CAPACITY' ? 'الكمية (GB)' : 'الكمية'} required>
                <input type="number" min="0.01" step="any" required value={quantity} onChange={(e) => setQuantity(Number(e.target.value))} className={inputClass} />
              </Field>
              <Field label={purchaseType === 'CAPACITY' ? 'تكلفة الـ GB الواحد' : 'سعر الوحدة'} required>
                <input type="number" min="0" step="any" required value={unitCost} onChange={(e) => setUnitCost(Number(e.target.value))} className={inputClass} />
              </Field>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <Field label="خصم مكتسب">
                <input type="number" min="0" step="any" value={discount} onChange={(e) => setDiscount(Number(e.target.value))} className={inputClass} />
              </Field>
              <Field label="المبلغ المدفوع الآن" hint={`صافي الفاتورة: ${formatMoney(netTotal, sym)}`}>
                <input type="number" min="0" max={netTotal} step="any" value={paidAmount} onChange={(e) => setPaidAmount(Number(e.target.value))} className={inputClass} />
              </Field>
              <Field label="الصندوق الدافع">
                <select
                  disabled={paidAmount <= 0}
                  value={treasuryId}
                  onChange={(e) => setTreasuryId(Number(e.target.value))}
                  className={inputClass}
                >
                  {treasuries.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({formatMoney(t.current_balance)})
                    </option>
                  ))}
                </select>
              </Field>
            </div>

            <Field label="ملاحظات">
              <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)} className={inputClass} />
            </Field>

            <div className="flex items-center justify-between pt-3 border-t border-slate-200 dark:border-slate-800">
              <div className="text-sm">
                صافي الفاتورة: <strong className="font-mono-num text-teal-700 dark:text-teal-400">{formatMoney(netTotal, sym)}</strong> · المتبقي للمورد:{' '}
                <strong className="font-mono-num">{formatMoney(Math.max(0, netTotal - paidAmount), sym)}</strong>
              </div>
              <div className="flex gap-2">
                <button type="button" onClick={() => setOpenCreate(false)} className={btnSecondary}>
                  إلغاء
                </button>
                <button type="submit" disabled={submitting} className={btnPrimary}>
                  {submitting ? 'جاري الترحيل...' : 'ترحيل فاتورة الشراء'}
                </button>
              </div>
            </div>
          </form>
        )}
      </Modal>

      <Modal open={!!cancelTarget} onClose={() => setCancelTarget(null)} title={`إلغاء فاتورة شراء ${cancelTarget?.invoice_no || ''}`} size="md">
        <div className="space-y-4">
          <p className="text-sm text-slate-600 dark:text-slate-300">
            سيتم عكس القيد المحاسبي وإعادة حساب متوسط تكلفة السعة الرقمية أو خصم الكروت المطبوعة وتحديث رصيد المورد والصندوق.
          </p>
          <Field label="سبب الإلغاء" required>
            <input type="text" value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} className={inputClass} />
          </Field>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCancelTarget(null)} className={btnSecondary}>
              تراجع
            </button>
            <button type="button" disabled={submitting || !cancelReason.trim()} onClick={handleCancel} className={btnDanger}>
              تأكيد الإلغاء
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
