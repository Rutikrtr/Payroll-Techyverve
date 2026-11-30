-- Missed mid-shift verification: new "count" rule (every N misses in a month = one half-day cut).
alter table public.firm_settings drop constraint if exists firm_settings_mid_missed_rule_check;
alter table public.firm_settings add constraint firm_settings_mid_missed_rule_check
  check (mid_missed_rule in ('none', 'half_day', 'absent', 'count'));
alter table public.firm_settings add column if not exists mid_missed_per_half_day int not null default 3
  check (mid_missed_per_half_day between 1 and 31);
