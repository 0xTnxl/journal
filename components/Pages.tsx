"use client";

import { useEffect, useState, type CSSProperties } from "react";
import {
  edit,
  glue,
  newPage,
  pageTitle,
  purge,
  randomPage,
  restore,
  select,
  tear,
  type Page,
  type State,
} from "@/lib/store";

const fmt = (t: number) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const longDate = (t: number) =>
  new Date(t).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });

// how the sheet enters: page turn, new sheet, shuffled in, glued on, or just revealed (after a tear)
type Fx = "turn" | "new" | "random" | "glue" | "none";
const TEAR_MS = 650;

// ragged left edge of a sheet ripped out along the binding, and the stub it leaves behind
const zig = (n: number, a: number, b: number) =>
  Array.from({ length: n }, (_, i) => [i % 2 ? a : b, ((i + 1) * 100) / (n + 1)] as const);
const RIP = `polygon(14px 0, 100% 0, 100% 100%, 14px 100%, ${zig(39, 6, 14)
  .reverse()
  .map(([x, y]) => `${x}px ${y}%`)
  .join(", ")})`;
const STUB = `polygon(0 0, 14px 0, ${zig(39, 6, 14)
  .map(([x, y]) => `${x}px ${y}%`)
  .join(", ")}, 14px 100%, 0 100%)`;

function hash(s: string) {
  let h = 7;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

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
    // a fresh page: a pencil waiting
    return (
      <svg {...svg} viewBox="0 0 140 70" className="doodle draw bottom-8 right-6 w-36 opacity-30">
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
    case 0: // coffee ring
      return (
        <svg viewBox="0 0 100 100" className="doodle fade bottom-10 right-8 w-28 rotate-12 opacity-[0.09]" aria-hidden>
          <circle cx="50" cy="50" r="40" fill="none" stroke="currentColor" strokeWidth="5" strokeDasharray="120 8 60 14 40 9" />
          <circle cx="50" cy="50" r="35" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="70 20 90 30" />
          <circle cx="83" cy="80" r="3" fill="currentColor" />
        </svg>
      );
    case 1: // star in the margin
      return (
        <svg {...svg} viewBox="0 0 40 40" className="doodle draw left-3 top-28 w-8 opacity-40">
          <path d="M20 4 L24.5 15 L36 15.5 L27 23 L30 35 L20 28.5 L10 35 L13 23 L4 15.5 L15.5 15 Z" />
        </svg>
      );
    case 2: // spiral scribble in the margin
      return (
        <svg {...svg} viewBox="0 0 40 40" className="doodle draw bottom-16 left-3 w-8 opacity-40">
          <path d="M20 20 c 2 -2 5 0 4 3 c -1 4 -7 4 -9 0 c -3 -5 2 -11 8 -10 c 7 1 10 9 6 15 c -4 7 -15 7 -19 0 c -5 -8 0 -19 10 -20" />
        </svg>
      );
    case 3: // little flower in the margin
      return (
        <svg {...svg} viewBox="0 0 40 60" className="doodle draw left-3 top-1/2 w-8 opacity-40">
          <circle cx="20" cy="16" r="3.5" />
          <path d="M20 12.5 C 14 2, 26 2, 20 12.5 M23.5 16 C 34 10, 34 22, 23.5 16 M20 19.5 C 26 30, 14 30, 20 19.5 M16.5 16 C 6 22, 6 10, 16.5 16" />
          <path d="M20 20 C 18 32, 22 44, 20 56 M20 40 C 26 36, 30 38, 31 34" />
        </svg>
      );
    default:
      return null;
  }
}

