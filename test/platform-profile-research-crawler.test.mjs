import test from "node:test";
import assert from "node:assert/strict";
import { extractCandidatePages, isOfficialHost, classifyPage } from "../workers/platform-profile-research-crawler/index.mjs";

test("only follows HTTPS links on official host and subdomains",()=>{
 const html='<a href="/regulation">Regulation</a><a href="https://support.example.com/fees">Fees</a><a href="https://other.example.net/license">License</a><a href="http://example.com/about">About</a>';
 const found=extractCandidatePages(html,"https://example.com/","example.com");
 assert.deepEqual(found.map(x=>x.url),["https://example.com/regulation","https://support.example.com/fees"]);
});
test("candidate pages are deduplicated and bounded",()=>{
 const html=Array.from({length:20},(_,i)=>'<a href="/fees-'+i+'">Fees and pricing</a>').join("");
 assert.equal(extractCandidatePages(html,"https://example.com/","example.com").length,5);
});
test("rejects lookalike hosts and unsafe URL forms",()=>{
 assert.equal(isOfficialHost("evil-example.com","example.com"),false);
 assert.equal(isOfficialHost("sub.example.com","example.com"),true);
});
test("classifies research leads without asserting verification",()=>{
 assert.equal(classifyPage("https://example.com/regulation","License"),"regulation");
 assert.equal(classifyPage("https://example.com/pricing","Fees"),"fees");
 assert.equal(classifyPage("https://example.com/funding","Withdrawals"),"withdrawal");
});

test("health endpoint reports crawler identity without database access",async()=>{
 const {default:worker}=await import("../workers/platform-profile-research-crawler/index.mjs");
 const response=await worker.fetch(new Request("https://crawler.example/health"),{});
 assert.equal(response.status,200);
 assert.deepEqual(await response.json(),{ok:true,worker:"platform-profile-research-crawler"});
});
test("manual run endpoint rejects requests without the trigger secret",async()=>{
 const {default:worker}=await import("../workers/platform-profile-research-crawler/index.mjs");
 const response=await worker.fetch(new Request("https://crawler.example/run",{method:"POST"}),{});
 assert.equal(response.status,401);
});
