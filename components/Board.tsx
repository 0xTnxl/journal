"use client";

import { useState, type CSSProperties, type ReactNode } from "react";
import { refreshBoard, useBoardError } from "@/lib/board";
import { toggleTask, type Episode, type Panel, type State } from "@/lib/store";

const when = (t: number) =>
  new Date(t).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

function ago(t: number) {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
}

/** A small, stable tilt per item so the board looks hand-pinned but doesn't jump around. */
function tilt(key: string) {
  let h = 7;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) | 0;
  return ((Math.abs(h) % 7) - 3) * 0.5; // -1.5deg … 1.5deg
}

type Fix = "pin" | "pins" | "taped" | "";

function Note({
  id,
  order,
  fix = "pin",
  className = "",
  children,
}: {
  id: string;
  order: number;
  fix?: Fix;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={`note ${fix} ${className}`}
      style={{ "--r": `${tilt(id)}deg`, "--d": `${order * 70}ms` } as CSSProperties}
    >
      {children}
    </div>
  );
}

const Label = ({ children }: { children: ReactNode }) => (
  <h2 className="flex h-11 items-end pb-2 font-serif text-sm text-mute italic">{children}</h2>
);

function Strip({ panels }: { panels: Panel[] }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {panels.map((p, i) => (
        <figure
          key={i}
          className={`relative flex min-h-40 flex-col gap-3 border-2 border-foreground p-3 ${
            panels.length % 2 && i === panels.length - 1 ? "sm:col-span-2" : ""
          }`}
        >
          {p.caption && (
            <figcaption className="self-start border border-foreground px-2 py-1 text-xs tracking-wide uppercase">
              {p.caption}
            </figcaption>
          )}
          <div className="mt-auto flex flex-col gap-2 pb-5">
            {p.says && <p className="bubble says self-start">{p.says}</p>}
            {p.thinks && <p className="bubble thinks self-end italic">{p.thinks}</p>}
          </div>
          <span className="absolute right-2 bottom-1 text-xs text-mute">{i + 1}</span>
        </figure>
      ))}
    </div>
  );
}

