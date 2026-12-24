import { useSyncExternalStore } from "react";
import type { Clip } from "../../shared/types.ts";
import { clipReady, type Game, subscribe } from "./game.ts";

/** The sound contract. Screens only use what is exported here. */
export interface SoundState {
  /** The browser refused to play until the person taps something. Show a "Tap for sound" button that calls unlockSound(). */
  blocked: boolean;
  /** This round's clip couldn't be loaded on this device. */
  failed: boolean;
  muted: boolean;
}

/** Tell the server we're ready after this long even if the clip isn't, so one slow phone can't hold up the room. */
const LOAD_TIMEOUT_MS = 5_000;
const FADE_MS = 400;
/** Being this far off is better than the audible skip of fixing it. */
const MAX_DRIFT_S = 0.3;

const MUTED = "playlist-roulette-muted";
const STARTED = "playlist-roulette-clip-started";

/** localStorage and sessionStorage throw when the browser blocks them. */
function stored<T>(use: () => T): T | null {
  try {
    return use();
  } catch {
    return null;
  }
}

// State for the screens

let state: SoundState = { blocked: false, failed: false, muted: stored(() => localStorage.getItem(MUTED)) === "1" };
const watchers = new Set<() => void>();
function set(next: Partial<SoundState>) {
  if (Object.entries(next).every(([k, v]) => state[k as keyof SoundState] === v)) return;
  state = { ...state, ...next };
  for (const w of watchers) w();
}
const watch = (w: () => void) => {
  watchers.add(w);
  return () => watchers.delete(w);
};
export const useSound = (): SoundState => useSyncExternalStore(watch, () => state);

// The player

/**
 * One element for the whole visit. Safari's permission to play belongs to the
 * element, not the page: once a tap has played it, later clips can start on their own.
 */
const player = new Audio();
player.preload = "auto";
player.muted = state.muted;

/** The clip for the round on screen, and whether it is the element's current source. */
let clip: Clip | null = null;
let loaded = false;
/** Date.now() at which the clip was at 0:00, or null before the guessing starts. */
let startedAt: number | null = null;
let readyTimer: ReturnType<typeof setTimeout> | undefined;
let fadeTimer: ReturnType<typeof setInterval> | undefined;
let revealTimer: ReturnType<typeof setTimeout> | undefined;

/** "waiting" to load, "due" when the server should hear that we're ready, then "sent". */
let ready: "waiting" | "due" | "sent" = "waiting";
let connected = false;

const sameClip = (a: Clip | null, b: Clip | null) => a?.url === b?.url && a?.round === b?.round;

function follow({ view, phaseEndsAt, connected: online }: Game) {
  const reconnected = online && !connected;
  connected = online;
  const phase = view?.room.phase;
  const next = phase === "loading" || phase === "guessing" || phase === "reveal" ? (view?.clip ?? null) : null;

  if (!sameClip(next, clip)) {
    clip = next;
    loaded = false;
    startedAt = null;
    ready = "waiting";
    clearTimeout(readyTimer);
    clearTimeout(revealTimer);
    set({ failed: false });
    // A fade that is already running loads the new clip when it ends.
    if (!fadeTimer) fadeOut(loadClip);
  }
  if (!clip || !view) return;

  // After a reconnect the server only listens once we have our seat back, which the next update tells us.
  if (phase === "loading" && !reconnected) sendReady();

  if (phase === "guessing" && phaseEndsAt !== null) {
    // Updates only ever arrive late, so the earliest estimate is the best one.
    const estimate = phaseEndsAt - view.room.settings.clipSeconds * 1000;
    if (startedAt === null || estimate < startedAt) {
      startedAt = estimate;
      stored(() => sessionStorage.setItem(STARTED, JSON.stringify({ url: clip?.url, at: estimate })));
    }
    resume();
  } else if (phase === "reveal") {
    if (startedAt === null) {
      // Reloaded during the reveal: pick up where this tab was.
      const saved = stored(() => JSON.parse(sessionStorage.getItem(STARTED) ?? "null") as { url: string; at: number } | null);
      startedAt = saved?.url === clip.url ? saved.at : Date.now();
    }
    clearTimeout(revealTimer);
    if (phaseEndsAt !== null) revealTimer = setTimeout(fadeForNextRound, phaseEndsAt - Date.now() - FADE_MS);
    resume();
  }
}

