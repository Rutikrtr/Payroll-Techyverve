-- Designation (grade) master per firm: [{"code": 1, "name": "Chief Executive Officer", "name_mr": "..."}]
alter table public.firm_settings add column if not exists designations jsonb not null default '[]'::jsonb;
