import test from "node:test";
import { getAsicOfficialDownloadCandidates, parseAsicAfsLicenseeTsv, parseMasFidDirectoryListing, chunkArray, parseAfmInvestmentFirmsXml, shouldScanRegulatorSourceInWorker, runScheduledResearch } from "../workers/platform-profile-research-crawler/index.mjs";
import assert from "node:assert/strict";
import { runWithWorkerAudit } from "../lib/audit/worker.mjs";
import { extractCandidatePages, isOfficialHost, classifyPage, normalizeRegulatoryLeads, isUsableGenericRegisterScan, shouldPublishDiscoveredPlatform, selectEvidenceValidatedRegulatoryCandidate, OFFICIAL_HTML_ACCEPT_HEADER, officialRequestHeaders, getOfficialPageTimeoutMs, isNonHtmlResponse, shouldRetryOfficialRegisterStatus, classifyPlatformScanError } from "../workers/platform-profile-research-crawler/index.mjs";

test("MAS FID parser extracts only official capital-markets securities licensee candidates", () => {
  const html = `
    <p>219 result(s)</p>
    <div><a href="/fid/institution/detail/2032-360-ONE-CAPITAL-PTE-LTD">360 ONE CAPITAL PTE. LTD.</a>
      <ul><li>Capital Markets Services Licensee</li><li>Exempt Financial Adviser</li></ul></div>
    <div><a href="/fid/institution/detail/2033-ABN-AMRO-CLEARING-SINGAPORE-PTE-LTD">ABN AMRO Clearing Singapore Pte Ltd</a>
      <ul><li>Capital Markets Services Licensee</li><li>Recognised Market Operator</li></ul></div>
    <div><a href="/fid/institution/detail/2034-ADVISORY-ONLY-PTE-LTD">Advisory Only Pte Ltd</a>
      <ul><li>Exempt Financial Adviser</li></ul></div>
    <a href="?page=25">25</a>
  `;
  const parsed = parseMasFidDirectoryListing(
    html,
    "https://eservices.mas.gov.sg/fid/institution?activity=Dealing+In+Capital+Markets+Products&category=Capital+Markets+Services+Licensee&sector=Capital+Markets&subactivity=Securities&page=1"
  );
  assert.equal(parsed.total, 219);
  assert.equal(parsed.page_count, 25);
  assert.equal(parsed.candidates.length, 2);
  assert.equal(parsed.candidates[0].candidate_name, "360 ONE CAPITAL PTE. LTD.");
  assert.equal(parsed.candidates[0].registration_number, "MAS FID ID: 2032");
  assert.match(parsed.candidates[0].permitted_activities, /Securities/);
  assert.equal(parsed.candidates[1].candidate_name, "ABN AMRO Clearing Singapore Pte Ltd");
  assert.ok(parsed.candidates[1].evidence_url.includes("https://eservices.mas.gov.sg/fid/institution/detail/"));
  assert.throws(() => parseMasFidDirectoryListing(html, "https://evil.example/fid/institution"), /official Financial Institutions Directory/);
});

test("official register fetch timeouts are longer only for the exact CySEC official domain", () => {
  assert.equal(getOfficialPageTimeoutMs("https://www.cysec.gov.cy/en-GB/entities/investment-firms/"), 20_000);
  assert.equal(getOfficialPageTimeoutMs("https://support.cysec.gov.cy/register"), 20_000);
  assert.equal(getOfficialPageTimeoutMs("https://evilcysec.gov.cy/register"), 8_000);
  assert.equal(getOfficialPageTimeoutMs("https://example.com/register"), 8_000);
});

test("only active ESMA MiFID entries with explicit active investment permissions can publish as unclassified entities", () => {
  const evidence = "Legal entity: Example Markets Ltd | Status: Active | Active authorised activities: Reception and transmission of orders; Execution of orders";
  assert.equal(shouldPublishDiscoveredPlatform("Reception and transmission of orders; Execution of orders", {
    sourceKey: "esma_solr_m2m", evidenceQuote: evidence
  }), true);
  assert.equal(shouldPublishDiscoveredPlatform("Reception and transmission of orders", {
    sourceKey: "esma_solr_m2m", evidenceQuote: "Legal entity: Example Markets Ltd | Status: Suspended | Active authorised activities: Reception and transmission of orders"
  }), false);
  assert.equal(shouldPublishDiscoveredPlatform("Reception and transmission of orders", {
    sourceKey: "manual_verification_required", evidenceQuote: evidence
  }), false);
  assert.equal(shouldPublishDiscoveredPlatform("General investment advice", {
    sourceKey: "esma_solr_m2m", evidenceQuote: evidence
  }), false);
});

test("platform scan fallback URLs stay on the platform's official HTTPS domain", async () => {
 const {getOfficialFallbackSourceUrls}=await import("../workers/platform-profile-research-crawler/index.mjs");
 assert.deepEqual(getOfficialFallbackSourceUrls([
  "https://www.coinbase.com/legal/licenses",
  "https://investor.coinbase.com/files/report.pdf",
  "https://sec.gov/Archives/edgar/data/example.htm",
  "http://www.coinbase.com/about",
  "https://evilcoinbase.com/legal",
  "https://www.coinbase.com/legal/licenses#section",
  "https://user:pass@www.coinbase.com/legal"
 ],"www.coinbase.com",4),[
  "https://www.coinbase.com/legal/licenses",
  "https://investor.coinbase.com/files/report.pdf"
 ]);
 assert.deepEqual(getOfficialFallbackSourceUrls([
  "https://cdn-main.plus500.com/en/tradingacademy/faq/regulators/islicencedorauthorisedandregulated",
  "https://financialservices.plus500.com/about-us/"
 ],"www.plus500.com",4),[
  "https://cdn-main.plus500.com/en/tradingacademy/faq/regulators/islicencedorauthorisedandregulated",
  "https://financialservices.plus500.com/about-us/"
 ]);
});

test("official register requests accept HTML, PDF and JSON representations", () => {
  assert.match(OFFICIAL_HTML_ACCEPT_HEADER, /text\/html/);
  assert.match(OFFICIAL_HTML_ACCEPT_HEADER, /application\/pdf/);
  assert.match(OFFICIAL_HTML_ACCEPT_HEADER, /application\/json/);
  const headers = officialRequestHeaders("https://legal.oanda.com/oc/api_license_agreement_oc/en");
  assert.equal(headers.Accept, OFFICIAL_HTML_ACCEPT_HEADER);
});

test("official regulator retries include transient Cloudflare origin errors but remain bounded", () => {
  assert.equal(shouldRetryOfficialRegisterStatus(521), true);
  assert.equal(shouldRetryOfficialRegisterStatus(503), true);
  assert.equal(shouldRetryOfficialRegisterStatus(429), true);
  assert.equal(shouldRetryOfficialRegisterStatus(404), false);
  assert.equal(shouldRetryOfficialRegisterStatus(403), false);
  assert.equal(shouldRetryOfficialRegisterStatus(200), false);
});

test("official crawler skips non-HTML success responses and HTTP 406 without counting them as fetch failures", () => {
  assert.equal(isNonHtmlResponse(200, "application/pdf"), true);
  assert.equal(isNonHtmlResponse(200, "application/json"), true);
  assert.equal(isNonHtmlResponse(200, "text/html; charset=utf-8"), false);
  assert.equal(isNonHtmlResponse(406, "text/html"), true);
  assert.equal(isNonHtmlResponse(503, "text/html"), false);
});

test("oversized HTML is truncated at the byte safety cap and marked partial",async()=>{
 const {readBoundedHtmlBody}=await import("../workers/platform-profile-research-crawler/index.mjs");
 let cancelled=false;
 const stream=new ReadableStream({
  start(controller){
   controller.enqueue(new TextEncoder().encode("abcdef"));
   controller.enqueue(new TextEncoder().encode("ghijkl"));
  },
  cancel(){cancelled=true;}
 });
 const result=await readBoundedHtmlBody(new Response(stream),8);
 assert.equal(result.html,"abcdefgh");
 assert.equal(result.bytesRead,8);
 assert.equal(result.truncated,true);
 assert.equal(cancelled,true);
});

test("HTML within the safety cap remains complete",async()=>{
 const {readBoundedHtmlBody}=await import("../workers/platform-profile-research-crawler/index.mjs");
 const result=await readBoundedHtmlBody(new Response("complete"),32);
 assert.equal(result.html,"complete");
 assert.equal(result.bytesRead,8);
 assert.equal(result.truncated,false);
});

test("research crawler operations fail with a bounded timeout and clear their timer", async () => {
 const {withTimeout}=await import("../workers/platform-profile-research-crawler/index.mjs");
 await assert.rejects(withTimeout(new Promise(()=>{}),5,"fixture source"),/fixture source timed out after 5ms/);
 assert.equal(await withTimeout(Promise.resolve("ok"),50,"fixture source"),"ok");
});

test("ASIC total fetch cancellation propagates to per-request signals", () => {
 const totalController = new AbortController();
 const metadataController = new AbortController();
 const combined = AbortSignal.any([totalController.signal, metadataController.signal]);
 totalController.abort(new Error("ASIC total fetch deadline"));
 assert.equal(combined.aborted, true);
});

test("HTML byte limits allow larger official platform homepages while remaining bounded",async()=>{
 const {getHtmlByteLimit}=await import("../workers/platform-profile-research-crawler/index.mjs");
 assert.equal(getHtmlByteLimit("www.kraken.com"),2_000_000);
 assert.equal(getHtmlByteLimit("www.cysec.gov.cy"),5_000_000);
 assert.equal(getHtmlByteLimit("evilcysec.gov.cy"),2_000_000);
});

