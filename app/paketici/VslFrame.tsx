"use client";

import Image from "next/image";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Loader2, Play } from "lucide-react";
import { SPARKLE } from "./GiftBox";
import { VSL_ASPECT, VSL_MINUTES, VSL_YOUTUBE_ID } from "@/lib/paketici";
import { trackPaketic } from "@/lib/metaPaketic";

/** Gold sparkles twinkling at the frame's corners. */
const SPARKLES = [
  { pos: "-left-3 -top-3", size: 22, t: "2.4s", d: "0s" },
  { pos: "-right-2.5 -top-4", size: 16, t: "2.9s", d: "0.8s" },
  { pos: "-left-2 -bottom-3", size: 14, t: "3.2s", d: "1.5s" },
  { pos: "-right-3.5 -bottom-3.5", size: 24, t: "2.6s", d: "0.4s" },
];

// ── The YouTube player API ───────────────────────────────────────────────────
// The player is made with the API, not a plain iframe: it is told to play as
// soon as it is ready, so one tap on the poster starts the video on phones
// too (a plain autoplay iframe often waits for a second tap on iOS).

interface YTPlayer { playVideo(): void; destroy(): void; getCurrentTime(): number; getDuration(): number }
interface YTNamespace { Player: new (el: HTMLElement, opts: Record<string, unknown>) => YTPlayer }
type YTWindow = Window & { YT?: YTNamespace; onYouTubeIframeAPIReady?: () => void };

/** YT.PlayerState.PLAYING */
const PLAYING = 1;
/** How often the half-way mark is checked while the video plays. */
const HALF_CHECK_MS = 2500;

let api: Promise<YTNamespace> | null = null;

/** Loads https://www.youtube.com/iframe_api once per page; a failed load is tried again next time. */
function loadYouTubeApi(): Promise<YTNamespace> {
  const w = window as YTWindow;
  api ??= new Promise<YTNamespace>((resolve, reject) => {
    if (w.YT?.Player) { resolve(w.YT); return; }
    const before = w.onYouTubeIframeAPIReady;
    w.onYouTubeIframeAPIReady = () => {
      before?.();
      if (w.YT?.Player) resolve(w.YT);
    };
    const s = document.createElement("script");
    s.src = "https://www.youtube.com/iframe_api";
    s.async = true;
    s.onerror = () => { api = null; reject(new Error("YouTube API not loaded")); };
    document.head.appendChild(s);
  });
  return api;
}

/**
 * Branka's video. Full column width, but never taller than the screen leaves
 * it (`--vsl-h`, paketici.css), so the headline, the video and the button
 * are all in view at once. Until it is tapped it is only the thumbnail - no
 * YouTube code on the first load; the player's code is fetched the moment a
 * finger or the mouse comes near (or a few seconds after the page settles),
 * and the video plays in place. A gold halo breathes around it (`glow-halo`),
 * a light runs around its edge (`.pk-vsl-ring`), the thumbnail drifts in
 * slowly and rings spread from the play button until it is tapped.
 */
