import { useSyncExternalStore } from "react";

export type Page = { id: string; text: string; created: number; updated: number; torn?: number };
export type Task = { text: string; due?: string; done: boolean; doneAt?: number };
export type Panel = { caption: string; says?: string; thinks?: string };
export type Board = {
  title?: string; // optional: boards made before the comic strip don't have these
  strip?: Panel[];
  summary: string;
  tasks: Task[];
  events: { title: string; when?: string }[];
  work: { title: string; notes: string }[];
  ideas: string[];
  at: number; // when generated
  basis: string; // fingerprint of the pages it was generated from
};
export type User = { id: string; name: string };
export type State = {
  pages: Page[]; // includes torn pages (torn is set)
  board: Board | null;
  current: string | null; // device-local, not synced
  // sync bookkeeping
  owner: User | null; // account this device's data belongs to
  authLost: boolean; // session expired; data kept, sync paused
  cursor: number; // highest server revision seen
  revs: Record<string, number>; // record key -> server revision it is based on
  dirty: string[]; // record keys changed locally since last sync
};

const KEY = "journal:v2";
const OLD_KEY = "journal:v1";
export const emptyState = (): State => ({
  pages: [],
  board: null,
  current: null,
  owner: null,
  authLost: false,
  cursor: 0,
  revs: {},
  dirty: [],
});

let state: State | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
const subs = new Set<() => void>();
let onCommit: (() => void) | null = null;

function read(): State {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...emptyState(), ...JSON.parse(raw) };
    // migrate from the first version (separate torn list)
    const old = localStorage.getItem(OLD_KEY);
    if (old) {
      const o = JSON.parse(old);
      const torn = (o.torn ?? []).map((p: Page) => ({ ...p, torn: p.updated }));
      return { ...emptyState(), pages: [...(o.pages ?? []), ...torn], board: o.board ?? null, current: o.current ?? null };
    }
  } catch {}
  return emptyState();
}

export function getState(): State {
  return (state ??= read());
}

function persist() {
  clearTimeout(timer);
  timer = undefined;
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
    localStorage.removeItem(OLD_KEY);
  } catch (e) {
    console.error("journal: could not save", e);
  }
}

function set(next: State, immediate = true) {
  state = next;
  subs.forEach((f) => f());
  if (immediate) persist();
  else {
    clearTimeout(timer);
    timer = setTimeout(persist, 400);
  }
}

/** User changes: records which pages/board changed so they get synced. */
function commit(next: State, immediate = true) {
  const prev = getState();
  if (next.owner) {
    const dirty = new Set(prev.dirty);
    const before = new Map(prev.pages.map((p) => [p.id, p]));
    for (const p of next.pages) {
      if (before.get(p.id) !== p) dirty.add("p:" + p.id);
      before.delete(p.id);
    }
    for (const id of before.keys()) dirty.add("p:" + id); // removed
    if (prev.board !== next.board) dirty.add("board");
    if (dirty.size !== prev.dirty.length) next = { ...next, dirty: [...dirty] };
  }
  set(next, immediate);
  onCommit?.();
}

/** Raw replace, used by sync and sign in/out. Does not mark anything dirty. */
export function replace(next: State) {
  set(next);
}

export function setCommitListener(f: (() => void) | null) {
  onCommit = f;
}

if (typeof window !== "undefined") {
  addEventListener("pagehide", () => {
    if (timer) persist();
  });
  // keep multiple tabs in sync
  addEventListener("storage", (e) => {
    if (e.key === KEY) {
      state = read();
      subs.forEach((f) => f());
    }
  });
}

export function subscribe(f: () => void) {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
}

export const useStore = () => useSyncExternalStore(subscribe, getState, () => null);

// ---------- helpers ----------

export const uid = () =>
  globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2);
export const blank = (p: Page) => !p.text.trim();
// blank pages are dropped as soon as you leave them
const prune = (pages: Page[], keep: string | null) => pages.filter((p) => p.id === keep || !blank(p));
const newest = (pages: Page[]) =>
  [...pages].filter((p) => !p.torn).sort((a, b) => b.updated - a.updated)[0]?.id ?? null;

export function pageTitle(p: Page) {
  const line = p.text.split("\n").find((l) => l.trim());
  return line ? line.trim().replace(/^#+\s*/, "").slice(0, 48) : "untitled";
}

// ---------- page actions ----------

export function newPage() {
  const s = getState();
  const now = Date.now();
  const p: Page = { id: uid(), text: "", created: now, updated: now };
  commit({ ...s, pages: [p, ...prune(s.pages, null)], current: p.id });
}

export function select(id: string) {
  const s = getState();
  commit({ ...s, pages: prune(s.pages, id), current: id });
}

export function edit(id: string, text: string) {
  const s = getState();
  commit(
    { ...s, pages: s.pages.map((p) => (p.id === id ? { ...p, text, updated: Date.now() } : p)) },
    false,
  );
}

export function randomPage() {
  const s = getState();
  const others = s.pages.filter((p) => p.id !== s.current && !p.torn && !blank(p));
  if (others.length) select(others[Math.floor(Math.random() * others.length)].id);
}

export function tear(id: string) {
  const s = getState();
  const p = s.pages.find((x) => x.id === id);
  if (!p) return;
  const now = Date.now();
  const pages = blank(p)
    ? s.pages.filter((x) => x.id !== id)
    : s.pages.map((x) => (x.id === id ? { ...x, torn: now, updated: now } : x));
  commit({ ...s, pages, current: newest(pages) });
}

export function restore(id: string) {
  const s = getState();
  const now = Date.now();
  commit({
    ...s,
    pages: prune(s.pages, id).map((p) => (p.id === id ? { ...p, torn: undefined, updated: now } : p)),
    current: id,
  });
}

export function purge(id: string) {
  const s = getState();
  commit({ ...s, pages: s.pages.filter((x) => x.id !== id) });
}

/** Glue page `from` onto the end of page `into`. `from` disappears. */
export function glue(into: string, from: string) {
  const s = getState();
  const a = s.pages.find((p) => p.id === into);
  const b = s.pages.find((p) => p.id === from);
  if (!a || !b || a.id === b.id) return;
  const text = blank(a) ? b.text : a.text.trimEnd() + "\n\n---\n\n" + b.text.trimStart();
  commit({
    ...s,
    pages: s.pages.filter((p) => p.id !== from).map((p) => (p.id === into ? { ...p, text, updated: Date.now() } : p)),
    current: into,
  });
}

// ---------- board actions ----------

export function setBoard(board: Board | null) {
  commit({ ...getState(), board });
}

export function toggleTask(i: number) {
  const s = getState();
  if (!s.board) return;
  const tasks = s.board.tasks.map((t, j) => (j === i ? { ...t, done: !t.done, doneAt: Date.now() } : t));
  commit({ ...s, board: { ...s.board, tasks } });
}
