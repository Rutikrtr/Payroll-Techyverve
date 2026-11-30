import { Fragment, useCallback, useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { CalendarCheck, Check, ChevronDown, Download, FileText, ReceiptIndianRupee, Search, Undo2, X } from "lucide-react";
import { ClaimApplication, LeaveApplication, leaveStage } from "../../components/Application";
import { supabase } from "../../lib/supabase";
import { useLive } from "../../lib/live";
import { useAuth } from "../../lib/auth";
import { hasFeature } from "../../lib/features";
import { Badge, Button, Empty, Field, Modal, PageHeader, Skeleton, Tabs, useToast } from "../../components/ui";
import { dateLabel, money } from "../../lib/format";
import { leaveTypeLabel, halfLabel } from "../../lib/leave";
import { STATUS_TONE, statusLabel, type Claim, type LeaveReq } from "../me/MyRequests";

type Emp = { full_name: string; emp_code: string; branches: { name: string } | null };
type LeaveRow = LeaveReq & { employees: Emp };
type ClaimRow = Claim & { employees: Emp; payroll_runs: { month: string } | null };
type Decision = { kind: "leave" | "claim"; id: string; status: "approved" | "rejected" | "cancelled"; who: string; note: string };

const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000) + 1;
const PAGE = 50;
type Period = "any" | "today" | "yesterday" | "7d" | "month" | "date";
const PERIODS: [Period, string][] = [["any", "Any date"], ["today", "Today"], ["yesterday", "Yesterday"], ["7d", "Last 7 days"], ["month", "This month"], ["date", "Pick a date"]];
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
/** Applied-on range for a period (this device's day = India time for the admin). */
function range(p: Period, picked: string): [string, string] | null {
  const today = startOfDay(new Date());
  if (p === "today") return [today.toISOString(), addDays(today, 1).toISOString()];
  if (p === "yesterday") return [addDays(today, -1).toISOString(), today.toISOString()];
  if (p === "7d") return [addDays(today, -6).toISOString(), addDays(today, 1).toISOString()];
  if (p === "month") return [new Date(today.getFullYear(), today.getMonth(), 1).toISOString(), addDays(today, 1).toISOString()];
  if (p === "date" && picked) { const [y, m, d] = picked.split("-").map(Number); const s = new Date(y, m - 1, d); return [s.toISOString(), addDays(s, 1).toISOString()]; }
  return null;
}
/** Group heading for a row: Today, Yesterday, or the date. */
function dayHeading(iso: string) {
  const d = startOfDay(new Date(iso)), today = startOfDay(new Date());
  const diff = Math.round((today.getTime() - d.getTime()) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: d.getFullYear() === today.getFullYear() ? undefined : "numeric" });
}
const appliedAt = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });

/** HR: approve or reject leave applications and expense claims (only the modules the firm has). */
/** Name for the decide dialog; notes when the branch manager hasn't decided yet (the admin's decision skips that step). */
const whoOfLeave = (l: { employees: { full_name: string }; branch_status?: string | null }) =>
  l.branch_status === "pending" ? `${l.employees.full_name} (branch manager hasn't decided yet; your decision is final and skips that step)` : l.employees.full_name;

