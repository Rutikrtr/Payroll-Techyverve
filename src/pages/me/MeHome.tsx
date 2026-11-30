import { kindFor, rosterEntry, useRosters } from "../../lib/roster";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { warmLocation } from "../../lib/location";
import { useSearchParams } from "react-router-dom";
import { ChevronLeft, ChevronRight, FileText, LogIn, LogOut, Minus, Plus, Printer, ShieldCheck } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useTheme } from "../../lib/theme";
import { Moon, Sun } from "lucide-react";
import PortalLayout from "../../components/PortalLayout";
import InstallApp from "../../components/InstallApp";
import { isStandalone } from "../../lib/install";
import Payslip from "../../components/Payslip";
import Holidays from "./Holidays";
import MyRequests from "./MyRequests";
import { hasFeature } from "../../lib/features";
import { Badge, Button, cx, Empty, Skeleton, Tabs } from "../../components/ui";
import { STATUS, useSettings } from "../../lib/hooks";
import { dayKind, lateCuts } from "../../lib/payroll";
import { daysInMonth, firstOfMonth, money, monthLabel, parseYmd, today, ymd } from "../../lib/format";
import { applyMissedRule, missedEvery, missedLabel, verifyState, verifyWindow } from "../../lib/verify";
import type { Attendance, Employee, Holiday, Payslip as Slip } from "../../lib/types";

type Tab = "today" | "attendance" | "holidays" | "payslips" | "requests";

const t12 = (t: string | null) => {
  if (!t) return "—";
  const [h, m] = t.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};

export default function MeHome() {
  // Get the location ready in the background so "Scan" is instant.
  useEffect(() => { warmLocation(); }, []);
  const { profile, firm } = useAuth();
  const requestsOn = hasFeature(firm, "leave") || hasFeature(firm, "reimbursements");
  // Tab lives in the URL so the bottom tab bar (phones) and the top tabs (desktop) stay in sync.
  const [params, setParams] = useSearchParams();
  const tab: Tab = (["today", "attendance", "holidays", "payslips", ...(requestsOn ? ["requests"] as const : [])] as const).find((t) => t === params.get("tab")) ?? "today";
  const setTab = (t: Tab) => setParams({ tab: t }, { replace: true });
  useEffect(() => { window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior }); }, [tab]);
  const [me, setMe] = useState<(Employee & { branches: { name: string } | null }) | null>(null);

  useEffect(() => {
    supabase.from("employees").select("*, branches(name)").eq("id", profile!.employee_id!).single().then(({ data }) => setMe(data));
  }, [profile]);

  return (
    <PortalLayout subtitle={me ? `${me.full_name}${me.branches?.name ? ` · ${me.branches.name}` : ""}` : "Employee"}>
      {!me ? <Skeleton className="h-64" /> : (<>
        <div className={tab === "today" ? "relative mb-[clamp(20px,3.2vh,36px)]" : "relative mb-5 sm:block hidden"}>
          <ThemeButton className="absolute right-0 top-0 sm:hidden" />
          <p className="text-[13px] text-ink-3">{greeting()}</p>
          <h1 className="mt-0.5 text-[30px] font-medium leading-[1.1] tracking-[-0.03em]">Hi, {callName(me.full_name)}</h1>
          <p className="mt-1.5 text-[15px] font-medium text-wine-700">{firm?.short_name || firm?.name}</p>
          <p className="mt-0.5 text-[13px] text-ink-3">{me.emp_code}{me.designation ? ` · ${me.designation}` : ""}{me.branches?.name ? ` · ${me.branches.name}` : ""}</p>
        </div>
        {tab !== "today" && <h1 className="mb-4 flex items-center justify-between text-[24px] font-medium tracking-[-0.02em] sm:hidden"><span>{tab === "attendance" ? "My attendance" : tab === "holidays" ? "Holidays" : tab === "requests" ? "Leave & claims" : "Payslips"}</span><ThemeButton /></h1>}
        <div className="hidden sm:block"><Tabs value={tab} onChange={setTab} items={[{ value: "today", label: "Today" }, { value: "attendance", label: "My attendance" }, { value: "holidays", label: "Holidays" }, { value: "payslips", label: "Payslips" }, ...(requestsOn ? [{ value: "requests" as Tab, label: "Leave & claims" }] : [])]} /></div>
        <div key={tab} className="page-in stagger sm:mt-5">
          {tab === "today" && <><Today me={me} />{!isStandalone() && <div className="mt-4"><InstallApp /></div>}</>}
          {tab === "attendance" && <MyAttendance me={me} />}
          {tab === "holidays" && <Holidays />}
          {tab === "payslips" && <MyPayslips me={me} />}
          {tab === "requests" && <MyRequests me={me} />}
        </div>
      </>)}
    </PortalLayout>
  );
}

