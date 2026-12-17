const required = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"];
for (const name of required) if (!process.env[name]) throw new Error(`Missing required secret: ${name}`);

const fs = await import("node:fs/promises");
const event = JSON.parse(await fs.readFile(process.env.GITHUB_EVENT_PATH, "utf8"));
const run = event.workflow_run;
if (!run?.id || !run?.conclusion) throw new Error("workflow_run payload is missing a completed run.");
const outcome = run.conclusion === "success" ? "success" : "failure";
const eventType = outcome === "success" ? "deployment.success" : "deployment.failure";
const started = Date.parse(run.run_started_at || run.created_at);
const finished = Date.parse(run.updated_at || new Date().toISOString());
const duration = Number.isFinite(started) && Number.isFinite(finished) ? Math.max(0, finished - started) : null;
const base = process.env.SUPABASE_URL.replace(/\/$/, "");
const response = await fetch(`${base}/rest/v1/audit_events`, {
  method: "POST",
  headers: {
    apikey: process.env.SUPABASE_SERVICE_ROLE_KEY,
    Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
    "Content-Type": "application/json",
    Prefer: "return=minimal",
  },
  body: JSON.stringify({
    event_type: eventType,
    actor_type: "service",
    module: "deployment",
    action: "deploy",
    target_type: "cloudflare_worker",
    target_id: "trading-aggregation-v2",
    status: outcome,
    duration_ms: duration,
    correlation_id: String(run.id),
    environment: "production",
    metadata: {
      workflow_run_id: run.id,
      workflow_run_url: run.html_url,
      head_sha: run.head_sha,
      head_branch: run.head_branch,
      workflow_name: run.name,
      conclusion: run.conclusion,
    },
    error_code: outcome === "success" ? null : String(run.conclusion).toUpperCase(),
  }),
});
if (!response.ok) {
  const detail = await response.text();
  throw new Error(`Supabase audit insert failed with HTTP ${response.status}: ${detail.slice(0, 300)}`);
}
console.log(`Recorded ${eventType} for GitHub Actions run ${run.id}.`);