test("only follows HTTPS links on official host and subdomains",()=>{
 const html='<a href="/regulation">Regulation</a><a href="https://support.example.com/fees">Fees</a><a href="https://other.example.net/license">License</a><a href="http://example.com/about">About</a>';
 const found=extractCandidatePages(html,"https://example.com/","example.com");
 assert.deepEqual(found.map(x=>x.url),["https://example.com/regulation","https://support.example.com/fees"]);
});
test("regulatory and legal pages are prioritized ahead of commercial pages",()=>{
 const html='<a href="/about">About us</a><a href="/fees">Fees and pricing</a><a href="/legal/entity">Legal entity and client agreement</a><a href="/regulation">Regulatory information</a>';
 const found=extractCandidatePages(html,"https://example.com/","example.com");
 assert.deepEqual(found.map(x=>x.url),["https://example.com/legal/entity","https://example.com/regulation","https://example.com/fees"]);
});
test("candidate discovery skips known document and media URLs without consuming the HTML page budget",()=>{
 const html='<a href="/docs/NFA-glossary.pdf?hsLang=en">NFA Glossary of Terms</a>'+
  '<a href="/downloads/fees.csv">Fees and pricing data</a>'+
  '<a href="/regulation">Regulatory information</a>'+
  '<a href="/about">About us</a>';
 const found=extractCandidatePages(html,"https://example.com/","example.com");
 assert.deepEqual(found.map(x=>x.url),["https://example.com/regulation","https://example.com/about"]);
});

test("HTML content-type detection accepts HTML and XHTML but rejects documents",async()=>{
 const {isHtmlContentType}=await import("../workers/platform-profile-research-crawler/index.mjs");
 assert.equal(isHtmlContentType("text/html; charset=utf-8"),true);
 assert.equal(isHtmlContentType("application/xhtml+xml"),true);
 assert.equal(isHtmlContentType("application/pdf"),false);
 assert.equal(isHtmlContentType("application/octet-stream"),false);
 assert.equal(isHtmlContentType(""),false);
});

test("candidate pages are deduplicated and bounded",()=>{
 const html=Array.from({length:20},(_,i)=>'<a href="/fees-'+i+'">Fees and pricing</a>').join("");
 assert.equal(extractCandidatePages(html,"https://example.com/","example.com").length,3);
});
test("rejects lookalike hosts and unsafe URL forms",()=>{
 assert.equal(isOfficialHost("evil-example.com","example.com"),false);
 assert.equal(isOfficialHost("sub.example.com","example.com"),true);
});
test("classifies research leads without asserting verification",()=>{
 assert.equal(classifyPage("https://example.com/regulation","License"),"regulation");
 assert.equal(classifyPage("https://example.com/pricing","Fees"),"fees");
 assert.equal(classifyPage("https://example.com/funding","Withdrawals"),"withdrawal");
 assert.equal(classifyPage("https://example.com/trading-costs/slippage","Execution quality"),"slippage");
 assert.equal(classifyPage("https://example.com/customer-complaints","Customer complaints"),"complaint");
 assert.equal(classifyPage("https://example.com/execution","Order execution"),"spread");
 assert.equal(classifyPage("https://example.com/risk-warning","Investor warning"),"news");
});

test("AI research text removes navigation noise and preserves legal body text",async()=>{
 const {extractResearchText}=await import("../workers/platform-profile-research-crawler/index.mjs");
 const html='<nav>Products Pricing Login</nav><main><h1>General Business Terms</h1><p>Saxo Bank A/S is regulated by the Danish FSA.</p></main><footer>Cookie settings Contact</footer>';
 assert.equal(extractResearchText(html),"General Business Terms Saxo Bank A/S is regulated by the Danish FSA.");
});

test("research run recovery marks stale runs failed and skips while a recent run is active",async()=>{
 const {getResearchRunRecoveryPlan}=await import("../workers/platform-profile-research-crawler/index.mjs");
 const now=Date.parse("2026-12-15T02:00:00Z");
 const plan=getResearchRunRecoveryPlan([
  {id:"stale",started_at:"2026-12-15T01:40:00Z"},
  {id:"active",started_at:"2026-12-15T01:55:00Z"},
  {id:"invalid",started_at:"not-a-date"}
 ],now,12*60*1000);
 assert.deepEqual(plan,{staleRunIds:["stale"],hasActiveRun:true,activeRunIds:["active"]});
});

test("health endpoint reports crawler identity without database access",async()=>{
 const {default:worker}=await import("../workers/platform-profile-research-crawler/index.mjs");
 const response=await worker.fetch(new Request("https://crawler.example/health"),{});
 assert.equal(response.status,200);
 assert.deepEqual(await response.json(),{ok:true,worker:"platform-profile-research-crawler",triggerConfigured:false,aiEnabled:false,databaseConfigured:false});
});
test("manual run endpoint rejects requests without the trigger secret",async()=>{
 const {default:worker}=await import("../workers/platform-profile-research-crawler/index.mjs");
 const response=await worker.fetch(new Request("https://crawler.example/run",{method:"POST"}),{});
 assert.equal(response.status,401);
});

test("daily research scan selects every platform without a catalogue cap",async()=>{
 const {selectPlatformsForBatch}=await import("../workers/platform-profile-research-crawler/index.mjs");
 const platforms=Array.from({length:8},(_,i)=>({id:String(i),name:"Platform "+String(i+1).padStart(2,"0")}));
 assert.deepEqual(selectPlatformsForBatch(platforms).map(x=>x.id),["0","1","2","3","4","5","6","7"]);
});

test("research scanner excludes unpublished regulatory entity candidates from platform catalogue metrics",async()=>{
 const {selectPublishedPlatformRecords}=await import("../workers/platform-profile-research-crawler/index.mjs");
 const rows=[
  {id:"published",name:"Published Broker",published:true,website_url:"https://broker.example"},
  {id:"unpublished-entity",name:"Unpublished Legal Entity",published:false,website_url:null},
  {id:"unpublished-with-site",name:"Unpublished Candidate",published:false,website_url:"https://candidate.example"}
 ];
 assert.deepEqual(selectPublishedPlatformRecords(rows).map(row=>row.id),["published"]);
});

test("platform scan capacity remains active during ESMA or BaFin pagination",async()=>{
 const {getPlatformScanBatchSize}=await import("../workers/platform-profile-research-crawler/index.mjs");
 // The regulator adapter state is intentionally not an input: it cannot pause
 // the independent platform-profile rotation queue.
 assert.equal(getPlatformScanBatchSize(0),0);
 assert.equal(getPlatformScanBatchSize(96),1);
 assert.equal(getPlatformScanBatchSize(1920),20);
 assert.equal(getPlatformScanBatchSize(1921),20);
 assert.equal(getPlatformScanBatchSize(24,12,5),2);
});
test("daily research rotation prioritizes never-scanned and oldest platforms",async()=>{
 const {selectPlatformsForBatch}=await import("../workers/platform-profile-research-crawler/index.mjs");
 const platforms=Array.from({length:7},(_,i)=>({id:String(i),name:"Platform "+String(i+1).padStart(2,"0")}));
 const states=[
  {platform_id:"0",last_scanned_at:"2026-12-08T00:00:00Z"},
  {platform_id:"1",last_scanned_at:"2026-12-07T00:00:00Z"},
  {platform_id:"2",last_scanned_at:"2026-12-06T00:00:00Z"},
  {platform_id:"3",last_scanned_at:"2026-12-05T00:00:00Z"},
  {platform_id:"4",last_scanned_at:"2026-12-04T00:00:00Z"}
 ];
 assert.deepEqual(selectPlatformsForBatch(platforms,states).map(x=>x.id),["5","6","4","3","2","1","0"]);
});

test("AI response parser accepts strict JSON and ignores malformed output",async()=>{
 const {parseRegulatoryAiResponse}=await import("../workers/platform-profile-research-crawler/index.mjs");
 assert.deepEqual(parseRegulatoryAiResponse('{"candidates":[{"entity_name":"Example Ltd"}]}'),[{entity_name:"Example Ltd"}]);
 assert.deepEqual(parseRegulatoryAiResponse('```json\n{"candidates":[]}\n```'),[]);
 assert.deepEqual(parseRegulatoryAiResponse("not json"),[]);
});

test("structured legal entities become unverified regulator research leads without inventing identifiers",()=>{
 const platform={name:"Example Broker",legal_entities:[
  {legal_name:"Example Markets UK Ltd",jurisdiction:"United Kingdom",regulator:"FCA",firm_reference_number:"123456"},
  {legal_name:"Example Markets Singapore Pte Ltd",jurisdiction:"Singapore",regulator:"MAS"}
 ],regulators:[
  {legal_entity:"Example Markets UK Ltd",regulator:"Financial Conduct Authority",official_register_url:"https://register.fca.org.uk/s/firm?id=example"},
  {legal_entity:"Example Markets Singapore Pte Ltd",regulator:"Monetary Authority of Singapore"}
 ]};
 const sources=[
  {source_key:"UK_FCA_REGISTER",regulator_name:"英国金融行为监管局",jurisdiction:"英国",registry_url:"https://www.fca.org.uk/firms/financial-services-register"},
  {source_key:"SG_MAS_FID",regulator_name:"新加坡金融管理局",jurisdiction:"新加坡",registry_url:"https://eservices.mas.gov.sg/fid/"}
 ];
 const leads=normalizeRegulatoryLeads(platform,sources);
 assert.equal(leads.length,2);
 assert.equal(leads[0].entity_name,"Example Markets UK Ltd");
 assert.equal(leads[0].registration_number,"123456");
 assert.equal(leads[0].register_url,sources[0].registry_url);
 assert.equal(leads[1].entity_name,"Example Markets Singapore Pte Ltd");
 assert.equal(leads[1].registration_number,"");
 assert.equal(leads[1].register_url,sources[1].registry_url);
});
test("CFTC-only entities are not incorrectly mapped to the NFA BASIC register",()=>{
 const platform={legal_entities:[{legal_name:"Coinbase Derivatives, LLC",jurisdiction:"United States",regulator:"Commodity Futures Trading Commission (CFTC)",licence_scope:"Designated Contract Market (DCM)"}],regulators:[]};
 const sources=[{source_key:"US_NFA_BASIC",regulator_name:"美国全国期货协会",jurisdiction:"美国",registry_url:"https://www.nfa.futures.org/BasicNet/"}];
 assert.deepEqual(normalizeRegulatoryLeads(platform,sources),[]);
});

