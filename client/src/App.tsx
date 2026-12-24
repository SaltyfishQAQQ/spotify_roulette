import { useGame } from "./game.ts";
import { Finished } from "./Finished.tsx";
import { Home } from "./Home.tsx";
import { Lobby } from "./Lobby.tsx";
import { Round } from "./Round.tsx";

export function App() {
  const game = useGame();
  if (game.resuming) return <main className="grid min-h-dvh place-items-center p-6 text-lg font-semibold">Getting you back in…</main>;
  if (!game.view) return <Home notice={game.notice} />;
  const { view, phaseEndsAt } = game;
  return (
    <>
      {!game.connected && (
        <p role="status" className="bg-raised px-4 py-2 text-center font-semibold text-text">
          Connection lost. Reconnecting…
        </p>
      )}
      {view.room.phase === "lobby" ? (
        <Lobby view={view} />
      ) : view.room.phase === "finished" ? (
        <Finished view={view} />
      ) : (
        <Round view={view} phaseEndsAt={phaseEndsAt} />
      )}
    </>
  );
}
