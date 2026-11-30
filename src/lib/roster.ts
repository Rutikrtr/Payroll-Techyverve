import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";
import { hasFeature, type Features } from "./features";
import { dayKind } from "./payroll";
import type { FirmSettings, Shift } from "./types";

/**
 * Weekly roster (firm feature "roster"): chosen employees have a 7-day rota — each weekday a shift or a weekly
 * off. Versions have an "effective from" date, so a change never rewrites past months. Same rules as the
 * server's roster_day().
 */
export type RosterDay = string | null; // null = usual shift and the firm's weekly offs · "off" · a shift id
export type Roster = { id?: string; employee_id: string; effective_from: string; days: RosterDay[] }; // index 0 = Sunday
type FirmLike = { features?: Features | null; shift_wise?: boolean } | null | undefined;

export const rosterOn = (firm: FirmLike) => hasFeature(firm, "roster");
const dow = (date: string) => { const [y, m, d] = date.split("-").map(Number); return new Date(y, m - 1, d).getDay(); };

/** The roster entry for an employee on a date (the latest version that has started), or null. */
export function rosterEntry(rosters: Roster[] | null | undefined, employeeId: string, date: string): RosterDay {
  let best: Roster | null = null;
  for (const r of rosters ?? []) {
    if (r.employee_id === employeeId && r.effective_from <= date && (!best || r.effective_from > best.effective_from)) best = r;
  }
  return best ? best.days[dow(date)] ?? null : null;
}

/** Working day, weekly off or holiday for this person: a holiday stays a holiday; the roster decides the rest. */
export function kindFor(date: string, s: FirmSettings, holidays: Set<string>, entry: RosterDay) {
  if (holidays.has(date)) return "holiday" as const;
  if (entry === "off") return "week_off" as const;
  if (entry) return "working" as const;
  return dayKind(date, s, holidays);
}

/** That day's shift: the rostered one, else the employee's own shift (shift-wise firms), else none (firm default). */
export function shiftFor(s: FirmSettings | null | undefined, firm: FirmLike, emp: { shift_id?: string | null } | null | undefined, entry: RosterDay): Shift | undefined {
  const list = s?.shifts ?? [];
  if (entry && entry !== "off") { const r = list.find((x) => x.id === entry); if (r) return r; }
  return firm?.shift_wise && emp?.shift_id ? list.find((x) => x.id === emp.shift_id) : undefined;
}

/** All roster versions of the firm (or only the signed-in employee's), live-reloadable. Empty when the feature is off. */
export function useRosters(firm: FirmLike, employeeId?: string) {
  const on = rosterOn(firm);
  const [rosters, setRosters] = useState<Roster[] | null>(on ? null : []);
  const reload = useCallback(async () => {
    if (!on) { setRosters([]); return; }
    let q = supabase.from("employee_rosters").select("id, employee_id, effective_from, days").order("effective_from");
    if (employeeId) q = q.eq("employee_id", employeeId);
    const { data } = await q;
    setRosters((data as Roster[]) ?? []);
  }, [on, employeeId]);
  useEffect(() => { reload(); }, [reload]);
  return { rosters, reload };
}

/** Week shown Monday first. */
export const WEEK: { i: number; short: string; long: string }[] = [
  { i: 1, short: "Mon", long: "Monday" }, { i: 2, short: "Tue", long: "Tuesday" }, { i: 3, short: "Wed", long: "Wednesday" },
  { i: 4, short: "Thu", long: "Thursday" }, { i: 5, short: "Fri", long: "Friday" }, { i: 6, short: "Sat", long: "Saturday" }, { i: 0, short: "Sun", long: "Sunday" },
];