function loadClip() {
  if (!clip || loaded) return;
  loaded = true;
  player.src = clip.url;
  player.load();
  clearTimeout(readyTimer);
  if (ready === "waiting") {
    readyTimer = setTimeout(() => {
      set({ failed: true });
      markReady();
    }, LOAD_TIMEOUT_MS);
  }
  resume();
}

function markReady() {
  clearTimeout(readyTimer);
  if (ready === "waiting") ready = "due";
  sendReady();
}

function sendReady() {
  if (ready !== "due" || !connected || !clip) return;
  ready = "sent";
  clipReady(clip.round);
}

/** Plays the clip from wherever everyone else is, if it should be playing and isn't. */
function resume() {
  if (!clip || !loaded || startedAt === null || fadeTimer) return;
  const position = Math.max(0, (Date.now() - startedAt) / 1000);
  if (position >= (player.duration || 30)) return;
  if (!player.paused) return catchUp();
  // Before the length is known this sets where the clip will start.
  if (position > MAX_DRIFT_S || player.currentTime > 0) player.currentTime = position;
  const playing = clip;
  player.play().then(
    () => set({ blocked: false }),
    (e: unknown) => {
      if (!sameClip(playing, clip)) return;
      // Someone who muted the game needn't be asked to turn the sound on. Unmuting is a tap anyway.
      if (e instanceof DOMException && e.name === "NotAllowedError") set({ blocked: !state.muted });
      // An AbortError only means that something newer replaced this attempt.
    },
  );
}

function catchUp() {
  if (startedAt === null || !loaded || fadeTimer || player.seeking) return;
  const position = Math.max(0, (Date.now() - startedAt) / 1000);
  if (Math.abs(player.currentTime - position) > MAX_DRIFT_S && position < player.duration) player.currentTime = position;
}

function fadeForNextRound() {
  if (fadeTimer) return;
  const ending = clip;
  fadeOut(() => {
    if (sameClip(ending, clip)) loaded = false; // Done with it, so nothing may start it again.
    else loadClip();
  });
}

/** Fades to silence, then stops. iPhones ignore volume changes, so there it just stops. */
function fadeOut(then: () => void) {
  clearInterval(fadeTimer);
  const finish = () => {
    clearInterval(fadeTimer);
    fadeTimer = undefined;
    player.pause();
    player.volume = 1;
    then();
  };
  // Browsers slow timers down in background tabs, which would drag the fade out.
  if (player.paused || document.hidden) return finish();
  const began = Date.now();
  fadeTimer = setInterval(() => {
    const left = 1 - (Date.now() - began) / FADE_MS;
    if (left <= 0) finish();
    else player.volume = left;
  }, 25);
}

player.addEventListener("canplaythrough", () => {
  if (!loaded) return;
  set({ failed: false });
  markReady();
});
player.addEventListener("suspend", () => {
  // Without a tap, iPhones stop before loading anything. Waiting longer won't help.
  if (loaded && player.readyState === 0) markReady();
});
player.addEventListener("error", () => {
  if (!loaded) return;
  set({ failed: true });
  markReady();
});
player.addEventListener("playing", () => {
  if (!loaded) return;
  set({ failed: false });
  catchUp();
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") resume();
});
window.addEventListener("pageshow", resume);

subscribe(follow);

// Controls

/** A tenth of a second of silence. */
const SILENCE = (() => {
  const samples = 800;
  const bytes = new Uint8Array(44 + samples).fill(128, 44);
  const view = new DataView(bytes.buffer);
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + samples, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, 8000, true);
  view.setUint32(28, 8000, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  text(36, "data");
  view.setUint32(40, samples, true);
  return `data:audio/wav;base64,${btoa(String.fromCharCode(...bytes))}`;
})();

/** Call directly inside a tap or click handler (create, join, start, "Tap for sound"), before any await. */
export function unlockSound(): void {
  resume();
  if (!player.paused) return;
  loaded = false;
  player.src = SILENCE;
  player
    .play()
    .then(() => set({ blocked: false }))
    .catch(() => {})
    // A clip may have arrived in the meantime, or been loading before.
    .finally(() => !fadeTimer && loadClip());
}

export function toggleMute(): void {
  const muted = !state.muted;
  player.muted = muted;
  stored(() => localStorage.setItem(MUTED, muted ? "1" : "0"));
  set({ muted, blocked: false });
  // This is a tap too, so use it to get the sound going.
  if (!muted) unlockSound();
}

// A second copy of this module would mean a second player, so start over instead.
import.meta.hot?.accept(() => location.reload());
