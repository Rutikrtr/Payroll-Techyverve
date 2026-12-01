-- Branch screens can read their firm's holidays (read only).
drop policy if exists holidays_branch_read on public.holidays;
create policy holidays_branch_read on public.holidays for select to authenticated
  using (firm_id = (select p.firm_id from public.profiles p where p.id = (select auth.uid()) and p.role = 'branch'));
