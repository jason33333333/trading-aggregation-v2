-- Restore the public read grants required by the platform directory.
-- Row-level security policies continue to restrict which rows are visible.
begin;
grant select on table public.platforms to anon, authenticated;
grant select on table public.platform_reviews to anon, authenticated;
grant select on table public.platform_downloads to anon, authenticated;
grant select on table public.platform_evidence to anon, authenticated;
commit;
