-- Mid-shift verification: an extra QR scan in the middle of the shift (e.g. 3:00–3:30 PM for a 9–5 shift).
-- Switched on per firm by the super admin (firms.features.mid_verify); the time is set by the firm admin,
-- once for the firm or per shift ("verify" on each shift in firm_settings.shifts).

alter table public.firm_settings
  add column if not exists mid_check_time time,
  add column if not exists mid_check_window int not null default 30 check (mid_check_window between 5 and 240);

alter table public.attendance
  add column if not exists mid_at time,
  add column if not exists mid_lat double precision,
  add column if not exists mid_lng double precision,
  add column if not exists mid_acc real;

-- scan_attendance: inside the verification window, a scan by someone who checked in before it (and hasn't
-- checked out) records the verification instead of a check-out. Outside the window nothing changes.
do $$ declare d text; begin
  d := pg_get_functiondef('public.scan_attendance(uuid,text,double precision,double precision,real)'::regprocedure);
  d := replace(d, 'sh jsonb; st time; grace int;', 'sh jsonb; st time; grace int; vt time; win int;');
  d := replace(d, $s$  if t - a.check_in < interval '5 minutes' then$s$, $s$  -- Mid-shift verification (firm feature "mid_verify"): this shift's time, else the firm's.
  if firm_has(e.firm_id, 'mid_verify') then
    vt := coalesce(nullif(sh->>'verify', '')::time, s.mid_check_time);
    win := coalesce(s.mid_check_window, 30);
    if vt is not null and a.check_in < vt and t >= vt and t <= vt + make_interval(mins => win) then
      if a.mid_at is not null then
        raise exception 'You already verified at %. Scan again when you leave, after %.', to_char(a.mid_at, 'HH12:MI AM'), to_char(vt + make_interval(mins => win), 'HH12:MI AM');
      end if;
      update attendance set mid_at = t, mid_lat = p_lat, mid_lng = p_lng, mid_acc = p_acc, updated_at = now() where id = a.id;
      return json_build_object('action', 'verify', 'time', t, 'branch', b.name, 'distance_m', round(dist::numeric));
    end if;
  end if;
  if t - a.check_in < interval '5 minutes' then$s$);
  if position('mid_verify' in d) = 0 then raise exception 'scan_attendance: anchor not found'; end if;
  execute d;
end $$;

-- Day the verification time was first set: earlier days never show "Missed".
alter table public.firm_settings add column if not exists mid_check_since date;
