# journal

A quiet, monochrome journal. Write on **pages**; an LLM turns them into a **board** of tasks, events, work and ideas every 2 hours. Works offline. Plays your own classical playlist.

## Run

```bash
npm install
cp .env.example .env.local   # set LLM_MODEL / LLM_API_KEY (or point at Ollama)
npm run dev
```

Offline mode (service worker) is only enabled in production: `npm run build && npm start`.

## Pages

- **new**: blank page (empty pages disappear when you leave them)
- **random**: jump to a random page
- **glue…**: append another page to the end of this one
- **tear**: tear the page out. Torn pages can be restored or deleted from the list.

Every device keeps a full copy in the browser (`localStorage`), so writing always works offline.

## Accounts and sync

Sign in (top right) to sync pages and the board across devices. Without an account the journal stays on that one device.

- The **first account** can be created freely. After that, sign-ups are closed unless you set `SIGNUP_CODE` in `.env.local`.
- Changes sync about 1.5s after you stop typing, every minute, when you come back online, and when you switch back to the tab. The top-right label shows `syncing…`, `offline · 3 unsynced`, etc.
- If two devices edit the **same page** while apart, both versions are kept: the other device's version stays on the page and yours becomes a separate copy. Nothing is overwritten.
- An edit always beats a delete. Task check-offs on the board merge (the latest check/uncheck of each task wins).
- Signing out needs a connection (so nothing unsynced is lost) and removes the journal from that device.
- Passwords are hashed with scrypt. Sessions are HttpOnly cookies that last 400 days and renew while you use them.

### Where accounts and synced pages are stored

- **On Vercel:** Upstash Redis. In the Vercel dashboard open the project → **Storage** → **Upstash for Redis** (free tier is plenty) → connect it to this project → **redeploy**. That adds `KV_REST_API_URL` / `KV_REST_API_TOKEN` automatically (`UPSTASH_REDIS_REST_URL` / `_TOKEN` also work). Without it, sign-up shows "No database connected" instead of failing.
- **Locally or on your own server:** a JSON file at `data/kv.json` (or `DATA_DIR`). **Back it up.** An old `data/db.json` from the first version is converted automatically.

### Using it from your phone

`npm run build && npm start -- -H 0.0.0.0`, then open `http://<computer-ip>:3000` on the phone. Sign-in and sync work over plain http on your network, but browsers only allow **offline mode on https** (or localhost). For offline use on the phone, serve it over https, for example with `tailscale serve 3000` or a reverse proxy like Caddy.

## Board

Requires signing in (so nobody else can spend your LLM key). Builds automatically when it's more than 2h old and your pages have changed, as long as you're online. **redraw** forces an update. Your pages are sent to `/api/board`, which calls any OpenAI-compatible endpoint. With a `gemini-*` model (e.g. `LLM_MODEL=gemini-3.1-flash-lite`) and a Google AI Studio key it uses Gemini automatically; set `LLM_BASE_URL` only for other providers. For full privacy, use a local Ollama model.

## Music

Put audio files in `public/music/` and list them in `public/music/playlist.json`:

```json
{ "tracks": [{ "title": "Gymnopédie No.1", "artist": "Satie", "file": "gymnopedie-1.mp3" }] }
```

Public-domain or CC recordings: [Musopen](https://musopen.org), [Wikimedia Commons](https://commons.wikimedia.org/wiki/Category:Audio_files_of_classical_music). Tracks are cached for offline listening after they play once.