export default function VslFrame() {
  const [state, setState] = useState<"poster" | "loading" | "playing">("poster");
  /** The API could not load - a plain player instead. */
  const [plain, setPlain] = useState(false);
  const slot = useRef<HTMLDivElement>(null);
  const player = useRef<YTPlayer | null>(null);
  /** PaketicVsl50 - half the video watched, sent once. */
  const halfSent = useRef(false);
  const halfTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopHalfCheck = () => {
    if (halfTimer.current) clearInterval(halfTimer.current);
    halfTimer.current = null;
  };

  /** While it plays: has the viewer reached the middle? Stops on pause, end and unmount. */
  function onPlayerState(e: { data: number; target: YTPlayer }) {
    stopHalfCheck();
    if (e.data !== PLAYING || halfSent.current) return;
    halfTimer.current = setInterval(() => {
      try {
        const duration = e.target.getDuration();
        if (duration > 0 && e.target.getCurrentTime() / duration >= 0.5) {
          halfSent.current = true;
          stopHalfCheck();
          trackPaketic("PaketicVsl50");
        }
      } catch { stopHalfCheck(); }
    }, HALF_CHECK_MS);
  }

  const warm = () => { void loadYouTubeApi().catch(() => { /* a plain player on tap */ }); };

  // Ready before the tap for most visitors; never on the first screen's critical path.
  useEffect(() => {
    const t = setTimeout(warm, 4000);
    return () => {
      clearTimeout(t);
      stopHalfCheck();
      player.current?.destroy();
    };
  }, []);

  async function play() {
    if (state !== "poster") return;
    setState("loading");
    trackPaketic("PaketicVslPlay");
    try {
      const YT = await loadYouTubeApi();
      if (!slot.current) return;
      const el = document.createElement("div");
      slot.current.appendChild(el);
      player.current = new YT.Player(el, {
        host: "https://www.youtube-nocookie.com",
        videoId: VSL_YOUTUBE_ID,
        width: "100%",
        height: "100%",
        playerVars: { autoplay: 1, playsinline: 1, rel: 0, modestbranding: 1 },
        events: {
          onReady: (e: { target: YTPlayer }) => {
            e.target.playVideo();
            setState("playing");
          },
          onStateChange: onPlayerState,
        },
      });
    } catch {
      setPlain(true);
      setState("playing");
    }
  }

  return (
    <div
      className="pk-vsl pk-in-zoom glow-halo relative w-full rounded-[18px]"
      style={{ aspectRatio: `${VSL_ASPECT}`, maxWidth: `calc(var(--vsl-h) * ${VSL_ASPECT})`, "--glow": "var(--accent)", "--in": "0.42s" } as CSSProperties}
    >
      <span className="pk-vsl-ring" aria-hidden="true" />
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
      <div className="absolute inset-0 overflow-hidden rounded-[18px] bg-[#1E1017] shadow-[0_24px_60px_-12px_rgba(0,0,0,0.7)]">
        {/* The player goes here (made by the API, not by React). */}
        <div ref={slot} className="absolute inset-0 [&>iframe]:h-full [&>iframe]:w-full" />
        {plain && (
          <iframe
            src={`https://www.youtube-nocookie.com/embed/${VSL_YOUTUBE_ID}?autoplay=1&playsinline=1&rel=0&modestbranding=1`}
            title="Infinity paketić - video"
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
            className="absolute inset-0 h-full w-full"
          />
        )}

        {/* The poster: YouTube's own thumbnail, with one play button */}
        <button
          type="button"
          onClick={() => void play()}
          onPointerEnter={warm}
          onTouchStart={warm}
          onFocus={warm}
          aria-label={`Pusti video (${VSL_MINUTES} min)`}
          className={`group absolute inset-0 cursor-pointer transition-opacity duration-500 ${
            state === "playing" ? "pointer-events-none opacity-0" : "opacity-100"
          }`}
        >
          <Image
            src={`https://i.ytimg.com/vi/${VSL_YOUTUBE_ID}/maxresdefault.jpg`}
            alt="Ako si muškarac, pogledaj ovo pre nego što joj kupiš poklon"
            fill
            priority
            sizes="(max-width: 768px) 100vw, 768px"
            className={`pk-kenburns object-cover ${state === "poster" ? "" : "[animation-play-state:paused]"}`}
          />
          <span className="absolute inset-0 bg-black/0 transition-colors duration-300 group-hover:bg-black/10" />
          <span
            className="glow-halo absolute left-1/2 top-1/2 flex h-14 w-14 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full metal shadow-xl transition-transform duration-300 group-hover:scale-110 group-active:scale-95 sm:h-[4.5rem] sm:w-[4.5rem]"
            style={{ "--glow": "var(--accent)" } as CSSProperties}
            aria-hidden="true"
          >
            {state === "poster" && (
              <>
                <span className="pk-ping" />
                <span className="pk-ping" style={{ "--delay": "1.2s" } as CSSProperties} />
              </>
            )}
            {state === "loading"
              ? <Loader2 size={24} className="animate-spin" />
              : <Play size={26} className="ml-1" fill="currentColor" />}
          </span>
          <span className="absolute bottom-2.5 right-2.5 inline-flex items-center gap-1 rounded-full bg-black/60 px-2.5 py-1 font-poppins text-[11px] font-semibold text-white backdrop-blur-sm sm:bottom-3.5 sm:right-3.5 sm:text-[12px]">
            <Play size={10} fill="currentColor" /> {VSL_MINUTES} min
          </span>
        </button>
      </div>
    </div>
  );
}
