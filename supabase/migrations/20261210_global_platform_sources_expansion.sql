begin;
insert into public.platform_regulatory_sources
(source_key,regulator_name,regulator_name_en,country_code,jurisdiction,register_name,register_name_en,registry_url,coverage_zh,coverage_en,lookup_method,source_status,official_domain_verified,source_type,last_checked_at)
values
('DE_BAFIN_COMPANY_DB','德国联邦金融监管局','Federal Financial Supervisory Authority (BaFin)','DE','德国','企业数据库','Database of Companies','https://www.bafin.de/EN/die-bafin/publikationen-daten/datenbanken-uebersichten/unternehmenssuche/unternehmenssuche_node_en.html','查询银行、投资公司、金融服务提供商及资产管理公司的授权、通知和登记信息；须区分正式授权与欧洲经济区跨境通知。','Search authorisations, notifications and registrations for banks, investment firms, financial services providers and asset managers; distinguish authorisation from EEA cross-border notification.','search_portal','active',true,'financial_regulator',now()),
('DK_DFSA_COMPANY_REGISTER','丹麦金融监管局','Danish Financial Supervisory Authority','DK','丹麦','金融企业登记册','Company Register','https://virksomhedsregister.finanstilsynet.dk/index-en.html','查询丹麦受监管、获授权或已通知从事金融活动的企业；登记状态和受监管状态须分别判断。','Search firms supervised, authorised or notified to conduct financial activities in Denmark; registration and supervision status must be distinguished.','search_portal','active',true,'financial_regulator',now()),
('FR_REGAFI_REGISTER','法国审慎监管与处置局','Autorité de contrôle prudentiel et de résolution','FR','法国','银行、支付及投资机构登记册','REGAFI Register','https://www.regafi.fr/','按法律名称、商业名称或品牌查询银行、支付及投资机构登记信息；需按类别筛选，不能把支付代理等同于证券经纪商。','Search banks, payment and investment entities by legal name, trade name or brand; filter by category and do not treat payment agents as securities brokers.','search_portal','active',true,'financial_regulator',now())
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
commit;
