import type { CSSProperties } from "react";
import { Lock } from "lucide-react";
import Snow from "./Snow";
import Garland from "./Garland";
import Lights from "./Lights";
import { unlockPaketici } from "./actions";

/**
 * The password form - a plain server form, works before any JS loads.
 * `back`: where to go once it is right (a voucher, /poklon/<code>) - sent in
 * the form, not the address, so the gift's code never shows in a URL the
 * trackers on /paketici could read.
 */
export default function PasswordGate({ wrong, back = null }: { wrong: boolean; back?: string | null }) {
  return (
    <main className="pk relative">
      <Snow />
      <section className="pk-screen relative flex flex-col items-center justify-center overflow-hidden px-5">
        <Lights />
        <Garland />
        <form action={unlockPaketici} className="relative flex w-full max-w-xs flex-col items-center text-center">
          {back && <input type="hidden" name="nazad" value={back} />}
          <span className="glow-halo relative flex h-14 w-14 items-center justify-center rounded-full metal" style={{ "--glow": "var(--accent)" } as CSSProperties}>
            <Lock size={22} />
          </span>
          <h1 className="mt-4 font-playfair text-[1.75rem] leading-tight text-foreground">Infinity paketić</h1>
          <p className="mt-1 font-poppins text-[14px] text-foreground/60">Stranica je u pripremi. Unesi šifru.</p>
          <label htmlFor="pk-lozinka" className="sr-only">Šifra</label>
          <input
            id="pk-lozinka"
            name="lozinka"
            type="password"
            autoComplete="current-password"
            autoFocus
            required
            className={`pk-input mt-5 h-12 w-full rounded-xl border bg-foreground/[0.04] px-4 text-center font-poppins text-[16px] text-foreground outline-none focus:border-accent ${
              wrong ? "border-red-400/70" : "border-foreground/15"
            }`}
          />
          {wrong && <p className="mt-2 font-poppins text-[13px] text-red-300">Pogrešna šifra.</p>}
          <button
            type="submit"
            className="glow-halo metal relative mt-4 h-12 w-full rounded-full font-poppins text-[15px] font-semibold tracking-widest cursor-pointer"
            style={{ "--glow": "var(--accent)" } as CSSProperties}
          >
            UĐI
          </button>
        </form>
      </section>
    </main>
  );
}
