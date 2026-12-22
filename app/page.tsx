import { SectionSearch } from "@/components/SectionSearch";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { ArrowUpRight, Bitcoin, Check, Coins, GraduationCap, Landmark, LineChart, MessagesSquare, Newspaper, Scale, Search, ShieldCheck, TrendingUp } from "lucide-react";

const marketTypes = [
  { icon: LineChart, title: "外汇市场", detail: "主要货币对、交易成本与监管实体", href: "/platforms?category=forex" },
  { icon: Coins, title: "黄金与贵金属", detail: "黄金交易平台、合约规格与风险提示", href: "/platforms?category=gold" },
  { icon: TrendingUp, title: "全球股票", detail: "市场接入、产品类型与服务信息", href: "/platforms?category=stocks" },
  { icon: Landmark, title: "期货市场", detail: "合约制度、交易所与经纪服务", href: "/platforms?category=futures" },
  { icon: Bitcoin, title: "数字资产", detail: "平台背景、产品范围与风险披露", href: "/platforms?category=crypto" },
];

const services = [
  { number: "01", icon: ShieldCheck, title: "平台尽职调查", text: "从监管实体、牌照来源、交易品种到费用与风险记录，按证据逐项了解平台。", href: "/platforms", action: "探索平台目录" },
  { number: "02", icon: Newspaper, title: "监管与市场资讯", text: "聚焦监管机构、交易所和官方公告，标注信息来源、发布时间与审核状态。", href: "/news", action: "阅读金融资讯" },
  { number: "03", icon: GraduationCap, title: "循序渐进学习", text: "从市场基础、交易机制、风险管理到分析方法，建立系统化知识框架。", href: "/academy", action: "进入知识学院" },
  { number: "04", icon: MessagesSquare, title: "交易者社区", text: "交流经验与问题；涉及平台曝光或风险指控的内容执行证据审核。", href: "/forum", action: "加入交易者社区" },
];

