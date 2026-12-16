"use client";

import { useEffect, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { Download } from "lucide-react";
import { voucherImageName, voucherImagePath } from "@/lib/paketici";

/** iPhone / iPad - also an iPad that says it is a Mac. */
function isIOS(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
}

/**
 * "Sačuvaj kartu" - the box's ticket (/poklon/<code>/slika) onto the device,
 * the shortest way each one has:
 *  - iPhone: the share sheet, whose "Sačuvaj sliku" puts it in Photos (a
 *    download would land in Files). The picture is fetched ahead, so the
 *    sheet opens at once - it must start right from the tap.
 *  - Android and computers: a plain download - one tap, and the phone shows
 *    it in the gallery (Android's share sheet has no "save").
 * If sharing can't be used, the picture opens on its own, to be held and saved.
 */
export default function SaveGiftImage({ code, className = "", label = "Sačuvaj kartu", quiet = false }: {
  code: string;
  className?: string;
  label?: string;
  /** A small link next to a bigger button, instead of a button of its own. */
  quiet?: boolean;
}) {
  const file = useRef<File | null>(null);
  const ios = useRef(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    ios.current = isIOS();
    if (!ios.current || typeof navigator.canShare !== "function") return;
    let cancelled = false;
    fetch(voucherImagePath(code))
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (cancelled || !blob) return;
        const f = new File([blob], voucherImageName(code), { type: "image/png" });
        if (navigator.canShare({ files: [f] })) file.current = f;
      })
      .catch(() => { /* the picture opens instead */ });
    return () => { cancelled = true; };
  }, [code]);

  async function onClick(e: MouseEvent<HTMLAnchorElement>) {
    if (!ios.current) return; // the link's own download
    e.preventDefault();
    const f = file.current;
    // Not fetched yet (or no sharing): the picture alone - hold it, "Sačuvaj u Fotografije".
    if (!f) { window.location.href = voucherImagePath(code); return; }
    setSaving(true);
    try {
      await navigator.share({ files: [f] });
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) window.location.href = voucherImagePath(code);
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
      className={quiet
        ? `inline-flex items-center justify-center gap-1.5 font-poppins text-[14px] font-semibold text-accent underline underline-offset-4 ${className}`
        : `glow-halo metal relative inline-flex h-14 items-center justify-center gap-2 rounded-full font-poppins text-[15px] font-semibold tracking-widest ${className}`}
      style={quiet ? undefined : ({ "--glow": "var(--accent)" } as CSSProperties)}
    >
      <Download size={quiet ? 15 : 18} /> {label}
    </a>
  );
}
