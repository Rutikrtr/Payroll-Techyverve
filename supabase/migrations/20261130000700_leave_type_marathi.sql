-- English + Marathi firms: each leave type can have a Marathi name, saved on the application too
-- (so old applications keep the name they were made with).
alter table public.leave_requests add column if not exists type_name_mr text;
do $$ declare d text; begin
  d := pg_get_functiondef('public.leave_type_check()'::regprocedure);
  d := replace(d, $s$  new.type_name := lt->>'name';$s$, $s$  new.type_name := lt->>'name';
  new.type_name_mr := nullif(trim(coalesce(lt->>'name_mr', '')), '');$s$);
  if position('type_name_mr' in d) = 0 then raise exception 'anchor not found'; end if;
  execute d;
end $$;
