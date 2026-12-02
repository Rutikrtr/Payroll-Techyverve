import { hasFeature } from "../../lib/features";
import { missedLabel, verifyState, verifyWindow } from "../../lib/verify";
import { sortBranches } from "../../lib/branchSort";
import FitScroll from "../../components/FitScroll";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { CalendarCheck, CheckCheck, ChevronLeft, ChevronRight, MapPin, Search, Users } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { useLive } from "../../lib/live";
import { useAuth } from "../../lib/auth";
import type { Attendance as Att, AttStatus, Holiday } from "../../lib/types";
import { Badge, Button, cx, Empty, IconButton, Modal, PageHeader, Skeleton, Tabs, useToast } from "../../components/ui";
import { useEmployees, useSettings, STATUS } from "../../lib/hooks";
import { dayKind } from "../../lib/payroll";
import { kindFor, rosterEntry, shiftFor, useRosters } from "../../lib/roster";
import { daysInMonth, firstOfMonth, initials, parseYmd, today, ymd } from "../../lib/format";

const MARKABLE: AttStatus[] = ["present", "absent", "half_day", "paid_leave", "unpaid_leave"];

function shiftDate(d: string, n: number) { const x = parseYmd(d); x.setDate(x.getDate() + n); return ymd(x); }

export default function Attendance() {
  const [view, setView] = useState<"daily" | "monthly">("daily");
  return (
    <>
      <PageHeader title="Attendance" subtitle="Mark daily presence. Lateness is detected from check-in time using your shift rules." />
      <Tabs value={view} onChange={setView} items={[{ value: "daily", label: "Daily marking" }, { value: "monthly", label: "Monthly register" }]} />
      <div className="mt-5">{view === "daily" ? <Daily /> : <Monthly />}</div>
    </>
  );
}

