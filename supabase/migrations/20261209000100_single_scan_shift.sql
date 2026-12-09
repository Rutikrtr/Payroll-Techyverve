-- Single-scan shifts: a shift can be ticked "Single scan". Its staff scan only to check in; the check-out is
-- added automatically at the shift's end time by the auto-attendance job (every 15 minutes). A second scan
-- (other than the mid-shift verification) tells them check-out is automatic.

-- 1) The job: after the existing auto-attendance loop, close open check-ins of single-scan shifts.
do $$ declare d text; begin
  d := pg_get_functiondef('public.run_auto_attendance()'::regprocedure);
  d := replace(d, $s$  end loop;
  return n;$s$, $s$  end loop;
  -- Single-scan shifts: check-out at the shift end (today once it has passed; yesterday's if the job missed it).
  for r in
    select a.id aid, a.date, e.id, e.firm_id, e.shift_id, f.shift_wise, s.shifts
    from attendance a
    join employees e on e.id = a.employee_id
    join firms f on f.id = e.firm_id and f.status = 'active'
    join firm_settings s on s.firm_id = e.firm_id
    where a.date between d - 1 and d and a.check_in is not null and a.check_out is null
      and a.status in ('present', 'half_day')
  loop
    rd := case when firm_has(r.firm_id, 'roster') then roster_day(r.id, r.date) end;
    sh := (select j from jsonb_array_elements(coalesce(r.shifts, '[]'::jsonb)) j
           where j ->> 'id' = coalesce(nullif(rd, 'off'), case when r.shift_wise then r.shift_id end) limit 1);
    continue when sh is null or not coalesce((sh ->> 'single_scan')::boolean, false);
    en := nullif(sh ->> 'end', '')::time;
    continue when en is null or (r.date = d and t < en);
    update attendance set check_out = en, updated_at = now() where id = r.aid and check_out is null;
  end loop;
  return n;$s$);
  if position('single_scan' in d) = 0 then raise exception 'run_auto_attendance: anchor not found'; end if;
  execute d;
end $$;

-- 2) Scanning: on a single-scan shift the only scan after check-in is the mid-shift verification.
do $$ declare d text; begin
  d := pg_get_functiondef('public.scan_attendance(uuid,text,double precision,double precision,real)'::regprocedure);
  d := replace(d, $s$  if t - a.check_in < interval '5 minutes' then$s$,
    $s$  if sh is not null and coalesce((sh->>'single_scan')::boolean, false) then
    raise exception 'You are checked in since %. Check-out is automatic at % for your shift.', to_char(a.check_in, 'HH12:MI AM'), to_char((sh->>'end')::time, 'HH12:MI AM');
  end if;
  if t - a.check_in < interval '5 minutes' then$s$);
  if position('Check-out is automatic' in d) = 0 then raise exception 'scan_attendance: anchor not found'; end if;
  execute d;
end $$;
