import { useSyncExternalStore } from "react";

export type Page = {
  id: string;
  text: string;
  created: number;
  updated: number;
  torn?: number;
  gluedTo?: string; // first sheet of the glued group this sheet is stuck to
  gluedAt?: number; // order within the group
};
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
  past?: Episode[]; // earlier episodes, newest first (kept inside the board so they sync with it)
};
/** A snapshot of an earlier board. */
export type Episode = Omit<Board, "past">;

export const MAX_EPISODES = 60; // ~3 KB each; keeps the synced board record small

/** Puts a new episode on the board; the one it replaces is kept in `past`. */
export function withNewEpisode(prev: Board | null, next: Episode): Board {
  if (!prev) return { ...next, past: [] };
  const { past = [], ...current } = prev;
  return { ...next, past: [current, ...past].slice(0, MAX_EPISODES) };
}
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
// blank pages are dropped as soon as you leave them (unless they're part of a glued group)
const prune = (pages: Page[], keep: string | null) =>
  pages.filter((p) => p.id === keep || !blank(p) || p.gluedTo || pages.some((q) => q.gluedTo === p.id));

// ---------- glued groups ----------

/** A notebook entry: one sheet, or several glued together. `base` is the first sheet. */
export type Entry = { base: string; members: Page[]; created: number; updated: number };

/** Live pages grouped by glue, in notebook order (oldest first). Tolerates broken/looping links from sync. */
export function entries(pages: Page[]): Entry[] {
  const live = new Map(pages.filter((p) => !p.torn).map((p) => [p.id, p]));
  const baseOf = (id: string) => {
    const seen = new Set([id]);
    let cur = id;
    for (;;) {
      const up = live.get(cur)?.gluedTo;
      if (!up || !live.has(up) || seen.has(up)) return cur;
      seen.add(up);
      cur = up;
    }
  };
  const groups = new Map<string, Page[]>();
  for (const p of live.values()) {
    const b = baseOf(p.id);
    if (!groups.has(b)) groups.set(b, []);
    groups.get(b)!.push(p);
  }
  return [...groups]
    .map(([base, ms]) => {
      ms.sort((a, b) => (a.id === base ? -1 : b.id === base ? 1 : (a.gluedAt ?? 0) - (b.gluedAt ?? 0)));
      return { base, members: ms, created: ms[0].created, updated: Math.max(...ms.map((m) => m.updated)) };
    })
    .sort((a, b) => a.created - b.created);
}

/** Removes `id` from its glued group, keeping the rest of the group stuck together. */
function detach(pages: Page[], id: string): Page[] {
  const group = entries(pages).find((e) => e.members.some((m) => m.id === id));
  if (!group || group.members.length < 2) {
    return pages.map((p) => (p.id === id && p.gluedTo ? { ...p, gluedTo: undefined, gluedAt: undefined } : p));
  }
  const now = Date.now();
  const rest = group.members.filter((m) => m.id !== id);
  const newBase = rest[0].id;
  const restIds = new Set(rest.map((m) => m.id));
  return pages.map((p) => {
    if (p.id === id) return { ...p, gluedTo: undefined, gluedAt: undefined, updated: now };
    if (!restIds.has(p.id)) return p;
    if (p.id === newBase) return p.gluedTo ? { ...p, gluedTo: undefined, gluedAt: undefined, updated: now } : p;
    return p.gluedTo === newBase ? p : { ...p, gluedTo: newBase, updated: now };
  });
}
const newest = (pages: Page[]) =>
  [...pages].filter((p) => !p.torn).sort((a, b) => b.updated - a.updated)[0]?.id ?? null;

export function pageTitle(p: Page) {
  const line = p.text.split("\n").find((l) => l.trim());
  return line ? line.trim().replace(/^#+\s*/, "").slice(0, 48) : "untitled";
}

// ---------- page actions ----------

/** Adds a blank sheet at the end of the notebook. `open: false` creates it without turning to it yet. */
export function newPage(open = true): string {
  const s = getState();
  const now = Date.now();
  const p: Page = { id: uid(), text: "", created: now, updated: now };
  const pages = [p, ...prune(s.pages, open ? null : s.current)];
  commit({ ...s, pages, current: open ? p.id : s.current });
  return p.id;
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

/** A random other entry (glued groups count once). Returns the id it picked, or null. */
export function pickRandom(): string | null {
  const s = getState();
  const others = entries(s.pages).filter(
    (e) => !e.members.some((m) => m.id === s.current) && e.members.some((m) => !blank(m)),
  );
  return others.length ? others[Math.floor(Math.random() * others.length)].base : null;
}

export function tear(id: string) {
  const s = getState();
  const p = s.pages.find((x) => x.id === id);
  if (!p) return;
  const group = entries(s.pages).find((e) => e.members.some((m) => m.id === id));
  const rest = group?.members.filter((m) => m.id !== id) ?? [];
  const now = Date.now();
  let pages = detach(s.pages, id);
  pages = blank(p)
    ? pages.filter((x) => x.id !== id)
    : pages.map((x) => (x.id === id ? { ...x, torn: now, updated: now } : x));
  // tearing a glued sheet leaves you on the sheet it was stuck to
  commit({ ...s, pages, current: rest.length ? rest[rest.length - 1].id : newest(pages) });
}

export function restore(id: string) {
  const s = getState();
  const now = Date.now();
  commit({
    ...s,
    pages: prune(s.pages, id).map((p) =>
      p.id === id ? { ...p, torn: undefined, gluedTo: undefined, gluedAt: undefined, updated: now } : p,
    ),
    current: id,
  });
}

export function purge(id: string) {
  const s = getState();
  commit({ ...s, pages: s.pages.filter((x) => x.id !== id) });
}

/** Glue `from` (and anything already glued to it) onto the group `into` belongs to. Both stay separate sheets. */
export function glue(into: string, from: string) {
  const s = getState();
  const es = entries(s.pages);
  const a = es.find((e) => e.members.some((m) => m.id === into));
  const b = es.find((e) => e.members.some((m) => m.id === from));
  if (!a || !b || a === b) return;
  const now = Date.now();
  const order = new Map(b.members.map((m, i) => [m.id, i]));
  const pages = s.pages.map((p) =>
    order.has(p.id) ? { ...p, gluedTo: a.base, gluedAt: now + order.get(p.id)!, updated: now } : p,
  );
  commit({ ...s, pages, current: from });
}

/** Peel a sheet off its glued group. */
export function peel(id: string) {
  const s = getState();
  commit({ ...s, pages: detach(s.pages, id), current: id });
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
