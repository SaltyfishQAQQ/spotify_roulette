import { youtubeKey } from "../config.ts";
import { GameError } from "../room.ts";
import type { Song } from "../songs.ts";
import { isSong, makeSong, MAX_SONGS, notFound, type Playlist } from "./fetch.ts";

const NAME = "YouTube Music";
const API = "https://www.googleapis.com/youtube/v3";

interface Thumbnails {
  [size: string]: { url?: string } | undefined;
}
interface Item {
  snippet?: { title?: string; videoOwnerChannelTitle?: string; thumbnails?: Thumbnails; resourceId?: { videoId?: string } };
}

/** The official YouTube Data API. A 500-song playlist costs 21 of the 10,000 free units a day. */
export async function loadYoutube(id: string): Promise<Playlist> {
  if (!youtubeKey) throw new GameError("YouTube Music isn't set up on this server yet. Use another service for now.");
  const list = await get<{ items?: { snippet?: { title?: string } }[] }>("playlists", { part: "snippet", id });
  const name = list.items?.[0]?.snippet?.title;
  if (!name) throw notFound(NAME);

  const songs: Song[] = [];
  let pageToken = "";
  do {
    const page = await get<{ items?: Item[]; nextPageToken?: string }>("playlistItems", {
      part: "snippet",
      playlistId: id,
      maxResults: "50",
      ...(pageToken && { pageToken }),
    });
    const items = page.items ?? [];
    const ids = items.flatMap((i) => i.snippet?.resourceId?.videoId ?? []);
    const lengths = new Map<string, number>();
    if (ids.length) {
      const details = await get<{ items?: { id: string; contentDetails?: { duration?: string } }[] }>("videos", { part: "contentDetails", id: ids.join(",") });
      for (const v of details.items ?? []) lengths.set(v.id, toMs(v.contentDetails?.duration ?? ""));
    }
    songs.push(...items.map((i) => toSong(i, lengths)).filter(isSong));
    pageToken = page.nextPageToken ?? "";
  } while (pageToken && songs.length < MAX_SONGS);
  return { name, songs: songs.slice(0, MAX_SONGS) };
}

async function get<T>(path: string, query: Record<string, string>): Promise<T> {
  let res: Response;
  try {
    // The key goes in a header, so it can't end up in a logged address.
    res = await fetch(`${API}/${path}?${new URLSearchParams(query)}`, { headers: { "X-Goog-Api-Key": youtubeKey! }, signal: AbortSignal.timeout(10_000) });
  } catch {
    throw new GameError(`${NAME} isn't responding. Try again in a moment.`);
  }
  if (res.ok) return (await res.json()) as T;
  if (res.status === 404) throw notFound(NAME);
  const body = (await res.json().catch(() => ({}))) as { error?: { errors?: { reason?: string }[] } };
  const reason = body.error?.errors?.[0]?.reason;
  console.warn(`YouTube answered ${res.status} ${reason ?? ""}`);
  if (reason === "quotaExceeded") throw new GameError("The game has used up its YouTube requests for today. Use another service for now.");
  throw new GameError(`${NAME} didn't let the game read that playlist. Try another service for now.`);
}

/** "PT1H2M3S" to milliseconds. */
function toMs(duration: string): number {
  const [, h, m, s] = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(duration) ?? [];
  return (Number(h ?? 0) * 3600 + Number(m ?? 0) * 60 + Number(s ?? 0)) * 1000;
}

const NOISE = /\s*[([【][^)\]】]*(?:official|video|audio|lyrics?|visuali[sz]er|\bm\/?v\b|\bhd\b|\b4k\b|官方|歌詞|歌词)[^)\]】]*[)\]】]/gi;

/**
 * Songs on YouTube Music come from "Artist - Topic" channels with a clean title.
 * Ordinary videos are usually called "Artist - Title (Official Video)".
 */
export function readTitle(title: string, channel: string): { title: string; artist: string } {
  const topic = /^(.+) - Topic$/.exec(channel);
  if (topic) return { title, artist: topic[1]! };
  const plain = title.replace(NOISE, "").trim() || title;
  const split = /^(.+?)\s[-–—]\s(.+)$/.exec(plain);
  if (split) return { title: split[2]!, artist: split[1]! };
  return { title: plain, artist: channel.replace(/\s*(?:VEVO|Official(?: Channel)?)$/i, "") };
}

function toSong({ snippet: s }: Item, lengths: Map<string, number>): Song | null {
  const id = s?.resourceId?.videoId;
  // Deleted and private videos stay in the list, but have no channel.
  if (!id || !s?.title || !s.videoOwnerChannelTitle) return null;
  const { title, artist } = readTitle(s.title, s.videoOwnerChannelTitle);
  return makeSong({
    id: `youtube-${id}`,
    title,
    artists: [artist],
    cover: (s.thumbnails?.maxres ?? s.thumbnails?.medium ?? s.thumbnails?.default)?.url,
    url: `https://music.youtube.com/watch?v=${id}`,
    durationMs: lengths.get(id),
  });
}
