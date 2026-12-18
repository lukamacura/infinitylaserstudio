"use client";

/**
 * The order, one question per screen - the booking modal's shell (back /
 * title / close, progress bar, question, scrolling body, sticky button) in
 * the gift page's gold. Every step fits a phone screen and asks one thing:
 *
 *   za → nacin → (iznos | regije → broj) → dostava → podaci → posveta → pregled → hvala
 *
 * Tap-only steps (za, nacin, dostava) move on by themselves, a beat after
 * the tap so the choice is seen lighting up; the rest confirm with the button
 * at the bottom, which shows the running total. The amount is a slider; the
 * treatment count any of 2–8 - under both, the free-treatment track (3 · 6 · 8),
 * whose steps can be tapped. The end screen shows the box's ticket with its QR
 * code (/poklon/<code>) and what happens next.
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import {
  ArrowLeft, Check, ChevronRight, Coins, CreditCard, Download, Gift, Layers, Loader2, Minus,
  Package, Plus, ScanLine, Send, Store, Truck, Wallet, X,
} from "lucide-react";
import GiftBox from "./GiftBox";
import GiftSheet from "./GiftSheet";
import { BOX_CLIP_POSTER, BOX_CLIP_SRC } from "./BoxVideo";
import Garland from "./Garland";
import Snow from "./Snow";
import { announceStock } from "./stock";
import { CONFETTI } from "./confetti";
import SaveGiftImage from "../poklon/SaveGiftImage";
import {
  CARD_IN_MS, HERO_THUMB_SIZES, RegionThumb, THUMB_SIZES, getIcon, getRegionArt, isFullBody,
  lockBodyScroll, preloadRegionArt, unlockBodyScroll,
} from "@/components/booking/shared";
import { currentFbclid, paketicPurchaseData, paketicPurchaseEventId, trackPaketic } from "@/lib/metaPaketic";
import {
  AMOUNTS, AMOUNT_EXAMPLES, AMOUNT_TIERS, CARD_PAYMENTS_ON, DEFAULT_AMOUNT, DEFAULT_SESSIONS,
  FROM_NAME_MAX, MAX_SESSIONS, MIN_SESSIONS, MIN_TOTAL, PACKAGE_SIZES, VERSION_GENDER,
  bonusFor, bonusName, displayName, firstWord, formatGiftCode, formatNumber, formatRsd, giftFromLine, idsByNames, pickableRegions, quoteGift,
  regionsPrice, tierForAmount, tierForSessions, toggleRegion, voucherImagePath,
  type Delivery, type GiftCatalog, type GiftMode, type GiftQuote, type GiftService, type GiftVersion,
  type Payment, type Tier,
} from "@/lib/paketici";

/** What the page offers: a sum, or regions × any count of 2–8 treatments. */
type Mode = "iznos" | "tretmani";
type StepId = "za" | "nacin" | "iznos" | "regije" | "broj" | "dostava" | "podaci" | "posveta" | "pregled" | "hvala";

const FLOWS: Record<Mode, StepId[]> = {
  iznos: ["za", "nacin", "iznos", "dostava", "podaci", "posveta", "pregled"],
  tretmani: ["za", "nacin", "regije", "broj", "dostava", "podaci", "posveta", "pregled"],
};

/** Every count the treatment step allows. */
const COUNTS = Array.from({ length: MAX_SESSIONS - MIN_SESSIONS + 1 }, (_, i) => MIN_SESSIONS + i);

/** The order's mode: 3, 6 or 8 treatments read as a package ("Paket 6: …"), other counts as "… × 5". */
function orderMode(mode: Mode, sessions: number): GiftMode {
  if (mode === "iznos") return "iznos";
  return (PACKAGE_SIZES as readonly number[]).includes(sessions) ? "paket" : "regije";
}

const DETAILS_QUESTION: Record<Delivery, string> = {
  novi_sad: "Gde da ga donesemo?",
  posta: "Gde da ga pošaljemo?",
  studio: "Na koje ime da ga čuvamo?",
};

const QUESTION: Record<Exclude<StepId, "podaci">, string> = {
  za: "Za koga je paketić?",
  nacin: "Šta poklanjaš?",
  iznos: "Koliki iznos?",
  regije: "Koje regije?",
  broj: "Koliko tretmana?",
  dostava: "Kako da stigne?",
  posveta: "Posveta na kartici",
  pregled: "Proveri i poruči",
  hvala: "",
};

const DEDICATION_MAX = 200;
const STUDIO_ADDRESS = "Miloja Čiplića 51, Novi Sad";
const CARD_IN = (i: number): CSSProperties => ({ animationDelay: `${Math.min(i, 5) * 60}ms` });
/** How long a tapped card stays lit before the next step slides in. */
const TAP_BEAT_MS = 170;

const FIELD_MESSAGES = {
  name: "Upiši ime i prezime.",
  phone: "Upiši broj telefona.",
  email: "Upiši ispravan email.",
  address: "Upiši ulicu i broj.",
  city: "Upiši mesto.",
  postal_code: "Upiši poštanski broj.",
} as const;
type Field = keyof typeof FIELD_MESSAGES;
type Errors = Partial<Record<Field, string>>;

const EMPTY_FORM = { name: "", phone: "", email: "", address: "", city: "", postal_code: "", delivery_note: "", website: "" };

interface Done {
  /** The box's QR code; null if the server did not send one. */
  code: string | null;
  total: number;
  name: string;
  phone: string;
  pickup: boolean;
  version: GiftVersion;
}

