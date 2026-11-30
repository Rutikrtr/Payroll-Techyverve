-- Access rights per admin. profiles.access = null → full access (main admin, and every admin until limited);
-- otherwise the list of sections this admin may change. Reading stays open within the firm (pages need lists);
-- saving is blocked by the server for sections the admin doesn't have.
alter table public.profiles add column if not exists access text[];

create or replace function public.my_can(keys text[]) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select p.role <> 'hr' or p.access is null or p.access && keys from public.profiles p where p.id = auth.uid()), true)
$$;
revoke all on function public.my_can(text[]) from public, anon;
grant execute on function public.my_can(text[]) to authenticated;

do $$
declare
  m record; cmd text;
begin
  for m in select * from (values
      ('attendance', '{attendance}'), ('employee_rosters', '{roster}'), ('branches', '{branches}'),
      ('employees', '{employees,monthly}'), ('employee_head_amounts', '{monthly,settings,employees}'),
      ('firm_settings', '{settings,monthly}'), ('holidays', '{settings}'), ('loans', '{settings}'),
      ('monthly_inputs', '{monthly}'), ('payroll_runs', '{payroll}'), ('payslips', '{payroll}'), ('loan_recoveries', '{payroll}')
    ) as v(tbl, keys)
  loop
    foreach cmd in array array['insert', 'update', 'delete'] loop
      execute format('drop policy if exists %I on public.%I', 'access_' || cmd, m.tbl);
      if cmd = 'insert' then
        execute format('create policy %I on public.%I as restrictive for insert to authenticated with check ((select public.my_can(%L::text[])))', 'access_' || cmd, m.tbl, m.keys);
      else
        execute format('create policy %I on public.%I as restrictive for %s to authenticated using ((select public.my_can(%L::text[])))', 'access_' || cmd, m.tbl, cmd, m.keys);
      end if;
    end loop;
  end loop;
end $$;

-- Approving leave / claims and transferring staff go through functions: same check there.
do $$ declare f text; k text; d text; begin
  for f, k in select * from (values ('public.decide_leave(uuid,text,text)', 'requests'), ('public.decide_claim(uuid,text,text)', 'requests'),
                                    ('public.transfer_employee(uuid,uuid,date,text)', 'employees'), ('public.set_firm_logo(text)', 'settings')) v(f, k) loop
    begin
      d := pg_get_functiondef(f::regprocedure);
    exception when undefined_function then continue; end;
    if position('my_can(' in d) > 0 then continue; end if;
    d := regexp_replace(d, '\nbegin\n', format(E'\nbegin\n  if not public.my_can(%L) then raise exception ''You don''''t have access to this section. Ask the main admin.''; end if;\n', '{' || k || '}'), '');
    if position('my_can(' in d) = 0 then raise exception 'access check not added to %', f; end if;
    execute d;
  end loop;
end $$;
