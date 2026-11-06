# 库存积压分析：业务逻辑与计算口径专项审查

日期：2026-11-06。审查分支：`codex/new-work-20261104`；提交：`0a6d9189c0e010efd9fa04101eadcc8d7ae62e77`。

本轮仅审查和方案设计。未修改业务代码、数据库、部署环境或原实施基线。以下整改方案是建议，尚未实施，也不代表用户已批准改变分类规则。

## 1. 结论与核验范围

当前模块可以回答“哪些型号有长库龄自由库存、这些型号共有多少已知成本库存”，但还不能准确回答“真正超龄的库存占了多少资金、剩余合同需求是否覆盖自由库存、哪些合同已经交付逾期”。

问题主要出在分析口径和分类解释；没有发现本模块改变库存数量、成本或 FIFO 的行为。现有逐台/逐批成本求和、可售范围复用和服务端金额脱敏，应保留。

核验方式：

- 阅读用户指定的 13 个文件，并延伸到合同明细、人工选号锁库、批次 FIFO、发货扣库/核销/撤回、现有 migration 和设计基线。
- 原有分类单测：`pnpm exec vitest run --config vitest.config.ts tests/unit/inventory-backlog-classification.test.ts`，7/7 通过。
- 直接转译并执行当前分类函数，用 10 组虚构场景检查混龄、管理方式、权限、合同需求和新品。
- 从当前仓库提取三条原始分析 SQL，递归展开同源可售条件，在 Python `sqlite3.connect(':memory:')` 中执行虚构样本。只使用内存中的最小相关表结构，不连接本地业务库、Preview 或生产。
- 未运行会写测试数据库的接口测试、全量测试、build 或部署。未登录真实账号、读取真实经营数据，因此不能量化线上受影响型号、资金和合同数量。内存样本不能代替 Cloudflare D1 的执行计划和性能验收。

审查开始工作区干净；过程中并发出现合同服务、合同撤销测试、构建号和状态记忆的改动，本轮未触碰。报告针对上述审查起点，不替并发改动做验收；后续实施前须重新核对工作区。

## 2. 逐项核实

| 议题 | 判定 | 性质与影响 | 处理建议 |
| --- | --- | --- | --- |
| P0-1 混龄合并风险 | **确认存在**；但总货值本身算对了 | 把全型号自由货值与最老一件的库龄组合分类，放大“老库存资金”；targets 同样存在 | 分开总自由货值和达到阈值的自由货值，分类金额使用相应老库存子集 |
| P0-2 待发需求重复使用 | **确认存在** | 已被锁库覆盖的待发需求，仍能取消全部自由库存的“零动销”信号，并排除 targets | 按合同明细计算待发、有效占供、未占供需求，再按产品汇总 |
| P0-3 长锁库与交付逾期 | **部分存在** | 当前确实只看锁库时长；页面称“交付滞留”，但没有直接宣称它是合同法律意义的逾期 | 保留长期锁库提醒，另算约定日期逾期；没有日期显示无法判断 |
| P1-4 产品动销掩盖旧实物 | **部分存在** | 产品出库会影响 P0/targets，但旧库存库龄和 P1/P2 并未全部消失；历史来源完整性待真实数据核实 | 产品成交与实物存留分别展示，近期成交不抵消超龄资金事实 |
| P1-5 serial 限制 | **确认存在** | 同资金、同库龄、同需求下，batch 默认不能 P0；属于业务规则取舍，不是数量计算错误 | 建议取消默认形态限制，形态继续决定核算和操作方式 |
| P1-6 成本权限导致降档 | **确认存在**；不是成本越权 | 无成本权限会从 P0/P1 落入 P2；通用权限提示不足以说明该等级未完整评估 | 保留服务端脱敏，显示“资金优先级未评估”，不默认向无权限者返回成本推导等级 |
| P1-7 页面与 targets 不一致 | **部分存在，且主要是有意设计** | 默认 P0 不会无故漏出系统基线；自定义规则、batch 和 P1 范围会产生合理差异 | 保留两种用途，说明基线、入选原因及是否已进入获客执行链 |
| P2-8 汇总与范围 | **合同重复计数、锁库缺成本提示缺失确认存在**；可售范围合理；异常数据对账需真实数据核实 | 全局合同数重复；全锁库缺成本时仍可能显示成本完整；批次占用字段与分配不一致时汇总/明细可不同 | 全局合同按 ID 去重；分范围披露缺成本；异常显式待核对，不在报表里改账 |

### 2.1 P0-1：错误在金额与库龄的组合，不是使用了统一均价

证据：

- [inventory-aging.repository.ts:54](D:/RD业务/CRM系统/api/src/db/repositories/inventory-aging.repository.ts:54)：serial 逐件求和；batch 按各自剩余可用量乘该批入库成本求和，最后按 `product_id` 汇总。
- [inventory-aging.repository.ts:158](D:/RD业务/CRM系统/api/src/db/repositories/inventory-aging.repository.ts:158)：最长库龄来自最早自由库存日期。
- [inventory-classification.ts:272](D:/RD业务/CRM系统/web/src/modules/inventory/utils/inventory-classification.ts:272)：库龄档使用最长库龄，资金档使用 `knownAvailableValueCents` 全部自由货值。
- [inventory-classification.ts:297](D:/RD业务/CRM系统/web/src/modules/inventory/utils/inventory-classification.ts:297)：混龄数量/占比另行计算，没有传入 `matchesRule`。
- [inventory-aging.service.ts:130](D:/RD业务/CRM系统/api/src/modules/inventory/inventory-aging.service.ts:130)：targets 同时使用最长库龄和全自由货值。

原 SQL + 原分类函数的虚构复现：旧库存 1 件、420 天、2,000 元；新库存 99 件、15 天、198,000 元。输出总自由货值 200,000 元，达到 360 天的自由货值实际只有 2,000 元。serial 判 P0，batch 判 P1；混龄占比都显示 1%。两种都进入当前 targets 的条件范围。