export default function GiftFlow({ open, onClose, catalog }: { open: boolean; onClose: () => void; catalog: GiftCatalog }) {
  // ── Choices ───────────────────────────────────────────────────────────────
  const [step, setStep] = useState<StepId>("za");
  const [dir, setDir] = useState<"fwd" | "back">("fwd");
  const [version, setVersion] = useState<GiftVersion>("zenska");
  const [mode, setMode] = useState<Mode>("iznos");
  const [amount, setAmount] = useState(DEFAULT_AMOUNT);
  const [picked, setPicked] = useState<Record<GiftVersion, string[]>>({ zenska: [], muska: [] });
  const [sessions, setSessions] = useState(DEFAULT_SESSIONS);
  const [delivery, setDelivery] = useState<Delivery>("novi_sad");
  const [form, setForm] = useState(EMPTY_FORM);
  const [errors, setErrors] = useState<Errors>({});
  const [dedication, setDedication] = useState("");
  /** Who it is from, as she reads it - null: the buyer's first name, as typed. */
  const [fromName, setFromName] = useState<string | null>(null);
  /** "poklonila" - null: guessed from the box (a men's box is mostly bought by her). */
  const [fromFemale, setFromFemale] = useState<boolean | null>(null);
  const [payment, setPayment] = useState<Payment>("pouzece");
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);

  const services = catalog[version];
  const regionIds = picked[version];
  const her = version === "zenska" ? "ona" : "on";
  const pickup = delivery === "studio";
  const signer = fromName ?? firstWord(form.name);
  const signerFemale = fromFemale ?? version === "muska";
  const giftMode = orderMode(mode, sessions);
  const quote = quoteGift({ version, mode: giftMode, amount, regionIds, sessions }, services);

  // ── Open / close (same motion as the booking modal) ───────────────────────
  const sheetRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    if (!open) {
      setShown(false);
      unlockBodyScroll();
      return;
    }
    lockBodyScroll();
    const raf = requestAnimationFrame(() => {
      setShown(true);
      sheetRef.current?.focus({ preventScroll: true });
    });
    return () => { cancelAnimationFrame(raf); unlockBodyScroll(); };
  }, [open]);

  // Every step starts at the top.
  useEffect(() => { bodyRef.current?.scrollTo({ top: 0 }); }, [step]);

  // ── Meta (lib/metaPaketic.ts) - each once per page load ──────────────────
  // Mounted on the first opening and kept until the page is left.
  const startSent = useRef(false);
  const checkoutSent = useRef(false);
  useEffect(() => {
    if (!open || startSent.current) return;
    startSent.current = true;
    trackPaketic("PaketicStart");
  }, [open]);

  function resetAll() {
    setStep("za"); setDir("fwd"); setVersion("zenska"); setMode("iznos"); setAmount(DEFAULT_AMOUNT);
    setPicked({ zenska: [], muska: [] }); setSessions(DEFAULT_SESSIONS);
    setDelivery("novi_sad"); setForm(EMPTY_FORM); setErrors({}); setDedication("");
    setPayment("pouzece"); setProblem(null); setDone(null);
  }

  function close() {
    if (sending) return;
    onClose();
    // After a finished order the next opening starts fresh; otherwise an
    // accidental close keeps everything picked so far.
    if (step === "hvala") setTimeout(resetAll, 350);
  }

  // ── Moving between steps ──────────────────────────────────────────────────
  const flow = FLOWS[mode];
  const idx = flow.indexOf(step);
  const progress = step === "hvala" ? 1 : (idx + 1) / (flow.length + 1);

  function go(to: StepId, d: "fwd" | "back" = "fwd") {
    if (to === "podaci" && !checkoutSent.current) {
      checkoutSent.current = true;
      // The offer as the footer shows it right now.
      trackPaketic("PaketicCheckout", {
        value: quote.ok ? quote.total : undefined,
        currency: "RSD",
        gift_version: version,
        gift_mode: giftMode,
      });
    }
    setDir(d);
    setProblem(null);
    setStep(to);
  }
  /** `m` - the flow just picked (setMode has not landed yet). */
  function next(m: Mode = mode) {
    const f = FLOWS[m];
    const i = f.indexOf(step);
    if (i >= 0 && i < f.length - 1) go(f[i + 1]);
  }
  function back() {
    if (step === "hvala" || idx <= 0) { close(); return; }
    go(flow[idx - 1], "back");
  }

  // Tap-only steps: light the card, then move on - one move per tap, however
  // many taps land in that beat.
  const moving = useRef(false);
  function afterBeat(move: () => void) {
    if (moving.current) return;
    moving.current = true;
    setTimeout(() => { moving.current = false; move(); }, TAP_BEAT_MS);
  }
  function pickVersion(v: GiftVersion) {
    // Region artwork warms up at idle while the next step is read.
    preloadRegionArt(VERSION_GENDER[v]);
    setVersion(v);
    afterBeat(() => next());
  }
  function pickMode(m: Mode) { setMode(m); afterBeat(() => next(m)); }
  function pickDelivery(d: Delivery) {
    // The form changes with the delivery - no red lines left from the last attempt.
    setErrors({});
    setDelivery(d);
    afterBeat(() => next());
  }

  function setField(k: keyof typeof EMPTY_FORM, v: string) {
    setForm((s) => ({ ...s, [k]: v }));
    if (k in errors) setErrors((e) => ({ ...e, [k]: undefined }));
  }

  function validate(): Errors {
    const e: Errors = {};
    if (form.name.trim().length < 2) e.name = FIELD_MESSAGES.name;
    if (form.phone.replace(/\D/g, "").length < 6) e.phone = FIELD_MESSAGES.phone;
    // Required: the order and its QR code reach the buyer only by email.
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(form.email.trim())) e.email = FIELD_MESSAGES.email;
    if (!pickup && form.address.trim().length < 3) e.address = FIELD_MESSAGES.address;
    if (delivery === "posta" && form.city.trim().length < 2) e.city = FIELD_MESSAGES.city;
    if (delivery === "posta" && form.postal_code.trim().length < 4) e.postal_code = FIELD_MESSAGES.postal_code;
    return e;
  }

  function confirmDetails() {
    const e = validate();
    setErrors(e);
    const first = Object.keys(e)[0];
    if (first) { document.getElementById(`pk-${first}`)?.focus(); return; }
    next();
  }

  async function submit() {
    if (!quote.ok || sending) return;
    setProblem(null);
    setSending(true);
    try {
      const res = await fetch("/api/paketici", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          version, mode: giftMode, amount,
          region_ids: regionIds,
          sessions,
          expected_total: quote.total,
          dedication: dedication.trim(), delivery, payment,
          ...form,
          from_name: signer.trim(),
          from_female: signerFemale,
          // The ad click, for the purchase's server event (fbc).
          fbclid: currentFbclid(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        const remaining = typeof data.remaining === "number" && Number.isFinite(data.remaining) ? data.remaining : null;
        if (remaining != null) announceStock(remaining);
        // Browser copy only - /api/paketici sends the server copy under the same id.
        const orderNo = Number(data.order_no);
        if (Number.isFinite(orderNo)) {
          trackPaketic(
            "PaketicPurchase",
            paketicPurchaseData({ orderNo, total: data.total, version, mode: giftMode, delivery, payment }),
            { eventId: paketicPurchaseEventId(orderNo), capi: false },
          );
        }
        setDone({
          code: typeof data.code === "string" && data.code ? data.code : null,
          total: data.total,
          name: form.name.trim(),
          phone: form.phone.trim(),
          pickup,
          version,
        });
        go("hvala");
        return;
      }
      if (data.error === "sold_out") {
        announceStock(0);
        setProblem("Nažalost, upravo je otišao poslednji paketić.");
      } else if (data.error === "price") {
        setProblem(`Cena se u međuvremenu promenila (sada ${formatRsd(data.total)}). Osveži stranicu i pošalji ponovo.`);
      } else if (data.error === "invalid" && data.field in FIELD_MESSAGES) {
        setErrors({ [data.field as Field]: FIELD_MESSAGES[data.field as Field] });
        go("podaci", "back");
      } else {
        setProblem("Porudžbina nije poslata. Pokušaj ponovo ili nas pozovi: 065 373 8991.");
      }
    } catch {
      setProblem("Nema veze sa internetom. Pokušaj ponovo ili nas pozovi: 065 373 8991.");
    } finally {
      setSending(false);
    }
  }

  // ── The question, and at most one short line under it ─────────────────────
  const question = step === "podaci" ? DETAILS_QUESTION[delivery] : QUESTION[step];
  const hint =
    step === "regije" ? "Možeš više njih."
    : step === "broj" ? regionsPrice(regionIds, services).names.join(" + ")
    : step === "posveta" ? "Nije obavezno - pišemo je rukom."
    : null;

  // ── Footer: the running total + the step's button ─────────────────────────
  const totalLine = quote.ok ? (
    <div className="mb-2.5 flex items-baseline justify-between gap-3 font-poppins">
      <span className="min-w-0 truncate text-[13px] text-foreground/55">
        Ukupno{quote.bonus && <span className="text-accent"> · + {bonusName(quote.bonus).toLowerCase()} gratis</span>}
      </span>
      <span className="shrink-0 text-lg font-bold text-accent tabular-nums">{formatRsd(quote.total)}</span>
    </div>
  ) : null;

  let footer: ReactNode = null;
  if (step === "iznos" || step === "broj") {
    footer = (
      <>
        {totalLine ?? (
          <p className="mb-2.5 text-center font-poppins text-[13px] text-foreground/55">
            Paketić počinje od {formatRsd(MIN_TOTAL)} - dodaj tretman.
          </p>
        )}
        <PrimaryButton disabled={!quote.ok} onClick={() => next()}>NASTAVI</PrimaryButton>
      </>
    );
  } else if (step === "regije") {
    const { perSession, names } = regionsPrice(regionIds, services);
    // Counts these regions reach the minimum with; the chosen count moves up to
    // the nearest one that does, so the next step never opens below the minimum.
    const fits = COUNTS.filter((n) => quoteGift({ version, mode: "regije", regionIds, sessions: n }, services).ok);
    const tooSmall = regionIds.length > 0 && fits.length === 0;
    footer = (
      <>
        <p className="mb-2.5 truncate text-center font-poppins text-[13px] text-foreground/55">
          {regionIds.length === 0
            ? "Izaberi bar jednu regiju."
            : tooSmall
              ? `Dodaj još regiju - paketić počinje od ${formatRsd(MIN_TOTAL)}.`
              : <>{names.join(" + ")} · <span className="font-semibold text-accent">{formatNumber(perSession)} RSD</span> po tretmanu</>}
        </p>
        <PrimaryButton
          disabled={regionIds.length === 0 || tooSmall}
          onClick={() => {
            if (!fits.includes(sessions)) setSessions(fits.find((n) => n > sessions) ?? fits[fits.length - 1]);
            next();
          }}
        >
          NASTAVI
        </PrimaryButton>
      </>
    );
  } else if (step === "podaci") {
    footer = <>{totalLine}<PrimaryButton onClick={confirmDetails}>NASTAVI</PrimaryButton></>;
  } else if (step === "posveta") {
    footer = <>{totalLine}<PrimaryButton onClick={() => next()}>{dedication.trim() ? "NASTAVI" : "PRESKOČI"}</PrimaryButton></>;
  } else if (step === "pregled") {
    footer = (
      <>
        <PrimaryButton disabled={sending || !quote.ok} onClick={submit}>
          {sending ? (
            <span className="flex items-center justify-center gap-2"><Loader2 size={18} className="animate-spin" /> ŠALJEM…</span>
          ) : (
            `${pickup ? "REZERVIŠI" : "PORUČI"} · ${quote.ok ? formatRsd(quote.total) : ""}`
          )}
        </PrimaryButton>
        <p className="mt-2 text-center font-poppins text-[11px] text-foreground/45">
          Plaćaš {pickup ? "pri preuzimanju" : "pouzećem"}. Slanjem prihvataš{" "}
          <Link href="/uslovi-koriscenja" className="underline underline-offset-2">uslove korišćenja</Link>.
        </p>
      </>
    );
  } else if (step === "hvala") {
    // The one thing to do now: keep the ticket. Closing is the X at the top.
    footer = done?.code
      ? <SaveGiftImage code={done.code} label="SAČUVAJ KARTU" className="w-full tracking-widest" />
      : <PrimaryButton onClick={close}>ZATVORI</PrimaryButton>;
  }

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div
      className="fixed inset-0 z-80 flex"
      style={{ visibility: open ? "visible" : "hidden", transition: open ? "visibility 0s" : "visibility 0s linear 0.3s" }}
      aria-hidden={!open}
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } }}
    >
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="pk-flow-title"
        tabIndex={-1}
        className={`pk-sheet relative flex h-full w-full flex-col overflow-hidden text-left outline-none ${
          shown ? "opacity-100 scale-100 translate-y-0" : "opacity-0 scale-95 translate-y-4"
        }`}
      >
        {/* New Year: fairy lights along the top, snow behind the steps */}
        <Snow contained />
        <Garland compact />

        {/* Header */}
        <div className="relative z-[1] mx-auto flex w-full max-w-xl shrink-0 items-center justify-between px-2.5 pt-[calc(env(safe-area-inset-top)+1.1rem)]">
          <button
            type="button"
            onClick={back}
            className={`flex h-11 w-11 items-center justify-center rounded-full hover:bg-foreground/5 cursor-pointer ${step === "hvala" ? "invisible" : ""}`}
            aria-label="Nazad"
          >
            <ArrowLeft size={20} />
          </button>
          <p id="pk-flow-title" className="font-playfair text-[1.4rem] metal-text pk-glow-text">Infinity paketić</p>
          <button type="button" onClick={close} className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-foreground/5 cursor-pointer" aria-label="Zatvori">
            <X size={20} />
          </button>
        </div>

        <div className="relative z-[1] mx-auto w-full max-w-xl shrink-0 px-4 pb-3 pt-1">
          <div
            className="h-1 rounded-full bg-foreground/10"
            role="progressbar"
            aria-label="Napredak porudžbine"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress * 100)}
          >
            <div className="pk-glow h-full rounded-full metal transition-[width] duration-500 ease-out" style={{ width: `${progress * 100}%` }} />
          </div>
          {question && (
            <div key={step} className={`mt-3 pk-step-${dir}`}>
              <p className="font-poppins text-xl font-medium leading-snug text-foreground/90">{question}</p>
              {hint && <p className="mt-0.5 truncate font-poppins text-[13px] text-foreground/50">{hint}</p>}
            </div>
          )}
        </div>

        {/* Body */}
        <div ref={bodyRef} className="relative z-[1] min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain">
          {/* pt / pb: room for the chosen card's glow at the edges of the scroll area */}
          <div key={step} className={`mx-auto w-full max-w-xl px-4 pt-2 pb-6 pk-step-${dir}`}>
            {step === "za" && <StepFor version={version} onPick={pickVersion} active={open} />}
            {step === "nacin" && <StepMode mode={mode} her={her} onPick={pickMode} />}
            {step === "iznos" && (
              <>
                <AmountPicker version={version} services={services} amount={amount} setAmount={setAmount} />
                <BonusTrack
                  version={version}
                  services={services}
                  tier={tierForAmount(amount)}
                  at={(t) => `od ${formatNumber(AMOUNT_TIERS.find((x) => x.tier === t)!.min)}`}
                  onPick={(t) => setAmount(AMOUNT_TIERS.find((x) => x.tier === t)!.min)}
                />
              </>
            )}
            {step === "regije" && (
              <RegionPicker version={version} services={services} ids={regionIds} setIds={(ids) => setPicked((p) => ({ ...p, [version]: ids }))} />
            )}
            {step === "broj" && (
              <>
                <SessionsPicker sessions={sessions} setSessions={setSessions} names={regionsPrice(regionIds, services).names} />
                <BonusTrack
                  version={version}
                  services={services}
                  regionIds={regionIds}
                  tier={tierForSessions(sessions)}
                  at={(t) => `${t} tretmana`}
                  onPick={setSessions}
                />
              </>
            )}
            {step === "dostava" && <StepDelivery delivery={delivery} onPick={pickDelivery} />}
            {step === "podaci" && <StepDetails delivery={delivery} form={form} errors={errors} setField={setField} />}
            {step === "posveta" && (
              <StepDedication
                dedication={dedication} setDedication={setDedication}
                signer={signer} setSigner={setFromName}
                signerFemale={signerFemale} setSignerFemale={setFromFemale}
              />
            )}
            {step === "pregled" && (
              <StepReview
                version={version}
                mode={giftMode}
                quote={quote}
                delivery={delivery}
                form={form}
                dedication={dedication}
                payment={payment}
                setPayment={setPayment}
                problem={problem}
              />
            )}
            {step === "hvala" && done && <StepDone done={done} />}
          </div>
        </div>

        {/* Sticky footer */}
        {footer && (
          <div className="relative z-[1] shrink-0 bg-[#120A0E] px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-12px_24px_-12px_rgba(0,0,0,0.6)]">
            <div className="mx-auto w-full max-w-xl">{footer}</div>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Buttons ───────────────────────────────────────────────────────────────────

function PrimaryButton({ disabled, onClick, children }: { disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`${disabled ? "" : "glow-halo"} metal relative w-full h-14 rounded-full font-poppins text-[15px] font-semibold tracking-widest cursor-pointer transition-transform active:scale-[0.97] disabled:opacity-45 disabled:cursor-not-allowed`}
      style={{ "--glow": "var(--accent)" } as CSSProperties}
    >
      {children}
    </button>
  );
}

function RoundButton({ label, disabled, onClick, children, big }: {
  label: string; disabled?: boolean; onClick: () => void; children: ReactNode; big?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={`${big ? "h-14 w-14" : "h-11 w-11"} flex shrink-0 items-center justify-center rounded-full border border-accent/35 text-accent shadow-[0_0_14px_rgba(217,180,111,0.18)] transition-colors hover:border-accent active:scale-95 disabled:pointer-events-none disabled:opacity-30 cursor-pointer`}
    >
      {children}
    </button>
  );
}

/** A big tappable row - tap-only steps move on by themselves. A faint gold
    ring on every card; the chosen one glows (`glow-halo`). */
function ChoiceCard({ on, onClick, i, children }: { on: boolean; onClick: () => void; i: number; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      style={{ ...CARD_IN(i), "--glow": "var(--accent)" } as CSSProperties}
      className={`bm-card-in relative flex w-full items-center gap-4 rounded-3xl border px-4 py-3.5 text-left transition-colors duration-150 cursor-pointer active:scale-[0.99] ${
        on ? "glow-halo border-accent bg-accent/10" : "glow-card border-foreground/10 bg-foreground/[0.03] hover:border-accent/40"
      }`}
    >
      {children}
      <ChevronRight size={20} className={`ml-auto shrink-0 ${on ? "text-accent" : "text-foreground/30"}`} />
    </button>
  );
}

// ── Steps ─────────────────────────────────────────────────────────────────────

/**
 * Two tall tiles side by side, so the box is seen before anything is asked
 * about it: "Za nju" plays the clip of her box opened (the landing's
 * #kutija), "Za njega" shows the drawn box with the blue ribbon - his box
 * is a different one, so her clip would promise the wrong thing.
 * `active`: the sheet is open - the clip plays only then.
 */
function StepFor({ version, onPick, active }: { version: GiftVersion; onPick: (v: GiftVersion) => void; active: boolean }) {
  return (
    <div className="grid grid-cols-2 gap-3 pt-1">
      <ForTile on={version === "zenska"} onClick={() => onPick("zenska")} i={0} title="Za nju">
        <BoxClip playing={active} />
      </ForTile>
      <ForTile on={version === "muska"} onClick={() => onPick("muska")} i={1} title="Za njega">
        <span className="absolute inset-0 flex items-center justify-center bg-[radial-gradient(circle_at_50%_42%,rgba(134,168,220,0.16),transparent_62%)] pb-10">
          <GiftBox uid="za-muska" ribbon="blue" className="w-[72%] max-w-[11rem]" />
        </span>
      </ForTile>
    </div>
  );
}

/** One of the two: a picture filling the tile, the name over its bottom edge. */
function ForTile({ on, onClick, i, title, children }: { on: boolean; onClick: () => void; i: number; title: string; children: ReactNode }) {
  return (
    // The halo draws outside the box, so the clipping is on the inner frame.
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      aria-label={title}
      style={{ ...CARD_IN(i), "--glow": "var(--accent)" } as CSSProperties}
      className={`bm-card-in relative block aspect-[9/16] max-h-[64svh] w-full rounded-3xl transition-transform duration-150 cursor-pointer active:scale-[0.98] ${
        on ? "glow-halo" : "glow-card"
      }`}
    >
      <span className={`absolute inset-0 overflow-hidden rounded-3xl border bg-foreground/[0.03] transition-colors duration-150 ${
        on ? "border-accent" : "border-foreground/10 hover:border-accent/40"
      }`}>
        {children}
        <span className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 bg-gradient-to-t from-black/80 via-black/40 to-transparent px-4 pt-10 pb-3.5">
          <span className="font-playfair text-[1.55rem] leading-none text-white">{title}</span>
          <ChevronRight size={20} className={`shrink-0 ${on ? "text-accent" : "text-white/45"}`} />
        </span>
      </span>
    </button>
  );
}

/** Her box, opened - plays while the sheet is open, stays on its first frame under reduced motion. */
function BoxClip({ playing }: { playing: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    // iOS autoplays only a muted video; React does not always write the attribute.
    v.muted = true;
    if (playing && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) void v.play().catch(() => { /* the poster stays */ });
    else v.pause();
  }, [playing]);
  return (
    <video
      ref={ref}
      className="absolute inset-0 h-full w-full object-cover"
      poster={BOX_CLIP_POSTER}
      muted
      loop
      playsInline
      preload="auto"
      disablePictureInPicture
      aria-hidden="true"
    >
      <source src={BOX_CLIP_SRC} type="video/mp4" />
    </video>
  );
}

