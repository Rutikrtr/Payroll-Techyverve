import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { sortBranches } from "../../lib/branchSort";
import { Banknote, CalendarClock, Car, ChevronLeft, ChevronRight, Copy, Lock, Minus, Plus, Save, Search, Trash2 } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useEmployees, useSettings, invalidate } from "../../lib/hooks";
import { Badge, Button, Empty, Field, IconButton, Modal, PageHeader, Skeleton, useToast } from "../../components/ui";
import { firstOfMonth, money, monthLabel, parseYmd, ymd } from "../../lib/format";
import { onMonthlyPage, type CustomComponent, type TravelSlab } from "../../lib/types";

/** How a monthly head is worked out on this page. */
type Mode = "cash" | "travel" | "amount";
/** "Amount per employee" heads (e.g. Loan): the amount entered here is the employee's standing amount and repeats every month until changed. */
const standing = (c: CustomComponent) => c.calc === "per_employee";
const modeOf = (c: CustomComponent): Mode => (/travel|प्रवास/i.test(c.name) ? "travel" : /cash|कॅश/i.test(c.name) ? "cash" : "amount");
type Cell = { amount: number; days?: number; rate?: number; km?: number; from?: string; to?: string; manualRate?: boolean; /** days filled from attendance */ auto?: boolean };

/** Days each employee came to work in a month (present or half day in attendance) — travel happened on those days. */
async function loadWorkedDays(month: string) {
  const [y, m] = month.split("-").map(Number);
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
  const { data } = await supabase.from("attendance").select("employee_id, status").gte("date", month).lt("date", next).in("status", ["present", "half_day"]);
  const map = new Map<string, number>();
  for (const r of data ?? []) map.set(r.employee_id, (map.get(r.employee_id) ?? 0) + 1);
  return map;
}
type Grid = Record<string, Record<string, Cell>>; // employee id → head id → cell

const r2 = (n: number) => Math.round(n * 100) / 100;
const shift = (m: string, n: number) => { const d = parseYmd(m); return ymd(new Date(d.getFullYear(), d.getMonth() + n, 1)); };
export function travelRate(slabs: TravelSlab[], km: number) {
  const s = slabs.find((x) => km >= Number(x.from) && (x.to == null || km <= Number(x.to)));
  return s ? Number(s.rate) : 0;
}

