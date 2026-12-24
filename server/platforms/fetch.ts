import { GameError } from "../room.ts";
import { type Song, songKey } from "../songs.ts";

export const MAX_SONGS = 500;

export interface Playlist {
  name: string;
  songs: Song[];
}

/** Says honestly who is asking. If a service refuses, the player is told so. */
const AGENT = "PlaylistRoulette/1.0 (+https://github.com/SaltyfishQAQQ/spotify_roulette)";

/** A page from a music service, or an error that names the service. */
export async function read(service: string, url: string | URL, init: RequestInit = {}): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(10_000), ...init, headers: { "User-Agent": AGENT, ...init.headers } });
  } catch {
    throw new GameError(`${service} isn't responding. Try again in a moment.`);
  }
  if (res.status === 404) throw notFound(service);
  if (!res.ok) {
    console.warn(`${service} answered ${res.status}`);
    throw new GameError(`${service} didn't let the game read that playlist. Try again later, or use another service.`);
  }
  return res;
}

export const notFound = (service: string) => new GameError(`${service} can't open that playlist. Check that it's public.`);

/** For when a service answers with something this code doesn't understand. */
export const changed = (service: string) => new GameError(`The game couldn't read that ${service} playlist. Try another service for now.`);

export function makeSong(s: { id: string; title: string; artists: string[]; cover?: string | null; url: string; durationMs?: number | null }): Song | null {
  const artists = s.artists.filter(Boolean);
  if (!s.title.trim() || artists.length === 0) return null;
  return {
    id: s.id,
    title: s.title,
    artists: artists.join(", "),
    cover: s.cover?.replace(/^http:/, "https:") || null,
    url: s.url,
    isrc: null,
    durationMs: s.durationMs || null,
    key: songKey(s.id, s.title, artists[0]!),
  };
}

export const isSong = (s: Song | null): s is Song => s !== null;
