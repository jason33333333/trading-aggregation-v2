import type { Metadata } from "next";
import "./globals.css";
import { Header } from "@/components/Header";
import { SiteAssistant } from "@/components/SiteAssistant";
export const metadata: Metadata = {title:"交易聚合 V2 | 全球交易平台信息与学习社区",description:"全球交易平台档案、交易知识学院与交易者交流社区。",icons:{icon:"/icon.svg"}};
export default function RootLayout({children}:{children:React.ReactNode}){return <html lang="zh-CN"><body><Header/>{children}<SiteAssistant/><footer className="footer">
  <div className="footer-grid">
    <div className="footer-brand">
      <strong>交易聚合 V2</strong>
      <p>独立交易信息整理与学习社区。以来源透明、证据可追溯和风险优先为原则。</p>
    </div>
    <nav aria-label="页脚快速链接">
      <span className="footer-heading">快速入口</span>
      <div className="footer-links">
        <a href="/platforms">平台目录</a><a href="/platform-sources">监管来源</a>
        <a href="/academy">学习学院</a><a href="/news">市场资讯</a>
        <a href="/forum">交易者社区</a><a href="/charts">市场图表</a>
      </div>
    </nav>
    <div className="footer-disclaimer">
      <span className="footer-heading">免责声明与数据口径</span>
      <p>交易聚合 V2 · 独立信息整理与学习社区。平台资料需以监管机构及服务商最新披露为准；本站内容不构成投资建议。</p>
      <a href="/platform-sources">查看来源与核验口径 →</a>
    </div>
  </div>
  <div className="footer-bottom"><span>© {new Date().getFullYear()} 交易聚合 V2</span><span>独立信息整理 · 不接受交易平台付费排名</span></div>
</footer></body></html>}
