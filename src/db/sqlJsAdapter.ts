/**
 * On-Device SQLite (sql.js WebAssembly) Adapter with better-sqlite3 API Compatibility
 * and IndexedDB Persistence for 100% Serverless Offline Android APK / PWA Execution.
 */

import type Database from 'better-sqlite3';
import initSqlJs, { type Database as SqlJsRawDb, type SqlValue } from 'sql.js';
import { initializeSchema } from './schema.ts';
import { seedSystemDefaults } from './seed.ts';

const IDB_NAME = 'tera_pro_offline_sqlite';
const IDB_STORE = 'databases';
const IDB_KEY = 'tera_pro_main_v1';

function normalizeParam(val: unknown): SqlValue {
  if (val === undefined || val === null) return null;
  if (typeof val === 'boolean') return val ? 1 : 0;
  if (typeof val === 'number' || typeof val === 'string' || val instanceof Uint8Array) return val;
  return String(val);
}

export interface OfflineDatabaseHandle {
  db: Database.Database;
  exportBytes: () => Uint8Array;
  persistNow: () => Promise<void>;
  close: () => void;
}

/**
 * Wraps a raw sql.js Database instance with the synchronous better-sqlite3
 * interface used across Tera Pro's schema, seed, and service modules.
 */
export function wrapSqlJsDatabase(rawDb: SqlJsRawDb): Database.Database {
  let txDepth = 0;

  const prepare = (sql: string) => {
    return {
      run(...params: unknown[]) {
        const stmt = rawDb.prepare(sql);
        try {
          if (params.length > 0) {
            stmt.bind(params.map(normalizeParam));
          }
          stmt.step();
          const changes = rawDb.getRowsModified();
          const idRes = rawDb.exec('SELECT last_insert_rowid()');
          const lastInsertRowid = Number(idRes[0]?.values?.[0]?.[0] ?? 0);
          return { changes, lastInsertRowid };
        } finally {
          stmt.free();
        }
      },
      get(...params: unknown[]) {
        const stmt = rawDb.prepare(sql);
        try {
          if (params.length > 0) {
            stmt.bind(params.map(normalizeParam));
          }
          if (!stmt.step()) return undefined;
          return stmt.getAsObject();
        } finally {
          stmt.free();
        }
      },
      all(...params: unknown[]) {
        const stmt = rawDb.prepare(sql);
        try {
          if (params.length > 0) {
            stmt.bind(params.map(normalizeParam));
          }
          const rows: Array<Record<string, SqlValue>> = [];
          while (stmt.step()) {
            rows.push(stmt.getAsObject());
          }
          return rows;
        } finally {
          stmt.free();
        }
      },
    };
  };

  const exec = (sql: string) => {
    rawDb.exec(sql);
    return adapter;
  };

  const pragma = (pragmaSql: string) => {
    const trimmed = pragmaSql.trim();
    if (trimmed.includes('=')) {
      rawDb.exec(`PRAGMA ${trimmed};`);
      return [];
    }
    return prepare(`PRAGMA ${trimmed};`).all();
  };

  const transaction = <F extends (...args: unknown[]) => unknown>(fn: F) => {
    return (...args: Parameters<F>): ReturnType<F> => {
      const isRoot = txDepth === 0;
      const spName = `sp_tera_${txDepth}`;
      txDepth++;
      try {
        if (isRoot) {
          rawDb.exec('BEGIN TRANSACTION;');
        } else {
          rawDb.exec(`SAVEPOINT ${spName};`);
        }
        const result = fn(...args) as ReturnType<F>;
        if (isRoot) {
          rawDb.exec('COMMIT;');
        } else {
          rawDb.exec(`RELEASE SAVEPOINT ${spName};`);
        }
        return result;
      } catch (err) {
        try {
          if (isRoot) {
            rawDb.exec('ROLLBACK;');
          } else {
            rawDb.exec(`ROLLBACK TO SAVEPOINT ${spName}; RELEASE SAVEPOINT ${spName};`);
          }
        } catch {
          // Ignore rollback failure if transaction was already aborted by SQLite
        }
        throw err;
      } finally {
        txDepth--;
      }
    };
  };

  const adapter = {
    prepare,
    exec,
    pragma,
    transaction,
    close: () => rawDb.close(),
  };

  return adapter as unknown as Database.Database;
}

// ========================= INDEXEDDB STORAGE =========================

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB غير متاح في هذه البيئة.'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const idb = req.result;
      if (!idb.objectStoreNames.contains(IDB_STORE)) {
        idb.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('فشل فتح قاعدة البيانات المحلية IndexedDB.'));
  });
}

async function loadSavedBytes(): Promise<Uint8Array | null> {
  if (typeof indexedDB === 'undefined') return null;
  try {
    const idb = await openIdb();
    return await new Promise<Uint8Array | null>((resolve, reject) => {
      const tx = idb.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(IDB_KEY);
      req.onsuccess = () => {
        const val = req.result;
        if (val instanceof Uint8Array) resolve(val);
        else if (val instanceof ArrayBuffer) resolve(new Uint8Array(val));
        else resolve(null);
      };
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => idb.close();
    });
  } catch {
    return null;
  }
}

async function saveBytes(bytes: Uint8Array): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const idb = await openIdb();
  await new Promise<void>((resolve, reject) => {
    const tx = idb.transaction(IDB_STORE, 'readwrite');
    const store = tx.objectStore(IDB_STORE);
    store.put(bytes, IDB_KEY);
    tx.oncomplete = () => {
      idb.close();
      resolve();
    };
    tx.onerror = () => {
      idb.close();
      reject(tx.error || new Error('فشل حفظ قاعدة البيانات المحلية.'));
    };
  });
}

// ========================= INITIALIZATION =========================

export async function createOfflineSqlJsDatabase(opts?: {
  inMemoryOnly?: boolean;
  wasmUrl?: string;
}): Promise<OfflineDatabaseHandle> {
  const initFn =
    typeof initSqlJs === 'function'
      ? initSqlJs
      : (initSqlJs as unknown as { default: typeof initSqlJs }).default;

  const isBrowser = typeof window !== 'undefined' && typeof document !== 'undefined';
  const SQL = await initFn(
    isBrowser
      ? {
          locateFile: () => opts?.wasmUrl || '/sql-wasm.wasm',
        }
      : undefined
  );

  const existingBytes = opts?.inMemoryOnly ? null : await loadSavedBytes();
  const rawDb = existingBytes ? new SQL.Database(existingBytes) : new SQL.Database();
  const db = wrapSqlJsDatabase(rawDb);

  initializeSchema(db);
  seedSystemDefaults(db);

  const persistNow = async () => {
    if (opts?.inMemoryOnly) return;
    await saveBytes(rawDb.export());
  };

  if (!existingBytes && !opts?.inMemoryOnly) {
    await persistNow();
  }

  return {
    db,
    exportBytes: () => rawDb.export(),
    persistNow,
    close: () => rawDb.close(),
  };
}
