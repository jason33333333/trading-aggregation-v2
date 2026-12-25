import test from "node:test";
import assert from "node:assert/strict";
import { buildAsicCandidateRows } from "../scripts/asic-registry-ingest.mjs";

test("ASIC discovery rows retain official evidence and are never auto-published", () => {
  const rows = buildAsicCandidateRows([{
    candidate_name: "Example Markets Pty Ltd",
    legal_entity_name: "Example Markets Pty Ltd",
    registration_number: "123456",
    licence_date: "01/01/2020",
    platform_name: null,
    permitted_activities: "Derivatives; foreign exchange",
    evidence_quote: "ASIC AFS Licence Register snapshot | AFS licence number: 123456",
    evidence_url: "https://data.gov.au/data/dataset/ab7eddce-84df-4098-bc8f-500d0d9776d1/resource/example/download/afs.tsv",
  }], {
    source_key: "AU_ASIC_PRO_REGISTERS",
    regulator_name: "澳大利亚证券与投资委员会",
    jurisdiction: "澳大利亚",
  }, "2026-12-18T00:00:00.000Z");

  assert.equal(rows.length, 1);
  assert.equal(rows[0].source_key, "AU_ASIC_PRO_REGISTERS");
  assert.equal(rows[0].candidate_name, "Example Markets Pty Ltd");
  assert.match(rows[0].source_url, /^https:\/\/data\.gov\.au\//);
  assert.equal(rows[0].last_seen_at, "2026-12-18T00:00:00.000Z");
  assert.equal("published" in rows[0], false);
  assert.equal("verification_status" in rows[0], false);
});


test("official ASIC GET retries transient HTTP failures and then succeeds", async () => {
  const statuses = [503, 503, 200];
  const delays = [];
  let calls = 0;
  let cancelledBodies = 0;
  const { fetchOfficialWithRetry } = await import("../scripts/asic-registry-ingest.mjs");
  const response = await fetchOfficialWithRetry("https://data.gov.au/example", {}, 1000, {
    fetchImpl: async () => {
      calls += 1;
      return {
        status: statuses.shift(),
        headers: { get: () => null },
        body: { cancel: async () => { cancelledBodies += 1; } },
      };
    },
    sleep: async ms => delays.push(ms),
  });
  assert.equal(response.status, 200);
  assert.equal(calls, 3);
  assert.equal(cancelledBodies, 2);
  assert.deepEqual(delays, [1000, 3000]);
});

test("official ASIC GET does not retry permanent client errors", async () => {
  let calls = 0;
  const { fetchOfficialWithRetry } = await import("../scripts/asic-registry-ingest.mjs");
  const response = await fetchOfficialWithRetry("https://data.gov.au/example", {}, 1000, {
    fetchImpl: async () => {
      calls += 1;
      return { status: 404, headers: { get: () => null } };
    },
    sleep: async () => assert.fail("permanent 404 must not be retried"),
  });
  assert.equal(response.status, 404);
  assert.equal(calls, 1);
});

test("official ASIC GET caps Retry-After and retries network exceptions", async () => {
  const delays = [];
  let calls = 0;
  const { fetchOfficialWithRetry, isRetryableOfficialHttpStatus } = await import("../scripts/asic-registry-ingest.mjs");
  assert.equal(isRetryableOfficialHttpStatus(429), true);
  assert.equal(isRetryableOfficialHttpStatus(503), true);
  assert.equal(isRetryableOfficialHttpStatus(404), false);
  const response = await fetchOfficialWithRetry("https://data.gov.au/example", {}, 1000, {
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) throw new Error("temporary network failure");
      if (calls === 2) {
        return { status: 429, headers: { get: name => name === "retry-after" ? "60" : null } };
      }
      return { status: 200, headers: { get: () => null } };
    },
    sleep: async ms => delays.push(ms),
  });
  assert.equal(response.status, 200);
  assert.equal(calls, 3);
  assert.deepEqual(delays, [1000, 10000]);
});


test("ASIC retry continues when best-effort response-body cancellation fails", async () => {
  let calls = 0;
  const { fetchOfficialWithRetry } = await import("../scripts/asic-registry-ingest.mjs");
  const response = await fetchOfficialWithRetry("https://data.gov.au/example", {}, 1000, {
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) return { status: 503, headers: { get: () => null }, body: { cancel: async () => { throw new Error("cancel failed"); } } };
      return { status: 200, headers: { get: () => null } };
    },
    sleep: async () => {},
  });
  assert.equal(response.status, 200);
  assert.equal(calls, 2);
});
