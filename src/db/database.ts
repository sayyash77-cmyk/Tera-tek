/**
 * SQLite Database Connection Manager.
 * Supports both persistent local database (data/tera_pro.db) and isolated in-memory databases for tests.
 */

import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { initializeSchema } from './schema.ts';
import { seedSystemDefaults } from './seed.ts';

let singletonDb: Database.Database | null = null;

export function createDatabase(dbPath: string): Database.Database {
  if (dbPath !== ':memory:') {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
  const db = new Database(dbPath);
  initializeSchema(db);
  seedSystemDefaults(db);
  return db;
}

export function getDb(): Database.Database {
  if (!singletonDb) {
    const dbFile = process.env.TERA_PRO_DB_PATH || path.resolve(process.cwd(), 'data', 'tera_pro.db');
    singletonDb = createDatabase(dbFile);
  }
  return singletonDb;
}

export function closeDb(): void {
  if (singletonDb) {
    singletonDb.close();
    singletonDb = null;
  }
}
