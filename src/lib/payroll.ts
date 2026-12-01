import type { Attendance, Employee, FirmSettings, Holiday, LeaveRule, Line, SlipSnapshot } from "./types";
import { daysInMonth, parseYmd, ymd } from "./format";

const r = (n: number) => Math.round(n);

export const monthlyGross = (e: Employee) =>
  Number(e.basic) + Number(e.hra) + Number(e.conveyance) + Number(e.special_allowance) + Number(e.other_allowance);

/** Whether a calendar day is a scheduled non-working day (weekly off or holiday). */
export function dayKind(date: string, s: FirmSettings, holidaySet: Set<string>): "working" | "week_off" | "holiday" {
  if (holidaySet.has(date)) return "holiday";
  if (s.weekly_offs.includes(parseYmd(date).getDay())) return "week_off";
  return "working";
}

/** Paid-leave rule for an employee: by type (probation/temporary use the probation rule) or the old monthly setting. */
export function leaveRule(s: FirmSettings, e: { work_type?: string | null }): LeaveRule {
  const p = s.leave_policy ?? {};
  const r = e.work_type === "probation" || e.work_type === "temporary" ? p.probation ?? p.permanent : p.permanent;
  return r ? { mode: r.mode, days: Number(r.days) || 0 } : { mode: "monthly", days: Number(s.paid_leaves_per_month) || 0 };
}

/** First day of the leave year that contains this month (YYYY-MM-01). */
export function leaveYearStart(s: FirmSettings, month: string) {
  const ys = s.leave_policy?.year_start === 4 ? 4 : 1;
  const d = parseYmd(month); const y = d.getMonth() + 1 >= ys ? d.getFullYear() : d.getFullYear() - 1;
  return `${y}-${String(ys).padStart(2, "0")}-01`;
}

/**
 * Professional tax for a month's gross: by slab (matching gender, or "all") when slabs are set, else the flat rule.
 * A slab can carry a different February amount (Maharashtra: 200 a month, 300 in February = 2,500 a year).
 */
export function professionalTax(s: FirmSettings, gross: number, gender?: string | null, month?: string) {
  const slabs = s.pt_slabs ?? [];
  if (!slabs.length) return gross > Number(s.pt_threshold) ? Number(s.pt_amount) : 0;
  const g = gender === "F" ? "F" : "M";
  const hit = slabs.find((x) => (x.gender === "all" || x.gender === g) && gross >= Number(x.from) && (x.to == null || gross <= Number(x.to)));
  if (!hit) return 0;
  return month?.slice(5, 7) === "02" && hit.feb != null ? Number(hit.feb) : Number(hit.amount);
}

/** A loan's EMI due this month, already capped at the outstanding balance. */
export interface LoanDue { id: string; name: string; amount: number }

/** Per-employee inputs beyond the salary structure: pay head amounts and loan EMIs due. */
export interface SlipExtras { headAmounts?: Map<string, number>; /** this month's amounts for "Changes every month" heads */ monthly?: Map<string, number>; loans?: LoanDue[]; /** paid leave days already taken this leave year, before this month */ paidLeaveBefore?: number; /** weekly roster: that person's kind of day (working / weekly off / holiday), when rostered */ kindOf?: (date: string) => "working" | "week_off" | "holiday" | null }

/**
 * Month's deduction for a loan: nothing before the start month or once stopped. With a total amount it stops when
 * repaid (the last month takes only what is left); without one it repeats every month until stopped or removed.
 */
export function loanDue(loan: { emi: number; principal: number | null; start_month: string; closed: boolean }, month: string, recoveredBefore: number) {
  if (loan.closed || loan.start_month > month) return 0;
  if (loan.principal == null) return Number(loan.emi);
  return Math.max(0, Math.min(Number(loan.emi), Number(loan.principal) - recoveredBefore));
}

/**
 * Half-day cuts for a month's late marks. "every": each N lates = one cut (3 → 3rd, 6th…).
 * "after": the first N lates are allowed, then every late after that = one cut. N = 0 → no cut.
 */