function Daily() {
  const { firm } = useAuth();
  const { employees } = useEmployees(true);
  const { settings } = useSettings();
  const toast = useToast();
  const [date, setDate] = useState(today());
  const [rows, setRows] = useState<Map<string, Att>>(new Map());
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [q, setQ] = useState("");
  const [saving, setSaving] = useState<string | null>(null);
  const [bulk, setBulk] = useState(false);
  const [menu, setMenu] = useState(false); // "Mark all" options
  const [ask, setAsk] = useState<null | "present" | "absent" | "clear">(null); // confirm dialog
  const [undo, setUndo] = useState<Att[] | null>(null); // rows removed by "Unmark all", for Undo
  const [branches, setBranches] = useState<{ id: string; name: string }[]>([]);
  const [branch, setBranch] = useState("all");

  useEffect(() => {
    if (firm?.multi_branch) supabase.from("branches").select("id, name, code").then(({ data }) => setBranches(sortBranches(data)));
  }, [firm?.multi_branch]);

  useEffect(() => {
    supabase.from("attendance").select("*").eq("date", date).then(({ data }) => setRows(new Map((data ?? []).map((a) => [a.employee_id, a]))));
    supabase.from("holidays").select("*").eq("date", date).then(({ data }) => setHolidays(data ?? []));
  }, [date]);
  // Live: QR check-ins, check-outs and approved leave appear as they happen.
  useLive(["attendance"], () => supabase.from("attendance").select("*").eq("date", date).then(({ data }) => data && setRows(new Map(data.map((a) => [a.employee_id, a])))));

  const verifyOn = hasFeature(firm, "mid_verify");
  const nowHHMM = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
  const kind = settings ? dayKind(date, settings, new Set(holidays.map((h) => h.date))) : "working";
  const { rosters } = useRosters(firm);
  const entryOf = (employeeId: string) => rosterEntry(rosters, employeeId, date);

  /** That day's shift: weekly roster, else the employee's shift (shift-wise clients), else the firm's default. */
  function shiftOf(employeeId: string) {
    const emp = (employees ?? []).find((x) => x.id === employeeId);
    const sh = shiftFor(settings, firm, emp, entryOf(employeeId));
    return { start: (sh?.start ?? settings!.shift_start).slice(0, 5), end: (sh?.end ?? settings!.shift_end).slice(0, 5), grace: sh?.grace ?? settings!.late_grace_minutes };
  }
  function isLate(checkIn: string | null, employeeId: string) {
    if (!checkIn || !settings) return false;
    const sh = shiftOf(employeeId);
    const [h, m] = sh.start.split(":").map(Number);
    const [ch, cm] = checkIn.split(":").map(Number);
    return ch * 60 + cm > h * 60 + m + sh.grace;
  }

  async function save(employee_id: string, patch: Partial<Att>) {
    const prev = rows.get(employee_id);
    const next: Att = {
      firm_id: firm!.id, employee_id, date, status: "present", check_in: null, check_out: null, is_late: false, ot_hours: 0, note: null,
      ...(prev ?? {}), ...patch,
    };
    if ("check_in" in patch) next.is_late = isLate(next.check_in, employee_id);
    if (next.check_in === "") next.check_in = null;
    if (next.check_out === "") next.check_out = null;
    const { id, ...payload } = next;
    setRows(new Map(rows).set(employee_id, next));
    setSaving(employee_id);
    const { data, error } = await supabase.from("attendance").upsert({ ...payload, updated_at: new Date().toISOString() }, { onConflict: "employee_id,date" }).select().single();
    setSaving(null);
    if (error) { toast("error", error.message); setRows(new Map(rows)); return; }
    setRows((r) => new Map(r).set(employee_id, data));
  }

  async function clear(employee_id: string) {
    const { error } = await supabase.from("attendance").delete().eq("employee_id", employee_id).eq("date", date);
    if (error) return toast("error", error.message);
    const m = new Map(rows); m.delete(employee_id); setRows(m);
  }

  /** Rows "Unmark all" may remove: only what the admin marked. Employee scans, verifications and approved leave stay. */
  const ownData = (a: Att) => a.in_lat != null || a.out_lat != null || (!!a.mid_at && !a.mid_by_admin) || a.note === "Leave" || (a.note ?? "").startsWith("Half-day leave");
  const inScope = (employeeId: string) => { const e = (employees ?? []).find((x) => x.id === employeeId); return !!e && (branch === "all" || e.branch_id === branch); };
  const clearable = () => [...rows.values()].filter((a) => inScope(a.employee_id) && !ownData(a));
  const unmarkedCount = () => (employees ?? []).filter((e) => !rows.has(e.id) && (branch === "all" || e.branch_id === branch) && entryOf(e.id) !== "off").length;

  async function unmarkAll() {
    const del = clearable();
    if (!del.length) return toast("ok", "Nothing to unmark");
    setBulk(true);
    const { error } = await supabase.from("attendance").delete().in("id", del.map((a) => a.id!)).eq("date", date);
    setBulk(false);
    if (error) return toast("error", error.message);
    const m = new Map(rows); del.forEach((a) => m.delete(a.employee_id)); setRows(m);
    setUndo(del);
  }
  async function undoUnmark() {
    if (!undo) return;
    setBulk(true);
    const back = undo.map(({ id: _id, ...a }) => a);
    const { data, error } = await supabase.from("attendance").upsert(back, { onConflict: "employee_id,date" }).select();
    setBulk(false);
    if (error) return toast("error", error.message);
    const m = new Map(rows); (data ?? []).forEach((a) => m.set(a.employee_id, a)); setRows(m);
    setUndo(null); toast("ok", `Restored ${back.length} employee${back.length > 1 ? "s" : ""}`);
  }

  async function markAll(status: AttStatus) {
    // Rostered staff on their weekly off are left out (they're paid for it automatically).
    const unmarked = (employees ?? []).filter((e) => !rows.has(e.id) && (branch === "all" || e.branch_id === branch) && entryOf(e.id) !== "off");
    if (!unmarked.length) return toast("ok", "Everyone is already marked for this day");
    setBulk(true);
    const payload = unmarked.map((e) => ({
      firm_id: firm!.id, employee_id: e.id, date, status,
      check_in: status === "present" && settings ? shiftOf(e.id).start : null,
      check_out: status === "present" && settings ? shiftOf(e.id).end : null,
    }));
    const { data, error } = await supabase.from("attendance").upsert(payload, { onConflict: "employee_id,date" }).select();
    setBulk(false);
    if (error) return toast("error", error.message);
    const m = new Map(rows); (data ?? []).forEach((a) => m.set(a.employee_id, a)); setRows(m);
    toast("ok", `Marked ${unmarked.length} employee${unmarked.length > 1 ? "s" : ""} as ${STATUS[status].label.toLowerCase()}`);
  }

  const list = (employees ?? [])
    .filter((e) => branch === "all" || e.branch_id === branch)
    .filter((e) => [e.full_name, e.emp_code, e.department].some((v) => v?.toLowerCase().includes(q.toLowerCase())));
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    rows.forEach((a) => { c[a.status] = (c[a.status] ?? 0) + 1; });
    return c;
  }, [rows]);
  const unmarked = (employees ?? []).filter((e) => !rows.has(e.id)).length;
  const lateCount = [...rows.values()].filter((a) => a.is_late).length;
  const dt = parseYmd(date);

  if (employees === null || !settings) return <Skeleton className="h-96" />;
  if (employees.length === 0) return <div className="card"><Empty icon={<Users className="size-6" />} title="No active employees" body="Add employees before marking attendance." action={<Link to="/app/employees"><Button>Add employees</Button></Link>} /></div>;

  return (
    <div className="space-y-4">
      <div className="card flex flex-col gap-4 p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-2">
          <IconButton label="Previous day" onClick={() => setDate(shiftDate(date, -1))}><ChevronLeft className="size-4" /></IconButton>
          <input type="date" aria-label="Attendance date" className="input w-auto" value={date} max={today()} onChange={(e) => e.target.value && setDate(e.target.value)} />
          <IconButton label="Next day" disabled={date >= today()} onClick={() => setDate(shiftDate(date, 1))}><ChevronRight className="size-4" /></IconButton>
          <div className="ml-2 hidden sm:block">
            <div className="font-medium">{dt.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}</div>
            <div className="text-[12px] text-ink-3">Shift {settings.shift_start.slice(0, 5)}–{settings.shift_end.slice(0, 5)} · {settings.late_grace_minutes} min grace</div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="ok">{counts.present ?? 0} present</Badge>
          <Badge tone="bad">{(counts.absent ?? 0) + (counts.unpaid_leave ?? 0)} absent</Badge>
          <Badge tone="warn">{counts.half_day ?? 0} half day</Badge>
          <Badge tone="iris">{counts.paid_leave ?? 0} leave</Badge>
          {lateCount > 0 && <Badge tone="warn">{lateCount} late</Badge>}
          <Badge>{unmarked} unmarked</Badge>
        </div>
      </div>

      {kind !== "working" && (
        <div className="rounded-xl bg-indigo-50 px-4 py-3 text-[14px] text-indigo-900 ring-1 ring-indigo-100">
          {kind === "holiday" ? `Holiday: ${holidays[0]?.name}.` : "Weekly off."} Unmarked employees are paid for this day automatically, so mark only those who worked.
        </div>
      )}

      <div className="card overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-line p-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-1 items-center gap-2 px-1">
            <Search className="size-4 text-ink-4" aria-hidden />
            <input aria-label="Search employees" className="h-8 flex-1 bg-transparent outline-none placeholder:text-ink-4" placeholder="Search employee…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="flex flex-wrap gap-2">
            {branches.length > 0 && (
              <select aria-label="Filter by branch" className="input h-8 w-auto text-[13px]" value={branch} onChange={(e) => setBranch(e.target.value)}>
                <option value="all">All branches</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            )}
            <div className="relative">
              <Button size="sm" variant="secondary" loading={bulk} icon={<CheckCheck className="size-4" />} onClick={() => setMenu((v) => !v)} aria-expanded={menu}>Mark all ▾</Button>
              {menu && <>
                <div className="fixed inset-0 z-20" onClick={() => setMenu(false)} aria-hidden />
                <div role="menu" className="absolute right-0 z-30 mt-1 w-64 overflow-hidden rounded-xl bg-[rgb(var(--surface))] py-1 text-[14px] shadow-lg ring-1 ring-line">
                  {([["present", "Mark unmarked as present", "Fills shift times"], ["absent", "Mark unmarked as absent", ""], ["clear", "Unmark all", "Employee scans and leave are kept"]] as const).map(([k, label, sub]) => (
                    <button key={k} type="button" role="menuitem" onClick={() => { setMenu(false); setAsk(k); }} className={cx("block w-full px-3 py-2 text-left hover:bg-ink/[.05]", k === "clear" && "text-bad")}>
                      <div>{label}</div>{sub && <div className="text-[12px] text-ink-3">{sub}</div>}
                    </button>
                  ))}
                </div>
              </>}
            </div>
          </div>
        </div>
        <FitScroll>
          <table className="w-full min-w-[960px]">
            <thead><tr>
              <th className="th sticky left-0 z-10 min-w-[220px]">Employee</th><th className="th">Status</th><th className="th">Check-in</th><th className="th">Check-out</th>
              {verifyOn && <th className="th">Verified</th>}
              {settings.ot_enabled && <th className="th">OT hrs</th>}<th className="th">Scan location</th><th className="th">Note</th><th className="th w-16" />
            </tr></thead>
            <tbody>
              {list.map((e) => {
                const a = rows.get(e.id);
                return (
                  <tr key={`${e.id}-${date}`} className={cx(!a && "bg-amber-50/30")}>
                    <td className="td sticky left-0 z-[1] bg-[rgb(var(--surface))]">
                      <div className="flex items-center gap-3">
                        <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-wine-50 text-[12px] font-semibold text-wine-700">{initials(e.full_name)}</div>
                        <div className="min-w-0"><div className="truncate font-medium" title={e.full_name}>{e.full_name}{e.auto_attendance && <span className="ml-1.5 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700" title="Marked present automatically with the shift timing">AUTO</span>}</div><div className="whitespace-nowrap text-[12px] text-ink-3">{e.emp_code} · {e.department || "—"}</div>
                          {(() => { const en = entryOf(e.id); if (!en) return null; const sh = shiftFor(settings, firm, e, en);
                            return <div className={`mt-0.5 text-[11px] font-medium ${en === "off" ? "text-indigo-700" : "text-wine-700"}`}>Rota: {en === "off" ? "weekly off" : sh ? `${sh.name} ${sh.start}–${sh.end}` : "shift removed"}</div>; })()}</div>
                      </div>
                    </td>
                    <td className="td">
                      <div role="radiogroup" aria-label={`Status for ${e.full_name}`} className="inline-flex rounded-lg bg-canvas p-0.5 ring-1 ring-line">
                        {MARKABLE.map((s) => (
                          <button key={s} role="radio" aria-checked={a?.status === s} title={STATUS[s].label}
                            onClick={() => save(e.id, { status: s, ...(s === "present" ? { check_in: a?.check_in ?? shiftOf(e.id).start, check_out: a?.check_out ?? shiftOf(e.id).end } : {}) })}
                            className={cx("h-8 min-w-[38px] rounded-md px-2 text-[12px] font-semibold transition-colors cursor-pointer",
                              a?.status === s ? "text-white shadow-sm" : "text-ink-3 hover:text-ink hover:bg-white")}
                            style={a?.status === s ? { background: STATUS[s].color } : undefined}>
                            {STATUS[s].short}
                          </button>
                        ))}
                      </div>
                    </td>
                    <td className="td">
                      <div className="flex items-center gap-2">
                        <input type="time" aria-label="Check-in" className="input h-9 w-[118px]" value={a?.check_in?.slice(0, 5) ?? ""}
                          disabled={!a || !["present", "half_day"].includes(a.status)} onChange={(ev) => save(e.id, { check_in: ev.target.value })} />
                        {a?.is_late && <Badge tone="warn">Late</Badge>}
                      </div>
                    </td>
                    <td className="td"><input type="time" aria-label="Check-out" className="input h-9 w-[118px]" value={a?.check_out?.slice(0, 5) ?? ""}
                      disabled={!a || !["present", "half_day"].includes(a.status)} onChange={(ev) => save(e.id, { check_out: ev.target.value })} /></td>
                    {verifyOn && (() => {
                      const w = verifyWindow(settings, firm, e, entryOf(e.id)); const st = verifyState(w, a, date === today(), nowHHMM());
                      return <td className="td whitespace-nowrap text-[13px]" title={w ? `Window ${w.start}–${w.end}` : "No verification time set"}>
                        {st ? (
                          <label className="inline-flex cursor-pointer items-center gap-2">
                            {/* Admin can tick verification by hand (e.g. phone problem) or untick a wrong one; scanned ones show the scan time. */}
                            <input type="checkbox" className="size-[18px] cursor-pointer accent-[#1f8a4c]" checked={st === "done"} disabled={saving === e.id}
                              aria-label={`Mid-shift verified: ${e.full_name}`}
                              onChange={(ev) => save(e.id, ev.target.checked ? { mid_at: w!.start + ":00", mid_by_admin: true } : { mid_at: null, mid_by_admin: false, mid_lat: null, mid_lng: null, mid_acc: null })} />
                            {st === "done" ? <span className="font-medium text-ok">{a!.mid_by_admin ? "Verified · by admin" : `Verified ${a!.mid_at!.slice(0, 5)}`}</span>
                              : st === "missed" ? <Badge tone="bad">{missedLabel(settings)}</Badge>
                              : st === "open" ? <Badge tone="wine">Open</Badge>
                              : <span className="text-ink-3">At {w!.start}</span>}
                          </label>
                        ) : <span className="text-ink-4">—</span>}
                      </td>;
                    })()}
                    {settings.ot_enabled && <td className="td"><input type="number" min={0} step={0.5} aria-label="Overtime hours" className="input num h-9 w-20" defaultValue={a?.ot_hours ?? 0}
                      disabled={!a} onBlur={(ev) => Number(ev.target.value) !== Number(a?.ot_hours ?? 0) && save(e.id, { ot_hours: Number(ev.target.value) })} /></td>}
                    {(
                      <td className="td whitespace-nowrap text-[12px]">
                        {a?.in_lat != null ? <a className="font-medium text-wine-700 hover:underline" href={`https://www.google.com/maps?q=${a.in_lat},${a.in_lng}`} target="_blank" rel="noreferrer"><MapPin className="inline size-3" aria-hidden /> In</a> : <span className="text-ink-4">—</span>}
                        {a?.out_lat != null && <> · <a className="font-medium text-wine-700 hover:underline" href={`https://www.google.com/maps?q=${a.out_lat},${a.out_lng}`} target="_blank" rel="noreferrer"><MapPin className="inline size-3" aria-hidden /> Out</a></>}
                        {a?.mid_lat != null && <> · <a className="font-medium text-wine-700 hover:underline" href={`https://www.google.com/maps?q=${a.mid_lat},${a.mid_lng}`} target="_blank" rel="noreferrer"><MapPin className="inline size-3" aria-hidden /> Mid</a></>}
                      </td>
                    )}
                    <td className="td"><input aria-label="Note" className="input h-9 min-w-[140px]" placeholder="—" defaultValue={a?.note ?? ""} disabled={!a}
                      onBlur={(ev) => ev.target.value !== (a?.note ?? "") && save(e.id, { note: ev.target.value || null })} /></td>
                    <td className="td text-right">
                      {saving === e.id ? <span className="text-[12px] text-ink-3">Saving…</span>
                        : a ? <button className="text-[12px] text-ink-3 hover:text-bad cursor-pointer" onClick={() => clear(e.id)}>Clear</button> : <span className="text-[12px] text-warn">Unmarked</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </FitScroll>
      </div>
      {undo && (
        <div role="status" className="fixed bottom-5 left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-xl bg-ink px-4 py-2.5 text-[14px] text-canvas shadow-lg">
          Unmarked {undo.length} employee{undo.length > 1 ? "s" : ""}.
          <button type="button" className="font-semibold underline" onClick={undoUnmark}>Undo</button>
          <button type="button" aria-label="Close" className="opacity-60 hover:opacity-100" onClick={() => setUndo(null)}>✕</button>
        </div>
      )}
      <Modal open={!!ask} onClose={() => setAsk(null)}
        title={ask === "clear" ? "Unmark all?" : ask === "present" ? "Mark unmarked as present?" : "Mark unmarked as absent?"}
        description={(() => {
          const where = branch === "all" ? "" : ` in ${branches.find((b) => b.id === branch)?.name ?? "this branch"}`;
          const d = parseYmd(date).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
          if (ask === "clear") { const n = clearable().length; return `${n} employee${n === 1 ? "" : "s"}${where} on ${d} will become unmarked. Employees' own QR check-ins, verifications and approved leave are kept. You can undo right after.`; }
          const n = unmarkedCount(); return `${n} unmarked employee${n === 1 ? "" : "s"}${where} on ${d} will be marked ${ask === "present" ? "present with their shift times" : "absent"}. Already marked employees don't change.`;
        })()}
        footer={<><Button variant="secondary" onClick={() => setAsk(null)}>Cancel</Button>
          <Button className={ask === "clear" ? "!bg-bad !text-white" : ""} loading={bulk} onClick={async () => { const k = ask; setAsk(null); if (k === "clear") await unmarkAll(); else if (k) await markAll(k); }}>
            {ask === "clear" ? "Unmark all" : "Confirm"}</Button></>}>{null}</Modal>
      <p className="text-[12px] text-ink-3">Legend: {MARKABLE.map((s) => `${STATUS[s].short} = ${STATUS[s].label}`).join(" · ")}. Changes save automatically.</p>
    </div>
  );
}

const CYCLE: (AttStatus | null)[] = ["present", "absent", "half_day", "paid_leave", "unpaid_leave", null];

function Monthly() {
  const { firm } = useAuth();
  const { employees } = useEmployees(true);
  const { settings } = useSettings();
  const toast = useToast();
  const [month, setMonth] = useState(firstOfMonth());
  const [rows, setRows] = useState<Att[]>([]);
  const [holidays, setHolidays] = useState<Holiday[]>([]);

  const days = daysInMonth(month);
  const end = ymd(new Date(parseYmd(month).getFullYear(), parseYmd(month).getMonth(), days));
  useEffect(() => {
    supabase.from("attendance").select("*").gte("date", month).lte("date", end).then(({ data }) => setRows(data ?? []));
    supabase.from("holidays").select("*").gte("date", month).lte("date", end).then(({ data }) => setHolidays(data ?? []));
  }, [month, end]);
  useLive(["attendance"], () => supabase.from("attendance").select("*").gte("date", month).lte("date", end).then(({ data }) => data && setRows(data)));

  const map = useMemo(() => new Map(rows.map((a) => [`${a.employee_id}|${a.date}`, a])), [rows]);
  const hset = new Set(holidays.map((h) => h.date));
  const { rosters } = useRosters(firm);
  const dates = Array.from({ length: days }, (_, i) => ymd(new Date(parseYmd(month).getFullYear(), parseYmd(month).getMonth(), i + 1)));

  async function cycle(employee_id: string, date: string) {
    if (date > today()) return;
    const cur = map.get(`${employee_id}|${date}`);
    const next = CYCLE[(CYCLE.indexOf(cur?.status ?? null) + 1) % CYCLE.length];
    if (!next) {
      const { error } = await supabase.from("attendance").delete().eq("employee_id", employee_id).eq("date", date);
      if (error) return toast("error", error.message);
      setRows(rows.filter((r) => !(r.employee_id === employee_id && r.date === date)));
      return;
    }
    const { data, error } = await supabase.from("attendance").upsert({ firm_id: firm!.id, employee_id, date, status: next, updated_at: new Date().toISOString() }, { onConflict: "employee_id,date" }).select().single();
    if (error) return toast("error", error.message);
    setRows([...rows.filter((r) => !(r.employee_id === employee_id && r.date === date)), data]);
  }

  function shiftMonth(n: number) { const d = parseYmd(month); setMonth(ymd(new Date(d.getFullYear(), d.getMonth() + n, 1))); }

  if (!employees || !settings) return <Skeleton className="h-96" />;
  if (!employees.length) return <div className="card"><Empty icon={<CalendarCheck className="size-6" />} title="No employees" body="Add employees to see the register." /></div>;

  return (
    <div className="card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-3">
        <div className="flex items-center gap-1">
          <IconButton label="Previous month" onClick={() => shiftMonth(-1)}><ChevronLeft className="size-4" /></IconButton>
          <div className="min-w-[150px] text-center font-medium">{parseYmd(month).toLocaleDateString("en-IN", { month: "long", year: "numeric" })}</div>
          <IconButton label="Next month" onClick={() => shiftMonth(1)} disabled={month >= firstOfMonth()}><ChevronRight className="size-4" /></IconButton>
        </div>
        <p className="text-[12px] text-ink-3">Click a cell to cycle P → A → HD → PL → UL → clear</p>
      </div>
      <FitScroll>
        <table className="text-[12px]">
          <thead><tr>
            <th className="th sticky left-0 z-10 min-w-[200px]">Employee</th>
            {dates.map((d) => {
              const k = dayKind(d, settings, hset);
              return <th key={d} className={cx("th !px-0 w-8 text-center", k !== "working" && "!bg-canvas")}>
                <div className="font-semibold text-ink-2">{parseYmd(d).getDate()}</div>
                <div className="text-[11px]">{parseYmd(d).toLocaleDateString("en-IN", { weekday: "narrow" })}</div>
              </th>;
            })}
            {["P", "A", "HD", "L"].map((h) => <th key={h} className="th text-center">{h}</th>)}
          </tr></thead>
          <tbody>
            {employees.map((e) => {
              let p = 0, a = 0, hd = 0, l = 0;
              return (
                <tr key={e.id}>
                  <td className="td sticky left-0 z-[1] bg-[rgb(var(--surface))] !py-2"><div className="font-medium text-[13px]">{e.full_name}</div><div className="text-ink-3">{e.emp_code}</div></td>
                  {dates.map((d) => {
                    const r = map.get(`${e.id}|${d}`);
                    const k = kindFor(d, settings, hset, rosterEntry(rosters, e.id, d)); // weekly roster: this person's own offs
                    if (r?.status === "present") p++; else if (r?.status === "absent" || r?.status === "unpaid_leave") a++; else if (r?.status === "half_day") hd++; else if (r?.status === "paid_leave") l++;
                    const s = r ? STATUS[r.status] : null;
                    return (
                      <td key={d} className={cx("border-b border-line/70 p-0.5 text-center", k !== "working" && "bg-canvas")}>
                        <button onClick={() => cycle(e.id, d)} disabled={d > today()}
                          aria-label={`${e.full_name} ${d}: ${s?.label ?? (k === "working" ? "unmarked" : k)}`}
                          className="flex h-7 w-7 items-center justify-center rounded-md text-[11px] font-bold cursor-pointer disabled:cursor-default hover:ring-2 hover:ring-wine-200"
                          style={s ? { background: s.color + "1f", color: s.color } : undefined}>
                          {s?.short ?? (k === "holiday" ? "H" : k === "week_off" ? "·" : "")}
                        </button>
                      </td>
                    );
                  })}
                  {[p, a, hd, l].map((v, i) => <td key={i} className="td num text-center font-medium">{v}</td>)}
                </tr>
              );
            })}
          </tbody>
        </table>
      </FitScroll>
    </div>
  );
}
