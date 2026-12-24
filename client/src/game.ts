import { useEffect, useState } from "react";
import { io, type Socket } from "socket.io-client";
import type { ClientEvents, PlayerView, Reply, SeatReply, ServerEvents } from "../../shared/types.ts";

/** The one connection to the server. Components call the actions below and read `useGame()`. */
const socket: Socket<ServerEvents, ClientEvents> = io();

export interface Game {
  connected: boolean;
  /** Null when not in a room. */
  view: PlayerView | null;
  /** Date.now() at which the current phase ends, or null if untimed. */
  phaseEndsAt: number | null;
  /** Why the player was sent back to the home screen. */
  notice: string | null;
  /** Trying to get back into a room after a reload. */
  resuming: boolean;
}

// Kept per tab, so two tabs can be two players, and a reload keeps the seat.
const SEAT = "playlist-roulette-seat";
function savedSeat(): { code: string; token: string } | null {
  try {
    return JSON.parse(sessionStorage.getItem(SEAT) ?? "null");
  } catch {
    return null;
  }
}

let game: Game = { connected: false, view: null, phaseEndsAt: null, notice: null, resuming: savedSeat() !== null };
const listeners = new Set<(g: Game) => void>();
function set(next: Partial<Game>) {
  game = { ...game, ...next };
  for (const l of listeners) l(game);
}
function forgetSeat(notice: string | null) {
  sessionStorage.removeItem(SEAT);
  set({ view: null, phaseEndsAt: null, notice, resuming: false });
}

socket.on("connect", () => {
  set({ connected: true });
  const seat = savedSeat();
  if (seat) socket.emit("resume", seat.code, seat.token, (r) => (r.ok ? set({ resuming: false }) : forgetSeat(r.error)));
});
socket.on("disconnect", () => set({ connected: false }));
socket.on("closed", (reason) => forgetSeat(reason || null));
socket.on("view", (view) => {
  const left = view.room.remainingMs;
  set({ view, phaseEndsAt: left === null ? null : Date.now() + left, notice: null, resuming: false });
});

export function subscribe(listener: (g: Game) => void): () => void {
  listeners.add(listener);
  listener(game);
  return () => listeners.delete(listener);
}

export function useGame(): Game {
  const [state, setState] = useState(game);
  useEffect(() => subscribe(setState), []);
  return state;
}

const LOST: { ok: false; error: string } = { ok: false, error: "No connection to the game. Check your internet and try again." };
const ask = <T,>(send: (reply: (r: Reply<T>) => void) => void): Promise<Reply<T>> =>
  new Promise((resolve) => {
    if (!socket.connected) return resolve(LOST);
    const timer = setTimeout(() => resolve(LOST), 30_000);
    send((r) => {
      clearTimeout(timer);
      resolve(r);
    });
  });

async function takeSeat(send: (reply: (r: SeatReply) => void) => void): Promise<Reply> {
  const r = await ask(send);
  if (r.ok) sessionStorage.setItem(SEAT, JSON.stringify({ code: r.code, token: r.token }));
  return r;
}

export const createRoom = (name: string) => takeSeat((reply) => socket.emit("create", name, reply));
export const joinRoom = (code: string, name: string) => takeSeat((reply) => socket.emit("join", code, name, reply));
export const submitPlaylist = (link: string) => ask((reply) => socket.emit("playlist", link, reply));
export const startGame = () => ask((reply) => socket.emit("start", reply));
export const clipReady = (round: number) => void socket.emit("ready", round);
export const sendAnswer = (picks: string[], lock: boolean) => void socket.emit("answer", picks, lock);
export const updateSettings = (s: Parameters<ClientEvents["settings"]>[0]) => void socket.emit("settings", s);
export const removePlayer = (id: string) => void socket.emit("remove", id);
export const next = () => void (game.view && socket.emit("next", game.view.room.phase));
export const endGame = () => void socket.emit("end");
export const backToLobby = () => void socket.emit("lobby");
export function leaveRoom() {
  socket.emit("leave");
  forgetSeat(null);
}
