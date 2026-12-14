import { emptyState, getState, replace, type User } from "./store";
import { pending, sync } from "./sync";

async function post(body: object) {
  const res = await fetch("/api/auth", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, json };
}

/** Returns an error message, or null on success. */
export async function signIn(
  action: "login" | "register",
  name: string,
  password: string,
  code?: string,
): Promise<string | null> {
  if (!navigator.onLine) return "You're offline. Signing in needs a connection.";
  let r;
  try {
    r = await post({ action, name, password, code });
  } catch {
    return "Couldn't reach the server.";
  }
  if (!r.ok || !r.json.user) return r.json.error ?? `Failed (${r.status}).`;
  const user: User = r.json.user;

  const s = getState();
  if (s.owner && s.owner.id !== user.id) {
    // this device holds another account's data (its session had expired)
    const n = pending(s);
    if (n && !confirm(`${n} unsynced change(s) from "${s.owner.name}" on this device will be discarded. Continue?`)) {
      await post({ action: "logout" }).catch(() => {});
      return null;
    }
    replace({ ...emptyState(), owner: user });
  } else if (s.owner) {
    replace({ ...s, owner: user, authLost: false });
  } else {
    // first sign-in on this device: upload everything written so far
    const dirty = s.pages.map((p) => "p:" + p.id);
    if (s.board) dirty.push("board");
    replace({ ...s, owner: user, authLost: false, cursor: 0, revs: {}, dirty });
  }
  void sync(true);
  return null;
}

export async function signOut(): Promise<string | null> {
  if (!navigator.onLine) return "You're offline. Go online to sign out (your changes need to sync first).";
  await sync(true);
  const n = pending(getState());
  if (n && !confirm(`${n} change(s) haven't synced and will be lost from this device. Sign out anyway?`)) return null;
  try {
    await post({ action: "logout" });
  } catch {
    return "Couldn't reach the server.";
  }
  replace(emptyState()); // signed out devices keep no journal data
  return null;
}
