import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { LOADING_TIMEOUT_MS, REVEAL_MS, Room } from "../server/room.ts";
import { type Song, songKey } from "../server/songs.ts";
import { MAX_PLAYERS } from "../shared/types.ts";

beforeEach(() => mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 }));
afterEach(() => mock.timers.reset());

const song = (title: string): Song => ({ id: title, title, artists: "Artist", cover: "cover", url: "url", isrc: null, key: songKey(title, title, "Artist") });
const list = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => song(`${prefix}${i}`));
/** Lets finished clip lookups reach the room. */
const settle = async () => {
  for (let i = 0; i < 60; i++) await Promise.resolve();
};
const wait = async (ms: number) => {
  mock.timers.tick(ms);
  await settle();
};
type Finder = ConstructorParameters<typeof Room>[1];
const clip = (url: string | null) => (url === null ? null : { url });
const ok: Finder = async (s) => clip(`clip:${s.title}`);

function setup({ names = ["Ann", "Bo", "Cy"], songs = 30, find = ok, playlists = {} as Record<string, Song[]> } = {}) {
  const room = new Room("BCDF", find, () => {});
  const ids = names.map((n) => {
    const p = room.join(n);
    room.setPlaylist(p.id, `${n}'s list`, playlists[n] ?? list(n, songs));
    return p.id;
  });
  room.updateSettings({ rounds: 5 });
  return { room, ids, a: ids[0]!, b: ids[1]!, c: ids[2]! };
}
const everyoneReady = (room: Room) => {
  for (const id of [...room.players.keys()]) room.ready(id, room.state().round);
};
async function toGuessing(room: Room) {
  room.start();
  await settle();
  everyoneReady(room);
  assert.equal(room.phase, "guessing");
}
/** The clip names the song, and the song names its owner. */
const ownerOf = (room: Room, ids: string[]) => ids.find((id) => room.playerView(id)!.clip!.url.startsWith(`clip:${room.players.get(id)!.name}`))!;

/** Clip lookups that finish when the test says so. */
function slowFinder() {
  const waiting: { song: Song; done: (url: string | null) => void }[] = [];
  return { waiting, find: ((s) => new Promise((done) => void waiting.push({ song: s, done: (url) => done(clip(url)) }))) as Finder };
}

// Lobby

test("names are tidied, unique and required, and rooms fill up", () => {
  const room = new Room("X", ok, () => {});
  assert.equal(room.join("  Ann \n Lee ").name, "Ann Lee");
  assert.throws(() => room.join("ann lee"), /already has that name/);
  assert.throws(() => room.join("   "), /Enter a name/);
  assert.throws(() => room.join("\u200b\u2060"), /Enter a name/);
  const emoji = room.join("🎵".repeat(30)).name;
  assert.ok(!/\p{Cs}/u.test(emoji) && emoji.length > 0);
  const half = room.join(`x${"🎵".repeat(30)}`).name;
  assert.ok(!/\p{Cs}/u.test(half), "an emoji was cut in half");
  for (let i = room.players.size; i < MAX_PLAYERS; i++) room.join(`p${i}`);
  assert.throws(() => room.join("late"), /full/);
  assert.equal(new Set([...room.players.values()].map((p) => p.color)).size, MAX_PLAYERS);
});

test("start needs two players with playlists", () => {
  const room = new Room("X", ok, () => {});
  const a = room.join("Ann");
  assert.throws(() => room.start(), /at least 2/);
  const b = room.join("Bo");
  room.setPlaylist(a.id, "l", list("a", 1));
  assert.throws(() => room.start(), /playlist from Bo/);
  assert.throws(() => room.setPlaylist(b.id, "l", []), /no playable songs/);
  assert.throws(() => room.setPlaylist("nobody", "l", list("a", 1)), /no longer/);
});

test("settings only take offered values", () => {
  const { room } = setup();
  const before = { ...room.settings };
  for (const bad of [null, 5, "x", [], { rounds: 7, clipSeconds: "20", showSong: 1 }, { rounds: Infinity }]) room.updateSettings(bad as never);
  assert.deepEqual(room.settings, before);
  room.updateSettings({ rounds: 10, clipSeconds: 25, showSong: false });
  assert.deepEqual(room.settings, { rounds: 10, clipSeconds: 25, showSong: false });
});

