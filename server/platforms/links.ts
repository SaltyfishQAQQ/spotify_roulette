export type Platform = "spotify" | "apple" | "youtube" | "netease" | "qq";

export interface PlaylistRef {
  platform: Platform;
  id: string;
  /** Apple Music only: the country whose catalogue the link is for. */
  country?: string;
}

/** Hosts whose short links lead to a playlist. Nothing else is ever followed. */
const SHORT = /^(?:163cn\.tv|c\d*\.y\.qq\.com)$/;
const NUMBER = /^\d{1,20}$/;

/** Every web address in a message. Phones often share "Listen to this: https://…". */
function addresses(text: string): URL[] {
  const found = text.matchAll(/(?<![\w./@-])(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}\/[\w\-./~%?&=#+:!*]*/gi);
  return [...found].flatMap(([raw]) => {
    const address = /^https?:/i.test(raw) ? raw : `https://${raw}`;
    return URL.canParse(address) ? [new URL(address)] : [];
  });
}

function read(url: URL): PlaylistRef | null {
  // NetEase's website keeps the real address behind a "#".
  const page = url.hash.startsWith("#/") ? new URL(url.hash.slice(1), url) : url;
  const path = page.pathname;
  const query = page.searchParams;
  switch (url.hostname) {
    case "open.spotify.com": {
      const id = /^\/(?:intl-[a-z-]+\/)?playlist\/([A-Za-z0-9]{22})\/?$/i.exec(path)?.[1];
      return id ? { platform: "spotify", id } : null;
    }
    case "music.apple.com": {
      const m = /^(?:\/([a-z]{2}))?\/playlist\/(?:[^/]+\/)?(pl\.[\w-]+)\/?$/i.exec(path);
      return m ? { platform: "apple", id: m[2]!, country: m[1]?.toLowerCase() } : null;
    }
    case "music.youtube.com":
    case "www.youtube.com":
    case "m.youtube.com":
    case "youtube.com": {
      const id = query.get("list") ?? "";
      return /^[\w-]{10,80}$/.test(id) ? { platform: "youtube", id } : null;
    }
    case "music.163.com":
    case "y.music.163.com": {
      const id = /\/playlist\/(\d+)/.exec(path)?.[1] ?? (/\/playlist\/?$/.test(path) ? query.get("id") : null) ?? "";
      return NUMBER.test(id) ? { platform: "netease", id } : null;
    }
    case "y.qq.com":
    case "i.y.qq.com": {
      const id = /\/(?:playlist|playsquare)\/(\d+)(?:\.html)?\/?$/.exec(path)?.[1] ?? (/\/(?:taoge|playlist)(?:\.html)?$/.test(path) ? query.get("id") : null) ?? "";
      return NUMBER.test(id) ? { platform: "qq", id } : null;
    }
    default:
      return null;
  }
}

export function parsePlaylistLink(text: string): PlaylistRef | null {
  const uri = /^\s*spotify:playlist:([A-Za-z0-9]{22})\s*$/.exec(text);
  if (uri) return { platform: "spotify", id: uri[1]! };
  for (const url of addresses(text)) {
    const ref = read(url);
    if (ref) return ref;
  }
  return null;
}

/** Like parsePlaylistLink, but also follows the short links that the NetEase and QQ Music apps share. */
export async function findPlaylist(text: string): Promise<PlaylistRef | null> {
  const direct = parsePlaylistLink(text);
  if (direct) return direct;
  let url = addresses(text).find((u) => SHORT.test(u.hostname));
  for (let hop = 0; url && hop < 4; hop++) {
    if (!SHORT.test(url.hostname)) return null;
    url.protocol = "https:";
    const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(6_000) }).catch(() => null);
    const next = res?.headers.get("location");
    if (!next || !URL.canParse(next, url)) return null;
    url = new URL(next, url);
    const ref = read(url);
    if (ref) return ref;
  }
  return null;
}
