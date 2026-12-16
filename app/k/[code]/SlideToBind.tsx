"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { animate, motion, useMotionValue, useTransform } from "framer-motion";
import { ChevronsRight, Loader2, QrCode } from "lucide-react";

const KNOB = 56;
const INSET = 4;
const SPRING = { type: "spring", stiffness: 520, damping: 38 } as const;

/**
 * "Slide to bind": the knob has to reach the end, so a tap or a short drag
 * while packing never binds a card - it springs back. `onDone` answers
 * whether it worked; if not, the knob goes back for another try.
 * Enter or Space on the knob does the same for a keyboard.
 */
export default function SlideToBind({ label, onDone }: { label: string; onDone: () => Promise<boolean> }) {
  const track = useRef<HTMLDivElement>(null);
  const [range, setRange] = useState(0);
  const [busy, setBusy] = useState(false);
  const x = useMotionValue(0);
  const labelOpacity = useTransform(x, [0, 110], [1, 0]);
  const fill = useTransform(x, (v) => v + KNOB + INSET * 2);

  // How far the knob travels - the track's width, kept up to date.
  useLayoutEffect(() => {
    const el = track.current;
    if (!el) return;
    const measure = () => setRange(Math.max(0, el.offsetWidth - KNOB - INSET * 2));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  async function finish() {
    animate(x, range, SPRING);
    setBusy(true);
    const ok = await onDone();
    setBusy(false);
    if (!ok) animate(x, 0, SPRING);
  }

  function release() {
    if (busy) return;
    if (range > 0 && x.get() >= range * 0.85) void finish();
    else animate(x, 0, SPRING);
  }

  return (
    <div
      ref={track}
      className="relative h-16 w-full select-none overflow-hidden rounded-full border border-accent/40 bg-foreground/[0.05]"
    >
      <motion.div style={{ width: fill }} className="absolute inset-y-0 left-0 rounded-full bg-accent/20" aria-hidden="true" />
      <motion.span
        style={{ opacity: labelOpacity }}
        className="pointer-events-none absolute inset-0 flex items-center justify-center gap-1 pl-14 font-poppins text-[15px] font-semibold text-foreground/80"
        aria-hidden="true"
      >
        {label} <ChevronsRight size={18} className="text-accent" />
      </motion.span>
      <motion.button
        type="button"
        aria-label={label}
        drag={busy ? false : "x"}
        dragConstraints={{ left: 0, right: range }}
        dragElastic={0}
        dragMomentum={false}
        onDragEnd={release}
        onKeyDown={(e) => {
          if ((e.key === "Enter" || e.key === " ") && !busy) { e.preventDefault(); void finish(); }
        }}
        style={{ x, top: INSET, left: INSET, width: KNOB, height: KNOB }}
        className="metal absolute flex cursor-grab touch-none items-center justify-center rounded-full active:cursor-grabbing"
      >
        {busy ? <Loader2 size={22} className="animate-spin" /> : <QrCode size={24} />}
      </motion.button>
    </div>
  );
}
