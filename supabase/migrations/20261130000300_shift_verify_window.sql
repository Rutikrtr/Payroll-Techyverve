-- Shift-wise firms: each shift has its own verification time and window. An employee on a shift follows only
-- that shift (no time on the shift = no verification); everyone else follows the firm's default (= first shift).
do $$ declare d text; begin
  d := pg_get_functiondef('public.scan_attendance(uuid,text,double precision,double precision,real)'::regprocedure);
  d := replace(d,
    $s$    vt := coalesce(nullif(sh->>'verify', '')::time, s.mid_check_time);
    win := coalesce(s.mid_check_window, 30);$s$,
    $s$    if sh is not null then
      vt := nullif(sh->>'verify', '')::time;
      win := coalesce(nullif(sh->>'window', '')::int, 30);
    else
      vt := s.mid_check_time;
      win := coalesce(s.mid_check_window, 30);
    end if;$s$);
  if position($s$sh->>'window'$s$ in d) = 0 then raise exception 'scan_attendance: anchor not found'; end if;
  execute d;
end $$;
