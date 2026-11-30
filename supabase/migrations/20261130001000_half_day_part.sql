-- Half-day leave: which half (first / second), and the fixes found with it.

-- 1) Which half of the day the leave is for.
alter table public.leave_requests add column if not exists half_day_part text
  check (half_day_part in ('first', 'second'));
alter table public.leave_requests drop constraint if exists leave_requests_half_part_only_half;
alter table public.leave_requests add constraint leave_requests_half_part_only_half check (half_day_part is null or half_day);

-- 2) Approving leave: the note says which half; with the weekly roster, a rostered weekly off is skipped and a
--    rostered working day on the firm's usual off day (e.g. Sunday) gets the leave.
do $$ declare d text; begin
  d := pg_get_functiondef('public.decide_leave(uuid,text,text)'::regprocedure);
  d := replace(d, $s$    nt := case r.kind when 'paid' then 'Half-day leave (paid)' else 'Half-day leave' end;$s$,
                  $s$    nt := (case r.kind when 'paid' then 'Half-day leave (paid)' else 'Half-day leave' end)
          || case r.half_day_part when 'first' then ' · first half' when 'second' then ' · second half' else '' end;$s$);
  d := replace(d, $s$      continue when extract(dow from d)::int = any (coalesce(offs, '{}'))
        or exists (select 1 from public.holidays h where h.firm_id = r.firm_id and h.date = d);$s$,
                  $s$      continue when exists (select 1 from public.holidays h where h.firm_id = r.firm_id and h.date = d)
        or (case when public.firm_has(r.firm_id, 'roster') and public.roster_day(r.employee_id, d) is not null
                 then public.roster_day(r.employee_id, d) = 'off'
                 else extract(dow from d)::int = any (coalesce(offs, '{}')) end);$s$);
  d := replace(d, $s$and a.note in ('Leave', 'Half-day leave', 'Half-day leave (paid)') and a.check_in is null;$s$,
                  $s$and (a.note = 'Leave' or a.note like 'Half-day leave%') and a.check_in is null;$s$);
  if position('first half' in d) = 0 or position('roster_day(r.employee_id, d)' in d) = 0 then raise exception 'decide_leave: anchor not found'; end if;
  execute d;
end $$;

-- 3) Scan on a half-day leave day: the leave row has no check-in yet, so the first scan is the check-in
--    (not late when the first half is on leave), and checking out early isn't turned into a half-day cut.
do $$ declare d text; begin
  d := pg_get_functiondef('public.scan_attendance(uuid,text,double precision,double precision,real)'::regprocedure);
  d := replace(d, $s$  if a.check_out is not null then
    raise exception 'You already checked out today at %.', to_char(a.check_out, 'HH12:MI AM');
  end if;$s$, $s$  -- Approved half-day leave today: the row exists without a check-in, so this scan is the check-in.
  if a.check_in is null and a.note like 'Half-day leave%' then
    late := a.note not like '%first half%' and t > st + make_interval(mins => grace);
    update attendance set check_in = t, is_late = late, in_lat = p_lat, in_lng = p_lng, in_acc = p_acc, updated_at = now() where id = a.id;
    return json_build_object('action', 'check_in', 'time', t, 'late', late, 'branch', b.name, 'distance_m', round(dist::numeric));
  end if;
  if a.check_out is not null then
    raise exception 'You already checked out today at %.', to_char(a.check_out, 'HH12:MI AM');
  end if;$s$);
  d := replace(d, $s$  short := a.status = 'present' and hrs < need;$s$,
                  $s$  short := a.status = 'present' and hrs < need and coalesce(a.note, '') not like 'Half-day leave%'; -- half the day is leave$s$);
  if position('this scan is the check-in' in d) = 0 or position('half the day is leave' in d) = 0 then raise exception 'scan_attendance: anchor not found'; end if;
  execute d;
end $$;