function StepMode({ mode, her, onPick }: { mode: Mode; her: string; onPick: (m: Mode) => void }) {
  const cards: { m: Mode; Icon: typeof Coins; title: string; text: string; tag?: string }[] = [
    { m: "iznos", Icon: Coins, title: "Iznos", text: `${her === "ona" ? "Ona" : "On"} bira tretmane`, tag: "Najlakše" },
    { m: "tretmani", Icon: Layers, title: "Regije i broj tretmana", text: "Ti biraš šta i koliko puta" },
  ];
  return (
    <div className="flex flex-col gap-2.5 pt-1">
      {cards.map((c, i) => (
        <ChoiceCard key={c.m} on={mode === c.m} onClick={() => onPick(c.m)} i={i}>
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-accent/12 text-accent">
            <c.Icon size={22} strokeWidth={1.8} />
          </span>
          <span className="min-w-0">
            <span className="flex items-center gap-2">
              <span className="font-poppins text-[17px] font-semibold text-foreground">{c.title}</span>
              {c.tag && <span className="rounded-full metal px-2 py-0.5 font-poppins text-[10px] font-bold uppercase tracking-wider">{c.tag}</span>}
            </span>
            <span className="mt-0.5 block font-poppins text-[13px] text-foreground/60">{c.text}</span>
          </span>
        </ChoiceCard>
      ))}
    </div>
  );
}

