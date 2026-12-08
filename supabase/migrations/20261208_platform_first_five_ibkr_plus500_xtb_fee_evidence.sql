-- Add official fee/pricing references for IBKR, Plus500 and XTB.
-- Published company material is evidence, not independent verification.
-- Keep all entries unverified and scope every rate to its relevant product/region/version.
begin;
do $fee_sources$
declare v_id uuid;
begin
  select id into v_id from public.platforms where slug='interactive-brokers';
  if v_id is not null then
    insert into public.platform_evidence
      (platform_id,evidence_type,title,source_name,source_url,summary_zh,summary_en,verification_status)
    select v_id,'fees','Interactive Brokers 官方佣金与费用总览（产品、市场及计划分层）','Interactive Brokers',
      'https://www.interactivebrokers.com/en/pricing/commissions-home.php',
      'IBKR 官方佣金页面按产品列示股票/ETF、期权、期货、现货货币、债券和基金等收费结构。页面展示的部分费率属于特定市场与计划示例，例如美国股票/ETF IBKR Pro 阶梯费率 USD 0.0005–0.0035/股、固定费率 USD 0.005/股；期货示例为 USD 0.25–0.85/合约（阶梯）或 USD 0.85/合约（固定）。实际费用还受交易所、第三方监管/清算费用、月交易量、账户计划及居住地影响，不能视为全球统一报价。',
      'IBKR’s official commissions page separates pricing by stocks/ETFs, options, futures, spot currencies, bonds and funds. Some displayed rates are market- and plan-specific examples, including US IBKR Pro stock/ETF tiered rates of USD 0.0005–0.0035 per share or USD 0.005 fixed, and US futures examples of USD 0.25–0.85 tiered or USD 0.85 fixed per contract. Actual costs also depend on exchange, third-party regulatory/clearing fees, monthly volume, account plan and residence; these are not universal global quotes.',
      'unverified'
    where not exists(select 1 from public.platform_evidence e where e.platform_id=v_id and e.source_url='https://www.interactivebrokers.com/en/pricing/commissions-home.php');
  end if;

  select id into v_id from public.platforms where slug='plus500';
  if v_id is not null then
    insert into public.platform_evidence
      (platform_id,evidence_type,title,source_name,source_url,summary_zh,summary_en,verification_status)
    select v_id,'fees','Plus500 官方费用与收费说明（站点地区及具体品种适用）','Plus500',
      'https://www.plus500.com/en/help/feescharges',
      'Plus500 官方费用说明称其主要通过买卖价差获得报酬，通常不另收交易佣金；另可能产生隔夜融资调整、账户币种转换费、闲置费及保证止损相关较宽点差。页面提及部分站点/账户的货币转换费最高可达已实现盈亏的 0.7%，闲置费最高 USD 10/月（连续至少三个月未登录等条件）；隔夜费按具体品种、方向和平台显示费率计算。网页会按访问地区跳转，必须核对客户所属 Plus500 法律实体、国家站点及用户协议，不能把示例费率套用到所有客户。',
      'Plus500’s official charges page says it is primarily compensated through the bid/ask spread and generally does not charge dealing commissions. Additional costs may include overnight funding adjustments, currency conversion, inactivity fees and wider spreads for guaranteed stops. The page describes up to 0.7% currency conversion on realised P/L and up to USD 10/month inactivity charges under stated inactivity conditions on relevant site/account terms; overnight funding varies by instrument, direction and platform-displayed rate. The page may redirect by visitor location, so confirm the client’s Plus500 legal entity, local site and user agreement before applying any rate.',
      'unverified'
    where not exists(select 1 from public.platform_evidence e where e.platform_id=v_id and e.source_url='https://www.plus500.com/en/help/feescharges');
  end if;

  select id into v_id from public.platforms where slug='xtb';
  if v_id is not null then
    insert into public.platform_evidence
      (platform_id,evidence_type,title,source_name,source_url,summary_zh,summary_en,verification_status)
    select v_id,'fees','XTB 佣金与费用表（文件日期 2025-10-30；须核对签约实体及现行版本）','XTB',
      'https://xtb.scdn5.secure.raxcdn.com/file/0104/30/87aa2e36-7cae-422c-8b4f-b4a8c196b19a/fees-and-commissions-table-30-10-2025-1.pdf',
      'XTB 官方费用表标注日期为 2025-10-30，包含账户维护、资金转出、货币转换、股票/ETF现货及 CFD 等费用。该版本列示账户月费在满足特定不活跃条件时最高 EUR 10；现货股票/ETF 月成交额不超过 EUR 100,000 时佣金 0%，超过后按 0.2%（最低 EUR 10）计费；不同币种账户转换费在普通时段为 0.5%，周末/假日为 0.8%。该 PDF 可能只适用于特定 XTB 法律实体/市场，且版本并非当前日期，需先核对客户地区、签约实体和最新费用表，不得作为全球统一费率。',
      'XTB’s official fee table is dated 30 October 2025 and covers account maintenance, withdrawals, currency conversion, cash stocks/ETFs and CFDs. This version lists a monthly account fee of up to EUR 10 only when specified inactivity conditions are met; cash stock/ETF commission is 0% up to EUR 100,000 monthly turnover and 0.2% (EUR 10 minimum) after the threshold; currency conversion is 0.5% normally and 0.8% on weekends/holidays. This PDF may apply only to a particular XTB legal entity/market and is not current-dated; verify the client’s jurisdiction, contracting entity and latest fee table before applying it. It is not a universal global schedule.',
      'unverified'
    where not exists(select 1 from public.platform_evidence e where e.platform_id=v_id and e.source_url='https://xtb.scdn5.secure.raxcdn.com/file/0104/30/87aa2e36-7cae-422c-8b4f-b4a8c196b19a/fees-and-commissions-table-30-10-2025-1.pdf');
  end if;
end
$fee_sources$;
commit;