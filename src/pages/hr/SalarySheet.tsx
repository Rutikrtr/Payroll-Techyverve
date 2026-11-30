import { useFileTitle } from "../../lib/print";
import { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { Printer } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useSettings } from "../../lib/hooks";
import { Button, Skeleton } from "../../components/ui";
import { Banner, useWideLogo } from "../../components/Letterhead";
import { buildRegister, type RegisterRow } from "../../lib/register";
import { monthLabel } from "../../lib/format";
import type { Payslip } from "../../lib/types";

/** Marathi under the English column name, for English + Marathi clients. */
const MR: Record<string, string> = {
  basic: "मूळ पगार", hra: "घरभाडे", "c:da": "महागाई", "c:city": "शहर/वसुली", "c:gan": "गण भत्ता", "c:special": "खास भत्ता",
  "c:cash": "कॅश", "c:travel": "प्रवास", reimb: "परतफेड", pf: "पी.एफ", "c:pf": "पी.एफ", pt: "व्य.कर", "c:ins": "विमा", "c:loan": "कर्ज",
  "c:nins": "एन.विमा", "c:ded1": "कपात १", "c:ded2": "कपात २", "c:lic": "एल.आय.सी",
};
const SHORT: Record<string, string> = {
  basic: "Basic", hra: "HRA", "c:da": "DA", "c:city": "City/Rec.", "c:gan": "Gan Bh.", "c:special": "Special", "c:cash": "Cash", "c:travel": "Travel",
  reimb: "Reimb.", pf: "PF", "c:pf": "PF", pt: "Prof. Tax", "c:ins": "Insurance", "c:loan": "Loan", "c:nins": "N. Ins.", "c:ded1": "Ded. 1", "c:ded2": "Ded. 2",
};
const inr = (n: number) => (n ? Math.round(n).toLocaleString("en-IN") : "");

/**
 * Monthly salary sheet (pagar patrak) as a printable landscape A4 page: branch-wise rows with branch totals and a
 * grand total, every pay head as a column. Open with ?print=1 to go straight to Save as PDF.
 */
