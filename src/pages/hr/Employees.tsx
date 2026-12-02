import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { shiftFor, useRosters } from "../../lib/roster";
const t12 = (v?: string | null) => { if (!v) return "—"; const [h, m] = v.split(":").map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
import { sortBranches } from "../../lib/branchSort";
import { Pencil, Plus, Search, Users } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import type { Branch, Employee } from "../../lib/types";
import { Badge, Button, Empty, Field, IconButton, Modal, PageHeader, Skeleton, Switch, useToast } from "../../components/ui";
import { useEmployees, useSettings } from "../../lib/hooks";
import { dateLabel, initials, money } from "../../lib/format";
import { monthlyGross } from "../../lib/payroll";

type Draft = Partial<Employee>;
const BANK_DESIGNATIONS = ["Chief Executive Officer", "General Manager", "Deputy Manager", "Department Head", "Branch Officer", "Accountant", "Cashier", "Clerk", "Record Keeper", "Peon", "Security Guard", "Driver"];
const blank: Draft = {
  emp_code: "", full_name: "", email: "", phone: "", designation: "", department: "", date_of_joining: "", date_of_exit: "",
  gender: "", date_of_birth: "", address: "", qualification: "", work_type: "",
  pan: "", uan: "", esi_number: "", bank_name: "", bank_account: "", ifsc: "",
  basic: 0, hra: 0, conveyance: 0, special_allowance: 0, other_allowance: 0, pf_applicable: true, esi_applicable: true, status: "active",
};

function Group({ title, children }: { title: string; children: ReactNode }) {
  return <fieldset><legend className="eyebrow mb-3">{title}</legend><div className="grid gap-4 sm:grid-cols-2">{children}</div></fieldset>;
}

export default function Employees() {
  const { firm } = useAuth();
  const { employees, reload } = useEmployees();
  const toast = useToast();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"active" | "inactive" | "all">("active");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const multi = !!firm?.multi_branch;
  const [branches, setBranches] = useState<Pick<Branch, "id" | "name">[]>([]);
  const [logins, setLogins] = useState<Map<string, string>>(new Map());
  const [branchFilter, setBranchFilter] = useState("all");
  // Per-employee earning heads (e.g. DA, travel) count towards monthly gross, same as on the payslip.
  const { settings } = useSettings();
  const { rosters } = useRosters(firm);
  const onRoster = useMemo(() => new Set((rosters ?? []).map((r) => r.employee_id)), [rosters]);
  const [headPay, setHeadPay] = useState<Map<string, number>>(new Map());
  useEffect(() => {
    const earning = new Set((settings?.custom_components ?? []).filter((c) => c.kind === "earning" && c.calc === "per_employee").map((c) => c.id));
    if (!earning.size) { setHeadPay(new Map()); return; }
    supabase.from("employee_head_amounts").select("employee_id, head_id, amount").then(({ data }) => {
      const m = new Map<string, number>();
      for (const x of data ?? []) if (earning.has(x.head_id)) m.set(x.employee_id, (m.get(x.employee_id) ?? 0) + Number(x.amount));
      setHeadPay(m);
    });
  }, [settings, employees]);
  const grossOf = (e: Employee) => monthlyGross(e) + (headPay.get(e.id) ?? 0);

  const loadAccess = useCallback(async () => {

    const [{ data: b }, { data: p }] = await Promise.all([
      supabase.from("branches").select("id, name, code"),
      supabase.from("profiles").select("employee_id, login_id").eq("role", "employee"),
    ]);
    setBranches(sortBranches(b));
    setLogins(new Map((p ?? []).map((x) => [x.employee_id as string, x.login_id as string])));
  }, [multi]);
  useEffect(() => { loadAccess(); }, [loadAccess]);
  const branchName = (id: string | null) => branches.find((b) => b.id === id)?.name ?? "—";

  const list = useMemo(() => (employees ?? [])
    .filter((e) => filter === "all" || e.status === filter)
    .filter((e) => branchFilter === "all" || e.branch_id === branchFilter)
    .filter((e) => [e.full_name, e.emp_code, e.department, e.designation, e.email].some((v) => v?.toLowerCase().includes(q.toLowerCase()))), [employees, q, filter, branchFilter]);

  const activeCount = (employees ?? []).filter((e) => e.status === "active").length;
  const payrollCost = (employees ?? []).filter((e) => e.status === "active").reduce((t, e) => t + grossOf(e), 0);

  function openNew() {
    // Employee IDs are permanent and never reused, so continue after the highest one ever issued.
    const nextNo = Math.max(0, ...(employees ?? []).map((e) => Number(e.emp_code.replace(/[^0-9]/g, "")) || 0)) + 1;
    // Keep the firm's own code style (e.g. BKN036), falling back to EMP.
    const prefix = (employees ?? []).find((e) => /^[A-Za-z]+[0-9]+$/.test(e.emp_code))?.emp_code.replace(/[0-9]+$/, "") || "EMP";
    setDraft({ ...blank, emp_code: `${prefix}${String(nextNo).padStart(3, "0")}` });
  }

  const set = (k: keyof Employee) => ({
    value: (draft?.[k] as string | number | null) ?? "",
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
      setDraft({ ...draft, [k]: e.target.type === "number" ? Number(e.target.value) : e.target.value }),
  });

  async function save(e: FormEvent) {
    e.preventDefault();
    if (multi && !draft!.branch_id) return toast("error", "Choose the employee's branch.");
    if (!draft!.id && firm && activeCount >= firm.employee_limit) return toast("error", `Your plan allows ${firm.employee_limit} active employees. Contact the platform admin to raise the limit.`);
    setBusy(true);
    const { id, ...rest } = draft as Employee;
    const payload = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, v === "" ? null : v]));
    const res = id
      ? await supabase.from("employees").update(payload).eq("id", id)
      : await supabase.from("employees").insert({ ...payload, firm_id: firm!.id });
    setBusy(false);
    if (res.error) return toast("error", res.error.code === "23505" ? "That employee code is already in use." : res.error.message);
    toast("ok", id ? "Employee updated" : `${draft!.full_name} added`);
    setDraft(null); reload();
  }

  const gross = draft ? monthlyGross(draft as Employee) : 0;
  const lockedBranch = !!draft?.id && !!(employees ?? []).find((e) => e.id === draft.id)?.branch_id;

  return (
    <>
      <PageHeader title="Employees" subtitle={`${activeCount} active of ${firm?.employee_limit} allowed`}
        actions={<Button icon={<Plus className="size-4" />} onClick={openNew}>Add employee</Button>} />

      <div className="card overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-line p-3 sm:flex-row sm:items-center">
          <div className="flex flex-1 items-center gap-2 px-1">
            <Search className="size-4 text-ink-4" aria-hidden />
            <input aria-label="Search employees" className="h-8 flex-1 bg-transparent outline-none placeholder:text-ink-4" placeholder="Search by name, code, department…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <select aria-label="Filter by status" className="input h-9 w-auto" value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}>
            <option value="active">Active</option><option value="inactive">Inactive</option><option value="all">All</option>
          </select>
          {multi && (
            <select aria-label="Filter by branch" className="input h-9 w-auto" value={branchFilter} onChange={(e) => setBranchFilter(e.target.value)}>
              <option value="all">All branches</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          )}
        </div>
        {employees === null ? <div className="space-y-3 p-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-12" />)}</div>
          : list.length === 0 ? <Empty icon={<Users className="size-6" />} title={q ? "No matches" : "No employees yet"} body={q ? "Try another search." : "Add your first employee with their salary structure."}
            action={!q && <Button icon={<Plus className="size-4" />} onClick={openNew}>Add employee</Button>} />
          : (
            <div className="table-scroll overflow-auto">
              <table className="w-full min-w-[820px]">
                <thead><tr><th className="th">Employee</th><th className="th">{multi ? "Branch" : "Department"}</th><th className="th">App login</th><th className="th">Joined</th><th className="th">Shift</th><th className="th">Statutory</th><th className="th">Status</th><th className="th w-12" /></tr></thead>
                <tbody>
                  {list.map((e) => (
                    <tr key={e.id} className="hover:bg-canvas/60">
                      <td className="td">
                        <div className="flex items-center gap-3">
                          <div className="flex size-9 items-center justify-center rounded-full bg-wine-50 text-[12px] font-semibold text-wine-700">{initials(e.full_name)}</div>
                          <div><Link to={`/app/employees/${e.id}`} className="font-medium hover:text-wine-700 hover:underline">{e.full_name}</Link>{e.name_mr && <div className="text-[13px] text-ink-2" lang="mr">{e.name_mr}</div>}<div className="text-[12px] text-ink-3">{e.emp_code} · {e.designation || "—"}</div></div>
                        </div>
                      </td>
                      <td className="td text-ink-2">{multi ? branchName(e.branch_id) : e.department || "—"}</td>
                      {<td className="td">{logins.get(e.id) ? <span className="font-mono text-[13px]">{logins.get(e.id)}</span> : <span className="text-[12px] text-ink-4">No login</span>}</td>}
                      <td className="td text-ink-2">{dateLabel(e.date_of_joining)}</td>
                      <td className="td whitespace-nowrap text-[13px]">{(() => {
                        const sh = shiftFor(settings, firm, e, null);
                        const name = sh ? sh.name : "General";
                        const time = `${t12(sh?.start ?? settings?.shift_start)}–${t12(sh?.end ?? settings?.shift_end)}`;
                        return <><div className="font-medium">{name}</div><div className="text-[12px] text-ink-3">{time}
                          {onRoster.has(e.id) && <span className="ml-1.5"><Badge tone="wine">Rota</Badge></span>}{e.auto_attendance && <span className="ml-1.5"><Badge tone="ok">Auto</Badge></span>}</div></>;
                      })()}</td>
                      <td className="td"><div className="flex gap-1">{e.pf_applicable && <Badge>PF</Badge>}{e.esi_applicable && <Badge>ESI</Badge>}</div></td>
                      <td className="td"><Badge dot tone={e.status === "active" ? "ok" : "neutral"}>{e.status === "active" ? "Active" : "Inactive"}</Badge></td>
                      <td className="td"><IconButton label={`Edit ${e.full_name}`} onClick={() => setDraft(e)}><Pencil className="size-4" /></IconButton></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </div>

      <Modal open={!!draft} onClose={() => setDraft(null)} wide title={draft?.id ? `Edit ${draft.full_name}` : "Add employee"} description="Salary components are monthly amounts before deductions."
        footer={<><Button variant="secondary" onClick={() => setDraft(null)}>Cancel</Button><Button type="submit" form="emp" loading={busy}>{draft?.id ? "Save changes" : "Add employee"}</Button></>}>
        {draft && (
          <form id="emp" onSubmit={save} className="space-y-7">
            <Group title="Basic details">
              <Field label="Full name *"><input className="input" required {...set("full_name")} /></Field>
              {firm?.language === "en_mr" && <Field label="Name in Marathi *" hint="मराठीत नाव"><input className="input" required lang="mr" {...set("name_mr")} /></Field>}
              <Field label="Employee ID *" hint={draft.id ? "Permanent. It can never be changed." : "Permanent once saved."}><input className="input uppercase" required disabled={!!draft.id} {...set("emp_code")} /></Field>
              <Field label="Email"><input className="input" type="email" {...set("email")} /></Field>
              <Field label="Phone"><input className="input" type="tel" {...set("phone")} /></Field>
              <Field label="Gender">
                <select className="input" {...set("gender")}><option value="">—</option><option value="M">Male</option><option value="F">Female</option><option value="O">Other</option></select>
              </Field>
              <Field label="Date of birth"><input className="input" type="date" {...set("date_of_birth")} /></Field>
              <Field label="Qualification"><input className="input" {...set("qualification")} /></Field>
              <Field label="Address"><input className="input" {...set("address")} /></Field>
            </Group>
            <Group title="Job">
              {(settings?.designations ?? []).length > 0 ? (
                <Field label="Designation" hint="List from Settings → Designations">
                  <select className="input" value={draft!.designation ?? ""} onChange={(ev) => setDraft({ ...draft!, designation: ev.target.value })}>
                    <option value="">— Select —</option>
                    {[...(settings!.designations ?? [])].sort((a, b) => a.code - b.code).map((d) => <option key={d.code} value={d.name}>{d.code}. {d.name}{d.name_mr ? ` / ${d.name_mr}` : ""}</option>)}
                    {draft!.designation && !(settings!.designations ?? []).some((d) => d.name === draft!.designation) && <option value={draft!.designation}>{draft!.designation} (not in list)</option>}
                  </select>
                </Field>
              ) : <Field label="Designation"><input className="input" list="desigs" {...set("designation")} />
                <datalist id="desigs">{[...new Set([...(firm?.org_type === "bank" ? BANK_DESIGNATIONS : []), ...(employees ?? []).map((e) => e.designation).filter(Boolean) as string[]])].map((d) => <option key={d} value={d} />)}</datalist>
              </Field>}
              {firm?.shift_wise && (
                <Field label="Shift" hint={(settings?.shifts ?? []).length ? undefined : "Create shifts in Settings → Attendance rules"}>
                  <select className="input" {...set("shift_id")}><option value="">Default shift</option>{(settings?.shifts ?? []).map((x) => <option key={x.id} value={x.id}>{x.name} ({x.start}–{x.end})</option>)}</select>
                </Field>
              )}
              <Field label="Department"><input className="input" list="depts" {...set("department")} />
                <datalist id="depts">{[...new Set((employees ?? []).map((e) => e.department).filter(Boolean))].map((d) => <option key={d!} value={d!} />)}</datalist>
              </Field>
              <Field label="Date of joining"><input className="input" type="date" {...set("date_of_joining")} /></Field>
              <Field label="Date of exit" hint="Leave empty if still employed"><input className="input" type="date" {...set("date_of_exit")} /></Field>
              <Field label="Work type">
                <select className="input" {...set("work_type")}><option value="">—</option><option value="permanent">Permanent</option><option value="probation">Probation</option><option value="temporary">Temporary</option></select>
              </Field>
              {draft.work_type === "probation" && <Field label="Probation ends on" hint="Change type to Permanent after this date"><input className="input" type="date" {...set("probation_end")} /></Field>}
              {multi && (
                <Field label="Branch *" hint={lockedBranch ? "To change branch, use Transfer on the employee's page" : branches.length ? "Employee checks in with this branch's QR" : "Create a branch first under Branches"}>
                  <select className="input" required disabled={lockedBranch} value={draft.branch_id ?? ""} onChange={(e) => setDraft({ ...draft, branch_id: e.target.value || null })}>
                    <option value="">Choose branch…</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                </Field>
              )}
            </Group>
            <fieldset>
              <legend className="eyebrow mb-3">Salary structure (monthly)</legend>
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Basic"><input className="input num" type="number" min={0} {...set("basic")} /></Field>
                <Field label="HRA"><input className="input num" type="number" min={0} {...set("hra")} /></Field>
                <Field label="Conveyance"><input className="input num" type="number" min={0} {...set("conveyance")} /></Field>
                <Field label="Special allowance"><input className="input num" type="number" min={0} {...set("special_allowance")} /></Field>
                <Field label="Other allowance"><input className="input num" type="number" min={0} {...set("other_allowance")} /></Field>
                <div className="rounded-lg bg-wine-50 p-3 ring-1 ring-wine-100"><div className="text-[12px] text-wine-700">Monthly gross</div><div className="num font-display text-[20px] font-medium text-wine-800">{money(gross)}</div></div>
              </div>
            </fieldset>
            <Group title="Statutory & bank">
              <Field label="PAN"><input className="input uppercase" {...set("pan")} /></Field>
              <Field label="UAN (PF)"><input className="input" {...set("uan")} /></Field>
              {settings?.esi_enabled && <Field label="ESI number"><input className="input" {...set("esi_number")} /></Field>}
              <Field label="Bank name"><input className="input" {...set("bank_name")} /></Field>
              <Field label="Account number"><input className="input num" {...set("bank_account")} /></Field>
              <Field label="IFSC"><input className="input uppercase" {...set("ifsc")} /></Field>
            </Group>
            <div className="divide-y divide-line rounded-xl border border-line px-4">
              <Switch label="Auto attendance" description="Marked present every working day with the shift timing, without scanning (e.g. kitchen staff). Leave, holidays and weekly offs still apply." checked={!!draft.auto_attendance} onChange={(v) => setDraft({ ...draft, auto_attendance: v })} />
              <Switch label="PF applicable" description="Deduct employee provident fund" checked={!!draft.pf_applicable} onChange={(v) => setDraft({ ...draft, pf_applicable: v })} />
              {settings?.esi_enabled && <Switch label="ESI applicable" description="Deduct ESI when gross is under the threshold" checked={!!draft.esi_applicable} onChange={(v) => setDraft({ ...draft, esi_applicable: v })} />}
              <Switch label="Active" description="Inactive employees are excluded from attendance and payroll" checked={draft.status === "active"} onChange={(v) => setDraft({ ...draft, status: v ? "active" : "inactive" })} />
            </div>
            {draft.id && (
              <Link to={`/app/employees/${draft.id}`} className="flex items-center justify-between rounded-xl border border-line p-4 text-[14px] hover:border-wine-300">
                <span><b>{multi ? "App login, transfers & payslips" : "App login & payslips"}</b><span className="block text-[13px] text-ink-3">{logins.get(draft.id) ? `Login ID ${logins.get(draft.id)}` : "No app login yet"} · open the employee page</span></span>
                <span className="text-wine-700">Open →</span>
              </Link>
            )}
          </form>
        )}
      </Modal>
    </>
  );
}
