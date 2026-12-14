import { useEffect, useSyncExternalStore } from "react";
import {
  blank,
  getState,
  MAX_EPISODES,
  replace,
  setCommitListener,
  uid,
  type Board,
  type Episode,
  type Page,
  type State,
} from "./store";

/*
 * Offline-first sync. Every page ("p:<id>") and the board ("board") is a record
 * with a server revision. We push records changed locally together with the
 * revision they were based on. If another device changed the record first, the
 * server returns its version as a conflict and we resolve it here without losing
 * text: diverged pages are kept as a separate copy, board check-offs merge.
 */

type Rec = { key: string; rev: number; data: unknown };
type Reply = { cursor: number; accepted: { key: string; rev: number }[]; conflicts: Rec[]; changes: Rec[] };

export type SyncStatus = "idle" | "syncing" | "synced" | "offline" | "error";
let status: SyncStatus = "idle";
const subs = new Set<() => void>();
function setStatus(s: SyncStatus) {
  if (s === status) return;
  status = s;
  subs.forEach((f) => f());
}
export const useSyncStatus = () =>
  useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => void subs.delete(f);
    },
    () => status,
    () => "idle" as SyncStatus,
  );

/** True once this tab has pulled from the server (the board waits for it). */
export let syncedOnce = false;
/** True once this tab got any answer (or a network failure) from the server. */
export let syncTried = false;
/** Why the last sync failed, in words. */
let syncError: string | null = null;
export const getSyncError = () => syncError;

const isPage = (d: unknown): d is Page =>
  !!d && typeof d === "object" && typeof (d as Page).id === "string" && typeof (d as Page).text === "string";
const isBoard = (d: unknown): d is Board => !!d && typeof d === "object" && Array.isArray((d as Board).tasks);

function find(s: State, key: string): Page | Board | null {
  if (key === "board") return s.board;
  const id = key.slice(2);
  return s.pages.find((p) => p.id === id) ?? null;
}

/** Changes that would actually be pushed (new blank pages and never-synced deletes don't count). */
export function pending(s: State) {
  return s.dirty.filter((k) => {
    const d = find(s, k);
    const base = s.revs[k] ?? 0;
    if (!d) return base > 0;
    return base > 0 || k === "board" || !blank(d as Page);
  }).length;
}

function mergeBoard(mine: Board | null, theirs: Board | null): Board | null {
  if (!mine || !isBoard(theirs)) return mine ?? (isBoard(theirs) ? theirs : null);
  // newest generated content wins; each task keeps whichever check/uncheck happened last
  const base = mine.at > theirs.at ? mine : theirs;
  const other = base === mine ? theirs : mine;
  const byText = new Map(other.tasks.map((t) => [t.text.toLowerCase(), t]));
  const tasks = base.tasks.map((t) => {
    const o = byText.get(t.text.toLowerCase());
    return o && (o.doneAt ?? 0) > (t.doneAt ?? 0) ? { ...t, done: o.done, doneAt: o.doneAt } : t;
  });
  // keep every episode either device has seen: both histories, plus the losing current episode
  const eps = new Map<number, Episode>();
  for (const e of [...(base.past ?? []), ...(other.past ?? [])]) if (!eps.has(e.at)) eps.set(e.at, e);
  const { past: _drop, ...otherCurrent } = other;
  void _drop;
  if (otherCurrent.at !== base.at && !eps.has(otherCurrent.at)) eps.set(otherCurrent.at, otherCurrent);
  eps.delete(base.at);
  const past = [...eps.values()].sort((a, b) => b.at - a.at).slice(0, MAX_EPISODES);
  const merged = { ...base, tasks, past };
  return JSON.stringify(merged) === JSON.stringify(theirs) ? theirs : merged;
}

let running: Promise<void> | null = null;
let again = false;

// After a network failure, wait longer before the next automatic try (5s, 10s, 20s … up to 5 min),
// so a bad connection isn't hammered on every keystroke. Your writing is safe on the device meanwhile.
const BACKOFF_MIN = 5_000;
const BACKOFF_MAX = 5 * 60_000;
let backoff = 0;
let nextTry = 0;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
function failed() {
  backoff = Math.min(BACKOFF_MAX, backoff ? backoff * 2 : BACKOFF_MIN);
  nextTry = Date.now() + backoff;
  clearTimeout(retryTimer);
  retryTimer = setTimeout(() => void sync(), backoff); // recover on its own
}
function succeeded() {
  backoff = 0;
  nextTry = 0;
  clearTimeout(retryTimer);
}

/** `force`: ignore the backoff (the "sync now" button, or the device just came back online). */
export function sync(force = false): Promise<void> {
  if (!force && Date.now() < nextTry) return Promise.resolve();
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      let rounds = 0;
      do {
        again = false;
        await once();
      } while (again && ++rounds < 3);
    } finally {
      running = null;
    }
  })();
  return running;
}