/** Name for the greeting. Names saved as "Surname First Middle" (3+ words) use the middle word, else the first. */
const callName = (full: string) => { const w = full.trim().split(String.fromCharCode(32)).filter(Boolean); return w.length >= 3 ? w[1] : w[0]; };
const greeting = () => { const h = new Date().getHours(); return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"; };
const secsOf = (t: string) => { const [h, m, s] = t.split(":").map(Number); return h * 3600 + m * 60 + (s || 0); };
const nowSecs = () => { const d = new Date(); return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds(); };
const hms = (s: number) => { s = Math.max(0, Math.floor(s)); return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60].map((n) => String(n).padStart(2, "0")); };

/** Today: live work timer from check-in until check-out, with the scan button. */
function Today({ me }: { me: Employee }) {
  const { settings } = useSettings();
  const { firm } = useAuth();
  const [row, setRow] = useState<Attendance | null | undefined>(undefined);
  const [now, setNow] = useState(nowSecs);
  const { rosters: myRoster } = useRosters(firm, me.id); // before any early return (React hook order)
  useEffect(() => {
    supabase.from("attendance").select("*").eq("employee_id", me.id).eq("date", today()).maybeSingle().then(({ data }) => setRow(data));
  }, [me.id]);
  const running = !!row?.check_in && !row?.check_out;
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setNow(nowSecs()), 1000);
    return () => clearInterval(id);
  }, [running]);
  if (row === undefined) return <Skeleton className="h-72 rounded-[28px]" />;

  const step = !row?.check_in ? "in" : !row.check_out ? "out" : "done";
  const blocked = row && !row.check_in && !["present", "half_day"].includes(row.status);
  const raw = row?.check_in ? (row.check_out ? secsOf(row.check_out) : now) - secsOf(row.check_in) : 0;
  const worked = raw < 0 ? raw + 86400 : raw; // shift that runs past midnight
  const goal = Math.max(1, Number(settings?.standard_hours || 8)) * 3600;
  const pct = Math.max(0, Math.min(100, Math.round((worked / goal) * 100)));
  const [hh, mm, ss] = hms(worked);
  const vw = verifyWindow(settings, firm, me, rosterEntry(myRoster, me.id, today()));
  const nowHHMM = (() => { const d = new Date(); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; })();
  const vs = row?.check_out && !row?.mid_at ? null : verifyState(vw, row, true, nowHHMM);

  return (
    <div className="grid gap-[clamp(24px,3.6vh,40px)] md:grid-cols-[1.2fr_1fr] md:gap-4">
      <section className="relative overflow-hidden rounded-[28px] bg-wine-800 p-6 text-white">
        <div className="pointer-events-none absolute -right-20 -top-24 size-64 rounded-full bg-white/10 blur-2xl" aria-hidden />
        <div className="pointer-events-none absolute -bottom-24 -left-10 size-56 rounded-full bg-black/20 blur-2xl" aria-hidden />
        <div className="relative">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-[13px] text-white/70">{new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}</div>
              <div className="mt-1 text-[18px] font-medium leading-tight">
                {blocked ? `Marked ${STATUS[row!.status].label.toLowerCase()}` : step === "in" ? "Not checked in yet" : step === "out" ? "Working now" : "Done for today"}
              </div>
            </div>
            <span className={cx("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-medium", running ? "bg-white/15 text-white" : "bg-black/20 text-white/70")}>
              <span className={cx("size-1.5 rounded-full", running ? "animate-pulse bg-emerald-300" : "bg-white/50")} aria-hidden />{running ? "Live" : step === "done" ? "Total" : "Idle"}
            </span>
          </div>

          <div className="num mt-5 flex items-baseline font-display font-medium tracking-[-0.04em]" aria-live="off" aria-label={`Worked ${Number(hh)} hours ${Number(mm)} minutes`}>
            <span className="text-[clamp(52px,17vw,76px)] leading-none">{hh}:{mm}</span>
            <span className="ml-1 text-[28px] leading-none text-white/60">:{ss}</span>
          </div>
          <div className="mt-1 text-[13px] text-white/70">{step === "in" ? "Your timer starts when you scan in" : step === "out" ? "Time worked since check-in" : "Time worked today"}</div>

          <div className="mt-5">
            <div className="flex justify-between text-[12px] text-white/70"><span>{pct}% of {goal / 3600} h day</span><span>{row?.check_in ? `${t12(row.check_in)} → ${row.check_out ? t12(row.check_out) : "now"}` : "—"}</span></div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-[repeating-linear-gradient(135deg,rgba(255,255,255,.18)_0_2px,transparent_2px_6px)]">
              <div className="h-full rounded-full bg-[#fffafb] transition-[width] duration-700" style={{ width: `${pct}%` }} />
            </div>
          </div>

          {blocked ? <p className="mt-5 text-[13px] text-white/75">HR has marked today. Contact HR if this is wrong.</p>
            : step === "in" ? <p className="mt-5 text-[13px] text-white/75">Tap the scan button below to check in.</p>
            : step === "out" && vs === "open" ? <p className="mt-5 rounded-xl bg-white/15 px-3 py-2 text-[13px] font-medium text-white">Verification is open now until {t12(vw!.end)}. Tap the scan button below to verify{settings?.mid_missed_rule === "half_day" ? " (missing it counts as a half day)" : settings?.mid_missed_rule === "absent" ? " (missing it counts as absent)" : settings?.mid_missed_rule === "count" ? ` (every ${missedEvery(settings)} misses = a half-day cut)` : ""}.</p>
            : step === "out" && vs === "upcoming" ? <p className="mt-5 text-[13px] text-white/75">Scan again to verify between {t12(vw!.start)} and {t12(vw!.end)}, and when you leave.</p>
            : step === "out" ? <p className="mt-5 text-[13px] text-white/75">Tap the scan button below when you leave.</p>
            : <p className="mt-5 text-[13px] text-white/75">See you tomorrow.</p>}
        </div>
      </section>
      <section className="grid grid-cols-2 gap-3">
        <div className="card flex flex-col items-center justify-center rounded-[22px] p-4 text-center"><div className="flex items-center gap-1.5 text-[12px] text-ink-3"><LogIn className="size-3.5" />Check-in</div><div className="num mt-1 font-display text-[22px] font-medium">{t12(row?.check_in ?? null)}</div>{row?.is_late && <div className="mt-1.5"><Badge tone="warn">Late</Badge></div>}</div>
        <div className="card flex flex-col items-center justify-center rounded-[22px] p-4 text-center"><div className="flex items-center gap-1.5 text-[12px] text-ink-3"><LogOut className="size-3.5" />Check-out</div><div className="num mt-1 font-display text-[22px] font-medium">{t12(row?.check_out ?? null)}</div>{row?.status === "half_day" && <div className="mt-1.5"><Badge tone="warn">Half day</Badge></div>}</div>
        {vw && <div className="card col-span-2 flex items-center justify-between rounded-[22px] px-4 py-3">
          <div className="flex items-center gap-2 text-[13px] text-ink-3"><ShieldCheck className="size-4" />Mid-shift verification · {t12(vw.start)}–{t12(vw.end)}</div>
          <div className="text-[14px] font-medium">{row?.mid_at ? <span className="text-ok">Verified {t12(row.mid_at)}</span> : vs === "missed" ? <span className="text-bad">{missedLabel(settings)}</span> : vs === "open" ? <span className="text-wine-700">Open now</span> : "—"}</div>
        </div>}
        <MonthWatch me={me} roster={myRoster} />
      </section>
    </div>
  );
}