export default function Pages({ s }: { s: State }) {
  const [list, setList] = useState(false); // mobile drawer
  const [tearing, setTearing] = useState(false);
  const [fx, setFx] = useState<{ kind: Fx; n: number }>({ kind: "turn", n: 0 });

  const page = s.pages.find((p) => p.id === s.current && !p.torn) ?? null;
  const sorted = s.pages.filter((p) => !p.torn).sort((a, b) => b.updated - a.updated);
  const torn = s.pages.filter((p) => p.torn).sort((a, b) => (b.torn ?? 0) - (a.torn ?? 0));

  // always have a page to write on
  useEffect(() => {
    if (!page) {
      if (sorted.length) select(sorted[0].id);
      else newPage();
    }
  });

  function play(kind: Fx, action: () => void) {
    if (tearing) return;
    setFx((f) => ({ kind, n: f.n + 1 }));
    action();
  }

  function doTear() {
    if (!page || tearing) return;
    const id = page.id;
    setTearing(true);
    setTimeout(() => {
      setFx((f) => ({ kind: "none", n: f.n + 1 }));
      tear(id);
      setTearing(false);
    }, TEAR_MS);
  }

  const btn = "px-2 py-1 hover:bg-foreground hover:text-background";
  const no = page ? [...sorted].sort((a, b) => a.created - b.created).findIndex((p) => p.id === page.id) + 1 : 0;
  const joins = page ? Math.min(3, (page.text.match(/\n---\n/g) ?? []).length) : 0;
  const under = Math.min(2, sorted.length - 1);

  return (
    <div className="relative flex h-full">
      <aside
        className={`${list ? "block" : "hidden"} absolute inset-0 z-20 overflow-y-auto bg-background md:static md:block md:w-60 md:shrink-0 md:border-r md:border-line`}
      >
        <ul>
          {sorted.map((p) => (
            <li key={p.id}>
              <button
                onClick={() => {
                  if (p.id !== s.current) play("turn", () => select(p.id));
                  setList(false);
                }}
                className={`flex w-full justify-between gap-2 px-4 py-2 text-left ${
                  p.id === s.current ? "bg-foreground text-background" : "hover:bg-line/50"
                }`}
              >
                <span className="truncate">{pageTitle(p)}</span>
                <span className="shrink-0 opacity-60">{fmt(p.updated)}</span>
              </button>
            </li>
          ))}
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
                        play("new", () => restore(p.id));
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
          <button className={btn} onClick={() => play("new", newPage)}>
            new
          </button>
          <button className={btn} onClick={() => play("random", randomPage)} disabled={sorted.length < 2}>
            random
          </button>
          <select
            className="w-[4.5rem] bg-background px-1 py-1 text-mute hover:text-foreground"
            value=""
            title="Glue another page onto the end of this one"
            onChange={(e) => {
              const from = e.target.value;
              if (page && from) play("glue", () => glue(page.id, from));
            }}
          >
            <option value="">glue…</option>
            {sorted
              .filter((p) => p.id !== s.current && p.text.trim())
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {pageTitle(p)}
                </option>
              ))}
          </select>
          <button className={btn} onClick={doTear} disabled={!page}>
            tear
          </button>
          <span className="ml-auto px-2">
            {page ? `${page.text.trim() ? page.text.trim().split(/\s+/).length : 0} words` : ""}
          </span>
        </div>

        <div className="min-h-0 flex-1 overflow-hidden bg-desk py-4 pr-4 pl-6 md:py-8 md:pr-10 md:pl-14">
          <div className="notebook mx-auto h-full max-w-2xl">
            {under > 0 && <div className="under under-1" />}
            {under > 1 && <div className="under under-2" />}
            {tearing && <div className="stub" style={{ clipPath: STUB }} />}

            {page && (
              <div
                key={`${page.id}:${fx.n}`}
                className={`sheet ${tearing ? "ripping" : fx.kind === "none" ? "" : `fx-${fx.kind}`}`}
                style={tearing ? { clipPath: RIP } : undefined}
              >
                {Array.from({ length: joins }, (_, i) => (
                  <span
                    key={i}
                    className="tape"
                    style={{ left: `${[22, 70, 46][i]}%`, "--tr": `${[-4, 3, -1.5][i]}deg` } as CSSProperties}
                  />
                ))}
                <div className="flex h-10 shrink-0 items-end justify-between pr-6 pb-1 pl-[3.25rem] font-serif text-sm text-mute italic md:pl-[4.25rem]">
                  <span>no. {no}</span>
                  <span>{longDate(page.created)}</span>
                </div>
                <textarea
                  autoFocus
                  spellCheck
                  readOnly={tearing}
                  value={page.text}
                  onChange={(e) => edit(page.id, e.target.value)}
                  placeholder="Write…"
                  aria-label="Page"
                  className="ruled min-h-0 w-full flex-1 resize-none font-serif text-lg outline-none placeholder:text-mute placeholder:italic"
                />
                <Doodle page={page} />
              </div>
            )}

            <div className="binding" aria-hidden />
          </div>
        </div>
      </section>
    </div>
  );
}
