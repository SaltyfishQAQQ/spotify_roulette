import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";
import { type Song, songKey, unify } from "../server/songs.ts";

// Set before the app loads its config, so these tests never use real keys.
process.env.SPOTIFY_CLIENT_ID = "test-id";
process.env.SPOTIFY_CLIENT_SECRET = "test-secret";
process.env.YOUTUBE_API_KEY = "test-key";
const { findPlaylist, parsePlaylistLink } = await import("../server/platforms/links.ts");
const { parseApplePage } = await import("../server/platforms/apple.ts");
const { loadPlaylist } = await import("../server/platforms/index.ts");
const { readTitle } = await import("../server/platforms/youtube.ts");

afterEach(() => mock.restoreAll());

/** Replaces the network, and returns the requests that were made. */
function fake(answer: (url: URL, init: RequestInit) => Response): { url: URL; init: RequestInit }[] {
  const asked: { url: URL; init: RequestInit }[] = [];
  mock.method(globalThis, "fetch", async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(input);
    asked.push({ url, init });
    return answer(url, init);
  });
  return asked;
}

for (const [link, platform, id, country] of [
  ["https://music.apple.com/us/playlist/todays-hits/pl.f4d106fed2bd41149aaacabb233eb5eb", "apple", "pl.f4d106fed2bd41149aaacabb233eb5eb", "us"],
  ["https://music.apple.com/tw/playlist/%E6%AD%8C/pl.u-AbC123xYz?l=en", "apple", "pl.u-AbC123xYz", "tw"],
  ["https://music.apple.com/cn/playlist/pl.u-AbC123xYz", "apple", "pl.u-AbC123xYz", "cn"],
  ["https://music.youtube.com/playlist?list=PLabcdefghijk_-1&si=x", "youtube", "PLabcdefghijk_-1"],
  ["https://www.youtube.com/watch?v=abc&list=PLabcdefghijk", "youtube", "PLabcdefghijk"],
  ["https://music.163.com/playlist?id=123&userid=9", "netease", "123"],
  ["https://music.163.com/#/playlist?id=123", "netease", "123"],
  ["https://music.163.com/#/my/m/music/playlist?id=123", "netease", "123"],
  ["https://y.music.163.com/m/playlist?id=123&creatorId=5", "netease", "123"],
  ["分享歌单：我的歌https://music.163.com/playlist/123/456/?userid=9（来自@网易云音乐）", "netease", "123"],
  ["https://y.qq.com/n/ryqq/playlist/777", "qq", "777"],
  ["https://y.qq.com/n/ryqq_v2/playlist/777", "qq", "777"],
  ["https://y.qq.com/n/yqq/playlist/777.html#stat=1", "qq", "777"],
  ["https://i.y.qq.com/n2/m/share/details/taoge.html?hosteuin=x&id=777", "qq", "777"],
] as const) {
  test(`accepts ${link}`, () => {
    const { country: c, ...ref } = parsePlaylistLink(link)!;
    assert.deepEqual(ref, { platform, id });
    assert.equal(c, country);
  });
}

for (const link of [
  "https://music.163.com/song?id=123",
  "https://music.163.com/playlist?id=abc",
  "https://y.qq.com/n/ryqq/songDetail/003",
  "https://music.apple.com/us/album/x/123",
  "https://music.apple.com.evil.com/us/playlist/pl.u-abc",
  "https://youtube.com/watch?v=abc",
  "https://evil.com/#/playlist?id=123",
]) {
  test(`rejects ${link}`, () => assert.equal(parsePlaylistLink(link), null));
}

test("follows the apps' short links, but only between known hosts", async () => {
  const to = (location: string) => new Response(null, { status: 302, headers: { location } });
  let asked = fake(() => to("https://y.music.163.com/m/playlist?id=42"));
  assert.deepEqual(await findPlaylist("分享歌单 http://163cn.tv/AbCd (来自@网易云音乐)"), { platform: "netease", id: "42" });
  assert.equal(asked[0]!.url.protocol, "https:");
  mock.restoreAll();

  asked = fake(() => to("https://i.y.qq.com/n2/m/share/details/taoge.html?id=43"));
  assert.deepEqual(await findPlaylist("https://c6.y.qq.com/base/fcgi-bin/u?__=AbCd"), { platform: "qq", id: "43" });
  mock.restoreAll();

  asked = fake(() => to("http://169.254.169.254/playlist?id=1"));
  assert.equal(await findPlaylist("https://163cn.tv/x"), null);
  assert.equal(asked.length, 1);
  mock.restoreAll();

  asked = fake(() => to("https://163cn.tv/loop"));
  assert.equal(await findPlaylist("https://163cn.tv/x"), null);
  assert.equal(asked.length, 4);
  assert.equal(await findPlaylist("https://evil.com/x"), null);
  assert.equal(asked.length, 4);
});

