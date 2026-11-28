import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Calculator, ChevronLeft, ChevronRight, Download, Eye, FileDown, FileSpreadsheet, FileText, Landmark, Lock, Printer, RotateCcw, Search, Unlock } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import type { Payslip as Slip, PayrollRun, SlipTemplate } from "../../lib/types";
import { Badge, Button, Empty, Field, IconButton, Modal, PageHeader, Skeleton, useToast } from "../../components/ui";
import { buildRegister, downloadRegisterXlsx } from "../../lib/register";
import { isStaleChunkError, reloadForNewVersion } from "../../lib/staleChunk";
import { useSettings } from "../../lib/hooks";
import { computeSlip, leaveYearStart, loanDue, type SlipExtras } from "../../lib/payroll";
import { hasFeature } from "../../lib/features";
import { buildEcr, currentFy, downloadBankFile, downloadBlob, downloadEsi, downloadTdsRegister, fyLabel, fyMonths } from "../../lib/exports";
import Payslip from "../../components/Payslip";
import { daysInMonth, firstOfMonth, initials, money, monthLabel, parseYmd, ymd } from "../../lib/format";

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
  const [xlsx, setXlsx] = useState<{ branches: { id: string; name: string }[]; branchOf: Map<string, string>; branch: string } | null>(null);
  const [xlsxBusy, setXlsxBusy] = useState(false);
  const [tds, setTds] = useState<number | null>(null);

  /** Opens the register export: multi-branch firms pick a branch (or all) first. */
  async function openRegister() {
    const [{ data: b }, { data: e }] = await Promise.all([
      firm?.multi_branch ? supabase.from("branches").select("id, name").order("name") : Promise.resolve({ data: [] as { id: string; name: string }[] }),
      supabase.from("employees").select("id, branch_id"),
    ]);
    const names = new Map((b ?? []).map((x) => [x.id, x.name]));
    const branchOf = new Map((e ?? []).map((x) => [x.id, x.branch_id ? names.get(x.branch_id) ?? "" : ""]));
    const opts = { branches: b ?? [], branchOf, branch: "" };
    if (!firm?.multi_branch || !(b ?? []).length) return downloadRegister(opts);
    setXlsx(opts);
  }

  async function downloadRegister(opts: NonNullable<typeof xlsx>) {
    if (!firm || !settings) return;
    setXlsxBusy(true);
    try {
      const reg = buildRegister(slips, firm, month, settings.custom_components ?? [], (id) => opts.branchOf.get(id) ?? "", opts.branch || null);
      if (!reg.rows.length) { toast("error", "No payslips for that branch this month."); return; }
      const suffix = opts.branch ? `-${opts.branch.replace(/[^A-Za-z0-9]+/g, "-")}` : "";
      await downloadRegisterXlsx(reg, `Salary-Register-${firm.code}-${month.slice(0, 7)}${suffix}.xlsx`);
      toast("ok", `Salary register downloaded (${reg.rows.length} employees)`);
      setXlsx(null);
    } catch (err) {
      if (isStaleChunkError(err)) { toast("ok", "The app was updated. Reloading, then click Excel register again."); reloadForNewVersion(); return; }
      toast("error", (err as Error).message);
    }
    finally { setXlsxBusy(false); }
  }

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

  async function generate() {
    if (!settings || !firm) return;
    setBusy(true);
    const end = ymd(new Date(parseYmd(month).getFullYear(), parseYmd(month).getMonth(), daysInMonth(month)));
    const { data: existing } = await supabase.from("payroll_runs").select("id").eq("month", month).maybeSingle();
    // Approved expense claims are paid with this payroll; recalculating first puts last time's claims back in the queue.
    const claimsOn = hasFeature(firm, "reimbursements");
    if (claimsOn && existing) await supabase.from("reimbursements").update({ status: "approved", paid_run_id: null }).eq("paid_run_id", existing.id);
    const { data: claims } = claimsOn
      ? await supabase.from("reimbursements").select("id, employee_id, amount").eq("status", "approved").is("paid_run_id", null).lte("claim_date", end)
      : { data: [] as { id: string; employee_id: string; amount: number }[] };
    const [{ data: emps }, { data: att }, { data: hol }, { data: amounts }, { data: loans }, { data: recs }] = await Promise.all([
      supabase.from("employees").select("*").eq("status", "active"),
      supabase.from("attendance").select("*").gte("date", month).lte("date", end),
      supabase.from("holidays").select("*").gte("date", month).lte("date", end),
      supabase.from("employee_head_amounts").select("employee_id, head_id, amount"),
      supabase.from("loans").select("*").eq("closed", false).lte("start_month", month),
      supabase.from("loan_recoveries").select("loan_id, amount, run_id"),
    ]);
    // "Changes every month" amounts entered on the Monthly inputs page.
    const { data: mi } = await supabase.from("monthly_inputs").select("employee_id, head_id, amount").eq("month", month);
    // Yearly leave quotas: paid leave already taken this leave year, before this month.
    const ys = leaveYearStart(settings, month);
    const usedBefore = new Map<string, number>();
    if (ys < month) {
      const { data: prior } = await supabase.from("attendance").select("employee_id").eq("status", "paid_leave").gte("date", ys).lt("date", month);
      for (const x of prior ?? []) usedBefore.set(x.employee_id, (usedBefore.get(x.employee_id) ?? 0) + 1);
    }
    // Balance before this month = principal minus everything recovered in other months (this month is recalculated).
    const recovered = new Map<string, number>();
    for (const x of recs ?? []) if (x.run_id !== existing?.id) recovered.set(x.loan_id, (recovered.get(x.loan_id) ?? 0) + Number(x.amount));
    const extrasFor = (empId: string): SlipExtras => ({
      headAmounts: new Map((amounts ?? []).filter((a) => a.employee_id === empId).map((a) => [a.head_id, Number(a.amount)])),
      paidLeaveBefore: usedBefore.get(empId) ?? 0,
      monthly: new Map((mi ?? []).filter((a) => a.employee_id === empId).map((a) => [a.head_id, Number(a.amount)])),
      loans: (loans ?? []).filter((l) => l.employee_id === empId)
        .map((l) => ({ id: l.id, name: l.name, amount: Math.round(loanDue(l, month, recovered.get(l.id) ?? 0)) }))
        .filter((l) => l.amount > 0),
    });
    const eligible = (emps ?? []).filter((e) => (!e.date_of_joining || e.date_of_joining <= end) && (!e.date_of_exit || e.date_of_exit >= month));
    if (!eligible.length) { setBusy(false); return toast("error", "No active employees for this month."); }

    // No payslip for someone with nothing earned this month (e.g. salary not set up yet, or no paid days).
    const computed = eligible.map((e) => {
      const s = computeSlip(e, settings, month, (att ?? []).filter((a) => a.employee_id === e.id), hol ?? [], extrasFor(e.id));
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
    await supabase.from("payslips").delete().eq("run_id", r.id);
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

  function exportCsv() {
    const head = ["Emp code", "Name", "Paid days", "LOP days", "Gross", "Deductions", "Net pay", "Bank", "Account", "IFSC"];
    const rows = slips.map((s) => { const e = s.snapshot.employee; return [e.emp_code, e.full_name, s.snapshot.attendance.paid_days, s.snapshot.attendance.lop_days, s.gross, s.total_deductions, s.net_pay, e.bank_name ?? "", e.bank_account ?? "", e.ifsc ?? ""]; });
    const csv = [head, ...rows].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `payroll-${month.slice(0, 7)}.csv`; a.click();
  }

  const tag = () => `${firm?.code ?? "firm"}-${month.slice(0, 7)}`;
  const guardFinal = () => { if (run?.status !== "finalized") toast("ok", "Tip: finalize payroll first so the file matches the locked payslips."); };

  async function bankFile() {
    guardFinal();
    try {
      const r = await downloadBankFile(slips, `Salary ${monthLabel(month)}`, `Bank-Transfer-${tag()}.xlsx`);
      toast(r.missing ? "error" : "ok", r.missing ? `Downloaded ${r.count} rows. ${r.missing} have no account number or a wrong IFSC (marked red): fix them in Employees.` : `Bank transfer file downloaded (${r.count} employees)`);
    } catch (err) { toast("error", (err as Error).message); }
  }
  function ecrFile() {
    guardFinal();
    const r = buildEcr(slips, Number(settings?.pf_rate) || 12);
    if (!r.count) return toast("error", r.skipped.length ? `No valid 12-digit UANs. Add UANs in Employees (${r.skipped.length} employees with PF have none).` : "No PF was deducted this month.");
    downloadBlob(r.text, "text/plain", `ECR-${tag()}.txt`);
    toast(r.skipped.length ? "error" : "ok", r.skipped.length ? `ECR downloaded for ${r.count}. Skipped ${r.skipped.length} without a 12-digit UAN: ${r.skipped.slice(0, 3).join(", ")}${r.skipped.length > 3 ? "…" : ""}` : `ECR file downloaded (${r.count} members)`);
  }
  async function esiFile() {
    guardFinal();
    try {
      const n = await downloadEsi(slips, monthLabel(month), `ESI-${tag()}.xlsx`);
      toast(n ? "ok" : "error", n ? `ESI file downloaded (${n} employees). Rows without a 10-digit IP number are marked red.` : "No ESI was deducted this month.");
    } catch (err) { toast("error", (err as Error).message); }
  }
  async function tdsRegister(fy: number) {
    const { data } = await supabase.from("payslips").select("month, employee_id, snapshot, gross, net_pay, payroll_runs!inner(status)").in("month", fyMonths(fy)).eq("payroll_runs.status", "finalized");
    try {
      const n = await downloadTdsRegister((data as never) ?? [], fy, firm?.name ?? "", `TDS-Register-${firm?.code}-${fyLabel(fy).replace(/\s/g, "")}.xlsx`);
      toast(n ? "ok" : "error", n ? `TDS register downloaded (${n} employees)` : `No finalized payroll in ${fyLabel(fy)}.`);
    } catch (err) { toast("error", (err as Error).message); }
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
          {hasFeature(firm, "tds") && <Button variant="secondary" icon={<FileText className="size-4" />} onClick={() => setTds(currentFy(parseYmd(month)))}>TDS & Form 16</Button>}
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
              <label className="flex items-center gap-2 text-[13px] text-ink-3">Format
                <select className="input h-8 w-auto" value={tpl} onChange={(e) => setTemplate(e.target.value as SlipTemplate)}>
                  <option value="classic">Classic</option><option value="modern">Modern</option><option value="compact">Compact</option>
                </select>
              </label>
              <Button size="sm" icon={<FileSpreadsheet className="size-4" />} loading={xlsxBusy && !xlsx} onClick={openRegister}>Excel register</Button>
              {hasFeature(firm, "bank_file")
                ? <Button size="sm" variant="secondary" icon={<Landmark className="size-4" />} onClick={bankFile}>Bank transfer file</Button>
                : <Button size="sm" variant="secondary" icon={<Download className="size-4" />} onClick={exportCsv}>Bank CSV</Button>}
              {hasFeature(firm, "statutory") && <>
                <Button size="sm" variant="secondary" icon={<FileDown className="size-4" />} onClick={ecrFile}>PF ECR</Button>
                <Button size="sm" variant="secondary" icon={<FileDown className="size-4" />} onClick={esiFile}>ESI file</Button>
              </>}
              <Button size="sm" variant="secondary" icon={<Printer className="size-4" />} onClick={() => window.open(printUrl(), "_blank")}>Print all slips</Button>
              {finalized
                ? <Button size="sm" variant="secondary" icon={<Unlock className="size-4" />} onClick={() => setStatus("draft")}>Reopen</Button>
                : <Button size="sm" icon={<Lock className="size-4" />} onClick={() => setStatus("finalized")}>Finalize payroll</Button>}
            </div>
          </div>
          <div className="overflow-x-auto">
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
                        <IconButton label={`Print ${e.full_name}'s slip`} onClick={() => window.open(printUrl(s.employee_id), "_blank")}><Printer className="size-4" /></IconButton>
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
      <Modal open={tds !== null} onClose={() => setTds(null)} title="TDS & Form 16" description="From finalized payroll for the chosen financial year (April to March)."
        footer={<Button variant="secondary" onClick={() => setTds(null)}>Close</Button>}>
        {tds !== null && (
          <div className="space-y-4">
            <Field label="Financial year">
              <select className="input" value={tds} onChange={(e) => setTds(Number(e.target.value))}>
                {[0, 1, 2, 3].map((i) => { const y = currentFy() - i; return <option key={y} value={y}>{fyLabel(y)}</option>; })}
              </select>
            </Field>
            <div className="grid gap-2 sm:grid-cols-2">
              <Button variant="secondary" icon={<FileSpreadsheet className="size-4" />} onClick={() => tdsRegister(tds)}>TDS register (Excel)</Button>
              <Button icon={<Printer className="size-4" />} onClick={() => window.open(`/app/form16/${tds}`, "_blank")}>Form 16 Part B (print)</Button>
            </div>
            <p className="text-[12px] text-ink-3">Part A of Form 16 (the TDS certificate with challan details) comes from the TRACES portal. Give employees both parts.</p>
          </div>
        )}
      </Modal>
      <Modal open={!!xlsx} onClose={() => setXlsx(null)} title="Download salary register" description={`Excel sheet for ${monthLabel(month)}, one row per employee with a Total row.`}
        footer={<><Button variant="secondary" onClick={() => setXlsx(null)}>Cancel</Button><Button icon={<FileSpreadsheet className="size-4" />} loading={xlsxBusy} onClick={() => downloadRegister(xlsx!)}>Download</Button></>}>
        {xlsx && (
          <Field label="Branch">
            <select className="input" value={xlsx.branch} onChange={(e) => setXlsx({ ...xlsx, branch: e.target.value })}>
              <option value="">All branches (one sheet, with a Branch column)</option>
              {xlsx.branches.map((b) => <option key={b.id} value={b.name}>{b.name}</option>)}
            </select>
          </Field>
        )}
      </Modal>
    </>
  );
}
