import type { PlayerInfo, PlayerView, RoundResult } from "../../../shared/types.ts";
import { Wheel } from "../Wheel.tsx";
import { Cover, Icon, list, namesOf, PlayerName, points, useTimeLeft } from "./parts.tsx";

const SERVICES: Record<string, string> = {
  "music.apple.com": "Apple Music",
  "music.youtube.com": "YouTube Music",
  "music.163.com": "NetEase",
  "y.qq.com": "QQ Music",
};
const serviceOf = (url: string) => SERVICES[new URL(url).hostname] ?? "Spotify";

export function ownersLine(owners: string[], players: PlayerInfo[], me: string): string {
  if (players.length > 2 && owners.length === players.length) return "In everyone's playlist";
  const names = namesOf(owners, players, me, "").map((n) => (n ? `${n}'s` : "your"));
  return `In ${list(names)} ${owners.length === 1 ? "playlist" : "playlists"}`;
}

export function resultLine(result: RoundResult, me: string): string {
  const picks = result.picks[me] ?? [];
  const right = picks.filter((p) => result.owners.includes(p)).length;
  if (picks.length === 0) return "You didn't pick anyone";
  if (right === 0) return "Wrong this time";
  return right === picks.length && right === result.owners.length ? "You got it right" : "Partly right";
}

export function Reveal({ view, phaseEndsAt }: { view: PlayerView; phaseEndsAt: number | null }) {
  const { room, me } = view;
  const { song, result } = room;
  if (!result) return null;

  const picks = result.picks[me.id] ?? [];
  const names = (ids: string[]) => list(namesOf(ids, room.players, me.id, "yourself"));
  const right = picks.filter((p) => result.owners.includes(p));
  const wrong = picks.filter((p) => !result.owners.includes(p));
  const missed = result.owners.filter((o) => !picks.includes(o));
  const perfect = wrong.length === 0 && missed.length === 0;
  const lockedIn = room.players.some((p) => p.id === me.id && p.locked);
  const earned = result.points[me.id] ?? 0;
  const ranking = [...room.players].sort((a, b) => b.score - a.score);

  return (
    <div className="grid items-start gap-6 md:grid-cols-2 md:gap-12">
      <div className="flex min-w-0 flex-col gap-6 md:gap-8">
        <div className="flex items-center gap-4 md:gap-6">
          <Wheel players={room.players} lit={result.owners} className="w-32 shrink-0 md:w-48" />
          <h2 className={`min-w-0 leading-tight font-bold wrap-anywhere ${result.owners.length > 2 ? "text-xl md:text-2xl" : "text-2xl md:text-3xl"}`}>{ownersLine(result.owners, room.players, me.id)}</h2>
        </div>

        {song && (
          <section aria-label="The song" className="flex items-center gap-4">
            <Cover song={song} className="size-20 md:size-28" />
            <div className="min-w-0">
              <p className="line-clamp-2 text-lg leading-tight font-bold wrap-anywhere">{song.title}</p>
              <p className="line-clamp-2 leading-snug text-muted wrap-anywhere">{song.artists}</p>
              {song.url && (
                <a href={song.url} target="_blank" rel="noreferrer" className="inline-block py-1.5 font-semibold underline decoration-muted underline-offset-4">
                  Open in {serviceOf(song.url)}
                </a>
              )}
            </div>
          </section>
        )}

        <section aria-label="Your answer">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 text-xl font-bold">
            <p>{resultLine(result, me.id)}</p>
            <p className="tabular-nums">{earned > 0 ? `+${points(earned)}` : "No points"}</p>
          </div>
          {picks.length > 0 && (
            <ul className="mt-1.5 flex flex-col gap-0.5 leading-snug wrap-anywhere">
              {right.length > 0 && (
                <li className="flex gap-2">
                  <Icon name="check" className="size-5 text-green" />
                  <span className="min-w-0">Right: {names(right)}</span>
                </li>
              )}
              {wrong.length > 0 && (
                <li className="flex gap-2">
                  <Icon name="cross" className="size-5 text-wrong" />
                  <span className="min-w-0">Wrong: {names(wrong)}</span>
                </li>
              )}
              {missed.length > 0 && <li className="pl-7 text-muted">Missed: {names(missed)}</li>}
              {perfect && !lockedIn && <li className="pl-7 text-muted">No speed bonus, because you didn't lock in.</li>}
            </ul>
          )}
        </section>
      </div>

      <section className="panel min-w-0">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <h2 className="text-xl font-bold">Scores</h2>
          <NextIn endsAt={phaseEndsAt} last={room.round >= room.totalRounds} />
        </div>
        <table className="mt-2 w-full">
          <thead className="sr-only">
            <tr>
              <th>Player</th>
              <th>This round</th>
              <th>Total</th>
            </tr>
          </thead>
          <tbody>
            {ranking.map((p) => (
              <tr key={p.id}>
                <td className="py-1.5">
                  <PlayerName player={p} me={me.id} dot />
                </td>
                <td className="px-3 text-right text-muted tabular-nums">{(result.points[p.id] ?? 0) > 0 && `+${result.points[p.id]}`}</td>
                <td className="w-14 text-right text-lg font-bold tabular-nums">{p.score.toLocaleString("en")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

function NextIn({ endsAt, last }: { endsAt: number | null; last: boolean }) {
  const left = useTimeLeft(endsAt);
  if (left === null) return null;
  return (
    <p className="text-muted tabular-nums">
      {last ? "Final results" : "Next round"} in {Math.ceil(left / 1000)}
    </p>
  );
}
