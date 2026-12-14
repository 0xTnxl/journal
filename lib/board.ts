import { useEffect, useSyncExternalStore } from "react";
import { getState, setBoard, withNewEpisode, type Page } from "./store";
import { syncedOnce, syncTried } from "./sync";

// last outcome of a board build (automatic or manual), so failures are visible instead of silent
let lastError: string | null = null;
const errSubs = new Set<() => void>();
function setLastError(e: string | null) {
  if (e === lastError) return;
  lastError = e;
  errSubs.forEach((f) => f());
}
export const useBoardError = () =>
  useSyncExternalStore(
    (f) => {
      errSubs.add(f);
      return () => void errSubs.delete(f);
    },
    () => lastError,
    () => null,
  );

const INTERVAL = 2 * 60 * 60 * 1000; // new episode at most every 2 hours
const RETRY_AFTER_FAIL = 30 * 60 * 1000;
const MAX_CHARS = 60_000;

export function basisOf(pages: Page[]) {
  const str = pages
    .map((p) => p.id + ":" + p.updated)
    .sort()
    .join("|");
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
  return String(h);
}

let inflight = false;
let lastTry = 0;

/**
 * Regenerates the board. Without `force`, it only runs when the board is missing
 * or older than 2 hours AND the pages changed since it was built.
 * Returns an error message, or null.
 */
export async function refreshBoard(force = false): Promise<string | null> {
  const s = getState();
  if (!s.owner || s.authLost) return force ? "Sign in to build the board." : null;
  // wait for the first sync attempt so another device's fresh board isn't rebuilt needlessly,
  // but don't wait forever: if sync is failing, build from what's on this device
  if (!force && !syncedOnce && !syncTried) return null;
  const pages = s.pages.filter((p) => !p.torn && p.text.trim());
  if (!pages.length) return force ? "Write something first." : null;
  if (!navigator.onLine) return force ? "You're offline. The board will update when you're back." : null;

  const basis = basisOf(pages);
  const now = Date.now();
  if (!force) {
    if (s.board && (now - s.board.at < INTERVAL || s.board.basis === basis)) return null;
    if (now - lastTry < RETRY_AFTER_FAIL) return null;
  }
  if (inflight) return null;
  inflight = true;
  lastTry = now;

  try {
    let budget = MAX_CHARS;
    const send: { id: string; text: string; updated: number }[] = [];
    for (const p of [...pages].sort((a, b) => b.updated - a.updated)) {
      if (budget <= 0) break;
      const text = p.text.slice(0, budget);
      budget -= text.length;
      send.push({ id: p.id, text, updated: p.updated });
    }
    const res = await fetch("/api/board", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ pages: send, today: new Date().toString() }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.board) {
      const e = json.error ?? `Board update failed (${res.status}).`;
      setLastError(e);
      return e;
    }
    setLastError(null);

    // keep check-offs when the LLM returns the same task again
    const old = getState().board;
    const prev = new Map((old?.tasks ?? []).map((t) => [t.text.toLowerCase(), t]));
    // the episode being replaced is kept as a snapshot, not thrown away
    setBoard(
      withNewEpisode(old, {
        ...json.board,
        tasks: json.board.tasks.map((t: { text: string; due?: string }) => {
          const p = prev.get(t.text.toLowerCase());
          return { ...t, done: p?.done ?? false, doneAt: p?.doneAt };
        }),
        at: Date.now(),
        basis,
      }),
    );
    return null;
  } catch {
    setLastError("Couldn't reach the server.");
    return "Couldn't reach the server.";
  } finally {
    inflight = false;
  }
}

/** Checks on load, every 5 minutes, and when the connection returns. */
export function useBoardAutoRefresh(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const run = () => void refreshBoard();
    const first = setTimeout(run, 3000);
    const every = setInterval(run, 5 * 60 * 1000);
    addEventListener("online", run);
    return () => {
      clearTimeout(first);
      clearInterval(every);
      removeEventListener("online", run);
    };
  }, [enabled]);
}