async function once() {
  const s = getState();
  if (!s.owner || s.authLost) return;
  if (!navigator.onLine) return setStatus("offline");
  setStatus("syncing");

  const sent = new Map<string, unknown>();
  const skipped: string[] = []; // deleted before ever reaching the server
  const changes: { key: string; base: number; data: unknown }[] = [];
  for (const key of s.dirty) {
    const data = find(s, key);
    const base = s.revs[key] ?? 0;
    if (!data && !base) {
      skipped.push(key);
      continue;
    }
    if (data && key !== "board" && !base && blank(data as Page)) continue; // don't upload empty new pages
    sent.set(key, data);
    changes.push({ key, base, data });
  }

  let res: Response;
  try {
    res = await fetch("/api/sync", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ cursor: s.cursor, changes }),
      // don't hang for minutes on a dead connection
      signal: AbortSignal.timeout(20_000),
    });
  } catch (e) {
    syncTried = true;
    failed();
    const timedOut = e instanceof Error && e.name === "TimeoutError";
    syncError = !navigator.onLine
      ? null
      : `${timedOut ? "The server didn't answer in time" : "Couldn't reach the server"} · retrying in ${Math.round(backoff / 1000)}s`;
    return setStatus(navigator.onLine ? "error" : "offline");
  }
  syncTried = true;
  succeeded(); // the server answered: the connection works
  if (getState().owner?.id !== s.owner.id) return; // signed out meanwhile
  if (res.status === 401) {
    replace({ ...getState(), authLost: true });
    return setStatus("idle");
  }
  if (!res.ok) {
    // keep the server's reason (e.g. "No database connected…") so it can be shown
    const j = await res.json().catch(() => null);
    syncError = j?.error ? `${j.error} (${res.status})` : `Server error (${res.status}).`;
    subs.forEach((f) => f());
    return setStatus("error");
  }
  const reply: Reply | null = await res.json().catch(() => null);
  if (!reply) {
    syncError = "The server sent back something unreadable.";
    return setStatus("error");
  }

  apply(reply, sent, skipped);
  syncedOnce = true;
  syncError = null;
  setStatus("synced");
}

function apply(r: Reply, sent: Map<string, unknown>, skipped: string[]) {
  const s = getState(); // may include edits made while the request was in flight
  const pages = new Map(s.pages.map((p) => [p.id, p]));
  let board = s.board;
  let current = s.current;
  const revs = { ...s.revs };
  const dirty = new Set(s.dirty);

  const get = (key: string): Page | Board | null => (key === "board" ? board : (pages.get(key.slice(2)) ?? null));
  const put = (key: string, data: unknown) => {
    if (key === "board") board = isBoard(data) ? data : null;
    else if (isPage(data)) pages.set(key.slice(2), data);
    else pages.delete(key.slice(2));
  };

  for (const k of skipped) if (!get(k)) dirty.delete(k);

  const accepted = new Map(r.accepted.map((a) => [a.key, a.rev]));
  for (const [key, rev] of accepted) {
    if (rev) revs[key] = rev;
    else delete revs[key];
    if (get(key) === (sent.get(key) ?? null)) dirty.delete(key); // unchanged since we sent it
  }

  const resolve = (key: string, rev: number, theirs: unknown) => {
    const mine = get(key);
    revs[key] = rev;
    if (key === "board") {
      const merged = mergeBoard(mine as Board | null, theirs as Board | null);
      put(key, merged);
      if (merged === theirs) dirty.delete(key);
      else {
        dirty.add(key);
        again = true;
      }
      return;
    }
    const lp = mine as Page | null;
    if (!lp) {
      // we deleted it but it changed elsewhere: keep their version
      put(key, theirs);
      dirty.delete(key);
    } else if (!isPage(theirs)) {
      // deleted elsewhere but we edited it: keep ours (re-upload)
      dirty.add(key);
      again = true;
    } else if (lp.text === theirs.text) {
      const newer = lp.updated > theirs.updated ? lp : theirs;
      put(key, newer);
      if (newer === lp) {
        dirty.add(key);
        again = true;
      } else dirty.delete(key);
    } else {
      // both edited: keep both
      const copy: Page = { ...lp, id: uid() };
      pages.set(copy.id, copy);
      dirty.add("p:" + copy.id);
      if (current === lp.id) current = copy.id;
      put(key, theirs);
      dirty.delete(key);
      again = true;
    }
  };

  for (const c of r.conflicts) resolve(c.key, c.rev, c.data);
  for (const c of r.changes) {
    if (accepted.get(c.key) === c.rev || (revs[c.key] ?? 0) >= c.rev) continue; // ours / already have it
    if (dirty.has(c.key)) resolve(c.key, c.rev, c.data);
    else {
      put(c.key, c.data);
      revs[c.key] = c.rev;
    }
  }

  replace({ ...s, pages: [...pages.values()], board, current, revs, dirty: [...dirty], cursor: r.cursor });
}

/** Syncs on load, shortly after local edits, every minute, on reconnect and when switching back to the tab. */
export function useAutoSync(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const run = () => void sync();
    const back = () => void sync(true); // connection just returned: try right away
    let soon: ReturnType<typeof setTimeout> | undefined;
    setCommitListener(() => {
      clearTimeout(soon);
      soon = setTimeout(run, 1500);
    });
    const offline = () => setStatus("offline");
    const every = setInterval(() => document.visibilityState === "visible" && run(), 60_000);
    addEventListener("online", back);
    addEventListener("offline", offline);
    document.addEventListener("visibilitychange", run);
    run();
    return () => {
      setCommitListener(null);
      clearTimeout(soon);
      clearInterval(every);
      removeEventListener("online", back);
      removeEventListener("offline", offline);
      document.removeEventListener("visibilitychange", run);
    };
  }, [active]);
}
