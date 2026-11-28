-- Professional tax by slabs (e.g. Maharashtra: different limits for men and women).
-- [{ "gender": "M" | "F" | "all", "from": 0, "to": 7500 | null, "amount": 0 }]. Empty = the flat amount/threshold rule.
alter table public.firm_settings add column if not exists pt_slabs jsonb not null default '[]'::jsonb;
