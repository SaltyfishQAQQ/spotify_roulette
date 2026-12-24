import { randomUUID } from "node:crypto";
import {
  type Award,
  type Clip,
  MAX_NAME,
  MAX_PLAYERS,
  MIN_PLAYERS,
  type Phase,
  type PlayerView,
  type RoomState,
  type RoundResult,
  type Settings,
  type SongInfo,
  SETTING_LIMITS,
} from "../shared/types.ts";
import { scoreAnswer } from "./scoring.ts";
import { drawSong, type Library, ownersOf, type Song, unify } from "./songs.ts";

/** How long everyone waits for the slowest connection before the clip starts. */
export const LOADING_TIMEOUT_MS = 6_000;
export const REVEAL_MS = 9_000;
/** Give up looking for a playable song after this many in a row have no clip. */
const MAX_SILENT_SONGS = 12;

/** An error whose message is meant for the person playing. */
export class GameError extends Error {}

interface Player {
  id: string;
  token: string;
  name: string;
  color: number;
  connected: boolean;
  playlist: { name: string; songs: Song[] } | null;
  score: number;
  /** Chose to leave, as opposed to losing the connection. */
  left: boolean;
  ready: boolean;
  picks: string[];
  lockedAt: number | null;
}

interface PastRound extends RoundResult {
  song: Song;
  /** Seconds each perfect, locked answer took. */
  perfectTimes: Record<string, number>;
}

/** A song with its clip, or why there is none. */
type Drawn = { song: Song; url: string; info?: SongInfo } | "no songs left" | "no clips";

export class Room {
  phase: Phase = "lobby";
  settings: Settings = { rounds: 15, clipSeconds: 20, showSong: true };
  readonly players = new Map<string, Player>();
  lastActive = Date.now();
  /** When someone last disconnected. */
  lastLeft = Date.now();

  private round = 0;
  private song: Song | null = null;
  private clipUrl: string | null = null;
  private upNext: Promise<Drawn> | null = null;
  private used = new Set<string>();
  private appearances = new Map<string, number>();
  private history: PastRound[] = [];
  /** Goes up whenever a game starts or ends, so late lookups can tell they are stale. */
  private game = 0;
  private problem: string | null = null;
  private timer: NodeJS.Timeout | null = null;
  private phaseStarted = 0;
  private phaseEnds: number | null = null;

  constructor(
    readonly code: string,
    private readonly findClip: (song: Song) => Promise<{ url: string; info?: SongInfo } | null>,
    private readonly onChange: () => void,
    private readonly rng: () => number = Math.random,
  ) {}

  // Lobby

  join(rawName: string): Player {
    if (this.phase !== "lobby") throw new GameError("That game has already started. Join when it's back in the lobby.");
    if (this.players.size >= MAX_PLAYERS) throw new GameError(`That room is full (${MAX_PLAYERS} players).`);
    const name = rawName.replace(/\s+/g, " ").trim().slice(0, MAX_NAME).replace(/[\uD800-\uDBFF]$/, "").trim(); // Don't cut an emoji in half.
    if (!/[^\p{C}\p{Z}]/u.test(name)) throw new GameError("Enter a name first.");
    const all = [...this.players.values()];
    if (all.some((p) => p.name.toLowerCase() === name.toLowerCase())) throw new GameError("Someone already has that name.");
    const taken = new Set(all.map((p) => p.color));
    let color = 0;
    while (taken.has(color)) color++;
    const player: Player = {
      id: randomUUID().slice(0, 8),
      token: randomUUID(),
      name,
      color,
      connected: true,
      playlist: null,
      score: 0,
      left: false,
      ready: false,
      picks: [],
      lockedAt: null,
    };
    this.players.set(player.id, player);
    this.changed();
    return player;
  }

  byToken(token: string): Player | undefined {
    return [...this.players.values()].find((p) => p.token === token);
  }

  setConnected(id: string, connected: boolean) {
    const p = this.players.get(id);
    if (!p || p.connected === connected) return;
    p.connected = connected;
    if (connected) p.left = false;
    if (!connected) {
      p.ready = false; // A reloaded page has to load the clip again.
      this.lastLeft = Date.now();
    }
    this.changed();
    this.guessIfEveryoneReady();
    this.revealIfEveryoneLocked();
  }