test("structured regulatory leads ignore unsupported regulators instead of guessing",()=>{
 const platform={legal_entities:[{legal_name:"Example Denmark A/S",jurisdiction:"Denmark",regulator:"Danish FSA",licence_number:"1149"}],regulators:[]};
 const sources=[{source_key:"UK_FCA_REGISTER",regulator_name:"英国金融行为监管局",jurisdiction:"英国",registry_url:"https://www.fca.org.uk/firms/financial-services-register"}];
 assert.deepEqual(normalizeRegulatoryLeads(platform,sources),[]);
});

test("official register discovery classifies markets only from explicit activity wording",async()=>{
 const {classifyDiscoveredMarket}=await import("../workers/platform-profile-research-crawler/index.mjs");
 assert.equal(classifyDiscoveredMarket("Foreign exchange dealing and CFDs").category,"forex");
 assert.equal(classifyDiscoveredMarket("Crypto-asset services").category,"crypto");
 assert.equal(classifyDiscoveredMarket("Futures and commodity derivatives").category,"futures");
 assert.equal(classifyDiscoveredMarket("Securities dealing and stockbroker").category,"stocks");
 assert.equal(classifyDiscoveredMarket("Investment firm; reception and transmission of orders").category,"other");
 assert.equal(classifyDiscoveredMarket("Financial services").category,"other");
});

test("unclassified official register leads are retained for research but not published as platform profiles",async()=>{
 const {shouldPublishDiscoveredPlatform}=await import("../workers/platform-profile-research-crawler/index.mjs");
 assert.equal(shouldPublishDiscoveredPlatform("Foreign exchange dealing and CFDs"),true);
 assert.equal(shouldPublishDiscoveredPlatform("Crypto-asset services"),true);
 assert.equal(shouldPublishDiscoveredPlatform("Futures and commodity derivatives"),true);
 assert.equal(shouldPublishDiscoveredPlatform("Securities dealing and stockbroker"),true);
 assert.equal(shouldPublishDiscoveredPlatform("Investment firm; reception and transmission of orders"),false);
 assert.equal(shouldPublishDiscoveredPlatform("Financial services"),false);
});

test("daily platform scan selection respects the 24-hour due window",async()=>{
 const {selectPlatformsForBatch}=await import("../workers/platform-profile-research-crawler/index.mjs");
 const now=Date.parse("2026-12-10T12:00:00Z");
 const platforms=[{id:"old",name:"Old"},{id:"recent",name:"Recent"},{id:"new",name:"New"}];
 const states=[
  {platform_id:"old",last_scanned_at:"2026-12-09T11:59:59Z"},
  {platform_id:"recent",last_scanned_at:"2026-12-10T11:00:00Z"}
 ];
 assert.deepEqual(selectPlatformsForBatch(platforms,states,10,now,24*60*60*1000).map(x=>x.id),["new","old"]);
});
test("regulator source selection retries failures after one hour and prioritizes them without retrying too frequently",async()=>{
 const {selectDueRegulatorSources}=await import("../workers/platform-profile-research-crawler/index.mjs");
 const now=Date.parse("2026-12-10T12:00:00Z");
 const sources=[
  {source_key:"recent-success",last_scan_status:"success",last_checked_at:"2026-12-10T11:00:00Z"},
  {source_key:"never",last_scan_status:"never_scanned",last_checked_at:"2026-12-10T11:00:00Z"},
  {source_key:"failed-due",last_scan_status:"failed",last_checked_at:"2026-12-10T10:30:00Z"},
  {source_key:"failed-cooldown",last_scan_status:"failed",last_checked_at:"2026-12-10T11:30:00Z"},
  {source_key:"old-failed",last_scan_status:"failed",last_checked_at:"2026-12-09T11:59:59Z"}
 ];
 assert.deepEqual(selectDueRegulatorSources(sources,now).map(x=>x.source_key),["never","old-failed","failed-due"]);
});

test("ESMA retries only transient throttling and server errors with bounded delays",async()=>{
 const {getEsmaRetryDelayMs}=await import("../workers/platform-profile-research-crawler/index.mjs");
 assert.equal(getEsmaRetryDelayMs(503,"",0),1000);
 assert.equal(getEsmaRetryDelayMs(503,"",1),2000);
 assert.equal(getEsmaRetryDelayMs(503,"",2),null);
 assert.equal(getEsmaRetryDelayMs(429,"10",0),5000);
 assert.equal(getEsmaRetryDelayMs(404,"",0),null);
 assert.equal(getEsmaRetryDelayMs(401,"",0),null);
});

test("ESMA M2M parser extracts only active investment firms with active trading permissions",async()=>{
 const {parseEsmaInvestmentFirmDocs}=await import("../workers/platform-profile-research-crawler/index.mjs");
 const docs=[
  {id:"firm-1",_root_:"firm-1",type_s:"parent",entity_type:"ae",ae_entityTypeCode:"MIF",ae_entityName:"Example Securities GmbH",ae_commercialName:"Example Markets",ae_status:"Active",ae_homeMemberState:"GERMANY",ae_competentAuthority:"BaFin",ae_lei:"529900TEST00000000001",ae_dbId:101},
  {id:"act-1",_root_:"firm-1",entity_type:"aeActivity",ac_serviceName:"Execution of orders",ac_status:"Active"},
  {id:"firm-2",_root_:"firm-2",type_s:"parent",entity_type:"ae",ae_entityTypeCode:"MIF",ae_entityName:"Inactive Broker Ltd",ae_status:"Inactive",ae_homeMemberState:"IRELAND"},
  {id:"act-2",_root_:"firm-2",entity_type:"aeActivity",ac_serviceName:"Dealing on own account",ac_status:"Active"},
  {id:"firm-3",_root_:"firm-3",type_s:"parent",entity_type:"ae",ae_entityTypeCode:"MIF",ae_entityName:"Asset Manager SA",ae_status:"Active",ae_homeMemberState:"FRANCE"},
  {id:"act-3",_root_:"firm-3",entity_type:"aeActivity",ac_serviceName:"Portfolio Management",ac_status:"Active"}
 ];
 const rows=parseEsmaInvestmentFirmDocs(docs);
 assert.equal(rows.length,1);
 assert.equal(rows[0].candidate_name,"Example Markets");
 assert.equal(rows[0].legal_entity_name,"Example Securities GmbH");
 assert.equal(rows[0].jurisdiction,"德国");
 assert.match(rows[0].registration_number,/LEI:/);
});
// Regression coverage for the ESMA ON CONFLICT 21000 batch-duplicate failure.
test("ESMA candidate persistence disambiguates shared commercial-name and LEI keys by entity ID",async()=>{
 const {disambiguateEsmaCandidateKeys}=await import("../workers/platform-profile-research-crawler/index.mjs");
 const base={candidate_name:"Shared Markets",registration_number:"LEI: 529900TEST00000000001",permitted_activities:"Execution of orders",evidence_quote:"Official ESMA evidence"};
 const rows=disambiguateEsmaCandidateKeys([
  {...base,legal_entity_name:"Shared Markets Germany GmbH",source_entity_id:"101"},
  {...base,legal_entity_name:"Shared Markets France SAS",source_entity_id:"202"}
 ]);
 assert.equal(rows.length,2);
 assert.notEqual(rows[0].registration_number,rows[1].registration_number);
 assert.match(rows[0].registration_number,/ESMA record ID: 101/);
 assert.match(rows[1].registration_number,/ESMA record ID: 202/);
});
test("ESMA duplicate rows for the same legal entity are consolidated without losing activity evidence",async()=>{
 const {disambiguateEsmaCandidateKeys}=await import("../workers/platform-profile-research-crawler/index.mjs");
 const base={candidate_name:"Example Markets",legal_entity_name:"Example Markets GmbH",registration_number:"LEI: 529900TEST00000000001",evidence_quote:"Official evidence"};
 const rows=disambiguateEsmaCandidateKeys([
  {...base,permitted_activities:"Execution of orders"},
  {...base,permitted_activities:"Dealing on own account"}
 ]);
 assert.equal(rows.length,1);
 assert.match(rows[0].permitted_activities,/Execution of orders/);
 assert.match(rows[0].permitted_activities,/Dealing on own account/);
});
test("an ESMA source with unfinished API pagination remains due even after a recent successful page",async()=>{
 const {selectDueRegulatorSources}=await import("../workers/platform-profile-research-crawler/index.mjs");
 const now=Date.parse("2026-12-10T12:00:00Z");
 const rows=selectDueRegulatorSources([
  {source_key:"esma",lookup_method:"esma_solr_m2m",adapter_cursor:1000,adapter_total:82345,last_scan_status:"success",last_checked_at:"2026-12-10T11:59:00Z"},
  {source_key:"other",adapter_cursor:0,adapter_total:0,last_scan_status:"success",last_checked_at:"2026-12-10T11:59:00Z"}
 ],now);
 assert.deepEqual(rows.map(x=>x.source_key),["esma"]);
});