因此应采纳“分开金额”的建议；但不能进一步推导为“现有总货值算错、现有数据不能按批次核算”。现有明细已包含每件/每批库龄、可用量和独立成本，不需要重建库存模型。

P0/P1 卡片目前累加入选型号的全部自由货值，[InventoryAgingPage.vue:257](D:/RD业务/CRM系统/web/src/modules/inventory/InventoryAgingPage.vue:257)。若继续保留这个金额，名称应明确为“入选型号总自由货值”；它不能叫作实际超龄资金。

### 2.2 P0-2：合同需求必须先在明细内扣占供

证据：

- [inventory-aging.repository.ts:130](D:/RD业务/CRM系统/api/src/db/repositories/inventory-aging.repository.ts:130)：有效已发量按未归档且 shipped/delivered 的发货明细汇总。
- [inventory-aging.repository.ts:137](D:/RD业务/CRM系统/api/src/db/repositories/inventory-aging.repository.ts:137)：有效合同待发量只减已发，没有减该明细活动分配。
- [inventory-classification.ts:312](D:/RD业务/CRM系统/web/src/modules/inventory/utils/inventory-classification.ts:312)：任意待发量大于零，就取消整个型号的 zero 信号。
- [inventory-aging.service.ts:136](D:/RD业务/CRM系统/api/src/modules/inventory/inventory-aging.service.ts:136)：targets 要求总待发量为零。

复现：在库 5、锁库 3、合同待发 3、自由 2；SQL 返回 free=2、locked=3、pending=3。3 件合同需求没有给另外 2 件自由库存提供新的需求支持。原分类仍显示 pending，serial 的 6 万元老自由库存从 P0 变为 P1，并被 targets 排除。不能夸张成“整个型号被判正常”，因为老库龄仍能命中 P1。

不能用 `max(产品总待发 - 产品总锁库, 0)` 修补。反例：同产品明细 A 已全部发完、残留锁库 3；明细 B 尚待发 3、未锁。产品总量相减为零，但 B 仍有 3 件未覆盖需求，A 则有 3 件异常占用。两个事实必须并存。

现有调用链支持按明细取事实：

- [allocation-sql.ts:37](D:/RD业务/CRM系统/api/src/lib/allocation-sql.ts:37)：批次锁库已有 remainingQuantity 与 activeLockedQuantity；序列号不自动锁库。
- [asset.service.ts:282](D:/RD业务/CRM系统/api/src/modules/asset/asset.service.ts:282)：人工选号后绑定指定实物并建立活动分配。
- [delivery.repository.ts:1150](D:/RD业务/CRM系统/api/src/db/repositories/delivery.repository.ts:1150)：批次发货按实际扣量核销分配；部分核销减少活动行剩余量，整行核销保留历史数量、改 consumed。

旧异常占用不应靠报表自动释放；不能简单忽略异常活动分配、把它们占着的库存重新当自由库存卖。

### 2.3 P0-3：保留长期锁库，新增日期判断前先承认录入缺口

[inventory-aging.repository.ts:91](D:/RD业务/CRM系统/api/src/db/repositories/inventory-aging.repository.ts:91)、[inventory-aging.repository.ts:210](D:/RD业务/CRM系统/api/src/db/repositories/inventory-aging.repository.ts:210) 只比较 `supply_allocation.created_at` 与当前时间减阈值，不读取 `required_delivery_date`。

这准确描述的是“当前活动分配已经持续多久”。提前锁库超过 60 天仍可能属于正常备货；反过来，昨天才锁库的合同也可能早已超过交货日期，甚至逾期合同完全没有锁库。

关键补充：该日期只有数据库列和 schema，[0020_supply_allocation.sql:4](D:/RD业务/CRM系统/migrations/0020_supply_allocation.sql:4)、[contract.ts:163](D:/RD业务/CRM系统/api/src/db/schema/contract.ts:163)。当前合同明细输入 [shared contract.ts:129](D:/RD业务/CRM系统/shared/src/schemas/contract.ts:129)、公开输出 [contract.service.ts:164](D:/RD业务/CRM系统/api/src/modules/contract/contract.service.ts:164) 没有承接它；全库检索也未发现正常合同 UI 的结构化日期入口。

因此不能因字段存在，就认为逾期判断的数据条件已经齐备。可以先读取已有日期，但缺日期必须显示“交货日期未填写，无法判断逾期”，不能拿签署日、锁库日、发货日或自由文本猜日期。

合同修改与撤销：当前已签署合同不允许直接改商品明细，见 [contract.service.ts:1145](D:/RD业务/CRM系统/api/src/modules/contract/contract.service.ts:1145)。作废和归档已有事务内释放占用，[contract.service.ts:1957](D:/RD业务/CRM系统/api/src/modules/contract/contract.service.ts:1957)、[contract.service.ts:2008](D:/RD业务/CRM系统/api/src/modules/contract/contract.service.ts:2008)。不能推定正常撤销后必然存在残留；若原始数据仍有残留，应标异常。日期将来允许调整时，需沿用现有权限、版本和审计，明确记录变更原因，不改变合同状态机。

一个明细只有一个要求交货日，能判断“该明细剩余数量是否过约定日”，不能还原多个分批约定。只因实际分批发货，不需要新增排期表；只有确有多个约定日的管理需求，才另行设计。

### 2.4 P1-4：有精确扣库流水，但不能把发货明细的首批引用当完整批次分摊

[inventory-aging.repository.ts:119](D:/RD业务/CRM系统/api/src/db/repositories/inventory-aging.repository.ts:119) 按合同明细当前 `product_id` 聚合近期发货，包括有成交但不一定消耗本公司当前库存的交付。它是型号成交/交付信号，不是某台在库设备的销量，也不是严格的库存消耗量。

实际追溯能力：

