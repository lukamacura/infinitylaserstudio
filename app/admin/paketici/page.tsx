"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  AlertCircle, ArrowRight, CalendarDays, Check, ExternalLink, Gift, Mail, MapPin, PenLine, Phone, RefreshCw,
  RotateCcw, ScanLine, Search, Store, Ticket, Truck, Undo2, Wallet, X,
} from "lucide-react";
import AdminHeader from "@/components/AdminHeader";
import AdminLogin from "@/components/AdminLogin";
import { useAdminAuth } from "@/lib/adminAuth";
import { useAdminLocation } from "@/lib/adminLocation";
import { getLocation, isLocationId, locationTheme } from "@/lib/locations";
import { giftBookingPath } from "@/lib/giftPromo";
import {
  GIFT_STATUS_LABEL, bindGiftCard, codeInQuery, fetchGiftOrders, giftLeft, giftStatus, updateGiftOrder,
  type GiftOrder, type GiftOrderChange, type GiftStatus,
} from "@/lib/giftOrders";
import {
  GIFT_LIMIT, formatGiftCode, formatRsd, normalizeGiftCode, treatmentsWord, voucherImagePath, voucherPath,
} from "@/lib/paketici";

const CARD = "bg-surface rounded-3xl border border-foreground/5 shadow-sm";
const SECTION = "text-[10px] font-bold font-poppins text-foreground/50 uppercase tracking-[0.2em] mb-3 px-1";
const ACTION = "inline-flex items-center gap-1.5 h-9 px-3 rounded-xl text-[13px] font-semibold font-poppins transition-colors cursor-pointer disabled:opacity-50";
const CHIP = "inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold font-poppins uppercase tracking-wider";

/** The order's way through the studio, in the order the sections show. */
const SECTIONS: { status: GiftStatus; title: string }[] = [
  { status: "nova", title: "Nove · pozovite kupca da potvrdi" },
  { status: "potvrdjena", title: "Potvrđene · spakujte i pošaljite" },
  { status: "poslata", title: "Poslate · čeka se preuzimanje" },
  { status: "preuzeta", title: "Preuzete · poklon je kod nje / njega" },
  { status: "otkazana", title: "Otkazane" },
];

/** The next step for an order, as one button; null when there is none. */
function nextStep(o: GiftOrder): { to: GiftStatus; label: string } | null {
  switch (giftStatus(o.status)) {
    case "nova": return { to: "potvrdjena", label: "Potvrđeno" };
    case "potvrdjena": return o.delivery === "studio" ? { to: "preuzeta", label: "Preuzeto" } : { to: "poslata", label: "Poslato" };
    case "poslata": return { to: "preuzeta", label: "Preuzeto" };
    default: return null;
  }
}

/** One step back - for a tap by mistake. */
function previousStatus(o: GiftOrder): GiftStatus | null {
  switch (giftStatus(o.status)) {
    case "potvrdjena": return "nova";
    case "poslata": return "potvrdjena";
    case "preuzeta": return o.delivery === "studio" ? "potvrdjena" : "poslata";
    default: return null;
  }
}

const BELGRADE = new Intl.DateTimeFormat("sr-RS", {
  timeZone: "Europe/Belgrade", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
});