// The slider spends 60% of its length on 12.000–70.000, where every free
// treatment lies, and the rest on 75.000–150.000 - so the gifts on it sit
// apart and each 5.000 step there is easy to hit with a thumb.
const TOP_IDX = AMOUNTS.indexOf(AMOUNT_TIERS[AMOUNT_TIERS.length - 1].min);
const LAST_IDX = AMOUNTS.length - 1;
const TOP_AT = 0.6;
const RANGE_MAX = 1000;
const RANGE_KEYS: Record<string, number> = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -2, PageUp: 2 };

/** Where on the slider (0…1) an amount index sits. */
function sliderPos(i: number): number {
  return i <= TOP_IDX ? (i / TOP_IDX) * TOP_AT : TOP_AT + ((i - TOP_IDX) / (LAST_IDX - TOP_IDX)) * (1 - TOP_AT);
}

/** The amount index nearest to a slider position. */
function sliderIdx(p: number): number {
  return p <= TOP_AT
    ? Math.round((p / TOP_AT) * TOP_IDX)
    : TOP_IDX + Math.round(((p - TOP_AT) / (1 - TOP_AT)) * (LAST_IDX - TOP_IDX));
}

/**
 * The amount: big number, a slider over every allowed sum with a glowing gift
 * at each bonus step (tap one to jump there), and what the sum is enough for.
 * The free treatment it brings is the track below (BonusTrack) and the footer.
 */
