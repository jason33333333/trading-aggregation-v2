-- Publish only ESMA MiFID entities whose official register snapshot explicitly
-- reports an active legal entity and at least one active investment-service activity.
-- Keep them in the unclassified directory: this is not proof of a retail-facing
-- trading-platform brand, website, client jurisdiction, or operating metrics.

with eligible as (
  select id
  from public.platforms
  where published = false
    and category = 'other'
    and source_urls::text ilike '%registers.esma.europa.eu%'
    and coalesce(legal_entities -> 0 ->> 'official_register_url', '') ilike '%registers.esma.europa.eu%'
    and coalesce(legal_entities -> 0 ->> 'evidence_quote', '') ~* 'Status: Active'
    and coalesce(legal_entities -> 0 ->> 'evidence_quote', '') ~* 'Active authorised activities:.*(reception and transmission of orders|execution of orders|dealing on own account|operation of a multilateral trading facility|operation of an organised trading facility|operation of a regulated market|placing of financial instruments|underwriting of financial instruments)'
)
update public.platforms p
set
  published = true,
  verification_status = 'partially_verified',
  description_zh = '该机构列于欧洲证券和市场管理局（ESMA）MiFID 官方登记数据中；登记快照显示实体状态为 Active，且至少一项订单接收/传递、订单执行、自营交易或交易场所相关许可活动为 Active。本站将其作为官方监管机构登记的投资服务实体公开展示，但不据此认定其是面向零售客户的独立交易平台。品牌归属、国家监管机构最新状态、官网、客户适用地区和经营数据仍待补充；无可比数据时不参与排名。',
  description_en = 'This entity appears in the official ESMA MiFID register data. The register snapshot marks the entity Active and shows at least one active permission for order reception/transmission, order execution, dealing on own account, or operation of a trading venue. It is published as an officially listed investment-services entity, not asserted to be a retail-facing trading platform. Brand mapping, current national-register status, website, client jurisdictions and operating metrics still require confirmation; without comparable data it is not ranked.',
  legal_entities = (
    select jsonb_agg(
      case when item.ordinality = 1
        then jsonb_set(item.value, '{verification_status}', '"partially_verified"'::jsonb, true)
        else item.value
      end order by item.ordinality
    )
    from jsonb_array_elements(coalesce(p.legal_entities, '[]'::jsonb)) with ordinality as item(value, ordinality)
  ),
  regulators = (
    select jsonb_agg(
      case when item.ordinality = 1
        then jsonb_set(item.value, '{verification_status}', '"partially_verified"'::jsonb, true)
        else item.value
      end order by item.ordinality
    )
    from jsonb_array_elements(coalesce(p.regulators, '[]'::jsonb)) with ordinality as item(value, ordinality)
  )
where p.id in (select id from eligible);
