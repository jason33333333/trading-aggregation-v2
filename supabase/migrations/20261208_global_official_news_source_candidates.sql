-- Add candidate official central-bank and market-regulator feeds.
-- Candidates remain pending_review/unverified until the collector validates each
-- endpoint (HTTPS, XML content type, allowed host, parseable recent items).
-- They are intentionally NOT activated by this migration.
begin;

insert into public.information_sources (
  source_key, name, name_en, source_type, country_code,
  website_url, feed_url, collection_method, allowed_hosts,
  terms_url, access_notes, verification_status, status,
  poll_interval_minutes, source_trust_score
) values
(
  'FEDERAL_RESERVE_PRESS',
  '美国联邦储备委员会新闻稿',
  'Board of Governors of the Federal Reserve System — Press Releases',
  'regulator', 'US',
  'https://www.federalreserve.gov/newsevents/pressreleases.htm',
  'https://www.federalreserve.gov/feeds/press_all.xml',
  'rss', array['www.federalreserve.gov']::text[],
  'https://www.federalreserve.gov/feeds/',
  'Official-domain feed candidate. Keep pending until a live collector validation confirms HTTPS response, XML content type, and parseable entries.',
  'unverified', 'pending_review', 30, 95
),
(
  'ECB_PRESS_RELEASES',
  '欧洲中央银行新闻稿',
  'European Central Bank — Press Releases and Speeches',
  'regulator', 'EU',
  'https://www.ecb.europa.eu/press/html/index.en.html',
  'https://www.ecb.europa.eu/rss/press.html',
  'rss', array['www.ecb.europa.eu']::text[],
  'https://www.ecb.europa.eu/rss/',
  'Official-domain feed candidate. Keep pending until a live collector validation confirms HTTPS response, XML content type, and parseable entries.',
  'unverified', 'pending_review', 30, 95
),
(
  'ESMA_NEWS',
  '欧洲证券和市场管理局资讯',
  'European Securities and Markets Authority — News',
  'regulator', 'EU',
  'https://www.esma.europa.eu/press-news',
  'https://www.esma.europa.eu/rss.xml',
  'rss', array['www.esma.europa.eu']::text[],
  'https://www.esma.europa.eu/',
  'Official-domain feed candidate. Keep pending until a live collector validation confirms HTTPS response, XML content type, and parseable entries.',
  'unverified', 'pending_review', 30, 95
),
(
  'FCA_NEWS',
  '英国金融行为监管局新闻',
  'Financial Conduct Authority — News',
  'regulator', 'GB',
  'https://www.fca.org.uk/news',
  'https://www.fca.org.uk/news/rss.xml',
  'rss', array['www.fca.org.uk']::text[],
  'https://www.fca.org.uk/what-we-publish',
  'FCA confirms RSS feeds for news and warnings. Keep pending until a live collector validation confirms this endpoint and its current response format.',
  'unverified', 'pending_review', 30, 95
),
(
  'BOE_NEWS',
  '英国央行新闻',
  'Bank of England — News',
  'regulator', 'GB',
  'https://www.bankofengland.co.uk/news',
  'https://www.bankofengland.co.uk/rss/news',
  'rss', array['www.bankofengland.co.uk']::text[],
  'https://www.bankofengland.co.uk/news',
  'Official-domain feed candidate. Keep pending until a live collector validation confirms HTTPS response, XML content type, and parseable entries.',
  'unverified', 'pending_review', 30, 95
)
on conflict (source_key) do nothing;

commit;