export default function Board({ s }: { s: State }) {
  const [busy, setBusy] = useState(false);
  const [manualErr, setErr] = useState<string | null>(null);
  const autoErr = useBoardError(); // failures from the automatic builds, which used to be silent
  const err = manualErr ?? autoErr;
  const written = s.pages.some((p) => !p.torn && p.text.trim());

  // every episode, newest first: the live board, then the snapshots it replaced
  const episodes: Episode[] = s.board ? [s.board, ...(s.board.past ?? [])] : [];
  const [viewing, setViewing] = useState<number | null>(null); // `at` of the episode on screen; null = latest
  const idx = Math.max(0, viewing === null ? 0 : episodes.findIndex((e) => e.at === viewing));
  const b = episodes[idx] ?? null;
  const live = idx === 0; // only the latest episode's tasks can be ticked
  const go = (i: number) => setViewing(i <= 0 ? null : (episodes[i]?.at ?? null));

  async function refresh() {
    setBusy(true);
    const e = await refreshBoard(true);
    setErr(e);
    if (!e) setViewing(null); // show the episode that was just drawn
    setBusy(false);
  }

  let order = 0; // stagger: notes get pinned one after another
  const btn = "bg-paper px-2 py-1 shadow-sm hover:bg-foreground hover:text-background";
  const n = episodes.length;

  return (
    <div className="cork h-full overflow-y-auto">
      <div className="mx-auto max-w-3xl px-5 py-6 md:px-8">
        <div className="mb-4 flex items-center justify-between gap-3 text-mute">
          <span>
            {!b ? "an empty board" : live ? `drawn ${ago(b.at)} · new episode every 2h` : `a rerun · drawn ${when(b.at)}`}
          </span>
          <button className={btn} onClick={refresh} disabled={busy}>
            {busy ? "drawing…" : "redraw"}
          </button>
        </div>

        {n > 1 && (
          <nav className="mb-8 flex items-center justify-center gap-1 text-mute" aria-label="Episodes">
            <button className={`${btn} shrink-0 whitespace-nowrap`} onClick={() => go(idx + 1)} disabled={idx >= n - 1} aria-label="Older episode">
              ‹ older
            </button>
            <select
              className="min-w-0 flex-1 truncate bg-paper px-2 py-1 shadow-sm sm:max-w-xs sm:flex-none"
              value={b?.at}
              onChange={(e) => go(episodes.findIndex((x) => x.at === Number(e.target.value)))}
              aria-label="Jump to an episode"
            >
              {episodes.map((e, i) => (
                <option key={e.at} value={e.at}>
                  ep. {n - i} · {e.title || "untitled"} · {when(e.at)}
                </option>
              ))}
            </select>
            <button className={`${btn} shrink-0 whitespace-nowrap`} onClick={() => go(idx - 1)} disabled={live} aria-label="Newer episode">
              newer ›
            </button>
            {!live && (
              <button className={`${btn} shrink-0 whitespace-nowrap`} onClick={() => go(0)}>
                latest
              </button>
            )}
          </nav>
        )}
        {err && (
          <Note id="err" order={0} fix="pin" className="mx-auto mb-8 max-w-sm px-4 pt-5 pb-4">
            {err}
          </Note>
        )}

        {!b && !err && (
          <Note id="empty" order={0} fix="taped" className="sticky-note mx-auto max-w-xs p-6 pt-8 font-serif italic">
            {!s.owner
              ? "Sign in and your pages become a comic strip (plus the to-do list you were avoiding)."
              : s.authLost
                ? "Sign in again and the next episode gets drawn."
                : written
                  ? "The first episode is being drawn. Or press redraw."
                  : "Write a few pages and the first episode gets drawn from them."}
          </Note>
        )}

        {b && (
          // keyed by generation time: a new episode pins everything up again
          <div key={b.at} className="flex flex-col gap-10">
            {b.title && (
              <Note id={b.title} order={order++} fix="taped" className="mx-auto px-6 pt-5 pb-4 text-center">
                <h1 className="font-serif text-2xl leading-tight">{b.title}</h1>
              </Note>
            )}

            {b.strip && b.strip.length > 0 && (
              <Note id="strip" order={order++} fix="pins" className="p-4 pt-6">
                <Strip panels={b.strip} />
              </Note>
            )}

            <div className="grid items-start gap-10 sm:grid-cols-2">
              {b.summary && (
                <Note id="summary" order={order++} className="px-5 pt-6 pb-5">
                  <p className="font-serif text-lg leading-8">
                    <span className="text-mute italic">previously… </span>
                    {b.summary}
                  </p>
                </Note>
              )}

              {b.tasks.length > 0 && (
                <Note id="tasks" order={order++} className="card px-4 pb-4">
                  <Label>things I promised myself</Label>
                  <ul>
                    {b.tasks.map((t, i) => (
                      <li key={i} className="leading-7">
                        <label className={`flex items-start gap-3 ${live ? "cursor-pointer" : "cursor-default"}`}>
                          <input
                            type="checkbox"
                            checked={t.done}
                            disabled={!live}
                            onChange={() => live && toggleTask(i)}
                            className="peer sr-only"
                          />
                          <span className="mt-1.5 grid size-4 shrink-0 place-items-center border-[1.5px] border-foreground peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2">
                            <svg viewBox="0 0 16 16" className={`tick size-5 ${t.done ? "on" : ""}`} aria-hidden>
                              <path
                                d="M2.5 8.5 L6.5 12.5 L14 2"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            </svg>
                          </span>
                          <span>
                            <span className={`strike ${t.done ? "on" : ""}`}>{t.text}</span>
                            {t.due && <span className="ml-2 text-mute">{t.due}</span>}
                          </span>
                        </label>
                      </li>
                    ))}
                  </ul>
                </Note>
              )}

              {b.events.length > 0 && (
                <Note id="events" order={order++} className="px-4 pt-1 pb-4">
                  <Label>places I have to be</Label>
                  <div className="flex flex-wrap gap-3">
                    {b.events.map((e, i) => (
                      <div key={i} className="w-36 border-[1.5px] border-foreground">
                        <div className="bg-foreground px-2 py-0.5 text-xs tracking-wide text-background uppercase">
                          {e.when ?? "someday"}
                        </div>
                        <div className="px-2 py-1.5 leading-snug">{e.title}</div>
                      </div>
                    ))}
                  </div>
                </Note>
              )}

              {b.work.map((w, i) => (
                <Note key={i} id={"w" + w.title} order={order++} className="card px-4 pb-4">
                  <Label>what I&apos;m building</Label>
                  <div className="leading-7 font-medium">{w.title}</div>
                  <div className="leading-7 text-mute">{w.notes}</div>
                </Note>
              ))}
            </div>

            {b.ideas.length > 0 && (
              <div>
                <h2 className="mb-6 text-center font-serif text-mute italic">shower thoughts</h2>
                <div className="flex flex-wrap justify-center gap-6">
                  {b.ideas.map((x, i) => (
                    <Note
                      key={i}
                      id={"i" + x}
                      order={order++}
                      fix={i % 3 === 1 ? "taped" : "pin"}
                      className="sticky-note min-h-32 w-44 p-4 pt-6 font-serif leading-snug italic"
                    >
                      {x}
                    </Note>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
