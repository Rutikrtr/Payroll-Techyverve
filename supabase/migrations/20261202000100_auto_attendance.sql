-- Auto attendance (e.g. kitchen staff who can't scan): ticked employees are marked present automatically with
-- their shift timing for the day. A background job runs every 15 minutes: after the shift starts it adds the
-- check-in, after it ends the check-out. It never touches a day that already has a row (leave, manual marks,
-- scans), skips holidays, weekly offs and rostered offs, and the admin can still change the day by hand.
alter table public.employees add column if not exists auto_attendance boolean not null default false;

create or replace function public.run_auto_attendance() returns integer
language plpgsql volatile security definer set search_path = public as $$
declare
  d date := local_today();
  t time := (now() at time zone 'Asia/Kolkata')::time;
  r record; sh jsonb; rd text; st time; en time; n int := 0;
begin
  for r in
    select e.id, e.firm_id, e.shift_id, e.date_of_joining, f.shift_wise, s.shifts, s.shift_start, s.shift_end, s.weekly_offs
    from employees e
    join firms f on f.id = e.firm_id and f.status = 'active'
    join firm_settings s on s.firm_id = e.firm_id
    where e.auto_attendance and e.status = 'active' and (e.date_of_joining is null or e.date_of_joining <= d)
  loop
    continue when exists (select 1 from holidays h where h.firm_id = r.firm_id and h.date = d);
    rd := case when firm_has(r.firm_id, 'roster') then roster_day(r.id, d) end;
    continue when rd = 'off';
    continue when rd is null and extract(dow from d)::int = any (coalesce(r.weekly_offs, '{}'));
    sh := (select j from jsonb_array_elements(coalesce(r.shifts, '[]'::jsonb)) j
           where j ->> 'id' = coalesce(rd, case when r.shift_wise then r.shift_id end) limit 1);
    st := coalesce(nullif(sh ->> 'start', '')::time, r.shift_start);
    en := coalesce(nullif(sh ->> 'end', '')::time, r.shift_end);
    continue when st is null or t < st;
    insert into attendance (firm_id, employee_id, date, status, check_in, check_out, is_late, note)
    values (r.firm_id, r.id, d, 'present', st, case when en > st and t >= en then en end, false, 'Auto')
    on conflict (employee_id, date) do nothing;
    if found then n := n + 1; end if;
    if en > st and t >= en then
      update attendance set check_out = en, updated_at = now()
      where employee_id = r.id and date = d and note = 'Auto' and check_out is null;
    end if;
  end loop;
  return n;
end $$;
revoke all on function public.run_auto_attendance() from public, anon, authenticated;

create extension if not exists pg_cron;
select cron.unschedule(jobid) from cron.job where jobname = 'auto-attendance';
select cron.schedule('auto-attendance', '*/15 * * * *', 'select public.run_auto_attendance()');