function AmountPicker({ version, services, amount, setAmount }: {
  version: GiftVersion; services: GiftService[]; amount: number; setAmount: (a: number) => void;
}) {
  const idx = Math.max(0, AMOUNTS.indexOf(amount));
  const tier = tierForAmount(amount);
  const fill = sliderPos(idx) * 100;
  const examples = AMOUNT_EXAMPLES[version].flatMap((names) => {
    const ids = idsByNames(names, services);
    if (ids.length === 0) return [];
    const { perSession, names: shown } = regionsPrice(ids, services);
    const n = perSession > 0 ? Math.floor(amount / perSession) : 0;
    return n > 0 ? [`${n >= 8 ? "ceo ciklus" : `${n}×`} ${shown.join(" + ").toLowerCase()}`] : [];
  });
  const step = (d: number) => setAmount(AMOUNTS[Math.min(LAST_IDX, Math.max(0, idx + d))]);

  return (
    <div className="pt-1">
      <p className="text-center">
        <span className="font-playfair text-[3rem] leading-none text-foreground tabular-nums">{formatNumber(amount)}</span>
        <span className="ml-1.5 font-poppins text-base text-foreground/55">RSD</span>
      </p>

      <div className="mt-2 flex items-end gap-2.5">
        <RoundButton label="Smanji iznos" disabled={idx === 0} onClick={() => step(-1)}>
          <Minus size={18} />
        </RoundButton>
        <div className="relative flex-1 pt-9">
          {AMOUNT_TIERS.map((t) => {
            const reached = amount >= t.min;
            const current = tier === t.tier;
            return (
              <button
                key={t.min}
                type="button"
                onClick={() => setAmount(t.min)}
                aria-label={`${formatRsd(t.min)} - ${bonusFor(version, t.tier, services)?.label ?? ""} gratis`}
                className={`absolute top-0 flex h-7 w-7 -translate-x-1/2 items-center justify-center rounded-full transition-colors duration-200 cursor-pointer active:scale-90 ${
                  current ? "metal glow-halo" : reached ? "metal pk-glow" : "border-2 border-accent/70 bg-[#1E1017] text-accent shadow-[0_0_12px_rgba(217,180,111,0.35)]"
                }`}
                style={{ left: `calc(15px + (100% - 30px) * ${sliderPos(AMOUNTS.indexOf(t.min))})`, "--glow": "var(--accent)" } as CSSProperties}
              >
                <Gift size={15} strokeWidth={2.2} />
              </button>
            );
          })}
          <input
            type="range"
            className="pk-range"
            min={0}
            max={RANGE_MAX}
            step={1}
            value={Math.round(sliderPos(idx) * RANGE_MAX)}
            onChange={(e) => setAmount(AMOUNTS[sliderIdx(Number(e.target.value) / RANGE_MAX)])}
            onKeyDown={(e) => {
              // One key press = one 5.000 step (the range's own steps are finer).
              if (e.key === "Home" || e.key === "End") {
                e.preventDefault();
                setAmount(AMOUNTS[e.key === "Home" ? 0 : LAST_IDX]);
              } else if (RANGE_KEYS[e.key]) {
                e.preventDefault();
                step(RANGE_KEYS[e.key]);
              }
            }}
            aria-label="Iznos vouchera"
            aria-valuetext={formatRsd(amount)}
            style={{ "--fill": `${fill}%` } as CSSProperties}
          />
        </div>
        <RoundButton label="Povećaj iznos" disabled={idx === LAST_IDX} onClick={() => step(1)}>
          <Plus size={18} />
        </RoundButton>
      </div>

      {examples.length > 0 && (
        <p className="mt-2 text-center font-poppins text-[12px] leading-relaxed text-foreground/55">
          Dovoljno za npr. {examples.join(" · ")}
        </p>
      )}
    </div>
  );
}

