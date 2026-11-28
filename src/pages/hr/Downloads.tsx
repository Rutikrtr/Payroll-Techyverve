import { useEffect, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Download, Eye, FileSpreadsheet, FileText, Landmark, Printer, ReceiptIndianRupee, ScrollText, ShieldCheck, Table2 } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useSettings } from "../../lib/hooks";
import { hasFeature } from "../../lib/features";
import { Badge, Button, IconButton, PageHeader, Skeleton, useToast } from "../../components/ui";
import { firstOfMonth, monthLabel, parseYmd, ymd } from "../../lib/format";
import { buildRegister, downloadRegisterXlsx } from "../../lib/register";
import { buildEcr, buildSheet, currentFy, downloadBankFile, downloadBlob, downloadEsi, downloadTdsRegister, fyLabel, fyMonths } from "../../lib/exports";
import { isStaleChunkError, reloadForNewVersion } from "../../lib/staleChunk";
import type { Payslip, PayrollRun, SlipTemplate } from "../../lib/types";

const shift = (m: string, n: number) => { const d = parseYmd(m); return ymd(new Date(d.getFullYear(), d.getMonth() + n, 1)); };

function Report({ icon, title, desc, format, children }: { icon: ReactNode; title: string; desc: string; format: string; children: ReactNode }) {
  return (
    <div className="card flex flex-col gap-4 p-5 sm:flex-row sm:items-center">
      <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-wine-50 text-wine-700">{icon}</div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2"><h3 className="text-[15px] font-medium">{title}</h3><Badge>{format}</Badge></div>
        <p className="mt-0.5 text-[13px] text-ink-3">{desc}</p>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">{children}</div>
    </div>
  );
}

