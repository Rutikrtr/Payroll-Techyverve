-- Branch screen: auto-attendance staff have no verification time.
do $$ declare d text; begin
  d := pg_get_functiondef('public.branch_overview(date)'::regprocedure);
  d := replace(d, $s$'verify_at', case when not verify_on or x.rd = 'off' then null$s$, $s$'auto', e.auto_attendance,
        'verify_at', case when not verify_on or x.rd = 'off' or e.auto_attendance then null$s$);
  if position($s$'auto', e.auto_attendance$s$ in d) = 0 then raise exception 'anchor not found'; end if;
  execute d;
end $$;
