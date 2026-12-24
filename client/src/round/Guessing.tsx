import { useEffect, useState } from "react";
import type { PlayerView } from "../../../shared/types.ts";
import { colorOf } from "../colors.ts";
import { sendAnswer } from "../game.ts";
import { Cover, Icon, list, PlayerName, useTimeLeft } from "./parts.tsx";

/** Mount with a key per round, so picks start fresh. */
export function Guessing({ view, phaseEndsAt }: { view: PlayerView; phaseEndsAt: number | null }) {
  const { room, me } = view;
  const [picks, setPicks] = useState(me.picks);
  const [lockSent, setLockSent] = useState(false);
  const lockedOnServer = room.players.some((p) => p.id === me.id && p.locked);
  const locked = lockSent || lockedOnServer;

  // Taps made while the connection was down may never have arrived, so send them again.
  // Runs only when the server reports in; the handlers below send the taps themselves.
  useEffect(() => {
    const same = picks.length === me.picks.length && picks.every((p) => me.picks.includes(p));
    if (!lockedOnServer && (lockSent || !same)) sendAnswer(picks, lockSent);
  }, [view]);

  const toggle = (id: string) => {
    const next = picks.includes(id) ? picks.filter((p) => p !== id) : [...picks, id];
    setPicks(next);
    sendAnswer(next, false);
  };
  const lock = () => {
    setLockSent(true);
    sendAnswer(picks, true);
  };

  const done = room.players.filter((p) => p.locked && p.id !== me.id).map((p) => p.name);
  const waiting = room.players.filter((p) => !p.locked && p.connected && p.id !== me.id).map((p) => p.name);

  return (
    <div className="flex flex-col gap-3 md:gap-8">
      <Countdown endsAt={phaseEndsAt} total={room.settings.clipSeconds * 1000} />
      <div className="grid gap-3 md:grid-cols-[16rem_1fr] md:gap-10">
        <section aria-label="The song" className="flex min-w-0 items-center gap-4 self-start md:flex-col md:items-start">
          <Cover song={room.song} className="size-18 md:size-64" />
          <div className="min-w-0">
            <p className="line-clamp-2 text-xl leading-tight font-bold wrap-anywhere md:text-2xl">{room.song?.title ?? "Listen closely"}</p>
            <p className="mt-0.5 line-clamp-1 text-muted wrap-anywhere md:line-clamp-3">{room.song?.artists ?? "The title stays secret for now."}</p>
          </div>
        </section>

        <section className="min-w-0">
          <h2 id="question" className="text-lg leading-tight font-bold md:text-2xl">
            Whose playlist is it in?
          </h2>
          {room.round === 1 && <p className="mt-0.5 leading-snug text-muted">More than one player can have the song.</p>}
          <div role="group" aria-labelledby="question" className="mt-2 grid grid-cols-2 gap-2 md:mt-5 lg:grid-cols-3">
            {room.players.map((p) => {
              const picked = picks.includes(p.id);
              const color = { background: colorOf(p.color) };
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={picked}
                  disabled={locked}
                  onClick={() => toggle(p.id)}
                  style={picked ? color : undefined}
                  className={`flex ${room.players.length > 6 ? "min-h-12" : "min-h-14"} items-center gap-2 rounded-xl px-2.5 py-1 text-left md:min-h-16 md:gap-2.5 md:px-4 md:text-lg ${
                    picked ? "text-on-color" : `bg-surface ${locked ? "text-muted" : "enabled:hover:bg-raised"}`
                  }`}
                >
                  <span className={`flex size-5 shrink-0 items-center justify-center rounded-full ${picked ? "bg-on-color text-text" : ""}`} style={picked ? undefined : color}>
                    {picked && <Icon name="check" className="size-3.5" />}
                  </span>
                  <PlayerName player={p} me={me.id} />
                </button>
              );
            })}
          </div>

          <div className="sticky bottom-0 bg-base pt-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] md:pt-6">
            {locked ? (
              <p role="status" className="flex min-h-12 items-center gap-2 text-lg font-semibold">
                <Icon name="check" className="size-6 text-green" />
                You're locked in
              </p>
            ) : (
              <button type="button" className="btn w-full md:w-auto md:min-w-56" disabled={picks.length === 0} onClick={lock}>
                {picks.length === 0 ? "Pick someone first" : "Lock in"}
              </button>
            )}
            <p className="mt-2 text-sm leading-snug text-muted wrap-anywhere">
              {done.length > 0 ? `Locked in: ${list(done)}. ` : !locked && "Lock in early for a speed bonus."}
              {locked && waiting.length > 0 && `Waiting for ${list(waiting)}.`}
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}

function Countdown({ endsAt, total }: { endsAt: number | null; total: number }) {
  const left = useTimeLeft(endsAt) ?? 0;
  const seconds = Math.ceil(left / 1000);
  return (
    <div role="timer" aria-label={`${seconds} seconds left`} className="flex items-center gap-3">
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-raised">
        <div className="h-full origin-left bg-text transition-transform duration-200 ease-linear" style={{ transform: `scaleX(${Math.min(1, left / total)})` }} />
      </div>
      <span className="w-8 text-right text-2xl leading-none font-bold tabular-nums">{seconds}</span>
    </div>
  );
}
