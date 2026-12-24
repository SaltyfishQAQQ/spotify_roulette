import { useState } from "react";
import { MIN_PLAYERS, type PlayerView } from "../../shared/types.ts";
import { leaveRoom, startGame } from "./game.ts";
import { GameSettings } from "./lobby/GameSettings.tsx";
import { Invite } from "./lobby/Invite.tsx";
import { PlayerList } from "./lobby/PlayerList.tsx";
import { PlaylistForm } from "./lobby/PlaylistForm.tsx";
import { listOf } from "./lobby/text.ts";
import { unlockSound } from "./sound.ts";

export function Lobby({ view }: { view: PlayerView }) {
  const { room, me } = view;
  const isHost = room.hostId === me.id;
  const mine = room.players.find((p) => p.id === me.id);

  return (
    // The scroll margins keep a focused control clear of the bar at the bottom on phones.
    <main className="max-lg:[&_button]:scroll-mb-32 max-lg:[&_input]:scroll-mb-32 mx-auto max-w-5xl px-5 pt-5 sm:px-8 lg:pb-12 lg:pt-5">
      <div className="mb-8 flex items-center lg:mb-5 justify-between gap-4">
        <p className="font-semibold">Playlist Roulette</p>
        <button type="button" className="btn-quiet" onClick={leaveRoom}>
          Leave
        </button>
      </div>
      {/* One column on phones, in the order people need things. Two on laptops. */}
      <div className="grid items-start gap-4 lg:grid-cols-2 lg:gap-12">
        <div className="contents lg:grid lg:gap-8">
          <div className="mb-4 min-w-0 lg:mb-0">
            <Invite code={room.code} alone={room.players.length < MIN_PLAYERS} />
          </div>
          <div className="order-2 min-w-0">
            <PlayerList players={room.players} hostId={room.hostId} meId={me.id} />
          </div>
        </div>
        <div className="contents lg:grid lg:gap-4">
          <div className="order-1 min-w-0 lg:order-none">
            <PlaylistForm playlist={mine?.playlist ?? null} alone={room.players.length < MIN_PLAYERS} />
          </div>
          <div className="order-3 min-w-0 lg:order-none">
            <GameSettings settings={room.settings} canEdit={isHost} />
          </div>
          <div className="sticky bottom-0 order-4 -mx-5 min-w-0 bg-base px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 sm:-mx-8 sm:px-8 lg:static lg:order-none lg:mx-0 lg:p-0 lg:pt-2">
            {isHost ? <Start view={view} /> : <Waiting view={view} />}
          </div>
        </div>
      </div>
    </main>
  );
}

/** Everyone still without a playlist, "you" first, or null when nobody is. */
function withoutPlaylist({ room, me }: PlayerView): string | null {
  const names = room.players.filter((p) => !p.playlist && p.id !== me.id).map((p) => p.name);
  if (room.players.some((p) => !p.playlist && p.id === me.id)) names.unshift("you");
  return names.length ? listOf(names) : null;
}

function Start({ view }: { view: PlayerView }) {
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const missing = withoutPlaylist(view);
  const reason =
    view.room.players.length < MIN_PLAYERS
      ? `You need at least ${MIN_PLAYERS} players. Send a friend the link.`
      : missing && `Waiting for a playlist from ${missing}.`;

  async function start() {
    unlockSound();
    setError(null);
    setStarting(true);
    const reply = await startGame();
    setStarting(false);
    if (!reply.ok) setError(reply.error);
  }

  return (
    <>
      {reason ? (
        <p id="start-reason" className="mb-3 break-words leading-snug text-muted">
          {reason}
        </p>
      ) : (
        error && (
          <p role="alert" className="mb-3 font-semibold text-wrong">
            {error}
          </p>
        )
      )}
      <button
        type="button"
        className="btn w-full"
        disabled={reason !== null || starting}
        aria-describedby={reason ? "start-reason" : undefined}
        onClick={() => void start()}
      >
        {starting ? "Starting…" : "Start the game"}
      </button>
    </>
  );
}

function Waiting({ view }: { view: PlayerView }) {
  const { room } = view;
  const missing = withoutPlaylist(view);
  const host = room.players.find((p) => p.id === room.hostId);
  return (
    <p role="status" className="break-words leading-snug">
      Waiting for {host?.name ?? "the host"} to start the game.
      {missing && <span className="block text-muted">Still needs a playlist from {missing}.</span>}
    </p>
  );
}
