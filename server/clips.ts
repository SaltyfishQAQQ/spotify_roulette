import type { SongInfo } from "../shared/types.ts";
import { isSameSong, type Song } from "./songs.ts";
import { findOnSpotify } from "./spotify.ts";

const ISRC_TIMEOUT_MS = 2_500;
const SEARCH_TIMEOUT_MS = 3_000;

export interface Found {
  url: string;
  /** How to show the song, when its own service writes it differently from the others. */
  info?: SongInfo;
}

/** Albums whose tracks are often a different recording under the plain title. */
const OTHER_VERSION = /\b(?:live|karaoke|tribute|instrumentals?|covers?)\b/i;

/** The parts of a Deezer track used here. It is someone else's JSON, so nothing is certain. */
interface Track {
  title?: unknown;
  artist?: { name?: unknown };
  album?: { title?: unknown };
  preview?: unknown;
  duration?: unknown;
}

/**
 * Finds a 30-second preview of a song that any browser can play, or null.
 * Previews come from Deezer. Don't cache them: its links stop working after 15 minutes.
 */
export async function findClip(song: Song): Promise<Found | null> {
  if (song.isrc) {
    const url = (await byIsrc(song)) ?? (await bySearch(song));
    return url ? { url } : null;
  }
  // From another service. Spotify's catalogue gives it an ISRC, and showing its version
  // of the title keeps 周杰伦 instead of Jay Chou from giving away who uses which service.
  const matches = await findOnSpotify(song, searchText(song), SEARCH_TIMEOUT_MS).catch(() => []);
  const info = matches[0] && { title: matches[0].title, artists: matches[0].artists, cover: matches[0].cover, url: matches[0].url };
  for (const match of matches.slice(0, 2)) {
    const url = await byIsrc(match);
    if (url) return { url, info };
  }
  const url = await bySearch(song);
  return url ? { url, info } : null;
}

/** Search does better without "(feat. …)" and "- Remastered". The results are compared in full. */
function searchText(song: Song): string {
  const title = song.title.normalize("NFKC").replace(/\s*[([][^)\]]*[)\]]/g, "").replace(/\s-\s.*$/, "").trim();
  return `${song.artists.split(", ")[0]} ${title || song.title}`;
}

/** An ISRC names one exact recording, so there is no title to compare. */
async function byIsrc(song: Song): Promise<string | null> {
  if (!song.isrc) return null;
  const track = await deezer<Track>(`/track/isrc:${encodeURIComponent(song.isrc)}`, ISRC_TIMEOUT_MS);
  return previewUrl(track?.preview);
}

async function bySearch(song: Song): Promise<string | null> {
  // Deezer's artist:"…" track:"…" form misses songs that this plain form finds.
  const q = searchText(song);
  const found = await deezer<{ data?: unknown }>(`/search?${new URLSearchParams({ q, limit: "25" })}`, SEARCH_TIMEOUT_MS);
  if (!Array.isArray(found?.data)) return null;
  for (const track of found.data as (Track | null)[]) {
    const url = previewUrl(track?.preview);
    if (track && url && matches(song, track)) return url;
  }
  return null;
}

function matches(song: Song, { title, artist, album, duration }: Track): boolean {
  if (typeof title !== "string" || typeof artist?.name !== "string") return false;
  if (OTHER_VERSION.test(String(album?.title ?? "")) && !OTHER_VERSION.test(song.title)) return false;
  const durationMs = typeof duration === "number" ? duration * 1000 : null;
  return isSameSong(song, { title, artists: artist.name, isrc: null, durationMs });
}

/** Only links to Deezer's own file servers are passed on to players. */
function previewUrl(value: unknown): string | null {
  if (typeof value !== "string" || !URL.canParse(value)) return null;
  const { protocol, hostname } = new URL(value);
  return protocol === "https:" && hostname.endsWith(".dzcdn.net") ? value : null;
}

/** Null on any failure. Deezer reports errors, including its request limit, inside a normal reply. */
async function deezer<T>(path: string, timeoutMs: number): Promise<T | null> {
  try {
    const res = await fetch(`https://api.deezer.com${path}`, { signal: AbortSignal.timeout(timeoutMs) });
    const json = res.ok ? ((await res.json()) as (T & { error?: unknown }) | null) : null;
    return json?.error ? null : json;
  } catch {
    return null;
  }
}
