-- Approval trail for leave and claims.
--  * Leave goes to the branch manager first (when the employee's branch has a branch login), then to the admin.
--  * Every decision records who made it (name), when, and their remark.
--  * Claims go straight to the admin.

alter table public.leave_requests
  add column if not exists branch_status text check (branch_status in ('pending', 'approved', 'rejected')),
  add column if not exists branch_by uuid,
  add column if not exists branch_by_name text,
  add column if not exists branch_at timestamptz,
  add column if not exists branch_note text check (branch_note is null or length(branch_note) <= 300),
  add column if not exists decided_by_name text;

alter table public.reimbursements
  add column if not exists decided_by uuid,
  add column if not exists decided_by_name text;

/** Branch of the signed-in branch manager login (null for anyone else). */
create or replace function public.my_branch_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select p.branch_id from public.profiles p join public.firms f on f.id = p.firm_id
  where p.id = auth.uid() and p.role = 'branch' and f.status = 'active';
$$;
revoke all on function public.my_branch_id() from public, anon;
grant execute on function public.my_branch_id() to authenticated;

/** Display name of the signed-in user for the approval trail. */
create or replace function public.my_display_name() returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(trim(p.full_name), ''), p.login_id, u.email, 'Admin')
  from public.profiles p left join auth.users u on u.id = p.id where p.id = auth.uid();
$$;
revoke all on function public.my_display_name() from public, anon;
grant execute on function public.my_display_name() to authenticated;

-- New leave: needs the branch manager first when the employee's branch has a branch login.
create or replace function public.leave_route() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.employees e join public.profiles p on p.branch_id = e.branch_id and p.role = 'branch'
             where e.id = new.employee_id and e.branch_id is not null) then
    new.branch_status := 'pending';
  else
    new.branch_status := null;
  end if;
  new.branch_by := null; new.branch_by_name := null; new.branch_at := null; new.branch_note := null; new.decided_by_name := null;
  return new;
end $$;
revoke all on function public.leave_route() from public, anon, authenticated;
drop trigger if exists leave_requests_route on public.leave_requests;
create trigger leave_requests_route before insert on public.leave_requests for each row execute function public.leave_route();

-- Branch managers see their branch's leave requests (and the employees on them, already readable).
drop policy if exists leave_branch_read on public.leave_requests;
create policy leave_branch_read on public.leave_requests for select using (
  public.my_branch_id() is not null
  and exists (select 1 from public.employees e where e.id = employee_id and e.branch_id = public.my_branch_id()));

