-- The admin can approve or reject leave that is still waiting for the branch manager.
-- The branch step is then marked "skipped" (shown as "Admin decided directly").
alter table public.leave_requests drop constraint if exists leave_requests_branch_status_check;
alter table public.leave_requests add constraint leave_requests_branch_status_check
  check (branch_status in ('pending', 'approved', 'rejected', 'skipped'));

do $$ declare d text; begin
  d := pg_get_functiondef('public.decide_leave(uuid,text,text)'::regprocedure);
  d := replace(d, $s$  if r.status = 'pending' and r.branch_status = 'pending' then
    raise exception 'Waiting for the branch manager to approve this leave first';
  end if;$s$, $s$  if r.status = 'pending' and r.branch_status = 'pending' then
    update public.leave_requests set branch_status = 'skipped' where id = p_id; -- admin decided before the branch manager
  end if;$s$);
  if position($s$branch_status = 'skipped'$s$ in d) = 0 then raise exception 'decide_leave: anchor not found'; end if;
  execute d;
end $$;
