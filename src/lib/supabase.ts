import { createClient } from "@supabase/supabase-js";

export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_ANON_KEY,
);

/** Calls an edge function and throws with the server's message on failure. */
async function invoke<T>(fn: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke(fn, { body });
  if (error) {
    // Session ended (signed out on this device or from another one): back to sign-in with a clear note.
    if ((error as any).context?.status === 401 && fn !== "code-login") {
      try { sessionStorage.setItem("signin-why", "expired"); } catch { /* private mode */ }
      await supabase.auth.signOut({ scope: "local" });
      throw new Error("Your session has ended. Please sign in again.");
    }
    let msg = error.message;
    try { msg = (await (error as any).context.json()).error ?? msg; } catch { /* keep default */ }
    throw new Error(msg);
  }
  return data as T;
}

/** Superadmin: firms and their HR login. */
export const adminFirm = <T = unknown>(body: Record<string, unknown>) => invoke<T>("admin-firm", body);

/** Firm admin: branch and employee logins. */
export const firmUsers = <T = unknown>(body: Record<string, unknown>) => invoke<T>("firm-users", body);

/** Employee device sign-in: exchange login ID + one-time code for a session kept on this phone. */
export async function codeLogin(loginId: string, code: string) {
  const r = await invoke<{ access_token: string; refresh_token: string }>("code-login", { login_id: loginId, code });
  const { error } = await supabase.auth.setSession(r);
  if (error) throw new Error(error.message);
}

/** Branch and employee logins sign in with a login ID; the auth email is derived from it. */
export const LOGIN_DOMAIN = "payroll.local";
export const loginEmail = (id: string) => (id.includes("@") ? id.trim() : `${id.trim().toLowerCase()}@${LOGIN_DOMAIN}`);

/** Firm admin: the company's single read-only AI assistant (MCP) link. */
export const aiConnection = <T = unknown>(body: { action: "status" | "create" | "revoke" }) => invoke<T>("mcp/manage", body);
