import { useFileTitle } from "../../lib/print";
import { useEffect, useMemo, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { Printer } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { Button, Skeleton } from "../../components/ui";
import { Banner, useWideLogo } from "../../components/Letterhead";
import { amountInWords, money } from "../../lib/format";
import { fyLabel, fyMonths, ptOf, tdsOf, wagesOf } from "../../lib/exports";
import type { Payslip } from "../../lib/types";

const STD_DEDUCTION = 75000; // u/s 16(ia), new tax regime (default from FY 2023-24; ₹75,000 from FY 2024-25)

/**
 * Form 16 Part B (salary statement prepared by the employer) for every employee paid in the financial year,
 * one page each, from finalized payslips. Part A (TDS certificate) is downloaded by the employer from TRACES.
 */
export default function Form16() {
  const { fy: fyParam } = useParams();
  const [params] = useSearchParams();
  const fy = Number(fyParam);
  useFileTitle(`Form16-PartB-${fyLabel(fy)}`);
  const { firm } = useAuth();
  const [slips, setSlips] = useState<(Payslip & { payroll_runs: { status: string } })[] | null>(null);

  useEffect(() => {
    const months = fyMonths(fy);
    let qy = supabase.from("payslips").select("*, payroll_runs!inner(status)").in("month", months).eq("payroll_runs.status", "finalized");
    const emp = params.get("emp"); if (emp) qy = qy.eq("employee_id", emp);
    qy.then(({ data }) => setSlips((data as never) ?? []));
  }, [fy, params]);

  const people = useMemo(() => {
    const months = fyMonths(fy);
    const map = new Map<string, { e: Payslip["snapshot"]["employee"]; gross: number; pt: number; pf: number; q: number[]; months: number }>();
    for (const s of slips ?? []) {
      const cur = map.get(s.employee_id) ?? { e: s.snapshot.employee, gross: 0, pt: 0, pf: 0, q: [0, 0, 0, 0], months: 0 };
      cur.gross += wagesOf(s); cur.pt += ptOf(s); cur.months++;
      cur.pf += s.snapshot.deductions.find((l) => l.key === "pf" || /provident|epf/i.test(l.label))?.amount ?? 0;
      cur.q[Math.floor(months.indexOf(s.month) / 3)] += tdsOf(s);
      map.set(s.employee_id, cur);
    }
    return [...map.values()].sort((a, b) => a.e.emp_code.localeCompare(b.e.emp_code));
  }, [slips, fy]);

  const wide = useWideLogo(firm?.logo_url);
  if (!slips || !firm) return <div className="p-10"><Skeleton className="mx-auto h-[600px] max-w-[800px]" /></div>;

  return (
    <div className="min-h-screen bg-canvas py-6 print:bg-white print:py-0">
      <div className="no-print mx-auto mb-4 flex max-w-[820px] items-center justify-between px-4">
        <div><h1 className="text-[20px] font-medium">Form 16 · Part B — {fyLabel(fy)}</h1><p className="text-[13px] text-ink-3">{people.length} employee{people.length === 1 ? "" : "s"} · from finalized payroll · one page each</p></div>
        <Button icon={<Printer className="size-4" />} onClick={() => window.print()} disabled={!people.length}>Print / Save PDF</Button>
      </div>
      {!people.length && <p className="mx-auto max-w-[820px] px-4 text-ink-3">No finalized payroll in {fyLabel(fy)} yet.</p>}
      {people.map(({ e, gross, pt, pf, q, months }) => {
        const tds = q.reduce((t, v) => t + v, 0);
        const std = Math.min(STD_DEDUCTION, gross);
        const taxable = Math.max(0, gross - std - pt);
        const row = (k: string, v: number | string, bold?: boolean) => (
          <tr className={bold ? "font-semibold" : ""}><td className="border border-[#d6d0c8] px-3 py-1.5">{k}</td><td className="num w-40 border border-[#d6d0c8] px-3 py-1.5 text-right">{typeof v === "number" ? money(v) : v}</td></tr>
        );
        return (
          <section key={e.emp_code} className="mx-auto mb-6 max-w-[820px] break-after-page bg-white p-8 text-[13px] text-[#1a1216] shadow-card print:mb-0 print:shadow-none">
            <div className="text-center">
              {(wide || firm.logo_url) && <Banner src={wide || firm.logo_url!} height={60} className="mx-auto mb-3" />}
              <div className="text-[16px] font-bold">FORM NO. 16 — PART B (Annexure)</div>
              <div className="text-[12px]">Details of salary paid and tax deducted · {fyLabel(fy)} · Assessment Year {fy + 1}-{String((fy + 2) % 100).padStart(2, "0")}</div>
            </div>
            <table className="mt-4 w-full border-collapse"><tbody>
              <tr><td className="w-1/2 border border-[#d6d0c8] px-3 py-2 align-top"><div className="text-[11px] text-ink-3">Employer</div><div className="font-semibold">{firm.legal_name || firm.name}</div><div>{[firm.address, firm.city, firm.state, firm.pincode].filter(Boolean).join(", ")}</div><div className="mt-1">TAN: <b>{firm.tan || "—"}</b> · PAN: <b>{firm.pan || "—"}</b></div></td>
                <td className="border border-[#d6d0c8] px-3 py-2 align-top"><div className="text-[11px] text-ink-3">Employee</div><div className="font-semibold">{e.full_name}</div><div>Emp code {e.emp_code}{e.designation ? ` · ${e.designation}` : ""}</div><div className="mt-1">PAN: <b>{e.pan || "Not provided"}</b></div><div>Period: {months} month{months === 1 ? "" : "s"} paid in the year</div></td></tr>
            </tbody></table>

            <table className="mt-4 w-full border-collapse"><tbody>
              {row("1. Gross salary — salary as per section 17(1)", gross)}
              {row("2. Less: allowances exempt under section 10", 0)}
              {row("3. Total salary (1 − 2)", gross, true)}
              {row("4(a). Standard deduction u/s 16(ia)", std)}
              {row("4(b). Tax on employment (professional tax) u/s 16(iii)", pt)}
              {row("5. Income chargeable under the head 'Salaries' (3 − 4)", taxable, true)}
              {row("6. Employee PF contribution (deductible u/s 80C under the old regime only)", pf)}
              {row("7. Total tax deducted at source (TDS) during the year", tds, true)}
            </tbody></table>

            <table className="mt-4 w-full border-collapse text-center"><thead><tr className="bg-[#f6f3ef]">
              {["Quarter", "Apr–Jun", "Jul–Sep", "Oct–Dec", "Jan–Mar", "Total"].map((h) => <th key={h} className="border border-[#d6d0c8] px-2 py-1.5 font-semibold">{h}</th>)}
            </tr></thead><tbody><tr>
              <td className="border border-[#d6d0c8] px-2 py-1.5">TDS deducted</td>
              {q.map((v, i) => <td key={i} className="num border border-[#d6d0c8] px-2 py-1.5">{money(v)}</td>)}
              <td className="num border border-[#d6d0c8] px-2 py-1.5 font-semibold">{money(tds)}</td>
            </tr></tbody></table>
            <p className="mt-2 text-[12px]">Total tax deducted: <b>{amountInWords(tds)}</b></p>

            <p className="mt-4 text-[11px] leading-relaxed text-ink-3">
              Prepared from the employer's finalized payroll records. Figures assume the new tax regime (standard deduction ₹{STD_DEDUCTION.toLocaleString("en-IN")}); the employee
              claims other exemptions and deductions in their own return. Part A of Form 16 (TDS certificate with challan details) is generated by the employer from the TRACES portal.
            </p>
            <div className="mt-10 flex items-end justify-between text-[12px]">
              <div>Place: {firm.city || "________"}<br />Date: ____________</div>
              <div className="text-center"><div className="mb-1 h-10 w-56 border-b border-[#1a1216]" />Signature of the person responsible for deduction of tax<br />(Name, designation)</div>
            </div>
          </section>
        );
      })}
    </div>
  );
}