// A whole game

test("a full game runs on timers alone, never repeats a song, and goes back to the lobby", async () => {
  const { room, ids } = setup();
  room.start();
  const played = new Set<string>();
  for (let round = 1; round <= 5; round++) {
    await settle();
    assert.equal(room.phase, "loading");
    assert.equal(room.state().round, round);
    assert.equal(room.state().remainingMs, LOADING_TIMEOUT_MS);
    played.add(room.playerView(ids[0]!)!.clip!.url);
    await wait(LOADING_TIMEOUT_MS);
    assert.equal(room.phase, "guessing");
    await wait(room.settings.clipSeconds * 1000);
    assert.equal(room.phase, "reveal");
    await wait(REVEAL_MS);
  }
  assert.equal(room.phase, "finished");
  assert.equal(played.size, 5);
  assert.equal(room.state().round, 5);
  await wait(600_000);
  assert.equal(room.phase, "finished");
  room.backToLobby();
  assert.equal(room.phase, "lobby");
  assert.equal(room.state().round, 0);
  room.start();
  assert.equal(room.phase, "loading");
});

test("scores, results and awards", async () => {
  const { room, ids } = setup();
  await toGuessing(room);
  for (let round = 1; round <= 5; round++) {
    const owner = ownerOf(room, ids);
    const [good, bad] = ids.filter((id) => id !== owner) as [string, string];
    await wait(2000);
    room.answer(good, [owner, owner, "ghost", 5], true);
    room.answer(good, [bad], true); // Too late to change.
    room.answer(bad, [good], false);
    room.next();
    const { result } = room.state();
    assert.deepEqual(result!.owners, [owner]);
    assert.deepEqual(result!.picks[good], [owner]);
    assert.equal(result!.points[good], 190); // 2 of 20 seconds gone.
    assert.equal(result!.points[bad], 0);
    assert.equal(result!.points[owner], 0);
    if (round < 5) {
      room.next();
      await settle();
      everyoneReady(room);
    }
  }
  room.next();
  const end = room.state();
  assert.equal(end.phase, "finished");
  assert.equal(end.players.reduce((n, p) => n + p.score, 0), 5 * 190);
  const award = (title: string) => end.awards.find((x) => x.title === title);
  assert.equal(award("Fastest finger")!.detail, "Right in 2.0 seconds");
  assert.ok(award("Best ear"));
  assert.equal(award("Music twins"), undefined);
});

test("music twins and shared owners", async () => {
  const same = list("same", 10);
  const { room, a, b } = setup({ playlists: { Ann: same, Bo: same, Cy: list("Cy", 1) } });
  await toGuessing(room);
  while (room.playerView(a)!.clip!.url.startsWith("clip:Cy")) {
    room.next();
    room.next();
    await settle();
    everyoneReady(room);
  }
  room.next();
  assert.deepEqual(room.state().result!.owners, [a, b]);
  room.end();
  assert.deepEqual(room.state().awards.find((x) => x.title === "Music twins"), { title: "Music twins", players: [a, b], detail: "10 songs in common" });
});

// Secrets

test("nothing gives away the owners, or the hidden title, before the reveal", async () => {
  for (const showSong of [true, false]) {
    // The clip address comes from outside, so it doesn't name the song here.
    const { room, ids, a } = setup({ find: async () => clip("https://clips/1") });
    room.updateSettings({ showSong });
    const check = () => {
      for (const id of ids) {
        const { room: s, ...rest } = room.playerView(id)!;
        assert.equal(s.result, null);
        assert.deepEqual(s.awards, []);
        if (s.phase === "guessing" && showSong) assert.ok(s.song);
        else assert.equal(s.song, null);
        assert.doesNotMatch(JSON.stringify([{ ...s, song: null }, rest]), /(Ann|Bo|Cy)\d|token|owner/);
      }
    };
    room.start();
    for (let round = 1; round <= 5; round++) {
      check();
      await settle();
      check();
      everyoneReady(room);
      room.answer(a, [a], true);
      check();
      // Other people's picks stay private too.
      assert.deepEqual(room.playerView(ids[1]!)!.me.picks, []);
      room.next();
      assert.ok(room.state().song && room.state().result);
      room.next();
    }
  }
});

