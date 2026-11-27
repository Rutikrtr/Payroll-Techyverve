-- Half-day leave (single date only). On approval:
--   unpaid half day -> attendance 'half_day' (half a day's pay is cut)
--   paid half day   -> attendance 'present' with a note (full pay; the other half was worked)
alter table public.leave_requests add column if not exists half_day boolean not null default false;
alter table public.leave_requests add constraint leave_half_day_single check (not half_day or from_date = to_date);

create or replace function public.decide_leave(p_id uuid, p_status text, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.leave_requests; offs int[]; d date; st text; nt text; hd boolean;
begin
  select * into r from public.leave_requests where id = p_id and firm_id = public.my_firm_id() for update;
  if not found then raise exception 'Leave request not found'; end if;
  if not ((r.status = 'pending' and p_status in ('approved', 'rejected')) or (r.status = 'approved' and p_status = 'cancelled')) then
    raise exception 'This request is already %', r.status;
  end if;
  update public.leave_requests set status = p_status, hr_note = coalesce(p_note, hr_note), decided_at = now(), decided_by = auth.uid() where id = p_id;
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
        where public.attendance.check_in is null or hd; -- a half day can be marked on a day they also checked in
    end loop;
  elsif p_status = 'cancelled' and hd then
    -- Undo a half day: back to a normal day if they checked in, otherwise remove the mark.
    update public.attendance a set status = 'present', note = null where a.employee_id = r.employee_id and a.date = r.from_date and a.check_in is not null and a.note like 'Half-day leave%';
    delete from public.attendance a where a.employee_id = r.employee_id and a.date = r.from_date and a.check_in is null and a.note like 'Half-day leave%';
  elsif p_status = 'cancelled' then
    delete from public.attendance a where a.employee_id = r.employee_id and a.date between r.from_date and r.to_date
      and a.note in ('Leave', 'Half-day leave', 'Half-day leave (paid)') and a.check_in is null;
  end if;
end $$;
revoke all on function public.decide_leave(uuid, text, text) from public, anon;
grant execute on function public.decide_leave(uuid, text, text) to authenticated;