export default function SalarySheet() {
  const { month = "" } = useParams();
  const [params] = useSearchParams();
  const branchOnly = params.get("branch");
  const { firm } = useAuth();
  const { settings } = useSettings();
  const [slips, setSlips] = useState<Payslip[] | null>(null);
  const [emp, setEmp] = useState<Map<string, { branch: string; code: number; mr: string | null; ac: string | null }>>(new Map());
  const [status, setStatus] = useState("");

  useEffect(() => {
    (async () => {
      const { data: run } = await supabase.from("payroll_runs").select("id, status").eq("month", month).maybeSingle();
      if (!run) { setSlips([]); return; }
      setStatus(run.status);
      const [{ data: s }, { data: e }] = await Promise.all([
        supabase.from("payslips").select("*").eq("run_id", run.id),
        supabase.from("employees").select("id, name_mr, bank_account, branches(name, code)"),
      ]);
      setEmp(new Map(((e ?? []) as unknown as { id: string; name_mr: string | null; bank_account: string | null; branches: { name: string; code: string | null } | null }[])
        .map((x) => [x.id, { branch: x.branches?.name ?? "", code: Number(x.branches?.code) || 999, mr: x.name_mr, ac: x.bank_account }])));
      setSlips(s ?? []);
    })();
  }, [month]);

  const reg = useMemo(() => {
    if (!slips || !firm || !settings) return null;
    const r = buildRegister(slips, firm, month, settings.custom_components ?? [], (id) => emp.get(id)?.branch ?? "", branchOnly);
    // Same column order as the usual register: Basic, DA, HRA, then the rest.
    const cols = [...r.columns];
    const da = cols.findIndex((c) => c.key === "c:da"), hra = cols.findIndex((c) => c.key === "hra");
    if (da > -1 && hra > -1 && da > hra) cols.splice(hra, 0, cols.splice(da, 1)[0]);
    // PF first among deductions, as on the paper register.
    const pf = cols.findIndex((c) => c.key === "c:pf"), firstDed = cols.findIndex((c) => c.group === "deduction");
    if (pf > firstDed && firstDed > -1) cols.splice(firstDed, 0, cols.splice(pf, 1)[0]);
    return { ...r, columns: cols };
  }, [slips, firm, settings, emp, month, branchOnly]);

  const groups = useMemo(() => {
    if (!reg) return [];
    const empIdOf = new Map((slips ?? []).map((s) => [s.snapshot.employee.emp_code, s.employee_id]));
    const by = new Map<string, { name: string; code: number; rows: (RegisterRow & { id: string })[] }>();
    for (const r of reg.rows) {
      const id = empIdOf.get(r.empCode) ?? "";
      const info = emp.get(id);
      const k = info?.branch || "—";
      if (!by.has(k)) by.set(k, { name: k, code: info?.code ?? 999, rows: [] });
      by.get(k)!.rows.push({ ...r, id });
    }
    return [...by.values()].sort((a, b) => a.code - b.code || a.name.localeCompare(b.name))
      .map((g) => ({ ...g, rows: g.rows.sort((a, b) => a.empCode.localeCompare(b.empCode, undefined, { numeric: true })) }));
  }, [reg, emp, slips]);

  useFileTitle(`Salary-Sheet-${month.slice(0, 7)}${branchOnly ? `-${branchOnly}` : ""}`);
  // Open the save-as-PDF dialog once, after all data has loaded.
  const printed = useRef(false);
  useEffect(() => {
    if (!params.get("print") || printed.current || !groups.length || !settings) return;
    printed.current = true;
    setTimeout(() => window.print(), 500);
  }, [groups, params, settings, month, branchOnly]);

  const logo = settings?.slip_show_logo !== false ? firm?.logo_url ?? null : null;
  const wide = useWideLogo(logo);
  if (!reg || !firm) return <div className="p-10"><Skeleton className="h-[500px]" /></div>;
  const fixed = reg.columns.filter((c) => c.group === "fixed"), variable = reg.columns.filter((c) => c.group === "variable"), deds = reg.columns.filter((c) => c.group === "deduction");
  const marathi = firm.language === "en_mr";
  const sum = (rows: RegisterRow[], f: (r: RegisterRow) => number) => rows.reduce((t, r) => t + f(r), 0);
  const all = groups.flatMap((g) => g.rows);
  let sr = 0;
  const split = !!params.get("split") && groups.length > 1;
  /** One sheet: heading, table and signatures for the given branch groups. */
  const sheet = (gs: typeof groups, title: string | null, key: string) => (
        <div key={key} className="sh sheet-page mx-auto max-w-[1600px] overflow-x-auto bg-white p-6 print:overflow-visible print:p-0">
          <div className="mb-3 text-center">
            {wide ? <Banner src={wide} height={64} className="mx-auto" /> : <div className="flex items-center justify-center gap-3">
              {logo && <img src={logo} alt="" style={{ height: 44, width: "auto" }} />}
              <div><div className="text-[15px] font-bold">{settings?.slip_firm_name?.trim() || firm.legal_name || firm.name}</div>
              {settings?.slip_firm_name?.trim() && <div className="text-[11px]">{firm.legal_name || firm.name}</div>}</div>
            </div>}
            <div className="mt-1 text-[12px] font-semibold">Salary sheet{marathi ? " / पगार पत्रक" : ""} — {monthLabel(month)}{title ? ` — ${title}` : ""}</div>
          </div>
          <table>
            <thead><tr>
              <th className="sh-th">Sr</th>
              <th className="sh-th" style={{ minWidth: 150 }}>Employee{marathi && <span className="block font-normal opacity-75">कर्मचाऱ्याचे नाव</span>}</th>
              <th className="sh-th">A/c No</th>
              <th className="sh-th">Days{marathi && <span className="block font-normal opacity-75">दिवस</span>}</th>
              {fixed.map((c) => head(c.key, c.label))}
              <th className="sh-th">Gross{marathi && <span className="block font-normal opacity-75">एकुण</span>}</th>
              {variable.map((c) => head(c.key, c.label))}
              <th className="sh-th">Earnings{marathi && <span className="block font-normal opacity-75">मिळकत</span>}</th>
              {deds.map((c) => head(c.key, c.label))}
              <th className="sh-th">Total ded.{marathi && <span className="block font-normal opacity-75">कपात</span>}</th>
              <th className="sh-th">Net pay{marathi && <span className="block font-normal opacity-75">निव्वळ</span>}</th>
            </tr></thead>
            <tbody>
              {gs.map((g) => (
                <FragmentRows key={g.name}>
                  {gs.length > 1 && <tr className="br"><td colSpan={4 + fixed.length + 1 + variable.length + 1 + deds.length + 2} className="sh-td">{g.name}</td></tr>}
                  {g.rows.map((r) => {
                    sr++;
                    const info = emp.get(r.id);
                    return (
                      <tr key={r.empCode}>
                        <td className="sh-td">{sr}</td>
                        <td className="sh-td l"><b>{r.name}</b>{info?.mr && <span className="block">{info.mr}</span>}<span className="block text-[8px] text-[#7a6b71]">{r.empCode}</span></td>
                        <td className="sh-td">{info?.ac ?? ""}</td>
                        <td className="sh-td">{r.days}</td>
                        {numCells([], r)}
                      </tr>
                    );
                  })}
                  {gs.length > 1 && <tr className="tot"><td className="sh-td l" colSpan={4}>Total — {g.name} ({g.rows.length})</td>{numCells(g.rows)}</tr>}
                </FragmentRows>
              ))}
              {gs.length > 1 && <tr className="grand"><td className="sh-td l" colSpan={4}>Grand total ({gs.flatMap((g) => g.rows).length})</td>{numCells(gs.flatMap((g) => g.rows))}</tr>}
            </tbody>
          </table>
          <div className="mt-10 flex justify-between px-6 text-[10px]">
            {["Prepared by", "Checked by", "Manager", "Chief Executive Officer"].map((x) => <div key={x} className="text-center"><div className="mb-1 h-8 w-40 border-b border-[#1a1216]" />{x}</div>)}
          </div>
        </div>
  );

  const head = (key: string, label: string) => (
    <th key={key} className="sh-th">{SHORT[key] ?? label}{marathi && MR[key] && <span className="block font-normal opacity-75">{MR[key]}</span>}</th>
  );
  const numCells = (rows: RegisterRow[], one?: RegisterRow) => <>
    {fixed.map((c) => <td key={c.key} className="sh-td num">{inr(one ? one.values.get(c.key) ?? 0 : sum(rows, (r) => r.values.get(c.key) ?? 0))}</td>)}
    <td className="sh-td num font-semibold">{inr(one ? one.fixedTotal : sum(rows, (r) => r.fixedTotal))}</td>
    {variable.map((c) => <td key={c.key} className="sh-td num">{inr(one ? one.values.get(c.key) ?? 0 : sum(rows, (r) => r.values.get(c.key) ?? 0))}</td>)}
    <td className="sh-td num font-semibold">{inr(one ? one.gross : sum(rows, (r) => r.gross))}</td>
    {deds.map((c) => <td key={c.key} className="sh-td num">{inr(one ? one.values.get(c.key) ?? 0 : sum(rows, (r) => r.values.get(c.key) ?? 0))}</td>)}
    <td className="sh-td num font-semibold">{inr(one ? one.deductions : sum(rows, (r) => r.deductions))}</td>
    <td className="sh-td num font-bold">{inr(one ? one.net : sum(rows, (r) => r.net))}</td>
  </>;

  return (
    <div className="min-h-screen bg-canvas print:bg-white">
      <style>{`
        @page { size: A4 landscape; margin: 8mm; }
        .sh { font-size: 9px; line-height: 1.25; color: #1a1216; }
        .sh table { border-collapse: collapse; width: 100%; }
        @media screen { .sh { overflow-x: auto; } }
        .sh-th { border: 1px solid #c9bfc3; background: #f3e7eb; padding: 3px 4px; font-weight: 600; text-align: center; vertical-align: bottom; }
        .sh-td { border: 1px solid #ddd3d6; padding: 2px 4px; text-align: right; white-space: nowrap; }
        .sh-td.l { text-align: left; white-space: normal; }
        .sh tr.br td { background: #7b1e3a; color: #fff; font-weight: 600; text-align: left; }
        .sh tr.tot td { background: #faf3f5; font-weight: 600; }
        .sh tr.grand td { background: #3d0e1f; color: #fff; font-weight: 700; }
        .sh tbody tr { break-inside: avoid; }
        .sheet-page + .sheet-page { break-before: page; margin-top: 24px; }
        @media print { .sh thead { display: table-header-group; } }
      `}</style>
      <div className="no-print sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-line bg-white/90 px-6 py-3 backdrop-blur">
        <div><div className="font-medium">Salary sheet · {monthLabel(month)}{branchOnly ? ` · ${branchOnly}` : ""}{split ? " · branch-wise (one page per branch)" : ""}</div><div className="text-[12px] text-ink-3">{all.length} employees · landscape A4{status !== "finalized" ? " · draft (not finalized)" : ""}</div></div>
        <Button icon={<Printer className="size-4" />} onClick={() => window.print()} disabled={!all.length}>Download PDF</Button>
      </div>
      {!all.length ? <p className="p-10 text-center text-ink-3">No payroll for {monthLabel(month)} yet.</p> : (
        <>{split ? groups.map((g) => sheet([g], g.name, g.name)) : sheet(groups, branchOnly, "all")}</>
      )}
    </div>
  );
}

function FragmentRows({ children }: { children: React.ReactNode }) { return <>{children}</>; }
