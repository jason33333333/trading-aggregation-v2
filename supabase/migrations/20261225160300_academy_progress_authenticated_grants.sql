-- Allow signed-in learners to read and upsert only their own academy progress.
-- Row ownership remains enforced by the existing academy_progress RLS policy.
begin;

grant select, insert, update on table public.academy_progress to authenticated;

commit;
