import { whoOf } from "../../lib/leave";
import { hasFeature } from "../../lib/features";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { CalendarDays, Download, LogOut, Plus, Save, Trash2 } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import type { CustomComponent, Designation, FirmSettings, Holiday, LeaveType, PtSlab, Shift, SlipTemplate } from "../../lib/types";
import { Button, cx, Empty, Field, IconButton, PageHeader, Skeleton, Switch, Tabs, useToast } from "../../components/ui";
import { useSettings, invalidate } from "../../lib/hooks";
import { accessSummary, canAccess } from "../../lib/access";
import { APP_VERSION, IS_TESTING } from "../../lib/version";
import AccessModal from "../../components/AccessModal";
import { firmUsers } from "../../lib/supabase";
import { Loans, PayHeads } from "./PayHeadsLoans";
import Payslip, { SAMPLE_SLIP } from "../../components/Payslip";
import LogoUpload from "../../components/LogoUpload";
import { dateLabel, firstOfMonth, today } from "../../lib/format";

type Tab = "attendance" | "deductions" | "components" | "designations" | "loans" | "payslip" | "holidays" | "account";
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const ACCENTS = ["#7b1e3a", "#081026", "#4b5bfc", "#12805c", "#b45309", "#5e1630"];

function Card({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="card p-5 sm:p-6">
      <h2 className="text-[16px] font-medium">{title}</h2>
      {description && <p className="mt-0.5 text-[13px] text-ink-3">{description}</p>}
      <div className="mt-5">{children}</div>
    </section>
  );
}

