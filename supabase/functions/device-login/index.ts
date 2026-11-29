// Public: the Android app signs an employee back in on the phone they already signed in on (e.g. after a
// reinstall). Works only while that phone is linked: the admin unlinks it with "Log out device", a new
// login code, or removing the login. The device id is Android's per-app id, hashed before it's stored.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

async function sha256(text: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const url = Deno.env.get("SUPABASE_URL")!;
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  let deviceId = "", action = "";
  try { const body = await req.json(); deviceId = String(body.device_id ?? "").trim().slice(0, 200); action = String(body.action ?? ""); }
  catch { return json({ error: "Bad request" }, 400); }
  if (deviceId.length < 8) return json({ error: "Not linked" }, 404);

  // "bind": an employee already signed in on the app links this phone (for installs made before linking existed).
  if (action === "bind") {
    const token = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
    const { data: { user } } = await admin.auth.getUser(token);
    if (!user) return json({ error: "Unauthorized" }, 401);
    const { data: me } = await admin.from("profiles").select("id, employee_id").eq("id", user.id).eq("role", "employee").maybeSingle();
    if (!me?.employee_id) return json({ error: "Only employee logins can be linked" }, 403);
    // A session from before the admin logged this employee's phone out can't link a phone again.
    let iat = 0;
    try { iat = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).iat * 1000; } catch { /* treat as old */ }
    const { data: un } = await admin.from("device_unlinks").select("at").eq("employee_id", me.employee_id).maybeSingle();
    if (un && iat < Date.parse(un.at)) return json({ error: "Logged out by admin" }, 403);
    const hash = await sha256(`device:${deviceId}`);
    await admin.from("device_bindings").delete().eq("device_hash", hash);
    await admin.from("device_bindings").upsert({ employee_id: me.employee_id, user_id: me.id, device_hash: hash, created_at: new Date().toISOString(), last_used_at: new Date().toISOString() });
    return json({ ok: true });
  }

  const { data: b } = await admin.from("device_bindings").select("employee_id, user_id").eq("device_hash", await sha256(`device:${deviceId}`)).maybeSingle();
  if (!b) return json({ error: "Not linked" }, 404);

  const { data: p } = await admin.from("profiles").select("id, firm_id, employee_id").eq("id", b.user_id).eq("role", "employee").maybeSingle();
  if (!p || p.employee_id !== b.employee_id) { await admin.from("device_bindings").delete().eq("employee_id", b.employee_id); return json({ error: "Not linked" }, 404); }
  const [{ data: emp }, { data: firm }] = await Promise.all([
    admin.from("employees").select("status").eq("id", p.employee_id).single(),
    admin.from("firms").select("status").eq("id", p.firm_id).single(),
  ]);
  if (emp?.status !== "active" || firm?.status !== "active") return json({ error: "This account is not active. Contact your admin." }, 403);

  const { data: user } = await admin.auth.admin.getUserById(p.id);
  const { data: link, error: linkErr } = await admin.auth.admin.generateLink({ type: "magiclink", email: user.user!.email! });
  if (linkErr) return json({ error: "Could not sign in. Try again." }, 500);
  const anon = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { auth: { persistSession: false } });
  const { data: s, error: vErr } = await anon.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: "magiclink" });
  if (vErr || !s.session) return json({ error: "Could not sign in. Try again." }, 500);

  await admin.from("device_bindings").update({ last_used_at: new Date().toISOString() }).eq("employee_id", b.employee_id);
  return json({ access_token: s.session.access_token, refresh_token: s.session.refresh_token });
});
