import type { Song } from "../songs.ts";
import { changed, isSong, makeSong, MAX_SONGS, type Playlist, read } from "./fetch.ts";

const NAME = "Apple Music";

interface Item {
  title?: string;
  artistName?: string;
  subtitleLinks?: { title?: string }[];
  duration?: number;
  artwork?: { dictionary?: { url?: string } };
  contentDescriptor?: { identifiers?: { storeAdamID?: string }; url?: string };
}
interface Page {
  data?: { sections?: { itemKind?: string; items?: Item[] }[] };
}

/** Apple's API needs a paid developer account, so this reads the data inside the public web page. */
export async function loadApple(id: string, country = "us"): Promise<Playlist> {
  const res = await read(NAME, `https://music.apple.com/${country}/playlist/${id}`);
  return parseApplePage(await res.text());
}

export function parseApplePage(html: string): Playlist {
  const json = /<script[^>]*id="serialized-server-data"[^>]*>([\s\S]*?)<\/script>/.exec(html)?.[1];
  try {
    const root = JSON.parse(json ?? "") as Page[] | { data?: Page[] };
    const sections = (Array.isArray(root) ? root : root.data)![0]!.data!.sections!;
    const header = sections.find((s) => s.itemKind === "containerDetailHeaderLockup")?.items?.[0];
    const items = sections.filter((s) => s.itemKind === "trackLockup").flatMap((s) => s.items ?? []);
    if (!header) throw new Error("no header");
    return { name: header.title ?? "Playlist", songs: items.slice(0, MAX_SONGS).map(toSong).filter(isSong) };
  } catch {
    throw changed(NAME);
  }
}

function toSong(t: Item): Song | null {
  const id = t.contentDescriptor?.identifiers?.storeAdamID;
  if (!id || !t.title) return null;
  const linked = (t.subtitleLinks ?? []).flatMap((l) => l.title ?? []);
  return makeSong({
    id: `apple-${id}`,
    title: t.title,
    artists: linked.length ? linked : [t.artistName ?? ""],
    cover: t.artwork?.dictionary?.url?.replace("{w}x{h}", "600x600").replace("{c}", "").replace("{f}", "jpg"),
    url: t.contentDescriptor?.url ?? `https://music.apple.com/song/${id}`,
    durationMs: t.duration,
  });
}
