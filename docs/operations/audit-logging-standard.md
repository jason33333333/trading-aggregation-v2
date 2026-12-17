# Central audit logging standard

## Scope
This standard applies to every website module, backend/API, scheduled collector, deployment workflow, manual operation, and AI agent. Required event families: authentication, content/configuration changes, deployment lifecycle, scheduled/manual task lifecycle, and AI action lifecycle.

## Event contract
Every event has a unique event ID, UTC timestamp, event type, actor type, module, action, outcome (started/success/failure/partial), environment, and optional duration, correlation ID, target reference, safe metadata, and redacted error summary. Stable event names include content.update, config.change, deployment.success, task.failure, and ai.action.success.

## Privacy and security
Never log passwords, CAPTCHA values, access/refresh tokens, cookies, authorization headers, API keys, secrets, raw request bodies, email addresses, IP addresses, or full user-agent strings. Use internal auth UUIDs only in the restricted operational queue; GitHub archives must pseudonymize actor IDs. Metadata must be explicitly allowlisted, size-limited, and free of user-submitted content. Never put secrets in GitHub summaries or artifacts.

## Storage and export
Runtime events append to the restricted Supabase audit_events queue. GitHub is the long-term archive, written in batches to audit-logs/YYYY/MM/DD/<source>.jsonl by a least-privilege automation identity. The exporter refuses any destination repository whose GitHub metadata does not explicitly report private=true. Free-form error summaries are excluded from the archive because pattern-based redaction cannot guarantee removal of secrets or personal data. Never write GitHub credentials to browser code or expose them to Workers. Export must be idempotent, append-only, retryable, and mark rows archived only after GitHub confirms the write. Keep raw operational events private; apply documented retention and rotation.

## Lifecycle instrumentation
For each operation, emit a start event and exactly one terminal event. Record actor/service identity, module, target, outcome, elapsed milliseconds, correlation ID, and sanitized error code/summary. Authentication success and logout are recorded without email or session material. The client sends its short-lived access token only in the HTTPS Authorization header; the API verifies it with Supabase and binds actor_id server-side. Logout is written only after Supabase confirms signOut succeeded. Failed anonymous login attempts must not be accepted through an unauthenticated public insert endpoint; capture them only through a trusted server-side auth hook/provider event.

## Reliability and acceptance
Audit delivery must not expose credentials or turn a successful user operation into a failure. Critical privileged changes must surface audit-write failures to server monitoring. Use bounded retries and deduplicate by event ID. Do not amend or force-push archived log commits.
- RLS prevents anonymous reads/writes and users spoofing other actors.
- Tests cover schema validation, allowlisted fields, redaction, idempotency, retry and failure isolation.
- Every named event family has concrete instrumentation and a GitHub archive path.
- CI, workflow logs, archive commits, and production smoke checks are reported separately. Green CI is not proof of live coverage.


## Release security reminder
When the Trading Aggregation website is feature-complete and ready for public launch, remind the owner to change the main source repository `jason33333333/trading-aggregation-v2` from public to private. Do not change repository visibility before that release checkpoint without explicit authorization. The operational audit archive must be a separate private repository from the beginning; never put real user logs in the public source repository.
