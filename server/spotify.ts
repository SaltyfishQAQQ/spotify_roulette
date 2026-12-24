import { spotifyApp } from "./config.ts";
import { GameError } from "./room.ts";
import { dedupe, isSameSong, type Song, songKey } from "./songs.ts";

const API = "https://api.spotify.com/v1";
const MAX_SONGS = 500;
const PAGE = 100;

let cached: { token: string; expiresAt: number } | null = null;
let requesting: Promise<string> | null = null;

/** The app's own token. It reads public playlists, so players never sign in. */
function appToken(): Promise<string> {
  if (cached && cached.expiresAt - Date.now() > 60_000) return Promise.resolve(cached.token);
  requesting ??= requestToken().finally(() => {
    requesting = null;
  });
  return requesting;
}

async function requestToken(): Promise<string> {
  if (!spotifyApp) throw new GameError("This server has no Spotify app set up yet.");
  const res = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: { Authorization: `Basic ${Buffer.from(`${spotifyApp.clientId}:${spotifyApp.clientSecret}`).toString("base64")}` },
    body: new URLSearchParams({ grant_type: "client_credentials" }),
    signal: AbortSignal.timeout(10_000),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (json.error === "invalid_client") throw new GameError("Spotify rejected this app's Client ID or Secret.");
  if (!res.ok) throw new GameError("Spotify isn't responding. Try again in a moment.");
  cached = { token: String(json.access_token), expiresAt: Date.now() + Number(json.expires_in) * 1000 };
  return cached.token;
}

async function get<T>(path: string, timeoutMs = 10_000): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${API}${path}`, {
      headers: { Authorization: `Bearer ${await appToken()}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.ok) return (await res.json()) as T;
    if (res.status === 429) {
      const body = (await res.json().catch(() => ({}))) as { error?: { reason?: string } };
      const wait = Number(res.headers.get("Retry-After")) || 1;
      if (body.error?.reason !== "QUOTA_EXCEEDED" && attempt < 3 && wait <= 5) {
        await new Promise((r) => setTimeout(r, wait * 1000));
        continue;
      }
      throw new GameError("Spotify is limiting this app right now. Try again later.");
    }
    if (res.status === 401 && attempt === 0) {
      cached = null;
      continue;
    }
    if (res.status === 403) throw new GameError("Spotify won't let this app read that. Is the playlist public?");
    if (res.status === 404) throw new GameError("Spotify can't open that playlist. It has to be public, and made by a person instead of Spotify.");
    throw new GameError("Spotify had a problem. Try again.");
  }
}

interface ApiTrack {
  id: string | null;
  type?: string;
  name: string;
  is_local?: boolean;
  is_playable?: boolean;
  duration_ms?: number;
  external_ids?: { isrc?: string };
  artists: { name: string }[];
  album?: { images?: { url: string; width: number | null }[] };
}
interface ApiItem {
  is_local?: boolean;
  item?: ApiTrack | null;
}

export function toSong(entry: ApiItem | null): Song | null {
  const t = entry?.item;
  if (!t?.id || !t.name || entry?.is_local || t.is_local || t.is_playable === false || (t.type && t.type !== "track")) return null;
  const images = t.album?.images ?? [];
  return {
    id: t.id,
    title: t.name,
    artists: t.artists.map((a) => a.name).join(", "),
    cover: images[0]?.url ?? null,
    url: `https://open.spotify.com/track/${t.id}`,
    isrc: t.external_ids?.isrc ?? null,
    durationMs: t.duration_ms ?? null,
    key: songKey(t.id, t.name, t.artists[0]?.name ?? ""),
  };
}

export async function loadPlaylist(id: string): Promise<{ name: string; songs: Song[] }> {
  const { name } = await get<{ name: string }>(`/playlists/${id}?fields=name`);
  const songs: Song[] = [];
  const fields = "total,items(is_local,item(id,type,name,is_local,is_playable,duration_ms,external_ids(isrc),artists(name),album(images)))";
  for (let offset = 0; offset < MAX_SONGS; offset += PAGE) {
    const q = new URLSearchParams({ limit: String(PAGE), offset: String(offset), fields });
    const page = await get<{ total: number; items: (ApiItem | null)[] }>(`/playlists/${id}/items?${q}`);
    for (const entry of page.items) {
      const song = toSong(entry);
      if (song) songs.push(song);
    }
    if (offset + PAGE >= page.total) break;
  }
  return { name, songs: dedupe(songs) };
}

/**
 * The same song in Spotify's catalogue, best match first. It knows Chinese artists
 * under both their names, and gives songs from other services an ISRC.
 */
export async function findOnSpotify(song: Song, query: string, timeoutMs: number): Promise<Song[]> {
  const q = new URLSearchParams({ q: query, type: "track", limit: "5", market: "US" });
  const { tracks } = await get<{ tracks?: { items?: (ApiTrack | null)[] } }>(`/search?${q}`, timeoutMs);
  return (tracks?.items ?? []).map((item) => toSong({ item })).filter((s) => s !== null && isSameSong(song, s)) as Song[];
}
