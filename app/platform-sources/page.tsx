import { SectionSearch } from "@/components/SectionSearch";
import { createClient } from "@/lib/supabase/server";

export const revalidate = 3600;

type RegulatorySource = {
  source_key: string;
  regulator_name: string;
  regulator_name_en: string | null;
  country_code: string | null;
  jurisdiction: string | null;
  register_name: string | null;
  register_name_en: string | null;
  registry_url: string;
  coverage_zh: string | null;
  coverage_en: string | null;
  source_status: string;
  source_type: string;
  lookup_method: string | null;
  adapter_cursor: number | null;
  adapter_total: number | null;
  official_domain_verified: boolean;
  last_checked_at: string | null;
  last_scan_status: string | null;
  last_scan_error: string | null;
};

function lookupMethodLabel(method: string | null) {
  if (method === "esma_solr_m2m") return "官方机器接口（MiFID 分页同步）";
  if (method === "api") return "官方数据接口";
  if (method === "download") return "官方文件下载";
  return "官方查询门户";
}

function sourceTypeLabel(type: string) {
  if (type === "supranational_regulator") return "跨国监管机构";
  if (type === "government_registry") return "政府登记机构";
  return "金融监管机构";
}

function scanStatusLabel(status: string | null) {
  if (status === "success") return "成功（仅代表来源可访问）";
  if (status === "failed") return "访问失败，将继续轮转重试";
  return "等待首次扫描";
}

export default async function PlatformSourcesPage() {
  let sources: RegulatorySource[] = [];
  let ready = false;
  try {
    const db = await createClient();
    const { data, error } = await db.from("platform_regulatory_sources")
      .select("source_key,regulator_name,regulator_name_en,country_code,jurisdiction,register_name,register_name_en,registry_url,coverage_zh,coverage_en,source_status,source_type,lookup_method,adapter_cursor,adapter_total,official_domain_verified,last_checked_at,last_scan_status,last_scan_error")
      .neq("source_status", "retired")
      .order("country_code")
      .order("regulator_name");
    if (error) throw error;
    sources = (data ?? []) as RegulatorySource[];
    ready = true;
  } catch {}

  const groupedSources = Array.from(sources.reduce((groups, source) => {
    const country = source.country_code || "其他";
    const group = groups.get(country) ?? [];
    group.push(source);
    groups.set(country, group);
    return groups;
  }, new Map<string, RegulatorySource[]>()).entries());

  return <main className="container content-page">
    <SectionSearch placeholder="搜索监管机构、国家/地区、牌照登记入口…"/>
    <p><a href="/platforms">← 返回全球交易平台档案</a></p>
    <span className="section-kicker">PRIMARY SOURCES · OFFICIAL REGISTERS</span>
    <h1>全球金融监管官方查询入口</h1>
    <p className="muted">这里收录监管机构的官方登记查询入口，供用户核对平台背后的法律实体、牌照状态和获准业务范围。收录监管入口不代表任何平台已获授权，也不构成开户或投资推荐。自动扫描显示“成功”仅代表来源页面或接口可访问，不代表整份名录已完整导入；只有支持专用数据适配器的来源才会显示分页同步进度。</p>
    {!ready && <div className="notice">官方来源目录数据库尚未初始化。请先执行对应数据库迁移。</div>}
    {ready && sources.length === 0 && <div className="notice">目录已连接，暂未登记来源。</div>}
    <div style={{display:"grid",gap:".8rem"}}>
      {groupedSources.map(([country, countrySources], index) => <details className="card" key={country} open={index === 0}>
        <summary style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:".7rem",flexWrap:"wrap",cursor:"pointer",fontWeight:750}}>
          <span>{country} · {countrySources[0]?.jurisdiction || "监管来源"}</span>
          <span className="muted" style={{fontSize:".82rem"}}>{countrySources.length} 个官方来源</span>
        </summary>
        <div style={{display:"grid",gap:".7rem",marginTop:".85rem"}}>
          {countrySources.map(source => {
            const cursor = Math.max(0, Number(source.adapter_cursor || 0));
            const total = Math.max(0, Number(source.adapter_total || 0));
            const hasProgress = source.lookup_method === "esma_solr_m2m" && total > 0;
            const progress = hasProgress ? Math.min(100, Math.round(cursor / total * 100)) : 0;
            return <article key={source.source_key} style={{border:"1px solid var(--border,#dbe3e8)",borderRadius:12,padding:".85rem",minWidth:0}}>
              <div className="actions">
                <span className="tag">{source.country_code} · {source.jurisdiction}</span>
                <span className="tag">{sourceTypeLabel(source.source_type)}</span>
                {source.official_domain_verified && <span className="tag">官方域名已核对</span>}
              </div>
              <h2 style={{marginBottom:".2rem"}}>{source.regulator_name}</h2>
              <p className="muted" style={{marginTop:0}}>{source.regulator_name_en}</p>
              <div style={{display:"grid",gap:".5rem"}}>
                <details>
                  <summary style={{cursor:"pointer",fontWeight:700,padding:".45rem 0"}}>机构信息 / Institution</summary>
                  <div style={{padding:".25rem 0 .5rem"}}>
                    <h3>{source.register_name}</h3>
                    <p className="muted">{source.register_name_en}</p>
                    <p>{source.coverage_zh}</p>
                    <p className="muted">{source.coverage_en}</p>
                  </div>
                </details>
                <details>
                  <summary style={{cursor:"pointer",fontWeight:700,padding:".45rem 0"}}>查询方式与官方入口 / Lookup method</summary>
                  <div style={{padding:".25rem 0 .5rem"}}>
                    <p className="muted">自动读取方式：{lookupMethodLabel(source.lookup_method)}</p>
                    <a href={source.registry_url} target="_blank" rel="noopener noreferrer">打开监管机构官方查询入口 ↗</a>
                  </div>
                </details>
                <details>
                  <summary style={{cursor:"pointer",fontWeight:700,padding:".45rem 0"}}>扫描状态与同步进度 / Scan status</summary>
                  <div style={{padding:".25rem 0 .5rem",display:"grid",gap:".45rem"}}>
                    <small className="muted">来源状态：{source.source_status === "active" ? "启用" : "维护中"} · 自动扫描：{scanStatusLabel(source.last_scan_status)} · 最后扫描：{source.last_checked_at ? new Date(source.last_checked_at).toLocaleString("zh-CN") : "未记录"}</small>
                    {hasProgress && <>
                      <div style={{display:"flex",justifyContent:"space-between",gap:".5rem",fontSize:".82rem"}}>
                        <strong>名录同步进度</strong>
                        <span className="muted" style={{fontVariantNumeric:"tabular-nums"}}>{cursor.toLocaleString("en-US")} / {total.toLocaleString("en-US")} 条（{progress}%）</span>
                      </div>
                      <progress value={progress} max={100} aria-label={source.regulator_name + " 名录同步进度"} style={{width:"100%",height:12,accentColor:"var(--brand-teal,#0f766e)"}}/>
                    </>}
                    {source.last_scan_status === "failed" && source.last_scan_error && <p className="muted" style={{fontSize:".78rem",overflowWrap:"anywhere"}}>最近错误：{source.last_scan_error}</p>}
                  </div>
                </details>
              </div>
            </article>;
          })}
        </div>
      </details>)}
    </div>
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
