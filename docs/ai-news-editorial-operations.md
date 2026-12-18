# AI News Editorial Operations

## Target

Operate the routine news desk end-to-end while preserving a hard boundary around allegations, personal data, legal claims, and other high-impact content.

## Current production baseline (verified from main branch)

- The scheduled collector runs every 30 minutes and selects at most 10 active, verified RSS/Atom sources per invocation.
- It processes at most 5 entries per source per invocation.
- It stores feed title/summary/source snapshots, canonical URL, timestamps, and screening events.
- The current screen is deterministic rule-based scoring. Automatic publication is restricted to qualifying verified regulator/exchange items.
- The public /news page reads approved rows from news_items and renders the feed title and short summary. It does not yet render bilingual AI editorial versions.
- Collector health and deployment workflows are present. A successful deploy is not proof of successful collection or editorial publication.

## Target operating loop

1. Discover candidate sources and collect evidence about ownership, official domain, feed endpoint, terms, and reliability.
2. Keep new sources in a candidate queue. AI may research and recommend; it must not activate a source or change its trust score automatically.
3. Collect and normalize items, globally deduplicate canonical URLs, and preserve original source metadata.
4. Screen for relevance, recency, promotion, sensitive allegations, personal data, market manipulation, and unsupported claims.
5. Retrieve corroborating primary sources for material factual claims. Record URLs and the exact claims each source supports.
6. Generate separate Chinese and English editorial versions. Preserve attribution, distinguish fact from analysis, avoid copying full source articles, and never invent missing facts.
7. Run a second-pass consistency and risk check. High-risk or uncorroborated items remain in human review.
8. Publish only versions whose fact-check status is verified and whose risk policy allows automation.
9. Monitor freshness, duplicates, failed jobs, corrections, withdrawals, readership and engagement.
10. Generate daily operations reports and recover transient failures with bounded retries and idempotency.

## Additive database support in this branch

The migration `20261207_ai_news_editorial_operations.sql` adds:
- `news_editorial_versions`: versioned Chinese/English editorial drafts and publication state.
- `news_publication_events`: append-only publication/correction/withdrawal audit events.
- `news_source_discovery_candidates`: source suggestions that remain pending until staff review.

The migration is intentionally additive. It creates no active source, publishes no article, changes no existing news row, and does not enable any new automation. It has NOT been applied to production. Review and explicit database-owner approval are required before applying it.

## Autonomy policy

### AI may do without per-item approval
- Routine feed collection from already approved sources.
- URL normalization, deduplication, classification and low-risk relevance screening.
- Drafting and translating content with source attribution.
- Rechecking existing drafts when source content changes.
- Publishing low-risk, well-corroborated official notices after all deterministic and model-based gates pass.
- Retrying transient failures, pausing broken feeds, and producing operational reports.

### AI must not do autonomously
- Activate a newly discovered source or increase its trust score.
- Publish fraud, scam, criminality, legal-liability, personal allegations, or other high-impact claims.
- Publish content with unresolved material factual conflicts or weak evidence.
- Delete audit history or silently rewrite a published article.
- Change publication thresholds, safety rules, secrets, database permissions, or retention policies.

## Production acceptance gates

- Collector: at least 3 consecutive scheduled runs finish successfully; run records and counts match database rows.
- Editorial: source attribution, content hashes, Chinese/English drafts, and evidence references are stored for each processed item.
- Quality: seeded tests cover duplicates, misleading headlines, stale items, unsupported claims, translation drift, prompt injection in feed text, and high-risk escalation.
- Publishing: only eligible low-risk items reach public pages; high-risk items remain private.
- Lifecycle: correction and withdrawal are visible and audited.
- Operations: health monitoring detects stale runs, DB errors, feed failures and publication failures; daily report is generated.
- Security: service-role credentials remain Worker-only; no browser write access to editorial or audit tables.

## Not yet complete

The migration alone does not deliver the AI editor. The Worker still needs the editorial generation, evidence retrieval, dual-language validation, lifecycle, and reporting stages. The public news page also needs to read published editorial versions. These are separate code changes and must be tested before enabling them in production.
