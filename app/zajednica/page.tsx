"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { AlertCircle, BellRing, CheckCircle2, MessagesSquare, RefreshCw, Send, Smartphone, Trash2, Users } from "lucide-react";
import AdminHeader from "@/components/AdminHeader";
import AdminLogin from "@/components/AdminLogin";
import CommunityReactions from "@/components/CommunityReactions";
import { useAdminAuth } from "@/lib/adminAuth";
import { useAdminLocation } from "@/lib/adminLocation";
import { locationTheme } from "@/lib/locations";
import { plural } from "@/lib/kartoni";
import {
  COMMUNITY_BODY_MAX, NOTIFY_TITLE_DEFAULT, deleteCommunity, fetchCommunity, notifyCommunity, postCommunity,
  type CommunityPost, type CommunityState,
} from "@/lib/community";
import { fetchPushStats, PUSH_BODY_MAX, PUSH_TITLE_MAX, type PushStats } from "@/lib/appPush";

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
 * Zajednica u mobilnoj aplikaciji (ILS/infinity-app, tab "Zajednica"): grupni
 * čet u kom piše samo studio. Klijentkinje čitaju i reaguju emotikonima; ovde
 * se pišu poruke, po želji uz obaveštenje na sve telefone, i vidi koliko je ko
 * reagovao. Baza: sql/app_community.sql. Jedina admin strana aplikacije:
 * /obavestenja vodi ovamo (next.config.ts).
 */
