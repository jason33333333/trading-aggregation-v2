import fs from "node:fs";
import { pathToFileURL } from "node:url";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const RESEARCH_RUN_TIMEOUT_MS = 45 * MINUTE;

export function selectAbandonedResearchRuns(rows = [], now = Date.now()) {
  return rows.filter(row => row.status === "running" && !row.finished_at && now - Date.parse(row.started_at) > RESEARCH_RUN_TIMEOUT_MS);
}

export function summarizeResearchFailureCategories(rows = [], limit = 5) {
  const categories = new Map();
  for (const row of rows) {
    const raw = String(row.error_summary || "无错误摘要").trim();
    const reason = raw
      .replace(/\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi, "<id>")
      .replace(/\b20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})\b/g, "<timestamp>")
      .replace(/\s+/g, " ")
      .slice(0, 240);
    categories.set(reason, (categories.get(reason) || 0) + 1);
  }
  return [...categories.entries()]
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason))
    .slice(0, limit);
}

export function evaluateCollectorHealth({ researchRuns = [], abandonedResearchRuns = [], regulatorSources = [], ingestionRuns = [] }, now = Date.now()) {
  const findings = [];
  const age = value => value ? now - Date.parse(value) : Number.POSITIVE_INFINITY;
  const latest = rows => [...rows].sort((a, b) => Date.parse(b.started_at || 0) - Date.parse(a.started_at || 0))[0];

  const latestResearch = latest(researchRuns);
  if (!latestResearch || age(latestResearch.started_at) > 90 * MINUTE) {
    findings.push({ severity: "critical", area: "平台资料研究", message: "最近一次研究任务超过 90 分钟未启动。", evidence: latestResearch?.started_at || "无运行记录" });
  }
  if (abandonedResearchRuns.length) findings.push({
    severity: "warning", area: "平台资料研究",
    message: `已将 ${abandonedResearchRuns.length} 条超过 45 分钟且没有结束时间的遗留运行记录标记为失败；这说明任务未正常完成记录，但不单独证明 Worker 的具体中断原因。`,
    evidence: abandonedResearchRuns.slice(0, 8).map(row => `run=${row.id}; started_at=${row.started_at}`).join("\n")
  });
  const staleRecoveryRuns = researchRuns.filter(row =>
    row.status === "failed" && String(row.error_summary || "").startsWith("Stale run recovery:")
  );
  const failedResearch = researchRuns.filter(row =>
    row.status === "failed" &&
    !String(row.error_summary || "").startsWith("Watchdog:") &&
    !String(row.error_summary || "").startsWith("Stale run recovery:")
  );
  if (staleRecoveryRuns.length) findings.push({
    severity: "warning", area: "平台资料研究",
    message: `过去 24 小时有 ${staleRecoveryRuns.length} 次任务被 12 分钟 stale-run recovery 标记失败；这是执行未正常结束的独立指标，不应与来源 HTTP/API 失败混为一类。`,
    evidence: summarizeResearchFailureCategories(staleRecoveryRuns, 3).map(item => `次数 ${item.count}: ${item.reason}`).join("\\n")
  });
  const allResearchFailureCategories = summarizeResearchFailureCategories(failedResearch, Number.POSITIVE_INFINITY);
  const researchFailureCategories = allResearchFailureCategories.slice(0, 5);
  if (failedResearch.length >= 2) findings.push({
    severity: "warning", area: "平台资料研究",
    message: `过去 24 小时出现 ${failedResearch.length} 次失败，归并为 ${allResearchFailureCategories.length} 类错误摘要；以下列出主要原因，需结合 Worker 原始日志确认根因。`,
    evidence: researchFailureCategories.map(item => `次数 ${item.count}: ${item.reason}`).join("\n") +
      (allResearchFailureCategories.length > 5 ? "\n（仅展示前 5 类）" : "")
  });

  const staleRegulators = regulatorSources.filter(row =>
    row.last_scan_status === "failed" && age(row.last_checked_at) > HOUR
  );
  for (const row of staleRegulators) findings.push({
    severity: "warning", area: "官方监管来源",
    message: "来源最近一次扫描失败，且已超过 1 小时冷却期，仍需重试或人工检查。",
    evidence: `${row.source_key}; method=${row.lookup_method}; last_checked_at=${row.last_checked_at}; error=${row.last_scan_error || "无错误摘要"}`
  });
  const stalledAdapters = regulatorSources.filter(row => {
    const cursor = Number(row.adapter_cursor || 0), total = Number(row.adapter_total || 0);
    const resumable = total > 0 && cursor < total;
    const bafinContinuation = row.lookup_method === "bafin_company_database" && cursor > 0;
    return (resumable || bafinContinuation) && age(row.last_checked_at) > 2 * HOUR;
  });
  for (const row of stalledAdapters) findings.push({
    severity: "warning", area: "官方监管来源",
    message: "存在分页/续扫任务，但最近推进记录已超过 2 小时。",
    evidence: `${row.source_key}; cursor=${row.adapter_cursor}; total=${row.adapter_total}; last_checked_at=${row.last_checked_at}`
  });

  const latestIngestion = latest(ingestionRuns);
  if (!latestIngestion || age(latestIngestion.started_at) > 2 * HOUR) findings.push({
    severity: "critical", area: "金融资讯采集",
    message: "最近一次资讯采集超过 2 小时未启动。",
    evidence: latestIngestion?.started_at || "无运行记录"
  });
  const failedIngestion = ingestionRuns.filter(row => row.status === "failed");
  if (failedIngestion.length >= 5) findings.push({
    severity: "warning", area: "金融资讯采集",
    message: "过去 24 小时累计失败达到 5 次；需检查来源级失败分布。",
    evidence: failedIngestion.slice(0, 8).map(row => `${row.source_key_snapshot}: ${row.started_at}: ${row.error_summary || "无错误摘要"}`).join("\n")
  });

  return {
    findings,
    metrics: {
      researchRuns24h: researchRuns.length,
      researchFailed24h: failedResearch.length,
      researchFailureCategories24h: allResearchFailureCategories.length,
      researchStaleRecovery24h: staleRecoveryRuns.length,
      researchStaleRunning: researchRuns.filter(row => row.status === "running" && age(row.started_at) > RESEARCH_RUN_TIMEOUT_MS).length,
      researchAbandonedRuns: abandonedResearchRuns.length,
      regulatorySources: regulatorSources.length,
      regulatoryAutomatedSources: regulatorSources.filter(row => row.lookup_method !== "manual_verification_required").length,
      regulatoryManualVerificationRequired: regulatorSources.filter(row => row.lookup_method === "manual_verification_required").length,
      regulatoryFailedOverCooldown: staleRegulators.length,
      regulatoryStalledAdapters: stalledAdapters.length,
      newsRuns24h: ingestionRuns.length,
      newsFailed24h: failedIngestion.length,
      latestResearchAt: latestResearch?.started_at || null,
      latestNewsIngestionAt: latestIngestion?.started_at || null
    }
  };
}

