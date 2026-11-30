-- Late rule: "every" = each N lates is a half-day cut; "after" = first N lates free, then each late is a half-day cut.
alter table public.firm_settings add column if not exists late_mode text not null default 'every'
  check (late_mode in ('every', 'after'));