  hostId(): string | null {
    return [...this.players.values()].find((p) => p.connected)?.id ?? null;
  }

  /** During a game the seat stays, so past rounds keep their names. It is cleared on the way back to the lobby. */
  remove(id: string) {
    const p = this.players.get(id);
    if (!p) return;
    if (this.phase !== "lobby") {
      p.left = true;
      return;
    }
    this.players.delete(id);
    this.changed();
  }

  setPlaylist(id: string, name: string, songs: Song[]) {
    if (this.phase !== "lobby") throw new GameError("The game has already started.");
    const p = this.players.get(id);
    if (!p) throw new GameError("You're no longer in this room.");
    if (songs.length === 0) throw new GameError("That playlist has no playable songs.");
    p.playlist = { name, songs };
    this.changed();
  }

  updateSettings(next: Partial<Settings>) {
    if (this.phase !== "lobby" || !next || typeof next !== "object") return;
    const { rounds, clipSeconds, showSong } = next;
    if ((SETTING_LIMITS.rounds as readonly unknown[]).includes(rounds)) this.settings.rounds = rounds!;
    if ((SETTING_LIMITS.clipSeconds as readonly unknown[]).includes(clipSeconds)) this.settings.clipSeconds = clipSeconds!;
    if (typeof showSong === "boolean") this.settings.showSong = showSong;
    this.changed();
  }

  start() {
    if (this.phase !== "lobby") throw new GameError("The game has already started.");
    if (this.players.size < MIN_PLAYERS) throw new GameError(`You need at least ${MIN_PLAYERS} players.`);
    const waiting = [...this.players.values()].filter((p) => !p.playlist);
    if (waiting.length) throw new GameError(`Still waiting for a playlist from ${waiting.map((p) => p.name).join(", ")}.`);
    this.reset();
    this.library = unify(new Map([...this.players.values()].map((p) => [p.id, p.playlist?.songs ?? []])));
    this.nextRound();
  }

  // Rounds

  /** A player's browser has the clip. The round starts once everyone's has. */
  ready(id: string, round: number) {
    const p = this.players.get(id);
    if (!p || this.phase !== "loading" || !this.clipUrl || round !== this.round) return;
    p.ready = true;
    this.guessIfEveryoneReady();
  }

  answer(id: string, picks: unknown, lock: boolean) {
    const p = this.players.get(id);
    if (!p || this.phase !== "guessing" || p.lockedAt !== null || !Array.isArray(picks)) return;
    p.picks = [...new Set(picks)].filter((x): x is string => typeof x === "string" && this.players.has(x));
    if (lock && p.picks.length > 0) {
      p.lockedAt = Date.now();
      this.changed();
      this.revealIfEveryoneLocked();
    }
  }

  /** The host's Next button: cut the clip short, move on, or retry. */
  next() {
    if (this.phase === "guessing") this.reveal();
    else if (this.phase === "reveal") this.nextRound();
    else if (this.phase === "stalled") {
      this.problem = null;
      void this.load();
    }
  }

  end() {
    if (this.phase === "lobby" || this.phase === "finished") return;
    // A round that was cut off before its reveal doesn't count.
    if (this.phase !== "reveal") this.round--;
    this.game++;
    this.problem = null;
    this.enter("finished", null);
  }

  backToLobby() {
    if (this.phase !== "finished") return;
    for (const p of this.players.values()) if (p.left && !p.connected) this.players.delete(p.id);
    this.reset();
    this.enter("lobby", null);
  }

  dispose() {
    this.game++;
    if (this.timer) clearTimeout(this.timer);
  }

  // Views

