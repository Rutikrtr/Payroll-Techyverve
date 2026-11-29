import { useEffect } from "react";
import { Loader2 } from "lucide-react";
import { supabase } from "../lib/supabase";

/** Signed in, but the account can't use the app: sign out on this device and explain on the sign-in page. */
export default function NoAccess({ reason }: { reason: "no-profile" | "suspended" }) {
  useEffect(() => {
    try { sessionStorage.setItem("signin-why", reason); } catch { /* private mode */ }
    supabase.auth.signOut({ scope: "local" }).finally(() => window.location.replace("/login"));
  }, [reason]);
  return <div className="flex min-h-screen items-center justify-center text-ink-3"><Loader2 className="size-6 animate-spin" aria-label="Signing out" /></div>;
}
