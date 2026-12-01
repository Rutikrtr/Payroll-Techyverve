-- Branch screen: each employee's shift for the day (weekly roster, else their shift, else the firm's timing),
-- the mid-shift verification time and when they verified, and their login ID.
create or replace function public.branch_overview(p_date date default null)
returns json language plpgsql stable security definer set search_path = public as $function$
declare
  pr profiles; b branches; f firms; s firm_settings;
  d date := coalesce(p_date, local_today());
  roster_on boolean; verify_on boolean;
begin
  select * into pr from profiles where id = auth.uid() and role = 'branch';
  if not found then raise exception 'Not a branch account'; end if;
  select * into b from branches where id = pr.branch_id;
  select * into f from firms where id = b.firm_id and status = 'active';
  if not found then raise exception 'This workspace is suspended'; end if;
  select * into s from firm_settings where firm_id = f.id;
  if d > local_today() then d := local_today(); end if;
  roster_on := firm_has(f.id, 'roster');
  verify_on := firm_has(f.id, 'mid_verify');
  return json_build_object(
    'firm', json_build_object('name', f.name, 'legal_name', f.legal_name, 'address', f.address, 'city', f.city,
      'state', f.state, 'pincode', f.pincode, 'phone', f.contact_phone, 'email', f.contact_email),
    'branch', json_build_object('id', b.id, 'name', b.name, 'address', b.address, 'geofenced', b.lat is not null, 'radius_m', b.radius_m),
    'date', d, 'today', local_today(),
    'token', case when d = local_today() then branch_token(b, d) end,
    'rows', coalesce((
      select json_agg(json_build_object('emp_code', e.emp_code, 'full_name', e.full_name, 'designation', e.designation,
        'status', a.status, 'check_in', a.check_in, 'check_out', a.check_out, 'is_late', coalesce(a.is_late, false),
        'in_dist', case when b.lat is not null and a.in_lat is not null then round(geo_distance_m(b.lat, b.lng, a.in_lat, a.in_lng)::numeric) end,
        'out_dist', case when b.lat is not null and a.out_lat is not null then round(geo_distance_m(b.lat, b.lng, a.out_lat, a.out_lng)::numeric) end,
        'login_id', (select p.login_id from profiles p where p.employee_id = e.id limit 1),
        'off', x.rd = 'off',
        'shift_name', x.sh ->> 'name',
        'shift_start', coalesce(nullif(x.sh ->> 'start', ''), to_char(s.shift_start, 'HH24:MI')),
        'shift_end', coalesce(nullif(x.sh ->> 'end', ''), to_char(s.shift_end, 'HH24:MI')),
        'verify_at', case when not verify_on or x.rd = 'off' then null
                          when x.sh is not null then nullif(left(x.sh ->> 'verify', 5), '')
                          else to_char(s.mid_check_time, 'HH24:MI') end,
        'mid_at', a.mid_at, 'mid_by_admin', coalesce(a.mid_by_admin, false)
      ) order by e.emp_code)
      from employees e
      left join attendance a on a.employee_id = e.id and a.date = d
      cross join lateral (
        select r.rd,
          (select j from jsonb_array_elements(coalesce(s.shifts, '[]'::jsonb)) j
            where j ->> 'id' = case when r.rd is not null and r.rd <> 'off' then r.rd
                                    when f.shift_wise and e.shift_id is not null then e.shift_id end
            limit 1) as sh
        from (select case when roster_on then roster_day(e.id, d) end as rd) r
      ) x
      where e.branch_id = b.id and e.status = 'active'
        and (e.date_of_joining is null or e.date_of_joining <= d)), '[]'::json)
  );
end $function$;
