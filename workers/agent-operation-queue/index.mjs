import { runWithWorkerAudit } from "../../lib/audit/worker.mjs";
import { scanSingleOfficialRegulatorSource } from "../platform-profile-research-crawler/index.mjs";

const DEFAULT_BATCH_SIZE = 5;
const DEFAULT_LEASE_SECONDS = 120;
const MAX_SUMMARY_LENGTH = 1000;
const SUPPORTED_ACTIONS = new Set(["read_health", "read_queue", "read_logs", "read_public_source", "flag_for_human_review", "draft_user_reply", "verify_regulatory_source", "retry_idempotent_job", "create_internal_task"]);

function safeErrorCode(value) {
  const code = String(value || "agent_task_failed").toLowerCase().replace(/[^a-z0-9_-]/g, "_").slice(0, 80);
  return /^[a-z][a-z0-9_-]{1,79}$/.test(code) ? code : "agent_task_failed";
}

function supabaseUrl(env, path) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("Missing Supabase service configuration");
  }
  const base = new URL(env.SUPABASE_URL);
  if (base.protocol !== "https:") throw new Error("Supabase URL must use HTTPS");
  return new URL("/rest/v1/" + path, base);
}

async function supabaseRequest(env, path, { method = "GET", body, prefer, fetchImpl = fetch, headers = {} } = {}) {
  const response = await fetchImpl(supabaseUrl(env, path), {
    method,
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY,
      "Content-Type": "application/json",
      ...(prefer ? { Prefer: prefer } : {}),
      ...headers
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const raw = await response.text();
  if (!response.ok) throw new Error("Supabase request failed with HTTP " + response.status);
  return raw ? JSON.parse(raw) : null;
}

async function rpc(env, name, args, fetchImpl) {
  return supabaseRequest(env, "rpc/" + name, {
    method: "POST",
    body: args,
    fetchImpl
  });
}

async function countByStatus(env, fetchImpl) {
  const statuses = ["pending", "approved", "awaiting_approval", "in_progress", "completed", "failed", "cancelled"];
  const counts = {};
  for (const status of statuses) {
    // A minimal HEAD request obtains an exact count without selecting task payloads.
    const url = supabaseUrl(env,
      "agent_operation_tasks?select=id&status=eq." + encodeURIComponent(status));
    const head = await fetchImpl(url, {
      method: "HEAD",
      headers: {
        apikey: env.SUPABASE_SERVICE_ROLE_KEY,
        Authorization: "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY,
        Prefer: "count=exact",
        Range: "0-0"
      }
    });
    if (!head.ok) throw new Error("Supabase queue count failed with HTTP " + head.status);
    const contentRange = head.headers.get("content-range") || "";
    const match = contentRange.match(/\/(\d+|\*)$/);
    counts[status] = match && match[1] !== "*" ? Number(match[1]) : null;
  }
  return counts;
}

function parseReadLogsPayload(payload) {
  const input = payload && typeof payload === "object" && !Array.isArray(payload) ? payload : {};
  const allowed = new Set(["limit", "since_minutes", "module"]);
  if (Object.keys(input).some(key => !allowed.has(key))) {
    throw new Error("read_logs payload contains unsupported fields");
  }
  const limit = input.limit === undefined ? 20 : input.limit;
  const sinceMinutes = input.since_minutes === undefined ? 60 : input.since_minutes;
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
    throw new Error("read_logs limit must be an integer from 1 to 50");
  }
  if (!Number.isInteger(sinceMinutes) || sinceMinutes < 5 || sinceMinutes > 1440) {
    throw new Error("read_logs since_minutes must be an integer from 5 to 1440");
  }
  const module = input.module === undefined ? "" : input.module;
  if (module !== "" && (typeof module !== "string" || !/^[a-z][a-z0-9_.-]{0,59}$/.test(module))) {
    throw new Error("read_logs module filter is invalid");
  }
  return { limit, sinceMinutes, module };
}

async function readAuditLogs(task, env, fetchImpl) {
  const { limit, sinceMinutes, module } = parseReadLogsPayload(task.payload);
  const since = new Date(Date.now() - sinceMinutes * 60_000).toISOString();
  const params = new URLSearchParams({
    select: "occurred_at,event_type,module,action,status,error_code,target_type,duration_ms",
    occurred_at: "gte." + since,
    order: "occurred_at.desc",
    limit: String(limit)
  });
  if (module) params.set("module", "eq." + module);
  const rows = await supabaseRequest(env, "audit_events?" + params.toString(), { fetchImpl });
  if (!Array.isArray(rows)) throw new Error("Audit log query returned an invalid response");
  const events = rows.slice(0, limit).map(row => ({
    occurred_at: typeof row.occurred_at === "string" ? row.occurred_at.slice(0, 40) : null,
    event_type: typeof row.event_type === "string" ? row.event_type.slice(0, 100) : null,
    module: typeof row.module === "string" ? row.module.slice(0, 60) : null,
    action: typeof row.action === "string" ? row.action.slice(0, 80) : null,
    status: typeof row.status === "string" ? row.status.slice(0, 24) : null,
    error_code: row.error_code ? safeErrorCode(row.error_code) : null,
    target_type: typeof row.target_type === "string" ? row.target_type.slice(0, 60) : null,
    duration_ms: Number.isInteger(row.duration_ms) && row.duration_ms >= 0 ? row.duration_ms : null
  }));
  return {
    completed: true,
    summary: JSON.stringify({ count: events.length, since, module: module || null, events })
  };
}


function parsePublicSourcePayload(payload) {
  const input = payload && typeof payload === "object" && !Array.isArray(payload) ? payload : {};
  const allowed = new Set(["limit", "source_key", "source_type", "country_code"]);
  if (Object.keys(input).some(key => !allowed.has(key))) {
    throw new Error("read_public_source payload contains unsupported fields");
  }
  const limit = input.limit === undefined ? 20 : input.limit;
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
    throw new Error("read_public_source limit must be an integer from 1 to 50");
  }
  const sourceKey = input.source_key === undefined ? "" : input.source_key;
  if (sourceKey !== "" && (typeof sourceKey !== "string" || !/^[A-Z0-9_]{2,80}$/.test(sourceKey))) {
    throw new Error("read_public_source source_key is invalid");
  }
  const sourceType = input.source_type === undefined ? "" : input.source_type;
  if (sourceType !== "" && (typeof sourceType !== "string" || !/^[a-z][a-z0-9_-]{1,39}$/.test(sourceType))) {
    throw new Error("read_public_source source_type is invalid");
  }
  const countryCode = input.country_code === undefined ? "" : input.country_code;
  if (countryCode !== "" && (typeof countryCode !== "string" || !/^[A-Z]{2,3}$/.test(countryCode))) {
    throw new Error("read_public_source country_code is invalid");
  }
  return { limit, sourceKey, sourceType, countryCode };
}