- 序列号：`delivery_item.inventory_item_id` 可以指向具体实物；源数据缺失时不能补猜。
- 批次：共享 [batch-fifo.ts:130](D:/RD业务/CRM系统/api/src/lib/batch-fifo.ts:130) 按入库日、同日 ID 顺序，使用本明细锁定量和自由量，保护其他合同锁库，并按规则释放被较老自由库存替代的较新锁库。
- **跨批次发货时，`delivery_item.inventory_batch_id` 只存第一个扣减批次**，见 [delivery.repository.ts:872](D:/RD业务/CRM系统/api/src/db/repositories/delivery.repository.ts:872)。完整扣减数量写在各批 `inventory_movement` issue 流水里，关联该 `delivery_order`，见 [delivery.repository.ts:1184](D:/RD业务/CRM系统/api/src/db/repositories/delivery.repository.ts:1184)；审计也保留 deductions。

所以后续方案也不能按 `delivery_item.inventory_batch_id` 直接统计完整批次销量。若后续要展示批次历史消耗，应读取实际 issue 流水、过滤有效发货、正确处理 reversal；不能拿流水创建日代替业务发货日，也不能把反向流水与仍有效发货重复扣减。同一发货单存在相同产品多行时，现有流水能精确到批次与发货单，未必能无歧义分摊到各合同明细。

产品近期有出库并未完全隐藏积压：原函数对 420 天、6 万元自由库存、近期出库 1 件仍判 P1。更准确的整改是保留两种事实，不让“近期有成交”成为老库存资金的免责条件。尚在库的实物没有“自身近期销量”，不可虚构。

期初入库日表示录入并确认的原始进货日；不能把建账日当真实进货日，也不能重放建账前历史发货再次扣期初余额。未挂产品的历史发货不会进入当前产品统计；只有发货头而没有明细的记录也不会被自动计入。其规模和真实影响需只读对账。

### 2.5 P1-5：管理方式限制是可调整的政策

[inventory-classification.ts:77](D:/RD业务/CRM系统/web/src/modules/inventory/utils/inventory-classification.ts:77) 默认 P0 限定 serial。原函数复现相同的 1 件、420 天、6 万元、无出库/无待发条件，serial=P0，batch=P1。

管理方式不能可靠代表价值和去化紧迫性：batch 也可以是高价值仪器。因此建议取消默认限制；保留 serial 人工选号、batch FIFO 两种操作规则。这个调整需要更新业务基线，不能当作“修错别字”偷偷改变规则。暂不要求删除用户自定义的形态筛选能力。

### 2.6 P1-6：不能用“等级一致”换取采购成本推断

[inventory-aging.service.ts:62](D:/RD业务/CRM系统/api/src/modules/inventory/inventory-aging.service.ts:62)、[inventory-aging.service.ts:79](D:/RD业务/CRM系统/api/src/modules/inventory/inventory-aging.service.ts:79) 正确在服务端把详情单价、自由金额、长期锁库金额置 null。targets 还要求 procurement:view，[inventory.route.ts:52](D:/RD业务/CRM系统/api/src/modules/inventory/inventory.route.ts:52)。这些限制不应放宽。

但 [inventory-classification.ts:253](D:/RD业务/CRM系统/web/src/modules/inventory/utils/inventory-classification.ts:253) 无金额就不匹配默认 P0/P1，最后 P2；[tests/unit/inventory-backlog-classification.test.ts:141](D:/RD业务/CRM系统/tests/unit/inventory-backlog-classification.test.ts:141) 甚至把这一结果当作预期。

页面有“服务端未返回成本金额”的提示，[InventoryAgingPage.vue:240](D:/RD业务/CRM系统/web/src/modules/inventory/InventoryAgingPage.vue:240)，因此不能说“毫无提示”。不足在于同一行仍显示明确的“P2 常规呆滞”，没有说明完整资金排序尚未完成。

不建议给无成本权限者返回“脱敏 P0”：当 P0 对应已知 5 万元阈值时，等级本身就泄漏金额区间；若允许传入任意阈值，更可能被反复查询逼近成本。最小方案是库龄/需求提醒可看，资金等级显示“未评估”，金额仍 null。除非用户以后明确授权披露成本区间，否则不用额外服务器风险接口来制造表面一致。

成本缺失与权限不足是两回事：前者源数据不完整，后者不允许当前账号查看。均不能解释成低风险。

另有一个权限细节：事实 SQL 固定按已知自由货值降序，[inventory-aging.repository.ts:170](D:/RD业务/CRM系统/api/src/db/repositories/inventory-aging.repository.ts:170)，服务在金额置空后仍保留这个顺序。没有直接金额字段越权，但无成本账号仍能从顺序得到相对资金大小的线索。若要求成本衍生信息也不披露，无成本响应应采用与成本无关的稳定排序；不能只检查金额是否 null 就宣称完全没有推断渠道。

### 2.7 P1-7：不强制两套规则相同，也不把预留接口当已运行的获客任务

targets 固定 6 月、180 天、5 万元、零出库、无总待发，[inventory-aging.service.ts:10](D:/RD业务/CRM系统/api/src/modules/inventory/inventory-aging.service.ts:10)。页面规则按账号保存在本机，可改阈值、启停和顺序，[inventory-classification.ts:219](D:/RD业务/CRM系统/web/src/modules/inventory/utils/inventory-classification.ts:219)、[InventoryAgingConfigDialog.vue:81](D:/RD业务/CRM系统/web/src/modules/inventory/components/InventoryAgingConfigDialog.vue:81)。原实施计划明确规定这一区分。

默认情况下：

- 默认 P0 条件与系统 serial 入选条件对应，不存在“默认 P0 被系统无故排除”。
- batch 可以进入系统 targets，但页面默认只能 P1，这是形态限制造成的。
- P1 可因 90 天库龄或近期周转缓慢入选，不满足系统更严格筛选并不构成计算错误。
- 用户把 P0 门槛调到 90 天/1 万元，或关闭/重排规则后，才可能出现 P0 不入系统、系统目标显示 P2/正常等情况。

