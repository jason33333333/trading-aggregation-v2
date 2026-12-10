-- Require source classification so ranking metrics can be traced to appropriate evidence.
alter table public.platform_ranking_metrics
  add column if not exists source_category text not null default 'other',
  add column if not exists regulator_name text,
  add column if not exists filing_reference text;

alter table public.platform_ranking_metrics
  drop constraint if exists platform_ranking_metrics_source_category_check;
alter table public.platform_ranking_metrics
  add constraint platform_ranking_metrics_source_category_check
  check (source_category in ('regulatory_filing','audited_report','independent_review','platform_review','other'));

alter table public.platform_ranking_metrics
  drop constraint if exists platform_ranking_metrics_source_metric_check;
alter table public.platform_ranking_metrics
  add constraint platform_ranking_metrics_source_metric_check
  check (
    (metric_type in ('trading_volume','user_count') and source_category in ('regulatory_filing','audited_report'))
    or
    (metric_type in ('positive_reviews','negative_reviews') and source_category in ('independent_review','platform_review'))
  );

comment on column public.platform_ranking_metrics.source_category is
  'Required evidence class: regulator filing/audited report for volume and user counts; independent/platform review source for sentiment counts.';
comment on column public.platform_ranking_metrics.regulator_name is
  'Regulator or official filing authority name when source_category is regulatory_filing.';
comment on column public.platform_ranking_metrics.filing_reference is
  'Public filing ID, register reference, report title or other traceable document reference.';
