"use client";
import { useMemo, useState } from "react";
import Link from "next/link";

type MarketItem = { market?: string; market_en?: string; product_type?: string; product_types?: string[]; availability?: string; verification_status?: string };
type DetailRow = { key: string; label: string; value: unknown; emptyText: string };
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
export function PlatformDirectory({platforms}:{platforms:Platform[]}) {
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
