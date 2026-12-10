alter table public.platform_regulatory_sources
  add column if not exists last_scan_status text not null default 'never_scanned'
    check (last_scan_status in ('never_scanned','success','failed')),
  add column if not exists last_scan_error text;