应修复的是两端共享的混龄金额、需求事实错误，并在页面解释“个人分析规则”和“系统搜索种子基线”。如展示系统入选状态，直接由服务端按其基线返回事实和原因，别在页面复制一套固定规则。无采购查看权限不展示含成本门槛的入选结果。

当前页面只调用 `getInventoryBacklog`，没有调用 targets；仓库检索只找到 targets 的路由、类型化 API 定义及测试，未发现获客研究链实际消费。不能因此宣称已自动用库存指导公开获客；外部调用方是否存在，本轮未核查。

### 2.8 P2-8：两项明确缺陷与两项范围边界

**合同重复数：** repository 的 `COUNT(DISTINCT contract_id)` 在每个产品内正确，[inventory-aging.repository.ts:113](D:/RD业务/CRM系统/api/src/db/repositories/inventory-aging.repository.ts:113)；页面把各产品的计数相加，[InventoryAgingPage.vue:105](D:/RD业务/CRM系统/web/src/modules/inventory/InventoryAgingPage.vue:105)，所以跨产品重复。同一份合同锁 5 个型号的内存样本，页面算法得 5，实际 DISTINCT 合同为 1。应在总范围按合同 ID 去重，不能去重合同号或名称。

**长期锁库缺成本：** `unknownCostQuantity/costComplete` 只来自自由库存，[inventory-aging.service.ts:81](D:/RD业务/CRM系统/api/src/modules/inventory/inventory-aging.service.ts:81)。完全锁住、成本为 0 的库存可出现 `knownOverdueAllocatedValueCents=0`、`unknownCostQuantity=0`、`costComplete=true`；[InventoryAgingPage.vue:267](D:/RD业务/CRM系统/web/src/modules/inventory/InventoryAgingPage.vue:267) 的交付滞留卡也没有独立缺成本说明。应分自由、长期锁库和合同逾期涉及库存披露完整性；未知金额不是零资金占用。

**库存范围：** 当前复用 [inventory.repository.ts:90](D:/RD业务/CRM系统/api/src/db/repositories/inventory.repository.ts:90) 的公司所有、公司保管、待售、合格条件，serial 还排除归档。维修、演示、自用、待检、客户寄修等排除合理。不采纳把它们混入“可立即获客去化”分母；若要看公司资金，可另加其他自有存货概览，不把客户资产算作公司资金。暂无证据说明小团队必须立即做完整存货资本看板。

**一致性：** 正常数据下，可用量与台账同源；异常数据下，产品 `allocatedQuantity` 来自活动分配，而批次详情来自 `inventory_batch.allocated_quantity`，[inventory-aging.repository.ts:111](D:/RD业务/CRM系统/api/src/db/repositories/inventory-aging.repository.ts:111)、[inventory-aging.repository.ts:190](D:/RD业务/CRM系统/api/src/db/repositories/inventory-aging.repository.ts:190)。内存样本 on_hand=5、batch.allocated=3、活动分配=1：自由=2、产品锁库=1、详情锁库=3，不能相互对账。当前真实数据是否有这种状态尚未核实。

已有 FIFO 加载器在写业务前检查两者相等并拒绝不一致，[batch-fifo.ts:76](D:/RD业务/CRM系统/api/src/lib/batch-fifo.ts:76)。分析应同样披露差异、暂停该型号的确定性需求判断，不能自行选一个数掩盖另一数，或用 `max(0, …)` 吞掉异常。

## 3. 材料之外补充确认的问题

### 新品观察期不足仍可进入 P1

原函数对“入库 10 天、12 万元、没有历史出库、没有待发”的样本输出 P1。原因是 P1 的 any-risk 允许 zero 单独命中，[inventory-classification.ts:258](D:/RD业务/CRM系统/web/src/modules/inventory/utils/inventory-classification.ts:258)，而 zero 不要求经历足够观察时间。

现有标题为“刚入库新品即使超过十万元也不进入 P1”的测试，实际填了 `recentShippedQuantity: 2`，[inventory-backlog-classification.test.ts:55](D:/RD业务/CRM系统/tests/unit/inventory-backlog-classification.test.ts:55)，只证明有正常动销的高价新品不入 P1。不能接受它已全面覆盖新品误判的结论。

建议零出库作为客观事实单独显示；“无动销积压”至少要求相关自由库存已达到关注库龄/观察要求。产品第一次入库日期只能提示可观察的最早时间，不能证明期间每天有货可卖；没有完整库存历史时不做“连续可售 6 个月”的精确断言。

另外，当前近期发货 SQL 只有窗口起日，没有 `shipped_date <= asOfDate` 上界，[inventory-aging.repository.ts:125](D:/RD业务/CRM系统/api/src/db/repositories/inventory-aging.repository.ts:125)。只有存在未来业务日期的发货数据时才造成误计；本轮未核实真实数据。整改时给统计窗口明确上下界并增加日期异常用例即可，不扩展修改发货业务规则。

## 4. 最小核心指标与边界

### 4.1 统一范围与底层颗粒度

底层一行对应一台 `inventory_item` 或一个 `inventory_batch`，分别使用稳定 ID；上层只按 `product_id` 汇总，品牌/型号/规格是展示属性。同产品单位内汇总数量；跨产品只汇总金额和型号数，不把“台、套、米”等混成件数。

自由库存继续使用现有台账可售条件，不重新定义 FIFO。保留实际库存占用量与经过合同核验的需求覆盖量：前者说明物理上被占住多少，后者说明这些占用是否仍有有效合同依据，两者不等时需要核对。

分析时点使用当前快照，返回统一 `asOfDate`（北京时间业务日）和必要的 `calculatedAt`；不新增任意历史日期查询。现有余额不能自动回答过去某天库存有多少。

### 4.2 指标公式

设库存记录为 r，产品为 p，合同明细为 l；成本单位为人民币整数分。

