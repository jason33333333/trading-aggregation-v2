import test from "node:test";
import assert from "node:assert/strict";
import { evaluateCollectorHealth } from "../scripts/collector-runtime-audit.mjs";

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

test("stale running tasks, old regulator failures, stalled cursors and stale news collection are detected", () => {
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
