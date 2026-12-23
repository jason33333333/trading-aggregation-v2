-- Persist the most recent platform-profile scan failure in its rotation state.
begin;
alter table public.platform_profile_research_state
  add column if not exists last_error_code text not null default 'none'
    check (last_error_code in ('none','http_403','http_429','http_5xx','http_4xx','timeout','dns','tls','network','other')),
  add column if not exists last_error_summary text not null default '';
commit;
