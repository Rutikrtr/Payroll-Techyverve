// Superadmin-only: create a firm with its main HR login, reset the HR password, manage extra admin
// logins (when the firm allows multiple admins), or delete a firm (and every login that belongs to it).
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const LOGIN_DOMAIN = "payroll.local";
/** A plain login ID ("bknnsp-admin") becomes the auth email "bknnsp-admin@payroll.local". */
const toEmail = (id: string) => (id.includes("@") ? id.trim().toLowerCase() : `${id.trim().toLowerCase()}@${LOGIN_DOMAIN}`);

/** Admin access rights (same list as the app). */
const ACCESS_KEYS = ["attendance", "roster", "requests", "monthly", "payroll", "downloads", "ai", "employees", "branches", "settings"];
/** null = full access; otherwise only known section keys. */
const cleanAccess = (v: unknown) => (v === null || v === undefined ? null : Array.isArray(v) ? [...new Set(v.map(String).filter((k) => ACCESS_KEYS.includes(k)))] : null);

/** Banks and credit societies: the pay heads and rules they normally use. */
const BANK_PRESET = {
  lop_basis: "working",
  pt_enabled: true,
  pt_slabs: [
    { gender: "M", from: 0, to: 7500, amount: 0 }, { gender: "M", from: 7501, to: 10000, amount: 175 }, { gender: "M", from: 10001, to: null, amount: 200 },
    { gender: "F", from: 0, to: 25000, amount: 0 }, { gender: "F", from: 25001, to: null, amount: 200 },
  ],
  custom_components: [
    { id: "da", name: "Dearness Allowance", kind: "earning", calc: "per_employee", value: 0, group: "fixed", prorate: true },
    { id: "medical", name: "Medical Allowance", kind: "earning", calc: "per_employee", value: 0, group: "fixed", prorate: true },
    { id: "travel", name: "Travel Allowance", kind: "earning", calc: "per_employee", value: 0, group: "variable", prorate: false },
    { id: "bonus", name: "Bonus", kind: "earning", calc: "per_employee", value: 0, group: "variable", prorate: false },
    { id: "pf", name: "Provident Fund", kind: "deduction", calc: "per_employee", value: 0 },
    { id: "lic", name: "LIC", kind: "deduction", calc: "per_employee", value: 0 },
    { id: "ins", name: "Insurance", kind: "deduction", calc: "per_employee", value: 0 },
    { id: "society", name: "Society / Credit Deduction", kind: "deduction", calc: "per_employee", value: 0 },
  ],
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  const url = Deno.env.get("SUPABASE_URL")!;
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  // Verify caller is a superadmin
  const token = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
  const { data: { user } } = await admin.auth.getUser(token);
  if (!user) return json({ error: "Unauthorized" }, 401);
  const { data: me } = await admin.from("profiles").select("role").eq("id", user.id).single();
  if (me?.role !== "superadmin") return json({ error: "Forbidden" }, 403);

  const body = await req.json();

  /** All admin (HR) logins of a firm with their email; the main one is the firm's hr_email. */
  async function adminsOf(firmId: string) {
    const { data: firm } = await admin.from("firms").select("hr_email").eq("id", firmId).single();
    const { data: ps } = await admin.from("profiles").select("id, full_name, login_id, created_at, access").eq("firm_id", firmId).eq("role", "hr").order("created_at");
    const out = [];
    for (const p of ps ?? []) {
      const { data } = await admin.auth.admin.getUserById(p.id);
      const email = data.user?.email ?? "";
      out.push({ id: p.id, name: p.full_name, login: p.login_id ?? email.replace(`@${LOGIN_DOMAIN}`, ""), email, main: email === firm?.hr_email, access: p.access ?? null });
    }
    return out;
  }

  try {
    if (body.action === "create") {
      const { firm, hr_password } = body;
      if (!firm?.name || !firm?.hr_email || !hr_password || hr_password.length < 8)
        return json({ error: "Firm name, HR login and a password of 8+ characters are required" }, 400);
      firm.code = String(firm.code ?? "").toLowerCase();
      if (!/^[a-z0-9]{2,12}$/.test(firm.code))
        return json({ error: "Firm code must be 2–12 lowercase letters or digits" }, 400);
      firm.hr_email = toEmail(firm.hr_email);

      const { data: created, error: fErr } = await admin.from("firms").insert(firm).select().single();
      if (fErr) throw new Error(fErr.code === "23505" ? "That firm code is already used by another firm" : fErr.message);

      const { data: u, error: uErr } = await admin.auth.admin.createUser({
        email: firm.hr_email,
        password: hr_password,
        email_confirm: true,
        user_metadata: { full_name: firm.contact_name ?? `${firm.name} HR` },
      });
      if (uErr) {
        await admin.from("firms").delete().eq("id", created.id);
        throw uErr;
      }
      const { error: pErr } = await admin.from("profiles").insert({
        id: u.user.id, role: "hr", firm_id: created.id, full_name: firm.contact_name ?? null,
        login_id: firm.hr_email.endsWith(`@${LOGIN_DOMAIN}`) ? firm.hr_email.replace(`@${LOGIN_DOMAIN}`, "") : null,
      });
      if (pErr) throw pErr;
      if (created.org_type === "bank") await admin.from("firm_settings").update(BANK_PRESET).eq("firm_id", created.id);
      return json({ firm: created });
    }

    if (body.action === "reset_password") {
      const { firm_id, password, user_id } = body;
      if (!password || password.length < 8) return json({ error: "Password must be 8+ characters" }, 400);
      const list = await adminsOf(firm_id);
      const target = user_id ? list.find((a) => a.id === user_id) : list.find((a) => a.main) ?? list[0];
      if (!target) return json({ error: "Admin login not found" }, 404);
      const { error } = await admin.auth.admin.updateUserById(target.id, { password });
      if (error) throw error;
      return json({ ok: true });
    }

    if (body.action === "list_admins") return json({ admins: await adminsOf(body.firm_id) });

    if (body.action === "add_admin") {
      const { firm_id, login, name, password } = body;
      const { data: firm } = await admin.from("firms").select("id, multi_admin").eq("id", firm_id).single();
      if (!firm) return json({ error: "Firm not found" }, 404);
      if (!firm.multi_admin) return json({ error: "Turn on 'Multiple admin logins' for this client first" }, 400);
      if (!login || !/^[a-z0-9][a-z0-9.-]{2,40}$/i.test(String(login))) return json({ error: "Login ID: 3–40 letters, digits, dots or dashes" }, 400);
      if (!password || password.length < 8) return json({ error: "Password must be 8+ characters" }, 400);
      const email = toEmail(login);
      const { data: u, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: name ?? null } });
      if (error) throw new Error(error.message.includes("already") ? `Login "${login}" is already taken` : error.message);
      const { error: pErr } = await admin.from("profiles").insert({ id: u.user.id, role: "hr", firm_id, full_name: name || null, login_id: email.replace(`@${LOGIN_DOMAIN}`, "") });
      if (pErr) { await admin.auth.admin.deleteUser(u.user.id); throw pErr; }
      return json({ ok: true });
    }

    if (body.action === "set_access") {
      const list = await adminsOf(body.firm_id);
      const target = list.find((a) => a.id === body.user_id);
      if (!target) return json({ error: "Admin login not found" }, 404);
      if (target.main) return json({ error: "The main admin always has full access" }, 400);
      const { error } = await admin.from("profiles").update({ access: cleanAccess(body.access) }).eq("id", target.id);
      if (error) throw error;
      return json({ ok: true });
    }

    if (body.action === "remove_admin") {
      const list = await adminsOf(body.firm_id);
      const target = list.find((a) => a.id === body.user_id);
      if (!target) return json({ error: "Admin login not found" }, 404);
      if (target.main) return json({ error: "The main admin login can't be removed" }, 400);
      const { error } = await admin.auth.admin.deleteUser(target.id);
      if (error) throw error;
      return json({ ok: true });
    }

    if (body.action === "delete") {
      const { data: ps } = await admin.from("profiles").select("id").eq("firm_id", body.firm_id);
      for (const p of ps ?? []) await admin.auth.admin.deleteUser(p.id);
      const { error } = await admin.from("firms").delete().eq("id", body.firm_id);
      if (error) throw error;
      return json({ ok: true });
    }

    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    return json({ error: (e as Error).message }, 400);
  }
});
