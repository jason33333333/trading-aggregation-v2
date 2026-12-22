create table public.academy_articles (
  id uuid primary key,
  slug text not null unique,
  stage integer not null,
  sort_order integer not null default 0,
  published boolean not null default false,
  updated_at timestamptz not null default now()
);

create table public.academy_lessons (
  id uuid primary key,
  article_id uuid not null references public.academy_articles(id),
  slug text not null,
  body_zh text not null default '',
  published boolean not null default false,
  updated_at timestamptz not null default now(),
  unique (article_id, slug)
);

with courses(slug, stage) as (
  values
    ('order-types-and-execution', 4),
    ('trading-plan-and-risk', 5),
    ('trading-psychology-and-journal', 5),
    ('technical-analysis-foundations', 6),
    ('strategy-design-and-market-regimes', 6),
    ('backtesting-and-validation', 6)
)
insert into public.academy_articles (id, slug, stage, sort_order, published, updated_at)
select gen_random_uuid(), slug, stage, 1, false, now()
from courses;

with lesson_rows(article_slug, lesson_slug) as (
  values
    ('order-types-and-execution', 'market-limit-stop-orders'),
    ('order-types-and-execution', 'slippage-and-execution-quality'),
    ('trading-plan-and-risk', 'position-sizing-and-risk-budget'),
    ('trading-plan-and-risk', 'trading-plan-template'),
    ('trading-psychology-and-journal', 'review-and-behavioral-controls'),
    ('trading-psychology-and-journal', 'trading-journal-fields'),
    ('technical-analysis-foundations', 'indicators-and-confirmation'),
    ('technical-analysis-foundations', 'price-structure-and-support'),
    ('strategy-design-and-market-regimes', 'mean-reversion-and-regime-filters'),
    ('strategy-design-and-market-regimes', 'trend-and-breakout-systems'),
    ('backtesting-and-validation', 'backtest-data-and-costs'),
    ('backtesting-and-validation', 'out-of-sample-and-robustness')
)
insert into public.academy_lessons (id, article_id, slug, body_zh, published, updated_at)
select gen_random_uuid(), a.id, l.lesson_slug, '待扩充的课程草稿', false, now()
from lesson_rows l
join public.academy_articles a on a.slug = l.article_slug;
