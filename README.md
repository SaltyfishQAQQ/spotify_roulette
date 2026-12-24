# Playlist Roulette

A party game for 2 to 12 friends, each on their own device. Everyone brings a public playlist from Spotify, Apple Music, YouTube Music, QQ Music or NetEase Cloud Music, and one room can mix them. A song from one of them plays for everyone at the same time, and you guess whose playlist it is on.

This is a private hobby project. It is not affiliated with, endorsed by or sponsored by Deezer or any of the music services.

## Run it on your computer

You need Node 22.12 or newer.

1. Run `npm install`.
2. Create an app in the [Spotify developer dashboard](https://developer.spotify.com/dashboard).
3. Copy `.env.example` to `.env` and fill in `SPOTIFY_CLIENT_ID` and `SPOTIFY_CLIENT_SECRET`. Never commit `.env`.
4. Run `npm run dev` and open http://127.0.0.1:3000.

The server uses the app's own credentials to read public playlists. Players never sign in to Spotify, and the game doesn't use a redirect URI. If the dashboard asks for one, `http://127.0.0.1:3000` will do.

To try the game alone, open it in two tabs. Each tab is its own player.

## How a game works

1. One person starts a room and shares the link, the QR code or the four-letter code.
2. Everyone pastes a link to a playlist. It has to be public, and not one made by Spotify. The first 500 entries are used.
3. The host picks the number of rounds, the seconds per song, and whether the title and cover show while people guess.
4. Each round plays a clip. Tap everyone whose playlist has the song, then lock in your answer.
5. Each right person is worth 100 points and each wrong one costs 75, but a round never goes below zero. A perfect, locked-in answer earns up to 100 more for speed.
6. After the last round come the final scores and awards.

The host is whoever joined first and is still connected. People can only join while the room is in the lobby. A reload or a dropped connection keeps your seat.

The sound is a 30-second preview from Deezer, played by each player's own browser. Songs without a preview are skipped.

## Music services

| Service | How it is read | Needs |
| --- | --- | --- |
| Spotify | Official API | The Spotify app above |
| YouTube Music | Official YouTube Data API | `YOUTUBE_API_KEY` |
| Apple Music | The data inside the public web page | Nothing |
| QQ Music, NetEase | What their own websites use | Nothing |

The last two rows are unofficial, so they can stop working when a service changes its site or refuses the server. Players then see a message, and the other services keep working.

For YouTube Music, create a project in the [Google Cloud console](https://console.cloud.google.com/apis/library/youtube.googleapis.com), enable "YouTube Data API v3", create an API key and restrict it to that API. The free daily quota covers hundreds of playlists.

The same song on two services counts as one song. Titles and artists are compared after converting traditional Chinese to simplified, and when the artist's name differs (周杰伦 and Jay Chou) the length has to match. Songs from other services are looked up on Spotify to find their preview.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Runs the game with live reload, on this computer only |
| `npm run build` | Builds the site into `dist/` |
| `npm start` | Serves the last build and the live rooms, so build first |
| `npm test` | Runs the tests |
| `npm run typecheck` | Checks the types |

## Where things are

- `shared/types.ts`: every message between the server and the browsers
- `server/index.ts`: the web server, security headers and shutdown
- `server/config.ts`: environment variables
- `server/live.ts`: Socket.IO connections and the list of rooms
- `server/limits.ts`: the rate limiter
- `server/room.ts`: the rules of one game, with `scoring.ts` and `songs.ts`
- `server/platforms/`: recognises playlist links and reads each service, with `server/spotify.ts` for Spotify
- `server/clips.ts`: finds the Deezer previews
- `client/src/game.ts`: the browser's connection to the server
- `client/src/sound.ts`: plays the clips
- `client/src/App.tsx`: picks the screen: `Home`, `Lobby`, `Round` or `Finished`

## Environment variables

| Name | Needed | Meaning |
| --- | --- | --- |
| `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET` | Yes | Your Spotify app |
| `YOUTUBE_API_KEY` | No | Lets players use YouTube Music playlists |
| `PORT` | No | Port to listen on, 3000 by default |
| `HOST` | No | Address to listen on. By default `npm run dev` uses `127.0.0.1` and `npm start` uses `0.0.0.0` |
| `CLIENT_IP_HEADER` | When hosted behind a proxy | The header where your host's proxy puts the visitor's address, such as `fly-client-ip`. Without it, all players count as one visitor and share the rate limits. Only use one that the proxy always overwrites |

## Hosting

- Run exactly one instance, always on, with WebSockets. Rooms live in memory, so a restart or a new version ends every game.
- Set the two Spotify variables as secrets in the hosting service. Don't upload `.env`.
- Use the `Dockerfile`, or run `npm ci --include=dev && npm run build` and then `npm start`.
- Behind a proxy, set `CLIENT_IP_HEADER`.
- Serve it over https. The proxy has to pass on the original `Host` header, because connections from other sites are refused.
- `/healthz` answers `{"ok":true}` for health checks.

### On Render

`render.yaml` holds all the settings, on the free plan.

1. Open [Deploy to Render](https://render.com/deploy?repo=https://github.com/SaltyfishQAQQ/spotify_roulette), or choose New, then Blueprint, in the Render dashboard and connect this repository.
2. Enter `SPOTIFY_CLIENT_ID` and `SPOTIFY_CLIENT_SECRET` when Render asks for them, and deploy. For YouTube Music, add `YOUTUBE_API_KEY` on the service's Environment page.

The free plan sleeps after 15 minutes without visitors, and the next visit takes about a minute to wake it. New commits don't go live by themselves, because a deploy ends running games: use Manual Deploy on the service's page.