export function lateCuts(s: { lates_per_half_day: number; late_mode?: string | null }, lates: number) {
  const n = Number(s.lates_per_half_day) || 0;
  if (n <= 0 && s.late_mode !== "after") return 0;
  return s.late_mode === "after" ? Math.max(0, lates - Math.max(0, n)) : Math.floor(lates / n);
}

export function computeSlip(
  e: Employee, s: FirmSettings, month: string, rows: Attendance[], holidays: Holiday[], extras: SlipExtras = {},
): SlipSnapshot {
  const total = daysInMonth(month);
  const start = parseYmd(month);
  const holidaySet = new Set(holidays.map((h) => h.date));
  const byDate = new Map(rows.map((a) => [a.date, a]));

  let present = 0, halfDays = 0, paidLeave = 0, absent = 0, unpaid = 0, lates = 0, ot = 0, notEmployed = 0, workingDays = 0;

  for (let i = 0; i < total; i++) {
    const date = ymd(new Date(start.getFullYear(), start.getMonth(), i + 1));
    const kind = extras.kindOf?.(date) ?? dayKind(date, s, holidaySet);
    if (kind === "working") workingDays++;

    const employed = (!e.date_of_joining || date >= e.date_of_joining) && (!e.date_of_exit || date <= e.date_of_exit);
    if (!employed) { if (kind === "working" || s.lop_basis !== "working") notEmployed++; continue; }

    const a = byDate.get(date);
    if (a) {
      if (a.is_late) lates++;
      ot += Number(a.ot_hours) || 0;
    }
    const status = a?.status ?? (kind === "working" ? (s.unmarked_as === "present" ? "present" : "absent") : kind);
    switch (status) {
      case "present": present++; break;
      case "half_day": halfDays++; break;
      case "paid_leave": paidLeave++; break;
      case "unpaid_leave": unpaid++; break;
      case "absent": absent++; break;
      default: break; // holiday / week_off are paid
    }
  }

  const basis = s.lop_basis === "calendar" ? total : s.lop_basis === "fixed30" ? 30 : workingDays;
  const rule = leaveRule(s, e);
  // With leave types, each type's quota is checked when the employee applies, so approved paid leave is paid in full.
  const allowance = (s.leave_types ?? []).length ? Infinity : rule.mode === "yearly" ? Math.max(0, rule.days - (extras.paidLeaveBefore ?? 0)) : rule.days;
  const excessLeave = Math.max(0, paidLeave - allowance);
  const latePenalty = lateCuts(s, lates) * 0.5;
  const lop = Math.min(basis, absent + unpaid + halfDays * 0.5 + excessLeave + latePenalty + notEmployed);
  const paid = Math.max(0, basis - lop);
  const ratio = basis > 0 ? paid / basis : 0;

  const heads = s.custom_components ?? [];
  /** A regular head also shown on Monthly inputs: an amount entered there replaces the usual one for this month. */
  const override = (c: (typeof heads)[number]) => (c.calc !== "monthly" && extras.monthly?.has(c.id) ? extras.monthly.get(c.id)! : null);
  const headValue = (c: (typeof heads)[number]) => override(c) ??
    (c.calc === "per_employee" ? extras.headAmounts?.get(c.id) ?? 0 : c.calc === "fixed" ? Number(c.value) : c.calc === "monthly" ? extras.monthly?.get(c.id) ?? 0 : 0);

  const earnings: Line[] = [];
  const add = (key: string, label: string, amount: number, group: "fixed" | "variable" = "fixed") => {
    if (amount) earnings.push({ key, label, amount: r(amount), group });
  };
  const basic = Number(e.basic) * ratio;
  add("basic", "Basic Salary", basic);
  add("hra", "House Rent Allowance", Number(e.hra) * ratio);
  add("conveyance", "Conveyance", Number(e.conveyance) * ratio);
  add("special", "Special Allowance", Number(e.special_allowance) * ratio);
  add("other", "Other Allowance", Number(e.other_allowance) * ratio);
  // Amount-based earning heads (per employee / same for all); prorated for absent days unless switched off.
  for (const c of heads.filter((c) => c.kind === "earning" && (c.calc === "per_employee" || c.calc === "fixed" || c.calc === "monthly"))) {
    add(`c:${c.id}`, c.name, headValue(c) * (c.prorate === false || c.calc === "monthly" || override(c) != null ? 1 : ratio), c.group ?? "fixed");
  }
  if (s.ot_enabled && ot > 0 && basis > 0) {
    add("ot", `Overtime (${ot} h)`, (monthlyGross(e) / basis / Number(s.standard_hours)) * Number(s.ot_multiplier) * ot, "variable");
  }
  // Percentage earning heads use the earnings above as their base.
  const baseGross = earnings.reduce((t, l) => t + l.amount, 0);
  for (const c of heads.filter((c) => c.kind === "earning" && (c.calc === "pct_basic" || c.calc === "pct_gross"))) {
    add(`c:${c.id}`, c.name, ((c.calc === "pct_basic" ? basic : baseGross) * Number(c.value)) / 100, c.group ?? "fixed");
  }
  const gross = earnings.reduce((t, l) => t + l.amount, 0);

  const deductions: Line[] = [];
  const ded = (key: string, label: string, amount: number, loan_id?: string) => {
    if (amount > 0) deductions.push({ key, label, amount: r(amount), ...(loan_id ? { loan_id } : {}) });
  };
  if (s.pf_enabled && e.pf_applicable) ded("pf", "Provident Fund (EPF)", (Math.min(basic, Number(s.pf_wage_cap)) * Number(s.pf_rate)) / 100);
  if (s.esi_enabled && e.esi_applicable && monthlyGross(e) <= Number(s.esi_threshold))
    ded("esi", "ESI", Math.ceil((gross * Number(s.esi_rate)) / 100));
  if (s.pt_enabled) ded("pt", "Professional Tax", professionalTax(s, gross, e.gender, month));
  if (s.tds_enabled && Number(s.tds_rate) > 0) ded("tds", "Income Tax (TDS)", (gross * Number(s.tds_rate)) / 100);
  for (const c of heads.filter((c) => c.kind === "deduction")) {
    const amount = override(c) ?? (c.calc === "pct_basic" ? (basic * Number(c.value)) / 100 : c.calc === "pct_gross" ? (gross * Number(c.value)) / 100 : headValue(c));
    ded(`c:${c.id}`, c.name, amount);
  }
  // Loans / advances: the EMI due this month (already capped at the balance), whole rupees.
  for (const l of extras.loans ?? []) ded(`loan:${l.name.trim().toLowerCase()}`, l.name, l.amount, l.id);

  // Never deduct more than was earned: trim loan recoveries first, so net pay can't go negative.
  let totalDed = deductions.reduce((t, l) => t + l.amount, 0);
  for (let i = deductions.length - 1; i >= 0 && totalDed > gross; i--) {
    const l = deductions[i];
    if (!l.loan_id) continue;
    const cut = Math.min(l.amount, totalDed - gross);
    l.amount -= cut; totalDed -= cut;
    if (l.amount === 0) deductions.splice(i, 1);
  }

  return {
    employee: {
      emp_code: e.emp_code, full_name: e.full_name, designation: e.designation, department: e.department,
      designation_mr: (s.designations ?? []).find((d) => d.name === e.designation)?.name_mr || null,
      date_of_joining: e.date_of_joining, pan: e.pan, uan: e.uan, esi_number: e.esi_number,
      bank_name: e.bank_name, bank_account: e.bank_account, ifsc: e.ifsc,
    },
    attendance: {
      basis_days: basis, paid_days: paid, lop_days: lop, present, half_days: halfDays, paid_leave: paidLeave,
      absent: absent + unpaid, late_marks: lates, ot_hours: ot,
    },
    earnings, deductions, gross, total_deductions: totalDed, net_pay: Math.max(0, gross - totalDed),
  };
}
