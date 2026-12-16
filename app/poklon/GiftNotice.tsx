import type { CSSProperties } from "react";
import { Gift, Phone } from "lucide-react";
import { PHONE_DISPLAY, PHONE_LINK } from "@/lib/email/layout";

/**
 * A short message instead of a gift (wrong code, cancelled box, card not
 * bound yet) - with the studio's phone, the one place a gift page shows it.
 */
export default function GiftNotice({ title, text }: { title: string; text: string }) {
  return (
    <div className="mt-10 w-full max-w-sm text-center">
      <span className="glow-halo relative mx-auto flex h-14 w-14 items-center justify-center rounded-full metal" style={{ "--glow": "var(--accent)" } as CSSProperties}>
        <Gift size={22} />
      </span>
      <h1 className="mt-4 font-playfair text-[1.75rem] leading-tight text-foreground">{title}</h1>
      <p className="mt-2 font-poppins text-[14px] text-foreground/60">{text}</p>
      <a href={`tel:${PHONE_LINK}`} className="mt-5 inline-flex items-center gap-2 font-poppins text-[15px] text-accent">
        <Phone size={16} /> {PHONE_DISPLAY}
      </a>
    </div>
  );
}