test("reads an Apple Music page", () => {
  const item = {
    title: "Seven", artistName: "Jung Kook & Latto", subtitleLinks: [{ title: "Jung Kook" }, { title: "Latto" }], duration: 184_000,
    artwork: { dictionary: { url: "https://is1-ssl.mzstatic.com/a/{w}x{h}bb.{f}" } },
    contentDescriptor: { identifiers: { storeAdamID: "9" }, url: "https://music.apple.com/us/album/seven/1?i=9" },
  };
  const page = (data: unknown) => `<html><script type="application/json" id="serialized-server-data">${JSON.stringify(data)}</script></html>`;
  const data = [{ data: { sections: [{ itemKind: "containerDetailHeaderLockup", items: [{ title: "Mix" }] }, { itemKind: "trackLockup", items: [item, {}] }] } }];
  for (const shape of [data, { data }]) {
    const { name, songs } = parseApplePage(page(shape));
    assert.equal(name, "Mix");
    assert.deepEqual(songs, [{ id: "apple-9", title: "Seven", artists: "Jung Kook, Latto", cover: "https://is1-ssl.mzstatic.com/a/600x600bb.jpg", url: item.contentDescriptor.url, isrc: null, durationMs: 184_000, key: "seven|jungkook" }]);
  }
  for (const bad of ["", "<html>", page({}), page([])]) assert.throws(() => parseApplePage(bad), /couldn't read that Apple Music/);
});

test("reads every song of a NetEase playlist, in batches", async () => {
  const ids = Array.from({ length: 300 }, (_, i) => ({ id: i + 1 }));
  const asked = fake((url, init) => {
    if (url.pathname.endsWith("playlist/detail")) return Response.json({ code: 200, playlist: { name: "歌单", trackIds: ids } });
    const wanted = JSON.parse((init.body as URLSearchParams).get("c")!) as { id: number }[];
    return Response.json({ songs: wanted.map(({ id }) => ({ id, name: `歌${id}`, ar: [{ name: "甲" }, { name: null }], al: { picUrl: "http://p1.music.126.net/x.jpg" }, dt: 1000 })) });
  });
  const { name, songs } = await loadPlaylist({ platform: "netease", id: "1" });
  assert.equal(name, "歌单");
  assert.equal(songs.length, 300);
  assert.equal(asked.length, 3);
  assert.equal(songs[0]!.cover, "https://p1.music.126.net/x.jpg?param=600y600");
  assert.equal(songs[0]!.artists, "甲");
});

test("reads a QQ Music playlist", async () => {
  fake(() => Response.json({ list: { code: 0, data: { code: 0, dirinfo: { title: "歌单" }, songlist: [{ mid: "m1", name: "晴天", singer: [{ name: "周杰伦" }], interval: 269, album: { pmid: "p1" } }] } } }));
  const { songs } = await loadPlaylist({ platform: "qq", id: "1" });
  assert.deepEqual(songs[0], { id: "qq-m1", title: "晴天", artists: "周杰伦", cover: "https://y.gtimg.cn/music/photo_new/T002R500x500M000p1.jpg", url: "https://y.qq.com/n/ryqq_v2/songDetail/m1", isrc: null, durationMs: 269_000, key: "晴天|周杰伦" });
});

test("reads YouTube playlists page by page, and keeps the key out of the address", async () => {
  const item = (id: string, title: string, channel?: string) => ({ snippet: { title, videoOwnerChannelTitle: channel, resourceId: { videoId: id }, thumbnails: { medium: { url: "https://i.ytimg.com/m.jpg" } } } });
  const asked = fake((url) => {
    if (url.pathname.endsWith("/playlists")) return Response.json({ items: [{ snippet: { title: "Mix" } }] });
    if (url.pathname.endsWith("/videos")) return Response.json({ items: url.searchParams.get("id")!.split(",").map((id) => ({ id, contentDetails: { duration: "PT4M29S" } })) });
    return url.searchParams.get("pageToken")
      ? Response.json({ items: [item("b", "Adele - Hello (Official Music Video)", "AdeleVEVO")] })
      : Response.json({ items: [item("a", "晴天", "周杰倫 - Topic"), item("x", "Deleted video")], nextPageToken: "2" });
  });
  const { name, songs } = await loadPlaylist({ platform: "youtube", id: "PL1" });
  assert.equal(name, "Mix");
  assert.deepEqual(songs.map((s) => [s.title, s.artists, s.durationMs]), [["晴天", "周杰倫", 269_000], ["Hello", "Adele", 269_000]]);
  assert.ok(asked.every((a) => !a.url.href.includes("test-key") && new Headers(a.init.headers).get("X-Goog-Api-Key") === "test-key"));
});

test("reads artist and title from ordinary YouTube videos", () => {
  assert.deepEqual(readTitle("Song", "Some Band"), { title: "Song", artist: "Some Band" });
  assert.deepEqual(readTitle("周杰倫 Jay Chou【晴天 官方MV】", "周杰倫 Jay Chou"), { title: "周杰倫 Jay Chou", artist: "周杰倫 Jay Chou" });
  assert.deepEqual(readTitle("Queen – Bohemian Rhapsody (Official Video Remastered)", "Queen Official"), { title: "Bohemian Rhapsody", artist: "Queen" });
});

test("explains private playlists, refusals and outages", async () => {
  const cases: [Parameters<typeof loadPlaylist>[0]["platform"], () => Response, RegExp][] = [
    ["apple", () => new Response("", { status: 404 }), /Apple Music can't open that playlist/],
    ["apple", () => new Response("", { status: 403 }), /Apple Music didn't let/],
    ["netease", () => Response.json({ code: 401 }), /NetEase can't open/],
    ["netease", () => Response.json({ code: -460 }), /couldn't read that NetEase/],
    ["netease", () => new Response("<html>"), /couldn't read that NetEase/],
    ["qq", () => Response.json({ list: { code: 0, data: { code: -100006 } } }), /QQ Music can't open/],
    ["qq", () => Response.json({ list: { code: 2000 } }), /couldn't read that QQ Music/],
    ["youtube", () => Response.json({ items: [] }), /YouTube Music can't open/],
    ["youtube", () => Response.json({ error: { errors: [{ reason: "quotaExceeded" }] } }, { status: 403 }), /used up its YouTube requests/],
    ["qq", () => { throw new TypeError("fetch failed"); }, /QQ Music isn't responding/],
  ];
  mock.method(console, "warn", () => {});
  for (const [platform, answer, message] of cases) {
    fake(answer);
    await assert.rejects(loadPlaylist({ platform, id: "1" }), message);
  }
});

test("the same song on two services gets one key", () => {
  const song = (id: string, title: string, artists: string, seconds: number): Song => ({ id, title, artists, cover: null, url: null, isrc: null, durationMs: seconds * 1000, key: songKey(id, title, artists.split(", ")[0]!) });
  const shared = (a: Song, b: Song) => {
    const [x, y] = [...unify(new Map([["a", [a]], ["b", [b]]])).values()];
    return x![0]!.key === y![0]!.key;
  };
  assert.ok(shared(song("1", "愛在西元前", "周杰倫", 234), song("2", "爱在西元前", "周杰伦", 250)), "traditional and simplified");
  assert.ok(shared(song("1", "晴天", "周杰伦", 269), song("2", "晴天", "Jay Chou", 270)), "two names");
  assert.ok(shared(song("1", "Song", "A, B", 200), song("2", "Song", "B, A", 201)), "artists in another order");
  assert.ok(shared(song("1", "大鱼 (《大鱼海棠》电影印象曲插曲)", "周深", 313), song("2", "大鱼", "周深", 313)), "soundtrack label");
  assert.ok(!shared(song("1", "晴天", "周杰伦", 269), song("2", "晴天", "Cover Singer", 240)), "a cover");
  assert.ok(!shared(song("1", "Hello", "Adele", 295), song("2", "Hello", "Lionel Richie", 296)), "same title");
  assert.ok(!shared(song("1", "晴天 (Live)", "周杰伦", 269), song("2", "晴天", "周杰伦", 269)), "live version");
});