async function readPublicSources(task, env, fetchImpl) {
  const { limit, sourceKey, sourceType, countryCode } = parsePublicSourcePayload(task.payload);
  const params = new URLSearchParams({
    select: "source_key,name,name_en,source_type,country_code,website_url,feed_url,verification_status,status,last_checked_at,last_success_at,verification_evidence_url",
    status: "eq.active",
    verification_status: "eq.verified",
    order: "source_type.asc,name.asc",
    limit: String(limit)
  });
  if (sourceKey) params.set("source_key", "eq." + sourceKey);
  if (sourceType) params.set("source_type", "eq." + sourceType);
  if (countryCode) params.set("country_code", "eq." + countryCode);
  const rows = await supabaseRequest(env, "information_sources?" + params.toString(), { fetchImpl });
  if (!Array.isArray(rows)) throw new Error("Public source query returned an invalid response");
  const sources = rows.slice(0, limit).map(row => ({
    source_key: typeof row.source_key === "string" ? row.source_key.slice(0, 80) : null,
    name: typeof row.name === "string" ? row.name.slice(0, 160) : null,
    name_en: typeof row.name_en === "string" ? row.name_en.slice(0, 200) : null,
    source_type: typeof row.source_type === "string" ? row.source_type.slice(0, 40) : null,
    country_code: typeof row.country_code === "string" ? row.country_code.slice(0, 3) : null,
    website_url: typeof row.website_url === "string" ? row.website_url.slice(0, 500) : null,
    feed_url: typeof row.feed_url === "string" ? row.feed_url.slice(0, 500) : null,
    verification_status: "verified",
    status: "active",
    last_checked_at: typeof row.last_checked_at === "string" ? row.last_checked_at.slice(0, 40) : null,
    last_success_at: typeof row.last_success_at === "string" ? row.last_success_at.slice(0, 40) : null,
    verification_evidence_url: typeof row.verification_evidence_url === "string" ? row.verification_evidence_url.slice(0, 500) : null
  }));
  return {
    completed: true,
    summary: JSON.stringify({ count: sources.length, filters: {
      source_key: sourceKey || null, source_type: sourceType || null, country_code: countryCode || null
    }, sources })
  };
}