| 指标 | 公式、颗粒度及边界 |
| --- | --- |
| 自由数量 F_r | serial：符合可售基线且无活动实物分配则 1，否则 0；batch：on_hand−allocated，先核对 0≤allocated≤on_hand 及分配合计一致性。异常不当正常值 |
| 库龄 age_r | 当前业务日−已确认 inbound_date，按日。未来/无效日期单列异常，不据此显示正常库龄；不以 created_at 替代 |
| 总自由已知货值 V_p | Σ(F_r×cost_r)，仅 cost_r>0 的记录。成本≤0/缺失单列数量，不估价 |
| 库龄区间数量/金额 | 对满足区间的 r 求 ΣF_r、Σ(F_r×cost_r)。默认与现有阈值一致，采用 [0,90)、[90,180)、[180,360)、[360,∞)，即 0–89/90–179/180–359/≥360 天 |
| 阈值超龄自由量 Q_p(t) | Σ(F_r × 1[age_r≥t])；这是累计量，不是互斥区间，不能把 Q(90)、Q(180)、Q(360) 再相加 |
| 阈值超龄已知货值 V_p(t) | Σ(F_r×cost_r×1[age_r≥t])，与 Q_p(t) 同一记录集；另带该记录集的缺成本数量 |
| 明细有效已发 S_l | 复用 delivery-sql.ts 有效发货条件；不重复加历史履约基线，不将 consumed 分配数量另当一次发货 |
| 合同待发 R_l | 有效且未归档的 signed/performing 明细：max(合同量−S_l,0)。超发同时保留异常提示，不能靠截零解释为数据正常 |
| 有效现货占供 H_l | 同一合同明细下，active 且来源/产品/实物状态、批次数量一致的现货分配。serial 去重实物且每台为 1。保留原始占用数，超过 R_l 的部分单列异常，不跨明细冲抵 |
| 其他来源占供 T_l | 如存在 active purchase_item，必须核对同明细采购来源、有效性及剩余量后单列；当前正常写入链未发现新建这种分配。不把在途当现货，也不忽略已占供而重复算需求；无法验证时需求覆盖标待核对 |
| 未占供合同需求 U_l | 数据有效时 max(R_l−H_l−T_l,0)，先在每个 l 内计算，再 Σ 得 U_p。H_l+T_l>R_l 另报异常；不能先跨明细合计再截零 |
| 产品数量上的潜在覆盖 C_p | min(F_p,U_p)。这不是已锁定，不写 supply_allocation，不指定 serial，也不承诺某个老批次已被覆盖 |
| 暂无未占供合同支持的自由数量 E_p | max(F_p−U_p,0)。仅说明按当前确定合同的数量缺口，不等于报废、永不销售或可精确估值的剩余实物集合 |
| 尚需外部供应数量 | max(U_p−F_p,0)，只有来源、规格、单位均匹配且数据一致时才作为数量判断；不把商机或公开线索当合同需求 |
| 长期锁库 | 当前 active 分配 now−created_at>阈值。严格保留持续时间与 > 边界；已 released/consumed 不计当前锁库 |
| 合同交付逾期 | 有效合同明细 R_l>0，且有效 required_delivery_date<asOfDate；约定当日未到日终不算逾期。没有日期=无法判断，不是未逾期 |
| 逾期数量 | Σ逾期明细 R_l；可以大于锁库数量。逾期但未锁的部分是待供/履约问题，不能消失 |
| 全局相关合同数 | 对对应长期锁库或逾期明细集合 COUNT(DISTINCT contract_id)，不加各产品合同数 |
| 近期型号交付量 | 在 [观察窗口起日,asOfDate] 内的有效发货明细量，按 product_id；保留成交含义，区别本公司库存消耗 |
| 粗略库存消化月数 | F_p÷(窗口交付量/月数)，零交付时未定义。只作历史节奏参考，不称实际存货周转率，不据此机械预测低频仪器需求 |

U_p 默认覆盖所有当前有效合同的剩余确定需求，不暗中增加预测窗口；但远期交货和未填交期必须单独提示。远期有合同不表示能立即收款/发货，也不能抵消长期锁库提醒。如果以后需要“未来90天需求”，应作为有明确日期范围的独立指标，不能混入总需求而不说明。

材料中的“0–90、91–180、181–360、360 天以上”在第 360 天有重叠风险；不能原样落代码。360 天也不等于一年，阈值可调时标签应显示实际天数，不能仍固定称“超一年”。

### 4.3 哪些资金可以确定，哪些不能

可以确定的是：每件/每批已知入库成本、各库龄段自由货值、实际锁库货值，以及它们的成本缺失范围。新采购入库成本已有汇率和其他采购成本分摊，见 [procurement.repository.ts:1490](D:/RD业务/CRM系统/api/src/db/repositories/procurement.repository.ts:1490)。本方案延续该台账字段，不再另算采购成本。

“采购资金占用”在这里指按台账入库成本计量的存货金额，不是银行已支付现金、可变现净值、减值损失或完整财务账面净值。历史回填成本是否完整仍需核对。

当 U_p=0 且数据一致时，超龄自由库存没有当前未占供合同需求支持；V_p(t) 可以作为这部分去化资金的已知金额。

当 U_p>0 时，**无法只凭型号数量认定某台/某批已被需求覆盖**。尤其 serial 必须人工选号。此时仍展示 V_p(t)，名称为“超龄自由库存已知货值”，同时显示未占供需求和 E_p；不擅自从金额中按均价扣合同需求，不在报表里虚拟 FIFO 分摊。

仅在规格一致、数量可靠且没有新增供应混淆的前提下，可以说明数量边界：设老自由数量为 Q、总自由量 F、潜在覆盖 C=min(F,U)，老库存中未获潜在需求覆盖的数量介于 `max(Q−C,0)` 与 `min(Q,F−C)`。这解释为什么未锁库时无法给出唯一老库存金额；最小版本不必增加区间计算界面。

### 4.4 缺成本与权限

