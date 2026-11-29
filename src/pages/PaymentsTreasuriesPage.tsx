import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeftRight, Ban, FileText, Plus, Printer } from 'lucide-react';
import { apiRequest, formatMoney, monthStartIso, todayIso } from '../lib/api.ts';
import { EmptyState, Field, Modal, PageHeader, SegmentedTabs, StatTile, btnDanger, btnPrimary, btnSecondary, inputClass } from '../components/UI.tsx';
import type { AppPageProps } from './DashboardPage.tsx';

interface PaymentRow {
  id: number;
  voucher_no: string;
  voucher_type: 'RECEIPT' | 'PAYMENT';
  payment_date: string;
  customer_name: string | null;
  supplier_name: string | null;
  treasury_name: string;
  amount: number;
  payment_method: string;
  reference_no: string;
  notes: string;
  status: string;
}

interface TreasuryRow {
  id: number;
  name: string;
  account_code: string;
  is_main: number;
  current_balance: number;
  notes: string;
}

export const PaymentsTreasuriesPage: React.FC<AppPageProps> = ({ settings, onNotify, onPrint }) => {
  const sym = settings.currency_symbol || 'ر.ي';
  const [tab, setTab] = useState('vouchers');
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [treasuries, setTreasuries] = useState<TreasuryRow[]>([]);
  const [transfers, setTransfers] = useState<Array<{ id: number; transfer_no: string; transfer_date: string; from_treasury_name: string; to_treasury_name: string; amount: number; notes: string }>>([]);
  const [customers, setCustomers] = useState<Array<{ id: number; name: string; balance: number }>>([]);
  const [suppliers, setSuppliers] = useState<Array<{ id: number; name: string; balance: number }>>([]);

  // Modals
  const [openVoucher, setOpenVoucher] = useState(false);
  const [openTreasury, setOpenTreasury] = useState(false);
  const [openTransfer, setOpenTransfer] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<PaymentRow | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [stmtTreasury, setStmtTreasury] = useState<TreasuryRow | null>(null);
  const [stmtLines, setStmtLines] = useState<{ openingBalance: number; closingBalance: number; lines: Array<{ entry_date: string; entry_no: string; description: string; debit: number; credit: number; runningBalance: number }> } | null>(null);

  const [vForm, setVForm] = useState({
    voucherType: 'RECEIPT' as 'RECEIPT' | 'PAYMENT',
    partyId: '',
    treasuryId: '',
    amount: 0,
    paymentDate: todayIso(),
    paymentMethod: 'نقدي',
    referenceNo: '',
    notes: '',
  });
  const [tForm, setTForm] = useState({ name: '', openingBalance: 0, notes: '' });
  const [trForm, setTrForm] = useState({ fromTreasuryId: '', toTreasuryId: '', amount: 0, transferDate: todayIso(), referenceNo: '', notes: '' });

  const load = useCallback(async () => {
    try {
      const [p, t, trs, c, s] = await Promise.all([
        apiRequest<PaymentRow[]>('/api/payments'),
        apiRequest<TreasuryRow[]>('/api/treasuries'),
        apiRequest<typeof transfers>('/api/treasuries/transfers'),
        apiRequest<typeof customers>('/api/customers'),
        apiRequest<typeof suppliers>('/api/suppliers'),
      ]);
      setPayments(p);
      setTreasuries(t);
      setTransfers(trs);
      setCustomers(c);
      setSuppliers(s);
      if (t.length) {
        setVForm((prev) => (prev.treasuryId ? prev : { ...prev, treasuryId: String(t[0].id) }));
        setTrForm((prev) => (prev.fromTreasuryId ? prev : { ...prev, fromTreasuryId: String(t[0].id), toTreasuryId: String(t[1]?.id ?? '') }));
      }
    } catch (e: unknown) {
      onNotify('error', (e as Error).message);
    }
  }, [onNotify]);

  useEffect(() => {
    load();
  }, [load]);

  const submitVoucher = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/payments', {
        method: 'POST',
        body: {
          ...vForm,
          partyId: Number(vForm.partyId),
          treasuryId: Number(vForm.treasuryId),
          amount: Number(vForm.amount),
        },
      });
      onNotify('success', vForm.voucherType === 'RECEIPT' ? 'تم تسجيل سند القبض وترحيل قيده بنجاح.' : 'تم تسجيل سند الصرف وترحيل قيده بنجاح.');
      setOpenVoucher(false);
      setVForm((p) => ({ ...p, amount: 0, referenceNo: '', notes: '' }));
      await load();
    } catch (err: unknown) {
      onNotify('error', (err as Error).message);
    }
  };

  const submitTreasury = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/treasuries', { method: 'POST', body: { ...tForm, openingBalance: Number(tForm.openingBalance) } });
      onNotify('success', 'تم إنشاء الصندوق وربطه بدليل الحسابات بنجاح.');
      setOpenTreasury(false);
      setTForm({ name: '', openingBalance: 0, notes: '' });
      await load();
    } catch (err: unknown) {
      onNotify('error', (err as Error).message);
    }
  };

  const submitTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/treasuries/transfer', {
        method: 'POST',
        body: {
          ...trForm,
          fromTreasuryId: Number(trForm.fromTreasuryId),
          toTreasuryId: Number(trForm.toTreasuryId),
          amount: Number(trForm.amount),
        },
      });
      onNotify('success', 'تم تنفيذ التحويل المتوازن بين الصناديق بنجاح.');
      setOpenTransfer(false);
      await load();
    } catch (err: unknown) {
      onNotify('error', (err as Error).message);
    }
  };

  const openTreasuryStatement = async (tr: TreasuryRow) => {
    setStmtTreasury(tr);
    try {
      const res = await apiRequest<{ openingBalance: number; closingBalance: number; lines: Array<{ entry_date: string; entry_no: string; description: string; debit: number; credit: number; runningBalance: number }> }>(
        `/api/treasuries/${tr.id}/statement?fromDate=${monthStartIso()}&toDate=${todayIso()}`
      );
      setStmtLines(res);
    } catch (e: unknown) {
      onNotify('error', (e as Error).message);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="الدفعات والصناديق"
        subtitle="سندات القبض والصرف، أرصدة الصناديق، كشف الصندوق، والتحويلات المتوازنة بين الصناديق"
        actions={
          <>
            <button
              type="button"
              onClick={() => {
                setVForm((p) => ({ ...p, voucherType: 'RECEIPT', partyId: String(customers[0]?.id ?? '') }));
                setOpenVoucher(true);
              }}
              className={btnPrimary}
            >
              <Plus className="w-4 h-4" />
              سند قبض
            </button>
            <button
              type="button"
              onClick={() => {
                setVForm((p) => ({ ...p, voucherType: 'PAYMENT', partyId: String(suppliers[0]?.id ?? '') }));
                setOpenVoucher(true);
              }}
              className={btnSecondary}
            >
              <Plus className="w-4 h-4" />
              سند صرف
            </button>
            <button type="button" onClick={() => setOpenTransfer(true)} className={btnSecondary}>
              <ArrowLeftRight className="w-4 h-4" />
              تحويل بين الصناديق
            </button>
            <button type="button" onClick={() => setOpenTreasury(true)} className={btnSecondary}>
              صندوق جديد
            </button>
          </>
        }
      />

      {/* Treasuries Balance Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {treasuries.map((t) => (
          <StatTile
            key={t.id}
            label={`${t.name} (${t.account_code})`}
            value={formatMoney(t.current_balance, sym)}
            hint="اضغط لعرض كشف الصندوق"
            tone="positive"
            onClick={() => openTreasuryStatement(t)}
          />
        ))}
      </div>

      <SegmentedTabs
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'vouchers', label: 'سجل سندات القبض والصرف' },
          { id: 'transfers', label: 'التحويلات بين الصناديق' },
        ]}
      />

      {tab === 'vouchers' ? (
        payments.length === 0 ? (
          <EmptyState title="لا توجد سندات مسجلة" description="سجل سند قبض من عميل أو سند صرف لمورد مع ربط مباشر بالصندوق والحسابات." />
        ) : (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-xs text-slate-600 dark:text-slate-400">
                  <th className="py-3 px-4 text-right font-semibold">رقم السند</th>
                  <th className="py-3 px-4 text-right font-semibold">النوع</th>
                  <th className="py-3 px-4 text-right font-semibold">التاريخ</th>
                  <th className="py-3 px-4 text-right font-semibold">الجهة</th>
                  <th className="py-3 px-4 text-right font-semibold">الصندوق</th>
                  <th className="py-3 px-4 text-left font-semibold">المبلغ</th>
                  <th className="py-3 px-4 text-right font-semibold">الحالة</th>
                  <th className="py-3 px-4 text-center font-semibold">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {payments.map((p) => (
                  <tr key={p.id}>
                    <td className="py-3 px-4 font-mono-num font-semibold">{p.voucher_no}</td>
                    <td className="py-3 px-4 text-xs font-medium">
                      {p.voucher_type === 'RECEIPT' ? (
                        <span className="text-emerald-700 dark:text-emerald-400">سند قبض</span>
                      ) : (
                        <span className="text-rose-700 dark:text-rose-400">سند صرف</span>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono-num text-xs">{p.payment_date}</td>
                    <td className="py-3 px-4 font-medium">{p.customer_name || p.supplier_name}</td>
                    <td className="py-3 px-4 text-xs">{p.treasury_name} · {p.payment_method}</td>
                    <td className="py-3 px-4 text-left font-mono-num font-bold">{formatMoney(p.amount, sym)}</td>
                    <td className="py-3 px-4 text-xs">{p.status === 'POSTED' ? 'مرحل' : 'ملغى'}</td>
                    <td className="py-3 px-4">
                      <div className="flex items-center justify-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            onPrint({
                              title: p.voucher_type === 'RECEIPT' ? 'سند قبض' : 'سند صرف',
                              docNo: p.voucher_no,
                              date: p.payment_date,
                              partyLabel: p.voucher_type === 'RECEIPT' ? 'استلمنا من العميل' : 'صرفنا إلى المورد',
                              partyName: p.customer_name || p.supplier_name || '',
                              columns: [
                                { key: 'treasury_name', label: 'الصندوق' },
                                { key: 'payment_method', label: 'طريقة السداد' },
                                { key: 'notes', label: 'البيان' },
                                { key: 'amount', label: 'المبلغ', align: 'left', isMoney: true },
                              ],
                              rows: [p as unknown as Record<string, unknown>],
                              summaryRows: [{ label: 'إجمالي السند', value: p.amount, highlight: true }],
                              tafqeetValue: p.amount,
                              allow80mm: true,
                            })
                          }
                          className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <Printer className="w-4 h-4" />
                        </button>
                        {p.status === 'POSTED' && (
                          <button
                            type="button"
                            onClick={() => setCancelTarget(p)}
                            className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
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
        )
      ) : (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-xs text-slate-600 dark:text-slate-400">
                <th className="py-3 px-4 text-right font-semibold">رقم التحويل</th>
                <th className="py-3 px-4 text-right font-semibold">التاريخ</th>
                <th className="py-3 px-4 text-right font-semibold">من صندوق</th>
                <th className="py-3 px-4 text-right font-semibold">إلى صندوق</th>
                <th className="py-3 px-4 text-left font-semibold">المبلغ</th>
                <th className="py-3 px-4 text-right font-semibold">ملاحظات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {transfers.map((tr) => (
                <tr key={tr.id}>
                  <td className="py-3 px-4 font-mono-num font-semibold">{tr.transfer_no}</td>
                  <td className="py-3 px-4 font-mono-num text-xs">{tr.transfer_date}</td>
                  <td className="py-3 px-4">{tr.from_treasury_name}</td>
                  <td className="py-3 px-4">{tr.to_treasury_name}</td>
                  <td className="py-3 px-4 text-left font-mono-num font-bold">{formatMoney(tr.amount, sym)}</td>
                  <td className="py-3 px-4 text-xs text-slate-500">{tr.notes || '—'}</td>
                </tr>
              ))}
              {transfers.length === 0 && (
                <tr><td colSpan={6} className="py-8 text-center text-xs text-slate-500">لا توجد تحويلات بين الصناديق بعد.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Create Voucher Modal */}
      <Modal open={openVoucher} onClose={() => setOpenVoucher(false)} title={vForm.voucherType === 'RECEIPT' ? 'سند قبض من عميل' : 'سند صرف لمورد'} size="md">
        <form onSubmit={submitVoucher} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label={vForm.voucherType === 'RECEIPT' ? 'العميل' : 'المورد'} required>
              <select required value={vForm.partyId} onChange={(e) => setVForm({ ...vForm, partyId: e.target.value })} className={inputClass}>
                <option value="">اختر...</option>
                {(vForm.voucherType === 'RECEIPT' ? customers : suppliers).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} (الرصيد: {formatMoney(p.balance)})
                  </option>
                ))}
              </select>
            </Field>
            <Field label="الصندوق" required>
              <select required value={vForm.treasuryId} onChange={(e) => setVForm({ ...vForm, treasuryId: e.target.value })} className={inputClass}>
                {treasuries.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="المبلغ" required>
              <input type="number" min="0.01" step="any" required value={vForm.amount} onChange={(e) => setVForm({ ...vForm, amount: Number(e.target.value) })} className={inputClass} />
            </Field>
            <Field label="التاريخ" required>
              <input type="date" required value={vForm.paymentDate} onChange={(e) => setVForm({ ...vForm, paymentDate: e.target.value })} className={inputClass} />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="طريقة السداد">
              <select value={vForm.paymentMethod} onChange={(e) => setVForm({ ...vForm, paymentMethod: e.target.value })} className={inputClass}>
                <option value="نقدي">نقدي</option>
                <option value="حوالة بنكية">حوالة بنكية</option>
                <option value="محفظة إلكترونية">محفظة إلكترونية</option>
              </select>
            </Field>
            <Field label="رقم المرجع">
              <input type="text" value={vForm.referenceNo} onChange={(e) => setVForm({ ...vForm, referenceNo: e.target.value })} className={inputClass} />
            </Field>
          </div>
          <Field label="ملاحظات">
            <input type="text" value={vForm.notes} onChange={(e) => setVForm({ ...vForm, notes: e.target.value })} className={inputClass} />
          </Field>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setOpenVoucher(false)} className={btnSecondary}>إلغاء</button>
            <button type="submit" className={btnPrimary}>ترحيل السند</button>
          </div>
        </form>
      </Modal>

      {/* Create Treasury Modal */}
      <Modal open={openTreasury} onClose={() => setOpenTreasury(false)} title="إنشاء صندوق جديد" size="md">
        <form onSubmit={submitTreasury} className="space-y-4">
          <Field label="اسم الصندوق" required>
            <input type="text" required value={tForm.name} onChange={(e) => setTForm({ ...tForm, name: e.target.value })} placeholder="مثال: حساب البنك / محفظة كريمي" className={inputClass} />
          </Field>
          <Field label="الرصيد الافتتاحي">
            <input type="number" min="0" step="any" value={tForm.openingBalance} onChange={(e) => setTForm({ ...tForm, openingBalance: Number(e.target.value) })} className={inputClass} />
          </Field>
          <Field label="ملاحظات">
            <input type="text" value={tForm.notes} onChange={(e) => setTForm({ ...tForm, notes: e.target.value })} className={inputClass} />
          </Field>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setOpenTreasury(false)} className={btnSecondary}>إلغاء</button>
            <button type="submit" className={btnPrimary}>إنشاء الصندوق</button>
          </div>
        </form>
      </Modal>

      {/* Transfer Modal */}
      <Modal open={openTransfer} onClose={() => setOpenTransfer(false)} title="تحويل متوازن بين الصناديق" size="md">
        <form onSubmit={submitTransfer} className="space-y-4">
          <p className="text-xs text-slate-500">لا يُحتسب التحويل بين الصناديق كإيراد أو مصروف ويُرحّل بقيد متوازن تلقائياً.</p>
          <div className="grid grid-cols-2 gap-3">
            <Field label="من صندوق" required>
              <select required value={trForm.fromTreasuryId} onChange={(e) => setTrForm({ ...trForm, fromTreasuryId: e.target.value })} className={inputClass}>
                {treasuries.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </Field>
            <Field label="إلى صندوق" required>
              <select required value={trForm.toTreasuryId} onChange={(e) => setTrForm({ ...trForm, toTreasuryId: e.target.value })} className={inputClass}>
                <option value="">اختر الصندوق الوجهة...</option>
                {treasuries.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="المبلغ" required>
              <input type="number" min="0.01" step="any" required value={trForm.amount} onChange={(e) => setTrForm({ ...trForm, amount: Number(e.target.value) })} className={inputClass} />
            </Field>
            <Field label="التاريخ" required>
              <input type="date" required value={trForm.transferDate} onChange={(e) => setTrForm({ ...trForm, transferDate: e.target.value })} className={inputClass} />
            </Field>
          </div>
          <Field label="ملاحظات">
            <input type="text" value={trForm.notes} onChange={(e) => setTrForm({ ...trForm, notes: e.target.value })} className={inputClass} />
          </Field>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setOpenTransfer(false)} className={btnSecondary}>إلغاء</button>
            <button type="submit" className={btnPrimary}>تنفيذ التحويل</button>
          </div>
        </form>
      </Modal>

      {/* Cancel Payment Modal */}
      <Modal open={!!cancelTarget} onClose={() => setCancelTarget(null)} title={`إلغاء السند ${cancelTarget?.voucher_no || ''}`} size="md">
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
                  await apiRequest(`/api/payments/${cancelTarget.id}/cancel`, { method: 'POST', body: { reason: cancelReason } });
                  onNotify('success', 'تم إلغاء السند وعكس قيده بنجاح.');
                  setCancelTarget(null);
                  setCancelReason('');
                  await load();
                } catch (e: unknown) {
                  onNotify('error', (e as Error).message);
                }
              }}
              className={btnDanger}
            >
              تأكيد الإلغاء العكسي
            </button>
          </div>
        </div>
      </Modal>

      {/* Treasury Statement Modal */}
      <Modal open={!!stmtTreasury} onClose={() => setStmtTreasury(null)} title={`كشف الصندوق: ${stmtTreasury?.name || ''}`} size="xl">
        {stmtLines && (
          <div className="space-y-4">
            <div className="flex items-center justify-between text-sm">
              <span>الرصيد الافتتاحي: <strong className="font-mono-num">{formatMoney(stmtLines.openingBalance, sym)}</strong></span>
              <span>الرصيد الختامي: <strong className="font-mono-num text-teal-700 dark:text-teal-400">{formatMoney(stmtLines.closingBalance, sym)}</strong></span>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800">
                    <th className="py-2.5 px-3 text-right">التاريخ</th>
                    <th className="py-2.5 px-3 text-right">القيد</th>
                    <th className="py-2.5 px-3 text-right">البيان</th>
                    <th className="py-2.5 px-3 text-left">وارد (مدين)</th>
                    <th className="py-2.5 px-3 text-left">صادر (دائن)</th>
                    <th className="py-2.5 px-3 text-left">الرصيد</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {stmtLines.lines.map((l, idx) => (
                    <tr key={idx}>
                      <td className="py-2 px-3 font-mono-num">{l.entry_date}</td>
                      <td className="py-2 px-3 font-mono-num">{l.entry_no}</td>
                      <td className="py-2 px-3">{l.description}</td>
                      <td className="py-2 px-3 text-left font-mono-num text-emerald-700 dark:text-emerald-400">{l.debit > 0 ? formatMoney(l.debit) : '—'}</td>
                      <td className="py-2 px-3 text-left font-mono-num text-rose-700 dark:text-rose-400">{l.credit > 0 ? formatMoney(l.credit) : '—'}</td>
                      <td className="py-2 px-3 text-left font-mono-num font-semibold">{formatMoney(l.runningBalance, sym)}</td>
                    </tr>
                  ))}
                  {stmtLines.lines.length === 0 && (
                    <tr><td colSpan={6} className="py-6 text-center text-slate-500"><FileText className="w-4 h-4 inline ml-1" />لا توجد حركات خلال هذا الشهر.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
