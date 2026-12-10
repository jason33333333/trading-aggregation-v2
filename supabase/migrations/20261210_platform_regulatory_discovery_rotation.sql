alter table public.platform_regulatory_sources
  add column if not exists discovery_offset integer not null default 0
  check (discovery_offset >= 0);
