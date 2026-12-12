"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  AlertCircle, CalendarCheck, CalendarPlus, Clock, Hourglass, Mail, Phone, RefreshCw, RotateCcw, Star, Trash2, UserPlus,
} from "lucide-react";
import AdminHeader from "@/components/AdminHeader";
import AdminLogin from "@/components/AdminLogin";
import { useAdminAuth } from "@/lib/adminAuth";
import { useAdminLocation } from "@/lib/adminLocation";
import { locationTheme } from "@/lib/locations";
import { toDateStr } from "@/lib/availability";
import {
  bookedSince, byPriority, daysLabel, fetchStudioSlots, fetchUpcomingTerms, fetchWaitlist, freeDays, freeDaysLabel,
  hasDaysLeft, isExpired, markWaitlistBooked, removeFromWaitlist, restoreToWaitlist, shortDay, windowLabel,
  type FreeDay, type StudioSlots, type UpcomingTerm, type WaitEntry,
} from "@/lib/waitlist";

const BELGRADE = new Intl.DateTimeFormat("sr-RS", {
  timeZone: "Europe/Belgrade", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
});

/** "3.12. 14:20", Belgrade time. */
function stamp(iso: string): string {
  const p = Object.fromEntries(BELGRADE.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.day}.${p.month}. ${p.hour}:${p.minute}`;
}

function price(n: number): string {
  return `${n.toLocaleString("sr-RS")} RSD`;
}

/** The site's own booking form - the admin writes a caller in exactly as a client would. */
const BookingModal = dynamic(() => import("@/components/BookingModal"), { ssr: false });

/** "pon 8.12. u 12:00" */
function term(date: string, time: string): string {
  return `${shortDay(date)} u ${time.slice(0, 5)}`;
}

const CARD = "bg-surface rounded-3xl border border-foreground/5 shadow-sm";
/** A waiting client with a free term in their days and window - call them first. */
const CARD_FREE = "bg-green-400/[0.08] rounded-3xl border border-green-400/45 shadow-sm";
const SECTION = "text-[10px] font-bold font-poppins text-foreground/50 uppercase tracking-[0.2em] mb-3 px-1";
const ACTION = "inline-flex items-center gap-1.5 h-9 px-3 rounded-xl text-[13px] font-semibold font-poppins transition-colors cursor-pointer disabled:opacity-50";

/** A tag before the name: returning clients are called first. */
function ReturningTag({ returning }: { returning: boolean }) {
  return returning ? (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-accent/15 text-accent text-[10px] font-bold font-poppins uppercase tracking-wider">
      <Star size={11} className="fill-current" />Već bio/la
    </span>
  ) : (
    <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-foreground/8 text-foreground/55 text-[10px] font-bold font-poppins uppercase tracking-wider">
      Prvi put
    </span>
  );
}

/**
 * Lista čekanja - ručna (sql/waitlist_manual.sql). Clients who found no term
 * that suits them write down when they could come and whether they were here
 * before. The staff call them in this order - first those with a free term
 * in the days and window they chose (green, with the times), then returning
 * clients, then first-timers, each by the time they wrote in - book the term
 * in the admin, and mark them "Zakazan". Nothing here books on its own.
 *
 * "Upiši klijenta" opens the site's booking form for this studio: a client who
 * calls is written in the same way, through the same checks.
 */
export default function CekanjePage() {
  const { authenticated: authState, signIn, signOut } = useAdminAuth();
  const authenticated = authState === true;
  const { location, setLocation } = useAdminLocation();

  const [rows, setRows] = useState<WaitEntry[]>([]);
  /** The studio's terms from today on - who on the list already booked on their own. */
  const [terms, setTerms] = useState<UpcomingTerm[]>([]);
  /** Hours, reservations and treatment lengths - who has a free term right now. */
  const [slots, setSlots] = useState<StudioSlots | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [refreshing, setRefreshing] = useState(false);
  /** The row whose "Ukloni" was tapped once - a second tap removes it. */
  const [confirmId, setConfirmId] = useState<string | null>(null);
  /** The row whose action is on its way. */
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  /** Only the newest load may fill the list - an older answer can arrive last. */
  const requestId = useRef(0);

  const reload = useCallback(async () => {
    const id = ++requestId.current;
    try {
      const today = toDateStr(new Date());
      const [data, upcoming, free] = await Promise.all([
        fetchWaitlist(location),
        // Only hints: the list shows without them.
        fetchUpcomingTerms(location, today).catch(() => null),
        fetchStudioSlots(location, today).catch(() => null),
      ]);
      if (id !== requestId.current) return;
      setRows(data);
      if (upcoming) setTerms(upcoming);
      if (free) setSlots(free);
      setStatus("ready");
    } catch {
      if (id === requestId.current) setStatus((s) => (s === "ready" ? s : "failed"));
    }
  }, [location]);

  async function refresh() {
    setRefreshing(true);
    await reload();
    setRefreshing(false);
  }

  useEffect(() => {
    if (!authenticated) return;
    void reload();
  }, [authenticated, reload]);

  // Back from another app: someone may have been written in or booked meanwhile.
  useEffect(() => {
    if (!authenticated) return;
    const onShow = () => { if (document.visibilityState === "visible") void reload(); };
    document.addEventListener("visibilitychange", onShow);
    return () => document.removeEventListener("visibilitychange", onShow);
  }, [authenticated, reload]);

  /**
   * Moves the row at once (the list never waits on the network), saves it,
   * then reads the list again. A failed save puts the row back.
   */
  async function act(id: string, run: (id: string) => Promise<void>, next: Partial<WaitEntry>, failed: string) {
    setConfirmId(null);
    setBusyId(id);
    setActionError(null);
    const before = rows;
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...next } : r)));
    try {
      await run(id);
      void reload();
    } catch {
      setRows(before);
      setActionError(failed);
    } finally {
      setBusyId(null);
    }
  }

  const book = (id: string) => void act(
    id, markWaitlistBooked, { status: "booked", booked_at: new Date().toISOString(), skip_reason: null },
    "Nije sačuvano. Proverite internet i pokušajte ponovo.",
  );
  const restore = (id: string) => void act(
    id, restoreToWaitlist, { status: "waiting", booked_at: null, skip_reason: null },
    "Nije vraćeno. Proverite internet i pokušajte ponovo.",
  );
  function remove(id: string) {
    if (confirmId !== id) { setConfirmId(id); return; }
    void act(
      id, removeFromWaitlist, { status: "removed", skip_reason: "Uklonjeno iz admin panela." },
      "Nije uklonjeno. Proverite internet i pokušajte ponovo.",
    );
  }

  if (!authenticated) {
    return <AdminLogin icon={Hourglass} location={location} onSignIn={signIn} checking={authState === null} />;
  }

  const now = new Date();
  const today = toDateStr(now);
  /** Free terms in each waiting client's days and window, right now. */
  const free = new Map<string, FreeDay[]>();
  if (slots) {
    for (const r of rows) if (r.status === "waiting") free.set(r.id, freeDays(r, slots, now));
  }
  const canBook = (r: WaitEntry) => (free.get(r.id)?.length ?? 0) > 0;
  const waiting = rows.filter((r) => r.status === "waiting" && !isExpired(r, today))
    .sort((a, b) => Number(canBook(b)) - Number(canBook(a)) || byPriority(a, b));
  const priority = waiting.filter((r) => r.returning_client).length;
  const bookable = waiting.filter(canBook).length;
  const booked = rows.filter((r) => r.status === "booked")
    .sort((a, b) => (b.booked_at ?? b.created_at).localeCompare(a.booked_at ?? a.created_at));
  const gone = rows.filter((r) => r.status === "removed" || isExpired(r, today)).reverse();

  return (
    <main className="min-h-dvh flex flex-col bg-background text-foreground admin-theme" style={locationTheme(location)}>
      <AdminHeader
        current="cekanje"
        location={location}
        onLocationChange={(next) => { setRows([]); setTerms([]); setSlots(null); setStatus("loading"); setLocation(next); }}
        onLogout={() => void signOut()}
      />

      <div className="w-full max-w-3xl mx-auto px-3 sm:px-5 pt-4 sm:pt-7 pb-[calc(3rem+env(safe-area-inset-bottom))] space-y-8">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl sm:text-3xl font-bold font-playfair tracking-tight leading-tight">Lista čekanja</h1>
            <p className="text-[12px] font-poppins text-foreground/60 mt-1 leading-snug" aria-live="polite">
              {status === "ready"
                ? waiting.length > 0
                  ? `${waiting.length} čeka${bookable > 0 ? ` · ${bookable} ima slobodan termin` : ""}${
                      priority > 0 ? ` · ${priority} već bilo na tretmanu` : ""
                    } · zovite redom, odozgo`
                  : "Niko ne čeka termin"
                : " "}
            </p>
          </div>
          <div className="shrink-0 flex items-center gap-2">
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="inline-flex items-center gap-2 h-11 px-4 rounded-xl bg-accent text-black/85 text-sm font-semibold font-poppins hover:opacity-90 transition-opacity cursor-pointer"
            >
              <UserPlus size={16} /><span className="hidden sm:inline">Upiši klijenta</span>
            </button>
            <button
              type="button"
              onClick={() => void refresh()}
              disabled={refreshing}
              aria-label="Osveži"
              className="w-11 h-11 flex items-center justify-center rounded-xl bg-foreground/5 hover:bg-foreground/10 transition-colors cursor-pointer"
            >
              <RefreshCw size={17} className={refreshing ? "animate-spin" : ""} />
            </button>
          </div>
        </div>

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
            <p className="text-sm font-bold font-poppins text-foreground/70">Lista nije učitana. Proverite internet.</p>
            <button
              type="button"
              onClick={() => { setStatus("loading"); void reload(); }}
              className="inline-flex items-center gap-2 mt-3 min-h-11 px-4 rounded-xl bg-foreground/5 text-sm font-semibold font-poppins cursor-pointer"
            >
              <RefreshCw size={15} /> Pokušaj ponovo
            </button>
          </div>
        )}

        {status === "ready" && (
          <>
            {/* ── Waiting, in the order to call them ── */}
            <section>
              <p className={SECTION}>Čekaju · prvo zeleni (ima slobodan termin), pa oni koji su već bili</p>
              {waiting.length === 0 ? (
                <div className={`${CARD} px-6 py-12 text-center`}>
                  <Hourglass size={32} className="mx-auto mb-2 opacity-20" />
                  <p className="text-sm font-poppins text-foreground/50">
                    Klijenti se prijavljuju iz forme za zakazivanje, kad im nijedan termin ne odgovara.
                    Klijenta koji zove upisuješ dugmetom „Upiši klijenta“.
                  </p>
                </div>
              ) : (
                <ol className="space-y-3">
                  {waiting.map((r, i) => {
                    const days = r.dates.filter((d) => d >= today);
                    const has = bookedSince(r, terms);
                    const open = free.get(r.id) ?? [];
                    const busy = busyId === r.id;
                    return (
                      <li key={r.id} className={`${open.length > 0 ? CARD_FREE : CARD} p-4 sm:p-5`}>
                        <div className="flex items-start gap-3 sm:gap-4">
                          <span
                            className={`shrink-0 w-9 h-9 rounded-full flex items-center justify-center text-sm font-bold font-poppins tabular-nums ${
                              open.length > 0
                                ? "bg-green-400/20 text-green-400"
                                : r.returning_client ? "bg-accent/15 text-accent" : "bg-foreground/8 text-foreground/60"
                            }`}
                          >
                            {i + 1}
                          </span>
                          <div className="flex-1 min-w-0">
                            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                                <p className="text-base font-bold font-poppins truncate">{r.customer_name}</p>
                                <ReturningTag returning={r.returning_client} />
                              </div>
                              <p className="text-[11px] font-poppins text-foreground/45">prijava {stamp(r.created_at)}</p>
                            </div>

                            <p className="flex items-start gap-1.5 mt-2 text-sm font-poppins text-foreground/85">
                              <Clock size={15} className="shrink-0 mt-0.5 text-accent" />
                              <span>
                                <span className="font-semibold">{daysLabel(days)}</span>
                                <span className="text-foreground/60"> · {windowLabel(r.from_min, r.to_min)}</span>
                              </span>
                            </p>

                            <p className="mt-1.5 text-[13px] font-poppins text-foreground/60 leading-snug">
                              {r.services.map((s) => s.name).join(" · ") || "—"}
                              {r.list_price != null && <span className="text-foreground/40"> · {price(r.list_price)}</span>}
                              {r.promo_code && (
                                <span className="ml-1.5 px-1.5 py-0.5 rounded-md bg-foreground/8 text-[10px] font-bold uppercase tracking-wider text-foreground/60">
                                  {r.promo_code}
                                </span>
                              )}
                            </p>

                            {open.length > 0 && (
                              <p className="flex items-start gap-1.5 mt-2 text-[13px] font-poppins text-green-400 leading-snug">
                                <CalendarPlus size={15} className="shrink-0 mt-0.5" />
                                <span><span className="font-semibold">Slobodno:</span> {freeDaysLabel(open)}</span>
                              </p>
                            )}

                            {has && (
                              <p className="flex items-start gap-1.5 mt-2 text-[12px] font-poppins text-amber-300 leading-snug">
                                <CalendarCheck size={14} className="shrink-0 mt-px" />
                                <span>Već ima zakazan termin <span className="font-semibold">{term(has.date, has.start_time)}</span> - proverite pre poziva.</span>
                              </p>
                            )}

                            {r.customer_note && (
                              <p className="mt-1.5 text-[12px] font-poppins text-foreground/55 italic leading-snug">„{r.customer_note}“</p>
                            )}

                            <div className="flex flex-wrap items-center gap-2 mt-3">
                              <a
                                href={`tel:${r.customer_phone.replace(/[^\d+]/g, "")}`}
                                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl bg-foreground/5 hover:bg-foreground/10 text-[13px] font-semibold font-poppins transition-colors"
                              >
                                <Phone size={14} />{r.customer_phone}
                              </a>
                              <a
                                href={`mailto:${r.customer_email}`}
                                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl bg-foreground/5 hover:bg-foreground/10 text-[13px] font-poppins text-foreground/70 transition-colors min-w-0 max-w-full"
                              >
                                <Mail size={14} className="shrink-0" /><span className="truncate">{r.customer_email}</span>
                              </a>
                              <div className="ml-auto flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => book(r.id)}
                                  disabled={busy}
                                  className={`${ACTION} bg-accent/15 text-accent hover:bg-accent/25`}
                                >
                                  <CalendarCheck size={14} />Zakazan
                                </button>
                                <button
                                  type="button"
                                  onClick={() => remove(r.id)}
                                  onBlur={() => setConfirmId((c) => (c === r.id ? null : c))}
                                  disabled={busy}
                                  className={`${ACTION} ${
                                    confirmId === r.id ? "bg-red-400/20 text-red-300" : "text-foreground/45 hover:text-red-300 hover:bg-red-400/10"
                                  }`}
                                >
                                  <Trash2 size={14} />{confirmId === r.id ? "Sigurno ukloni?" : "Ukloni"}
                                </button>
                              </div>
                            </div>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </section>

            {/* ── Booked by the staff from the list ── */}
            {booked.length > 0 && (
              <section>
                <p className={SECTION}>Zakazani sa liste</p>
                <ul className={`${CARD} divide-y divide-foreground/5 overflow-hidden`}>
                  {booked.map((r) => (
                    <li key={r.id} className="px-4 sm:px-5 py-3.5 flex flex-wrap items-center gap-x-4 gap-y-1.5">
                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                          <p className="text-sm font-bold font-poppins truncate">{r.customer_name}</p>
                          <ReturningTag returning={r.returning_client} />
                        </div>
                        <p className="flex items-center gap-1.5 text-[13px] font-poppins text-foreground/60 mt-0.5">
                          <CalendarCheck size={14} className="shrink-0 text-accent" />
                          {daysLabel(r.dates)} · {windowLabel(r.from_min, r.to_min)}
                          {r.booked_at && <span className="text-foreground/40"> · označeno {stamp(r.booked_at)}</span>}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => restore(r.id)}
                        disabled={busyId === r.id}
                        className={`${ACTION} text-foreground/50 hover:text-foreground hover:bg-foreground/5`}
                      >
                        <RotateCcw size={14} />Vrati na listu
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* ── Dropped off: removed, or every day they chose has passed ── */}
            {gone.length > 0 && (
              <section>
                <p className={SECTION}>Više ne čekaju</p>
                <ul className={`${CARD} divide-y divide-foreground/5 overflow-hidden`}>
                  {gone.map((r) => (
                    <li key={r.id} className="px-4 sm:px-5 py-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13px] font-poppins">
                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                          <span className="font-semibold text-foreground/70">{r.customer_name}</span>
                          <span className="text-[11px] text-foreground/40">prijava {stamp(r.created_at)}</span>
                        </div>
                        <p className="text-foreground/45 mt-0.5 leading-snug">
                          {daysLabel(r.dates)} · {windowLabel(r.from_min, r.to_min)}
                          {" · "}
                          {r.status === "removed" ? (r.skip_reason ?? "Uklonjeno.") : "Prošli su svi izabrani dani."}
                        </p>
                      </div>
                      {r.status === "removed" && hasDaysLeft(r.dates, today) && (
                        <button
                          type="button"
                          onClick={() => restore(r.id)}
                          disabled={busyId === r.id}
                          className={`${ACTION} text-foreground/50 hover:text-foreground hover:bg-foreground/5`}
                        >
                          <RotateCcw size={14} />Vrati
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>

      {adding && (
        <BookingModal
          isOpen
          onClose={() => { setAdding(false); void reload(); }}
          preselectedStudio={location}
        />
      )}
    </main>
  );
}
