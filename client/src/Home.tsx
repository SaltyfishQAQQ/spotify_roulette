import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { MAX_NAME } from "../../shared/types.ts";
import { createRoom, joinRoom } from "./game.ts";
import { unlockSound } from "./sound.ts";
import { Wheel } from "./Wheel.tsx";

const NAME_KEY = "playlist-roulette-name";
const CODE_LENGTH = 4;
/** Stand-in players, so the wheel has colours before anyone has joined. */
const SAMPLE = Array.from({ length: 6 }, (_, color) => ({ id: String(color), color }));

function savedName() {
  try {
    return localStorage.getItem(NAME_KEY) ?? "";
  } catch {
    return "";
  }
}

/** Accepts a typed code or a whole invite link. */
function cleanCode(text: string) {
  const fromLink = /[?&]room=([a-z]+)/i.exec(text)?.[1];
  return (fromLink ?? text).replace(/[^a-z]/gi, "").slice(0, CODE_LENGTH).toUpperCase();
}

const invitedTo = () => cleanCode(new URLSearchParams(location.search).get("room") ?? "");

export function Home({ notice }: { notice: string | null }) {
  const [name, setName] = useState(savedName);
  const [code, setCode] = useState(invitedTo);
  const [invited] = useState(() => invitedTo().length === CODE_LENGTH);
  const [busy, setBusy] = useState<"join" | "create" | null>(null);
  /** Undefined until the person tries something, so the notice shows first. */
  const [error, setError] = useState<string | null>();
  const nameField = useRef<HTMLInputElement>(null);
  const codeField = useRef<HTMLInputElement>(null);

  async function enter(how: "join" | "create") {
    unlockSound(); // Has to run inside the tap itself, before anything async.
    if (busy) return;
    if (!name.trim()) {
      setError("Enter a name first.");
      nameField.current?.focus();
      return;
    }
    if (how === "join" && code.length < CODE_LENGTH) {
      setError(`Enter the ${CODE_LENGTH}-letter room code.`);
      codeField.current?.focus();
      return;
    }
    try {
      localStorage.setItem(NAME_KEY, name.trim());
    } catch {
      // Private browsing. The name just won't be remembered.
    }
    setError(null);
    setBusy(how);
    const reply = await (how === "join" ? joinRoom(code, name.trim()) : createRoom(name.trim()));
    setBusy(null);
    if (!reply.ok) setError(reply.error);
  }
  const submit = (how: "join" | "create") => (e: FormEvent) => {
    e.preventDefault();
    void enter(how);
  };

  const message = error === undefined ? notice : error;

  const nameInput = (
    <Labelled id="name" label="Your name">
      <input
        ref={nameField}
        id="name"
        className="field"
        value={name}
        onChange={(e) => setName(e.target.value)}
        maxLength={MAX_NAME}
        autoComplete="nickname"
        enterKeyHint="go"
      />
    </Labelled>
  );
  const codeInput = (
    <Labelled id="code" label="Room code">
      <input
        ref={codeField}
        id="code"
        className="field font-semibold tracking-[0.2em]"
        value={code}
        onChange={(e) => setCode(cleanCode(e.target.value))}
        autoComplete="off"
        autoCapitalize="characters"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="go"
      />
    </Labelled>
  );

  return (
    <main className="mx-auto grid min-h-dvh w-full max-w-5xl content-center gap-10 px-5 py-10 sm:px-8 lg:grid-cols-[1fr_24rem] lg:items-center lg:gap-20">
      <header>
        <Wheel players={SAMPLE} className="mb-6 w-24 lg:mb-8 lg:w-44" />
        <h1 className="text-5xl font-bold leading-none tracking-tight sm:text-6xl lg:text-7xl">Playlist Roulette</h1>
        <p className="mt-4 max-w-sm text-lg leading-snug text-muted">
          A random song plays for everyone. Guess whose playlist it came from.
        </p>
      </header>

      <div className="w-full max-w-sm lg:max-w-none">
        {message && (
          <p role="alert" className="mb-4 font-semibold text-wrong">
            {message}
          </p>
        )}
        {invited ? (
          <>
            <form onSubmit={submit("join")} className="grid gap-4" noValidate>
              {nameInput}
              {codeInput}
              <button className="btn mt-2 w-full" disabled={busy !== null}>
                {busy === "join" ? "Joining…" : "Join the room"}
              </button>
            </form>
            <button type="button" className="btn-quiet mt-3 min-h-12 w-full" disabled={busy !== null} onClick={() => void enter("create")}>
              {busy === "create" ? "Starting…" : "Start a new room"}
            </button>
          </>
        ) : (
          <>
            <form onSubmit={submit("create")} className="grid gap-4" noValidate>
              {nameInput}
              <button className="btn mt-2 w-full" disabled={busy !== null}>
                {busy === "create" ? "Starting…" : "Start a new room"}
              </button>
            </form>
            <form onSubmit={submit("join")} className="mt-10 flex items-end gap-3" noValidate>
              <div className="min-w-0 grow">{codeInput}</div>
              <button className="btn-quiet min-h-12 shrink-0" disabled={busy !== null}>
                {busy === "join" ? "Joining…" : "Join a room"}
              </button>
            </form>
          </>
        )}
      </div>
    </main>
  );
}

function Labelled({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block font-semibold">
        {label}
      </label>
      {children}
    </div>
  );
}
