-- Prevent duplicate discovered URLs per platform. Additive and safe for existing rows.
begin;
create unique index if not exists platform_downloads_platform_url_uidx
  on public.platform_downloads(platform_id, download_url);
commit;
