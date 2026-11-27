-- AI assistant (MCP) connection: at most ONE active read-only link per firm.
-- Only a hash of the secret is stored; making a new link replaces the old one.
-- No RLS policies: only the `mcp` edge function (service role) reads or writes this table.
create table if not exists public.ai_connections (
  firm_id uuid primary key references public.firms(id) on delete no action,
  token_hash text not null unique,
  created_by uuid,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  use_count integer not null default 0
);
alter table public.ai_connections enable row level security;
revoke all on public.ai_connections from anon, authenticated;

create trigger audit_ai_connections after insert or update of token_hash or delete on public.ai_connections
  for each row execute function public.write_audit();
