import { useEffect, useMemo, useState } from "react";
import { Navigate } from "react-router-dom";
import { CalendarCheck, Check, ReceiptIndianRupee, Search, Undo2, X } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { hasFeature } from "../../lib/features";
import { Badge, Button, Empty, Field, Modal, PageHeader, Skeleton, Tabs, useToast } from "../../components/ui";
import { dateLabel, money } from "../../lib/format";
import { STATUS_TONE, statusLabel, type Claim, type LeaveReq } from "../me/MyRequests";

type Emp = { full_name: string; emp_code: string; branches: { name: string } | null };
type LeaveRow = LeaveReq & { employees: Emp };
type ClaimRow = Claim & { employees: Emp; payroll_runs: { month: string } | null };
type Decision = { kind: "leave" | "claim"; id: string; status: "approved" | "rejected" | "cancelled"; who: string; note: string };

const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000) + 1;

/** HR: approve or reject leave applications and expense claims (only the modules the firm has). */
export default function Requests() {
  const { firm } = useAuth();
  const toast = useToast();
  const leaveOn = hasFeature(firm, "leave"), claimsOn = hasFeature(firm, "reimbursements");
  const [tab, setTab] = useState<"leave" | "claims">(leaveOn ? "leave" : "claims");
  const [status, setStatus] = useState("pending");
  const [q, setQ] = useState("");
  const [leaves, setLeaves] = useState<LeaveRow[] | null>(null);
  const [claims, setClaims] = useState<ClaimRow[] | null>(null);
  const [decide, setDecide] = useState<Decision | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    const emp = "employees(full_name, emp_code, branches(name))";
    const [{ data: l }, { data: c }] = await Promise.all([
      leaveOn ? supabase.from("leave_requests").select(`*, ${emp}`).order("created_at", { ascending: false }).limit(300) : Promise.resolve({ data: [] }),
      claimsOn ? supabase.from("reimbursements").select(`*, ${emp}, payroll_runs(month)`).order("created_at", { ascending: false }).limit(300) : Promise.resolve({ data: [] }),
    ]);
    setLeaves((l as unknown as LeaveRow[]) ?? []); setClaims((c as unknown as ClaimRow[]) ?? []);
  }
  useEffect(() => { load(); }, [leaveOn, claimsOn]); // eslint-disable-line react-hooks/exhaustive-deps

  const match = (e: Emp) => [e.full_name, e.emp_code, e.branches?.name ?? ""].some((v) => v.toLowerCase().includes(q.toLowerCase()));
  const leaveList = useMemo(() => (leaves ?? []).filter((l) => (status === "all" || l.status === status) && match(l.employees)), [leaves, status, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const claimList = useMemo(() => (claims ?? []).filter((c) => (status === "all" || c.status === status) && match(c.employees)), [claims, status, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const pending = { leave: (leaves ?? []).filter((l) => l.status === "pending").length, claims: (claims ?? []).filter((c) => c.status === "pending").length };

  if (firm && !leaveOn && !claimsOn) return <Navigate to="/app" replace />;

  async function confirm() {
    if (!decide) return;
    setBusy(true);
    const note = decide.note.trim() || null;
    const { error } = decide.kind === "leave"
      ? await supabase.rpc("decide_leave", { p_id: decide.id, p_status: decide.status, p_note: note })
      : await supabase.from("reimbursements").update({ status: decide.status, hr_note: note, decided_at: new Date().toISOString() }).eq("id", decide.id).eq("status", "pending");
    setBusy(false);
    if (error) return toast("error", error.message);
    toast("ok", decide.status === "approved" ? (decide.kind === "leave" ? "Leave approved and marked in attendance" : "Claim approved. It will be paid with the next payroll.") : decide.status === "cancelled" ? "Leave cancelled and removed from attendance" : "Request rejected");
    setDecide(null); load();
  }

  const statuses = tab === "leave" ? ["pending", "approved", "rejected", "cancelled", "all"] : ["pending", "approved", "paid", "rejected", "all"];
  const who = (e: Emp) => <><div className="font-medium">{e.full_name}</div><div className="text-[12px] text-ink-3">{e.emp_code}{e.branches?.name ? ` · ${e.branches.name}` : ""}</div></>;

  return (
    <>
      <PageHeader title={leaveOn && claimsOn ? "Leave & claims" : leaveOn ? "Leave requests" : "Expense claims"}
        subtitle="Requests employees send from their app. Approved leave goes into attendance; approved claims are paid with the next salary." />

      {leaveOn && claimsOn && (
        <div className="mb-4"><Tabs value={tab} onChange={(t) => { setTab(t as "leave" | "claims"); setStatus("pending"); }}
          items={[{ value: "leave", label: `Leave${pending.leave ? ` (${pending.leave})` : ""}` }, { value: "claims", label: `Claims${pending.claims ? ` (${pending.claims})` : ""}` }]} /></div>
      )}

      <div className="card overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-line p-3 sm:flex-row sm:items-center">
          <div className="flex flex-1 items-center gap-2 px-1">
            <Search className="size-4 text-ink-4" aria-hidden />
            <input aria-label="Search" className="h-8 flex-1 bg-transparent outline-none placeholder:text-ink-4" placeholder="Search name, code or branch…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {statuses.map((s) => (
              <button key={s} type="button" onClick={() => setStatus(s)} aria-pressed={status === s}
                className={`cursor-pointer rounded-full px-3 py-1 text-[12px] ring-1 transition-colors ${status === s ? "bg-ink text-white ring-ink" : "text-ink-2 ring-line hover:ring-ink-4"}`}>
                {s === "all" ? "All" : statusLabel(s)}
              </button>
            ))}
          </div>
        </div>

        {tab === "leave" ? (
          leaves === null ? <Skeleton className="m-4 h-40" /> : leaveList.length === 0 ? <Empty icon={<CalendarCheck className="size-6" />} title="No leave requests here" body="New requests from employees appear here." /> : (
            <div className="table-scroll overflow-auto"><table className="w-full min-w-[760px]">
              <thead><tr><th className="th">Employee</th><th className="th">Dates</th><th className="th">Type</th><th className="th">Reason</th><th className="th">Status</th><th className="th w-48 text-right">Action</th></tr></thead>
              <tbody>{leaveList.map((l) => (
                <tr key={l.id} className="hover:bg-canvas/60">
                  <td className="td">{who(l.employees)}</td>
                  <td className="td whitespace-nowrap"><div>{dateLabel(l.from_date)}{l.to_date !== l.from_date && ` – ${dateLabel(l.to_date)}`}</div><div className="text-[12px] text-ink-3">{l.half_day ? "Half day" : `${days(l.from_date, l.to_date)} day${days(l.from_date, l.to_date) > 1 ? "s" : ""}`}</div></td>
                  <td className="td">{l.kind === "paid" ? "Paid" : "Unpaid"}</td>
                  <td className="td max-w-[220px]"><div className="truncate text-[13px] text-ink-2">{l.reason || "—"}</div>{l.hr_note && <div className="truncate text-[12px] text-ink-3">HR: {l.hr_note}</div>}</td>
                  <td className="td"><Badge tone={STATUS_TONE[l.status]}>{statusLabel(l.status)}</Badge></td>
                  <td className="td"><div className="flex justify-end gap-2">
                    {l.status === "pending" && <>
                      <Button size="sm" variant="secondary" icon={<X className="size-4" />} onClick={() => setDecide({ kind: "leave", id: l.id, status: "rejected", who: l.employees.full_name, note: "" })}>Reject</Button>
                      <Button size="sm" icon={<Check className="size-4" />} onClick={() => setDecide({ kind: "leave", id: l.id, status: "approved", who: l.employees.full_name, note: "" })}>Approve</Button>
                    </>}
                    {l.status === "approved" && <Button size="sm" variant="secondary" icon={<Undo2 className="size-4" />} onClick={() => setDecide({ kind: "leave", id: l.id, status: "cancelled", who: l.employees.full_name, note: "" })}>Cancel leave</Button>}
                  </div></td>
                </tr>
              ))}</tbody>
            </table></div>
          )
        ) : (
          claims === null ? <Skeleton className="m-4 h-40" /> : claimList.length === 0 ? <Empty icon={<ReceiptIndianRupee className="size-6" />} title="No claims here" body="New expense claims from employees appear here." /> : (
            <div className="table-scroll overflow-auto"><table className="w-full min-w-[760px]">
              <thead><tr><th className="th">Employee</th><th className="th">Date</th><th className="th">Type</th><th className="th text-right">Amount</th><th className="th">Details</th><th className="th">Status</th><th className="th w-48 text-right">Action</th></tr></thead>
              <tbody>{claimList.map((c) => (
                <tr key={c.id} className="hover:bg-canvas/60">
                  <td className="td">{who(c.employees)}</td>
                  <td className="td whitespace-nowrap">{dateLabel(c.claim_date)}</td>
                  <td className="td">{c.category}</td>
                  <td className="td num text-right font-medium">{money(Number(c.amount))}</td>
                  <td className="td max-w-[200px]"><div className="truncate text-[13px] text-ink-2">{c.note || "—"}</div>{c.hr_note && <div className="truncate text-[12px] text-ink-3">HR: {c.hr_note}</div>}</td>
                  <td className="td"><Badge tone={STATUS_TONE[c.status]}>{statusLabel(c.status)}</Badge>{c.status === "paid" && c.payroll_runs && <div className="mt-0.5 text-[11px] text-ink-3">{new Date(c.payroll_runs.month).toLocaleDateString("en-IN", { month: "short", year: "numeric" })} salary</div>}{c.status === "approved" && <div className="mt-0.5 text-[11px] text-ink-3">Next payroll</div>}</td>
                  <td className="td"><div className="flex justify-end gap-2">
                    {c.status === "pending" && <>
                      <Button size="sm" variant="secondary" icon={<X className="size-4" />} onClick={() => setDecide({ kind: "claim", id: c.id, status: "rejected", who: c.employees.full_name, note: "" })}>Reject</Button>
                      <Button size="sm" icon={<Check className="size-4" />} onClick={() => setDecide({ kind: "claim", id: c.id, status: "approved", who: c.employees.full_name, note: "" })}>Approve</Button>
                    </>}
                  </div></td>
                </tr>
              ))}</tbody>
            </table></div>
          )
        )}
      </div>

      <Modal open={!!decide} onClose={() => setDecide(null)}
        title={decide ? `${decide.status === "approved" ? "Approve" : decide.status === "cancelled" ? "Cancel" : "Reject"} ${decide.kind === "leave" ? "leave" : "claim"}` : ""}
        description={decide ? `${decide.who}. ${decide.kind === "leave" ? (decide.status === "approved" ? "Working days in this period are marked as leave in attendance." : decide.status === "cancelled" ? "The leave days are removed from attendance." : "") : decide.status === "approved" ? "The amount is added to the next payroll as a reimbursement." : ""}` : ""}
        footer={<><Button variant="secondary" onClick={() => setDecide(null)}>Back</Button><Button loading={busy} className={decide?.status === "approved" ? "" : "!bg-bad !text-white"} onClick={confirm}>{decide?.status === "approved" ? "Approve" : decide?.status === "cancelled" ? "Cancel leave" : "Reject"}</Button></>}>
        {decide && <Field label="Note to employee (optional)"><input className="input" maxLength={300} value={decide.note} onChange={(e) => setDecide({ ...decide, note: e.target.value })} /></Field>}
      </Modal>
    </>
  );
}