// Starting and revealing

test("the clip starts when everyone connected is ready, for the right round only", async () => {
  const { room, a, b, c } = setup();
  room.start();
  room.ready(a, 1); // Before the clip is known: ignored.
  await settle();
  room.ready(b, 1);
  room.ready(c, 1);
  assert.equal(room.phase, "loading");
  room.ready(a, 99);
  room.ready(a, "1" as never);
  assert.equal(room.phase, "loading");
  room.ready(a, 1);
  assert.equal(room.phase, "guessing");
});

test("a slow player only holds up the start until the timeout", async () => {
  const { room, a } = setup();
  room.start();
  await settle();
  room.ready(a, 1);
  await wait(LOADING_TIMEOUT_MS - 1);
  assert.equal(room.phase, "loading");
  await wait(1);
  assert.equal(room.phase, "guessing");
});

test("the reveal comes early once every connected player has locked", async () => {
  const { room, a, b, c } = setup();
  await toGuessing(room);
  room.answer(a, [], true); // An empty answer can't be locked.
  assert.equal(room.state().players[0]!.locked, false);
  room.answer(a, [b], true);
  room.answer(b, [b], true);
  room.answer(c, "x" as never, true);
  assert.equal(room.phase, "guessing");
  room.setConnected(c, false);
  assert.equal(room.phase, "reveal");
});

test("the old round's timer can't cut a later phase short", async () => {
  const { room, ids, a } = setup();
  await toGuessing(room);
  await wait(19_000);
  for (const id of ids) room.answer(id, [a], true);
  assert.equal(room.phase, "reveal");
  await wait(REVEAL_MS - 1);
  assert.equal(room.phase, "reveal");
});

// Connections

test("disconnecting while loading stops holding up the others", async () => {
  const { room, a, b, c } = setup();
  room.start();
  room.setConnected(c, false); // During the lookup.
  await settle();
  room.ready(a, 1);
  room.setConnected(b, false);
  assert.equal(room.phase, "guessing");
});

test("a player who reloads while loading is waited for again", async () => {
  const { room, a, b, c } = setup();
  room.start();
  await settle();
  room.ready(a, 1);
  room.setConnected(a, false);
  room.setConnected(a, true);
  room.ready(b, 1);
  room.ready(c, 1);
  assert.equal(room.phase, "loading", "started before the reloaded page had the clip");
  room.ready(a, 1);
  assert.equal(room.phase, "guessing");
});

test("a reload while guessing or in the reveal keeps the seat, answer and score", async () => {
  const { room, ids } = setup();
  await toGuessing(room);
  const owner = ownerOf(room, ids);
  const me = ids.find((id) => id !== owner)!;
  room.answer(me, [owner], true);
  room.setConnected(me, false);
  room.setConnected(me, true);
  assert.equal(room.phase, "guessing");
  const view = room.playerView(me)!;
  assert.deepEqual(view.me.picks, [owner]);
  assert.ok(view.clip && view.room.players.find((p) => p.id === me)!.locked);
  room.next();
  room.setConnected(me, false);
  room.setConnected(me, true);
  assert.equal(room.phase, "reveal");
  assert.equal(room.state().players.find((p) => p.id === me)!.score, 200);
});

test("with nobody connected the game doesn't race ahead, and still ends", async () => {
  const { room, ids } = setup();
  await toGuessing(room);
  for (const id of ids) room.setConnected(id, false);
  assert.equal(room.phase, "guessing");
  assert.equal(room.hostId(), null);
  for (let i = 0; i < 20; i++) await wait(25_000);
  assert.equal(room.phase, "finished");
});

test("the host role moves on, and comes back", () => {
  const { room, a, b, c } = setup();
  assert.equal(room.hostId(), a);
  room.setConnected(a, false);
  assert.equal(room.hostId(), b);
  room.setConnected(b, false);
  assert.equal(room.hostId(), c);
  room.setConnected(a, true);
  assert.equal(room.hostId(), a);
  room.remove(a);
  assert.equal(room.hostId(), c);
});