/** "3.12. 14:20", Belgrade time. */
function stamp(iso: string): string {
  const p = Object.fromEntries(BELGRADE.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.day}.${p.month}. ${p.hour}:${p.minute}`;
}

const DAYS = ["ned", "pon", "uto", "sre", "čet", "pet", "sub"];

/** "2027-01-12" + "14:00" → "pon 12.1. u 14:00" */
function term(date: string, time: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return `${DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d}.${m}. u ${time}`;
}

/** Name, phone or email contains what was typed (phone by digits only). */
function matches(o: GiftOrder, q: string): boolean {
  const t = q.trim().toLowerCase();
  if (!t) return true;
  const digits = t.replace(/\D/g, "");
  return (
    o.customer_name.toLowerCase().includes(t) ||
    (o.customer_email ?? "").toLowerCase().includes(t) ||
    (o.from_name ?? "").toLowerCase().includes(t) ||
    (digits.length >= 3 && o.customer_phone.replace(/\D/g, "").includes(digits)) ||
    String(o.order_no) === t.replace(/^#/, "")
  );
}

/**
 * Paketići - every gift box ordered on /paketici, grouped by where it is:
 * new (call the buyer), confirmed (pack and send), sent, picked up, and
 * cancelled. Each card has what to pack (box, dedication), where it
 * goes, whether it is paid - and, once the box is in use, what is left of it,
 * counted from its bookings like the voucher page counts it.
 *
 * The search takes a code, a name or a phone - and a QR scanned with a USB
 * reader at the till (it types the whole address) opens that box. "Zakaži
 * sa paketićem" books a caller through the site's own form, box attached.
 *
 * ?kartica=<card>: a printed card scanned while packing (an unbound
 * /k/<card> sends the admin here). A banner names the card and every box
 * still being packed without one gets "Veži karticu".
 */
export default function PaketiciAdminPage() {
  const { authenticated: authState, signIn, signOut } = useAdminAuth();
  const authenticated = authState === true;
  const { location } = useAdminLocation();

  const [orders, setOrders] = useState<GiftOrder[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  /** The order whose "Otkaži" was tapped once - a second tap cancels it. */
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [showCancelled, setShowCancelled] = useState(false);
  /** The printed card being packed (?kartica=), null when none. */
  const [card, setCard] = useState<string | null>(null);

  const requestId = useRef(0);

  // Read the card from the address once, after hydration - an external system.
  useEffect(() => {
    setCard(normalizeGiftCode(new URLSearchParams(window.location.search).get("kartica") ?? ""));
  }, []);

  function closeCard() {
    setCard(null);
    window.history.replaceState(window.history.state, "", window.location.pathname);
  }

  const reload = useCallback(async () => {
    const id = ++requestId.current;
    try {
      const data = await fetchGiftOrders();
      if (id !== requestId.current) return;
      setOrders(data);
      setStatus("ready");
    } catch {
      if (id === requestId.current) setStatus((s) => (s === "ready" ? s : "failed"));
    }
  }, []);

  async function refresh() {
    setRefreshing(true);
    await reload();
    setRefreshing(false);
  }

  useEffect(() => {
    if (!authenticated) return;
    void reload();
  }, [authenticated, reload]);

  useEffect(() => {
    if (!authenticated) return;
    const onShow = () => { if (document.visibilityState === "visible") void reload(); };
    document.addEventListener("visibilitychange", onShow);
    return () => document.removeEventListener("visibilitychange", onShow);
  }, [authenticated, reload]);

  /** Changes the card at once, saves, reads again; a failed save puts it back. */
  async function change(o: GiftOrder, next: GiftOrderChange) {
    setConfirmId(null);
    setBusyId(o.id);
    setActionError(null);
    const before = orders;
    setOrders((os) => os.map((x) => (x.id === o.id ? { ...x, ...next } : x)));
    try {
      await updateGiftOrder(o.id, next);
      void reload();
    } catch {
      setOrders(before);
      setActionError("Nije sačuvano. Proverite internet i pokušajte ponovo.");
    } finally {
      setBusyId(null);
    }
  }

  /** Puts the scanned card on this box; the banner then says where it went. */
  async function bind(o: GiftOrder) {
    if (!card) return;
    setBusyId(o.id);
    setActionError(null);
    try {
      const result = await bindGiftCard(o.id, card);
      if (result === "card_taken") setActionError("Ova kartica je već vezana za drugi paketić.");
      if (result === "box_has_card") setActionError(`Paketić br. ${o.order_no} već ima karticu - prvo je odvežite.`);
      await reload();
    } catch {
      setActionError("Nije sačuvano. Proverite internet i pokušajte ponovo.");
    } finally {
      setBusyId(null);
    }
  }

  function cancel(o: GiftOrder) {
    if (confirmId !== o.id) { setConfirmId(o.id); return; }
    void change(o, { status: "otkazana" });
  }

  if (!authenticated) {
    return <AdminLogin icon={Gift} location={location} onSignIn={signIn} checking={authState === null} />;
  }

  const code = codeInQuery(query);
  const shown = orders.filter((o) => (code ? o.code === code || o.card_code === code : matches(o, query)));
  const live = orders.filter((o) => o.status !== "otkazana");
  const sold = live.length;
  const revenue = live.reduce((sum, o) => sum + o.total, 0);
  const paid = live.filter((o) => o.paid).reduce((sum, o) => sum + o.total, 0);

  return (
    <main className="min-h-dvh flex flex-col bg-background text-foreground admin-theme" style={locationTheme(location)}>
      <AdminHeader current="paketici" location={location} onLogout={() => void signOut()} />

      <div className="w-full max-w-3xl mx-auto px-3 sm:px-5 pt-4 sm:pt-7 pb-[calc(3rem+env(safe-area-inset-bottom))] space-y-7">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl sm:text-3xl font-bold font-playfair tracking-tight leading-tight">Paketići</h1>
            <p className="text-[12px] font-poppins text-foreground/60 mt-1 leading-snug" aria-live="polite">
              {status === "ready"
                ? `${sold} od ${GIFT_LIMIT} prodato · još ${Math.max(0, GIFT_LIMIT - sold)} · ${formatRsd(revenue)}${
                    revenue > 0 ? ` · naplaćeno ${formatRsd(paid)}` : ""
                  }`
                : " "}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={refreshing}
            aria-label="Osveži"
            className="shrink-0 w-11 h-11 flex items-center justify-center rounded-xl bg-foreground/5 hover:bg-foreground/10 transition-colors cursor-pointer"
          >
            <RefreshCw size={17} className={refreshing ? "animate-spin" : ""} />
          </button>
        </div>

        {/* Search - a USB scanner types the QR's address in here */}
        <label className="flex items-center gap-2.5 h-12 px-4 rounded-2xl bg-surface border border-foreground/10 focus-within:border-accent transition-colors">
          {code ? <ScanLine size={18} className="text-accent shrink-0" /> : <Search size={18} className="text-foreground/40 shrink-0" />}
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Kod, ime, telefon ili skeniraj QR"
            className="flex-1 min-w-0 bg-transparent outline-none text-[15px] font-poppins placeholder:text-foreground/35"
          />
          {query && (
            <button type="button" onClick={() => setQuery("")} aria-label="Obriši pretragu" className="text-foreground/40 hover:text-foreground cursor-pointer">
              <X size={16} />
            </button>
          )}
        </label>

        {card && status === "ready" && (
          <CardBanner
            card={card}
            boundTo={orders.find((o) => o.card_code === card) ?? null}
            busy={busyId !== null}
            onUnbind={(o) => void change(o, { card_code: null })}
            onClose={closeCard}
          />
        )}

        {actionError && (
          <div className="flex items-center gap-2 px-4 py-3 rounded-2xl border border-red-400/40 bg-red-400/10 text-red-300 text-sm font-semibold font-poppins">
            <AlertCircle size={16} className="shrink-0" />{actionError}
          </div>
        )}

        {status === "loading" && (
          <div className="flex justify-center py-24">
            <div className="w-10 h-10 border-3 border-accent border-t-transparent rounded-full animate-spin" />
          </div>
        )}

        {status === "failed" && (
          <div className="text-center py-20">
            <p className="text-sm font-bold font-poppins text-foreground/70">Paketići nisu učitani. Proverite internet.</p>
            <button
              type="button"
              onClick={() => { setStatus("loading"); void reload(); }}
              className="inline-flex items-center gap-2 mt-3 min-h-11 px-4 rounded-xl bg-foreground/5 text-sm font-semibold font-poppins cursor-pointer"
            >
              <RefreshCw size={15} /> Pokušaj ponovo
            </button>
          </div>
        )}

        {status === "ready" && orders.length === 0 && (
          <div className={`${CARD} px-6 py-12 text-center`}>
            <Gift size={32} className="mx-auto mb-2 opacity-20" />
            <p className="text-sm font-poppins text-foreground/50">Još nema porudžbina sa stranice /paketici.</p>
          </div>
        )}

        {status === "ready" && orders.length > 0 && shown.length === 0 && (
          <p className="text-center py-10 text-sm font-poppins text-foreground/50">
            {code ? `Nema paketića sa kodom ${formatGiftCode(code)}.` : "Ništa ne odgovara pretrazi."}
          </p>
        )}

        {status === "ready" && SECTIONS.map(({ status: st, title }) => {
          const list = shown.filter((o) => giftStatus(o.status) === st);
          if (list.length === 0) return null;
          const hidden = st === "otkazana" && !showCancelled && !query;
          return (
            <section key={st}>
              <div className="flex items-center justify-between">
                <p className={SECTION}>{title} · {list.length}</p>
                {st === "otkazana" && !query && (
                  <button type="button" onClick={() => setShowCancelled((v) => !v)} className="mb-3 px-1 text-[11px] font-semibold font-poppins text-foreground/50 hover:text-foreground cursor-pointer">
                    {showCancelled ? "Sakrij" : "Prikaži"}
                  </button>
                )}
              </div>
              {!hidden && (
                <ul className="space-y-3">
                  {list.map((o) => (
                    <OrderCard
                      key={o.id}
                      o={o}
                      busy={busyId === o.id}
                      confirming={confirmId === o.id}
                      onChange={(next) => void change(o, next)}
                      onCancel={() => cancel(o)}
                      onCancelBlur={() => setConfirmId((c) => (c === o.id ? null : c))}
                      // The scanned card is free and this box is being packed without one.
                      onBind={
                        card && !orders.some((x) => x.card_code === card) && !o.card_code
                          && (o.status === "nova" || o.status === "potvrdjena")
                          ? () => void bind(o) : undefined
                      }
                    />
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </main>
  );
}

/**
 * The printed card scanned while packing: which box to tap, or - once bound -
 * which box it went into, with "Odveži" for a wrong tap.
 */
function CardBanner({ card, boundTo, busy, onUnbind, onClose }: {
  card: string;
  boundTo: GiftOrder | null;
  busy: boolean;
  onUnbind: (o: GiftOrder) => void;
  onClose: () => void;
}) {
  return (
    <div className={`flex items-start gap-3 px-4 py-3.5 rounded-2xl border font-poppins ${
      boundTo ? "border-green-400/40 bg-green-400/10" : "border-accent/50 bg-accent/10"
    }`}>
      {boundTo
        ? <Check size={20} strokeWidth={3} className="shrink-0 mt-0.5 text-green-400" />
        : <ScanLine size={20} className="shrink-0 mt-0.5 text-accent" />}
      <div className="flex-1 min-w-0">
        <p className="text-[14px] font-semibold">
          Kartica <span className="font-mono tracking-[0.12em]">{formatGiftCode(card)}</span>
          {boundTo ? " je vezana" : ""}
        </p>
        {boundTo ? (
          <p className="mt-0.5 text-[13px] text-foreground/70 leading-snug">
            Paketić br. {boundTo.order_no} · {boundTo.customer_name}. Stavite je u kutiju.{" "}
            <button type="button" onClick={() => onUnbind(boundTo)} disabled={busy} className="text-foreground/50 hover:text-foreground underline underline-offset-2 cursor-pointer">
              Odveži
            </button>
          </p>
        ) : (
          <p className="mt-0.5 text-[13px] text-foreground/70 leading-snug">Dodirnite „Veži karticu“ na paketiću koji pakujete.</p>
        )}
      </div>
      <button type="button" onClick={onClose} aria-label="Zatvori" className="shrink-0 text-foreground/40 hover:text-foreground cursor-pointer">
        <X size={18} />
      </button>
    </div>
  );
}

const DELIVERY_ICON = { novi_sad: Truck, posta: Mail, studio: Store } as const;
const DELIVERY_SHORT: Record<string, string> = {
  novi_sad: "Dostava u Novom Sadu",
  posta: "Pošta",
  studio: "Lično preuzimanje u studiju",
};

function OrderCard({ o, busy, confirming, onChange, onCancel, onCancelBlur, onBind }: {
  o: GiftOrder;
  busy: boolean;
  confirming: boolean;
  onChange: (next: GiftOrderChange) => void;
  onCancel: () => void;
  onCancelBlur: () => void;
  /** A scanned card can go into this box. */
  onBind?: () => void;
}) {
  const st = giftStatus(o.status);
  const cancelled = st === "otkazana";
  const packing = st === "nova" || st === "potvrdjena";
  const next = nextStep(o);
  const back = previousStatus(o);
  const DeliveryIcon = DELIVERY_ICON[o.delivery as keyof typeof DELIVERY_ICON] ?? Truck;
  const where = o.delivery === "studio"
    ? null
    : [o.address, o.delivery === "posta" ? [o.postal_code, o.city].filter(Boolean).join(" ") : null].filter(Boolean).join(", ");

  return (
    <li className={`${CARD} p-4 sm:p-5 ${cancelled ? "opacity-60" : ""}`}>
      {/* Who and how much */}
      <div className="flex items-start gap-3">
        <span className="shrink-0 w-9 h-9 rounded-full flex items-center justify-center text-sm font-bold font-poppins tabular-nums bg-accent/15 text-accent">
          {o.order_no}
        </span>
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
              <p className="text-base font-bold font-poppins truncate">{o.customer_name}</p>
              <span className={`${CHIP} ${o.version === "zenska" ? "bg-accent/15 text-accent" : "bg-sky-400/15 text-sky-300"}`}>
                {o.version === "zenska" ? "Za nju" : "Za njega"}
              </span>
            </div>
            <p className="text-[11px] font-poppins text-foreground/45">{stamp(o.created_at)}</p>
          </div>

          <p className="mt-1.5 text-[14px] font-poppins text-foreground/85 leading-snug">
            {o.summary}
            {o.bonus && <span className="text-accent"> · + {o.bonus.toLowerCase()} gratis</span>}
          </p>

          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <span className="text-[15px] font-bold font-poppins tabular-nums">{formatRsd(o.total)}</span>
            <span className={`${CHIP} ${o.paid ? "bg-green-400/15 text-green-400" : "bg-amber-400/12 text-amber-300"}`}>
              {o.paid ? <><Check size={11} strokeWidth={3} /> Plaćeno</> : o.payment === "kartica" ? "Karticom · nije potvrđeno" : "Pouzećem · nije plaćeno"}
            </span>
            {!packing && !cancelled && <span className={`${CHIP} bg-foreground/8 text-foreground/60`}>{GIFT_STATUS_LABEL[st]}</span>}
          </div>
        </div>
      </div>

      {/* Where it goes */}
      <p className="flex items-start gap-1.5 mt-3 text-[13px] font-poppins text-foreground/70 leading-snug">
        <DeliveryIcon size={15} className="shrink-0 mt-0.5 text-accent" />
        <span>
          <span className="font-semibold text-foreground/85">{DELIVERY_SHORT[o.delivery] ?? o.delivery}</span>
          {where && <span> · {where}</span>}
          {o.delivery_note && <span className="text-foreground/50 italic"> · „{o.delivery_note}“</span>}
        </span>
      </p>

      {/* What to pack: the dedication to write on the card */}
      {packing && (
        <div className="mt-3 rounded-2xl bg-foreground/[0.03] border border-foreground/8 px-3.5 py-2.5">
          <p className="flex items-center gap-1.5 text-[10px] font-bold font-poppins uppercase tracking-[0.18em] text-foreground/50">
            <PenLine size={12} /> Posveta na kartici
          </p>
          {o.dedication ? (
            <p className="mt-1 text-[14px] font-poppins text-foreground/85 whitespace-pre-line leading-snug">
              „{o.dedication}“{o.from_name && <span className="text-foreground/55"> - {o.from_name}</span>}
            </p>
          ) : (
            <p className="mt-1 text-[13px] font-poppins text-foreground/50">Bez posvete{o.from_name ? ` · od: ${o.from_name}` : ""}</p>
          )}
        </div>
      )}

      {/* What the box has been used for */}
      {!cancelled && <Usage o={o} />}

      {/* The code, its page and its ticket */}
      <div className="mt-3 flex flex-wrap items-center gap-2 text-[12px] font-poppins">
        <span data-clarity-mask="true" className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-foreground/5 font-mono font-semibold tracking-[0.12em] text-foreground/80">
          <Ticket size={13} className="text-accent" />{formatGiftCode(o.code)}
        </span>
        <a href={voucherPath(o.code)} target="_blank" rel="noopener" className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg text-foreground/60 hover:text-foreground hover:bg-foreground/5">
          Stranica <ExternalLink size={12} />
        </a>
        <a href={voucherImagePath(o.code)} target="_blank" rel="noopener" className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg text-foreground/60 hover:text-foreground hover:bg-foreground/5">
          Karta <ExternalLink size={12} />
        </a>
        {!cancelled && (
          // A call: "imam paketić, kod je…" - the site's booking form with the box attached, as she would book it.
          <a href={giftBookingPath(o.code)} target="_blank" rel="noopener" className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg text-accent hover:bg-accent/10">
            <CalendarDays size={12} /> Zakaži sa paketićem
          </a>
        )}
        {/* The printed card in the box - bound by scanning it with a phone (/k/<card>) */}
        {o.card_code ? (
          <span className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-green-400/10 text-green-400 font-semibold">
            <Check size={12} strokeWidth={3} />Kartica u kutiji
            {(packing || cancelled) && (
              <button type="button" onClick={() => onChange({ card_code: null })} disabled={busy} className="ml-1 font-normal text-foreground/50 hover:text-foreground underline underline-offset-2 cursor-pointer">
                Odveži
              </button>
            )}
          </span>
        ) : onBind ? (
          <button type="button" onClick={onBind} disabled={busy} className={`${ACTION} bg-accent/20 text-accent ring-1 ring-accent/60 hover:bg-accent/30`}>
            <ScanLine size={14} />Veži karticu
          </button>
        ) : packing && (
          <span className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-amber-400/12 text-amber-300 font-semibold">
            <ScanLine size={12} />Bez kartice · skeniraj je telefonom
          </span>
        )}
      </div>

      {/* Contact and the next step */}
      <div className="flex flex-wrap items-center gap-2 mt-3 pt-3 border-t border-foreground/5">
        <a
          href={`tel:${o.customer_phone.replace(/[^\d+]/g, "")}`}
          className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl bg-foreground/5 hover:bg-foreground/10 text-[13px] font-semibold font-poppins transition-colors"
        >
          <Phone size={14} />{o.customer_phone}
        </a>
        {o.customer_email && (
          <a
            href={`mailto:${o.customer_email}`}
            aria-label={`Email ${o.customer_email}`}
            className="inline-flex items-center justify-center h-9 w-9 rounded-xl bg-foreground/5 hover:bg-foreground/10 text-foreground/70 transition-colors"
          >
            <Mail size={14} />
          </a>
        )}

        <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
          {cancelled ? (
            <button type="button" onClick={() => onChange({ status: "nova" })} disabled={busy} className={`${ACTION} text-foreground/60 hover:text-foreground hover:bg-foreground/5`}>
              <RotateCcw size={14} />Vrati
            </button>
          ) : (
            <>
              {back && (
                <button type="button" onClick={() => onChange({ status: back })} disabled={busy} aria-label="Korak nazad" title={`Vrati na: ${GIFT_STATUS_LABEL[back]}`} className={`${ACTION} px-2 text-foreground/40 hover:text-foreground hover:bg-foreground/5`}>
                  <Undo2 size={14} />
                </button>
              )}
              <button
                type="button"
                onClick={() => onChange({ paid: !o.paid })}
                disabled={busy}
                className={`${ACTION} ${o.paid ? "text-green-400 hover:bg-green-400/10" : "bg-foreground/5 text-foreground/75 hover:bg-foreground/10"}`}
              >
                {o.paid ? <><Check size={14} strokeWidth={3} />Plaćeno</> : <><Wallet size={14} />Označi plaćeno</>}
              </button>
              {next && (
                <button type="button" onClick={() => onChange({ status: next.to })} disabled={busy} className={`${ACTION} bg-accent/15 text-accent hover:bg-accent/25`}>
                  {next.label}<ArrowRight size={14} />
                </button>
              )}
              <button
                type="button"
                onClick={onCancel}
                onBlur={onCancelBlur}
                disabled={busy}
                className={`${ACTION} ${confirming ? "bg-red-400/20 text-red-300" : "text-foreground/40 hover:text-red-300 hover:bg-red-400/10"}`}
              >
                <X size={14} />{confirming ? (o.usage.bookings.length > 0 ? "Ima termine - sigurno?" : "Sigurno otkaži?") : "Otkaži"}
              </button>
            </>
          )}
        </div>
      </div>
    </li>
  );
}

/**
 * What is left of the box: treatments as dots (done · booked · free), or the
 * amount as a bar - and the bookings made with it.
 */
function Usage({ o }: { o: GiftOrder }) {
  const { sessionsLeft, balance, bonusLeft } = giftLeft(o);
  const { bookings } = o.usage;
  const isAmount = o.mode === "iznos";
  const total = o.sessions ?? 0;
  const done = bookings.filter((b) => b.session && !b.upcoming).length;
  const booked = bookings.filter((b) => b.session && b.upcoming).length;
  const next = bookings.find((b) => b.upcoming);
  const last = bookings.at(-1);

  let line: ReactNode;
  if (isAmount) {
    const share = o.total > 0 ? Math.max(0, Math.min(1, balance / o.total)) : 0;
    line = (
      <div className="flex items-center gap-3">
        <span className="text-[13px] font-semibold font-poppins tabular-nums">
          {formatRsd(balance)} <span className="font-normal text-foreground/50">od {formatRsd(o.total)} ostalo</span>
        </span>
        <span className="flex-1 max-w-[9rem] h-1.5 rounded-full bg-foreground/10 overflow-hidden">
          <span className="block h-full rounded-full bg-accent" style={{ width: `${Math.round(share * 100)}%` }} />
        </span>
      </div>
    );
  } else {
    line = (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-[13px] font-semibold font-poppins tabular-nums">
          {sessionsLeft} <span className="font-normal text-foreground/50">od {total} {treatmentsWord(total)} ostalo</span>
        </span>
        <span className="flex gap-1" aria-hidden="true">
          {Array.from({ length: total }, (_, i) => (
            <span key={i} className={`h-2.5 w-2.5 rounded-full ${i < done ? "bg-accent" : i < done + booked ? "border-2 border-accent" : "bg-foreground/12"}`} />
          ))}
        </span>
      </div>
    );
  }

  return (
    <div className="mt-3 rounded-2xl border border-accent/15 bg-accent/[0.05] px-3.5 py-2.5">
      <p className="flex items-center gap-1.5 text-[10px] font-bold font-poppins uppercase tracking-[0.18em] text-accent/80">
        <Gift size={12} /> {bookings.length === 0 ? "Još nije korišćen" : "Iskorišćenost"}
      </p>
      <div className="mt-1">{line}</div>
      {o.bonus && (
        <p className="mt-1 text-[12px] font-poppins text-foreground/60">
          Gratis {o.bonus.toLowerCase()}: {bonusLeft ? "nije iskorišćen" : bookings.find((b) => b.bonus)?.upcoming ? "zakazan" : "iskorišćen"}
        </p>
      )}
      {next && (
        <p className="mt-1 text-[12px] font-poppins text-foreground/70 leading-snug">
          <CalendarDays size={13} className="inline -mt-0.5 mr-1.5 text-accent" />
          Sledeći termin: <span className="font-semibold">{term(next.date, next.time)}</span>
          {isLocationId(next.location) && <span className="text-foreground/50"> · {getLocation(next.location).name}</span>}
          <span className="text-foreground/50"> · {next.customerName}</span>
        </p>
      )}
      {last && !next && (
        <p className="mt-1 text-[12px] font-poppins text-foreground/50 leading-snug">
          <MapPin size={12} className="inline -mt-0.5 mr-1.5" />
          Poslednji termin: {term(last.date, last.time)} · {last.customerName}
        </p>
      )}
    </div>
  );
}