async function readRows(baseUrl, serviceKey, table, query) {
  const url = new URL(`/rest/v1/${table}`, baseUrl);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  const response = await fetch(url, {
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, Accept: "application/json" },
    signal: AbortSignal.timeout(20_000)
  });
  if (!response.ok) throw new Error(`Supabase read ${table} failed: HTTP ${response.status} ${(await response.text()).slice(0, 300)}`);
  const rows = await response.json();
  if (!Array.isArray(rows)) throw new Error(`Supabase read ${table} returned a non-array payload`);
  return rows;
}

async function markAbandonedResearchRuns(baseUrl, serviceKey, rows, now = Date.now()) {
  const abandoned = selectAbandonedResearchRuns(rows, now);
  const completed = [];
  for (let offset = 0; offset < abandoned.length; offset += 4) {
    const batch = abandoned.slice(offset, offset + 4);
    const results = await Promise.all(batch.map(async row => {
      const url = new URL(`/rest/v1/platform_profile_research_runs`, baseUrl);
      url.searchParams.set("id", `eq.${row.id}`);
      url.searchParams.set("status", "eq.running");
      url.searchParams.set("finished_at", "is.null");
      const finishedAt = new Date(now).toISOString();
      const response = await fetch(url, {
        method: "PATCH",
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          "Content-Type": "application/json",
          Prefer: "return=representation"
        },
        body: JSON.stringify({
          status: "failed",
          finished_at: finishedAt,
          duration_ms: Math.max(0, Math.floor(now - Date.parse(row.started_at))),
          error_summary: "Watchdog: marked abandoned after 45 minutes without a completion timestamp; inspect Worker execution logs for the original interruption."
        }),
        signal: AbortSignal.timeout(20_000)
      });
      if (!response.ok) throw new Error(`Supabase watchdog update failed for ${row.id}: HTTP ${response.status} ${(await response.text()).slice(0, 300)}`);
      const changed = await response.json();
      return Array.isArray(changed) && changed.length ? { ...row, status: "failed", finished_at: finishedAt, error_summary: "Watchdog: marked abandoned after 45 minutes without a completion timestamp; inspect Worker execution logs for the original interruption." } : null;
    }));
    completed.push(...results.filter(Boolean));
  }
  return completed;
}

