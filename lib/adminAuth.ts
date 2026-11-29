"use client";

import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./supabase";

/**
 * Admin login: one password, verified by /api/admin-login on the server, which
 * hands back a Supabase session for the admin account. The database only lets
 * a user listed in `admin_users` read or change reservations (see
 * sql/secure_booking_phase1.sql) - nothing secret lives in the browser bundle.
 *
 * The finance panel has its own password (FINANCE_PASSWORD): an admin session
 * alone does not open it, it must be unlocked once per browser session.
 */
export type AdminPanel = "admin" | "finances";

const FINANCE_UNLOCK_KEY = "ils-finances-unlocked";

function financeUnlocked(): boolean {
  try { return sessionStorage.getItem(FINANCE_UNLOCK_KEY) === "1"; } catch { return false; }
}

function setFinanceUnlocked(on: boolean) {
  try {
    if (on) sessionStorage.setItem(FINANCE_UNLOCK_KEY, "1");
    else sessionStorage.removeItem(FINANCE_UNLOCK_KEY);
  } catch { /* storage blocked - the panel just asks again */ }
}

/**
 * The account this browser last saw confirmed as admin. With it the panel
 * opens at once and starts loading, while is_admin is asked again in the
 * background - one round trip less before the calendar. It only decides what
 * is drawn: every read and write is still checked by the database (RLS).
 */
const ADMIN_OK_KEY = "ils-admin-ok";

function knownAdmin(userId: string): boolean {
  try { return localStorage.getItem(ADMIN_OK_KEY) === userId; } catch { return false; }
}

function rememberAdmin(userId: string | null) {
  try {
    if (userId) localStorage.setItem(ADMIN_OK_KEY, userId);
    else localStorage.removeItem(ADMIN_OK_KEY);
  } catch { /* storage blocked - the check simply waits for the database */ }
}

/**
 * Already confirmed in this tab: moving between admin pages (calendar, kartoni,
 * upiti) then draws the page at once instead of the login spinner. Only set in
 * the browser, so a first load still renders the same as the server did.
 */
let confirmedInTab = false;

export function useAdminAuth(panel: AdminPanel = "admin") {
  /** null = still checking the saved session. */
  const [authenticated, setAuthenticated] = useState<boolean | null>(() =>
    panel === "admin" && confirmedInTab ? true : null,
  );

  useEffect(() => {
    if (panel === "admin" && authenticated !== null) confirmedInTab = authenticated;
  }, [panel, authenticated]);

  useEffect(() => {
    let active = true;

    async function check(session: Session | null) {
      if (!session) {
        if (active) setAuthenticated(false);
        return;
      }
      if (panel === "finances" && !financeUnlocked()) {
        if (active) setAuthenticated(false);
        return;
      }
      const userId = session.user.id;
      const known = knownAdmin(userId);
      if (known && active) setAuthenticated(true);
      const { data, error } = await supabase.rpc("is_admin");
      if (!active) return;
      // No answer (connection): a known admin stays in - the data itself reports the failure.
      if (error && known) return;
      rememberAdmin(data === true ? userId : null);
      setAuthenticated(data === true);
    }

    supabase.auth.getSession().then(({ data }) => check(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT") { setFinanceUnlocked(false); rememberAdmin(null); setAuthenticated(false); }
      else if (event === "SIGNED_IN") void check(session);
    });
    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [panel]);

  /** Returns an error message, or null on success. */
  async function signIn(password: string): Promise<string | null> {
    // The password is checked on the server (ADMIN_PASSWORD, or
    // FINANCE_PASSWORD for the finance panel), which answers with a session
    // for the admin account.
    let res: Response;
    try {
      res = await fetch("/api/admin-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password, panel }),
      });
    } catch {
      return "Nema veze sa serverom. Proverite internet i pokušajte ponovo.";
    }
    const body = (await res.json().catch(() => null)) as
      | { ok: true; access_token: string; refresh_token: string }
      | { ok: false; error: string }
      | null;
    if (!body || !body.ok) {
      if (body?.error === "wrong_password") return "Neispravna lozinka.";
      return "Prijava trenutno nije moguća. Pokušajte ponovo.";
    }
    const { error } = await supabase.auth.setSession({
      access_token: body.access_token,
      refresh_token: body.refresh_token,
    });
    if (error) return "Prijava trenutno nije moguća. Pokušajte ponovo.";
    const { data } = await supabase.rpc("is_admin");
    if (data !== true) {
      await supabase.auth.signOut();
      return "Ovaj nalog nema admin pristup.";
    }
    const { data: who } = await supabase.auth.getSession();
    rememberAdmin(who.session?.user.id ?? null);
    if (panel === "finances") setFinanceUnlocked(true);
    setAuthenticated(true);
    return null;
  }

  async function signOut() {
    setFinanceUnlocked(false);
    await supabase.auth.signOut();
    setAuthenticated(false);
  }

  return { authenticated, signIn, signOut };
}
