import { existsSync } from "node:fs";
import { join, sep } from "node:path";
import fastifyStatic from "@fastify/static";
import Fastify from "fastify";
import { bindHost, dev, port, spotifyApp } from "./config.ts";
import { attachLive } from "./live.ts";

const app = Fastify({ logger: { level: "warn" } });

app.get("/healthz", async () => ({ ok: true }));
const io = attachLive(app.server);

if (dev) {
  const { createServer } = await import("vite");
  const vite = await createServer({
    configFile: "vite.config.ts",
    server: { middlewareMode: true, hmr: { server: app.server } },
  });
  app.setNotFoundHandler((req, reply) => {
    reply.hijack();
    vite.middlewares(req.raw, reply.raw);
  });
} else {
  const root = join(import.meta.dirname, "../dist");
  if (!existsSync(join(root, "index.html"))) throw new Error("Run `npm run build` first.");

  const headers = {
    "Content-Security-Policy": [
      "default-src 'self'",
      // Album covers from each music service, and small images that Vite inlines.
      "img-src 'self' data: https://*.scdn.co https://*.spotifycdn.com https://*.mzstatic.com https://*.ytimg.com https://*.music.126.net https://y.gtimg.cn",
      "media-src 'self' data: https://*.dzcdn.net", // The silent unlock clip and Deezer's previews.
      "font-src 'self' data:", // Vite inlines very small font files.
      "style-src 'self'",
      "style-src-attr 'unsafe-inline'",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join("; "),
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "same-origin", // Room codes in invite links stay here.
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "X-Robots-Tag": "noindex",
  };
  app.addHook("onRequest", async (_req, reply) => {
    reply.headers(headers);
  });

  const assets = join(root, "assets") + sep;
  await app.register(fastifyStatic, {
    root,
    cacheControl: false,
    // Built files have a hash in their name. Everything else is checked for a new version each time.
    setHeaders: (reply, path) => {
      void reply.header("Cache-Control", path.startsWith(assets) ? "public, max-age=31536000, immutable" : "no-cache");
    },
  });
  // Any other address opens the game, but a missing file or endpoint stays an error.
  app.setNotFoundHandler((req, reply) =>
    ["GET", "HEAD"].includes(req.method) && !/^\/(api|socket\.io|assets)(\/|\?|$)/.test(req.url)
      ? reply.sendFile("index.html")
      : reply.code(404).send({ error: "Not found" }),
  );

  const stop = () => {
    setTimeout(() => process.exit(0), 5_000).unref(); // Don't wait forever for a slow connection.
    // Closing the engine, not the sockets, lets browsers reconnect by themselves to the next server.
    io.engine.close();
    void app.close().finally(() => process.exit(0));
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}

await app.listen({ port, host: bindHost });
console.log(`Playlist Roulette is running at http://127.0.0.1:${port}`);
if (!spotifyApp) console.log("No Spotify app set up yet: copy .env.example to .env and fill it in.");
