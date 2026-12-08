-- Official regulator register directory for independent platform due diligence.
-- These are primary-source lookup portals, not broker endorsements or automatic licence conclusions.
begin;

create table if not exists public.platform_regulatory_sources (
  id uuid primary key default gen_random_uuid(),
  source_key text not null unique,
  regulator_name text not null,
  regulator_name_en text not null,
  country_code text not null,
  jurisdiction text not null,
  register_name text not null,
  register_name_en text not null,
  registry_url text not null,
  coverage_zh text not null default '',
  coverage_en text not null default '',
  lookup_method text not null default 'search_portal'
    check (lookup_method in ('search_portal','download','api')),
  source_status text not null default 'active'
    check (source_status in ('active','maintenance','retired')),
  official_domain_verified boolean not null default false,
  last_checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists platform_regulatory_sources_country_idx
  on public.platform_regulatory_sources(country_code, source_status, regulator_name);

alter table public.platform_regulatory_sources enable row level security;

drop policy if exists platform_regulatory_sources_public_read on public.platform_regulatory_sources;
drop policy if exists platform_regulatory_sources_staff_all on public.platform_regulatory_sources;

create policy platform_regulatory_sources_public_read
  on public.platform_regulatory_sources
  for select using (source_status <> 'retired');

create policy platform_regulatory_sources_staff_all
  on public.platform_regulatory_sources
  for all using (public.is_staff()) with check (public.is_staff());

grant select on public.platform_regulatory_sources to anon, authenticated;
grant insert, update, delete on public.platform_regulatory_sources to authenticated;

insert into public.platform_regulatory_sources
(source_key,regulator_name,regulator_name_en,country_code,jurisdiction,register_name,register_name_en,registry_url,coverage_zh,coverage_en,lookup_method,source_status,official_domain_verified,last_checked_at)
values
('UK_FCA_REGISTER','英国金融行为监管局','Financial Conduct Authority','GB','英国','金融服务登记册','Financial Services Register','https://www.fca.org.uk/firms/financial-services-register','查询获授权及注册机构、许可业务范围、历史状态和监管警示。品牌名不等同于持牌法律实体。','Search authorised and registered firms, permissions, historical status and warnings. A brand name is not necessarily the licensed legal entity.','search_portal','active',true,'2026-12-08T00:00:00Z'),
('US_NFA_BASIC','美国全国期货协会','National Futures Association','US','美国','BASIC 背景与关联状态查询','BASIC Background Affiliation Status Information Center','https://www.nfa.futures.org/BasicNet/','查询期货、商品、部分外汇衍生品行业机构的注册、会员及纪律记录；需按具体业务判断适用性。','Search registration, membership and disciplinary background for derivatives industry firms; applicability depends on the specific activity.','search_portal','active',true,'2026-12-08T00:00:00Z'),
('US_FINRA_BROKERCHECK','美国金融业监管局','Financial Industry Regulatory Authority','US','美国','BrokerCheck 经纪商背景查询','BrokerCheck','https://brokercheck.finra.org/','查询证券经纪商及个人的登记背景、从业记录、客户争议和纪律事项。','Research broker-dealer firms and individuals, registration background, employment history, customer disputes and disciplinary matters.','search_portal','active',true,'2026-12-08T00:00:00Z'),
('US_SEC_IAPD','美国证券交易委员会','U.S. Securities and Exchange Commission','US','美国','投资顾问公开披露数据库','Investment Adviser Public Disclosure','https://adviserinfo.sec.gov/','查询投资顾问机构及代表的登记状态、Form ADV、业务、费用和纪律披露；不替代经纪商登记查询。','Search investment adviser firms and representatives, registration status, Form ADV, business, fees and disciplinary disclosures; not a substitute for broker-dealer checks.','search_portal','active',true,'2026-12-08T00:00:00Z'),
('AU_ASIC_PRO_REGISTERS','澳大利亚证券与投资委员会','Australian Securities and Investments Commission','AU','澳大利亚','专业人士及机构登记查询','Professional Registers Search','https://www.asic.gov.au/online-services/search-asic-s-registers/professional-registers/','查询AFS持牌机构、授权代表等专业登记及许可状态。','Search AFS licensees, authorised representatives and other professional registrations and licence status.','search_portal','active',true,'2026-12-08T00:00:00Z'),
('SG_MAS_FID','新加坡金融管理局','Monetary Authority of Singapore','SG','新加坡','金融机构目录','Financial Institutions Directory','https://eservices.mas.gov.sg/fid/','查询金融机构、牌照类别、许可活动及状态；须核对具体法律实体和业务范围。','Search financial institutions, licence types, permitted activities and status; verify the exact legal entity and scope.','search_portal','active',true,'2026-12-08T00:00:00Z'),
('HK_SFC_PUBLIC_REGISTER','香港证券及期货事务监察委员会','Securities and Futures Commission','HK','中国香港','持牌人及注册机构公众纪录册','Public Register of Licensed Persons and Registered Institutions','https://hksfc.hk/en/Regulatory-functions/Intermediaries/Licensing/Register-of-licensed-persons-and-registered-institutions','查询持牌个人、法团及注册机构；可按名称、中央编号、牌照类别和业务活动查询。','Search licensed individuals, corporations and registered institutions by name, CE number, licence type and business activity.','search_portal','active',true,'2026-12-08T00:00:00Z'),
('CY_CYSEC_ENTITIES','塞浦路斯证券交易委员会','Cyprus Securities and Exchange Commission','CY','塞浦路斯','受监管实体目录','Regulated Entities','https://www.cysec.gov.cy/en-GB/entities/investment-firms/cypriot/','查询投资公司及其他受监管实体类别；须进一步核对当前名单、牌照编号和批准业务名称。','Search investment firms and other regulated entity categories; verify current lists, licence numbers and approved trade names.','search_portal','active',true,'2026-12-08T00:00:00Z')
on conflict (source_key) do update set
  regulator_name=excluded.regulator_name,
  regulator_name_en=excluded.regulator_name_en,
  country_code=excluded.country_code,
  jurisdiction=excluded.jurisdiction,
  register_name=excluded.register_name,
  register_name_en=excluded.register_name_en,
  registry_url=excluded.registry_url,
  coverage_zh=excluded.coverage_zh,
  coverage_en=excluded.coverage_en,
  lookup_method=excluded.lookup_method,
  official_domain_verified=excluded.official_domain_verified,
  last_checked_at=excluded.last_checked_at,
  updated_at=now();


-- First evidence-backed demonstration dossier. It is deliberately unpublished:
-- staff must review each primary source before marking evidence verified.
do $platform_seed$
declare
  v_platform_id uuid;
begin
  insert into public.platforms
    (name,name_en,slug,category,region,description_zh,description_en,website_url,
     legal_entities,regulators,instruments,fees,execution_notes,execution_notes_en,
     risk_records,source_urls,verification_status,published)
  values
    ('XTB','XTB','xtb','forex','塞浦路斯 / 欧盟',
     '品牌 XTB 的塞浦路斯实体资料样本。官方监管登记显示法律实体为 XTB Ltd，CySEC 投资公司牌照编号 169/12。该记录仅描述此法律实体，不代表 XTB 集团所有地区客户均由该实体承接。费用、点差、滑点及客户适用实体仍需按开户地区和账户文件核对。',
     'A source-backed sample dossier for the XTB brand. The official regulator register identifies the Cyprus legal entity as XTB Ltd, CIF licence 169/12. This record covers this legal entity only; it does not imply that all clients in all regions contract with this entity. Fees, spreads, slippage and the applicable client entity still require jurisdiction- and account-specific checks.',
     'https://www.xtb.com/cy',
     '[{"legal_name":"XTB Ltd","jurisdiction":"Cyprus","company_registration_number":"296794","registered_address":"Pikioni 10, Highsight Rentals Ltd, 3075, Limassol, Cyprus","approved_domain":"www.xtb.com/cy","regulator":"CySEC","licence_number":"169/12"},{"legal_name":"XTB Limited","jurisdiction":"United Kingdom","company_number":"07227848","registered_address":"Level 9, Office 9.14, One Canada Square, Canary Wharf, London, E14 5AA, United Kingdom","approved_domain":"www.xtb.com/en","regulator":"FCA","firm_reference_number":"522157"}]'::jsonb,
     '[{"regulator":"Cyprus Securities and Exchange Commission (CySEC)","licence_type":"Cyprus Investment Firm","licence_number":"169/12","licence_date":"2012-04-18","verification_status":"pending_staff_review","official_register_url":"https://www.cysec.gov.cy/en-GB/entities/investment-firms/cypriot/37686/"},{"regulator":"Financial Conduct Authority (FCA)","legal_entity":"XTB Limited (UK)","licence_type":"Authorised firm","firm_reference_number":"522157","verification_status":"pending_staff_review","official_register_url":"https://register.fca.org.uk/s/firm?id=001b000000NMI9WAAX"}]'::jsonb,
     '["Transferable securities","Money market instruments","Units in collective investment undertakings","Derivatives relating to securities, currencies, interest rates and indices","Cash-settled commodity derivatives","Contracts for difference (CFDs)"]'::jsonb,
     '{}'::jsonb,
     '费用、点差、佣金、隔夜费、滑点及订单执行表现尚未独立核验；不得据此推断报价或执行质量。',
     'Fees, spreads, commissions, overnight financing, slippage and execution quality have not been independently verified; no pricing or execution-quality inference should be made.',
     '[{"type":"brand_impersonation_warning","description":"FCA has published warnings about unauthorised clone firms impersonating XTB; those clones are distinct from the genuine FCA-authorised XTB Limited (FRN 522157).","source_url":"https://www.fca.org.uk/news/warnings/xtb-limited-clone-fca-authorised-firm","verification_status":"pending_staff_review"}]'::jsonb,
     '["https://www.cysec.gov.cy/en-GB/entities/investment-firms/cypriot/37686/","https://register.fca.org.uk/s/firm?id=001b000000NMI9WAAX","https://www.xtb.com/cy/legal-information","https://www.xtb.com/cy/help-center/trading-account/how-is-xtb-limited-regulated","https://xas-new-cdn.xtb.com/file/0104/56/9921c075-a883-41c6-be27-d8429797698f/xtb-disclosures-market-discipline-2025-final.pdf"]'::jsonb,
     'unverified',false)
  on conflict (slug) do nothing;

  select id into v_platform_id from public.platforms where slug='xtb';
  if v_platform_id is not null then
    insert into public.platform_evidence
      (platform_id,evidence_type,title,source_name,source_url,summary_zh,summary_en,verification_status)
    select v_platform_id,'regulation','CySEC 官方登记：XTB Ltd，CIF 牌照 169/12','Cyprus Securities and Exchange Commission',
      'https://www.cysec.gov.cy/en-GB/entities/investment-firms/cypriot/37686/',
      'CySEC 官方登记页列出 XTB Ltd、牌照编号 169/12、牌照日期 2012-04-18、公司注册编号 296794、获准域名及投资服务范围。此证据仅适用于登记所列实体和许可活动。',
      'CySEC official profile lists XTB Ltd, licence 169/12, licence date 18 April 2012, company registration number 296794, approved domain and investment services. Applies only to the listed entity and permissions.',
      'unverified'
    where not exists(select 1 from public.platform_evidence e where e.platform_id=v_platform_id and e.source_url='https://www.cysec.gov.cy/en-GB/entities/investment-firms/cypriot/37686/');

    insert into public.platform_evidence
      (platform_id,evidence_type,title,source_name,source_url,summary_zh,summary_en,verification_status)
    select v_platform_id,'company','XTB Cyprus 法律信息与客户文件目录','XTB official website',
      'https://www.xtb.com/cy/legal-information',
      '平台官方法律信息页面列出 XTB Limited 的监管信息及不同客户/产品适用的合同、风险披露和订单执行政策。需按客户开户日期、地区和产品确认适用版本。',
      'The firm’s legal information page lists regulatory details, client/product-specific agreements, risk disclosures and order execution policies. The applicable version must be matched to client onboarding date, jurisdiction and product.',
      'unverified'
    where not exists(select 1 from public.platform_evidence e where e.platform_id=v_platform_id and e.source_url='https://www.xtb.com/cy/legal-information');

    insert into public.platform_evidence
      (platform_id,evidence_type,title,source_name,source_url,summary_zh,summary_en,verification_status)
    select v_platform_id,'company','2025 年披露与市场纪律报告','XTB Ltd official disclosure',
      'https://xas-new-cdn.xtb.com/file/0104/56/9921c075-a883-41c6-be27-d8429797698f/xtb-disclosures-market-discipline-2025-final.pdf',
      '公司披露报告说明 XTB Ltd 在塞浦路斯注册编号 HE 296794、LEI 259400HM2TR4U3LF5D43、CySEC CIF 牌照 169/12，并列示其获准投资服务及金融工具类别。属于公司披露，需与监管登记交叉核对。',
      'The firm disclosure states XTB Ltd is incorporated in Cyprus under HE 296794, LEI 259400HM2TR4U3LF5D43 and CySEC CIF licence 169/12, and lists its investment services and financial instrument categories. This is company disclosure and should be cross-checked against the regulator register.',
      'unverified'
    where not exists(select 1 from public.platform_evidence e where e.platform_id=v_platform_id and e.source_url='https://xas-new-cdn.xtb.com/file/0104/56/9921c075-a883-41c6-be27-d8429797698f/xtb-disclosures-market-discipline-2025-final.pdf');

    insert into public.platform_evidence
      (platform_id,evidence_type,title,source_name,source_url,summary_zh,summary_en,verification_status)
    select v_platform_id,'regulation','FCA 官方登记：XTB Limited（英国），FRN 522157','Financial Conduct Authority',
      'https://register.fca.org.uk/s/firm?id=001b000000NMI9WAAX',
      'FCA 登记册列出英国 XTB Limited，FRN 522157，状态为 Authorised，公司编号 07227848。此记录属于英国法律实体，不应与塞浦路斯 XTB Ltd 或冒名克隆机构混淆。',
      'The FCA Register lists UK XTB Limited, FRN 522157, as Authorised, company number 07227848. This is the UK legal entity and must not be confused with Cyprus XTB Ltd or clone firms impersonating the brand.',
      'unverified'
    where not exists(select 1 from public.platform_evidence e where e.platform_id=v_platform_id and e.source_url='https://register.fca.org.uk/s/firm?id=001b000000NMI9WAAX');

    insert into public.platform_evidence
      (platform_id,evidence_type,title,source_name,source_url,summary_zh,summary_en,verification_status)
    select v_platform_id,'company','XTB 客户开户实体说明（2026-02-10 更新）','XTB official help centre',
      'https://www.xtb.com/cy/help-center/trading-account/how-is-xtb-limited-regulated',
      'XTB 官方帮助中心说明欧盟居民由塞浦路斯 XTB Limited 开户，并明确该实体不向美国居民提供服务；不同国家客户应核对适用实体。属于平台自述，应与对应监管登记交叉核对。',
      'XTB states EU residents are onboarded with its Cyprus entity and that this entity does not offer services to US residents. Clients in other countries must identify their applicable entity. This is firm disclosure and should be cross-checked against regulator registers.',
      'unverified'
    where not exists(select 1 from public.platform_evidence e where e.platform_id=v_platform_id and e.source_url='https://www.xtb.com/cy/help-center/trading-account/how-is-xtb-limited-regulated');

    insert into public.platform_evidence
      (platform_id,evidence_type,title,source_name,source_url,summary_zh,summary_en,verification_status)
    select v_platform_id,'news','FCA 关于冒名 XTB 的克隆机构警示（2026-02-10 更新）','Financial Conduct Authority',
      'https://www.fca.org.uk/news/warnings/xtb-limited-clone-fca-authorised-firm',
      'FCA 警示一个使用 XTB 名称和资料的未授权克隆机构，并明确其与真正的 XTB Limited（FRN 522157）无关联。此警示针对冒名者，不是对真正持牌实体的处罚。',
      'The FCA warns about an unauthorised clone using XTB details and states it is not connected with the genuine XTB Limited (FRN 522157). This warning concerns the impersonator, not a sanction against the genuine authorised firm.',
      'unverified'
    where not exists(select 1 from public.platform_evidence e where e.platform_id=v_platform_id and e.source_url='https://www.fca.org.uk/news/warnings/xtb-limited-clone-fca-authorised-firm');

  end if;
end $platform_seed$;

commit;