export default async function Home() {
  let featured: any[] = [];
  let platformReadError = false;
  let verifiedSourceCount: number | null = null;
  let publishedTotal: number | null = null;
  const categoryCounts: Record<string, number | null> = {
    forex: null, gold: null, stocks: null, futures: null, crypto: null,
  };
  try {
    const db = await createClient();
    const [{ data, error }, ...countResults] = await Promise.all([
      db.from("platforms").select("id,name,category,region,description_zh,verification_status,updated_at")
        .eq("published", true).order("updated_at", { ascending: false }).limit(3),
      ...Object.keys(categoryCounts).map(category =>
        db.from("platforms").select("id", { count: "exact", head: true })
          .eq("published", true).eq("category", category)
      ),
      db.from("platforms").select("id", { count: "exact", head: true }).eq("published", true),
      db.from("platform_regulatory_sources").select("id", { count: "exact", head: true })
        .neq("source_status", "retired").eq("official_domain_verified", true),
    ]);
    if (error) throw error;
    featured = data ?? [];
    const sourceResult = countResults.pop() as { count: number | null; error: unknown };
    const platformTotalResult = countResults.pop() as { count: number | null; error: unknown };
    const counts = countResults as { count: number | null; error: unknown }[];
    verifiedSourceCount = sourceResult.error ? null : sourceResult.count;
    publishedTotal = platformTotalResult.error ? null : platformTotalResult.count;
    Object.keys(categoryCounts).forEach((category, index) => {
      const result = counts[index];
      categoryCounts[category] = result.error ? null : result.count;
    });
  } catch {
    platformReadError = true;
    Object.keys(categoryCounts).forEach(category => { categoryCounts[category] = null; });
    verifiedSourceCount = null;
  }


  const labels: Record<string, string> = {
    forex: "外汇", gold: "黄金", stocks: "股票", futures: "期货", crypto: "数字资产", other: "其他",
  };

  return (
    <main>
      <section className="home-hero">
        <div className="hero-glow hero-glow-one"></div>
        <div className="hero-glow hero-glow-two"></div>
        <div className="hero-inner">
          <div className="hero-copy">
            <div className="eyebrow"><span className="eyebrow-dot"></span> INDEPENDENT TRADING INTELLIGENCE</div>
            <h1>看清交易世界，<br /><em>再做重要选择。</em></h1>
            <p>一个以证据和透明为基础的独立交易信息平台。了解全球交易服务商，追踪官方监管资讯，系统学习交易知识，与交易者理性交流。</p>
            <div className="hero-actions">
              <Link className="button-primary" href="/platforms">探索全球平台 <span>↗</span></Link>
              <Link className="button-ghost" href="/academy">开始系统学习 <span>→</span></Link>
            </div>
            <div className="hero-trust">
              <span><Check size={14} strokeWidth={2.2} aria-hidden="true" /> 不接受平台付费排名</span>
              <span><Check size={14} strokeWidth={2.2} aria-hidden="true" /> 重要信息标注来源</span>
              <span><Check size={14} strokeWidth={2.2} aria-hidden="true" /> 未知信息明确说明</span>
            </div>
          </div>
          <div className="hero-visual hero-directory-preview" aria-label="真实已发布平台档案预览">
            <div className="visual-topline"><span>DIRECTORY SNAPSHOT</span><span className="live-indicator">● 已发布档案</span></div>
            <div className="visual-title">先看事实，再作判断</div>
            <div className="visual-subtitle">以下内容来自平台目录，不代表推荐或排名。</div>
            <div className="hero-preview-list">
              {featured.length ? featured.map(platform => <Link href="/platforms" className="hero-preview-item" key={platform.id}>
                <span className="hero-preview-mark">{labels[platform.category] ?? "平台"}</span>
                <span className="hero-preview-copy"><b>{platform.name}</b><small>{platform.region || "服务地区待核实"}</small></span>
                <span className="hero-preview-status">{platform.verification_status === "verified" ? "已核验" : platform.verification_status === "partially_verified" ? "部分核验" : "待核验"}</span>
              </Link>) : <div className="hero-preview-empty">{platformReadError ? "档案数据暂时无法读取" : "暂无已发布档案可供预览"}</div>}
            </div>
            <div className="visual-bottom">
              <div><span className="visual-icon"><Search size={17} strokeWidth={1.8} aria-hidden="true" /></span><span><b>核对监管来源</b><small>查看牌照与法律实体</small></span></div>
              <div><span className="visual-icon"><Scale size={17} strokeWidth={1.8} aria-hidden="true" /></span><span><b>比较交易条件</b><small>费用、执行与风险披露</small></span></div>
            </div>
            <div className="visual-footnote">档案状态以来源核验记录为准 · 不构成投资建议</div>
          </div>
        </div>
        <div className="hero-bottom-line"><span>GLOBAL MARKETS</span><span>INDEPENDENT RESEARCH</span><span>EDUCATION & COMMUNITY</span></div>
        <div className="hero-stats section-shell" aria-label="平台与来源统计">
          <div><b>{publishedTotal === null ? "—" : publishedTotal.toLocaleString("zh-CN")}</b><span>已发布平台档案</span></div>
          <div><b>{verifiedSourceCount === null ? "—" : verifiedSourceCount.toLocaleString("zh-CN")}</b><span>官方域名已核验的监管来源</span></div>
          <div><b>5</b><span>覆盖市场类别</span></div>
        </div>
      </section>

      <SectionSearch placeholder="搜索市场类别、平台服务、资讯、学院或社区…" />

      <section className="market-strip">
        <div className="section-shell market-shell">
          <div className="strip-heading"><span className="section-kicker">MARKET COVERAGE</span><h2>覆盖主要交易市场</h2><p>按市场类别查找平台信息与研究资料</p></div>
          <div className="market-grid">
            {marketTypes.map((market) => {
              const category = market.href.split("category=")[1];
              const count = categoryCounts[category];
              return <Link href={market.href} className="market-item" key={market.title}>
                <span className="market-symbol"><market.icon size={21} strokeWidth={1.8} aria-hidden="true" /></span><span className="market-copy"><b>{market.title}</b><small>{market.detail}</small><small className="market-count">已发布档案：{count === null ? "—" : count.toLocaleString("zh-CN")} 家</small></span><span className="market-arrow"><ArrowUpRight size={17} strokeWidth={1.8} aria-hidden="true" /></span>
              </Link>;
            })}
          </div>
        </div>
      </section>

      <section className="section-shell service-section">
        <div className="section-heading-row">
          <div><span className="section-kicker">WHAT YOU CAN DO</span><h2>不止于查找，更帮助你理解</h2><p>从信息发现到知识学习，建立自己的判断框架。</p></div>
          <span className="heading-aside">01 / 04</span>
        </div>
        <div className="service-grid">
          {services.map((service) => <article className="service-card" key={service.number}>
            <div className="service-card-top"><span className="service-number">{service.number}</span><span className="service-icon"><service.icon size={22} strokeWidth={1.8} aria-hidden="true" /></span></div>
            <h3>{service.title}</h3><p>{service.text}</p><Link href={service.href}>{service.action} <span>↗</span></Link>
          </article>)}
        </div>
      </section>

      <section className="principle-section">
        <div className="section-shell principle-inner">
          <div><span className="section-kicker">OUR PRINCIPLES</span><h2>信息透明，<br />立场独立。</h2><p>交易聚合不接受交易平台付费广告、付费排名或隐性推广。资料缺失时标注未知，未经证实的风险指控不作为事实传播。</p><Link className="principle-link" href="/forum">了解社区规则 <span>→</span></Link></div>
          <div className="principle-list">
            <div><span>01</span><section><b>来源可追溯</b><p>尽可能链接监管机构、交易所及服务商原始披露。</p></section><span className="principle-check"><Check size={18} strokeWidth={2} aria-hidden="true" /></span></div>
            <div><span>02</span><section><b>事实与观点分开</b><p>清楚区分已核验事实、用户反馈与待核实信息。</p></section><span className="principle-check"><Check size={18} strokeWidth={2} aria-hidden="true" /></span></div>
            <div><span>03</span><section><b>风险优先</b><p>不承诺收益，不以营销内容替代风险说明。</p></section><span className="principle-check"><Check size={18} strokeWidth={2} aria-hidden="true" /></span></div>
          </div>
        </div>
      </section>

      <section className="section-shell featured-section">
        <div className="section-heading-row"><div><span className="section-kicker">DIRECTORY UPDATE</span><h2>最新平台档案</h2><p>仅展示已发布的档案；具体信息请查看来源与核验状态。</p></div><Link className="text-link" href="/platforms">查看全部平台 ↗</Link></div>
        {platformReadError ? <div className="empty-state"><span>!</span><b>平台档案暂时无法读取</b><p>数据库连接或读取权限需要检查。当前不展示未经确认的平台数据。</p></div> :
          featured.length === 0 ? <div className="empty-state"><span><Search size={20} strokeWidth={1.8} aria-hidden="true" /></span><b>平台目录正在建立中</b><p>当前没有可展示的已发布平台档案。资料完成来源核验后才会在这里出现。</p><Link href="/platforms">浏览目录说明 →</Link></div> :
          <div className="featured-grid">{featured.map((platform) => <article className="featured-card" key={platform.id}>
            <div className="featured-card-top"><span className="market-symbol small">{labels[platform.category] ?? platform.category}</span><span className="verification-pill">{platform.verification_status === "verified" ? "已核验" : platform.verification_status === "partially_verified" ? "部分核验" : platform.verification_status === "unverified" ? "待核验" : "状态待确认"}</span></div>
            <h3>{platform.name}</h3><p>{platform.description_zh || "平台介绍待补充。"}</p><div className="featured-card-bottom"><span>{platform.region || "服务地区待核实"}</span><Link href="/platforms">查看档案 ↗</Link></div>
          </article>)}</div>}
      </section>

      <section className="join-banner section-shell">
        <div><span className="section-kicker">JOIN THE COMMUNITY</span><h2>让每一次判断，<br />都更有依据。</h2><p>注册后参与讨论、收藏关注内容，与其他交易者分享经验。</p></div>
        <div className="join-actions"><Link className="button-primary" href="/login">加入交易者社区 <span>↗</span></Link><Link className="button-ghost-dark" href="/news">浏览公开资讯 →</Link></div>
      </section>
    </main>
  );
}
