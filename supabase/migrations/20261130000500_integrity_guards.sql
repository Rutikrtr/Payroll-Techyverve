-- Integrity guards found missing in the full audit.

-- 1) The employee on these rows must belong to the row's firm (same check leave, claims and monthly inputs have).
drop trigger if exists attendance_same_firm on public.attendance;
create trigger attendance_same_firm before insert or update of employee_id, firm_id on public.attendance
  for each row execute function public.request_same_firm();
drop trigger if exists payslips_same_firm on public.payslips;
create trigger payslips_same_firm before insert or update of employee_id, firm_id on public.payslips
  for each row execute function public.request_same_firm();
drop trigger if exists branch_transfers_same_firm on public.branch_transfers;
create trigger branch_transfers_same_firm before insert or update of employee_id, firm_id on public.branch_transfers
  for each row execute function public.request_same_firm();

-- 2) An employee's branch must be a branch of the same firm.
create or replace function public.employee_branch_same_firm() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  if new.branch_id is not null and not exists (select 1 from public.branches b where b.id = new.branch_id and b.firm_id = new.firm_id) then
    raise exception 'That branch belongs to another firm.';
  end if;
  return new;
end $$;
drop trigger if exists employees_branch_same_firm on public.employees;
create trigger employees_branch_same_firm before insert or update of branch_id, firm_id on public.employees
  for each row execute function public.employee_branch_same_firm();

-- 3) Audit attendance changes made by admins, branch managers or approvals (who changed which day, from what to
--    what). Employees' own QR scans are not logged here: they're already timestamped with location on the row.
drop trigger if exists audit_attendance on public.attendance;
create trigger audit_attendance after insert or update or delete on public.attendance
  for each row when (public.my_employee_id() is null) execute function public.write_audit();
