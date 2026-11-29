import type { Employee, FirmSettings } from "./types";
import { hasFeature, type Features } from "./features";

const addMin = (t: string, m: number) => { const [h, mi] = t.split(":").map(Number); const x = (h * 60 + mi + m) % 1440; return `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`; };

/**
 * Today's mid-shift verification window for an employee ("15:00"–"15:30"), or null when the firm doesn't have
 * the feature or no time is set. Same rule as the server: the employee's shift time, else the firm's.
 */
export function verifyWindow(s: FirmSettings | null | undefined, firm: { features?: Features | null; shift_wise?: boolean } | null | undefined, e?: Pick<Employee, "shift_id"> | null) {
  if (!s || !hasFeature(firm, "mid_verify")) return null;
  const shift = firm?.shift_wise && e?.shift_id ? (s.shifts ?? []).find((x) => x.id === e.shift_id) : null;
  const start = (shift?.verify || s.mid_check_time || "").slice(0, 5);
  if (!start) return null;
  return { start, end: addMin(start, Number(s.mid_check_window) || 30), since: s.mid_check_since ?? null };
}

/** Verification state of one attendance row against the window, for badges. */
export function verifyState(w: { start: string; end: string; since?: string | null } | null, row: { check_in: string | null; mid_at?: string | null; date?: string } | null | undefined, isToday: boolean, nowHHMM: string) {
  if (!w || !row?.check_in) return null;
  if (row.mid_at) return "done" as const;
  if (row.check_in.slice(0, 5) >= w.start) return null; // arrived after the verification time: nothing to verify
  if (isToday && nowHHMM < w.start) return "upcoming" as const;
  if (isToday && nowHHMM <= w.end) return "open" as const;
  if (w.since && row.date && row.date < w.since) return null; // before verification was set up
  return "missed" as const;
}
