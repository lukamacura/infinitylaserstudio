import type { CSSProperties } from "react";

/** Gold confetti, spread evenly around a circle - the same every time (`.pk-confetti`). */
export const CONFETTI = Array.from({ length: 26 }, (_, i) => {
  const angle = (i / 26) * Math.PI * 2;
  const dist = 90 + (i % 5) * 28;
  return {
    "--bx": `${Math.round(Math.cos(angle) * dist)}px`,
    "--by": `${Math.round(Math.sin(angle) * dist - 40)}px`,
    "--br": `${(i % 2 ? 1 : -1) * (180 + i * 23)}deg`,
    background: ["#F1DCAE", "#D9B46F", "#FFFFFF", "#9C7535"][i % 4],
    animationDelay: `${(i % 4) * 40}ms`,
  } as CSSProperties;
});
