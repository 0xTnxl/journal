import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { db, save } from "./db";

const COOKIE = "journal_session";
const DAY = 86_400_000;
const TTL = 400 * DAY; // browsers cap cookie lifetime at ~400 days

const sha = (t: string) => createHash("sha256").update(t).digest();

function scryptHash(password: string, salt: Buffer) {
  return new Promise<Buffer>((ok, fail) =>
    scrypt(password.normalize("NFKC"), salt, 64, { N: 16384, r: 8, p: 1 }, (e, key) => (e ? fail(e) : ok(key))),
  );
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const hash = await scryptHash(password, salt);
  return { salt: salt.toString("base64"), hash: hash.toString("base64") };
}

export async function verifyPassword(password: string, salt: string, hash: string) {
  const got = await scryptHash(password, Buffer.from(salt, "base64"));
  const want = Buffer.from(hash, "base64");
  return got.length === want.length && timingSafeEqual(got, want);
}

export function safeEqual(a: string, b: string) {
  return timingSafeEqual(sha(a), sha(b));
}

function token(req: Request) {
  return req.headers.get("cookie")?.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`))?.[1] ?? null;
}

function cookie(req: Request, value: string, maxAgeMs: number) {
  // Secure only over https, so plain-http LAN access (phone -> laptop) still works
  const https = new URL(req.url).protocol === "https:" || req.headers.get("x-forwarded-proto") === "https";
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(maxAgeMs / 1000)}${https ? "; Secure" : ""}`;
}

/** Creates a session and returns the Set-Cookie header value. */
export function startSession(req: Request, uid: string) {
  const d = db();
  const now = Date.now();
  for (const [k, s] of Object.entries(d.sessions)) if (s.exp < now) delete d.sessions[k];
  const t = randomBytes(32).toString("base64url");
  d.sessions[sha(t).toString("hex")] = { uid, exp: now + TTL };
  save();
  return cookie(req, t, TTL);
}

export function endSession(req: Request) {
  const t = token(req);
  if (t && db().sessions[sha(t).toString("hex")]) {
    delete db().sessions[sha(t).toString("hex")];
    save();
  }
  return cookie(req, "", 0);
}

/** The signed-in user id, plus a refreshed cookie when the session was extended. */
export function getSession(req: Request): { uid: string; setCookie?: string } | null {
  const t = token(req);
  if (!t) return null;
  const s = db().sessions[sha(t).toString("hex")];
  const now = Date.now();
  if (!s || s.exp < now) return null;
  if (s.exp - now < TTL / 2) {
    // sliding expiry: stays signed in as long as it's used twice a year
    s.exp = now + TTL;
    save();
    return { uid: s.uid, setCookie: cookie(req, t, TTL) };
  }
  return { uid: s.uid };
}

/** Rejects cross-site requests (on top of the SameSite cookie). */
export function sameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try {
    const host = new URL(origin).host;
    return host === req.headers.get("host") || host === req.headers.get("x-forwarded-host");
  } catch {
    return false;
  }
}

// ---------- login rate limit (per username, in memory) ----------

const g = globalThis as { __journalFails?: Map<string, { n: number; reset: number }> };
const fails = (g.__journalFails ??= new Map());
const WINDOW = 15 * 60_000;
const MAX_FAILS = 10;

export function tooManyFails(name: string) {
  const f = fails.get(name);
  return !!f && f.reset > Date.now() && f.n >= MAX_FAILS;
}
export function recordFail(name: string) {
  const f = fails.get(name);
  if (!f || f.reset < Date.now()) fails.set(name, { n: 1, reset: Date.now() + WINDOW });
  else f.n++;
}
export function clearFails(name: string) {
  fails.delete(name);
}
