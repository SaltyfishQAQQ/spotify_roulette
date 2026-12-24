import type { Song } from "../songs.ts";
import { changed, isSong, makeSong, MAX_SONGS, notFound, type Playlist, read } from "./fetch.ts";

const NAME = "NetEase";
const BATCH = 250;

interface Track {
  id: number;
  name?: string | null;
  ar?: { name?: string | null }[];
  al?: { picUrl?: string | null };
  dt?: number;
}

/** NetEase has no official API. This is what its own website uses for public playlists. */
export async function loadNetease(id: string): Promise<Playlist> {
  const res = await read(NAME, `https://music.163.com/api/v6/playlist/detail?id=${id}&n=0`);
  const body = (await res.json().catch(() => null)) as { code?: number; playlist?: { name?: string; trackIds?: { id: number }[] } } | null;
  if (body?.code === 401 || body?.code === 404) throw notFound(NAME);
  if (body?.code !== 200 || !Array.isArray(body.playlist?.trackIds)) {
    console.warn(`NetEase answered with code ${body?.code}`);
    throw changed(NAME);
  }
  const ids = body.playlist.trackIds.slice(0, MAX_SONGS).map((t) => ({ id: t.id }));
  const songs: (Song | null)[] = [];
  // The playlist itself only carries the first few songs in full.
  for (let i = 0; i < ids.length; i += BATCH) {
    const page = await read(NAME, "https://music.163.com/api/v3/song/detail", {
      method: "POST",
      body: new URLSearchParams({ c: JSON.stringify(ids.slice(i, i + BATCH)) }),
    });
    const { songs: tracks } = (await page.json().catch(() => ({}))) as { songs?: Track[] };
    if (!Array.isArray(tracks)) throw changed(NAME);
    songs.push(...tracks.map(toSong));
  }
  return { name: body.playlist.name ?? "Playlist", songs: songs.filter(isSong) };
}

function toSong(t: Track): Song | null {
  return makeSong({
    id: `netease-${t.id}`,
    title: t.name ?? "",
    artists: (t.ar ?? []).map((a) => a.name ?? ""),
    cover: t.al?.picUrl && `${t.al.picUrl}?param=600y600`,
    url: `https://music.163.com/song?id=${t.id}`,
    durationMs: t.dt,
  });
}
