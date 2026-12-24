import assert from "node:assert/strict";
import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, test } from "node:test";
import { io as connect, type Socket } from "socket.io-client";
import { attachLive } from "../server/live.ts";
import { GameError } from "../server/room.ts";
import { type Song, songKey } from "../server/songs.ts";
import type { ClientEvents, PlayerView, ServerEvents } from "../shared/types.ts";

type Client = Socket<ServerEvents, ClientEvents> & { last?: PlayerView; closedFor?: string };
const LINK = "https://open.spotify.com/playlist/5abcdefghijABCDEFGHIJ9?si=1";
const BROKEN = `https://open.spotify.com/playlist/${"0".repeat(22)}`;

let http: HttpServer;
let server: ReturnType<typeof attachLive>;
let url = "";
let loads = 0;
let clients: Client[] = [];

async function start() {
  loads = 0;
  http = createServer();
  server = attachLive(
    http,
    async (s) => ({ url: `https://clips/${s.id}` }),
    async ({ id }) => {
      const n = loads++;
      if (id.startsWith("0")) throw new GameError("Can't open that.");
      const songs = Array.from({ length: 30 }, (_, i): Song => {
        const title = `L${n}S${i}`;
        return { id: title, title, artists: "A", cover: null, url: null, isrc: null, key: songKey(title, title, "A") };
      });
      return { name: `List ${n}`, songs };
    },
  );
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
}
async function stop() {
  for (const c of clients) c.disconnect();
  clients = [];
  await server.close();
}
// A fresh server each time, so the tests don't use up each other's limits.
beforeEach(start);
afterEach(stop);

function client(headers: Record<string, string> = {}): Client {
  const c: Client = connect(url, { transports: ["websocket"], forceNew: true, reconnection: false, extraHeaders: headers });
  clients.push(c);
  c.on("view", (v) => void (c.last = v));
  c.on("closed", (r) => void (c.closedFor = r));
  return c;
}
async function until(what: string, check: () => unknown) {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.fail(`timed out: ${what}`);
}
/** Sends anything, even what a real browser never would. */
const ask = (c: Client, event: string, ...args: unknown[]) => (c as unknown as Socket).timeout(2000).emitWithAck(event, ...args);
const send = (c: Client, event: string, ...args: unknown[]) => void (c as unknown as Socket).emit(event, ...args);
/** A request with an answer proves that everything sent before it was handled. */
const flush = (c: Client) => ask(c, "resume", "none", "none");

interface Seated {
  c: Client;
  token: string;
}
async function room(...names: string[]) {
  const seats: Seated[] = [];
  let code = "";
  for (const name of names) {
    const c = client();
    const r = code ? await ask(c, "join", code, name) : await ask(c, "create", name);
    assert.equal(r.ok, true, r.error);
    code = r.code;
    seats.push({ c, token: r.token });
  }
  await until("all seated", () => seats.every(({ c }) => c.last?.room.players.length === names.length));
  return { code, seats: seats as [Seated, Seated] };
}
async function game(...names: string[]) {
  const r = await room(...names);
  for (const { c } of r.seats) assert.deepEqual(await ask(c, "playlist", LINK), { ok: true });
  assert.deepEqual(await ask(r.seats[0].c, "start"), { ok: true });
  await until("clip", () => r.seats.every(({ c }) => c.last?.clip));
  return r;
}
const phase = (c: Client) => c.last?.room.phase;

test("create, join by sloppy code, and wrong codes", async () => {
  const { code, seats } = await room("Ann");
  assert.match(code, /^[B-Z]{4}$/);
  const bo = client();
  assert.equal((await ask(bo, "join", "????", "Bo")).ok, false);
  assert.equal((await ask(bo, "join", code, "ann")).error, "Someone already has that name.");
  assert.equal((await ask(bo, "join", ` ${code.toLowerCase()} `, "Bo")).ok, true);
  await until("both seen", () => seats[0].c.last?.room.players.length === 2 && bo.last);
  assert.notEqual(bo.last!.me.id, seats[0].c.last!.me.id);
  assert.doesNotMatch(JSON.stringify(bo.last), /token/);
});

test("a real game over the wire", async () => {
  const { seats } = await game("Ann", "Bo");
  const [a, b] = [seats[0].c, seats[1].c];
  send(a, "ready", 1);
  send(b, "ready", 1);
  await until("guessing", () => phase(a) === "guessing" && phase(b) === "guessing");
  assert.deepEqual(a.last!.clip, b.last!.clip);
  send(a, "answer", [a.last!.me.id], true);
  send(b, "answer", [a.last!.me.id], true);
  await until("reveal", () => phase(a) === "reveal" && phase(b) === "reveal");
  send(a, "next", "guessing"); // A late "Reveal now" must not skip the reveal.
  await flush(a);
  assert.equal(phase(a), "reveal");
  send(a, "next", "reveal");
  await until("round 2", () => b.last?.room.round === 2);
  send(a, "end");
  await until("finished", () => phase(b) === "finished");
  send(a, "lobby");
  await until("lobby", () => phase(b) === "lobby");
});

