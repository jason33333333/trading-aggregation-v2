# Automated news collection and screening

## Operating model

A separate Cloudflare Worker runs on a 30-minute cron. It reads only sources marked `active` and `verified` in Supabase, uses HTTPS feeds with exact hostname allowlists, and writes normalized headline/link/short-summary records. It does not crawl article pages.

The initial seed is one official feed: SEC Press Releases RSS (`https://www.sec.gov/news/pressreleases.rss`). SEC's official RSS directory links to this feed. CFTC remains disabled because its RSS service was previously confirmed unavailable. Other sources must be individually verified before activation.

## Two independent switches

- `NEWS_INGESTION_ENABLED=false` by default. Enable only after applying and validating the reviewed database migration and setting the Cloudflare service-role secret.
- `NEWS_AUTO_PUBLISH_ENABLED=false` by default. Enable only after reviewing screening test results and the first collected sample. If false, eligible items are still screened but remain pending.

These flags are independent. A scheduled worker can be deployed and health-checked without collecting or publishing anything. Keep auto-publish off for the first live sample; enable it only after checking score quality and false positives.

## Deterministic screening (no paid AI/API)

Each item receives four scores (0–100):
- source trust: operator-verified registry score;
- quality: title, HTTPS source URL, publication date and summary completeness;
- relevance: financial-market and regulatory vocabulary;
- risk: allegations, enforcement, fraud/scam language, guaranteed-return claims, promotional language, unverified sources, missing/future dates and stale content.

Decisions:
- **Auto-approve:** only verified regulator/exchange sources, source score >=90, quality >=85, relevance >=40, risk <=15, and no sensitive/promotional signals; only when the auto-publish flag is explicitly true.
- **Manual review:** high-risk, disputed, allegation, complaint, enforcement, low-confidence, or any item that fails any auto-approval gate.
- **Filtered:** clearly off-topic or obvious promotional content. It remains stored and staff-visible; it is not public.

The rule engine is deterministic and explainable, not an AI fact-checker. Scores are triage signals, not proof that a statement is true. It does not count copied syndication as independent corroboration; `corroboration_count` remains zero until a separate entity-aware cross-source system is built.

## Review and publication surfaces

- `/news` displays only approved records and links directly to the publisher.
- `/admin/news` shows pending and filtered items with all four scores, risk level, matched signals, rule version and reasons.
- Human decisions go through a security-definer RPC that checks active staff status, changes only the news status, and writes a `moderation_actions` record in the same database transaction.
- Source registry and trust-score changes are admin-only; moderators can review content but cannot edit source trust scores.

## Safety and data handling

- Every item is first inserted as pending. The screening event must be persisted before an item can transition to approved or filtered. If event persistence fails, it remains pending.
- Screening events record engine/rule version, scores, matched signals, reasons and a SHA-256 hash of the title/summary/link.
- High-risk legal allegations, complaints, fraud/scam claims, sanctions, suspensions and guaranteed-return claims are never auto-published.
- No full article text, images, paywalled material, or user data is collected.
- Source host allowlists are exact; HTTPS only; redirects refused; response size and timeout bounded.
- A partial unique index prevents overlapping running jobs per source.
- Service-role credentials are Cloudflare secrets only, never committed to Git or exposed to browser code.
- SEC requests are limited to one feed fetch per 30-minute interval for this initial source. A declared User-Agent is configurable. The SEC's published fair-access guidance sets a maximum of 10 requests/second and asks automated clients to identify their User-Agent; this implementation operates far below that ceiling.

## Deployment checklist

1. Review and explicitly approve the SQL migration draft; back up Supabase first.
2. Apply the migration in Supabase SQL Editor and verify RLS on all four new tables.
3. In Cloudflare, deploy this separate Worker using `wrangler.news-collector.jsonc`.
4. Add Worker secrets `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (service role key only in Cloudflare secret storage).
5. Check `/health`; it should report both switches false.
6. After the User-Agent and secrets are set, enable `NEWS_INGESTION_ENABLED=true`; observe at least one or two collection cycles and inspect run logs, item records and screening events.
7. Only after inspecting results, enable `NEWS_AUTO_PUBLISH_ENABLED=true`. Keep allegations and risk claims on manual review regardless.

Do not run the main site's Wrangler config for this collector. It is a separate Worker with a separate config and does not alter the existing website Worker.
