import { useFileTitle } from "../lib/print";
import { useEffect, useRef, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { Printer } from "lucide-react";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { Button, Skeleton } from "../components/ui";
import { Banner, useWideLogo } from "../components/Letterhead";
import { amountInWords, dateLabel, money } from "../lib/format";
import type { Claim, LeaveReq } from "./me/MyRequests";

type Emp = { full_name: string; emp_code: string; designation?: string | null; department?: string | null; branches?: { name: string } | null } | null;
type Doc = { kind: "leave"; r: LeaveReq; e: Emp } | { kind: "claim"; r: Claim; e: Emp };

const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000) + 1;
const when = (t?: string | null) => (t ? new Date(t).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");
const label = (s?: string | null) => ({ approved: "Approved", rejected: "Rejected", pending: "Pending", cancelled: "Cancelled", paid: "Approved · paid", skipped: "Skipped (admin decided)" } as Record<string, string>)[s ?? ""] ?? "—";

/** A4 leave application or expense claim, on the firm's letterhead, ready to print or save as PDF. */
export default function RequestPrint() {
  const { kind, id } = useParams<{ kind: "leave" | "claim"; id: string }>();
  const [params] = useSearchParams();
  const { firm, profile } = useAuth();
  const [doc, setDoc] = useState<Doc | null | undefined>(undefined);
  const [heading, setHeading] = useState<{ name: string | null; logo: boolean }>({ name: null, logo: true });
  const printed = useRef(false);

  useEffect(() => {
    (async () => {
      const emp = "employees(full_name, emp_code, designation, department, branches(name))";
      supabase.from("firm_settings").select("slip_firm_name, slip_show_logo").maybeSingle()
        .then(({ data }) => data && setHeading({ name: data.slip_firm_name, logo: data.slip_show_logo !== false }));
      if (kind === "leave" && profile?.role === "branch") {
        // Branch managers read their branch's requests through a function (they can't read the employee table).
        const { data } = await supabase.rpc("branch_leave_requests");
        const r = ((data as (LeaveReq & { employees: Emp })[]) ?? []).find((x) => x.id === id);
        return setDoc(r ? { kind: "leave", r, e: r.employees } : null);
      }
      const { data } = await supabase.from(kind === "claim" ? "reimbursements" : "leave_requests").select(`*, ${emp}`).eq("id", id!).maybeSingle();
      if (!data) return setDoc(null);
      const e = (data as { employees: Emp }).employees;
      setDoc(kind === "claim" ? { kind: "claim", r: data as Claim, e } : { kind: "leave", r: data as LeaveReq, e });
    })();
  }, [kind, id, profile?.role]);

  useFileTitle(doc ? `${doc.kind === "leave" ? "Leave-Application" : "Expense-Claim"}-${doc.e?.emp_code ?? ""}-${doc.kind === "leave" ? (doc.r as LeaveReq).from_date : (doc.r as Claim).claim_date ?? ""}` : null);
  const logo = heading.logo ? firm?.logo_url ?? null : null;
  const wide = useWideLogo(logo);

  useEffect(() => {
    if (doc && params.get("print") && !printed.current) { printed.current = true; setTimeout(() => window.print(), 400); }
  }, [doc, params]);

  if (doc === undefined || !firm) return <div className="p-10"><Skeleton className="mx-auto h-[800px] max-w-[794px]" /></div>;
  if (doc === null) return <p className="p-10 text-center text-ink-3">This application wasn't found, or you don't have access to it.</p>;

  const name = heading.name?.trim() || firm.legal_name || firm.name;
  const address = [firm.address, firm.city, firm.state, firm.pincode].filter(Boolean).join(", ");
  const e = doc.e;
  const title = doc.kind === "leave" ? "Leave application" : "Expense claim";
  const ref = `${doc.kind === "leave" ? "LV" : "CL"}-${doc.r.id.slice(0, 8).toUpperCase()}`;

  // Approval steps as table rows.
  const steps: { step: string; decision: string; by: string; at: string; note: string }[] = [];
  if (doc.kind === "leave") {
    const l = doc.r;
    if (l.branch_status) steps.push({ step: "Branch manager", decision: l.branch_status === "pending" ? (l.status === "cancelled" ? "Cancelled" : "Pending") : label(l.branch_status), by: l.branch_by_name ?? "—", at: l.branch_status === "pending" ? "—" : when(l.branch_at), note: l.branch_note ?? "" });
    const adminDone = l.status === "approved" || (l.status === "rejected" && l.branch_status !== "rejected") || (l.status === "cancelled" && l.decided_by_name);
    if (l.branch_status !== "rejected") steps.push({ step: "Admin", decision: adminDone ? label(l.status) : l.status === "cancelled" ? "Withdrawn by employee" : l.branch_status === "pending" ? "Not yet" : "Pending", by: adminDone ? l.decided_by_name ?? "—" : "—", at: adminDone ? when(l.decided_at) : "—", note: adminDone ? l.hr_note ?? "" : "" });
  } else {
    const c = doc.r;
    const done = c.status !== "pending" && !(c.status === "cancelled" && !c.decided_by_name);
    steps.push({ step: "Admin", decision: done ? label(c.status) : c.status === "cancelled" ? "Withdrawn by employee" : "Pending", by: done ? c.decided_by_name ?? "—" : "—", at: done ? when(c.decided_at) : "—", note: done ? c.hr_note ?? "" : "" });
  }
  const final = doc.kind === "leave"
    ? (doc.r.status === "pending" ? (doc.r.branch_status === "pending" ? "Waiting for branch manager" : "Waiting for admin") : label(doc.r.status))
    : label(doc.r.status);

  const cell = "border border-[#d6d0c8] px-3 py-2 align-top";
  const k = "w-[34%] bg-[#faf8f6] text-[#5b5357]";

  return (
    <div className="min-h-screen bg-canvas py-6 print:bg-white print:py-0">
      <style>{`@media print { @page { size: A4; margin: 14mm; } .a4 { box-shadow: none !important; margin: 0 !important; padding: 0 !important; width: auto !important; min-height: 0 !important; } }`}</style>
      <div className="no-print mx-auto mb-4 flex max-w-[794px] items-center justify-between px-4">
        <div><h1 className="text-[20px] font-medium">{title}</h1><p className="text-[13px] text-ink-3">A4 · {ref}</p></div>
        <Button icon={<Printer className="size-4" />} onClick={() => window.print()}>Print / Save PDF</Button>
      </div>

      <article className="a4 mx-auto flex min-h-[1123px] w-[794px] max-w-full flex-col bg-white p-12 text-[13px] leading-relaxed text-[#1c181a] shadow-card">
        {/* Letterhead */}
        <header className="border-b-2 border-[#7b1e3a] pb-4 text-center">
          {wide ? <Banner src={wide} height={78} className="mx-auto" /> : (
            <div className="flex items-center justify-center gap-4">
              {logo && <img src={logo} alt="" style={{ height: 56, width: "auto" }} />}
              <div><div className="text-[19px] font-semibold">{name}</div>{heading.name?.trim() && <div className="text-[12px]">{firm.legal_name || firm.name}</div>}</div>
            </div>
          )}
          {address && <div className="mt-2 text-[12px] text-[#5b5357]">{address}</div>}
          {(firm.contact_phone || firm.contact_email) && <div className="text-[12px] text-[#5b5357]">{[firm.contact_phone, firm.contact_email].filter(Boolean).join(" · ")}</div>}
        </header>

        <div className="mt-5 flex items-baseline justify-between">
          <h2 className="text-[17px] font-semibold tracking-wide text-[#7b1e3a]">{title.toUpperCase()}</h2>
          <div className="text-right text-[12px] text-[#5b5357]">Ref. {ref}<br />Date: {dateLabel(doc.r.created_at.slice(0, 10))}</div>
        </div>

        <table className="mt-4 w-full border-collapse">
          <tbody>
            <tr><td className={`${cell} ${k}`}>Employee name</td><td className={cell}><b>{e?.full_name ?? "—"}</b></td></tr>
            <tr><td className={`${cell} ${k}`}>Employee code</td><td className={cell}>{e?.emp_code ?? "—"}</td></tr>
            {(e?.designation || e?.department) && <tr><td className={`${cell} ${k}`}>Designation / department</td><td className={cell}>{[e?.designation, e?.department].filter(Boolean).join(" · ")}</td></tr>}
            {e?.branches?.name && <tr><td className={`${cell} ${k}`}>Branch</td><td className={cell}>{e.branches.name}</td></tr>}
            {doc.kind === "leave" ? <>
              <tr><td className={`${cell} ${k}`}>Leave type</td><td className={cell}>{doc.r.kind === "paid" ? "Paid leave" : "Unpaid leave"}{doc.r.half_day ? " · half day" : ""}</td></tr>
              <tr><td className={`${cell} ${k}`}>From – to</td><td className={cell}>{dateLabel(doc.r.from_date)}{doc.r.to_date !== doc.r.from_date ? ` – ${dateLabel(doc.r.to_date)}` : ""}</td></tr>
              <tr><td className={`${cell} ${k}`}>Number of days</td><td className={cell}>{doc.r.half_day ? "0.5 (half day)" : days(doc.r.from_date, doc.r.to_date)}</td></tr>
            </> : <>
              <tr><td className={`${cell} ${k}`}>Expense type</td><td className={cell}>{doc.r.category}</td></tr>
              <tr><td className={`${cell} ${k}`}>Expense date</td><td className={cell}>{dateLabel(doc.r.claim_date)}</td></tr>
              <tr><td className={`${cell} ${k}`}>Amount</td><td className={cell}><b className="num">{money(Number(doc.r.amount))}</b><div className="text-[12px] text-[#5b5357]">{amountInWords(Number(doc.r.amount))}</div></td></tr>
            </>}
            <tr><td className={`${cell} ${k}`}>Submitted on</td><td className={cell}>{when(doc.r.created_at)}</td></tr>
          </tbody>
        </table>

        <div className="mt-5">
          <div className="mb-1.5 font-semibold">{doc.kind === "leave" ? "Reason for leave" : "Details"}</div>
          <div className="min-h-[72px] whitespace-pre-wrap rounded border border-[#d6d0c8] px-3 py-2">{(doc.kind === "leave" ? doc.r.reason : doc.r.note) || "—"}</div>
        </div>

        <div className="mt-5">
          <div className="mb-1.5 flex items-baseline justify-between"><span className="font-semibold">Approval</span><span className="text-[12px]">Status: <b>{final}</b></span></div>
          <table className="w-full border-collapse text-[12px]">
            <thead><tr className="bg-[#7b1e3a] text-left text-white">{["Step", "Decision", "By", "Date & time", "Remark"].map((h) => <th key={h} className="border border-[#7b1e3a] px-3 py-1.5 font-medium">{h}</th>)}</tr></thead>
            <tbody>{steps.map((s) => (
              <tr key={s.step}><td className={cell}>{s.step}</td><td className={cell}><b>{s.decision}</b></td><td className={cell}>{s.by}</td><td className={`${cell} whitespace-nowrap`}>{s.at}</td><td className={cell}>{s.note || "—"}</td></tr>
            ))}</tbody>
          </table>
        </div>

        <div className="mt-auto grid grid-cols-3 gap-8 pt-16 text-center text-[12px]">
          <div><div className="h-10" /><div className="border-t border-[#1c181a] pt-1">Employee signature</div></div>
          <div><div className="h-10" /><div className="border-t border-[#1c181a] pt-1">{doc.kind === "leave" ? "Branch manager" : "Checked by"}</div></div>
          <div><div className="h-10" /><div className="border-t border-[#1c181a] pt-1">Authorised signatory</div></div>
        </div>
        <footer className="mt-6 border-t border-[#e6e3e1] pt-2 text-center text-[11px] text-[#8a8386]">Generated from Payverve on {when(new Date().toISOString())} · {ref}</footer>
      </article>
    </div>
  );
}
