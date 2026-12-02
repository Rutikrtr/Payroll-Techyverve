import type { Employee, FirmSettings } from "./types";
import { hasFeature, type Features } from "./features";

const addMin = (t: string, m: number) => { const [h, mi] = t.split(":").map(Number); const x = (h * 60 + mi + m) % 1440; return `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`; };

/**
 * Today's mid-shift verification window for an employee ("15:00"–"15:30"), or null when the firm doesn't have
 * the feature or no time is set. Same rule as the server: the employee's shift time, else the firm's.
 */
export function verifyWindow(s: FirmSettings | null | undefined, firm: { features?: Features | null; shift_wise?: boolean } | null | undefined, e?: Pick<Employee, "shift_id" | "auto_attendance"> | null, rosterDay?: string | null) {
  if (!s || !hasFeature(firm, "mid_verify")) return null;
  if (rosterDay === "off") return null; // rostered weekly off: nothing to verify
  if (e?.auto_attendance) return null; // auto attendance: no scans, so no verification
  const rostered = rosterDay ? (s.shifts ?? []).find((x) => x.id === rosterDay) : undefined;
  const shift = rostered ?? (firm?.shift_wise && e?.shift_id ? (s.shifts ?? []).find((x) => x.id === e.shift_id) : null);
  // A shift-wise employee follows only their own shift (empty time = no verification for that shift).
  const start = (shift ? shift.verify || "" : s.mid_check_time || "").slice(0, 5);
  if (!start) return null;
  const win = Number(shift ? shift.window : s.mid_check_window) || 30;
  return { start, end: addMin(start, win), since: s.mid_check_since ?? null };
}

/**
 * Payroll: apply the firm's rule for a missed verification to an employee's attendance rows. A present day becomes
 * a half day (or absent); a half day becomes absent only under the "absent" rule. Today still counts only once
 * the window has closed. Returns the rows to calculate with (the saved attendance is not changed).
 */
export function applyMissedRule<R extends { date: string; status: string; check_in: string | null; mid_at?: string | null }>(
  rows: R[], s: FirmSettings | null | undefined, firm: { features?: Features | null; shift_wise?: boolean } | null | undefined,
  e: Pick<Employee, "shift_id" | "auto_attendance"> | null | undefined, todayYmd: string, nowHHMM: string,
  rosterDayOf?: (date: string) => string | null,
): { rows: R[]; missed: number } {
  const rule = s?.mid_missed_rule ?? "none";
  if (!hasFeature(firm, "mid_verify") || rule === "none") return { rows, missed: 0 };
  const every = missedEvery(s);
  let missed = 0;
  // In date order, so with the "count" rule the 3rd, 6th, ... miss of the month is the day that gets the cut.
  const order = rows.map((r, i) => [r, i] as const).sort((a, b) => (a[0].date < b[0].date ? -1 : a[0].date > b[0].date ? 1 : 0));
  const out = rows.slice();
  for (const [r, i] of order) {
    if (r.status !== "present" && r.status !== "half_day") continue;
    const w = verifyWindow(s, firm, e, rosterDayOf?.(r.date) ?? null); // that day's shift (weekly roster)
    if (verifyState(w, r, r.date === todayYmd, nowHHMM) !== "missed") continue;
    missed++;
    if (rule === "count") {
      if (missed % every === 0) out[i] = { ...r, status: r.status === "present" ? "half_day" : "absent" };
    } else out[i] = { ...r, status: rule === "absent" ? "absent" : "half_day" };
  }
  return { rows: out, missed };
}

/** "count" rule: how many missed verifications in a month make one half-day cut. */
export const missedEvery = (s: FirmSettings | null | undefined) => Math.max(1, Math.floor(Number(s?.mid_missed_per_half_day) || 3));

/** Short label for a missed verification under the firm's rule. */
export const missedLabel = (s: FirmSettings | null | undefined) =>
  s?.mid_missed_rule === "half_day" ? "Missed · half day" : s?.mid_missed_rule === "absent" ? "Missed · absent" : s?.mid_missed_rule === "count" ? `Missed · ${missedEvery(s)} = half day` : "Missed";

/** Verification state of one attendance row against the window, for badges. */
export function verifyState(w: { start: string; end: string; since?: string | null } | null, row: { check_in: string | null; mid_at?: string | null; date?: string; note?: string | null } | null | undefined, isToday: boolean, nowHHMM: string) {
  if (!w || !row?.check_in) return null;
  if (row.note?.startsWith("Half-day leave") || row.note === "First half absent" || row.note === "Second half absent") return null; // half the day is approved leave: no mid-shift verification
  if (row.mid_at) return "done" as const;
  if (row.check_in.slice(0, 5) >= w.start) return null; // arrived after the verification time: nothing to verify
  if (isToday && nowHHMM < w.start) return "upcoming" as const;
  if (isToday && nowHHMM <= w.end) return "open" as const;
  if (w.since && row.date && row.date < w.since) return null; // before verification was set up
  return "missed" as const;
}
