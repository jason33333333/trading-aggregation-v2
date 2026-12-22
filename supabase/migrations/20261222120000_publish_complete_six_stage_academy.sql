-- Complete the six-stage academy curriculum.
-- Expand the Chinese text for the 12 previously unpublished lessons, then publish
-- the six reviewed bilingual courses and their 12 lessons. No progress rows are changed.
begin;

with lesson_content(article_slug, lesson_slug, body_zh) as (
  values
  ('order-types-and-execution','market-limit-stop-orders',$zh$市价单以尽快成交为目标，但成交价取决于订单到达市场时可用的流动性；订单簿较薄或行情快速变化时，可能分批在多个价位成交。限价单设定最高买价或最低卖价，可以控制价格边界，却不能保证成交。止损市价单触发后转成市价单，优先争取退出但可能产生滑点；止损限价单限制价格，却可能在跳空时无法成交。实际使用前要核对触发参考（最新成交价、买卖报价或标记价格）、有效期限、部分成交、撤单、改单和服务器托管规则。不同市场和平台的订单定义可能不同，不能只凭订单名称推断执行方式。建议在模拟环境熟悉订单状态，再用真实合约说明核对规则。止损触发价不是保证成交价，极端行情、交易中断或流动性枯竭时仍可能产生额外损失。$zh$),
  ('order-types-and-execution','slippage-and-execution-quality',$zh$滑点是决策时可执行参考价与最终成交价之间的差异，可能有利也可能不利。记录时应保存买卖方向、参考报价、订单提交时间、成交时间、成交数量和加权平均成交价；部分成交要按数量计算，未成交和拒单也应保留。滑点可能受波动率、订单规模、盘口深度、交易时段、网络延迟、执行场所和订单类型影响。评估执行质量时，同时统计正滑点、负滑点、点差、佣金、融资费用、拒单率和部分成交率，并说明样本量、观察周期及市场环境。比较不同平台必须统一品种合约、账户类型、订单规模和交易时段。模拟账户、单次截图或广告中的平均速度不能代替真实成交样本。回测应纳入合理的点差、佣金和滑点假设，否则可能高估策略表现。$zh$),
  ('trading-plan-and-risk','position-sizing-and-risk-budget',$zh$仓位应由可承受损失和止损距离反推，而不是先决定想交易多少手再寻找止损。先确定单笔风险金额，再使用入场价与失效价之间的距离、合约乘数、点值、最小价格变动、最小交易单位和账户币种换算计算数量。还要把佣金、点差和预估滑点纳入，并检查保证金占用是否符合账户限制。不同品种、不同平台甚至同一标的的不同合约，点值和乘数都可能不同，不能直接套用旧参数。风险预算还应考虑相关持仓、跳空、流动性不足和多个仓位同时触发止损的情形。若最小交易单位已经超过预算，应放弃交易或选择合适产品，而不是突破风险上限。保存每次计算输入、参数来源和时间，便于审计和复盘。$zh$),
  ('trading-plan-and-risk','trading-plan-template',$zh$一份可执行的交易计划应包含市场假设、适用品种、合约规格、时间周期、允许的市场状态、入场触发、确认条件、失效条件、止损、退出规则、仓位算法和风险上限。还应明确交易时段、重大新闻过滤、是否允许隔夜、最大同时持仓、每日停止条件、网络或平台故障时的应急步骤，以及复盘频率。规则应能由数据或客观事件判断是否满足，避免“感觉不错”“看起来便宜”等无法重复检验的描述。制定计划时先写明测试指标和通过门槛，再进行历史回测、样本外验证及模拟或小规模前向测试。测试未达到预设门槛时，应修改假设或停止使用，不要在看到结果后临时放宽标准。计划不是收益保证，而是限制风险、保持纪律和便于复核的操作文件。$zh$),
  ('trading-psychology-and-journal','review-and-behavioral-controls',$zh$复盘应按策略、市场状态和执行偏差分类，而不只按盈亏排序。重点检查追价、害怕错过、亏损后报复性交易、盈利后过度自信、过早止盈、拖延止损、扩大风险和计划外加仓等行为。为常见偏差设置事前防护，例如下单前检查表、每日亏损上限、连续亏损后的冷静期、达到风险阈值后停止交易，以及疲劳或情绪失控时不交易。每周或每月固定复核规则遵守率、计划外交易次数、滑点和风险预算偏差。修改策略或纪律规则时，记录触发原因、证据和生效日期，再用未参与修改的新样本验证。不要因为最近几笔盈利就放松规则，也不要因为短期亏损就随意推翻经过验证的流程。$zh$),
  ('trading-psychology-and-journal','trading-journal-fields',$zh$交易日志应记录完整过程，而不只是最终盈亏。建议包含日期和时区、品种与合约、市场状态、交易假设、计划入场和退出、实际成交价、止损、仓位、点差、佣金、融资费、滑点、截图、订单状态、执行偏差、情绪和规则遵守情况。撤单、拒单、未成交和亏损交易都要保留，避免只分析成功样本。将过程指标与结果指标分开：过程指标可包括规则遵守率、计划外交易次数和平均滑点；结果指标可包括净盈亏、盈亏比、最大回撤和连续亏损长度。统一统计口径和时区，保存原始记录，修改日志时保留版本或备注。完整记录有助于区分策略假设错误、执行偏差、数据问题和偶然结果，不能用单笔盈利证明策略有效。$zh$),
  ('technical-analysis-foundations','indicators-and-confirmation',$zh$移动平均线、RSI 和 MACD 都是对历史价格进行数学处理的工具，不是独立的预测来源。移动平均线可以平滑波动并描述方向，但会滞后；RSI 衡量近期涨跌动能，超买或超卖状态可能持续，不能直接等同于反转信号；MACD 根据移动平均线差值观察动能变化，同样存在滞后和震荡区间反复交叉的问题。使用成交量时，要先确认数据口径：交易所期货成交量与外汇现货报价量、差价合约平台内部数据并不相同。分析前先写明指标要回答的问题、参数来源和信号失效条件，再检查它是否提供了价格结构之外的新增信息。多个高度相关的指标同时发出信号，不代表获得了多份独立证据。应在不同市场状态和样本外数据中检验，避免事后挑选参数。$zh$),
  ('technical-analysis-foundations','price-structure-and-support',$zh$先区分趋势、区间和转折，再描述高点与低点的排列。上升结构通常出现更高的高点和更高的低点，下降结构通常出现更低的高点和更低的低点；区间则在相对稳定的上下边界之间波动。支撑和阻力宜标记为价格区域，并记录形成依据、观察周期、触碰次数和失效条件，而不是把单一价位当作必然反转点。绘制结构时应在行情发生前或按固定规则标记，避免只在事后选择最漂亮的线。不同时间周期可能给出不同结论，应明确当前分析周期以及更高周期的背景。若关键高点或低点尚未确认，应标记为暂定结构，并在后续数据出现后更新，不要回填成确定信号。价格突破区域后还要观察是否有持续跟进，不能仅凭瞬间穿越就认定趋势改变。$zh$),
  ('strategy-design-and-market-regimes','mean-reversion-and-regime-filters',$zh$均值回归策略依赖特定的区间、流动性和波动环境。设计时先定义统计参考值、计算窗口、偏离幅度、回归确认条件、止损和退出规则，再加入趋势增强或流动性骤降时暂停逆势交易的过滤条件。价格偏离均值不代表必然回归；在趋势持续时，偏离可能进一步扩大。禁止用无限加仓或不断扩大止损来等待价格回归。回测时应考虑点差、佣金、融资、滑点和交易时段，并检查策略是否只在少数区间行情有效。若市场状态过滤器使用了未来数据或事后分类，会造成前视偏差。策略还应设定最大持仓时间和退出条件，不能因价格迟迟未回归而无限延长持仓。应预先定义过滤规则，并在不同年份、波动环境和样本外区间中检验。$zh$),
  ('strategy-design-and-market-regimes','trend-and-breakout-systems',$zh$趋势策略需要定义趋势结构、入场确认、趋势失效和退出条件；突破策略需要定义区间边界、有效突破、成交量或波动确认，以及假突破后的退出方式。规则还应包括适用品种、时间周期、交易时段、点差上限、新闻过滤和最大风险预算。突破发生在低流动性或重要数据公布时，可能出现快速反向和较大滑点；趋势策略在横盘市场中可能连续产生小额止损。信号失效后应按规则退出，不要临时把突破失败解释为正常回踩或把止损向外移动。不要只用历史图表上最明显的突破作为样本，应按事前规则统计所有信号，包括失败和未成交情形。加入真实交易成本后再评估平均盈亏、回撤、连续亏损和不同市场状态下的稳定性。$zh$),
  ('backtesting-and-validation','backtest-data-and-costs',$zh$回测前应核对数据来源、时间戳、时区、缺失K线、重复数据、交易时段、合约换月和价格调整方式。要明确数据粒度是否足以判断止盈与止损在同一根K线内的先后顺序；无法判断时应采用保守假设或使用更细数据，不能默认有利成交顺序。成本模型至少纳入买卖点差、佣金、交易所和清算费用、融资或隔夜掉期、滑点、部分成交、最小下单单位及拒单情况。杠杆产品还要考虑保证金变化和强平规则。保存数据版本、来源、清洗步骤和参数，保证结果可复现。缺少真实成本或数据质量证据时，应明确标注限制，不能把理想化回测曲线当作可实现收益。任何清洗或剔除规则都应事前确定并保留记录，不能根据回测结果选择性删除不利样本。$zh$),
  ('backtesting-and-validation','out-of-sample-and-robustness',$zh$将数据分为开发样本、验证样本和最终样本外区间，避免反复使用同一段数据调参并报告为独立验证。可采用滚动或走步前向测试，观察参数在相邻时期是否稳定；对关键参数进行敏感性分析，检查结果是否只依赖某个精确参数值。通过交易顺序扰动或蒙特卡洛模拟，评估连续亏损和回撤对样本顺序的敏感程度。测试前应写明样本外通过门槛、最大可接受回撤和最低样本量，失败时接受策略可能不稳健，而不是不断调参直到通过。最后用模拟盘或小规模前向测试比较实时数据、成交、延迟和滑点差异。样本外结果仍不保证未来表现，只能提供有限的稳健性证据。$zh$)
)
update public.academy_lessons l
set body_zh = c.body_zh,
    updated_at = now()
