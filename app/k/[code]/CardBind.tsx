"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { AlertCircle, Check, ExternalLink, Loader2, Undo2 } from "lucide-react";
import { useAdminAuth } from "@/lib/adminAuth";
import { bindGiftCard, fetchCardlessOrders, updateGiftOrder, type CardlessOrder } from "@/lib/giftOrders";
import { formatGiftCode, voucherPath } from "@/lib/paketici";

/**
 * A printed card no box has yet (/k/<card>). Packing a box, an admin scans
 * the card with the phone's camera and taps the box it goes into - from then
 * on the card opens that box's page. Anyone else just sees `notice`: the
 * admin check runs in the browser, the database checks every read and write.
 */
export default function CardBind({ card, notice }: { card: string; notice: ReactNode }) {
  const { authenticated } = useAdminAuth();
  // A moment while the saved session is read - nothing, rather than a flash of the notice.
  if (authenticated === null) return null;
  return authenticated ? <Bind card={card} /> : <>{notice}</>;
}

function Bind({ card }: { card: string }) {
  const [orders, setOrders] = useState<CardlessOrder[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [bound, setBound] = useState<CardlessOrder | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    fetchCardlessOrders().then(
      (list) => { setOrders(list); setFailed(false); },
      () => setFailed(true),
    );
  }, []);

  useEffect(load, [load]);

  async function bind(o: CardlessOrder) {
    setBusyId(o.id);
    setError(null);
    try {
      const result = await bindGiftCard(o.id, card);
      if (result === "ok") setBound(o);
      else if (result === "card_taken") setError("Ova kartica je već vezana za drugi paketić. Osveži stranicu.");
      else { setError(`Paketić br. ${o.order_no} već ima karticu.`); load(); }
    } catch {
      setError("Nije sačuvano. Proveri internet i pokušaj ponovo.");
    } finally {
      setBusyId(null);
    }
  }

  /** A wrong tap: the card is free again, back to the list. */
  async function undo(o: CardlessOrder) {
    setBusyId(o.id);
    setError(null);
    try {
      await updateGiftOrder(o.id, { card_code: null });
      setBound(null);
      load();
    } catch {
      setError("Nije sačuvano. Proveri internet i pokušaj ponovo.");
    } finally {
      setBusyId(null);
    }
  }

  const head = (title: string) => (
    <>
      <p className="font-poppins text-[11px] font-semibold uppercase tracking-[0.25em] text-accent">
        Kartica {formatGiftCode(card)}
      </p>
      <h1 className="mt-2 font-playfair text-[1.6rem] leading-tight text-foreground">{title}</h1>
    </>
  );

  const errorLine = error && (
    <p className="mt-4 flex items-center justify-center gap-2 font-poppins text-[13px] font-semibold text-red-300">
      <AlertCircle size={15} className="shrink-0" />{error}
    </p>
  );

  if (bound) {
    return (
      <div className="mt-6 w-full max-w-sm text-center">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-green-400/15 text-green-400">
          <Check size={26} strokeWidth={3} />
        </span>
        <div className="mt-4">{head("Kartica je vezana")}</div>
        <p className="mt-2 font-poppins text-[15px] text-foreground/80">
          Paketić br. {bound.order_no} · {bound.customer_name}
        </p>
        <p className="mt-1 font-poppins text-[14px] text-foreground/60">Stavi je u kutiju.</p>
        {errorLine}
        <div className="mt-6 flex flex-col items-center gap-3 font-poppins text-[14px]">
          <a href={voucherPath(bound.code)} className="inline-flex items-center gap-1.5 text-accent">
            Pogledaj šta će {bound.version === "zenska" ? "ona" : "on"} videti <ExternalLink size={14} />
          </a>
          <button
            type="button"
            onClick={() => void undo(bound)}
            disabled={busyId !== null}
            className="inline-flex items-center gap-1.5 text-foreground/50 hover:text-foreground disabled:opacity-50 cursor-pointer"
          >
            <Undo2 size={14} /> Pogrešan paketić? Odveži
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mt-6 w-full max-w-md">
      <div className="text-center">
        {head("Za koji paketić je ova kartica?")}
        <p className="mt-2 font-poppins text-[14px] text-foreground/60">Dodirni paketić koji pakuješ.</p>
      </div>
      {errorLine}

      {failed ? (
        <div className="mt-8 text-center">
          <p className="font-poppins text-[14px] text-foreground/70">Paketići nisu učitani. Proveri internet.</p>
          <button type="button" onClick={load} className="mt-2 font-poppins text-[14px] font-semibold text-accent cursor-pointer">
            Pokušaj ponovo
          </button>
        </div>
      ) : orders === null ? (
        <div className="mt-10 flex justify-center"><Loader2 size={26} className="animate-spin text-accent" /></div>
      ) : orders.length === 0 ? (
        <p className="mt-8 text-center font-poppins text-[14px] text-foreground/60">Nema paketića koji čekaju karticu.</p>
      ) : (
        <ul className="mt-6 space-y-2.5">
          {orders.map((o) => (
            <li key={o.id}>
              <button
                type="button"
                onClick={() => void bind(o)}
                disabled={busyId !== null}
                className="flex w-full items-start gap-3 rounded-2xl border border-foreground/10 bg-foreground/[0.04] px-4 py-3 text-left transition-colors hover:border-accent/50 disabled:opacity-60 cursor-pointer"
              >
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent/15 font-poppins text-[13px] font-bold tabular-nums text-accent">
                  {busyId === o.id ? <Loader2 size={15} className="animate-spin" /> : o.order_no}
                </span>
                <span className="min-w-0 flex-1 font-poppins">
                  <span className="flex flex-wrap items-center gap-x-2">
                    <span className="truncate text-[15px] font-semibold text-foreground">{o.customer_name}</span>
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-foreground/45">
                      {o.version === "zenska" ? "Za nju" : "Za njega"}{o.status === "nova" && " · nije potvrđen"}
                    </span>
                  </span>
                  <span className="mt-0.5 block text-[13px] leading-snug text-foreground/70">{o.summary}</span>
                  {o.dedication && (
                    <span className="mt-0.5 block truncate text-[12px] italic text-foreground/45">„{o.dedication}“</span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <p className="mt-8 text-center">
        <Link href="/admin/paketici" className="font-poppins text-[13px] text-foreground/50 hover:text-foreground">
          Admin · Paketići
        </Link>
      </p>
    </div>
  );
}
