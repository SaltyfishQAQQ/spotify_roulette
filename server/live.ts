import { randomInt } from "node:crypto";
import type { Server as HttpServer } from "node:http";
import { Server, type Socket } from "socket.io";
import type { ClientEvents, Reply, ServerEvents } from "../shared/types.ts";
import { findClip } from "./clips.ts";
import { clientIp } from "./config.ts";
import { Limiter } from "./limits.ts";
import { loadPlaylist } from "./platforms/index.ts";
import { findPlaylist, type PlaylistRef } from "./platforms/links.ts";
import { GameError, Room } from "./room.ts";

const MAX_ROOMS = 100;
const MINUTE = 60_000;
const IDLE_MS = 60 * MINUTE;
/** Rooms that everyone has left don't wait that long. */
const EMPTY_MS = 10 * MINUTE;
const MAX_SOCKETS_PER_IP = 40;
const PLAYLIST_CACHE_MS = 5 * MINUTE;
const MAX_CACHED_PLAYLISTS = 50;
/** No vowels or lookalikes, so codes are easy to read out and never spell anything. */
const LETTERS = "BCDFGHJKLMNPQRSTVWXZ";

interface Seat {
  code?: string;
  playerId?: string;
  loadingPlaylist?: boolean;
}

export function attachLive(http: HttpServer, clipFinder = findClip, playlistLoader = loadPlaylist) {
  const io = new Server<ClientEvents, ServerEvents, object, Seat>(http, {
    serveClient: false, // Vite bundles it.
    destroyUpgrade: false, // Vite's dev reload uses the same port.
    maxHttpBufferSize: 20_000,
    // Other websites must not be able to play through a visitor's browser.
    allowRequest: (req, done) => {
      const { origin, host } = req.headers;
      done(null, !origin || (URL.canParse(origin) && new URL(origin).host === host));
    },
  });
  const rooms = new Map<string, Room>();
  const channel = (playerId: string) => `player:${playerId}`;

  function broadcast(room: Room) {
    for (const id of room.players.keys()) {
      const view = room.playerView(id);
      if (view) io.to(channel(id)).emit("view", view);
    }
  }

  function close(room: Room, reason: string) {
    room.dispose();
    rooms.delete(room.code);
    for (const id of room.players.keys()) io.to(channel(id)).emit("closed", reason);
  }

  // Friends in one house share an address, so the limits per address are generous.
  const creates = new Limiter(10, 10 * MINUTE);
  const wrongCodes = new Limiter(20, 10 * MINUTE);
  const playlists = new Limiter(40, 10 * MINUTE);
  const allPlaylists = new Limiter(150, 10 * MINUTE);
  const floods = new Limiter(100, 10_000);
  const socketsPerIp = new Map<string, number>();
  const slowDown = () => new GameError("Too many tries. Wait a few minutes and try again.");

  const loaded = new Map<string, { at: number; list: ReturnType<typeof playlistLoader> }>();
  /** Loads a playlist, or reuses one that was loaded or asked for moments ago. */
  function load(ref: PlaylistRef, ip: string) {
    const id = `${ref.platform}:${ref.country ?? ""}:${ref.id}`;
    const known = loaded.get(id);
    if (known && Date.now() - known.at < PLAYLIST_CACHE_MS) return known.list;
    if (playlists.full(ip) || allPlaylists.full("all")) throw slowDown();
    playlists.take(ip);
    allPlaylists.take("all");
    const entry = { at: Date.now(), list: playlistLoader(ref) };
    loaded.delete(id);
    loaded.set(id, entry);
    if (loaded.size > MAX_CACHED_PLAYLISTS) loaded.delete(loaded.keys().next().value!);
    entry.list.catch(() => {
      if (loaded.get(id) === entry) loaded.delete(id);
    });
    return entry.list;
  }

  const sweep = setInterval(() => {
    const now = Date.now();
    for (const room of rooms.values()) {
      const empty = room.hostId() === null && now - room.lastLeft > EMPTY_MS;
      if (empty || now - room.lastActive > IDLE_MS) close(room, "This room was closed after a long break.");
    }
    for (const limiter of [creates, wrongCodes, playlists, allPlaylists, floods]) limiter.sweep();
    for (const [id, { at }] of loaded) if (now - at > PLAYLIST_CACHE_MS) loaded.delete(id);
  }, MINUTE);
  sweep.unref();
  http.once("close", () => {
    clearInterval(sweep);
    for (const room of rooms.values()) room.dispose();
  });

  function newCode(): string {
    for (;;) {
      const code = Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join("");
      if (!rooms.has(code)) return code;
    }
  }

  /** Runs a handler and turns errors into a reply the person can read. */
  async function answer<T extends object>(reply: unknown, work: () => T | Promise<T>) {
    const send = typeof reply === "function" ? (reply as (r: Reply<T>) => void) : () => {};
    try {
      send({ ok: true, ...(await work()) });
    } catch (e) {
      if (!(e instanceof GameError)) console.error(e);
      send({ ok: false, error: e instanceof GameError ? e.message : "Something went wrong. Try again." });
    }
  }

  io.on("connection", (socket: Socket<ClientEvents, ServerEvents, object, Seat>) => {
    const ip = clientIp(socket.request);
    const open = socketsPerIp.get(ip) ?? 0;
    if (open >= MAX_SOCKETS_PER_IP) {
      socket.disconnect(true);
      return;
    }
    socketsPerIp.set(ip, open + 1);
    socket.once("disconnect", () => {
      const left = socketsPerIp.get(ip)! - 1;
      if (left > 0) socketsPerIp.set(ip, left);
      else socketsPerIp.delete(ip);
    });
    socket.use((_event, next) => {
      if (floods.take(socket.id)) next();
      else socket.disconnect(true);
    });

    const seated = () => {
      const { code, playerId } = socket.data;
      const room = code ? rooms.get(code) : undefined;
      return room && playerId && room.players.has(playerId) ? { room, id: playerId } : undefined;
    };
    const hosted = () => {
      const seat = seated();
      return seat && seat.room.hostId() === seat.id ? seat.room : undefined;
    };
    /** Marks the player as gone unless they have the game open in another tab. */
    const standUp = () => {
      const seat = seated();
      socket.data.playerId = undefined;
      if (!seat) return;
      void socket.leave(channel(seat.id));
      if (!io.sockets.adapter.rooms.get(channel(seat.id))?.size) seat.room.setConnected(seat.id, false);
    };
    const sit = (room: Room, id: string) => {
      if (socket.data.playerId !== id) standUp();
      socket.data.code = room.code;
      socket.data.playerId = id;
      void socket.join(channel(id));
      room.setConnected(id, true);
      broadcast(room);
    };

    socket.on("create", (name, reply) =>
      answer(reply, () => {
        if (rooms.size >= MAX_ROOMS) throw new GameError("Too many games are running. Try again later.");
        if (!creates.take(ip)) throw slowDown();
        const room: Room = new Room(newCode(), clipFinder, () => broadcast(room));
        const player = room.join(String(name)); // Throws on a bad name, before the room is kept.
        rooms.set(room.code, room);
        sit(room, player.id);
        return { code: room.code, token: player.token };
      }),
    );
    socket.on("join", (code, name, reply) =>
      answer(reply, () => {
        if (wrongCodes.full(ip)) throw slowDown();
        const room = rooms.get(String(code).trim().toUpperCase());
        if (!room) {
          wrongCodes.take(ip);
          throw new GameError("There's no room with that code.");
        }
        const player = room.join(String(name));
        sit(room, player.id);
        return { code: room.code, token: player.token };
      }),
    );
    socket.on("resume", (code, token, reply) =>
      answer(reply, () => {
        const room = rooms.get(String(code));
        const player = room?.byToken(String(token));
        if (!room || !player) throw new GameError("That game is over.");
        sit(room, player.id);
        return {};
      }),
    );
    socket.on("leave", () => {
      const seat = seated();
      standUp();
      if (!seat) return;
      seat.room.remove(seat.id);
      if (!seat.room.players.has(seat.id)) io.to(channel(seat.id)).emit("closed", ""); // Their other tabs.
      if (seat.room.players.size === 0) close(seat.room, "");
    });

    socket.on("playlist", (link, reply) =>
      answer(reply, async () => {
        const seat = seated();
        if (!seat) throw new GameError("You're no longer in this room.");
        if (socket.data.loadingPlaylist) throw new GameError("Still loading your last link.");
        socket.data.loadingPlaylist = true;
        try {
          const ref = await findPlaylist(String(link).slice(0, 2_000));
          if (!ref) throw new GameError("That isn't a playlist link. Open the playlist in your music app, tap Share, then copy the link.");
          const { name, songs } = await load(ref, ip);
          seat.room.setPlaylist(seat.id, name, songs);
        } finally {
          socket.data.loadingPlaylist = false;
        }
        return {};
      }),
    );
    socket.on("ready", (round) => {
      const seat = seated();
      seat?.room.ready(seat.id, round);
    });
    socket.on("answer", (picks, lock) => {
      const seat = seated();
      seat?.room.answer(seat.id, picks, lock === true);
    });

    socket.on("settings", (settings) => hosted()?.updateSettings(settings));
    socket.on("remove", (id) => {
      const room = hosted();
      if (room?.phase !== "lobby" || id === socket.data.playerId || !room.players.has(id)) return;
      io.to(channel(id)).emit("closed", "The host removed you from the room.");
      room.remove(id);
    });
    socket.on("start", (reply) =>
      answer(reply, () => {
        const room = hosted();
        if (!room) throw new GameError("Only the host can start the game.");
        room.start();
        return {};
      }),
    );
    socket.on("next", (phase) => {
      const room = hosted();
      if (room?.phase === phase) room.next();
    });
    socket.on("end", () => hosted()?.end());
    socket.on("lobby", () => hosted()?.backToLobby());
    socket.on("disconnect", standUp);
  });

  return io;
}