- 每个货值范围分别返回已知金额、缺成本数量与完整性；自由完整，不代表长期锁库完整。
- 已知金额是下界：已知金额已过门槛可确认至少达到该金额；已知金额未过门槛但有缺成本，不可断言总额较低。缺成本不阻断库龄、数量和合同异常提醒。
- 无 procurement:view：单价、所有金额、金额区间、含成本阈值的入选结果均不下发，响应不保留按真实货值排序的线索，显示“资金优先级未评估”。不让前端自己隐藏来代替服务端脱敏。
- 只有锁库、没有自由库存的产品，显示“无自由待售库存”，仍显示长期锁库/逾期事实；不要把默认 normal 行和无自由库存混称正常履约。

## 5. 对参考框架的批判性采纳

| 框架/建议 | 采用内容 | 不采用内容与理由 |
| --- | --- | --- |
| Inventory Aging | 同一范围内按库龄区间列数量与金额 | 不照搬 Dynamics 的均价估值或分析性 FIFO 重建；瑞顶已有实际批次余额和独立成本，重算会引入口径冲突 |
| Excess & Obsolescence | 库存与确定需求比较；必须声明需求范围、时点及占供 | 没有未来合同需求不等于已经报废/应减值，也不把未来预测强装成已签需求 |
| Slow/Non-Moving | 区分库存余额、观察窗口、实际消耗与型号成交 | 新品缺少观察时间不能因零交付自动认定积压；不虚构未售设备自身销量 |
| Age×Demand | 用“库龄＋实际锁库/未占供需求”区分销售和交付工作 | 不把“老＋有需求”直接判正常，也不让一笔已被覆盖的合同给整个型号免责 |
| ABC/XYZ/FSN | 暂时只保留资金、库龄、动销三个直观维度 | 不立即新增多套分类。小团队、低频成交、样本稀疏，XYZ 需求波动预测和多标签矩阵的维护成本高，现有金额分档已承担部分 ABC 作用 |
| 所有账号风险等级一致 | 数量/库龄事实一致，未评估状态明确 | 不用披露成本等级换取视觉一致，等级也可能泄漏采购成本 |
| 页面与 targets 完全一致 | 同源事实和金额/需求算法，规则差异可解释 | 不将个人浏览器配置变成组织获客基线，避免同一系统任务因操作者电脑不同而改变 |
| 其他自有存货资金 | 作为将来的独立范围概览 | 本轮不把维修/演示/自用混入可售去化，不扩展进销存重做 |

