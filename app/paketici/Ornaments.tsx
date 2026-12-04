import type { CSSProperties } from "react";

/**
 * Christmas-tree baubles hanging from the fairy lights at the sides of the
 * landing - only on wide screens, and only in the empty margins outside the
 * 72rem content column (`M` below), so no string crosses the logo or the
 * headline. Each swings slowly from the top of its string (paketici.css,
 * `.pk-ornament`). Decoration only.
 */
const M = "((100% - 72rem) / 2)";
const BAUBLES = [
  { left: `calc(${M} * 0.3)`, len: 150, size: 58, color: "#C9433C", deep: "#6E1E1B", t: "5.4s", d: "0s" },
  { left: `calc(${M} * 0.75)`, len: 80, size: 40, color: "#D9B46F", deep: "#7A5A26", t: "4.6s", d: "-1.2s" },
  { left: `calc(100% - ${M} * 0.75)`, len: 95, size: 44, color: "#E99AA8", deep: "#8A4855", t: "4.9s", d: "-2s" },
  { left: `calc(100% - ${M} * 0.3)`, len: 170, size: 60, color: "#D9B46F", deep: "#7A5A26", t: "5.8s", d: "-0.6s" },
];

export default function Ornaments() {
  return (
    // From 1360px: the margins are then ≥ 100px - room for a ball.
    <div className="pointer-events-none absolute inset-x-0 top-0 hidden min-[1360px]:block" aria-hidden="true">
      {BAUBLES.map((b, i) => {
        // Drawn 60 units wide; the string is scaled into the same units so
        // the picture is exactly `size` px wide and `len + size` px tall.
        const k = 60 / b.size;
        const L = b.len * k;
        return (
          // Zero-width anchor at the string's top - the swing turns around it.
          <div key={i} className="pk-ornament w-0" style={{ left: b.left, "--t": b.t, "--delay": b.d } as CSSProperties}>
            {/* Its glow on the dark background, centred on the ball */}
            <span
              className="absolute rounded-full"
              style={{
                left: -b.size,
                top: b.len + (34 / k) - b.size,
                width: b.size * 2,
                height: b.size * 2,
                background: `radial-gradient(circle, color-mix(in srgb, ${b.color} 38%, transparent), transparent 65%)`,
              }}
            />
            <svg
              className="absolute top-0"
              style={{ left: -b.size / 2 }}
              width={b.size}
              height={b.len + b.size}
              viewBox={`0 0 60 ${L + 60}`}
            >
              <defs>
                <radialGradient id={`pk-orn-${i}`} cx="0.35" cy="0.32" r="0.75">
                  <stop offset="0" stopColor="#FFFFFF" stopOpacity="0.95" />
                  <stop offset="0.18" stopColor={b.color} />
                  <stop offset="1" stopColor={b.deep} />
                </radialGradient>
              </defs>
              {/* String, cap, ball, a gold band, a highlight */}
              <line x1="30" y1="0" x2="30" y2={L + 4} stroke="rgba(241,220,174,0.45)" strokeWidth={k} />
              <rect x="24" y={L + 2} width="12" height="7" rx="1.5" fill="#B8955A" />
              <circle cx="30" cy={L + 34} r="26" fill={`url(#pk-orn-${i})`} />
              <path d={`M6 ${L + 32} Q30 ${L + 42} 54 ${L + 32}`} stroke="#F1DCAE" strokeOpacity="0.7" strokeWidth="2.5" fill="none" />
              <ellipse cx="21" cy={L + 23} rx="6" ry="3.5" fill="#FFFFFF" fillOpacity="0.55" transform={`rotate(-30 21 ${L + 23})`} />
            </svg>
          </div>
        );
      })}
    </div>
  );
}
