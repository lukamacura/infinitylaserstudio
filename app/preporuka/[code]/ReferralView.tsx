"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { AlertCircle, Gift, Loader2 } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { PHONE_DISPLAY, PHONE_LINK } from "@/lib/email/layout";
import { LOCATIONS, type LocationId } from "@/lib/locations";

type Result = "ok" | "existing_client" | "already_claimed" | "busy" | "invalid" | "not_found" | "error";

const HAND = { fontFamily: "var(--font-hand), 'Segoe Script', cursive" } as const;

const INPUT =
  "w-full h-13 rounded-2xl bg-foreground/5 border border-foreground/10 px-4 text-base font-poppins " +
  "placeholder:text-foreground/35 focus:outline-none focus:border-accent/60 transition-colors";

const phoneLink = (
  <a href={`tel:${PHONE_LINK}`} className="font-semibold text-accent underline underline-offset-2 whitespace-nowrap">
    {PHONE_DISPLAY}
  </a>
);

/** Stranica poklona: beleška "X Vam poklanja prvi tretman", pa kratka prijava. */
export default function ReferralView({ code, from, failed }: { code: string; from: string | null; failed: boolean }) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [location, setLocation] = useState<LocationId>("novi_sad");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (name.trim().length < 2 || phone.replace(/\D/g, "").length < 8) {
      setResult("invalid");
      return;
    }
    setBusy(true);
    setResult(null);
    const { data, error } = await supabase.rpc("referral_claim", {
      p_code: code,
      p_name: name.trim(),
      p_phone: phone.trim(),
      p_email: email.trim() || null,
      p_location: location,
    });
    setBusy(false);
    const status = (data as { status?: string } | null)?.status;
    setResult(error || !status ? "error" : (status as Result));
  }

  if (!from) {
    return (
      <Shell>
        <div className="text-center pt-6">
          <h1 className="text-3xl font-playfair font-bold">
            {failed ? "Stranica se nije učitala" : "Ovaj link ne radi"}
          </h1>
          <p className="mt-3 text-sm font-poppins text-foreground/65 leading-relaxed">
            {failed
              ? "Proverite internet i osvežite stranicu."
              : "Možda je pogrešno kopiran. Zamolite drugaricu da Vam ga pošalje ponovo, ili nas pozovite:"}{" "}
            {!failed && phoneLink}
          </p>
          <Link
            href="/"
            className="inline-flex items-center justify-center mt-8 h-12 px-6 rounded-2xl bg-foreground/5 text-sm font-semibold font-poppins"
          >
            Na početnu stranicu
          </Link>
        </div>
      </Shell>
    );
  }

  if (result === "ok") {
    return (
      <Shell>
        <Note>
          <p style={HAND} className="text-[2.1rem] leading-none font-bold">Poklon je Vaš!</p>
          <p style={HAND} className="mt-4 text-[1.45rem] leading-snug text-(--ink)/80">
            Javićemo Vam se uskoro na {phone.trim()} da zakažemo prvi tretman, besplatno.
          </p>
          <p style={HAND} className="mt-4 text-[1.35rem] text-(--pen) font-bold">Vidimo se! ✨</p>
        </Note>
        <p className="mt-10 text-center text-sm font-poppins text-foreground/60 leading-relaxed">
          Ako ne želite da čekate, pozovite nas: {phoneLink}
        </p>
      </Shell>
    );
  }

  return (
    <Shell>
      <Note>
        <p style={HAND} className="text-[1.6rem] leading-none text-(--ink)/75">{from} Vam poklanja</p>
        <p style={HAND} className="mt-2 text-[3rem] leading-[0.95] font-bold">prvi tretman</p>
        <div className="mt-3 flex items-center gap-3">
          <span
            style={HAND}
            className="inline-block -rotate-2 px-3 py-0.5 rounded-[50%] border-2 border-(--pen) text-(--pen) text-[2rem] font-bold leading-tight"
          >
            besplatno
          </span>
          <Gift size={26} className="text-(--pen)" strokeWidth={1.8} />
        </div>
        <p style={HAND} className="mt-4 text-[1.3rem] leading-snug text-(--ink)/70">
          ↳ ceo prvi dolazak na lasersku epilaciju, sve regije koje izaberete
        </p>
      </Note>

      <p className="mt-10 text-[15px] font-poppins text-foreground/75 leading-relaxed">
        {from} je naša klijentkinja i želi da i Vi probate. Ostavite ime i broj telefona, a mi Vas zovemo da zakažemo
        termin koji Vam odgovara.
      </p>

      <form onSubmit={submit} className="mt-6 space-y-3" noValidate>
        <input
          value={name}
          onChange={(e) => { setName(e.target.value); setResult(null); }}
          placeholder="Ime i prezime"
          autoComplete="name"
          aria-label="Ime i prezime"
          className={INPUT}
        />
        <input
          value={phone}
          onChange={(e) => { setPhone(e.target.value); setResult(null); }}
          placeholder="Broj telefona"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          aria-label="Broj telefona"
          className={INPUT}
        />
        <input
          value={email}
          onChange={(e) => { setEmail(e.target.value); setResult(null); }}
          placeholder="Email (nije obavezno)"
          type="email"
          inputMode="email"
          autoComplete="email"
          aria-label="Email"
          className={INPUT}
        />

        <div className="grid grid-cols-2 gap-2 pt-1" role="radiogroup" aria-label="Studio">
          {LOCATIONS.map((l) => (
            <button
              key={l.id}
              type="button"
              role="radio"
              aria-checked={location === l.id}
              onClick={() => setLocation(l.id)}
              className={`h-13 rounded-2xl border text-sm font-semibold font-poppins cursor-pointer transition-colors ${
                location === l.id
                  ? "bg-accent/15 border-accent/60 text-foreground"
                  : "bg-foreground/3 border-foreground/10 text-foreground/60"
              }`}
            >
              {l.name}
              {l.address && <span className="block text-[11px] font-normal text-foreground/45">{l.address}</span>}
            </button>
          ))}
        </div>

        <button
          type="submit"
          disabled={busy}
          className="w-full h-14 mt-2 inline-flex items-center justify-center gap-2 rounded-2xl bg-accent text-on-accent text-base font-bold font-poppins cursor-pointer hover:opacity-90 transition-opacity disabled:opacity-60"
        >
          {busy ? <Loader2 size={18} className="animate-spin" /> : <Gift size={18} />}
          {busy ? "Šalje se…" : "Preuzmi poklon"}
        </button>

        {result && <Problem result={result} />}
      </form>

      <p className="mt-6 text-[12px] font-poppins text-foreground/45 leading-relaxed text-center">
        Poklon važi za prvi dolazak u Infinity Laser Studio, jednom po osobi.
      </p>
    </Shell>
  );
}

