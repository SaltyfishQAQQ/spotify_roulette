import QRCode from "qrcode";
import { useEffect, useMemo, useRef, useState } from "react";

/** Development servers only answer on the computer they run on. */
const onlyThisComputer = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);

export function Invite({ code, alone }: { code: string; alone: boolean }) {
  const link = `${location.origin}/?room=${code}`;
  const [copied, setCopied] = useState(false);
  const [byHand, setByHand] = useState(false);
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2500);
    return () => clearTimeout(timer);
  }, [copied]);
  useEffect(() => {
    if (byHand) field.current?.select();
  }, [byHand]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(link); // Missing on plain http, which lands in the catch.
      setCopied(true);
    } catch {
      setByHand(true);
      field.current?.select();
    }
  }

  return (
    <section aria-label="Invite friends">
      <div className="flex items-center justify-between gap-4">
        <h1 className="min-w-0 text-muted">
          Room code
          <span className="mt-1 block text-6xl font-bold leading-none tracking-wide text-text sm:text-8xl">{code}</span>
        </h1>
        <Qr text={link} />
      </div>
      <div className="mt-5 flex flex-wrap gap-2">
        {/* Green while inviting someone is the next step. */}
        <button type="button" className={alone ? "btn" : "btn-quiet min-h-12"} onClick={() => void copy()}>
          <span aria-live="polite">{copied ? "Link copied" : "Copy link"}</span>
        </button>
        {"share" in navigator && (
          <button
            type="button"
            className="btn-quiet min-h-12"
            // Rejects when the person closes the share sheet, which is fine.
            onClick={() => void navigator.share({ title: "Playlist Roulette", url: link }).catch(() => {})}
          >
            Share
          </button>
        )}
      </div>
      {byHand && (
        <div className="mt-4 max-w-md">
          <label htmlFor="invite-link" className="mb-1.5 block font-semibold">
            Copy this link yourself
          </label>
          <input ref={field} id="invite-link" className="field" readOnly value={link} onFocus={(e) => e.target.select()} />
        </div>
      )}
      {onlyThisComputer && <p className="mt-3 text-muted">This link only opens on this computer for now.</p>}
    </section>
  );
}

function Qr({ text }: { text: string }) {
  const { size, path } = useMemo(() => {
    const { size, data } = QRCode.create(text, { errorCorrectionLevel: "M" }).modules;
    let path = "";
    data.forEach((dark, i) => {
      if (dark) path += `M${i % size} ${Math.floor(i / size)}h1v1h-1z`;
    });
    return { size, path };
  }, [text]);
  // Dark on light with a four-module margin, which every scanner can read.
  return (
    <svg
      viewBox={`-4 -4 ${size + 8} ${size + 8}`}
      className="w-24 shrink-0 rounded-xl bg-text sm:w-32"
      shapeRendering="crispEdges"
      role="img"
      aria-label="QR code for the invite link"
    >
      <path d={path} fill="var(--color-on-color)" />
    </svg>
  );
}
