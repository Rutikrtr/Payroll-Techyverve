import { leaveTypeLabel, typeBalance, typeName, typesFor, halfLabel } from "../../lib/leave";
import { useEffect, useState, type FormEvent } from "react";
import { CalendarPlus, Download, ReceiptIndianRupee, X } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { useLive } from "../../lib/live";
import { useAuth } from "../../lib/auth";
import { hasFeature } from "../../lib/features";
import { Badge, Button, Empty, Field, Modal, Skeleton, useToast, type Tone } from "../../components/ui";
import { dateLabel, firstOfMonth, money, monthLabel, today, ymd } from "../../lib/format";
import { useSettings } from "../../lib/hooks";
import { leaveRule, leaveYearStart } from "../../lib/payroll";
import type { Employee } from "../../lib/types";
import { ClaimApplication, LeaveApplication, leaveStage } from "../../components/Application";

export type LeaveReq = { id: string; from_date: string; to_date: string; kind: "paid" | "unpaid"; type_id?: string | null; type_name?: string | null; type_name_mr?: string | null; half_day_part?: "first" | "second" | null; half_day?: boolean; reason: string | null; status: string; hr_note: string | null; created_at: string;
  decided_at?: string | null; decided_by_name?: string | null; branch_status?: "pending" | "approved" | "rejected" | "skipped" | null; branch_by_name?: string | null; branch_at?: string | null; branch_note?: string | null };
export type Claim = { id: string; claim_date: string; category: string; amount: number; note: string | null; status: string; hr_note: string | null; created_at: string; decided_at?: string | null; decided_by_name?: string | null };

export const STATUS_TONE: Record<string, Tone> = { pending: "warn", approved: "ok", paid: "ok", rejected: "bad", cancelled: "neutral" };
export const statusLabel = (s: string) => ({ pending: "Pending", approved: "Approved", paid: "Paid", rejected: "Rejected", cancelled: "Cancelled" })[s] ?? s;
export const CLAIM_TYPES = ["Travel", "Fuel", "Food", "Mobile / internet", "Medical", "Office supplies", "Other"];
const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000) + 1;

