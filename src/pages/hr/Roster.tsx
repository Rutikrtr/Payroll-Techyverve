import { useEffect, useMemo, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { CalendarRange, Plus, Save, Trash2 } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useEmployees, useSettings } from "../../lib/hooks";
import { rosterOn, useRosters, WEEK, type Roster, type RosterDay } from "../../lib/roster";
import { dateLabel, today } from "../../lib/format";
import { Button, Empty, Field, IconButton, PageHeader, Skeleton, useToast } from "../../components/ui";

const t12 = (t: string) => { const [h, m] = t.split(":").map(Number); return `${((h + 11) % 12) + 1}${m ? `:${String(m).padStart(2, "0")}` : ""}${h < 12 ? "am" : "pm"}`; };

/**
 * Weekly roster: for the employees who work a rota, each weekday is a shift or a weekly off. Everyone not listed
 * keeps their usual shift and the firm's weekly off. Saving adds a new version from the chosen date, so earlier
 * months (and their payroll) keep the old rota.
 */
export default function RosterPage() {
  const { firm } = useAuth();
  const toast = useToast();
  const { settings } = useSettings();
  const { employees } = useEmployees(true);
  const { rosters, reload } = useRosters(firm);
  const [from, setFrom] = useState(today());
  const [grid, setGrid] = useState<Record<string, RosterDay[]>>({});
  const [saved, setSaved] = useState<Record<string, RosterDay[]>>({});
  const [adding, setAdding] = useState("");
  const [busy, setBusy] = useState(false);

  // Each employee's latest version; employees whose latest version is all "usual" are off the rota.
  const latest = useMemo(() => {
    const m = new Map<string, Roster>();
    for (const r of rosters ?? []) { const cur = m.get(r.employee_id); if (!cur || r.effective_from > cur.effective_from) m.set(r.employee_id, r); }
    return m;
  }, [rosters]);
  useEffect(() => {
    const g: Record<string, RosterDay[]> = {};
    latest.forEach((r, id) => { if (r.days.some((d) => d !== null)) g[id] = [...r.days]; });
    setGrid(g); setSaved(JSON.parse(JSON.stringify(g)));
  }, [latest]);

  if (firm && !rosterOn(firm)) return <Navigate to="/app" replace />;
  if (!settings || !employees || !rosters) return <Skeleton className="h-96" />;

  const shifts = settings.shifts ?? [];
  const empById = new Map(employees.map((e) => [e.id, e]));
  const ids = Object.keys(grid).filter((id) => empById.has(id))
    .sort((a, b) => empById.get(a)!.emp_code.localeCompare(empById.get(b)!.emp_code, undefined, { numeric: true }));
  const changed = ids.filter((id) => JSON.stringify(grid[id]) !== JSON.stringify(saved[id]));
  const removed = Object.keys(saved).filter((id) => !grid[id]);
  const dirty = changed.length + removed.length > 0;
  const notOnRota = employees.filter((e) => !grid[e.id]);
  const offs = new Set(settings.weekly_offs ?? []);

  const setDay = (id: string, i: number, v: RosterDay) => setGrid((g) => ({ ...g, [id]: g[id].map((x, j) => (j === i ? v : x)) }));
  function add() {
    if (!adding) return;
    setGrid((g) => ({ ...g, [adding]: [null, null, null, null, null, null, null] }));
    setAdding("");
  }
  async function save() {
    setBusy(true);
    const rows = [
      ...changed.map((id) => ({ firm_id: firm!.id, employee_id: id, effective_from: from, days: grid[id] })),
      ...removed.map((id) => ({ firm_id: firm!.id, employee_id: id, effective_from: from, days: [null, null, null, null, null, null, null] })),
    ];
    const { error } = await supabase.from("employee_rosters").upsert(rows, { onConflict: "employee_id,effective_from" });
    setBusy(false);
    if (error) return toast("error", error.message);
    toast("ok", `Roster saved from ${dateLabel(from)}. Scans and payroll follow it from that day.`);
    reload();
  }

  return (
    <>
      <PageHeader title="Weekly roster" subtitle="For staff who work a rota: choose each day's shift or weekly off. Everyone not listed keeps their usual shift and weekly off."
        actions={<Button icon={<Save className="size-4" />} loading={busy} disabled={!dirty || !from} onClick={save}>{dirty ? "Save roster" : "Saved"}</Button>} />

      {shifts.length === 0 && (
        <div className="mb-4 rounded-xl bg-amber-50 px-4 py-3 text-[13px] text-amber-900 ring-1 ring-amber-200">
          Add the rota shifts first (e.g. Morning 8–2, Afternoon 2–8, Cashier 8–6 with a 12–3 break) in <Link to="/app/settings" className="font-medium underline">Settings → Attendance rules → Shifts</Link>.
        </div>
      )}

      <div className="card overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-line p-4 sm:flex-row sm:items-end sm:justify-between">
          <Field label="Changes apply from" hint="Earlier days keep the roster they had" className="max-w-[220px]">
            <input type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <div className="flex items-end gap-2">
            <Field label="Add employee to the roster" className="min-w-[240px]">
              <select className="input" value={adding} onChange={(e) => setAdding(e.target.value)}>
                <option value="">Choose employee…</option>
                {notOnRota.map((e) => <option key={e.id} value={e.id}>{e.emp_code} · {e.full_name}</option>)}
              </select>
            </Field>
            <Button variant="secondary" icon={<Plus className="size-4" />} disabled={!adding} onClick={add}>Add</Button>
          </div>
        </div>

        {ids.length === 0 ? (
          <Empty icon={<CalendarRange className="size-6" />} title="No one on the roster yet" body="Add the employees who work a rota. Everyone else keeps their usual shift and weekly off." />
        ) : (
          <div className="table-scroll overflow-auto">
            <table className="w-full min-w-[1000px] text-[13px]">
              <thead><tr>
                <th className="th sticky left-0 z-10 min-w-[200px] bg-canvas">Employee</th>
                {WEEK.map((w) => <th key={w.i} className="th min-w-[118px]">{w.short}</th>)}
                <th className="th w-10" />
              </tr></thead>
              <tbody>{ids.map((id) => {
                const e = empById.get(id)!; const v = latest.get(id);
                return (
                  <tr key={id} className={changed.includes(id) ? "bg-amber-50/40" : ""}>
                    <td className="td sticky left-0 z-10 bg-white">
                      <div className="font-medium">{e.full_name}</div>
                      <div className="text-[12px] text-ink-3">{e.emp_code}{v && saved[id] ? ` · since ${dateLabel(v.effective_from)}` : " · new"}</div>
                    </td>
                    {WEEK.map((w) => {
                      const d = grid[id][w.i];
                      return (
                        <td key={w.i} className="td">
                          <select aria-label={`${e.full_name} ${w.long}`} value={d ?? ""} onChange={(ev) => setDay(id, w.i, ev.target.value === "" ? null : ev.target.value)}
                            className={`input h-9 w-full text-[12px] ${d === "off" ? "!bg-indigo-50 !text-indigo-800" : d ? "!bg-wine-50 !text-wine-800" : ""}`}>
                            <option value="">Usual{offs.has(w.i) ? " (off)" : ""}</option>
                            {shifts.map((s) => <option key={s.id} value={s.id}>{s.name} {t12(s.start)}–{t12(s.end)}</option>)}
                            <option value="off">Weekly off</option>
                          </select>
                        </td>
                      );
                    })}
                    <td className="td"><IconButton label={`Remove ${e.full_name} from the roster`} onClick={() => setGrid((g) => { const n = { ...g }; delete n[id]; return n; })}><Trash2 className="size-4" /></IconButton></td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
        )}
        <p className="border-t border-line px-4 py-3 text-[12px] text-ink-3">
          "Usual" means that day follows the employee's normal shift and the firm's weekly off. A rostered weekly off is paid like any weekly off; a rostered shift on the firm's usual off day (e.g. Sunday) is a working day for that person. Holidays stay holidays.
        </p>
      </div>
    </>
  );
}
