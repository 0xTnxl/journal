"use client";

import { useEffect, useState } from "react";
import { edit, glue, newPage, pageTitle, purge, randomPage, restore, select, tear, type State } from "@/lib/store";

const fmt = (t: number) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });

export default function Pages({ s }: { s: State }) {
  const [list, setList] = useState(false); // mobile drawer
  const [tearing, setTearing] = useState(false);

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

  function doTear() {
    if (!page || tearing) return;
    setTearing(true);
    setTimeout(() => {
      tear(page.id);
      setTearing(false);
    }, 400);
  }

  const btn = "px-2 py-1 hover:bg-foreground hover:text-background";

  return (
    <div className="relative flex h-full">
      <aside
        className={`${list ? "block" : "hidden"} absolute inset-0 z-10 overflow-y-auto bg-background md:static md:block md:w-60 md:shrink-0 md:border-r md:border-line`}
      >
        <ul>
          {sorted.map((p) => (
            <li key={p.id}>
              <button
                onClick={() => {
                  select(p.id);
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
            <summary className="cursor-pointer px-4 py-2">torn ({torn.length})</summary>
            <ul>
              {torn.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-2 px-4 py-1">
                  <span className="truncate line-through">{pageTitle(p)}</span>
                  <span className="shrink-0">
                    <button className={btn} onClick={() => restore(p.id)}>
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
          <button className={btn} onClick={newPage}>
            new
          </button>
          <button className={btn} onClick={randomPage} disabled={sorted.length < 2}>
            random
          </button>
          <select
            className="bg-background px-1 py-1 text-mute hover:text-foreground"
            value=""
            title="Glue another page onto the end of this one"
            onChange={(e) => page && e.target.value && glue(page.id, e.target.value)}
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
          <span className="ml-auto px-2">{page ? `${page.text.trim() ? page.text.trim().split(/\s+/).length : 0} words` : ""}</span>
        </div>

        <div className="min-h-0 flex-1 overflow-hidden">
          {page && (
            <textarea
              key={page.id}
              autoFocus
              spellCheck
              value={page.text}
              onChange={(e) => edit(page.id, e.target.value)}
              placeholder="Write…"
              className={`mx-auto block h-full w-full max-w-2xl resize-none bg-transparent px-6 py-8 font-serif text-lg leading-8 outline-none placeholder:text-mute ${
                tearing ? "tear" : ""
              }`}
            />
          )}
        </div>
      </section>
    </div>
  );
}
