-- Add official, region-scoped pricing references to the first public preview dossiers.
-- Company-published pricing is source evidence, not independent verification.
-- All inserted evidence remains unverified and does not populate a universal fee schedule.
begin;

do $fee_sources$
declare
  v_id uuid;
begin
  select id into v_id from public.platforms where slug='saxo-bank';
  if v_id is not null then
    insert into public.platform_evidence
      (platform_id,evidence_type,title,source_name,source_url,summary_zh,summary_en,verification_status)
    select v_id,'fees','Saxo 官方一般费用及收费说明（按地区、产品和账户条件适用）','Saxo Bank',
      'https://www.home.saxo/rates-and-conditions/commissions-charges-and-margin-schedule',
      'Saxo 全球费用页面列示账户开立、维护、存取款等一般收费，并说明货币转换、人工下单、托管费、融资利率等可能产生费用。页面明确费用取决于账户所在地、产品及账户设置；例如其页面列出货币转换费 0.25%，人工下单每笔 EUR 50，但这些数字不能直接视为所有地区客户的统一收费。须按客户居住地、签约实体、账户等级和最新收费表复核。',
      'Saxo’s global fee schedule describes general account, funding, currency-conversion, manual-order, custody and financing charges. It states that fees depend on account location, products and account setup. The page lists a 0.25% currency-conversion fee and EUR 50 manual-order fee, but these must not be treated as universal charges for all clients. Confirm against residence, contracting entity, account tier and current local schedule.',
      'unverified'
    where not exists(select 1 from public.platform_evidence e where e.platform_id=v_id and e.source_url='https://www.home.saxo/rates-and-conditions/commissions-charges-and-margin-schedule');

    insert into public.platform_evidence
      (platform_id,evidence_type,title,source_name,source_url,summary_zh,summary_en,verification_status)
    select v_id,'fees','Saxo 多资产产品定价概览（官方页面）','Saxo Bank',
      'https://www.home.saxo/rates-and-conditions/pricing-overview',
      'Saxo 官方定价概览分别列示股票、ETF、期货、债券、上市期权及基金等产品类别的佣金信息，并提示客户协议由其居住地对应的 Saxo 实体签订。页面价格和产品可用性须按地区及客户等级核实，不应将单一市场的起始费率外推到所有客户。',
      'Saxo’s official pricing overview separates commissions for stocks, ETFs, futures, bonds, listed options and funds. It also states that client agreements are made with the Saxo entity relevant to the client’s country of residence. Prices and availability must be checked by jurisdiction and client tier; starting rates for one market must not be generalized.',
      'unverified'
    where not exists(select 1 from public.platform_evidence e where e.platform_id=v_id and e.source_url='https://www.home.saxo/rates-and-conditions/pricing-overview');
  end if;

  select id into v_id from public.platforms where slug='oanda';
  if v_id is not null then
    insert into public.platform_evidence
      (platform_id,evidence_type,title,source_name,source_url,summary_zh,summary_en,verification_status)
    select v_id,'fees','OANDA 美国站费用说明（仅适用于相应美国账户）','OANDA',
      'https://www.oanda.com/us-en/trading/our-charges/',
      'OANDA 美国站费用页面说明其美国账户的存款和提款费用、闲置费、融资费用及货币转换费用；页面列示美国账户闲置费规则，并说明银行或中间行可能另行收费。该页面仅作为美国站资料，不得外推到英国、澳大利亚、新加坡、加拿大或其他实体客户；需结合具体客户协议和支付方式复核。',
      'OANDA’s US charges page describes funding and withdrawal charges, inactivity fees, financing charges and currency conversion for relevant US accounts. It notes that banks or intermediary banks may impose separate charges. This is US-site evidence only and must not be generalized to UK, Australian, Singaporean, Canadian or other entities; confirm against the client agreement and payment method.',
      'unverified'
    where not exists(select 1 from public.platform_evidence e where e.platform_id=v_id and e.source_url='https://www.oanda.com/us-en/trading/our-charges/');

    insert into public.platform_evidence
      (platform_id,evidence_type,title,source_name,source_url,summary_zh,summary_en,verification_status)
    select v_id,'fees','OANDA 美国外汇定价与点差页面（报价具有市场条件性）','OANDA',
      'https://www.oanda.com/us-en/trading/our-pricing/',
      'OANDA 美国站展示外汇点差及账户定价模式，并说明市场开收盘、重大事件及其他市场条件可能导致点差扩大。页面上的点差属于美国站公布信息，不代表实时成交点差或其他地区实体报价；实际成本还需核对账户类型、交易时段、融资和其他费用。',
      'OANDA’s US pricing page presents FX spreads and pricing models and notes that spreads may widen around market openings/closings, major events and other market conditions. Published figures are US-site information, not guaranteed live execution spreads or quotes for other regional entities. Actual costs also depend on account type, trading time, financing and other charges.',
      'unverified'
    where not exists(select 1 from public.platform_evidence e where e.platform_id=v_id and e.source_url='https://www.oanda.com/us-en/trading/our-pricing/');
  end if;
end
$fee_sources$;

commit;
