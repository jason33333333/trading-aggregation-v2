-- Initial evidence-linked platform records for Plus500 and Interactive Brokers.
-- Each brand is mapped to named legal entities and jurisdiction-specific registers.
-- All dossiers and evidence remain unpublished/unverified pending staff review.
begin;

do $platform_seed$
declare
  v_platform_id uuid;
begin
  insert into public.platforms
    (name,name_en,slug,category,region,description_zh,description_en,website_url,
     legal_entities,regulators,instruments,fees,execution_notes,execution_notes_en,
     risk_records,source_urls,verification_status,published)
  values
    ('Plus500','Plus500','plus500','forex','英国 / 塞浦路斯',
     'Plus500 是多资产差价合约交易品牌。本档案仅列出已找到官方登记资料的两个法律实体：英国 Plus500UK Ltd（FCA FRN 509909）及塞浦路斯 Plus500CY Ltd（CySEC 牌照 250/14）。不同国家的客户适用实体、产品范围和客户保护不同，必须以开户合同和监管登记为准。FCA 登记页面提示该英国实体存在纪律或监管行动记录，具体事项须打开登记册核对；这不是对其他集团实体的推断。',
     'Plus500 is a multi-asset CFD trading brand. This dossier lists two entities with official register evidence: UK Plus500UK Ltd (FCA FRN 509909) and Cyprus Plus500CY Ltd (CySEC licence 250/14). Applicable entity, product scope and client protections vary by jurisdiction and must be checked against onboarding documents and regulator records. The FCA register notes disciplinary or regulatory action involving the UK entity; the details must be reviewed on the register and should not be generalized to other group entities.',
     'https://www.plus500.com/',
     '[{"legal_name":"Plus500UK Ltd","jurisdiction":"United Kingdom","company_number":"07024970","regulator":"FCA","firm_reference_number":"509909","registered_address":"8 Angel Court, Copthall Avenue, London, EC2R 7HJ, United Kingdom"},{"legal_name":"Plus500CY Ltd","jurisdiction":"Cyprus","company_registration_number":"333382","regulator":"CySEC","licence_number":"250/14","licence_date":"2014-10-10","registered_address":"169-171 Avenue Arch. Makarios III, Cedars Oasis Tower, Floor 1, 3027, Limassol, Cyprus"}]'::jsonb,
     '[{"regulator":"Financial Conduct Authority (FCA)","legal_entity":"Plus500UK Ltd","firm_reference_number":"509909","status":"Authorised","verification_status":"pending_staff_review","official_register_url":"https://register.fca.org.uk/s/firm?id=001b000000NMTYtAAP"},{"regulator":"Cyprus Securities and Exchange Commission (CySEC)","legal_entity":"Plus500CY Ltd","licence_number":"250/14","licence_date":"2014-10-10","verification_status":"pending_staff_review","official_register_url":"https://www.cysec.gov.cy/en-GB/entities/investment-firms/cypriot/40631/"}]'::jsonb,
     '[]'::jsonb,
     '{}'::jsonb,
     '费用、点差、佣金、隔夜费、滑点及执行质量未独立核验；不提供推测数字。',
     'Fees, spreads, commissions, overnight financing, slippage and execution quality have not been independently verified; no estimated figures are presented.',
     '[{"type":"regulatory_record_attention","description":"The FCA register page for Plus500UK Ltd states that disciplinary or regulatory action has involved the firm; staff must inspect the underlying register details before summarizing the matter.","source_url":"https://register.fca.org.uk/s/firm?id=001b000000NMTYtAAP","verification_status":"pending_staff_review"},{"type":"brand_impersonation_warning","description":"FCA has published a warning about a clone using the Plus500 name; the warning concerns an unauthorised impersonator, not an automatic finding against the genuine firm.","source_url":"https://www.fca.org.uk/news/warnings/plus-500-clone-fca-authorised-firm-0","verification_status":"pending_staff_review"}]'::jsonb,
     '["https://register.fca.org.uk/s/firm?id=001b000000NMTYtAAP","https://www.cysec.gov.cy/en-GB/entities/investment-firms/cypriot/40631/","https://cdn-main.plus500.com/en/tradingacademy/faq/regulators/islicencedorauthorisedandregulated","https://www.fca.org.uk/news/warnings/plus-500-clone-fca-authorised-firm-0"]'::jsonb,
     'unverified',false)
  on conflict (slug) do nothing;

  select id into v_platform_id from public.platforms where slug='plus500';
  if v_platform_id is not null then
    insert into public.platform_evidence
      (platform_id,evidence_type,title,source_name,source_url,summary_zh,summary_en,verification_status)
    select v_platform_id,'regulation','FCA 官方登记：Plus500UK Ltd，FRN 509909','Financial Conduct Authority',
      'https://register.fca.org.uk/s/firm?id=001b000000NMTYtAAP',
      'FCA 登记册列出 Plus500UK Ltd，FRN 509909，状态为 Authorised，公司编号 07024970；页面同时提示该实体存在纪律或监管行动记录，具体事项需审阅登记详情。',
      'The FCA Register lists Plus500UK Ltd, FRN 509909, as Authorised, company number 07024970. The page also notes disciplinary or regulatory action involving the firm; the underlying details require review.',
      'unverified'
    where not exists(select 1 from public.platform_evidence e where e.platform_id=v_platform_id and e.source_url='https://register.fca.org.uk/s/firm?id=001b000000NMTYtAAP');

    insert into public.platform_evidence
      (platform_id,evidence_type,title,source_name,source_url,summary_zh,summary_en,verification_status)
    select v_platform_id,'regulation','CySEC 官方登记：Plus500CY Ltd，牌照 250/14','Cyprus Securities and Exchange Commission',
      'https://www.cysec.gov.cy/en-GB/entities/investment-firms/cypriot/40631/',
      'CySEC 登记列出 Plus500CY Ltd、牌照 250/14、牌照日期 2014-10-10、公司注册编号 333382 及获批网站域名。',
      'The CySEC register lists Plus500CY Ltd, licence 250/14, licence date 10 October 2014, company registration number 333382 and approved website domains.',
      'unverified'
    where not exists(select 1 from public.platform_evidence e where e.platform_id=v_platform_id and e.source_url='https://www.cysec.gov.cy/en-GB/entities/investment-firms/cypriot/40631/');

    insert into public.platform_evidence
      (platform_id,evidence_type,title,source_name,source_url,summary_zh,summary_en,verification_status)
    select v_platform_id,'company','Plus500 官方集团实体及监管说明','Plus500 official website',
      'https://cdn-main.plus500.com/en/tradingacademy/faq/regulators/islicencedorauthorisedandregulated',
      'Plus500 官方说明列出不同国家/地区子公司的监管信息，并指出英国、塞浦路斯、澳大利亚等实体适用不同牌照和产品限制。该资料属于公司披露，应与各监管机构登记逐一交叉核验。',
      'Plus500 lists jurisdiction-specific subsidiaries, regulators and product restrictions for the UK, Cyprus, Australia and other regions. This is company disclosure and should be cross-checked against each regulator register.',
      'unverified'
    where not exists(select 1 from public.platform_evidence e where e.platform_id=v_platform_id and e.source_url='https://cdn-main.plus500.com/en/tradingacademy/faq/regulators/islicencedorauthorisedandregulated');

    insert into public.platform_evidence
      (platform_id,evidence_type,title,source_name,source_url,summary_zh,summary_en,verification_status)
    select v_platform_id,'news','FCA 关于冒用 Plus500 名称的克隆机构警示','Financial Conduct Authority',
      'https://www.fca.org.uk/news/warnings/plus-500-clone-fca-authorised-firm-0',
      'FCA 警示一个冒用 Plus500 品牌的未授权克隆机构。此警示针对冒名机构，不能误写为对 Plus500UK Ltd 或 Plus500CY Ltd 的处罚。',
      'The FCA warns about an unauthorised clone impersonating Plus500. This warning concerns the impersonator and must not be misrepresented as enforcement against Plus500UK Ltd or Plus500CY Ltd.',
      'unverified'
    where not exists(select 1 from public.platform_evidence e where e.platform_id=v_platform_id and e.source_url='https://www.fca.org.uk/news/warnings/plus-500-clone-fca-authorised-firm-0');
  end if;

  insert into public.platforms
    (name,name_en,slug,category,region,description_zh,description_en,website_url,
     legal_entities,regulators,instruments,fees,execution_notes,execution_notes_en,
     risk_records,source_urls,verification_status,published)
  values
    ('Interactive Brokers','Interactive Brokers','interactive-brokers','stocks','美国 / 英国',
     'Interactive Brokers（IBKR）是多市场经纪服务品牌。本档案仅记录两个可由公开官方资料交叉核验的实体：美国 Interactive Brokers LLC（FINRA BrokerCheck CRD 36418）及英国 Interactive Brokers (U.K.) Limited（FCA FRN 208159、公司编号 03958476）。这不是对集团所有地区实体、产品权限或客户保护范围的完整说明。',
     'Interactive Brokers (IBKR) is a multi-market brokerage brand. This dossier records two entities with public official-source references: US Interactive Brokers LLC (FINRA BrokerCheck CRD 36418) and UK Interactive Brokers (U.K.) Limited (FCA FRN 208159, company number 03958476). This is not a complete statement of every group entity, product permission or client protection across all jurisdictions.',
     'https://www.interactivebrokers.com/',
     '[{"legal_name":"Interactive Brokers LLC","jurisdiction":"United States","crd_number":"36418","source_register":"FINRA BrokerCheck"},{"legal_name":"Interactive Brokers (U.K.) Limited","jurisdiction":"United Kingdom","company_number":"03958476","regulator":"FCA","firm_reference_number":"208159","registered_address":"20 Fenchurch Street, London, EC3M 3BY, United Kingdom"}]'::jsonb,
     '[{"regulator":"Financial Industry Regulatory Authority (FINRA)","legal_entity":"Interactive Brokers LLC","crd_number":"36418","verification_status":"pending_staff_review","official_register_url":"https://brokercheck.finra.org/firm/summary/36418"},{"regulator":"Financial Conduct Authority (FCA)","legal_entity":"Interactive Brokers (U.K.) Limited","firm_reference_number":"208159","company_number":"03958476","status":"Authorised","verification_status":"pending_staff_review","official_register_url":"https://register.fca.org.uk/s/firm?id=001b000000MfKjCAAV"}]'::jsonb,
     '[]'::jsonb,
     '{}'::jsonb,
     '各市场费用、佣金、融资利率、点差、滑点及执行质量尚未独立核验；不同产品和客户地区适用不同收费文件。',
     'Market-specific commissions, financing rates, spreads, slippage and execution quality have not been independently verified; different products and client jurisdictions are subject to different fee schedules.',
     '[{"type":"brand_impersonation_warning","description":"FCA has published clone-firm warnings involving the Interactive Brokers name; staff must distinguish the unauthorised impersonators from the genuine UK authorised entity.","source_url":"https://www.fca.org.uk/news/warnings/interactive-brokers-clone-fca-authorised-firm","verification_status":"pending_staff_review"}]'::jsonb,
     '["https://register.fca.org.uk/s/firm?id=001b000000MfKjCAAV","https://brokercheck.finra.org/firm/summary/36418","https://www.interactivebrokers.co.uk/support/faq/content/interactive-brokers-u-k-ltd-35808111","https://www.fca.org.uk/news/warnings/interactive-brokers-clone-fca-authorised-firm"]'::jsonb,
     'unverified',false)
  on conflict (slug) do nothing;

  select id into v_platform_id from public.platforms where slug='interactive-brokers';
  if v_platform_id is not null then
    insert into public.platform_evidence
      (platform_id,evidence_type,title,source_name,source_url,summary_zh,summary_en,verification_status)
    select v_platform_id,'regulation','FCA 官方登记：Interactive Brokers (U.K.) Limited，FRN 208159','Financial Conduct Authority',
      'https://register.fca.org.uk/s/firm?id=001b000000MfKjCAAV',
      'FCA 登记册列出 Interactive Brokers (U.K.) Limited，FRN 208159，状态为 Authorised，公司编号 03958476；页面还单独列示其加密资产反洗钱登记状态，不能将该登记等同于加密资产投资产品获得 FSCS 保障。',
      'The FCA Register lists Interactive Brokers (U.K.) Limited, FRN 208159, as Authorised, company number 03958476. It separately lists an MLR cryptoasset registration; that registration must not be represented as FSCS protection for cryptoasset investments.',
      'unverified'
    where not exists(select 1 from public.platform_evidence e where e.platform_id=v_platform_id and e.source_url='https://register.fca.org.uk/s/firm?id=001b000000MfKjCAAV');

    insert into public.platform_evidence
      (platform_id,evidence_type,title,source_name,source_url,summary_zh,summary_en,verification_status)
    select v_platform_id,'regulation','FINRA BrokerCheck：Interactive Brokers LLC，CRD 36418','Financial Industry Regulatory Authority',
      'https://brokercheck.finra.org/firm/summary/36418',
      'FINRA BrokerCheck 提供 Interactive Brokers LLC 的经纪商背景档案，CRD 编号 36418。工作人员应在登记册中核对当前状态、关联机构、披露和纪律事项。',
      'FINRA BrokerCheck provides a broker-dealer background record for Interactive Brokers LLC, CRD 36418. Staff should review current status, affiliated entities, disclosures and disciplinary items in the live record.',
      'unverified'
    where not exists(select 1 from public.platform_evidence e where e.platform_id=v_platform_id and e.source_url='https://brokercheck.finra.org/firm/summary/36418');

    insert into public.platform_evidence
      (platform_id,evidence_type,title,source_name,source_url,summary_zh,summary_en,verification_status)
    select v_platform_id,'company','IBKR 官方说明：英国实体及 FCA 登记编号','Interactive Brokers official support',
      'https://www.interactivebrokers.co.uk/support/faq/content/interactive-brokers-u-k-ltd-35808111',
      'IBKR 官方支持页面说明 Interactive Brokers (U.K.) Limited 受 FCA 授权监管，登记编号 208159。属于公司说明，需与 FCA 登记册核对。',
      'IBKR states that Interactive Brokers (U.K.) Limited is authorised and regulated by the FCA under reference 208159. This firm statement should be checked against the FCA Register.',
      'unverified'
    where not exists(select 1 from public.platform_evidence e where e.platform_id=v_platform_id and e.source_url='https://www.interactivebrokers.co.uk/support/faq/content/interactive-brokers-u-k-ltd-35808111');

    insert into public.platform_evidence
      (platform_id,evidence_type,title,source_name,source_url,summary_zh,summary_en,verification_status)
    select v_platform_id,'news','FCA 关于冒用 Interactive Brokers 名称的克隆机构警示','Financial Conduct Authority',
      'https://www.fca.org.uk/news/warnings/interactive-brokers-clone-fca-authorised-firm',
      'FCA 警示冒用 Interactive Brokers 名称的未授权克隆机构。此警示针对冒名者，不能误写为对真正的 Interactive Brokers (U.K.) Limited 的处罚。',
      'The FCA warns about unauthorised clone firms impersonating Interactive Brokers. This warning concerns the impersonators and must not be misrepresented as enforcement against the genuine Interactive Brokers (U.K.) Limited.',
      'unverified'
    where not exists(select 1 from public.platform_evidence e where e.platform_id=v_platform_id and e.source_url='https://www.fca.org.uk/news/warnings/interactive-brokers-clone-fca-authorised-firm');
  end if;
end $platform_seed$;

commit;
