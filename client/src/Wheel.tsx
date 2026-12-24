import type { CSSProperties } from "react";
import type { PlayerInfo } from "../../shared/types.ts";
import { colorOf } from "./colors.ts";

const OUTER = 88;
const INNER = 40;
const MIDDLE = (OUTER + INNER) / 2;

/** A ring segment around 0,0, with angles in degrees clockwise from the top. */
function segment(from: number, to: number) {
  const at = (r: number, deg: number) => {
    const a = (deg * Math.PI) / 180;
    return `${(r * Math.sin(a)).toFixed(3)} ${(-r * Math.cos(a)).toFixed(3)}`;
  };
  const large = to - from > 180 ? 1 : 0;
  return `M${at(OUTER, from)}A${OUTER} ${OUTER} 0 ${large} 1 ${at(OUTER, to)}L${at(INNER, to)}A${INNER} ${INNER} 0 ${large} 0 ${at(INNER, from)}Z`;
}

/** Purely decorative: whatever it shows must also be said in text next to it. */
export function Wheel({ players, lit, spinning = false, className = "" }: {
  players: Pick<PlayerInfo, "id" | "color">[];
  /** Once set, the wheel comes to rest on the first of these and everyone else fades. */
  lit?: string[];
  spinning?: boolean;
  className?: string;
}) {
  const step = 360 / Math.max(players.length, 1);
  const first = players.findIndex((p) => lit?.includes(p.id));
  const rest = first < 0 ? 0 : -(first + 0.5) * step;
  const motion = spinning ? "wheel-spin" : first < 0 ? "" : "wheel-land";

  return (
    <svg viewBox="-90 -100 180 190" aria-hidden="true" className={className}>
      <g className={motion} style={{ "--rest": `${rest}deg`, transform: "rotate(var(--rest))" } as CSSProperties}>
        {players.length < 2 ? (
          <circle
            r={MIDDLE}
            fill="none"
            stroke={players[0] ? colorOf(players[0].color) : "var(--color-raised)"}
            strokeWidth={OUTER - INNER}
            className="wheel-segment"
            opacity={!spinning && lit && first < 0 ? 0.2 : 1}
          />
        ) : (
          players.map((p, i) => (
            <path
              key={p.id}
              d={segment(i * step, (i + 1) * step)}
              fill={colorOf(p.color)}
              stroke="var(--color-base)"
              strokeWidth={2.5}
              className="wheel-segment"
              opacity={!spinning && lit && !lit.includes(p.id) ? 0.2 : 1}
            />
          ))
        )}
      </g>
      <circle r={5} fill="var(--color-text)" />
      <path d="M-8 -97H8L0 -78Z" fill="var(--color-text)" stroke="var(--color-base)" strokeWidth={4} strokeLinejoin="round" paintOrder="stroke" />
    </svg>
  );
}
