"use client";
import { useMemo, useState } from "react";
import Link from "next/link";

type MarketItem = { market?: string; market_en?: string; product_type?: string; product_types?: string[]; availability?: string; verification_status?: string };
type DetailRow = { key: string; label: string; value: unknown; emptyText: string };
type RankingMetric = { platform_id:string; source_category?:string; metric_type:"trading_volume"|"user_count"|"positive_reviews"|"negative_reviews"; metric_value:number|string; metric_unit:string; period_label:string|null; source_name:string; source_url:string; methodology:string|null; sample_size:number|null; observed_at:string; verification_status:string };
type ReviewCount = { platform_id:string; total:number; positive:number; negative:number };
type Platform = {
  id:string; name:string; name_en:string|null; slug:string; category:string;
  region:string|null; founded_info?:string|null; founded_info_en?:string|null; description_zh:string|null; verification_status:string;
  last_verified_at:string|null; website_url:string|null; instruments:unknown;
  legal_entities?:unknown; regulators?:unknown; fees?:unknown; execution_notes?:unknown;
  risk_records?:unknown; downloads?:unknown[]; evidence?:unknown[]; logo_url?:string|null;
};
const markets = [
  {key:"forex",label:"外汇市场",aliases:["外汇","forex","spot currencies","currencies"]},
  {key:"gold",label:"黄金及贵金属",aliases:["黄金","贵金属","gold","precious metals","us spot gold"]},
  {key:"stocks",label:"股票市场",aliases:["股票","股份","股市","stocks","shares","equities"]},
  {key:"futures",label:"期货市场",aliases:["期货","futures"]},
  {key:"crypto",label:"加密资产市场",aliases:["加密货币","加密资产","cryptocurrency","crypto"]},
  {key:"indices",label:"指数市场",aliases:["指数","股指","指数期货","indices"]},
  {key:"commodities",label:"大宗商品",aliases:["大宗商品","商品","commodities"]},
  {key:"bonds",label:"债券市场",aliases:["债券","国债","公司债","bonds"]},
  {key:"options",label:"期权市场",aliases:["期权","股票期权","指数期权","options"]},
  {key:"funds",label:"基金及ETF",aliases:["基金","共同基金","交易所交易基金","etf","funds"]},
];
const verification:Record<string,string>={verified:"已验证",corroborated:"部分验证",partially_verified:"部分验证",under_review:"部分验证",unverified:"未验证",pending_staff_review:"未验证",pending:"未验证"};
const fieldLabels:Record<string,string>={legal_name:"法律实体",entity_name:"法律实体",regulator:"监管机构",regulator_name:"监管机构",registration_number:"牌照/登记编号",firm_reference_number:"监管注册号",jurisdiction:"司法辖区",market:"市场",instrument:"交易品种",product:"产品",asset_class:"资产类别",fee_type:"费用类型",amount:"金额",currency:"币种",details:"说明",notes:"备注",source_url:"来源链接",source_name:"来源",source:"来源",title:"标题",summary_zh:"摘要",verification_status:"核验状态",device_type:"设备",label_zh:"名称",version_label:"版本",download_url:"下载链接",official_source_url:"官方来源",verified_at:"核验日期",record_status:"登记状态",authorization_scope:"授权范围",checked_at:"核验日期",observed_at:"记录日期"};
function getMarkets(p:Platform) {
  const raw=(p.instruments as {market_categories?:MarketItem[]}|null)?.market_categories;
  if(Array.isArray(raw)&&raw.length) {
    const values=raw.flatMap(x=>[x.market,x.market_en,x.product_type,...(x.product_types??[])].filter(Boolean).map(v=>String(v).toLocaleLowerCase()));
    const found=markets.filter(m=>m.aliases.some(a=>values.some(v=>v.includes(a.toLocaleLowerCase())||a.toLocaleLowerCase().includes(v))));
    if(found.length) return found.map(m=>m.key);
  }
  return [p.category||"other"];
}
function parseValue(value:unknown):unknown {
  if(typeof value==="string") { try { return JSON.parse(value); } catch { return value; } }
  return value;
}
function detailText(value:unknown):string {
  const data=parseValue(value);
  const flatten=(v:any):string=>{
    if(v===null||v===undefined||v==="") return "";
    if(Array.isArray(v)) return v.map(flatten).filter(Boolean).join("；");
    if(typeof v==="object") return Object.entries(v).map(([k,x])=>`${fieldLabels[k]??k.replaceAll("_"," ")}：${flatten(x)}`).filter(Boolean).join("；");
    return String(v);
  };
  return flatten(data);
}
function DetailContent({value,emptyText}:{value:unknown;emptyText:string}) {
  const data=parseValue(value);
  if(data===null||data===undefined||data===""||(Array.isArray(data)&&data.length===0)||(typeof data==="object"&&!Array.isArray(data)&&Object.keys(data as object).length===0)) return <span className="muted">{emptyText}</span>;
  const render=(v:any,path:string):any=>{
    if(v===null||v===undefined||v==="") return <span className="muted">暂无</span>;
    if(Array.isArray(v)) return <ul style={{margin:".25rem 0",paddingLeft:"1.25rem"}}>{v.map((x,i)=><li key={path+i}>{render(x,path+i)}</li>)}</ul>;
    if(typeof v==="object") return <dl style={{margin:".25rem 0"}}>{Object.entries(v).map(([k,x])=><div key={path+k} style={{marginBottom:".4rem"}}><dt style={{fontWeight:650}}>{fieldLabels[k]??k.replaceAll("_"," ")}</dt><dd style={{margin:0,overflowWrap:"anywhere"}}>{render(x,path+k)}</dd></div>)}</dl>;
    if(typeof v==="string"&&/^https?:\/\//i.test(v)) return <a href={v} target="_blank" rel="noreferrer">打开来源 ↗</a>;
    return String(v);
  };
  return <div style={{overflowWrap:"anywhere"}}>{render(data,"root")}</div>;
}
function platformStatusTone(status:string) {
  if(status==="verified") return {background:"#dcfce7",border:"#86efac",color:"#166534",label:"已验证"};
  if(["corroborated","partially_verified","under_review"].includes(status)) return {background:"#fef3c7",border:"#fcd34d",color:"#92400e",label:"部分验证"};
  return {background:"#fee2e2",border:"#fca5a5",color:"#991b1b",label:"未验证"};
}
function platformInitials(name:string) {
  const words=name.trim().split(/\s+/).filter(Boolean);
  if(words.length>1) return words.slice(0,2).map(x=>Array.from(x)[0]).join("").toUpperCase();
  return Array.from(name.trim()).slice(0,2).join("").toUpperCase() || "—";
}
function platformLogoSources(platform:Platform) {
  const sources:string[]=[];
  if(platform.logo_url) sources.push(platform.logo_url);
  if(platform.website_url) {
    try {
      const host=new URL(platform.website_url).hostname;
      sources.push("https://www.google.com/s2/favicons?domain="+encodeURIComponent(host)+"&sz=128");
    } catch {}
  }
  return [...new Set(sources)];
}
function PlatformBrandTile({platform,onActivate}:{platform:Platform;onActivate:()=>void}) {
  const [logoAttempt,setLogoAttempt]=useState(0);
  const tone=platformStatusTone(platform.verification_status);
  const logoSources=platformLogoSources(platform);
  const logo=logoSources[logoAttempt]??null;
  return <button type="button" onClick={onActivate} aria-label={platform.name+"，"+tone.label+"，点击查看平台资料"} title={tone.label+" · "+platform.name}
    style={{display:"inline-flex",alignItems:"center",gap:".55rem",maxWidth:"100%",minHeight:44,padding:".45rem .7rem",border:"1px solid "+tone.border,borderRadius:6,background:tone.background,color:tone.color,font:"inherit",fontWeight:750,cursor:"pointer",textAlign:"left"}}>
    {logo?<img src={logo} alt={platform.name+" 标志"} width={28} height={28} onError={()=>setLogoAttempt(current=>Math.min(current+1,logoSources.length))} style={{width:28,height:28,objectFit:"contain",borderRadius:4,background:"#fff",padding:2,flex:"0 0 28px"}}/>:
      <span aria-hidden="true" style={{display:"inline-flex",alignItems:"center",justifyContent:"center",width:28,height:28,borderRadius:4,background:"rgba(255,255,255,.78)",color:tone.color,fontSize:".72rem",fontWeight:800,flex:"0 0 28px"}}>{platformInitials(platform.name)}</span>}
    <span style={{overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{platform.name}</span>
  </button>;
}
function PlatformQuickView({platform}:{platform:Platform}) {
  const [open,setOpen]=useState(false);
  const [pinned,setPinned]=useState(false);
  const [activeRow,setActiveRow]=useState<string|null>(null);
  const [pinnedRow,setPinnedRow]=useState<string|null>(null);
  const rows:DetailRow[]=[
    {key:"country",label:"国家 / 地区",value:platform.region,emptyText:"国家或地区资料待补充"},
    {key:"founded",label:"成立时间",value:platform.founded_info,emptyText:"成立时间待补充"},
    {key:"headquarters",label:"总部及法律实体",value:platform.legal_entities,emptyText:"总部及法律实体资料待补充"},
    {key:"regulation",label:"监管机构与牌照",value:platform.regulators,emptyText:"监管登记资料待补充"},
    {key:"markets",label:"交易市场与品种",value:platform.instruments,emptyText:"交易市场及品种待补充"},
    {key:"fees",label:"点差、佣金与费用",value:platform.fees,emptyText:"费用资料待补充；空白不代表免费"},
    {key:"users",label:"用户数量",value:null,emptyText:"暂无可核验的公开用户数量"},
    {key:"execution",label:"执行质量与滑点",value:platform.execution_notes,emptyText:"暂无已核验的执行与滑点说明"},
    {key:"risk",label:"风险记录",value:platform.risk_records,emptyText:"暂无已完成核验并公开的风险记录"},
    {key:"downloads",label:"官方软件下载",value:platform.downloads,emptyText:"暂无已核验的官方软件下载入口"},
    {key:"evidence",label:"官方证据与来源",value:platform.evidence,emptyText:"暂无已公开的官方证据"}
  ];
  const selected=rows.find(r=>r.key===(pinnedRow??activeRow));
  const preview=(row:DetailRow)=> {
    if(!pinnedRow) setActiveRow(row.key);
  };
  const clearDetail=()=>{setPinnedRow(null);setActiveRow(null);};
  const closeAll=()=>{setOpen(false);setPinned(false);clearDetail();};
  return <article onMouseEnter={()=>setOpen(true)} onFocus={()=>setOpen(true)} onMouseLeave={()=>{if(!pinned){setOpen(false);clearDetail();}}} style={{position:"relative",display:"inline-flex",alignItems:"center",gap:".4rem",minHeight:54}}>
    <PlatformBrandTile platform={platform} onActivate={()=>{if(pinned){setPinned(false);setOpen(false);clearDetail();}else{setOpen(true);setPinned(true);clearDetail();}}}/>
    <small className="muted" style={{maxWidth:140,fontSize:".72rem"}}>{platform.region||"地区待补充"}</small>
    {open&&<div id={`quick-view-${platform.id}`} role="region" aria-label={`${platform.name}平台属性`}
      onMouseEnter={()=>setOpen(true)}
      onMouseLeave={()=>{if(!pinned){setOpen(false);clearDetail();}}}
      onContextMenu={e=>{e.preventDefault();closeAll();}}
      style={{position:"absolute",zIndex:40,top:"calc(100% + .25rem)",left:0,width:"min(1040px, 96vw)",maxWidth:"96vw",maxHeight:"min(76vh, 680px)",overflow:"auto",background:"var(--card, #fff)",color:"var(--foreground, #171717)",border:"1px solid var(--border, #cbd5e1)",borderRadius:10,boxShadow:"0 14px 38px rgba(0,0,0,.2)",padding:".9rem"}}>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:".7rem",marginBottom:".55rem"}}>
        <strong>{platform.name} · 平台属性</strong>
        <button type="button" className="btn secondary" onClick={closeAll}>关闭</button>
      </div>
      <p className="muted" style={{fontSize:".8rem",marginTop:0}}>悬停或点击任一属性查看详细资料；点击后详情固定。右键可取消详情固定。手机端请点击操作。</p>
      <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit, minmax(min(100%, 300px), 1fr))",gap:".85rem",alignItems:"start"}}>
      <div style={{overflowX:"auto",minWidth:0}}>
        <table style={{width:"100%",borderCollapse:"collapse",textAlign:"left",fontSize:".88rem"}}>
          <thead><tr><th style={{padding:".5rem",borderBottom:"1px solid var(--border, #ddd)"}}>平台属性</th><th style={{padding:".5rem",borderBottom:"1px solid var(--border, #ddd)"}}>内容</th><th style={{padding:".5rem",borderBottom:"1px solid var(--border, #ddd)"}}>操作</th></tr></thead>
          <tbody>{rows.map(row=>{
            const text=detailText(row.value);
            const summary=text?(text.length>88?text.slice(0,88)+"…":text):row.emptyText;
            const active=(pinnedRow??activeRow)===row.key;
            return <tr key={row.key} tabIndex={0} onMouseEnter={()=>preview(row)} onFocus={()=>preview(row)}
              onClick={()=>{setActiveRow(row.key);setPinnedRow(row.key);}}
              onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();setActiveRow(row.key);setPinnedRow(row.key);}}}
              onContextMenu={e=>{e.preventDefault();e.stopPropagation();clearDetail();}}
              aria-label={row.label+"，查看详细信息"}
              style={{background:active?"var(--muted, #f1f5f9)":"transparent",cursor:"pointer"}}>
              <th scope="row" style={{padding:".58rem .5rem",borderBottom:"1px solid var(--border, #e5e7eb)",whiteSpace:"nowrap"}}>{row.label}</th>
              <td style={{padding:".58rem .5rem",borderBottom:"1px solid var(--border, #e5e7eb)",maxWidth:330,overflowWrap:"anywhere"}}>{summary}</td>
              <td style={{padding:".58rem .5rem",borderBottom:"1px solid var(--border, #e5e7eb)"}}>
                <button type="button" className="btn secondary" style={{whiteSpace:"nowrap"}} aria-expanded={active}
                  onClick={()=>{setActiveRow(row.key);setPinnedRow(row.key);}}>查看</button>
              </td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      {selected&&<aside data-layer="3" role="dialog" aria-label={selected.label+"第三级详细信息"} aria-live="polite" onContextMenu={e=>{e.preventDefault();clearDetail();}}
        style={{position:"relative",zIndex:2,marginTop:".85rem",padding:"1rem",border:"2px solid #2563eb",borderRadius:10,background:"var(--card, #fff)",boxShadow:"0 8px 24px rgba(37,99,235,.14)"}}>
        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:".6rem",flexWrap:"wrap",paddingBottom:".65rem",borderBottom:"1px solid var(--border, #cbd5e1)"}}>
          <div>
            <div style={{fontSize:".72rem",fontWeight:800,letterSpacing:".04em",color:"#2563eb"}}>第三级 · 属性详细资料</div>
            <strong style={{display:"block",marginTop:".2rem",fontSize:"1rem"}}>{selected.label}</strong>
          </div>
          <div style={{display:"flex",alignItems:"center",gap:".45rem"}}>
            <span style={{fontSize:".72rem",padding:".2rem .45rem",borderRadius:99,background:pinnedRow===selected.key?"#dcfce7":"#dbeafe",color:pinnedRow===selected.key?"#166534":"#1d4ed8"}}>{pinnedRow===selected.key?"已固定":"悬停预览"}</span>
            <button type="button" className="btn secondary" onClick={clearDetail}>返回第二级属性表</button>
          </div>
        </div>
        <div style={{marginTop:".7rem",fontSize:".92rem",lineHeight:1.65,minHeight:36}}><DetailContent value={selected.value} emptyText={selected.emptyText}/></div>
      </aside>}
      </div>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:".5rem",marginTop:".65rem"}}>
        {platform.website_url?<a href={platform.website_url} target="_blank" rel="noreferrer">平台官网 ↗</a>:<span className="muted">平台官网待补充</span>}
        <Link href={`/platforms/${platform.slug}`}>完整档案 →</Link>
      </div>
    </div>}
  </article>;
}
function percentileScores(values:Map<string,number>) {
  const sorted=[...values.entries()].sort((a,b)=>a[1]-b[1]);
  const scores=new Map<string,number>();
  sorted.forEach(([id],index)=>scores.set(id,sorted.length<=1?100:Math.round(index/(sorted.length-1)*100)));
  return scores;
}
function PlatformRanking({platforms,metrics,reviewCounts}:{platforms:Platform[];metrics:RankingMetric[];reviewCounts:ReviewCount[]}) {
  const latest=new Map<string,Map<string,RankingMetric>>();
  for(const metric of metrics) {
    if(!["verified","corroborated"].includes(metric.verification_status)) continue;
    if((metric.metric_type==="trading_volume"||metric.metric_type==="user_count")&&!["regulatory_filing","audited_report"].includes(metric.source_category??"")) continue;
    if((metric.metric_type==="positive_reviews"||metric.metric_type==="negative_reviews")&&!["independent_review","platform_review"].includes(metric.source_category??"")) continue;
    const bucket=latest.get(metric.platform_id)??new Map<string,RankingMetric>();
    const current=bucket.get(metric.metric_type);
    if(!current||new Date(metric.observed_at).getTime()>new Date(current.observed_at).getTime()) bucket.set(metric.metric_type,metric);
    latest.set(metric.platform_id,bucket);
  }
  const metricTypes:RankingMetric["metric_type"][]=["trading_volume","user_count","positive_reviews","negative_reviews"];
  const marketBoards=markets.map(market=>{
    const items=platforms.filter(p=>getMarkets(p).includes(market.key));
    const makeGroups=(type:"trading_volume"|"user_count")=>{
      const groups=new Map<string,{platform:Platform;metric:RankingMetric}[]>();
      for(const platform of items) {
        const metric=latest.get(platform.id)?.get(type);
        if(!metric||!metric.metric_unit?.trim()||!metric.period_label?.trim()) continue;
        const key=JSON.stringify([metric.metric_unit.trim().toLowerCase(),metric.period_label.trim().toLowerCase()]);
        const list=groups.get(key)??[]; list.push({platform,metric}); groups.set(key,list);
      }
      return [...groups.entries()].map(([key,entries])=>({key,unit:entries[0].metric.metric_unit,period:entries[0].metric.period_label,entries:entries.sort((a,b)=>Number(b.metric.metric_value)-Number(a.metric.metric_value))})).sort((a,b)=>b.entries.length-a.entries.length||a.key.localeCompare(b.key));
    };
    const cohorts=new Map<RankingMetric["metric_type"],Map<string,RankingMetric>>();
    for(const type of metricTypes) {
      const groups=new Map<string,RankingMetric[]>();
      for(const p of items) {
        const m=latest.get(p.id)?.get(type);
        if(!m||!m.metric_unit?.trim()||!m.period_label?.trim()) continue;
        const key=JSON.stringify([m.metric_unit.trim().toLowerCase(),m.period_label.trim().toLowerCase()]);
        const list=groups.get(key)??[]; list.push(m); groups.set(key,list);
      }
      const selected=[...groups.entries()].sort((a,b)=>b[1].length-a[1].length||a[0].localeCompare(b[0]))[0];
      cohorts.set(type,new Map((selected?.[1]??[]).map(m=>[m.platform_id,m])));
    }
    const eligible=items.map(platform=>{
      const bucket=new Map(metricTypes.flatMap(type=>{const m=cohorts.get(type)?.get(platform.id);return m?[[type,m] as [RankingMetric["metric_type"],RankingMetric]]:[]}));
      const periods=new Set([...bucket.values()].map(m=>m.period_label?.trim().toLowerCase()).filter(Boolean));
      return metricTypes.every(type=>bucket.has(type))&&periods.size===1?{platform,bucket}:null;
    }).filter((x):x is {platform:Platform;bucket:Map<RankingMetric["metric_type"],RankingMetric>}=>x!==null);
    const pct=(type:RankingMetric["metric_type"],reverse=false)=>{
      const sorted=[...eligible].sort((a,b)=>Number(a.bucket.get(type)!.metric_value)-Number(b.bucket.get(type)!.metric_value));
      return new Map(sorted.map((x,i)=>[x.platform.id,sorted.length<=1?100:(reverse?sorted.length-1-i:i)/(sorted.length-1)*100]));
    };
    const vs=pct("trading_volume"), us=pct("user_count"), ps=pct("positive_reviews"), ns=pct("negative_reviews");
    const vr=new Map([...eligible].sort((a,b)=>Number(b.bucket.get("trading_volume")!.metric_value)-Number(a.bucket.get("trading_volume")!.metric_value)).map((x,i)=>[x.platform.id,i+1]));
    const ur=new Map([...eligible].sort((a,b)=>Number(b.bucket.get("user_count")!.metric_value)-Number(a.bucket.get("user_count")!.metric_value)).map((x,i)=>[x.platform.id,i+1]));
    const overall=eligible.map(x=>{
      const id=x.platform.id;
      return {platform:x.platform,score:((vs.get(id)??0)*5+(us.get(id)??0)*4+(ps.get(id)??0)-(ns.get(id)??0))/11,
        volume:x.bucket.get("trading_volume")!,users:x.bucket.get("user_count")!,volumeRank:vr.get(id),userRank:ur.get(id),
        positive:Number(x.bucket.get("positive_reviews")!.metric_value),negative:Number(x.bucket.get("negative_reviews")!.metric_value),
        sources:[x.bucket.get("positive_reviews")!,x.bucket.get("negative_reviews")!],community:reviewCounts.find(r=>r.platform_id===id)};
    }).sort((a,b)=>b.score-a.score);
    return { ...market,key:market.key,items,volumeGroups:makeGroups("trading_volume"),userGroups:makeGroups("user_count"),overall,eligibleCount:overall.length,excludedCount:items.length-overall.length };
  }).filter(x=>x.items.length>0);
  const [showMethod,setShowMethod]=useState(false);
  const [selectedMarket,setSelectedMarket]=useState<string|null>(null);
  const [expandedBoards,setExpandedBoards]=useState<Record<string,boolean>>({});
  const activeBoard=marketBoards.find(board=>board.key===selectedMarket)??null;
  const renderGroups=(title:string,groups:{key:string;unit:string;period:string|null;entries:{platform:Platform;metric:RankingMetric}[]}[],boardKey:string,metricKey:string)=> <div style={{marginTop:".65rem"}}>
    <strong>{title}</strong>
    {groups.length===0?<p className="muted" style={{fontSize:".82rem"}}>暂无通过来源核验的数据。</p>:groups.map(group=>{
      const groupId=boardKey+"-"+metricKey+"-"+group.key;
      const expanded=!!expandedBoards[groupId];
      const visible=expanded?group.entries:group.entries.slice(0,10);
      return <div key={group.key} style={{marginTop:".45rem",padding:".55rem",background:"var(--surface-secondary, rgba(127,127,127,.06))",borderRadius:".45rem"}}>
        <div style={{fontSize:".78rem",fontWeight:700,marginBottom:".3rem"}}>{group.unit} · {group.period} · {expanded?"显示全部 "+visible.length+" 家":"显示前 "+visible.length+" 名 / 共 "+group.entries.length+" 家"} {group.entries.length<2&&<span className="muted">· 暂无可比平台，暂不排名</span>}</div>
        <div style={{overflowX:"auto"}}><table style={{width:"100%",borderCollapse:"collapse",fontSize:".82rem",textAlign:"left"}}>
          <thead><tr>{["名次","平台 / 三级详情","披露值","来源"].map(v=><th key={v} style={{padding:".35rem",borderBottom:"1px solid var(--border, #ddd)"}}>{v}</th>)}</tr></thead>
          <tbody>{visible.map((entry,i)=><tr key={entry.platform.id}>
            <td style={{padding:".4rem",borderBottom:"1px solid var(--border, #ddd)"}}>{group.entries.length>1?i+1:"—"}</td>
            <td style={{padding:".4rem",borderBottom:"1px solid var(--border, #ddd)",minWidth:220}}><PlatformQuickView platform={entry.platform}/></td>
            <td style={{padding:".4rem",borderBottom:"1px solid var(--border, #ddd)"}}>{Number(entry.metric.metric_value).toLocaleString()} {entry.metric.metric_unit}</td>
            <td style={{padding:".4rem",borderBottom:"1px solid var(--border, #ddd)"}}><a href={entry.metric.source_url} target="_blank" rel="noreferrer">{entry.metric.source_name} ↗</a><small className="muted" style={{display:"block"}}>{entry.metric.methodology}</small></td>
          </tr>)}</tbody>
        </table></div>
        {group.entries.length>10&&<button type="button" className="btn secondary" style={{marginTop:".55rem"}} onClick={()=>setExpandedBoards(current=>({...current,[groupId]:!current[groupId]}))}>{expanded?"收起排名":"显示更多排名（剩余 "+(group.entries.length-10)+" 家）"}</button>}
      </div>;
    })}
  </div>;
  return <section className="card" aria-labelledby="platform-overall-ranking" style={{marginBottom:"1.25rem"}}>
    <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:".7rem",flexWrap:"wrap"}}>
      <div><h2 id="platform-overall-ranking" style={{margin:"0 0 .25rem"}}>平台市场排名</h2><p className="muted" style={{margin:0,fontSize:".84rem"}}>三级浏览：第一级选择市场；第二级查看排名（默认前十，点击显示更多）；第三级悬停或点击平台查看详细属性。</p></div>
      <button type="button" className="btn secondary" onClick={()=>setShowMethod(v=>!v)}>{showMethod?"收起排名规则":"查看排名规则"}</button>
    </div>
    {showMethod&&<div className="notice" style={{marginTop:".8rem"}}>
      <strong>综合评分权重：5 / 4 / +1 / -1</strong>
      <ul style={{margin:".35rem 0",paddingLeft:"1.25rem"}}><li>交易量：+5（最高权重）</li><li>用户数量：+4</li><li>正面评价数量：+1</li><li>负面评价数量：-1（扣分）</li></ul>
      <p style={{margin:".35rem 0"}}>每项只在同一市场内、相同统计单位和统计周期的可比组内换算为百分位分数；四项指标还必须采用同一统计周期，再按上述系数计算：(交易量分×5 + 用户数分×4 + 正面评价分 - 负面评价分) ÷ 11。四项数据必须全部存在且通过来源核验，否则平台不进入综合排名。</p>
      <p style={{margin:".35rem 0"}}>交易量和客户数量只接受监管申报、监管披露或经审计的正式报告；监管登记用于核对法律实体、牌照和监管状态。评价数据使用可追溯的评价平台或本站已审核评价，并保留来源链接。不同单位或统计周期不直接混算；没有明确统计周期的数据不参与排名。</p>
      <p style={{margin:".35rem 0"}}>不接受付费排名或平台广告。排名仅作资料比较，不代表监管背书或投资建议。</p>
    </div>}
    <div style={{marginTop:"1rem"}}>
      <h3 style={{margin:"0 0 .6rem"}}>第一级：选择市场</h3>
      <div style={{display:"flex",flexWrap:"wrap",gap:".55rem"}}>
        {marketBoards.map(board=><button key={board.key} type="button" aria-pressed={selectedMarket===board.key} onClick={()=>setSelectedMarket(current=>current===board.key?null:board.key)}
          style={{display:"inline-flex",alignItems:"center",gap:".45rem",padding:".6rem .85rem",border:"1px solid "+(selectedMarket===board.key?"var(--foreground, #222)":"var(--border, #cbd5e1)"),borderRadius:8,background:selectedMarket===board.key?"var(--muted, #f1f5f9)":"var(--card, #fff)",color:"inherit",font:"inherit",fontWeight:700,cursor:"pointer"}}>
          <span>{board.label}</span><small className="muted">{board.items.length} 家</small><span aria-hidden="true">{selectedMarket===board.key?"▾":"›"}</span>
        </button>)}
      </div>
    </div>
    {activeBoard&&<section style={{marginTop:"1rem",paddingTop:".9rem",borderTop:"1px solid var(--border, #ddd)"}}>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:".6rem",flexWrap:"wrap"}}>
        <h3 style={{margin:0}}>第二级：{activeBoard.label}排名</h3>
        <button type="button" className="btn secondary" onClick={()=>setSelectedMarket(null)}>返回市场列表</button>
      </div>
      <p className="muted" style={{fontSize:".8rem",margin:".4rem 0 .7rem"}}>每个排名默认只展示前十名；点击“显示更多排名”可展开其余名次。悬停或点击平台名称可查看第三级属性详情。</p>
      {renderGroups("交易量排名",activeBoard.volumeGroups,activeBoard.key,"volume")}
      {renderGroups("用户数量排名",activeBoard.userGroups,activeBoard.key,"users")}
      <section style={{marginTop:"1rem",paddingTop:".8rem",borderTop:"1px solid var(--border, #ddd)"}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"baseline",gap:".5rem",flexWrap:"wrap"}}>
          <h3 style={{margin:0}}>{activeBoard.label}综合排名</h3>
          <small className="muted">符合完整条件 {activeBoard.eligibleCount} 家 · 暂不参与 {activeBoard.excludedCount} 家</small>
        </div>
        {activeBoard.overall.length===0?<p className="muted" style={{marginTop:".6rem"}}>目前没有满足四项完整数据和来源核验要求的平台，因此暂不公布综合名次。</p>:<>
          <div style={{overflowX:"auto",marginTop:".65rem"}}><table style={{width:"100%",borderCollapse:"collapse",textAlign:"left",fontSize:".88rem"}}>
            <thead><tr>{["综合序号","平台 / 三级详情","综合分","交易量排名 / 数值（×5）","用户数量排名 / 数值（×4）","正面评价（+1）","负面评价（-1）","评价统计 / 引用来源"].map(v=><th key={v} style={{padding:".55rem",borderBottom:"1px solid var(--border, #ddd)",whiteSpace:"nowrap"}}>{v}</th>)}</tr></thead>
            <tbody>{(expandedBoards[activeBoard.key+"-overall"]?activeBoard.overall:activeBoard.overall.slice(0,10)).map((row,i)=><tr key={row.platform.id}>
              <td style={{padding:".6rem .55rem",borderBottom:"1px solid var(--border, #e5e7eb)",fontWeight:800}}>{i+1}</td>
              <td style={{padding:".6rem .55rem",borderBottom:"1px solid var(--border, #e5e7eb)",minWidth:220}}><PlatformQuickView platform={row.platform}/></td>
              <td style={{padding:".6rem .55rem",borderBottom:"1px solid var(--border, #e5e7eb)"}}>{row.score.toFixed(1)} / 100</td>
              <td style={{padding:".6rem .55rem",borderBottom:"1px solid var(--border, #e5e7eb)"}}>第 {row.volumeRank} 名 · {Number(row.volume.metric_value).toLocaleString()} {row.volume.metric_unit}{row.volume.period_label&&<small className="muted" style={{display:"block"}}>{row.volume.period_label}</small>}</td>
              <td style={{padding:".6rem .55rem",borderBottom:"1px solid var(--border, #e5e7eb)"}}>第 {row.userRank} 名 · {Number(row.users.metric_value).toLocaleString()} {row.users.metric_unit}</td>
              <td style={{padding:".6rem .55rem",borderBottom:"1px solid var(--border, #e5e7eb)"}}>{row.positive.toLocaleString()}</td>
              <td style={{padding:".6rem .55rem",borderBottom:"1px solid var(--border, #e5e7eb)"}}>{row.negative.toLocaleString()}</td>
              <td style={{padding:".6rem .55rem",borderBottom:"1px solid var(--border, #e5e7eb)",minWidth:190}}>
                <div>本站已审核评价：{row.community?.total??0} 条（正面 {row.community?.positive??0} / 负面 {row.community?.negative??0}）</div>
                {row.sources.map(source=><div key={source.source_url}><a href={source.source_url} target="_blank" rel="noreferrer">{source.source_name} 原始引用 ↗</a></div>)}
              </td>
            </tr>)}</tbody>
          </table></div>
          {activeBoard.overall.length>10&&<button type="button" className="btn secondary" style={{marginTop:".55rem"}} onClick={()=>setExpandedBoards(current=>({...current,[activeBoard.key+"-overall"]:!current[activeBoard.key+"-overall"]}))}>{expandedBoards[activeBoard.key+"-overall"]?"收起排名":"显示更多排名（剩余 "+(activeBoard.overall.length-10)+" 家）"}</button>}
        </>}
        {activeBoard.excludedCount>0&&<p className="muted" style={{fontSize:".78rem",margin:".5rem 0 0"}}>有 {activeBoard.excludedCount} 家平台因缺少已核验的完整数据、统计周期不一致或单位不可比，暂不进入该市场综合排名。</p>}
      </section>
    </section>}
    {!activeBoard&&<p className="muted" style={{marginTop:".8rem",fontSize:".82rem"}}>请选择一个市场，进入该市场的交易量、用户数量和综合排名。</p>}
    <p className="muted" style={{fontSize:".78rem",marginBottom:0,marginTop:".8rem"}}>每个市场的各项排名独立计算。所有进入排名的数据均展示统计口径和来源；未核验或来源类型不符合要求的数据不参与计算。完整平台档案仍可查看，不受前十显示限制。</p>
  </section>;
}
export function PlatformDirectory({platforms,rankingMetrics=[],reviewCounts=[]}:{platforms:Platform[];rankingMetrics?:RankingMetric[];reviewCounts?:ReviewCount[]}) {
  const [query,setQuery]=useState(""); const [category,setCategory]=useState("all");
  const [region,setRegion]=useState("all"); const [status,setStatus]=useState("all");
  const regions=useMemo(()=>[...new Set(platforms.map(p=>p.region).filter((x):x is string=>Boolean(x)))].sort(),[platforms]);
  const filtered=useMemo(()=>{
    const q=query.trim().toLocaleLowerCase();
    return platforms.filter(p=>{
      const marketsForPlatform=getMarkets(p);
      const text=[p.name,p.name_en,p.slug,p.description_zh,p.region].filter(Boolean).join(" ").toLocaleLowerCase();
      return (!q||text.includes(q))&&(category==="all"||marketsForPlatform.includes(category))&&(region==="all"||p.region===region)&&(status==="all"||p.verification_status===status);
    });
  },[platforms,query,category,region,status]);
  const grouped=useMemo(()=>markets.map(m=>({...m,items:filtered.filter(p=>getMarkets(p).includes(m.key))})).filter(g=>g.items.length),[filtered]);
  const other=filtered.filter(p=>!markets.some(m=>getMarkets(p).includes(m.key)));
  return <>
    <PlatformRanking platforms={platforms} metrics={rankingMetrics} reviewCounts={reviewCounts}/>
    <section className="card" aria-label="平台筛选">
      <label htmlFor="platform-search">搜索平台名称、地区或介绍</label>
      <input id="platform-search" type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="例如：平台名称、英国、黄金…" />
      <div className="actions">
        <label>市场分类 <select value={category} onChange={e=>setCategory(e.target.value)}><option value="all">全部市场</option>{markets.map(m=><option key={m.key} value={m.key}>{m.label}</option>)}</select></label>
        <label>地区 <select value={region} onChange={e=>setRegion(e.target.value)}><option value="all">全部地区</option>{regions.map(x=><option key={x} value={x}>{x}</option>)}</select></label>
        <label>核验状态 <select value={status} onChange={e=>setStatus(e.target.value)}><option value="all">全部状态</option>{Object.entries(verification).filter(([k])=>!["pending"].includes(k)).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        <button type="button" className="btn secondary" onClick={()=>{setQuery("");setCategory("all");setRegion("all");setStatus("all");}}>清除筛选</button>
      </div>
      <p className="muted" aria-live="polite">符合筛选条件的平台：{filtered.length} 家。综合平台可同时出现在多个市场分组；分类依据档案中的交易品种资料，地区和产品资格仍需以开户实体为准。分组不代表推荐或排名。</p>
    </section>
    {filtered.length===0&&<div className="notice">没有符合条件的平台档案。可尝试清除筛选条件。</div>}
    {grouped.map(group=><section key={group.key} aria-labelledby={`market-${group.key}`}>
      <div className="section-heading"><h2 id={`market-${group.key}`}>{group.label}</h2><span className="muted">{group.items.length} 家平台</span></div>
      <section className="grid">{group.items.map(p=><PlatformQuickView key={p.id} platform={p} />)}</section>
    </section>)}
    {other.length>0&&<section><h2>其他市场</h2><section className="grid">{other.map(p=><PlatformQuickView key={p.id} platform={p} />)}</section></section>}
  </>;
}
