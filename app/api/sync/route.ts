import { getSession, sameOrigin } from "@/lib/server/auth";
import { db, save } from "@/lib/server/db";

const KEY = /^(p:[\w-]{1,64}|board)$/;
const MAX_CHANGES = 5000;
const MAX_RECORD = 2_000_000; // chars of JSON per page/board

type Change = { key?: unknown; base?: unknown; data?: unknown };

/*
 * Push changes and pull everything newer than `cursor` in one request.
 * A change is accepted only if `base` matches the record's current revision;
 * otherwise the server's version is returned in `conflicts` for the client to resolve.
 */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: "Forbidden." }, { status: 403 });
  const session = getSession(req);
  if (!session) return Response.json({ error: "Signed out." }, { status: 401 });

  let body: { cursor?: unknown; changes?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Bad request." }, { status: 400 });
  }

  const d = db();
  const u = (d.data[session.uid] ??= { seq: 0, recs: {} });
  const accepted: { key: string; rev: number }[] = [];
  const conflicts: { key: string; rev: number; data: unknown }[] = [];
  let changed = false;

  const changes = (Array.isArray(body.changes) ? body.changes : []).slice(0, MAX_CHANGES) as Change[];
  for (const c of changes) {
    if (typeof c?.key !== "string" || !KEY.test(c.key) || typeof c.base !== "number") continue;
    const data = c.data ?? null;
    if (data !== null && (typeof data !== "object" || JSON.stringify(data).length > MAX_RECORD)) continue;

    const cur = u.recs[c.key];
    if ((cur?.rev ?? 0) !== c.base) {
      conflicts.push({ key: c.key, rev: cur?.rev ?? 0, data: cur?.data ?? null });
      continue;
    }
    if (!cur && data === null) {
      accepted.push({ key: c.key, rev: 0 }); // deleting something the server never had
      continue;
    }
    u.recs[c.key] = { rev: ++u.seq, data }; // deletions are kept as tombstones (data: null)
    accepted.push({ key: c.key, rev: u.seq });
    changed = true;
  }
  if (changed) save();

  // a cursor ahead of the server means the server data was reset: send everything
  const cursor = typeof body.cursor === "number" && body.cursor <= u.seq ? body.cursor : 0;
  const newer = Object.entries(u.recs)
    .filter(([, r]) => r.rev > cursor)
    .map(([key, r]) => ({ key, rev: r.rev, data: r.data }));

  return Response.json(
    { cursor: u.seq, accepted, conflicts, changes: newer },
    { headers: session.setCookie ? { "set-cookie": session.setCookie } : {} },
  );
}
