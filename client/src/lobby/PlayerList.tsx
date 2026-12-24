import { MAX_PLAYERS, type PlayerInfo } from "../../../shared/types.ts";
import { colorOf } from "../colors.ts";
import { removePlayer } from "../game.ts";
import { countOf } from "./text.ts";

export function PlayerList({ players, hostId, meId }: { players: PlayerInfo[]; hostId: string | null; meId: string }) {
  return (
    <section className="panel" aria-labelledby="players-title">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="players-title" className="text-xl font-semibold">
          Players
        </h2>
        <p className="text-muted">
          {players.length} of {MAX_PLAYERS}
        </p>
      </div>
      <ul className="mt-4 grid gap-4">
        {players.map((p) => {
          const tag = [p.id === meId && "you", p.id === hostId && "host"].filter(Boolean).join(", ");
          return (
            <li key={p.id} className="flex min-h-11 min-w-0 items-center gap-3">
              <span
                aria-hidden="true"
                className={`grid size-10 shrink-0 place-items-center rounded-full text-lg font-semibold text-on-color ${p.connected ? "" : "opacity-40"}`}
                style={{ background: colorOf(p.color) }}
              >
                {[...p.name][0]?.toUpperCase()}
              </span>
              <div className="min-w-0 grow leading-snug">
                <p className="flex gap-1.5">
                  <span className="truncate font-semibold">{p.name}</span>
                  {tag && <span className="shrink-0 text-muted">({tag})</span>}
                </p>
                <p className="flex text-muted">
                  {!p.connected ? (
                    "Disconnected"
                  ) : p.playlist ? (
                    <span className="truncate">
                      {countOf(p.playlist.songs, "song")} in {p.playlist.name}
                    </span>
                  ) : (
                    "Choosing a playlist"
                  )}
                </p>
              </div>
              {hostId === meId && p.id !== meId && (
                <button
                  type="button"
                  className="-mr-3 grid size-11 shrink-0 place-items-center text-muted hover:text-text"
                  title="Remove"
                  aria-label={`Remove ${p.name}`}
                  onClick={() => removePlayer(p.id)}
                >
                  <svg viewBox="0 0 16 16" className="size-4" aria-hidden="true">
                    <path d="M3 3l10 10M13 3L3 13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                  </svg>
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
