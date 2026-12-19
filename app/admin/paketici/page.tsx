"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, Check, Compass, Gift, Mail, PenLine, Phone, QrCode, RefreshCw, Search, Store, Truck, Wallet, X } from "lucide-react";
import AdminHeader from "@/components/AdminHeader";
import AdminLogin from "@/components/AdminLogin";
import { useAdminAuth } from "@/lib/adminAuth";
import { useAdminLocation } from "@/lib/adminLocation";
import { locationTheme } from "@/lib/locations";
import { codeInQuery, fetchGiftOrders, giftLeft, updateGiftOrder, type GiftOrder, type GiftOrderChange } from "@/lib/giftOrders";
import { GIFT_LIMIT, formatGiftCode, formatRsd, treatmentsWord } from "@/lib/paketici";
import { cleanAttribution, describeAttribution } from "@/lib/attribution";

const CARD = "bg-surface rounded-3xl border border-foreground/5 shadow-sm";
const SECTION = "text-[10px] font-bold font-poppins text-foreground/50 uppercase tracking-[0.2em] mb-3 px-1";

/** Two groups that matter: waiting for the money, and paid (= the box works). */
const SECTIONS = [
  { key: "unpaid", title: "Čeka uplatu · paketić još ne radi", show: (o: GiftOrder) => o.status !== "otkazana" && !o.paid },
  { key: "paid", title: "Plaćeni · aktivni", show: (o: GiftOrder) => o.status !== "otkazana" && o.paid },
  { key: "cancelled", title: "Otkazani", show: (o: GiftOrder) => o.status === "otkazana" },
] as const;

const DAYS = ["ned", "pon", "uto", "sre", "čet", "pet", "sub"];

/** "2027-01-12" + "14:00" → "pon 12.1. u 14:00" */
function term(date: string, time: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return `${DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d}.${m}. u ${time}`;
}

