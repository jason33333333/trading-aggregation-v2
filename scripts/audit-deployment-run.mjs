const required = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"];
for (const name of required) if (!process.env[name]) throw new Error(`Missing required secret: ${name}`);

const fs = await import("node:fs/promises");
const event = JSON.parse(await fs.readFile(process.env.GITHUB_EVENT_PATH, "utf8"));
const run = event.workflow_run;
if (!run?.id || !run?.conclusion || !run?.name) throw new Error("workflow_run payload is missing a completed run.");

const workflowMap = {
  "Deploy main site to Cloudflare Workers": { prefix: "deployment", module: "deployment", targetType: "cloudflare_worker", targetId: "trading-aggregation-v2" },
  "Deploy news collector": { prefix: "deployment", module: "deployment", targetType: "cloudflare_worker", targetId: "trading-aggregation-news-collector" },
  "Deploy platform download link crawler": { prefix: "deployment", module: "deployment", targetType: "cloudflare_worker", targetId: "trading-aggregation-platform-download-crawler" },
  "Deploy platform profile research crawler": { prefix: "deployment", module: "deployment", targetType: "cloudflare_worker", targetId: "trading-aggregation-platform-profile-research" },
  "AI autonomous quality audit and safe repair": { prefix: "task.ai_autonomous_quality_audit", module: "ai_autonomous_quality_audit", targetType: "github_actions_workflow", targetId: "ai-autonomous-quality-audit" },
  "Collector runtime health audit": { prefix: "task.collector_runtime_audit", module: "collector_runtime_audit", targetType: "github_actions_workflow", targetId: "collector-runtime-audit" },
  "Build": { prefix: "task.github_actions_build", module: "github_actions_build", targetType: "github_actions_workflow", targetId: "build" },
  "Ingestion tests": { prefix: "task.ingestion_tests", module: "ingestion_tests", targetType: "github_actions_workflow", targetId: "ingestion-tests" },
  "Public platform directory smoke": { prefix: "task.public_directory_smoke", module: "public_directory_smoke", targetType: "github_actions_workflow", targetId: "public-directory-smoke" },
  "Bootstrap approved engineering branch": { prefix: "task.copilot_branch_bootstrap", module: "copilot_branch_bootstrap", targetType: "github_actions_workflow", targetId: "copilot-branch-bootstrap" },
};
const mapping = workflowMap[run.name];
if (!mapping) throw new Error("Workflow is not in the audit allowlist.");
let deployStepSucceeded = false;
if (mapping.prefix === "deployment" && process.env.GITHUB_TOKEN) {
  const jobsResponse = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/actions/runs/${run.id}/jobs?per_page=100`, {
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      "X-GitHub-Api-Version": "2022-11-28",
    },
  });
  if (jobsResponse.ok) {
    const jobsPayload = await jobsResponse.json();
    deployStepSucceeded = (jobsPayload.jobs || []).some(job =>
      (job.steps || []).some(step => /deploy/i.test(step.name) && step.conclusion === "success")
    );
  }
}
const outcome = run.conclusion === "success"
  ? "success"
  : run.conclusion === "skipped"
    ? "partial"
    : mapping.prefix === "deployment" && deployStepSucceeded
      ? "partial"
      : "failure";
const eventType = `${mapping.prefix}.${outcome}`;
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
    module: mapping.module,
    action: "workflow_run",
    target_type: mapping.targetType,
    target_id: mapping.targetId,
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
      deploy_step_succeeded: deployStepSucceeded,
    },
    error_code: outcome === "success" ? null : outcome === "partial" ? run.conclusion === "skipped" ? "WORKFLOW_SKIPPED" : "POST_DEPLOY_VALIDATION_FAILED" : String(run.conclusion).toUpperCase(),
  }),
});
if (!response.ok) {
  const detail = await response.text();
  throw new Error(`Supabase audit insert failed with HTTP ${response.status}: ${detail.slice(0, 300)}`);
}
console.log(`Recorded ${eventType} for GitHub Actions run ${run.id}.`);
