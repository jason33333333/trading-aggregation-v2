-- Trading Aggregation Academy: bilingual foundational curriculum.
-- Additive, idempotent seed. Does not modify user progress or existing platform/news records.
begin;

with articles(slug,title_zh,title_en,body_zh,body_en,stage,sort_order) as (
 values
 ('market-basics','认识金融市场','Understanding Financial Markets',
 '金融市场是资金与风险进行定价和转移的场所。常见市场包括外汇、股票、债券、商品、期货与数字资产。学习时先区分现货、合约与衍生品：它们的权利义务、杠杆、结算和风险并不相同。价格由供需、利率、流动性、预期和政策等因素共同影响。任何单一指标都不能保证预测价格。',
 'Financial markets are venues where capital and risk are priced and transferred. Common markets include FX, equities, bonds, commodities, futures and digital assets. First distinguish spot instruments, contracts and derivatives: their rights, obligations, leverage, settlement and risks differ. Prices reflect supply and demand, rates, liquidity, expectations and policy. No single indicator reliably predicts prices.',
 1,10),
 ('orders-and-pricing','报价、点差与订单类型','Quotes, Spreads and Order Types',
 '买价（Bid）是市场买入报价，卖价（Ask）是市场卖出报价，两者差额为点差。市价单强调尽快成交，但成交价可能变化；限价单限定可接受价格，但不保证成交；止损单触发后通常转为市价执行，快速行情中可能产生滑点。下单前应阅读交易场所和经纪商的订单执行规则。',
 'The bid is the quoted buying price and the ask is the quoted selling price; their difference is the spread. Market orders prioritize execution but the fill price can change. Limit orders constrain the acceptable price but may not fill. Stop orders commonly become market orders when triggered and may slip in fast markets. Read the venue and broker execution rules before trading.',
 2,20),
 ('regulation-entities','平台、法律实体与监管','Platforms, Legal Entities and Regulation',
 '交易品牌不一定等于实际签约的法律实体。同一品牌可能通过不同国家或地区的实体提供服务，监管范围、客户保护和可交易产品可能不同。核验时应从监管机构官方登记册查找法律实体名称、登记编号、许可状态、获准业务和官网域名。仅凭品牌宣传、牌照图片或搜索摘要不能确认受监管。',
 'A trading brand is not necessarily the legal entity on your contract. One brand may serve customers through entities in different jurisdictions, with different regulatory scopes, protections and products. Verify the legal entity name, registration number, licence status, permitted activities and official domain in the regulator’s register. Marketing claims, licence images and search snippets alone do not establish regulatory status.',
 3,30),
 ('trading-costs','交易成本与执行质量','Trading Costs and Execution Quality',
 '总交易成本不只有点差，还可能包括佣金、隔夜融资、货币转换、入金出金费用和滑点。比较报价时要统一品种、账户类型、交易时段、市场波动和订单规模。滑点既可能有利也可能不利；单次截图或宣传中的最低点差不能代表长期平均执行质量。记录样本和市场条件，才能进行有意义的比较。',
 'Total trading cost includes more than spreads: commissions, overnight financing, currency conversion, deposit or withdrawal charges and slippage may apply. Compare like with like: same instrument, account type, session, volatility and order size. Slippage can be positive or negative; a single screenshot or advertised minimum spread does not represent long-run execution quality. Record samples and market conditions for meaningful comparisons.',
 4,40),
 ('risk-management','杠杆、保证金与风险管理','Leverage, Margin and Risk Management',
 '杠杆会放大盈亏，也会加快保证金消耗。理解初始保证金、维持保证金、强平规则、跳空风险和负余额保护是否适用。风险预算应先于收益目标：明确最大可承受损失、仓位上限、止损失效情形和连续亏损后的暂停规则。止损不保证按指定价格成交，极端行情可能出现跳空。',
 'Leverage magnifies gains and losses and can accelerate margin depletion. Understand initial and maintenance margin, liquidation rules, gap risk and whether negative-balance protection applies. Risk budgets come before return targets: define tolerable loss, position limits, stop failure scenarios and pause rules after consecutive losses. A stop does not guarantee execution at its trigger price; gaps can occur in extreme markets.',
 5,50),
 ('platform-due-diligence','平台尽职调查清单','A Platform Due-Diligence Checklist',
 '开户前应核对：签约法律实体及监管登记；客户资金安排；产品与杠杆限制；费用表；订单执行政策；出入金方式与时间；争议处理渠道；所在地区是否受服务；投诉和监管公告。保存官方文件与查询日期。对无法核实的事项标注“未知”，不要把用户个案直接推广为普遍结论，也不要因高评分而忽略法律实体差异。',
 'Before opening an account, check the contracting entity and regulatory register; client-money arrangements; product and leverage limits; fee schedule; execution policy; deposit and withdrawal methods and timing; dispute channels; service eligibility in your jurisdiction; complaints and regulatory notices. Keep official documents and lookup dates. Mark unverifiable items as unknown. Do not generalize an individual report or let a high rating obscure entity differences.',
 6,60)
),
upserted as (
 insert into public.academy_articles(slug,title_zh,title_en,body_zh,body_en,stage,sort_order,published)
 select slug,title_zh,title_en,body_zh,body_en,stage,sort_order,true from articles
 on conflict(slug) do update set
 title_zh=excluded.title_zh,title_en=excluded.title_en,
 body_zh=excluded.body_zh,body_en=excluded.body_en,
 stage=excluded.stage,sort_order=excluded.sort_order,published=true,updated_at=now()
 returning id,slug
)
insert into public.academy_lessons(article_id,slug,title_zh,title_en,body_zh,body_en,sort_order,published)
select a.id,v.lesson_slug,v.title_zh,v.title_en,v.body_zh,v.body_en,v.sort_order,true
from upserted a
join (values
 ('market-basics','market-structure','市场参与者与价格形成','Market Participants and Price Formation','银行、做市商、交易所、经纪商、基金、企业和个人可能以不同方式参与市场。流动性表示在不显著影响价格的情况下成交的能力；流动性会随时段和事件变化。','Banks, market makers, exchanges, brokers, funds, companies and individuals participate in different ways. Liquidity is the ability to trade without materially moving the price; it changes across sessions and events.',10),
 ('market-basics','spot-vs-derivatives','现货与衍生品的区别','Spot Markets and Derivatives','现货通常涉及资产交割或持有；差价合约、期货、期权等衍生品的价值来自标的资产或约定条件。确认产品究竟代表资产所有权、债权还是合约敞口。','Spot transactions generally involve delivery or ownership. CFDs, futures and options derive value from an underlying asset or contractual terms. Determine whether a product represents ownership, a claim or contractual exposure.',20),
 ('orders-and-pricing','spread-and-quote','读懂报价与点差','Reading Quotes and Spreads','报价精度不等于交易成本。点差可能浮动，并在流动性下降或波动上升时扩大。比较时记录买卖两侧报价和采样时间。','Quote precision is not the same as trading cost. Spreads may float and widen when liquidity falls or volatility rises. Record both sides of the quote and the sampling time when comparing.',10),
 ('orders-and-pricing','execution-orders','市价、限价与止损单','Market, Limit and Stop Orders','了解订单触发条件、有效期限、部分成交、拒单和重新报价规则。模拟账户可用于熟悉操作，但模拟成交不能完整代表真实市场的流动性和滑点。','Understand triggers, time-in-force, partial fills, rejections and requotes. Demo accounts help with mechanics, but demo fills do not fully represent live liquidity and slippage.',20),
 ('regulation-entities','verify-register','如何查验监管登记','How to Check a Regulatory Register','从监管机构官网进入登记查询，使用法律实体全名或编号，并核对状态、许可业务、限制措施和官网域名。注意克隆网站与冒名实体。','Open the regulator’s official register and search by the full legal entity name or reference number. Check status, permitted activities, restrictions and official domains. Watch for clone websites and impersonating entities.',10),
 ('regulation-entities','jurisdiction-scope','司法辖区与客户保护','Jurisdiction and Client Protection','监管制度因司法辖区而异。赔偿计划、客户资金隔离、投诉机制和杠杆限制并非全球统一，也可能不适用于所有客户。','Regulatory regimes differ by jurisdiction. Compensation schemes, client-money segregation, complaint mechanisms and leverage limits are not globally uniform and may not cover every customer.',20),
 ('trading-costs','cost-components','拆解完整交易成本','Breaking Down Trading Costs','将点差、佣金、隔夜费、转换费和其他收费分别记录，再按实际交易规模和持仓时间估算。留意费用表中的例外和适用条件。','Record spreads, commissions, overnight financing, conversion and other charges separately, then estimate them for the actual trade size and holding period. Check exceptions and conditions in the fee schedule.',10),
 ('trading-costs','slippage-sampling','滑点样本如何记录','How to Record Slippage Samples','保存请求价格、成交价格、方向、时间、品种、订单规模、市场波动和网络环境。样本应覆盖不同交易时段，不能只选择有利结果。','Record requested and filled prices, direction, time, instrument, order size, volatility and connectivity conditions. Samples should cover different sessions and should not cherry-pick favorable outcomes.',20),
 ('risk-management','leverage-margin','杠杆与保证金机制','Leverage and Margin Mechanics','杠杆降低开仓所需保证金，但不降低标的价格变动造成的经济损失。理解保证金比例、追加保证金和强平阈值。','Leverage reduces the margin required to open exposure; it does not reduce the economic loss caused by price movements. Understand margin ratios, margin calls and liquidation thresholds.',10),
 ('risk-management','risk-budget','建立风险预算','Building a Risk Budget','先设定账户层面的最大风险，再决定单笔风险和总敞口。压力测试跳空、点差扩大、相关资产同向波动和无法及时平仓等情况。','Set account-level risk limits before deciding per-trade risk and total exposure. Stress-test gaps, spread widening, correlated moves and situations where positions cannot be closed promptly.',20),
 ('platform-due-diligence','before-deposit','入金前核验清单','Checks Before Funding an Account','确认收款方名称与签约实体一致，阅读出金条件、费用、处理时间和争议流程。不要向个人账户或无法核实的第三方付款。','Confirm the payee matches the contracting entity. Read withdrawal conditions, fees, processing times and dispute procedures. Do not pay personal accounts or unverifiable third parties.',10),
 ('platform-due-diligence','evidence-quality','评价与证据质量','Reviews and Evidence Quality','区分官方公告、监管文件、可复核交易记录和个人陈述。记录来源、日期、适用实体和证据局限；无法独立核实的内容应明确标注。','Distinguish official notices, regulatory documents, reproducible trading records and personal statements. Record source, date, relevant entity and limitations; clearly label claims that cannot be independently verified.',20)
) as v(article_slug,lesson_slug,title_zh,title_en,body_zh,body_en,sort_order)
on v.article_slug=a.slug
on conflict(article_id,slug) do update set
 title_zh=excluded.title_zh,title_en=excluded.title_en,
 body_zh=excluded.body_zh,body_en=excluded.body_en,
 sort_order=excluded.sort_order,published=true,updated_at=now();

commit;