/** Name, phone or number contains what was typed (phone by digits only). */
function matches(o: GiftOrder, q: string): boolean {
  const t = q.trim().toLowerCase();
  if (!t) return true;
  const digits = t.replace(/\D/g, "");
  return (
    o.customer_name.toLowerCase().includes(t) ||
    (o.from_name ?? "").toLowerCase().includes(t) ||
    (digits.length >= 3 && o.customer_phone.replace(/\D/g, "").includes(digits)) ||
    String(o.order_no) === t.replace(/^#/, "")
  );
}

/**
 * Paketići - every gift box ordered on /paketici, in two groups: waiting for
 * the money and paid. A box works (its page, booking with it) only once it is
 * paid - one button. Its QR card is bound by scanning the card with a phone
 * (app/k/[code]); here it only shows whether the box has one.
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

  const requestId = useRef(0);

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
  const paid = live.filter((o) => o.paid).reduce((sum, o) => sum + o.total, 0);

  return (
    <main className="min-h-dvh flex flex-col bg-background text-foreground admin-theme" style={locationTheme(location)}>
      <AdminHeader current="paketici" location={location} onLogout={() => void signOut()} />

      <div className="w-full max-w-3xl mx-auto px-3 sm:px-5 pt-4 sm:pt-7 pb-[calc(3rem+env(safe-area-inset-bottom))] space-y-6">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl sm:text-3xl font-bold font-playfair tracking-tight leading-tight">Paketići</h1>
            <p className="text-[12px] font-poppins text-foreground/60 mt-1 leading-snug" aria-live="polite">
              {status === "ready" ? `${live.length} od ${GIFT_LIMIT} prodato · naplaćeno ${formatRsd(paid)}` : " "}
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

        <label className="flex items-center gap-2.5 h-12 px-4 rounded-2xl bg-surface border border-foreground/10 focus-within:border-accent transition-colors">
          <Search size={18} className="text-foreground/40 shrink-0" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Ime, telefon ili broj"
            className="flex-1 min-w-0 bg-transparent outline-none text-[15px] font-poppins placeholder:text-foreground/35"
          />
          {query && (
            <button type="button" onClick={() => setQuery("")} aria-label="Obriši pretragu" className="text-foreground/40 hover:text-foreground cursor-pointer">
              <X size={16} />
            </button>
          )}
        </label>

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

        {status === "ready" && SECTIONS.map(({ key, title, show }) => {
          const list = shown.filter(show);
          if (list.length === 0) return null;
          const hidden = key === "cancelled" && !showCancelled && !query;
          return (
            <section key={key}>
              <div className="flex items-center justify-between">
                <p className={SECTION}>{title} · {list.length}</p>
                {key === "cancelled" && !query && (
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

const DELIVERY_ICON = { novi_sad: Truck, posta: Mail, studio: Store } as const;
const DELIVERY_SHORT: Record<string, string> = {
  novi_sad: "Dostava u Novom Sadu",
  posta: "Pošta",
  studio: "Lično preuzimanje u studiju",
};

/** "Korišćen · ostalo 4 od 6 tretmana · sledeći termin …" - only once it has bookings. */
function usageLine(o: GiftOrder): string | null {
  if (o.usage.bookings.length === 0) return null;
  const { sessionsLeft, balance } = giftLeft(o);
  const total = o.sessions ?? 0;
  const left = o.mode === "iznos"
    ? `ostalo ${formatRsd(balance)} od ${formatRsd(o.total)}`
    : `ostalo ${sessionsLeft} od ${total} ${treatmentsWord(total)}`;
  const next = o.usage.bookings.find((b) => b.upcoming);
  return `Korišćen · ${left}${next ? ` · sledeći termin ${term(next.date, next.time)}` : ""}`;
}

function OrderCard({ o, busy, confirming, onChange, onCancel, onCancelBlur }: {
  o: GiftOrder;
  busy: boolean;
  confirming: boolean;
  onChange: (next: GiftOrderChange) => void;
  onCancel: () => void;
  onCancelBlur: () => void;
}) {
  const cancelled = o.status === "otkazana";
  const DeliveryIcon = DELIVERY_ICON[o.delivery as keyof typeof DELIVERY_ICON] ?? Truck;
  const where = o.delivery === "studio"
    ? null
    : [o.address, o.delivery === "posta" ? [o.postal_code, o.city].filter(Boolean).join(" ") : null].filter(Boolean).join(", ");
  const usage = usageLine(o);
  const BIG = "flex items-center justify-center gap-2 h-14 rounded-2xl text-[15px] font-semibold font-poppins transition-colors";

  return (
    <li className={`${CARD} p-4 sm:p-5 ${cancelled ? "opacity-60" : ""}`}>
      <div className="flex items-start gap-3">
        <span className="shrink-0 w-9 h-9 rounded-full flex items-center justify-center text-sm font-bold font-poppins tabular-nums bg-accent/15 text-accent">
          {o.order_no}
        </span>
        <div className="flex-1 min-w-0 font-poppins">
          <div className="flex items-baseline justify-between gap-3">
            <p className="text-base font-bold truncate">{o.customer_name}</p>
            <p className="shrink-0 text-[15px] font-bold tabular-nums">{formatRsd(o.total)}</p>
          </div>
          <p className="mt-1 text-[14px] text-foreground/80 leading-snug">
            {o.version === "zenska" ? "Za nju" : "Za njega"} · {o.summary}
            {o.bonus && <span className="text-accent"> + {o.bonus.toLowerCase()} gratis</span>}
          </p>
          <p className="mt-1 flex items-start gap-1.5 text-[13px] text-foreground/60 leading-snug">
            <DeliveryIcon size={14} className="shrink-0 mt-0.5 text-accent" />
            <span>{DELIVERY_SHORT[o.delivery] ?? o.delivery}{where && ` · ${where}`}</span>
          </p>
          {(o.dedication || o.from_name) && (
            <p className="mt-1 flex items-start gap-1.5 text-[13px] text-foreground/60 leading-snug">
              <PenLine size={14} className="shrink-0 mt-0.5 text-accent" />
              <span className="whitespace-pre-line">{o.dedication ? `„${o.dedication}“` : "Bez posvete"}{o.from_name && ` - ${o.from_name}`}</span>
            </p>
          )}
          {usage && <p className="mt-1 text-[12px] text-accent/90">{usage}</p>}
        </div>
      </div>

      {!cancelled && (
        <div className="grid grid-cols-2 gap-2 mt-4">
          <div className={`${BIG} ${o.card_code ? "bg-green-400/10 text-green-400" : "bg-foreground/[0.04] text-foreground/45"}`}>
            {o.card_code ? <><Check size={18} strokeWidth={3} /> QR vezan</> : <><QrCode size={18} /> Bez QR koda</>}
          </div>
          <button
            type="button"
            onClick={() => onChange({ paid: !o.paid })}
            disabled={busy}
            className={`${BIG} cursor-pointer disabled:opacity-50 ${o.paid ? "bg-green-400/15 text-green-400" : "bg-accent/15 text-accent hover:bg-accent/25"}`}
          >
            {o.paid ? <><Check size={18} strokeWidth={3} /> Plaćeno</> : <><Wallet size={18} /> Označi plaćeno</>}
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-3 text-[12px] font-poppins text-foreground/50">
        <a href={`tel:${o.customer_phone.replace(/[^\d+]/g, "")}`} className="inline-flex items-center gap-1.5 hover:text-foreground">
          <Phone size={12} />{o.customer_phone}
        </a>
        {/* Where the buyer first came from (lib/attribution.ts). */}
        {(() => {
          const source = describeAttribution(cleanAttribution(o.attribution));
          return source && (
            <span className="inline-flex items-center gap-1.5 min-w-0" title={source.detail || undefined}>
              <Compass size={12} className="shrink-0" />{source.source}
            </span>
          );
        })()}
        <span className="ml-auto flex items-center gap-4">
          {o.card_code && !cancelled && (
            <button type="button" onClick={() => onChange({ card_code: null })} disabled={busy} className="hover:text-foreground cursor-pointer">
              Odveži QR
            </button>
          )}
          {cancelled ? (
            <button type="button" onClick={() => onChange({ status: "nova" })} disabled={busy} className="hover:text-foreground cursor-pointer">
              Vrati
            </button>
          ) : (
            <button
              type="button"
              onClick={onCancel}
              onBlur={onCancelBlur}
              disabled={busy}
              className={confirming ? "font-semibold text-red-300 cursor-pointer" : "hover:text-red-300 cursor-pointer"}
            >
              {confirming ? (o.usage.bookings.length > 0 ? "Ima termine - sigurno?" : "Sigurno otkaži?") : "Otkaži"}
            </button>
          )}
        </span>
      </div>
    </li>
  );
}