function Problem({ result }: { result: Exclude<Result, "ok"> }) {
  const text: Record<Exclude<Result, "ok">, ReactNode> = {
    invalid: "Upišite ime i prezime i ispravan broj telefona.",
    existing_client: <>Već ste dolazili kod nas, a poklon je za prvi dolazak. Za novi termin pozovite {phoneLink}.</>,
    already_claimed: <>Ovaj broj je već prijavljen za poklon. Javićemo Vam se, a možete nas i pozvati: {phoneLink}.</>,
    busy: <>Trenutno ima mnogo prijava. Pokušajte malo kasnije ili nas pozovite: {phoneLink}.</>,
    not_found: <>Link više ne radi. Pozovite nas: {phoneLink}.</>,
    error: "Prijava nije poslata. Proverite internet i pokušajte ponovo.",
  };
  return (
    <p role="alert" className="flex items-start gap-2 pt-1 text-sm font-poppins text-red-300 leading-snug">
      <AlertCircle size={16} className="shrink-0 mt-0.5" />
      <span>{text[result]}</span>
    </p>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <main className="min-h-dvh bg-background text-foreground">
      <div className="w-full max-w-md mx-auto px-5 pt-8 pb-[calc(3rem+env(safe-area-inset-bottom))]">
        <Link href="/" className="flex items-center justify-center gap-2.5 mb-10">
          <Image src="/brand/logo.webp" alt="" width={34} height={34} />
          <span className="text-[11px] font-bold font-poppins uppercase tracking-[0.22em] text-foreground/70">
            Infinity Laser Studio
          </span>
        </Link>
        {children}
      </div>
    </main>
  );
}

/** Roze beleška sa selotejpom, kao na sajtu (.notes-paper.notes-rose). */
function Note({ children }: { children: ReactNode }) {
  return (
    <div className="notes-paper notes-rose mx-1 px-7 pt-10 pb-8">
      <div className="notes-tape" />
      {children}
    </div>
  );
}
