"use client";

import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { Check, ExternalLink, Gift, Loader2, QrCode, Undo2 } from "lucide-react";
import AdminLogin from "@/components/AdminLogin";
import { useAdminAuth } from "@/lib/adminAuth";
import { bindGiftCard, fetchCardlessOrders, updateGiftOrder, type CardlessOrder } from "@/lib/giftOrders";
import { formatGiftCode, voucherPath } from "@/lib/paketici";
import SlideToBind from "./SlideToBind";

/**
 * A printed card no box has yet (/k/<card>). Packing a box, the admin scans
 * the card with the phone's camera and slides "Veži QR kod": the card goes
 * into the oldest box without one (or the one tapped, when several wait).
 * From then on the card opens that box's page.
 *
 * Anyone else sees `notice` - and a quiet "Prijava za studio" for an admin
 * whose phone is not signed in (or whose camera opened another browser).
 */
export default function CardGate({ card, notice }: { card: string; notice: ReactNode }) {
  const { authenticated, signIn } = useAdminAuth();
  const [login, setLogin] = useState(false);

  if (authenticated === null) return null; // a moment, while the saved session is read
  if (authenticated) return <Bind card={card} />;
  if (login) return <div className="fixed inset-0 z-50"><AdminLogin icon={QrCode} location="novi_sad" onSignIn={signIn} /></div>;
  return (
    <>
      {notice}
      <button type="button" onClick={() => setLogin(true)} className="mt-12 font-poppins text-[12px] text-foreground/35 hover:text-foreground/70 cursor-pointer">
        Prijava za studio
      </button>
    </>
  );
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

  const target = orders?.find((o) => o.id === pickedId) ?? orders?.[0] ?? null;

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
    try {
      await updateGiftOrder(bound.id, { card_code: null });
      setBound(null);
      load();
    } catch {
      setError("Nije sačuvano. Proveri internet i pokušaj ponovo.");
    }
  }

  const icon = (done: boolean) => (
    <span
      className={`glow-halo relative mx-auto flex h-28 w-28 items-center justify-center rounded-[2rem] ${done ? "bg-green-400/15 text-green-400" : "metal"}`}
      style={{ "--glow": done ? "#4ade80" : "var(--accent)" } as CSSProperties}
    >
      {done ? <Check size={52} strokeWidth={2.5} /> : <QrCode size={56} />}
    </span>
  );

  if (bound) {
    return (
      <div className="mt-8 w-full max-w-sm text-center font-poppins">
        {icon(true)}
        <h1 className="mt-6 font-playfair text-[1.9rem] leading-tight text-foreground">QR kod je vezan</h1>
        <p className="mt-2 text-[15px] text-foreground/75">Paketić br. {bound.order_no} · {bound.customer_name}</p>
        <div className="mt-7 flex flex-col items-center gap-3 text-[14px]">
          <a href={voucherPath(bound.code)} className="inline-flex items-center gap-1.5 text-accent">
            Pogledaj šta će {bound.version === "zenska" ? "ona" : "on"} videti <ExternalLink size={14} />
          </a>
          <button type="button" onClick={() => void undo()} className="inline-flex items-center gap-1.5 text-foreground/45 hover:text-foreground cursor-pointer">
            <Undo2 size={14} /> Pogrešan paketić? Odveži
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mt-8 w-full max-w-sm text-center font-poppins">
      {icon(false)}
      <h1 className="mt-6 font-playfair text-[1.9rem] leading-tight text-foreground">Veži QR kod</h1>
      <p className="mt-1 font-mono text-[12px] tracking-[0.15em] text-foreground/40">{formatGiftCode(card)}</p>

      {failed ? (
        <button type="button" onClick={load} className="mt-8 text-[14px] font-semibold text-accent cursor-pointer">
          Paketići nisu učitani · Pokušaj ponovo
        </button>
      ) : orders === null ? (
        <Loader2 size={26} className="mx-auto mt-10 animate-spin text-accent" />
      ) : !target ? (
        <p className="mt-8 text-[14px] text-foreground/60">Nema paketića koji čekaju QR kod.</p>
      ) : (
        <>
          {/* Where it goes - the oldest box first; tap another when several wait */}
          <div className="mt-7 space-y-2 text-left">
            {(orders.length > 1 ? orders : [target]).map((o) => {
              const on = o.id === target.id;
              return (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => setPickedId(o.id)}
                  aria-pressed={on}
                  className={`flex w-full items-center gap-3 rounded-2xl border px-4 py-3 transition-colors cursor-pointer ${
                    on ? "border-accent/70 bg-accent/12" : "border-foreground/10 bg-foreground/[0.03] opacity-70"
                  }`}
                >
                  <Gift size={18} className={on ? "shrink-0 text-accent" : "shrink-0 text-foreground/40"} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-semibold text-foreground">
                      Br. {o.order_no} · {o.customer_name}
                    </span>
                    <span className="block truncate text-[12px] text-foreground/55">{o.summary}</span>
                  </span>
                </button>
              );
            })}
          </div>

          <div className="mt-6">
            <SlideToBind key={target.id} label="Prevuci da vežeš" onDone={bind} />
          </div>
        </>
      )}

      {error && <p className="mt-4 text-[13px] font-semibold text-red-300">{error}</p>}
    </div>
  );
}