/** Every region as a tile with its artwork - the same posters as the booking modal. */
function RegionPicker({ version, services, ids, setIds }: {
  version: GiftVersion; services: GiftService[]; ids: string[]; setIds: (ids: string[]) => void;
}) {
  const regions = pickableRegions(services);
  const gender = VERSION_GENDER[version];

  return (
    <div className="mt-1 grid grid-cols-3 gap-2 pt-1">
      {regions.map((r, i) => {
        const on = ids.includes(r.id);
        const art = getRegionArt(r.name, gender);
        const Icon = getIcon(r.name);
        return (
          <button
            key={r.id}
            type="button"
            onClick={() => setIds(toggleRegion(ids, r.id, services))}
            aria-pressed={on}
            style={{ ...CARD_IN(i), "--glow": "var(--accent)" } as CSSProperties}
            className={`bm-card-in group relative flex flex-col items-center rounded-2xl border px-1.5 pt-2 pb-2.5 text-center transition-colors duration-150 cursor-pointer ${
              on ? "glow-halo border-accent bg-accent/12" : "glow-card border-foreground/10 bg-foreground/[0.03]"
            }`}
          >
            {on && (
              <span className="absolute -right-1 -top-1 z-[1] flex h-5 w-5 items-center justify-center rounded-full bg-accent text-on-accent">
                <Check size={12} strokeWidth={3} />
              </span>
            )}
            {art ? (
              <RegionThumb
                art={art}
                selected={on}
                // Same `sizes` as preloadRegionArt, so the preload is a cache hit.
                sizes={isFullBody(r.name) ? HERO_THUMB_SIZES : THUMB_SIZES}
                revealDelay={Math.min(i, 5) * 60 + CARD_IN_MS}
                className="h-[4.5rem] w-[4.5rem] sm:h-24 sm:w-24"
              />
            ) : (
              <span className="flex h-[4.5rem] w-[4.5rem] items-center justify-center sm:h-24 sm:w-24">
                <Icon size={26} className={on ? "text-accent" : "text-foreground/40"} />
              </span>
            )}
            <span className="mt-1 block w-full truncate font-poppins text-[14px] font-medium text-foreground">{r.name}</span>
            <span className="block font-poppins text-[11px] text-foreground/50 tabular-nums">{formatNumber(r.price)} RSD</span>
          </button>
        );
      })}
    </div>
  );
}

/** Face treatments (Nausnice, Brada, 1/2 lica, Celo lice…) - the words the booking icons go by (components/booking/shared.tsx). */
const isFaceRegion = (name: string) => /lice|lica|nausnice|brada/i.test(name);

/**
 * The studio's minimum for a lasting result - the body 6 treatments, the face
 * 10. Always a single number, never a range (the owner's wording, 18. 12. 2026),
 * and only for what was picked; ✓ once a body-only choice reaches it.
 */
function minimumLine(names: string[], sessions: number): string {
  const face = names.some(isFaceRegion);
  const body = names.some((n) => !isFaceRegion(n));
  if (face && body) return "Minimalno 6 tretmana za telo, 10 za lice";
  if (face) return "Minimalno 10 tretmana za lice";
  return `Minimalno 6 tretmana za telo${sessions >= 6 ? " ✓" : ""}`;
}

/** Any count from 2 to 8 and the minimum for the picked regions; the bonus is the track below, the sum the footer. */
function SessionsPicker({ sessions, setSessions, names }: { sessions: number; setSessions: (n: number) => void; names: string[] }) {
  return (
    <div className="pt-1 text-center">
      <div className="flex items-center justify-center gap-6">
        <RoundButton big label="Manje tretmana" disabled={sessions <= MIN_SESSIONS} onClick={() => setSessions(sessions - 1)}>
          <Minus size={22} />
        </RoundButton>
        <span className="w-16 font-playfair text-[3.5rem] leading-none text-foreground tabular-nums" aria-live="polite">{sessions}</span>
        <RoundButton big label="Više tretmana" disabled={sessions >= MAX_SESSIONS} onClick={() => setSessions(sessions + 1)}>
          <Plus size={22} />
        </RoundButton>
      </div>
      <p className="mt-4 font-poppins text-[13px] text-foreground/55">
        {minimumLine(names, sessions)}
      </p>
    </div>
  );
}

/**
 * The free treatment's three steps (3 · 6 · 8) as gift tiles. One free
 * treatment per box - the highest step reached: it glows, the ones below it
 * are crossed out (replaced), the ones above wait in dashed gold. A tap on a
 * tile moves the choice to that step.
 */
