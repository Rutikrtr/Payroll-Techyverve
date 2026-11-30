import { kindFor, rosterEntry, rosterOn, type Roster } from "../../lib/roster";
import { applyMissedRule } from "../../lib/verify";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Calculator, ChevronLeft, ChevronRight, Download, Eye, FileText, Lock, Printer, RotateCcw, Search, Unlock } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { onMonthlyPage, type Payslip as Slip, type PayrollRun, type SlipTemplate } from "../../lib/types";
import { Badge, Button, Empty, IconButton, Modal, PageHeader, Skeleton, useToast } from "../../components/ui";
import { useSettings } from "../../lib/hooks";
import { computeSlip, leaveYearStart, loanDue, type SlipExtras } from "../../lib/payroll";
import { hasFeature } from "../../lib/features";
import Payslip from "../../components/Payslip";
import { daysInMonth, firstOfMonth, initials, money, monthLabel, parseYmd, today, ymd } from "../../lib/format";

export default function Payroll() {
  const { firm } = useAuth();
  const { settings } = useSettings();
  const toast = useToast();
  const [month, setMonth] = useState(() => { const d = new Date(); return ymd(new Date(d.getFullYear(), d.getMonth() - (d.getDate() < 25 ? 1 : 0), 1)); });
  const [run, setRun] = useState<PayrollRun | null | undefined>(undefined);
  const [slips, setSlips] = useState<(Slip & { employees?: { full_name: string } })[]>([]);
  const [history, setHistory] = useState<PayrollRun[]>([]);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  const [preview, setPreview] = useState<Slip | null>(null);
  const [template, setTemplate] = useState<SlipTemplate | null>(null);

  async function load() {
    setRun(undefined);
    const [{ data: r }, { data: h }] = await Promise.all([
      supabase.from("payroll_runs").select("*").eq("month", month).maybeSingle(),
      supabase.from("payroll_runs").select("*").order("month", { ascending: false }).limit(12),
    ]);
    setRun(r); setHistory(h ?? []);
    if (r) {
      const { data } = await supabase.from("payslips").select("*").eq("run_id", r.id);
      setSlips((data ?? []).sort((a, b) => a.snapshot.employee.emp_code.localeCompare(b.snapshot.employee.emp_code)));
    } else setSlips([]);
  }
  useEffect(() => { load(); }, [month]);

  const nowHHMM = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
  async function generate() {
    if (!settings || !firm) return;
    setBusy(true);
    const end = ymd(new Date(parseYmd(month).getFullYear(), parseYmd(month).getMonth(), daysInMonth(month)));
    const fail = (msg: string) => { setBusy(false); toast("error", `${msg} Nothing was changed. Check your internet and try again.`); };
    const { data: existing, error: e0 } = await supabase.from("payroll_runs").select("id, status").eq("month", month).maybeSingle();
    if (e0) return fail("Couldn't check this month's payroll.");
    // Another admin may have finalized it since this page loaded: never reopen it from here.
    if (existing?.status === "finalized") { setBusy(false); load(); return toast("error", "This payroll was finalized. Reopen it first to recalculate."); }
    const claimsOn = hasFeature(firm, "reimbursements");
    // Load everything first; if any read fails, stop before changing anything (a missing attendance list would
    // otherwise make everyone look absent).
    const [{ data: emps, error: r1 }, { data: att, error: r2 }, { data: hol, error: r3 }, { data: amounts, error: r4 }, { data: loans, error: r5 }, { data: recs, error: r6 }] = await Promise.all([
      supabase.from("employees").select("*").eq("status", "active"),
      supabase.from("attendance").select("*").gte("date", month).lte("date", end),
      supabase.from("holidays").select("*").gte("date", month).lte("date", end),
      supabase.from("employee_head_amounts").select("employee_id, head_id, amount"),
      supabase.from("loans").select("*").eq("closed", false).lte("start_month", month),
      supabase.from("loan_recoveries").select("loan_id, amount, run_id"),
    ]);
    // "Changes every month" amounts entered on the Monthly inputs page.
    const { data: mi, error: r7 } = await supabase.from("monthly_inputs").select("employee_id, head_id, amount").eq("month", month);
    // Yearly leave quotas: paid leave already taken this leave year, before this month.
    const ys = leaveYearStart(settings, month);
    const usedBefore = new Map<string, number>();
    let r8 = null;
    if (ys < month) {
      const { data: prior, error } = await supabase.from("attendance").select("employee_id").eq("status", "paid_leave").gte("date", ys).lt("date", month);
      r8 = error;
      for (const x of prior ?? []) usedBefore.set(x.employee_id, (usedBefore.get(x.employee_id) ?? 0) + 1);
    }
    // Approved expense claims are paid with this payroll; recalculating puts last time's claims back in the queue.
    const { data: claimRows, error: r9 } = claimsOn
      ? await supabase.from("reimbursements").select("id, employee_id, amount, status, paid_run_id").lte("claim_date", end)
          .or(existing ? `and(status.eq.approved,paid_run_id.is.null),paid_run_id.eq.${existing.id}` : "and(status.eq.approved,paid_run_id.is.null)")
      : { data: [] as { id: string; employee_id: string; amount: number }[], error: null };
    if (r1 || r2 || r3 || r4 || r5 || r6 || r7 || r8 || r9) return fail("Couldn't load all the data for this month.");
    const claims = claimRows ?? [];
    // Balance before this month = principal minus everything recovered in other months (this month is recalculated).
    const recovered = new Map<string, number>();
    for (const x of recs ?? []) if (x.run_id !== existing?.id) recovered.set(x.loan_id, (recovered.get(x.loan_id) ?? 0) + Number(x.amount));
    const monthlyAllowed = new Set((settings?.custom_components ?? []).filter((c) => c.calc === "monthly" || onMonthlyPage(c)).map((c) => c.id));
    // Weekly roster: each rostered person's own working days and weekly offs.
    let rosters: Roster[] = [];
    if (rosterOn(firm)) {
      const { data: rs, error: re } = await supabase.from("employee_rosters").select("employee_id, effective_from, days");
      if (re) return fail("Couldn't load the weekly roster.");
      rosters = (rs as Roster[]) ?? [];
    }
    const holSet = new Set((hol ?? []).map((h) => h.date));
    const extrasFor = (empId: string): SlipExtras => ({
      kindOf: (d: string) => { const en = rosterEntry(rosters, empId, d); return en ? kindFor(d, settings, holSet, en) : null; },
      headAmounts: new Map((amounts ?? []).filter((a) => a.employee_id === empId).map((a) => [a.head_id, Number(a.amount)])),
      paidLeaveBefore: usedBefore.get(empId) ?? 0,
      // Typed monthly amounts; for a regular head only while it's still ticked for Monthly inputs.
      monthly: new Map((mi ?? []).filter((a) => a.employee_id === empId && monthlyAllowed.has(a.head_id)).map((a) => [a.head_id, Number(a.amount)])),
      loans: (loans ?? []).filter((l) => l.employee_id === empId)
        .map((l) => ({ id: l.id, name: l.name, amount: Math.round(loanDue(l, month, recovered.get(l.id) ?? 0)) }))
        .filter((l) => l.amount > 0),
    });
    const eligible = (emps ?? []).filter((e) => (!e.date_of_joining || e.date_of_joining <= end) && (!e.date_of_exit || e.date_of_exit >= month));
    if (!eligible.length) { setBusy(false); return toast("error", "No active employees for this month."); }

    // No payslip for someone with nothing earned this month (e.g. salary not set up yet, or no paid days).
    const computed = eligible.map((e) => {
      // Missed mid-shift verification: the firm's rule (half day / absent) applies to that day here.
      const mine0 = (att ?? []).filter((a) => a.employee_id === e.id);
      const { rows: mineAtt } = applyMissedRule(mine0, settings, firm, e, today(), nowHHMM(), (d) => rosterEntry(rosters, e.id, d));
      const s = computeSlip(e, settings, month, mineAtt, hol ?? [], extrasFor(e.id));
      // Reimbursements are paid in full on top of salary; they are not part of PF/ESI/TDS wages (added after those).
      const mine = (claims ?? []).filter((c) => c.employee_id === e.id);
      const reimb = Math.round(mine.reduce((t, c) => t + Number(c.amount), 0));
      if (reimb > 0) {
        s.earnings.push({ key: "reimb", label: "Reimbursement", amount: reimb, group: "variable" });
        s.gross += reimb; s.net_pay = Math.max(0, s.gross - s.total_deductions);
      }
      return { e, s, claimIds: mine.map((c) => c.id) };
    }).filter(({ s }) => s.gross > 0);
    if (!computed.length) { setBusy(false); return toast("error", "No one has earnings this month. Check salaries and attendance."); }
    const totals = computed.reduce((t, x) => ({ g: t.g + x.s.gross, n: t.n + x.s.net_pay }), { g: 0, n: 0 });

    const { data: r, error } = await supabase.from("payroll_runs").upsert({
      firm_id: firm.id, month, status: "draft", total_gross: totals.g, total_net: totals.n, employee_count: computed.length,
    }, { onConflict: "firm_id,month" }).select().single();
    if (error) { setBusy(false); return toast("error", error.message); }
    const { error: eDel } = await supabase.from("payslips").delete().eq("run_id", r.id);
    if (eDel) { setBusy(false); return toast("error", eDel.message); }
    const { data: inserted, error: e2 } = await supabase.from("payslips").insert(computed.map(({ e, s }) => ({
      run_id: r.id, firm_id: firm.id, employee_id: e.id, month, snapshot: s, gross: s.gross, total_deductions: s.total_deductions, net_pay: s.net_pay,
    }))).select("id, employee_id");
    if (e2) { setBusy(false); return toast("error", e2.message); }
    // Record each loan recovery against its payslip so balances stay correct month to month.
    const slipOf = new Map((inserted ?? []).map((p) => [p.employee_id, p.id]));
    const recoveries = computed.flatMap(({ e, s }) => s.deductions.filter((d) => d.loan_id).map((d) => ({
      loan_id: d.loan_id!, payslip_id: slipOf.get(e.id)!, firm_id: firm.id, run_id: r.id, month, amount: d.amount,
    })));
    if (recoveries.length) {
      const { error: e3 } = await supabase.from("loan_recoveries").insert(recoveries);
      if (e3) { setBusy(false); return toast("error", e3.message); }
    }
    const paidClaims = computed.flatMap((x) => x.claimIds);
    // Claims paid with this month last time but not included now (e.g. that person has no payslip) go back to the queue.
    const dropped = claims.filter((c) => (c as { paid_run_id?: string | null }).paid_run_id === r.id && !paidClaims.includes(c.id)).map((c) => c.id);
    if (dropped.length) {
      const { error: eDrop } = await supabase.from("reimbursements").update({ status: "approved", paid_run_id: null }).in("id", dropped);
      if (eDrop) { setBusy(false); return toast("error", eDrop.message); }
    }
    if (paidClaims.length) {
      const { error: e4 } = await supabase.from("reimbursements").update({ status: "paid", paid_run_id: r.id }).in("id", paidClaims);
      if (e4) { setBusy(false); return toast("error", e4.message); }
    }
    setBusy(false);
    toast("ok", `Payroll calculated for ${computed.length} employees`);
    load();
  }

  async function setStatus(status: "draft" | "finalized") {
    const { error } = await supabase.from("payroll_runs").update({ status, finalized_at: status === "finalized" ? new Date().toISOString() : null }).eq("id", run!.id);
    if (error) return toast("error", error.message);
    toast("ok", status === "finalized" ? "Payroll finalized and locked. Payslips are ready." : "Payroll reopened for changes");
    load();
  }

  function shift(n: number) { const d = parseYmd(month); setMonth(ymd(new Date(d.getFullYear(), d.getMonth() + n, 1))); }

  const list = useMemo(() => slips.filter((s) => [s.snapshot.employee.full_name, s.snapshot.employee.emp_code].some((v) => v.toLowerCase().includes(q.toLowerCase()))), [slips, q]);
  const tpl = template ?? settings?.slip_template ?? "classic";
  const totalDed = slips.reduce((t, s) => t + Number(s.total_deductions), 0);
  const lopTotal = slips.reduce((t, s) => t + s.snapshot.attendance.lop_days, 0);
  const finalized = run?.status === "finalized";
  const printUrl = (emp?: string) => `/app/slips/${run?.id}?template=${tpl}${emp ? `&emp=${emp}` : ""}`;

  return (
    <>
      <PageHeader title="Payroll & payslips" subtitle="Calculate from attendance and your deduction rules, review, then finalize and print."
        actions={<>
          <div className="flex items-center rounded-lg bg-white ring-1 ring-line">
            <IconButton label="Previous month" onClick={() => shift(-1)}><ChevronLeft className="size-4" /></IconButton>
            <span className="min-w-[132px] text-center font-medium">{monthLabel(month)}</span>
            <IconButton label="Next month" onClick={() => shift(1)} disabled={month >= firstOfMonth()}><ChevronRight className="size-4" /></IconButton>
          </div>
          {!finalized && <Button loading={busy} icon={run ? <RotateCcw className="size-4" /> : <Calculator className="size-4" />} onClick={generate}>{run ? "Recalculate" : "Run payroll"}</Button>}
        </>} />

      {run === undefined ? <Skeleton className="h-72" /> : !run ? (
        <div className="card">
          <Empty icon={<Calculator className="size-6" />} title={`No payroll for ${monthLabel(month)} yet`}
            body="Make sure attendance for the month is complete, then run payroll. You can recalculate any time before finalizing."
            action={<div className="flex gap-2"><Link to="/app/attendance"><Button variant="secondary">Review attendance</Button></Link><Button loading={busy} onClick={generate} icon={<Calculator className="size-4" />}>Run payroll</Button></div>} />
        </div>
      ) : (<>
        <div className="grid gap-4 grid-cols-2 xl:grid-cols-4">
          <div className="col-span-2 xl:col-span-1 rounded-xl bg-wine-700 p-5 text-white shadow-card">
            <div className="flex items-center justify-between text-[13px] text-white/70">Net payout <Badge tone={finalized ? "ok" : "warn"} dot>{finalized ? "Finalized" : "Draft"}</Badge></div>
            <div className="num mt-2 font-display text-[32px] font-medium tracking-[-0.03em]">{money(Number(run.total_net))}</div>
            <div className="text-[12px] text-white/60">{run.employee_count} employees</div>
          </div>
          {[["Gross earnings", money(Number(run.total_gross))], ["Total deductions", money(totalDed)], ["Loss-of-pay days", String(lopTotal)]].map(([k, v]) => (
            <div key={k} className="card p-5"><div className="text-[13px] text-ink-3">{k}</div><div className="num mt-2 font-display text-[26px] font-medium tracking-[-0.02em]">{v}</div></div>
          ))}
        </div>

        <div className="card mt-4 overflow-hidden">
          <div className="flex flex-col gap-3 border-b border-line p-3 2xl:flex-row 2xl:items-center 2xl:justify-between">
            <div className="flex flex-1 items-center gap-2 px-1">
              <Search className="size-4 text-ink-4" aria-hidden />
              <input aria-label="Search payslips" className="h-8 flex-1 bg-transparent outline-none placeholder:text-ink-4" placeholder="Search employee…" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Link to="/app/downloads"><Button size="sm" variant="secondary" icon={<Download className="size-4" />}>Downloads</Button></Link>
              {finalized
                ? <Button size="sm" variant="secondary" icon={<Unlock className="size-4" />} onClick={() => setStatus("draft")}>Reopen</Button>
                : <Button size="sm" icon={<Lock className="size-4" />} onClick={() => setStatus("finalized")}>Finalize payroll</Button>}
            </div>
          </div>
          <div className="table-scroll overflow-auto">
            <table className="w-full min-w-[860px]">
              <thead><tr>
                <th className="th">Employee</th><th className="th text-right">Paid / payable</th><th className="th text-right">LOP</th>
                <th className="th text-right">Gross</th><th className="th text-right">Deductions</th><th className="th text-right">Net pay</th><th className="th w-24 text-right">Slip</th>
              </tr></thead>
              <tbody>
                {list.map((s) => {
                  const e = s.snapshot.employee, a = s.snapshot.attendance;
                  return (
                    <tr key={s.id} className="hover:bg-canvas/60">
                      <td className="td"><div className="flex items-center gap-3">
                        <div className="flex size-8 items-center justify-center rounded-full bg-wine-50 text-[12px] font-semibold text-wine-700">{initials(e.full_name)}</div>
                        <div><div className="font-medium">{e.full_name}</div><div className="text-[12px] text-ink-3">{e.emp_code} · {e.designation || "—"}</div></div>
                      </div></td>
                      <td className="td num text-right">{a.paid_days} <span className="text-ink-4">/ {a.basis_days}</span></td>
                      <td className="td num text-right">{a.lop_days > 0 ? <span className="text-bad">{a.lop_days}</span> : <span className="text-ink-4">0</span>}</td>
                      <td className="td num text-right">{money(Number(s.gross))}</td>
                      <td className="td num text-right text-ink-2">−{money(Number(s.total_deductions))}</td>
                      <td className="td num text-right font-semibold">{money(Number(s.net_pay))}</td>
                      <td className="td"><div className="flex justify-end">
                        <IconButton label={`Preview ${e.full_name}'s slip`} onClick={() => setPreview(s)}><Eye className="size-4" /></IconButton>
                      </div></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </>)}

      {history.length > 0 && (
        <section className="card mt-4 p-5">
          <h2 className="text-[16px] font-medium">Payroll history</h2>
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {history.map((h) => (
              <button key={h.id} onClick={() => setMonth(h.month)} className={`flex items-center justify-between rounded-xl p-3 text-left ring-1 cursor-pointer transition ${h.month === month ? "bg-wine-50 ring-wine-300" : "ring-line hover:ring-ink-4"}`}>
                <div><div className="font-medium">{monthLabel(h.month)}</div><div className="num text-[12px] text-ink-3">{money(Number(h.total_net))} · {h.employee_count} emp</div></div>
                {h.status === "finalized" ? <Lock className="size-4 text-ok" aria-label="Finalized" /> : <FileText className="size-4 text-warn" aria-label="Draft" />}
              </button>
            ))}
          </div>
        </section>
      )}

      <Modal open={!!preview} onClose={() => setPreview(null)} wide title="Payslip preview" description={preview ? `${preview.snapshot.employee.full_name} · ${monthLabel(month)}` : ""}
        footer={<><Button variant="secondary" onClick={() => setPreview(null)}>Close</Button><Button icon={<Printer className="size-4" />} onClick={() => window.open(printUrl(preview!.employee_id), "_blank")}>Print / Save PDF</Button></>}>
        {preview && firm && settings && <div className="overflow-x-auto"><div className="min-w-[640px]"><Payslip firm={firm} opts={{ ...settings, slip_template: tpl }} month={month} slip={preview.snapshot} /></div></div>}
      </Modal>
    </>
  );
}
