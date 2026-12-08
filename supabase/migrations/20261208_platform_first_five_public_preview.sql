-- First public preview batch: five broker brand dossiers.
-- Public visibility is intentionally separated from verification:
-- all five remain unverified and must not be presented as endorsed or fully checked.
begin;

do $first_batch$
declare
  v_id uuid;
begin
  insert into public.platforms
    (name,name_en,slug,category,region,description_zh,description_en,website_url,
     legal_entities,regulators,instruments,fees,execution_notes,execution_notes_en,
     risk_records,source_urls,verification_status,published)
  values
    ('Saxo Bank','Saxo Bank','saxo-bank','stocks','丹麦 / 英国 / 新加坡 / 瑞士',
     'Saxo Bank 是总部位于丹麦的银行及多资产投资服务集团。Saxo 官方披露 Saxo Bank A/S 受丹麦金融监管局监管，牌照编号 1149；集团另披露英国、新加坡、瑞士等地区的持牌实体。客户实际签约实体、产品权限及保护安排须按居住地和开户合同确认。本档案为首批公开预览，监管资料尚待本站逐项独立复核。',
     'Saxo Bank is a Denmark-headquartered bank and multi-asset investment services group. Saxo states that Saxo Bank A/S is supervised by the Danish FSA under licence 1149 and that the group has separately licensed entities in the UK, Singapore, Switzerland and other jurisdictions. The contracting entity, product permissions and protections depend on client residence and account agreements. This is a first-batch public preview pending independent review.',
     'https://www.home.saxo/',
     '[{"legal_name":"Saxo Bank A/S","jurisdiction":"Denmark","regulator":"Danish Financial Supervisory Authority","licence_number":"1149","company_registration_number":"15731249"},{"legal_name":"Saxo Capital Markets UK Limited","jurisdiction":"United Kingdom","regulator":"Financial Conduct Authority","firm_reference_number":"551422"},{"legal_name":"Saxo Capital Markets Pte. Ltd.","jurisdiction":"Singapore","regulator":"Monetary Authority of Singapore"}]'::jsonb,
     '[{"regulator":"Danish Financial Supervisory Authority","legal_entity":"Saxo Bank A/S","licence_number":"1149","verification_status":"pending_independent_review","source_url":"https://www.home.saxo/legal/saxo-bank-licenses/saxo-bank-license-details"},{"regulator":"Financial Conduct Authority","legal_entity":"Saxo Capital Markets UK Limited","firm_reference_number":"551422","verification_status":"pending_independent_review","source_url":"https://www.home.saxo/en-gb/legal/disclaimer/saxo-disclaimer"}]'::jsonb,
     '[]'::jsonb,'{}'::jsonb,
     '费用、点差、佣金、隔夜融资、滑点及订单执行数据尚未独立核验；不同产品、账户及地区收费可能不同。',
     'Fees, spreads, commissions, overnight financing, slippage and execution data have not been independently verified and may vary by product, account and jurisdiction.',
     '[]'::jsonb,
     '["https://www.home.saxo/legal/saxo-bank-licenses/saxo-bank-license-details","https://www.home.saxo/en-gb/legal/disclaimer/saxo-disclaimer"]'::jsonb,
     'unverified',false)
  on conflict (slug) do nothing;

  select id into v_id from public.platforms where slug='saxo-bank';
  if v_id is not null then
    insert into public.platform_evidence
      (platform_id,evidence_type,title,source_name,source_url,summary_zh,summary_en,verification_status)
    select v_id,'regulation','Saxo 官方披露：Saxo Bank A/S 丹麦牌照 1149','Saxo Bank',
      'https://www.home.saxo/legal/saxo-bank-licenses/saxo-bank-license-details',
      'Saxo 官方法律页面称 Saxo Bank A/S 为丹麦持牌信用机构，丹麦金融监管局牌照编号 1149，公司注册号 15731249。此为公司披露，仍需与监管机构登记册交叉核验。',
      'Saxo states that Saxo Bank A/S is a licensed Danish credit institution supervised by the Danish FSA, licence 1149, company registration 15731249. This company disclosure remains subject to cross-check against the regulator register.',
      'unverified'
    where not exists(select 1 from public.platform_evidence e where e.platform_id=v_id and e.source_url='https://www.home.saxo/legal/saxo-bank-licenses/saxo-bank-license-details');

    insert into public.platform_evidence
      (platform_id,evidence_type,title,source_name,source_url,summary_zh,summary_en,verification_status)
    select v_id,'company','Saxo 官方披露：英国、新加坡及瑞士集团实体','Saxo Bank',
      'https://www.home.saxo/en-gb/legal/disclaimer/saxo-disclaimer',
      'Saxo 英国法律声明列出 Saxo Bank A/S 丹麦监管信息及 Saxo Capital Markets UK Limited 的 FCA FRN 551422。客户应确认合同对应实体。',
      'Saxo UK legal disclosure identifies Saxo Bank A/S and Saxo Capital Markets UK Limited, FCA FRN 551422. Clients should confirm the entity named in their contract.',
      'unverified'
    where not exists(select 1 from public.platform_evidence e where e.platform_id=v_id and e.source_url='https://www.home.saxo/en-gb/legal/disclaimer/saxo-disclaimer');
  end if;

  insert into public.platforms
    (name,name_en,slug,category,region,description_zh,description_en,website_url,
     legal_entities,regulators,instruments,fees,execution_notes,execution_notes_en,
     risk_records,source_urls,verification_status,published)
  values
    ('OANDA','OANDA','oanda','forex','美国 / 英国 / 澳大利亚 / 新加坡 / 加拿大 / 波兰',
     'OANDA 是外汇及差价合约相关交易服务品牌。OANDA 官方监管披露列出美国 OANDA Corporation（CFTC/NFA，NFA 编号 0325821）、英国 OANDA Europe Limited（FCA FRN 542574）、澳大利亚 OANDA Australia Pty Ltd（AFSL 412981）及其他地区实体。美国居民可交易产品与其他地区不同。客户须核对实际开户实体及当地产品限制。本档案为首批公开预览，尚待本站逐项独立复核。',
     'OANDA is a foreign-exchange and CFD-related trading services brand. Its official disclosures list OANDA Corporation in the US (CFTC/NFA, NFA ID 0325821), OANDA Europe Limited in the UK (FCA FRN 542574), OANDA Australia Pty Ltd (AFSL 412981) and other regional entities. Products available to US residents differ from those in other regions. Clients must confirm their contracting entity and local product restrictions. This is a first-batch public preview pending independent review.',
     'https://www.oanda.com/',
     '[{"legal_name":"OANDA Corporation","jurisdiction":"United States","regulator":"CFTC / NFA","nfa_id":"0325821"},{"legal_name":"OANDA Europe Limited","jurisdiction":"United Kingdom","regulator":"Financial Conduct Authority","firm_reference_number":"542574","company_number":"07110087"},{"legal_name":"OANDA Australia Pty Ltd","jurisdiction":"Australia","regulator":"Australian Securities and Investments Commission","afsl_number":"412981"},{"legal_name":"OANDA Asia Pacific Pte Ltd","jurisdiction":"Singapore","regulator":"Monetary Authority of Singapore","company_registration_number":"200704926K"}]'::jsonb,
     '[{"regulator":"Commodity Futures Trading Commission / National Futures Association","legal_entity":"OANDA Corporation","nfa_id":"0325821","verification_status":"pending_independent_review","source_url":"https://www.oanda.com/group/who-we-are/"},{"regulator":"Financial Conduct Authority","legal_entity":"OANDA Europe Limited","firm_reference_number":"542574","verification_status":"pending_independent_review","source_url":"https://www.oanda.com/group/who-we-are/"},{"regulator":"Australian Securities and Investments Commission","legal_entity":"OANDA Australia Pty Ltd","afsl_number":"412981","verification_status":"pending_independent_review","source_url":"https://www.oanda.com/group/who-we-are/"}]'::jsonb,
     '[]'::jsonb,'{}'::jsonb,
     '费用、点差、佣金、隔夜融资、滑点及订单执行数据尚未独立核验；产品及收费依开户地区、实体和账户类型而异。',
     'Fees, spreads, commissions, overnight financing, slippage and execution data have not been independently verified; products and charges vary by onboarding jurisdiction, entity and account type.',
     '[]'::jsonb,
     '["https://www.oanda.com/group/who-we-are/","https://www.oanda.com/us-en/legal/regulatory-public-disclosures/"]'::jsonb,
     'unverified',false)
  on conflict (slug) do nothing;

  select id into v_id from public.platforms where slug='oanda';
  if v_id is not null then
    insert into public.platform_evidence
      (platform_id,evidence_type,title,source_name,source_url,summary_zh,summary_en,verification_status)
    select v_id,'regulation','OANDA 官方集团监管披露：美国、英国、澳大利亚及新加坡实体','OANDA',
      'https://www.oanda.com/group/who-we-are/',
      'OANDA 官方集团页面列出 OANDA Corporation 的 CFTC/NFA 注册信息（NFA 0325821）、OANDA Europe Limited 的 FCA FRN 542574、OANDA Australia Pty Ltd 的 AFSL 412981，以及新加坡实体信息。需按具体实体到监管登记册复核。',
      'OANDA lists CFTC/NFA registration for OANDA Corporation (NFA 0325821), FCA FRN 542574 for OANDA Europe Limited, AFSL 412981 for OANDA Australia Pty Ltd, and its Singapore entity. Each entity must be checked against its regulator register.',
      'unverified'
    where not exists(select 1 from public.platform_evidence e where e.platform_id=v_id and e.source_url='https://www.oanda.com/group/who-we-are/');

    insert into public.platform_evidence
      (platform_id,evidence_type,title,source_name,source_url,summary_zh,summary_en,verification_status)
    select v_id,'company','OANDA 美国监管披露及产品地区限制','OANDA',
      'https://www.oanda.com/us-en/legal/regulatory-public-disclosures/',
      'OANDA 美国监管披露说明其业务与美国居民可交易产品范围；美国居民不提供部分 CFD、指数、债券、商品及贵金属 CFD。需按当前客户协议确认。',
      'OANDA US regulatory disclosures describe its business and products available to US residents; certain CFD products are not available to US residents. Confirm against current client agreements.',
      'unverified'
    where not exists(select 1 from public.platform_evidence e where e.platform_id=v_id and e.source_url='https://www.oanda.com/us-en/legal/regulatory-public-disclosures/');
  end if;
end
$first_batch$;

-- Show the first five dossiers publicly as clearly labelled preliminary records.
-- This does NOT verify any licence, fee, spread, execution claim or risk statement.
update public.platforms
set published=true, updated_at=now()
where slug in ('xtb','plus500','interactive-brokers','saxo-bank','oanda')
  and verification_status='unverified';

commit;
