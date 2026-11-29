-- Leave and claim screens update live (admin, branch manager and employee) without a refresh.
-- Row-level security still decides which changes each person receives.
alter publication supabase_realtime add table public.leave_requests, public.reimbursements;
