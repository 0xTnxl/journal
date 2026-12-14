"use client";

import { useEffect, useState } from "react";
import { refreshBoard, useBoardAutoRefresh } from "@/lib/board";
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
  // check the board as soon as the first sync finishes, instead of waiting for the 5-minute timer
  useEffect(() => {
    if (status === "synced" || status === "error") void refreshBoard();
  }, [status]);
  useAutoSync(!!s && !!s.owner && !s.authLost);

  // iOS Safari ignores user-scalable=no, so stop pinch-zoom gestures directly
  useEffect(() => {
    const stop = (e: Event) => e.preventDefault();
    const pinch = (e: TouchEvent) => e.touches.length > 1 && e.preventDefault();
    document.addEventListener("gesturestart", stop, { passive: false });
    document.addEventListener("gesturechange", stop, { passive: false });
    document.addEventListener("touchmove", pinch, { passive: false });
    return () => {
      document.removeEventListener("gesturestart", stop);
      document.removeEventListener("gesturechange", stop);
      document.removeEventListener("touchmove", pinch);
    };
  }, []);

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
    <div className="flex h-dvh flex-col pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]">
      <header className="flex items-center gap-1 border-b border-line px-2 pt-[calc(0.5rem+env(safe-area-inset-top))] pb-2">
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
      <footer className="flex items-center border-t border-line pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))]">
        <Player />
      </footer>
    </div>
  );
}