from public.academy_articles a
join lesson_content c on c.article_slug = a.slug
where l.article_id = a.id
  and l.slug = c.lesson_slug
  and a.slug in (
    'order-types-and-execution',
    'trading-plan-and-risk',
    'trading-psychology-and-journal',
    'technical-analysis-foundations',
    'strategy-design-and-market-regimes',
    'backtesting-and-validation'
  );

update public.academy_articles
set published = true,
    updated_at = now()
where slug in (
  'order-types-and-execution',
  'trading-plan-and-risk',
  'trading-psychology-and-journal',
  'technical-analysis-foundations',
  'strategy-design-and-market-regimes',
  'backtesting-and-validation'
);

update public.academy_lessons l
set published = true,
    updated_at = now()
from public.academy_articles a
where l.article_id = a.id
  and a.slug in (
    'order-types-and-execution',
    'trading-plan-and-risk',
    'trading-psychology-and-journal',
    'technical-analysis-foundations',
    'strategy-design-and-market-regimes',
    'backtesting-and-validation'
  );

do $$
declare
  published_articles integer;
  published_lessons integer;
  expanded_draft_lessons integer;
begin
  select count(*) into published_articles
  from public.academy_articles
  where published = true
    and slug in (
      'order-types-and-execution',
      'trading-plan-and-risk',
      'trading-psychology-and-journal',
      'technical-analysis-foundations',
      'strategy-design-and-market-regimes',
      'backtesting-and-validation'
    );

  select count(*) into published_lessons
  from public.academy_lessons l
  join public.academy_articles a on a.id = l.article_id
  where a.published = true
    and l.published = true
    and a.slug in (
      'order-types-and-execution',
      'trading-plan-and-risk',
      'trading-psychology-and-journal',
      'technical-analysis-foundations',
      'strategy-design-and-market-regimes',
      'backtesting-and-validation'
    );

  select count(*) into expanded_draft_lessons
  from public.academy_lessons l
  join public.academy_articles a on a.id = l.article_id
  where a.slug in (
      'order-types-and-execution',
      'trading-plan-and-risk',
      'trading-psychology-and-journal',
      'technical-analysis-foundations',
      'strategy-design-and-market-regimes',
      'backtesting-and-validation'
    )
    and length(trim(l.body_zh)) >= 250;

  if published_articles <> 6 or published_lessons <> 12 or expanded_draft_lessons <> 12 then
    raise exception 'Academy publication guard failed: articles %, lessons %, expanded lessons %',
      published_articles, published_lessons, expanded_draft_lessons;
  end if;
end $$;

commit;