-- Allow anonymous and signed-in visitors to read the public news feed.
-- Row Level Security remains enabled; the existing news_items_public_approved
-- policy restricts these roles to rows whose status is 'approved'.
-- No INSERT, UPDATE, or DELETE privileges are granted.
begin;

grant usage on schema public to anon, authenticated;
grant select on table public.news_items to anon, authenticated;

commit;
