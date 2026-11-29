/**
 * Tera Pro Typed API Client, Formatters, and UTF-8 BOM CSV Exporter.
 */

import { localApiRequest } from './localApi.ts';

export class ApiError extends Error {
  code?: string;
  duplicates?: Array<{ id: number; name: string; phone: string }>;
  constructor(message: string, code?: string, duplicates?: Array<{ id: number; name: string; phone: string }>) {
    super(message);
    this.code = code;
    this.duplicates = duplicates;
  }
}

export async function apiRequest<T = unknown>(
  url: string,
  options?: { method?: string; body?: unknown }
): Promise<T> {
  try {
    return await localApiRequest<T>(url, options);
  } catch (err: unknown) {
    const e = err as Error & {
      code?: string;
      duplicates?: Array<{ id: number; name: string; phone: string }>;
    };
    throw new ApiError(
      e.message || 'حدث خطأ أثناء تنفيذ العملية في قاعدة البيانات المحلية.',
      e.code,
      e.duplicates
    );
  }
}

export function formatMoney(value: number | string | null | undefined, symbol = ''): string {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return symbol ? `0.00 ${symbol}` : '0.00';
  const formatted = num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return symbol ? `${formatted} ${symbol}` : formatted;
}

export function formatQty(value: number | string | null | undefined, decimals = 2): string {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return '0';
  return num.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: decimals });
}

export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function monthStartIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}

/**
 * Exports rows to UTF-8 with BOM CSV so Arabic text opens cleanly in Microsoft Excel and mobile viewers.
 */
export function exportToCsv(filename: string, headers: Array<{ key: string; label: string }>, rows: Array<Record<string, unknown>>): void {
  const escapeCell = (val: unknown) => {
    const str = val === null || val === undefined ? '' : String(val);
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const lines = [
    headers.map((h) => escapeCell(h.label)).join(','),
    ...rows.map((row) => headers.map((h) => escapeCell(row[h.key])).join(',')),
  ];
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
