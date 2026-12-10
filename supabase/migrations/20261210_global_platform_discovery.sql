begin;

alter table public.platform_regulatory_sources
  add column if not exists source_type text not null default 'financial_regulator'
  check (source_type in ('financial_regulator','government_registry','supranational_regulator'));

insert into public.platform_regulatory_sources
(source_key,regulator_name,regulator_name_en,country_code,jurisdiction,register_name,register_name_en,registry_url,coverage_zh,coverage_en,lookup_method,source_status,official_domain_verified,source_type,last_checked_at)
values
('EU_ESMA_MIFID','欧洲证券和市场管理局','European Securities and Markets Authority','EU','欧盟','MiFID 投资公司及金融市场数据库入口','MiFID investment firms and financial markets registers','https://www.esma.europa.eu/publications-and-data/databases-and-registers','欧盟层面的官方数据库入口，链接各成员国主管机关登记册，并提供部分集中登记及机器读取服务。','Official EU-level database directory linking national competent authority registers and selected central registers with machine-to-machine services.','search_portal','active',true,'supranational_regulator',now()),
('CA_CSA_NRS','加拿大证券管理机构','Canadian Securities Administrators','CA','加拿大','国家注册查询','National Registration Search','https://info.securities-administrators.ca/nrsmobile/nrssearch.aspx?lang=EN','查询加拿大各省及地区登记的证券和衍生品行业机构及个人；网站可能要求人工验证码。','Search securities and derivatives firms and individuals registered across Canadian provinces and territories; the portal may require human CAPTCHA.','search_portal','active',true,'financial_regulator',now()),
('SE_FI_COMPANY_REGISTER','瑞典金融监管局','Swedish Financial Supervisory Authority','SE','瑞典','公司登记册','Company Register','https://www.fi.se/en/our-registers/company-register/','查询获授权提供金融服务的公司及登记金融机构；登记名称为法律名称，可能不同于品牌。','Search companies authorised to provide financial services and registered financial institutions; entries use legal names that may differ from brands.','search_portal','active',true,'financial_regulator',now()),
('CH_FINMA_REGISTER','瑞士金融市场监管局','Swiss Financial Market Supervisory Authority','CH','瑞士','获授权机构及个人','Authorised Institutions, Individuals and Products','https://www.finma.ch/en/finma-public/authorised-institutions-individuals-and-products/','查询获授权机构及公开名单；FINMA 提醒名单更新和授权状态可能存在时间差。','Search authorised institutions and public lists; FINMA notes that list publication and authorisation status may not update simultaneously.','search_portal','active',true,'financial_regulator',now()),
('FI_FIN_FSA_REGISTER','芬兰金融监管局','Finnish Financial Supervisory Authority','FI','芬兰','受监管实体登记册','Register of Supervised Entities','https://www.finanssivalvonta.fi/en/registers/supervised-entities/','查询芬兰受监管金融机构及相关登记信息。','Search Finnish supervised financial entities and related register information.','search_portal','active',true,'financial_regulator',now()),
('NL_AFM_REGISTERS','荷兰金融市场管理局','Netherlands Authority for the Financial Markets','NL','荷兰','金融机构登记册','Registers','https://www.afm.nl/en/sector/registers','查询荷兰金融市场相关登记册及受监管机构。','Search registers and supervised entities relevant to Dutch financial markets.','search_portal','active',true,'financial_regulator',now()),
('MT_MFSA_REGISTER','马耳他金融服务管理局','Malta Financial Services Authority','MT','马耳他','金融服务登记册','Financial Services Register','https://www.mfsa.mt/financial-services-register/','查询马耳他金融服务持牌及受监管实体。','Search licensed and regulated financial services entities in Malta.','search_portal','active',true,'financial_regulator',now()),
('ES_CNMV_REGISTER','西班牙国家证券市场委员会','Comisión Nacional del Mercado de Valores','ES','西班牙','投资服务机构查询','Investment Services Entity Search','https://www.cnmv.es/Portal/Consultas/ESI/BusquedaAgentes.aspx','查询西班牙投资服务公司及相关登记信息。','Search Spanish investment services firms and related register information.','search_portal','active',true,'financial_regulator',now()),
('IE_CBI_REGISTERS','爱尔兰中央银行','Central Bank of Ireland','IE','爱尔兰','金融服务登记册','Financial Service Registers','https://registers.centralbank.ie/DownloadsPage.aspx','查询爱尔兰中央银行登记的金融服务机构及公开登记资料。','Search financial service firms registered with the Central Bank of Ireland and public register information.','search_portal','active',true,'financial_regulator',now()),
('PL_KNF_REGISTER','波兰金融监管局','Polish Financial Supervision Authority','PL','波兰','受监管实体查询','Register of Regulated Entities','https://www.knf.gov.pl/en/ENTITIES','查询波兰金融监管局公布的受监管机构和登记信息。','Search supervised entities and register information published by the Polish Financial Supervision Authority.','search_portal','active',true,'financial_regulator',now())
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
 source_status=excluded.source_status,
 official_domain_verified=excluded.official_domain_verified,
 source_type=excluded.source_type,
 updated_at=now();

create table if not exists public.platform_regulatory_discovery_candidates (
 id uuid primary key default gen_random_uuid(),
 source_key text not null references public.platform_regulatory_sources(source_key) on update cascade on delete restrict,
 regulator_name text not null,
 jurisdiction text not null,
 candidate_name text not null,
 legal_entity_name text not null default '',
 registration_number text not null default '',
 permitted_activities text not null default '',
 evidence_quote text not null,
 source_url text not null,
 candidate_status text not null default 'pending_review'
   check (candidate_status in ('pending_review','accepted','rejected','duplicate')),
 first_seen_at timestamptz not null default now(),
 last_seen_at timestamptz not null default now(),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(source_key,candidate_name,registration_number)
);
create index if not exists platform_regulatory_discovery_candidates_status_idx
 on public.platform_regulatory_discovery_candidates(candidate_status, last_seen_at desc);
alter table public.platform_regulatory_discovery_candidates enable row level security;
drop policy if exists platform_regulatory_discovery_candidates_staff on public.platform_regulatory_discovery_candidates;
create policy platform_regulatory_discovery_candidates_staff on public.platform_regulatory_discovery_candidates
 for all using (public.is_staff()) with check (public.is_staff());
grant select, insert, update, delete on public.platform_regulatory_discovery_candidates to authenticated;

alter table public.platform_profile_research_runs
 add column if not exists regulator_sources_scanned integer not null default 0,
 add column if not exists regulator_sources_failed integer not null default 0,
 add column if not exists discovery_candidates_found integer not null default 0;

commit;
