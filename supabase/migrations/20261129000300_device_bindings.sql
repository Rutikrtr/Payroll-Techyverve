-- Employee app: the phone an employee signed in on. Lets the app sign them back in after an uninstall/reinstall
-- on the same phone, until the admin logs the device out, issues a new code, or removes the login.
create table if not exists public.device_bindings (
  employee_id uuid primary key references public.employees(id) on delete cascade,
  user_id uuid not null,
  device_hash text not null unique,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
alter table public.device_bindings enable row level security; -- no policies: only the server functions use it

-- When the admin logs a phone out (or issues a new code / removes the login): sessions from before this
-- moment can't link a phone again.
create table if not exists public.device_unlinks (
  employee_id uuid primary key references public.employees(id) on delete cascade,
  at timestamptz not null default now()
);
alter table public.device_unlinks enable row level security;
