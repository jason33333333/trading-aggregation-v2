const url = process.env.SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !serviceKey) {
  console.log("Archive outcome not copied to central audit table: Supabase service credentials are not configured.");
  process.exit(0);
}

const configured = process.env.ARCHIVE_CONFIGURED === "true";
const exportOutcome = process.env.ARCHIVE_EXPORT_OUTCOME || "skipped";
const status = !configured ? "partial" : exportOutcome === "success" ? "success" : "failure";
const runId = process.env.GITHUB_RUN_ID || "unknown";
const repository = process.env.GITHUB_REPOSITORY || "unknown/unknown";
const runUrl = `${process.env.GITHUB_SERVER_URL || "https://github.com"}/${repository}/actions/runs/${runId}`;
const response = await fetch(new URL("/rest/v1/audit_events", url), {
  method: "POST",
  headers: {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    "Content-Type": "application/json",
    Prefer: "return=minimal",
  },
  body: JSON.stringify({
    event_type: `task.audit_archive.${status}`,
    actor_type: "service",
    module: "audit_archive",
    action: "export",
    target_type: "github_repository",
    target_id: process.env.AUDIT_GITHUB_REPOSITORY || "unconfigured",
    status,
    correlation_id: String(runId),
    environment: "production",
    metadata: {
      workflow_run_id: Number(runId) || 0,
      workflow_run_url: runUrl,
      archive_configured: configured,
      export_outcome: exportOutcome,
    },
    error_code: status === "partial" ? "ARCHIVE_SECRETS_MISSING" : status === "failure" ? "ARCHIVE_EXPORT_FAILED" : null,
  }),
});
if (!response.ok) {
  console.warn("Archive outcome audit insert failed", { status: response.status });
  process.exit(0);
}
console.log(`Recorded archive outcome: ${status}.`);