test("a closed tab shows as disconnected, and its token takes the seat back", async () => {
  const { code, seats } = await game("Ann", "Bo");
  const [ann, bo] = seats;
  const annId = ann.c.last!.me.id;
  ann.c.disconnect();
  const seen = () => bo.c.last!.room.players.find((p) => p.id === annId)!.connected;
  await until("gone", () => !seen());
  assert.equal(bo.c.last!.room.hostId, bo.c.last!.me.id);
  const again = client();
  assert.equal((await ask(again, "resume", code, "wrong")).ok, false);
  assert.equal((await ask(again, "resume", "ZZZZZ", ann.token)).ok, false);
  assert.equal(again.last, undefined);
  assert.deepEqual(await ask(again, "resume", code, ann.token), { ok: true });
  await until("back", () => seen() && again.last?.me.id === annId);
  assert.equal(bo.c.last!.room.hostId, annId);
  assert.equal((await ask(client(), "join", code, "Late")).ok, false);
});

test("a second tab keeps the player connected", async () => {
  const { code, seats } = await room("Ann", "Bo");
  const [ann, bo] = seats;
  const tab = client();
  await ask(tab, "resume", code, ann.token);
  ann.c.disconnect();
  await new Promise((r) => setTimeout(r, 100));
  await flush(bo.c);
  assert.ok(bo.c.last!.room.players.every((p) => p.connected));
  tab.disconnect();
  await until("gone", () => bo.c.last!.room.players.some((p) => !p.connected));
});

test("resuming a seat you're already in doesn't look like leaving", async () => {
  const { code, seats } = await game("Ann", "Bo");
  const [ann, bo] = seats;
  for (const { c } of seats) send(c, "ready", 1);
  await until("guessing", () => phase(bo.c) === "guessing");
  send(ann.c, "answer", [ann.c.last!.me.id], true);
  await until("locked", () => bo.c.last!.room.players[0]!.locked);
  await ask(bo.c, "resume", code, bo.token);
  await flush(bo.c);
  assert.equal(phase(bo.c), "guessing", "the round ended without Bo's answer");
});

test("only the host can run the game", async () => {
  const { seats } = await room("Ann", "Bo");
  const [a, b] = [seats[0].c, seats[1].c];
  for (const c of [a, b]) await ask(c, "playlist", LINK);
  assert.equal((await ask(b, "start")).error, "Only the host can start the game.");
  send(b, "remove", a.last!.me.id);
  send(b, "settings", { rounds: 5 });
  await flush(b);
  await flush(a);
  assert.equal(a.last!.room.players.length, 2);
  assert.equal(a.last!.room.settings.rounds, 15);
  assert.equal(a.closedFor, undefined);

  await ask(a, "start");
  await until("clip", () => a.last?.clip && b.last?.clip);
  for (const c of [a, b]) send(c, "ready", 1);
  await until("guessing", () => phase(b) === "guessing");
  send(b, "next", "guessing");
  for (const event of ["end", "lobby"]) send(b, event);
  await flush(b);
  await flush(a);
  assert.equal(phase(a), "guessing");
});

test("the host can remove someone else, and they can't come back in", async () => {
  const { code, seats } = await room("Ann", "Bo");
  const [ann, bo] = seats;
  send(ann.c, "remove", ann.c.last!.me.id); // Not themselves.
  send(ann.c, "remove", bo.c.last!.me.id);
  await until("told", () => bo.c.closedFor);
  await until("removed", () => ann.c.last!.room.players.length === 1);
  assert.equal((await ask(bo.c, "resume", code, bo.token)).ok, false);
  assert.equal((await ask(bo.c, "playlist", LINK)).ok, false);
});

test("leaving frees the seat, closes other tabs, and the last one out closes the room", async () => {
  const { code, seats } = await room("Ann", "Bo");
  const [ann, bo] = seats;
  const tab = client();
  await ask(tab, "resume", code, bo.token);
  send(bo.c, "leave");
  await until("left", () => ann.c.last!.room.players.length === 1);
  await until("the other tab is told", () => tab.closedFor !== undefined);
  send(ann.c, "leave");
  await flush(ann.c);
  assert.equal((await ask(client(), "join", code, "Cy")).ok, false);
});

