"use client";

import { useState, type FormEvent } from "react";
import { signIn, signOut } from "@/lib/account";
import type { State } from "@/lib/store";
import { getSyncError, pending, sync, useSyncStatus } from "@/lib/sync";

const input =
  "w-full border-b border-line bg-transparent py-2 outline-none placeholder:text-mute focus:border-foreground";
const btn = "px-2 py-1 hover:bg-foreground hover:text-background";

export default function Account({ s }: { s: State }) {
  const status = useSyncStatus();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [name, setName] = useState(s.owner?.name ?? "");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function run(f: () => Promise<string | null>) {
    setBusy(true);
    setErr(null);
    setErr(await f());
    setBusy(false);
  }

  if (s.owner && !s.authLost) {
    const n = pending(s);
    return (
      <div className="mx-auto max-w-sm px-6 py-12">
        <p className="mb-1">{s.owner.name}</p>
        <p className="mb-8 text-mute">
          {status === "offline"
            ? "offline · changes sync when you're back"
            : status === "error"
              ? `last sync failed · will retry${getSyncError() ? ` · ${getSyncError()}` : ""}`
              : n
                ? `${n} change(s) waiting to sync`
                : "everything synced"}
        </p>
        <div className="flex gap-2">
          <button className={btn} onClick={() => void sync(true)} disabled={busy || status === "syncing"}>
            {status === "syncing" ? "syncing…" : "sync now"}
          </button>
          <button className={btn} onClick={() => run(signOut)} disabled={busy}>
            sign out
          </button>
        </div>
        {err && <p className="mt-6">{err}</p>}
      </div>
    );
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    void run(() => signIn(mode, name, password, code || undefined));
  }

  return (
    <form onSubmit={submit} className="mx-auto max-w-sm space-y-4 px-6 py-12">
      <p className="mb-6 text-mute">
        {s.authLost
          ? `Your session ended. Sign in as ${s.owner?.name} to keep syncing. Nothing on this device was lost.`
          : "Sign in to sync your pages and board across devices. Until then, everything stays on this device."}
      </p>
      <input
        className={input}
        placeholder="name"
        autoComplete="username"
        autoCapitalize="none"
        value={name}
        onChange={(e) => setName(e.target.value)}
        required
      />
      <input
        className={input}
        type="password"
        placeholder="password"
        autoComplete={mode === "login" ? "current-password" : "new-password"}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        minLength={8}
        required
      />
      {mode === "register" && (
        <input
          className={input}
          placeholder="sign-up code (not needed for the first account)"
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
      )}
      <div className="flex items-center justify-between pt-4">
        <button type="submit" className={btn} disabled={busy}>
          {busy ? "…" : mode === "login" ? "sign in" : "create account"}
        </button>
        <button
          type="button"
          className="text-mute hover:text-foreground"
          onClick={() => setMode(mode === "login" ? "register" : "login")}
        >
          {mode === "login" ? "create an account" : "I have an account"}
        </button>
      </div>
      {err && <p className="pt-2">{err}</p>}
    </form>
  );
}
