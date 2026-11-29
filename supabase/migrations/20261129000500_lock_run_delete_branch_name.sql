-- 1) A finalized payroll run can't be deleted (it would take every payslip with it). Reopen it first.
create or replace function public.block_finalized_run_delete() returns trigger
language plpgsql set search_path to 'public' as $$
begin
  if old.status = 'finalized' then
    raise exception 'This payroll is finalized and locked. Reopen it to make changes.';
  end if;
  return old;
end $$;
drop trigger if exists payroll_runs_block_delete on public.payroll_runs;
create trigger payroll_runs_block_delete before delete on public.payroll_runs
  for each row execute function public.block_finalized_run_delete();

-- 2) Approver name for a branch login is the branch's name (was the login ID, e.g. "bknnsp-2").
create or replace function public.my_display_name() returns text
language sql stable security definer set search_path to '' as $$
  select coalesce(nullif(trim(p.full_name), ''), b.name, p.login_id, u.email, 'Admin')
  from public.profiles p
  left join auth.users u on u.id = p.id
  left join public.branches b on b.id = p.branch_id and p.role = 'branch'
  where p.id = auth.uid();
$$;
