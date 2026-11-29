-- Scan messages: branch names already end in "Branch" ("This is the Javala Branch branch QR"), and the app isn't a site.
do $$ declare d text; begin
  d := pg_get_functiondef('public.scan_attendance(uuid,text,double precision,double precision,real)'::regprocedure);
  d := replace(d, $s$'This is the % branch QR. Please scan the QR at your own branch.'$s$, $s$'This QR is for %. Please scan the QR at your own branch.'$s$);
  d := replace(d, $s$'You are % away from the % branch. Scan the QR at the branch.'$s$, $s$'You are % away from %. Scan the QR at the branch.'$s$);
  d := replace(d, $s$'Location is required. Turn on location and allow it for this site, then scan again.'$s$, $s$'Location is required. Turn on location and allow it for Payverve, then scan again.'$s$);
  execute d;
end $$;
