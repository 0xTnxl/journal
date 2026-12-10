"use client";

import { useState, type ReactNode } from "react";
import { refreshBoard } from "@/lib/board";
import { toggleTask, type Panel, type State } from "@/lib/store";

function ago(t: number) {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-line py-5">
      <h2 className="mb-3 text-mute">{title}</h2>
      {children}
    </section>
  );
}

function Strip({ panels }: { panels: Panel[] }) {
  return (
    <div className="mb-8 grid gap-3 sm:grid-cols-2">
      {panels.map((p, i) => (
        <figure
          key={i}
          className={`relative flex min-h-44 flex-col gap-3 border-2 border-foreground p-3 ${
            panels.length % 2 && i === panels.length - 1 ? "sm:col-span-2" : ""
          }`}
        >
          {p.caption && (
            <figcaption className="self-start border border-foreground px-2 py-1 text-xs uppercase tracking-wide">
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
  const [err, setErr] = useState<string | null>(null);
  const b = s.board;

  async function refresh() {
    setBusy(true);
    setErr(await refreshBoard(true));
    setBusy(false);
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-2xl px-6 py-8">
        <div className="mb-6 flex items-center justify-between text-mute">
          <span>{b ? `drawn ${ago(b.at)} · new episode every 12h` : "no episodes yet"}</span>
          <button className="px-2 py-1 hover:bg-foreground hover:text-background" onClick={refresh} disabled={busy}>
            {busy ? "drawing…" : "redraw"}
          </button>
        </div>
        {err && <p className="mb-6">{err}</p>}

        {!b && (
          <p className="text-mute">
            {s.owner
              ? "Write a few pages and the first episode gets drawn from them."
              : "Sign in and your pages become a comic strip (plus the to-do list you were avoiding)."}
          </p>
        )}

        {b && (
          <>
            {b.title && <h1 className="mb-5 font-serif text-2xl leading-tight">{b.title}</h1>}
            {b.strip && b.strip.length > 0 && <Strip panels={b.strip} />}
            {b.summary && (
              <p className="mb-6 font-serif text-lg leading-8">
                <span className="text-mute">previously: </span>
                {b.summary}
              </p>
            )}

            {b.tasks.length > 0 && (
              <Section title="things I promised myself">
                <ul className="space-y-2">
                  {b.tasks.map((t, i) => (
                    <li key={i}>
                      <label className="flex cursor-pointer items-start gap-3">
                        <input
                          type="checkbox"
                          checked={t.done}
                          onChange={() => toggleTask(i)}
                          className="mt-1.5 size-4 accent-foreground"
                        />
                        <span className={t.done ? "text-mute line-through" : ""}>
                          {t.text}
                          {t.due && <span className="ml-2 text-mute">{t.due}</span>}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              </Section>
            )}

            {b.events.length > 0 && (
              <Section title="places I have to be">
                <ul className="space-y-2">
                  {b.events.map((e, i) => (
                    <li key={i} className="flex gap-3">
                      <span className="w-32 shrink-0 text-mute">{e.when ?? "—"}</span>
                      <span>{e.title}</span>
                    </li>
                  ))}
                </ul>
              </Section>
            )}

            {b.work.length > 0 && (
              <Section title="what I'm building">
                <ul className="space-y-4">
                  {b.work.map((w, i) => (
                    <li key={i}>
                      <div className="font-medium">{w.title}</div>
                      <div className="text-mute">{w.notes}</div>
                    </li>
                  ))}
                </ul>
              </Section>
            )}

            {b.ideas.length > 0 && (
              <Section title="shower thoughts">
                <ul className="space-y-2">
                  {b.ideas.map((x, i) => (
                    <li key={i}>– {x}</li>
                  ))}
                </ul>
              </Section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
