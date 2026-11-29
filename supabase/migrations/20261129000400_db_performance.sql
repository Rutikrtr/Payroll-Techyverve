-- Performance + storage for many firms. Same access rules as before; nothing about who can see what changes.

-- 1) RLS: evaluate my_firm_id()/my_employee_id()/... once per query (initPlan) instead of once per row,
--    and apply policies only to signed-in users (anon never had access through them anyway).
do $$
declare p record; q text; c text; stmt text;
  re constant text := '(?<!select )\m(my_firm_id|my_employee_id|my_branch_id|my_employee_firm_id|my_member_firm_id|is_superadmin)\(\)';
begin
  for p in select * from pg_policies where schemaname = 'public' loop
    q := case when p.qual is not null then regexp_replace(p.qual, re, '(select \1())', 'g') end;
    c := case when p.with_check is not null then regexp_replace(p.with_check, re, '(select \1())', 'g') end;
    stmt := format('alter policy %I on public.%I to authenticated', p.policyname, p.tablename);
    if q is not null then stmt := stmt || format(' using (%s)', q); end if;
    if c is not null then stmt := stmt || format(' with check (%s)', c); end if;
    execute stmt;
  end loop;
end $$;

-- 2) Audit log: store only what changed (old and new value of those fields), skip no-op updates,
--    and never copy the logo image or QR secret into the log.
create or replace function public.write_audit()
returns trigger language plpgsql security definer set search_path to '' as $function$
declare
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) - 'qr_secret' - 'logo_url' end;
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) - 'qr_secret' - 'logo_url' end;
  r jsonb := coalesce(n, o);
  k text; od jsonb := '{}'; nd jsonb := '{}';
begin
  if tg_op = 'UPDATE' then
    for k in select jsonb_object_keys(n) loop
      if k <> 'updated_at' and (o -> k) is distinct from (n -> k) then
        od := od || jsonb_build_object(k, o -> k);
        nd := nd || jsonb_build_object(k, n -> k);
      end if;
    end loop;
    if (to_jsonb(old) -> 'logo_url') is distinct from (to_jsonb(new) -> 'logo_url') then
      nd := nd || '{"logo_url":"[logo changed]"}';
    end if;
    if nd = '{}' then return new; end if;  -- nothing really changed
    o := od; n := nd;
  end if;
  insert into public.audit_log (firm_id, table_name, row_id, action, changed_by, old_data, new_data)
  values (
    case when tg_table_name = 'firms' then (r->>'id')::uuid else (r->>'firm_id')::uuid end,
    tg_table_name,
    coalesce(r->>'id', r->>'employee_id', r->>'firm_id'),
    lower(tg_op), auth.uid(), o, n);
  return coalesce(new, old);
end $function$;

-- 3) Existing log rows: drop the stored logo copies (the change itself stays recorded).
update public.audit_log set
  old_data = case when old_data ? 'logo_url' then jsonb_set(old_data, '{logo_url}', '"[logo]"') else old_data end,
  new_data = case when new_data ? 'logo_url' then jsonb_set(new_data, '{logo_url}', '"[logo]"') else new_data end
where table_name = 'firms' and (old_data ? 'logo_url' or new_data ? 'logo_url');

analyze;