export default function Requests() {
  const { firm } = useAuth();
  const toast = useToast();
  const leaveOn = hasFeature(firm, "leave"), claimsOn = hasFeature(firm, "reimbursements");
  const [tab, setTab] = useState<"leave" | "claims">(leaveOn ? "leave" : "claims");
  const [status, setStatus] = useState("pending");
  const [q, setQ] = useState("");
  const [qDebounced, setQDebounced] = useState("");
  const [period, setPeriod] = useState<Period>("any");
  const [picked, setPicked] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [pending, setPending] = useState({ leave: 0, claims: 0 });
  const [leaves, setLeaves] = useState<LeaveRow[] | null>(null);
  const [claims, setClaims] = useState<ClaimRow[] | null>(null);
  const [decide, setDecide] = useState<Decision | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<{ kind: "leave"; row: LeaveRow } | { kind: "claim"; row: ClaimRow } | null>(null);
  const short = (t?: string | null) => (t ? new Date(t).toLocaleDateString("en-IN", { day: "2-digit", month: "short" }) : "");

  useEffect(() => { const id = setTimeout(() => setQDebounced(q.trim()), 300); return () => clearTimeout(id); }, [q]);
  // A new filter starts again from the first page.
  useEffect(() => { setLimit(PAGE); }, [tab, status, period, picked, qDebounced]);

  /**
   * Loads only what the filters ask for, from the server: one tab, one status, one date range, a name search,
   * newest first, PAGE rows at a time. Works the same with 50 or 50,000 requests.
   */
  const load = useCallback(async () => {
    const isLeave = tab === "leave";
    if (isLeave ? !leaveOn : !claimsOn) return;
    const search = qDebounced.replace(/[%,()*]/g, " ").trim();
    const emp = `employees${search ? "!inner" : ""}(full_name, emp_code, branches(name))`;
    let qy = isLeave
      ? supabase.from("leave_requests").select(`*, ${emp}`)
      : supabase.from("reimbursements").select(`*, ${emp}, payroll_runs(month)`);
    if (status !== "all") qy = qy.eq("status", status);
    const r = range(period, picked);
    if (r) qy = qy.gte("created_at", r[0]).lt("created_at", r[1]);
    if (search) qy = qy.or(`full_name.ilike.*${search}*,emp_code.ilike.*${search}*`, { referencedTable: "employees" });
    const { data, error } = await qy.order("created_at", { ascending: false }).range(0, limit); // one extra row tells us if there's more
    if (error) { toast("error", "Couldn't load requests. Check your internet and try again."); return; }
    const rows = data ?? [];
    setHasMore(rows.length > limit);
    const page = rows.slice(0, limit);
    if (isLeave) setLeaves(page as unknown as LeaveRow[]); else setClaims(page as unknown as ClaimRow[]);
    // Pending counts for the tabs: all of them, not just the ones on screen.
    const [pl, pc] = await Promise.all([
      leaveOn ? supabase.from("leave_requests").select("id", { count: "exact", head: true }).eq("status", "pending") : Promise.resolve({ count: 0 }),
      claimsOn ? supabase.from("reimbursements").select("id", { count: "exact", head: true }).eq("status", "pending") : Promise.resolve({ count: 0 }),
    ]);
    setPending({ leave: pl.count ?? 0, claims: pc.count ?? 0 });
  }, [tab, status, period, picked, qDebounced, limit, leaveOn, claimsOn]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load().finally(() => setLoadingMore(false)); }, [load]);
  // Live: a cancel or a new request from an employee (or a branch decision) shows up without a refresh.
  useLive(["leave_requests", "reimbursements"], load, leaveOn || claimsOn);
  // Keep an open application in step with the latest data; close it if it's gone.
  useEffect(() => {
    if (!open) return;
    const fresh = open.kind === "leave" ? leaves?.find((x) => x.id === open.row.id) : claims?.find((x) => x.id === open.row.id);
    if (fresh && fresh !== open.row) setOpen({ kind: open.kind, row: fresh } as typeof open);
  }, [leaves, claims]); // eslint-disable-line react-hooks/exhaustive-deps

  const leaveList = leaves ?? [];
  const claimList = claims ?? [];
  /** Date heading row before the first request of each day. */
  const heading = (rows: { created_at: string }[], i: number, cols: number) =>
    i === 0 || dayHeading(rows[i - 1].created_at) !== dayHeading(rows[i].created_at)
      ? <tr key={`h${i}`} className="bg-canvas"><td colSpan={cols} className="px-4 py-1.5 text-[12px] font-medium text-ink-3">{dayHeading(rows[i].created_at)}</td></tr> : null;
  const more = hasMore && (
    <div className="border-t border-line p-3 text-center">
      <Button size="sm" variant="secondary" icon={<ChevronDown className="size-4" />} loading={loadingMore} onClick={() => { setLoadingMore(true); setLimit((n) => n + PAGE); }}>Show more</Button>
    </div>
  );

  if (firm && !leaveOn && !claimsOn) return <Navigate to="/app" replace />;

  async function confirm() {
    if (!decide) return;
    setBusy(true);
    const note = decide.note.trim() || null;
    const { error } = decide.kind === "leave"
      ? await supabase.rpc("decide_leave", { p_id: decide.id, p_status: decide.status, p_note: note })
      : await supabase.rpc("decide_claim", { p_id: decide.id, p_status: decide.status, p_note: note });
    setBusy(false);
    if (error) {
      // Someone else acted first (employee cancelled, another admin decided): show the latest state instead.
      const stale = /already|Waiting for the branch/i.test(error.message);
      toast("error", stale ? `${decide.who}'s request changed meanwhile: ${error.message.replace(/^This request is already /, "it is now ")}. The list is updated.` : error.message);
      if (stale) { setDecide(null); load(); }
      return;
    }
    toast("ok", decide.status === "approved" ? (decide.kind === "leave" ? "Leave approved and marked in attendance" : "Claim approved. It will be paid with the next payroll.") : decide.status === "cancelled" ? "Leave cancelled and removed from attendance" : "Request rejected");
    setDecide(null); setOpen(null); load();
  }

  const statuses = tab === "leave" ? ["pending", "approved", "rejected", "cancelled", "all"] : ["pending", "approved", "paid", "rejected", "all"];
  const who = (e: Emp) => <><div className="font-medium">{e.full_name}</div><div className="text-[12px] text-ink-3">{e.emp_code}{e.branches?.name ? ` · ${e.branches.name}` : ""}</div></>;

  return (
    <>
      <PageHeader title={leaveOn && claimsOn ? "Leave & claims" : leaveOn ? "Leave requests" : "Expense claims"}
        subtitle="Leave comes here after the branch manager approves it. Claims come straight here. Approved leave goes into attendance; approved claims are paid with the next salary." />

      {leaveOn && claimsOn && (
        <div className="mb-4"><Tabs value={tab} onChange={(t) => { setTab(t as "leave" | "claims"); setStatus("pending"); }}
          items={[{ value: "leave", label: `Leave${pending.leave ? ` (${pending.leave})` : ""}` }, { value: "claims", label: `Claims${pending.claims ? ` (${pending.claims})` : ""}` }]} /></div>
      )}

      <div className="card overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-line p-3 sm:flex-row sm:items-center">
          <div className="flex flex-1 items-center gap-2 px-1">
            <Search className="size-4 text-ink-4" aria-hidden />
            <input aria-label="Search" className="h-8 flex-1 bg-transparent outline-none placeholder:text-ink-4" placeholder="Search name or employee code…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <select aria-label="Applied on" className="input h-8 w-auto py-0 text-[12px]" value={period} onChange={(e) => setPeriod(e.target.value as Period)}>
              {PERIODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            {period === "date" && <input type="date" aria-label="Applied on date" className="input h-8 w-auto py-0 text-[12px]" value={picked} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setPicked(e.target.value)} />}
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
          leaves === null ? <Skeleton className="m-4 h-40" /> : leaveList.length === 0 ? <Empty icon={<CalendarCheck className="size-6" />} title="No leave requests here" body={period !== "any" || q ? "Nothing matches these filters. Try another date or status." : "New requests from employees appear here."} /> : (
            <div className="table-scroll overflow-auto"><table className="w-full min-w-[760px]">
              <thead><tr><th className="th">Employee</th><th className="th">Dates</th><th className="th">Type</th><th className="th">Reason</th><th className="th">Status</th><th className="th w-64 text-right">Action</th></tr></thead>
              <tbody>{leaveList.map((l, i) => (<Fragment key={l.id}>
                {heading(leaveList, i, 6)}
                <tr key={l.id} className="hover:bg-canvas/60">
                  <td className="td">{who(l.employees)}<div className="text-[11px] text-ink-4">Applied {appliedAt(l.created_at)}</div></td>
                  <td className="td whitespace-nowrap"><div>{dateLabel(l.from_date)}{l.to_date !== l.from_date && ` – ${dateLabel(l.to_date)}`}</div><div className="text-[12px] text-ink-3">{l.half_day ? halfLabel(l) : `${days(l.from_date, l.to_date)} day${days(l.from_date, l.to_date) > 1 ? "s" : ""}`}</div></td>
                  <td className="td">{leaveTypeLabel(l)}</td>
                  <td className="td max-w-[220px]"><div className="truncate text-[13px] text-ink-2">{l.reason || "—"}</div></td>
                  <td className="td"><Badge tone={l.status === "pending" && l.branch_status === "pending" ? "neutral" : STATUS_TONE[l.status]}>{l.status === "pending" ? (l.branch_status === "pending" ? "With branch" : l.branch_status === "approved" ? "Branch approved" : "Pending") : statusLabel(l.status)}</Badge>
                    {l.status === "pending" && l.branch_status === "approved" && l.branch_by_name && <div className="mt-0.5 text-[11px] text-ink-3">by {l.branch_by_name} · {short(l.branch_at)}</div>}
                    {l.status !== "pending" && (l.decided_by_name || l.branch_by_name) && <div className="mt-0.5 text-[11px] text-ink-3">by {l.status === "rejected" && l.branch_status === "rejected" ? l.branch_by_name : l.decided_by_name} · {short(l.status === "rejected" && l.branch_status === "rejected" ? l.branch_at : l.decided_at)}</div>}</td>
                  <td className="td"><div className="flex justify-end gap-2">
                    <Button size="sm" variant="ghost" icon={<FileText className="size-4" />} onClick={() => setOpen({ kind: "leave", row: l })}>View</Button>
                    {l.status === "pending" && <>
                      <Button size="sm" variant="secondary" icon={<X className="size-4" />} onClick={() => setDecide({ kind: "leave", id: l.id, status: "rejected", who: whoOfLeave(l), note: "" })}>Reject</Button>
                      <Button size="sm" icon={<Check className="size-4" />} onClick={() => setDecide({ kind: "leave", id: l.id, status: "approved", who: whoOfLeave(l), note: "" })}>Approve</Button>
                    </>}
                    {l.status === "approved" && <Button size="sm" variant="secondary" icon={<Undo2 className="size-4" />} onClick={() => setDecide({ kind: "leave", id: l.id, status: "cancelled", who: l.employees.full_name, note: "" })}>Cancel leave</Button>}
                  </div></td>
                </tr>
              </Fragment>))}</tbody>
            </table>{more}</div>
          )
        ) : (
          claims === null ? <Skeleton className="m-4 h-40" /> : claimList.length === 0 ? <Empty icon={<ReceiptIndianRupee className="size-6" />} title="No claims here" body={period !== "any" || q ? "Nothing matches these filters. Try another date or status." : "New expense claims from employees appear here."} /> : (
            <div className="table-scroll overflow-auto"><table className="w-full min-w-[760px]">
              <thead><tr><th className="th">Employee</th><th className="th">Date</th><th className="th">Type</th><th className="th text-right">Amount</th><th className="th">Details</th><th className="th">Status</th><th className="th w-64 text-right">Action</th></tr></thead>
              <tbody>{claimList.map((c, i) => (<Fragment key={c.id}>
                {heading(claimList, i, 7)}
                <tr key={c.id} className="hover:bg-canvas/60">
                  <td className="td">{who(c.employees)}<div className="text-[11px] text-ink-4">Applied {appliedAt(c.created_at)}</div></td>
                  <td className="td whitespace-nowrap">{dateLabel(c.claim_date)}</td>
                  <td className="td">{c.category}</td>
                  <td className="td num text-right font-medium">{money(Number(c.amount))}</td>
                  <td className="td max-w-[200px]"><div className="truncate text-[13px] text-ink-2">{c.note || "—"}</div></td>
                  <td className="td"><Badge tone={STATUS_TONE[c.status]}>{statusLabel(c.status)}</Badge>{c.status === "paid" && c.payroll_runs && <div className="mt-0.5 text-[11px] text-ink-3">{new Date(c.payroll_runs.month).toLocaleDateString("en-IN", { month: "short", year: "numeric" })} salary</div>}{c.status === "approved" && <div className="mt-0.5 text-[11px] text-ink-3">Next payroll</div>}{c.decided_by_name && <div className="mt-0.5 text-[11px] text-ink-3">by {c.decided_by_name} · {short(c.decided_at)}</div>}</td>
                  <td className="td"><div className="flex justify-end gap-2">
                    <Button size="sm" variant="ghost" icon={<FileText className="size-4" />} onClick={() => setOpen({ kind: "claim", row: c })}>View</Button>
                    {c.status === "pending" && <>
                      <Button size="sm" variant="secondary" icon={<X className="size-4" />} onClick={() => setDecide({ kind: "claim", id: c.id, status: "rejected", who: c.employees.full_name, note: "" })}>Reject</Button>
                      <Button size="sm" icon={<Check className="size-4" />} onClick={() => setDecide({ kind: "claim", id: c.id, status: "approved", who: c.employees.full_name, note: "" })}>Approve</Button>
                    </>}
                  </div></td>
                </tr>
              </Fragment>))}</tbody>
            </table>{more}</div>
          )
        )}
      </div>

      <Modal open={!!open && !decide} onClose={() => setOpen(null)} title={open?.kind === "claim" ? "Expense claim" : "Leave application"}
        description={open ? (open.kind === "leave" ? leaveStage(open.row) : statusLabel(open.row.status)) : undefined}
        footer={open && <>
          <Button variant="secondary" onClick={() => setOpen(null)}>Close</Button>
          <Button variant="secondary" icon={<FileText className="size-4" />} onClick={() => window.open(`/print/${open.kind}/${open.row.id}`, "_blank")}>View A4</Button>
          <Button variant="secondary" icon={<Download className="size-4" />} onClick={() => window.open(`/print/${open.kind}/${open.row.id}?print=1`, "_blank")}>PDF</Button>
          {open.kind === "leave" && open.row.status === "pending" && <>
            <Button variant="secondary" icon={<X className="size-4" />} onClick={() => setDecide({ kind: "leave", id: open.row.id, status: "rejected", who: whoOfLeave(open.row), note: "" })}>Reject</Button>
            <Button icon={<Check className="size-4" />} onClick={() => setDecide({ kind: "leave", id: open.row.id, status: "approved", who: whoOfLeave(open.row), note: "" })}>Approve</Button></>}
          {open.kind === "claim" && open.row.status === "pending" && <>
            <Button variant="secondary" icon={<X className="size-4" />} onClick={() => setDecide({ kind: "claim", id: open.row.id, status: "rejected", who: open.row.employees.full_name, note: "" })}>Reject</Button>
            <Button icon={<Check className="size-4" />} onClick={() => setDecide({ kind: "claim", id: open.row.id, status: "approved", who: open.row.employees.full_name, note: "" })}>Approve</Button></>}
        </>}>
        {open?.kind === "leave" && <LeaveApplication l={open.row} who={open.row.employees} />}
        {open?.kind === "claim" && <ClaimApplication c={open.row} who={open.row.employees} paidMonth={open.row.payroll_runs?.month} />}
      </Modal>

      <Modal open={!!decide} onClose={() => setDecide(null)}
        title={decide ? `${decide.status === "approved" ? "Approve" : decide.status === "cancelled" ? "Cancel" : "Reject"} ${decide.kind === "leave" ? "leave" : "claim"}` : ""}
        description={decide ? `${decide.who}. ${decide.kind === "leave" ? (decide.status === "approved" ? "Working days in this period are marked as leave in attendance." : decide.status === "cancelled" ? "The leave days are removed from attendance." : "") : decide.status === "approved" ? "The amount is added to the next payroll as a reimbursement." : ""}` : ""}
        footer={<><Button variant="secondary" onClick={() => setDecide(null)}>Back</Button><Button loading={busy} className={decide?.status === "approved" ? "" : "!bg-bad !text-white"} onClick={confirm}>{decide?.status === "approved" ? "Approve" : decide?.status === "cancelled" ? "Cancel leave" : "Reject"}</Button></>}>
        {decide && <Field label="Remark (optional)" hint="Shown on the application with your name and the date"><input className="input" maxLength={300} value={decide.note} onChange={(e) => setDecide({ ...decide, note: e.target.value })} /></Field>}
      </Modal>
    </>
  );
}
