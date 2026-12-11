"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { AlertCircle, BellRing, CheckCircle2, RefreshCw, Send, Smartphone } from "lucide-react";
import AdminHeader from "@/components/AdminHeader";
import AdminLogin from "@/components/AdminLogin";
import CommunityReactions from "@/components/CommunityReactions";
import { useAdminAuth } from "@/lib/adminAuth";
import { useAdminLocation } from "@/lib/adminLocation";
import { locationTheme } from "@/lib/locations";
import { plural } from "@/lib/kartoni";
import {
  fetchPushStats, sendBroadcast, PUSH_BODY_MAX, PUSH_TITLE_MAX, type BroadcastResult, type PushStats,
} from "@/lib/appPush";

const BELGRADE = new Intl.DateTimeFormat("sr-RS", {
  timeZone: "Europe/Belgrade", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
});

/** "3.12. 14:20", Belgrade time. */
function stamp(iso: string): string {
  const p = Object.fromEntries(BELGRADE.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.day}.${p.month}. ${p.hour}:${p.minute}`;
}

const CARD = "bg-surface rounded-3xl border border-foreground/5 shadow-sm";
const SECTION = "text-[10px] font-bold font-poppins text-foreground/50 uppercase tracking-[0.2em] mb-3 px-1";
const INPUT =
  "w-full rounded-2xl bg-foreground/5 border border-foreground/10 px-4 py-3 text-base font-poppins " +
  "placeholder:text-foreground/35 focus:outline-none focus:border-accent/60";

/**
 * Push poruka svima koji imaju Infinity aplikaciju (ILS/infinity-app).
 * Podsetnici za termine i "vreme je za sledeći tretman" idu sami, svaki dan
 * (sql/mobile_app.sql); ovde se šalju akcije i novosti.
 */
export default function ObavestenjaPage() {
  const { authenticated: authState, signIn, signOut } = useAdminAuth();
  const authenticated = authState === true;
  // Samo boji stranicu: poruka ide svima, iz oba studija.
  const { location } = useAdminLocation();

  const [stats, setStats] = useState<PushStats | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<BroadcastResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** Samo najnovije učitavanje sme da upiše brojeve - starije može stići poslednje. */
  const requestId = useRef(0);

  const reload = useCallback(async () => {
    const id = ++requestId.current;
    try {
      const next = await fetchPushStats();
      if (id !== requestId.current) return;
      setStats(next);
      setStatus("ready");
    } catch {
      if (id === requestId.current) setStatus((s) => (s === "ready" ? s : "failed"));
    }
  }, []);

  // Prvo učitavanje; posle ga osvežavaju dugme i slanje (reload).
  useEffect(() => {
    if (!authenticated) return;
    const id = ++requestId.current;
    fetchPushStats()
      .then((next) => {
        if (id !== requestId.current) return;
        setStats(next);
        setStatus("ready");
      })
      .catch(() => {
        if (id === requestId.current) setStatus("failed");
      });
  }, [authenticated]);

  // Reakcije stižu dok je stranica otvorena: osveži kad se admin vrati na karticu.
  useEffect(() => {
    if (!authenticated) return;
    const onFocus = () => void reload();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [authenticated, reload]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (sending || !title.trim() || !body.trim()) return;
    // Prvi dodir pita, drugi šalje: poruka stiže na sve telefone odmah.
    if (!confirming) { setConfirming(true); return; }
    setConfirming(false);
    setSending(true);
    setError(null);
    setSent(null);
    const result = await sendBroadcast(title.trim(), body.trim());
    setSending(false);
    if (!result) {
      setError("Poruka nije poslata. Proverite internet i pokušajte ponovo.");
      return;
    }
    setSent(result);
    setTitle("");
    setBody("");
    void reload();
  }

  if (!authenticated) {
    return <AdminLogin icon={BellRing} location={location} onSignIn={signIn} checking={authState === null} />;
  }

  const devices = stats?.devices ?? 0;

  return (
    <main className="min-h-dvh flex flex-col bg-background text-foreground admin-theme" style={locationTheme(location)}>
      <AdminHeader current="obavestenja" location={location} onLogout={() => void signOut()} />

      <div className="w-full max-w-2xl mx-auto px-3 sm:px-5 pt-4 sm:pt-7 pb-[calc(3rem+env(safe-area-inset-bottom))] space-y-8">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl sm:text-3xl font-bold font-playfair tracking-tight leading-tight">Obaveštenja</h1>
            <p className="text-[12px] font-poppins text-foreground/60 mt-1 leading-snug" aria-live="polite">
              {status === "ready" && stats
                ? `${stats.accounts} ${plural(stats.accounts, "nalog", "naloga", "naloga")} u aplikaciji · ${stats.linked} ${plural(stats.linked, "povezan", "povezana", "povezanih")} sa kartonom`
                : " "}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void reload()}
            aria-label="Osveži"
            className="shrink-0 w-11 h-11 flex items-center justify-center rounded-xl bg-foreground/5 hover:bg-foreground/10 transition-colors cursor-pointer"
          >
            <RefreshCw size={17} />
          </button>
        </div>

        {status === "loading" && (
          <div className="flex justify-center py-24">
            <div className="w-10 h-10 border-3 border-accent border-t-transparent rounded-full animate-spin" />
          </div>
        )}

        {status === "failed" && (
          <div className="text-center py-20">
            <p className="text-sm font-bold font-poppins text-foreground/70">Podaci nisu učitani. Proverite internet.</p>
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
            <section>
              <p className={SECTION}>Nova poruka svima</p>
              <form onSubmit={submit} className={`${CARD} p-4 sm:p-6 space-y-4`}>
                <label className="block">
                  <span className="flex justify-between text-xs font-semibold font-poppins text-foreground/60 mb-1.5 px-1">
                    Naslov <span className="tabular-nums">{title.length}/{PUSH_TITLE_MAX}</span>
                  </span>
                  <input
                    value={title}
                    onChange={(e) => { setTitle(e.target.value); setConfirming(false); }}
                    maxLength={PUSH_TITLE_MAX}
                    placeholder="Decembarska akcija ✨"
                    className={INPUT}
                  />
                </label>
                <label className="block">
                  <span className="flex justify-between text-xs font-semibold font-poppins text-foreground/60 mb-1.5 px-1">
                    Tekst <span className="tabular-nums">{body.length}/{PUSH_BODY_MAX}</span>
                  </span>
                  <textarea
                    value={body}
                    onChange={(e) => { setBody(e.target.value); setConfirming(false); }}
                    maxLength={PUSH_BODY_MAX}
                    rows={3}
                    placeholder="−20% na tretmane lica do kraja meseca. Zakaži u aplikaciji."
                    className={`${INPUT} resize-none`}
                  />
                </label>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <p className="flex items-center gap-1.5 text-sm font-poppins text-foreground/70">
                    <Smartphone size={16} className="text-accent" />
                    Šalje se na {devices} {plural(devices, "telefon", "telefona", "telefona")}
                  </p>
                  <button
                    type="submit"
                    disabled={sending || devices === 0 || !title.trim() || !body.trim()}
                    className={`inline-flex items-center gap-2 h-11 px-5 rounded-xl text-sm font-bold font-poppins cursor-pointer transition-opacity disabled:opacity-40 disabled:cursor-not-allowed ${
                      confirming ? "bg-red-400 text-white" : "bg-accent text-on-accent hover:opacity-90"
                    }`}
                  >
                    <Send size={16} />
                    {sending ? "Šalje se…" : confirming ? "Sigurno? Pošalji svima" : "Pošalji"}
                  </button>
                </div>

                {devices === 0 && (
                  <p className="text-[12px] font-poppins text-foreground/55 leading-snug px-1">
                    Nijedan telefon još nije uključio obaveštenja, pa poruka nema kome da ode. Telefon se pojavi ovde
                    kad se klijentkinja prijavi u aplikaciju i dozvoli obaveštenja (Expo Go se ne računa).
                  </p>
                )}

                {sent && (
                  <p className="flex items-center gap-2 text-sm font-semibold font-poppins text-emerald-300">
                    <CheckCircle2 size={16} /> Poslato na {sent.sent} {plural(sent.sent, "telefon", "telefona", "telefona")}
                    {sent.failed > 0 && <span className="text-foreground/50 font-normal"> · {sent.failed} nije stiglo</span>}
                  </p>
                )}
                {error && (
                  <p className="flex items-center gap-2 text-sm font-semibold font-poppins text-red-300">
                    <AlertCircle size={16} /> {error}
                  </p>
                )}
              </form>
              <p className="text-[12px] font-poppins text-foreground/45 mt-3 px-1 leading-snug">
                Poruka svima se objavi i u Zajednici. Podsetnik dan pre termina, „za nedelju dana te čeka tretman“ i „vreme je
                za sledeći tretman“ (telo 6, lice 4 nedelje posle poslednjeg) idu sami, svaki dan u 17–18h.
              </p>
            </section>

            <section>
              <p className={SECTION}>Poslednje poruke svima</p>
              {stats && stats.broadcasts.length > 0 ? (
                <ul className="space-y-2">
                  {stats.broadcasts.map((b) => (
                    <li key={b.sent_at} className={`${CARD} px-4 py-3`}>
                      <p className="text-[11px] font-poppins text-foreground/45">{stamp(b.sent_at)}</p>
                      {/* "naslov\ntekst" (sql/app_broadcast_zajednica.sql): naslov u prvom redu. */}
                      <p className="text-sm font-poppins text-foreground/85 mt-0.5 whitespace-pre-line">{b.note}</p>
                      {/* Reakcije iz Zajednice (sql/app_broadcast_reakcije.sql); bez tog SQL-a polja nema. */}
                      {b.post_id ? (
                        <div className="mt-2.5">
                          <CommunityReactions reactions={b.reactions ?? []} people={b.people ?? 0} />
                        </div>
                      ) : b.post_id === null ? (
                        <p className="mt-2 text-[12px] font-poppins text-foreground/40">Nije u Zajednici, pa nema reakcija.</p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <div className={`${CARD} px-6 py-10 text-center`}>
                  <BellRing size={28} className="mx-auto mb-2 opacity-20" />
                  <p className="text-sm font-poppins text-foreground/50">Još nijedna poruka nije poslata.</p>
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </main>
  );
}
