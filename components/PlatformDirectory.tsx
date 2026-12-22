"use client";
import { useMemo, useState } from "react";
import Link from "next/link";

type MarketItem = { market?: string; market_en?: string; product_type?: string; product_types?: string[]; availability?: string; verification_status?: string };
type DetailRow = { key: string; label: string; value: unknown; emptyText: string };
type RankingMetric = { platform_id:string; source_category?:string; metric_type:"trading_volume"|"user_count"|"positive_reviews"|"negative_reviews"; metric_value:number|string; metric_unit:string; period_label:string|null; source_name:string; source_url:string; methodology:string|null; sample_size:number|null; observed_at:string; verification_status:string };
type ReviewCount = { platform_id:string; total:number; positive:number; negative:number };
type Platform = {
  id:string; name:string; name_en:string|null; slug:string; category:string;
  region:string|null; founded_info?:string|null; founded_info_en?:string|null; description_zh:string|null; description_en?:string|null; verification_status:string;
  last_verified_at:string|null; website_url:string|null; instruments:unknown;
  legal_entities?:unknown; regulators?:unknown; fees?:unknown; execution_notes?:unknown; execution_notes_en?:string|null;
  risk_records?:unknown; downloads?:unknown[]; evidence?:unknown[]; logo_url?:string|null;
  regulatory_records?:{entity_name:string;jurisdiction:string;regulator_name:string;registration_number:string|null;authorization_scope:string|null;record_status:string;verification_status:string;register_url:string;checked_at:string|null}[];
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
const verification:Record<string,string>={verified:"已核验 / Verified",corroborated:"来源交叉印证 / Corroborated",partially_verified:"部分核验 / Partially verified",under_review:"审核中 / Under review",unverified:"尚未核验 / Unverified",pending_staff_review:"待工作人员审核 / Pending staff review",pending:"待审核 / Pending"};
const fieldLabels:Record<string,string>={
  zh:"中文",en:"英文",legal_name:"法律实体",entity_name:"法律实体",regulator:"监管机构",regulator_name:"监管机构",
  registration_number:"牌照/登记编号",firm_reference_number:"监管注册号",jurisdiction:"司法辖区",
  market:"市场",market_en:"英文市场",market_categories:"市场类别",instrument:"交易品种",
  product:"产品/合约",product_types:"产品类型",asset_class:"资产类别",availability:"适用范围",
  fee_type:"费用类型",amount:"金额",currency:"币种",details:"说明",notes:"备注",
  source_url:"来源链接",official_source_url:"官方来源",official_register_url:"监管机构登记链接",
  source_name:"来源",source:"来源",title:"标题",summary_zh:"摘要",
  verification_status:"核验状态",device_type:"设备",label_zh:"名称",version_label:"版本",
  download_url:"下载链接",verified_at:"核验日期",record_status:"登记状态",
  authorization_scope:"授权范围",licence_scope:"许可业务范围",licence_type:"牌照类型",
  checked_at:"核验日期",observed_at:"记录日期",data_scope:"资料适用范围",
  pricing_records:"价格与费用记录",account_type:"账户类型",account_types:"账户类型",
  volume_basis:"成交量统计口径",tiers:"费率阶梯",maker_percent:"挂单费率（%）",
  taker_percent:"吃单费率（%）",maker_taker_fee_range_percent:"挂单/吃单费率范围（%）",
  commission:"佣金",commission_timing:"佣金收取时点",commission_basis:"佣金计算方式",
  commission_per_side_usd:"每边佣金（美元）",commission_usd_per_contract:"每合约佣金（美元）",
  commission_usd_per_100000_notional:"每10万美元名义金额佣金（美元）",
  commission_from_usd:"起始佣金（美元）",commission_from_usd_per_contract:"每合约起始佣金（美元）",
  minimum_spread_points:"最低点差（点）",minimum_spread_pips:"最低点差（pip）",
  spreads_points:"点差（点）",spreads_pips:"点差（pip）",displayed_spreads:"官方页面展示点差",
  quote_unit:"报价单位",other_costs:"其他费用",additional_fees:"额外费用",
  overnight_funding:"隔夜融资费用",overnight_swap:"隔夜掉期费用",overnight_financing:"隔夜融资费用",
  effective_date:"数据生效日期",sample_period:"数据采样周期",observation_date:"观察日期",
  region_scope:"地区范围",region_notes:"地区说明",account:"账户",plans:"收费方案",
  eligibility:"适用资格",threshold_monthly_turnover_eur:"月成交额门槛（欧元）",
  minimum_commission_eur:"最低佣金（欧元）",commission_percent:"佣金比例（%）",
  additional_exchange_platform_data_fees_usd_per_side_range:"每边交易所/平台/数据费用范围（美元）",
  retail_margin_percent:"零售客户保证金比例（%）",source_note:"来源说明",
  finCEN_registration_number:"FinCEN 注册编号",nmls_id:"NMLS 编号",
  sec_number:"SEC 编号",sec_cik:"SEC CIK",finra_crd:"FINRA CRD",
  licence_number:"牌照编号",company_number:"公司注册编号",
  important_distinction:"重要区分",not_confirmed_as_universal_products:"未确认适用于所有地区的产品"
};
const fieldLabelsEn:Record<string,string>={
  zh:"Chinese",en:"English",legal_name:"Legal entity",entity_name:"Legal entity",regulator:"Regulator",regulator_name:"Regulator",
  registration_number:"Licence / registration number",firm_reference_number:"Regulatory reference",jurisdiction:"Jurisdiction",
  market:"Market",market_en:"Market (English)",market_categories:"Market categories",instrument:"Instrument",
  product:"Product / contract",product_types:"Product types",asset_class:"Asset class",availability:"Availability",
  fee_type:"Fee type",amount:"Amount",currency:"Currency",details:"Details",notes:"Notes",
  source_url:"Source URL",official_source_url:"Official source",official_register_url:"Official register",
  source_name:"Source",source:"Source",title:"Title",summary_zh:"Summary",verification_status:"Verification status",
  device_type:"Device",label_zh:"Name",version_label:"Version",download_url:"Download URL",
  verified_at:"Verified at",record_status:"Register status",authorization_scope:"Authorization scope",
  licence_scope:"Licence scope",licence_type:"Licence type",checked_at:"Checked at",observed_at:"Observed at",
  data_scope:"Data scope",pricing_records:"Pricing records",account_type:"Account type",account_types:"Account types",
  volume_basis:"Volume basis",tiers:"Fee tiers",maker_percent:"Maker fee (%)",taker_percent:"Taker fee (%)",
  maker_taker_fee_range_percent:"Maker / taker fee range (%)",commission:"Commission",
  commission_timing:"Commission timing",commission_basis:"Commission basis",
  commission_per_side_usd:"Commission per side (USD)",commission_usd_per_contract:"Commission per contract (USD)",
  commission_usd_per_100000_notional:"Commission per USD 100,000 notional",
  commission_from_usd:"Commission from (USD)",commission_from_usd_per_contract:"Commission from per contract (USD)",
  minimum_spread_points:"Minimum spread (points)",minimum_spread_pips:"Minimum spread (pips)",
  spreads_points:"Spreads (points)",spreads_pips:"Spreads (pips)",displayed_spreads:"Published spread quotes",
  quote_unit:"Quote unit",other_costs:"Other costs",additional_fees:"Additional fees",
  overnight_funding:"Overnight funding",overnight_swap:"Overnight swap",overnight_financing:"Overnight financing",
  effective_date:"Effective date",sample_period:"Sample period",observation_date:"Observation date",
  region_scope:"Regional scope",region_notes:"Regional notes",account:"Account",plans:"Plans",eligibility:"Eligibility",
  threshold_monthly_turnover_eur:"Monthly turnover threshold (EUR)",minimum_commission_eur:"Minimum commission (EUR)",
  commission_percent:"Commission (%)",additional_exchange_platform_data_fees_usd_per_side_range:"Additional exchange / platform / data fees per side (USD)",
  retail_margin_percent:"Retail margin (%)",source_note:"Source note",finCEN_registration_number:"FinCEN registration number",
  nmls_id:"NMLS ID",sec_number:"SEC number",sec_cik:"SEC CIK",finra_crd:"FINRA CRD",
  licence_number:"Licence number",company_number:"Company number",important_distinction:"Important distinction",
  not_confirmed_as_universal_products:"Products not confirmed for all regions"
};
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
    if(typeof v==="object") return Object.entries(v).map(([k,x])=>`${(fieldLabels[k]?fieldLabels[k]+" / "+(fieldLabelsEn[k]??k.replaceAll("_"," ")):k.replaceAll("_"," "))}：${flatten(x)}`).filter(Boolean).join("；");
    return String(v);
  };
  return flatten(data);
}
function DetailContent({value,emptyText}:{value:unknown;emptyText:string}) {
  const data=parseValue(value);
  if(data===null||data===undefined||data===""||(Array.isArray(data)&&data.length===0)||(typeof data==="object"&&!Array.isArray(data)&&Object.keys(data as object).length===0)) return <span className="muted">{emptyText}</span>;
  const render=(v:any,path:string):any=>{
    if(v===null||v===undefined||v==="") return <span className="muted">暂无</span>;
    if(typeof v==="string"){
      const statusLabels:Record<string,string>={pending_staff_review:"待工作人员审核 / Pending staff review",pending_independent_review:"待独立核验 / Pending independent review",unverified:"尚未核验 / Unverified",partially_verified:"部分核验 / Partially verified",verified:"已核验 / Verified",corroborated:"来源交叉印证 / Corroborated"};
      if(statusLabels[v]) return statusLabels[v];
    }
    if(Array.isArray(v)) return <ul style={{margin:".25rem 0",paddingLeft:"1.25rem"}}>{v.map((x,i)=><li key={path+i}>{render(x,path+i)}</li>)}</ul>;
    if(typeof v==="object") return <dl style={{margin:".25rem 0"}}>{Object.entries(v).map(([k,x])=><div key={path+k} style={{marginBottom:".4rem"}}><dt style={{fontWeight:650}}>{fieldLabels[k]?fieldLabels[k]+" / "+(fieldLabelsEn[k]??k.replaceAll("_"," ")):k.replaceAll("_"," ")}</dt><dd style={{margin:0,overflowWrap:"anywhere"}}>{render(x,path+k)}</dd></div>)}</dl>;
    if(typeof v==="string"&&/^https?:\/\//i.test(v)) return <a href={v} target="_blank" rel="noreferrer">打开来源 ↗</a>;
    return String(v);
  };
  return <div style={{overflowWrap:"anywhere"}}>{render(data,"root")}</div>;
}
function platformStatusTone(status:string) {
  if(status==="verified") return {background:"#dcfce7",border:"#86efac",color:"#166534",label:"已核验 / Verified"};
  if(["corroborated","partially_verified","under_review"].includes(status)) return {background:"#fef3c7",border:"#fcd34d",color:"#92400e",label:"部分核验 / Partially verified"};
  return {background:"#fee2e2",border:"#fca5a5",color:"#991b1b",label:"尚未核验 / Unverified"};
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
function isCountBasedTradingMetricUnit(unit?:string|null){return /trades?|orders|contracts/i.test(unit??"");}
function getTradingMetricRankingTitle(unit?:string|null){
  const value=unit??"";
  if(/contracts/i.test(value))return "合约数排名";
  if(/trades?|orders/i.test(value))return "成交笔数排名";
  return "交易额/成交量排名";
}
function PlatformQuickView({platform,metrics=[]}:{platform:Platform;metrics?:RankingMetric[]}) {
  const [open,setOpen]=useState(false);
  const [pinned,setPinned]=useState(false);
  const [activeRow,setActiveRow]=useState<string|null>(null);
  const [pinnedRow,setPinnedRow]=useState<string|null>(null);
  const platformMetrics=metrics.filter(metric=>metric.platform_id===platform.id&&["trading_volume","user_count"].includes(metric.metric_type)&&["verified","corroborated"].includes(metric.verification_status));
  const metricDetails=(type:"trading_volume"|"user_count")=>platformMetrics.filter(metric=>metric.metric_type===type).map(metric=>({
    metric:metric.metric_type==="user_count"?"用户数量":isCountBasedTradingMetricUnit(metric.metric_unit)?getTradingMetricRankingTitle(metric.metric_unit).replace("排名","统计"):"交易额/成交量",
    value:Number(metric.metric_value).toLocaleString("en-US"),
    unit:({
      total_clients_end_period:"期末客户总数",
      total_clients_including_wholesale_partner_end_clients:"期末客户总数（含批发合作伙伴终端客户）",
      active_clients:"活跃客户数",
      active_clients_trading:"交易业务活跃客户数（去重）",
      active_clients_investing:"投资业务活跃客户数（去重）",
      active_clients_quarter:"季度活跃客户数",
      active_clients_9m:"九个月累计活跃客户数",
      active_customers:"活跃客户数",
      active_customers_quarter:"季度活跃客户数",
      active_customers_ytd:"年初至今活跃客户数",
      total_accounts:"账户总数",
      customer_accounts:"客户账户数",
      us_retail_forex_customer_accounts:"美国零售外汇客户账户数（非自主账户）",
      executed_orders:"成交订单笔数",
      trades:"成交笔数",
      daily_average_revenue_trades:"日均客户收益交易笔数",
      CFD_lots:"CFD成交手数",
      USD_millions_CFD_notional:"CFD名义成交额（百万美元）",
      funded_accounts_including_acquired_wallet_users:"已注资账户（含收购钱包用户）",
      executed_trades_capital_markets_ecc:"资本市场/ECC成交笔数",
      executed_trades_cryptoassets:"加密资产成交笔数",
      funded_customers:"已注资客户数",
      average_monthly_active_customers_q3:"季度平均月活客户数（去重）",
      funded_customers_period_end:"期末已注资客户数",
      investment_accounts:"投资账户数",
      USD_billions_equity_notional:"股票名义成交额（十亿美元）",
      USD_billions_crypto_notional:"加密资产名义成交额（十亿美元）",
      options_contracts:"期权合约数",
      event_contracts:"事件合约数",
      active_clients_trading_and_investing:"年度活跃客户（交易及投资）",
      client_accounts:"客户账户数",
      active_customers_total_unique:"集团去重活跃客户数",
      active_customers_otc_derivatives:"OTC衍生品活跃客户数",
      active_customers_exchange_traded_derivatives:"交易所衍生品活跃客户数",
      active_customers_crypto:"加密资产活跃客户数",
      active_customers_stock_investing:"股票交易及投资活跃客户数",
      monthly_transacting_users_quarterly_average:"季度平均月交易用户（MTU）",
      USD_billions_total_trading_volume:"总交易量（十亿美元）",
      USD_billions_crypto_spot_volume:"加密现货成交额（十亿美元）",
      USD_billions_derivatives_volume:"衍生品成交额（十亿美元）",
      USD_billions_stablecoin_volume:"稳定币交易额（十亿美元）",
      funded_accounts:"已注资账户数",
      USD_trillions_total_transaction_volume:"总平台交易额（万亿美元）",
      registered_users:"注册用户数",
      brokerage_accounts:"证券账户数",
      HKD_trillions_total_trading_volume:"总交易额（万亿港元）",
      HKD_trillions_us_stocks_trading_volume:"美股成交额（万亿港元）",
      HKD_billions_hk_stocks_trading_volume:"港股成交额（十亿港元）"
    } as Record<string,string>)[metric.metric_unit]??metric.metric_unit,
    raw_unit:metric.metric_unit,
    period:metric.period_label,
    source:metric.source_name,
    source_url:metric.source_url,
    methodology:metric.methodology,
    verification:metric.verification_status,
    observed_at:metric.observed_at
  }));
  const rows:DetailRow[]=[
    {key:"description",label:"平台介绍 / Overview",value:{zh:platform.description_zh,en:platform.description_en},emptyText:"平台介绍待补充 / Platform overview pending"},
    {key:"country",label:"国家 / 地区 / Country / region",value:platform.region,emptyText:"国家或地区资料待补充 / Country or region pending"},
    {key:"founded",label:"成立时间 / Founding history",value:{zh:platform.founded_info,en:platform.founded_info_en},emptyText:"成立时间待补充 / Founding history pending"},
    {key:"headquarters",label:"总部及法律实体 / Legal entities",value:platform.legal_entities,emptyText:"总部及法律实体资料待补充 / Legal entities pending"},
    {key:"regulation",label:"监管机构与牌照 / Regulators & licences",value:platform.regulators,emptyText:"监管登记资料待补充 / Regulatory information pending"},
    {key:"official_licenses",label:"政府监管机构官方登记 / Official regulatory register",value:(platform.regulatory_records??[]).map(record=>({
      legal_entity:record.entity_name,jurisdiction:record.jurisdiction,regulator:record.regulator_name,
      registration_number:record.registration_number,authorization_scope:record.authorization_scope,
      register_status:record.record_status,
      site_review_status:record.verification_status==="verified"?"本站已最终核验 / Finally verified by site":"官方来源已匹配，本站最终审核待完成 / Official source matched; final site review pending",
      checked_at:record.checked_at,official_register_url:record.register_url
    })),emptyText:"暂无符合公开条件的政府监管机构官方有效登记记录 / No eligible official register record"},
    {key:"markets",label:"交易市场与品种 / Markets & instruments",value:platform.instruments,emptyText:"交易市场及品种待补充 / Markets and instruments pending"},
    {key:"fees",label:"点差、佣金与费用 / Spreads, commissions & fees",value:platform.fees,emptyText:"费用资料待补充；空白不代表免费 / Fee data pending; blank does not mean free"},
    {key:"volume",label:"交易量及成交统计 / Trading volume & activity",value:metricDetails("trading_volume"),emptyText:"暂无可核验的公开交易额、成交量或成交笔数数据 / No verifiable public trading-volume data"},
    {key:"users",label:"用户数量 / User count",value:metricDetails("user_count"),emptyText:"暂无可核验的公开用户数量 / No verifiable public user count"},
    {key:"execution",label:"执行质量与滑点 / Execution quality & slippage",value:{zh:platform.execution_notes,en:platform.execution_notes_en},emptyText:"暂无已核验的执行与滑点说明 / No verified execution or slippage disclosure"},
    {key:"risk",label:"风险记录 / Risk records",value:platform.risk_records,emptyText:"暂无已完成核验并公开的风险记录 / No verified public risk record"},
    {key:"downloads",label:"官方软件下载 / Official software downloads",value:platform.downloads,emptyText:"暂无已核验的官方软件下载入口 / No verified official software download"},
    {key:"evidence",label:"官方证据与来源 / Official evidence & sources",value:platform.evidence,emptyText:"暂无已公开的官方证据 / No public verified evidence"}
  ];
  const selected=rows.find(r=>r.key===(pinnedRow??activeRow));
  const preview=(row:DetailRow)=> {
    if(!pinnedRow) setActiveRow(row.key);
  };
  const clearDetail=()=>{setPinnedRow(null);setActiveRow(null);};
  const closeAll=()=>{setOpen(false);setPinned(false);clearDetail();};
  return <article onMouseEnter={()=>setOpen(true)} onFocus={()=>setOpen(true)} onMouseLeave={()=>{if(!pinned){setOpen(false);clearDetail();}}} style={{position:"relative",display:"inline-flex",alignItems:"center",gap:".4rem",minHeight:54}}>
    <PlatformBrandTile platform={platform} onActivate={()=>{if(pinned){setPinned(false);setOpen(false);clearDetail();}else{setOpen(true);setPinned(true);clearDetail();}}}/>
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
      <div className="platform-quick-view-layout" style={{display:"grid",gridTemplateColumns:"repeat(auto-fit, minmax(min(100%, 300px), 1fr))",gap:".85rem",alignItems:"start"}}>
      <div className="platform-attribute-table-wrap" style={{overflowX:"auto",minWidth:0}}>
        <table className="platform-attribute-table" style={{width:"100%",borderCollapse:"collapse",textAlign:"left",fontSize:".88rem"}}>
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
function PlatformRanking({platforms,metrics,reviewCounts,pendingCandidateCount}:{platforms:Platform[];metrics:RankingMetric[];reviewCounts:ReviewCount[];pendingCandidateCount:number}) {
  const latest=new Map<string,Map<string,RankingMetric>>();
  for(const metric of metrics) {
    if(!["verified","corroborated"].includes(metric.verification_status)) continue;
    if((metric.metric_type==="trading_volume"||metric.metric_type==="user_count")&& !["regulatory_filing","audited_report","company_release"].includes(metric.source_category??"")) continue;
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
      const platformById=new Map(items.map(platform=>[platform.id,platform]));
      const newestByPlatformUnitPeriod=new Map<string,{platform:Platform;metric:RankingMetric}>();
      for(const metric of metrics){
        if(metric.metric_type!==type||!["verified","corroborated"].includes(metric.verification_status))continue;
        if(!["regulatory_filing","audited_report","company_release"].includes(metric.source_category??""))continue;
        const metricUnit=metric.metric_unit?.trim();
        const metricPeriod=metric.period_label?.trim();
        if(!metricUnit||!metricPeriod)continue;
        const platform=platformById.get(metric.platform_id);
        if(!platform)continue;
        const key=JSON.stringify([metric.platform_id,metricUnit.toLowerCase(),metricPeriod.toLowerCase()]);
        const current=newestByPlatformUnitPeriod.get(key);
        if(!current||new Date(metric.observed_at).getTime()>new Date(current.metric.observed_at).getTime()){
          newestByPlatformUnitPeriod.set(key,{platform,metric});
        }
      }
      for(const {platform,metric} of newestByPlatformUnitPeriod.values()){
        const key=JSON.stringify([metric.metric_unit!.trim().toLowerCase(),metric.period_label!.trim().toLowerCase()]);
        const list=groups.get(key)??[];list.push({platform,metric});groups.set(key,list);
      }
      return [...groups.entries()].map(([key,entries])=>({key,unit:entries[0].metric.metric_unit,period:entries[0].metric.period_label??"",
        entries:entries.sort((a,b)=>Number(b.metric.metric_value)-Number(a.metric.metric_value))}))
        .sort((a,b)=>b.entries.length-a.entries.length||a.key.localeCompare(b.key));
    };
    const cohorts=new Map<RankingMetric["metric_type"],Map<string,RankingMetric>>();
    for(const type of metricTypes){
      const groups=new Map<string,RankingMetric[]>();
      for(const p of items){
        const metric=latest.get(p.id)?.get(type);
        if(!metric||!metric.metric_unit?.trim()||!metric.period_label?.trim())continue;
        if(type==="trading_volume"&&isCountBasedTradingMetricUnit(metric.metric_unit))continue;
        const key=JSON.stringify([metric.metric_unit.trim().toLowerCase(),metric.period_label.trim().toLowerCase()]);
        const list=groups.get(key)??[];list.push(metric);groups.set(key,list);
      }
      const selected=[...groups.entries()].sort((a,b)=>b[1].length-a[1].length||a[0].localeCompare(b[0]))[0];
      cohorts.set(type,new Map((selected?.[1]??[]).map(metric=>[metric.platform_id,metric])));
    }
    const eligible=items.map(platform=>{
      const bucket=new Map(metricTypes.flatMap(type=>{const metric=cohorts.get(type)?.get(platform.id);return metric?[[type,metric] as [RankingMetric["metric_type"],RankingMetric]]:[]}));
      const periods=new Set([...bucket.values()].map(metric=>metric.period_label?.trim().toLowerCase()).filter(Boolean));
      return metricTypes.every(type=>bucket.has(type))&&periods.size===1?{platform,bucket}:null;
    }).filter((item):item is {platform:Platform;bucket:Map<RankingMetric["metric_type"],RankingMetric>}=>item!==null);
    const pct=(type:RankingMetric["metric_type"])=>{
      const sorted=[...eligible].sort((a,b)=>Number(a.bucket.get(type)!.metric_value)-Number(b.bucket.get(type)!.metric_value));
      return new Map(sorted.map((item,index)=>[item.platform.id,sorted.length<=1?100:index/(sorted.length-1)*100]));
    };
    const volumeScore=pct("trading_volume"),userScore=pct("user_count"),positiveScore=pct("positive_reviews"),negativePenalty=pct("negative_reviews");
    const overall=eligible.map(item=>{
      const id=item.platform.id;
      return {platform:item.platform,score:((volumeScore.get(id)??0)*5+(userScore.get(id)??0)*4+(positiveScore.get(id)??0)-(negativePenalty.get(id)??0))/11};
    }).sort((a,b)=>b.score-a.score);
    const volumeGroups=makeGroups("trading_volume");
    const userGroups=makeGroups("user_count");
    const rankedPlatformIds=new Set([...volumeGroups,...userGroups].flatMap(group=>group.entries.map(entry=>entry.platform.id)));
    const pendingRankingItems=items.filter(platform=>!rankedPlatformIds.has(platform.id));
    return {...market,key:market.key,items,volumeGroups,userGroups,overall,pendingRankingItems,
      eligibleCount:overall.length,excludedCount:items.length-overall.length};
  }).filter(board=>board.items.length>0);
  const unclassifiedPlatforms=platforms.filter(platform=>platform.category==="other"&&!((platform.instruments as {market_categories?:MarketItem[]}|null)?.market_categories?.length));
  const unclassifiedCount=unclassifiedPlatforms.length;
  const marketClassifiedCount=platforms.length-unclassifiedCount;
  const websiteCount=platforms.filter(platform=>!!platform.website_url?.trim()).length;
  const defaultRankedBoard=marketBoards.find(board=>board.volumeGroups.some(group=>group.entries.length>1)||board.userGroups.some(group=>group.entries.length>1))??marketBoards[0]??null;
  const [selectedMarket,setSelectedMarket]=useState<string|null>(()=>defaultRankedBoard?.key??null);
  const [expanded,setExpanded]=useState<Record<string,boolean>>({});
  const [showUnclassified,setShowUnclassified]=useState(false);
  const activeBoard=marketBoards.find(board=>board.key===selectedMarket)??null;
  const renderRanked=(title:string,entries:{platform:Platform;metric?:RankingMetric;score?:number}[],key:string,unitLabel?:string)=>{
    const showAll=!!expanded[key],visible=showAll?entries:entries.slice(0,10);
    const isComparable=entries.length>1;
    return <section style={{marginTop:".9rem"}}>
      <div style={{display:"flex",alignItems:"baseline",justifyContent:"space-between",gap:".5rem",flexWrap:"wrap"}}>
        <h4 style={{margin:0}}>{entries.length===1?title.replace("排名","披露数据"):title}</h4>
        <small className="muted">{entries.length} 家披露该口径 · {isComparable?"可横向比较":"仅1家，暂不构成横向排名"}</small>
      </div>
      {entries.length===0?<p className="muted" style={{fontSize:".82rem"}}>暂无足够且可比的已核验数据。</p>:
        <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(min(100%,260px),1fr))",gap:".35rem",marginTop:".5rem"}}>
          {visible.map((entry,index)=><div key={entry.platform.id} style={{display:"flex",alignItems:"center",gap:".5rem",minWidth:0,padding:".25rem .35rem",borderBottom:"1px solid var(--border, #e5e7eb)"}}>
            <strong aria-label={isComparable?"第 "+(index+1)+" 名":"暂不排名"} style={{width:26,flex:"0 0 26px",textAlign:"center",fontVariantNumeric:"tabular-nums"}}>{isComparable?index+1:"—"}</strong>
            <div style={{minWidth:0,flex:1}}><PlatformQuickView platform={entry.platform} metrics={metrics}/></div>
            {entry.metric&&<strong style={{fontSize:".88rem",fontVariantNumeric:"tabular-nums",whiteSpace:"nowrap"}}>{Number(entry.metric.metric_value).toLocaleString("en-US")}</strong>}
          </div>)}
        </div>}
      {entries.length>10&&<button type="button" className="btn secondary" style={{marginTop:".5rem"}} onClick={()=>setExpanded(current=>({...current,[key]:!current[key]}))}>{showAll?"收起排名":"显示更多排名（+"+(entries.length-10)+"）"}</button>}
      {unitLabel&&<small className="muted" style={{display:"block",marginTop:".25rem"}}>{unitLabel}</small>}
    </section>;
  };
  return <section className="card" aria-labelledby="platform-overall-ranking" style={{marginBottom:"1rem"}}>
    <div aria-label="平台目录收录与发现统计" style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(min(100%,190px),1fr))",gap:".6rem",marginBottom:"1rem"}}>
      <div style={{padding:".8rem",border:"1px solid var(--border, #cbd5e1)",borderRadius:8}}><small className="muted">公开档案记录总数</small><div style={{fontSize:"1.45rem",fontWeight:800}}>{platforms.length.toLocaleString()}</div><small className="muted">包含未分类机构记录，不等于已确认平台数量</small></div>
      <div style={{padding:".8rem",border:"1px solid #86efac",borderRadius:8,background:"#f0fdf4"}}><small style={{color:"#166534"}}>已归入市场分类的档案</small><div style={{fontSize:"1.45rem",fontWeight:800,color:"#166534"}}>{marketClassifiedCount.toLocaleString()}</div><small style={{color:"#166534"}}>仍需逐家核验经营身份及资质</small></div>
      <div style={{padding:".8rem",border:"1px solid #fcd34d",borderRadius:8,background:"#fffbeb"}}><small style={{color:"#92400e"}}>未分类 / 身份待核验机构记录</small><div style={{fontSize:"1.45rem",fontWeight:800,color:"#92400e"}}>{unclassifiedCount.toLocaleString()}</div><small style={{color:"#92400e"}}>不计入具体市场排名</small></div>
      <div style={{padding:".8rem",border:"1px solid var(--border, #cbd5e1)",borderRadius:8}}><small className="muted">已登记官网地址</small><div style={{fontSize:"1.45rem",fontWeight:800}}>{websiteCount.toLocaleString()}</div><small className="muted">未登记官网的记录仍需补充核验</small></div>
      <div style={{padding:".8rem",border:"1px solid #93c5fd",borderRadius:8,background:"#eff6ff"}}><small style={{color:"#1e40af"}}>监管来源待核验候选</small><div style={{fontSize:"1.45rem",fontWeight:800,color:"#1e40af"}}>{pendingCandidateCount.toLocaleString()}</div><small style={{color:"#1e40af"}}>独立候选队列，不是已确认平台</small></div>
    </div>
    <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:".7rem",flexWrap:"wrap"}}>
      <div><h2 id="platform-overall-ranking" style={{margin:"0 0 .2rem"}}>全球平台排名</h2><p className="muted" style={{margin:0,fontSize:".82rem"}}>按市场查看用户数量、交易额/成交量及成交笔数；仅在指标单位及统计周期一致时排名，列表显示实际披露数值。点击平台标志查看档案。</p></div>
      <small className="muted">档案记录：{platforms.length.toLocaleString()} · 市场分类：{marketClassifiedCount.toLocaleString()} · 不设收录上限</small>
    </div>
    <div style={{display:"flex",flexWrap:"wrap",gap:".45rem",marginTop:".85rem"}}>
      {markets.map(market=>{
        const count=platforms.filter(platform=>getMarkets(platform).includes(market.key)).length;
        return <button key={market.key} type="button" aria-pressed={selectedMarket===market.key}
          onClick={()=>setSelectedMarket(current=>current===market.key?null:market.key)}
          style={{padding:".5rem .7rem",border:"1px solid "+(selectedMarket===market.key?"var(--foreground, #222)":"var(--border, #cbd5e1)"),borderRadius:7,background:selectedMarket===market.key?"var(--muted, #f1f5f9)":"var(--card, #fff)",color:"inherit",font:"inherit",fontWeight:700,cursor:"pointer"}}>
          {market.label} <small className="muted">{count}</small>
        </button>;
      })}
    </div>
    {activeBoard&&<section style={{marginTop:".9rem",paddingTop:".8rem",borderTop:"1px solid var(--border, #ddd)"}}>
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:".5rem"}}>
        <h3 style={{margin:0}}>{activeBoard.label}排名</h3>
        <button type="button" className="btn secondary" onClick={()=>setSelectedMarket(null)}>收起市场</button>
      </div>
      {activeBoard.volumeGroups.map(group=>renderRanked(getTradingMetricRankingTitle(group.unit),group.entries,activeBoard.key+"-volume-"+group.key,group.unit+" · "+group.period))}
      {activeBoard.userGroups.map(group=>renderRanked("用户数量排名",group.entries,activeBoard.key+"-users-"+group.key,group.unit+" · "+group.period))}
      {renderRanked("综合排名",activeBoard.overall,activeBoard.key+"-overall", "综合评分仅纳入同一统计周期且同时披露可比交易额/成交量、用户数量、正面评价和负面评价的平台；成交笔数及合约数单独排名，不混入综合交易额评分。按交易额/成交量百分位×5、用户数量百分位×4、正面评价百分位×1、负面评价百分位×-1计算。当前符合条件 "+activeBoard.eligibleCount+" 家，未纳入 "+activeBoard.excludedCount+" 家。")}
      <section style={{marginTop:"1rem",paddingTop:".8rem",borderTop:"1px dashed var(--border, #cbd5e1)"}}>
        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:".5rem",flexWrap:"wrap"}}>
          <h4 style={{margin:0}}>已收录、待补排名数据</h4>
          <small className="muted">{activeBoard.pendingRankingItems.length} 家</small>
        </div>
        <p className="muted" style={{fontSize:".8rem",margin:".3rem 0"}}>这些平台已进入该市场档案，但目前没有可核验、可比较的交易额/成交量、成交笔数或用户数量数据，因此暂不编造名次。资料补齐后会自动进入相应榜单。</p>
        {activeBoard.pendingRankingItems.length===0?<p className="muted">本市场暂无待补排名数据的平台。</p>:<>
          <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(min(100%,230px),1fr))",gap:".35rem",marginTop:".5rem"}}>
            {(expanded[activeBoard.key+"-pending"]?activeBoard.pendingRankingItems:activeBoard.pendingRankingItems.slice(0,20)).map(platform=><div key={platform.id} style={{display:"flex",alignItems:"center",gap:".4rem",minWidth:0}}><PlatformQuickView platform={platform} metrics={metrics}/></div>)}
          </div>
          {activeBoard.pendingRankingItems.length>20&&<button type="button" className="btn secondary" style={{marginTop:".5rem"}} onClick={()=>setExpanded(current=>({...current,[activeBoard.key+"-pending"]:!current[activeBoard.key+"-pending"]}))}>{expanded[activeBoard.key+"-pending"]?"收起":"显示全部待排名平台（"+activeBoard.pendingRankingItems.length+"）"}</button>}
        </>}
      </section>
    </section>}
    {!activeBoard&&<p className="muted" style={{fontSize:".82rem",margin:".7rem 0 0"}}>选择市场查看交易量、用户数量及综合排名。没有可靠数据的平台不会被估算排名。</p>}
    {unclassifiedPlatforms.length>0&&<section style={{marginTop:"1rem",paddingTop:".8rem",borderTop:"1px dashed var(--border, #cbd5e1)"}}>
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:".5rem",flexWrap:"wrap"}}>
        <div><h3 style={{margin:"0 0 .2rem"}}>未分类 / 机构身份待确认</h3><p className="muted" style={{margin:0,fontSize:".8rem"}}>这些记录尚未确认具体交易市场或平台经营身份，不参与市场排名。</p></div>
        <button type="button" className="btn secondary" onClick={()=>setShowUnclassified(value=>!value)}>{showUnclassified?"收起名单":"查看名单（"+unclassifiedPlatforms.length+"）"}</button>
      </div>
      {showUnclassified&&<div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(min(100%,250px),1fr))",gap:".4rem",marginTop:".65rem"}}>
        {unclassifiedPlatforms.map(platform=><div key={platform.id} style={{minWidth:0}}><PlatformQuickView platform={platform} metrics={metrics}/></div>)}
      </div>}
    </section>}
    <p className="muted" style={{fontSize:".75rem",marginBottom:0,marginTop:".75rem"}}>数据按来源、单位及统计周期核验；不接受付费排名或平台广告。每日扫描不代表所有来源都能自动公开查询，无法访问或需要人工验证码的登记册会标记为未完成。</p>
  </section>;
}
export function PlatformDirectory({platforms,rankingMetrics=[],reviewCounts=[],pendingCandidateCount=0}:{platforms:Platform[];rankingMetrics?:RankingMetric[];reviewCounts?:ReviewCount[];pendingCandidateCount?:number}) {
  const [query,setQuery]=useState("");
  const normalizedQuery=query.trim().toLocaleLowerCase();
  const filtered=useMemo(()=>{
    if(!normalizedQuery)return [];
    return platforms.filter(platform=>{
      const searchable=[
        platform.name,platform.name_en,platform.slug,platform.description_zh,platform.region,platform.founded_info,
        detailText(platform.legal_entities),detailText(platform.regulators),detailText(platform.instruments),
        detailText(platform.fees),detailText(platform.risk_records),detailText(platform.evidence),detailText(platform.regulatory_records)
      ].filter(Boolean).join(" ").toLocaleLowerCase();
      return searchable.includes(normalizedQuery);
    });
  },[platforms,normalizedQuery]);
  return <>
    <PlatformRanking platforms={platforms} metrics={rankingMetrics} reviewCounts={reviewCounts} pendingCandidateCount={pendingCandidateCount}/>
    <section className="card platform-search-sticky" aria-label="全球平台搜索" style={{marginTop:"1rem"}}>
      <h2 style={{marginTop:0}}>查找平台</h2>
      <label htmlFor="platform-search">输入平台品牌、法律实体、国家、监管机构或牌照编号</label>
      <div style={{display:"flex",gap:".5rem",alignItems:"center",flexWrap:"wrap",marginTop:".35rem"}}>
        <input id="platform-search" type="search" value={query} onChange={event=>setQuery(event.target.value)}
          placeholder="例如：OANDA、XTB Ltd、FCA、522157、英国…" style={{flex:"1 1 320px",minWidth:0}}/>
        <button type="button" className="btn secondary" onClick={()=>setQuery("")} disabled={!query}>清除</button>
      </div>
      {!normalizedQuery&&<p className="muted" style={{fontSize:".82rem",marginBottom:0}}>平台不再以目录列表形式铺开。输入关键词查询，或从上方排名榜单进入平台。</p>}
      {normalizedQuery&&<p className="muted" aria-live="polite" style={{fontSize:".82rem"}}>找到 {filtered.length} 个匹配结果。</p>}
      {normalizedQuery&&filtered.length===0&&<p className="muted">暂未找到匹配平台。可尝试品牌英文名、法律实体全称或监管登记编号。</p>}
      {filtered.length>0&&<div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(min(100%,240px),1fr))",gap:".65rem"}}>
        {filtered.map(platform=><div key={platform.id} style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:".5rem",padding:".45rem",borderBottom:"1px solid var(--border, #e5e7eb)"}}>
          <PlatformQuickView platform={platform}/>
          <Link href={"/platforms/"+platform.slug} style={{whiteSpace:"nowrap",fontSize:".82rem"}}>查询详情 →</Link>
        </div>)}
      </div>}
    </section>
  </>;
}