test("BaFin parser extracts only explicitly listed securities and crypto-service entities",async()=>{
 const {parseBafinCompanyPage}=await import("../workers/platform-profile-research-crawler/index.mjs");
 const html='<div>609 Elemente gefunden, zeige Elemente 1 bis 50.</div><table>'+
  '<tr><td><a href="detail.do?id=1">Example Markets GmbH</a></td><td>Wertpapierinstitut</td></tr>'+
  '<tr><td><a href="detail.do?id=2">Example Insurance AG</a></td><td>Lebensversicherer unter Bundesaufsicht</td></tr>'+
  '<tr><td><a href="detail.do?id=3">Example EU Broker Ltd</a></td><td>grenzüberschreitender Dienstleister (WpI) gem. § 74 WpIG</td></tr>'+
  '<tr><td><a href="detail.do?id=4">Example Crypto GmbH</a></td><td>Kryptowerte-Dienstleister nach MiCA-R</td></tr>'+
  '</table>';
 const parsed=parseBafinCompanyPage(html,"https://portal.mvp.bafin.de/database/InstInfo/sucheForm.do");
 assert.equal(parsed.total,609);
 assert.equal(parsed.page_start,1);
 assert.equal(parsed.page_end,50);
 assert.deepEqual(parsed.candidates.map(x=>x.candidate_name),["Example Markets GmbH","Example EU Broker Ltd","Example Crypto GmbH"]);
 assert.equal(parsed.candidates[0].evidence_url,"https://portal.mvp.bafin.de/database/InstInfo/detail.do?id=1");
});
test("BaFin generic investment-institution category is not enough to publish a trading platform",async()=>{
 const {isBaFinCandidateReadyForPlatformListing}=await import("../workers/platform-profile-research-crawler/index.mjs");
 assert.equal(isBaFinCandidateReadyForPlatformListing({permitted_activities:"Wertpapierinstitut"}),false);
 assert.equal(isBaFinCandidateReadyForPlatformListing({permitted_activities:"grenzüberschreitender Dienstleister (WpI) gem. § 74 WpIG"}),false);
 assert.equal(isBaFinCandidateReadyForPlatformListing({permitted_activities:"Execution of client orders; dealing on own account"}),true);
 assert.equal(isBaFinCandidateReadyForPlatformListing({permitted_activities:"Crypto-asset exchange services"}),true);
});
test("unfinished BaFin row-level cursor remains due without a fabricated total count",async()=>{
 const {selectDueRegulatorSources}=await import("../workers/platform-profile-research-crawler/index.mjs");
 const now=Date.parse("2026-12-10T12:00:00Z");
 const rows=selectDueRegulatorSources([
  {source_key:"bafin",lookup_method:"bafin_company_database",adapter_cursor:10001,adapter_total:0,last_scan_status:"success",last_checked_at:"2026-12-10T11:59:00Z"},
  {source_key:"other",adapter_cursor:0,adapter_total:0,last_scan_status:"success",last_checked_at:"2026-12-10T11:59:00Z"}
 ],now);
 assert.deepEqual(rows.map(x=>x.source_key),["bafin"]);
});

test("unfinished BaFin alphabetical pagination remains due after a recent scan",async()=>{
 const {selectDueRegulatorSources}=await import("../workers/platform-profile-research-crawler/index.mjs");
 const now=Date.parse("2026-12-10T12:00:00Z");
 const rows=selectDueRegulatorSources([
  {source_key:"bafin",lookup_method:"bafin_company_database",adapter_cursor:201,adapter_total:2700,last_scan_status:"success",last_checked_at:"2026-12-10T11:59:00Z"},
  {source_key:"other",adapter_cursor:0,adapter_total:0,last_scan_status:"success",last_checked_at:"2026-12-10T11:59:00Z"}
 ],now);
 assert.deepEqual(rows.map(x=>x.source_key),["bafin"]);
});

// The BaFin parser fixtures cover explicit register categories and resumable letter/page rotation.


test("REGAFI full export requests the authorization field used in candidate evidence",async()=>{
 const {REGAFI_ENTITY_SELECT_FIELDS,buildRegafiExportUrl}=await import("../workers/platform-profile-research-crawler/index.mjs");
 assert.ok(REGAFI_ENTITY_SELECT_FIELDS.includes("nature_autorisation"));
 const url=new URL(buildRegafiExportUrl());
 assert.ok(url.searchParams.get("select").split(",").includes("nature_autorisation"));
});
test("REGAFI parser keeps only French legal persons explicitly flagged as investment-services providers",async()=>{
 const {parseRegafiInvestmentEntities}=await import("../workers/platform-profile-research-crawler/index.mjs");
 const rows=parseRegafiInvestmentEntities([
  {id_referentiel:606,denomination:"Bourse direct",type_entite:"Personne morale",pays:"FRANCE",categorie:"Entreprise d'Investissement",nature_autorisation:"Agrément",indicateur_psi:"True",lei:"969500GFIL2Z81YKUM35",siren:"408790608"},
  {id_referentiel:758,denomination:"Axa banque",type_entite:"Personne morale",pays:"FRANCE",categorie:"Établissement de Crédit",indicateur_psi:true,siren:"542016993"},
  {id_referentiel:2,denomination:"Foreign Passport Firm",type_entite:"Succursale passeport",pays:"ITALIE",categorie:"Entreprise d'Investissement",indicateur_psi:"True"},
  {id_referentiel:3,denomination:"Payment Agent",type_entite:"Personne morale",pays:"FRANCE",categorie:"Agent PSP",indicateur_psi:"False"},
  {id_referentiel:4,denomination:"Non-PSI Bank",type_entite:"Personne morale",pays:"FRANCE",categorie:"Établissement de Crédit",indicateur_psi:"False"},
  {id_referentiel:5,denomination:"Individual Agent",type_entite:"Personne physique",pays:"FRANCE",categorie:"Agent PSP",indicateur_psi:"True"}
 ]);
 assert.equal(rows.length,2);
 assert.equal(rows[0].candidate_name,"Bourse direct");
 assert.match(rows[0].registration_number,/SIREN: 408790608/);
 assert.match(rows[0].registration_number,/LEI: 969500GFIL2Z81YKUM35/);
 assert.match(rows[0].source_url,/refine.id_referentiel=606/);
 assert.match(rows[0].evidence_quote,/Indicateur PSI: True/);
 assert.equal(rows[1].candidate_name,"Axa banque");
});
test("REGAFI records with a non-French home country or no explicit PSI flag are not promoted as French investment candidates",async()=>{
 const {parseRegafiInvestmentEntities}=await import("../workers/platform-profile-research-crawler/index.mjs");
 assert.deepEqual(parseRegafiInvestmentEntities([
  {denomination:"Passport Firm Ltd",type_entite:"Personne morale",pays:"IRELAND",categorie:"Entreprise d'Investissement",indicateur_psi:true},
  {denomination:"Example Bank SA",type_entite:"Personne morale",pays:"FRANCE",categorie:"Établissement de Crédit",indicateur_psi:false}
 ]),[]);
});


test("REGAFI full-export source is due daily after a completed snapshot, not treated as a partial cursor",async()=>{
 const {selectDueRegulatorSources}=await import("../workers/platform-profile-research-crawler/index.mjs");
 const now=Date.parse("2026-12-22T12:00:00.000Z");
 const source={source_key:"FR_REGAFI_REGISTER",lookup_method:"regafi_explore_api_v2_1",
  adapter_cursor:26013,adapter_total:26013,last_scan_status:"success",last_checked_at:new Date(now).toISOString()};
 assert.equal(selectDueRegulatorSources([source],now,86_400_000).length,0);
 const due=selectDueRegulatorSources([source],now+86_400_001,86_400_000);
 assert.equal(due.length,1);
 assert.equal(due[0].source_key,"FR_REGAFI_REGISTER");
});

test("ESMA scan batch stays within a bounded subrequest budget", async () => {
 const {getEsmaBatchLimits}=await import("../workers/platform-profile-research-crawler/index.mjs");
 assert.deepEqual(getEsmaBatchLimits(), {
  pageSize:500,
  pagesPerRun:1,
  maxPublicAdditionsPerRun:3,
  maxPublicationAttemptsPerRun:5
 });
});


test("regulator batch size processes two due authorities per run to prevent cursor starvation", async () => {
  const {getRegulatorSourceBatchSize}=await import("../workers/platform-profile-research-crawler/index.mjs");
  assert.equal(getRegulatorSourceBatchSize(0),0);
  assert.equal(getRegulatorSourceBatchSize(1),1);
  assert.equal(getRegulatorSourceBatchSize(2),2);
  assert.equal(getRegulatorSourceBatchSize(5),2);
  assert.equal(getRegulatorSourceBatchSize(192,96,10),2);
  assert.equal(getRegulatorSourceBatchSize(1920,96),2);
  assert.equal(getRegulatorSourceBatchSize(1920,96,10),10);
});

