"use client";

import { useEffect, useRef, useState } from "react";

type Track = { title: string; artist?: string; file: string };

export default function Player() {
  const audio = useRef<HTMLAudioElement>(null);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(false);
  // Player only mounts on the client (App renders nothing until the store loads)
  const [vol, setVol] = useState(() => {
    const v = parseFloat(localStorage.getItem("journal:vol") ?? "");
    return v >= 0 && v <= 1 ? v : 0.5;
  });

  useEffect(() => {
    fetch("/music/playlist.json")
      .then((r) => (r.ok ? r.json() : { tracks: [] }))
      .then((j) => setTracks(Array.isArray(j.tracks) ? j.tracks : []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (audio.current) audio.current.volume = vol;
    localStorage.setItem("journal:vol", String(vol));
  }, [vol]);

  const t = tracks[i];

  // tell the OS what's playing (lock screen / media keys)
  useEffect(() => {
    if (t && "mediaSession" in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist ?? "" });
    }
  }, [t]);

  function go(n: number) {
    if (!tracks.length) return;
    setI((n + tracks.length) % tracks.length);
    setPlaying(true);
  }

  // play whenever the track or play state changes
  useEffect(() => {
    const a = audio.current;
    if (!a || !t) return;
    if (playing) a.play().catch(() => setPlaying(false));
    else a.pause();
  }, [playing, i, t]);

  const btn = "px-2 py-1 hover:bg-foreground hover:text-background";

  if (!t) {
    return <span className="px-4 text-mute">no music · add files to public/music</span>;
  }

  return (
    <div className="flex min-w-0 items-center gap-1 px-2">
      <audio
        ref={audio}
        src={`/music/${encodeURIComponent(t.file)}`}
        preload="none"
        onEnded={() => go(i + 1)}
        onError={() => setPlaying(false)}
      />
      <button className={btn} onClick={() => go(i - 1)} aria-label="Previous">
        ◂◂
      </button>
      <button className={btn} onClick={() => setPlaying((p) => !p)} aria-label={playing ? "Pause" : "Play"}>
        {playing ? "❚❚" : "▶"}
      </button>
      <button className={btn} onClick={() => go(i + 1)} aria-label="Next">
        ▸▸
      </button>
      <span className="min-w-0 flex-1 truncate px-2 text-mute">
        {t.title}
        {t.artist ? ` · ${t.artist}` : ""}
      </span>
      <input
        type="range"
        min={0}
        max={1}
        step={0.01}
        value={vol}
        onChange={(e) => setVol(+e.target.value)}
        aria-label="Volume"
        className="w-20 accent-foreground"
      />
    </div>
  );
}
