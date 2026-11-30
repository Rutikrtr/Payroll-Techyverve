-- Weekly roster (firm feature "roster", switched on by the super admin): chosen employees get a 7-day rota —
-- each weekday a shift or a weekly off. Everyone else keeps their usual shift and the firm's weekly off.
-- A roster has an "effective from" date; changing it adds a new version, so past months keep the old rota.

create table if not exists public.employee_rosters (
  id uuid primary key default gen_random_uuid(),
  firm_id uuid not null references public.firms(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  effective_from date not null,
  -- index 0 = Sunday … 6 = Saturday; each entry: null (usual shift and weekly offs), "off", or a shift id
  days jsonb not null check (jsonb_typeof(days) = 'array' and jsonb_array_length(days) = 7),
  created_at timestamptz not null default now(),
  unique (employee_id, effective_from)
);
create index if not exists employee_rosters_firm_idx on public.employee_rosters (firm_id);
create index if not exists employee_rosters_emp_from_idx on public.employee_rosters (employee_id, effective_from desc);

alter table public.employee_rosters enable row level security;
drop policy if exists rosters_hr on public.employee_rosters;
create policy rosters_hr on public.employee_rosters for all to authenticated
  using (firm_id = (select public.my_firm_id())) with check (firm_id = (select public.my_firm_id()));
drop policy if exists rosters_self_read on public.employee_rosters;
create policy rosters_self_read on public.employee_rosters for select to authenticated using (employee_id = (select public.my_employee_id()));
drop policy if exists rosters_super_read on public.employee_rosters;
create policy rosters_super_read on public.employee_rosters for select to authenticated using ((select public.is_superadmin()));

drop trigger if exists employee_rosters_same_firm on public.employee_rosters;
create trigger employee_rosters_same_firm before insert or update of employee_id, firm_id on public.employee_rosters
  for each row execute function public.request_same_firm();
drop trigger if exists audit_employee_rosters on public.employee_rosters;
create trigger audit_employee_rosters after insert or update or delete on public.employee_rosters
  for each row execute function public.write_audit();

alter publication supabase_realtime add table public.employee_rosters;

-- The roster entry for an employee on a date: null (no roster / usual), 'off', or a shift id.
create or replace function public.roster_day(p_emp uuid, p_date date) returns text
language sql stable security definer set search_path to '' as $$
  select r.days->>(extract(dow from p_date)::int)
  from public.employee_rosters r
  where r.employee_id = p_emp and r.effective_from <= p_date
  order by r.effective_from desc limit 1;
$$;
revoke all on function public.roster_day(uuid, date) from public, anon;
grant execute on function public.roster_day(uuid, date) to authenticated;

-- Scan: use that day's rostered shift; a shift's break isn't working time; full day = the firm's minimum hours,
-- or the shift's own working hours when shorter (a 6-hour counter shift is a full day at 6 hours).
do $$ declare d text; begin
  d := pg_get_functiondef('public.scan_attendance(uuid,text,double precision,double precision,real)'::regprocedure);
  d := replace(d, 'sh jsonb; st time; grace int; vt time; win int;', 'sh jsonb; st time; grace int; vt time; win int; rd text; brk numeric; need numeric;');
  d := replace(d, $s$    if sh is not null then st := (sh->>'start')::time; grace := coalesce((sh->>'grace')::int, grace); end if;
  end if;$s$, $s$    if sh is not null then st := (sh->>'start')::time; grace := coalesce((sh->>'grace')::int, grace); end if;
  end if;
  -- Weekly roster (firm feature "roster"): that day's shift for this employee replaces the usual one.
  if firm_has(e.firm_id, 'roster') then
    rd := roster_day(e.id, d);
    if rd is not null and rd <> 'off' then
      select x into sh from jsonb_array_elements(s.shifts) x where x->>'id' = rd limit 1;
      if sh is not null then st := (sh->>'start')::time; grace := coalesce((sh->>'grace')::int, s.late_grace_minutes); end if;
    end if;
  end if;$s$);
  d := replace(d, $s$  hrs := round((extract(epoch from (t - a.check_in)) / 3600)::numeric, 2);
  short := a.status = 'present' and hrs < s.half_day_min_hours;$s$, $s$  hrs := extract(epoch from (t - a.check_in)) / 3600;
  -- A shift with a break (e.g. 12:00–15:00): the break isn't working time.
  if sh is not null and nullif(sh->>'break_start', '') is not null and nullif(sh->>'break_end', '') is not null then
    brk := greatest(0, extract(epoch from (least(t, (sh->>'break_end')::time) - greatest(a.check_in, (sh->>'break_start')::time))) / 3600);
    hrs := hrs - brk;
  end if;
  hrs := round(hrs::numeric, 2);
  need := s.half_day_min_hours;
  if sh is not null and nullif(sh->>'start', '') is not null and nullif(sh->>'end', '') is not null and (sh->>'end')::time > (sh->>'start')::time then
    need := least(need, extract(epoch from ((sh->>'end')::time - (sh->>'start')::time)) / 3600
      - coalesce(case when nullif(sh->>'break_start', '') is not null and nullif(sh->>'break_end', '') is not null
                      then extract(epoch from ((sh->>'break_end')::time - (sh->>'break_start')::time)) / 3600 end, 0));
  end if;
  short := a.status = 'present' and hrs < need;$s$);
  if position('roster_day(e.id, d)' in d) = 0 or position('need := s.half_day_min_hours' in d) = 0 then raise exception 'scan_attendance: anchor not found'; end if;
  execute d;
end $$;

-- Full day for a shift = its working hours minus the late-grace minutes (arriving 08:05 with 10 min grace and
-- leaving at the shift end is a full day).
do $$ declare d text; begin
  d := pg_get_functiondef('public.scan_attendance(uuid,text,double precision,double precision,real)'::regprocedure);
  d := replace(d, $s$    need := least(need, extract(epoch from ((sh->>'end')::time - (sh->>'start')::time)) / 3600$s$,
                  $s$    need := least(need, extract(epoch from ((sh->>'end')::time - (sh->>'start')::time)) / 3600 - coalesce(grace, 0) / 60.0$s$);
  if position('- coalesce(grace, 0) / 60.0' in d) = 0 then raise exception 'anchor not found'; end if;
  execute d;
end $$;
