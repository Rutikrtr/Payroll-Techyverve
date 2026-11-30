-- One device per admin login: signing in ends the admin's other sessions (the other device is sent back to
-- sign-in with a message). Branch kiosks and employees are not affected.
create or replace function public.claim_single_session() returns void
language plpgsql volatile security definer set search_path = public, auth as $$
declare sid uuid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
begin
  if sid is null or not exists (select 1 from public.profiles where id = auth.uid() and role = 'hr') then return; end if;
  delete from auth.sessions where user_id = auth.uid() and id <> sid;
end $$;
revoke all on function public.claim_single_session() from public, anon;
grant execute on function public.claim_single_session() to authenticated;
