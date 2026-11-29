/**
 * Independent Arabic RTL PDF & Print Engine (A4 & 80mm Thermal).
 * Renders native Arabic ligatures with repeating table headers, Arabic Tafqeet,
 * business branding, party details, totals, and signature block.
 */

import React, { useState } from 'react';
import { Download, Printer, X } from 'lucide-react';
import { tafqeetAmount } from '../domain/tafqeet.ts';
import { formatMoney } from '../lib/api.ts';

export interface PrintableDocument {
  title: string;
  docNo: string;
  date: string;
  partyLabel?: string;
  partyName?: string;
  partyPhone?: string;
  partyAddress?: string;
  columns: Array<{ key: string; label: string; align?: 'right' | 'left' | 'center'; isMoney?: boolean }>;
  rows: Array<Record<string, unknown>>;
  summaryRows?: Array<{ label: string; value: number; highlight?: boolean }>;
  tafqeetValue?: number;
  notes?: string;
  allow80mm?: boolean;
}

export const PrintDocumentModal: React.FC<{
  doc: PrintableDocument | null;
  settings: Record<string, string>;
  onClose: () => void;
}> = ({ doc, settings, onClose }) => {
  const [paperSize, setPaperSize] = useState<'A4' | '80mm'>('A4');
  if (!doc) return null;

  const currency = settings.currency || 'YER';
  const symbol = settings.currency_symbol || 'ر.ي';
  const businessName = settings.business_name || 'Tera Pro';
  const businessPhone = settings.business_phone || '';
  const businessAddress = settings.business_address || '';
  const footerText = settings.invoice_footer || 'شكراً لتعاملكم معنا';

  const handlePrint = () => {
    window.print();
  };

  const escapeHtml = (str: string) =>
    str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  const handleDownloadHtml = () => {
    const el = document.getElementById('tera-print-surface');
    if (!el) return;
    const clone = el.cloneNode(true) as HTMLElement;
    const serialized = new XMLSerializer().serializeToString(clone);
    const safeTitle = escapeHtml(`${doc.title} - ${doc.docNo}`);
    const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${safeTitle}</title>
    <link href="https://fonts.googleapis.com/css2?family=Cairo:wght@600;700&family=IBM+Plex+Sans+Arabic:wght@400;600&display=swap" rel="stylesheet">
    <style>
      body{font-family:'IBM Plex Sans Arabic',sans-serif;direction:rtl;margin:20px;color:#0f172a;background:#fff}
      table{width:100%;border-collapse:collapse;margin-top:14px}
      th,td{border:1px solid #cbd5e1;padding:7px 9px;font-size:12px}
      th{background:#f1f5f9;font-weight:700}
      thead{display:table-header-group}
      .num{font-variant-numeric:tabular-nums;direction:ltr;unicode-bidi:isolate}
    </style></head><body>${serialized}</body></html>`;
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(doc.docNo || 'document').replace(/[^a-zA-Z0-9_-]/g, '_')}.html`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-slate-950/70 p-2 sm:p-6 overflow-y-auto">
      {/* Toolbar (hidden during print) */}
      <div className="no-print mx-auto w-full max-w-4xl flex flex-wrap items-center justify-between gap-3 rounded-t-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-3">
        <div className="flex items-center gap-3">
          <span className="text-sm font-bold text-slate-900 dark:text-slate-100">معاينة الطباعة و PDF</span>
          {doc.allow80mm !== false && (
            <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setPaperSize('A4')}
                className={`px-3 py-1 rounded-md font-medium ${paperSize === 'A4' ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white' : 'text-slate-600 dark:text-slate-400'}`}
              >
                ورق A4
              </button>
              <button
                type="button"
                onClick={() => setPaperSize('80mm')}
                className={`px-3 py-1 rounded-md font-medium ${paperSize === '80mm' ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white' : 'text-slate-600 dark:text-slate-400'}`}
              >
                حراري 80mm
              </button>
            </div>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handlePrint}
            className="inline-flex items-center gap-2 rounded-lg bg-teal-700 hover:bg-teal-800 px-4 py-1.5 text-xs font-medium text-white"
          >
            <Printer className="w-4 h-4" />
            طباعة / حفظ PDF
          </button>
          <button
            type="button"
            onClick={handleDownloadHtml}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Download className="w-4 h-4" />
            حفظ نسخة
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Printable Surface */}
      <div className="mx-auto w-full max-w-4xl bg-slate-100 dark:bg-slate-950/90 p-4 sm:p-8 rounded-b-xl overflow-x-auto">
        <div
          id="tera-print-surface"
          className={`mx-auto bg-white text-slate-900 shadow-sm border border-slate-200 p-6 sm:p-8 ${
            paperSize === '80mm' ? 'print-80mm max-w-[80mm] text-xs p-4' : 'print-a4 max-w-[210mm] text-sm'
          }`}
        >
          {/* Business Header */}
          <div className={`flex ${paperSize === '80mm' ? 'flex-col text-center gap-2' : 'items-start justify-between'} pb-4 border-b-2 border-slate-900`}>
            <div className="flex items-center gap-3 justify-center">
              <img src="/icon.svg" alt="Tera Pro" className="w-10 h-10 rounded-lg shrink-0" />
              <div>
                <div className="text-lg font-extrabold text-slate-900">{businessName}</div>
                {businessPhone && <div className="text-xs text-slate-600 num">{businessPhone}</div>}
                {businessAddress && <div className="text-xs text-slate-600">{businessAddress}</div>}
              </div>
            </div>
            <div className={paperSize === '80mm' ? 'text-center pt-2 border-t border-slate-200' : 'text-left'}>
              <div className="text-base font-bold text-slate-900">{doc.title}</div>
              <div className="text-xs text-slate-600 mt-1">
                رقم المستند: <strong className="font-mono-num">{doc.docNo}</strong>
              </div>
              <div className="text-xs text-slate-600">
                التاريخ: <strong className="font-mono-num">{doc.date}</strong>
              </div>
            </div>
          </div>

          {/* Party info */}
          {doc.partyName && (
            <div className="mt-4 py-2.5 px-3 bg-slate-50 border border-slate-200 rounded-md flex flex-wrap justify-between gap-2 text-xs">
              <div>
                <span className="text-slate-500">{doc.partyLabel || 'الجهة'}: </span>
                <strong className="text-slate-900">{doc.partyName}</strong>
              </div>
              {doc.partyPhone && (
                <div>
                  <span className="text-slate-500">الهاتف: </span>
                  <span className="font-mono-num">{doc.partyPhone}</span>
                </div>
              )}
              {doc.partyAddress && (
                <div>
                  <span className="text-slate-500">العنوان: </span>
                  <span>{doc.partyAddress}</span>
                </div>
              )}
            </div>
          )}

          {/* Data Table with repeating thead */}
          <table className="w-full mt-4 border-collapse text-xs">
            <thead>
              <tr className="bg-slate-100 text-slate-800 border-y border-slate-300">
                {doc.columns.map((col) => (
                  <th
                    key={col.key}
                    className={`py-2 px-2 font-bold border border-slate-300 ${
                      col.align === 'left' ? 'text-left' : col.align === 'center' ? 'text-center' : 'text-right'
                    }`}
                  >
                    {col.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {doc.rows.map((row, idx) => (
                <tr key={idx} className="border-b border-slate-200">
                  {doc.columns.map((col) => {
                    const raw = row[col.key];
                    const rendered = col.isMoney ? formatMoney(Number(raw ?? 0)) : String(raw ?? '—');
                    return (
                      <td
                        key={col.key}
                        className={`py-1.5 px-2 border border-slate-200 ${col.isMoney ? 'font-mono-num' : ''} ${
                          col.align === 'left' ? 'text-left' : col.align === 'center' ? 'text-center' : 'text-right'
                        }`}
                      >
                        {rendered}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>

          {/* Summary Totals */}
          {doc.summaryRows && doc.summaryRows.length > 0 && (
            <div className={`mt-4 ${paperSize === '80mm' ? 'w-full' : 'mr-auto max-w-xs'} space-y-1.5 text-xs`}>
              {doc.summaryRows.map((s, i) => (
                <div
                  key={i}
                  className={`flex items-center justify-between py-1.5 px-3 rounded ${
                    s.highlight ? 'bg-slate-900 text-white font-bold text-sm' : 'bg-slate-50 border border-slate-200'
                  }`}
                >
                  <span>{s.label}</span>
                  <span className="font-mono-num">{formatMoney(s.value, symbol)}</span>
                </div>
              ))}
            </div>
          )}

          {/* Arabic Tafqeet */}
          {doc.tafqeetValue !== undefined && (
            <div className="mt-4 py-2 px-3 border border-slate-300 rounded text-xs bg-slate-50">
              <span className="text-slate-500">المبلغ كتابةً: </span>
              <strong className="text-slate-900">{tafqeetAmount(doc.tafqeetValue, currency)}</strong>
            </div>
          )}

          {doc.notes && (
            <div className="mt-3 text-xs text-slate-600">
              <strong>ملاحظات:</strong> {doc.notes}
            </div>
          )}

          {/* Signature & Footer */}
          <div className="mt-8 pt-4 border-t border-slate-300 flex items-center justify-between text-xs text-slate-600">
            <div>توقيع المستلم: ________________</div>
            <div>توقيع المحاسب / الختم: ________________</div>
          </div>
          <div className="mt-4 text-center text-[11px] text-slate-500">{footerText}</div>
        </div>
      </div>
    </div>
  );
};
