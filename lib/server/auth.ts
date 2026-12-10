import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { store } from "./kv";

const COOKIE = "journal_session";
const DAY = 86_400_000;
const TTL = 400 * DAY; // browsers cap cookie lifetime at ~400 days

export type UserRec = { id: string; name: string; salt: string; hash: string; created: number };
type Session = { uid: string; exp: number };

const sha = (t: string) => createHash("sha256").update(t).digest();
const sessionKey = (t: string) => "session:" + sha(t).toString("hex");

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

// ---------- users ----------

export async function getUser(name: string): Promise<UserRec | null> {
  const raw = await store().get("user:" + name);
  return raw ? (JSON.parse(raw) as UserRec) : null;
}

/** False if the name is already taken. */
export async function createUser(u: UserRec) {
  return store().set("user:" + u.name, JSON.stringify(u), { nx: true });
}

/** Claims the one free "first account" slot. False once anyone has claimed it. */
export async function claimFirstAccount(name: string) {
  return store().set("users:first", name, { nx: true });
}

// ---------- sessions ----------

function token(req: Request) {
  return req.headers.get("cookie")?.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`))?.[1] ?? null;
}

function cookie(req: Request, value: string, maxAgeMs: number) {
  // Secure only over https, so plain-http LAN access (phone -> laptop) still works
  const https = new URL(req.url).protocol === "https:" || req.headers.get("x-forwarded-proto") === "https";
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(maxAgeMs / 1000)}${https ? "; Secure" : ""}`;
}

async function putSession(t: string, s: Session) {
  await store().set(sessionKey(t), JSON.stringify(s), { ex: (s.exp - Date.now()) / 1000 });
}

/** Creates a session and returns the Set-Cookie header value. */
export async function startSession(req: Request, uid: string) {
  const t = randomBytes(32).toString("base64url");
  await putSession(t, { uid, exp: Date.now() + TTL });
  return cookie(req, t, TTL);
}

export async function endSession(req: Request) {
  const t = token(req);
  if (t) await store().del(sessionKey(t));
  return cookie(req, "", 0);
}

/** The signed-in user id, plus a refreshed cookie when the session was extended. */
export async function getSession(req: Request): Promise<{ uid: string; setCookie?: string } | null> {
  const t = token(req);
  if (!t) return null;
  const raw = await store().get(sessionKey(t));
  if (!raw) return null;
  const s = JSON.parse(raw) as Session;
  const now = Date.now();
  if (s.exp < now) return null;
  if (s.exp - now < TTL / 2) {
    // sliding expiry: stays signed in as long as it's used twice a year
    await putSession(t, { uid: s.uid, exp: now + TTL });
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

// ---------- login rate limit (per username) ----------

const WINDOW_S = 15 * 60;
const MAX_FAILS = 10;

export async function tooManyFails(name: string) {
  return Number((await store().get("fail:" + name)) ?? 0) >= MAX_FAILS;
}
export async function recordFail(name: string) {
  await store().incr("fail:" + name, WINDOW_S);
}
export async function clearFails(name: string) {
  await store().del("fail:" + name);
}