test("regulator source adapters run sequentially per scheduled invocation to cap peak load", async () => {
  const {getRegulatorSourceConcurrency}=await import("../workers/platform-profile-research-crawler/index.mjs");
  assert.equal(getRegulatorSourceConcurrency(0),0);
  assert.equal(getRegulatorSourceConcurrency(1),1);
  assert.equal(getRegulatorSourceConcurrency(2),1);
  assert.equal(getRegulatorSourceConcurrency(10),1);
});

test("regulator source batch reserves a slot for first-time or retrying portals while resumable registers continue",async()=>{
 const {selectDueRegulatorSources,selectRegulatorSourceBatch}=await import("../workers/platform-profile-research-crawler/index.mjs");
 const now=Date.parse("2026-12-11T12:00:00Z");
 const due=selectDueRegulatorSources([
  {source_key:"esma",lookup_method:"esma_solr_m2m",adapter_cursor:1000,adapter_total:82341,last_scan_status:"success",last_checked_at:"2026-12-11T11:50:00Z"},
  {source_key:"bafin",lookup_method:"bafin_company_database",adapter_cursor:107,adapter_total:0,last_scan_status:"success",last_checked_at:"2026-12-11T11:55:00Z"},
  {source_key:"regafi",lookup_method:"regafi_explore_api_v2_1",adapter_cursor:350,adapter_total:26081,last_scan_status:"success",last_checked_at:"2026-12-11T11:58:00Z"},
  {source_key:"malta-new",lookup_method:"search_portal",adapter_cursor:0,adapter_total:0,last_scan_status:"never_scanned",last_checked_at:null},
  {source_key:"cyprus-retry",lookup_method:"search_portal",adapter_cursor:0,adapter_total:0,last_scan_status:"failed",last_checked_at:"2026-12-11T10:00:00Z"}
 ],now);
 const batch=selectRegulatorSourceBatch(due,2);
 assert.equal(batch.length,2);
 assert.ok(["esma","bafin","regafi"].includes(batch[0].source_key));
 assert.equal(batch[1].source_key,"malta-new");
});
test("resumable regulator adapters outrank retrying portals and manual-only sources are excluded",async()=>{
 const {selectDueRegulatorSources}=await import("../workers/platform-profile-research-crawler/index.mjs");
 const now=Date.parse("2026-12-11T12:00:00Z");
 const rows=selectDueRegulatorSources([
  {source_key:"canada-manual",lookup_method:"manual_verification_required",last_scan_status:"manual_review_required",last_checked_at:"2026-12-10T00:00:00Z"},
  {source_key:"failed-portal",lookup_method:"search_portal",last_scan_status:"failed",last_checked_at:"2026-12-10T00:00:00Z"},
  {source_key:"esma",lookup_method:"esma_solr_m2m",adapter_cursor:500,adapter_total:82341,last_scan_status:"success",last_checked_at:"2026-12-11T11:59:00Z"},
  {source_key:"bafin",lookup_method:"bafin_company_database",adapter_cursor:106,adapter_total:0,last_scan_status:"success",last_checked_at:"2026-12-11T11:58:00Z"}
 ],now);
 assert.deepEqual(rows.map(x=>x.source_key),["bafin","esma","failed-portal"]);
});

test("CySEC official HTML adapter extracts only listed firms with explicit licence numbers", async () => {
 const {parseCysecInvestmentFirmCandidates}=await import("../workers/platform-profile-research-crawler/index.mjs");
 const html='<a href="/en-GB/entities/investment-firms/cypriot/96061/">26 Degrees Global Markets (EU) Ltd</a><div>Licence Number: 435/23</div><div>Company Registration Number: HE 427102</div>'+
  '<a href="/en-GB/entities/investment-firms/cypriot/96062/">3D Global Financial Services Ltd</a><div>Licence Number: 063/06</div><div>Company Registration Number: 86659</div>'+
  '<a href="/en-GB/entities/investment-firms/cypriot/96063/">Unstructured Firm Ltd</a><div>Telephone: +357 123</div>';
 const rows=parseCysecInvestmentFirmCandidates(html,"https://www.cysec.gov.cy/en-GB/entities/investment-firms/cypriot/");
 assert.equal(rows.length,2);
 assert.equal(rows[0].candidate_name,"26 Degrees Global Markets (EU) Ltd");
 assert.equal(rows[0].registration_number,"435/23");
 assert.equal(rows[0].company_registration_number,"HE 427102");
 assert.match(rows[0].evidence_url,/96061/);
 assert.equal(rows[1].registration_number,"063/06");
});

test("CySEC HTML adapter rejects non-official register hosts", async () => {
 const {parseCysecInvestmentFirmCandidates}=await import("../workers/platform-profile-research-crawler/index.mjs");
 assert.throws(()=>parseCysecInvestmentFirmCandidates("<p>data</p>","https://example.com/en-GB/entities/investment-firms/cypriot/"));
});


test("generic regulator scans are not successful when a page loads without evidence-validated firm entries",()=>{
 assert.equal(isUsableGenericRegisterScan({aiStatus:"completed",candidatesReceived:0,candidatesAdded:0}),false);
 assert.equal(isUsableGenericRegisterScan({aiStatus:"completed",candidatesReceived:3,candidatesAdded:0}),false);
 assert.equal(isUsableGenericRegisterScan({aiStatus:"ai_binding_unavailable",candidatesReceived:0,candidatesAdded:0}),false);
 assert.equal(isUsableGenericRegisterScan({aiStatus:"completed",candidatesReceived:3,candidatesAdded:1}),true);
});


test("generic regulator candidate validation skips an invalid first AI candidate and selects the next evidence-backed firm",()=>{
 const text="Example Capital Ltd Licence Number: 123/45; Sample Markets Plc Licence Number: 678/90";
 const rows=[
  {candidate_name:"Invented Broker",legal_entity_name:"Invented Broker Ltd",evidence_quote:"Invented Broker Ltd Licence Number: 999/99",registration_number:"999/99"},
  {candidate_name:"Example Capital Ltd",legal_entity_name:"Example Capital Ltd",evidence_quote:"Example Capital Ltd Licence Number: 123/45",registration_number:"123/45"}
 ];
 const selected=selectEvidenceValidatedRegulatoryCandidate(rows,text,0);
 assert.equal(selected.index,1);
 assert.equal(selected.candidate.registration_number,"123/45");
 assert.equal(selectEvidenceValidatedRegulatoryCandidate(rows,"no matching firms",0),null);
});


test("CySEC approved-domains adapter extracts supervised entities and their listed domains as unverified leads", async () => {
 const {parseCysecApprovedDomainCandidates}=await import("../workers/platform-profile-research-crawler/index.mjs");
 const html='<table><tr><th>#</th><th>Supervised Entity</th><th>Websites</th></tr>'+
  '<tr><td>1.</td><td>Example Markets Ltd</td><td><a href="https://examplemarkets.eu">www.examplemarkets.eu</a></td></tr>'+
  '<tr><td>2.</td><td>Sample Securities Plc</td><td>sample-securities.com; www.sample-sec.eu</td></tr>'+
  '<tr><td>3.</td><td>Empty Domain Ltd</td><td></td></tr></table>';
 const rows=parseCysecApprovedDomainCandidates(html,"https://www.cysec.gov.cy/entities/investment-firms/approved-domains/");
 assert.equal(rows.length,3);
 assert.equal(rows[0].candidate_name,"Example Markets Ltd");
 assert.match(rows[0].evidence_quote,/examplemarkets.eu/);
 assert.equal(rows[0].registration_number,"");
 assert.equal(rows[1].legal_entity_name,"Sample Securities Plc");
 assert.match(rows[2].evidence_quote,/listed in CySEC approved domains register/);
});

// Empty work queues must not be represented as failed or incomplete AI extraction.
test("AI extraction status reports not_run when no platform or regulator work was attempted",async()=>{
 const {getAiExtractionStatus}=await import("../workers/platform-profile-research-crawler/index.mjs");
 assert.equal(getAiExtractionStatus({aiAvailable:true}),"not_run");
 assert.equal(getAiExtractionStatus({aiAvailable:false}),"not_run");
 assert.equal(getAiExtractionStatus({aiAvailable:true,platformResults:[],regulatorResults:[]}),"not_run");
});
test("AI extraction status includes completed generic regulator extraction",async()=>{
 const {getAiExtractionStatus}=await import("../workers/platform-profile-research-crawler/index.mjs");
 assert.equal(getAiExtractionStatus({aiAvailable:true,regulatorResults:[{ai_status:"completed",candidates_added:1}]}),"completed");
});
test("deterministic regulatory adapters are reported as not_run for AI extraction",async()=>{
 const {getAiExtractionStatus}=await import("../workers/platform-profile-research-crawler/index.mjs");
 assert.equal(getAiExtractionStatus({aiAvailable:true,regulatorResults:[{adapter:"esma_mifid_solr_m2m",candidates_added:32}]}),"not_run");
 assert.equal(getAiExtractionStatus({aiAvailable:false,regulatorResults:[{adapter:"mas_fid_capital_markets_securities_html",candidates_added:14}]}),"not_run");
 assert.equal(getAiExtractionStatus({aiAvailable:true,regulatorResults:[{ai_status:"no_listed_firms_or_search_only",candidates_added:0}]}),"insufficient_source_context");
});
test("AI extraction status reports missing binding and partial failures",async()=>{
 const {getAiExtractionStatus}=await import("../workers/platform-profile-research-crawler/index.mjs");
 assert.equal(getAiExtractionStatus({aiAvailable:false,platformResults:[{ai_extraction_status:"not_run"}]}),"ai_binding_unavailable");
 assert.equal(getAiExtractionStatus({aiAvailable:true,aiError:true}),"partial");
});
test("CySEC approved-domains adapter rejects non-official URLs", async () => {
 const {parseCysecApprovedDomainCandidates}=await import("../workers/platform-profile-research-crawler/index.mjs");
 assert.throws(()=>parseCysecApprovedDomainCandidates("<table></table>","https://evil.example/entities/investment-firms/approved-domains/"));
});




