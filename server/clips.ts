import { type Song, songKey } from "./songs.ts";

// Together these keep the longest possible lookup under six seconds.
const ISRC_TIMEOUT_MS = 2_500;
const SEARCH_TIMEOUT_MS = 3_000;

/** Albums whose tracks are often a different recording under the plain title. */
const OTHER_VERSION = /\b(?:live|karaoke|tribute|instrumentals?|covers?)\b/i;

/** The parts of a Deezer track used here. It is someone else's JSON, so nothing is certain. */
interface Track {
  title?: unknown;
  artist?: { name?: unknown };
  album?: { title?: unknown };
  preview?: unknown;
}

/**
 * Finds a 30-second preview of a song that any browser can play, or null.
 * Previews come from Deezer. Don't cache them: its links stop working after 15 minutes.
 */
export async function findClip(song: Song): Promise<string | null> {
  return (await byIsrc(song)) ?? (await bySearch(song));
}

/** An ISRC names one exact recording, so there is no title to compare. */
async function byIsrc(song: Song): Promise<string | null> {
  if (!song.isrc) return null;
  const track = await deezer<Track>(`/track/isrc:${encodeURIComponent(song.isrc)}`, ISRC_TIMEOUT_MS);
  return previewUrl(track?.preview);
}

async function bySearch(song: Song): Promise<string | null> {
  // Search does better without "(feat. …)" and "- Remastered". The results are compared in full.
  const plain = song.title.replace(/\s*[([][^)\]]*[)\]]/g, "").replace(/\s-\s.*$/, "").trim();
  // Deezer's artist:"…" track:"…" form misses songs that this plain form finds.
  const q = `${song.artists.split(", ")[0]} ${plain || song.title}`;
  const found = await deezer<{ data?: unknown }>(`/search?${new URLSearchParams({ q, limit: "25" })}`, SEARCH_TIMEOUT_MS);
  if (!Array.isArray(found?.data)) return null;
  for (const track of found.data as (Track | null)[]) {
    const url = previewUrl(track?.preview);
    if (track && url && isSameSong(song, track)) return url;
  }
  return null;
}

function isSameSong(song: Song, { title, artist, album }: Track): boolean {
  if (typeof title !== "string" || typeof artist?.name !== "string") return false;
  if (OTHER_VERSION.test(String(album?.title ?? "")) && !OTHER_VERSION.test(song.title)) return false;
  return songKey("", title, artist.name) === song.key;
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
