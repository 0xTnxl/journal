import { randomUUID } from "node:crypto";
import {
  clearFails,
  endSession,
  hashPassword,
  recordFail,
  safeEqual,
  sameOrigin,
  startSession,
  tooManyFails,
  verifyPassword,
} from "@/lib/server/auth";
import { db, save } from "@/lib/server/db";

const err = (error: string, status: number) => Response.json({ error }, { status });

// a real hash to compare against for unknown users, so timing doesn't reveal which names exist
let dummy: Promise<{ salt: string; hash: string }> | undefined;

export async function POST(req: Request) {
  if (!sameOrigin(req)) return err("Forbidden.", 403);
  let body: { action?: unknown; name?: unknown; password?: unknown; code?: unknown };
  try {
    body = await req.json();
  } catch {
    return err("Bad request.", 400);
  }

  if (body.action === "logout") {
    return Response.json({ ok: true }, { headers: { "set-cookie": endSession(req) } });
  }

  const name = typeof body.name === "string" ? body.name.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!/^[a-z0-9_.-]{3,32}$/.test(name)) return err("Name: 3–32 letters, numbers, . _ or -", 400);
  if (password.length < 8 || password.length > 200) return err("Password: at least 8 characters.", 400);

  const users = db().users;

  if (body.action === "register") {
    // the first account is free; after that a SIGNUP_CODE is required
    if (Object.keys(users).length > 0) {
      const code = process.env.SIGNUP_CODE;
      if (!code) return err("Sign-ups are closed.", 403);
      if (typeof body.code !== "string" || !safeEqual(body.code, code)) return err("Wrong sign-up code.", 403);
    }
    if (users[name]) return err("That name is taken.", 409);
    const { salt, hash } = await hashPassword(password);
    if (users[name]) return err("That name is taken.", 409); // lost a race while hashing
    const user = { id: randomUUID(), name, salt, hash, created: Date.now() };
    users[name] = user;
    save();
    return Response.json(
      { user: { id: user.id, name } },
      { headers: { "set-cookie": startSession(req, user.id) } },
    );
  }

  if (body.action === "login") {
    if (tooManyFails(name)) return err("Too many attempts. Try again in 15 minutes.", 429);
    const u = users[name];
    let ok = false;
    if (u) ok = await verifyPassword(password, u.salt, u.hash);
    else {
      const d = await (dummy ??= hashPassword("not-a-password"));
      await verifyPassword(password, d.salt, d.hash);
    }
    if (!u || !ok) {
      recordFail(name);
      return err("Wrong name or password.", 401);
    }
    clearFails(name);
    return Response.json({ user: { id: u.id, name } }, { headers: { "set-cookie": startSession(req, u.id) } });
  }

  return err("Bad request.", 400);
}
