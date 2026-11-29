import { createClient } from "@supabase/supabase-js";
import { Capacitor } from "@capacitor/core";
import { Preferences } from "@capacitor/preferences";
import { Device } from "@capacitor/device";

/** Android's per-app device id (survives reinstall on the same phone). Null outside the app. */
async function deviceId(): Promise<string | null> {
  if (!Capacitor.isNativePlatform()) return null;
  try { return (await Device.getId()).identifier || null; } catch { return null; }
}

/**
 * In the Android app the login is kept in the phone's own app storage (SharedPreferences), not the web view's.
 * It survives app updates and web-view cache clearing, so installing a new version never signs anyone out.
 * Only "Clear data" / uninstall removes it. Older installs that kept it in the web view are moved over once.
 */
const nativeStorage = {
  async getItem(key: string) {
    const { value } = await Preferences.get({ key });
    if (value != null) return value;
    try { const old = localStorage.getItem(key); if (old != null) { await Preferences.set({ key, value: old }); return old; } } catch { /* none */ }
    return null;
  },
  async setItem(key: string, value: string) { await Preferences.set({ key, value }); try { localStorage.setItem(key, value); } catch { /* ignore */ } },
  async removeItem(key: string) { await Preferences.remove({ key }); try { localStorage.removeItem(key); } catch { /* ignore */ } },
};

export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_ANON_KEY,
  Capacitor.isNativePlatform() ? { auth: { storage: nativeStorage, persistSession: true, autoRefreshToken: true } } : undefined,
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
  const r = await invoke<{ access_token: string; refresh_token: string }>("code-login", { login_id: loginId, code, device_id: await deviceId() });
  const { error } = await supabase.auth.setSession(r);
  if (error) throw new Error(error.message);
}

/** Branch and employee logins sign in with a login ID; the auth email is derived from it. */
export const LOGIN_DOMAIN = "payroll.local";
export const loginEmail = (id: string) => (id.includes("@") ? id.trim() : `${id.trim().toLowerCase()}@${LOGIN_DOMAIN}`);

/** Firm admin: the company's single read-only AI assistant (MCP) link. */
export const aiConnection = <T = unknown>(body: { action: "status" | "create" | "revoke" }) => invoke<T>("mcp/manage", body);

/**
 * Android app: after a reinstall on the same phone, sign the employee back in without a new code — as long as
 * the admin hasn't logged the phone out. Returns true if a session was restored.
 */
export async function restoreDeviceLogin(): Promise<boolean> {
  const id = await deviceId();
  if (!id) return false;
  const { data, error } = await supabase.functions.invoke("device-login", { body: { device_id: id } });
  if (error || !data?.access_token) return false;
  const { error: e } = await supabase.auth.setSession(data);
  return !e;
}

/** Android app: link this phone to the signed-in employee (installs from before linking existed). Once per install. */
export async function linkThisDevice() {
  const id = await deviceId();
  if (!id) return;
  try { if (await Preferences.get({ key: "payverve-device-linked" }).then((r) => r.value === "1")) return; } catch { /* ignore */ }
  const { error } = await supabase.functions.invoke("device-login", { body: { device_id: id, action: "bind" } });
  if (!error) await Preferences.set({ key: "payverve-device-linked", value: "1" }).catch(() => {});
}