function parseHumanReviewFlagPayload(task) {
  const input = task.payload && typeof task.payload === "object" && !Array.isArray(task.payload) ? task.payload : {};
  const allowed = new Set(["idempotency_key", "reason_code", "reason", "evidence_urls"]);
  if (Object.keys(input).some(key => !allowed.has(key))) {
    throw new Error("flag_for_human_review payload contains unsupported fields");
  }
  if (typeof input.idempotency_key !== "string" || !/^[a-zA-Z0-9:_-]{8,180}$/.test(input.idempotency_key)) {
    throw new Error("flag_for_human_review idempotency_key is invalid");
  }
  const targetType = task.target_type;
  const targetId = task.target_id;
  if (!["post", "comment", "platform", "platform_evidence", "regulatory_candidate"].includes(targetType)) {
    throw new Error("flag_for_human_review target_type is not permitted");
  }
  if (typeof targetId !== "string" || !/^[a-zA-Z0-9:_-]{1,180}$/.test(targetId)) {
    throw new Error("flag_for_human_review target_id is invalid");
  }
  const reasonCodes = new Set(["suspected_spam", "harassment", "personal_data", "fraud_claim", "legal_risk", "evidence_check", "other"]);
  if (!reasonCodes.has(input.reason_code)) {
    throw new Error("flag_for_human_review reason_code is invalid");
  }
  if (typeof input.reason !== "string" || input.reason.trim().length < 3 || input.reason.length > 1000) {
    throw new Error("flag_for_human_review reason must contain 3 to 1000 characters");
  }
  const evidenceUrls = input.evidence_urls === undefined ? [] : input.evidence_urls;
  if (!Array.isArray(evidenceUrls) || evidenceUrls.length > 10 || evidenceUrls.some(value => {
    if (typeof value !== "string" || value.length > 500) return true;
    try {
      const url = new URL(value);
      return url.protocol !== "https:" || Boolean(url.username || url.password);
    } catch { return true; }
  })) {
    throw new Error("flag_for_human_review evidence_urls must be up to 10 HTTPS URLs");
  }
  if (typeof task.agent_key !== "string" || !/^[a-z][a-z0-9_-]{1,79}$/.test(task.agent_key)) {
    throw new Error("flag_for_human_review agent identity is invalid");
  }
  return {
    idempotencyKey: input.idempotency_key,
    agentKey: task.agent_key,
    targetType,
    targetId,
    reasonCode: input.reason_code,
    reason: input.reason.trim(),
    evidenceUrls
  };
}

async function flagForHumanReview(task, env, fetchImpl) {
  const flag = parseHumanReviewFlagPayload(task);
  const result = await rpc(env, "create_agent_moderation_flag", {
    p_idempotency_key: flag.idempotencyKey,
    p_agent_key: flag.agentKey,
    p_target_type: flag.targetType,
    p_target_id: flag.targetId,
    p_reason_code: flag.reasonCode,
    p_reason: flag.reason,
    p_evidence_urls: flag.evidenceUrls
  }, fetchImpl);
  if (!result || typeof result !== "object" || typeof result.flag_id !== "string" || typeof result.status !== "string") {
    throw new Error("Human review flag RPC returned an invalid response");
  }
  return {
    completed: true,
    summary: JSON.stringify({
      flag_id: result.flag_id,
      status: result.status,
      deduplicated: result.deduplicated === true,
      target_type: flag.targetType
    })
  };
}


