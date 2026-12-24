/** Everything that crosses the wire between the server and the browsers. */

export type Phase = "lobby" | "loading" | "guessing" | "reveal" | "stalled" | "finished";

export interface Settings {
  rounds: number;
  clipSeconds: number;
  /** Show the title and cover while people guess, or keep them secret until the reveal. */
  showSong: boolean;
}

export const SETTING_LIMITS = {
  rounds: [5, 10, 15, 20],
  clipSeconds: [10, 15, 20, 25],
} as const;

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 12;
export const MAX_NAME = 16;

export interface SongInfo {
  title: string;
  artists: string;
  cover: string | null;
  url: string | null;
}

export interface PlayerInfo {
  id: string;
  name: string;
  color: number;
  connected: boolean;
  playlist: { name: string; songs: number } | null;
  score: number;
  /** Locked in an answer this round. */
  locked: boolean;
}

export interface RoundResult {
  owners: string[];
  /** Player id to the ids they picked. */
  picks: Record<string, string[]>;
  points: Record<string, number>;
}

export interface Award {
  title: string;
  players: string[];
  detail: string;
}

export interface RoomState {
  code: string;
  /** Whoever joined first and is still connected runs the game. */
  hostId: string | null;
  phase: Phase;
  settings: Settings;
  players: PlayerInfo[];
  round: number;
  totalRounds: number;
  /** Milliseconds left in this phase when the message was sent, or null if untimed. */
  remainingMs: number | null;
  /** Null while the song is still a secret. */
  song: SongInfo | null;
  /** Present from the reveal onwards. */
  result: RoundResult | null;
  /** Why the game is stalled. */
  problem: string | null;
  awards: Award[];
}

/** A 30-second preview that every player's own browser plays. */
export interface Clip {
  round: number;
  url: string;
}

/** Everything one player's screen needs. */
export interface PlayerView {
  room: RoomState;
  me: { id: string; picks: string[] };
  clip: Clip | null;
}

export type Reply<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export type SeatReply = Reply<{ code: string; token: string }>;

export interface ClientEvents {
  create: (name: string, reply: (r: SeatReply) => void) => void;
  join: (code: string, name: string, reply: (r: SeatReply) => void) => void;
  /** Take the same seat again after a reload or a dropped connection. */
  resume: (code: string, token: string, reply: (r: Reply) => void) => void;
  leave: () => void;
  playlist: (link: string, reply: (r: Reply) => void) => void;
  /** This browser has the round's clip loaded, or gave up on it. */
  ready: (round: number) => void;
  /** Replaces the current picks. Once locked, they can't change. */
  answer: (picks: string[], lock: boolean) => void;

  // Only the host's are listened to.
  settings: (settings: Partial<Settings>) => void;
  remove: (playerId: string) => void;
  start: (reply: (r: Reply) => void) => void;
  /** Cut the clip short, skip the rest of the reveal, or retry after a stall.
   * Says which phase the host was looking at, so a tap that arrives just after a change does nothing. */
  next: (phase: Phase) => void;
  end: () => void;
  lobby: () => void;
}

export interface ServerEvents {
  view: (view: PlayerView) => void;
  /** The room is gone or this player was removed. */
  closed: (reason: string) => void;
}