async function main() {
const baseUrl = process.env.SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!baseUrl || !serviceKey) throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required");
const cutoff = new Date(Date.now() - 24 * HOUR).toISOString();
const [researchRuns, runningResearchRuns, regulatorSources, ingestionRuns] = await Promise.all([
  readRows(baseUrl, serviceKey, "platform_profile_research_runs", {
    select: "id,status,started_at,finished_at,error_summary", started_at: `gte.${cutoff}`, order: "started_at.desc", limit: "250"
  }),
  readRows(baseUrl, serviceKey, "platform_profile_research_runs", {
    select: "id,status,started_at,finished_at,error_summary", status: "eq.running", finished_at: "is.null", order: "started_at.asc", limit: "500"
  }),
  readRows(baseUrl, serviceKey, "platform_regulatory_sources", {
    select: "source_key,lookup_method,last_scan_status,last_scan_error,last_checked_at,adapter_cursor,adapter_total", order: "source_key.asc", limit: "500"
  }),
  readRows(baseUrl, serviceKey, "ingestion_runs", {
    select: "id,source_key_snapshot,status,started_at,finished_at,error_summary", started_at: `gte.${cutoff}`, order: "started_at.desc", limit: "500"
  })
]);
const abandonedResearchRuns = await markAbandonedResearchRuns(baseUrl, serviceKey, runningResearchRuns);
const abandonedIds = new Set(abandonedResearchRuns.map(row => row.id));
const normalizedResearchRuns = researchRuns.map(row => abandonedIds.has(row.id)
  ? { ...row, status: "failed", error_summary: "Watchdog: stale run record closed after 45 minutes without completion." }
  : row);
const report = evaluateCollectorHealth({ researchRuns: normalizedResearchRuns, abandonedResearchRuns, regulatorSources, ingestionRuns });
const lines = [
  "# 采集器运行健康审计",
  `检查时间：${new Date().toISOString()}`,
  "",
  "## 运行指标",
  ...Object.entries(report.metrics).map(([key, value]) => `- ${key}: ${value ?? "无"}`),
  "",
  `## 异常项（${report.findings.length}）`,
  ...(report.findings.length ? report.findings.map((item, index) => `${index + 1}. [${item.severity}] **${item.area}**：${item.message}\n   证据：${item.evidence}`) : ["未发现超过阈值的运行异常。"]),
  "",
  "本审计只读检查采集状态；仅将超过 45 分钟且仍为 running、没有 finished_at 的平台研究遗留运行记录关闭为 failed。不会修改监管来源、平台核验状态、候选记录或资讯发布状态。"
];
const markdown = lines.join("\n");
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown + "\n");
if (process.env.GITHUB_OUTPUT) {
  fs.appendFileSync(process.env.GITHUB_OUTPUT, `findings_count=${report.findings.length}\n`);
  fs.appendFileSync(process.env.GITHUB_OUTPUT, `report<<REPORT\n${markdown}\nREPORT\n`);
}
console.log(markdown);

}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}