export default function Settings() {
  const [params, setParams] = useSearchParams();
  const { settings, setSettings } = useSettings();
  const { firm: myFirm, profile, session, signOut } = useAuth();
  const mayEdit = canAccess(profile, "settings"); // a limited admin without Settings sees only the Account tab
  const tab = mayEdit ? (params.get("tab") as Tab) || "attendance" : "account";
  const [saved, setSaved] = useState<FirmSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  useEffect(() => { if (settings && !saved) setSaved(settings); }, [settings, saved]);
  const dirty = settings && saved && JSON.stringify(settings) !== JSON.stringify(saved);

  const s = settings!;
  const up = (patch: Partial<FirmSettings>) => setSettings({ ...s, ...patch });
  const num = (k: keyof FirmSettings) => ({
    value: String(s[k] ?? ""), type: "number", className: "input num",
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => up({ [k]: e.target.value === "" ? 0 : Number(e.target.value) } as Partial<FirmSettings>),
  });

  async function save() {
    setBusy(true);
    const { firm_id, ...rest } = s;
    // A renamed designation (same code, new name) is changed on every employee who has it.
    const renames = (s.designations ?? []).map((d) => ({ to: d.name.trim(), from: (saved?.designations ?? []).find((o) => o.code === d.code)?.name?.trim() }))
      .filter((r) => r.from && r.to && r.from !== r.to);
    for (const r of renames) {
      const { error } = await supabase.from("employees").update({ designation: r.to }).eq("firm_id", firm_id).eq("designation", r.from!);
      if (error) { setBusy(false); return toast("error", `Couldn't rename "${r.from}": ${error.message}`); }
    }
    if (renames.length) invalidate("employees");
    const { data, error } = await supabase.from("firm_settings").update({ ...rest, updated_at: new Date().toISOString() }).eq("firm_id", firm_id).select("firm_id");
    setBusy(false);
    if (error) return toast("error", error.message);
    if (!data?.length) return toast("error", "Not saved: your admin login doesn't have access to Settings.");
    invalidate("settings"); setSaved(s); toast("ok", "Settings saved. New rules apply to the next payroll you generate.");
  }

  if (!settings) return <Skeleton className="h-96" />;

  return (
    <>
      <PageHeader title="Settings" subtitle="Attendance rules, deductions and payslip format for your firm."
        actions={tab !== "holidays" && tab !== "loans" && tab !== "account" && <Button icon={<Save className="size-4" />} loading={busy} disabled={!dirty} onClick={save}>{dirty ? "Save changes" : "Saved"}</Button>} />
      <Tabs value={tab} onChange={(t) => setParams({ tab: t })} items={!mayEdit ? [{ value: "account", label: "Account" }] : [
        { value: "attendance", label: "Attendance rules" }, { value: "deductions", label: "Salary & deductions" },
        { value: "components", label: "Pay heads" }, { value: "designations", label: "Designations" }, { value: "loans", label: "Loans & advances" }, { value: "payslip", label: "Logo & payslip" }, { value: "holidays", label: "Holidays" },
        { value: "account", label: "Account" },
      ]} />

      <div className="mt-5 space-y-4">
        {tab === "account" && (
          <Card title="Your account" description="The login you're signed in with on this device.">
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex size-12 items-center justify-center rounded-full bg-wine-50 text-[15px] font-semibold text-wine-700">{(profile?.full_name || session?.user.email || "A").trim().slice(0, 1).toUpperCase()}</div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[15px] font-medium">{profile?.full_name || "Firm admin"}</div>
                <div className="truncate text-[13px] text-ink-3">{profile?.login_id || session?.user.email}</div>
                <div className="text-[12px] text-ink-3">Firm admin · {myFirm?.short_name || myFirm?.name}</div>
              </div>
              <Button variant="secondary" icon={<LogOut className="size-4" />} onClick={signOut}>Sign out</Button>
            </div>
            <p className="mt-3 text-[12px] text-ink-4">Payverve {APP_VERSION}{IS_TESTING ? " · test site" : ""}</p>
            {profile?.access && <p className="mt-3 text-[13px] text-ink-3">Your access: Dashboard{profile.access.length ? ", " + accessSummary(profile.access) : ""}.</p>}
          </Card>
        )}
        {tab === "account" && mayEdit && <SignOutPassword />}
        {tab === "account" && myFirm?.multi_admin && <AdminAccess />}
        {tab === "attendance" && (<>
          <Card title="Working week" description="Weekly offs are paid and never counted as absence.">
            <div className="flex flex-wrap gap-2" role="group" aria-label="Weekly off days">
              {DAYS.map((d, i) => {
                const on = s.weekly_offs.includes(i);
                return <button key={d} type="button" aria-pressed={on} onClick={() => up({ weekly_offs: on ? s.weekly_offs.filter((x) => x !== i) : [...s.weekly_offs, i].sort() })}
                  className={cx("h-10 w-14 rounded-lg text-[13px] font-medium ring-1 transition-colors cursor-pointer", on ? "bg-wine-700 text-white ring-wine-700" : "bg-white text-ink-2 ring-line hover:ring-ink-4")}>{d}</button>;
              })}
            </div>
            <p className="mt-2 text-[12px] text-ink-3">Selected days are weekly offs.</p>
          </Card>
          {myFirm?.shift_wise ? (
            <Card title="Shifts" description="Each shift has its own times. Give each employee a shift in Employees; anyone without a shift follows the first shift.">
              <ShiftsEditor s={s} up={up} verifyOn={hasFeature(myFirm, "mid_verify")} />
            </Card>
          ) : (
            <Card title="Shift timing">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <Field label="Shift start"><input type="time" className="input" value={s.shift_start.slice(0, 5)} onChange={(e) => up({ shift_start: e.target.value })} /></Field>
                <Field label="Shift end"><input type="time" className="input" value={s.shift_end.slice(0, 5)} onChange={(e) => up({ shift_end: e.target.value })} /></Field>
                <Field label="Late grace (minutes)" hint="Check-in after start + grace is late"><input min={0} {...num("late_grace_minutes")} /></Field>
                <Field label="Second half starts at" hint="Empty = off. After it: first half absent; leaving before: second half absent"><input type="time" className="input" value={(s.second_half_time ?? "").slice(0, 5)} onChange={(e) => up({ second_half_time: e.target.value || null })} /></Field>
              </div>
              {hasFeature(myFirm, "mid_verify") && (
                <div className="mt-4 grid gap-4 border-t border-line pt-4 sm:grid-cols-2 lg:grid-cols-4">
                  <Field label="Mid-shift verification">
                    <div className="flex items-center gap-2">
                      <label className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap text-[13px]"><input type="checkbox" className="size-4 accent-[#8a2546]" checked={!!s.mid_check_time} onChange={(e) => up({ mid_check_time: e.target.checked ? midOf(s.shift_start.slice(0, 5), s.shift_end.slice(0, 5)) : null, ...(e.target.checked && !s.mid_check_since ? { mid_check_since: today() } : {}) })} />Verify at</label>
                      <input type="time" className="input" disabled={!s.mid_check_time} value={(s.mid_check_time ?? "").slice(0, 5)} onChange={(e) => e.target.value && up({ mid_check_time: e.target.value })} />
                    </div>
                  </Field>
                  <Field label="Verification window (minutes)" hint="How long the scan stays open"><input type="number" className="input num" min={5} max={240} value={s.mid_check_window ?? 30} onChange={(e) => up({ mid_check_window: Math.min(240, Math.max(5, Number(e.target.value) || 30)) })} /></Field>
                </div>
              )}
            </Card>
          )}
          {!myFirm?.shift_wise && hasFeature(myFirm, "roster") && (
            <Card title="Rota shifts" description="Shifts used in the Weekly roster (e.g. Morning 8–2, Afternoon 2–8, Cashier 8–6 with a 12–3 break). Staff not on the roster keep the shift timing above.">
              <ShiftsEditor s={s} up={up} verifyOn={hasFeature(myFirm, "mid_verify")} syncDefault={false} />
            </Card>
          )}
          <Card title="Late & half-day rules" description={myFirm?.shift_wise ? "Same for every shift." : undefined}>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Late rule">
                <select className="input" value={s.late_mode ?? "every"} onChange={(e) => up({ late_mode: e.target.value as FirmSettings["late_mode"] })}>
                  <option value="every">Every few lates = half day</option>
                  <option value="after">Some lates allowed, then each late = half day</option>
                </select>
              </Field>
              <Field label={s.late_mode === "after" ? "Late marks allowed per month" : "Late marks per half-day cut"}
                hint={s.late_mode === "after" ? `${s.lates_per_half_day || 0} allowed; late no. ${(s.lates_per_half_day || 0) + 1} onwards = half day each` : "0 disables the late penalty"}>
                <input min={0} {...num("lates_per_half_day")} />
              </Field>
              <Field label="Minimum hours for a full day" hint="QR check-out before this counts as a half day"><input min={0} max={24} step={0.5} {...num("half_day_min_hours")} /></Field>
              {hasFeature(myFirm, "mid_verify") && (
                <Field label="Missed mid-shift verification" hint="Applied when payroll is calculated">
                  <select className="input" value={s.mid_missed_rule ?? "none"} onChange={(e) => up({ mid_missed_rule: e.target.value as FirmSettings["mid_missed_rule"] })}>
                    <option value="none">Only record it (no pay cut)</option>
                    <option value="half_day">Count the day as a half day</option>
                    <option value="absent">Count the day as absent</option>
                    <option value="count">Half-day cut after a number of misses</option>
                  </select>
                </Field>
              )}
              {hasFeature(myFirm, "mid_verify") && s.mid_missed_rule === "count" && (
                <Field label="Missed verifications per half-day cut" hint="In a month. 3 = every 3rd miss cuts half a day">
                  <input className="input num" type="number" min={1} max={31} value={s.mid_missed_per_half_day ?? 3} onChange={(e) => up({ mid_missed_per_half_day: Math.min(31, Math.max(1, Math.floor(Number(e.target.value) || 1))) })} />
                </Field>
              )}
            </div>
          </Card>
          <Card title="Leave" description="How leave works for your employees."><LeaveSettings s={s} up={up} /></Card>
          <Card title="Unmarked days">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Treat unmarked working days as">
                <select className="input" value={s.unmarked_as} onChange={(e) => up({ unmarked_as: e.target.value as FirmSettings["unmarked_as"] })}>
                  <option value="absent">Absent (loss of pay)</option><option value="present">Present (paid)</option>
                </select>
              </Field>
            </div>
          </Card>
        </>)}

        {tab === "deductions" && (<>
          <Card title="Salary calculation" description="How loss-of-pay (LOP) is calculated from attendance.">
            <div className="grid gap-3 sm:grid-cols-3">
              {([["working", "Working days", "Salary ÷ working days in month (excludes weekly offs & holidays)"],
                ["calendar", "Calendar days", "Salary ÷ total days in month"], ["fixed30", "Fixed 30 days", "Salary ÷ 30 for every month"]] as const).map(([v, t, d]) => (
                <button key={v} type="button" onClick={() => up({ lop_basis: v })} aria-pressed={s.lop_basis === v}
                  className={cx("rounded-xl p-4 text-left ring-1 transition-colors cursor-pointer", s.lop_basis === v ? "bg-wine-50 ring-2 ring-wine-600" : "bg-white ring-line hover:ring-ink-4")}>
                  <div className="font-medium">{t}</div><div className="mt-1 text-[12px] text-ink-3">{d}</div>
                </button>
              ))}
            </div>
            <div className="mt-4 divide-y divide-line border-t border-line">
              <Switch label="Pay overtime" description="Hourly rate × multiplier for overtime hours marked in attendance" checked={s.ot_enabled} onChange={(v) => up({ ot_enabled: v })} />
            </div>
            {s.ot_enabled && <div className="grid gap-4 sm:grid-cols-2"><Field label="OT multiplier"><input step={0.1} min={1} {...num("ot_multiplier")} /></Field><Field label="Standard hours per day"><input step={0.5} min={1} {...num("standard_hours")} /></Field></div>}
          </Card>
          <Card title="Statutory deductions">
            <div className="divide-y divide-line">
              <div className="pb-4">
                <Switch label="Provident Fund (EPF)" description="Employee share on basic, capped at the wage ceiling" checked={s.pf_enabled} onChange={(v) => up({ pf_enabled: v })} />
                {s.pf_enabled && <div className="grid gap-4 sm:grid-cols-2"><Field label="PF rate (%)"><input step={0.01} {...num("pf_rate")} /></Field><Field label="PF wage ceiling (₹)"><input {...num("pf_wage_cap")} /></Field></div>}
              </div>
              <div className="py-4">
                <Switch label="ESI" description="Employee share on gross, when monthly gross is at or below the threshold" checked={s.esi_enabled} onChange={(v) => up({ esi_enabled: v })} />
                {s.esi_enabled && <div className="grid gap-4 sm:grid-cols-2"><Field label="ESI rate (%)"><input step={0.01} {...num("esi_rate")} /></Field><Field label="Gross threshold (₹)"><input {...num("esi_threshold")} /></Field></div>}
              </div>
              <div className="py-4">
                <Switch label="Professional Tax" description={(s.pt_slabs ?? []).length ? "By slab of monthly gross, separately for men and women" : "Flat monthly amount when gross exceeds the threshold"} checked={s.pt_enabled} onChange={(v) => up({ pt_enabled: v })} />
                {s.pt_enabled && <PtRules s={s} up={up} num={num} />}
              </div>
              <div className="pt-4">
                <Switch label="Income tax (TDS)" description="Flat percentage of gross withheld each month" checked={s.tds_enabled} onChange={(v) => up({ tds_enabled: v })} />
                {s.tds_enabled && <div className="grid gap-4 sm:grid-cols-2"><Field label="TDS rate (%)"><input step={0.1} {...num("tds_rate")} /></Field></div>}
              </div>
            </div>
          </Card>
        </>)}

        {tab === "components" && <PayHeads items={s.custom_components} onChange={(c) => up({ custom_components: c })} />}
        {tab === "designations" && <Designations s={s} up={up} />}
        {tab === "loans" && <Loans />}

        {tab === "payslip" && <PayslipSettings s={s} up={up} />}

        {tab === "holidays" && <Holidays />}
      </div>
    </>
  );
}

function PayslipSettings({ s, up }: { s: FirmSettings; up: (p: Partial<FirmSettings>) => void }) {
  const { firm } = useAuth();
  const templates: { v: SlipTemplate; t: string; d: string }[] = [
    { v: "classic", t: "Classic", d: "Formal bordered table" }, { v: "modern", t: "Modern", d: "Gradient header, cards" }, { v: "compact", t: "Compact", d: "Minimal, half page" },
  ];
  return (
    <div className="grid gap-4 xl:grid-cols-[380px_1fr]">
      <div className="space-y-4">
        <Card title="Template">
          <div className="grid gap-2">
            {templates.map((t) => (
              <button key={t.v} type="button" aria-pressed={s.slip_template === t.v} onClick={() => up({ slip_template: t.v })}
                className={cx("flex items-center justify-between rounded-xl p-3.5 text-left ring-1 cursor-pointer transition-colors", s.slip_template === t.v ? "bg-wine-50 ring-2 ring-wine-600" : "ring-line hover:ring-ink-4")}>
                <div><div className="font-medium">{t.t}</div><div className="text-[12px] text-ink-3">{t.d}</div></div>
                <span className={cx("size-4 rounded-full ring-2", s.slip_template === t.v ? "bg-wine-700 ring-wine-200" : "ring-line")} />
              </button>
            ))}
          </div>
        </Card>
        <Card title="Company logo · all PDFs"><LogoUpload onChange={(l) => l && up({ slip_show_logo: true })} /></Card>
        <Card title="Name on payslip">
          <Field label="Firm name printed on payslips" hint={`Any language, e.g. Marathi. Leave empty to use “${firm?.legal_name || firm?.name || "the firm name"}”. Only payslips change; the app and register keep the usual name.`}>
            <input className="input" maxLength={150} lang="mr" value={s.slip_firm_name ?? ""} placeholder={firm?.legal_name || firm?.name || ""}
              onChange={(e) => up({ slip_firm_name: e.target.value.trim() ? e.target.value : null })} />
          </Field>
        </Card>
        <Card title="Brand colour">
          <div className="flex flex-wrap items-center gap-2">
            {ACCENTS.map((c) => <button key={c} type="button" aria-label={`Accent ${c}`} aria-pressed={s.slip_accent === c} onClick={() => up({ slip_accent: c })}
              className={cx("size-9 rounded-full cursor-pointer ring-offset-2 transition", s.slip_accent === c && "ring-2 ring-ink")} style={{ background: c }} />)}
            <label className="ml-1 inline-flex items-center gap-2 text-[13px] text-ink-3">Custom<input type="color" aria-label="Custom accent colour" value={s.slip_accent} onChange={(e) => up({ slip_accent: e.target.value })} className="h-9 w-12 cursor-pointer rounded border border-line" /></label>
          </div>
        </Card>
        <Card title="Show on payslip">
          <div className="divide-y divide-line -mt-3">
            <Switch label="Show logo on PDFs" checked={s.slip_show_logo} onChange={(v) => up({ slip_show_logo: v })} />
            <Switch label="Bank details" checked={s.slip_show_bank} onChange={(v) => up({ slip_show_bank: v })} />
            <Switch label="Attendance summary" checked={s.slip_show_attendance} onChange={(v) => up({ slip_show_attendance: v })} />
            <Switch label="Net pay in words" checked={s.slip_amount_in_words} onChange={(v) => up({ slip_amount_in_words: v })} />
          </div>
          <Field label="Footer note" className="mt-3"><textarea className="input min-h-[72px] py-2" value={s.slip_footer} onChange={(e) => up({ slip_footer: e.target.value })} /></Field>
        </Card>
      </div>
      <div className="card p-5 xl:sticky xl:top-6 self-start">
        <div className="mb-4 flex items-center justify-between"><h2 className="text-[16px] font-medium">Live preview</h2><span className="text-[12px] text-ink-3">Sample data</span></div>
        <div className="overflow-x-auto rounded-xl bg-canvas p-4 sm:p-6"><div className="min-w-[640px]">{firm && <Payslip firm={firm} opts={s} month={firstOfMonth()} slip={SAMPLE_SLIP} />}</div></div>
      </div>
    </div>
  );
}

function Holidays() {
  const { firm } = useAuth();
  const toast = useToast();
  const [list, setList] = useState<Holiday[] | null>(null);
  const [date, setDate] = useState("");
  const [name, setName] = useState("");
  const year = new Date().getFullYear();

  const load = () => supabase.from("holidays").select("*").gte("date", `${year}-01-01`).order("date").then(({ data }) => setList(data ?? []));
  useEffect(() => { load(); }, []);

  async function add(e: FormEvent) {
    e.preventDefault();
    const { error } = await supabase.from("holidays").insert({ firm_id: firm!.id, date, name });
    if (error) return toast("error", error.code === "23505" ? "A holiday already exists on that date." : error.message);
    setDate(""); setName(""); load(); toast("ok", "Holiday added");
  }
  async function remove(id: string) {
    const { error } = await supabase.from("holidays").delete().eq("id", id);
    if (error) return toast("error", error.message);
    load();
  }

  return (
    <Card title={`Holiday calendar (${year} onward)`} description="Holidays are paid days and are excluded from working-day LOP calculations.">
      <div className="mb-4 flex justify-end"><Button size="sm" variant="secondary" icon={<Download className="size-4" />} onClick={() => window.open(`/print/holidays/${year}?print=1`, "_blank")}>Download holiday list {year} (PDF)</Button></div>
      <form onSubmit={add} className="grid gap-3 sm:grid-cols-[180px_1fr_auto] sm:items-end">
        <Field label="Date"><input className="input" type="date" required value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Holiday name"><input className="input" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Diwali" /></Field>
        <Button type="submit" icon={<Plus className="size-4" />}>Add</Button>
      </form>
      <div className="mt-5">
        {list === null ? <Skeleton className="h-24" /> : list.length === 0 ? <Empty icon={<CalendarDays className="size-6" />} title="No holidays yet" body="Add your firm's public holidays for the year." /> : (
          <ul className="divide-y divide-line rounded-xl border border-line">
            {list.map((h) => (
              <li key={h.id} className="flex items-center justify-between px-4 py-2.5">
                <div><span className="font-medium">{h.name}</span><span className="ml-3 text-ink-3">{dateLabel(h.date)}</span></div>
                <IconButton label={`Delete ${h.name}`} className="hover:text-bad" onClick={() => remove(h.id)}><Trash2 className="size-4" /></IconButton>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

const MH_SLABS: PtSlab[] = [
  { gender: "M", from: 0, to: 7500, amount: 0 }, { gender: "M", from: 7501, to: 10000, amount: 175 }, { gender: "M", from: 10001, to: null, amount: 200, feb: 300 },
  { gender: "F", from: 0, to: 25000, amount: 0 }, { gender: "F", from: 25001, to: null, amount: 200, feb: 300 },
];

/** Professional tax: a flat rule, or slabs by monthly gross for men and women (e.g. Maharashtra). */
function PtRules({ s, up, num }: { s: FirmSettings; up: (p: Partial<FirmSettings>) => void; num: (k: keyof FirmSettings) => object }) {
  const slabs = s.pt_slabs ?? [];
  const set = (i: number, p: Partial<PtSlab>) => up({ pt_slabs: slabs.map((x, j) => (j === i ? { ...x, ...p } : x)) });
  const n = (v: string) => (v === "" ? 0 : Number(v));
  return (
    <div className="space-y-3">
      <div className="inline-flex rounded-lg bg-canvas p-0.5 ring-1 ring-line">
        {[["flat", "Flat amount"], ["slabs", "Slabs (men / women)"]].map(([k, l]) => {
          const on = (k === "slabs") === slabs.length > 0;
          return <button key={k} type="button" aria-pressed={on} onClick={() => up({ pt_slabs: k === "slabs" ? (slabs.length ? slabs : MH_SLABS) : [] })}
            className={cx("h-8 cursor-pointer rounded-md px-3 text-[13px] font-medium transition-colors", on ? "bg-white text-ink shadow-sm" : "text-ink-3 hover:text-ink")}>{l}</button>;
        })}
      </div>
      {!slabs.length ? (
        <div className="grid gap-4 sm:grid-cols-2"><Field label="PT amount (₹)"><input {...num("pt_amount")} /></Field><Field label="Applies above gross (₹)"><input {...num("pt_threshold")} /></Field></div>
      ) : (
        <div className="overflow-x-auto rounded-xl ring-1 ring-line">
          <table className="w-full text-[13px]">
            <thead><tr><th className="th">For</th><th className="th">Gross from (₹)</th><th className="th">Gross up to (₹)</th><th className="th">PT per month (₹)</th><th className="th">February (₹)</th><th className="th w-10" /></tr></thead>
            <tbody>{slabs.map((x, i) => (
              <tr key={i}>
                <td className="td"><select className="input h-9" value={x.gender} onChange={(e) => set(i, { gender: e.target.value as PtSlab["gender"] })}><option value="M">Men</option><option value="F">Women</option><option value="all">Everyone</option></select></td>
                <td className="td"><input className="input num h-9" type="number" min={0} value={x.from} onChange={(e) => set(i, { from: n(e.target.value) })} /></td>
                <td className="td"><input className="input num h-9" type="number" min={0} placeholder="No limit" value={x.to ?? ""} onChange={(e) => set(i, { to: e.target.value === "" ? null : Number(e.target.value) })} /></td>
                <td className="td"><input className="input num h-9" type="number" min={0} value={x.amount} onChange={(e) => set(i, { amount: n(e.target.value) })} /></td>
                <td className="td"><input className="input num h-9" type="number" min={0} placeholder="Same" aria-label="February amount" value={x.feb ?? ""} onChange={(e) => set(i, { feb: e.target.value === "" ? null : Number(e.target.value) })} /></td>
                <td className="td"><IconButton label="Remove slab" onClick={() => up({ pt_slabs: slabs.filter((_, j) => j !== i) })}><Trash2 className="size-4" /></IconButton></td>
              </tr>
            ))}</tbody>
          </table>
          <div className="flex flex-wrap gap-2 border-t border-line p-3">
            <Button size="sm" variant="secondary" icon={<Plus className="size-4" />} onClick={() => up({ pt_slabs: [...slabs, { gender: "M", from: 0, to: null, amount: 0 }] })}>Add slab</Button>
            <Button size="sm" variant="ghost" onClick={() => up({ pt_slabs: MH_SLABS })}>Use Maharashtra slabs</Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Shift list for shift-wise clients: name, start, end, late grace. */
/** Middle of a shift ("09:00"–"17:00" → "13:00"), suggested when verification is ticked. */
function midOf(start: string, end: string) {
  const m = (t: string) => { const [h, mi] = (t || "00:00").split(":").map(Number); return h * 60 + mi; };
  let a = m(start), b = m(end); if (b <= a) b += 1440;
  const x = Math.round((a + (b - a) / 2) / 30) * 30 % 1440;
  return `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`;
}

function ShiftsEditor({ s, up, verifyOn, syncDefault = true }: { s: FirmSettings; up: (p: Partial<FirmSettings>) => void; verifyOn?: boolean; syncDefault?: boolean }) {
  const shifts = s.shifts ?? [];
  // The first shift is the default: the firm-wide times follow it, for employees without a shift.
  const commit = (next: Shift[]) => {
    const d = syncDefault ? next[0] : undefined;
    up({
      shifts: next,
      ...(d ? { shift_start: d.start, shift_end: d.end, late_grace_minutes: d.grace, mid_check_time: d.verify || null, mid_check_window: d.window ?? 30, second_half_time: d.second_half || null } : {}),
      ...(next.some((x) => x.verify) && !s.mid_check_since ? { mid_check_since: today() } : {}),
    });
  };
  const set = (i: number, p: Partial<Shift>) => commit(shifts.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const add = () => commit([...shifts, { id: crypto.randomUUID().slice(0, 8), name: shifts.length ? `Shift ${shifts.length + 1}` : "General", start: s.shift_start.slice(0, 5), end: s.shift_end.slice(0, 5), grace: s.late_grace_minutes, verify: null, window: 30 }]);
  return (
    <div className="space-y-3">
      {shifts.length === 0 && <p className="text-[13px] text-ink-3">No shifts yet. Add your first shift, e.g. Morning 07:00–15:00 or General 09:30–18:30.</p>}
      {shifts.length > 0 && (
        <div className="overflow-x-auto rounded-xl ring-1 ring-line">
          <table className="w-full text-[13px]">
            <thead><tr>
              <th className="th">Shift name</th><th className="th">Start</th><th className="th">End</th><th className="th">Break (unpaid)</th><th className="th">Late grace (min)</th><th className="th">Second half from</th><th className="th">Single scan</th>
              {verifyOn && <><th className="th">Mid-shift verification</th><th className="th">Window (min)</th></>}<th className="th w-10" />
            </tr></thead>
            <tbody>{shifts.map((x, i) => (
              <tr key={x.id}>
                <td className="td"><div className="flex items-center gap-2"><input className="input h-9 min-w-[110px]" value={x.name} onChange={(e) => set(i, { name: e.target.value })} />{i === 0 && syncDefault && <span className="whitespace-nowrap rounded-full bg-wine-50 px-2 py-0.5 text-[11px] font-medium text-wine-700">Default</span>}</div></td>
                <td className="td"><input className="input h-9" type="time" value={x.start} onChange={(e) => set(i, { start: e.target.value })} /></td>
                <td className="td"><input className="input h-9" type="time" value={x.end} onChange={(e) => set(i, { end: e.target.value })} /></td>
                <td className="td"><div className="flex items-center gap-1"><input className="input h-9 w-[110px]" type="time" aria-label={`Break start for ${x.name}`} value={x.break_start ?? ""} onChange={(e) => set(i, { break_start: e.target.value || null })} /><span className="text-ink-4">–</span><input className="input h-9 w-[110px]" type="time" aria-label={`Break end for ${x.name}`} value={x.break_end ?? ""} onChange={(e) => set(i, { break_end: e.target.value || null })} /></div></td>
                <td className="td"><input className="input num h-9 w-20" type="number" min={0} value={x.grace} onChange={(e) => set(i, { grace: Number(e.target.value) || 0 })} /></td>
                <td className="td"><input className="input h-9 w-[110px]" type="time" aria-label={`Second half start for ${x.name}`} value={x.second_half ?? ""} onChange={(e) => set(i, { second_half: e.target.value || null })} /></td>
                <td className="td"><label className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap text-[12px]"><input type="checkbox" className="size-4 accent-[#8a2546]" aria-label={`Single scan for ${x.name}`} checked={!!x.single_scan} onChange={(e) => set(i, { single_scan: e.target.checked || undefined })} />Auto check-out</label></td>
                {verifyOn && <>
                  <td className="td"><div className="flex items-center gap-2">
                    <label className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap text-[12px]"><input type="checkbox" className="size-4 accent-[#8a2546]" aria-label={`Mid-shift verification for ${x.name}`} checked={!!x.verify} onChange={(e) => set(i, { verify: e.target.checked ? midOf(x.start, x.end) : null })} />Verify at</label>
                    <input className="input h-9 w-[110px]" type="time" aria-label={`Verification time for ${x.name}`} disabled={!x.verify} value={x.verify ?? ""} onChange={(e) => set(i, { verify: e.target.value || midOf(x.start, x.end) })} />
                  </div></td>
                  <td className="td"><input className="input num h-9 w-20" type="number" min={5} max={240} aria-label={`Verification window for ${x.name}`} disabled={!x.verify} value={x.window ?? 30} onChange={(e) => set(i, { window: Math.min(240, Math.max(5, Number(e.target.value) || 30)) })} /></td>
                </>}
                <td className="td"><IconButton label="Remove shift" onClick={() => commit(shifts.filter((_, j) => j !== i))}><Trash2 className="size-4" /></IconButton></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {shifts.length > 0 && <p className="text-[12px] text-ink-3">Second half from (e.g. 13:00): staff on first-half leave must scan in by this time + grace. Without leave, coming at or after it = first half absent (half day, no late mark); leaving before it = second half absent (half day, no missed verification). Leave empty to switch off.</p>}
      {shifts.length > 0 && <p className="text-[12px] text-ink-3">Single scan: staff on that shift scan only once to check in; check-out is added automatically at the shift end time. Late marks and mid-shift verification still apply.</p>}
      {verifyOn && shifts.length > 0 && <p className="text-[12px] text-ink-3">Untick "Verify at" for a shift that doesn't need the mid-shift scan. Ticking it suggests the middle of the shift; change it if you like.</p>}
      <Button size="sm" variant="secondary" icon={<Plus className="size-4" />} onClick={add}>Add shift</Button>
    </div>
  );
}

const DEFAULT_TYPES: LeaveType[] = [
  { id: "cl", name: "Casual leave", name_mr: "किरकोळ रजा", code: "CL", paid: true, quota: "yearly", days: 8, for: "all" },
  { id: "sl", name: "Sick leave", name_mr: "आजारपणाची रजा", code: "SL", paid: true, quota: "yearly", days: 7, for: "all" },
  { id: "el", name: "Earned leave", name_mr: "अर्जित रजा", code: "EL", paid: true, quota: "yearly", days: 15, for: "permanent" },
  { id: "lwp", name: "Leave without pay", name_mr: "बिनपगारी रजा", code: "LWP", paid: false, quota: "none", days: 0, for: "all" },
];

/** A firm still on the old single paid-leave rule: the same rule written as leave types (shown until saved). */
function typesFromPolicy(s: FirmSettings): LeaveType[] {
  const p = s.leave_policy ?? {};
  if (!p.permanent && !p.probation) return DEFAULT_TYPES;
  const perm = p.permanent ?? { mode: "monthly" as const, days: Number(s.paid_leaves_per_month) || 0 };
  const prob = p.probation ?? { mode: "monthly" as const, days: 0 };
  return [
    { id: "pl", name: "Paid leave", name_mr: "पगारी रजा", code: "PL", paid: true, quota: perm.mode, days: perm.days, for: "permanent" },
    ...(prob.days > 0 ? [{ id: "plp", name: "Paid leave (probation)", name_mr: "पगारी रजा (परिविक्षा)", code: "PLP", paid: true, quota: prob.mode, days: prob.days, for: "probation" as const }] : []),
    { id: "lwp", name: "Leave without pay", name_mr: "बिनपगारी रजा", code: "LWP", paid: false, quota: "none", days: 0, for: "all" },
  ];
}

/** Leave: one list of leave types (CL, SL, EL, LWP…), each with pay, quota and who can use it. */
function LeaveSettings({ s, up }: { s: FirmSettings; up: (p: Partial<FirmSettings>) => void }) {
  const { firm } = useAuth();
  const marathi = firm?.language === "en_mr"; // set by the super admin: English + Marathi
  const saved = s.leave_types ?? [];
  const draft = saved.length === 0; // not set up yet: show the firm's current rule as types
  const types = draft ? typesFromPolicy(s) : saved;
  const p = s.leave_policy ?? {};
  const setTypes = (next: LeaveType[]) => up({ leave_types: next });
  const set = (i: number, patch: Partial<LeaveType>) => setTypes(types.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <div className="space-y-4">
      {draft && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-amber-50 px-4 py-3 text-[13px] text-amber-900 ring-1 ring-amber-200">
          <span>These leave types are made from your current paid-leave rule. Check them, then press <b>Save changes</b> to start using them.</span>
          <Button size="sm" onClick={() => setTypes(types)}>Use these</Button>
        </div>
      )}
      <div className="overflow-x-auto rounded-xl ring-1 ring-line">
        <table className={cx("w-full text-[13px]", marathi ? "min-w-[1090px]" : "min-w-[930px]")}>
          <thead><tr><th className="th">Leave type</th>{marathi && <th className="th">Marathi name</th>}<th className="th w-24">Short code</th><th className="th">Pay</th><th className="th">Quota</th><th className="th w-24">Days</th><th className="th">Who</th><th className="th w-10" /></tr></thead>
          <tbody>{types.map((x, i) => (
            <tr key={x.id}>
              <td className="td"><input className="input h-9 min-w-[150px]" value={x.name} onChange={(e) => set(i, { name: e.target.value })} /></td>
              {marathi && <td className="td"><input className="input h-9 min-w-[140px]" lang="mr" placeholder="उदा. किरकोळ रजा" aria-label={`Marathi name for ${x.name}`} value={x.name_mr ?? ""} onChange={(e) => set(i, { name_mr: e.target.value || null })} /></td>}
              <td className="td"><input className="input h-9 uppercase" maxLength={6} value={x.code} onChange={(e) => set(i, { code: e.target.value.toUpperCase() })} /></td>
              <td className="td"><select className="input h-9 min-w-[170px]" value={x.paid ? "paid" : "unpaid"} onChange={(e) => set(i, { paid: e.target.value === "paid" })}><option value="paid">Paid</option><option value="unpaid">Unpaid (salary cut)</option></select></td>
              <td className="td"><select className="input h-9 min-w-[130px]" value={x.quota} onChange={(e) => set(i, { quota: e.target.value as LeaveType["quota"] })}><option value="yearly">Per year</option><option value="monthly">Per month</option><option value="none">No limit</option></select></td>
              <td className="td"><input className="input num h-9 w-20" type="number" min={0} step={0.5} disabled={x.quota === "none"} value={x.quota === "none" ? "" : x.days} placeholder="—" onChange={(e) => set(i, { days: Number(e.target.value) || 0 })} /></td>
              <td className="td"><select className="input h-9 min-w-[185px]" value={whoOf(x)} onChange={(e) => set(i, { for: e.target.value as LeaveType["for"], permanent_only: undefined })}><option value="all">Everyone</option><option value="permanent">Permanent staff</option><option value="probation">Probation staff</option></select></td>
              <td className="td"><IconButton label={`Remove ${x.name}`} onClick={() => setTypes(types.filter((_, j) => j !== i))}><Trash2 className="size-4" /></IconButton></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-end gap-4">
        <Button size="sm" variant="secondary" icon={<Plus className="size-4" />} onClick={() => setTypes([...types, { id: crypto.randomUUID().slice(0, 8), name: "New leave", code: "NL", paid: true, quota: "yearly", days: 0, for: "all" }])}>Add leave type</Button>
        <Field label="Leave year starts in" hint="Yearly quotas reset on this date" className="max-w-xs">
          <select className="input" value={p.year_start ?? 1} onChange={(e) => up({ leave_policy: { ...p, year_start: Number(e.target.value) as 1 | 4 } })}><option value={1}>January (Jan–Dec)</option><option value={4}>April (Apr–Mar)</option></select>
        </Field>
      </div>
      <p className="text-[12px] text-ink-3">Employees see only the leave types for their staff type (set in Employees → Work type; temporary staff count as probation). They pick a type when they apply and see what's left; leave beyond the quota is refused, so they choose another type such as Leave without pay. Pending and approved leave count; cancelled or rejected leave gives the days back. Unused days don't carry forward.</p>
    </div>
  );
}

/** Main admin only: the firm's other admin logins and what each can use. Hidden for other admins. */
function AdminAccess() {
  const toast = useToast();
  const [list, setList] = useState<{ id: string; name: string | null; login: string; main: boolean; access: string[] | null }[] | null>(null);
  const [edit, setEdit] = useState<(typeof list & object)[number] | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => firmUsers<{ admins: NonNullable<typeof list> }>({ action: "list_admins" }).then((r) => setList(r.admins)).catch(() => setList([]));
  useEffect(() => { load(); }, []);
  const others = (list ?? []).filter((a) => !a.main);
  if (!list || !others.length) return null;
  return (
    <Card title="Admin logins" description="Choose what each admin can use. Only the main admin can change this.">
      <ul className="divide-y divide-line">
        {others.map((a) => (
          <li key={a.id} className="flex items-center justify-between gap-3 py-2.5">
            <div className="min-w-0"><div className="font-medium">{a.name || a.login}</div><div className="truncate text-[12px] text-ink-3">{a.login} · {accessSummary(a.access)}</div></div>
            <Button size="sm" variant="secondary" onClick={() => setEdit(a)}>Access</Button>
          </li>
        ))}
      </ul>
      <AccessModal open={!!edit} who={edit ? edit.name || edit.login : ""} value={edit?.access ?? null} busy={busy} onClose={() => setEdit(null)}
        onSave={async (access) => {
          setBusy(true);
          try { await firmUsers({ action: "set_admin_access", user_id: edit!.id, access }); toast("ok", "Access saved. It applies the next time they open the app."); setEdit(null); load(); }
          catch (e) { toast("error", (e as Error).message); }
          setBusy(false);
        }} />
    </Card>
  );
}

/** Firm-wide sign-out password for admin and branch screens (stored as a hash; never shown). */
function SignOutPassword() {
  const toast = useToast();
  const [on, setOn] = useState<boolean | null>(null);
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { supabase.rpc("signout_pin_set").then(({ data }) => setOn(!!data)); }, []);
  async function save(v: string) {
    setBusy(true);
    const { error } = await supabase.rpc("set_signout_pin", { p_pin: v });
    setBusy(false);
    if (error) return toast("error", error.message);
    setOn(!!v.trim()); setPin(""); toast("ok", v.trim() ? "Sign-out password saved" : "Sign-out password removed");
  }
  return (
    <Card title="Sign-out password" description="One password for all admin and branch screens. Signing out asks for it, so branch staff can't sign the branch screen out.">
      {on === null ? <Skeleton className="h-10" /> : (
        <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); save(pin); }}>
          <Field label={on ? "New password" : "Password"} hint={on ? "A password is set. Enter a new one to change it." : "Not set: anyone can sign out. 4+ characters."} className="min-w-[220px] flex-1">
            <input className="input" type="password" autoComplete="new-password" minLength={4} required value={pin} onChange={(e) => setPin(e.target.value)} />
          </Field>
          <Button type="submit" loading={busy}>{on ? "Change" : "Set password"}</Button>
          {on && <Button type="button" variant="secondary" disabled={busy} onClick={() => save("")}>Remove</Button>}
        </form>
      )}
    </Card>
  );
}

/** Designation (grade) master: the list employees pick from. Renaming one updates every employee who has it. */
function Designations({ s, up }: { s: FirmSettings; up: (p: Partial<FirmSettings>) => void }) {
  const { firm } = useAuth();
  const mr = firm?.language === "en_mr";
  const list = [...(s.designations ?? [])].sort((a, b) => a.code - b.code);
  const set = (code: number, patch: Partial<Designation>) => up({ designations: list.map((d) => (d.code === code ? { ...d, ...patch } : d)) });
  const add = () => up({ designations: [...list, { code: (list.at(-1)?.code ?? 0) + 1, name: "", name_mr: "" }] });
  const remove = (code: number) => up({ designations: list.filter((d) => d.code !== code) });
  const dup = new Set(list.map((d) => d.code).filter((c, i, a) => a.indexOf(c) !== i));
  return (
    <Card title="Designations" description="Grade master. Employees pick their designation from this list. Renaming one here changes it for every employee who has it (new payslips use the new name; finalized payslips keep what they showed).">
      {list.length === 0 ? <Empty icon={<Plus className="size-6" />} title="No designations yet" body="Add your grades, e.g. 1 Chief Executive Officer, 2 Deputy Manager…" /> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px]">
            <thead><tr><th className="th w-24">Code</th><th className="th">Designation</th>{mr && <th className="th">Marathi</th>}<th className="th w-12" /></tr></thead>
            <tbody>{list.map((d, i) => (
              <tr key={i}>
                <td className="td"><input className={cx("input num h-9", dup.has(d.code) && "ring-2 ring-bad")} type="number" min={1} value={d.code} onChange={(e) => set(d.code, { code: Number(e.target.value) || 0 })} aria-label="Code" /></td>
                <td className="td"><input className="input h-9" value={d.name} onChange={(e) => set(d.code, { name: e.target.value })} placeholder="Clerk" aria-label="Designation" /></td>
                {mr && <td className="td"><input className="input h-9" value={d.name_mr ?? ""} onChange={(e) => set(d.code, { name_mr: e.target.value })} placeholder="क्लार्क" aria-label="Marathi name" /></td>}
                <td className="td"><IconButton label={`Remove ${d.name}`} className="hover:text-bad" onClick={() => remove(d.code)}><Trash2 className="size-4" /></IconButton></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {dup.size > 0 && <p className="mt-2 text-[13px] text-bad">Two designations have the same code. Give each a different code.</p>}
      <div className="mt-3"><Button size="sm" variant="secondary" icon={<Plus className="size-4" />} onClick={add}>Add designation</Button></div>
      <p className="mt-3 text-[12px] text-ink-3">Press <b>Save changes</b> at the top after editing.</p>
    </Card>
  );
}