test("CySEC alphabetical register with a nonzero discovery cursor remains due and resumable", async () => {
 const {selectDueRegulatorSources,selectRegulatorSourceBatch}=await import("../workers/platform-profile-research-crawler/index.mjs");
 const now=Date.parse("2026-12-14T06:00:00Z");
 const cysec={source_key:"CY_CYSEC_ENTITIES",lookup_method:"cysec_investment_firms_html",discovery_offset:10,last_scan_status:"success",last_checked_at:"2026-12-14T05:59:00Z"};
 const failed={source_key:"SG_MAS_FID",lookup_method:"search_portal",discovery_offset:0,last_scan_status:"failed",last_checked_at:"2026-12-14T04:00:00Z"};
 const esma={source_key:"EU_ESMA_MIFID",lookup_method:"esma_solr_m2m",adapter_cursor:38000,adapter_total:82335,last_scan_status:"success",last_checked_at:"2026-12-14T05:30:00Z"};
 const due=selectDueRegulatorSources([esma,failed,cysec],now);
 assert.ok(due.some(x=>x.source_key==="CY_CYSEC_ENTITIES"));
 assert.equal(due[0].source_key,"CY_CYSEC_ENTITIES");
 const batch=selectRegulatorSourceBatch(due,2);
 assert.equal(batch[0].source_key,"CY_CYSEC_ENTITIES");
});

test("CySEC requests use browser-compatible headers while other registries retain the research bot identity", async () => {
 const {officialRequestHeaders}=await import("../workers/platform-profile-research-crawler/index.mjs");
 const cysec=officialRequestHeaders("https://www.cysec.gov.cy/en-GB/entities/investment-firms/cypriot/?beginswith=a");
 assert.ok(cysec["User-Agent"].includes("Mozilla/5.0"));
 assert.equal(cysec["Accept-Language"],"en-US,en;q=0.9");
 assert.ok(cysec.Referer.includes("cysec.gov.cy"));
 const other=officialRequestHeaders("https://www.fca.org.uk/register");
 assert.ok(other["User-Agent"].includes("TradingAggregationResearchBot"));
});

test("CySEC register listing links are collected separately from firm detail licence data", async () => {
 const {parseCysecInvestmentFirmLinks,parseCysecInvestmentFirmDetail}=await import("../workers/platform-profile-research-crawler/index.mjs");
 const listing='<a href="/en-GB/entities/investment-firms/cypriot/37670/">FxPro Financial Services Ltd</a><span>09/05/2014</span>'+
  '<a href="/en-GB/entities/investment-firms/cypriot/37671/">Example Markets Ltd</a>';
 const links=parseCysecInvestmentFirmLinks(listing,"https://www.cysec.gov.cy/en-GB/entities/investment-firms/cypriot/");
 assert.equal(links.length,2);
 assert.equal(links[0].candidate_name,"FxPro Financial Services Ltd");
 const detail=parseCysecInvestmentFirmDetail('<div>Licence Number: 078/07</div><div>Company Registration Number: 181344</div>',
  "https://www.cysec.gov.cy/en-GB/entities/investment-firms/cypriot/37670/","FxPro Financial Services Ltd");
 assert.equal(detail.registration_number,"078/07");
 assert.equal(detail.company_registration_number,"181344");
 assert.equal(parseCysecInvestmentFirmDetail("<div>No licence details</div>",
  "https://www.cysec.gov.cy/en-GB/entities/investment-firms/cypriot/37670/","Unknown Ltd"),null);
});


test("SFC official licensed VATP list parser extracts corporate operator, CE reference and platform name",async()=>{
 const {parseSfcVatpLicensedOperators}=await import("../workers/platform-profile-research-crawler/index.mjs");
 const html='<table><tr><th>CE Reference</th><th>Company name of virtual asset trading platform operator</th><th>Chinese</th><th>Virtual asset trading platform</th><th>Date of licence</th></tr><tr><td><a href="/en/Regulatory-functions/Intermediaries/Licensing/Register-of-licensed-persons-and-registered-institutions">BPJ213</a></td><td>OSL Digital Securities Limited</td><td>OSL數字證券有限公司</td><td>OSL Exchange</td><td>15/12/2020</td></tr></table>';
 const rows=parseSfcVatpLicensedOperators(html,"https://cn01.dpipe.sfc.hk/en/Welcome-to-the-Fintech-Contact-Point/Virtual-assets/Virtual-asset-trading-platforms-operators/Lists-of-virtual-asset-trading-platforms");
 assert.equal(rows.length,1);
 assert.equal(rows[0].legal_entity_name,"OSL Digital Securities Limited");
 assert.equal(rows[0].registration_number,"BPJ213");
 assert.equal(rows[0].platform_name,"OSL Exchange");
 assert.equal(rows[0].evidence_url,"https://apps.sfc.hk/publicregWeb/corp/BPJ213/details?locale=en");
 assert.equal(rows[0].licence_date,"15/12/2020");
 assert.match(rows[0].permitted_activities,/virtual asset trading platform/i);
});
test("SFC VATP parser rejects non-official host and does not accept empty tables",async()=>{
 const {parseSfcVatpLicensedOperators}=await import("../workers/platform-profile-research-crawler/index.mjs");
 assert.throws(()=>parseSfcVatpLicensedOperators("<table></table>","https://evil.example/Lists-of-virtual-asset-trading-platforms"));
 assert.deepEqual(parseSfcVatpLicensedOperators("<table><tr><td>nothing</td></tr></table>","https://cn01.dpipe.sfc.hk/en/Welcome-to-the-Fintech-Contact-Point/Virtual-assets/Virtual-asset-trading-platforms-operators/Lists-of-virtual-asset-trading-platforms"),[]);
});


test("first-time SFC licensed VATP register is prioritized alongside resumable CySEC pagination",async()=>{
 const {selectDueRegulatorSources,selectRegulatorSourceBatch}=await import("../workers/platform-profile-research-crawler/index.mjs");
 const now=Date.parse("2026-12-14T06:00:00Z");
 const due=selectDueRegulatorSources([
  {source_key:"other-new",lookup_method:"search_portal",last_scan_status:"never_scanned",last_checked_at:null},
  {source_key:"cysec",lookup_method:"cysec_investment_firms_html",discovery_offset:30,last_scan_status:"success",last_checked_at:"2026-12-14T05:55:00Z"},
  {source_key:"sfc-vatp",lookup_method:"sfc_vatp_official_list_html",last_scan_status:"never_scanned",last_checked_at:null}
 ],now);
 assert.equal(due[0].source_key,"sfc-vatp");
 const batch=selectRegulatorSourceBatch(due,2);
 assert.equal(batch[0].source_key,"sfc-vatp");
 assert.equal(batch[1].source_key,"other-new");
});


test("ASIC async TSV parser yields during large datasets and avoids reparsing for counts", async () => {
  const { parseAsicAfsLicenseeTsvAsync } = await import("../workers/platform-profile-research-crawler/index.mjs");
  const source = "https://data.gov.au/data/dataset/ab7eddce-84df-4098-bc8f-500d0d9776d1/resource/abc/download/afs_lic_current.tsv";
  const header = ["REGISTER_NAME","AFS_LIC_NUM","AFS_LIC_NAME","AFS_LIC_ABN_ACN","AFS_LIC_START_DT","AFS_LIC_PRE_FSR","AFS_LIC_ADD_LOCAL","AFS_LIC_ADD_STATE","AFS_LIC_ADD_PCODE","AFS_LIC_ADD_COUNTRY","AFS_LIC_CONDITION"].join("\t");
  const rows = Array.from({ length: 5001 }, (_, i) => [
    "AFS Licence", String(100000 + i), "TRADING " + i + " MARKETS PTY LTD", "12345678901",
    "01/01/2012", "SecDlr 12345", "SYDNEY", "NSW", "2000", "Australia", "securities and derivatives"
  ].join("\t"));
  const parsed = await parseAsicAfsLicenseeTsvAsync(header + "\n" + rows.join("\n"), source);
  assert.equal(parsed.length, 5001);
  assert.equal(parsed.recordsParsed, 5001);
  assert.equal(parsed[0].evidence_url, source);
  assert.equal(parsed[5000].registration_number, "105000");
});

