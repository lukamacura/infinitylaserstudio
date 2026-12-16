"use client";

import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { Check, ExternalLink, Loader2, QrCode, Undo2 } from "lucide-react";
import AdminLogin from "@/components/AdminLogin";
import { useAdminAuth } from "@/lib/adminAuth";
import { bindGiftCard, fetchCardlessOrders, updateGiftOrder, type CardlessOrder } from "@/lib/giftOrders";
import { formatGiftCode, formatRsd, voucherPath } from "@/lib/paketici";
import SlideToBind from "./SlideToBind";

/**
 * A printed card no box has yet (/k/<card>) - scanned while packing. Not
 * signed in: the admin password, right here. Signed in: the boxes without a
 * QR (each with what it is and who bought it); tap one, slide "Veži QR kod",
 * and from then on the card opens that box's page.
 */
export default function CardGate({ card }: { card: string }) {
  const { authenticated, signIn } = useAdminAuth();
  if (authenticated === null) return null; // a moment, while the saved session is read
  if (!authenticated) {
    return <div className="fixed inset-0 z-50"><AdminLogin icon={QrCode} location="novi_sad" onSignIn={signIn} /></div>;
  }
  return <Bind card={card} />;
}

function Bind({ card }: { card: string }) {
  const [orders, setOrders] = useState<CardlessOrder[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [bound, setBound] = useState<CardlessOrder | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    fetchCardlessOrders().then((list) => { setOrders(list); setFailed(false); }, () => setFailed(true));
  }, []);
  useEffect(load, [load]);

  // One box waiting: it is the one. Several: the one tapped.
  const target = orders?.length === 1 ? orders[0] : orders?.find((o) => o.id === pickedId) ?? null;

  async function bind(): Promise<boolean> {
    if (!target) return false;
    setError(null);
    try {
      const result = await bindGiftCard(target.id, card);
      if (result === "ok") { setBound(target); return true; }
      setError(result === "card_taken" ? "Ovaj QR kod je već vezan za drugi paketić." : "Ovaj paketić je u međuvremenu dobio QR kod.");
      load();
    } catch {
      setError("Nije sačuvano. Proveri internet i pokušaj ponovo.");
    }
    return false;
  }

  async function undo() {
    if (!bound) return;
    setError(null);
    try {
      await updateGiftOrder(bound.id, { card_code: null });
      setBound(null);
      setPickedId(null);
      load();
    } catch {
      setError("Nije sačuvano. Proveri internet i pokušaj ponovo.");
    }
  }

  const done = bound !== null;
  return (
    <div className="mt-8 w-full max-w-sm text-center font-poppins">
      <span
        className={`glow-halo relative mx-auto flex h-28 w-28 items-center justify-center rounded-[2rem] ${done ? "bg-green-400/15 text-green-400" : "metal"}`}
        style={{ "--glow": done ? "#4ade80" : "var(--accent)" } as CSSProperties}
      >
        {done ? <Check size={52} strokeWidth={2.5} /> : <QrCode size={56} />}
      </span>
      <h1 className="mt-6 font-playfair text-[1.9rem] leading-tight text-foreground">{done ? "QR kod je vezan" : "Veži QR kod"}</h1>
      <p className="mt-1 font-mono text-[12px] tracking-[0.15em] text-foreground/40">{formatGiftCode(card)}</p>

      {bound ? (
        <>
          <p className="mt-4 text-[15px] text-foreground/80">Paketić br. {bound.order_no} · {bound.customer_name}</p>
          {!bound.paid && <p className="mt-1 text-[13px] text-amber-300">Proradiće kad u adminu označiš Plaćeno.</p>}
          <div className="mt-7 flex flex-col items-center gap-3 text-[14px]">
            {bound.paid && (
              <a href={voucherPath(bound.code)} className="inline-flex items-center gap-1.5 text-accent">
                Pogledaj šta će {bound.version === "zenska" ? "ona" : "on"} videti <ExternalLink size={14} />
              </a>
            )}
            <button type="button" onClick={() => void undo()} className="inline-flex items-center gap-1.5 text-foreground/45 hover:text-foreground cursor-pointer">
              <Undo2 size={14} /> Pogrešan paketić? Odveži
            </button>
          </div>
        </>
      ) : failed ? (
        <button type="button" onClick={load} className="mt-8 text-[14px] font-semibold text-accent cursor-pointer">
          Paketići nisu učitani · Pokušaj ponovo
        </button>
      ) : orders === null ? (
        <Loader2 size={26} className="mx-auto mt-10 animate-spin text-accent" />
      ) : orders.length === 0 ? (
        <p className="mt-8 text-[14px] text-foreground/60">Nema kupovina koje čekaju QR kod.</p>
      ) : (
        <>
          <p className="mt-6 text-[13px] text-foreground/55">
            {orders.length === 1 ? "Ide u ovaj paketić:" : "Dodirni paketić koji pakuješ:"}
          </p>
          <div className="mt-2 space-y-2 text-left">
            {orders.map((o) => {
              const on = target?.id === o.id;
              return (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => setPickedId(o.id)}
                  aria-pressed={on}
                  className={`w-full rounded-2xl border px-4 py-3 transition-colors cursor-pointer ${
                    on ? "border-accent/70 bg-accent/12" : "border-foreground/10 bg-foreground/[0.03]"
                  }`}
                >
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="truncate text-[15px] font-semibold text-foreground">Br. {o.order_no} · {o.customer_name}</span>
                    <span className="shrink-0 text-[13px] font-semibold tabular-nums text-foreground/80">{formatRsd(o.total)}</span>
                  </span>
                  <span className="mt-0.5 block text-[13px] leading-snug text-foreground/70">
                    {o.version === "zenska" ? "Za nju" : "Za njega"} · {o.summary}{o.bonus && ` + ${o.bonus.toLowerCase()} gratis`}
                  </span>
                  <span className="mt-0.5 flex items-center justify-between gap-3 text-[12px]">
                    <span className="truncate italic text-foreground/45">{o.dedication ? `„${o.dedication}“` : ""}</span>
                    <span className={`shrink-0 font-semibold ${o.paid ? "text-green-400" : "text-amber-300"}`}>{o.paid ? "Plaćeno" : "Nije plaćeno"}</span>
                  </span>
                </button>
              );
            })}
          </div>

          <div className="mt-6">
            {target ? (
              <SlideToBind key={target.id} label="Prevuci da vežeš" onDone={bind} />
            ) : (
              <p className="flex h-16 items-center justify-center rounded-full border border-foreground/10 text-[14px] text-foreground/45">
                Prvo izaberi paketić
              </p>
            )}
          </div>
        </>
      )}

      {error && <p className="mt-4 text-[13px] font-semibold text-red-300">{error}</p>}
    </div>
  );
}
