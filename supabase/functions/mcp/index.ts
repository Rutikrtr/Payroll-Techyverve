// Read-only AI assistant connection (MCP server) for ONE firm.
//
//   POST /mcp/<secret>   MCP (Streamable HTTP, JSON responses). The secret identifies the firm.
//   POST /mcp/manage     Firm admin (HR JWT): { action: "status" | "create" | "revoke" }.
//
// Each firm has at most one active secret (ai_connections.firm_id is the primary key), so making a
// new link disconnects the old one. Only a SHA-256 hash of the secret is stored. Every tool only reads,
// and every query is filtered by the firm the secret belongs to. Bank account and PAN are masked.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.45.4";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, mcp-protocol-version, mcp-session-id",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const FEATURE = "ai_assistant";
const MAX_ROWS = 500;

async function sha256(text: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}
const newSecret = () => "tv_" + Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");
const mask = (v: string | null | undefined, keep = 4) => (v ? (v.length <= keep ? v : "X".repeat(v.length - keep) + v.slice(-keep)) : null);
const monthStart = (m?: string) => {
  if (!m) return null;
  const x = /^(\d{4})-(\d{1,2})/.exec(m);
  if (!x) throw new Error(`Month must look like 2026-10 (got "${m}")`);
  return `${x[1]}-${x[2].padStart(2, "0")}-01`;
};
const monthEnd = (start: string) => { const d = new Date(start + "T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0); return d.toISOString().slice(0, 10); };
const r2 = (n: number) => Math.round(n * 100) / 100;

type Firm = { id: string; name: string; legal_name: string | null; city: string | null; state: string | null; multi_branch: boolean; features: Record<string, boolean> | null; status: string; employee_limit: number };
type Ctx = { db: SupabaseClient; firm: Firm };

// ---------------------------------------------------------------- tools
const ro = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const str = (description: string, extra: Record<string, unknown> = {}) => ({ type: "string", description, ...extra });
const TOOLS = [
  { name: "get_overview", title: "Company overview", description: "Start here. Company details, headcount by branch, recent payroll totals and pending leave/claims.", inputSchema: { type: "object", properties: {} } },
  { name: "list_branches", title: "Branches", description: "All branches with code, address, phone, opening date and active/left staff counts.", inputSchema: { type: "object", properties: {} } },
  { name: "list_employees", title: "Employees", description: "Employee list with code, branch, designation, joining/exit dates and monthly salary structure. Bank account and PAN are masked.", inputSchema: { type: "object", properties: {
    status: str("active (default), inactive, or all", { enum: ["active", "inactive", "all"] }),
    branch: str("Branch name or code to filter by (optional)"),
    search: str("Part of a name, code, designation or department (optional)"),
  } } },
  { name: "get_employee", title: "Employee details", description: "One employee's full profile, salary, last 12 payslips, open loans, and recent leave and claims.", inputSchema: { type: "object", required: ["emp_code"], properties: { emp_code: str("Employee code, e.g. BKN001") } } },
  { name: "attendance_summary", title: "Attendance summary", description: "Per-employee attendance counts for a month (present, absent, half day, leave, late, overtime hours).", inputSchema: { type: "object", required: ["month"], properties: { month: str("Month as YYYY-MM, e.g. 2026-10"), branch: str("Branch name or code (optional)") } } },
  { name: "payroll_summary", title: "Payroll summary", description: "Without a month: every payroll run with totals. With a month: totals by branch and each employee's gross, deductions (PF, ESI, PT, TDS, loans) and net pay.", inputSchema: { type: "object", properties: { month: str("Month as YYYY-MM (optional)"), branch: str("Branch name or code (optional)") } } },
  { name: "salary_trend", title: "Salary cost trend", description: "Month-by-month headcount, gross, deductions and net pay over the last N finalized months.", inputSchema: { type: "object", properties: { months: { type: "integer", minimum: 1, maximum: 120, description: "How many months back (default 12)" } } } },
  { name: "leave_and_claims", title: "Leave & expense claims", description: "Leave requests and expense claims with status, dates and amounts.", inputSchema: { type: "object", properties: {
    status: str("pending, approved, rejected, cancelled, paid, or all (default)"), from: str("From date YYYY-MM-DD (optional)"), to: str("To date YYYY-MM-DD (optional)"),
  } } },
  { name: "list_loans", title: "Loans & advances", description: "Employee loans and salary advances with principal, EMI, start month and whether closed.", inputSchema: { type: "object", properties: { open_only: { type: "boolean", description: "Only loans not closed (default true)" } } } },
  { name: "list_holidays", title: "Holidays", description: "Company holiday list for a year.", inputSchema: { type: "object", properties: { year: { type: "integer", description: "e.g. 2026 (default: current year)" } } } },
].map((t) => ({ ...t, annotations: { ...ro, title: t.title } }));

async function branchesOf({ db, firm }: Ctx) {
  const { data, error } = await db.from("branches").select("id, name, code, address, phone, opened_on").eq("firm_id", firm.id).order("name");
  if (error) throw error;
  return data ?? [];
}
async function branchFilter(ctx: Ctx, b?: string) {
  if (!b) return null;
  const q = b.trim().toLowerCase();
  const hit = (await branchesOf(ctx)).find((x) => x.name.toLowerCase() === q || (x.code ?? "").toLowerCase() === q)
    ?? (await branchesOf(ctx)).find((x) => x.name.toLowerCase().includes(q));
  if (!hit) throw new Error(`No branch matches "${b}". Use list_branches to see them.`);
  return hit;
}
async function employeesOf({ db, firm }: Ctx, cols: string) {
  const { data, error } = await db.from("employees").select(cols).eq("firm_id", firm.id).order("emp_code").limit(5000);
  if (error) throw error;
  return (data ?? []) as unknown as Record<string, any>[];
}
const dedOf = (snap: any, re: RegExp) => (snap?.deductions ?? []).filter((l: any) => re.test(`${l.key} ${l.label}`)).reduce((t: number, l: any) => t + Number(l.amount || 0), 0);
const slipBreakup = (s: any) => ({
  gross: Number(s.gross), deductions: Number(s.total_deductions), net_pay: Number(s.net_pay),
  pf: dedOf(s.snapshot, /\bpf\b|provident|epf/i), esi: dedOf(s.snapshot, /\besi/i), professional_tax: dedOf(s.snapshot, /\bpt\b|professional/i),
  tds: dedOf(s.snapshot, /\btds\b|income tax/i), loans: dedOf(s.snapshot, /loan|advance|emi/i),
  paid_days: s.snapshot?.attendance?.paid_days ?? s.snapshot?.paid_days ?? null,
});

async function callTool(ctx: Ctx, name: string, a: Record<string, any>) {
  const { db, firm } = ctx;
  switch (name) {
    case "get_overview": {
      const [branches, emps, runs, lv, cl] = await Promise.all([
        branchesOf(ctx), employeesOf(ctx, "branch_id, status"),
        db.from("payroll_runs").select("month, status, employee_count, total_gross, total_net").eq("firm_id", firm.id).order("month", { ascending: false }).limit(6),
        db.from("leave_requests").select("id", { count: "exact", head: true }).eq("firm_id", firm.id).eq("status", "pending"),
        db.from("reimbursements").select("amount").eq("firm_id", firm.id).eq("status", "pending"),
      ]);
      const active = emps.filter((e) => e.status === "active");
      return {
        company: { name: firm.name, legal_name: firm.legal_name, city: firm.city, state: firm.state, multi_branch: firm.multi_branch },
        headcount: { active: active.length, left_or_inactive: emps.length - active.length },
        branches: branches.map((b) => ({ name: b.name, code: b.code, active_staff: active.filter((e) => e.branch_id === b.id).length })),
        recent_payroll: (runs.data ?? []).map((r) => ({ month: String(r.month).slice(0, 7), status: r.status, employees: r.employee_count, gross: Number(r.total_gross), net: Number(r.total_net) })),
        pending: { leave_requests: lv.count ?? 0, expense_claims: (cl.data ?? []).length, expense_claims_amount: r2((cl.data ?? []).reduce((t, c) => t + Number(c.amount), 0)) },
        note: "Read-only access. Amounts are in Indian Rupees (INR).",
      };
    }
    case "list_branches": {
      const [branches, emps] = await Promise.all([branchesOf(ctx), employeesOf(ctx, "branch_id, status")]);
      return branches.map((b) => ({ ...b, id: undefined, active_staff: emps.filter((e) => e.branch_id === b.id && e.status === "active").length, left_staff: emps.filter((e) => e.branch_id === b.id && e.status !== "active").length }));
    }
    case "list_employees": {
      const br = await branchFilter(ctx, a.branch);
      const names = new Map((await branchesOf(ctx)).map((b) => [b.id, b.name]));
      const st = a.status ?? "active";
      const q = String(a.search ?? "").toLowerCase();
      const rows = (await employeesOf(ctx, "emp_code, full_name, designation, department, branch_id, status, gender, work_type, date_of_joining, date_of_exit, basic, hra, conveyance, special_allowance, other_allowance, pf_applicable, esi_applicable, bank_name, bank_account, pan"))
        .filter((e) => (st === "all" || (st === "active" ? e.status === "active" : e.status !== "active")) && (!br || e.branch_id === br.id)
          && (!q || [e.full_name, e.emp_code, e.designation, e.department].some((v) => String(v ?? "").toLowerCase().includes(q))));
      return {
        count: rows.length, truncated: rows.length > MAX_ROWS,
        employees: rows.slice(0, MAX_ROWS).map((e) => ({
          emp_code: e.emp_code, name: e.full_name, branch: names.get(e.branch_id) ?? null, designation: e.designation, department: e.department, status: e.status,
          gender: e.gender, work_type: e.work_type, joined: e.date_of_joining, exited: e.date_of_exit,
          monthly_ctc: r2([e.basic, e.hra, e.conveyance, e.special_allowance, e.other_allowance].reduce((t, v) => t + Number(v || 0), 0)),
          basic: Number(e.basic || 0), pf: e.pf_applicable, esi: e.esi_applicable, bank: e.bank_name, bank_account: mask(e.bank_account), pan: mask(e.pan),
        })),
      };
    }
    case "get_employee": {
      const code = String(a.emp_code ?? "").trim();
      const { data: e } = await db.from("employees").select("*").eq("firm_id", firm.id).ilike("emp_code", code).maybeSingle();
      if (!e) throw new Error(`No employee with code "${code}".`);
      const [slips, loans, lv, cl, br] = await Promise.all([
        db.from("payslips").select("month, gross, total_deductions, net_pay, snapshot").eq("firm_id", firm.id).eq("employee_id", e.id).order("month", { ascending: false }).limit(12),
        db.from("loans").select("name, principal, emi, start_month, closed, note").eq("firm_id", firm.id).eq("employee_id", e.id),
        db.from("leave_requests").select("from_date, to_date, kind, half_day, status, reason").eq("firm_id", firm.id).eq("employee_id", e.id).order("from_date", { ascending: false }).limit(20),
        db.from("reimbursements").select("claim_date, category, amount, status, note").eq("firm_id", firm.id).eq("employee_id", e.id).order("claim_date", { ascending: false }).limit(20),
        e.branch_id ? db.from("branches").select("name").eq("id", e.branch_id).maybeSingle() : Promise.resolve({ data: null }),
      ]);
      const { id: _i, firm_id: _f, branch_id: _b, bank_account, pan, uan, esi_number, ...rest } = e;
      return {
        ...rest, branch: (br.data as any)?.name ?? null, bank_account: mask(bank_account), pan: mask(pan), uan: mask(uan), esi_number: mask(esi_number),
        payslips: (slips.data ?? []).map((s) => ({ month: String(s.month).slice(0, 7), ...slipBreakup(s) })),
        loans: loans.data ?? [], leave: lv.data ?? [], claims: cl.data ?? [],
      };
    }
    case "attendance_summary": {
      const start = monthStart(a.month)!; const end = monthEnd(start);
      const br = await branchFilter(ctx, a.branch);
      const emps = (await employeesOf(ctx, "id, emp_code, full_name, branch_id, status")).filter((e) => !br || e.branch_id === br.id);
      const ids = new Set(emps.map((e) => e.id));
      const rows: any[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await db.from("attendance").select("employee_id, status, is_late, ot_hours").eq("firm_id", firm.id).gte("date", start).lte("date", end).range(from, from + 999);
        if (error) throw error;
        rows.push(...(data ?? [])); if (!data || data.length < 1000) break;
      }
      const per = new Map<string, Record<string, number>>();
      for (const r of rows) {
        if (!ids.has(r.employee_id)) continue;
        const c = per.get(r.employee_id) ?? {}; c[r.status] = (c[r.status] ?? 0) + 1;
        if (r.is_late) c.late = (c.late ?? 0) + 1; c.ot_hours = r2((c.ot_hours ?? 0) + Number(r.ot_hours || 0));
        per.set(r.employee_id, c);
      }
      const totals: Record<string, number> = {};
      for (const c of per.values()) for (const [k, v] of Object.entries(c)) totals[k] = r2((totals[k] ?? 0) + v);
      return {
        month: start.slice(0, 7), branch: br?.name ?? "all", days_marked: rows.length, totals,
        employees: emps.filter((e) => e.status === "active" || per.has(e.id)).map((e) => ({ emp_code: e.emp_code, name: e.full_name, ...(per.get(e.id) ?? { no_attendance_marked: 1 }) })),
      };
    }
    case "payroll_summary": {
      if (!a.month) {
        const { data } = await db.from("payroll_runs").select("month, status, employee_count, total_gross, total_net, finalized_at").eq("firm_id", firm.id).order("month", { ascending: false }).limit(120);
        return (data ?? []).map((r) => ({ month: String(r.month).slice(0, 7), status: r.status, employees: r.employee_count, gross: Number(r.total_gross), net: Number(r.total_net), finalized_at: r.finalized_at }));
      }
      const start = monthStart(a.month)!;
      const br = await branchFilter(ctx, a.branch);
      const { data: run } = await db.from("payroll_runs").select("id, status").eq("firm_id", firm.id).eq("month", start).maybeSingle();
      if (!run) return { month: start.slice(0, 7), message: "No payroll run for this month." };
      const { data: slips } = await db.from("payslips").select("employee_id, gross, total_deductions, net_pay, snapshot").eq("firm_id", firm.id).eq("run_id", run.id);
      const emps = new Map((await employeesOf(ctx, "id, emp_code, full_name, branch_id")).map((e) => [e.id, e]));
      const names = new Map((await branchesOf(ctx)).map((b) => [b.id, b.name]));
      const list = (slips ?? []).map((s) => { const e = emps.get(s.employee_id) ?? {}; return { emp_code: e.emp_code, name: e.full_name, branch: names.get(e.branch_id) ?? null, branch_id: e.branch_id, ...slipBreakup(s) }; })
        .filter((x) => !br || x.branch_id === br.id).sort((x, y) => String(x.emp_code).localeCompare(String(y.emp_code)));
      const sum = (xs: typeof list) => { const t: Record<string, number> = { employees: xs.length }; for (const x of xs) for (const k of ["gross", "deductions", "net_pay", "pf", "esi", "professional_tax", "tds", "loans"] as const) t[k] = r2((t[k] ?? 0) + (x[k] as number)); return t; };
      const byBranch = [...new Set(list.map((x) => x.branch ?? "No branch"))].map((b) => ({ branch: b, ...sum(list.filter((x) => (x.branch ?? "No branch") === b)) }));
      return { month: start.slice(0, 7), status: run.status, totals: sum(list), by_branch: byBranch, employees: list.map(({ branch_id: _, ...x }) => x) };
    }
    case "salary_trend": {
      const n = Math.min(120, Math.max(1, Number(a.months) || 12));
      const { data } = await db.from("payroll_runs").select("month, employee_count, total_gross, total_net").eq("firm_id", firm.id).eq("status", "finalized").order("month", { ascending: false }).limit(n);
      return (data ?? []).reverse().map((r) => ({ month: String(r.month).slice(0, 7), headcount: r.employee_count, gross: Number(r.total_gross), deductions: r2(Number(r.total_gross) - Number(r.total_net)), net: Number(r.total_net) }));
    }
    case "leave_and_claims": {
      const st = a.status && a.status !== "all" ? a.status : null;
      let lq = db.from("leave_requests").select("employee_id, from_date, to_date, kind, half_day, status, reason, hr_note, created_at").eq("firm_id", firm.id).order("from_date", { ascending: false }).limit(MAX_ROWS);
      let cq = db.from("reimbursements").select("employee_id, claim_date, category, amount, status, note, hr_note").eq("firm_id", firm.id).order("claim_date", { ascending: false }).limit(MAX_ROWS);
      if (st) { lq = lq.eq("status", st); cq = cq.eq("status", st); }
      if (a.from) { lq = lq.gte("to_date", a.from); cq = cq.gte("claim_date", a.from); }
      if (a.to) { lq = lq.lte("from_date", a.to); cq = cq.lte("claim_date", a.to); }
      const [l, c, emps] = await Promise.all([lq, cq, employeesOf(ctx, "id, emp_code, full_name")]);
      const who = new Map(emps.map((e) => [e.id, { emp_code: e.emp_code, name: e.full_name }]));
      const tag = (r: any) => { const { employee_id, ...x } = r; return { ...who.get(employee_id), ...x }; };
      return { leave_requests: (l.data ?? []).map(tag), expense_claims: (c.data ?? []).map(tag) };
    }
    case "list_loans": {
      let q = db.from("loans").select("employee_id, name, principal, emi, start_month, closed, note").eq("firm_id", firm.id).order("start_month", { ascending: false }).limit(MAX_ROWS);
      if (a.open_only !== false) q = q.eq("closed", false);
      const [{ data }, emps] = await Promise.all([q, employeesOf(ctx, "id, emp_code, full_name")]);
      const who = new Map(emps.map((e) => [e.id, { emp_code: e.emp_code, name: e.full_name }]));
      return (data ?? []).map(({ employee_id, ...x }) => ({ ...who.get(employee_id), ...x }));
    }
    case "list_holidays": {
      const y = Number(a.year) || new Date().getFullYear();
      const { data } = await db.from("holidays").select("date, name").eq("firm_id", firm.id).gte("date", `${y}-01-01`).lte("date", `${y}-12-31`).order("date");
      return data ?? [];
    }
  }
  throw new Error(`Unknown tool "${name}"`);
}

// ---------------------------------------------------------------- MCP JSON-RPC
async function handleRpc(ctx: Ctx, msg: any) {
  const { id, method, params } = msg ?? {};
  const ok = (result: unknown) => ({ jsonrpc: "2.0", id, result });
  const err = (code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
  if (id === undefined || id === null) return null; // notification
  switch (method) {
    case "initialize":
      return ok({
        protocolVersion: params?.protocolVersion ?? "2025-06-18",
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "techyverve-payroll", title: `${ctx.firm.name} payroll (read-only)`, version: "1.0.0" },
        instructions: `Read-only payroll, attendance and HR data for ${ctx.firm.name}. Call get_overview first. Amounts are INR. Nothing can be changed through this connection.`,
      });
    case "ping": return ok({});
    case "tools/list": return ok({ tools: TOOLS });
    case "tools/call": {
      try {
        const out = await callTool(ctx, params?.name, params?.arguments ?? {});
        return ok({ content: [{ type: "text", text: JSON.stringify(out) }], structuredContent: Array.isArray(out) ? { items: out } : out });
      } catch (e) {
        return ok({ content: [{ type: "text", text: (e as Error).message }], isError: true });
      }
    }
    case "resources/list": return ok({ resources: [] });
    case "prompts/list": return ok({ prompts: [] });
    default: return err(-32601, `Method not found: ${method}`);
  }
}

// ---------------------------------------------------------------- HTTP
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const parts = new URL(req.url).pathname.split("/").filter(Boolean);
  const seg = parts[parts.indexOf("mcp") + 1] ?? "";

  // ---- firm admin manages the one link
  if (seg === "manage") {
    const token = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
    const { data: { user } } = await db.auth.getUser(token);
    if (!user) return json({ error: "Unauthorized" }, 401);
    const { data: me } = await db.from("profiles").select("role, firm_id").eq("id", user.id).single();
    if (me?.role !== "hr") return json({ error: "Only the firm admin can manage the AI connection" }, 403);
    const { data: firm } = await db.from("firms").select("id, status, features").eq("id", me.firm_id).single();
    if (!firm || firm.status !== "active") return json({ error: "Workspace is suspended" }, 403);
    if (!firm.features?.[FEATURE]) return json({ error: "AI assistant is not enabled for this company" }, 403);
    const { action } = await req.json().catch(() => ({}));
    if (action === "create") {
      const secret = newSecret();
      const { error } = await db.from("ai_connections").upsert({ firm_id: firm.id, token_hash: await sha256(secret), created_by: user.id, created_at: new Date().toISOString(), last_used_at: null, use_count: 0 });
      if (error) return json({ error: error.message }, 500);
      return json({ url: `${Deno.env.get("SUPABASE_URL")}/functions/v1/mcp/${secret}` });
    }
    if (action === "revoke") {
      await db.from("ai_connections").delete().eq("firm_id", firm.id);
      return json({ ok: true });
    }
    const { data } = await db.from("ai_connections").select("created_at, last_used_at, use_count").eq("firm_id", firm.id).maybeSingle();
    return json({ connected: !!data, ...(data ?? {}) });
  }

  // ---- MCP endpoint
  if (!seg.startsWith("tv_")) return json({ error: "Not found" }, 404);
  const { data: conn } = await db.from("ai_connections").select("firm_id, use_count").eq("token_hash", await sha256(seg)).maybeSingle();
  if (!conn) return json({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "This link is not valid. Ask your admin for the current link." } }, 401);
  const { data: firm } = await db.from("firms").select("id, name, legal_name, city, state, multi_branch, features, status, employee_limit").eq("id", conn.firm_id).single();
  if (!firm || firm.status !== "active" || !firm.features?.[FEATURE]) return json({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "AI assistant is turned off for this company." } }, 403);

  if (req.method === "GET") return new Response("Method Not Allowed", { status: 405, headers: { ...cors, Allow: "POST" } });
  if (req.method === "DELETE") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const body = await req.json().catch(() => null);
  if (!body) return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400);
  const ctx: Ctx = { db, firm: firm as Firm };
  db.from("ai_connections").update({ last_used_at: new Date().toISOString(), use_count: (conn.use_count ?? 0) + 1 }).eq("firm_id", firm.id).then(() => {});

  const msgs = Array.isArray(body) ? body : [body];
  const out = (await Promise.all(msgs.map((m) => handleRpc(ctx, m)))).filter(Boolean);
  if (!out.length) return new Response(null, { status: 202, headers: cors });
  return json(Array.isArray(body) ? out : out[0]);
});
