import type { IncomingMessage } from "node:http";
import { isIPv6 } from "node:net";
import { join } from "node:path";

try {
  process.loadEnvFile(join(import.meta.dirname, "../.env"));
} catch {
  // No .env file. The values may come from the hosting service instead.
}

const clean = (v: string | undefined) => v?.trim() || null;

export const dev = process.argv.includes("--dev");
export const port = Number(process.env.PORT) || 3000;
/** Development stays on this computer. `npm start` accepts connections from other devices. */
export const bindHost = clean(process.env.HOST) ?? (dev ? "127.0.0.1" : "0.0.0.0");

const clientId = clean(process.env.SPOTIFY_CLIENT_ID);
const clientSecret = clean(process.env.SPOTIFY_CLIENT_SECRET);
export const spotifyApp = clientId && clientSecret ? { clientId, clientSecret } : null;

/** Optional. Without it, YouTube Music playlists are politely refused. */
export const youtubeKey = clean(process.env.YOUTUBE_API_KEY);

const clientIpHeader = clean(process.env.CLIENT_IP_HEADER)?.toLowerCase();

/**
 * Who is connecting, for rate limits. Behind a hosting service every connection
 * comes from its proxy, so CLIENT_IP_HEADER names the header where that proxy
 * puts the real address. Without it no header is believed: anyone can send one.
 */
export function clientIp(req: IncomingMessage): string {
  const header = clientIpHeader ? req.headers[clientIpHeader] : undefined;
  const ip = (typeof header === "string" && header.trim()) || req.socket.remoteAddress || "unknown";
  if (ip.startsWith("::ffff:") && ip.includes(".")) return ip.slice(7);
  if (!isIPv6(ip)) return ip;
  // One home gets a whole /64 of IPv6 addresses, so count it as one.
  const [head = "", tail] = ip.split("%")[0]!.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = tail === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(":") + "::/64";
}