function BonusTrack({ version, services, regionIds = [], tier, at, onPick }: {
  version: GiftVersion; services: GiftService[]; regionIds?: string[]; tier: Tier;
  at: (t: 3 | 6 | 8) => string; onPick: (t: 3 | 6 | 8) => void;
}) {
  return (
    <div className="mt-6">
      <p className="text-center font-poppins text-eyebrow uppercase tracking-[0.16em] text-foreground/55">Gratis tretman uz paketić</p>
      <div className="mt-2.5 grid grid-cols-3 gap-2">
        {PACKAGE_SIZES.map((t) => {
          const reached = tier >= t;
          const current = tier === t;
          const b = bonusFor(version, t, services, regionIds);
          return (
            <button
              key={t}
              type="button"
              onClick={() => onPick(t)}
              aria-pressed={current}
              style={{ "--glow": "var(--accent)" } as CSSProperties}
              className={`relative flex flex-col items-center rounded-2xl border px-1.5 pt-3 pb-2.5 text-center transition-colors duration-200 cursor-pointer active:scale-95 ${
                current ? "glow-halo border-accent bg-accent/15" : reached ? "border-accent/25 bg-accent/[0.04]" : "border-accent/25 bg-foreground/[0.03] hover:border-accent/50"
              }`}
            >
              <span
                key={`${t}-${current}`}
                className={`relative flex h-11 w-11 items-center justify-center rounded-full ${
                  current ? "metal pk-glow pk-won" : reached ? "metal opacity-40" : "border-2 border-dashed border-accent/55 text-accent"
                }`}
              >
                <Gift size={20} strokeWidth={2} />
                {current && (
                  <span className="absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full border border-accent bg-[#120A0E] text-accent">
                    <Check size={11} strokeWidth={3} />
                  </span>
                )}
              </span>
              <span className={`mt-2 font-poppins text-[12.5px] leading-tight ${
                current ? "font-semibold text-accent" : reached ? "text-foreground/40 line-through decoration-foreground/30" : "font-medium text-foreground/85"
              }`}>
                {b && (b.repeat ? "+1 tretman" : b.label)}
              </span>
              <span className="mt-0.5 font-poppins text-[10.5px] text-foreground/45 tabular-nums">{at(t)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

const DELIVERIES: { id: Delivery; title: string; text: string; Icon: typeof Truck }[] = [
  { id: "novi_sad", title: "Dostava u Novom Sadu", text: "Donosimo ga na adresu", Icon: Truck },
  { id: "posta", title: "Van Novog Sada", text: "Šaljemo ga poštom", Icon: Package },
  { id: "studio", title: "Preuzimam u studiju", text: STUDIO_ADDRESS, Icon: Store },
];

function StepDelivery({ delivery, onPick }: { delivery: Delivery; onPick: (d: Delivery) => void }) {
  return (
    <div className="flex flex-col gap-2.5 pt-1">
      {DELIVERIES.map((d, i) => (
        <ChoiceCard key={d.id} on={delivery === d.id} onClick={() => onPick(d.id)} i={i}>
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-accent/12 text-accent">
            <d.Icon size={22} strokeWidth={1.8} />
          </span>
          <span className="min-w-0">
            <span className="block font-poppins text-[16px] font-semibold text-foreground">{d.title}</span>
            <span className="mt-0.5 block font-poppins text-[13px] text-foreground/60">{d.text}</span>
          </span>
        </ChoiceCard>
      ))}
      <p className="bm-card-in mt-2 flex items-center justify-center gap-1.5 font-poppins text-[13px] text-foreground/55" style={CARD_IN(3)}>
        <Wallet size={14} className="text-accent" /> Plaćaš tek kad ga dobiješ
      </p>
    </div>
  );
}

function inputClass(error?: string, multiline = false) {
  return `pk-input w-full ${multiline ? "min-h-[96px] py-3 resize-none" : "h-12"} rounded-xl border bg-foreground/[0.04] px-4 font-poppins text-[16px] text-foreground placeholder:text-foreground/30 outline-none transition-colors focus:border-accent ${
    error ? "border-red-400/70" : "border-foreground/12"
  }`;
}

function Input({ id, label, error, hint, className = "", ...rest }: {
  id: string; label: string; error?: string; hint?: string; className?: string;
} & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className={className}>
      <label htmlFor={`pk-${id}`} className="mb-1 block font-poppins text-[13px] font-medium text-foreground/70">{label}</label>
      <input id={`pk-${id}`} className={inputClass(error)} aria-invalid={!!error} {...rest} />
      {error
        ? <p className="mt-1 font-poppins text-[12px] text-red-300">{error}</p>
        : hint && <p className="mt-1 font-poppins text-[12px] text-foreground/40">{hint}</p>}
    </div>
  );
}

function StepDetails({ delivery, form, errors, setField }: {
  delivery: Delivery;
  form: typeof EMPTY_FORM;
  errors: Errors;
  setField: (k: keyof typeof EMPTY_FORM, v: string) => void;
}) {
  const bind = (k: keyof typeof EMPTY_FORM) => ({
    value: form[k],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setField(k, e.target.value),
  });
  return (
    <div className="grid grid-cols-2 gap-x-2.5 gap-y-3 pt-1">
      <Input id="name" label="Tvoje ime i prezime" error={errors.name} autoComplete="name" maxLength={120} className="col-span-2" {...bind("name")} />
      <Input id="phone" label="Telefon" error={errors.phone} type="tel" inputMode="tel" autoComplete="tel" placeholder="06x xxx xxxx" maxLength={30} className="col-span-2" {...bind("phone")} />
      <Input id="email" label="Email" hint="Tu stiže QR kod paketića." error={errors.email} type="email" inputMode="email" autoComplete="email" maxLength={200} className="col-span-2" {...bind("email")} />
      {delivery !== "studio" && (
        <>
          <Input id="address" label="Ulica i broj" error={errors.address} autoComplete="street-address" maxLength={200} className="col-span-2" {...bind("address")} />
          {delivery === "posta" && (
            <>
              <Input id="city" label="Mesto" error={errors.city} autoComplete="address-level2" maxLength={100} {...bind("city")} />
              <Input id="postal_code" label="Poštanski broj" error={errors.postal_code} inputMode="numeric" autoComplete="postal-code" maxLength={12} {...bind("postal_code")} />
            </>
          )}
          <Input id="delivery_note" label="Sprat, stan, interfon (nije obavezno)" maxLength={300} className="col-span-2" {...bind("delivery_note")} />
        </>
      )}
      {/* Bots fill every field - people never see this one. */}
      <input type="text" tabIndex={-1} autoComplete="off" aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 opacity-0" {...bind("website")} />
    </div>
  );
}

function StepDedication({ dedication, setDedication, signer, setSigner, signerFemale, setSignerFemale }: {
  dedication: string; setDedication: (s: string) => void;
  signer: string; setSigner: (s: string) => void; signerFemale: boolean; setSignerFemale: (f: boolean) => void;
}) {
  return (
    <div className="pt-1">
      {/* Who it is from - the first line she reads on her voucher */}
      <p className="font-poppins text-[13px] font-medium text-foreground/70">Od koga je poklon?</p>
      <div className="mt-2 flex gap-2">
        <label htmlFor="pk-from" className="sr-only">Tvoje ime</label>
        <input
          id="pk-from"
          className={`${inputClass()} min-w-0 flex-1`}
          value={signer}
          onChange={(e) => setSigner(e.target.value.slice(0, FROM_NAME_MAX))}
          maxLength={FROM_NAME_MAX}
          autoComplete="given-name"
          placeholder="Tvoje ime"
        />
        <div className="flex shrink-0 rounded-xl border border-foreground/12 p-1" role="radiogroup" aria-label="Poklonio ili poklonila">
          {([[false, "poklonio"], [true, "poklonila"]] as const).map(([female, word]) => (
            <button
              key={word}
              type="button"
              role="radio"
              aria-checked={signerFemale === female}
              onClick={() => setSignerFemale(female)}
              className={`rounded-lg px-3 font-poppins text-[14px] transition-colors cursor-pointer ${
                signerFemale === female ? "metal font-semibold" : "text-foreground/60"
              }`}
            >
              {word}
            </button>
          ))}
        </div>
      </div>

      {/* The card it will be written on, live */}
      <div
        className="pk-card-paper glow-halo relative mx-auto mt-2 w-[min(100%,260px)] -rotate-2 rounded-md px-5 pt-3.5 pb-4"
        style={{ "--glow": "var(--accent)" } as CSSProperties}
        aria-hidden="true"
      >
        <p className="font-poppins text-[9px] uppercase tracking-[0.3em] text-[#9C7535]">∞ Infinity</p>
        <p className="mt-1 font-poppins text-[11px] font-semibold text-[#3B2A1A]/75">{giftFromLine(signer, signerFemale)} paketić</p>
        <p className={`pk-hand mt-1.5 min-h-[58px] text-[22px] leading-[1.15] whitespace-pre-line break-words ${dedication ? "" : "opacity-40"}`}>
          {dedication || "Ovde stoji tvoja posveta…"}
        </p>
      </div>

      <label htmlFor="pk-dedication" className="sr-only">Posveta</label>
      <textarea
        id="pk-dedication"
        className={`${inputClass(undefined, true)} mt-4`}
        value={dedication}
        onChange={(e) => setDedication(e.target.value.slice(0, DEDICATION_MAX))}
        rows={3}
        maxLength={DEDICATION_MAX}
        placeholder="Za moju omiljenu osobu - srećna Nova godina!"
      />
      {dedication.length > DEDICATION_MAX - 40 && (
        <p className="mt-1 text-right font-poppins text-[12px] text-foreground/40 tabular-nums">{dedication.length}/{DEDICATION_MAX}</p>
      )}

    </div>
  );
}

function StepReview({ version, mode, quote, delivery, form, dedication, payment, setPayment, problem }: {
  version: GiftVersion; mode: GiftMode; quote: GiftQuote; delivery: Delivery; form: typeof EMPTY_FORM;
  dedication: string; payment: Payment; setPayment: (p: Payment) => void; problem: string | null;
}) {
  if (!quote.ok) return null;
  return (
    // Personal data: masked in Clarity recordings, like the booking modal's last step.
    <div className="pt-4" data-clarity-mask="true">
      {problem && (
        <p role="alert" className="mb-5 rounded-xl border border-accent/30 bg-accent/10 px-4 py-3 font-poppins text-[14px] text-foreground">
          {problem}
        </p>
      )}

      {/* The order, written out on paper - laid down first, then written */}
      <div className="bm-paper-in mx-auto w-full max-w-md px-1">
        <GiftSheet
          version={version}
          mode={mode}
          quote={quote}
          delivery={delivery}
          address={form.address}
          city={form.city}
          name={form.name}
          phone={form.phone}
          dedication={dedication}
          payment={payment}
        />
      </div>

      {/* The sheet already says "pouzećem"; a choice shows only once cards are on. */}
      {CARD_PAYMENTS_ON && (
        <div className="mt-6 grid gap-2" role="radiogroup" aria-label="Plaćanje">
          <PayOption
            on={payment === "pouzece"}
            onPick={() => setPayment("pouzece")}
            Icon={Wallet}
            title={delivery === "studio" ? "Plaćam pri preuzimanju" : "Pouzećem"}
            text={delivery === "studio" ? "Plaćaš kad dođeš po paketić" : "Plaćaš kad ti paketić stigne"}
          />
          <PayOption on={payment === "kartica"} onPick={() => setPayment("kartica")} Icon={CreditCard} title="Karticom na sajtu" text="Sigurno plaćanje karticom" />
        </div>
      )}
    </div>
  );
}

function PayOption({ on, onPick, Icon, title, text }: { on: boolean; onPick: () => void; Icon: typeof Wallet; title: string; text: string }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      onClick={onPick}
      className={`flex items-center gap-3 rounded-2xl border px-4 py-3 text-left transition-colors cursor-pointer ${
        on ? "border-accent bg-accent/10" : "border-foreground/10 bg-foreground/[0.03]"
      }`}
    >
      <Icon size={20} className={on ? "text-accent" : "text-foreground/50"} strokeWidth={1.8} />
      <span className="min-w-0 flex-1">
        <span className="block font-poppins text-[15px] font-semibold text-foreground">{title}</span>
        <span className="block font-poppins text-[12px] text-foreground/55">{text}</span>
      </span>
      <span className={`flex h-5 w-5 items-center justify-center rounded-full border ${on ? "border-accent bg-accent text-on-accent" : "border-foreground/25"}`}>
        {on && <Check size={12} strokeWidth={3} />}
      </span>
    </button>
  );
}


/**
 * After the order: the box's ticket (lib/server/giftCard.tsx), "printed" in
 * once it has loaded, and the three things that happen next - one line each.
 * The footer's button saves the ticket. The code books free treatments, so
 * the ticket is kept out of Clarity's recordings.
 */
function StepDone({ done }: { done: Done }) {
  const first = firstWord(done.name);
  const forHer = done.version === "zenska";
  const [printed, setPrinted] = useState(false);
  return (
    <div className="relative flex min-h-full flex-col items-center pt-1 text-center" role="status">
      {CONFETTI.map((style, i) => <span key={i} className="pk-confetti" style={style} aria-hidden="true" />)}
      <h3 className="flex items-center gap-2.5 font-playfair text-[1.65rem] leading-tight text-foreground">
        <span className="glow-halo metal relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full" style={{ "--glow": "var(--accent)" } as CSSProperties}>
          <Check size={16} strokeWidth={3} />
        </span>
        {first ? `Hvala, ${displayName(first)}!` : "Hvala!"}
      </h3>
      <p className="mt-1 max-w-sm font-poppins text-[13px] leading-snug text-foreground/60">
        Paketić je {done.pickup ? "rezervisan" : "poručen"}. Zovemo te na{" "}
        <span data-clarity-mask="true" className="font-semibold text-foreground/85">{done.phone}</span> da potvrdimo {done.pickup ? "preuzimanje" : "dostavu"}.
      </p>

      {done.code ? (
        <>
          <div data-clarity-mask="true" className="relative mt-4 aspect-[4/5] w-full max-w-[16rem]">
            {!printed && <div className="absolute inset-0 animate-pulse rounded-2xl bg-foreground/[0.05]" aria-hidden="true" />}
            {/* eslint-disable-next-line @next/next/no-img-element -- drawn on the server (lib/server/giftCard.tsx), nothing for next/image to do */}
            <img
              src={voucherImagePath(done.code)}
              alt={`Ulaznica za Infinity paketić - QR kod ${formatGiftCode(done.code)}`}
              width={1080}
              height={1350}
              onLoad={() => setPrinted(true)}
              className={`h-full w-full rounded-2xl ring-1 ring-accent/25 shadow-[0_18px_40px_-12px_rgba(0,0,0,0.7)] ${printed ? "pk-ticket-in" : "opacity-0"}`}
            />
          </div>

          <ol className="mt-6 grid w-full max-w-sm gap-3 text-left">
            <NextStep i={0} Icon={Download} title="Sačuvaj kartu" text="Poslali smo je i na tvoj email." />
            <NextStep i={1} Icon={Send} title="QR stiže i u kutiji" text={`Ne možeš da čekaš? Pošalji ${forHer ? "joj" : "mu"} kartu porukom.`} />
            <NextStep i={2} Icon={ScanLine} title={`${forHer ? "Ona" : "On"} skenira i otvara poklon`} text={`Tu zakazuje termine i vidi koliko ${forHer ? "joj" : "mu"} je ostalo.`} />
          </ol>
        </>
      ) : (
        <p className="mt-5 max-w-sm font-poppins text-[14px] text-foreground/70">
          Kartu sa QR kodom za {forHer ? "nju" : "njega"} šaljemo na tvoj email.
        </p>
      )}
    </div>
  );
}

/** One of the three next steps: an icon in a gold ring, a title, one short line. */
function NextStep({ i, Icon, title, text }: { i: number; Icon: typeof Download; title: string; text: string }) {
  return (
    <li className="bm-card-in flex items-center gap-3" style={{ animationDelay: `${450 + i * 120}ms` }}>
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-accent/40 bg-accent/10 text-accent">
        <Icon size={18} strokeWidth={1.9} />
      </span>
      <span className="min-w-0">
        <span className="block font-poppins text-[15px] font-semibold leading-tight text-foreground">{title}</span>
        <span className="block font-poppins text-[12.5px] leading-snug text-foreground/55">{text}</span>
      </span>
    </li>
  );
}