test("ASIC AFS TSV parser handles quoted tabs, multiline conditions and preserves licence identifiers",()=>{
 const source="https://data.gov.au/data/dataset/ab7eddce-84df-4098-bc8f-500d0d9776d1/resource/abc/download/afs_lic_current.tsv";
 const header=["REGISTER_NAME","AFS_LIC_NUM","AFS_LIC_NAME","AFS_LIC_ABN_ACN","AFS_LIC_START_DT","AFS_LIC_PRE_FSR","AFS_LIC_ADD_LOCAL","AFS_LIC_ADD_STATE","AFS_LIC_ADD_PCODE","AFS_LIC_ADD_COUNTRY","AFS_LIC_CONDITION"].join("\t");
 const row=["AFS Licence","000443670","TRADING.COM MARKETS PTY LTD","12345678901","01/01/2012","SecDlr 12345","SYDNEY","NSW","2000","Australia",'"This licence authorises dealing in financial products:"~"foreign exchange contracts;"~"securities;"~"derivatives."'].join("\t");
 const input=header+"\r\n"+row+"\r\n";
 const parsed=parseAsicAfsLicenseeTsv(input,source);
 assert.equal(parsed.length,1);
 assert.equal(parsed[0].registration_number,"000443670");
 assert.equal(parsed[0].legal_entity_name,"TRADING.COM MARKETS PTY LTD");
 assert.equal(parsed[0].licence_date,"01/01/2012");
 assert.match(parsed[0].permitted_activities,/Securities dealer/);
 assert.match(parsed[0].permitted_activities,/foreign exchange contracts/);
 assert.match(parsed[0].evidence_quote,/does not provide a row-specific status field/);
});
test("ASIC AFS TSV parser excludes individuals, non-AFS rows and non-trading authorisations",()=>{
 const source="https://data.gov.au/data/dataset/ab7eddce-84df-4098-bc8f-500d0d9776d1/resource/abc/download/afs_lic_current.tsv";
 const header=["REGISTER_NAME","AFS_LIC_NUM","AFS_LIC_NAME","AFS_LIC_ABN_ACN","AFS_LIC_START_DT","AFS_LIC_PRE_FSR","AFS_LIC_ADD_LOCAL","AFS_LIC_ADD_STATE","AFS_LIC_ADD_PCODE","AFS_LIC_ADD_COUNTRY","AFS_LIC_CONDITION"].join("\t");
 const rows=[
  ["AFS Licence","123456","SMITH, JOHN","","01/01/2012","SecDlr 12345","","","","","securities"],
  ["AFS Licence","123457","ABC INSURANCE PTY LTD","","01/01/2012","InsGen 12345","","","","","general insurance products"],
  ["Credit Licence","123458","BROKER PTY LTD","","01/01/2012","SecDlr 12345","","","","","securities"]
 ].map(row=>row.join("\t"));
 assert.deepEqual(parseAsicAfsLicenseeTsv(header+"\n"+rows.join("\n"),source),[]);
});
test("ASIC AFS TSV parser rejects non-official download URLs and schema drift",()=>{
 assert.throws(()=>parseAsicAfsLicenseeTsv("x","https://evil.example/resource/x/download/file.tsv"));
 const source="https://data.gov.au/data/dataset/ab7eddce-84df-4098-bc8f-500d0d9776d1/resource/abc/download/afs_lic_current.tsv";
 assert.throws(()=>parseAsicAfsLicenseeTsv("name\tid\nx\t1",source),/schema mismatch/);
});

test("ASIC download retries only the two official data.gov.au hostnames",()=>{
 const source="https://data.gov.au/data/dataset/ab7eddce-84df-4098-bc8f-500d0d9776d1/resource/abc/download/afs_lic_current.tsv";
 assert.deepEqual(getAsicOfficialDownloadCandidates(source),[
  source,
  source.replace("https://data.gov.au","https://www.data.gov.au")
 ]);
 assert.throws(()=>getAsicOfficialDownloadCandidates("https://evil.example/data.gov.au/resource/ab7eddce-84df-4098-bc8f-500d0d9776d1/download/x.tsv"),/approved official/);
});


test("first-time ASIC AFS dataset scan is prioritized while CySEC pagination remains due",async()=>{
 const {selectDueRegulatorSources,selectRegulatorSourceBatch}=await import("../workers/platform-profile-research-crawler/index.mjs");
 const now=Date.parse("2026-12-14T06:05:00Z");
 const due=selectDueRegulatorSources([
  {source_key:"old-failed",lookup_method:"search_portal",last_scan_status:"failed",last_checked_at:"2026-12-14T05:55:00Z"},
  {source_key:"cysec",lookup_method:"cysec_investment_firms_html",discovery_offset:60,last_scan_status:"success",last_checked_at:"2026-12-14T06:00:00Z"},
  {source_key:"asic",lookup_method:"asic_afs_licensee_tsv",last_scan_status:"never_scanned",last_checked_at:null}
 ],now);
 assert.equal(due[0].source_key,"asic");
 const batch=selectRegulatorSourceBatch(due,2);
 assert.equal(batch[0].source_key,"asic");
 assert.ok(due.some(source=>source.source_key==="cysec"),"CySEC cursor remains due for the next batch");
});


test("ASIC AFS parser tolerates a standard comma-delimited export as a fallback",()=>{
 const source="https://data.gov.au/data/dataset/ab7eddce-84df-4098-bc8f-500d0d9776d1/resource/abc/download/afs_lic_current.csv";
 const header=["REGISTER_NAME","AFS_LIC_NUM","AFS_LIC_NAME","AFS_LIC_ABN_ACN","AFS_LIC_START_DT","AFS_LIC_PRE_FSR","AFS_LIC_ADD_LOCAL","AFS_LIC_ADD_STATE","AFS_LIC_ADD_PCODE","AFS_LIC_ADD_COUNTRY","AFS_LIC_CONDITION"].join(",");
 const row=["AFS Licence","000443670","TRADING.COM MARKETS PTY LTD","12345678901","01/01/2012","SecDlr 12345","SYDNEY","NSW","2000","Australia",'"This licence authorises dealing in securities and derivatives."'].join(",");
 const parsed=parseAsicAfsLicenseeTsv(header+"\n"+row,source);
 assert.equal(parsed.length,1);
 assert.equal(parsed[0].registration_number,"000443670");
});


test("worker audit persists phase start and completion events", async () => {
 const originalFetch=globalThis.fetch;
 const writes=[];
 globalThis.fetch=async (_url,init)=>{
  writes.push(JSON.parse(init.body));
  return new Response(null,{status:201});
 };
 try {
  const result=await runWithWorkerAudit(
   {SUPABASE_URL:"https://supabase.example",SUPABASE_SERVICE_ROLE_KEY:"test-only"},
   {module:"research_worker",workerName:"test-worker"},
   async ({progress})=>{
    assert.equal(await progress("load_catalogue","started"),true);
    assert.equal(await progress("load_catalogue","success"),true);
    return {ok:true};
   }
  );
  assert.deepEqual(writes.map(item=>item.event_type),[
   "task.research_worker.started",
   "task.research_worker.phase_started",
   "task.research_worker.phase_success",
   "task.research_worker.success"
  ]);
  assert.equal(writes[2].action,"phase_load_catalogue");
  assert.equal(writes[2].status,"success");
  assert.ok(Number.isInteger(writes[2].duration_ms));
  assert.equal(result.ok,true);
 } finally {
  globalThis.fetch=originalFetch;
 }
});

test("skipped worker execution is recorded as partial rather than success", async () => {
 const originalFetch=globalThis.fetch;
 const writes=[];
 globalThis.fetch=async (_url,init)=>{
  writes.push(JSON.parse(init.body));
  return new Response(null,{status:201});
 };
 try {
  const result=await runWithWorkerAudit(
   {SUPABASE_URL:"https://supabase.example",SUPABASE_SERVICE_ROLE_KEY:"test-only"},
   {module:"research_worker",workerName:"test-worker"},
   async ()=>({skipped:true,reason:"overlap"})
  );
  assert.equal(result.skipped,true);
  assert.equal(writes.at(-1).event_type,"task.research_worker.partial");
  assert.equal(writes.at(-1).status,"partial");
 } finally {
  globalThis.fetch=originalFetch;
 }
});

test("failed resumable regulator sources respect the one-hour retry cooldown",async()=>{
 const {selectDueRegulatorSources}=await import("../workers/platform-profile-research-crawler/index.mjs");
 const now=Date.parse("2026-12-17T07:15:00Z");
 const rows=selectDueRegulatorSources([
  {source_key:"cysec-recent-failure",lookup_method:"cysec_investment_firms_html",discovery_offset:20130,last_scan_status:"failed",last_checked_at:"2026-12-17T06:45:40Z"},
  {source_key:"cysec-retry-due",lookup_method:"cysec_investment_firms_html",discovery_offset:20130,last_scan_status:"failed",last_checked_at:"2026-12-17T06:00:00Z"},
  {source_key:"cysec-success-cursor",lookup_method:"cysec_investment_firms_html",discovery_offset:30,last_scan_status:"success",last_checked_at:"2026-12-17T07:14:00Z"}
 ],now);
 assert.deepEqual(rows.map(x=>x.source_key),["cysec-retry-due","cysec-success-cursor"]);
});


test("platform page attempts are bounded even when candidate pages fail before being marked seen",async()=>{
 const {shouldAttemptCandidatePage}=await import("../workers/platform-profile-research-crawler/index.mjs");
 assert.equal(shouldAttemptCandidatePage(0,4),true);
 assert.equal(shouldAttemptCandidatePage(1,4),true);
 assert.equal(shouldAttemptCandidatePage(2,4),true);
 assert.equal(shouldAttemptCandidatePage(3,4),false);
 assert.equal(shouldAttemptCandidatePage(0,1),false);
 assert.equal(shouldAttemptCandidatePage(-1,4),true);
});

test("ASIC candidate batches are bounded and preserve every candidate", () => {
  const rows = Array.from({ length: 3900 }, (_, index) => ({ index }));
  const batches = chunkArray(rows, 100);
  assert.equal(batches.length, 39);
  assert.ok(batches.every(batch => batch.length > 0 && batch.length <= 100));
  assert.equal(batches.flat().length, rows.length);
  assert.deepEqual(batches.flat().map(row => row.index), rows.map(row => row.index));
  assert.equal(chunkArray(rows, 0).length, rows.length);
});

