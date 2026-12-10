import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

/*
 * Minimal key-value store with two backends:
 *  - Upstash Redis over its REST API (used whenever its env vars are set, e.g. on Vercel)
 *  - a JSON file on disk (local development / your own server)
 * Values are strings; hashes are string -> string maps.
 */

export interface KV {
  get(key: string): Promise<string | null>;
  /** `nx`: only set if missing (returns false if it existed). `ex`: expiry in seconds. */
  set(key: string, value: string, opts?: { ex?: number; nx?: boolean }): Promise<boolean>;
  del(key: string): Promise<void>;
  incr(key: string, ex?: number): Promise<number>;
  hgetall(key: string): Promise<Record<string, string>>;
  hmget(key: string, fields: string[]): Promise<(string | null)[]>;
  hset(key: string, values: Record<string, string>): Promise<void>;
}

// ---------- Upstash Redis (REST) ----------

function redis(url: string, token: string): KV {
  async function call(cmd: (string | number)[]) {
    const res = await fetch(url, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(cmd),
      cache: "no-store",
    });
    const json = (await res.json().catch(() => null)) as { result?: unknown; error?: string } | null;
    if (!res.ok || !json || json.error) throw new Error(`redis ${cmd[0]}: ${json?.error ?? res.status}`);
    return json.result;
  }
  return {
    get: async (k) => (await call(["GET", k])) as string | null,
    set: async (k, v, o = {}) => {
      const cmd: (string | number)[] = ["SET", k, v];
      if (o.ex) cmd.push("EX", Math.ceil(o.ex));
      if (o.nx) cmd.push("NX");
      return (await call(cmd)) === "OK";
    },
    del: async (k) => void (await call(["DEL", k])),
    incr: async (k, ex) => {
      const n = Number(await call(["INCR", k]));
      if (ex && n === 1) await call(["EXPIRE", k, Math.ceil(ex)]);
      return n;
    },
    hgetall: async (k) => {
      const flat = ((await call(["HGETALL", k])) ?? []) as string[];
      const out: Record<string, string> = {};
      for (let i = 0; i < flat.length; i += 2) out[flat[i]] = flat[i + 1];
      return out;
    },
    hmget: async (k, f) => (f.length ? ((await call(["HMGET", k, ...f])) as (string | null)[]) : []),
    hset: async (k, v) => {
      const flat = Object.entries(v).flat();
      if (flat.length) await call(["HSET", k, ...flat]);
    },
  };
}

// ---------- JSON file ----------

type FileData = { kv: Record<string, { v: string | Record<string, string>; exp?: number }> };

function file(dir: string): KV {
  const FILE = path.join(dir, "kv.json");
  const g = globalThis as { __journalKv?: FileData };

  function load(): FileData {
    if (g.__journalKv) return g.__journalKv;
    try {
      g.__journalKv = JSON.parse(readFileSync(FILE, "utf8")) as FileData;
    } catch (e) {
      // never start empty over an existing file we failed to parse
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      g.__journalKv = { kv: migrateOldDb(path.join(dir, "db.json")) };
    }
    return g.__journalKv;
  }
  function save() {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(FILE + ".tmp", JSON.stringify(load()), { mode: 0o600 });
    renameSync(FILE + ".tmp", FILE);
  }
  function entry(k: string) {
    const e = load().kv[k];
    if (e?.exp && e.exp < Date.now()) {
      delete load().kv[k];
      return undefined;
    }
    return e;
  }
  const str = (k: string) => {
    const v = entry(k)?.v;
    return typeof v === "string" ? v : null;
  };
  const hash = (k: string) => {
    const v = entry(k)?.v;
    return v && typeof v === "object" ? v : {};
  };

  return {
    get: async (k) => str(k),
    set: async (k, v, o = {}) => {
      if (o.nx && entry(k)) return false;
      load().kv[k] = { v, exp: o.ex ? Date.now() + o.ex * 1000 : undefined };
      save();
      return true;
    },
    del: async (k) => {
      delete load().kv[k];
      save();
    },
    incr: async (k, ex) => {
      const e = entry(k);
      const n = Number(typeof e?.v === "string" ? e.v : 0) + 1;
      load().kv[k] = { v: String(n), exp: e?.exp ?? (ex ? Date.now() + ex * 1000 : undefined) };
      save();
      return n;
    },
    hgetall: async (k) => ({ ...hash(k) }),
    hmget: async (k, f) => f.map((x) => hash(k)[x] ?? null),
    hset: async (k, v) => {
      load().kv[k] = { v: { ...hash(k), ...v } };
      save();
    },
  };
}

/** Converts the first version's data/db.json (if any) into key-value entries. */
function migrateOldDb(oldFile: string): FileData["kv"] {
  type Old = {
    users: Record<string, { name: string }>;
    sessions: Record<string, { uid: string; exp: number }>;
    data: Record<string, { seq: number; recs: Record<string, { rev: number; data: unknown }> }>;
  };
  let old: Old;
  try {
    old = JSON.parse(readFileSync(oldFile, "utf8"));
  } catch {
    return {};
  }
  const kv: FileData["kv"] = {};
  for (const [name, u] of Object.entries(old.users ?? {})) {
    kv["user:" + name] = { v: JSON.stringify(u) };
    kv["users:first"] ??= { v: name };
  }
  for (const [h, s] of Object.entries(old.sessions ?? {})) kv["session:" + h] = { v: JSON.stringify(s), exp: s.exp };
  for (const [uid, d] of Object.entries(old.data ?? {})) {
    const revs: Record<string, string> = {};
    const recs: Record<string, string> = {};
    for (const [k, r] of Object.entries(d.recs)) {
      revs[k] = String(r.rev);
      recs[k] = JSON.stringify(r.data);
    }
    kv[`data:${uid}:seq`] = { v: String(d.seq) };
    kv[`data:${uid}:revs`] = { v: revs };
    kv[`data:${uid}:recs`] = { v: recs };
  }
  return kv;
}

// ---------- pick a backend ----------

let kv: KV | undefined;

export class StorageNotConfigured extends Error {}

export function store(): KV {
  if (kv) return kv;
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) return (kv = redis(url.replace(/\/$/, ""), token));
  // serverless hosts have no persistent disk: refuse instead of silently losing data
  if (process.env.VERCEL) {
    throw new StorageNotConfigured(
      "No database connected. In Vercel: Storage → Upstash for Redis → connect it to this project, then redeploy.",
    );
  }
  return (kv = file(process.env.DATA_DIR || path.join(process.cwd(), "data")));
}

/** Runs `fn` while holding a short lock, so two devices syncing at once can't interleave. */
export async function withLock<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const key = "lock:" + name;
  const id = Math.random().toString(36).slice(2);
  for (let i = 0; ; i++) {
    if (await store().set(key, id, { nx: true, ex: 15 })) break;
    if (i >= 40) throw new Error("busy");
    await new Promise((r) => setTimeout(r, 100 + Math.random() * 100));
  }
  try {
    return await fn();
  } finally {
    if ((await store().get(key)) === id) await store().del(key);
  }
}
