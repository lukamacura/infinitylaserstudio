"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Gift, Pause, Play } from "lucide-react";
import { SPARKLE } from "./GiftBox";

/** The box, opened - on the landing (#kutija) and under the order's first step. */
export const BOX_CLIP_SRC = "/paketici/kutija.mp4";
/** Its first frame. */
export const BOX_CLIP_POSTER = "/paketici/kutija.webp";

/** Gold sparkles twinkling at the frame's corners (same as the VSL's). */
const SPARKLES = [
  { pos: "-left-3 top-8", size: 20, t: "2.5s", d: "0.2s" },
  { pos: "-right-3 -top-3", size: 16, t: "3s", d: "0.9s" },
  { pos: "-right-2.5 bottom-16", size: 22, t: "2.7s", d: "1.6s" },
];

/** Plays or pauses; a refused play (iOS Low Power Mode) leaves the poster and the button. */
function sync(v: HTMLVideoElement, play: boolean) {
  if (play) void v.play().catch(() => {});
  else if (!v.paused) v.pause();
}

/**
 * The box itself, opened: a 9.5 s portrait clip (public/paketici/kutija.mp4,
 * 720×1280 H.264, ~1.3 MB) that plays forward and back, so the loop has no
 * jump. Nothing of it loads with the page: the file is fetched when the frame
 * comes near the screen, plays while it is in view and pauses when it leaves.
 * The poster is its first frame. One button in the corner pauses it; with
 * reduced motion it waits for that button.
 * `active`: false pauses it whatever it shows (the order sheet, closed but kept).
 * `tag`: a small label in the top corner ("Paketić za nju").
 */
export default function BoxVideo({ className = "", active = true, tag }: { className?: string; active?: boolean; tag?: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  /** Paused by hand (or reduced motion) - scrolling back does not restart it. */
  const held = useRef(false);
  const inView = useRef(false);
  const live = useRef(active);

  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    // Set as a property: React does not always write `muted` into the markup,
    // and iOS only autoplays a muted video.
    v.muted = true;
    held.current = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const io = new IntersectionObserver(
      ([e]) => {
        inView.current = e.isIntersecting;
        if (e.isIntersecting) v.preload = "auto";
        sync(v, live.current && inView.current && !held.current);
      },
      { rootMargin: "300px 0px" },
    );
    io.observe(v);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    live.current = active;
    if (ref.current) sync(ref.current, active && inView.current && !held.current);
  }, [active]);

  function toggle() {
    const v = ref.current;
    if (!v) return;
    if (v.paused) {
      held.current = false;
      void v.play().catch(() => {});
    } else {
      held.current = true;
      v.pause();
    }
  }

  return (
    <div
      className={`glow-halo relative aspect-[9/16] rounded-[22px] ${className}`}
      style={{ "--glow": "var(--accent)" } as CSSProperties}
    >
      <span className="pk-vsl-ring pk-box-ring" aria-hidden="true" />
      {SPARKLES.map((sp, i) => (
        <svg
          key={i}
          viewBox="-12 -12 24 24"
          width={sp.size}
          height={sp.size}
          className={`pk-twinkle pointer-events-none absolute z-10 ${sp.pos}`}
          style={{ "--t": sp.t, "--delay": sp.d, filter: "drop-shadow(0 0 6px rgba(241,220,174,0.9))" } as CSSProperties}
          aria-hidden="true"
        >
          <path d={SPARKLE} fill="#F6E3B4" />
        </svg>
      ))}
      <div className="absolute inset-0 overflow-hidden rounded-[22px] bg-[#1E1017] shadow-[0_24px_60px_-12px_rgba(0,0,0,0.7)]">
        <video
          ref={ref}
          className="h-full w-full object-cover"
          poster={BOX_CLIP_POSTER}
          muted
          loop
          playsInline
          preload="none"
          disablePictureInPicture
          aria-label="Infinity paketić: otvorena kutija sa vaučerom, medom i slatkišima"
          onPlaying={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
        >
          <source src={BOX_CLIP_SRC} type="video/mp4" />
        </video>
        {tag && (
          <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/45 px-2.5 py-1 font-poppins text-[11px] font-semibold text-white/95 backdrop-blur-sm">
            <Gift size={12} className="text-accent" strokeWidth={2.2} /> {tag}
          </span>
        )}
        <button
          type="button"
          onClick={toggle}
          aria-label={playing ? "Pauziraj video" : "Pusti video"}
          className="absolute bottom-3 right-3 flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-black/45 text-white/90 backdrop-blur-sm transition-transform hover:scale-105 active:scale-95"
        >
          {playing ? <Pause size={14} fill="currentColor" /> : <Play size={14} className="ml-0.5" fill="currentColor" />}
        </button>
      </div>
    </div>
  );
}
