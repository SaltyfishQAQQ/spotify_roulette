import type { PlayerView } from "../../shared/types.ts";
import { backToLobby, leaveRoom } from "./game.ts";
import { list, namesOf, PlayerName, points } from "./round/parts.tsx";
import { Wheel } from "./Wheel.tsx";

export function Finished({ view }: { view: PlayerView }) {
  const { room, me } = view;
  const ranking = [...room.players].sort((a, b) => b.score - a.score);
  const best = ranking[0]?.score ?? 0;
  const winners = best > 0 ? ranking.filter((p) => p.score === best).map((p) => p.id) : [];
  const rankOf = (score: number) => 1 + room.players.filter((p) => p.score > score).length;
  const host = room.players.find((p) => p.id === room.hostId);

  const names = list(namesOf(winners, room.players, me.id));
  const title = winners.length === 0 ? "Nobody scored" : winners.length > 1 ? `It's a tie: ${names}` : winners[0] === me.id ? "You win" : `${names} wins`;
  const length = `${room.round} ${room.round === 1 ? "round" : "rounds"}`;
  const summary = room.round < 1 ? "The game ended before the first reveal." : winners.length ? `${points(best)} after ${length}` : `After ${length}`;

  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-6 px-5 pt-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-8 md:gap-10 md:pt-12">
      <header className="flex items-center gap-4 md:gap-10">
        <Wheel players={room.players} lit={winners} className="w-32 shrink-0 md:w-52" />
        <div className="min-w-0">
          <h1 className={`leading-tight font-bold wrap-anywhere ${winners.length > 2 ? "text-lg md:text-3xl" : "text-2xl md:text-5xl"}`}>{title}</h1>
          <p className="mt-1 text-muted md:text-xl">{summary}</p>
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-3">
        {host?.id === me.id ? (
          <button type="button" className="btn" onClick={backToLobby}>
            Play again
          </button>
        ) : (
          <p className="mr-2 text-lg wrap-anywhere">Waiting for {host?.name ?? "the host"} to start another game.</p>
        )}
        <button type="button" className="btn-quiet" onClick={leaveRoom}>
          Leave
        </button>
      </div>

      <div className="grid items-start gap-6 md:grid-cols-2 md:gap-10">
        <section className="panel min-w-0">
          <h2 className="text-xl font-bold">Final ranking</h2>
          <table className="mt-2 w-full">
            <thead className="sr-only">
              <tr>
                <th>Rank</th>
                <th>Player</th>
                <th>Points</th>
              </tr>
            </thead>
            <tbody>
              {ranking.map((p) => (
                <tr key={p.id}>
                  <td className="w-8 text-muted tabular-nums">{rankOf(p.score)}</td>
                  <td className="py-2">
                    <PlayerName player={p} me={me.id} dot />
                  </td>
                  <td className="pl-3 text-right text-lg font-bold tabular-nums">{p.score.toLocaleString("en")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        {room.awards.length > 0 && (
          <section className="min-w-0 md:pt-5">
            <h2 className="text-xl font-bold">Awards</h2>
            <dl className="mt-3 flex flex-col gap-4">
              {room.awards.map((a) => (
                <div key={a.title} className="leading-snug">
                  <dt className="text-muted">{a.title}</dt>
                  <dd className="text-lg leading-tight font-semibold wrap-anywhere">{capital(list(namesOf(a.players, room.players, me.id)))}</dd>
                  <dd className="text-muted">{a.detail}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}
      </div>
    </main>
  );
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
