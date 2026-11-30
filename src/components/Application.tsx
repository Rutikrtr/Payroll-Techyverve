import { halfLabel } from "../lib/leave";
import type { ReactNode } from "react";
import { CheckCircle2, Clock3, XCircle } from "lucide-react";
import { dateLabel, money } from "../lib/format";
import type { Claim, LeaveReq } from "../pages/me/MyRequests";

type Who = { full_name: string; emp_code: string; branches?: { name: string } | null } | null | undefined;
const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000) + 1;
const when = (t?: string | null) => (t ? new Date(t).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");

/** Where a leave request is now, in words. */
export function leaveStage(l: LeaveReq): string {
  if (l.status === "pending") return l.branch_status === "pending" ? "Waiting for branch manager" : "Waiting for admin";
  if (l.status === "rejected") return l.branch_status === "rejected" ? `Rejected by branch manager` : "Rejected by admin";
  return ({ approved: "Approved", cancelled: "Cancelled" } as Record<string, string>)[l.status] ?? l.status;
}

/** One approval step: who decided, when, and their remark. */
function Step({ title, state, by, at, note }: { title: string; state: "done" | "rejected" | "waiting" | "cancelled" | "skipped"; by?: string | null; at?: string | null; note?: string | null }) {
  const icon = state === "done" ? <CheckCircle2 className="size-5 text-ok" /> : state === "rejected" ? <XCircle className="size-5 text-bad" /> : state === "cancelled" || state === "skipped" ? <XCircle className="size-5 text-ink-4" /> : <Clock3 className="size-5 text-warn" />;
  const label = state === "done" ? "Approved" : state === "rejected" ? "Rejected" : state === "cancelled" ? "Cancelled" : state === "skipped" ? "Skipped · admin decided directly" : "Waiting";
  return (
    <li className="flex gap-3">
      <div className="pt-0.5" aria-hidden>{icon}</div>
      <div className="min-w-0 flex-1 pb-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <span className="font-medium">{title}</span>
          <span className="text-[12px] text-ink-3">{label}{at ? ` · ${when(at)}` : ""}</span>
        </div>
        {by && <div className="text-[13px] text-ink-2">By {by}</div>}
        {note && <div className="mt-1.5 rounded-lg bg-canvas px-3 py-2 text-[13px] text-ink-2">“{note}”</div>}
      </div>
    </li>
  );
}

function Row({ k, v }: { k: string; v: ReactNode }) {
  return <div className="flex justify-between gap-4 border-b border-dashed border-line py-2 last:border-0"><dt className="text-ink-3">{k}</dt><dd className="text-right font-medium">{v}</dd></div>;
}

/** The leave application as a document, with the approval trail (branch manager, then admin). */
export function LeaveApplication({ l, who }: { l: LeaveReq; who?: Who }) {
  const n = days(l.from_date, l.to_date);
  const admin: "done" | "rejected" | "waiting" | "cancelled" | null =
    l.status === "approved" ? "done" : l.status === "cancelled" ? (l.decided_by_name ? "cancelled" : null)
    : l.status === "rejected" ? (l.branch_status === "rejected" ? null : "rejected") : l.branch_status === "pending" ? null : "waiting";
  return (
    <div className="space-y-5">
      <dl className="rounded-xl bg-canvas/60 px-4 py-1 text-[14px] ring-1 ring-line">
        {who && <Row k="Employee" v={<>{who.full_name} <span className="text-ink-3">· {who.emp_code}</span></>} />}
        {who?.branches?.name && <Row k="Branch" v={who.branches.name} />}
        <Row k="Dates" v={<>{dateLabel(l.from_date)}{l.to_date !== l.from_date && ` – ${dateLabel(l.to_date)}`}</>} />
        <Row k="Length" v={l.half_day ? halfLabel(l) : `${n} day${n > 1 ? "s" : ""}`} />
        <Row k="Type" v={l.type_name ? `${l.type_name}${l.type_name_mr ? ` / ${l.type_name_mr}` : ""} (${l.kind === "paid" ? "paid" : "unpaid"})` : l.kind === "paid" ? "Paid leave" : "Unpaid leave"} />
        <Row k="Applied on" v={when(l.created_at)} />
      </dl>
      <div>
        <div className="mb-1.5 text-[13px] font-medium text-ink-2">Reason</div>
        <p className="whitespace-pre-wrap rounded-xl px-4 py-3 text-[14px] ring-1 ring-line">{l.reason || "No reason given"}</p>
      </div>
      <div>
        <div className="mb-3 text-[13px] font-medium text-ink-2">Approval</div>
        <ol>
          {l.branch_status && <Step title="Branch manager" state={l.branch_status === "approved" ? "done" : l.branch_status === "rejected" ? "rejected" : l.branch_status === "skipped" ? "skipped" : l.status === "cancelled" ? "cancelled" : "waiting"} by={l.branch_by_name} at={l.branch_at} note={l.branch_note} />}
          {admin && <Step title="Admin" state={admin} by={admin === "waiting" ? null : l.decided_by_name} at={admin === "waiting" ? null : l.decided_at} note={admin === "waiting" ? null : l.hr_note} />}
          {l.status === "cancelled" && !l.decided_by_name && <Step title="Employee" state="cancelled" by="Withdrawn by the employee" />}
        </ol>
      </div>
    </div>
  );
}

/** The claim as a document, with the admin's decision. */
export function ClaimApplication({ c, who, paidMonth }: { c: Claim; who?: Who; paidMonth?: string | null }) {
  const state = c.status === "approved" || c.status === "paid" ? "done" : c.status === "rejected" ? "rejected" : c.status === "cancelled" ? "cancelled" : "waiting";
  return (
    <div className="space-y-5">
      <dl className="rounded-xl bg-canvas/60 px-4 py-1 text-[14px] ring-1 ring-line">
        {who && <Row k="Employee" v={<>{who.full_name} <span className="text-ink-3">· {who.emp_code}</span></>} />}
        {who?.branches?.name && <Row k="Branch" v={who.branches.name} />}
        <Row k="Expense date" v={dateLabel(c.claim_date)} />
        <Row k="Type" v={c.category} />
        <Row k="Amount" v={<span className="num">{money(Number(c.amount))}</span>} />
        <Row k="Submitted on" v={when(c.created_at)} />
        {c.status === "paid" && <Row k="Paid" v={paidMonth ? `With ${new Date(paidMonth).toLocaleDateString("en-IN", { month: "long", year: "numeric" })} salary` : "With salary"} />}
      </dl>
      <div>
        <div className="mb-1.5 text-[13px] font-medium text-ink-2">Details</div>
        <p className="whitespace-pre-wrap rounded-xl px-4 py-3 text-[14px] ring-1 ring-line">{c.note || "No details given"}</p>
      </div>
      <div>
        <div className="mb-3 text-[13px] font-medium text-ink-2">Approval</div>
        <ol>{c.status === "cancelled" && !c.decided_by_name ? <Step title="Employee" state="cancelled" by="Withdrawn by the employee" />
          : <Step title="Admin" state={state} by={state === "waiting" ? null : c.decided_by_name} at={state === "waiting" ? null : c.decided_at} note={state === "waiting" ? null : c.hr_note} />}</ol>
      </div>
    </div>
  );
}
