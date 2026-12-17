# Central audit logging standard

## Scope
This standard applies to every website module, backend/API, scheduled collector, deployment workflow, manual operation, and AI agent. Required event families: authentication, content/configuration changes, deployment lifecycle, scheduled/manual task lifecycle, and AI action lifecycle.

## Event contract
Every event has a unique event ID, UTC timestamp, event type, actor type, module, action, outcome (started/success/failure/partial), environment, and optional duration, correlation ID, target reference, safe metadata, and redacted error summary. Stable event names include content.update, config.change, deployment.success, task.failure, and ai.action.success.

## Privacy and security
Never log passwords, CAPTCHA values, access/refresh tokens, cookies, authorization headers, API keys, secrets, raw request bodies, email addresses, IP addresses, or full user-agent strings. Use internal auth UUIDs only in the restricted operational queue; GitHub archives must pseudonymize actor IDs and target IDs with HMAC. Metadata must be explicitly allowlisted, size-limited, and free of user-submitted content. Never put secrets in GitHub summaries or artifacts. Public repository archives are permitted only for the sanitized export format; do not commit raw Supabase audit rows, raw user identifiers, request payloads, or free-form error text.

## Storage and export
Runtime events append to the restricted Supabase audit_events queue. GitHub is the long-term archive, written in hourly partitions to audit-logs/YYYY/MM/DD/<source>-HH.jsonl. By default, the archive is the current repository; AUDIT_GITHUB_REPOSITORY may override it. The exporter accepts either public or private repositories after verifying GitHub returns an explicit visibility value. It uses a least-privilege workflow-scoped GITHUB_TOKEN by default; AUDIT_GITHUB_TOKEN may override it for a separate destination. AUDIT_ACTOR_SALT must be a stable secret of at least 32 random bytes and must never be committed or shared. Free-form error summaries are excluded from the archive because pattern-based redaction cannot guarantee removal of secrets or personal data. Never write GitHub credentials to browser code or expose them to Workers. Export must be idempotent, append-only, retryable, and mark rows archived only after GitHub confirms the write. Do not amend or force-push archived log commits.

## Lifecycle instrumentation
For each operation, emit a start event and exactly one terminal event. Record actor/service identity, module, target, outcome, elapsed milliseconds, correlation ID, and sanitized error code/summary. Authentication success and logout are recorded without email or session material. The client sends its short-lived access token only in the HTTPS Authorization header; the API verifies it with Supabase and binds actor_id server-side. Logout is written only after Supabase confirms signOut succeeded. Failed anonymous login attempts must not be accepted through an unauthenticated public insert endpoint; capture them only through a trusted server-side auth hook/provider event.

## Reliability and acceptance
Audit delivery must not expose credentials or turn a successful user operation into a failure. Critical privileged changes must surface audit-write failures to server monitoring. Use bounded retries and deduplicate by event ID. Do not amend or force-push archived log commits.
- RLS prevents anonymous reads/writes and users spoofing other actors.
- Tests cover schema validation, allowlisted fields, redaction, idempotency, retry and failure isolation.
- Every named event family has concrete instrumentation and a GitHub archive path.
- CI, workflow logs, archive commits, and production smoke checks are reported separately. Green CI is not proof of live coverage.


## Release security reminder
When the Trading Aggregation website is feature-complete and ready for public launch, remind the owner to change the main source repository `jason33333333/trading-aggregation-v2` from public to private. Do not change repository visibility before that release checkpoint without explicit authorization. At that checkpoint, review and adjust GitHub Actions permissions/tokens, repository secrets, deployment integrations, branch protection, and archive destination settings; then verify scheduled exports and Cloudflare deployment still work. This reminder is recorded in the release checklist and must be raised before final launch.

## Implemented coverage in the current rollout
- Authentication: successful login and logout client events; failed login attempts remain pending a trusted Supabase Auth event hook.
- AI administration: batch workspace analysis/chat, engineering plan generation, and plan approval emit start and terminal events.
- Database content/configuration mutations: an invoker-security trigger writes a minimal `content.change` event for INSERT/UPDATE/DELETE on `platforms`, `platform_evidence`, `platform_observations`, `platform_reviews`, `platform_regulatory_records`, `platform_ranking_metrics`, `platform_downloads`, `platform_regulatory_sources`, `information_sources`, `forum_posts`, `forum_comments`, `content_reports`, `moderation_actions`, `academy_articles`, `academy_lessons`, `news_items`, `news_comments`, and `news_reactions`. It records only actor identity, table, row reference, action, status, and transaction correlation; never copies row content.
- Scheduled collectors: the news collector, platform download crawler, and platform profile research crawler use a shared start/terminal audit wrapper. Their separate deployments must be run after merge before these events appear in production.
- Deployment: a workflow_run hook records Cloudflare Worker deployment outcome, duration, commit and run correlation to Supabase after the deployment workflow completes on main.
- Account security: a separate trigger logs only `profiles.role` and `profiles.account_status` changes; profile text/preferences are not logged. Regulatory discovery candidate decisions are audited only when `candidate_status` changes; routine `last_seen_at` refreshes are excluded.
- Database trigger smoke test: verified an authenticated-user INSERT generated exactly one audit row inside a transaction; both the test content row and audit row were rolled back. No test data was left behind.

## Not yet complete
- Failed login attempts need a trusted auth-provider hook; they must not be client-forged.
- Other AI agents/auto-repair jobs and any scheduled tasks outside the three collectors above still need wrappers.
- Administrative settings, account/profile/role changes, and any business tables added later must be explicitly reviewed and added to the trigger allowlist.
- Production login/logout, collector deployments, deployment workflow_run logging, and GitHub export still require end-to-end live verification.


## Additional operational history coverage
- Central audit triggers also cover `platform_history`, `ingestion_runs`, `news_screening_events`, `platform_evidence_change_events`, `platform_evidence_monitor_runs`, `platform_profile_research_runs`, and `platform_profile_research_state`.
- `platform_evidence_monitoring` logs inserts/deletes and only meaningful status/hash changes; routine polling timestamp refreshes are excluded.
- Existing `admin_audit_logs` rows are backfilled into `audit_events` using action/target references only; the original JSON details are never copied. New admin audit rows are mirrored automatically.
- Historical AI research attempts whose source record was not retrieved are marked `partial`, not `success`.
- `academy_progress` is intentionally excluded because it is per-user learning progress; no private learning history is exported to the operational audit archive.


Archive outcome handling: an export skipped because required credentials are missing is written as `partial`, a completed export as `success`, and a failed export as `failure`. The archive workflow also fails its job during preflight when required secrets are missing, so a green workflow cannot conceal a skipped export; the `always()` outcome recorder still records the queue result as `partial` when Supabase credentials are available. The generic workflow-run recorder intentionally excludes the archive workflow to avoid mistaking a skipped export for a successful archive.


Workflow result classification: a deliberately skipped GitHub Actions workflow is recorded as `partial` with `WORKFLOW_SKIPPED`, not as a failed task. A deployment whose deploy step succeeded but whose post-deploy validation failed is also `partial`.
