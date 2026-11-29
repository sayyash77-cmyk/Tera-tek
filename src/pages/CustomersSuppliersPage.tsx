import React, { useCallback, useEffect, useState } from 'react';
import { Archive, Download, Edit3, FileText, Plus, Printer, Search } from 'lucide-react';
import { ApiError, apiRequest, exportToCsv, formatMoney, monthStartIso, todayIso } from '../lib/api.ts';
import { EmptyState, Field, Modal, PageHeader, btnPrimary, btnSecondary, inputClass } from '../components/UI.tsx';
import type { AppPageProps } from './DashboardPage.tsx';

interface StatementData {
  openingBalance: number;
  periodDebit: number;
  periodCredit: number;
  closingBalance: number;
  fromDate: string;
  toDate: string;
  lines: Array<{
    date: string;
    docNo: string;
    type: string;
    description: string;
    debit: number;
    credit: number;
    runningBalance: number;
  }>;
}

// ========================= CUSTOMERS PAGE =========================

interface CustomerRow {
  id: number;
  name: string;
  phone: string;
  address: string;
  notes: string;
  credit_limit: number;
  opening_balance: number;
  is_archived: number;
  total_sales: number;
  total_paid: number;
  invoice_count: number;
  balance: number;
  last_activity: string | null;
}

