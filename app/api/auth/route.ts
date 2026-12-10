import { randomUUID } from "node:crypto";
import {
  claimFirstAccount,
  clearFails,
  createUser,
  endSession,
  getUser,
  hashPassword,
  recordFail,
  safeEqual,
  sameOrigin,
  startSession,
  tooManyFails,
  verifyPassword,
} from "@/lib/server/auth";
import { StorageNotConfigured } from "@/lib/server/kv";

const err = (error: string, status: number) => Response.json({ error }, { status });

// a real hash to compare against for unknown users, so timing doesn't reveal which names exist
let dummy: Promise<{ salt: string; hash: string }> | undefined;

export async function POST(req: Request) {
  try {
    return await handle(req);
  } catch (e) {
    if (e instanceof StorageNotConfigured) return err(e.message, 503);
    console.error("auth:", e);
    return err("Server error. Try again in a moment.", 500);
  }
}

async function handle(req: Request) {
  if (!sameOrigin(req)) return err("Forbidden.", 403);
  let body: { action?: unknown; name?: unknown; password?: unknown; code?: unknown };
  try {
    body = await req.json();
  } catch {
    return err("Bad request.", 400);
  }

  if (body.action === "logout") {
    return Response.json({ ok: true }, { headers: { "set-cookie": await endSession(req) } });
  }

  const name = typeof body.name === "string" ? body.name.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!/^[a-z0-9_.-]{3,32}$/.test(name)) return err("Name: 3–32 letters, numbers, . _ or -", 400);
  if (password.length < 8 || password.length > 200) return err("Password: at least 8 characters.", 400);

  if (body.action === "register") {
    if (await getUser(name)) return err("That name is taken.", 409);
    const code = process.env.SIGNUP_CODE;
    const codeOk = !!code && typeof body.code === "string" && safeEqual(body.code, code);
    // the first account is free; after that a SIGNUP_CODE is required
    if (!codeOk && !(await claimFirstAccount(name))) {
      if (!code) return err("Sign-ups are closed.", 403);
      return err(body.code ? "Wrong sign-up code." : "A sign-up code is needed for new accounts.", 403);
    }
    const { salt, hash } = await hashPassword(password);
    const user = { id: randomUUID(), name, salt, hash, created: Date.now() };
    if (!(await createUser(user))) return err("That name is taken.", 409);
    return Response.json({ user: { id: user.id, name } }, { headers: { "set-cookie": await startSession(req, user.id) } });
  }

  if (body.action === "login") {
    if (await tooManyFails(name)) return err("Too many attempts. Try again in 15 minutes.", 429);
    const u = await getUser(name);
    let ok = false;
    if (u) ok = await verifyPassword(password, u.salt, u.hash);
    else {
      const d = await (dummy ??= hashPassword("not-a-password"));
      await verifyPassword(password, d.salt, d.hash);
    }
    if (!u || !ok) {
      await recordFail(name);
      return err("Wrong name or password.", 401);
    }
    await clearFails(name);
    return Response.json({ user: { id: u.id, name } }, { headers: { "set-cookie": await startSession(req, u.id) } });
  }

  return err("Bad request.", 400);
}