/** Branch manager's step. Approve sends it on to the admin; reject is final. */
create or replace function public.branch_decide_leave(p_id uuid, p_status text, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.leave_requests; b uuid := public.my_branch_id();
begin
  if b is null then raise exception 'Only a branch manager can do this'; end if;
  if p_status not in ('approved', 'rejected') then raise exception 'Invalid decision'; end if;
  select l.* into r from public.leave_requests l join public.employees e on e.id = l.employee_id
   where l.id = p_id and e.branch_id = b for update of l;
  if not found then raise exception 'Leave request not found'; end if;
  if r.status <> 'pending' or r.branch_status is distinct from 'pending' then raise exception 'This request was already handled'; end if;
  update public.leave_requests set branch_status = p_status, branch_by = auth.uid(), branch_by_name = public.my_display_name(),
    branch_at = now(), branch_note = nullif(trim(p_note), ''),
    status = case when p_status = 'rejected' then 'rejected' else status end,
    decided_at = case when p_status = 'rejected' then now() else decided_at end
  where id = p_id;
end $$;
revoke all on function public.branch_decide_leave(uuid, text, text) from public, anon;
grant execute on function public.branch_decide_leave(uuid, text, text) to authenticated;

/** Admin decision on leave: only after the branch manager approved (when a branch step applies). */
create or replace function public.decide_leave(p_id uuid, p_status text, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.leave_requests; offs int[]; d date; st text; nt text; hd boolean;
begin
  select * into r from public.leave_requests where id = p_id and firm_id = public.my_firm_id() for update;
  if not found then raise exception 'Leave request not found'; end if;
  if not ((r.status = 'pending' and p_status in ('approved', 'rejected')) or (r.status = 'approved' and p_status = 'cancelled')) then
    raise exception 'This request is already %', r.status;
  end if;
  if r.status = 'pending' and r.branch_status = 'pending' then
    raise exception 'Waiting for the branch manager to approve this leave first';
  end if;
  update public.leave_requests set status = p_status, hr_note = coalesce(nullif(trim(p_note), ''), hr_note), decided_at = now(),
    decided_by = auth.uid(), decided_by_name = public.my_display_name() where id = p_id;
  select weekly_offs into offs from public.firm_settings where firm_id = r.firm_id;
  hd := r.half_day;
  if hd then
    st := case r.kind when 'paid' then 'present' else 'half_day' end;
    nt := case r.kind when 'paid' then 'Half-day leave (paid)' else 'Half-day leave' end;
  else
    st := case r.kind when 'paid' then 'paid_leave' else 'unpaid_leave' end;
    nt := 'Leave';
  end if;
  if p_status = 'approved' then
    for d in select generate_series(r.from_date, r.to_date, interval '1 day')::date loop
      continue when extract(dow from d)::int = any (coalesce(offs, '{}'))
        or exists (select 1 from public.holidays h where h.firm_id = r.firm_id and h.date = d);
      insert into public.attendance (firm_id, employee_id, date, status, is_late, ot_hours, note)
      values (r.firm_id, r.employee_id, d, st, false, 0, nt)
      on conflict (employee_id, date) do update set status = excluded.status, note = excluded.note
        where public.attendance.check_in is null or hd;
    end loop;
  elsif p_status = 'cancelled' and hd then
    update public.attendance a set status = 'present', note = null where a.employee_id = r.employee_id and a.date = r.from_date and a.check_in is not null and a.note like 'Half-day leave%';
    delete from public.attendance a where a.employee_id = r.employee_id and a.date = r.from_date and a.check_in is null and a.note like 'Half-day leave%';
  elsif p_status = 'cancelled' then
    delete from public.attendance a where a.employee_id = r.employee_id and a.date between r.from_date and r.to_date
      and a.note in ('Leave', 'Half-day leave', 'Half-day leave (paid)') and a.check_in is null;
  end if;
end $$;
revoke all on function public.decide_leave(uuid, text, text) from public, anon;
grant execute on function public.decide_leave(uuid, text, text) to authenticated;

/** Admin decision on a claim, with the approver's name. */
create or replace function public.decide_claim(p_id uuid, p_status text, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_status not in ('approved', 'rejected') then raise exception 'Invalid decision'; end if;
  update public.reimbursements set status = p_status, hr_note = nullif(trim(p_note), ''), decided_at = now(),
    decided_by = auth.uid(), decided_by_name = public.my_display_name()
  where id = p_id and firm_id = public.my_firm_id() and status = 'pending';
  if not found then raise exception 'This claim was already handled'; end if;
end $$;
revoke all on function public.decide_claim(uuid, text, text) from public, anon;
grant execute on function public.decide_claim(uuid, text, text) to authenticated;

-- Existing pending leave keeps going straight to the admin (no branch step was asked for at the time).

/** Branch manager's list: leave of their branch that needed (or needs) their approval. */
create or replace function public.branch_leave_requests() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x order by x->>'created_at' desc), '[]'::jsonb) from (
    select to_jsonb(l) || jsonb_build_object('employees', jsonb_build_object('full_name', e.full_name, 'emp_code', e.emp_code, 'branches', jsonb_build_object('name', b.name))) as x
    from public.leave_requests l join public.employees e on e.id = l.employee_id left join public.branches b on b.id = e.branch_id
    where e.branch_id = public.my_branch_id() and l.branch_status is not null
      and (l.branch_status = 'pending' or l.created_at > now() - interval '90 days')
    order by l.created_at desc limit 200) t;
$$;
revoke all on function public.branch_leave_requests() from public, anon;
grant execute on function public.branch_leave_requests() to authenticated;
