import test from "node:test";
import assert from "node:assert/strict";
import { evaluateCollectorHealth, selectAbandonedResearchRuns } from "../scripts/collector-runtime-audit.mjs";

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

test("abandoned research run records are grouped into one actionable finding", () => {\n  const abandoned = Array.from({ length: 67 }, (_, i) => ({ id: `r${i}`, status: "failed", started_at: "2026-12-10T03:00:00Z", error_summary: "Watchdog: stale run record closed." }));\n  const result = evaluateCollectorHealth({ researchRuns: abandoned, abandonedResearchRuns: abandoned, regulatorSources: [], ingestionRuns: [] }, now);\n  assert.equal(result.findings.filter(x => x.area === "平台资料研究").length, 1);\n  assert.equal(result.metrics.researchAbandonedRuns, 67);\n});\n\ntest("stale running tasks, old regulator failures, stalled cursors and stale news collection are detected", () => {
  const result = evaluateCollectorHealth({
    researchRuns: [{ id: "r1", status: "running", started_at: "2026-12-11T03:00:00Z" }],
    regulatorSources: [
      { source_key: "ESMA", lookup_method: "esma_solr_m2m", last_scan_status: "failed", last_scan_error: "HTTP 503", last_checked_at: "2026-12-11T02:00:00Z", adapter_cursor: 0, adapter_total: 0 },
      { source_key: "REGAFI", lookup_method: "regafi_explore_api_v2_1", last_scan_status: "success", last_checked_at: "2026-12-11T01:00:00Z", adapter_cursor: 50, adapter_total: 500 }
    ],
    ingestionRuns: []
  }, now);
  assert.ok(result.findings.some(x => x.message.includes("运行超过 30 分钟")));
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
