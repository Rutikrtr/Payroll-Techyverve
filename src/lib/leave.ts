import type { FirmSettings, LeaveType } from "./types";
import { leaveYearStart } from "./payroll";

export const leaveDays = (r: { from_date: string; to_date: string; half_day?: boolean | null }) =>
  r.half_day ? 0.5 : Math.round((Date.parse(r.to_date) - Date.parse(r.from_date)) / 86_400_000) + 1;

/** Start (inclusive) and end (exclusive) of the quota period that contains a date. */
export function quotaPeriod(s: FirmSettings, t: LeaveType, date: string): [string, string] {
  const [y, m] = date.split("-").map(Number);
  if (t.quota === "monthly") {
    const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
    return [`${y}-${String(m).padStart(2, "0")}-01`, next];
  }
  const start = leaveYearStart(s, `${y}-${String(m).padStart(2, "0")}-01`);
  const sy = Number(start.slice(0, 4));
  return [start, `${sy + 1}${start.slice(4)}`];
}

/** Days of a type used (pending + approved) in the period containing `date`, and what's left (null = no limit). */
export function typeBalance(s: FirmSettings, t: LeaveType, reqs: { type_id?: string | null; status: string; from_date: string; to_date: string; half_day?: boolean | null }[], date: string) {
  if (t.quota === "none") return { used: 0, left: null as number | null, limit: null as number | null };
  const [a, b] = quotaPeriod(s, t, date);
  const used = reqs.filter((r) => r.type_id === t.id && (r.status === "pending" || r.status === "approved") && r.from_date >= a && r.from_date < b)
    .reduce((n, r) => n + leaveDays(r), 0);
  return { used, left: Math.max(0, Number(t.days) - used), limit: Number(t.days) };
}

/** Who a type is for: everyone, permanent staff, or probation (and temporary) staff. */
export const whoOf = (t: LeaveType) => t.for ?? (t.permanent_only ? "permanent" : "all");
export function typesFor(s: FirmSettings | null | undefined, workType?: string | null) {
  const onProbation = ["probation", "temporary"].includes(workType ?? "");
  return (s?.leave_types ?? []).filter((t) => whoOf(t) === "all" || (whoOf(t) === "probation") === onProbation);
}

/** "Half day · first half" (older requests without a half chosen: "Half day"). */
export const halfLabel = (r: { half_day_part?: string | null }) =>
  r.half_day_part === "first" ? "Half day · first half" : r.half_day_part === "second" ? "Half day · second half" : "Half day";

/** "Casual leave / किरकोळ रजा · Paid" for lists; falls back to Paid/Unpaid for requests made before types existed. */
export const leaveTypeLabel = (r: { kind: string; type_name?: string | null; type_name_mr?: string | null }) =>
  r.type_name ? `${r.type_name}${r.type_name_mr ? ` / ${r.type_name_mr}` : ""} · ${r.kind === "paid" ? "Paid" : "Unpaid"}` : r.kind === "paid" ? "Paid" : "Unpaid";
/** A type's name, with the Marathi name after it when the firm uses both languages. */
export const typeName = (t: { name: string; name_mr?: string | null }, marathi: boolean) => (marathi && t.name_mr ? `${t.name} / ${t.name_mr}` : t.name);
