# News ingestion schema migration — review draft

**Status:** proposal only. This SQL has not been run against Supabase.

## What it adds

1. `information_sources`: source registry, provenance, access/terms notes, explicit hostname allowlist, verification and activation state.
2. `news_items`: short headline/summary records linked to a source, source-name and publisher-URL snapshots, canonical URL and optional external GUID, with mandatory human-review status.
3. `ingestion_runs`: operational run counters and error summaries. Client-side writes are intentionally not permitted.
4. `news_screening_events`: append-only screening decisions with engine/rule versions, source/quality/relevance/risk scores, matched signals, reasons and content hash.

## Safety defaults

- Every new source defaults to `status='disabled'`; feed URL and polling interval are nullable.
- A source cannot be set active unless it is verified and has an HTTPS feed URL and a non-manual collection method.
- The migration seeds only the verified SEC Press Releases RSS source (`https://www.sec.gov/news/pressreleases.rss`) as active, with a 30-minute interval and exact `www.sec.gov` hostname allowlist. The separate Cloudflare collector remains disabled until its feature flag is enabled.
- No other source is activated; CFTC remains disabled.
- News items default to `pending`; only `approved` items are readable publicly. `filtered` records remain private to staff.
- Every screening event is staff-readable only; the service-role collector writes events, and browser clients receive no write policy.
- Public news rows contain only publication-safe fields. Reviewer identity, internal review notes, and ingestion metadata are not exposed through the public news table. Record moderation actions in the existing staff-only `admin_audit_logs`.
- Only admins can manage source registry and trust scores; staff can inspect sources and review news. Human moderation uses a security-definer RPC that updates only status and inserts the moderation action atomically; browser roles have no direct news write policy. Ingestion-run writes are reserved for a future server-side service-role collector.
- Summary length is capped at 500 characters. Store provenance and link to the publisher; do not copy full articles.
- Existing forum, profiles, platform, academy, and moderation tables are not altered.

## Deduplication

- Unique `(source_id, canonical_url)` prevents duplicate normalized URLs from one source.
- A partial unique index on `(source_id, external_id)` handles feeds that provide a GUID/ID.
- The parser's URL normalization should be applied before insert. The database constraints are the final guard against races.

## Review workflow

1. Collector inserts a news item as `pending`.
2. Staff verifies publisher, date, headline, URL, summary accuracy, rights/terms, and any allegation wording.
3. Staff approves or rejects; public queries return only approved records.
4. Record moderation actions in `moderation_actions` through the audited `moderate_news_item` database function. Risk allegations, complaints, or claims about a named firm/person must not be automatically published. Require evidence and human editorial review.

## Important implementation note

The existing application currently has forum-post moderation only. Do not add a news UI that queries these tables until this migration has been reviewed and explicitly applied in Supabase. The collector must be a server-side process; never put the Supabase service-role key in a browser bundle, GitHub issue, or chat.

## Production rollout checklist (not yet authorized)

- Review the SQL and confirm the three table names/columns.
- Back up the Supabase project.
- Apply this file once in Supabase SQL Editor.
- Verify all three tables have RLS enabled; verify anonymous users can select only approved news and cannot write to sources or ingestion runs.
- Verify an authenticated staff account can manage sources and review news.
- Only after separate review, add individually verified sources and a controlled scheduler.
