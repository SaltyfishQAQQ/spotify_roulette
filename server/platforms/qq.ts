import type { Song } from "../songs.ts";
import { changed, isSong, makeSong, MAX_SONGS, notFound, type Playlist, read } from "./fetch.ts";

const NAME = "QQ Music";

interface Track {
  mid?: string;
  name?: string;
  title?: string;
  interval?: number;
  singer?: { name?: string }[];
  album?: { pmid?: string; mid?: string };
}

/** QQ Music has no official API. This is what its own website uses for public playlists. */
export async function loadQq(id: string): Promise<Playlist> {
  const res = await read(NAME, "https://u.y.qq.com/cgi-bin/musicu.fcg", {
    method: "POST",
    body: JSON.stringify({
      comm: { ct: 24, cv: 0 },
      list: {
        module: "music.srfDissInfo.aiDissInfo",
        method: "uniform_get_Dissinfo",
        param: { disstid: Number(id), song_begin: 0, song_num: MAX_SONGS },
      },
    }),
  });
  const body = (await res.json().catch(() => null)) as {
    list?: { code?: number; data?: { code?: number; dirinfo?: { title?: string }; songlist?: Track[] } };
  } | null;
  const data = body?.list?.data;
  if (body?.list?.code !== 0 || !data) throw changed(NAME);
  // Private and deleted playlists come back without songs, and with an error code of their own.
  if (data.code !== 0 || !data.songlist?.length) throw notFound(NAME);
  return { name: data.dirinfo?.title || "Playlist", songs: data.songlist.map(toSong).filter(isSong) };
}

function toSong(t: Track): Song | null {
  if (!t.mid) return null;
  const cover = t.album?.pmid || t.album?.mid;
  return makeSong({
    id: `qq-${t.mid}`,
    title: t.title || t.name || "",
    artists: (t.singer ?? []).map((s) => s.name ?? ""),
    cover: cover && `https://y.gtimg.cn/music/photo_new/T002R500x500M000${cover}.jpg`,
    url: `https://y.qq.com/n/ryqq_v2/songDetail/${t.mid}`,
    durationMs: (t.interval ?? 0) * 1000,
  });
}
