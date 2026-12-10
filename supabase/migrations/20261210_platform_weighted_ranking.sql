-- Verified inputs for the public weighted platform ranking.
-- Public users can read only reviewed records; writes remain restricted to trusted service/admin paths.
create table if not exists public.platform_ranking_metrics (
  id uuid primary key default gen_random_uuid(),
  platform_id uuid not null references public.platforms(id) on delete cascade,
  metric_type text not null check (metric_type in ('trading_volume','user_count','positive_reviews','negative_reviews')),
  metric_value numeric(24,4) not null check (metric_value >= 0),
  metric_unit text not null,
  period_start date,
  period_end date,
  period_label text,
  source_name text not null,
  source_url text not null check (source_url ~ '^https?://'),
  methodology text,
  sample_size integer check (sample_size is null or sample_size >= 0),
  verification_status text not null default 'unverified' check (verification_status in ('unverified','corroborated','verified','rejected')),
  observed_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists platform_ranking_metrics_lookup_idx
  on public.platform_ranking_metrics(platform_id, metric_type, observed_at desc);

alter table public.platform_ranking_metrics enable row level security;
drop policy if exists platform_ranking_metrics_public_read on public.platform_ranking_metrics;
create policy platform_ranking_metrics_public_read
  on public.platform_ranking_metrics for select to anon, authenticated
  using (verification_status in ('verified','corroborated'));
grant select on public.platform_ranking_metrics to anon, authenticated;
