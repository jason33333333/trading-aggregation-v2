import { SectionSearch } from "@/components/SectionSearch";
import { createClient } from "@/lib/supabase/server";

export const revalidate = 3600;

export default async function PlatformSourcesPage() {
  let sources: any[] = [];
  let ready = false;
  try {
    const db = await createClient();
    const { data, error } = await db.from("platform_regulatory_sources")
      .select("source_key,regulator_name,regulator_name_en,country_code,jurisdiction,register_name,register_name_en,registry_url,coverage_zh,coverage_en,source_status,source_type,lookup_method,adapter_cursor,adapter_total,official_domain_verified,last_checked_at,last_scan_status,last_scan_error")
      .neq("source_status", "retired")
      .order("country_code")
      .order("regulator_name");
    if (error) throw error;
    sources = data ?? [];
    ready = true;
  } catch {}
  return <main className="container content-page">
    <SectionSearch placeholder="搜索监管机构、国家/地区、牌照登记入口…"/>
    <p><a href="/platforms">← 返回全球交易平台档案</a></p>
    <span className="section-kicker">PRIMARY SOURCES · OFFICIAL REGISTERS</span>
    <h1>全球金融监管官方查询入口</h1>
    <p className="muted">这里收录监管机构的官方登记查询入口，供用户核对平台背后的法律实体、牌照状态和获准业务范围。收录监管入口不代表任何平台已获授权，也不构成开户或投资推荐。自动扫描显示“成功”仅代表来源页面或接口可访问，不代表整份名录已完整导入；只有支持专用数据适配器的来源才会显示分页同步进度。</p>
    {!ready && <div className="notice">官方来源目录数据库尚未初始化。请先执行对应数据库迁移。</div>}
    {ready && sources.length === 0 && <div className="notice">目录已连接，暂未登记来源。</div>}
    <div className="grid">{sources.map(source => <article className="card" key={source.source_key}>
      <div className="actions"><span className="tag">{source.country_code} · {source.jurisdiction}</span><span className="tag">{source.source_type === "supranational_regulator" ? "跨国监管机构" : source.source_type === "government_registry" ? "政府登记机构" : "金融监管机构"}</span>{source.official_domain_verified && <span className="tag">官方域名已核对</span>}</div>
      <h2>{source.regulator_name}</h2>
      <p className="muted">{source.regulator_name_en}</p>
      <h3>{source.register_name}</h3>
      <p className="muted">{source.register_name_en}</p>
      <p>{source.coverage_zh}</p>
      <p className="muted">{source.coverage_en}</p>
      <p className="muted">自动读取方式：{source.lookup_method === "esma_solr_m2m" ? "官方机器接口（MiFID 分页同步）" : source.lookup_method === "api" ? "官方数据接口" : source.lookup_method === "download" ? "官方文件下载" : "官方查询门户"}</p>
      {source.lookup_method === "esma_solr_m2m" && <p className="muted">名录同步进度：{Number(source.adapter_cursor || 0).toLocaleString("en-US")} / {Number(source.adapter_total || 0).toLocaleString("en-US")} 条官方记录</p>}
      <p><a href={source.registry_url} target="_blank" rel="noopener noreferrer">打开监管机构官方查询入口 ↗</a></p>
      <small className="muted">来源状态：{source.source_status === "active" ? "启用" : "维护中"} · 自动扫描：{source.last_scan_status === "success" ? "成功" : source.last_scan_status === "failed" ? "访问失败，将继续轮转重试" : "等待首次扫描"} · 最后扫描：{source.last_checked_at ? new Date(source.last_checked_at).toLocaleString("zh-CN") : "未记录"}</small>{source.last_scan_status === "failed" && source.last_scan_error && <p className="muted" style={{fontSize:".78rem"}}>最近错误：{source.last_scan_error}</p>}
    </article>)}</div>
    <section className="card"><h2>如何正确理解监管信息</h2>
      <ul>
        <li>核对的是实际签约法律实体，不只是网站品牌名称。</li>
        <li>核对牌照状态、获准业务、客户类别、地域限制和有效日期。</li>
        <li>同一集团的不同子公司可能持有不同牌照，不能互相替代。</li>
        <li>登记在册不等于监管机构为其产品、收益或信用背书。</li>
        <li>查询不到结果时应标记为“尚未核实”，不能直接断言无牌或违法。</li>
      </ul>
    </section>
  </main>;
}
