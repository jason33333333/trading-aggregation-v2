import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const client = await readFile(new URL("../lib/audit/client.ts", import.meta.url), "utf8");
const route = await readFile(new URL("../app/api/audit-events/route.ts", import.meta.url), "utf8");
const header = await readFile(new URL("../components/Header.tsx", import.meta.url), "utf8");
const exporter = await readFile(new URL("../scripts/archive-audit-events.mjs", import.meta.url), "utf8");
const migration = await readFile(new URL("../supabase/migrations/20261217090000_central_audit_events.sql", import.meta.url), "utf8");
const contentMutationMigration = await readFile(new URL("../supabase/migrations/20261217091500_audit_content_mutations.sql", import.meta.url), "utf8");
const profileMigration = await readFile(new URL("../supabase/migrations/20261217092000_audit_profile_privilege_changes.sql", import.meta.url), "utf8");
const candidateMigration = await readFile(new URL("../supabase/migrations/20261217093000_audit_regulatory_candidate_decisions.sql", import.meta.url), "utf8");
const actorRoleMigration = await readFile(new URL("../supabase/migrations/20261217094000_audit_actor_role_claim.sql", import.meta.url), "utf8");
const operationalHistoryMigration = await readFile(new URL("../supabase/migrations/20261217100000_audit_operational_history.sql", import.meta.url), "utf8");
const refineAdminStatusMigration = await readFile(new URL("../supabase/migrations/20261217101000_refine_admin_audit_status.sql", import.meta.url), "utf8");
const deploymentAudit = await readFile(new URL("../scripts/audit-deployment-run.mjs", import.meta.url), "utf8");
const archiveOutcome = await readFile(new URL("../scripts/audit-archive-outcome.mjs", import.meta.url), "utf8");
const serverAudit = await readFile(new URL("../lib/audit/server.ts", import.meta.url), "utf8");
const batchWorkspace = await readFile(new URL("../app/api/admin/batch-workspace/route.ts", import.meta.url), "utf8");
const planRoute = await readFile(new URL("../app/api/admin/copilot/tasks/plan/route.ts", import.meta.url), "utf8");
const approvalRoute = await readFile(new URL("../app/api/admin/copilot/tasks/approval/route.ts", import.meta.url), "utf8");
const workerAudit = await readFile(new URL("../lib/audit/worker.mjs", import.meta.url), "utf8");
const newsWorker = await readFile(new URL("../workers/news-collector/index.mjs", import.meta.url), "utf8");
const downloadWorker = await readFile(new URL("../workers/platform-download-crawler/index.mjs", import.meta.url), "utf8");
const profileWorker = await readFile(new URL("../workers/platform-profile-research-crawler/index.mjs", import.meta.url), "utf8");

test("auth audit client sends a verified bearer token and minimal event", () => {
  assert.match(client, /Authorization:/);
  assert.match(client, /accessToken/);
  assert.match(client, /credentials: "same-origin"/);
  assert.doesNotMatch(client, /email|password|cookie/i);
});

test("audit API verifies the bearer token and binds actor identity to Supabase", () => {
  assert.match(route, /db\.auth\.getUser\(token\)/);
  assert.match(route, /actor_id: user\.id/);
  assert.doesNotMatch(route, /body\.actor|body\.metadata/i);
});

