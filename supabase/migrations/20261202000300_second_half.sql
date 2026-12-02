-- Half-day by halves: each shift can have a "Second half starts at" time (e.g. 13:00), the firm a default.
--  * Approved first-half leave: scanning in by that time + grace is on time; later is a late mark.
--  * No leave, first scan at/after that time: "First half absent" -> half day, no late mark, no verification.
--  * No leave, scan out before that time: "Second half absent" -> half day, no missed-verification count.
-- Employees may apply for leave up to 7 days back, so the admin can turn such a day into half-day leave.
alter table public.firm_settings add column if not exists second_half_time time;

do $$ declare d text; begin
  d := pg_get_functiondef('public.scan_attendance(uuid,text,double precision,double precision,real)'::regprocedure);
  d := replace(d, $s$sh jsonb; st time; grace int;$s$, $s$sh jsonb; st time; grace int; h2 time;$s$);
  d := replace(d, $s$  select * into a from attendance where employee_id = e.id and date = d;
  if not found then
    late := t > st + make_interval(mins => grace);$s$, $s$  h2 := coalesce(case when sh is not null then nullif(sh->>'second_half', '')::time end, s.second_half_time);
  select * into a from attendance where employee_id = e.id and date = d;
  if not found and h2 is not null and t >= h2 then
    -- Came only for the second half without leave: half day, no late mark, no verification.
    insert into attendance (firm_id, employee_id, date, status, check_in, is_late, in_lat, in_lng, in_acc, note)
    values (e.firm_id, e.id, d, 'half_day', t, false, p_lat, p_lng, p_acc, 'First half absent');
    return json_build_object('action', 'check_in', 'time', t, 'late', false, 'half_day', true, 'branch', b.name, 'distance_m', round(dist::numeric));
  end if;
  if not found then
    late := t > st + make_interval(mins => grace);$s$);
  d := replace(d, $s$    late := a.note not like '%first half%' and t > st + make_interval(mins => grace);$s$,
                  $s$    late := case when a.note like '%first half%' then h2 is not null and t > h2 + make_interval(mins => grace)
                 else t > st + make_interval(mins => grace) end;$s$);
  d := replace(d, $s$    if vt is not null and a.check_in < vt$s$, $s$    if vt is not null and coalesce(a.note, '') <> 'First half absent' and a.check_in < vt$s$);
  d := replace(d, $s$  update attendance set check_out = t, status = case when short then 'half_day' else status end,$s$,
                  $s$  -- Left before the second half without leave: half day only (not also a missed verification).
  if h2 is not null and t < h2 and a.status = 'present' and coalesce(a.note, '') not like 'Half-day leave%' then
    short := true;
    update attendance set note = 'Second half absent' where id = a.id and note is null;
  end if;
  update attendance set check_out = t, status = case when short then 'half_day' else status end,$s$);
  if position('First half absent' in d) = 0 or position('h2 + make_interval' in d) = 0
     or position('<> ''First half absent''' in d) = 0 or position('Second half absent' in d) = 0 then
    raise exception 'scan_attendance: anchor not found';
  end if;
  execute d;
end $$;

-- Leave can be applied up to 7 days back (emergencies), not earlier.
drop policy if exists leave_self_apply on public.leave_requests;
create policy leave_self_apply on public.leave_requests for insert with check (
  employee_id = (select public.my_employee_id()) and firm_id = (select public.my_employee_firm_id())
  and status = 'pending' and decided_at is null and public.firm_has(firm_id, 'leave')
  and from_date >= public.local_today() - 7);
