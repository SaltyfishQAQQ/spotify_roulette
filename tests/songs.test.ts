import assert from "node:assert/strict";
import { test } from "node:test";
import { dedupe, drawSong, type Library, ownersOf, type Song, songKey } from "../server/songs.ts";

let ids = 0;
const key = (title: string, artist = "Artist") => songKey(`id${ids++}`, title, artist);
const song = (title: string, artist = "Artist"): Song => {
  const id = `id${ids++}`;
  return { id, title, artists: artist, cover: null, url: null, isrc: null, key: songKey(id, title, artist) };
};
const many = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => song(`${prefix} ${i}`));
/** Small seeded generator, so the fairness tests always see the same luck. */
const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};

for (const [plain, variant] of [
  ["Here Comes The Sun", "Here Comes the Sun - Remastered 2009"],
  ["Here Comes The Sun", "Here Comes The Sun - 2019 Remaster"],
  ["Heroes", "“Heroes” (2017 Remaster)"],
  ["Heroes", "Heroes [Remastered]"],
  ["Goodbyes", "Goodbyes (feat. Young Thug)"],
  ["Goodbyes", "Goodbyes feat. Young Thug"],
  ["Goodbyes", "Goodbyes - feat. Young Thug"],
  ["Goodbyes", "Goodbyes [ft. Young Thug]"],
  ["Lonely", "Lonely (with benny blanco)"],
  ["Lose My Mind", "Lose My Mind (feat. Doja Cat) [From F1® The Movie]"],
  ["All The Stars", 'All The Stars (with SZA) - From "Black Panther: The Album"'],
  ["Trouble", "Trouble - from ‘Three Months’"],
  ["NOT SORRY", "NOT SORRY (Feat. pH-1) (Prod. by Slom)"],
  ["New thing", "New thing (Prod. ZICO) (Feat. Homies)"],
  ["eight", "eight(Prod.&Feat. SUGA of BTS)"],
  ["Seven", "Seven (feat. Latto) (Explicit Ver.)"],
  ["Yellow", "Yellow - Single Version"],
  ["Yellow", "Yellow (Album Version)"],
  ["긴 밤", "긴 밤 (feat. GIRIBOY)"],
  ["夜に駆ける", "夜に駆ける - Remastered"],
  ["Don't Stop", "DON’T STOP"],
] as const) {
  test(`same song: ${variant}`, () => assert.equal(key(variant), key(plain)));
}

for (const [a, b] of [
  ["i'm so tired...", "i'm so tired... - Stripped - Live in LA"],
  ["Hotel California", "Hotel California - Live"],
  ["Hotel California", "Hotel California - Live - 2013 Remaster"],
  ["Hotel California", "Hotel California (Live at the Forum / Remastered 2013)"],
  ["Strange Land", "Strange Land - Acoustic Version"],
  ["Blinding Lights", "Blinding Lights - Remix"],
  ["Blinding Lights", "Blinding Lights (with ROSALÍA) - Remix"],
  ["Blinding Lights", "Blinding Lights - Remix - Remastered"],
  ["Blinding Lights", "Blinding Lights (Remix feat. ROSALÍA)"],
  ["Make A Wish", "Make A Wish - English Version"],
  ["22", "22 (Taylor's Version)"],
  ["Left", "Left Behind"],
  ["밤", "밤편지"],
  ["कि", "की"],
  ["ที่", "ทา"],
  ["Dive", "Dive with you"],
  ["A Message", "A Message From You"],
] as const) {
  test(`different songs: ${a} / ${b}`, () => assert.notEqual(key(a), key(b)));
}

test("the artist matters, but not its case or punctuation", () => {
  assert.notEqual(key("Forever", "keshi"), key("Forever", "BABYMONSTER"));
  assert.notEqual(key("밤", "아이유"), key("밤", "볼빨간사춘기"));
  assert.equal(key("Palette", "IU"), key("palette", "iu"));
  assert.equal(key("Haegeum", "Agust D"), key("Haegeum", "agust-d"));
  assert.equal(key("café".normalize("NFD")), key("café".normalize("NFC")));
});

test("titles or artists made only of symbols never merge", () => {
  assert.notEqual(key("???"), key("!!!"));
  assert.notEqual(key("Hello", ""), key("Hello", ""));
});

test("dedupe keeps the first copy, in order", () => {
  const [a, b, a2] = [song("A"), song("B"), song("a - Remastered 2001")];
  assert.deepEqual(dedupe([a, b, a2]), [a, b]);
});

test("ownersOf finds everyone with any version of the song", () => {
  const lib: Library = new Map([["x", [song("Yellow")]], ["y", [song("Other")]], ["z", [song("Yellow - 2010 Remaster")]]]);
  assert.deepEqual(ownersOf(lib, song("yellow").key), ["x", "z"]);
  assert.deepEqual(ownersOf(lib, "missing"), []);
});

function play(lib: Library, rounds: number, rng: () => number) {
  const used = new Set<string>();
  const seen = new Map<string, number>();
  const drawn: Song[] = [];
  for (let i = 0; i < rounds; i++) {
    const s = drawSong(lib, used, seen, rng);
    if (!s) break;
    assert.ok(!used.has(s.key), "a song was repeated");
    used.add(s.key);
    drawn.push(s);
    for (const o of ownersOf(lib, s.key)) seen.set(o, (seen.get(o) ?? 0) + 1);
  }
  return { drawn, seen };
}

test("a 500-song playlist doesn't drown out a 20-song one", () => {
  const { seen } = play(new Map([["big", many("big", 500)], ["small", many("small", 20)]]), 20, seeded(1));
  assert.equal(seen.get("big"), 10);
  assert.equal(seen.get("small"), 10);
});

test("shared songs come up more often than their share of the playlists", () => {
  const both = many("both", 5);
  const lib: Library = new Map([["a", [...both, ...many("a", 195)]], ["b", [...both, ...many("b", 195)]]]);
  let shared = 0;
  for (let i = 0; i < 1000; i++) if (ownersOf(lib, drawSong(lib, new Set(), new Map(), seeded(i))!.key).length === 2) shared++;
  assert.ok(shared > 200 && shared < 350, `${shared} of 1000`);
});

test("every song is played once and then there are none left", () => {
  const both = song("both");
  const lib: Library = new Map([["a", [both, ...many("a", 3)]], ["b", [both, ...many("b", 9)]], ["none", []]]);
  assert.equal(play(lib, 100, seeded(7)).drawn.length, 13);
  assert.equal(drawSong(new Map(), new Set(), new Map(), Math.random), null);
});
