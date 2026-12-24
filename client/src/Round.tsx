import { useEffect, useState } from "react";
import type { PlayerView } from "../../shared/types.ts";
import { endGame, next } from "./game.ts";
import { Guessing } from "./round/Guessing.tsx";
import { EndGame, Header, points, SoundNotice } from "./round/parts.tsx";
import { ownersLine, resultLine, Reveal } from "./round/Reveal.tsx";
import { Wheel } from "./Wheel.tsx";

export function Round({ view, phaseEndsAt }: { view: PlayerView; phaseEndsAt: number | null }) {
  const { room, me } = view;
  const { phase, round, result } = room;
  const isHost = room.hostId === me.id;
  const hostName = room.players.find((p) => p.id === room.hostId)?.name ?? "the host";

  useEffect(() => {
    window.scrollTo(0, 0); // Returns a promise in new browsers, which must not become the cleanup.
  }, [phase, round]);

  // Read out by screen readers when the phase changes.
  const news =
    phase === "guessing"
      ? `Round ${round}. Whose playlist is it in?`
      : phase === "reveal" && result
        ? `${ownersLine(result.owners, room.players, me.id)}. ${resultLine(result, me.id)}. ${points(result.points[me.id] ?? 0)}.`
        : "";

  return (
    <main className="mx-auto flex min-h-dvh max-w-5xl flex-col gap-3 px-5 pt-2 pb-4 sm:px-8 md:gap-6 md:pt-6 md:pb-8">
      <p role="status" className="sr-only">
        {news}
      </p>
      <Header title={`Round ${round} of ${room.totalRounds}`} />
      {phase !== "stalled" && <SoundNotice />}

      {phase === "loading" && (
        <div className="flex flex-1 flex-col items-center justify-center gap-8 py-6">
          <Wheel players={room.players} spinning className="w-72 max-w-full md:w-96" />
          <p className="text-xl font-semibold">Picking a song…</p>
        </div>
      )}
      {phase === "guessing" && <Guessing key={round} view={view} phaseEndsAt={phaseEndsAt} />}
      {phase === "reveal" && <Reveal key={round} view={view} phaseEndsAt={phaseEndsAt} />}
      {phase === "stalled" && (
        <section className="my-auto w-full max-w-lg self-center">
          <h2 className="text-3xl font-bold">The game is paused</h2>
          <p className="mt-3 text-lg text-muted">{room.problem}</p>
          {isHost ? (
            <button type="button" className="btn mt-6" onClick={next}>
              Try again
            </button>
          ) : (
            <p className="mt-3 text-lg wrap-anywhere">Waiting for {hostName} to decide.</p>
          )}
        </section>
      )}

      {isHost && (
        <footer className={`mt-auto flex flex-wrap items-center gap-3 ${phase === "reveal" ? "sticky bottom-0 bg-base pt-3 pb-[env(safe-area-inset-bottom)]" : "pt-4"}`}>
          {phase === "guessing" && (
            <button type="button" className="btn-quiet" onClick={next}>
              Reveal now
            </button>
          )}
          {phase === "reveal" && <NextRound key={round} label={round >= room.totalRounds ? "See final results" : "Next round"} />}
          <EndGame onConfirm={endGame} />
        </footer>
      )}
    </main>
  );
}

/** Takes a moment to wake up, so a second tap on "Reveal now" doesn't skip the reveal. */
function NextRound({ label }: { label: string }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), 1000);
    return () => clearTimeout(timer);
  }, []);
  return (
    <button type="button" className="btn" disabled={!ready} onClick={next}>
      {label}
    </button>
  );
}
