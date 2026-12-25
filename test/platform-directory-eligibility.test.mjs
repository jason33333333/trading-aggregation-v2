import test from "node:test";
import assert from "node:assert/strict";
import { isPublicPlatformDirectoryEntry } from "../lib/platform-directory-eligibility.mjs";

test("market-classified platform with an official HTTPS website can enter the directory", () => {
  assert.equal(isPublicPlatformDirectoryEntry({
    category: "forex",
    website_url: "https://broker.example/"
  }), true);
});

test("legal-entity-only and unclassified records stay out of the retail platform directory", () => {
  assert.equal(isPublicPlatformDirectoryEntry({ category: "other", website_url: null }), false);
  assert.equal(isPublicPlatformDirectoryEntry({ category: "other", website_url: "https://bank.example/" }), false);
  assert.equal(isPublicPlatformDirectoryEntry({ category: null, website_url: "https://broker.example/" }), false);
});

test("directory entries require a valid HTTPS website without embedded credentials", () => {
  for (const website_url of [null, "", "http://broker.example/", "not a URL", "https://user:password@broker.example/"]) {
    assert.equal(isPublicPlatformDirectoryEntry({ category: "stocks", website_url }), false);
  }
});

test("supported market categories remain eligible", () => {
  for (const category of ["forex", "gold", "stocks", "futures", "crypto", "indices", "commodities", "bonds", "options", "funds"]) {
    assert.equal(isPublicPlatformDirectoryEntry({ category, website_url: "https://platform.example/" }), true, category);
  }
});