/** Employee app: apply for leave, submit expense claims, see their status. Only the modules the firm has. */
export default function MyRequests({ me }: { me: Employee }) {
  const { firm } = useAuth();
  const toast = useToast();
  const leaveOn = hasFeature(firm, "leave"), claimsOn = hasFeature(firm, "reimbursements");
  const [leaves, setLeaves] = useState<LeaveReq[] | null>(null);
  const [claims, setClaims] = useState<Claim[] | null>(null);
  const [openReq, setOpenReq] = useState<{ kind: "leave"; l: LeaveReq } | { kind: "claim"; c: Claim } | null>(null);
  const [leave, setLeave] = useState<{ from: string; to: string; kind: "paid" | "unpaid"; type: string; half: boolean; part: "first" | "second"; reason: string } | null>(null);
  // Leave types (when the firm uses them): this employee's types and every pending/approved request for balances.
  const [typeReqs, setTypeReqs] = useState<{ type_id: string | null; status: string; from_date: string; to_date: string; half_day: boolean }[]>([]);
  const [claim, setClaim] = useState<{ date: string; category: string; amount: string; note: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const { settings } = useSettings();
  const myTypes = typesFor(settings, me.work_type);
  const marathi = firm?.language === "en_mr";
  const typed = myTypes.length > 0;
  const [used, setUsed] = useState<number | null>(null);

  async function load() {
    const [{ data: l }, { data: c }] = await Promise.all([
      leaveOn ? supabase.from("leave_requests").select("*").eq("employee_id", me.id).order("from_date", { ascending: false }).limit(50) : Promise.resolve({ data: [] }),
      claimsOn ? supabase.from("reimbursements").select("*").eq("employee_id", me.id).order("claim_date", { ascending: false }).limit(50) : Promise.resolve({ data: [] }),
    ]);
    setLeaves((l as LeaveReq[]) ?? []); setClaims((c as Claim[]) ?? []);
    if (leaveOn && settings && (settings.leave_types ?? []).length) {
      // From the start of the earliest quota period that could matter (leave year start, or last month).
      const since = leaveYearStart(settings, firstOfMonth()) < firstOfMonth() ? leaveYearStart(settings, firstOfMonth()) : firstOfMonth();
      const { data: tr } = await supabase.from("leave_requests").select("type_id, status, from_date, to_date, half_day").eq("employee_id", me.id).in("status", ["pending", "approved"]).gte("from_date", since);
      setTypeReqs((tr as typeof typeReqs) ?? []);
    }
    if (leaveOn && settings) {
      // Paid leave taken this month (or this leave year for a yearly quota) = approved leave in attendance; a paid half day counts 0.5.
      const yearly = leaveRule(settings, me).mode === "yearly";
      const m = yearly ? leaveYearStart(settings, firstOfMonth()) : firstOfMonth();
      const cur = new Date(firstOfMonth()), next = new Date(cur.getFullYear(), cur.getMonth() + 1, 1);
      const end = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}-01`;
      const { data: a } = await supabase.from("attendance").select("status, note").eq("employee_id", me.id).gte("date", m).lt("date", end);
      setUsed((a ?? []).reduce((t, r) => t + (r.status === "paid_leave" ? 1 : r.note === "Half-day leave (paid)" ? 0.5 : 0), 0));
    }
  }
  useEffect(() => { load(); }, [me.id, leaveOn, claimsOn, settings]); // eslint-disable-line react-hooks/exhaustive-deps
  // Live: approvals by the branch manager or admin appear right away.
  useLive(["leave_requests", "reimbursements"], load, leaveOn || claimsOn);
  useEffect(() => {
    if (!openReq) return;
    const fresh = openReq.kind === "leave" ? leaves?.find((x) => x.id === openReq.l.id) : claims?.find((x) => x.id === openReq.c.id);
    if (fresh) setOpenReq(openReq.kind === "leave" ? { kind: "leave", l: fresh as LeaveReq } : { kind: "claim", c: fresh as Claim });
  }, [leaves, claims]); // eslint-disable-line react-hooks/exhaustive-deps

  async function applyLeave(e: FormEvent) {
    e.preventDefault();
    if (leave!.to < leave!.from) return toast("error", "The end date is before the start date.");
    setBusy(true);
    const { error } = await supabase.from("leave_requests").insert({ firm_id: me.firm_id, employee_id: me.id, from_date: leave!.from, to_date: leave!.to, kind: leave!.kind, type_id: typed ? leave!.type : null, half_day: leave!.half && leave!.from === leave!.to, half_day_part: leave!.half && leave!.from === leave!.to ? leave!.part : null, reason: leave!.reason.trim() || null });
    setBusy(false);
    if (error) return toast("error", error.message);
    toast("ok", "Leave request sent to HR"); setLeave(null); load();
  }

  async function submitClaim(e: FormEvent) {
    e.preventDefault(); setBusy(true);
    const { error } = await supabase.from("reimbursements").insert({ firm_id: me.firm_id, employee_id: me.id, claim_date: claim!.date, category: claim!.category, amount: Number(claim!.amount), note: claim!.note.trim() || null });
    setBusy(false);
    if (error) return toast("error", error.message);
    toast("ok", "Claim sent to HR"); setClaim(null); load();
  }

  async function cancel(table: "leave_requests" | "reimbursements", id: string) {
    // Only a pending request can be withdrawn; if it was decided meanwhile, nothing changes and we say so.
    const { data, error } = await supabase.from(table).update({ status: "cancelled" }).eq("id", id).eq("status", "pending").select("id");
    if (error) return toast("error", error.message);
    if (!data?.length) { toast("error", "This request was already decided, so it can't be cancelled. Ask your HR."); return load(); }
    toast("ok", "Request cancelled"); load();
  }

  const rule = settings ? leaveRule(settings, me) : { mode: "monthly" as const, days: 0 };
  const allowed = rule.days;
  const period = rule.mode === "yearly" ? "this year" : "this month";
  const left = used == null ? null : Math.max(0, allowed - used);
  const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
  const typeBalances = typed && settings ? myTypes.map((t) => ({ t, ...typeBalance(settings, t, typeReqs, today()) })) : [];
  const balance = typed ? (
    <div className="relative overflow-hidden rounded-[24px] bg-wine-800 p-5 text-[#fff8fa]">
      <div className="pointer-events-none absolute -right-12 -top-16 size-44 rounded-full bg-white/10 blur-2xl" aria-hidden />
      <div className="relative text-[13px] text-white/70">Leave left</div>
      <div className="relative mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
        {typeBalances.map(({ t, left, limit }) => (
          <div key={t.id} className="rounded-2xl bg-white/10 px-3 py-2.5">
            <div className="flex items-center justify-between gap-2 text-[12px] text-white/70"><span className="truncate">{marathi && t.name_mr ? t.name_mr : t.name}</span><span className="font-semibold text-white/90">{t.code}</span></div>
            <div className="num mt-0.5 font-display text-[22px] font-medium leading-tight">{left == null ? "No limit" : <>{fmt(left)}<span className="text-[13px] text-white/60"> / {fmt(limit!)}</span></>}</div>
            <div className="text-[11px] text-white/60">{t.quota === "monthly" ? "this month" : t.quota === "yearly" ? "this leave year" : t.paid ? "paid" : "unpaid (salary cut)"}</div>
          </div>
        ))}
      </div>
    </div>
  ) : leaveOn && settings && left != null ? (
    <div className="relative overflow-hidden rounded-[24px] bg-wine-800 p-5 text-[#fff8fa]">
      <div className="pointer-events-none absolute -right-12 -top-16 size-44 rounded-full bg-white/10 blur-2xl" aria-hidden />
      <div className="relative flex items-end justify-between gap-3">
        <div>
          <div className="text-[13px] text-white/70">Paid leave left · {rule.mode === "yearly" ? `leave year from ${monthLabel(leaveYearStart(settings!, firstOfMonth()))}` : monthLabel(firstOfMonth())}</div>
          <div className="num mt-1 font-display text-[40px] font-medium leading-none tracking-[-0.03em]">{fmt(left)}<span className="text-[18px] text-white/60"> / {fmt(allowed)} days</span></div>
        </div>
        <div className="num text-right text-[12px] text-white/70">Used {fmt(used!)}</div>
      </div>
      <div className="relative mt-4 h-2 overflow-hidden rounded-full bg-white/15"><div className="h-full rounded-full bg-[#fff8fa]" style={{ width: `${allowed ? (left / allowed) * 100 : 0}%` }} /></div>
      <p className="relative mt-2 text-[12px] text-white/65">{allowed === 0 ? "No paid leave for your employee type. Leave is unpaid." : left === 0 ? `No paid leave left ${period}. More leave is unpaid (salary cut).` : "Paid leave beyond this is unpaid (salary cut)."}</p>
    </div>
  ) : null;

  if (!leaveOn && !claimsOn) return <div className="card"><Empty icon={<CalendarPlus className="size-6" />} title="Not available" body="Your company has not turned on leave or expense requests." /></div>;

  return (
    <div className="space-y-4">
      {balance}
      <div className="grid gap-3 sm:grid-cols-2">
        {leaveOn && <Button className="h-12 !rounded-full" icon={<CalendarPlus className="size-4" />} onClick={() => setLeave({ from: today(), to: today(), kind: "paid", type: myTypes[0]?.id ?? "", half: false, part: "first", reason: "" })}>Apply for leave</Button>}
        {claimsOn && <Button variant="secondary" className="h-12 !rounded-full" icon={<ReceiptIndianRupee className="size-4" />} onClick={() => setClaim({ date: today(), category: "Travel", amount: "", note: "" })}>Submit expense claim</Button>}
      </div>

      {leaveOn && (
        <section className="card overflow-hidden rounded-[24px]">
          <h2 className="border-b border-line px-5 py-3.5 text-[15px] font-medium">My leave requests</h2>
          {leaves === null ? <Skeleton className="m-4 h-20" /> : leaves.length === 0 ? <p className="p-5 text-[13px] text-ink-3">No leave requests yet.</p> : (
            <ul className="divide-y divide-line">
              {leaves.map((l) => (
                <li key={l.id} role="button" tabIndex={0} onClick={() => setOpenReq({ kind: "leave", l })} onKeyDown={(e) => e.key === "Enter" && setOpenReq({ kind: "leave", l })} className="flex cursor-pointer items-start justify-between gap-3 px-5 py-3 transition-colors hover:bg-canvas/60">
                  <div className="min-w-0">
                    <div className="font-medium">{dateLabel(l.from_date)}{l.to_date !== l.from_date && ` – ${dateLabel(l.to_date)}`} <span className="text-[12px] text-ink-3">· {l.half_day ? halfLabel(l) : `${days(l.from_date, l.to_date)} day${days(l.from_date, l.to_date) > 1 ? "s" : ""}`} · {leaveTypeLabel(l)}</span></div>
                    {l.reason && <div className="truncate text-[13px] text-ink-3">{l.reason}</div>}
                    <div className="text-[12px] text-ink-2">{leaveStage(l)}{l.status !== "pending" && (l.decided_by_name || l.branch_by_name) ? ` · ${l.status === "rejected" && l.branch_status === "rejected" ? l.branch_by_name : l.decided_by_name}` : ""}</div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Badge tone={STATUS_TONE[l.status]}>{statusLabel(l.status)}</Badge>
                    {l.status === "pending" && <button type="button" aria-label="Cancel request" className="cursor-pointer text-ink-4 hover:text-bad" onClick={(e) => { e.stopPropagation(); cancel("leave_requests", l.id); }}><X className="size-4" /></button>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {claimsOn && (
        <section className="card overflow-hidden rounded-[24px]">
          <h2 className="border-b border-line px-5 py-3.5 text-[15px] font-medium">My expense claims</h2>
          {claims === null ? <Skeleton className="m-4 h-20" /> : claims.length === 0 ? <p className="p-5 text-[13px] text-ink-3">No claims yet.</p> : (
            <ul className="divide-y divide-line">
              {claims.map((c) => (
                <li key={c.id} role="button" tabIndex={0} onClick={() => setOpenReq({ kind: "claim", c })} onKeyDown={(e) => e.key === "Enter" && setOpenReq({ kind: "claim", c })} className="flex cursor-pointer items-start justify-between gap-3 px-5 py-3 transition-colors hover:bg-canvas/60">
                  <div className="min-w-0">
                    <div className="font-medium">{c.category} <span className="num">· {money(Number(c.amount))}</span></div>
                    <div className="truncate text-[13px] text-ink-3">{dateLabel(c.claim_date)}{c.note ? ` · ${c.note}` : ""}</div>
                    {c.status === "paid" && <div className="text-[12px] text-ok">Paid with salary</div>}
                    {c.decided_by_name && c.status !== "pending" && <div className="text-[12px] text-ink-2">{statusLabel(c.status)} by {c.decided_by_name}</div>}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Badge tone={STATUS_TONE[c.status]}>{statusLabel(c.status)}</Badge>
                    {c.status === "pending" && <button type="button" aria-label="Cancel claim" className="cursor-pointer text-ink-4 hover:text-bad" onClick={(e) => { e.stopPropagation(); cancel("reimbursements", c.id); }}><X className="size-4" /></button>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <Modal open={!!leave} onClose={() => setLeave(null)} title="Apply for leave" description="HR will approve or reject it. Approved leave is marked in your attendance."
        footer={<><Button variant="secondary" onClick={() => setLeave(null)}>Cancel</Button><Button type="submit" form="leave-form" loading={busy}>Send request</Button></>}>
        {leave && (
          <form id="leave-form" onSubmit={applyLeave} className="space-y-4">
            {left != null && settings && <div className="flex items-center justify-between rounded-2xl bg-wine-50 px-4 py-3 text-[14px]"><span className="text-ink-2">Paid leave left {period}</span><b className="num text-wine-700">{fmt(left)} of {fmt(allowed)}</b></div>}
            <div className="grid grid-cols-2 gap-3">
              <Field label="From *"><input className="input" type="date" required min={ymd(new Date(Date.now() - 7 * 864e5))} value={leave.from} onChange={(e) => setLeave({ ...leave, from: e.target.value, to: leave.half || leave.to < e.target.value ? e.target.value : leave.to })} /></Field>
              <Field label="To *"><input className="input" type="date" required min={leave.from} disabled={leave.half} value={leave.to} onChange={(e) => setLeave({ ...leave, to: e.target.value })} /></Field>
            </div>
            <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-line px-3 py-2.5">
              <input type="checkbox" className="size-4 accent-[#8a2546]" checked={leave.half} onChange={(e) => setLeave({ ...leave, half: e.target.checked, to: e.target.checked ? leave.from : leave.to })} />
              <span><span className="block text-[14px] font-medium">Half day</span><span className="block text-[12px] text-ink-3">Leave for half of one day (the other half you work)</span></span>
            </label>
            {leave.half && (
              <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Which half">
                {([["first", "First half", "Leave in the morning, come after"], ["second", "Second half", "Work in the morning, leave after"]] as const).map(([v, l, d]) => (
                  <button key={v} type="button" role="radio" aria-checked={leave.part === v} onClick={() => setLeave({ ...leave, part: v })}
                    className={`cursor-pointer rounded-lg p-3 text-left ring-1 transition-colors ${leave.part === v ? "bg-wine-50 ring-2 ring-wine-600" : "ring-line hover:ring-ink-4"}`}>
                    <span className="block text-[14px] font-medium">{l}</span><span className="block text-[12px] text-ink-3">{d}</span>
                  </button>
                ))}
              </div>
            )}
            {typed ? (() => {
              const chosen = myTypes.find((t) => t.id === leave.type);
              const b = chosen && settings ? typeBalance(settings, chosen, typeReqs, leave.from) : null;
              const need = leave.half ? 0.5 : Math.max(1, Math.round((Date.parse(leave.to) - Date.parse(leave.from)) / 86_400_000) + 1);
              return (
                <Field label="Leave type" hint={b && b.left != null ? `${fmt(b.left)} of ${fmt(b.limit!)} days left ${chosen!.quota === "monthly" ? "that month" : "that leave year"}${need > b.left ? ` — not enough for ${fmt(need)} day${need > 1 ? "s" : ""}` : ""}` : chosen ? (chosen.paid ? "Paid, no limit" : "Unpaid: salary is cut for these days") : undefined}>
                  <select className="input" value={leave.type} onChange={(e) => setLeave({ ...leave, type: e.target.value })}>
                    {myTypes.map((t) => <option key={t.id} value={t.id}>{typeName(t, marathi)} ({t.code}){t.paid ? "" : " · unpaid"}</option>)}
                  </select>
                </Field>
              );
            })() : (
            <Field label="Type">
              <select className="input" value={leave.kind} onChange={(e) => setLeave({ ...leave, kind: e.target.value as "paid" | "unpaid" })}>
                <option value="paid">Paid leave</option><option value="unpaid">{leave.half ? "Unpaid (half day salary cut)" : "Unpaid leave (salary cut)"}</option>
              </select>
            </Field>)}
            <Field label="Reason"><textarea className="input min-h-[72px] py-2" maxLength={300} value={leave.reason} onChange={(e) => setLeave({ ...leave, reason: e.target.value })} /></Field>
          </form>
        )}
      </Modal>

      <Modal open={!!claim} onClose={() => setClaim(null)} title="Submit expense claim" description="Approved claims are added to your next salary."
        footer={<><Button variant="secondary" onClick={() => setClaim(null)}>Cancel</Button><Button type="submit" form="claim-form" loading={busy}>Send claim</Button></>}>
        {claim && (
          <form id="claim-form" onSubmit={submitClaim} className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Date *"><input className="input" type="date" required max={today()} value={claim.date} onChange={(e) => setClaim({ ...claim, date: e.target.value })} /></Field>
              <Field label="Amount (₹) *"><input className="input num" type="number" required min={1} max={1000000} step="0.01" inputMode="decimal" value={claim.amount} onChange={(e) => setClaim({ ...claim, amount: e.target.value })} /></Field>
            </div>
            <Field label="Type">
              <select className="input" value={claim.category} onChange={(e) => setClaim({ ...claim, category: e.target.value })}>{CLAIM_TYPES.map((t) => <option key={t}>{t}</option>)}</select>
            </Field>
            <Field label="Details"><textarea className="input min-h-[72px] py-2" maxLength={300} value={claim.note} onChange={(e) => setClaim({ ...claim, note: e.target.value })} placeholder="e.g. Bus fare to Parner branch" /></Field>
          </form>
        )}
      </Modal>
      <Modal open={!!openReq} onClose={() => setOpenReq(null)} title={openReq?.kind === "claim" ? "Expense claim" : "Leave application"}
        description={openReq ? (openReq.kind === "leave" ? leaveStage(openReq.l) : statusLabel(openReq.c.status)) : undefined}
        footer={<><Button variant="secondary" onClick={() => setOpenReq(null)}>Close</Button>{openReq && <Button icon={<Download className="size-4" />} onClick={() => window.open(`/print/${openReq.kind}/${openReq.kind === "leave" ? openReq.l.id : openReq.c.id}?print=1`, "_blank")}>Download PDF</Button>}</>}>
        {openReq?.kind === "leave" && <LeaveApplication l={openReq.l} />}
        {openReq?.kind === "claim" && <ClaimApplication c={openReq.c} />}
      </Modal>
    </div>
  );
}
