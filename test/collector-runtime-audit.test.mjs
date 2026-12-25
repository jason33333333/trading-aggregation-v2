import test from "node:test";
import assert from "node:assert/strict";
import { evaluateCollectorHealth, selectAbandonedResearchRuns, summarizeResearchFailureCategories } from "../scripts/collector-runtime-audit.mjs";

const now = Date.parse("2026-12-11T04:00:00Z");
const fresh = "2026-12-11T03:50:00Z";

test("healthy recent runs and a successful zero-insert news run do not create false alarms", () => {
  const result = evaluateCollectorHealth({
    researchRuns: [{ id: "r1", status: "succeeded", started_at: fresh }],
    regulatorSources: [{ source_key: "A", last_scan_status: "success", last_checked_at: fresh, adapter_cursor: 0, adapter_total: 0 }],
    ingestionRuns: [{ id: "n1", source_key_snapshot: "SEC", status: "succeeded", started_at: fresh, fetched_count: 5, inserted_count: 0 }]
  }, now);
  assert.equal(result.findings.length, 0);
});

test("abandoned research run records are grouped into one actionable finding", () => {
  const abandoned = Array.from({ length: 67 }, (_, i) => ({
    id: `r${i}`, status: "failed", started_at: "2026-12-10T03:00:00Z",
    error_summary: "Watchdog: stale run record closed."
  }));
  const result = evaluateCollectorHealth({
    researchRuns: [{ id: "latest", status: "succeeded", started_at: fresh }, ...abandoned], abandonedResearchRuns: abandoned, regulatorSources: [], ingestionRuns: []
  }, now);
  assert.equal(result.findings.filter(x => x.area === "平台资料研究").length, 1);
  assert.equal(result.metrics.researchAbandonedRuns, 67);
});

test("old regulator failures, stalled cursors and stale news collection are detected", () => {
  const result = evaluateCollectorHealth({
    researchRuns: [{ id: "r1", status: "succeeded", started_at: fresh }],
    regulatorSources: [
      { source_key: "ESMA", lookup_method: "esma_solr_m2m", last_scan_status: "failed", last_scan_error: "HTTP 503", last_checked_at: "2026-12-11T02:00:00Z", adapter_cursor: 0, adapter_total: 0 },
      { source_key: "REGAFI", lookup_method: "regafi_explore_api_v2_1", last_scan_status: "success", last_checked_at: "2026-12-11T01:00:00Z", adapter_cursor: 50, adapter_total: 500 }
    ],
    ingestionRuns: []
  }, now);
  assert.ok(result.findings.some(x => x.evidence.includes("ESMA")));
  assert.ok(result.findings.some(x => x.evidence.includes("REGAFI")));
  assert.ok(result.findings.some(x => x.area === "金融资讯采集"));
});

test("one isolated news failure and a partial research run are not automatically escalated", () => {
  const result = evaluateCollectorHealth({
    researchRuns: [{ id: "r1", status: "partial", started_at: fresh }],
    regulatorSources: [],
    ingestionRuns: [{ id: "n1", status: "failed", source_key_snapshot: "FCA", started_at: fresh }]
  }, now);
  assert.equal(result.findings.length, 0);
});

test("watchdog selects only running records older than 45 minutes without a finish timestamp", () => {
  const rows = [
    { id: "old", status: "running", started_at: "2026-12-11T03:00:00Z", finished_at: null },
    { id: "recent", status: "running", started_at: "2026-12-11T03:30:00Z", finished_at: null },
    { id: "finished", status: "running", started_at: "2026-12-11T02:00:00Z", finished_at: "2026-12-11T02:01:00Z" },
    { id: "failed", status: "failed", started_at: "2026-12-11T02:00:00Z", finished_at: null }
  ];
  assert.deepEqual(selectAbandonedResearchRuns(rows, now).map(row => row.id), ["old"]);
});


test("research failures are grouped by normalized reason and report the most frequent causes", () => {
  const rows = [
    { error_summary: "Stale run recovery: run 123e4567-e89b-12d3-a456-426614174000 exceeded budget at 2026-12-18T01:00:00.000Z" },
    { error_summary: "Stale run recovery: run 123e4567-e89b-12d3-a456-426614174001 exceeded budget at 2026-12-18T02:00:00.000Z" },
    { error_summary: "HTTP 503 from registry endpoint" },
  ];
  const categories = summarizeResearchFailureCategories(rows);
  assert.equal(categories.length, 2);
  assert.equal(categories[0].count, 2);
  assert.match(categories[0].reason, /<id>/);
  assert.match(categories[0].reason, /<timestamp>/);
  assert.equal(categories[1].reason, "HTTP 503 from registry endpoint");
});

test("research failure audit exposes category count and grouped evidence", () => {
  const result = evaluateCollectorHealth({
    researchRuns: [
      { id: "r1", status: "failed", started_at: fresh, error_summary: "HTTP 503" },
      { id: "r2", status: "failed", started_at: fresh, error_summary: "HTTP 503" },
      { id: "r3", status: "failed", started_at: fresh, error_summary: "Timeout" },
    ],
    regulatorSources: [],
    ingestionRuns: [],
  }, now);
  const finding = result.findings.find(item => item.area === "平台资料研究");
  assert.equal(result.metrics.researchFailed24h, 3);
  assert.equal(result.metrics.researchFailureCategories24h, 2);
  assert.match(finding.evidence, /次数 2: HTTP 503/);
  assert.match(finding.evidence, /次数 1: Timeout/);
});


test("stale-run recovery is counted separately from source failures and manual-only sources are explicit", () => {
  const result = evaluateCollectorHealth({
    researchRuns: [
      { id: "stale-1", status: "failed", started_at: fresh, error_summary: "Stale run recovery: exceeded 12-minute execution budget." },
      { id: "stale-2", status: "failed", started_at: fresh, error_summary: "Stale run recovery: exceeded 12-minute execution budget." },
      { id: "source-failure-1", status: "failed", started_at: fresh, error_summary: "HTTP 503 from registry endpoint" },
      { id: "source-failure-2", status: "failed", started_at: fresh, error_summary: "HTTP 503 from registry endpoint" }
    ],
    regulatorSources: [
      { source_key: "MANUAL_A", lookup_method: "manual_verification_required", last_scan_status: "never_scanned", last_checked_at: fresh },
      { source_key: "MANUAL_B", lookup_method: "manual_verification_required", last_scan_status: "never_scanned", last_checked_at: fresh },
      { source_key: "AUTO_A", lookup_method: "official_api", last_scan_status: "success", last_checked_at: fresh }
    ],
    ingestionRuns: [{ id: "n1", status: "succeeded", started_at: fresh }]
  }, now);
  assert.equal(result.metrics.researchStaleRecovery24h, 2);
  assert.equal(result.metrics.researchFailed24h, 2);
  assert.equal(result.metrics.researchFailureCategories24h, 1);
  assert.equal(result.metrics.regulatoryManualVerificationRequired, 2);
  assert.equal(result.metrics.regulatoryAutomatedSources, 1);
  assert.ok(result.findings.some(item => item.message.includes("2 次任务被 12 分钟 stale-run recovery")));
  const failureFinding = result.findings.find(item => item.message.includes("过去 24 小时出现 2 次失败"));
  assert.match(failureFinding.evidence, /HTTP 503/);
});
