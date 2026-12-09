export type Role = "superadmin" | "hr" | "branch" | "employee";

export interface Profile {
  id: string; role: Role; firm_id: string | null; full_name: string | null;
  branch_id: string | null; employee_id: string | null; login_id: string | null;
  /** admin access rights: null = full access, else the sections this admin can use */ access?: string[] | null;
}

export interface Firm {
  id: string; code: string; multi_branch: boolean; name: string; legal_name: string | null; industry: string | null;
  address: string | null; city: string | null; state: string | null; pincode: string | null; country: string | null;
  gstin: string | null; pan: string | null; tan: string | null; pf_code: string | null; esi_code: string | null;
  contact_name: string | null; contact_email: string | null; contact_phone: string | null;
  hr_email: string; logo_url: string | null; employee_limit: number; status: "active" | "suspended"; created_at: string;
  features?: import("./features").Features | null;
  short_name?: string | null; org_type?: "general" | "bank"; shift_wise?: boolean; language?: "en" | "en_mr"; multi_admin?: boolean;
  /** Company credit shown in the app (super admin chooses) */ branding?: "techyverve" | "snmastermind" | "none"; updated_at?: string;
}

/**
 * A named pay head the firm defines in Settings (e.g. Dearness Allowance, Insurance, LIC).
 * calc: per_employee = amount set per employee (employee_head_amounts); fixed = same for all; pct_* = percentage.
 * group: where an earning sits in the salary register (fixed pay vs variable). prorate: cut for absent days.
 */
export interface CustomComponent {
  id: string; name: string; kind: "earning" | "deduction";
  calc: "per_employee" | "fixed" | "pct_basic" | "pct_gross" | "monthly"; value: number;
  group?: "fixed" | "variable"; prorate?: boolean;
  /** Shown on the Monthly inputs page. Monthly heads: on unless false. Other heads: off unless true (the amount entered replaces the usual one that month). */ show_monthly?: boolean;
}

export const onMonthlyPage = (c: CustomComponent) => (c.calc === "monthly" ? c.show_monthly !== false : c.show_monthly === true);

export interface Loan {
  id: string; firm_id: string; employee_id: string; name: string; principal: number | null; emi: number;
  start_month: string; note: string | null; closed: boolean; created_at: string;
}

export type SlipTemplate = "classic" | "modern" | "compact";

export interface FirmSettings {
  firm_id: string;
  weekly_offs: number[]; shift_start: string; shift_end: string; late_grace_minutes: number;
  lates_per_half_day: number; /** every: each N lates = half day; after: first N free, then each late = half day */ late_mode?: "every" | "after"; half_day_min_hours: number; unmarked_as: "absent" | "present"; paid_leaves_per_month: number;
  lop_basis: "calendar" | "working" | "fixed30"; ot_enabled: boolean; ot_multiplier: number; standard_hours: number;
  pf_enabled: boolean; pf_rate: number; pf_wage_cap: number;
  esi_enabled: boolean; esi_rate: number; esi_threshold: number;
  pt_enabled: boolean; pt_amount: number; pt_threshold: number;
  /** Optional slabs; when present they replace the flat amount/threshold. */
  pt_slabs?: PtSlab[] | null;
  shifts?: Shift[] | null;
  /** mid-shift verification (feature "mid_verify"): time for the firm, and how many minutes the window stays open */
  mid_check_time?: string | null; /** default "second half starts at" for staff without a shift */ second_half_time?: string | null; mid_check_window?: number | null; mid_check_since?: string | null;
  /** missed verification in payroll: only record it, half day, or absent */ mid_missed_rule?: "none" | "half_day" | "absent" | "count";
  /** with mid_missed_rule "count": every this many missed verifications in a month = one half-day cut */ mid_missed_per_half_day?: number;
  leave_policy?: LeavePolicy | null;
  /** when set, employees choose one of these types; the simple leave_policy pool is not used */ leave_types?: LeaveType[] | null;
  /** designation (grade) master: employees pick from this list */ designations?: Designation[] | null;
  travel_slabs?: TravelSlab[] | null;
  tds_enabled: boolean; tds_rate: number;
  custom_components: CustomComponent[];
  slip_template: SlipTemplate; slip_accent: string; slip_show_bank: boolean; slip_show_attendance: boolean;
  slip_show_logo: boolean; slip_amount_in_words: boolean; slip_footer: string; slip_firm_name?: string | null;
}

