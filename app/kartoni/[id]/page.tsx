/* eslint-disable react-hooks/set-state-in-effect */
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, NotebookPen, RefreshCw } from "lucide-react";
import AdminHeader from "@/components/AdminHeader";
import AdminLogin from "@/components/AdminLogin";
import KartonDeskActions from "@/components/karton/KartonDeskActions";
import KartonPaper from "@/components/karton/KartonPaper";
import { useAdminAuth } from "@/lib/adminAuth";
import { useAdminLocation } from "@/lib/adminLocation";
import { locationTheme } from "@/lib/locations";
import {
  cachedCatalog, cachedKarton, cachedLasers, fetchKarton, fetchRegionCatalog, fetchStudioLasers, kartonActions,
  rememberKarton, type Karton, type RegionCatalog, type StudioLasers,
} from "@/lib/kartoni";

/** The same card, whatever order the database listed the cells in. */
function sameKarton(a: Karton, b: Karton): boolean {
  const canon = (k: Karton) => JSON.stringify({
    ...k,
    rows: k.rows.map((r) => ({ ...r, entries: [...r.entries].sort((x, y) => x.region.localeCompare(y.region)) })),
  });
  return canon(a) === canon(b);
}

/** The shape of a card while it loads - the page doesn't jump when it arrives. */
function KartonSkeleton() {
  return (
    <div className="karton-paper" aria-busy="true" aria-label="Učitavam karton">
      <div className="karton-band">
        <span className="karton-band-title">Infinity Laser Studio</span>
        <span className="karton-band-sub">Karton</span>
      </div>
      <div className="px-4 sm:px-6 pt-4 pb-8 space-y-3">
        <div className="karton-skel h-6 w-24" />
        <div className="karton-skel h-9 w-2/3" />
        <div className="karton-skel h-4 w-full" />
        <div className="karton-skel h-4 w-full" />
        <div className="karton-skel h-12 w-full" />
        <div className="karton-skel h-28 w-full !mt-6" />
      </div>
    </div>
  );
}

export default function KartonPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { authenticated: authState, signIn, signOut } = useAdminAuth();
  const authenticated = authState === true;
  const { location, setLocation } = useAdminLocation();

  // A card opened before in this tab (or loaded ahead from the list) is drawn
  // at once and refreshed in the background (lib/kartoni.ts caches).
  const [karton, setKarton] = useState<Karton | null>(() => cachedKarton(id));
  const [catalog, setCatalog] = useState<RegionCatalog>(cachedCatalog);
  const [lasers, setLasers] = useState<StudioLasers>(cachedLasers);
  const [status, setStatus] = useState<"loading" | "ready" | "missing" | "failed">(() => (cachedKarton(id) ? "ready" : "loading"));
  /** Bumped when the card is replaced from outside, so its fields start over. */
  const [version, setVersion] = useState(0);

  /** The card on screen right now, and whether anything was written on it. */
  const current = useRef<Karton | null>(karton);
  const touched = useRef(false);
  useEffect(() => { current.current = karton; }, [karton]);

  /** `force`: always show what the database says (after a merge, or "try again"). */
  const load = useCallback(async (force = false) => {
    if (current.current?.id !== id) {
      // Another card than the one on screen: start from the cache, if it has it.
      touched.current = false;
      const cached = cachedKarton(id);
      current.current = cached;
      setKarton(cached);
      setVersion((v) => v + 1);
      setStatus(cached ? "ready" : "loading");
    }
    try {
      const found = await fetchKarton(id);
      const showing = current.current;
      if (!force && showing && showing.id === id) {
        // Never redraw under someone's fingers; keep the cache as the screen is.
        if (touched.current) { rememberKarton(showing); return; }
        if (found && sameKarton(found, showing)) return;
      }
      current.current = found;
      setKarton(found);
      setVersion((v) => v + 1);
      setStatus(found ? "ready" : "missing");
    } catch {
      if (force || current.current?.id !== id) setStatus("failed");
    }
  }, [id]);

  useEffect(() => {
    if (!authenticated) return;
    void load();
    fetchRegionCatalog().then(setCatalog).catch(() => { /* the card still works, only the region list is shorter */ });
    fetchStudioLasers().then(setLasers).catch(() => { /* rows keep their laser, it is only not shown or picked */ });
  }, [authenticated, load]);

  if (!authenticated) {
    return <AdminLogin icon={NotebookPen} location={location} onSignIn={signIn} checking={authState === null} />;
  }

  return (
    <main className="min-h-dvh flex flex-col bg-background text-foreground admin-theme" style={locationTheme(location)}>
      <AdminHeader current="kartoni" location={location} onLocationChange={setLocation} onLogout={() => void signOut()} />

      <div className="flex-1 w-full max-w-4xl mx-auto px-2.5 sm:px-5 pt-3 sm:pt-5 pb-[calc(2.5rem+env(safe-area-inset-bottom))]">
        <Link
          href="/kartoni"
          className="inline-flex items-center gap-2 min-h-11 px-2 mb-1.5 rounded-xl text-[13px] font-semibold font-poppins text-foreground/70 hover:text-foreground transition-colors"
        >
          <ArrowLeft size={16} /> Svi kartoni
        </Link>

        {status === "loading" && <KartonSkeleton />}

        {status === "missing" && (
          <div className="text-center py-20">
            <p className="text-sm font-bold font-poppins text-foreground/70">Ovaj karton više ne postoji.</p>
            <Link href="/kartoni" className="inline-block mt-3 text-sm font-semibold font-poppins text-accent underline underline-offset-4">
              Nazad na sve kartone
            </Link>
          </div>
        )}

        {status === "failed" && (
          <div className="text-center py-20">
            <p className="text-sm font-bold font-poppins text-foreground/70">Karton nije učitan. Proverite internet.</p>
            <button
              type="button"
              onClick={() => void load(true)}
              className="inline-flex items-center gap-2 mt-3 min-h-11 px-4 rounded-xl bg-foreground/5 text-sm font-semibold font-poppins cursor-pointer"
            >
              <RefreshCw size={15} /> Pokušaj ponovo
            </button>
          </div>
        )}

        {status === "ready" && karton && (
          <>
            {/* Once a field is touched, a background refresh no longer redraws the card. */}
            <div onFocusCapture={() => { touched.current = true; }}>
            <KartonPaper
              key={version}
              karton={karton}
              catalog={catalog}
              lasers={lasers}
              location={location}
              actions={kartonActions}
              update={(change) => {
                touched.current = true;
                setKarton((k) => {
                  const next = k ? change(k) : k;
                  if (next) rememberKarton(next);
                  return next;
                });
              }}
            />
            </div>
            <KartonDeskActions
              karton={karton}
              actions={kartonActions}
              onGone={() => router.replace("/kartoni")}
              onMerged={() => void load(true)}
            />
          </>
        )}
      </div>
    </main>
  );
}
