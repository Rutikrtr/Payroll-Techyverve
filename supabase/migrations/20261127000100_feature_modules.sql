-- Optional modules a super admin switches on per firm:
--   leave (leave applications + approvals), reimbursements (expense claims paid through payroll),
--   statutory (PF ECR + ESI return files), bank_file (salary transfer file), tds (TDS register + Form 16 Part B).

alter table public.firms add column if not exists features jsonb not null default '{}'::jsonb;

create or replace function public.firm_has(p_firm uuid, p_key text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((f.features ->> p_key)::boolean, false) from public.firms f where f.id = p_firm;
$$;
revoke all on function public.firm_has(uuid, text) from public, anon;
grant execute on function public.firm_has(uuid, text) to authenticated;

/** The firm of the signed-in employee (employee app). */
create or replace function public.my_employee_firm_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select e.firm_id from public.employees e where e.id = public.my_employee_id();
$$;
revoke all on function public.my_employee_firm_id() from public, anon;
grant execute on function public.my_employee_firm_id() to authenticated;

-- ───────────── Leave applications ─────────────
create table public.leave_requests (
  id uuid primary key default gen_random_uuid(),
  firm_id uuid not null references public.firms(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  from_date date not null,
  to_date date not null,
  kind text not null check (kind in ('paid', 'unpaid')),
  reason text check (reason is null or length(reason) <= 300),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  hr_note text check (hr_note is null or length(hr_note) <= 300),
  decided_at timestamptz,
  decided_by uuid,
  created_at timestamptz not null default now(),
  constraint leave_dates check (to_date >= from_date and to_date - from_date <= 62)
);
create index leave_requests_firm_status_idx on public.leave_requests (firm_id, status, from_date desc);
create index leave_requests_employee_idx on public.leave_requests (employee_id, from_date desc);
alter table public.leave_requests enable row level security;
create policy leave_hr on public.leave_requests for all using (firm_id = public.my_firm_id()) with check (firm_id = public.my_firm_id());
create policy leave_super_read on public.leave_requests for select using (public.is_superadmin());
create policy leave_self_read on public.leave_requests for select using (employee_id = public.my_employee_id());
create policy leave_self_apply on public.leave_requests for insert with check (
  employee_id = public.my_employee_id() and firm_id = public.my_employee_firm_id()
  and status = 'pending' and decided_at is null and public.firm_has(firm_id, 'leave'));
create policy leave_self_cancel on public.leave_requests for update
  using (employee_id = public.my_employee_id() and status = 'pending')
  with check (employee_id = public.my_employee_id() and status = 'cancelled');

/**
 * HR decision on a leave request. Approving writes the leave into attendance for each working day (week offs and
 * holidays are skipped, days the employee actually checked in are kept); cancelling an approved leave removes it.
 */
create or replace function public.decide_leave(p_id uuid, p_status text, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.leave_requests; offs int[]; d date;
begin
  select * into r from public.leave_requests where id = p_id and firm_id = public.my_firm_id() for update;
  if not found then raise exception 'Leave request not found'; end if;
  if not ((r.status = 'pending' and p_status in ('approved', 'rejected')) or (r.status = 'approved' and p_status = 'cancelled')) then
    raise exception 'This request is already %', r.status;
  end if;
  update public.leave_requests set status = p_status, hr_note = coalesce(p_note, hr_note), decided_at = now(), decided_by = auth.uid() where id = p_id;
  select weekly_offs into offs from public.firm_settings where firm_id = r.firm_id;
  if p_status = 'approved' then
    for d in select generate_series(r.from_date, r.to_date, interval '1 day')::date loop
      continue when extract(dow from d)::int = any (coalesce(offs, '{}'))
        or exists (select 1 from public.holidays h where h.firm_id = r.firm_id and h.date = d);
      insert into public.attendance (firm_id, employee_id, date, status, is_late, ot_hours, note)
      values (r.firm_id, r.employee_id, d, case r.kind when 'paid' then 'paid_leave' else 'unpaid_leave' end, false, 0, 'Leave')
      on conflict (employee_id, date) do update set status = excluded.status, note = 'Leave'
        where public.attendance.check_in is null;
    end loop;
  elsif p_status = 'cancelled' then
    delete from public.attendance a where a.employee_id = r.employee_id and a.date between r.from_date and r.to_date
      and a.note = 'Leave' and a.check_in is null;
  end if;
end $$;
revoke all on function public.decide_leave(uuid, text, text) from public, anon;
grant execute on function public.decide_leave(uuid, text, text) to authenticated;

-- ───────────── Reimbursement claims ─────────────
create table public.reimbursements (
  id uuid primary key default gen_random_uuid(),
  firm_id uuid not null references public.firms(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  claim_date date not null default current_date,
  category text not null check (length(trim(category)) between 1 and 40),
  amount numeric(12, 2) not null check (amount > 0 and amount <= 1000000),
  note text check (note is null or length(note) <= 300),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled', 'paid')),
  hr_note text check (hr_note is null or length(hr_note) <= 300),
  decided_at timestamptz,
  paid_run_id uuid references public.payroll_runs(id) on delete set null,
  created_at timestamptz not null default now()
);
create index reimbursements_firm_status_idx on public.reimbursements (firm_id, status, claim_date desc);
create index reimbursements_employee_idx on public.reimbursements (employee_id, claim_date desc);
create index reimbursements_run_idx on public.reimbursements (paid_run_id);
alter table public.reimbursements enable row level security;
create policy reimb_hr on public.reimbursements for all using (firm_id = public.my_firm_id()) with check (firm_id = public.my_firm_id());
create policy reimb_super_read on public.reimbursements for select using (public.is_superadmin());
create policy reimb_self_read on public.reimbursements for select using (employee_id = public.my_employee_id());
create policy reimb_self_claim on public.reimbursements for insert with check (
  employee_id = public.my_employee_id() and firm_id = public.my_employee_firm_id()
  and status = 'pending' and decided_at is null and paid_run_id is null and public.firm_has(firm_id, 'reimbursements'));
create policy reimb_self_cancel on public.reimbursements for update
  using (employee_id = public.my_employee_id() and status = 'pending')
  with check (employee_id = public.my_employee_id() and status = 'cancelled');

-- Same-firm guard for both tables.
create or replace function public.request_same_firm() returns trigger language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from public.employees e where e.id = new.employee_id and e.firm_id = new.firm_id) then
    raise exception 'Employee does not belong to this firm.';
  end if;
  return new;
end $$;
revoke all on function public.request_same_firm() from public, anon, authenticated;
create trigger leave_requests_same_firm before insert or update on public.leave_requests for each row execute function public.request_same_firm();
create trigger reimbursements_same_firm before insert or update on public.reimbursements for each row execute function public.request_same_firm();
create trigger audit_leave_requests after insert or update or delete on public.leave_requests for each row execute function public.write_audit();
create trigger audit_reimbursements after insert or update or delete on public.reimbursements for each row execute function public.write_audit();
