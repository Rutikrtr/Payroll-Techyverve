import { leaveTypeLabel, halfLabel } from "../../lib/leave";
import { useCallback, useEffect, useState } from "react";
import { CalendarCheck, Check, Download, FileText, X } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { useLive } from "../../lib/live";
import { Badge, Button, Field, Modal, useToast } from "../../components/ui";
import { LeaveApplication, leaveStage } from "../../components/Application";
import { dateLabel } from "../../lib/format";
import type { LeaveReq } from "../me/MyRequests";

type Row = LeaveReq & { employees: { full_name: string; emp_code: string; branches: { name: string } | null } };

/** Branch manager: approve leave first; approved leave then goes to the admin. */
export default function BranchLeave() {
  const toast = useToast();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [open, setOpen] = useState<Row | null>(null);
  const [act, setAct] = useState<{ row: Row; status: "approved" | "rejected"; note: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc("branch_leave_requests");
    if (!error) setRows((data as Row[]) ?? []);
  }, []);
  useEffect(() => { load(); const i = setInterval(() => document.visibilityState === "visible" && load(), 120_000); return () => clearInterval(i); }, [load]);
  useLive(["leave_requests"], load);

  async function confirm() {
    if (!act) return;
    setBusy(true);
    const { error } = await supabase.rpc("branch_decide_leave", { p_id: act.row.id, p_status: act.status, p_note: act.note.trim() || null });
    setBusy(false);
    if (error) { toast("error", /already/i.test(error.message) ? "This request changed meanwhile (for example the employee cancelled it). The list is updated." : error.message); setAct(null); setOpen(null); load(); return; }
    toast("ok", act.status === "approved" ? "Approved. Sent to the admin for final approval." : "Leave rejected");
    setAct(null); setOpen(null); load();
  }

  if (!rows || rows.length === 0) return null;
  const pending = rows.filter((r) => r.status === "pending" && r.branch_status === "pending");
  const done = rows.filter((r) => !(r.status === "pending" && r.branch_status === "pending")).slice(0, 8);
  const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000) + 1;

  const item = (r: Row) => (
    <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        <div className="font-medium">{r.employees.full_name} <span className="text-[12px] font-normal text-ink-3">· {r.employees.emp_code}</span></div>
        <div className="text-[13px] text-ink-3">{dateLabel(r.from_date)}{r.to_date !== r.from_date && ` – ${dateLabel(r.to_date)}`} · {r.half_day ? halfLabel(r) : `${days(r.from_date, r.to_date)} day${days(r.from_date, r.to_date) > 1 ? "s" : ""}`} · {leaveTypeLabel(r)}</div>
      </div>
      {!(r.status === "pending" && r.branch_status === "pending") && <Badge tone={r.status === "approved" ? "ok" : r.status === "rejected" ? "bad" : r.status === "cancelled" ? "neutral" : "warn"}>{leaveStage(r)}</Badge>}
      <div className="flex gap-2">
        <Button size="sm" variant="ghost" icon={<FileText className="size-4" />} onClick={() => setOpen(r)}>View</Button>
        {r.status === "pending" && r.branch_status === "pending" && <>
          <Button size="sm" variant="secondary" icon={<X className="size-4" />} onClick={() => setAct({ row: r, status: "rejected", note: "" })}>Reject</Button>
          <Button size="sm" icon={<Check className="size-4" />} onClick={() => setAct({ row: r, status: "approved", note: "" })}>Approve</Button>
        </>}
      </div>
    </li>
  );

  return (
    <section className="card mt-4 overflow-hidden">
      <div className="flex items-center gap-2 border-b border-line px-4 py-3">
        <CalendarCheck className="size-4 text-ink-3" /><h2 className="text-[15px] font-medium">Leave requests</h2>
        {pending.length > 0 && <Badge tone="warn">{pending.length} waiting for you</Badge>}
        <span className="ml-auto text-[12px] text-ink-3">You approve first, then the admin</span>
      </div>
      {pending.length > 0 ? <ul className="divide-y divide-line">{pending.map(item)}</ul> : <p className="px-4 py-4 text-[13px] text-ink-3">Nothing waiting for you.</p>}
      {done.length > 0 && <>
        <div className="border-t border-line bg-canvas px-4 py-2 text-[12px] text-ink-3">Recent</div>
        <ul className="divide-y divide-line">{done.map(item)}</ul>
      </>}

      <Modal open={!!open && !act} onClose={() => setOpen(null)} title="Leave application" description={open ? leaveStage(open) : undefined}
        footer={open && <>
          <Button variant="secondary" onClick={() => setOpen(null)}>Close</Button>
          <Button variant="secondary" icon={<Download className="size-4" />} onClick={() => window.open(`/print/leave/${open.id}?print=1`, "_blank")}>PDF</Button>
          {open.status === "pending" && open.branch_status === "pending" && <>
            <Button variant="secondary" icon={<X className="size-4" />} onClick={() => setAct({ row: open, status: "rejected", note: "" })}>Reject</Button>
            <Button icon={<Check className="size-4" />} onClick={() => setAct({ row: open, status: "approved", note: "" })}>Approve</Button></>}
        </>}>
        {open && <LeaveApplication l={open} who={open.employees} />}
      </Modal>

      <Modal open={!!act} onClose={() => setAct(null)} title={act?.status === "approved" ? "Approve leave" : "Reject leave"}
        description={act ? `${act.row.employees.full_name}. ${act.status === "approved" ? "It goes to the admin for final approval." : "The employee sees it as rejected."}` : undefined}
        footer={<><Button variant="secondary" onClick={() => setAct(null)}>Back</Button><Button loading={busy} className={act?.status === "approved" ? "" : "!bg-bad !text-white"} onClick={confirm}>{act?.status === "approved" ? "Approve" : "Reject"}</Button></>}>
        {act && <Field label="Remark (optional)" hint="Shown on the application with your name and the date"><input className="input" maxLength={300} value={act.note} onChange={(e) => setAct({ ...act, note: e.target.value })} /></Field>}
      </Modal>
    </section>
  );
}
