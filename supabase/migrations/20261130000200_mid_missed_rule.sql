-- What a missed mid-shift verification does to that day in payroll (the firm admin chooses):
-- 'none' = only recorded, 'half_day' = counted as a half day, 'absent' = counted as absent.
alter table public.firm_settings add column if not exists mid_missed_rule text not null default 'none'
  check (mid_missed_rule in ('none', 'half_day', 'absent'));
