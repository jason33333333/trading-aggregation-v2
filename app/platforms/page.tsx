import { createClient } from "@/lib/supabase/server";
import { PlatformDirectory } from "@/components/PlatformDirectory";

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
    const candidateCountResult=await db.from("platform_regulatory_discovery_candidates")
      .select("*",{count:"exact",head:true}).eq("candidate_status","pending_review");
    if(candidateCountResult.error) console.error("Regulatory discovery candidate count query failed",candidateCountResult.error);
    else pendingCandidateCount=candidateCountResult.count??0;
    const {data:eligibleLicenses,error:licenseError}=await db.from("platform_regulatory_records")
      .select("platform_id").eq("record_status","active").eq("verification_status","verified");
    if(licenseError) throw licenseError;
    const eligiblePlatformIds=[...new Set((eligibleLicenses??[]).map((record:any)=>record.platform_id).filter(Boolean))];
    rows=eligiblePlatformIds.length
      ? await fetchAllRows<any>(()=>db.from("platforms")
          .select("id,name,name_en,slug,category,region,founded_info,founded_info_en,description_zh,verification_status,last_verified_at,website_url,logo_url,instruments,legal_entities,regulators,fees,execution_notes,risk_records")
          .eq("published",true).eq("verification_status","verified").in("id",eligiblePlatformIds).order("name"))
      : [];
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
        downloads:downloadMap.get(platform.id)??[],
        evidence:evidenceMap.get(platform.id)??[]
      }));
    }
    ready=true;
  } catch(error) {
    console.error("Global platform directory query failed",error);
  }
  return <main className="container content-page content-platforms">
    <h1>全球交易平台排名与搜索</h1>
    <p className="muted">按市场展示交易量、用户数量和综合排名。平台档案不设数量上限；首页不再铺开平台目录列表，用户可通过排名或搜索查询进入平台详情。数据仅采用可追溯来源，不接受付费排名或平台广告。</p>
    <p><a className="btn secondary" href="/platform-sources">全球金融监管官方查询入口 →</a></p>
    {!ready&&<div className="notice">平台数据库暂时无法读取。请稍后重试；不会用虚构数据填充排名。</div>}
    {ready&&rows.length===0&&<div className="notice">目前没有同时满足“公开状态 + 有效且已核验官方牌照”的平台档案。监管来源扫描发现的候选会先进入人工核验流程。</div>}
    {ready&&rows.length>0&&<>
      <div className="notice">排名和搜索只显示已收录平台；未完成独立核验的档案会明确标记。监管登记信息只适用于对应法律实体、牌照和司法辖区。</div>
      <PlatformDirectory platforms={rows} rankingMetrics={rankingMetrics} reviewCounts={reviewCounts} pendingCandidateCount={pendingCandidateCount}/>
    </>}
  </main>;
}
