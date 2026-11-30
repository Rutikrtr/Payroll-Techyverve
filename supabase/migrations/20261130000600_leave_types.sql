-- Leave types (CL, SL, EL, LWP…): set by the firm admin in Settings. Each type is paid or unpaid and has a quota
-- per leave year, per month, or no limit. A firm with no types keeps the simple paid-leave pool (leave_policy).

alter table public.firm_settings add column if not exists leave_types jsonb not null default '[]'::jsonb;
alter table public.leave_requests
  add column if not exists type_id text,
  add column if not exists type_name text; -- name at the time of applying, so history keeps it if the type is renamed

-- On apply: the type must exist (and suit the employee), paid/unpaid comes from the type, and the quota is checked
-- against pending + approved requests of that type in the same leave year / month.
create or replace function public.leave_type_check() returns trigger
language plpgsql set search_path to 'public' as $$
declare
  s firm_settings; lt jsonb; wt text; used numeric; req numeric; pstart date; pend date; ys int; quota text; lim numeric;
begin
  select * into s from firm_settings where firm_id = new.firm_id;
  if jsonb_array_length(coalesce(s.leave_types, '[]'::jsonb)) = 0 then return new; end if; -- simple pool mode
  if new.type_id is null then raise exception 'Choose a leave type.'; end if;
  select x into lt from jsonb_array_elements(s.leave_types) x where x->>'id' = new.type_id;
  if lt is null then raise exception 'This leave type is no longer available. Choose another.'; end if;
  select work_type into wt from employees where id = new.employee_id;
  if coalesce((lt->>'permanent_only')::boolean, false) and coalesce(wt, 'permanent') in ('probation', 'temporary') then
    raise exception '% is only for permanent staff.', lt->>'name';
  end if;
  new.kind := case when coalesce((lt->>'paid')::boolean, true) then 'paid' else 'unpaid' end;
  new.type_name := lt->>'name';
  quota := coalesce(lt->>'quota', 'none');
  if quota in ('yearly', 'monthly') then
    lim := coalesce((lt->>'days')::numeric, 0);
    if quota = 'monthly' then
      pstart := date_trunc('month', new.from_date)::date; pend := (pstart + interval '1 month')::date;
    else
      ys := case when (s.leave_policy->>'year_start') = '4' then 4 else 1 end;
      pstart := make_date(case when extract(month from new.from_date) >= ys then extract(year from new.from_date)::int else extract(year from new.from_date)::int - 1 end, ys, 1);
      pend := (pstart + interval '1 year')::date;
    end if;
    req := case when new.half_day then 0.5 else (new.to_date - new.from_date + 1) end;
    select coalesce(sum(case when half_day then 0.5 else (to_date - from_date + 1) end), 0) into used
      from leave_requests
     where employee_id = new.employee_id and type_id = new.type_id and status in ('pending', 'approved')
       and from_date >= pstart and from_date < pend and id is distinct from new.id;
    if used + req > lim then
      raise exception 'Only % day(s) of % left this %.', (case when greatest(0, lim - used) = trunc(greatest(0, lim - used)) then trunc(greatest(0, lim - used))::text else round(greatest(0, lim - used), 1)::text end), lt->>'name',
        case when quota = 'monthly' then 'month' else 'leave year' end;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists leave_requests_atype on public.leave_requests; -- "a…" so it runs before the routing triggers
create trigger leave_requests_atype before insert on public.leave_requests
  for each row execute function public.leave_type_check();
