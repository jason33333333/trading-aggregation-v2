-- Add the SEC's official monthly active broker-dealer list as a distinct source.
-- This is not FINRA BrokerCheck and does not replace firm-level permission checks.
begin;
insert into public.platform_regulatory_sources
  (source_key,regulator_name,regulator_name_en,country_code,jurisdiction,
   register_name,register_name_en,registry_url,coverage_zh,coverage_en,
   lookup_method,source_status,official_domain_verified)
values
  ('US_SEC_ACTIVE_BROKER_DEALERS','美国证券交易委员会','U.S. Securities and Exchange Commission',
   'US','美国','SEC 活跃证券经纪交易商名单','SEC Company Information About Active Broker-Dealers',
   'https://www.sec.gov/foia/frequently-requested-documents/company-information-about-active-broker-dealers',
   'SEC 每月发布的活跃证券经纪交易商名单，包含 CIK、公司名称、SEC 报告档案编号及地址。该数据由自动流程汇编且未由 SEC 工作人员独立审查；详细登记、FINRA 会员资格及许可范围仍需逐家复核。',
   'Monthly SEC list of active broker-dealers with CIK, firm name, SEC reporting file number and address. The SEC says this automated dataset is not independently reviewed; firm-level registrations, FINRA membership and permissions require further verification.',
   'download','active',true)
on conflict (source_key) do update set
  registry_url=excluded.registry_url,
  coverage_zh=excluded.coverage_zh,
  coverage_en=excluded.coverage_en,
  lookup_method='download',
  official_domain_verified=true,
  updated_at=now();
commit;
