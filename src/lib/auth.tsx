import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Capacitor } from "@capacitor/core";
import type { Session } from "@supabase/supabase-js";
import { linkThisDevice, restoreDeviceLogin, supabase } from "./supabase";
import type { Firm, Profile, Role } from "./types";
import { clearCache } from "./hooks";
import SignOutPin from "../components/SignOutPin";

/**
 * The firm record without its logo (the logo is ~26 KB as text and rarely changes). The logo is kept on this
 * device and downloaded again only when the firm record changes (its updated_at), so opening the app costs
 * a small request instead of the whole picture every time.
 */
export const FIRM_COLS = "id, code, multi_branch, name, legal_name, industry, address, city, state, pincode, country, gstin, pan, tan, pf_code, esi_code, contact_name, contact_email, contact_phone, hr_email, employee_limit, status, created_at, updated_at, features, short_name, org_type, shift_wise, language, multi_admin, branding";
async function loadFirm(id: string): Promise<Firm | null> {
  const { data: f } = await supabase.from("firms").select(FIRM_COLS).eq("id", id).maybeSingle();
  if (!f) return null;
  const key = `payverve-logo:${id}`;
  try {
    const c = JSON.parse(localStorage.getItem(key) ?? "null") as { at: string; url: string | null } | null;
    if (c && c.at === f.updated_at) return { ...(f as Firm), logo_url: c.url };
  } catch { /* no storage */ }
  const { data: l } = await supabase.from("firms").select("logo_url").eq("id", id).maybeSingle();
  const url = (l?.logo_url as string | null) ?? null;
  try { localStorage.setItem(key, JSON.stringify({ at: f.updated_at, url })); } catch { /* storage full: fine, fetched next time */ }
  return { ...(f as Firm), logo_url: url };
}

/** Landing page for each role. */
export const HOME: Record<Role, string> = { superadmin: "/admin", hr: "/app", branch: "/branch", employee: "/me" };

interface AuthState {
  session: Session | null;
  profile: Profile | null;
  firm: Firm | null;
  loading: boolean;
  refreshFirm: () => Promise<void>;
  signOut: () => Promise<void>;
}

const Ctx = createContext<AuthState>(null!);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [firm, setFirm] = useState<Firm | null>(null);
  const [loading, setLoading] = useState(true);
  const [askPin, setAskPin] = useState(false); // sign-out password dialog

  async function load(s: Session | null) {
    setSession(s);
    clearCache(); // another user (or signed out): never show the previous user's cached lists
    if (!s) { setProfile(null); setFirm(null); setLoading(false); return; }
    const { data: p } = await supabase.from("profiles").select("*").eq("id", s.user.id).maybeSingle();
    setProfile(p);
    if (p?.role === "employee" && Capacitor.isNativePlatform()) linkThisDevice();
    if (p?.firm_id) {
      setFirm(await loadFirm(p.firm_id));
    } else setFirm(null);
    setLoading(false);
  }

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data }) => {
      // Android app reinstalled on the same phone: sign the employee back in if the phone is still linked.
      if (!data.session && Capacitor.isNativePlatform() && await restoreDeviceLogin()) {
        const { data: again } = await supabase.auth.getSession();
        return load(again.session);
      }
      load(data.session);
    });
    // Supabase re-emits SIGNED_IN on tab focus and TOKEN_REFRESHED hourly. Only a change of
    // user should reload the profile; otherwise just swap the session so the UI never remounts.
    let currentUser: string | undefined;
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      const uid = s?.user.id;
      if (event === "INITIAL_SESSION") { currentUser = uid; return; }
      if (uid !== currentUser) { currentUser = uid; setLoading(true); load(s); }
      else setSession(s);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  // An admin can end a device session server-side ("Log out device"). The local JWT stays valid
  // until it expires, so ask the server on open, on focus (at most once a minute) and every 5 minutes; if the session is
  // gone, drop it locally. Offline/network errors are ignored so a bad signal never logs anyone out.
  const userId = session?.user.id;
  const isAdmin = profile?.role === "hr";
  useEffect(() => {
    if (!userId) return;
    let last = 0;
    const verify = async () => {
      if (document.visibilityState !== "visible" || Date.now() - last < 60_000) return; // focus + visibility fire together
      last = Date.now();
      const { error } = await supabase.auth.getUser();
      if (error && (error.status === 401 || error.status === 403)) {
        try { sessionStorage.setItem("signin-why", "expired"); } catch { /* private mode */ }
        await supabase.auth.signOut({ scope: "local" });
      }
    };
    verify();
    const i = setInterval(verify, isAdmin ? 60_000 : 300_000); // admins: one device at a time, so notice quickly
    document.addEventListener("visibilitychange", verify);
    window.addEventListener("focus", verify);
    return () => { clearInterval(i); document.removeEventListener("visibilitychange", verify); window.removeEventListener("focus", verify); };
  }, [userId, isAdmin]);

  const value: AuthState = {
    session, profile, firm, loading,
    refreshFirm: async () => {
      if (!profile?.firm_id) return;
      setFirm(await loadFirm(profile.firm_id));
    },
    // Admin and branch screens: if the firm has a sign-out password, ask for it first.
    signOut: async () => {
      if (profile?.role === "hr" || profile?.role === "branch") {
        const { data } = await supabase.rpc("signout_pin_set");
        if (data) { setAskPin(true); return; }
      }
      await supabase.auth.signOut();
    },
  };
  return <Ctx.Provider value={value}>{children}{askPin && <SignOutPin onClose={() => setAskPin(false)} />}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);