export const CustomersPage: React.FC<AppPageProps> = ({ settings, onNotify, onPrint }) => {
  const sym = settings.currency_symbol || 'ر.ي';
  const [rows, setRows] = useState<CustomerRow[]>([]);
  const [search, setSearch] = useState('');
  const [showArchived, setShowArchived] = useState(false);

  const [openForm, setOpenForm] = useState(false);
  const [editing, setEditing] = useState<CustomerRow | null>(null);
  const [form, setForm] = useState({ name: '', phone: '', address: '', notes: '', creditLimit: 0, openingBalance: 0 });
  const [dupWarning, setDupWarning] = useState<Array<{ id: number; name: string; phone: string }> | null>(null);

  const [stmtTarget, setStmtTarget] = useState<CustomerRow | null>(null);
  const [stmtFrom, setStmtFrom] = useState(monthStartIso());
  const [stmtTo, setStmtTo] = useState(todayIso());
  const [stmtData, setStmtData] = useState<StatementData | null>(null);

  const load = useCallback(async () => {
    try {
      const qs = new URLSearchParams({ search, includeArchived: showArchived ? '1' : '0' });
      setRows(await apiRequest<CustomerRow[]>(`/api/customers?${qs.toString()}`));
    } catch (e: unknown) {
      onNotify('error', (e as Error).message);
    }
  }, [search, showArchived, onNotify]);

  useEffect(() => {
    load();
  }, [load]);

  const loadStatement = useCallback(
    async (c: CustomerRow, f: string, t: string) => {
      try {
        const res = await apiRequest<StatementData>(
          `/api/customers/${c.id}/statement?fromDate=${encodeURIComponent(f)}&toDate=${encodeURIComponent(t)}`
        );
        setStmtData(res);
      } catch (e: unknown) {
        onNotify('error', (e as Error).message);
      }
    },
    [onNotify]
  );

  const openStatement = (c: CustomerRow) => {
    setStmtTarget(c);
    loadStatement(c, stmtFrom, stmtTo);
  };

  const submitForm = async (confirmDuplicate = false) => {
    try {
      if (editing) {
        await apiRequest(`/api/customers/${editing.id}`, {
          method: 'PUT',
          body: {
            name: form.name,
            phone: form.phone,
            address: form.address,
            notes: form.notes,
            creditLimit: Number(form.creditLimit),
          },
        });
        onNotify('success', 'تم تحديث بيانات العميل بنجاح.');
      } else {
        await apiRequest('/api/customers', {
          method: 'POST',
          body: { ...form, creditLimit: Number(form.creditLimit), openingBalance: Number(form.openingBalance), confirmDuplicate },
        });
        onNotify('success', 'تم إضافة العميل بنجاح.');
      }
      setDupWarning(null);
      setOpenForm(false);
      await load();
    } catch (e: unknown) {
      if (e instanceof ApiError && e.code === 'POTENTIAL_DUPLICATE' && e.duplicates) {
        setDupWarning(e.duplicates);
      } else {
        onNotify('error', (e as Error).message);
      }
    }
  };

  const toggleArchive = async (c: CustomerRow) => {
    try {
      await apiRequest(`/api/customers/${c.id}`, { method: 'PUT', body: { isArchived: !c.is_archived } });
      onNotify('success', c.is_archived ? 'تم استعادة العميل من الأرشيف.' : 'تمت أرشفة العميل مع حفظ كافة فواتيره ودفعاته.');
      await load();
    } catch (e: unknown) {
      onNotify('error', (e as Error).message);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="إدارة العملاء وكشوف الحساب"
        subtitle="حماية كاملة لارتباط الفواتير والدفعات مع كشف حساب دقيق برصيد افتتاحي ومتحرك وختامي"
        actions={
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setDupWarning(null);
              setForm({ name: '', phone: '', address: '', notes: '', creditLimit: 0, openingBalance: 0 });
              setOpenForm(true);
            }}
            className={btnPrimary}
          >
            <Plus className="w-4 h-4" />
            إضافة عميل
          </button>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="بحث بالاسم أو الهاتف..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className={`${inputClass} pr-9`}
          />
        </div>
        <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
          <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
          عرض المؤرشفين
        </label>
      </div>

      {rows.length === 0 ? (
        <EmptyState
          title="لا يوجد عملاء مسجلون"
          description="أضف عملاء الشبكة ونقاط البيع لمتابعة حدودهم الائتمانية ومبيعاتهم وكشوف حساباتهم."
          action={
            <button type="button" onClick={() => setOpenForm(true)} className={btnPrimary}>
              <Plus className="w-4 h-4" />
              إضافة أول عميل
            </button>
          }
        />
      ) : (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-xs text-slate-600 dark:text-slate-400">
                <th className="py-3 px-4 text-right font-semibold">اسم العميل</th>
                <th className="py-3 px-4 text-right font-semibold">الهاتف</th>
                <th className="py-3 px-4 text-left font-semibold">إجمالي المبيعات</th>
                <th className="py-3 px-4 text-left font-semibold">إجمالي المدفوع</th>
                <th className="py-3 px-4 text-left font-semibold">الرصيد الحالي</th>
                <th className="py-3 px-4 text-left font-semibold">الحد الائتماني</th>
                <th className="py-3 px-4 text-right font-semibold">آخر حركة</th>
                <th className="py-3 px-4 text-center font-semibold">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {rows.map((c) => (
                <tr key={c.id} className={c.is_archived ? 'opacity-60' : ''}>
                  <td className="py-3 px-4 font-semibold text-slate-900 dark:text-slate-100">
                    {c.name}
                    {c.is_archived ? <span className="text-xs text-slate-500 mr-2">· مؤرشف</span> : null}
                  </td>
                  <td className="py-3 px-4 font-mono-num text-xs text-slate-600 dark:text-slate-400">{c.phone || '—'}</td>
                  <td className="py-3 px-4 text-left font-mono-num">{formatMoney(c.total_sales, sym)}</td>
                  <td className="py-3 px-4 text-left font-mono-num text-emerald-700 dark:text-emerald-400">{formatMoney(c.total_paid, sym)}</td>
                  <td className={`py-3 px-4 text-left font-mono-num font-bold ${c.balance > 0 ? 'text-amber-700 dark:text-amber-400' : ''}`}>
                    {formatMoney(c.balance, sym)}
                  </td>
                  <td className="py-3 px-4 text-left font-mono-num text-xs text-slate-500">
                    {c.credit_limit > 0 ? formatMoney(c.credit_limit, sym) : 'غير محدد'}
                  </td>
                  <td className="py-3 px-4 font-mono-num text-xs text-slate-500">{c.last_activity || '—'}</td>
                  <td className="py-3 px-4">
                    <div className="flex items-center justify-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openStatement(c)}
                        title="كشف حساب العميل"
                        className="p-1.5 rounded-lg text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/40"
                      >
                        <FileText className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditing(c);
                          setDupWarning(null);
                          setForm({
                            name: c.name,
                            phone: c.phone,
                            address: c.address,
                            notes: c.notes,
                            creditLimit: c.credit_limit,
                            openingBalance: c.opening_balance,
                          });
                          setOpenForm(true);
                        }}
                        title="تعديل"
                        className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleArchive(c)}
                        title={c.is_archived ? 'إلغاء الأرشفة' : 'أرشفة'}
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

      {/* Add / Edit Customer Modal */}
      <Modal open={openForm} onClose={() => setOpenForm(false)} title={editing ? 'تعديل بيانات العميل' : 'إضافة عميل جديد'} size="md">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitForm(false);
          }}
          className="space-y-4"
        >
          {dupWarning && (
            <div className="rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 p-3 text-xs space-y-2">
              <div className="font-bold text-amber-900 dark:text-amber-200">تنبيه تكرار محتمل:</div>
              <p className="text-amber-800 dark:text-amber-300">
                يوجد عميل مطابق بالفعل: {dupWarning.map((d) => `${d.name} (${d.phone})`).join(' ، ')}
              </p>
              <button type="button" onClick={() => submitForm(true)} className={btnSecondary}>
                تأكيد الإضافة كعميل منفصل
              </button>
            </div>
          )}

          <Field label="اسم العميل" required>
            <input type="text" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputClass} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="رقم الهاتف">
              <input type="text" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className={inputClass} />
            </Field>
            <Field label="الحد الائتماني (0 = مفتوح)">
              <input type="number" min="0" step="any" value={form.creditLimit} onChange={(e) => setForm({ ...form, creditLimit: Number(e.target.value) })} className={inputClass} />
            </Field>
          </div>
          {!editing && (
            <Field label="الرصيد الافتتاحي (موجب = مدين على العميل)">
              <input type="number" step="any" value={form.openingBalance} onChange={(e) => setForm({ ...form, openingBalance: Number(e.target.value) })} className={inputClass} />
            </Field>
          )}
          <Field label="العنوان">
            <input type="text" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className={inputClass} />
          </Field>
          <Field label="ملاحظات">
            <input type="text" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className={inputClass} />
          </Field>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setOpenForm(false)} className={btnSecondary}>إلغاء</button>
            <button type="submit" className={btnPrimary}>حفظ</button>
          </div>
        </form>
      </Modal>

      {/* Customer Statement Modal */}
      <Modal
        open={!!stmtTarget}
        onClose={() => setStmtTarget(null)}
        title={`كشف حساب العميل: ${stmtTarget?.name || ''}`}
        size="xl"
      >
        {stmtTarget && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="flex flex-wrap items-end gap-3">
                <Field label="من تاريخ">
                  <input type="date" value={stmtFrom} onChange={(e) => setStmtFrom(e.target.value)} className={inputClass} />
                </Field>
                <Field label="إلى تاريخ">
                  <input type="date" value={stmtTo} onChange={(e) => setStmtTo(e.target.value)} className={inputClass} />
                </Field>
                <button type="button" onClick={() => loadStatement(stmtTarget, stmtFrom, stmtTo)} className={btnPrimary}>
                  عرض الكشف
                </button>
              </div>
              {stmtData && (
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      onPrint({
                        title: `كشف حساب عميل (${stmtFrom} إلى ${stmtTo})`,
                        docNo: `STMT-C-${stmtTarget.id}`,
                        date: todayIso(),
                        partyLabel: 'العميل',
                        partyName: stmtTarget.name,
                        partyPhone: stmtTarget.phone,
                        partyAddress: stmtTarget.address,
                        columns: [
                          { key: 'date', label: 'التاريخ' },
                          { key: 'docNo', label: 'المرجع' },
                          { key: 'type', label: 'النوع' },
                          { key: 'description', label: 'البيان' },
                          { key: 'debit', label: 'مدين', align: 'left', isMoney: true },
                          { key: 'credit', label: 'دائن', align: 'left', isMoney: true },
                          { key: 'runningBalance', label: 'الرصيد', align: 'left', isMoney: true },
                        ],
                        rows: [
                          { date: stmtFrom, docNo: '—', type: 'رصيد افتتاحي', description: 'الرصيد السابق للفترة', debit: 0, credit: 0, runningBalance: stmtData.openingBalance },
                          ...stmtData.lines,
                        ],
                        summaryRows: [
                          { label: 'الرصيد الافتتاحي', value: stmtData.openingBalance },
                          { label: 'حركة مدين', value: stmtData.periodDebit },
                          { label: 'حركة دائن', value: stmtData.periodCredit },
                          { label: 'الرصيد الختامي', value: stmtData.closingBalance, highlight: true },
                        ],
                        tafqeetValue: Math.abs(stmtData.closingBalance),
                        allow80mm: false,
                      })
                    }
                    className={btnSecondary}
                  >
                    <Printer className="w-4 h-4" />
                    طباعة / PDF
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      exportToCsv(
                        `customer-statement-${stmtTarget.id}`,
                        [
                          { key: 'date', label: 'التاريخ' },
                          { key: 'docNo', label: 'المرجع' },
                          { key: 'type', label: 'النوع' },
                          { key: 'description', label: 'البيان' },
                          { key: 'debit', label: 'مدين' },
                          { key: 'credit', label: 'دائن' },
                          { key: 'runningBalance', label: 'الرصيد المتحرك' },
                        ],
                        stmtData.lines as unknown as Array<Record<string, unknown>>
                      )
                    }
                    className={btnSecondary}
                  >
                    <Download className="w-4 h-4" />
                    CSV
                  </button>
                </div>
              )}
            </div>

            {stmtData && (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                    <div className="text-slate-500">الرصيد الافتتاحي</div>
                    <div className="mt-1 font-mono-num text-sm font-bold">{formatMoney(stmtData.openingBalance, sym)}</div>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                    <div className="text-slate-500">إجمالي مدين الفترة</div>
                    <div className="mt-1 font-mono-num text-sm font-bold">{formatMoney(stmtData.periodDebit, sym)}</div>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                    <div className="text-slate-500">إجمالي دائن الفترة</div>
                    <div className="mt-1 font-mono-num text-sm font-bold text-emerald-700 dark:text-emerald-400">{formatMoney(stmtData.periodCredit, sym)}</div>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                    <div className="text-slate-500">الرصيد الختامي</div>
                    <div className="mt-1 font-mono-num text-sm font-bold text-teal-700 dark:text-teal-400">{formatMoney(stmtData.closingBalance, sym)}</div>
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                        <th className="py-2.5 px-3 text-right">التاريخ</th>
                        <th className="py-2.5 px-3 text-right">المرجع</th>
                        <th className="py-2.5 px-3 text-right">البيان</th>
                        <th className="py-2.5 px-3 text-left">مدين</th>
                        <th className="py-2.5 px-3 text-left">دائن</th>
                        <th className="py-2.5 px-3 text-left">الرصيد المتحرك</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      <tr className="bg-slate-50/50 dark:bg-slate-900/40 font-medium">
                        <td className="py-2 px-3 font-mono-num">{stmtFrom || '—'}</td>
                        <td className="py-2 px-3">—</td>
                        <td className="py-2 px-3">الرصيد الافتتاحي للفترة</td>
                        <td className="py-2 px-3 text-left font-mono-num">—</td>
                        <td className="py-2 px-3 text-left font-mono-num">—</td>
                        <td className="py-2 px-3 text-left font-mono-num font-bold">{formatMoney(stmtData.openingBalance, sym)}</td>
                      </tr>
                      {stmtData.lines.map((l, idx) => (
                        <tr key={idx}>
                          <td className="py-2 px-3 font-mono-num">{l.date}</td>
                          <td className="py-2 px-3 font-mono-num">{l.docNo}</td>
                          <td className="py-2 px-3">{l.description}</td>
                          <td className="py-2 px-3 text-left font-mono-num">{l.debit > 0 ? formatMoney(l.debit) : '—'}</td>
                          <td className="py-2 px-3 text-left font-mono-num text-emerald-700 dark:text-emerald-400">{l.credit > 0 ? formatMoney(l.credit) : '—'}</td>
                          <td className="py-2 px-3 text-left font-mono-num font-semibold">{formatMoney(l.runningBalance, sym)}</td>
                        </tr>
                      ))}
                      {stmtData.lines.length === 0 && (
                        <tr>
                          <td colSpan={6} className="py-6 text-center text-slate-500">
                            لا توجد حركات خلال الفترة المحددة — الرصيد الختامي مطابق للرصيد الافتتاحي ({formatMoney(stmtData.closingBalance, sym)}).
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
};

// ========================= SUPPLIERS PAGE =========================

interface SupplierRow {
  id: number;
  name: string;
  phone: string;
  address: string;
  notes: string;
  opening_balance: number;
  is_archived: number;
  total_purchases: number;
  total_paid: number;
  balance: number;
  last_activity: string | null;
}

export const SuppliersPage: React.FC<AppPageProps> = ({ settings, onNotify, onPrint }) => {
  const sym = settings.currency_symbol || 'ر.ي';
  const [rows, setRows] = useState<SupplierRow[]>([]);
  const [search, setSearch] = useState('');
  const [openForm, setOpenForm] = useState(false);
  const [editing, setEditing] = useState<SupplierRow | null>(null);
  const [form, setForm] = useState({ name: '', phone: '', address: '', notes: '', openingBalance: 0 });

  const [stmtTarget, setStmtTarget] = useState<SupplierRow | null>(null);
  const [stmtFrom, setStmtFrom] = useState(monthStartIso());
  const [stmtTo, setStmtTo] = useState(todayIso());
  const [stmtData, setStmtData] = useState<StatementData | null>(null);

  const load = useCallback(async () => {
    try {
      setRows(await apiRequest<SupplierRow[]>(`/api/suppliers?search=${encodeURIComponent(search)}`));
    } catch (e: unknown) {
      onNotify('error', (e as Error).message);
    }
  }, [search, onNotify]);

  useEffect(() => {
    load();
  }, [load]);

  const loadStatement = useCallback(
    async (s: SupplierRow, f: string, t: string) => {
      try {
        setStmtData(await apiRequest<StatementData>(`/api/suppliers/${s.id}/statement?fromDate=${encodeURIComponent(f)}&toDate=${encodeURIComponent(t)}`));
      } catch (e: unknown) {
        onNotify('error', (e as Error).message);
      }
    },
    [onNotify]
  );

  const submitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editing) {
        await apiRequest(`/api/suppliers/${editing.id}`, { method: 'PUT', body: form });
        onNotify('success', 'تم تحديث بيانات المورد.');
      } else {
        await apiRequest('/api/suppliers', { method: 'POST', body: { ...form, openingBalance: Number(form.openingBalance) } });
        onNotify('success', 'تم إضافة المورد بنجاح.');
      }
      setOpenForm(false);
      await load();
    } catch (err: unknown) {
      onNotify('error', (err as Error).message);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="إدارة الموردين وكشوف الحساب"
        subtitle="موردو سعة الإنترنت ومطابع الكروت مع كشوف حساب تفصيلية ومستحقات دقيقة"
        actions={
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setForm({ name: '', phone: '', address: '', notes: '', openingBalance: 0 });
              setOpenForm(true);
            }}
            className={btnPrimary}
          >
            <Plus className="w-4 h-4" />
            إضافة مورد
          </button>
        }
      />

      <div className="relative max-w-sm">
        <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
        <input type="text" placeholder="بحث بالاسم أو الهاتف..." value={search} onChange={(e) => setSearch(e.target.value)} className={`${inputClass} pr-9`} />
      </div>

      {rows.length === 0 ? (
        <EmptyState
          title="لا يوجد موردون مسجلون"
          description="أضف موردي سعة الإنترنت أو الكروت المطبوعة لتتمكن من تسجيل فواتير الشراء وسندات الصرف."
          action={
            <button type="button" onClick={() => setOpenForm(true)} className={btnPrimary}>
              <Plus className="w-4 h-4" />
              إضافة أول مورد
            </button>
          }
        />
      ) : (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-xs text-slate-600 dark:text-slate-400">
                <th className="py-3 px-4 text-right font-semibold">اسم المورد</th>
                <th className="py-3 px-4 text-right font-semibold">الهاتف</th>
                <th className="py-3 px-4 text-left font-semibold">إجمالي المشتريات</th>
                <th className="py-3 px-4 text-left font-semibold">إجمالي المدفوع</th>
                <th className="py-3 px-4 text-left font-semibold">المستحق للمورد</th>
                <th className="py-3 px-4 text-right font-semibold">آخر حركة</th>
                <th className="py-3 px-4 text-center font-semibold">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {rows.map((s) => (
                <tr key={s.id}>
                  <td className="py-3 px-4 font-semibold">{s.name}</td>
                  <td className="py-3 px-4 font-mono-num text-xs text-slate-500">{s.phone || '—'}</td>
                  <td className="py-3 px-4 text-left font-mono-num">{formatMoney(s.total_purchases, sym)}</td>
                  <td className="py-3 px-4 text-left font-mono-num text-emerald-700 dark:text-emerald-400">{formatMoney(s.total_paid, sym)}</td>
                  <td className="py-3 px-4 text-left font-mono-num font-bold">{formatMoney(s.balance, sym)}</td>
                  <td className="py-3 px-4 font-mono-num text-xs text-slate-500">{s.last_activity || '—'}</td>
                  <td className="py-3 px-4">
                    <div className="flex items-center justify-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setStmtTarget(s);
                          loadStatement(s, stmtFrom, stmtTo);
                        }}
                        title="كشف حساب المورد"
                        className="p-1.5 rounded-lg text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/40"
                      >
                        <FileText className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditing(s);
                          setForm({ name: s.name, phone: s.phone, address: s.address, notes: s.notes, openingBalance: s.opening_balance });
                          setOpenForm(true);
                        }}
                        className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={openForm} onClose={() => setOpenForm(false)} title={editing ? 'تعديل بيانات المورد' : 'إضافة مورد جديد'} size="md">
        <form onSubmit={submitForm} className="space-y-4">
          <Field label="اسم المورد" required>
            <input type="text" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputClass} />
          </Field>
          <Field label="الهاتف">
            <input type="text" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className={inputClass} />
          </Field>
          {!editing && (
            <Field label="الرصيد الافتتاحي (موجب = مستحق للمورد)">
              <input type="number" step="any" value={form.openingBalance} onChange={(e) => setForm({ ...form, openingBalance: Number(e.target.value) })} className={inputClass} />
            </Field>
          )}
          <Field label="العنوان">
            <input type="text" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className={inputClass} />
          </Field>
          <Field label="ملاحظات">
            <input type="text" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className={inputClass} />
          </Field>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setOpenForm(false)} className={btnSecondary}>إلغاء</button>
            <button type="submit" className={btnPrimary}>حفظ</button>
          </div>
        </form>
      </Modal>

      <Modal open={!!stmtTarget} onClose={() => setStmtTarget(null)} title={`كشف حساب المورد: ${stmtTarget?.name || ''}`} size="xl">
        {stmtTarget && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="flex flex-wrap items-end gap-3">
                <Field label="من تاريخ"><input type="date" value={stmtFrom} onChange={(e) => setStmtFrom(e.target.value)} className={inputClass} /></Field>
                <Field label="إلى تاريخ"><input type="date" value={stmtTo} onChange={(e) => setStmtTo(e.target.value)} className={inputClass} /></Field>
                <button type="button" onClick={() => loadStatement(stmtTarget, stmtFrom, stmtTo)} className={btnPrimary}>عرض</button>
              </div>
              {stmtData && (
                <button
                  type="button"
                  onClick={() =>
                    onPrint({
                      title: `كشف حساب مورد (${stmtFrom} إلى ${stmtTo})`,
                      docNo: `STMT-S-${stmtTarget.id}`,
                      date: todayIso(),
                      partyLabel: 'المورد',
                      partyName: stmtTarget.name,
                      partyPhone: stmtTarget.phone,
                      columns: [
                        { key: 'date', label: 'التاريخ' },
                        { key: 'docNo', label: 'المرجع' },
                        { key: 'description', label: 'البيان' },
                        { key: 'debit', label: 'مدين (مسدد)', align: 'left', isMoney: true },
                        { key: 'credit', label: 'دائن (مشتريات)', align: 'left', isMoney: true },
                        { key: 'runningBalance', label: 'الرصيد', align: 'left', isMoney: true },
                      ],
                      rows: stmtData.lines,
                      summaryRows: [
                        { label: 'الرصيد الافتتاحي', value: stmtData.openingBalance },
                        { label: 'الرصيد الختامي للمورد', value: stmtData.closingBalance, highlight: true },
                      ],
                      tafqeetValue: Math.abs(stmtData.closingBalance),
                      allow80mm: false,
                    })
                  }
                  className={btnSecondary}
                >
                  <Printer className="w-4 h-4" />
                  طباعة / PDF
                </button>
              )}
            </div>
            {stmtData && (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800">
                      <th className="py-2.5 px-3 text-right">التاريخ</th>
                      <th className="py-2.5 px-3 text-right">المرجع</th>
                      <th className="py-2.5 px-3 text-right">البيان</th>
                      <th className="py-2.5 px-3 text-left">مدين</th>
                      <th className="py-2.5 px-3 text-left">دائن</th>
                      <th className="py-2.5 px-3 text-left">الرصيد</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    <tr className="bg-slate-50/50 dark:bg-slate-900/40 font-medium">
                      <td className="py-2 px-3 font-mono-num">{stmtFrom || '—'}</td>
                      <td className="py-2 px-3">—</td>
                      <td className="py-2 px-3">الرصيد الافتتاحي</td>
                      <td className="py-2 px-3 text-left">—</td>
                      <td className="py-2 px-3 text-left">—</td>
                      <td className="py-2 px-3 text-left font-mono-num font-bold">{formatMoney(stmtData.openingBalance, sym)}</td>
                    </tr>
                    {stmtData.lines.map((l, idx) => (
                      <tr key={idx}>
                        <td className="py-2 px-3 font-mono-num">{l.date}</td>
                        <td className="py-2 px-3 font-mono-num">{l.docNo}</td>
                        <td className="py-2 px-3">{l.description}</td>
                        <td className="py-2 px-3 text-left font-mono-num text-emerald-700 dark:text-emerald-400">{l.debit > 0 ? formatMoney(l.debit) : '—'}</td>
                        <td className="py-2 px-3 text-left font-mono-num">{l.credit > 0 ? formatMoney(l.credit) : '—'}</td>
                        <td className="py-2 px-3 text-left font-mono-num font-semibold">{formatMoney(l.runningBalance, sym)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
};