test("AFM investment-firms XML parser retains active firms and skips ended licences", () => {
  const url = "https://www.afm.nl/export.aspx?format=xml&type=8f59acf7-047b-4009-9fa7-90a264e6f3ef";
  const xml = `<register name="beleggingsondernemingen">
    <vermelding><vermelding>Demo Markets B.V., Demo Markets, Amsterdam</vermelding><onherroepelijkdatumdoorhalingvergunning></onherroepelijkdatumdoorhalingvergunning><einddatumvergunning></einddatumvergunning><einddatumafwikkeling></einddatumafwikkeling><relatieid>11111111-1111-1111-1111-111111111111</relatieid><statutairenaam>Demo Markets B.V.</statutairenaam><handelsnaam>Demo Markets &amp; Co</handelsnaam><statutairezetel>Amsterdam</statutairezetel><land>Nederland</land><toelichting></toelichting></vermelding>
    <vermelding><vermelding>Closed Broker B.V., Closed Broker, Rotterdam</vermelding><onherroepelijkdatumdoorhalingvergunning>2025-01-01</onherroepelijkdatumdoorhalingvergunning><einddatumvergunning></einddatumvergunning><einddatumafwikkeling></einddatumafwikkeling><relatieid>22222222-2222-2222-2222-222222222222</relatieid><statutairenaam>Closed Broker B.V.</statutairenaam><handelsnaam>Closed Broker</handelsnaam><statutairezetel>Rotterdam</statutairezetel><land>Nederland</land><toelichting></toelichting></vermelding>
  </register>`;
  const result = parseAfmInvestmentFirmsXml(xml, url);
  assert.equal(result.recordsParsed, 2);
  assert.equal(result.inactiveSkipped, 1);
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].candidate_name, "Demo Markets B.V.");
  assert.equal(result.candidates[0].registration_number, "AFM relation ID: 11111111-1111-1111-1111-111111111111");
  assert.match(result.candidates[0].evidence_quote, /Demo Markets & Co/);
  assert.equal(result.candidates[0].platform_name, null);
});

test("AFM parser rejects non-official or non-investment-firms export URLs", () => {
  const xml = "<register></register>";
  assert.throws(() => parseAfmInvestmentFirmsXml(xml, "https://evil.example/export.aspx?format=xml&type=8f59acf7-047b-4009-9fa7-90a264e6f3ef"), /official investment-firms XML export URL/);
  assert.throws(() => parseAfmInvestmentFirmsXml(xml, "https://www.afm.nl/export.aspx?format=csv&type=8f59acf7-047b-4009-9fa7-90a264e6f3ef"), /official investment-firms XML export URL/);
});


test("bulk ASIC, FI, FINMA, CBI and SEC snapshots are excluded from the CPU-limited scheduled Worker", () => {
  assert.equal(shouldScanRegulatorSourceInWorker({ lookup_method: "asic_afs_licensee_tsv" }), false);
  assert.equal(shouldScanRegulatorSourceInWorker({ source_key: "SE_FI_COMPANY_REGISTER", lookup_method: "download" }), false);
  assert.equal(shouldScanRegulatorSourceInWorker({ source_key: "CH_FINMA_REGISTER", lookup_method: "download" }), false);
  assert.equal(shouldScanRegulatorSourceInWorker({ source_key: "IE_CBI_REGISTERS", lookup_method: "download" }), false);
  assert.equal(shouldScanRegulatorSourceInWorker({ source_key: "US_SEC_ACTIVE_BROKER_DEALERS", lookup_method: "download" }), false);
  assert.equal(shouldScanRegulatorSourceInWorker({ lookup_method: "esma_solr_m2m" }), true);
  assert.equal(shouldScanRegulatorSourceInWorker({ lookup_method: "bafin_company_database" }), true);
  assert.equal(shouldScanRegulatorSourceInWorker({}), true);
});


test("REGAFI entity query selects only fields from the entity dataset", async () => {
  const { REGAFI_ENTITY_SELECT_FIELDS, parseRegafiInvestmentEntities } = await import("../workers/platform-profile-research-crawler/index.mjs");
  assert.deepEqual(REGAFI_ENTITY_SELECT_FIELDS, [
    "id_referentiel","denomination","type_entite","pays","categorie","indicateur_psi","nature_autorisation","lei","siren"
  ]);
  assert.equal(REGAFI_ENTITY_SELECT_FIELDS.includes("nature_autorisation"), true);
  const rows = parseRegafiInvestmentEntities([{
    id_referentiel: "445", denomination: "Boursorama", type_entite: "Personne morale",
    pays: "FRANCE", categorie: ["Établissement de Crédit"], indicateur_psi: "True", nature_autorisation: "Agrément",
    siren: "351058151", lei: "9695003SJ7Z9C9HIGV14"
  }]);
  assert.equal(rows.length, 1);
  assert.match(rows[0].permitted_activities, /Établissement de Crédit/);
  assert.match(rows[0].permitted_activities, /Nature d'autorisation: Agrément/);
});

test("REGAFI uses the documented full JSON export without unsupported pagination parameters", async () => {
  const { buildRegafiExportUrl, normalizeRegafiExportPayload } = await import("../workers/platform-profile-research-crawler/index.mjs");
  const url = new URL(buildRegafiExportUrl());
  assert.equal(url.pathname, "/api/explore/v2.1/catalog/datasets/prd-banque-entites/exports/json");
  assert.equal(url.searchParams.has("offset"), false);
  assert.equal(url.searchParams.has("limit"), false);
  assert.equal(url.searchParams.get("select").includes("nature_autorisation"), true);
  assert.deepEqual(normalizeRegafiExportPayload([{ denomination: "Example" }]), [{ denomination: "Example" }]);
  assert.deepEqual(normalizeRegafiExportPayload({ results: [{ denomination: "Example" }] }), [{ denomination: "Example" }]);
  assert.deepEqual(normalizeRegafiExportPayload({ records: [{ denomination: "Example" }] }), [{ denomination: "Example" }]);
  assert.throws(() => normalizeRegafiExportPayload({ items: [] }), /unexpected JSON shape/);
});

test("REGAFI API key is sent only as a trimmed Apikey authorization header", async () => {
  const { buildRegafiApiHeaders } = await import("../workers/platform-profile-research-crawler/index.mjs");
  const withoutKey = buildRegafiApiHeaders(undefined);
  assert.equal(withoutKey.Accept, "application/json");
  assert.equal(withoutKey.Authorization, undefined);
  const withKey = buildRegafiApiHeaders("  test-secret-value  ");
  assert.equal(withKey.Authorization, "Apikey test-secret-value");
});

test("REGAFI upstream diagnostics expose bounded errors without leaking the API key", async () => {
  const { formatRegafiApiHttpError } = await import("../workers/platform-profile-research-crawler/index.mjs");
  const badRequest = formatRegafiApiHttpError(400, JSON.stringify({ message: "Unknown field: old_column" }));
  assert.match(badRequest, /HTTP 400/);
  assert.match(badRequest, /Unknown field: old_column/);
  assert.doesNotMatch(badRequest, /REGAFI_API_KEY/);
  const unauthorized = formatRegafiApiHttpError(401, JSON.stringify({ error: "invalid test-secret-value" }), "test-secret-value");
  assert.match(unauthorized, /HTTP 401/);
  assert.match(unauthorized, /configure REGAFI_API_KEY/);
  assert.doesNotMatch(unauthorized, /test-secret-value/);
  const forbidden = formatRegafiApiHttpError(403, "forbidden");
  assert.match(forbidden, /configure REGAFI_API_KEY/);
  const serverError = formatRegafiApiHttpError(500, "  upstream   unavailable  ");
  assert.match(serverError, /upstream unavailable/);
  assert.doesNotMatch(serverError, /configure REGAFI_API_KEY/);
});

test("platform scan failures are classified and summaries are safely bounded",()=>{
  assert.deepEqual(classifyPlatformScanError("HTTP 403: Just a moment..."),{code:"http_403",summary:"HTTP 403: Just a moment..."});
  assert.equal(classifyPlatformScanError("HTTP 429: Too many requests").code,"http_429");
  assert.equal(classifyPlatformScanError("request timed out after 8000ms").code,"timeout");
  assert.equal(classifyPlatformScanError("getaddrinfo ENOTFOUND broker.example").code,"dns");
  assert.equal(classifyPlatformScanError("").code,"none");
  const safe=classifyPlatformScanError("Fetch failed https://example.com/path?token=secret");
  assert.equal(safe.code,"network");
  assert.equal(safe.summary,"Fetch failed https://example.com/path");
  assert.ok(classifyPlatformScanError("x".repeat(400)).summary.length<=240);
});


test("scheduled research execution awaits the full audited task", async () => {
  const originalFetch=globalThis.fetch;
  const writes=[];
  globalThis.fetch=async (_url,init)=>{
    writes.push(JSON.parse(init.body));
    return new Response(null,{status:201});
  };
  let completed=false;
  try {
    const result=await runScheduledResearch(
      {SUPABASE_URL:"https://supabase.example",SUPABASE_SERVICE_ROLE_KEY:"test-only"},
      async (_env,progress)=>{
        await progress("long_work","started");
        await new Promise(resolve=>setTimeout(resolve,40));
        await progress("long_work","success");
        completed=true;
        return {ok:true};
      }
    );
    assert.equal(completed,true);
    assert.equal(result.ok,true);
    assert.deepEqual(writes.map(item=>item.event_type),[
      "task.platform_profile_research_crawler.started",
      "task.platform_profile_research_crawler.phase_started",
      "task.platform_profile_research_crawler.phase_success",
      "task.platform_profile_research_crawler.success"
    ]);
  } finally {
    globalThis.fetch=originalFetch;
  }
});