function parseDraftReplyPayload(task) {
  const input = task.payload && typeof task.payload === "object" && !Array.isArray(task.payload) ? task.payload : {};
  const allowed = new Set(["idempotency_key", "recipient_user_id", "language", "subject", "body", "context_summary", "source_urls"]);
  if (Object.keys(input).some(key => !allowed.has(key))) throw new Error("draft_user_reply payload contains unsupported fields");
  if (typeof input.idempotency_key !== "string" || !/^[a-zA-Z0-9:_-]{8,180}$/.test(input.idempotency_key)) {
    throw new Error("draft_user_reply idempotency_key is invalid");
  }
  if (typeof input.recipient_user_id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.recipient_user_id)) {
    throw new Error("draft_user_reply recipient_user_id is invalid");
  }
  if (!["forum_post", "forum_comment"].includes(task.target_type)
    || typeof task.target_id !== "string"
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(task.target_id)) {
    throw new Error("draft_user_reply target must be a forum post or comment UUID");
  }
  if (!["zh", "en"].includes(input.language)) throw new Error("draft_user_reply language must be zh or en");
  if (typeof input.subject !== "string" || input.subject.trim().length < 3 || input.subject.length > 200) {
    throw new Error("draft_user_reply subject must contain 3 to 200 characters");
  }
  if (typeof input.body !== "string" || input.body.trim().length < 10 || input.body.length > 8000) {
    throw new Error("draft_user_reply body must contain 10 to 8000 characters");
  }
  const contextSummary = input.context_summary === undefined ? "" : input.context_summary;
  if (typeof contextSummary !== "string" || contextSummary.length > 2000) {
    throw new Error("draft_user_reply context_summary is invalid");
  }
  const sourceUrls = input.source_urls === undefined ? [] : input.source_urls;
  if (!Array.isArray(sourceUrls) || sourceUrls.length > 10 || sourceUrls.some(value => {
    if (typeof value !== "string" || value.length > 500) return true;
    try { const url = new URL(value); return url.protocol !== "https:" || Boolean(url.username || url.password); }
    catch { return true; }
  })) throw new Error("draft_user_reply source_urls must be up to 10 HTTPS URLs");
  if (typeof task.agent_key !== "string" || !/^[a-z][a-z0-9_-]{1,79}$/.test(task.agent_key)) {
    throw new Error("draft_user_reply agent identity is invalid");
  }
  return {
    idempotencyKey: input.idempotency_key, agentKey: task.agent_key,
    targetType: task.target_type, targetId: task.target_id,
    recipientUserId: input.recipient_user_id, language: input.language,
    subject: input.subject.trim(), body: input.body.trim(),
    contextSummary, sourceUrls
  };
}

async function draftUserReply(task, env, fetchImpl) {
  const draft = parseDraftReplyPayload(task);
  const result = await rpc(env, "create_agent_reply_draft", {
    p_idempotency_key: draft.idempotencyKey,
    p_agent_key: draft.agentKey,
    p_target_type: draft.targetType,
    p_target_id: draft.targetId,
    p_recipient_user_id: draft.recipientUserId,
    p_language: draft.language,
    p_subject: draft.subject,
    p_body: draft.body,
    p_context_summary: draft.contextSummary,
    p_source_urls: draft.sourceUrls
  }, fetchImpl);
  if (!result || typeof result !== "object" || typeof result.draft_id !== "string" || typeof result.status !== "string") {
    throw new Error("Reply draft RPC returned an invalid response");
  }
  return {
    completed: true,
    summary: JSON.stringify({ draft_id: result.draft_id, status: result.status, deduplicated: result.deduplicated === true })
  };
}


function parseRegulatorySourceTask(task) {
  const payload = task.payload && typeof task.payload === "object" && !Array.isArray(task.payload) ? task.payload : {};
  if (Object.keys(payload).length !== 0) throw new Error("verify_regulatory_source does not accept arbitrary payload fields");
  if (task.target_type !== "regulatory_source" || typeof task.target_id !== "string"
    || !/^[A-Z0-9_]{2,80}$/.test(task.target_id)) {
    throw new Error("verify_regulatory_source requires a registered regulator source key");
  }
  return task.target_id;
}

function regulatoryScanSkipCode(error) {
  const message = String(error?.message || error);
  if (message.includes("not due for another scan") || message.includes("failure cooldown")) return "source_cooldown";
  if (message.includes("not in a failed state")) return "source_not_failed";
  if (message.includes("dedicated ingestion workflow")) return "dedicated_ingestion_required";
  if (message.includes("not eligible for automated scanning")) return "source_not_eligible";
  return null;
}

