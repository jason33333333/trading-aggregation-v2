import fs from "node:fs";
import { pathToFileURL } from "node:url";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export function evaluateCollectorHealth({ researchRuns = [], regulatorSources = [], ingestionRuns = [] }, now = Date.now()) {
  const findings = [];
  const age = value => value ? now - Date.parse(value) : Number.POSITIVE_INFINITY;
  const latest = rows => [...rows].sort((a, b) => Date.parse(b.started_at || 0) - Date.parse(a.started_at || 0))[0];

  const latestResearch = latest(researchRuns);
  if (!latestResearch || age(latestResearch.started_at) > 90 * MINUTE) {
    findings.push({ severity: "critical", area: "平台资料研究", message: "最近一次研究任务超过 90 分钟未启动。", evidence: latestResearch?.started_at || "无运行记录" });
  }
  const staleResearch = researchRuns.filter(row => row.status === "running" && age(row.started_at) > 30 * MINUTE);
  for (const row of staleResearch) findings.push({
    severity: "warning", area: "平台资料研究", message: "发现运行超过 30 分钟仍未结束的任务。",
    evidence: `run=${row.id}; started_at=${row.started_at}`
  });
  const failedResearch = researchRuns.filter(row => row.status === "failed");
  if (failedResearch.length >= 2) findings.push({
    severity: "warning", area: "平台资料研究", message: "过去 24 小时出现至少 2 次失败。",
    evidence: failedResearch.slice(0, 5).map(row => `${row.started_at}: ${row.error_summary || "无错误摘要"}`).join("\\n")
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
    evidence: failedIngestion.slice(0, 8).map(row => `${row.source_key_snapshot}: ${row.started_at}: ${row.error_summary || "无错误摘要"}`).join("\\n")
  });

  return {
    findings,
    metrics: {
      researchRuns24h: researchRuns.length,
      researchFailed24h: failedResearch.length,
      researchStaleRunning: staleResearch.length,
      regulatorySources: regulatorSources.length,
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

async function main() {
const baseUrl = process.env.SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!baseUrl || !serviceKey) throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required");
const cutoff = new Date(Date.now() - 24 * HOUR).toISOString();
const [researchRuns, regulatorSources, ingestionRuns] = await Promise.all([
  readRows(baseUrl, serviceKey, "platform_profile_research_runs", {
    select: "id,status,started_at,finished_at,error_summary", started_at: `gte.${cutoff}`, order: "started_at.desc", limit: "250"
  }),
  readRows(baseUrl, serviceKey, "platform_regulatory_sources", {
    select: "source_key,lookup_method,last_scan_status,last_scan_error,last_checked_at,adapter_cursor,adapter_total", order: "source_key.asc", limit: "500"
  }),
  readRows(baseUrl, serviceKey, "ingestion_runs", {
    select: "id,source_key_snapshot,status,started_at,finished_at,error_summary", started_at: `gte.${cutoff}`, order: "started_at.desc", limit: "500"
  })
]);
const report = evaluateCollectorHealth({ researchRuns, regulatorSources, ingestionRuns });
const lines = [
  "# 采集器运行健康审计",
  `检查时间：${new Date().toISOString()}`,
  "",
  "## 运行指标",
  ...Object.entries(report.metrics).map(([key, value]) => `- ${key}: ${value ?? "无"}`),
  "",
  `## 异常项（${report.findings.length}）`,
  ...(report.findings.length ? report.findings.map((item, index) => `${index + 1}. [${item.severity}] **${item.area}**：${item.message}\\n   证据：${item.evidence}`) : ["未发现超过阈值的运行异常。"]),
  "",
  "本审计只读数据库运行记录，不修改来源状态、平台核验状态、候选记录或资讯发布状态。"
];
const markdown = lines.join("\\n");
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown + "\\n");
if (process.env.GITHUB_OUTPUT) {
  fs.appendFileSync(process.env.GITHUB_OUTPUT, `findings_count=${report.findings.length}\\n`);
  fs.appendFileSync(process.env.GITHUB_OUTPUT, `report<<REPORT\\n${markdown}\\nREPORT\\n`);
}
console.log(markdown);

}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}