/** HR: allowances and deductions that change every month (cashier, travel, one-off deductions), filled before payroll. */
export default function MonthlyInputs() {
  const { firm } = useAuth();
  const toast = useToast();
  const { settings, setSettings } = useSettings();
  const { employees } = useEmployees(true);
  const [month, setMonth] = useState(firstOfMonth());
  const [grid, setGrid] = useState<Grid | null>(null);
  const [saved, setSaved] = useState<string>("");
  const [locked, setLocked] = useState(false);
  const [branches, setBranches] = useState<{ id: string; name: string }[]>([]);
  const [branch, setBranch] = useState("all");
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [slabsOpen, setSlabsOpen] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  /** Usual amount per employee for regular heads (per-employee amounts, or the same-for-all value). */
  const [usualMap, setUsualMap] = useState<Map<string, number>>(new Map());

  const branchName = (id: string | null | undefined) => branches.find((b) => b.id === id)?.name ?? "";
  const heads = useMemo(() => (settings?.custom_components ?? []).filter(onMonthlyPage), [settings]);
  const slabs = settings?.travel_slabs ?? [];

  useEffect(() => { supabase.from("branches").select("id, name, code").then(({ data }) => setBranches(sortBranches(data))); }, []);

  useEffect(() => {
    if (!employees || !settings) return;
    setGrid(null);
    (async () => {
      const [{ data: rows }, { data: run }, { data: ha }, att] = await Promise.all([
        supabase.from("monthly_inputs").select("employee_id, head_id, amount, meta").eq("month", month),
        supabase.from("payroll_runs").select("status").eq("month", month).maybeSingle(),
        supabase.from("employee_head_amounts").select("employee_id, head_id, amount"),
        loadWorkedDays(month),
      ]);
      setWorked(att);
      const um = new Map((ha ?? []).map((a) => [`${a.employee_id}:${a.head_id}`, Number(a.amount)]));
      setUsualMap(um);
      setLocked(run?.status === "finalized");
      const g: Grid = {};
      for (const e of employees) g[e.id] = {};
      for (const x of rows ?? []) if (g[x.employee_id]) g[x.employee_id][x.head_id] = { ...(x.meta as Cell), amount: Number(x.amount) };
      // Pre-fill empty travel/cash cells from the employee's usual figures (amount stays 0 until days are entered).
      for (const e of employees) for (const h of heads) {
        if (g[e.id][h.id]) continue;
        if (standing(h)) { const v = um.get(`${e.id}:${h.id}`) ?? 0; if (v > 0) g[e.id][h.id] = { amount: v }; continue; }
        const m = modeOf(h);
        if (m === "travel" && e.travel_km) {
          // Days = the days this employee came to work this month (from attendance), so the admin only checks it.
          const km = Number(e.travel_km), rate = e.travel_rate ? Number(e.travel_rate) : travelRate(slabs, km), days = att.get(e.id) ?? 0;
          g[e.id][h.id] = { amount: Math.round(km * 2 * days * rate), km, from: e.travel_from ?? "", rate, manualRate: !!e.travel_rate, days, auto: true };
        }
        if (m === "cash" && e.cash_rate) g[e.id][h.id] = { amount: 0, rate: Number(e.cash_rate), days: 0 };
      }
      setGrid(g); setSaved(JSON.stringify(g));
    })();
  }, [month, employees, settings]); // eslint-disable-line react-hooks/exhaustive-deps

  const list = useMemo(() => (employees ?? [])
    .filter((e) => branch === "all" || e.branch_id === branch)
    .filter((e) => [e.full_name, e.name_mr ?? "", e.emp_code].some((v) => v.toLowerCase().includes(q.toLowerCase()))), [employees, branch, q]);

  const [worked, setWorked] = useState<Map<string, number>>(new Map());
  /** Travel head: set every employee's days to the days they came to work (attendance). */
  function travelFromAttendance(h: CustomComponent) {
    let n = 0;
    for (const e of employees ?? []) {
      const c = grid?.[e.id]?.[h.id];
      if (!c?.km && !e.travel_km) continue; // only staff with travel details
      const days = worked.get(e.id) ?? 0;
      setCell(e.id, h, { km: c?.km ?? Number(e.travel_km), from: c?.from ?? e.travel_from ?? "", days, auto: true });
      n++;
    }
    toast("ok", n ? `Days filled from attendance for ${n} employee${n > 1 ? "s" : ""}. Check, then save.` : "No employee has travel details (From / KM) yet.");
  }
  const dirty = grid && JSON.stringify(grid) !== saved;
  function setCell(empId: string, h: CustomComponent, patch: Partial<Cell>) {
    setGrid((g) => {
      if (!g) return g;
      const cur: Cell = { ...({ amount: 0 } as Cell), ...(g[empId]?.[h.id] ?? {}), ...patch };
      const m = modeOf(h);
      if (m === "travel") {
        if (patch.km != null && !cur.manualRate) cur.rate = travelRate(slabs, Number(cur.km) || 0);
        cur.amount = Math.round((Number(cur.km) || 0) * 2 * (Number(cur.days) || 0) * (Number(cur.rate) || 0));
      } else if (m === "cash") cur.amount = Math.round((Number(cur.days) || 0) * (Number(cur.rate) || 0));
      return { ...g, [empId]: { ...g[empId], [h.id]: cur } };
    });
  }

  async function copyLast() {
    const { data } = await supabase.from("monthly_inputs").select("employee_id, head_id, amount, meta").eq("month", shift(month, -1));
    if (!data?.length) return toast("error", `Nothing entered for ${monthLabel(shift(month, -1))}.`);
    setGrid((g) => {
      const n = { ...(g ?? {}) };
      for (const x of data) if (n[x.employee_id]) n[x.employee_id] = { ...n[x.employee_id], [x.head_id]: { ...(x.meta as Cell), amount: Number(x.amount) } };
      return n;
    });
    toast("ok", `Copied ${data.length} entries from ${monthLabel(shift(month, -1))}. Check the days, then save.`);
  }

  async function save() {
    if (!grid || !firm) return;
    setBusy(true);
    const up: Record<string, unknown>[] = []; const del: { employee_id: string; head_id: string }[] = [];
    const keep: Record<string, unknown>[] = []; const clear: { employee_id: string; head_id: string }[] = [];
    for (const [empId, cells] of Object.entries(grid)) for (const h of heads) {
      const c = cells[h.id];
      if (standing(h)) {
        // Standing amount: saved on the employee, so it repeats next month too. No month-only row.
        const v = c && c.amount > 0 ? r2(c.amount) : 0;
        if (v !== (usualMap.get(`${empId}:${h.id}`) ?? 0)) (v > 0 ? keep.push({ firm_id: firm.id, employee_id: empId, head_id: h.id, amount: v }) : clear.push({ employee_id: empId, head_id: h.id }));
        del.push({ employee_id: empId, head_id: h.id });
        continue;
      }
      if (!c || !(c.amount > 0)) { del.push({ employee_id: empId, head_id: h.id }); continue; }
      const { amount, ...meta } = c;
      up.push({ firm_id: firm.id, employee_id: empId, month, head_id: h.id, amount: r2(amount), meta, updated_at: new Date().toISOString() });
    }
    const { error } = up.length ? await supabase.from("monthly_inputs").upsert(up, { onConflict: "employee_id,month,head_id" }) : { error: null };
    if (error) { setBusy(false); return toast("error", error.message); }
    if (keep.length) { const { error: e1 } = await supabase.from("employee_head_amounts").upsert(keep, { onConflict: "employee_id,head_id" }); if (e1) { setBusy(false); return toast("error", e1.message); } }
    // Deletes go 100 employees per request (keeps the request short for big firms); any failure stops with a message.
    const chunks = (ids: string[]) => Array.from({ length: Math.ceil(ids.length / 100) }, (_, i) => ids.slice(i * 100, i * 100 + 100));
    for (const h of heads.filter(standing)) {
      for (const ids of chunks(clear.filter((d) => d.head_id === h.id).map((d) => d.employee_id))) {
        const { error: e2 } = await supabase.from("employee_head_amounts").delete().eq("head_id", h.id).in("employee_id", ids);
        if (e2) { setBusy(false); return toast("error", e2.message); }
      }
    }
    if (keep.length || clear.length) setUsualMap((m) => { const n = new Map(m); for (const k of keep) n.set(`${k.employee_id}:${k.head_id}`, Number(k.amount)); for (const c of clear) n.delete(`${c.employee_id}:${c.head_id}`); return n; });
    for (const h of heads) {
      for (const ids of chunks(del.filter((d) => d.head_id === h.id).map((d) => d.employee_id))) {
        const { error: e3 } = await supabase.from("monthly_inputs").delete().eq("month", month).eq("head_id", h.id).in("employee_id", ids);
        if (e3) { setBusy(false); return toast("error", e3.message); }
      }
    }
    // Remember each employee's travel distance and cashier rate for next month.
    const updates = (employees ?? []).flatMap((e) => {
      const p: Record<string, unknown> = {};
      for (const h of heads) {
        const c = grid[e.id]?.[h.id]; if (!c) continue;
        if (modeOf(h) === "travel" && c.km) { if (Number(c.km) !== Number(e.travel_km)) p.travel_km = c.km; if ((c.from ?? "") !== (e.travel_from ?? "")) p.travel_from = c.from || null; const own = c.manualRate ? c.rate : null; if ((own ?? null) !== (e.travel_rate == null ? null : Number(e.travel_rate))) p.travel_rate = own; }
        if (modeOf(h) === "cash" && c.rate && Number(c.rate) !== Number(e.cash_rate)) p.cash_rate = c.rate;
      }
      return Object.keys(p).length ? [{ id: e.id, p }] : [];
    });
    // 10 at a time instead of one by one (300 employees: ~30 round trips, not 300).
    for (let i = 0; i < updates.length; i += 10) {
      const res = await Promise.all(updates.slice(i, i + 10).map((u) => supabase.from("employees").update(u.p).eq("id", u.id)));
      const bad = res.find((x) => x.error);
      if (bad) { setBusy(false); return toast("error", bad.error!.message); }
    }
    if (updates.length) invalidate("employees");
    setBusy(false); setSaved(JSON.stringify(grid));
    toast("ok", `Saved for ${monthLabel(month)}. Run payroll to include them.`);
  }

  const usual = (empId: string, h: CustomComponent) => h.calc === "per_employee" ? usualMap.get(`${empId}:${h.id}`) ?? 0 : h.calc === "fixed" ? Number(h.value) || 0 : 0;
  /** What payroll will use: this month's amount if typed, otherwise the usual amount for regular heads. */
  const effective = (empId: string, h: CustomComponent) => { const v = grid?.[empId]?.[h.id]?.amount ?? 0; return v > 0 || standing(h) ? v : usual(empId, h); };
  const total = (h: CustomComponent) => list.reduce((t, e) => t + effective(e.id, h), 0);
  const filled = grid ? list.filter((e) => heads.some((h) => (grid[e.id]?.[h.id]?.amount ?? 0) > 0)).length : 0;
  const num = "input num h-9 px-2 text-right";
  const cur = heads.find((h) => h.id === open) ?? null;
  const shown = cur ? [cur] : [];
  const count = (h: CustomComponent) => list.filter((e) => effective(e.id, h) > 0).length;
  const help = (h: CustomComponent) => modeOf(h) === "travel"
    ? "Amount = KM one way × 2 × days × ₹ per km. “To” is the employee's branch unless you change it. The rate comes from Travel rates unless you type an own rate. KM and rate are remembered for next month."
    : modeOf(h) === "cash" ? "Amount = days × ₹ per day. The rate is remembered for next month."
    : h.calc === "monthly" ? "Type this month's amount. Leave empty for nothing."
    : standing(h) ? "This amount repeats every month until you change it. Changing it here also updates the employee's amount under Settings → Pay heads."
    : "Type an amount only to change it for this month. Empty = the usual amount for everyone.";

  if (settings && !heads.length) {
    return (<>
      <PageHeader title="Monthly inputs" subtitle="Allowances and deductions that change every month." />
      <div className="card"><Empty icon={<CalendarClock className="size-6" />} title="No monthly pay heads yet"
        body="In Settings → Pay heads, set a head (e.g. Cash Allowance, Travel Allowance) to “Changes every month”. It will appear here to fill before each payroll."
        action={<Link to="/app/settings?tab=components"><Button>Open pay heads</Button></Link>} /></div>
    </>);
  }

  return (
    <>
      <PageHeader title="Monthly inputs" subtitle="Cashier, travel and other amounts that change every month. Fill these before running payroll."
        actions={<>
          <div className="flex items-center rounded-lg ring-1 ring-line">
            <IconButton label="Previous month" onClick={() => setMonth(shift(month, -1))}><ChevronLeft className="size-4" /></IconButton>
            <span className="min-w-[130px] text-center text-[14px] font-medium">{monthLabel(month)}</span>
            <IconButton label="Next month" disabled={month >= shift(firstOfMonth(), 1)} onClick={() => setMonth(shift(month, 1))}><ChevronRight className="size-4" /></IconButton>
          </div>
          {cur && modeOf(cur) === "travel" && !locked && <Button variant="secondary" onClick={() => travelFromAttendance(cur)}>Days from attendance</Button>}
          {cur && modeOf(cur) === "travel" && <Button variant="secondary" onClick={() => setSlabsOpen(true)}>Travel rates</Button>}
          <Button variant="secondary" icon={<Copy className="size-4" />} disabled={locked} onClick={copyLast}>Copy last month</Button>
          <Button icon={<Save className="size-4" />} disabled={!dirty || locked} loading={busy} onClick={save}>Save</Button>
        </>} />

      {locked && <div className="mb-4 flex items-center gap-2 rounded-xl bg-amber-50 px-4 py-3 text-[13px] text-amber-800 ring-1 ring-amber-200"><Lock className="size-4" />Payroll for {monthLabel(month)} is finalized, so these amounts are locked. Reopen the payroll to change them.</div>}

      {!cur ? (<>
        <p className="mb-3 text-[13px] text-ink-3">Choose an allowance or deduction to enter amounts for {monthLabel(month)}.</p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {heads.map((h) => (
            <button key={h.id} type="button" onClick={() => setOpen(h.id)}
              className="card group flex cursor-pointer items-center gap-4 p-4 text-left transition-colors hover:bg-canvas">
              <div className={`flex size-11 shrink-0 items-center justify-center rounded-xl ${h.kind === "earning" ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>
                {modeOf(h) === "travel" ? <Car className="size-5" /> : modeOf(h) === "cash" ? <Banknote className="size-5" /> : h.kind === "earning" ? <Plus className="size-5" /> : <Minus className="size-5" />}
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{h.name}</div>
                <div className="text-[12px] text-ink-3">{h.kind === "earning" ? "Added to pay" : "Deducted"} · {grid ? count(h) : "…"} of {list.length} filled</div>
                <div className="num mt-0.5 font-display text-[18px] font-medium">{money(total(h))}</div>
              </div>
              <ChevronRight className="size-5 text-ink-4 transition-transform group-hover:translate-x-0.5" />
            </button>
          ))}
        </div>
      </>) : (<>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Button size="sm" variant="secondary" icon={<ChevronLeft className="size-4" />} onClick={() => setOpen(null)}>All allowances</Button>
        <div className="flex flex-wrap gap-1 rounded-lg bg-canvas p-1 ring-1 ring-line">
          {heads.map((h) => <button key={h.id} type="button" onClick={() => setOpen(h.id)} className={`cursor-pointer rounded-md px-3 py-1 text-[13px] ${h.id === open ? "bg-white font-medium text-wine-800 shadow-sm" : "text-ink-3 hover:text-ink"}`}>{h.name}</button>)}
        </div>
        <span className="ml-auto text-[13px] text-ink-3">{count(cur)} filled · <b className="num text-ink">{money(total(cur))}</b></span>
      </div>

      <div className="card overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-line p-3 sm:flex-row sm:items-center">
          <div className="flex flex-1 items-center gap-2 px-1"><Search className="size-4 text-ink-4" aria-hidden />
            <input aria-label="Search" className="h-8 flex-1 bg-transparent outline-none placeholder:text-ink-4" placeholder="Search name or code…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          {branches.length > 1 && <select aria-label="Branch" className="input h-9 w-auto" value={branch} onChange={(e) => setBranch(e.target.value)}><option value="all">All branches</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>}
        </div>
        {!grid ? <Skeleton className="m-4 h-64" /> : (
          <div className="table-scroll overflow-auto">
            <table className="w-full min-w-[560px]">
              <thead>
                <tr>
                  <th className="th sticky left-0 z-10 min-w-[220px]" rowSpan={2}>Employee</th>
                  {shown.map((h) => <th key={h.id} className="th border-l border-line text-center" colSpan={modeOf(h) === "travel" ? 6 : modeOf(h) === "cash" ? 3 : 1}>{h.name} {h.kind === "deduction" && <Badge tone="bad">Deduction</Badge>}</th>)}
                </tr>
                <tr>
                  {shown.flatMap((h) => modeOf(h) === "travel"
                    ? [<th key={h.id + "f"} className="th border-l border-line">From</th>, <th key={h.id + "t"} className="th">To</th>, <th key={h.id + "k"} className="th text-right">KM one way</th>, <th key={h.id + "d"} className="th text-right">Days</th>, <th key={h.id + "r"} className="th text-right">₹ / km</th>, <th key={h.id + "a"} className="th text-right">Amount</th>]
                    : modeOf(h) === "cash"
                    ? [<th key={h.id + "d"} className="th border-l border-line text-right">Days</th>, <th key={h.id + "r"} className="th text-right">₹ / day</th>, <th key={h.id + "a"} className="th text-right">Amount</th>]
                    : [<th key={h.id + "a"} className="th border-l border-line text-right">Amount (₹)</th>])}
                </tr>
              </thead>
              <tbody>
                {list.map((e) => (
                  <tr key={e.id} className="hover:bg-canvas/60">
                    <td className="td sticky left-0 z-[1] bg-[rgb(var(--surface))]">
                      <div className="truncate font-medium" title={e.full_name}>{e.full_name}</div>
                      <div className="text-[12px] text-ink-3">{e.emp_code}{e.name_mr ? ` · ${e.name_mr}` : ""}</div>
                    </td>
                    {shown.flatMap((h) => {
                      const c = grid[e.id]?.[h.id] ?? { amount: 0 };
                      const m = modeOf(h);
                      const amt = <td key={h.id + "a"} className={`td num text-right font-medium ${m === "amount" ? "border-l border-line" : ""}`}>
                        {m === "amount" ? <input aria-label={`${h.name} for ${e.full_name}`} disabled={locked} className={`${num} w-36`} type="number" min={0} value={c.amount || ""} placeholder={!standing(h) && usual(e.id, h) ? `${money(usual(e.id, h))} usual` : "0"} onChange={(ev) => setCell(e.id, h, { amount: Number(ev.target.value) || 0 })} /> : (c.amount ? money(c.amount) : <span className="text-ink-4">—</span>)}
                      </td>;
                      if (m === "travel") return [
                        <td key={h.id + "f"} className="td border-l border-line"><input aria-label="From" disabled={locked} className="input h-9 w-28" value={c.from ?? ""} placeholder="Village" onChange={(ev) => setCell(e.id, h, { from: ev.target.value })} /></td>,
                        <td key={h.id + "t"} className="td"><input aria-label="To" disabled={locked} className="input h-9 w-32" value={c.to ?? branchName(e.branch_id)} placeholder="Branch" onChange={(ev) => setCell(e.id, h, { to: ev.target.value })} /></td>,
                        <td key={h.id + "k"} className="td text-right"><input aria-label="KM one way" disabled={locked} className={`${num} w-20`} type="number" min={0} step={0.5} value={c.km ?? ""} onChange={(ev) => setCell(e.id, h, { km: Number(ev.target.value) || 0 })} /></td>,
                        <td key={h.id + "d"} className="td text-right"><input aria-label="Days" disabled={locked} className={`${num} w-16`} type="number" min={0} max={31} value={c.days ?? ""} onChange={(ev) => setCell(e.id, h, { days: Number(ev.target.value) || 0 })} /></td>,
                        <td key={h.id + "r"} className="td text-right"><input aria-label="Rate per km" disabled={locked} className={`${num} w-20 ${c.manualRate ? "ring-1 ring-wine-300" : ""}`} type="number" min={0} step={0.5} value={c.rate ?? ""} title={c.manualRate ? "Own rate (not the slab)" : "From the travel rate slab"} onChange={(ev) => setCell(e.id, h, { rate: Number(ev.target.value) || 0, manualRate: true })} /></td>,
                        amt];
                      if (m === "cash") return [
                        <td key={h.id + "d"} className="td border-l border-line text-right"><input aria-label="Days" disabled={locked} className={`${num} w-16`} type="number" min={0} max={31} value={c.days ?? ""} onChange={(ev) => setCell(e.id, h, { days: Number(ev.target.value) || 0 })} /></td>,
                        <td key={h.id + "r"} className="td text-right"><input aria-label="Rate per day" disabled={locked} className={`${num} w-20`} type="number" min={0} value={c.rate ?? ""} onChange={(ev) => setCell(e.id, h, { rate: Number(ev.target.value) || 0 })} /></td>,
                        amt];
                      return [amt];
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="border-t border-line p-3 text-[12px] text-ink-3">{help(cur)}</p>
      </div>
      </>)}

      <Modal open={slabsOpen} onClose={() => setSlabsOpen(false)} title="Travel allowance rates" description="Rate per km by one-way distance."
        footer={<><Button variant="secondary" onClick={() => setSlabsOpen(false)}>Close</Button><Button loading={busy} onClick={async () => {
          setBusy(true);
          const { error } = await supabase.from("firm_settings").update({ travel_slabs: slabs }).eq("firm_id", firm!.id);
          setBusy(false);
          if (error) return toast("error", error.message);
          invalidate("settings"); toast("ok", "Travel rates saved"); setSlabsOpen(false);
        }}>Save rates</Button></>}>
        <div className="space-y-2">
          {slabs.map((x, i) => (
            <div key={i} className="grid grid-cols-[1fr_1fr_1fr_auto] items-end gap-2">
              <Field label="From km"><input className="input num" type="number" min={0} value={x.from} onChange={(e) => setSettings({ ...settings!, travel_slabs: slabs.map((y, j) => (j === i ? { ...y, from: Number(e.target.value) || 0 } : y)) })} /></Field>
              <Field label="To km"><input className="input num" type="number" min={0} placeholder="No limit" value={x.to ?? ""} onChange={(e) => setSettings({ ...settings!, travel_slabs: slabs.map((y, j) => (j === i ? { ...y, to: e.target.value === "" ? null : Number(e.target.value) } : y)) })} /></Field>
              <Field label="₹ per km"><input className="input num" type="number" min={0} step={0.5} value={x.rate} onChange={(e) => setSettings({ ...settings!, travel_slabs: slabs.map((y, j) => (j === i ? { ...y, rate: Number(e.target.value) || 0 } : y)) })} /></Field>
              <IconButton label="Remove" className="mb-0.5" onClick={() => setSettings({ ...settings!, travel_slabs: slabs.filter((_, j) => j !== i) })}><Trash2 className="size-4" /></IconButton>
            </div>
          ))}
          <Button size="sm" variant="secondary" icon={<Plus className="size-4" />} onClick={() => setSettings({ ...settings!, travel_slabs: [...slabs, { from: 0, to: null, rate: 0 }] })}>Add slab</Button>
        </div>
      </Modal>
    </>
  );
}
