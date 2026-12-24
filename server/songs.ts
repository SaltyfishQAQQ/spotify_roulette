import * as OpenCC from "opencc-js/t2cn";
import type { SongInfo } from "../shared/types.ts";

export interface Song extends SongInfo {
  id: string;
  isrc: string | null;
  durationMs?: number | null;
  /** Songs with the same key count as the same song, even from different albums. */
  key: string;
}

/** Traditional to simplified Chinese, so 晴天 by 周杰倫 and by 周杰伦 compare equal. Only used for comparing. */
const simplify = OpenCC.Converter({ from: "t", to: "cn" });

const CREDIT = /^(?:feat|ft|featuring|with|prod)\b/;
const SOUNDTRACK = /^from (?:["“‘'«]|.*\b(?:movie|film|motion picture|soundtrack|series|album)\b)/;
/** "Theme song of the film …" and the like. */
const CHINESE_SOUNDTRACK = /(?:主题曲|片头曲|片尾曲|插曲|推广曲|宣传曲)/;
const SAME_VERSION = /^(?:(?:explicit|clean|single|album) (?:ver\.?|version)|explicit|clean|radio edit)$/;
const OTHER_VERSION = /\b(?:live|remix|mix|acoustic|demo|instrumental|unplugged|version|ver)\b/;

/** Whether a "(…)" or " - …" part of a title only describes the release, not a different song. */
function isLabel(part: string): boolean {
  const p = part.trim();
  if (/\bremaster(?:ed)?\b/.test(p)) return !OTHER_VERSION.test(p.replace(/\bremaster(?:ed)? ver(?:sion|\.)?/, ""));
  return CREDIT.test(p) || SOUNDTRACK.test(p) || CHINESE_SOUNDTRACK.test(p) || SAME_VERSION.test(p);
}

// Marks (\p{M}) are vowels in scripts like Hindi and Thai.
const squash = (s: string) => s.replace(/[^\p{L}\p{M}\p{N}]+/gu, "");
const plain = (s: string) => simplify(s.normalize("NFKC").toLowerCase());

const artistKey = (name: string) => squash(plain(name));

function titleKey(title: string): string {
  return squash(
    plain(title)
      .replace(/[([]([^)\]]*)[)\]]/g, (all, part: string) => (isLabel(part) ? " " : all))
      .split(/\s[-–—]\s/)
      .filter((part, i) => i === 0 || !isLabel(part))
      .join(" - ")
      // "Song feat. Someone" without brackets, up to the next part of the title.
      .replace(/\s(?:feat|ft)\.\s.*?(?=\s-\s|\s?[([]|$)/, ""),
  );
}

/**
 * The same recording often has several ids (single, album, remaster), so songs
 * are matched on a cleaned-up title and first artist instead.
 * Live versions and remixes stay separate songs.
 */
export function songKey(id: string, title: string, firstArtist: string): string {
  const t = titleKey(title);
  const a = artistKey(firstArtist);
  return t && a ? `${t}|${a}` : id;
}

type Comparable = Pick<Song, "title" | "artists" | "isrc" | "durationMs">;
const SAME_LENGTH_MS = 3_000;
const EAST_ASIAN = /[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}]/u;

/**
 * Whether two songs from different services are the same one. Services disagree
 * on artist names (周杰伦 or Jay Chou) and their order, so when the first artists
 * differ, the length has to match too.
 */
export function isSameSong(a: Comparable, b: Comparable): boolean {
  if (a.isrc && a.isrc === b.isrc) return true;
  const title = titleKey(a.title);
  if (!title || title !== titleKey(b.title)) return false;
  const as = a.artists.split(", ").map(artistKey);
  const bs = b.artists.split(", ").map(artistKey);
  if (as[0] && as[0] === bs[0]) return true;
  if (!a.durationMs || !b.durationMs || Math.abs(a.durationMs - b.durationMs) > SAME_LENGTH_MS) return false;
  return as.some((x) => x && bs.includes(x)) || EAST_ASIAN.test(as[0] ?? "") !== EAST_ASIAN.test(bs[0] ?? "");
}

export function dedupe(songs: Song[]): Song[] {
  const byKey = new Map<string, Song>();
  for (const s of songs) if (!byKey.has(s.key)) byKey.set(s.key, s);
  return [...byKey.values()];
}

export type Library = Map<string, Song[]>;

/** Gives the same song the same key in everyone's playlist, whichever service it came from. */
export function unify(library: Library): Library {
  const byTitle = new Map<string, Song[]>();
  const settle = (song: Song): Song => {
    const title = titleKey(song.title);
    const known = byTitle.get(title) ?? [];
    const same = known.find((k) => k.key === song.key) ?? known.find((k) => isSameSong(k, song));
    const settled = same ? { ...song, key: same.key } : song;
    byTitle.set(title, [...known, settled]);
    return settled;
  };
  return new Map([...library].map(([id, songs]) => [id, dedupe(songs.map(settle))]));
}

export function ownersOf(library: Library, key: string): string[] {
  return [...library].filter(([, songs]) => songs.some((s) => s.key === key)).map(([id]) => id);
}

const SHARED_CHANCE = 0.25;

/**
 * Pick the next song. Players take turns being the source, so a 500-song
 * playlist doesn't drown out a 20-song one, and songs that several people
 * share come up more often than pure luck would allow.
 */
export function drawSong(
  library: Library,
  used: ReadonlySet<string>,
  appearances: ReadonlyMap<string, number>,
  rng: () => number,
): Song | null {
  const pick = <T>(list: T[]): T | undefined => list[Math.floor(rng() * list.length)];

  if (rng() < SHARED_CHANCE) {
    const seen = new Set<string>();
    const shared = new Map<string, Song>();
    for (const songs of library.values()) {
      for (const s of songs) {
        if (used.has(s.key)) continue;
        if (seen.has(s.key)) shared.set(s.key, s);
        seen.add(s.key);
      }
    }
    const song = pick([...shared.values()]);
    if (song) return song;
  }

  const fresh = [...library]
    .map(([id, songs]) => ({ count: appearances.get(id) ?? 0, songs: songs.filter((s) => !used.has(s.key)) }))
    .filter((p) => p.songs.length > 0);
  if (fresh.length === 0) return null;
  const fewest = Math.min(...fresh.map((p) => p.count));
  const source = pick(fresh.filter((p) => p.count === fewest));
  return (source && pick(source.songs)) ?? null;
}
