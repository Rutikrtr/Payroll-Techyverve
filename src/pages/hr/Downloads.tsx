import { useEffect, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Download, Eye, FileSpreadsheet, FileText, FolderOpen, Landmark, Printer, ReceiptIndianRupee, ScrollText, ShieldCheck, Table2 } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useSettings } from "../../lib/hooks";
import { hasFeature } from "../../lib/features";
import { Badge, Button, IconButton, Modal, PageHeader, Skeleton, useToast } from "../../components/ui";
import { firstOfMonth, money, monthLabel, parseYmd, ymd } from "../../lib/format";
import { buildRegister, downloadRegisterXlsx } from "../../lib/register";
import { buildEcr, buildSheet, currentFy, esiOf, tdsOf, downloadBankFile, downloadBlob, downloadEsi, downloadTdsRegister, fyLabel, fyMonths } from "../../lib/exports";
import { chooseFolder, clearFolder, folderName, folderSupported } from "../../lib/saveFile";
import { isStaleChunkError, reloadForNewVersion } from "../../lib/staleChunk";
import { onMonthlyPage, type Payslip, type PayrollRun, type SlipTemplate } from "../../lib/types";

const shift = (m: string, n: number) => { const d = parseYmd(m); return ymd(new Date(d.getFullYear(), d.getMonth() + n, 1)); };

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
  const [folder, setFolder] = useState<string | null>(null);
  useEffect(() => {
    folderName().then(setFolder);
    const saved = (e: Event) => { const d = (e as CustomEvent<{ folder: string; name: string }>).detail; toast("ok", `Saved ${d.name} in the "${d.folder}" folder`); };
    window.addEventListener("payverve-saved", saved);
    return () => window.removeEventListener("payverve-saved", saved);
  }, [toast]);
  async function pickFolder() { const n = await chooseFolder(); if (n) { setFolder(n); toast("ok", `Files will be saved in "${n}"`); } }
  async function resetFolder() { await clearFolder(); setFolder(null); toast("ok", "Files will go to the browser's Downloads folder"); }
  const [fy, setFy] = useState(currentFy());
  const [busy, setBusy] = useState("");
  const [miHead, setMiHead] = useState("");
  const [bw, setBw] = useState("");
  useEffect(() => { if (!bw && branches[0]) setBw(branches[0].name); }, [branches, bw]);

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

  const register = (b: string) => go(b === branch ? "reg" : "regb", async () => {
    const reg = buildRegister(slips, firm!, month, settings?.custom_components ?? [], (id) => branchOf.get(id) ?? "", b || null);
    if (!reg.rows.length) return toast("error", "No payslips for that selection.");
    await downloadRegisterXlsx(reg, `Salary-Register-${firm?.code ?? "firm"}-${month.slice(0, 7)}${b ? `-${b.replace(/[^A-Za-z0-9]+/g, "-")}` : ""}.xlsx`);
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
  /** Monthly-input rows for the chosen head (or all), only employees who have an amount. Columns fit the head type. */
  async function inputsData() {
    const [{ data: typed }, { data: emps }, { data: ha }] = await Promise.all([
      supabase.from("monthly_inputs").select("employee_id, head_id, amount, meta").eq("month", month),
      supabase.from("employees").select("id, emp_code, full_name, name_mr, status"),
      supabase.from("employee_head_amounts").select("employee_id, head_id, amount"),
    ]);
    const heads = new Map((settings?.custom_components ?? []).map((c) => [c.id, c.name]));
    // Regular heads shown on Monthly inputs (e.g. Loan): the usual amount counts unless one was typed for this month.
    const rows = [...(typed ?? [])];
    const has = new Set(rows.map((r) => `${r.employee_id}:${r.head_id}`));
    const active = new Set((emps ?? []).filter((e) => e.status === "active").map((e) => e.id));
    for (const c of (settings?.custom_components ?? []).filter((c) => c.calc !== "monthly" && onMonthlyPage(c)))
      for (const e of active) {
        if (has.has(`${e}:${c.id}`)) continue;
        const amt = c.calc === "per_employee" ? Number((ha ?? []).find((a) => a.employee_id === e && a.head_id === c.id)?.amount ?? 0) : c.calc === "fixed" ? Number(c.value) || 0 : 0;
        if (amt > 0) rows.push({ employee_id: e, head_id: c.id, amount: amt, meta: {} });
      }
    const who = new Map((emps ?? []).map((e) => [e.id, e]));
    const name = miHead ? heads.get(miHead) ?? miHead : "";
    const kind = /travel|प्रवास/i.test(name) ? "travel" : /cash|कॅश/i.test(name) ? "cash" : miHead ? "amount" : "all";
    const list = rows.filter((r) => (!branch || branchOf.get(r.employee_id) === branch) && (!miHead || r.head_id === miHead) && Number(r.amount) > 0)
      .sort((a, b) => (branchOf.get(a.employee_id) ?? "").localeCompare(branchOf.get(b.employee_id) ?? "") || String(who.get(a.employee_id)?.emp_code).localeCompare(String(who.get(b.employee_id)?.emp_code), undefined, { numeric: true }));
    const base = (r: (typeof list)[number]) => { const e = who.get(r.employee_id); return [e?.emp_code ?? "", e?.full_name ?? "", branchOf.get(r.employee_id) ?? ""]; };
    const m = (r: (typeof list)[number]) => (r.meta ?? {}) as Record<string, unknown>;
    const n = (v: unknown) => Number(v ?? 0) || "";
    const spec = kind === "travel"
      ? { cols: ["Code", "Name", "Branch", "From", "To", "KM one way", "Days", "Total KM", "₹ / km", "Amount"], widths: [10, 28, 18, 14, 16, 10, 7, 10, 8, 12],
          row: (r: (typeof list)[number]) => [...base(r), String(m(r).from ?? ""), String(m(r).to ?? branchOf.get(r.employee_id) ?? ""), n(m(r).km), n(m(r).days), Number(m(r).km) && Number(m(r).days) ? Number(m(r).km) * 2 * Number(m(r).days) : "", n(m(r).rate), Number(r.amount)] }
      : kind === "cash"
      ? { cols: ["Code", "Name", "Branch", "Days", "₹ / day", "Amount"], widths: [10, 28, 18, 8, 9, 12], row: (r: (typeof list)[number]) => [...base(r), n(m(r).days), n(m(r).rate), Number(r.amount)] }
      : kind === "amount"
      ? { cols: ["Code", "Name", "Branch", "Amount"], widths: [10, 28, 18, 12], row: (r: (typeof list)[number]) => [...base(r), Number(r.amount)] }
      : { cols: ["Code", "Name", "Branch", "Head", "Days", "KM", "Rate", "Amount"], widths: [10, 28, 18, 18, 7, 8, 8, 12], row: (r: (typeof list)[number]) => [...base(r), heads.get(r.head_id) ?? r.head_id, n(m(r).days), n(m(r).km), n(m(r).rate), Number(r.amount)] };
    return { title: `${name || "Monthly inputs"} — ${monthLabel(month)}${branch ? ` — ${branch}` : ""}`, file: (name || "Monthly-Inputs").replace(/[^A-Za-z0-9]+/g, "-"), ...spec, rows: list.map(spec.row) };
  }
  const allowances = () => go("mi", async () => {
    const d = await inputsData();
    if (!d.rows.length) return toast("error", `No ${d.file.replace(/-/g, " ").toLowerCase()} entered for ${monthLabel(month)}.`);
    const buf = await buildSheet(d.title, d.cols.map((c, i) => ({ header: c, width: d.widths[i], money: c === "Amount" })), d.rows, { total: true });
    downloadBlob(buf, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", `${d.file}-${tag}.xlsx`);
    toast("ok", `${d.title} downloaded (${d.rows.length} employees)`);
  });

  // ---- "View" previews (a quick table in a popup) ----
  const [view, setView] = useState<{ title: string; cols: string[]; rows: (string | number)[][]; text?: string } | null>(null);
  const viewBank = () => setView({ title: `Bank transfer · ${monthLabel(month)}`, cols: ["Code", "Name", "Account", "IFSC", "Net pay"],
    rows: picked.map((s) => [s.snapshot.employee.emp_code, s.snapshot.employee.full_name, s.snapshot.employee.bank_account ?? "—", s.snapshot.employee.ifsc ?? "—", money(Number(s.net_pay))]) });
  const viewEcr = () => { const r = buildEcr(picked, Number(settings?.pf_rate) || 12); setView({ title: `PF ECR · ${monthLabel(month)}`, cols: [], rows: [], text: r.count ? r.text : `No ECR lines. ${r.skipped.length ? `${r.skipped.length} employees with PF have no 12-digit UAN.` : "No PF deducted."}` }); };
  const viewEsi = () => setView({ title: `ESI · ${monthLabel(month)}`, cols: ["Code", "Name", "IP number", "Days", "Gross", "ESI"],
    rows: picked.filter((s) => esiOf(s) > 0).map((s) => [s.snapshot.employee.emp_code, s.snapshot.employee.full_name, s.snapshot.employee.esi_number ?? "—", s.snapshot.attendance.paid_days, money(Number(s.gross)), money(esiOf(s))]) });
  const viewInputs = () => go("vmi", async () => {
    const d = await inputsData();
    setView({ title: d.title, cols: d.cols, rows: d.rows.map((r) => r.map((v, i) => (d.cols[i] === "Amount" && typeof v === "number" ? money(v) : v))) });
  });
  const viewTds = () => go("vtds", async () => {
    const { data } = await supabase.from("payslips").select("employee_id, snapshot, gross, payroll_runs!inner(status)").in("month", fyMonths(fy)).eq("payroll_runs.status", "finalized");
    const by = new Map<string, { code: string; name: string; gross: number; tds: number }>();
    for (const s of (data ?? []) as unknown as Payslip[]) { const e = by.get(s.employee_id) ?? { code: s.snapshot.employee.emp_code, name: s.snapshot.employee.full_name, gross: 0, tds: 0 }; e.gross += Number(s.gross); e.tds += tdsOf(s); by.set(s.employee_id, e); }
    setView({ title: `TDS · ${fyLabel(fy)}`, cols: ["Code", "Name", "Gross paid", "TDS"], rows: [...by.values()].sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })).map((e) => [e.code, e.name, money(e.gross), money(e.tds)]) });
  });

  const pdf = (path: string) => window.open(path, "_blank");
  const slipUrl = (print?: boolean) => `/app/slips/${run?.id}?template=${template}${branch ? `&branch=${encodeURIComponent(branch)}` : ""}${print ? "" : "&view=1"}`;

  const V = (onClick: () => void, key?: string, disabled = none) => <Button size="sm" variant="secondary" icon={<Eye className="size-3.5" />} disabled={disabled} loading={!!key && busy === key} onClick={onClick}>View</Button>;
  const D = (label: string, onClick: () => void, key?: string, disabled = none) => <Button size="sm" icon={<Download className="size-3.5" />} disabled={disabled} loading={!!key && busy === key} onClick={onClick}>{label}</Button>;

  return (
    <>
      <PageHeader title="Downloads" subtitle="View or download every report for the month."
        actions={<>
          <div className="flex items-center rounded-lg bg-white ring-1 ring-line">
            <IconButton label="Previous month" onClick={() => setMonth(shift(month, -1))}><ChevronLeft className="size-4" /></IconButton>
            <span className="min-w-[124px] text-center text-[14px] font-medium">{monthLabel(month)}</span>
            <IconButton label="Next month" onClick={() => setMonth(shift(month, 1))} disabled={month >= firstOfMonth()}><ChevronRight className="size-4" /></IconButton>
          </div>
          {branches.length > 1 && (
            <select aria-label="Branch" className="input h-9 w-auto" value={branch} onChange={(e) => setBranch(e.target.value)}>
              <option value="">All branches</option>{branches.map((b) => <option key={b.id} value={b.name}>{b.name}</option>)}
            </select>
          )}
          {run !== undefined && <Badge dot tone={!run ? "neutral" : run.status === "finalized" ? "ok" : "warn"}>{!run ? "No payroll yet" : run.status === "finalized" ? `Finalized · ${picked.length} employees` : `Draft · ${picked.length} employees`}</Badge>}
        </>} />

      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-[rgb(var(--surface))] px-4 py-3 ring-1 ring-line">
        <FolderOpen className="size-5 shrink-0 text-wine-700" aria-hidden />
        <div className="min-w-0 flex-1 text-[13px]">
          <div className="font-medium">Save Excel files to: {folder ? <span className="text-wine-700">{folder}</span> : "Browser's Downloads folder"}</div>
          <div className="text-ink-3">{folderSupported
            ? (folder ? "Every Excel and text file goes straight into this folder. Your computer may ask once to allow it." : "Pick a folder once and every Excel and text file is saved there automatically.")
            : "This browser always saves to its Downloads folder. Use Chrome or Edge on a computer to pick a folder."} PDFs ask where to save in the print window.</div>
        </div>
        {folderSupported && <div className="flex gap-2">
          <Button size="sm" variant="secondary" onClick={pickFolder}>{folder ? "Change folder" : "Choose folder"}</Button>
          {folder && <Button size="sm" variant="ghost" onClick={resetFolder}>Use Downloads</Button>}
        </div>}
      </div>

      {run === undefined ? <Skeleton className="h-72" /> : (
        <div className="grid gap-4 lg:grid-cols-2">
          <Group title="Salary">
            <Row icon={<Table2 />} title="Salary sheet" format="PDF/Excel" desc={branch ? `${branch} only` : "All branches together, with branch totals"}>
              {V(() => pdf(`/app/sheet/${month}${q}`))}{D("PDF", () => pdf(`/app/sheet/${month}${q}${q ? "&" : "?"}print=1`))}{D("Excel", () => register(branch), "reg")}
            </Row>
            {branches.length > 1 && (
              <Row icon={<Table2 />} title="Branch sheet" format="PDF/Excel" desc="One branch, its own file"
                extra={<select aria-label="Branch for the branch-wise sheet" className="input h-7 w-auto py-0 text-[12px]" value={bw} onChange={(e) => setBw(e.target.value)}>
                  {branches.map((b) => <option key={b.id} value={b.name}>{b.name}</option>)}
                </select>}>
                {V(() => pdf(`/app/sheet/${month}?branch=${encodeURIComponent(bw)}`))}{D("PDF", () => pdf(`/app/sheet/${month}?branch=${encodeURIComponent(bw)}&print=1`))}{D("Excel", () => register(bw), "regb")}
              </Row>
            )}
            <Row icon={<FileText />} title="Payslips" format="PDF" desc="One per page"
              extra={<select aria-label="Payslip design" className="input h-7 w-auto py-0 text-[12px]" value={template} onChange={(e) => setTpl(e.target.value as SlipTemplate)}>
                <option value="classic">Classic</option><option value="modern">Modern</option><option value="compact">Compact</option>
              </select>}>
              {V(() => pdf(slipUrl()))}{D("PDF", () => pdf(slipUrl(true)))}
            </Row>
            <Row icon={<ReceiptIndianRupee />} title="Monthly inputs" format="Excel" desc="Only employees with an amount"
              extra={<select aria-label="Which monthly head" className="input h-7 w-auto py-0 text-[12px]" value={miHead} onChange={(e) => setMiHead(e.target.value)}>
                <option value="">All heads (one file)</option>{(settings?.custom_components ?? []).filter(onMonthlyPage).map((c) => <option key={c.id} value={c.id}>{c.name} only</option>)}
              </select>}>
              {V(viewInputs, "vmi", false)}{D("Excel", allowances, "mi", false)}
            </Row>
          </Group>

          <Group title="Bank & government">
            <Row icon={<Landmark />} title="Bank transfer" format="Excel" desc="Account, IFSC, net pay">
              {V(viewBank)}{D("Excel", bank, "bank")}
            </Row>
            {hasFeature(firm, "statutory") && <>
              <Row icon={<ShieldCheck />} title="PF ECR" format="Text" desc="EPFO upload file (needs UAN)">
                {V(viewEcr)}{D("TXT", ecr, "ecr")}
              </Row>
              {settings?.esi_enabled && <Row icon={<ShieldCheck />} title="ESI contribution" format="Excel" desc="ESIC monthly sheet">
                {V(viewEsi)}{D("Excel", esi, "esi")}
              </Row>}
            </>}
            {hasFeature(firm, "tds") && (
              <Row icon={<ScrollText />} title="TDS" format="Excel" desc="Yearly TDS and Form 16"
                extra={<select aria-label="Financial year" className="input h-7 w-auto py-0 text-[12px]" value={fy} onChange={(e) => setFy(Number(e.target.value))}>
                  {[0, 1, 2, 3].map((i) => { const y = currentFy() - i; return <option key={y} value={y}>{fyLabel(y)}</option>; })}
                </select>}>
                {V(viewTds, "vtds", false)}{D("Excel", tds, "tds", false)}
                <Button size="sm" variant="secondary" icon={<Printer className="size-3.5" />} onClick={() => pdf(`/app/form16/${fy}`)}>Form 16</Button>
              </Row>
            )}
          </Group>
        </div>
      )}

      <Modal open={!!view} onClose={() => setView(null)} wide title={view?.title ?? ""} description={view && !view.text ? `${view.rows.length} rows` : undefined}
        footer={<Button variant="secondary" onClick={() => setView(null)}>Close</Button>}>
        {view?.text != null ? <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap rounded-lg bg-canvas p-3 font-mono text-[12px]">{view.text}</pre>
          : view && (view.rows.length ? (
            <div className="overflow-x-auto"><table className="w-full text-[13px]">
              <thead><tr>{view.cols.map((c) => <th key={c} className="th">{c}</th>)}</tr></thead>
              <tbody>{view.rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j} className="td num">{v}</td>)}</tr>)}</tbody>
            </table></div>
          ) : <p className="py-6 text-center text-ink-3">Nothing to show for this selection.</p>)}
      </Modal>
    </>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="card overflow-hidden">
      <h2 className="eyebrow border-b border-line px-4 py-2.5">{title}</h2>
      <div className="divide-y divide-line">{children}</div>
    </section>
  );
}

function Row({ icon, title, format, desc, extra, children }: { icon: ReactNode; title: string; format: string; desc: string; extra?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3 px-4 py-3 transition-colors hover:bg-canvas/60">
      <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-wine-50 text-wine-700 [&>svg]:size-4">{icon}</div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5"><span className="truncate text-[14px] font-medium">{title}</span><span className="shrink-0 whitespace-nowrap rounded bg-ink/[.06] px-1.5 py-px text-[11px] font-medium text-ink-3">{format}</span></div>
        <div className="truncate text-[12px] text-ink-3">{desc}</div>
        {extra && <div className="mt-1.5">{extra}</div>}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">{children}</div>
    </div>
  );
}
