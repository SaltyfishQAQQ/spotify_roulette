import { useEffect, useState } from "react";
import type { PlayerInfo, SongInfo } from "../../../shared/types.ts";
import { colorOf } from "../colors.ts";
import { toggleMute, unlockSound, useSound } from "../sound.ts";

const ICONS = {
  check: "M5 12.5l4.5 4.5L19 7.5",
  cross: "M6.5 6.5l11 11M17.5 6.5l-11 11",
  sound: "M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM15.5 9a4 4 0 010 6M18 6.5a8 8 0 010 11",
  muted: "M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM16 9.5l5 5M21 9.5l-5 5",
  note: "M9 17.5V6l10-2v11.5M9 17.5a2.5 2.5 0 11-5 0 2.5 2.5 0 015 0zM19 15.5a2.5 2.5 0 11-5 0 2.5 2.5 0 015 0z",
};

export function Icon({ name, className = "size-5" }: { name: keyof typeof ICONS; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`shrink-0 ${className}`} fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

/** Milliseconds left, refreshed a few times a second. */
export function useTimeLeft(endsAt: number | null): number | null {
  const [, tick] = useState(0);
  useEffect(() => {
    if (endsAt === null) return;
    const timer = setInterval(() => tick((n) => n + 1), 200);
    return () => clearInterval(timer);
  }, [endsAt]);
  return endsAt === null ? null : Math.max(0, endsAt - Date.now());
}

export function Header({ title }: { title: string }) {
  const { muted } = useSound();
  return (
    <header className="flex items-center justify-between gap-3">
      <h1 className="font-semibold text-muted md:text-lg">{title}</h1>
      <button type="button" onClick={toggleMute} className="-mr-2 inline-flex min-h-11 items-center gap-2 rounded-full px-2 font-semibold text-muted hover:text-text">
        <Icon name={muted ? "muted" : "sound"} className="size-6" />
        {muted ? "Unmute" : "Mute"}
      </button>
    </header>
  );
}

export function SoundNotice() {
  const { blocked, failed } = useSound();
  if (blocked) {
    return (
      <button type="button" onClick={() => unlockSound()} className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-text px-6 text-lg font-semibold text-on-color md:w-auto md:self-start">
        <Icon name="sound" className="size-6" />
        Tap for sound
      </button>
    );
  }
  return failed ? <p className="text-muted">No sound for this one on your device.</p> : null;
}

/** The album cover, always whole. */
export function Cover({ song, className }: { song: SongInfo | null; className: string }) {
  const [broken, setBroken] = useState<string | null>(null);
  if (song?.cover && song.cover !== broken) {
    return <img src={song.cover} alt="" onError={() => setBroken(song.cover)} className={`shrink-0 rounded object-contain ${className}`} />;
  }
  return (
    <div className={`flex shrink-0 items-center justify-center rounded bg-surface text-muted ${className}`}>
      <Icon name="note" className="size-2/5" />
    </div>
  );
}

export function PlayerName({ player, me, dot = false }: { player: PlayerInfo; me: string; dot?: boolean }) {
  return (
    <span className="flex min-w-0 items-center gap-2.5 leading-tight font-semibold">
      {dot && <span className="size-3.5 shrink-0 rounded-full" style={{ background: colorOf(player.color) }} />}
      <span className="min-w-0 wrap-anywhere">
        {player.name}
        {player.id === me && <span className="font-normal"> (you)</span>}
        {!player.connected && <span className="font-normal"> (away)</span>}
      </span>
    </span>
  );
}

export function list(words: string[]): string {
  return words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

/** Names in room order, with "you" last. */
export function namesOf(ids: string[], players: PlayerInfo[], me: string, you = "you"): string[] {
  const names = players.filter((p) => ids.includes(p.id) && p.id !== me).map((p) => p.name);
  return ids.includes(me) ? [...names, you] : names;
}

export const points = (n: number) => `${n.toLocaleString("en")} ${n === 1 ? "point" : "points"}`;

/** Two steps, so one stray tap can't end everyone's game. */
export function EndGame({ onConfirm }: { onConfirm: () => void }) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <button type="button" className="ml-auto min-h-11 px-2 font-semibold text-muted hover:text-text" onClick={() => setAsking(true)}>
        End game
      </button>
    );
  }
  return (
    <div className="flex w-full flex-wrap items-center gap-3">
      <p className="w-full font-semibold sm:w-auto">End the game for everyone?</p>
      <button type="button" className="btn-quiet" autoFocus onClick={() => setAsking(false)}>
        Keep playing
      </button>
      <button type="button" className="btn-quiet border-wrong text-wrong" onClick={onConfirm}>
        Yes, end it
      </button>
    </div>
  );
}