test("late joiners, playlist changes and removals are refused during a game", async () => {
  const { room, a, b } = setup();
  const refused = () => {
    assert.throws(() => room.join("Late"), /already started/);
    assert.throws(() => room.setPlaylist(b, "l", list("z", 3)), /already started/);
    assert.throws(() => room.start(), /already started/);
    room.remove(b);
    room.updateSettings({ rounds: 20 });
    assert.equal(room.players.size, 3);
    assert.equal(room.settings.rounds, 5);
  };
  room.start();
  refused();
  await settle();
  everyoneReady(room);
  refused();
  room.next();
  refused();
  room.end();
  refused();
  room.backToLobby();
  room.join("Late");
  room.remove(a);
  assert.equal(room.players.size, 3);
});

// Clips

test("songs without a clip, or whose lookup fails, are skipped", async () => {
  let n = 0;
  const { room, a } = setup({
    find: async (s) => {
      n++;
      if (n === 1) return null;
      if (n === 2) throw new Error("offline");
      return ok(s);
    },
  });
  room.start();
  await settle();
  assert.equal(n, 3);
  assert.equal(room.state().round, 1);
  assert.ok(room.playerView(a)!.clip);
});

test("no clips at all stalls the game; next retries and end finishes", async () => {
  let works = false;
  const { room } = setup({ find: async (s) => (works ? ok(s) : null) });
  room.start();
  await settle();
  assert.equal(room.phase, "stalled");
  assert.ok(room.state().problem);
  room.next();
  assert.equal(room.phase, "loading");
  assert.equal(room.state().problem, null);
  await settle();
  assert.equal(room.phase, "stalled");
  works = true;
  room.next();
  await settle();
  assert.equal(room.phase, "loading");
  assert.equal(room.state().round, 1);
  room.end();
  assert.equal(room.state().round, 0);
});

test("ending a stalled game clears the problem", async () => {
  const { room } = setup({ find: async () => null });
  room.start();
  await settle();
  room.end();
  assert.equal(room.phase, "finished");
  assert.equal(room.state().problem, null);
  assert.deepEqual(room.state().awards, []);
});

test("running out of songs finishes the game early", async () => {
  const { room } = setup({ songs: 1 });
  await toGuessing(room);
  for (let i = 0; i < 3; i++) {
    room.next();
    room.next();
    await settle();
    everyoneReady(room);
  }
  assert.equal(room.phase, "finished");
  assert.equal(room.state().round, 3);
});

// End, next and lobby at any moment

test("next and lobby do nothing where they make no sense", async () => {
  const { room } = setup();
  room.next();
  room.end();
  room.backToLobby();
  assert.equal(room.phase, "lobby");
  room.start();
  room.next();
  room.backToLobby();
  assert.equal(room.phase, "loading");
  await settle();
  room.next();
  assert.equal(room.phase, "loading");
  everyoneReady(room);
  room.backToLobby();
  assert.equal(room.phase, "guessing");
  room.next();
  room.backToLobby();
  assert.equal(room.phase, "reveal");
});

test("ending works from every phase and stays ended", async () => {
  const cases: [string, number, (room: Room) => Promise<void> | void][] = [
    ["loading, no clip yet", 0, (r) => r.start()],
    ["loading", 0, async (r) => (r.start(), settle())],
    ["guessing", 0, toGuessing],
    ["reveal", 1, async (r) => (await toGuessing(r), r.next())],
    ["loading round 2", 1, async (r) => (await toGuessing(r), r.next(), r.next())],
  ];
  for (const [name, rounds, go] of cases) {
    const { room } = setup();
    await go(room);
    room.end();
    assert.equal(room.phase, "finished", name);
    await wait(600_000);
    assert.equal(room.phase, "finished", name);
    assert.equal(room.state().round, rounds, name);
    assert.equal(room.state().song, null, name);
    room.next();
    assert.equal(room.phase, "finished", name);
  }
});

test("a lookup from an ended game doesn't leak into the next one", async () => {
  const { waiting, find } = slowFinder();
  const { room, a } = setup({ find });
  room.start();
  room.end();
  room.backToLobby();
  room.start();
  assert.equal(waiting.length, 2);
  waiting[0]!.done("clip:stale");
  await settle();
  assert.equal(room.playerView(a)!.clip, null);
  assert.equal(room.state().remainingMs, null);
  waiting[1]!.done("clip:fresh");
  await settle();
  assert.equal(room.playerView(a)!.clip!.url, "clip:fresh");
});

