import { createHmac } from "node:crypto";

const required = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "AUDIT_ACTOR_SALT"];
for (const name of required) if (!process.env[name]) throw new Error(`Missing required secret: ${name}`);
const supabase = process.env.SUPABASE_URL.replace(/\/$/, "");
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const githubToken = process.env.AUDIT_GITHUB_TOKEN || process.env.GITHUB_TOKEN;
const archiveRepo = process.env.AUDIT_GITHUB_REPOSITORY || process.env.GITHUB_REPOSITORY;
const actorSalt = process.env.AUDIT_ACTOR_SALT;
if (Buffer.byteLength(actorSalt, "utf8") < 32) throw new Error("AUDIT_ACTOR_SALT must contain at least 32 bytes of random secret material.");
if (!githubToken) throw new Error("Missing GitHub token: provide AUDIT_GITHUB_TOKEN or the workflow GITHUB_TOKEN.");
if (!archiveRepo || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(archiveRepo)) throw new Error("Set AUDIT_GITHUB_REPOSITORY or GITHUB_REPOSITORY to owner/repository.");

async function request(url, init, attempts = 3) {
  let last;
  for (let i = 0; i < attempts; i++) {
    try {
      const response = await fetch(url, init);
      if (response.ok) return response;
      const body = await response.text();
      if (response.status < 500 && response.status !== 409 && response.status !== 429) throw new Error(`HTTP ${response.status}: ${body.slice(0, 300)}`);
      last = new Error(`HTTP ${response.status}: ${body.slice(0, 300)}`);
    } catch (error) {
      last = error;
      if (error instanceof Error && /^HTTP 4/.test(error.message) && !/HTTP (409|429)/.test(error.message)) throw error;
    }
    await new Promise(resolve => setTimeout(resolve, 500 * (i + 1)));
  }
  throw last;
}

const ghHeaders = { Accept: "application/vnd.github+json", Authorization: `Bearer ${githubToken}`, "X-GitHub-Api-Version": "2022-11-28", "Content-Type": "application/json" };
const repoResponse = await request(`https://api.github.com/repos/${archiveRepo}`, { headers: ghHeaders });
const repoInfo = await repoResponse.json();
if (typeof repoInfo.private !== "boolean") throw new Error("GitHub did not return an explicit repository visibility; refusing archive.");
console.log(`Audit archive destination verified: ${archiveRepo} (${repoInfo.private ? "private" : "public"}).`);

const dbHeaders = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json" };

function sanitizeMetadata(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const safe = {};
  const numericKeys = new Set(["workflow_run_id", "document_count", "input_characters", "output_characters", "files_reviewed", "github_comment_id"]);
  const stringKeys = new Set(["workflow_run_url", "head_sha", "workflow_name", "conclusion", "repository_commit", "plan_sha256", "export_outcome"]);
  const booleanKeys = new Set(["archive_configured", "deploy_step_succeeded"]);
  for (const [key, item] of Object.entries(value)) {
    if (numericKeys.has(key) && typeof item === "number" && Number.isFinite(item) && item >= 0) safe[key] = item;
    if (booleanKeys.has(key) && typeof item === "boolean") safe[key] = item;
    if (!stringKeys.has(key) || typeof item !== "string" || item.length > 160) continue;
    if (key === "workflow_run_url" && /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/actions\/runs\/[0-9]+$/.test(item)) safe[key] = item;
    if (["head_sha", "repository_commit"].includes(key) && /^[a-f0-9]{40,64}$/i.test(item)) safe[key] = item;
    if (key === "plan_sha256" && /^[a-f0-9]{64}$/i.test(item)) safe[key] = item;
    if (key === "workflow_name" && /^[A-Za-z0-9 _.-]{1,120}$/.test(item)) safe[key] = item;
    if (key === "conclusion" && ["success", "failure", "cancelled", "timed_out", "skipped"].includes(item)) safe[key] = item;
    if (key === "export_outcome" && ["success", "failure", "skipped"].includes(item)) safe[key] = item;
  }
  return safe;
}
const rowsResponse = await request(`${supabase}/rest/v1/audit_events?archived_at=is.null&select=event_id,occurred_at,event_type,actor_id,actor_type,module,action,target_type,target_id,status,duration_ms,correlation_id,environment,metadata,error_code&order=occurred_at.asc&limit=500`, { headers: dbHeaders });
const rows = await rowsResponse.json();
if (!Array.isArray(rows)) throw new Error("Supabase returned an invalid audit-event batch.");
if (rows.length === 0) {
  console.log("No pending audit events.");
  process.exit(0);
}

