-- Client options chosen by the super admin when creating a client.
alter table public.firms
  add column if not exists short_name text,
  add column if not exists org_type text not null default 'general' check (org_type in ('general', 'bank')),
  add column if not exists shift_wise boolean not null default false,
  add column if not exists language text not null default 'en' check (language in ('en', 'en_mr')),
  add column if not exists multi_admin boolean not null default false;

-- Shifts (used when firms.shift_wise): [{ "id", "name", "start": "09:30", "end": "18:30", "grace": 15 }]
alter table public.firm_settings add column if not exists shifts jsonb not null default '[]'::jsonb;

-- Each employee's shift, and their name in Marathi (for English + Marathi clients).
alter table public.employees
  add column if not exists shift_id text,
  add column if not exists name_mr text;

-- Late marking on scan uses the employee's own shift when the client is shift-wise.
create or replace function public.scan_attendance(p_branch uuid, p_token text, p_lat double precision, p_lng double precision, p_acc real)
 returns json language plpgsql security definer set search_path to 'public' as $function$
declare
  e employees; b branches; s firm_settings; a attendance; f firms;
  d date := local_today();
  t time := date_trunc('minute', (now() at time zone 'Asia/Kolkata'))::time;
  late boolean; hrs numeric; short boolean; dist double precision;
  sh jsonb; st time; grace int;
begin
  select emp.* into e from profiles p join employees emp on emp.id = p.employee_id
  where p.id = auth.uid() and p.role = 'employee';
  if not found then raise exception 'Only employee accounts can scan attendance.'; end if;
  if e.status <> 'active' then raise exception 'Your employee account is inactive. Contact HR.'; end if;
  select * into f from firms where id = e.firm_id;
  if f.status is distinct from 'active' then raise exception 'This workspace is suspended.'; end if;
  select * into b from branches where id = p_branch;
  if not found or b.firm_id <> e.firm_id then raise exception 'This QR code does not belong to your company.'; end if;
  if e.branch_id is distinct from b.id then raise exception 'This is the % branch QR. Please scan the QR at your own branch.', b.name; end if;
  if p_token is distinct from branch_token(b, d) then raise exception 'This QR code has expired. Scan today''s code at the branch.'; end if;
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'Location is required. Turn on location and allow it for this site, then scan again.';
  end if;
  if b.lat is not null then
    dist := geo_distance_m(b.lat, b.lng, p_lat, p_lng);
    if dist > b.radius_m + least(coalesce(p_acc, 0), 100) then
      raise exception 'You are % away from the % branch. Scan the QR at the branch.',
        case when dist >= 1000 then round((dist / 1000)::numeric, 1) || ' km' else round(dist::numeric) || ' m' end, b.name;
    end if;
  end if;
  select * into s from firm_settings where firm_id = e.firm_id;
  st := s.shift_start; grace := s.late_grace_minutes;
  if f.shift_wise and e.shift_id is not null then
    select x into sh from jsonb_array_elements(s.shifts) x where x->>'id' = e.shift_id limit 1;
    if sh is not null then st := (sh->>'start')::time; grace := coalesce((sh->>'grace')::int, grace); end if;
  end if;
  select * into a from attendance where employee_id = e.id and date = d;
  if not found then
    late := t > st + make_interval(mins => grace);
    insert into attendance (firm_id, employee_id, date, status, check_in, is_late, in_lat, in_lng, in_acc)
    values (e.firm_id, e.id, d, 'present', t, late, p_lat, p_lng, p_acc);
    return json_build_object('action', 'check_in', 'time', t, 'late', late, 'branch', b.name, 'distance_m', round(dist::numeric));
  end if;
  if a.check_out is not null then
    raise exception 'You already checked out today at %.', to_char(a.check_out, 'HH12:MI AM');
  end if;
  if a.check_in is null or a.status not in ('present', 'half_day') then
    raise exception 'Today is marked as "%" by HR. Contact HR to change it.', replace(a.status, '_', ' ');
  end if;
  if t - a.check_in < interval '5 minutes' then
    raise exception 'You checked in at %. Check-out opens 5 minutes later.', to_char(a.check_in, 'HH12:MI AM');
  end if;
  hrs := round((extract(epoch from (t - a.check_in)) / 3600)::numeric, 2);
  short := a.status = 'present' and hrs < s.half_day_min_hours;
  update attendance set check_out = t, status = case when short then 'half_day' else status end,
    out_lat = p_lat, out_lng = p_lng, out_acc = p_acc, updated_at = now()
  where id = a.id;
  return json_build_object('action', 'check_out', 'time', t, 'hours', hrs, 'half_day', short, 'branch', b.name, 'distance_m', round(dist::numeric));
end $function$;