test("an old game's search stops instead of using up the next game's songs", async () => {
  const { waiting, find } = slowFinder();
  const { room } = setup({ find });
  room.start();
  room.end();
  room.backToLobby();
  room.start();
  waiting[0]!.done(null); // The old search would now try another song.
  await settle();
  assert.equal(waiting.length, 2);
});

test("an old lookup doesn't throw away the clip already found for the next round", async () => {
  const { waiting, find } = slowFinder();
  const { room, a } = setup({ find });
  room.start();
  room.end();
  room.backToLobby();
  room.start();
  waiting[1]!.done("clip:one");
  await settle();
  everyoneReady(room);
  room.next(); // Reveal: starts looking for round 2.
  assert.equal(waiting.length, 3);
  waiting[0]!.done("clip:stale");
  await settle();
  room.next();
  assert.equal(waiting.length, 3, "looked for round 2 twice");
  waiting[2]!.done("clip:two");
  await settle();
  assert.equal(room.playerView(a)!.clip!.url, "clip:two");
});

test("a closed room stays silent", async () => {
  const { waiting, find } = slowFinder();
  let changes = 0;
  const room = new Room("X", find, () => void changes++);
  for (const n of ["Ann", "Bo"]) room.setPlaylist(room.join(n).id, n, list(n, 5));
  room.start();
  room.dispose();
  const before = changes;
  waiting[0]!.done("clip:late");
  await wait(600_000);
  assert.equal(changes, before);
});

const plainSong = (n: number) => ({ id: `x${n}`, key: `x${n}`, title: `T${n}`, artists: "A", cover: null, url: null, isrc: null });
const flush = async () => {
  for (let i = 0; i < 50; i++) await Promise.resolve();
};

test("clears the seat of someone who left mid-game once everyone is back in the lobby, but keeps a dropped connection", async () => {
  const room = new Room("TEST", async () => clip("https://clip"), () => {});
  const [a, b, c] = ["Ana", "Ben", "Cy"].map((n) => room.join(n));
  [a, b, c].forEach((p, i) => room.setPlaylist(p!.id, "p", [plainSong(i), plainSong(i + 10)]));
  room.start();
  await flush();
  room.setConnected(b!.id, false);
  room.remove(b!.id);
  room.setConnected(c!.id, false);
  assert.equal(room.players.size, 3);
  room.end();
  room.backToLobby();
  assert.deepEqual([...room.players.keys()], [a!.id, c!.id]);
  room.dispose();
});

test("pauses instead of ending when no clip can be found, and can retry the same songs", async () => {
  let up = false;
  const room = new Room("TEST", async () => clip(up ? "https://clip" : null), () => {});
  for (const [i, n] of ["Ana", "Ben"].entries()) room.setPlaylist(room.join(n).id, "p", [plainSong(i)]);
  room.start();
  await flush();
  assert.equal(room.phase, "stalled");
  up = true;
  room.next();
  await flush();
  assert.equal(room.phase, "loading");
  assert.ok(room.playerView([...room.players.keys()][0]!)!.clip);
  room.dispose();
});

test("matches songs across services, and keeps the source secret until the reveal", async () => {
  const make = (id: string, artists: string): Song => ({ id, title: "晴天", artists, cover: `${id}.jpg`, url: `https://${id}`, isrc: null, durationMs: 269_000, key: songKey(id, "晴天", artists) });
  const info = { title: "晴天", artists: "Jay Chou", cover: "neutral.jpg", url: "https://spotify" };
  const { room, ids } = setup({ names: ["Ann", "Bo"], playlists: { Ann: [make("qq", "周杰伦")], Bo: [make("sp", "Jay Chou")] }, find: async () => ({ url: "clip", info }) });
  await toGuessing(room);
  assert.deepEqual(room.state().song, { ...info, url: null });
  for (const id of ids) room.answer(id, ids, true);
  assert.deepEqual(room.state().song, info);
  assert.deepEqual(room.state().result!.owners, ids);
});