export default function ZajednicaPage() {
  const { authenticated: authState, signIn, signOut } = useAdminAuth();
  const authenticated = authState === true;
  // Samo boji stranicu: Zajednica je ista za oba studija.
  const { location } = useAdminLocation();

  const [state, setState] = useState<CommunityState | null>(null);
  /** null: brojevi telefona nisu učitani (Zajednica radi i bez njih). */
  const [push, setPush] = useState<PushStats | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [body, setBody] = useState("");
  const [notify, setNotify] = useState(false);
  const [title, setTitle] = useState("");
  /** Obaveštenje stiže svima odmah i ne može da se povuče: prvi dodir pita. */
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);

  /** Samo najnovije učitavanje sme da upiše stanje - starije može stići poslednje. */
  const requestId = useRef(0);

  const reload = useCallback(async () => {
    const id = ++requestId.current;
    try {
      const [next, stats] = await Promise.all([fetchCommunity(), fetchPushStats().catch(() => null)]);
      if (id !== requestId.current) return;
      setState(next);
      if (stats) setPush(stats);
      setStatus("ready");
    } catch {
      if (id === requestId.current) setStatus((s) => (s === "ready" ? s : "failed"));
    }
  }, []);

  useEffect(() => {
    if (!authenticated) return;
    const id = ++requestId.current;
    Promise.all([fetchCommunity(), fetchPushStats().catch(() => null)])
      .then(([next, stats]) => {
        if (id !== requestId.current) return;
        setState(next);
        setPush(stats);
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
    const text = body.trim();
    if (sending || !text) return;
    if (notify && !confirming) { setConfirming(true); return; }
    setConfirming(false);
    setSending(true);
    setError(null);
    setSent(null);
    const id = await postCommunity(text);
    if (!id) {
      setSending(false);
      setError("Poruka nije objavljena. Proverite internet i pokušajte ponovo.");
      return;
    }
    let note = "Objavljeno u Zajednici.";
    if (notify) {
      const result = await notifyCommunity(id, title, text);
      note = result
        ? `Objavljeno i poslato na ${result.sent} ${plural(result.sent, "telefon", "telefona", "telefona")}.` +
          (result.failed > 0 ? ` ${result.failed} nije stiglo.` : "")
        : "Objavljeno, ali obaveštenje na telefone nije poslato.";
    }
    setSending(false);
    setSent(note);
    setBody("");
    setTitle("");
    setNotify(false);
    void reload();
  }

  async function remove(post: CommunityPost) {
    // Prvi dodir pita, drugi briše: poruka nestaje iz aplikacije odmah.
    if (confirmDelete !== post.id) {
      setConfirmDelete(post.id);
      return;
    }
    setConfirmDelete(null);
    setDeleting(post.id);
    const ok = await deleteCommunity(post.id);
    setDeleting(null);
    if (!ok) {
      setError("Poruka nije obrisana. Proverite internet i pokušajte ponovo.");
      return;
    }
    setState((s) => (s ? { ...s, posts: s.posts.filter((p) => p.id !== post.id) } : s));
  }

  if (!authenticated) {
    return <AdminLogin icon={MessagesSquare} location={location} onSignIn={signIn} checking={authState === null} />;
  }

  const accounts = state?.accounts ?? 0;
  const devices = push?.devices ?? null;

  return (
    <main className="min-h-dvh flex flex-col bg-background text-foreground admin-theme" style={locationTheme(location)}>
      <AdminHeader current="zajednica" location={location} onLogout={() => void signOut()} />

      <div className="w-full max-w-2xl mx-auto px-3 sm:px-5 pt-4 sm:pt-7 pb-[calc(3rem+env(safe-area-inset-bottom))] space-y-8">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl sm:text-3xl font-bold font-playfair tracking-tight leading-tight">Zajednica</h1>
            <p className="text-[12px] font-poppins text-foreground/60 mt-1 leading-snug" aria-live="polite">
              {status === "ready" && state
                ? `Grupni čet u aplikaciji · vidi ga ${accounts} ${plural(accounts, "nalog", "naloga", "naloga")}` +
                  (push ? `, ${push.linked} ${plural(push.linked, "povezan", "povezana", "povezanih")} sa kartonom` : "")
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

        {status === "ready" && state && (
          <>
            <section>
              <p className={SECTION}>Nova poruka</p>
              <form onSubmit={submit} className={`${CARD} p-4 sm:p-6 space-y-4`}>
                <label className="block">
                  <span className="flex justify-between text-xs font-semibold font-poppins text-foreground/60 mb-1.5 px-1">
                    Tekst <span className="tabular-nums">{body.length}/{COMMUNITY_BODY_MAX}</span>
                  </span>
                  <textarea
                    value={body}
                    onChange={(e) => { setBody(e.target.value); setSent(null); setConfirming(false); }}
                    maxLength={COMMUNITY_BODY_MAX}
                    rows={5}
                    placeholder="Drage naše, od ponedeljka radimo i subotom do 16h ✨"
                    className={`${INPUT} resize-y min-h-32`}
                  />
                </label>

                <label className={`flex items-start gap-3 px-1 select-none ${devices === 0 ? "opacity-50" : "cursor-pointer"}`}>
                  <input
                    type="checkbox"
                    checked={notify}
                    disabled={devices === 0}
                    onChange={(e) => { setNotify(e.target.checked); setConfirming(false); }}
                    className="mt-0.5 w-5 h-5 accent-(--accent) cursor-pointer disabled:cursor-not-allowed"
                  />
                  <span className="text-sm font-poppins text-foreground/80 leading-snug">
                    Pošalji i obaveštenje na telefone
                    <span className="block text-[12px] text-foreground/45">
                      {devices === 0
                        ? "Nijedan telefon još nije uključio obaveštenja (Expo Go se ne računa)."
                        : "Za važne novosti: stiže svima odmah, a dodir otvara Zajednicu."}
                    </span>
                  </span>
                </label>

                {notify && (
                  <div className="space-y-1.5">
                    <label className="block">
                      <span className="flex justify-between text-xs font-semibold font-poppins text-foreground/60 mb-1.5 px-1">
                        Naslov obaveštenja <span className="tabular-nums">{title.length}/{PUSH_TITLE_MAX}</span>
                      </span>
                      <input
                        value={title}
                        onChange={(e) => { setTitle(e.target.value); setConfirming(false); }}
                        maxLength={PUSH_TITLE_MAX}
                        placeholder={NOTIFY_TITLE_DEFAULT}
                        className={INPUT}
                      />
                    </label>
                    <p className="text-[12px] font-poppins text-foreground/45 leading-snug px-1">
                      Prazno = „{NOTIFY_TITLE_DEFAULT}“. Ispod naslova se vidi početak poruke, do {PUSH_BODY_MAX} znakova.
                    </p>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <p className="flex items-center gap-1.5 text-sm font-poppins text-foreground/70">
                    {notify && devices !== null ? (
                      <>
                        <Smartphone size={16} className="text-accent" />
                        Stiže na {devices} {plural(devices, "telefon", "telefona", "telefona")}
                      </>
                    ) : (
                      <>
                        <Users size={16} className="text-accent" />
                        Piše kao „Infinity Laser Studio“
                      </>
                    )}
                  </p>
                  <button
                    type="submit"
                    disabled={sending || !body.trim()}
                    onBlur={() => setConfirming(false)}
                    className={`inline-flex items-center gap-2 h-11 px-5 rounded-xl text-sm font-bold font-poppins cursor-pointer transition-opacity disabled:opacity-40 disabled:cursor-not-allowed ${
                      confirming ? "bg-red-400 text-white" : "bg-accent text-on-accent hover:opacity-90"
                    }`}
                  >
                    {notify ? <BellRing size={16} /> : <Send size={16} />}
                    {sending ? "Objavljuje se…" : confirming ? "Sigurno? Pošalji svima" : notify ? "Objavi i obavesti" : "Objavi"}
                  </button>
                </div>

                {sent && (
                  <p className="flex items-center gap-2 text-sm font-semibold font-poppins text-emerald-300">
                    <CheckCircle2 size={16} /> {sent}
                  </p>
                )}
                {error && (
                  <p className="flex items-center gap-2 text-sm font-semibold font-poppins text-red-300">
                    <AlertCircle size={16} /> {error}
                  </p>
                )}
              </form>
              <p className="text-[12px] font-poppins text-foreground/45 mt-3 px-1 leading-snug">
                Podsetnik dan pre termina, „za nedelju dana te čeka tretman“ i „vreme je za sledeći tretman“ (telo 6, lice 4
                nedelje posle poslednjeg) idu sami, svaki dan u 17–18h.
              </p>
            </section>

            <section>
              <p className={SECTION}>Objavljeno</p>
              {state.posts.length > 0 ? (
                <ul className="space-y-3">
                  {state.posts.map((p) => (
                    <li key={p.id} className={`${CARD} px-4 py-4 sm:px-5`}>
                      <div className="flex items-start justify-between gap-3">
                        <p className="text-[11px] font-poppins text-foreground/45 pt-1">{stamp(p.created_at)}</p>
                        <button
                          type="button"
                          onClick={() => void remove(p)}
                          onBlur={() => setConfirmDelete((c) => (c === p.id ? null : c))}
                          disabled={deleting === p.id}
                          className={`shrink-0 inline-flex items-center gap-1.5 h-9 px-3 rounded-xl text-xs font-semibold font-poppins cursor-pointer transition-colors disabled:opacity-40 ${
                            confirmDelete === p.id ? "bg-red-400 text-white" : "bg-foreground/5 text-foreground/60 hover:bg-foreground/10"
                          }`}
                        >
                          <Trash2 size={14} />
                          {deleting === p.id ? "Briše se…" : confirmDelete === p.id ? "Sigurno? Obriši" : "Obriši"}
                        </button>
                      </div>
                      <p className="text-sm sm:text-[15px] font-poppins text-foreground/90 mt-1 whitespace-pre-line leading-relaxed">
                        {p.body}
                      </p>
                      <div className="mt-3">
                        <CommunityReactions reactions={p.reactions} people={p.people} />
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className={`${CARD} px-6 py-10 text-center`}>
                  <MessagesSquare size={28} className="mx-auto mb-2 opacity-20" />
                  <p className="text-sm font-poppins text-foreground/50">Još nijedna poruka. Prva će dočekati klijentkinje u aplikaciji.</p>
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </main>
  );
}
