import type { CSSProperties } from "react";

/**
 * A string of fairy lights across the top: a thin wire in swags, bulbs
 * hanging from it, each one twinkling on its own beat (paketici.css,
 * `.pk-garland`, `.pk-bulb`). No hooks and a fixed pattern, so server and
 * browser draw the same string. The wire is an SVG stretched to the width;
 * the bulbs sit on the same curve in % across and px down.
 */

/** Warm New Year colours: gold, red, champagne, rose, pine. */
const COLORS = ["#F2C76B", "#E5544A", "#FFF0C8", "#E99AA8", "#7CC49A"];

function bulbs(swags: number, perSwag: number, sag: number, top: number) {
  const out: { x: number; y: number; style: CSSProperties }[] = [];
  const w = 100 / swags;
  let n = 0;
  for (let s = 0; s < swags; s++) {
    for (let k = 0; k < perSwag; k++) {
      const u = (k + 0.5) / perSwag;
      const x = s * w + u * w;
      const y = top + 4 * sag * u * (1 - u);
      // Tilt with the wire's slope, so each bulb hangs from it.
      const r = (0.5 - u) * 40;
      out.push({
        x, y,
        style: {
          left: `${x.toFixed(2)}%`,
          top: `${y.toFixed(1)}px`,
          "--c": COLORS[n % COLORS.length],
          "--r": `${r.toFixed(0)}deg`,
          "--t": `${(2.2 + ((n * 7) % 5) * 0.3).toFixed(1)}s`,
          "--delay": `${(-((n * 0.37) % 2.4)).toFixed(2)}s`,
        } as CSSProperties,
      });
      n++;
    }
  }
  return out;
}

export default function Garland({ compact = false, className = "" }: { compact?: boolean; className?: string }) {
  const swags = 3;
  const perSwag = compact ? 4 : 5;
  const sag = compact ? 8 : 14;
  const top = 2;
  const height = top + sag + (compact ? 14 : 20);
  const path = Array.from({ length: swags }, (_, s) => {
    const x0 = (s * 100) / swags;
    const x1 = ((s + 1) * 100) / swags;
    // A quadratic with its control point at twice the sag: the curve dips by exactly `sag`.
    return `${s === 0 ? `M ${x0} ${top}` : ""} Q ${(x0 + x1) / 2} ${top + 2 * sag} ${x1} ${top}`;
  }).join(" ");

  return (
    <div
      className={`pk-garland ${className}`}
      style={{ "--gh": `${height}px`, "--bw": compact ? "6px" : "7px" } as CSSProperties}
      aria-hidden="true"
    >
      <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none">
        <path d={path} fill="none" stroke="rgba(241, 220, 174, 0.35)" strokeWidth="1.2" vectorEffect="non-scaling-stroke" />
      </svg>
      {bulbs(swags, perSwag, sag, top).map((b, i) => (
        <span key={i} className="pk-bulb" style={b.style} />
      ))}
    </div>
  );
}
