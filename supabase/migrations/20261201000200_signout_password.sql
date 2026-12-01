-- Sign-out password per firm: when set, admins and branch screens must enter it to sign out
-- (so staff can't sign the branch screen out). Stored only as a hash in a table nobody can read directly.
create extension if not exists pgcrypto with schema extensions;

create table if not exists public.firm_signout_pins (
  firm_id uuid primary key references public.firms(id) on delete cascade,
  pin_hash text not null,
  updated_at timestamptz not null default now()
);
alter table public.firm_signout_pins enable row level security; -- no policies: only the functions below

create or replace function public.my_any_firm_id() returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce(p.firm_id, (select b.firm_id from branches b where b.id = p.branch_id)) from profiles p where p.id = auth.uid()
$$;
revoke all on function public.my_any_firm_id() from public, anon;

/** Is a sign-out password set for my firm? (admin and branch logins) */
create or replace function public.signout_pin_set() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from firm_signout_pins where firm_id = public.my_any_firm_id())
$$;

/** Check the sign-out password; true when none is set. */
create or replace function public.check_signout_pin(p_pin text) returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select coalesce((select s.pin_hash = extensions.crypt(coalesce(p_pin, ''), s.pin_hash) from firm_signout_pins s where s.firm_id = public.my_any_firm_id()), true)
$$;

/** Admin with Settings access: set (4+ characters) or remove (null/empty) the firm's sign-out password. */
create or replace function public.set_signout_pin(p_pin text) returns void
language plpgsql volatile security definer set search_path = public, extensions as $$
declare f uuid := public.my_firm_id();
begin
  if f is null or not exists (select 1 from profiles where id = auth.uid() and role = 'hr') then raise exception 'Only the firm admin can change this'; end if;
  if not public.my_can('{settings}') then raise exception 'You don''t have access to Settings. Ask the main admin.'; end if;
  if coalesce(trim(p_pin), '') = '' then delete from firm_signout_pins where firm_id = f; return; end if;
  if length(trim(p_pin)) < 4 then raise exception 'Use at least 4 characters'; end if;
  insert into firm_signout_pins(firm_id, pin_hash) values (f, extensions.crypt(trim(p_pin), extensions.gen_salt('bf')))
  on conflict (firm_id) do update set pin_hash = excluded.pin_hash, updated_at = now();
end $$;

revoke all on function public.signout_pin_set() from public, anon;
revoke all on function public.check_signout_pin(text) from public, anon;
revoke all on function public.set_signout_pin(text) from public, anon;
grant execute on function public.signout_pin_set(), public.check_signout_pin(text), public.set_signout_pin(text), public.my_any_firm_id() to authenticated;
