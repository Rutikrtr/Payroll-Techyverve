-- 1) Which company credit the app shows for a firm (super admin chooses): Techyverve, SN Mastermind, or none.
alter table public.firms add column if not exists branding text not null default 'snmastermind'
  check (branding in ('techyverve', 'snmastermind', 'none'));

-- 2) Branch QR screen refreshes all day: stop sending the firm logo (≈26 KB, never shown there) with every refresh.
do $$ declare d text; begin
  d := pg_get_functiondef('public.branch_overview(date)'::regprocedure);
  d := replace(d, $s$, 'email', f.contact_email, 'logo_url', f.logo_url)$s$, $s$, 'email', f.contact_email)$s$);
  if position('logo_url' in d) > 0 then raise exception 'branch_overview: logo still present'; end if;
  execute d;
end $$;
