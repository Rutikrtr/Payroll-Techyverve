-- Mid-shift verification ticked by the admin on the attendance sheet (not scanned).
alter table public.attendance add column if not exists mid_by_admin boolean not null default false;
