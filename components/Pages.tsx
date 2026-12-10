"use client";

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import {
  edit,
  entries,
  getState,
  glue,
  newPage,
  pageTitle,
  peel,
  pickRandom,
  purge,
  restore,
  select,
  tear,
  type Entry,
  type Page,
  type State,
} from "@/lib/store";

const fmt = (t: number) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const longDate = (t: number) =>
  new Date(t).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });

const TEAR_MS = 950;
const PEEL_MS = 520;
const PEEK = 30; // how much of each glued sheet shows below the one on top
const MAX_DEPTH = 4;

// ragged edge where a sheet rips off the spiral, and the stub it leaves in the rings
const zig = (n: number, a: number, b: number) =>
  Array.from({ length: n }, (_, i) => [i % 2 ? a : b, ((i + 1) * 100) / (n + 1)] as const);
const RIP = `polygon(14px 0, 100% 0, 100% 100%, 14px 100%, ${zig(41, 5, 15)
  .reverse()
  .map(([x, y]) => `${x}px ${y}%`)
  .join(", ")})`;
const STUB = `polygon(0 0, 15px 0, ${zig(41, 5, 15)
  .map(([x, y]) => `${x}px ${y}%`)
  .join(", ")}, 15px 100%, 0 100%)`;

function hash(s: string) {
  let h = 7;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

const finePointer = () => typeof matchMedia !== "undefined" && matchMedia("(pointer: fine)").matches;

/** Small hand-drawn marks that make each sheet a little different. Same page, same doodle. */
function Doodle({ page }: { page: Page }) {
  const svg = {
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.5,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    "aria-hidden": true,
  } as const;

  if (!page.text.trim()) {
    return (
      <svg {...svg} viewBox="0 0 140 70" className="doodle draw right-6 bottom-8 w-36 opacity-30">
        <path d="M6 54 C 26 38, 44 66, 68 48 S 92 40, 98 52" />
        <g transform="rotate(-32 108 28)">
          <rect x="88" y="22" width="40" height="10" rx="1.5" />
          <path d="M88 22 L78 27 L88 32" />
          <path d="M80.5 25.8 L78 27 L80.5 28.2" />
          <path d="M120 22 v10" />
        </g>
      </svg>
    );
  }
  switch (hash(page.id) % 6) {
    case 0:
      return (
        <svg viewBox="0 0 100 100" className="doodle fade right-8 bottom-12 w-28 rotate-12 opacity-[0.09]" aria-hidden>
          <circle cx="50" cy="50" r="40" fill="none" stroke="currentColor" strokeWidth="5" strokeDasharray="120 8 60 14 40 9" />
          <circle cx="50" cy="50" r="35" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="70 20 90 30" />
          <circle cx="83" cy="80" r="3" fill="currentColor" />
        </svg>
      );
    case 1:
      return (
        <svg {...svg} viewBox="0 0 40 40" className="doodle draw top-28 left-3 w-8 opacity-40">
          <path d="M20 4 L24.5 15 L36 15.5 L27 23 L30 35 L20 28.5 L10 35 L13 23 L4 15.5 L15.5 15 Z" />
        </svg>
      );
    case 2:
      return (
        <svg {...svg} viewBox="0 0 40 40" className="doodle draw bottom-16 left-3 w-8 opacity-40">
          <path d="M20 20 c 2 -2 5 0 4 3 c -1 4 -7 4 -9 0 c -3 -5 2 -11 8 -10 c 7 1 10 9 6 15 c -4 7 -15 7 -19 0 c -5 -8 0 -19 10 -20" />
        </svg>
      );
    case 3:
      return (
        <svg {...svg} viewBox="0 0 40 60" className="doodle draw top-1/2 left-3 w-8 opacity-40">
          <circle cx="20" cy="16" r="3.5" />
          <path d="M20 12.5 C 14 2, 26 2, 20 12.5 M23.5 16 C 34 10, 34 22, 23.5 16 M20 19.5 C 26 30, 14 30, 20 19.5 M16.5 16 C 6 22, 6 10, 16.5 16" />
          <path d="M20 20 C 18 32, 22 44, 20 56 M20 40 C 26 36, 30 38, 31 34" />
        </svg>
      );
    default:
      return null;
  }
}

/** Glue squeezed out along the edge where one sheet is stuck onto the next. */
function GlueBead({ seed, fresh }: { seed: string; fresh: boolean }) {
  const h = hash(seed);
  const pts = Array.from({ length: 13 }, (_, i) => {
    const x = (i / 12) * 400;
    const y = 4 + ((h >> i) & 3) * 0.9;
    return `${x.toFixed(0)},${y.toFixed(1)}`;
  });
  const drips = [(h % 7) + 2, ((h >> 3) % 7) + 6].map((d) => d * 30);
  return (
    <svg
      viewBox="0 0 400 16"
      preserveAspectRatio="none"
      className={`glue-bead ${fresh ? "squeeze" : ""}`}
      aria-hidden
    >
      <path d={`M0,3 L${pts.join(" L")} L400,3 L400,8 C 300,11 100,11 0,8 Z`} className="glue-fill" />
      {drips.map((x, i) => (
        <ellipse key={i} cx={x} cy={9 + i} rx={5 + i * 2} ry={3 + i} className="glue-fill" />
      ))}
      <path d="M8,5 C 120,4 260,6 392,5" className="glue-shine" />
    </svg>
  );
}

type SheetFx = "drop" | "glue" | "peel" | "rip" | "";

/** One glued group (or a single sheet), with the active sheet on top. */
function Stack({
  entry,
  no,
  active,
  live,
  fx,
  fxId,
  onActivate,
}: {
  entry: Entry;
  no: number;
  active: string;
  live: boolean; // editable (false for sheets mid-flip)
  fx?: SheetFx;
  fxId?: string;
  onActivate?: (id: string) => void;
}) {
  const hover = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // the sheet that just slid under the mouse: don't swap it straight back until the mouse leaves it
  const suppress = useRef<string | null>(null);
  const ms = entry.members;
  const n = Math.min(ms.length, MAX_DEPTH + 1);
  // the active sheet on top, the rest behind it in glue order
  const order = [ms.find((m) => m.id === active) ?? ms[ms.length - 1], ...ms.filter((m) => m.id !== active)];

  return (
    <>
      {order.map((p, d) => {
        const top = d === 0;
        const hidden = d > MAX_DEPTH;
        const tilt = top ? 0 : ((hash(p.id) % 5) - 2) * 0.45;
        const myFx = fxId === p.id ? fx : top && !fxId ? fx : "";
        const k = ms.findIndex((m) => m.id === p.id);
        return (
          <div
            key={p.id}
            className={`sheet ${myFx ? `fx-${myFx}` : ""} ${top ? "" : "behind"}`}
            style={
              {
                bottom: "auto",
                height: n > 1 ? `calc(100% - ${(n - 1) * PEEK}px)` : "100%",
                transform: `translate(${Math.min(d, MAX_DEPTH) * 5}px, ${Math.min(d, MAX_DEPTH) * PEEK}px) rotate(${tilt}deg)`,
                zIndex: 20 - d,
                opacity: hidden ? 0 : undefined,
                clipPath: myFx === "rip" ? RIP : undefined,
              } as CSSProperties
            }
            onPointerEnter={(e) => {
              if (top || !onActivate || e.pointerType !== "mouse" || suppress.current === p.id) return;
              hover.current = setTimeout(() => {
                suppress.current = order[0].id;
                onActivate(p.id);
              }, 160);
            }}
            onPointerLeave={() => {
              clearTimeout(hover.current);
              if (suppress.current === p.id) suppress.current = null;
            }}
            onClick={() => {
              if (top || !onActivate) return;
              clearTimeout(hover.current);
              suppress.current = order[0].id;
              onActivate(p.id);
            }}
          >
            <div className="flex h-10 shrink-0 items-end justify-between pr-6 pb-1 pl-[3.25rem] font-serif text-sm text-mute italic md:pl-[4.25rem]">
              <span>
                no. {no}
                {ms.length > 1 && ` · sheet ${k + 1} of ${ms.length}`}
              </span>
              <span>{longDate(p.created)}</span>
            </div>
            <textarea
              autoFocus={top && live && finePointer()}
              spellCheck
              readOnly={!top || !live}
              tabIndex={top ? 0 : -1}
              value={p.text}
              onChange={(e) => edit(p.id, e.target.value)}
              placeholder={top ? "Write…" : ""}
              aria-label="Page"
              className={`ruled min-h-0 w-full flex-1 resize-none font-serif text-lg outline-none placeholder:text-mute placeholder:italic ${
                top ? "" : "pointer-events-none"
              }`}
            />
            {top && <Doodle page={p} />}
            {/* the strip of a sheet that peeks out under the one above it */}
            {!top && (
              <div
                className="peek absolute inset-x-0 bottom-0 flex items-center gap-2 pr-4 pl-[3.25rem] font-serif text-sm text-mute italic md:pl-[4.25rem]"
                style={{ height: PEEK }}
              >
                <span className="truncate">{pageTitle(p)}</span>
              </div>
            )}
            {d < n - 1 && <GlueBead seed={p.id} fresh={fx === "glue" && (fxId === p.id || d === 0)} />}
          </div>
        );
      })}
    </>
  );
}

// -------- page turning --------

type Flip = { dir: 1 | -1; from: Entry; to: Entry; fromNo: number; toNo: number; drag: boolean };

export default function Pages({ s }: { s: State }) {
  const [list, setList] = useState(false); // mobile drawer
  const [busy, setBusy] = useState<null | "rip" | "peel">(null);
  const [fx, setFx] = useState<{ kind: SheetFx; id?: string; n: number }>({ kind: "", n: 0 });
  const [flip, setFlip] = useState<Flip | null>(null);

  const turnRef = useRef<HTMLDivElement>(null);
  const shadeRef = useRef<HTMLDivElement>(null);
  const bookRef = useRef<HTMLDivElement>(null);
  const prog = useRef(0); // 0 = not turned, 1 = fully turned
  const touch = useRef<{ x: number; y: number; t: number; axis?: "x" | "y" } | null>(null);
  const raf = useRef(0);
  const pendingSheet = useRef<string | null>(null); // glued sheet to land on after a turn

  const all = entries(s.pages);
  const idx = all.findIndex((e) => e.members.some((m) => m.id === s.current));
  const cur = idx >= 0 ? all[idx] : null;
  const active = cur ? (cur.members.find((m) => m.id === s.current) ?? cur.members[0]) : null;
  const torn = s.pages.filter((p) => p.torn).sort((a, b) => (b.torn ?? 0) - (a.torn ?? 0));
  const recent = [...all].sort((a, b) => b.updated - a.updated);
  const topOf = (e: Entry) => e.members[e.members.length - 1].id;

  /*
   * Swipe gestures use native listeners for two reasons:
   *  - they must be non-passive to claim sideways swipes (otherwise the browser uses them for back/forward)
   *  - the sheet under the finger is replaced when the turn starts, and the browser keeps sending the
   *    rest of the gesture to that detached element, so move/end are attached to the touched element itself.
   * They call the latest handlers through `gesture`, so they always see the current state.
   */
  const gesture = useRef({ start: onTouchStart, move: onTouchMove, end: onTouchEnd });
  useLayoutEffect(() => {
    gesture.current = { start: onTouchStart, move: onTouchMove, end: onTouchEnd };
  });
  useEffect(() => {
    const el = bookRef.current;
    if (!el) return;
    const start = (e: globalThis.TouchEvent) => {
      gesture.current.start(e);
      if (!touch.current) return;
      const target = e.target as EventTarget;
      const move = (ev: globalThis.TouchEvent) => {
        const t = touch.current;
        if (t && ev.cancelable) {
          const dx = ev.touches[0].clientX - t.x;
          const dy = ev.touches[0].clientY - t.y;
          if (t.axis === "x" || (!t.axis && Math.abs(dx) >= 12 && Math.abs(dx) > Math.abs(dy) * 1.3)) ev.preventDefault();
        }
        gesture.current.move(ev);
      };
      const end = (ev: globalThis.TouchEvent) => {
        target.removeEventListener("touchmove", move as EventListener);
        target.removeEventListener("touchend", end as EventListener);
        target.removeEventListener("touchcancel", end as EventListener);
        gesture.current.end(ev);
      };
      target.addEventListener("touchmove", move as EventListener, { passive: false });
      target.addEventListener("touchend", end as EventListener);
      target.addEventListener("touchcancel", end as EventListener);
    };
    el.addEventListener("touchstart", start, { passive: true });
    return () => el.removeEventListener("touchstart", start);
  }, []);

  // always have a page to write on
  useLayoutEffect(() => {
    if (!cur && !flip) {
      if (all.length) select(topOf(recent[0]));
      else newPage();
    }
  });

  // ---- flip mechanics: the turning sheet rotates around the rings; progress drives everything ----

  function paint(p: number) {
    const el = turnRef.current;
    if (!el || !flip) return;
    prog.current = p;
    const angle = flip.dir === 1 ? -180 * p : -180 * (1 - p);
    el.style.transform = `rotateY(${angle}deg)`;
    // once it's past the rings it fades away instead of lying on the desk
    el.style.opacity = String(angle < -105 ? Math.max(0, 1 - (-angle - 105) / 60) : 1);
    const sh = shadeRef.current;
    if (sh) sh.style.opacity = String(Math.sin((Math.abs(angle) * Math.PI) / 180) * 0.9);
  }

  /** Let go: finish (or undo) the turn from wherever the page is right now, frame by frame. */
  function settle(done: boolean) {
    if (!flip) return;
    const f = flip;
    const from = prog.current;
    const target = done ? 1 : 0;
    const ms = Math.max(140, Math.abs(target - from) * 640);
    const t0 = performance.now();
    cancelAnimationFrame(raf.current);
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / ms);
      const e = 1 - Math.pow(1 - t, 3); // ease out: fast at first, settling at the end
      paint(from + (target - from) * e);
      if (t < 1) {
        raf.current = requestAnimationFrame(step);
        return;
      }
      setFlip(null);
      prog.current = 0;
      if (done) select(f.to.members.some((m) => m.id === s.current) ? s.current! : topOf(f.to));
    };
    raf.current = requestAnimationFrame(step);
  }

  useLayoutEffect(() => {
    if (!flip) return;
    paint(prog.current);
    if (!flip.drag) {
      const r = requestAnimationFrame(() => requestAnimationFrame(() => settle(true)));
      return () => cancelAnimationFrame(r);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flip]);

  /** Turn to another entry, forwards or backwards depending on where it sits in the notebook. */
  function turnTo(targetId: string) {
    if (busy || flip) return;
    const es = entries(getState().pages);
    const from = es.findIndex((e) => e.members.some((m) => m.id === getState().current));
    const to = es.findIndex((e) => e.members.some((m) => m.id === targetId));
    if (to < 0) return;
    if (from < 0 || from === to || matchMedia("(prefers-reduced-motion: reduce)").matches) return select(targetId);
    prog.current = 0;
    setFlip({ dir: to > from ? 1 : -1, from: es[from], to: es[to], fromNo: from + 1, toNo: to + 1, drag: false });
    // land on the requested sheet when the turn finishes
    if (es[to].members.length > 1) pendingSheet.current = targetId;
  }
  useLayoutEffect(() => {
    if (!flip && pendingSheet.current) {
      const id = pendingSheet.current;
      pendingSheet.current = null;
      if (getState().pages.some((p) => p.id === id)) select(id);
    }
  }, [flip]);

  // ---- swipe (touch) ----

  function onTouchStart(e: TouchEvent) {
    if (busy || flip || e.touches.length > 1) return;
    touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() };
  }
  function onTouchMove(e: TouchEvent) {
    const t = touch.current;
    if (!t) return;
    const dx = e.touches[0].clientX - t.x;
    const dy = e.touches[0].clientY - t.y;
    if (!t.axis) {
      if (Math.abs(dx) < 12 && Math.abs(dy) < 12) return;
      t.axis = Math.abs(dx) > Math.abs(dy) * 1.3 ? "x" : "y";
      if (t.axis === "x") {
        const dir = dx < 0 ? 1 : -1;
        const to = idx + dir;
        if (idx < 0 || to < 0 || to >= all.length) {
          touch.current = null;
          return;
        }
        prog.current = 0;
        setFlip({ dir, from: all[idx], to: all[to], fromNo: idx + 1, toNo: to + 1, drag: true });
      }
    }
    if (t.axis === "x" && flip) {
      const w = bookRef.current?.offsetWidth || 360;
      const p = Math.min(1, Math.max(0, (flip.dir === 1 ? -dx : dx) / (w * 0.85)));
      paint(p);
    }
  }
  function onTouchEnd(e: TouchEvent) {
    const t = touch.current;
    touch.current = null;
    if (!t || t.axis !== "x" || !flip) return;
    const dx = (e.changedTouches[0]?.clientX ?? t.x) - t.x;
    const v = dx / Math.max(1, Date.now() - t.t); // px per ms
    const along = flip.dir === 1 ? -v : v;
    settle(prog.current > 0.38 || along > 0.45);
  }

  // ---- other actions ----

  function doNew() {
    if (busy || flip) return;
    const id = newPage(false);
    if (!cur) return select(id);
    turnTo(id);
  }

  function doRandom() {
    const id = pickRandom();
    if (id) turnTo(id);
  }

  function doGlue(fromBase: string) {
    if (!active || busy || flip) return;
    const src = all.find((e) => e.base === fromBase);
    glue(active.id, fromBase);
    // the incoming sheet is pressed down on top of the stack
    setFx((f) => ({ kind: "glue", id: src ? topOf(src) : fromBase, n: f.n + 1 }));
    if (src) select(topOf(src));
  }

  function doPeel() {
    if (!active || busy || flip) return;
    const id = active.id;
    setBusy("peel");
    setFx((f) => ({ kind: "peel", id, n: f.n + 1 }));
    setTimeout(() => {
      peel(id);
      setFx((f) => ({ kind: "drop", id, n: f.n + 1 }));
      setBusy(null);
    }, PEEL_MS);
  }

  function doTear() {
    if (!active || busy || flip) return;
    const id = active.id;
    setBusy("rip");
    setFx((f) => ({ kind: "rip", id, n: f.n + 1 }));
    setTimeout(() => {
      tear(id);
      setFx((f) => ({ kind: "", n: f.n + 1 }));
      setBusy(null);
    }, TEAR_MS);
  }

  // what will be revealed under a sheet that's being torn out
  let beneath: { entry: Entry; no: number } | null = null;
  if (busy === "rip" && cur && active && cur.members.length === 1) {
    const rest = all.filter((e) => e !== cur);
    const next = [...rest].sort((a, b) => b.updated - a.updated)[0];
    if (next) beneath = { entry: next, no: all.indexOf(next) + (all.indexOf(next) > idx ? 0 : 1) };
  }

  const btn = "px-2 py-1 hover:bg-foreground hover:text-background";
  const others = Math.min(2, all.length - 1);
  const glued = !!cur && cur.members.length > 1;

  // what sits under the turning sheet: going forward you reveal the next entry, going back you cover the current one
  const base = flip ? (flip.dir === 1 ? { e: flip.to, no: flip.toNo } : { e: flip.from, no: flip.fromNo }) : null;
  const turning = flip ? (flip.dir === 1 ? { e: flip.from, no: flip.fromNo } : { e: flip.to, no: flip.toNo }) : null;
  const activeIn = (e: Entry) => (e.members.some((m) => m.id === s.current) ? s.current! : topOf(e));

  return (
    <div className="relative flex h-full">
      <aside
        className={`${list ? "block" : "hidden"} absolute inset-0 z-40 overflow-y-auto bg-background md:static md:block md:w-60 md:shrink-0 md:border-r md:border-line`}
      >
        <ul>
          {recent.map((e) => {
            const on = e === cur;
            return (
              <li key={e.base}>
                <button
                  onClick={() => {
                    if (!on) turnTo(topOf(e));
                    setList(false);
                  }}
                  className={`flex w-full justify-between gap-2 px-4 py-2 text-left ${
                    on ? "bg-foreground text-background" : "hover:bg-line/50"
                  }`}
                >
                  <span className="truncate">
                    {pageTitle(e.members[0])}
                    {e.members.length > 1 && <span className="opacity-60"> +{e.members.length - 1} glued</span>}
                  </span>
                  <span className="shrink-0 opacity-60">{fmt(e.updated)}</span>
                </button>
              </li>
            );
          })}
        </ul>
        {torn.length > 0 && (
          <details className="border-t border-line text-mute">
            <summary className="cursor-pointer px-4 py-2">torn out ({torn.length})</summary>
            <ul>
              {torn.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-2 px-4 py-1">
                  <span className="truncate line-through">{pageTitle(p)}</span>
                  <span className="shrink-0">
                    <button
                      className={btn}
                      onClick={() => {
                        restore(p.id);
                        setFx((f) => ({ kind: "drop", id: p.id, n: f.n + 1 }));
                        setList(false);
                      }}
                    >
                      restore
                    </button>
                    <button className={btn} onClick={() => purge(p.id)}>
                      delete
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </aside>

      <section className="flex min-w-0 flex-1 flex-col">
        <div className="flex flex-wrap items-center gap-1 border-b border-line px-2 py-1 text-mute">
          <button className={`${btn} md:hidden`} onClick={() => setList(true)}>
            pages
          </button>
          <button className={btn} onClick={() => idx > 0 && turnTo(topOf(all[idx - 1]))} disabled={idx <= 0} aria-label="Previous page">
            ‹
          </button>
          <button
            className={btn}
            onClick={() => idx < all.length - 1 && turnTo(topOf(all[idx + 1]))}
            disabled={idx < 0 || idx >= all.length - 1}
            aria-label="Next page"
          >
            ›
          </button>
          <button className={btn} onClick={doNew}>
            new
          </button>
          <button className={btn} onClick={doRandom} disabled={all.length < 2}>
            random
          </button>
          <select
            className="w-[4.5rem] bg-background px-1 py-1 text-mute hover:text-foreground"
            value=""
            title="Glue another page on top of this one"
            onChange={(e) => e.target.value && doGlue(e.target.value)}
          >
            <option value="">glue…</option>
            {recent
              .filter((e) => e !== cur && e.members.some((m) => m.text.trim()))
              .map((e) => (
                <option key={e.base} value={e.base}>
                  {pageTitle(e.members[0])}
                </option>
              ))}
          </select>
          {glued && (
            <button className={btn} onClick={doPeel} title="Peel this sheet off the glued stack">
              peel
            </button>
          )}
          <button className={btn} onClick={doTear} disabled={!active}>
            tear
          </button>
          <span className="ml-auto px-2">
            {active ? `${active.text.trim() ? active.text.trim().split(/\s+/).length : 0} words` : ""}
          </span>
        </div>

        <div className="min-h-0 flex-1 overflow-hidden bg-desk py-4 pr-4 pl-6 md:py-8 md:pr-10 md:pl-14">
          <div
            ref={bookRef}
            className="notebook mx-auto h-full max-w-2xl touch-pan-y"
          >
            {others > 0 && <div className="under under-1" />}
            {others > 1 && <div className="under under-2" />}

            {/* revealed sheet under a tear */}
            {beneath && (
              <div className="layer">
                <Stack entry={beneath.entry} no={beneath.no} active={topOf(beneath.entry)} live={false} />
              </div>
            )}

            {flip && base && turning ? (
              <>
                <div className="layer">
                  <Stack entry={base.e} no={base.no} active={activeIn(base.e)} live={false} />
                  <div ref={shadeRef} className="flip-shade" />
                </div>
                <div ref={turnRef} className="turning">
                  <div className="face">
                    <Stack entry={turning.e} no={turning.no} active={activeIn(turning.e)} live={false} />
                    <div className="face-shade" />
                  </div>
                  <div className="face back" />
                </div>
              </>
            ) : (
              cur &&
              active && (
                <div key={`${cur.base}:${fx.n}`} className="layer">
                  {busy === "rip" && <div className="stub" style={{ clipPath: STUB }} />}
                  {busy === "rip" && (
                    <div className="crumbs" aria-hidden>
                      <i />
                      <i />
                      <i />
                      <i />
                    </div>
                  )}
                  <Stack
                    entry={cur}
                    no={idx + 1}
                    active={active.id}
                    live={!busy}
                    fx={fx.kind}
                    fxId={fx.id}
                    onActivate={(id) => !busy && select(id)}
                  />
                </div>
              )
            )}

            <div className="binding" aria-hidden />
          </div>
        </div>
      </section>
    </div>
  );
}