  state(): RoomState {
    const revealed = this.phase === "reveal";
    const inRound = this.phase === "guessing" || revealed;
    const last = this.history.at(-1);
    return {
      code: this.code,
      hostId: this.hostId(),
      phase: this.phase,
      settings: this.settings,
      players: [...this.players.values()].map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        connected: p.connected,
        playlist: p.playlist && { name: p.playlist.name, songs: p.playlist.songs.length },
        score: p.score,
        locked: p.lockedAt !== null,
      })),
      round: this.round,
      totalRounds: this.settings.rounds,
      remainingMs: this.phaseEnds === null ? null : Math.max(0, this.phaseEnds - Date.now()),
      song:
        this.song && (revealed || (inRound && this.settings.showSong))
          ? { title: this.song.title, artists: this.song.artists, cover: this.song.cover, url: revealed ? this.song.url : null }
          : null,
      result: revealed && last ? { owners: last.owners, picks: last.picks, points: last.points } : null,
      problem: this.problem,
      awards: this.phase === "finished" ? this.awards() : [],
    };
  }

  playerView(id: string): PlayerView | null {
    const p = this.players.get(id);
    return p ? { room: this.state(), me: { id: p.id, picks: p.picks }, clip: this.clip() } : null;
  }

  private clip(): Clip | null {
    if (!this.clipUrl || !["loading", "guessing", "reveal"].includes(this.phase)) return null;
    return { round: this.round, url: this.clipUrl };
  }

  // Internals

  /** Everyone's songs, with songs that are the same on different services matched up. Set when a game starts. */
  private library: Library = new Map();

  private reset() {
    this.game++;
    this.round = 0;
    this.song = null;
    this.clipUrl = null;
    this.upNext = null;
    this.used.clear();
    this.appearances.clear();
    this.history = [];
    this.problem = null;
    for (const p of this.players.values()) {
      p.score = 0;
      p.picks = [];
      p.lockedAt = null;
    }
  }

  private nextRound() {
    if (this.round >= this.settings.rounds) {
      this.enter("finished", null);
      return;
    }
    this.round++;
    for (const p of this.players.values()) {
      p.picks = [];
      p.lockedAt = null;
    }
    void this.load();
  }

  private async load() {
    this.song = null;
    this.clipUrl = null;
    for (const p of this.players.values()) p.ready = false;
    this.enter("loading", null);
    const { game } = this;
    const next = this.upNext ?? this.draw();
    this.upNext = null;
    const drawn = await next;
    if (game !== this.game || this.phase !== "loading") return;
    if (drawn === "no songs left") {
      // Every song has been played: finish early instead of repeating.
      this.round--;
      this.enter("finished", null);
    } else if (drawn === "no clips") {
      this.problem = "Couldn't find a clip for the last few songs. Try again, or end the game here.";
      this.enter("stalled", null);
    } else {
      this.song = { ...drawn.song, ...drawn.info };
      this.clipUrl = drawn.url;
      this.enter("loading", LOADING_TIMEOUT_MS, () => this.guess());
      this.guessIfEveryoneReady();
    }
  }

  private async draw(): Promise<Drawn> {
    const { game } = this;
    const silent: Song[] = [];
    for (let i = 0; i < MAX_SILENT_SONGS; i++) {
      const song = drawSong(this.library, this.used, this.appearances, this.rng);
      if (!song) {
        if (silent.length === 0) return "no songs left";
        break;
      }
      this.used.add(song.key);
      const found = await this.findClip(song).catch(() => null);
      if (game !== this.game) return "no songs left"; // Nobody is waiting for this any more.
      if (found) return { song, ...found };
      silent.push(song);
    }
    // The clip source may just be down, so a retry gets another go at these.
    for (const s of silent) this.used.delete(s.key);
    return "no clips";
  }

  private guessIfEveryoneReady() {
    if (this.phase !== "loading" || !this.clipUrl) return;
    const here = [...this.players.values()].filter((p) => p.connected);
    if (here.length > 0 && here.every((p) => p.ready)) this.guess();
  }

  private guess() {
    this.enter("guessing", this.settings.clipSeconds * 1000, () => this.reveal());
  }

  private revealIfEveryoneLocked() {
    if (this.phase !== "guessing") return;
    const here = [...this.players.values()].filter((p) => p.connected);
    if (here.length > 0 && here.every((p) => p.lockedAt !== null)) this.reveal();
  }

  private reveal() {
    if (this.phase !== "guessing" || !this.song) return;
    const owners = ownersOf(this.library, this.song.key);
    for (const o of owners) this.appearances.set(o, (this.appearances.get(o) ?? 0) + 1);
    const past: PastRound = { song: this.song, owners, picks: {}, points: {}, perfectTimes: {} };
    const length = this.settings.clipSeconds * 1000;
    for (const p of this.players.values()) {
      const took = p.lockedAt === null ? null : p.lockedAt - this.phaseStarted;
      const points = scoreAnswer(owners, p.picks, took === null ? null : took / length);
      p.score += points;
      past.picks[p.id] = p.picks;
      past.points[p.id] = points;
      if (took !== null && p.picks.length === owners.length && owners.every((o) => p.picks.includes(o))) {
        past.perfectTimes[p.id] = took / 1000;
      }
    }
    this.history.push(past);
    // Look up the next clip now, so the next round starts without a wait.
    if (this.round < this.settings.rounds) this.upNext = this.draw();
    this.enter("reveal", REVEAL_MS, () => this.nextRound());
  }

  private enter(phase: Phase, ms: number | null, then?: () => void) {
    if (this.timer) clearTimeout(this.timer);
    this.timer = ms !== null && then ? setTimeout(then, ms) : null;
    this.phase = phase;
    this.phaseStarted = Date.now();
    this.phaseEnds = ms === null ? null : this.phaseStarted + ms;
    this.changed();
  }

  private changed() {
    this.lastActive = Date.now();
    this.onChange();
  }

  private awards(): Award[] {
    if (this.history.length === 0) return [];
    const ids = [...this.players.keys()];
    const out: Award[] = [];
    const best = (score: (id: string) => number | null, lowest = false) => {
      const scored = ids.map((id) => [id, score(id)] as const).filter((x): x is readonly [string, number] => x[1] !== null);
      if (scored.length === 0) return null;
      const values = scored.map(([, v]) => v);
      const value = lowest ? Math.min(...values) : Math.max(...values);
      return { value, players: scored.filter(([, v]) => v === value).map(([id]) => id) };
    };

    const perfect = best((id) => this.history.filter((r) => r.owners.length === (r.picks[id]?.length ?? 0) && r.owners.every((o) => r.picks[id]?.includes(o))).length);
    if (perfect && perfect.value > 0) {
      out.push({ title: "Best ear", players: perfect.players, detail: `${perfect.value} perfect ${perfect.value === 1 ? "answer" : "answers"}` });
    }

    const quickest = best((id) => {
      const times = this.history.map((r) => r.perfectTimes[id]).filter((t) => t !== undefined);
      return times.length ? Math.min(...times) : null;
    }, true);
    if (quickest) out.push({ title: "Fastest finger", players: quickest.players, detail: `Right in ${quickest.value.toFixed(1)} seconds` });

    // How often the other players spotted that a song was yours.
    const spotted = (id: string) => {
      const mine = this.history.filter((r) => r.owners.includes(id));
      const chances = mine.length * (ids.length - 1);
      if (chances === 0) return null;
      const hits = mine.reduce((n, r) => n + ids.filter((o) => o !== id && r.picks[o]?.includes(id)).length, 0);
      return Math.round((100 * hits) / chances);
    };
    const open = best(spotted);
    const hidden = best(spotted, true);
    if (open && hidden && open.value !== hidden.value) {
      out.push({ title: "Most predictable taste", players: open.players, detail: `Spotted ${open.value}% of the time` });
      out.push({ title: "Biggest mystery", players: hidden.players, detail: `Spotted ${hidden.value}% of the time` });
    }

    let twins: { pair: string[]; shared: number } | null = null;
    const { library } = this;
    for (let i = 0; i < ids.length; i++) {
      const keys = new Set(library.get(ids[i]!)!.map((s) => s.key));
      for (let j = i + 1; j < ids.length; j++) {
        const shared = library.get(ids[j]!)!.filter((s) => keys.has(s.key)).length;
        if (shared > (twins?.shared ?? 0)) twins = { pair: [ids[i]!, ids[j]!], shared };
      }
    }
    if (twins) out.push({ title: "Music twins", players: twins.pair, detail: `${twins.shared} ${twins.shared === 1 ? "song" : "songs"} in common` });
    return out;
  }
}
