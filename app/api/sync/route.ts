import { getSession, sameOrigin } from "@/lib/server/auth";
import { StorageNotConfigured, store, withLock } from "@/lib/server/kv";

const KEY = /^(p:[\w-]{1,64}|board)$/;
const MAX_CHANGES = 2000;
const MAX_RECORD = 1_000_000; // chars of JSON per page/board

type Change = { key?: unknown; base?: unknown; data?: unknown };

/*
 * Push changes and pull everything newer than `cursor` in one request.
 * A change is accepted only if `base` matches the record's current revision;
 * otherwise the server's version is returned in `conflicts` for the client to resolve.
 *
 * Per user:  data:<uid>:seq  latest revision number
 *            data:<uid>:revs  hash  record key -> revision
 *            data:<uid>:recs  hash  record key -> JSON (null = deleted, kept as a tombstone)
 */
export async function POST(req: Request) {
  try {
    return await handle(req);
  } catch (e) {
    if (e instanceof StorageNotConfigured) return Response.json({ error: e.message }, { status: 503 });
    console.error("sync:", e);
    return Response.json({ error: "Server error." }, { status: 500 });
  }
}

async function handle(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: "Forbidden." }, { status: 403 });
  const session = await getSession(req);
  if (!session) return Response.json({ error: "Signed out." }, { status: 401 });

  let body: { cursor?: unknown; changes?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Bad request." }, { status: 400 });
  }

  const kv = store();
  const p = `data:${session.uid}:`;
  const changes = (Array.isArray(body.changes) ? body.changes : []).slice(0, MAX_CHANGES) as Change[];

  const reply = await withLock(session.uid, async () => {
    let seq = Number((await kv.get(p + "seq")) ?? 0);
    const revs = await kv.hgetall(p + "revs");
    const accepted: { key: string; rev: number }[] = [];
    const conflicts: { key: string; rev: number; data: unknown }[] = [];
    const conflictKeys: string[] = [];
    const newRevs: Record<string, string> = {};
    const newRecs: Record<string, string> = {};

    for (const c of changes) {
      if (typeof c?.key !== "string" || !KEY.test(c.key) || typeof c.base !== "number") continue;
      const data = c.data ?? null;
      const json = JSON.stringify(data);
      if ((data !== null && typeof data !== "object") || json.length > MAX_RECORD) continue;

      const cur = Number(revs[c.key] ?? 0);
      if (cur !== c.base) {
        conflicts.push({ key: c.key, rev: cur, data: null });
        conflictKeys.push(c.key);
        continue;
      }
      if (!cur && data === null) {
        accepted.push({ key: c.key, rev: 0 }); // deleting something the server never had
        continue;
      }
      revs[c.key] = newRevs[c.key] = String(++seq);
      newRecs[c.key] = json;
      accepted.push({ key: c.key, rev: seq });
    }

    if (accepted.some((a) => a.rev)) {
      // data first, then revisions, then the counter: a crash in between never exposes a revision without data
      await kv.hset(p + "recs", newRecs);
      await kv.hset(p + "revs", newRevs);
      await kv.set(p + "seq", String(seq));
    }

    // a cursor ahead of the server means the server data was reset: send everything
    const cursor = typeof body.cursor === "number" && body.cursor <= seq ? body.cursor : 0;
    // records changed elsewhere since `cursor` (the client already has what it just pushed)
    const newer = Object.keys(revs).filter((k) => Number(revs[k]) > cursor && !newRecs[k]);
    const fetchKeys = [...new Set([...newer, ...conflictKeys])];
    const vals = await kv.hmget(p + "recs", fetchKeys);
    const byKey = new Map(fetchKeys.map((k, i) => [k, vals[i] ? JSON.parse(vals[i]!) : null]));

    for (const c of conflicts) c.data = byKey.get(c.key) ?? null;
    return {
      cursor: seq,
      accepted,
      conflicts,
      changes: newer.map((key) => ({ key, rev: Number(revs[key]), data: byKey.get(key) ?? null })),
    };
  });

  return Response.json(reply, { headers: session.setCookie ? { "set-cookie": session.setCookie } : {} });
}
