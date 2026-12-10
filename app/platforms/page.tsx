import { createClient } from "@/lib/supabase/server";
import { PlatformDirectory } from "@/components/PlatformDirectory";

export default async function Platforms() {
  let rows: any[] = [];
  let rankingMetrics: any[] = [];
  let reviewCounts: {platform_id:string;total:number;positive:number;negative:number}[] = [];
  let ready = false;
  try {
    const db = await createClient();
    const { data, error } = await db.from("platforms")
      .select("id,name,name_en,slug,category,region,founded_info,founded_info_en,description_zh,verification_status,last_verified_at,website_url,logo_url,instruments,legal_entities,regulators,fees,execution_notes,risk_records")
      .eq("published", true).order("name");
    if (error) throw error;
    rows = data ?? [];
    if (rows.length) {
      const ids = rows.map((p:any) => p.id);
      const [metricsResult, reviewsResult] = await Promise.all([
        db.from("platform_ranking_metrics").select("platform_id,metric_type,metric_value,metric_unit,period_label,source_name,source_url,methodology,sample_size,observed_at,verification_status").in("platform_id", ids).in("verification_status", ["verified", "corroborated"]).order("observed_at", {ascending:false}),
        db.from("platform_reviews").select("platform_id,rating").in("platform_id", ids).eq("status", "approved")
      ]);
      rankingMetrics = metricsResult.data ?? [];
      const reviewMap = new Map<string,{platform_id:string;total:number;positive:number;negative:number}>();
      for (const review of reviewsResult.data ?? []) {
        const entry = reviewMap.get(review.platform_id) ?? {platform_id:review.platform_id,total:0,positive:0,negative:0};
        entry.total += 1;
        if (review.rating >= 4) entry.positive += 1;
        if (review.rating <= 2) entry.negative += 1;
        reviewMap.set(review.platform_id, entry);
      }
      reviewCounts = [...reviewMap.values()];
      const ids = rows.map((p:any) => p.id);
      const [downloadResult, evidenceResult] = await Promise.all([
        db.from("platform_downloads").select("platform_id,device_type,distribution,label_zh,label_en,download_url,official_source_url,version_label,minimum_os,region_notes,verified_at,expires_at").in("platform_id", ids).eq("verification_status", "verified").or("expires_at.is.null,expires_at.gt." + new Date().toISOString()).order("device_type"),
        db.from("platform_evidence").select("platform_id,evidence_type,title,title_en,source_name,source_url,observed_at,summary_zh,summary_en,verification_status").in("platform_id", ids).in("verification_status", ["corroborated", "verified"]).order("observed_at", { ascending: false })
      ]);
      const downloads = downloadResult.data ?? [];
      const evidence = evidenceResult.data ?? [];
      rows = rows.map((p:any) => ({
        ...p,
        downloads: downloads.filter((x:any) => x.platform_id === p.id).map(({platform_id,...rest}:any) => rest),
        evidence: evidence.filter((x:any) => x.platform_id === p.id).map(({platform_id,...rest}:any) => rest)
      }));
    }
    ready = true;
  } catch {}
  return <main className="container content-page content-platforms">
    <h1>全球交易平台档案</h1>
    <p className="muted">按实际交易品种进行多市场分类，优先覆盖外汇、黄金、股票、期货及加密货币。综合平台可同时归入多个市场。资料按来源与核验状态展示，不接受付费排名或平台广告。首批 5 家为公开预览档案；“待核验”表示尚未完成本站独立复核，不代表监管背书或投资推荐。</p>
    <p><a className="btn secondary" href="/platform-sources">查看全球金融监管官方查询入口 / Official Regulatory Registers →</a></p>
    {!ready && <div className="notice">数据库尚未连接或初始化。当前不会展示虚构平台资料；准备完成后将自动读取已发布档案。</div>}
    {ready && rows.length === 0 && <div className="notice">平台档案库已连接，目前尚无公开档案。首批档案准备中。</div>}
    {ready && rows.length > 0 && <><div className="notice">资料透明说明：列表可包含待核验的初步档案。请以对应监管机构登记及开户合同为准；未核验的费用、点差、滑点和投诉信息不会推测或补造。</div><PlatformDirectory platforms={rows} rankingMetrics={rankingMetrics} reviewCounts={reviewCounts} /></>}
    <h2>档案核验标准</h2>
    <div className="card">成立历史｜品牌与法律实体｜监管机构及登记编号｜可交易品种｜点差与佣金｜隔夜费｜入金出金｜订单执行与滑点｜用户评价｜有证据来源的风险记录｜来源链接｜适用条件｜最后更新时间。</div>
  </main>;
}