test("playlist links: bad, unreadable and outside a room", async () => {
  const { seats } = await room("Ann");
  const a = seats[0].c;
  assert.match((await ask(a, "playlist", "hello")).error, /isn't a playlist link/);
  assert.equal((await ask(a, "playlist", BROKEN)).error, "Can't open that.");
  assert.equal((await ask(a, "playlist", LINK)).ok, true); // Not stuck on "still loading".
  assert.match((await ask(client(), "playlist", LINK)).error, /no longer/);
});

test("garbage never crashes the server", async (t) => {
  t.mock.method(console, "error", () => {});
  const { code, seats } = await game("Ann", "Bo");
  const [a, b] = [seats[0].c, seats[1].c];
  for (const c of [a, b]) send(c, "ready", 1);
  await until("guessing", () => phase(a) === "guessing");
  const odd: unknown[] = [undefined, null, 0, -1, "", "x".repeat(5000), [], [[]], {}, { toString: 1 }, { toString: null, valueOf: null }, [{ toString: 1 }], Buffer.from("hi"), true];
  const events = ["create", "join", "resume", "playlist", "ready", "answer", "settings", "remove", "start", "error", "nonsense", "__proto__"];
  for (const event of events) {
    for (const who of ["host", "guest", "outsider"]) {
      if (who !== "outsider" && ["create", "join"].includes(event)) continue;
      const c = client();
      if (who !== "outsider") await ask(c, "resume", code, seats[who === "host" ? 0 : 1].token);
      send(c, event);
      for (const v of odd) {
        send(c, event, v);
        send(c, event, v, "yes", v);
      }
      assert.equal((await flush(c)).ok, false, `${event} from ${who}`);
      c.disconnect();
    }
  }
  assert.equal(phase(a), "guessing");
  send(a, "next", "guessing");
  await until("still running", () => phase(b) === "reveal");
});

test("other websites are refused, this one is not", async () => {
  const attempt = (origin: string) =>
    new Promise<string>((done) => {
      const c = client({ Origin: origin });
      c.on("connect", () => done("in"));
      c.on("connect_error", () => done("refused"));
    });
  assert.equal(await attempt("https://evil.example"), "refused");
  assert.equal(await attempt("null"), "refused");
  assert.equal(await attempt(url), "in");
});

// Limits

const TOO_MANY = /Too many tries/;

test("an address can only open so many rooms", async () => {
  const c = client();
  for (let i = 0; i < 10; i++) assert.equal((await ask(c, "create", "Ann")).ok, true);
  assert.match((await ask(c, "create", "Ann")).error, TOO_MANY);
  assert.match((await ask(client(), "create", "Bo")).error, TOO_MANY);
});

test("guessing room codes is cut off, but joining real rooms doesn't count", async () => {
  const { code } = await room("Ann", "Bo", "Cy");
  const c = client();
  for (let i = 0; i < 20; i++) assert.match((await ask(c, "join", "????", "Di")).error, /no room/);
  assert.match((await ask(c, "join", code, "Di")).error, TOO_MANY);
});

test("the same playlist is only loaded once, and failures aren't remembered", async () => {
  const { seats } = await room("Ann", "Bo");
  await Promise.all(seats.map(({ c }) => ask(c, "playlist", LINK)));
  await ask(seats[0].c, "playlist", LINK);
  assert.equal(loads, 1);
  await ask(seats[0].c, "playlist", BROKEN);
  await ask(seats[0].c, "playlist", BROKEN);
  assert.equal(loads, 3);
});

test("loading playlists is limited, except ones already loaded", async () => {
  const { seats } = await room("Ann");
  const link = (i: number) => `https://open.spotify.com/playlist/${String(i).padStart(22, "A")}`;
  for (let i = 0; i < 40; i++) assert.equal((await ask(seats[0].c, "playlist", link(i))).ok, true);
  assert.match((await ask(seats[0].c, "playlist", link(40))).error, TOO_MANY);
  assert.equal((await ask(seats[0].c, "playlist", link(39))).ok, true);
});

test("a flooding browser is cut off, and others carry on", async () => {
  const { seats } = await room("Ann", "Bo");
  for (let i = 0; i < 101; i++) send(seats[1].c, "ready", i);
  await until("cut off", () => seats[1].c.disconnected);
  await until("shown as gone", () => !seats[0].c.last!.room.players[1]!.connected);
  assert.equal((await flush(seats[0].c)).ok, false);
});

test("an address can hold 40 connections, and gets them back", async () => {
  const open = Array.from({ length: 40 }, () => client());
  await until("all in", () => open.every((c) => c.connected));
  await Promise.all(open.map(flush));
  const extra = client();
  await assert.rejects(ask(extra, "create", "Ann"));
  open[0]!.disconnect();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal((await ask(client(), "create", "Ann")).ok, true);
});

test("a room everyone left closes after ten minutes, one with a player stays", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: Date.now() });
  await stop();
  await start(); // Again, now with the fake clock.
  const [empty, busy] = [await room("Ann", "Bo"), await room("Cy", "Di")];
  for (const { c } of empty.seats) c.disconnect();
  busy.seats[1].c.disconnect();
  await until("gone", () => !busy.seats[0].c.last!.room.players[1]!.connected);
  await new Promise((r) => setTimeout(r, 50));
  const back = client();
  t.mock.timers.tick(9 * 60_000);
  assert.equal((await ask(back, "resume", empty.code, empty.seats[0].token)).ok, true);
  back.disconnect();
  await new Promise((r) => setTimeout(r, 50));
  t.mock.timers.tick(12 * 60_000);
  assert.equal((await ask(client(), "resume", empty.code, empty.seats[0].token)).ok, false);
  assert.equal((await ask(client(), "resume", busy.code, busy.seats[1].token)).ok, true);
});