外部依据：Microsoft 说明其报表按区间展示库存数量/价值，同时明确示例区间金额使用平均单位成本、数量按分析性 FIFO 扣减；这里只借鉴区间展示。[Microsoft：Inventory aging report examples and logic](https://learn.microsoft.com/en-us/dynamics365/supply-chain/cost-management/inventory-aging-report)。Oracle 的 excess/obsolete 定义依赖指定 horizon 内库存与需求的差额，不能省略需求范围。[Oracle：Supply Chain Risk Management Dashboard](https://docs.oracle.com/cd/E26401_01/doc.122/e48757/T515640T558890.htm)。SAP 对无动销使用非零库存和指定期间内无消耗过账的组合，与“没有合同需求”是不同维度。[SAP：Slow or Non-Moving Materials](https://help.sap.com/docs/SAP_S4HANA_ON-PREMISE/91b21005dded4984bcccf4a69ae1300c/276b1b645ec64e808e430b363d6efd6b.html)（本轮搜索结果有正文，直接页面未返回可读正文）。

## 6. 可执行的最小改造方案

### 6.1 必须先修：事实集合和分类金额

1. **保持两个业务范围：自由去化、合同占用。** repository 继续复用台账 SELLABLE 基线，返回每个实际库存记录及其占用关系。产品自由量/货值、明细和总体统计使用同一底层记录集生成，消除 FACTS_SQL 与 DETAILS_SQL 各自维护同一库存汇总规则的漂移风险。需求部分先按合同明细聚合，再按产品汇总，避免库存明细×分配×发货的多对多联表重复放大。
2. **复用有效发货定义。** 引入 `delivery-sql.ts` 已有有效发货/明细剩余 SQL，不在积压模块继续复制独立条件。新增未占供需求是分析指标，不修改原锁库算法。
3. **统一库龄子集求和。** 增加一个小的 shared 纯函数，输入实际明细和阈值，输出对应自由数量、已知货值、缺成本数量；页面分类和服务端 targets 共用它。不要把 localStorage、前端组件或整套用户配置框架搬到后端。
4. **分类改看相关超龄货值。** 总自由货值继续保留；P0/P1 金额条件与其库龄条件使用同一个库存子集。独立显示零出库与未占供合同需求，不再用总待发量取消零出库事实。新品未达到关注期，不以 zero 单独触发积压。
5. **修合同去重、分范围缺成本和待核对。** 不一致库存或合同占用不能输出完整确定的“已覆盖/低风险”结论；保持账面库存原样，提示处理来源问题。

供业务确认的默认分类建议（不是已经批准的规则）：P0 聚焦 ≥180 天、相关已知自由货值 ≥5 万元、U=0 的库存，serial/batch 同等对待；P1 处理 ≥90 天且相关已知货值 ≥5 万元的其他去化关注项，若 U>0 明确“需求尚未锁定，资金归属待确认”；P2 只用于已确认成本完整且金额较小的长期库存。未知成本/无权限单列未评估。零出库用于提示或同级排序，近期有成交不抹去旧实物资金。少量旧货＋大量新品不再借新品资金跨过高额门槛。

targets 保留系统固定基线与采购权限，金额改为 ≥180 天的自由货值，需求改为经明细核验的 U=0，而不是总 pending=0；继续保留零交付的保守搜索种子条件，并返回清楚的 selectionBasis。U>0 但 E>0 的型号仍可在页面人工安排去化；最小版本不自动认定哪台老库存已获需求覆盖，也不新建第二套复杂获客目标池。这种保守筛选可能遗漏部分可去化库存，应在说明中公开这一限制。

规则变更后，已有 localStorage 是保存过的个人决定，不能通过静默覆盖、恢复默认来假装用户同意新基线。保留阈值/顺序/文案，说明指标含义变化并提供用户主动恢复默认；若需要配置版本，只为明确的数据语义迁移服务，不并存两套旧算法。

### 6.2 同步纠正履约含义；日期录入作为一个独立的小切片

先把当前“交付滞留”改为“长期锁库”，保留 created_at 时长逻辑；读取已有 required_delivery_date，只有有日期的明细才算合同逾期，没有日期显示未填写。逾期判断不依赖库存已锁、也不要求锁满 60 天。库存页只统计当前纳入库存型号相关明细，并明确不是全公司所有逾期合同总表。

要让逾期功能可持续使用，还需接通合同日期读写：沿用现有字段、日期校验、权限、rowVersion 和审计，不创建排期表。草稿录入与已签合同日期调整的授权边界先写进业务基线；不开放已签合同改数量/产品，不用日期接口绕过原限制。没有真实的多交期需求，不加多期排程。

### 6.3 文件清单与迁移判断

| 文件 | 计划改动 |
| --- | --- |
| `api/src/db/repositories/inventory-aging.repository.ts` | 统一库存事实记录、明细级需求/占供、日期字段及差异检测；去掉独立重复的自由库存汇总计算 |
| `api/src/modules/inventory/inventory-aging.service.ts` | 从同源记录生成产品/汇总；成本脱敏扩展到新金额，无成本响应按非金额字段排序；全局合同去重；targets 使用超龄货值和未占供需求 |
| `shared/src/schemas/inventory-aging.ts` | 增加需求拆分、金额完整性、长期锁库/交付逾期及未评估事实；删除或明确替换歧义旧字段，不长期保留两套别名 |
| `shared/src/lib/inventory-backlog.ts`（建议新增）及 `shared/src/index.ts` | 仅放可跨端共用的库龄子集汇总纯函数；整数金额安全校验；不放浏览器存储/服务权限 |
| `web/src/modules/inventory/utils/inventory-classification.ts` | 使用子集金额、移除默认 serial 门槛及总 pending 对 zero 的抑制；区分未知与低额；存储逻辑留本文件 |
| `web/src/modules/inventory/InventoryAgingPage.vue` | 总额/超龄额分开；同一集合更新卡片、品牌图、表格、CSV；显示真实需求拆分、未评估、无自由库存与日期缺失 |
| `web/src/modules/inventory/components/InventoryAgingConfigDialog.vue` | 解释超龄资金与个人/系统规则，天数标签随阈值，说明已保存配置含义变化 |
| `api/src/modules/inventory/inventory.route.ts`、`web/src/api/inventory.ts` | 仅在 DTO/查询参数确有变化时更新；保持现有 inventory/procurement 访问边界，不新增获客凭据入口 |
| `tests/integration/inventory-backlog.test.ts`、`tests/unit/inventory-backlog-classification.test.ts` | 增加下节场景，替换将权限降档当完整低风险的旧预期；保持真实 SQL 和 API 权限测试 |
| `docs/implementation/2026-11-05-inventory-backlog-analysis-plan.md` 及相关设计增补 | 经用户确认后更新规则与验收口径，保留旧方案历史，不在本轮改成已批准状态 |

日期录入切片另涉及 `shared/src/schemas/contract.ts`、`api/src/db/repositories/contract.repository.ts`、`api/src/modules/contract/contract.service.ts`，以及经实际组件定位的合同编辑/详情组件和其 API client。它不应被悄悄混入只读分析修复。

**无需数据库 Migration。** 当前需要的库存来源、日期、分配、合同明细和流水字段均已存在。没有慢查询证据前，不新增索引、物化汇总、缓存、日报快照表或定时任务。分析切片不修改 `allocation-sql.ts`、`batch-fifo.ts`、`delivery.repository.ts` 的写业务规则；其中 `delivery-sql.ts` 作为共用定义复用即可。

### 6.4 应删除的旧逻辑与保留的限制

后续实施应删除：最长库龄＋全自由货值组合成“超龄资金”的分类逻辑；用总待发量取消零交付事实；默认 serial 独占 P0；缺权限后降成已完整评估 P2；跨型号累加合同数；将长期锁库称为交付逾期的语义；积压模块复制的有效发货定义。

保留：产品级主表、每台/每批明细、各自成本、现有可售基线、个人本地设置、系统固定搜索种子基线、服务端脱敏、现有锁库/扣库/冲销/FIFO。

新增分支只处理明确业务状态：成本未知、权限不足、日期缺失、账与分配不一致；不加临时 fallback、吞异常、历史类型猜测或独立虚拟 FIFO。

仍有的技术边界：未锁 serial 无法精确确定资金覆盖；历史发货/来源不齐不能自动恢复；每明细一个日期不能表达多约定日；其他自有存货未纳入可售分析；真实规模接口性能尚未核验。保留这些边界比给出虚假的准确数字更可靠。

## 7. 测试与验收方案

统一冻结分析日 2026-11-06，时间 00:00:00Z；默认阈值 90/180/360 天。所有业务样本使用虚构 ID 和名称。以下为整改后的预期，分类默认变更须先获业务确认；事实公式不依赖分类名称。

| 场景 | 最小输入 | 必须验证的结果 |
| --- | --- | --- |
| 混龄 batch | 老 1×2,000 元/420 天；新 99×2,000 元/15 天 | F=100，总自由额20万元；≥360天 Q=1/V=2,000元；不借新品金额进高额老库存类别，系统5万元超龄门槛不入选 |
| 混龄 serial | 100 条实物，一老99新，价格同上 | 与 batch 的数量/货值/库龄结果相同；每件1台，不用单条实物代表99台 |
| 独立成本 | 两批自由量2×1,000、3×2,000，均200天 | V(180)=8,000元；不按某一批价格乘5，不重复联表放大 |
| 全部待发已锁 | 在库5、活动锁3、R=3 | F=2、H=3、U=0、E=2；已锁需求不能取消这2件的去化信号 |
| 部分锁库 | 在库5、锁1、R=3 | F=4、H=1、U=2、C=2、E=2；不得说4件全有需求或全无需求；不擅自指定老实物被覆盖 |
| 需求大于库存 | 自由2、R=5、H=T=0 | U=5、C=2、E=0、外部供应缺口3；不能产生负数或把5件都算现货 |
| 跨明细异常占用 | 同产品A已全发但活动锁3；B待发3未锁 | A异常3；B的U=3；不以产品(3−3)=0掩盖需求，也不把A占住的货直接释放 |
| 部分发货与分配核销 | 合同量5、初始锁5、有效发2，剩余活动分配3 | S=2、R=3、H=3、U=0；consumed历史数量不计当前占用；发货不再额外从当前库存减一次 |
| FIFO跨两批 | 老批2×1,000、新批3×2,000；发3 | 沿原写链，实扣老2新1、成本4,000元；issue分批2/1；分析不把delivery_item首批引用的数量3全算老批；剩新2×2,000=4,000元 |
| 较老自由替代较新锁库 | 本明细锁较新2、较老自由1，部分发1 | 原FIFO取老自由1、释放本明细被替代新锁1，尚待履约锁1；保护其他合同；分析余额与原链一致 |
| 提前长锁 | 锁库超过60天，交期2027-03-01 | 长期锁库=true，合同逾期=false；不推断客户拖延或销售问题 |
| 短锁但逾期 | 昨天锁1，交期2026-11-01，R=2 | 长期锁库=false，逾期=true，逾期待发2，含未锁部分 |
| 缺交期/到期当日 | NULL；或交期2026-11-06 | NULL=未知；当天未过期；不能用锁库日代替 |
| 撤销/归档/恢复/改日期 | 通过现有业务操作并保留审计 | 无效合同不进确定需求；正常释放占用；残留活动行报异常；日期变更用新有效日，旧日仅审计可追溯；不得开放已签改数量 |
| 一个合同多型号 | 同合同锁两个产品均长期 | 各产品合同数1，全局合同数1，不是2；同产品多行同样去重 |
| 只有锁库且成本缺失 | batch在库1/锁1/成本0/长期 | 自由缺成本0，长期锁库缺成本1；长期锁库金额“已知0、另1件待补”，不宣称完整0元；无自由库存行不显示正常去化 |
| 部分成本缺失 | 超龄两件，已知1件6万元、另1件未知 | 已知超龄6万元且完整=false；可确认至少6万元，不能显示总资金就是6万元；已知低于5万元时不能判完整低额 |
| 权限差异 | 同一事实，有/无procurement:view | 数量/库龄相同；无权限所有金额/单价null，不披露成本推导P0；显示资金未评估；targets403；CSV和新字段同样不得泄漏 |
| 管理方式 | 同为6万元/420天/无未占供需求 | 业务确认取消形态限制后，serial/batch同等优先级，人工锁库和FIFO操作不变 |
| 新品无动销 | 10天、12万元、交付0 | 零交付事实=true；观察不足，不只凭zero进积压P1；原7项测试之外必须新增这一用例 |
| 旧货但近期成交 | 420天老自由6万元，近期交付1 | 老库存金额仍6万元，成交不能抹掉；不虚构该在库实物售过一次 |
| 个人/系统规则不同 | 个人90天/1万元，系统180天/5万元 | 个人定位变化不改变系统种子；页面能解释；默认serial P0与系统关系可验证 |
| 其他库存状态 | demo/repair/unqualified/customer-owned | 不进入自由可售分母与获客；未来自有存货概览也不计客户寄修资产 |
| 账与分配不一致 | batch在库5、占用字段3、活动分配1 | 披露差异2、需求覆盖待核对，不把free2+locked1解释为全部在库3；读取前后不写数据库 |
| 日期与窗口 | age=89/90/179/180/359/360；未来入库/未来发货 | 库龄恰好落一个区间；阈值边界一致；未来日期不误计正常库存/近期交付；窗口首尾明确 |
| 历史缺来源/未挂产品/期初 | 发货头缺明细、明细无product_id、无实物来源；期初前已有历史发货 | 披露统计边界，不猜产品/来源、不从当前期初库存重扣历史交付；不把“没查到”直接当长期无市场需求 |

实施验证顺序：先跑新增/既有分类单测和库存积压接口测试，再跑 `inventory-rules`、`inventory-fifo`、`inventory-fifo-migration`、发货和撤回相关集成回归；具体名称以当前测试文件为准。用相同虚构库存比较分析改动前后的锁库、发货、成本快照、issue/reversal 和批次余额，任何差异都不是本次只读分析的预期。

对分析端点执行前后，比较库存表、活动分配、发货明细和库存流水的数量/版本/成本，必须无写入。再验证 DTO/CSV/各卡片与明细同范围求和、无权限响应体和系统入选成本推断边界。功能实现后才按项目交付规则做 typecheck 和获准环境验证；本轮未做这些实施动作。

## 8. 实施优先级

**必须修复：** 混龄子集资金；明细级需求占供与异常区分；新品观察不足误判；长期锁库与交期逾期命名；跨产品合同去重；锁库缺成本披露；无权限/未知成本不能伪装低风险；targets 同步事实口径。

**值得改进：** 取消默认serial门槛；日期录入/调整入口；页面解释个人规则和系统种子；配置天数与标签一致；历史数据只读对账与来源缺失提示。日期录入未接通前，逾期覆盖率的限制必须明确。

**现阶段不建议实施：** 新库存表、新FIFO、虚拟序列号锁库、需求预测引擎、ABC/XYZ/FSN多套模型、未证明必要的缓存/索引/历史快照、全公司存货重设计、自动修改历史占用或放宽采购权限。

落地先完成一个“同源库存事实＋明细需求＋超龄资金”的只读修复切片，再补合同日期录入。两者均可基于现有字段完成，无需 Migration；在没有获得后续实施指令前，不改原功能、不修真实数据、不发布。