/** Every file the firm can view or download, by month: salary sheet, register, payslips, bank, PF/ESI, TDS. */
export default function Downloads() {
  const { firm } = useAuth();
  const { settings } = useSettings();
  const toast = useToast();
  const [month, setMonth] = useState(() => { const d = new Date(); return ymd(new Date(d.getFullYear(), d.getMonth() - (d.getDate() < 25 ? 1 : 0), 1)); });
  const [run, setRun] = useState<PayrollRun | null | undefined>(undefined);
  const [slips, setSlips] = useState<Payslip[]>([]);
  const [branches, setBranches] = useState<{ id: string; name: string }[]>([]);
  const [branchOf, setBranchOf] = useState<Map<string, string>>(new Map());
  const [branch, setBranch] = useState("");
  const [tpl, setTpl] = useState<SlipTemplate | "">("");
  const [fy, setFy] = useState(currentFy());
  const [busy, setBusy] = useState("");

  useEffect(() => {
    (async () => {
      const [{ data: b }, { data: e }] = await Promise.all([
        supabase.from("branches").select("id, name, code").order("name"),
        supabase.from("employees").select("id, branch_id"),
      ]);
      const names = new Map((b ?? []).map((x) => [x.id, x.name]));
      setBranches(firm?.multi_branch ? (b ?? []).sort((x, y) => (Number(x.code) || 999) - (Number(y.code) || 999)) : []);
      setBranchOf(new Map((e ?? []).map((x) => [x.id, x.branch_id ? names.get(x.branch_id) ?? "" : ""])));
    })();
  }, [firm?.multi_branch]);

  useEffect(() => {
    setRun(undefined);
    (async () => {
      const { data: r } = await supabase.from("payroll_runs").select("*").eq("month", month).maybeSingle();
      setRun(r);
      if (r) {
        const { data } = await supabase.from("payslips").select("*").eq("run_id", r.id);
        setSlips((data ?? []).sort((a, b) => a.snapshot.employee.emp_code.localeCompare(b.snapshot.employee.emp_code, undefined, { numeric: true })));
      } else setSlips([]);
    })();
  }, [month]);

  const picked = branch ? slips.filter((s) => branchOf.get(s.employee_id) === branch) : slips;
  const tag = `${firm?.code ?? "firm"}-${month.slice(0, 7)}${branch ? `-${branch.replace(/[^A-Za-z0-9]+/g, "-")}` : ""}`;
  const template = tpl || settings?.slip_template || "classic";
  const none = !run || !picked.length;
  const q = branch ? `?branch=${encodeURIComponent(branch)}` : "";

  async function go(key: string, fn: () => Promise<void> | void) {
    setBusy(key);
    try { await fn(); }
    catch (err) {
      if (isStaleChunkError(err)) { toast("ok", "The app was updated. Reloading, then try again."); reloadForNewVersion(); return; }
      toast("error", (err as Error).message);
    } finally { setBusy(""); }
  }

  const register = () => go("reg", async () => {
    const reg = buildRegister(slips, firm!, month, settings?.custom_components ?? [], (id) => branchOf.get(id) ?? "", branch || null);
    if (!reg.rows.length) return toast("error", "No payslips for that selection.");
    await downloadRegisterXlsx(reg, `Salary-Register-${tag}.xlsx`);
    toast("ok", `Salary register downloaded (${reg.rows.length} employees)`);
  });
  const bank = () => go("bank", async () => {
    const r = await downloadBankFile(picked, `Salary ${monthLabel(month)}`, `Bank-Transfer-${tag}.xlsx`);
    toast(r.missing ? "error" : "ok", r.missing ? `Downloaded ${r.count} rows. ${r.missing} have no account number or a wrong IFSC (marked red): fix them in Employees.` : `Bank transfer file downloaded (${r.count} employees)`);
  });
  const ecr = () => go("ecr", () => {
    const r = buildEcr(picked, Number(settings?.pf_rate) || 12);
    if (!r.count) return toast("error", r.skipped.length ? `No valid 12-digit UANs. Add UANs in Employees (${r.skipped.length} employees with PF have none).` : "No PF was deducted this month.");
    downloadBlob(r.text, "text/plain", `ECR-${tag}.txt`);
    toast(r.skipped.length ? "error" : "ok", r.skipped.length ? `ECR downloaded for ${r.count}. Skipped ${r.skipped.length} without a 12-digit UAN.` : `ECR file downloaded (${r.count} members)`);
  });
  const esi = () => go("esi", async () => {
    const n = await downloadEsi(picked, monthLabel(month), `ESI-${tag}.xlsx`);
    toast(n ? "ok" : "error", n ? `ESI file downloaded (${n} employees)` : "No ESI was deducted this month.");
  });
  const tds = () => go("tds", async () => {
    const { data } = await supabase.from("payslips").select("month, employee_id, snapshot, gross, net_pay, payroll_runs!inner(status)").in("month", fyMonths(fy)).eq("payroll_runs.status", "finalized");
    const n = await downloadTdsRegister((data as never) ?? [], fy, firm?.name ?? "", `TDS-Register-${firm?.code}-${fyLabel(fy).replace(/\s/g, "")}.xlsx`);
    toast(n ? "ok" : "error", n ? `TDS register downloaded (${n} employees)` : `No finalized payroll in ${fyLabel(fy)}.`);
  });
  const allowances = () => go("mi", async () => {
    const [{ data: rows }, { data: emps }] = await Promise.all([
      supabase.from("monthly_inputs").select("employee_id, head_id, amount, meta").eq("month", month),
      supabase.from("employees").select("id, emp_code, full_name"),
    ]);
    const heads = new Map((settings?.custom_components ?? []).map((c) => [c.id, c.name]));
    const who = new Map((emps ?? []).map((e) => [e.id, e]));
    const list = (rows ?? []).filter((r) => !branch || branchOf.get(r.employee_id) === branch)
      .map((r) => { const e = who.get(r.employee_id); const m = (r.meta ?? {}) as Record<string, unknown>; return [e?.emp_code ?? "", e?.full_name ?? "", branchOf.get(r.employee_id) ?? "", heads.get(r.head_id) ?? r.head_id, String(m.from ?? ""), String(m.to ?? ""), Number(m.km ?? 0) || "", Number(m.days ?? 0) || "", Number(m.rate ?? 0) || "", Number(r.amount)]; })
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]), undefined, { numeric: true }));
    if (!list.length) return toast("error", `Nothing entered on Monthly inputs for ${monthLabel(month)}.`);
    const buf = await buildSheet(`Monthly inputs — ${monthLabel(month)}`, [
      { header: "Emp code", width: 10 }, { header: "Name", width: 28 }, { header: "Branch", width: 18 }, { header: "Head", width: 18 }, { header: "From", width: 14 }, { header: "To", width: 14 },
      { header: "KM one way", width: 10 }, { header: "Days", width: 7 }, { header: "Rate", width: 8 }, { header: "Amount", width: 12, money: true },
    ], list, { total: true });
    downloadBlob(buf, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", `Monthly-Inputs-${tag}.xlsx`);
    toast("ok", `Monthly inputs downloaded (${list.length} rows)`);
  });

  const pdf = (path: string) => window.open(path, "_blank");
  const slipUrl = (print?: boolean) => `/app/slips/${run?.id}?template=${template}${branch ? `&branch=${encodeURIComponent(branch)}` : ""}${print ? "" : "&view=1"}`;

  return (
    <>
      <PageHeader title="Downloads" subtitle="View or download every report: salary sheet, payslips, bank file, PF/ESI and TDS."
        actions={<>
          <div className="flex items-center rounded-lg bg-white ring-1 ring-line">
            <IconButton label="Previous month" onClick={() => setMonth(shift(month, -1))}><ChevronLeft className="size-4" /></IconButton>
            <span className="min-w-[132px] text-center font-medium">{monthLabel(month)}</span>
            <IconButton label="Next month" onClick={() => setMonth(shift(month, 1))} disabled={month >= firstOfMonth()}><ChevronRight className="size-4" /></IconButton>
          </div>
          {branches.length > 1 && (
            <select aria-label="Branch" className="input h-10 w-auto" value={branch} onChange={(e) => setBranch(e.target.value)}>
              <option value="">All branches</option>{branches.map((b) => <option key={b.id} value={b.name}>{b.name}</option>)}
            </select>
          )}
        </>} />

      {run === undefined ? <Skeleton className="h-72" /> : (
        <>
          <div className={`mb-4 flex items-center gap-2 rounded-xl px-4 py-3 text-[13px] ring-1 ${!run ? "bg-amber-50 text-amber-800 ring-amber-200" : run.status === "finalized" ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-amber-50 text-amber-800 ring-amber-200"}`}>
            {!run ? `Payroll for ${monthLabel(month)} hasn't been run yet. Run it on Payroll & Slips; files appear here.`
              : run.status === "finalized" ? `${monthLabel(month)} payroll is finalized · ${picked.length} employees${branch ? ` in ${branch}` : ""}.`
              : `${monthLabel(month)} payroll is a draft. Finalize it on Payroll & Slips before sending files to the bank or PF.`}
          </div>

          <h2 className="eyebrow mb-2">Salary</h2>
          <div className="space-y-3">
            <Report icon={<Table2 className="size-5" />} title="Monthly salary sheet" format="PDF"
              desc="The full pagar patrak: branch-wise rows with every pay head, branch totals and grand total, landscape A4.">
              <Button variant="secondary" icon={<Eye className="size-4" />} disabled={none} onClick={() => pdf(`/app/sheet/${month}${q}`)}>View</Button>
              <Button icon={<Download className="size-4" />} disabled={none} onClick={() => pdf(`/app/sheet/${month}${q}${q ? "&" : "?"}print=1`)}>Download PDF</Button>
            </Report>
            <Report icon={<FileSpreadsheet className="size-5" />} title="Salary register" format="Excel"
              desc="Same sheet as an Excel file, one row per employee with a total row.">
              <Button variant="secondary" icon={<Eye className="size-4" />} disabled={none} onClick={() => pdf(`/app/sheet/${month}${q}`)}>View</Button>
              <Button icon={<Download className="size-4" />} disabled={none} loading={busy === "reg"} onClick={register}>Download Excel</Button>
            </Report>
            <Report icon={<FileText className="size-5" />} title="Payslips" format="PDF"
              desc="All payslips for the month, one per page. Pick the design, then view or save as PDF.">
              <select aria-label="Payslip design" className="input h-10 w-auto" value={template} onChange={(e) => setTpl(e.target.value as SlipTemplate)}>
                <option value="classic">Classic</option><option value="modern">Modern</option><option value="compact">Compact</option>
              </select>
              <Button variant="secondary" icon={<Eye className="size-4" />} disabled={none} onClick={() => pdf(slipUrl())}>View</Button>
              <Button icon={<Printer className="size-4" />} disabled={none} onClick={() => pdf(slipUrl(true))}>Download PDF</Button>
            </Report>
            <Report icon={<ReceiptIndianRupee className="size-5" />} title="Monthly inputs" format="Excel"
              desc="Cashier, travel and other monthly amounts entered for this month, with days, km and rate.">
              <Button icon={<Download className="size-4" />} loading={busy === "mi"} onClick={allowances}>Download Excel</Button>
            </Report>
          </div>

          <h2 className="eyebrow mb-2 mt-6">Bank & government</h2>
          <div className="space-y-3">
            <Report icon={<Landmark className="size-5" />} title="Bank transfer file" format="Excel"
              desc="Account number, IFSC and net pay for bulk salary upload. Missing accounts are marked red.">
              <Button icon={<Download className="size-4" />} disabled={none} loading={busy === "bank"} onClick={bank}>Download</Button>
            </Report>
            {hasFeature(firm, "statutory") && <>
              <Report icon={<ShieldCheck className="size-5" />} title="PF ECR" format="Text"
                desc="EPFO ECR file to upload on the unified portal. Needs each employee's 12-digit UAN.">
                <Button icon={<Download className="size-4" />} disabled={none} loading={busy === "ecr"} onClick={ecr}>Download</Button>
              </Report>
              <Report icon={<ShieldCheck className="size-5" />} title="ESI contribution" format="Excel"
                desc="Monthly ESIC contribution sheet with IP numbers and wages.">
                <Button icon={<Download className="size-4" />} disabled={none} loading={busy === "esi"} onClick={esi}>Download</Button>
              </Report>
            </>}
          </div>

          {hasFeature(firm, "tds") && <>
            <h2 className="eyebrow mb-2 mt-6">Yearly</h2>
            <Report icon={<ScrollText className="size-5" />} title="TDS register & Form 16" format="Excel · PDF"
              desc="From finalized payroll of the financial year. Form 16 Part A comes from TRACES.">
              <select aria-label="Financial year" className="input h-10 w-auto" value={fy} onChange={(e) => setFy(Number(e.target.value))}>
                {[0, 1, 2, 3].map((i) => { const y = currentFy() - i; return <option key={y} value={y}>{fyLabel(y)}</option>; })}
              </select>
              <Button variant="secondary" icon={<Download className="size-4" />} loading={busy === "tds"} onClick={tds}>TDS register</Button>
              <Button icon={<Eye className="size-4" />} onClick={() => pdf(`/app/form16/${fy}`)}>Form 16</Button>
            </Report>
          </>}
        </>
      )}
    </>
  );
}