const groups = new Map();
for (const row of rows) {
  const day = String(row.occurred_at).slice(0, 10);
  const source = String(row.actor_type || "system").replace(/[^a-z0-9_-]/gi, "").toLowerCase() || "system";
  const hour = String(row.occurred_at).slice(11, 13) || "00";
  const key = `${day}/${hour}/${source}`;
  const actor = row.actor_id ? createHmac("sha256", actorSalt).update(String(row.actor_id)).digest("hex").slice(0, 24) : null;
  const clean = {
    event_id: row.event_id, occurred_at: row.occurred_at, event_type: row.event_type,
    actor_type: row.actor_type, actor_ref: actor, module: row.module, action: row.action,
    target_type: row.target_type, target_ref: row.target_id ? createHmac("sha256", actorSalt).update(String(row.target_id)).digest("hex").slice(0, 24) : null,
    status: row.status, duration_ms: row.duration_ms, correlation_id: row.correlation_id,
    environment: row.environment, metadata: sanitizeMetadata(row.metadata), error_code: row.error_code,
  };
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push({ id: row.event_id, clean });
}

for (const [key, entries] of groups) {
  const [day, hour, source] = key.split("/");
  const [year, month, date] = day.split("-");
  const path = `audit-logs/${year}/${month}/${date}/${source}-${hour}.jsonl`;
  const url = `https://api.github.com/repos/${archiveRepo}/contents/${path}`;
  let sha;
  let existing = "";
  const get = await fetch(url, { headers: ghHeaders });
  if (get.ok) {
    const file = await get.json();
    if (file.encoding !== "base64" || typeof file.content !== "string") throw new Error(`Archive file ${path} is not available inline; refusing unsafe overwrite.`);
    sha = file.sha;
    existing = Buffer.from(file.content.replace(/\n/g, ""), "base64").toString("utf8");
  } else if (get.status !== 404) throw new Error(`Cannot read archive ${path}: HTTP ${get.status}`);
  const known = new Set(existing.split("\n").filter(Boolean).map(line => {
    try { return JSON.parse(line).event_id; } catch { return ""; }
  }));
  const fresh = entries.filter(entry => !known.has(entry.id));
  const appended = fresh.map(entry => JSON.stringify(entry.clean)).join("\n");
  if (appended) {
    const content = Buffer.from(existing + (existing && !existing.endsWith("\n") ? "\n" : "") + appended + "\n").toString("base64");
    const body = { message: `audit: archive ${fresh.length} operational events for ${day}/${source}`, content, ...(sha ? { sha } : {}) };
    await request(url, { method: "PUT", headers: ghHeaders, body: JSON.stringify(body) });
  }
}

const ids = rows.map(row => row.event_id);
const filter = encodeURIComponent(`in.(${ids.join(",")})`);
await request(`${supabase}/rest/v1/audit_events?event_id=${filter}&archived_at=is.null`, {
  method: "PATCH", headers: { ...dbHeaders, Prefer: "return=minimal" },
  body: JSON.stringify({ archived_at: new Date().toISOString() })
});
console.log(`Archived ${rows.length} sanitized events across ${groups.size} hourly/source files in ${archiveRepo} (${repoInfo.private ? "private" : "public"} repository).`);
