-- Leave & claims page filters by applied-on date (and status), newest first, 50 at a time.
create index if not exists leave_requests_firm_created_idx on public.leave_requests (firm_id, created_at desc);
create index if not exists leave_requests_firm_status_created_idx on public.leave_requests (firm_id, status, created_at desc);
create index if not exists reimbursements_firm_created_idx on public.reimbursements (firm_id, created_at desc);
create index if not exists reimbursements_firm_status_created_idx on public.reimbursements (firm_id, status, created_at desc);
