import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";
import { type Song, songKey } from "../server/songs.ts";

// Set before the app loads its config, so these tests never use the real app's keys.
process.env.SPOTIFY_CLIENT_ID = "test-id";
process.env.SPOTIFY_CLIENT_SECRET = "test-secret";
const { findClip: find } = await import("../server/clips.ts");

const findClip = async (s: Song) => (await find(s))?.url ?? null;
const PREVIEW = "https://cdnt-preview.dzcdn.net/api/1/1/a.mp3?hdnea=exp=1";

const song = (title: string, artists: string, isrc: string | null = "USTEST000001"): Song => ({
  id: "spotify-id",
  title,
  artists,
  isrc,
  cover: null,
  url: null,
  key: songKey("spotify-id", title, artists.split(", ")[0]!),
});
const track = (title: string, artist: string, preview = PREVIEW, album = "Album") => ({ title, artist: { name: artist }, album: { title: album }, preview });

/** Answers Deezer's two endpoints and returns the addresses that were asked for. */
function deezer(byIsrc: unknown, results: unknown[] = []): URL[] {
  const asked: URL[] = [];
  mock.method(globalThis, "fetch", async (input: string) => {
    const url = new URL(input);
    asked.push(url);
    return Response.json(url.pathname === "/search" ? { data: results } : byIsrc);
  });
  return asked;
}
afterEach(() => mock.restoreAll());

test("uses the recording with the same ISRC, without searching", async () => {
  const asked = deezer(track("Anything", "Anyone"));
  assert.equal(await findClip(song("Song", "Artist")), PREVIEW);
  assert.deepEqual(asked.map((u) => u.pathname), ["/track/isrc:USTEST000001"]);
});

test("searches when the ISRC entry is dead, and skips other versions", async () => {
  const other = PREVIEW.replace("a.mp3", "other.mp3");
  const asked = deezer(track("Bohemian Rhapsody", "Queen", ""), [
    track("Bohemian Rhapsody (Live Aid)", "Queen", other),
    track("Bohemian Rhapsody (Karaoke Version)", "Queen", other),
    track("Bohemian Rhapsody", "Panic! At The Disco", other),
    track("Bohemian Rhapsody", "Queen", other, "Live at Wembley"),
    track("Bohemian Rhapsody", "Queen", ""),
    track("Bohemian Rhapsody (Remastered 2011)", "Queen"),
  ]);
  assert.equal(await findClip(song("Bohemian Rhapsody - Remastered 2011", "Queen")), PREVIEW);
  assert.equal(asked[1]!.searchParams.get("q"), "Queen Bohemian Rhapsody");
});

test("no clip is better than the wrong version", async () => {
  deezer(null, [track("Song (Live)", "Artist"), track("Song", "Cover Band"), track("Song (Remix)", "Artist")]);
  assert.equal(await findClip(song("Song", "Artist", null)), null);
  deezer(null, [track("Song", "Artist")]);
  assert.equal(await findClip(song("Song - Live", "Artist", null)), null);
});

test("matches Korean titles, featured artists and artists with a comma in their name", async () => {
  for (const [title, artists, theirs, artist] of [
    ["밤편지", "아이유", "밤편지", "아이유"],
    ["Song (feat. Someone)", "Artist, Someone", "Song", "Artist"],
  ] as const) {
    deezer(null, [track(theirs, artist)]);
    assert.equal(await findClip(song(title, artists, null)), PREVIEW, title);
  }
  const tyler = { ...song("EARFQUAKE", "Tyler, The Creator", null), key: songKey("x", "EARFQUAKE", "Tyler, The Creator") };
  deezer(null, [track("EARFQUAKE", "Tyler, The Creator")]);
  assert.equal(await findClip(tyler), PREVIEW);
});

test("only passes on https links to Deezer's file servers", async () => {
  for (const bad of ["http://cdnt-preview.dzcdn.net/a.mp3", "https://evil.example/a.mp3", "https://dzcdn.net.evil.example/a.mp3", "nonsense", 5]) {
    deezer({ preview: bad }, [track("Song", "Artist", bad as string)]);
    assert.equal(await findClip(song("Song", "Artist")), null, String(bad));
  }
});

test("errors, limits and odd replies mean no clip, never a crash", async () => {
  const replies: (() => Promise<Response>)[] = [
    async () => Response.json({ error: { type: "Exception", message: "Quota limit exceeded", code: 4 }, preview: PREVIEW }),
    async () => new Response("busy", { status: 503 }),
    async () => new Response("<html>"),
    async () => Response.json(null),
    async () => Response.json({ data: [null, 1, {}] }),
    async () => Promise.reject(new TypeError("fetch failed")),
  ];
  for (const reply of replies) {
    mock.method(globalThis, "fetch", reply);
    assert.equal(await findClip(song("Song", "Artist")), null);
  }
});

test("finds a Chinese song through Spotify, which knows its artist by another name", async () => {
  const qq: Song = { ...song("晴天", "周杰伦", null), durationMs: 269_000 };
  const spotify = (title: string, artist: string, isrc: string, duration_ms: number) => ({
    id: isrc, type: "track", name: title, duration_ms, artists: [{ name: artist }], external_ids: { isrc }, album: { images: [{ url: "https://i.scdn.co/x" }] },
  });
  const asked: string[] = [];
  mock.method(globalThis, "fetch", async (input: string | URL) => {
    const url = new URL(input);
    asked.push(url.host + url.pathname);
    if (url.host === "accounts.spotify.com") return Response.json({ access_token: "t", expires_in: 3600 });
    if (url.host === "api.spotify.com") return Response.json({ tracks: { items: [spotify("晴天", "Cover Singer", "COVER", 200_000), null, spotify("晴天", "Jay Chou", "TWK970300101", 269_500)] } });
    return Response.json(url.pathname === "/track/isrc:TWK970300101" ? track("Sunny Day", "Jay Chou") : { data: [] });
  });
  const found = await find(qq);
  assert.equal(found?.url, PREVIEW);
  assert.deepEqual(found?.info, { title: "晴天", artists: "Jay Chou", cover: "https://i.scdn.co/x", url: "https://open.spotify.com/track/TWK970300101" });
  assert.ok(!asked.some((a) => a.includes("COVER")));
});