export interface Employee {
  id: string; firm_id: string; emp_code: string; full_name: string; email: string | null; phone: string | null;
  /** marked present automatically with the shift timing (staff who can't scan, e.g. kitchen) */ auto_attendance?: boolean;
  designation: string | null; department: string | null; date_of_joining: string | null; date_of_exit: string | null;
  pan: string | null; uan: string | null; esi_number: string | null;
  bank_name: string | null; bank_account: string | null; ifsc: string | null;
  basic: number; hra: number; conveyance: number; special_allowance: number; other_allowance: number;
  pf_applicable: boolean; esi_applicable: boolean; status: "active" | "inactive"; branch_id: string | null;
  shift_id?: string | null; name_mr?: string | null;
  travel_from?: string | null; travel_km?: number | null; travel_rate?: number | null; cash_rate?: number | null;
  gender?: "M" | "F" | "O" | "" | null; date_of_birth?: string | null; address?: string | null; qualification?: string | null;
  work_type?: "permanent" | "probation" | "temporary" | "" | null; probation_end?: string | null;
}

export interface Branch {
  id: string; firm_id: string; name: string; address: string | null; created_at: string;
  lat: number | null; lng: number | null; radius_m: number;
  code?: string | null; phone?: string | null; opened_on?: string | null;
}

export type AttStatus = "present" | "absent" | "half_day" | "paid_leave" | "unpaid_leave" | "holiday" | "week_off";

export interface Attendance {
  id?: string; firm_id: string; employee_id: string; date: string; status: AttStatus;
  check_in: string | null; check_out: string | null; is_late: boolean; ot_hours: number; note: string | null;
  in_lat?: number | null; in_lng?: number | null; in_acc?: number | null;
  out_lat?: number | null; out_lng?: number | null; out_acc?: number | null;
  mid_at?: string | null; /** ticked by the admin, not scanned */ mid_by_admin?: boolean; mid_lat?: number | null; mid_lng?: number | null; mid_acc?: number | null;
}

export interface Holiday { id: string; firm_id: string; date: string; name: string }

export interface PayrollRun {
  id: string; firm_id: string; month: string; status: "draft" | "finalized";
  total_gross: number; total_net: number; employee_count: number; finalized_at: string | null; created_at: string;
}

/**
 * One payslip line. key identifies the column in the salary register (basic, hra, pf, c:<head id>, loan:<name>…);
 * group places earnings under fixed or variable pay; loan_id links a deduction to the loan it recovers.
 * Older payslips may lack key/group; the register derives them from the label.
 */
export interface Line { label: string; amount: number; key?: string; group?: "fixed" | "variable"; loan_id?: string }

export interface Designation { code: number; name: string; name_mr?: string | null }

export interface SlipSnapshot {
  employee: Pick<Employee, "emp_code" | "full_name" | "designation" | "department" | "date_of_joining" | "pan" | "uan" | "esi_number" | "bank_name" | "bank_account" | "ifsc"> & { designation_mr?: string | null };
  attendance: { basis_days: number; paid_days: number; lop_days: number; present: number; half_days: number; paid_leave: number; absent: number; late_marks: number; ot_hours: number };
  earnings: Line[]; deductions: Line[];
  gross: number; total_deductions: number; net_pay: number;
}

export interface Payslip {
  id: string; run_id: string; firm_id: string; employee_id: string; month: string;
  snapshot: SlipSnapshot; gross: number; total_deductions: number; net_pay: number;
}

export type PtSlab = { gender: "M" | "F" | "all"; from: number; to: number | null; amount: number; /** February amount when it differs (Maharashtra: 300) */ feb?: number | null };

export type Shift = { id: string; name: string; start: string; end: string; grace: number; /** mid-shift verification time, "15:00" (empty = none for this shift) */ verify?: string | null; /** minutes the verification stays open */ window?: number | null; /** unpaid break, e.g. 12:00–15:00 */ break_start?: string | null; break_end?: string | null; /** "13:00": first-half leave staff come by then; arriving after it = first half absent, leaving before it = second half absent */ second_half?: string | null; /** staff scan only to check in; check-out is added automatically at the shift end */ single_scan?: boolean };

export type LeaveRule = { mode: "monthly" | "yearly"; days: number };
/** Paid leave per employee type. year_start: 1 = January, 4 = April (yearly quotas reset then). */
/** A leave type set by the firm admin (Casual leave / CL …): paid or unpaid, with a quota per leave year, per month, or none. */
export type LeaveType = { id: string; name: string; /** Marathi name (English + Marathi firms) */ name_mr?: string | null; code: string; paid: boolean; quota: "yearly" | "monthly" | "none"; days: number;
  /** who can use it (older types used permanent_only) */ for?: "all" | "permanent" | "probation"; permanent_only?: boolean };
export type LeavePolicy = { year_start?: 1 | 4; permanent?: LeaveRule; probation?: LeaveRule };

/** Travel allowance rate per km by one-way distance in km. */
export type TravelSlab = { from: number; to: number | null; rate: number };
