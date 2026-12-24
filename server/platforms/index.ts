import { loadPlaylist as loadSpotify } from "../spotify.ts";
import { dedupe } from "../songs.ts";
import { loadApple } from "./apple.ts";
import type { Playlist } from "./fetch.ts";
import type { PlaylistRef } from "./links.ts";
import { loadNetease } from "./netease.ts";
import { loadQq } from "./qq.ts";
import { loadYoutube } from "./youtube.ts";

function load({ platform, id, country }: PlaylistRef): Promise<Playlist> {
  switch (platform) {
    case "spotify": return loadSpotify(id);
    case "apple": return loadApple(id, country);
    case "youtube": return loadYoutube(id);
    case "netease": return loadNetease(id);
    case "qq": return loadQq(id);
  }
}

export async function loadPlaylist(ref: PlaylistRef): Promise<Playlist> {
  const { name, songs } = await load(ref);
  return { name, songs: dedupe(songs) };
}