async function verifyRegulatorySource(task, env, scanner = scanSingleOfficialRegulatorSource) {
  const sourceKey = parseRegulatorySourceTask(task);
  let result;
  try {
    result = await scanner(env, sourceKey);
  } catch (error) {
    const skipCode = regulatoryScanSkipCode(error);
    if (skipCode) {
      return { completed: true, summary: JSON.stringify({
        source_key: sourceKey, scan_status: "skipped", reason_code: skipCode,
        existing_platform_verification_changed: false, licence_verification_claimed: false
      }) };
    }
    throw error;
  }
  if (!result || result.scan_status !== "success" || result.existing_platform_verification_changed !== false) {
    throw new Error("Regulator source scan returned an invalid or unsafe result");
  }
  return {
    completed: true,
    summary: JSON.stringify({
      source_key: result.source_key,
      scan_status: result.scan_status,
      candidates_received: result.candidates_received,
      candidates_added: result.candidates_added,
      public_unverified_profiles_added: result.public_unverified_profiles_added,
      existing_platform_verification_changed: false,
      licence_verification_claimed: false
    })
  };
}


function parseRetryJobPayload(task) {
  const payload = task.payload && typeof task.payload === "object" && !Array.isArray(task.payload) ? task.payload : {};
  if (Object.keys(payload).some(key => key !== "context")) {
    throw new Error("retry_idempotent_job payload contains unsupported fields");
  }
  const context = payload.context && typeof payload.context === "object" && !Array.isArray(payload.context)
    ? payload.context : {};
  const allowed = new Set(["idempotent", "retryable", "attemptCount", "lastAttemptAt", "cooldownMs"]);
  if (Object.keys(context).some(key => !allowed.has(key))
    || context.idempotent !== true || context.retryable !== true
    || !Number.isInteger(context.attemptCount) || context.attemptCount < 0 || context.attemptCount > 1
    || typeof context.lastAttemptAt !== "string" || !Number.isFinite(Date.parse(context.lastAttemptAt))
    || !Number.isInteger(context.cooldownMs) || context.cooldownMs < 60000 || context.cooldownMs > 86400000
    || Date.now() - Date.parse(context.lastAttemptAt) < context.cooldownMs) {
    throw new Error("retry_idempotent_job requires a bounded idempotent retry envelope after cooldown");
  }
  if (task.target_type !== "regulatory_source" || typeof task.target_id !== "string"
    || !/^[A-Z0-9_]{2,80}$/.test(task.target_id)) {
    throw new Error("retry_idempotent_job only supports a registered regulatory source job");
  }
  return { sourceKey: task.target_id };
}

async function retryIdempotentJob(task, env, scanner = scanSingleOfficialRegulatorSource) {
  const retry = parseRetryJobPayload(task);
  let result;
  try {
    result = await scanner(env, retry.sourceKey, undefined, { requireFailed: true });
  } catch (error) {
    const skipCode = regulatoryScanSkipCode(error);
    if (skipCode) {
      return { completed: true, summary: JSON.stringify({
        source_key: retry.sourceKey, retry_status: "skipped", reason_code: skipCode,
        existing_platform_verification_changed: false, licence_verification_claimed: false
      }) };
    }
    throw error;
  }
  if (!result || result.scan_status !== "success" || result.existing_platform_verification_changed !== false) {
    throw new Error("Idempotent regulatory source retry returned an invalid result");
  }
  return {
    completed: true,
    summary: JSON.stringify({
      source_key: result.source_key,
      retry_status: "success",
      candidates_added: result.candidates_added,
      public_unverified_profiles_added: result.public_unverified_profiles_added,
      existing_platform_verification_changed: false,
      licence_verification_claimed: false
    })
  };
}

