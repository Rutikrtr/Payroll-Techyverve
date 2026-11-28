-- Amounts that change every month (cashier allowance, travel allowance, one-off deductions).
-- HR enters them on the "Monthly inputs" page before running payroll; pay heads with calc = 'monthly' read them.
create table if not exists public.monthly_inputs (
  id uuid primary key default gen_random_uuid(),
  firm_id uuid not null references public.firms(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  head_id text not null,
  amount numeric(12, 2) not null default 0 check (amount >= 0),
  meta jsonb not null default '{}'::jsonb,   -- how it was worked out: {days, rate} or {km, days, rate, from}
  updated_at timestamptz not null default now(),
  unique (employee_id, month, head_id)
);
create index if not exists monthly_inputs_firm_month on public.monthly_inputs (firm_id, month);
alter table public.monthly_inputs enable row level security;
create policy monthly_inputs_hr on public.monthly_inputs for all using (firm_id = public.my_firm_id()) with check (firm_id = public.my_firm_id());
create policy monthly_inputs_super_read on public.monthly_inputs for select using (public.is_superadmin());
create trigger monthly_inputs_same_firm before insert or update on public.monthly_inputs for each row execute function public.request_same_firm();
create trigger audit_monthly_inputs after insert or update or delete on public.monthly_inputs for each row execute function public.write_audit();

-- Travel allowance rate per km by one-way distance: [{ "from": 5, "to": 10, "rate": 2 }]
alter table public.firm_settings add column if not exists travel_slabs jsonb not null default '[]'::jsonb;

-- Each employee's usual figures, used to pre-fill the monthly page.
alter table public.employees
  add column if not exists travel_from text,
  add column if not exists travel_km numeric(6, 1),
  add column if not exists travel_rate numeric(6, 2),   -- own rate per km, overrides the slab
  add column if not exists cash_rate numeric(8, 2);     -- cashier allowance per day
