import test from "node:test";
import assert from "node:assert/strict";
import { normalizeHttpsHost, hasVerifiedOfficialDomain } from "../lib/platform-official-domain.mjs";

test("normalizes only public HTTPS hostnames without credentials or custom ports", () => {
  assert.equal(normalizeHttpsHost("https://www.Example.com/path"), "www.example.com");
  assert.equal(normalizeHttpsHost("https://example.com./path"), "example.com");
  assert.equal(normalizeHttpsHost("http://example.com"), null);
  assert.equal(normalizeHttpsHost("https://user:pass@example.com"), null);
  assert.equal(normalizeHttpsHost("https://example.com:8443"), null);
  assert.equal(normalizeHttpsHost("https://localhost"), null);
  assert.equal(normalizeHttpsHost("not a url"), null);
});

test("requires an exact, verified, unexpired brand-domain evidence match", () => {
  const rows = [{ website_host: "broker.example", verification_status: "verified", expires_at: null }];
  assert.equal(hasVerifiedOfficialDomain("https://broker.example/home", rows), true);
  assert.equal(hasVerifiedOfficialDomain("https://www.broker.example", rows), false);
  assert.equal(hasVerifiedOfficialDomain("https://attacker.example", rows), false);
  assert.equal(hasVerifiedOfficialDomain("https://broker.example", [{ ...rows[0], verification_status: "pending" }]), false);
  assert.equal(hasVerifiedOfficialDomain("https://broker.example", [{ ...rows[0], expires_at: "2020-01-01T00:00:00.000Z" }]), false);
  assert.equal(hasVerifiedOfficialDomain("http://broker.example", rows), false);
});

test("rejects malformed and expired verification evidence", () => {
  assert.equal(hasVerifiedOfficialDomain("https://broker.example", [{ website_host: "broker.example", verification_status: "verified", expires_at: "invalid" }]), false);
  assert.equal(hasVerifiedOfficialDomain("https://broker.example", null), false);
});
