import { SectionSearch } from "@/components/SectionSearch";
import { NewsFeed } from "@/components/NewsFeed";
import { createClient } from "@/lib/supabase/server";

export const metadata = {
  title: "金融监管与市场资讯 | 交易聚合",
  description: "来自官方监管机构与交易所的金融市场资讯，保留来源与原文链接。",
};

const regulatorDomains = [
  "sec.gov", "federalreserve.gov", "ecb.europa.eu", "esma.europa.eu",
  "fca.org.uk", "bankofengland.co.uk", "amf-france.org", "acpr.banque-france.fr",
  "cftc.gov", "finra.org", "asic.gov.au", "mas.gov.sg", "sfc.hk",
];
const exchangeDomains = [
  "nyse.com", "nasdaq.com", "cmegroup.com", "ice.com",
  "lseg.com", "deutsche-boerse.com", "hkex.com.hk",
];

function matchesOfficialDomain(host: string, domain: string) {
  return host === domain || host.endsWith("." + domain);
}

function classifyOfficialSource(websiteUrl: string) {
  try {
    const host = new URL(websiteUrl).hostname.toLowerCase().replace(/^www\./, "");
    if (regulatorDomains.some(domain => matchesOfficialDomain(host, domain))) return "监管机构";
    if (exchangeDomains.some(domain => matchesOfficialDomain(host, domain))) return "交易所";
  } catch {
    // Invalid or missing source URLs remain unclassified.
  }
  return "其他来源（待分类）";
}

export default async function NewsPage() {
  let items: any[] = [];
  let unavailable = false;
  try {
    const db = await createClient();
    const { data, error } = await db.from("news_items")
      .select("id,title,summary,canonical_url,source_name_snapshot,source_website_url_snapshot,published_at,fetched_at")
      .eq("status", "approved")
      .order("published_at", { ascending: false, nullsFirst: false })
      .limit(50);
    if (error) throw error;
    items = (data ?? []).map(item => ({
      ...item,
      category: classifyOfficialSource(item.source_website_url_snapshot),
    }));
  } catch {
    unavailable = true;
  }

  return (
    <main className="container content-page content-news">
      <SectionSearch placeholder="搜索资讯标题、监管机构、关键词…" />
      <span className="section-kicker">OFFICIAL MARKET & REGULATORY NEWS</span>
      <h1>金融监管与市场资讯</h1>
      <p className="muted">官方机构资讯经来源核验后可免人工审核发布，并保留机构名称、原文链接与发布时间。涉及指控、调查、处罚等内容仅代表发布机构原文所述，不代表本站独立认定事实；请会员查阅原文并自行判断。</p>
      {unavailable ? (
        <div className="notice">资讯系统暂时不可用，请稍后重试。已审核资讯不会被伪造或使用示例数据替代。</div>
      ) : !items.length ? (
        <div className="notice">暂时没有已审核发布的资讯。</div>
      ) : (
        <NewsFeed items={items} />
      )}
    </main>
  );
}
