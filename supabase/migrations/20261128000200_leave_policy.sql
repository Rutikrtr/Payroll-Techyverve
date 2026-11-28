-- Probation as an employee type, and paid-leave rules per type (monthly or yearly quota).
alter table public.employees drop constraint if exists employees_work_type_check;
alter table public.employees add constraint employees_work_type_check check (work_type in ('permanent', 'probation', 'temporary'));
alter table public.employees add column if not exists probation_end date;

-- { "year_start": 1 | 4,
--   "permanent": { "mode": "monthly" | "yearly", "days": 1.5 },
--   "probation": { "mode": "monthly" | "yearly", "days": 0 } }
-- Empty = the old single "paid leaves per month" rule for everyone.
alter table public.firm_settings add column if not exists leave_policy jsonb not null default '{}'::jsonb;
