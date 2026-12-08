export const metadata = {
  title: "行情图表 | 交易聚合",
  description: "Wickline 开源行情图表工具，支持多市场K线、技术指标、绘图工具与历史回放。",
};

export default function ChartsPage() {
  return (
    <main className="container content-page">
      <div className="section-heading">
        <div>
          <p className="eyebrow">MARKET CHARTS · POWERED BY WICKLINE</p>
          <h1>行情图表中心</h1>
          <p className="muted">集成 Wickline 开源图表工具，供用户查看多市场行情、技术指标和历史走势。</p>
        </div>
        <a className="btn secondary" href="https://github.com/keptaduona/wickline" target="_blank" rel="noreferrer">
          Wickline GitHub ↗
        </a>
      </div>

      <section className="notice" aria-label="行情数据说明">
        <strong>数据与使用说明：</strong>
        图表及行情数据由 Wickline 和其数据源提供，并非交易聚合自行报价。不同市场的数据可能延迟、缺失或受地区限制。
        静态网页模式下，加密货币行情可直接使用；股票、ETF、指数及外汇历史数据可能需要用户自行配置 Twelve Data 免费 API Key。
        模拟交易仅用于练习，不会向真实经纪商发送订单。
      </section>

      <section className="card" style={{ padding: 0, overflow: "hidden" }} aria-label="Wickline 行情图表">
        <iframe
          title="Wickline 多市场行情图表"
          src="/wickline/#s=YAHOO:GC=F&tf=15"
          loading="eager"
          allow="clipboard-write; fullscreen"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
          style={{ display: "block", width: "100%", height: "min(82vh, 980px)", minHeight: "680px", border: 0, background: "#101318" }}
        />
      </section>

      <p className="muted" style={{ fontSize: "0.85rem" }}>
        第三方开源项目：Wickline，MIT License。交易聚合仅提供页面集成，不代表与 Wickline 或行情数据供应商存在商业合作或背书。
        <a href="/wickline/LICENSE" target="_blank" rel="noreferrer">查看 MIT 许可</a>。
      </p>
    </main>
  );
}
