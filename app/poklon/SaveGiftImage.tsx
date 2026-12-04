"use client";

import { useEffect, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { Download } from "lucide-react";
import { voucherImageName, voucherImagePath } from "@/lib/paketici";

/**
 * "Sačuvaj sliku" - the gift card picture (/poklon/<code>/slika) onto the
 * device. On a phone it opens the share sheet, whose "Sačuvaj sliku" puts it
 * in the photos (a plain download would land in Files); elsewhere, and
 * whenever sharing can't be used, the link simply downloads it.
 *
 * The picture is fetched ahead on phones: a share must start right from the
 * tap, and waiting for a download first would lose it.
 */
export default function SaveGiftImage({ code, className = "", label = "Sačuvaj sliku" }: {
  code: string;
  className?: string;
  label?: string;
}) {
  const file = useRef<File | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!window.matchMedia("(pointer: coarse)").matches || typeof navigator.canShare !== "function") return;
    let cancelled = false;
    fetch(voucherImagePath(code))
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (cancelled || !blob) return;
        const f = new File([blob], voucherImageName(code), { type: "image/png" });
        if (navigator.canShare({ files: [f] })) file.current = f;
      })
      .catch(() => { /* the link downloads it instead */ });
    return () => { cancelled = true; };
  }, [code]);

  async function onClick(e: MouseEvent<HTMLAnchorElement>) {
    const f = file.current;
    if (!f) return; // the link's own download
    e.preventDefault();
    setSaving(true);
    try {
      await navigator.share({ files: [f], title: "Infinity paketić" });
    } catch (err) {
      // Closed the sheet - nothing to do. Anything else: download after all.
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        window.location.href = voucherImagePath(code, true);
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <a
      href={voucherImagePath(code, true)}
      download={voucherImageName(code)}
      onClick={onClick}
      aria-busy={saving}
      className={`glow-halo metal relative inline-flex h-13 items-center justify-center gap-2 rounded-full font-poppins text-[15px] font-semibold tracking-wide ${className}`}
      style={{ "--glow": "var(--accent)" } as CSSProperties}
    >
      <Download size={18} /> {label}
    </a>
  );
}