function parseInternalTaskPayload(payload, parentAgentKey) {
  const input = payload && typeof payload === "object" && !Array.isArray(payload) ? payload : {};
  const allowed = new Set(["idempotency_key", "action", "target_type", "target_id", "payload"]);
  if (Object.keys(input).some(key => !allowed.has(key))) {
    throw new Error("create_internal_task payload contains unsupported fields");
  }
  if (typeof input.idempotency_key !== "string"
    || !/^[a-zA-Z0-9:_-]{8,180}$/.test(input.idempotency_key)) {
    throw new Error("create_internal_task idempotency_key is invalid");
  }
  if (!["read_health", "read_queue", "read_logs", "read_public_source"].includes(input.action)) {
    throw new Error("create_internal_task child action is not permitted");
  }
  const targetType = input.target_type === undefined ? null : input.target_type;
  const targetId = input.target_id === undefined ? null : input.target_id;
  if (targetType !== null && (typeof targetType !== "string" || !/^[a-z][a-z0-9_.-]{0,59}$/.test(targetType))) {
    throw new Error("create_internal_task target_type is invalid");
  }
  if (targetId !== null && (typeof targetId !== "string" || targetId.length > 120 || !/^[a-zA-Z0-9:_-]+$/.test(targetId))) {
    throw new Error("create_internal_task target_id is invalid");
  }
  const childPayload = input.payload === undefined ? {} : input.payload;
  if (!childPayload || typeof childPayload !== "object" || Array.isArray(childPayload)
    || new TextEncoder().encode(JSON.stringify(childPayload)).length > 8192) {
    throw new Error("create_internal_task child payload must be a small JSON object");
  }
  if (input.action === "read_health" || input.action === "read_queue") {
    if (Object.keys(childPayload).length !== 0) {
      throw new Error("create_internal_task read action does not accept payload fields");
    }
  } else if (input.action === "read_logs") {
    parseReadLogsPayload(childPayload);
  } else {
    parsePublicSourcePayload(childPayload);
  }
  if (typeof parentAgentKey !== "string" || !/^[a-z][a-z0-9_-]{1,79}$/.test(parentAgentKey)) {
    throw new Error("create_internal_task parent agent identity is invalid");
  }
  return {
    idempotencyKey: input.idempotency_key,
    action: input.action,
    targetType,
    targetId,
    payload: childPayload,
    agentKey: parentAgentKey
  };
}

async function createInternalTask(task, env, fetchImpl) {
  const child = parseInternalTaskPayload(task.payload, task.agent_key);
  const result = await rpc(env, "enqueue_agent_operation_task", {
    p_idempotency_key: child.idempotencyKey,
    p_agent_key: child.agentKey,
    p_action: child.action,
    p_target_type: child.targetType,
    p_target_id: child.targetId,
    p_risk_level: "low",
    p_payload: child.payload
  }, fetchImpl);
  if (!result || typeof result !== "object" || typeof result.task_id !== "string"
    || typeof result.status !== "string") {
    throw new Error("Internal task enqueue returned an invalid response");
  }
  return {
    completed: true,
    summary: JSON.stringify({
      child_task_id: result.task_id,
      child_status: result.status,
      deduplicated: result.deduplicated === true,
      child_action: child.action
    })
  };
}

export async function handleQueueTask(task, env, fetchImpl = fetch, regulatorScanner = scanSingleOfficialRegulatorSource) {
  if (!task || typeof task.id !== "string" || typeof task.action !== "string") {
    throw new Error("Invalid claimed task envelope");
  }
  if (!SUPPORTED_ACTIONS.has(task.action)) {
    return {
      completed: false,
      errorCode: "unsupported_action_handler",
      summary: "No execution handler is registered for this action; task was not executed."
    };
  }

  if (task.action === "read_health") {
    return {
      completed: true,
      summary: JSON.stringify({
        worker: "agent-operation-queue",
        healthy: Boolean(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY),
        checked_at: new Date().toISOString()
      })
    };
  }

  if (task.action === "read_queue") {
    const counts = await countByStatus(env, fetchImpl);
    return {
      completed: true,
      summary: JSON.stringify({ queue_status_counts: counts })
    };
  }

  if (task.action === "read_logs") {
    return readAuditLogs(task, env, fetchImpl);
  }

  if (task.action === "read_public_source") {
    return readPublicSources(task, env, fetchImpl);
  }

  if (task.action === "retry_idempotent_job") {
    return retryIdempotentJob(task, env, regulatorScanner);
  }

  if (task.action === "verify_regulatory_source") {
    return verifyRegulatorySource(task, env, regulatorScanner);
  }

  if (task.action === "draft_user_reply") {
    return draftUserReply(task, env, fetchImpl);
  }

  if (task.action === "flag_for_human_review") {
    return flagForHumanReview(task, env, fetchImpl);
  }

  if (task.action === "create_internal_task") {
    return createInternalTask(task, env, fetchImpl);
  }

  return {
    completed: false,
    errorCode: "unsupported_action_handler",
    summary: "Action is not supported by this worker."
  };
}

