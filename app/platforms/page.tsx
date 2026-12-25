import { createClient } from "@/lib/supabase/server";
import { PlatformDirectory } from "@/components/PlatformDirectory";
import { getEsmaSnapshotRecord, isOfficialGovernmentRegisterUrl } from "@/lib/platform-regulatory-snapshot.mjs";
import { isPublicPlatformDirectoryEntry } from "@/lib/platform-directory-eligibility.mjs";
import { hasVerifiedOfficialDomain } from "@/lib/platform-official-domain.mjs";

async function fetchAllRows<T>(buildQuery:()=>any):Promise<T[]> {
  const all:T[]=[];
  const pageSize=500;
  for(let offset=0;;offset+=pageSize) {
    const {data,error}=await buildQuery().range(offset,offset+pageSize-1);
    if(error)throw error;
    const page=(data??[]) as T[];
    all.push(...page);
    if(page.length<pageSize)break;
  }
  return all;
}
function chunks<T>(items:T[],size:number):T[][] {
  const result:T[][]=[];
  for(let i=0;i<items.length;i+=size)result.push(items.slice(i,i+size));
  return result;
}

export default async function Platforms() {
  let rows:any[]=[];
  let rankingMetrics:any[]=[];
  let reviewCounts:{platform_id:string;total:number;positive:number;negative:number}[]=[];
  let ready=false;
  let pendingCandidateCount=0;
  try {
    const db=await createClient();
    // These three reads are independent; run them concurrently so directory startup
    // does not pay three sequential Supabase round trips.
    const [candidateCountResult,licenseResult,publishedRowsResult,officialDomainRows]=await Promise.all([
      db.from("platform_regulatory_discovery_candidates")
        .select("*",{count:"exact",head:true}).eq("candidate_status","pending_review"),
      db.from("platform_regulatory_records")
        .select("platform_id,entity_name,jurisdiction,regulator_name,registration_number,authorization_scope,record_status,verification_status,register_url,checked_at")
        .eq("record_status","active").in("verification_status",["verified","corroborated"]),
      fetchAllRows<any>(()=>db.from("platforms")
        .select("id,name,name_en,slug,category,region,founded_info,founded_info_en,description_zh,description_en,verification_status,last_verified_at,website_url,logo_url,instruments,legal_entities,regulators,fees,execution_notes,execution_notes_en,risk_records")
        .eq("published",true).order("name")),
      fetchAllRows<any>(()=>db.from("platform_official_domain_evidence")
        .select("platform_id,website_host,verification_status,expires_at")
        .eq("verification_status","verified")
        .or("expires_at.is.null,expires_at.gt."+new Date().toISOString()))
    ]);
    if(candidateCountResult.error) console.error("Regulatory discovery candidate count query failed",candidateCountResult.error);
    else pendingCandidateCount=candidateCountResult.count??0;
    const {data:eligibleLicenses,error:licenseError}=licenseResult;
    if(licenseError) throw licenseError;
    // Only regulator-owned government register domains qualify for this public directory.
    // FINRA and other non-government industry bodies remain useful evidence but do not
    // satisfy the government-issued-licence publication rule.
    const publicEligibleLicenses=(eligibleLicenses??[]).filter((record:any)=>isOfficialGovernmentRegisterUrl(record.register_url));
    const licenseMap=new Map<string,any[]>();
    for(const record of publicEligibleLicenses) {
      const list=licenseMap.get(record.platform_id)??[];
      list.push(record);
      licenseMap.set(record.platform_id,list);
    }
    // An ESMA MiFID snapshot can provide a regulatory-linkage fallback for a
    // separately identified platform brand. The snapshot alone does not establish
    // a retail-facing brand; the final directory eligibility check below still
    // requires a classified market category and the brand's own official HTTPS site.
    const publishedRows=publishedRowsResult;
    for(const platform of publishedRows) {
      if(licenseMap.has(platform.id)) continue;
      const esmaSnapshot=getEsmaSnapshotRecord(platform);
      if(esmaSnapshot) licenseMap.set(platform.id,[esmaSnapshot]);
    }
    const officialDomainMap=new Map<string,any[]>();
    for(const evidence of officialDomainRows) {
      const list=officialDomainMap.get(evidence.platform_id)??[];
      list.push(evidence);
      officialDomainMap.set(evidence.platform_id,list);
    }
    const eligiblePlatformIds=new Set(licenseMap.keys());
    // A government-register legal entity is not automatically a retail trading platform.
    // In addition to a market category and a valid HTTPS URL, require a staff-reviewed,
    // unexpired record that binds the exact hostname to this platform brand.
    rows=publishedRows.filter((platform:any)=>
      eligiblePlatformIds.has(platform.id)
      && isPublicPlatformDirectoryEntry(platform)
      && hasVerifiedOfficialDomain(platform.website_url,officialDomainMap.get(platform.id)??[])
    );
    if(rows.length) {
      const idGroups=chunks(rows.map((platform:any)=>platform.id),200);
      const related=await Promise.all(idGroups.map(async ids=>{
        const [metrics,reviews,downloads,evidence]=await Promise.all([
          fetchAllRows<any>(()=>db.from("platform_ranking_metrics")
            .select("platform_id,metric_type,metric_value,metric_unit,period_label,source_name,source_url,source_category,methodology,sample_size,observed_at,verification_status")
            .in("platform_id",ids).in("verification_status",["verified","corroborated"]).order("observed_at",{ascending:false})),
          fetchAllRows<any>(()=>db.from("platform_reviews").select("platform_id,rating")
            .in("platform_id",ids).eq("status","approved")),
          fetchAllRows<any>(()=>db.from("platform_downloads")
            .select("platform_id,device_type,distribution,label_zh,label_en,download_url,official_source_url,version_label,minimum_os,region_notes,verified_at,expires_at")
            .in("platform_id",ids).eq("verification_status","verified")
            .or("expires_at.is.null,expires_at.gt."+new Date().toISOString()).order("device_type")),
          fetchAllRows<any>(()=>db.from("platform_evidence")
            .select("platform_id,evidence_type,title,title_en,source_name,source_url,observed_at,summary_zh,summary_en,verification_status")
            .in("platform_id",ids).in("verification_status",["corroborated","verified"]).order("observed_at",{ascending:false}))
        ]);
        return {metrics,reviews,downloads,evidence};
      }));
      const reviewMap=new Map<string,{platform_id:string;total:number;positive:number;negative:number}>();
      const downloadMap=new Map<string,any[]>();
      const evidenceMap=new Map<string,any[]>();
      for(const group of related) {
        rankingMetrics.push(...group.metrics);
        for(const review of group.reviews) {
          const entry=reviewMap.get(review.platform_id)??{platform_id:review.platform_id,total:0,positive:0,negative:0};
          entry.total++;
          if(review.rating>=4)entry.positive++;
          if(review.rating<=2)entry.negative++;
          reviewMap.set(review.platform_id,entry);
        }
        for(const row of group.downloads) {
          const list=downloadMap.get(row.platform_id)??[];
          const {platform_id,...rest}=row;list.push(rest);downloadMap.set(platform_id,list);
        }
        for(const row of group.evidence) {
          const list=evidenceMap.get(row.platform_id)??[];
          const {platform_id,...rest}=row;list.push(rest);evidenceMap.set(platform_id,list);
        }
      }
      reviewCounts=[...reviewMap.values()];
      rows=rows.map((platform:any)=>({...platform,
        regulatory_records:licenseMap.get(platform.id)??[],
        downloads:downloadMap.get(platform.id)??[],
        evidence:evidenceMap.get(platform.id)??[]
      }));
    }
    ready=true;
  } catch(error) {
    console.error("Global platform directory query failed",error);
  }
  return <main className="container content-page content-platforms">
    <span className="content-page-eyebrow">TRADING AGGREGATION / INDEPENDENT RESEARCH</span>
    <h1>全球交易平台排名与搜索</h1>
    <p className="muted">按市场展示交易量、用户数量和综合排名。平台档案不设数量上限；首页不再铺开平台目录列表，用户可通过排名或搜索查询进入平台详情。数据仅采用可追溯来源，不接受付费排名或平台广告。</p>
    <p><a className="btn secondary" href="/platform-sources">全球金融监管官方查询入口 →</a></p>
    {!ready&&<div className="notice">平台数据库暂时无法读取。请稍后重试；不会用虚构数据填充排名。</div>}
    {ready&&rows.length===0&&<div className="notice">目前没有同时满足“已发布 + 市场类别明确 + 品牌官网域名归属经人工核验 + 政府监管登记有效”的交易平台档案。仅有监管登记的法律实体不会被当作零售交易平台；监管来源扫描发现的候选会先进入人工核验流程。</div>}
    {ready&&rows.length>0&&<>
      <div className="notice">本目录仅展示已发布、市场类别明确、品牌官网域名与该品牌的关联证据经工作人员核验，且能匹配政府监管机构官方登记并显示有效状态的交易平台档案。仅出现在监管登记册中的银行、投资公司或其他法律实体，不会自动归类为零售交易平台。标注“交叉印证”的记录已匹配官方来源，但本站工作人员最终审核尚未完成；牌照仅适用于列明实体、司法辖区及授权范围，不代表品牌在全球所有地区或产品均获许可。</div>
      <PlatformDirectory platforms={rows} rankingMetrics={rankingMetrics} reviewCounts={reviewCounts} pendingCandidateCount={pendingCandidateCount}/>
    </>}
  </main>;
}
