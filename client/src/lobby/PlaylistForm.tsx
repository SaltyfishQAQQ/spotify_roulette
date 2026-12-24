import { useEffect, useRef, useState, type FormEvent } from "react";
import type { PlayerInfo } from "../../../shared/types.ts";
import { submitPlaylist } from "../game.ts";
import { unlockSound } from "../sound.ts";
import { countOf } from "./text.ts";

export function PlaylistForm({ playlist, alone }: { playlist: PlayerInfo["playlist"]; alone: boolean }) {
  const [link, setLink] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const changeButton = useRef<HTMLButtonElement>(null);
  const editing = !playlist || changing || loading;

  // Swapping the form for the summary would otherwise drop keyboard focus.
  const wasEditing = useRef(editing);
  useEffect(() => {
    if (wasEditing.current === editing) return;
    wasEditing.current = editing;
    (editing ? field : changeButton).current?.focus({ preventScroll: true });
  }, [editing]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    unlockSound();
    if (loading) return;
    setError(null);
    if (!link.trim()) {
      setError("Paste a playlist link first.");
      field.current?.focus();
      return;
    }
    setLoading(true);
    const reply = await submitPlaylist(link.trim());
    setLoading(false);
    if (reply.ok) {
      setLink("");
      setChanging(false);
    } else {
      setError(reply.error);
      field.current?.focus();
    }
  }

  return (
    <section className="panel" aria-labelledby="playlist-title">
      <h2 id="playlist-title" className="text-xl font-semibold">
        Your playlist
      </h2>
      <div role="status">
        {!editing && (
          <div className="mt-3 leading-snug">
            <p className="line-clamp-2 break-words text-lg font-semibold">{playlist.name}</p>
            <p className="text-muted">{countOf(playlist.songs, "song")} loaded</p>
          </div>
        )}
      </div>
      {editing ? (
        <form onSubmit={submit} className="mt-3" noValidate>
          <label htmlFor="playlist-link" className="sr-only">
            Playlist link
          </label>
          <input
            ref={field}
            id="playlist-link"
            className="field"
            type="text"
            inputMode="url"
            value={link}
            onChange={(e) => setLink(e.target.value)}
            placeholder="Paste a playlist link"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            readOnly={loading}
            aria-invalid={error !== null}
            aria-describedby={error ? "playlist-error playlist-hint" : "playlist-hint"}
          />
          {error && (
            <p id="playlist-error" role="alert" className="mt-2 font-semibold text-wrong">
              {error}
            </p>
          )}
          <p id="playlist-hint" className="mt-2 leading-snug text-muted">
            From Spotify, Apple Music, YouTube Music, QQ Music or NetEase. It must be public, and not one made by Spotify.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {/* Green only while this is the next step: after inviting someone, before starting. */}
            <button className={playlist || alone ? "btn-quiet min-h-12" : "btn"} disabled={loading}>
              {loading ? "Loading songs…" : "Use this playlist"}
            </button>
            {playlist && !loading && (
              <button
                type="button"
                className="min-h-11 px-3 text-muted hover:text-text"
                onClick={() => {
                  setChanging(false);
                  setError(null);
                  setLink("");
                }}
              >
                Cancel
              </button>
            )}
          </div>
        </form>
      ) : (
        <button ref={changeButton} type="button" className="btn-quiet mt-4" onClick={() => setChanging(true)}>
          Change playlist
        </button>
      )}
    </section>
  );
}
