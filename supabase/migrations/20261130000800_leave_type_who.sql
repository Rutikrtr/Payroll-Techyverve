-- Leave types: "Who" can be everyone, permanent staff only, or probation (and temporary) staff only.
-- Older types with permanent_only=true keep working as "permanent".
do $$ declare d text; begin
  d := pg_get_functiondef('public.leave_type_check()'::regprocedure);
  d := replace(d, $s$  if coalesce((lt->>'permanent_only')::boolean, false) and coalesce(wt, 'permanent') in ('probation', 'temporary') then
    raise exception '% is only for permanent staff.', lt->>'name';
  end if;$s$, $s$  -- Who can use it: everyone, permanent staff only, or probation/temporary staff only.
  if coalesce(lt->>'for', case when coalesce((lt->>'permanent_only')::boolean, false) then 'permanent' else 'all' end) = 'permanent'
     and coalesce(wt, 'permanent') in ('probation', 'temporary') then
    raise exception '% is only for permanent staff.', lt->>'name';
  end if;
  if lt->>'for' = 'probation' and coalesce(wt, 'permanent') not in ('probation', 'temporary') then
    raise exception '% is only for staff on probation.', lt->>'name';
  end if;$s$);
  if position($s$lt->>'for' = 'probation'$s$ in d) = 0 then raise exception 'anchor not found'; end if;
  execute d;
end $$;
