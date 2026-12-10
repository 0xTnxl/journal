"use client";

import { useEffect, useState } from "react";
import { useBoardAutoRefresh } from "@/lib/board";
import { useStore } from "@/lib/store";
import { pending, useAutoSync, useSyncStatus } from "@/lib/sync";
import Account from "./Account";
import Board from "./Board";
import Pages from "./Pages";
import Player from "./Player";

type Tab = "pages" | "board" | "account";

export default function App() {
  const s = useStore();
  const status = useSyncStatus();
  const [tab, setTab] = useState<Tab>("pages");
  useBoardAutoRefresh(s !== null);
  useAutoSync(!!s && !!s.owner && !s.authLost);

  useEffect(() => {
    if (!("serviceWorker" in navigator) || process.env.NODE_ENV !== "production") return;
    navigator.serviceWorker.register("/sw.js").then(async () => {
      // cache what this page already loaded so the first offline visit works
      await navigator.serviceWorker.ready;
      const cache = await caches.open("journal-v1");
      const urls = performance
        .getEntriesByType("resource")
        .map((e) => e.name)
        .filter((u) => u.startsWith(location.origin + "/_next/"));
      await cache.addAll(urls).catch(() => {});
    });
  }, []);

  if (!s) return null;

  const tabBtn = (t: Tab) =>
    `px-3 py-1 ${tab === t ? "bg-foreground text-background" : "text-mute hover:text-foreground"}`;

  const n = pending(s);
  const label = !s.owner
    ? "sign in"
    : s.authLost
      ? "sign in to sync"
      : status === "syncing"
        ? "syncing…"
        : status === "offline"
          ? `offline${n ? ` · ${n} unsynced` : ""}`
          : status === "error"
            ? "sync failed"
            : n
              ? `${n} unsynced`
              : s.owner.name;

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex items-center gap-1 border-b border-line px-2 py-2">
        <button className={tabBtn("pages")} onClick={() => setTab("pages")}>
          pages
        </button>
        <button className={tabBtn("board")} onClick={() => setTab("board")}>
          board
        </button>
        <button className={`ml-auto ${tabBtn("account")}`} onClick={() => setTab("account")}>
          {label}
        </button>
      </header>
      <main className="min-h-0 flex-1">
        {tab === "pages" ? <Pages s={s} /> : tab === "board" ? <Board s={s} /> : <Account s={s} />}
      </main>
      <footer className="flex items-center border-t border-line py-2">
        <Player />
      </footer>
    </div>
  );
}
