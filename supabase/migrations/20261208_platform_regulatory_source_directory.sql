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

commit;
