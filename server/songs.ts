import type { SongInfo } from "../shared/types.ts";

export interface Song extends SongInfo {
  id: string;
  isrc: string | null;
  /** Songs with the same key count as the same song, even from different albums. */
  key: string;
}

const CREDIT = /^(?:feat|ft|featuring|with|prod)\b/;
const SOUNDTRACK = /^from (?:["“‘'«]|.*\b(?:movie|film|motion picture|soundtrack|series|album)\b)/;
const SAME_VERSION = /^(?:(?:explicit|clean|single|album) (?:ver\.?|version)|explicit|clean|radio edit)$/;
const OTHER_VERSION = /\b(?:live|remix|mix|acoustic|demo|instrumental|unplugged|version|ver)\b/;

/** Whether a "(…)" or " - …" part of a title only describes the release, not a different song. */
function isLabel(part: string): boolean {
  const p = part.trim();
  if (/\bremaster(?:ed)?\b/.test(p)) return !OTHER_VERSION.test(p.replace(/\bremaster(?:ed)? ver(?:sion|\.)?/, ""));
  return CREDIT.test(p) || SOUNDTRACK.test(p) || SAME_VERSION.test(p);
}

/**
 * The same recording often has several Spotify ids (single, album, remaster),
 * so songs are matched on a cleaned-up title and first artist instead.
 * Live versions and remixes stay separate songs.
 */
export function songKey(id: string, title: string, firstArtist: string): string {
  const base = title
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[([]([^)\]]*)[)\]]/g, (all, part: string) => (isLabel(part) ? " " : all))
    .split(/\s[-–—]\s/)
    .filter((part, i) => i === 0 || !isLabel(part))
    .join(" - ")
    // "Song feat. Someone" without brackets, up to the next part of the title.
    .replace(/\s(?:feat|ft)\.\s.*?(?=\s-\s|\s?[([]|$)/, "");
  // Marks (\p{M}) are vowels in scripts like Hindi and Thai.
  const squash = (s: string) => s.replace(/[^\p{L}\p{M}\p{N}]+/gu, "");
  const t = squash(base);
  const a = squash(firstArtist.normalize("NFKC").toLowerCase());
  return t && a ? `${t}|${a}` : id;
}

export function dedupe(songs: Song[]): Song[] {
  const byKey = new Map<string, Song>();
  for (const s of songs) if (!byKey.has(s.key)) byKey.set(s.key, s);
  return [...byKey.values()];
}

export type Library = Map<string, Song[]>;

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
