import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Download, KeyRound, ShieldCheck, Upload } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { Field, PageHeader, SegmentedTabs, btnDanger, btnPrimary, btnSecondary, inputClass } from '../components/UI.tsx';
import type { AppPageProps } from './DashboardPage.tsx';

export const SystemPage: React.FC<AppPageProps> = ({ settings, onNotify, onSettingsChanged }) => {
  const [tab, setTab] = useState('settings');
  const [form, setForm] = useState<Record<string, string>>(settings);
  const [saving, setSaving] = useState(false);

  // Backup & Restore state
  const [uploadedBackup, setUploadedBackup] = useState<unknown>(null);
  const [validationReport, setValidationReport] = useState<{
    valid: boolean;
    errors: string[];
    warnings: string[];
    summary: { createdAt: string; schemaVersion: number; counts: Record<string, number>; journalEntriesChecked: number; unbalancedEntries: number };
  } | null>(null);

  // Activation state
  const [licenseCode, setLicenseCode] = useState('');

  // Audit logs
  const [auditLogs, setAuditLogs] = useState<Array<{ id: number; action_type: string; entity_type: string; reference_no: string; summary: string; reason: string; created_at: string }>>([]);

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  const loadAudit = useCallback(async () => {
    try {
      setAuditLogs(await apiRequest<typeof auditLogs>('/api/audit-logs?limit=200'));
    } catch (e: unknown) {
      onNotify('error', (e as Error).message);
    }
  }, [onNotify]);

  useEffect(() => {
    if (tab === 'audit') loadAudit();
  }, [tab, loadAudit]);

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest('/api/settings', { method: 'PUT', body: form });
      onNotify('success', 'تم حفظ إعدادات التطبيق بنجاح.');
      onSettingsChanged?.();
    } catch (err: unknown) {
      onNotify('error', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleExportBackup = async () => {
    try {
      const payload = await apiRequest<Record<string, unknown>>('/api/backup/export');
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `tera-pro-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      onNotify('success', 'تم تصدير النسخة الاحتياطية الكاملة بنجاح مع البصمة الرقمية.');
    } catch (err: unknown) {
      onNotify('error', (err as Error).message);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      setUploadedBackup(parsed);
      const report = await apiRequest<typeof validationReport>('/api/backup/validate', { method: 'POST', body: parsed });
      setValidationReport(report);
    } catch {
      setUploadedBackup(null);
      setValidationReport({
        valid: false,
        errors: ['تعذر قراءة الملف — تأكد من أنه ملف JSON صالح خاص بـ Tera Pro.'],
        warnings: [],
        summary: { createdAt: '', schemaVersion: 0, counts: {}, journalEntriesChecked: 0, unbalancedEntries: 0 },
      });
    }
  };

  const handleRestore = async () => {
    if (!uploadedBackup || !validationReport?.valid) return;
    try {
      await apiRequest('/api/backup/restore', { method: 'POST', body: uploadedBackup });
      onNotify('success', 'تمت استعادة النسخة الاحتياطية بنجاح بعد حفظ نسخة وقائية من البيانات السابقة.');
      setUploadedBackup(null);
      setValidationReport(null);
      onSettingsChanged?.();
    } catch (err: unknown) {
      onNotify('error', (err as Error).message);
    }
  };

  const handleActivate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest<{ message: string }>('/api/activation', { method: 'POST', body: { code: licenseCode } });
      onNotify('success', res.message);
      setLicenseCode('');
      onSettingsChanged?.();
    } catch (err: unknown) {
      onNotify('error', (err as Error).message);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="الإعدادات، النسخ الاحتياطي، التفعيل وسجل العمليات"
        subtitle="التحكم الكامل ببيانات النشاط، سياسة عجز السعة، النسخ والاستعادة الآمنة، التفعيل المحلي، وسجل التدقيق"
      />

      <SegmentedTabs
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'settings', label: 'إعدادات النشاط والنظام' },
          { id: 'backup', label: 'النسخ الاحتياطي والاستعادة' },
          { id: 'activation', label: 'التفعيل المحلي' },
          { id: 'audit', label: 'سجل العمليات (Audit Log)' },
        ]}
      />

      {tab === 'settings' && (
        <form onSubmit={saveSettings} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5 max-w-3xl">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label="اسم النشاط / الشبكة">
              <input type="text" value={form.business_name || ''} onChange={(e) => setForm({ ...form, business_name: e.target.value })} className={inputClass} />
            </Field>
            <Field label="رقم الهاتف">
              <input type="text" value={form.business_phone || ''} onChange={(e) => setForm({ ...form, business_phone: e.target.value })} className={inputClass} />
            </Field>
            <Field label="العنوان">
              <input type="text" value={form.business_address || ''} onChange={(e) => setForm({ ...form, business_address: e.target.value })} className={inputClass} />
            </Field>
            <Field label="العملة">
              <select
                value={form.currency || 'YER'}
                onChange={(e) => {
                  const symbols: Record<string, string> = { YER: 'ر.ي', SAR: 'ر.س', USD: '$', EGP: 'ج.م', AED: 'د.إ', JOD: 'د.أ', IQD: 'د.ع', SYP: 'ل.س' };
                  setForm({ ...form, currency: e.target.value, currency_symbol: symbols[e.target.value] || e.target.value });
                }}
                className={inputClass}
              >
                <option value="YER">ريال يمني (YER)</option>
                <option value="SAR">ريال سعودي (SAR)</option>
                <option value="USD">دولار أمريكي (USD)</option>
                <option value="EGP">جنيه مصري (EGP)</option>
                <option value="AED">درهم إماراتي (AED)</option>
                <option value="JOD">دينار أردني (JOD)</option>
                <option value="IQD">دينار عراقي (IQD)</option>
                <option value="SYP">ليرة سورية (SYP)</option>
              </select>
            </Field>
            <Field label="حد تنبيه انخفاض السعة الرقمية (GB)">
              <input type="number" value={form.low_capacity_threshold || '100'} onChange={(e) => setForm({ ...form, low_capacity_threshold: e.target.value })} className={inputClass} />
            </Field>
            <Field label="حد تنبيه الديون المتأخرة (أيام)">
              <input type="number" value={form.overdue_days_threshold || '30'} onChange={(e) => setForm({ ...form, overdue_days_threshold: e.target.value })} className={inputClass} />
            </Field>
          </div>

          <Field label="تذييل الفواتير والمطبوعات">
            <input type="text" value={form.invoice_footer || ''} onChange={(e) => setForm({ ...form, invoice_footer: e.target.value })} className={inputClass} />
          </Field>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 space-y-2">
            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={form.allow_capacity_deficit === '1'}
                onChange={(e) => setForm({ ...form, allow_capacity_deficit: e.target.checked ? '1' : '0' })}
                className="mt-1"
              />
              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">السماح بالبيع بعجز سعة رقمية (متوقف افتراضياً)</div>
                <div className="text-xs text-slate-500 mt-0.5">
                  عند التفعيل، يسمح النظام ببيع سعة أكبر من المخزون المتاح ويسجل الفرق في حساب عجز مستقل (دون جعل المخزون سالباً أو إفساد متوسط التكلفة)، ويغطيه تلقائياً عند أول شراء سعة.
                </div>
              </div>
            </label>
          </div>

          <div className="flex justify-end">
            <button type="submit" disabled={saving} className={btnPrimary}>
              {saving ? 'جاري الحفظ...' : 'حفظ الإعدادات'}
            </button>
          </div>
        </form>
      )}

      {tab === 'backup' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">تصدير نسخة احتياطية كاملة</h2>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              يتم تصدير جميع جداول قاعدة البيانات في ملف JSON موثق ببصمة SHA-256 للتحقق من سلامة البيانات قبل أي استعادة مستقبلية.
            </p>
            <button type="button" onClick={handleExportBackup} className={btnPrimary}>
              <Download className="w-4 h-4" />
              تنزيل نسخة احتياطية (JSON)
            </button>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">استعادة آمنة مع فحص السلامة</h2>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              يفحص النظام سلامة المخطط، البصمة الرقمية، توازن جميع القيود، عدم سلبية المخزون، والروابط المرجعية قبل الاستعادة، وينشئ نسخة وقائية تلقائية.
            </p>
            <label className={`${btnSecondary} cursor-pointer inline-flex`}>
              <Upload className="w-4 h-4" />
              اختيار ملف نسخة احتياطية للمعاينة
              <input type="file" accept=".json,application/json" onChange={handleFileUpload} className="hidden" />
            </label>

            {validationReport && (
              <div className={`rounded-lg border p-4 text-xs space-y-2 ${validationReport.valid ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/30' : 'border-rose-300 dark:border-rose-800 bg-rose-50/50 dark:bg-rose-950/30'}`}>
                <div className="font-bold text-sm">
                  {validationReport.valid ? 'نتيجة الفحص: النسخة سليمة وجاهزة للاستعادة' : 'نتيجة الفحص: تم رفض النسخة لوجود أخطاء'}
                </div>
                {validationReport.errors.map((err, i) => (
                  <div key={i} className="text-rose-700 dark:text-rose-300">• {err}</div>
                ))}
                {validationReport.valid && (
                  <>
                    <div className="text-slate-700 dark:text-slate-300">
                      تاريخ النسخة: <span className="font-mono-num">{validationReport.summary.createdAt}</span> · القيود المفحوصة: {validationReport.summary.journalEntriesChecked} (غير متوازن: {validationReport.summary.unbalancedEntries})
                    </div>
                    <button type="button" onClick={handleRestore} className={btnDanger}>
                      <ShieldCheck className="w-4 h-4" />
                      تأكيد استبدال البيانات واستعادة النسخة
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'activation' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5 max-w-xl">
          <div className="flex items-center gap-3">
            <KeyRound className="w-5 h-5 text-teal-600" />
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">التفعيل المحلي دون اتصال (Offline Activation)</h2>
              <p className="text-xs text-slate-500">لا يتطلب اتصالاً بالإنترنت ولا يحتوي التطبيق على أي مفاتيح توقيع خاصة</p>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4 space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-slate-500">معرّف الجهاز (Machine ID):</span>
              <strong className="font-mono-num">{settings.activation_machine_id}</strong>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">حالة الترخيص:</span>
              <strong className={settings.activation_status === 'ACTIVATED' ? 'text-emerald-700 dark:text-emerald-400' : ''}>
                {settings.activation_status === 'ACTIVATED' ? `مُفعّل (${settings.activation_edition})` : 'نسخة تشغيل قياسية (الوظائف الأساسية متاحة محلياً)'}
              </strong>
            </div>
          </div>

          {settings.activation_status === 'ACTIVATED' ? (
            <div className="inline-flex items-center gap-2 text-sm text-emerald-700 dark:text-emerald-400 font-medium">
              <CheckCircle2 className="w-4 h-4" />
              الترخيص نشط ومربوط بهذا الجهاز ({settings.activation_code})
            </div>
          ) : (
            <form onSubmit={handleActivate} className="space-y-3">
              <Field label="رمز التفعيل" hint="الصيغة: TERA-XXXXXXXX-XXXX-XXXX">
                <input
                  type="text"
                  required
                  value={licenseCode}
                  onChange={(e) => setLicenseCode(e.target.value)}
                  placeholder="TERA-PR202612-XXXX-XXXX"
                  className={`${inputClass} font-mono-num`}
                />
              </Field>
              <button type="submit" className={btnPrimary}>تحقق وتفعيل محلياً</button>
            </form>
          )}
        </div>
      )}

      {tab === 'audit' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-slate-600 dark:text-slate-400">
                <th className="py-3 px-4 text-right">الوقت</th>
                <th className="py-3 px-4 text-right">الإجراء</th>
                <th className="py-3 px-4 text-right">الوحدة</th>
                <th className="py-3 px-4 text-right">المرجع</th>
                <th className="py-3 px-4 text-right">الملخص</th>
                <th className="py-3 px-4 text-right">السبب</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {auditLogs.map((log) => (
                <tr key={log.id}>
                  <td className="py-2.5 px-4 font-mono-num text-slate-500">{log.created_at}</td>
                  <td className="py-2.5 px-4 font-semibold">{log.action_type}</td>
                  <td className="py-2.5 px-4">{log.entity_type}</td>
                  <td className="py-2.5 px-4 font-mono-num">{log.reference_no || '—'}</td>
                  <td className="py-2.5 px-4">{log.summary}</td>
                  <td className="py-2.5 px-4 text-slate-500">{log.reason || '—'}</td>
                </tr>
              ))}
              {auditLogs.length === 0 && (
                <tr><td colSpan={6} className="py-8 text-center text-slate-500">لا توجد عمليات مسجلة في السجل بعد.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