export async function processClaimedTask(task, env, workerId, fetchImpl = fetch) {
  try {
    const result = await handleQueueTask(task, env, fetchImpl);
    if (result.completed) {
      await rpc(env, "complete_agent_operation_task", {
        p_task_id: task.id,
        p_worker_id: workerId,
        p_result_summary: String(result.summary || "").slice(0, MAX_SUMMARY_LENGTH)
      }, fetchImpl);
      return { task_id: task.id, status: "completed" };
    }
    await rpc(env, "fail_agent_operation_task", {
      p_task_id: task.id,
      p_worker_id: workerId,
      p_error_code: safeErrorCode(result.errorCode),
      p_retry_after_seconds: null
    }, fetchImpl);
    return { task_id: task.id, status: "failed", error_code: safeErrorCode(result.errorCode) };
  } catch (error) {
    const retryAfter = task.retryable === true && Number(task.attempt_count) < Number(task.max_attempts) ? 60 : null;
    try {
      await rpc(env, "fail_agent_operation_task", {
        p_task_id: task.id,
        p_worker_id: workerId,
        p_error_code: safeErrorCode(error?.code || "handler_execution_failed"),
        p_retry_after_seconds: retryAfter
      }, fetchImpl);
    } catch (failError) {
      // Leave the lease intact if the failure RPC itself is unavailable. The DB
      // lease-recovery path will reconcile it after expiry.
      console.error("queue task failure transition unavailable", String(failError?.message || failError).slice(0, 120));
    }
    return { task_id: task.id, status: "failure_transition_requested" };
  }
}

export async function runQueueCycle(env, {
  fetchImpl = fetch,
  workerId = env.AGENT_QUEUE_WORKER_ID || "agent-operation-queue-worker",
  batchSize = DEFAULT_BATCH_SIZE,
  leaseSeconds = DEFAULT_LEASE_SECONDS
} = {}) {
  if (!/^[a-zA-Z0-9_.:-]{1,120}$/.test(workerId)) throw new Error("Invalid queue worker ID");
  const claimed = await rpc(env, "claim_agent_operation_tasks", {
    p_worker_id: workerId,
    p_limit: Math.max(1, Math.min(20, Number(batchSize) || DEFAULT_BATCH_SIZE)),
    p_lease_seconds: Math.max(30, Math.min(600, Number(leaseSeconds) || DEFAULT_LEASE_SECONDS))
  }, fetchImpl);
  if (!Array.isArray(claimed)) throw new Error("Queue claim RPC returned an invalid response");
  const results = [];
  for (const task of claimed) {
    results.push(await processClaimedTask(task, env, workerId, fetchImpl));
  }
  return {
    claimed: claimed.length,
    completed: results.filter(item => item.status === "completed").length,
    failed: results.filter(item => item.status === "failed").length,
    failure_transition_requested: results.filter(item => item.status === "failure_transition_requested").length,
    results
  };
}

export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(
      runWithWorkerAudit(env, {
        module: "agent_operation_queue",
        workerName: "trading-aggregation-agent-operation-queue",
        action: "scheduled"
      }, () => runQueueCycle(env))
        .then(result => console.log(JSON.stringify(result)))
        .catch(error => console.error("agent operation queue cycle failed", String(error?.message || error).slice(0, 200)))
    );
  },
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health" && request.method === "GET") {
      return Response.json({
        ok: true,
        worker: "agent-operation-queue",
        databaseConfigured: Boolean(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY),
        supportedActions: [...SUPPORTED_ACTIONS]
      });
    }
    if (url.pathname === "/run" && request.method === "POST") {
      const supplied = request.headers.get("x-queue-trigger-secret")
        || (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
      if (!env.QUEUE_TRIGGER_SECRET || supplied !== env.QUEUE_TRIGGER_SECRET) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      try {
        const result = await runWithWorkerAudit(env, {
          module: "agent_operation_queue",
          workerName: "trading-aggregation-agent-operation-queue",
          action: "manual"
        }, () => runQueueCycle(env));
        return Response.json(result);
      } catch (error) {
        return Response.json({ error: "Queue cycle failed" }, { status: 500 });
      }
    }
    return new Response("Not found", { status: 404 });
  }
};