test("logout success is recorded only after signOut succeeds", () => {
  assert.ok(header.indexOf("await supabase.auth.signOut()") < header.indexOf('eventType: "auth.logout"'));
  assert.match(header, /if \(!error\)\s*\{\s*await recordAuditEvent/);
});

test("archive writes sanitized events to explicitly identified public or private GitHub repositories", () => {
  assert.ok(exporter.includes('typeof repoInfo.private !== "boolean"'));
  assert.ok(exporter.includes('process.env.AUDIT_GITHUB_REPOSITORY || process.env.GITHUB_REPOSITORY'));
  assert.ok(exporter.includes('process.env.AUDIT_GITHUB_TOKEN || process.env.GITHUB_TOKEN'));
  assert.ok(exporter.includes('createHmac("sha256", actorSalt)'));
  assert.ok(exporter.includes('Buffer.byteLength(actorSalt, "utf8") < 32'));
  assert.ok(exporter.includes('rest/v1/audit_events?archived_at=is.null'));
  assert.ok(exporter.includes('sanitizeMetadata(row.metadata)'));
  assert.ok(exporter.includes('actor_ref: actor'));
  assert.ok(exporter.includes('target_ref: row.target_id ? createHmac'));
  assert.ok(exporter.includes('audit-logs/${year}/${month}/${date}/${source}-${hour}.jsonl'));
  assert.ok(exporter.includes('workflow_run_url'));
  assert.ok(exporter.includes('deploy_step_succeeded'));
  assert.doesNotMatch(exporter, /error_summary:/);
});

test("deployment audit writes outcome, duration and run correlation without secrets", () => {
  assert.match(deploymentAudit, /prefix: "deployment"/);
  assert.match(deploymentAudit, /const eventType = `\$\{mapping\.prefix\}\.\$\{outcome\}`/);
  assert.match(deploymentAudit, /workflow_run_id: run\.id/);
  assert.match(deploymentAudit, /duration_ms: duration/);
  assert.doesNotMatch(deploymentAudit, /process\.env\.(?:PASSWORD|TOKEN|COOKIE)/);
  assert.match(deploymentAudit, /AI autonomous quality audit and safe repair/);
  assert.match(deploymentAudit, /Collector runtime health audit/);
  assert.match(deploymentAudit, /Public platform directory smoke/);
});

test("deployment workflow validation failures are partial when deploy step succeeded", () => {
  assert.match(deploymentAudit, /deployStepSucceeded/);
  assert.match(deploymentAudit, /POST_DEPLOY_VALIDATION_FAILED/);
  assert.match(deploymentAudit, /WORKFLOW_SKIPPED/);
  assert.match(deploymentAudit, /run\.conclusion === "skipped"/);
  assert.match(deploymentAudit, /actions\/runs/);
});

test("archive outcome distinguishes missing configuration from successful export", () => {
  assert.match(archiveOutcome, /ARCHIVE_CONFIGURED/);
  assert.match(archiveOutcome, /ARCHIVE_EXPORT_OUTCOME/);
  assert.match(archiveOutcome, /task\.audit_archive\.\$\{status\}/);
  assert.match(archiveOutcome, /ARCHIVE_SECRETS_MISSING/);
  assert.match(archiveOutcome, /ARCHIVE_EXPORT_FAILED/);
  assert.doesNotMatch(deploymentAudit, /Archive operational audit events/);
});

test("server audit helper filters sensitive metadata keys", () => {
  assert.match(serverAudit, /import "server-only"/);
  assert.match(serverAudit, /BLOCKED_METADATA_KEY/);
  assert.match(serverAudit, /duration_ms:/);
  assert.match(serverAudit, /status: event\.status/);
});

test("AI batch workspace and copilot plan/approval emit lifecycle events", () => {
  assert.match(batchWorkspace, /ai\.batch\.analysis\.started/);
  assert.match(batchWorkspace, /ai\.batch\.analysis\.success/);
  assert.match(batchWorkspace, /ai\.batch\.analysis\.failure/);
  assert.match(planRoute, /ai\.plan\.generation\.started/);
  assert.match(planRoute, /ai\.plan\.generation\.success/);
  assert.match(approvalRoute, /admin\.plan\.approval\.success/);
});

test("scheduled collectors record start and terminal outcomes through the shared worker audit helper", () => {
  assert.match(workerAudit, /task\.\$\{module\}\.\$\{status\}/);
  assert.match(workerAudit, /WORKER_EXECUTION_FAILED/);
  assert.match(newsWorker, /runWithWorkerAudit/);
  assert.match(downloadWorker, /runWithWorkerAudit/);
  assert.match(profileWorker, /runWithWorkerAudit/);
});

test("content mutation trigger is private-schema security invoker and logs no row content", () => {
  assert.match(contentMutationMigration, /create schema if not exists audit_private/);
  assert.match(contentMutationMigration, /security invoker/i);
  assert.doesNotMatch(contentMutationMigration, /security definer/i);
  assert.match(contentMutationMigration, /production.*\x27\{\}\x27::jsonb/);
  assert.match(contentMutationMigration, /'forum_posts'/);
  assert.match(contentMutationMigration, /'academy_articles'/);
  assert.match(contentMutationMigration, /'platforms'/);
  assert.match(contentMutationMigration, /'news_items'/);
});

test("profile privilege trigger audits only role/account-status changes", () => {
  assert.match(profileMigration, /after update of role, account_status on public\.profiles/i);
  assert.match(profileMigration, /old\.role is distinct from new\.role/i);
  assert.match(profileMigration, /old\.account_status is distinct from new\.account_status/i);
});

test("regulatory discovery candidate decisions are audited without last-seen refresh noise", () => {
  assert.match(candidateMigration, /after update of candidate_status/i);
  assert.match(candidateMigration, /old\.candidate_status is distinct from new\.candidate_status/i);
});

test("content trigger distinguishes service-role requests from system SQL", () => {
  assert.match(actorRoleMigration, /request\.jwt\.claims/i);
  assert.match(actorRoleMigration, /v_request_role = 'service_role'/);
  assert.match(actorRoleMigration, /security invoker/i);
});

test("operational history and existing admin logs feed the central audit queue without details", () => {
  assert.match(operationalHistoryMigration, /'ingestion_runs'/);
  assert.match(operationalHistoryMigration, /'news_screening_events'/);
  assert.match(operationalHistoryMigration, /'platform_profile_research_runs'/);
  assert.match(operationalHistoryMigration, /create trigger audit_admin_log_insert/i);
  assert.doesNotMatch(operationalHistoryMigration, /NEW\.details\s*,/i);
  assert.match(refineAdminStatusMigration, /then 'partial'/i);
});

test("audit queue denies anonymous access and restricts inserts to own actor", () => {
  assert.match(migration, /enable row level security/i);
  assert.match(migration, /revoke all on public\.audit_events from anon, authenticated/i);
  assert.match(migration, /actor_id = \(select auth\.uid\(\)\)/i);
  assert.match(migration, /grant select, update on public\.audit_events to service_role/i);
});
