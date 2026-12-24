import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";

// Set before the app loads its config, so these tests never use the real app's keys.
process.env.SPOTIFY_CLIENT_ID = "test-id";
process.env.SPOTIFY_CLIENT_SECRET = "test-secret";
const { loadPlaylist, toSong } = await import("../server/spotify.ts");
const { parsePlaylistLink } = await import("../server/platforms/links.ts");

const ID = "5abcdefghijABCDEFGHIJ9";
afterEach(() => mock.restoreAll());

for (const link of [
  `https://open.spotify.com/playlist/${ID}`,
  `https://open.spotify.com/playlist/${ID}?si=67b3f6a0def14a6b`,
  `  https://open.spotify.com/playlist/${ID}/ \n`,
  `https://open.spotify.com/intl-de/playlist/${ID}?si=1`,
  `https://open.spotify.com/intl-pt-BR/playlist/${ID}`,
  `HTTPS://Open.Spotify.com/playlist/${ID}`,
  `spotify:playlist:${ID}`,
  `Listen to this: https://open.spotify.com/playlist/${ID}?si=abc so good`,
]) {
  test(`accepts ${JSON.stringify(link)}`, () => assert.deepEqual(parsePlaylistLink(link), { platform: "spotify", id: ID }));
}

for (const link of [
  "",
  ID,
  `https://open.spotify.com/album/${ID}`,
  `https://open.spotify.com/track/${ID}`,
  `spotify:track:${ID}`,
  `https://open.spotify.com.evil.com/playlist/${ID}`,
  `https://notopen.spotify.com/playlist/${ID}`,
  `https://evil.com/playlist/${ID}`,
  `https://open.spotify.com/playlist/${ID}x`,
  `https://open.spotify.com/playlist/${ID.slice(1)}`,
  `https://open.spotify.com/playlist/../me`,
]) {
  test(`rejects ${JSON.stringify(link)}`, () => assert.equal(parsePlaylistLink(link), null));
}

const track = (over = {}) => ({
  id: "t1",
  type: "track",
  name: "Seven (feat. Latto)",
  artists: [{ name: "Jung Kook" }, { name: "Latto" }],
  duration_ms: 184000,
  external_ids: { isrc: "X1" },
  album: { images: [{ url: "big", width: 640 }, { url: "small", width: 64 }] },
  ...over,
});

test("toSong keeps what the game shows", () => {
  const { key, ...rest } = toSong({ item: track() })!;
  assert.deepEqual(rest, { id: "t1", title: "Seven (feat. Latto)", artists: "Jung Kook, Latto", cover: "big", url: "https://open.spotify.com/track/t1", isrc: "X1", durationMs: 184000 });
  assert.equal(key, toSong({ item: track({ id: "t2", name: "Seven" }) })!.key);
  assert.equal(toSong({ item: track({ album: undefined, external_ids: undefined }) })!.cover, null);
});

test("toSong skips everything that can't be played", () => {
  assert.equal(toSong(null), null);
  assert.equal(toSong({}), null);
  assert.equal(toSong({ item: null }), null);
  assert.equal(toSong({ is_local: true, item: track() }), null);
  for (const over of [{ is_local: true }, { id: null }, { type: "episode" }, { is_playable: false }]) assert.equal(toSong({ item: track(over) }), null);
  // Spotify leaves an empty shell behind when a song is taken down.
  assert.equal(toSong({ item: track({ name: "", artists: [{ name: "" }] }) }), null);
});

const json = (body: unknown, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });
/** Replaces the network. `api` gets the path and query of each API call. */
function fakeSpotify(api: (url: URL) => Response) {
  mock.method(globalThis, "fetch", async (input: string | URL) => {
    const url = new URL(input);
    return url.host === "accounts.spotify.com" ? json({ access_token: "t", expires_in: 3600 }) : api(url);
  });
}

test("loadPlaylist reads every page, skips junk and removes duplicates", async () => {
  fakeSpotify((url) => {
    if (!url.pathname.endsWith("/items")) return json({ name: "Mix" });
    const offset = Number(url.searchParams.get("offset"));
    const items = Array.from({ length: Math.min(100, 250 - offset) }, (_, i) => ({ item: track({ id: `t${offset + i}`, name: `Song ${offset + i}` }) }));
    if (offset === 0) items.splice(0, 2, { item: null } as never, { item: track({ id: "dup", name: "Song 5" }) });
    return json({ total: 250, items });
  });
  const { name, songs } = await loadPlaylist(ID);
  assert.equal(name, "Mix");
  assert.equal(songs.length, 248);
});

test("loadPlaylist stops at 500 songs", async () => {
  fakeSpotify((url) => {
    const offset = Number(url.searchParams.get("offset"));
    return json({ name: "Huge", total: 9000, items: Array.from({ length: 100 }, (_, i) => ({ item: track({ id: `t${offset + i}`, name: `Song ${offset + i}` }) })) });
  });
  assert.equal((await loadPlaylist(ID)).songs.length, 500);
});

test("loadPlaylist explains private playlists and survives an expired token", async () => {
  fakeSpotify(() => json({}, 404));
  await assert.rejects(loadPlaylist(ID), /has to be public/);
  mock.restoreAll();
  let calls = 0;
  fakeSpotify(() => (++calls === 1 ? json({}, 401) : json({ name: "Ok", total: 1, items: [{ item: track() }] })));
  assert.equal((await loadPlaylist(ID)).songs.length, 1);
});

test("accepts a playlist link without https://, but not a lookalike host", () => {
  const id = "5abcdefghijABCDEFGHIJ9";
  assert.deepEqual(parsePlaylistLink(`open.spotify.com/playlist/${id}?si=1`), { platform: "spotify", id });
  assert.equal(parsePlaylistLink(`evil-open.spotify.com/playlist/${id}`), null);
  assert.equal(parsePlaylistLink(`https://evil.com/open.spotify.com/playlist/${id}`), null);
});