/**
 * Small "this month" strip on Today: late marks, missed verifications and half days, with how many more before
 * the next half-day cut, so the employee is warned before it happens.
 */
function MonthWatch({ me, roster }: { me: Employee; roster: ReturnType<typeof useRosters>["rosters"] }) {
  const { settings } = useSettings();
  const { firm } = useAuth();
  const [rows, setRows] = useState<Attendance[] | null>(null);
  useEffect(() => {
    supabase.from("attendance").select("date,status,check_in,mid_at,is_late").eq("employee_id", me.id).gte("date", firstOfMonth()).lte("date", today())
      .then(({ data }) => setRows((data as Attendance[]) ?? []));
  }, [me.id]);
  if (!rows || !settings) return null;
  const now = new Date();
  const hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  const lates = rows.filter((r) => r.is_late).length;
  const perLate = Number(settings.lates_per_half_day) || 0;
  const verifyOn = hasFeature(firm, "mid_verify");
  const { rows: after } = applyMissedRule(rows, settings, firm, me, today(), hhmm, (d) => rosterEntry(roster, me.id, d));
  const missed = verifyOn ? rows.filter((r) => verifyState(verifyWindow(settings, firm, me, rosterEntry(roster, me.id, r.date)), r, r.date === today(), hhmm) === "missed").length : 0;
  const halfDays = after.filter((r) => r.status === "half_day").length;
  const rule = settings.mid_missed_rule ?? "none";

  type Item = { label: string; value: number; note: string; warn: boolean };
  const items: Item[] = [];
  {
    const after = settings.late_mode === "after";
    const cuts = lateCuts(settings, lates);
    const left = after ? Math.max(0, perLate - lates) : perLate > 0 ? perLate - (lates % perLate) : 0;
    items.push({ label: "Late", value: lates, warn: after ? left <= 1 : perLate > 0 && left === 1,
      note: after
        ? (left > 0 ? `${left} more allowed` : lates === perLate ? "Next late = half-day cut" : `Each late = half day · ${cuts} cut`)
        : perLate <= 0 ? "No pay cut" : left === 1 ? "Next late = half-day cut" : `${left} more = half-day cut${cuts ? ` · ${cuts} cut` : ""}` });
  }
  if (verifyOn) {
    const every = missedEvery(settings);
    const left = every - (missed % every);
    items.push({ label: "Missed verify", value: missed, warn: rule === "count" ? left === 1 : (rule !== "none" && missed > 0),
      note: rule === "count" ? (left === 1 ? "Next miss = half-day cut" : `${left} more = half-day cut${Math.floor(missed / every) ? ` · ${Math.floor(missed / every)} cut` : ""}`)
        : rule === "half_day" ? "Each miss = half day" : rule === "absent" ? "Each miss = absent" : "No pay cut" });
  }
  items.push({ label: "Half days", value: halfDays, warn: false, note: "This month" });

  return (
    <div className="card col-span-2 rounded-[22px] px-4 py-3">
      <div className="text-[12px] text-ink-3">This month</div>
      <div className={cx("mt-2 grid gap-2", items.length === 3 ? "grid-cols-3" : "grid-cols-2")}>
        {items.map((x) => (
          <div key={x.label} className={cx("rounded-xl px-2.5 py-2", x.warn ? "bg-[#f5b75a]/15 ring-1 ring-inset ring-[#f5b75a]/50" : "bg-ink/[.04]")}>
            <div className="text-[11px] text-ink-3">{x.label}</div>
            <div className="num font-display text-[20px] font-medium leading-tight">{x.value}</div>
            <div className={cx("text-[11px] leading-snug", x.warn ? "font-medium text-[#b26b00] dark:text-[#f5b75a]" : "text-ink-3")}>{x.note}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

const WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
type CellKind = "present" | "half_day" | "paid_leave" | "unpaid_leave" | "absent" | "holiday" | "week_off" | "unmarked" | "future" | "before";
const CELL: Record<CellKind, string> = {
  present: "bg-wine-700 text-[#fff8fa]",
  half_day: "bg-[linear-gradient(135deg,#8a2546_0_50%,rgb(var(--ink)/.08)_50%_100%)] text-ink",
  paid_leave: "bg-[#5b5ff0] text-[#fff8fa]",
  unpaid_leave: "bg-[#5b5ff0]/25 text-ink ring-1 ring-inset ring-[#5b5ff0]/60",
  absent: "bg-transparent text-ink ring-[1.5px] ring-inset ring-[#e0567a]",
  holiday: "bg-[#e8b04b]/20 text-ink ring-1 ring-inset ring-[#e8b04b]/60",
  week_off: "bg-ink/[.03] text-ink-4",
  unmarked: "bg-ink/[.06] text-ink-2",
  future: "bg-ink/[.03] text-ink-4",
  before: "bg-transparent text-ink-4",
};
const LEGEND: { k: CellKind; label: string; dot: string }[] = [
  { k: "present", label: "Present", dot: "bg-wine-700" },
  { k: "half_day", label: "Half day", dot: "bg-[linear-gradient(135deg,#8a2546_50%,#d6cad0_50%)]" },
  { k: "paid_leave", label: "Leave", dot: "bg-[#5b5ff0]" },
  { k: "absent", label: "Absent", dot: "ring-[1.5px] ring-inset ring-[#e0567a]" },
  { k: "holiday", label: "Holiday", dot: "bg-[#e8b04b]" },
];
const statusName = (k: CellKind) => (STATUS as Record<string, { label: string }>)[k]?.label ?? "";

/** Month calendar: each day coloured by its attendance, holidays marked; tap a day for details. */
function MyAttendance({ me }: { me: Employee }) {
  const { settings } = useSettings();
  const { firm: calFirm } = useAuth();
  const { rosters: calRoster } = useRosters(calFirm, me.id);
  const [month, setMonth] = useState(firstOfMonth());
  const [rows, setRows] = useState<Attendance[] | null>(null);
  const [hols, setHols] = useState<Holiday[]>([]);
  const [pick, setPick] = useState<string>(today());
  const end = ymd(new Date(parseYmd(month).getFullYear(), parseYmd(month).getMonth(), daysInMonth(month)));

  useEffect(() => {
    setRows(null);
    supabase.from("attendance").select("*").eq("employee_id", me.id).gte("date", month).lte("date", end).then(({ data }) => setRows(data ?? []));
    supabase.from("holidays").select("*").gte("date", month).lte("date", end).then(({ data }) => setHols(data ?? []));
  }, [me.id, month, end]);

  const t = today();
  const days = useMemo(() => {
    if (!settings || !rows) return [];
    const map = new Map(rows.map((r) => [r.date, r]));
    const hset = new Set(hols.map((h) => h.date));
    return Array.from({ length: daysInMonth(month) }, (_, i) => {
      const d = ymd(new Date(parseYmd(month).getFullYear(), parseYmd(month).getMonth(), i + 1));
      const row = map.get(d);
      const k = kindFor(d, settings, hset, rosterEntry(calRoster, me.id, d)); // weekly roster: own weekly offs
      const kind: CellKind = me.date_of_joining && d < me.date_of_joining ? "before"
        : row && row.status !== "holiday" && row.status !== "week_off" ? (row.status as CellKind)
        : k === "holiday" ? "holiday" : k === "week_off" ? "week_off" : d > t ? "future" : "unmarked";
      return { d, row, kind, holiday: hols.find((h) => h.date === d)?.name };
    });
  }, [settings, rows, hols, month, me.date_of_joining, t, calRoster]);

  const count = (k: CellKind[]) => days.filter((x) => k.includes(x.kind)).length;
  const late = days.filter((x) => x.row?.is_late).length;
  const lead = (parseYmd(month).getDay() + 6) % 7; // weeks start on Monday
  const offs = new Set((settings?.weekly_offs ?? [0]).map((x) => (x + 6) % 7));
  function shift(n: number) {
    const d = parseYmd(month);
    const m = ymd(new Date(d.getFullYear(), d.getMonth() + n, 1));
    setMonth(m); setPick(m === firstOfMonth() ? t : m);
  }
  const roundBtn = "flex size-11 cursor-pointer items-center justify-center rounded-full ring-1 ring-line transition-colors hover:bg-ink/5 active:scale-95 disabled:cursor-not-allowed disabled:opacity-30";

  return (
    <div className="mx-auto w-full max-w-[520px]">
      <section className="card rounded-[28px] p-4 sm:p-6">
        <div className="flex items-center justify-between px-1">
          <div>
            <h2 className="text-[30px] font-medium leading-none tracking-[-0.03em]">{parseYmd(month).toLocaleDateString("en-IN", { month: "long" })}</h2>
            <div className="num mt-1.5 text-[13px] text-ink-3">{parseYmd(month).getFullYear()}</div>
          </div>
          <div className="flex gap-2">
            <button type="button" aria-label="Previous month" onClick={() => shift(-1)} className={roundBtn}><ChevronLeft className="size-5" /></button>
            <button type="button" aria-label="Next month" disabled={month >= firstOfMonth()} onClick={() => shift(1)} className={roundBtn}><ChevronRight className="size-5" /></button>
          </div>
        </div>

        <div key={month} className="fade-in mt-5 grid grid-cols-7 gap-1.5 sm:gap-2">
          {WEEK.map((w, i) => <div key={w} className={cx("pb-1 text-center text-[12px] font-medium", offs.has(i) ? "text-wine-600" : "text-ink-3")}>{w}</div>)}
          {rows === null || !settings ? Array.from({ length: 35 }, (_, i) => <div key={i} className="skeleton aspect-square !rounded-2xl" />) : <>
            {Array.from({ length: lead }, (_, i) => <div key={`l${i}`} aria-hidden />)}
            {days.map(({ d, row, kind, holiday }) => {
              const on = pick === d;
              const what = holiday ?? (kind === "unmarked" ? "not marked" : kind === "future" ? "upcoming" : kind === "before" ? "before joining" : statusName(kind));
              return (
                <button key={d} type="button" onClick={() => setPick(d)} aria-pressed={on} aria-label={`${parseYmd(d).getDate()} ${monthLabel(month)}: ${what}${row?.is_late ? ", late" : ""}`}
                  className={cx("num relative flex aspect-square cursor-pointer items-center justify-center rounded-2xl text-[15px] font-medium transition-transform active:scale-95", CELL[kind],
                    on ? "outline outline-2 outline-offset-2 outline-wine-500" : d === t ? "outline outline-1 outline-offset-2 outline-ink-4" : "")}>
                  {parseYmd(d).getDate()}
                  {row?.is_late && <span className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-[#f5b75a]" aria-hidden />}
                  {kind === "holiday" && <span className="absolute bottom-1.5 size-1 rounded-full bg-[#e8b04b]" aria-hidden />}
                </button>
              );
            })}
          </>}
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line px-1 pt-4 text-[13px]">
          {LEGEND.map((l) => (
            <span key={l.k} className="inline-flex items-center gap-1.5 text-ink-2">
              <span className={cx("size-3 rounded-[5px]", l.dot)} aria-hidden />{l.label}
              <b className="num font-semibold text-ink">{l.k === "paid_leave" ? count(["paid_leave", "unpaid_leave"]) : count([l.k])}</b>
            </span>
          ))}
          <span className="inline-flex items-center gap-1.5 text-ink-2"><span className="size-2 rounded-full bg-[#f5b75a]" aria-hidden />Late <b className="num font-semibold text-ink">{late}</b></span>
        </div>
      </section>

    </div>
  );
}

function MyPayslips({ me }: { me: Employee }) {
  const { firm } = useAuth();
  const { settings } = useSettings();
  const [slips, setSlips] = useState<Slip[] | null>(null);
  const [year, setYear] = useState(new Date().getFullYear());
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    supabase.from("payslips").select("*").order("month", { ascending: false }).then(({ data }) => {
      const list = data ?? [];
      setSlips(list);
      if (list[0]) { setSelected(list[0].month); setYear(parseYmd(list[0].month).getFullYear()); }
    });
  }, []);

  const byMonth = useMemo(() => new Map((slips ?? []).map((x) => [x.month, x])), [slips]);
  if (slips === null) return <div className="space-y-4"><Skeleton className="h-28" /><Skeleton className="h-64" /></div>;

  const thisMonth = firstOfMonth();
  const joinMonth = me.date_of_joining ? `${me.date_of_joining.slice(0, 7)}-01` : null;
  const lastYear = new Date().getFullYear();
  const firstYear = Math.min(lastYear, joinMonth ? parseYmd(joinMonth).getFullYear() : lastYear, ...slips.map((x) => parseYmd(x.month).getFullYear()));

  const months = Array.from({ length: 12 }, (_, i) => ymd(new Date(year, i, 1)));
  const yearSlips = months.map((m) => byMonth.get(m)).filter((x): x is Slip => !!x);
  const maxNet = Math.max(1, ...yearSlips.map((x) => Number(x.net_pay)));
  const yearNet = yearSlips.reduce((t, x) => t + Number(x.net_pay), 0);
  const yearGross = yearSlips.reduce((t, x) => t + Number(x.gross), 0);
  const latest = slips[0];
  const open = selected ? byMonth.get(selected) : undefined;
  const pdf = (s: Slip) => window.open(`/me/slips/${s.run_id}`, "_blank");

  return (
    <div className="space-y-4">
      {/* Summary: latest pay + year total in one card */}
      <section className="relative overflow-hidden rounded-[28px] bg-wine-800 p-5 text-[#fff8fa] sm:p-6">
        <div className="pointer-events-none absolute -right-16 -top-20 size-56 rounded-full bg-white/10 blur-2xl" aria-hidden />
        <div className="relative grid grid-cols-2 gap-4">
          <div>
            <div className="text-[13px] text-white/70">Latest net pay</div>
            <div className="num mt-1 font-display text-[28px] font-medium leading-tight tracking-[-0.03em]">{latest ? money(Number(latest.net_pay)) : "—"}</div>
            <div className="text-[12px] text-white/60">{latest ? monthLabel(latest.month) : "Not released yet"}</div>
          </div>
          <div className="border-l border-white/15 pl-4">
            <div className="text-[13px] text-white/70">Earned in {year}</div>
            <div className="num mt-1 font-display text-[28px] font-medium leading-tight tracking-[-0.03em]">{money(yearNet)}</div>
            <div className="num text-[12px] text-white/60">Gross {money(yearGross)}</div>
          </div>
        </div>
      </section>

      {/* Month picker with a year switcher */}
      <section className="card rounded-[28px] p-4 sm:p-5">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-[17px] font-medium">By month</h2>
          <div className="flex items-center gap-1 rounded-full bg-ink/[.05] p-1 ring-1 ring-line">
            <button type="button" aria-label="Previous year" disabled={year <= firstYear} onClick={() => setYear(year - 1)}
              className="flex size-8 cursor-pointer items-center justify-center rounded-full text-ink-2 transition-colors hover:bg-ink/10 active:scale-95 disabled:cursor-not-allowed disabled:opacity-30"><ChevronLeft className="size-4" /></button>
            <span className="num min-w-[56px] rounded-full bg-[rgb(var(--surface))] px-3 py-1 text-center text-[14px] font-semibold shadow-sm ring-1 ring-line">{year}</span>
            <button type="button" aria-label="Next year" disabled={year >= lastYear} onClick={() => setYear(year + 1)}
              className="flex size-8 cursor-pointer items-center justify-center rounded-full text-ink-2 transition-colors hover:bg-ink/10 active:scale-95 disabled:cursor-not-allowed disabled:opacity-30"><ChevronRight className="size-4" /></button>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
          {months.map((m) => {
            const s = byMonth.get(m);
            const name = parseYmd(m).toLocaleDateString("en-IN", { month: "short" });
            if (s) {
              const active = selected === m;
              return (
                <button key={m} type="button" onClick={() => setSelected(m)} aria-pressed={active} aria-label={`${monthLabel(m)} payslip, net ${money(Number(s.net_pay))}`}
                  className={cx("flex cursor-pointer flex-col rounded-2xl p-3 text-left transition-colors active:scale-[.98]",
                    active ? "bg-wine-700 text-[#fff8fa]" : "bg-ink/[.04] ring-1 ring-line")}>
                  <span className="flex items-center justify-between">
                    <span className={cx("text-[13px] font-medium", active ? "text-[#fff8fa]" : "text-ink")}>{name}</span>
                    <FileText className={cx("size-3.5", active ? "text-white/70" : "text-wine-600")} aria-hidden />
                  </span>
                  <span className={cx("num mt-2 font-display text-[15px] font-medium leading-tight", active ? "text-[#fff8fa]" : "text-ink")}>{money(Number(s.net_pay))}</span>
                  <span className={cx("mt-2 h-1 overflow-hidden rounded-full", active ? "bg-white/20" : "bg-ink/[.08]")}>
                    <span className={cx("block h-full rounded-full", active ? "bg-[#fff8fa]" : "bg-wine-500")} style={{ width: `${(Number(s.net_pay) / maxNet) * 100}%` }} />
                  </span>
                </button>
              );
            }
            const note = joinMonth && m < joinMonth ? "Before joining" : m > thisMonth ? "Upcoming" : m === thisMonth ? "In progress" : "Not released";
            return (
              <div key={m} className="flex flex-col rounded-2xl border border-dashed border-line p-3">
                <span className="text-[13px] font-medium text-ink-3">{name}</span>
                <span className="mt-2 text-[12px] text-ink-4">{note}</span>
              </div>
            );
          })}
        </div>
      </section>

      {open ? (
        <section className="card overflow-hidden rounded-[28px]">
          <div className="flex items-start justify-between gap-3 p-4 sm:p-5">
            <div className="min-w-0">
              <h2 className="text-[18px] font-medium">{monthLabel(open.month)}</h2>
              <div className="num mt-1 text-[13px] text-ink-3">Net <b className="font-semibold text-ink">{money(Number(open.net_pay))}</b> · Gross {money(Number(open.gross))} · {open.snapshot.attendance.paid_days}/{open.snapshot.attendance.basis_days} paid days</div>
            </div>
            <Button className="shrink-0 !rounded-full" icon={<Printer className="size-4" />} onClick={() => pdf(open)}>PDF</Button>
          </div>
          {firm && settings && <SlipViewer><Payslip firm={firm} opts={settings} month={open.month} slip={open.snapshot} /></SlipViewer>}
        </section>
      ) : (
        <div className="card rounded-[28px]">
          <Empty icon={<FileText className="size-6" />} title={slips.length ? "Pick a month" : "No payslips yet"}
            body={slips.length ? "Tap a released month above to see its payslip." : "Your payslip appears here as soon as HR finalizes the payroll for a month."} />
        </div>
      )}
    </div>
  );
}

/** Shows the A4 payslip scaled to fit the phone; zoom in with the buttons or a double tap, then scroll. */
function SlipViewer({ children }: { children: ReactNode }) {
  const SLIP_W = 800;
  const box = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(1);
  const [h, setH] = useState(0);
  const [zoom, setZoom] = useState<number | null>(null); // null = fit to screen
  useEffect(() => {
    const ro = new ResizeObserver(() => {
      if (box.current) setFit(Math.min(1, (box.current.clientWidth - 24) / SLIP_W));
      if (inner.current) setH(inner.current.offsetHeight);
    });
    if (box.current) ro.observe(box.current);
    if (inner.current) ro.observe(inner.current);
    return () => ro.disconnect();
  }, []);
  const scale = zoom ?? fit;
  const steps = [fit, Math.max(fit, 0.75), 1, 1.4].filter((v, i, a) => a.indexOf(v) === i).sort((a, b) => a - b);
  const go = (dir: 1 | -1) => { const i = steps.findIndex((v) => v >= scale - 0.001); const n = steps[Math.min(steps.length - 1, Math.max(0, i + dir))]; setZoom(n === fit ? null : n); };
  const zoomed = scale > fit + 0.001;
  return (
    <div className="relative border-t border-line">
      <div ref={box} onDoubleClick={() => setZoom(zoomed ? null : 1)}
        className={cx("keep-light overflow-auto bg-[#ece8e4] p-3", zoomed ? "max-h-[70vh]" : "")} style={{ WebkitOverflowScrolling: "touch" }}>
        <div style={{ width: SLIP_W * scale, height: h * scale }} className="mx-auto">
          <div ref={inner} style={{ width: SLIP_W, transform: `scale(${scale})`, transformOrigin: "top left" }}>{children}</div>
        </div>
      </div>
      {fit < 1 && (
        <div className="absolute bottom-3 right-3 flex items-center gap-1 rounded-full bg-[#1d1519]/90 p-1 text-[#f7eff2] shadow-lg ring-1 ring-white/10 backdrop-blur">
          <button type="button" aria-label="Zoom out" disabled={!zoomed} onClick={() => go(-1)} className="flex size-9 cursor-pointer items-center justify-center rounded-full disabled:opacity-30"><Minus className="size-4" /></button>
          <span className="num w-10 text-center text-[12px]">{Math.round(scale * 100)}%</span>
          <button type="button" aria-label="Zoom in" disabled={scale >= steps[steps.length - 1]} onClick={() => go(1)} className="flex size-9 cursor-pointer items-center justify-center rounded-full disabled:opacity-30"><Plus className="size-4" /></button>
        </div>
      )}
    </div>
  );
}

/** Light/dark switch shown at the top of each page on phones. */
function ThemeButton({ className }: { className?: string }) {
  const { theme, toggle } = useTheme();
  return (
    <button type="button" onClick={toggle} aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
      className={cx("flex size-10 cursor-pointer items-center justify-center rounded-full text-ink-2 ring-1 ring-line transition-colors hover:text-ink active:scale-95", className)}>
      {theme === "dark" ? <Sun className="size-[18px]" /> : <Moon className="size-[18px]" />}
    </button>
  );
}
