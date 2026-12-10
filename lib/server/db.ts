import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

/*
 * Tiny JSON-file database. The whole file is held in memory and rewritten
 * atomically (write temp file, then rename) after each change. Fine for a
 * personal journal on a single server process.
 */

export type Rec = { rev: number; data: unknown };
export type DB = {
  users: Record<string, { id: string; name: string; salt: string; hash: string; created: number }>; // by name
  sessions: Record<string, { uid: string; exp: number }>; // by sha256(token)
  data: Record<string, { seq: number; recs: Record<string, Rec> }>; // by user id
};

const DIR = process.env.DATA_DIR || path.join(process.cwd(), "data");
const FILE = path.join(DIR, "db.json");

// shared across route bundles in the same process
const g = globalThis as { __journalDb?: DB };

export function db(): DB {
  if (!g.__journalDb) {
    try {
      g.__journalDb = JSON.parse(readFileSync(FILE, "utf8")) as DB;
    } catch (e) {
      // never start empty over an existing file we failed to parse
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      g.__journalDb = { users: {}, sessions: {}, data: {} };
    }
  }
  return g.__journalDb;
}

export function save() {
  mkdirSync(DIR, { recursive: true, mode: 0o700 });
  const tmp = FILE + ".tmp";
  writeFileSync(tmp, JSON.stringify(db()), { mode: 0o600 });
  renameSync(tmp, FILE);
}
