# 经营分析数据字段盘点与看板整合参考

> 核查日期：2026-10-21。用途：为后续合并经营分析页面提供字段、数据覆盖和统计口径依据。本文是现状盘点及建议，不是已批准的看板设计，也不改变业务规则。

## 1. 核查范围与主要结论

- **数据依据**：正式环境 Cloudflare D1 `ruiding-crm-prod`，读取真实表结构、迁移记录、记录数、字段填写数和关联聚合；主要查询时间为 **2026-10-21 08:55—08:57（Asia/Shanghai，与新加坡同为 UTC+8）**。多次只读查询组成观察窗口，不是数据库事务快照。
- **实现依据**：当前工作区 `codex/global-relations-contract-undo`，HEAD `a24ed8dc3f3b13bf055de40f1c6ea9b99c28c879`；结合当前分析页面、Repository、Service、共享计算函数及设计基线。代码存在不代表已在生产逐页验收。
- **动作边界**：未修改业务代码、业务数据或表结构；没有部署，没有登录页面执行业务验收。成功的数据查询均为只读，返回的 `rows_written` 为 0；未导出客户名单、联系方式、合同金额明细或凭据。
- **盘点范围**：48 张业务及关联表，13 张当前为空；账号仅作为负责人关联维度，认证、安全、审计和通知明细不作为经营事实表。

**现有数据足以先搭建以“合同销售与毛利、产品贡献、应收回款、库存采购”为主的经营分析看板，但完整利润、精确产品归因和历史趋势存在明确限制。**

| 业务方向 | 当前可用性 | 最重要的数据边界 |
|---|---|---|
| 合同销售与经营利润 | 销售额可用，毛利/利润需显示完整性 | 146 份有效合同；32 份合同的 44 条明细未关联产品，不能完整追溯成本；10 月费用尚为草稿 |
| 品牌、单品与价格 | 明细销售可用，产品及成本归因部分可用 | 189 条有效合同明细中 145 条关联产品；实际合同额与明细销售额在 2 份合同上不同 |
| 应收与回款 | 可用，必须区分历史收款与当前有效合同应收 | 163 条未取消计划中，17 条属于已取消且归档合同；126 条有效到款中，4 条属于该类历史合同 |
| 库存与采购 | 当前状态可用，历史比较受限 | 在公司销售用途序列号实物 211 台；数量批次 348 件；采购仅 7 单，全部人民币、已关闭 |
| 客户与商机 | 基础分布、跟进状态可用 | 182 个未归档机构中仅 102 个有省份；55 个在跟进商机全部为旧阶段 lead、赢单概率 5% |
| 交付与售后 | 发货可用，签收/安装/维修成本不足 | 138 张有效发货单，但签收事实表为空；有效售后工单仅 7 张且全部为培训 |
| 研究方向、竞争格局、维护复购 | 当前正式库不足 | 研究方向及竞争相关表为空；维护计划相关新表尚未进入正式库 |

本文用于覆盖计数的“有效合同”特指 `status IN ('signed','performing','completed') AND archived_at IS NULL`；“在跟进商机”特指 `status='open' AND archived_at IS NULL`。**现有月报/贡献另有已确认规则：合法状态的历史归档合同仍纳入，归档不等于取消。**本次正式库签署类合同无已归档记录，两种范围恰好都是 146 份，不能据此将后者改为排除归档。其他范围在相应条目单独说明。

## 2. 已有分析入口及可复用能力

以下为**当前工作区**页面及调用链盘点；没有据此宣称各页面当前均已部署生产。

| 入口 | 当前能力 | 主要数据源与计算入口 | 整合建议 |
|---|---|---|---|
| 首页 `/` | 商机金额、签约、跟进状态、客户分布、待办、保修及回款提醒 | `DashboardService` / `DashboardRepository`，另有 foundation 概览接口 | 复用经营相关汇总和下钻；个人待办仍可留在首页 |
| 月度利润 `/monthly-profit` | 按月实际合同额、采购成本、毛利、月费用、经营利润及趋势 | `MonthlyProfitService` → `ContractMarginService`；`monthly_operating_expense` | 合并为经营总览中的利润区，并保留费用维护入口 |
| 品牌与单品贡献 `/profit-contribution` | 品牌/产品销售、成本、毛利、库存价值、维修次数及明细 | `ProfitContributionService` → `ContractMarginService.getBreakdown()` | 合并为产品贡献区，保留未关联产品及待核对项 |
| 价格分析 `/system/pricing-analysis` 的销售分析 | 加权均价、中位价、区间、趋势、数量/区域/客户类型比较 | `PricingAnalysisRepository`，源于合同明细 | 作为产品区的价格展开分析，避免不同型号混算 |
| 同页采购成本分析 Tab | 裸价、含杂费价、供应商比较、采购价格趋势 | `ProcurementPricingAnalysisRepository` → `calculateLandedCosts()` | 作为采购或产品区的成本展开分析 |

前端入口见 [导航菜单](../../web/src/layouts/AppNavMenu.vue)、[路由](../../web/src/router/index.ts)。分析 API 均在 `/api/v1` 下，包括 `/monthly-profit`、`/profit-contribution`、`/pricing-analysis`、`/procurement-cost-analysis` 及 `/dashboard/*`。

## 3. 可用于经营分析的字段目录

说明：下表使用**数据库真实列名**。INTEGER 金额通常为人民币分；采购原币金额为对应币种的最小货币单位，不能统一除以 100，详见 4.5。TEXT 日期列按业务日期或 UTC 时间点区分。填写数表示非 NULL 且非空白，不代表内容已核实。

### 3.1 合同：销售规模、客户归属与经营利润

粒度：`contract` 一行一份合同；`contract_item` 一行一个合同产品明细；`contract_party` 一行一种合同方关系。

| 表.字段 | 类型/含义 | 可支撑的分析 | 当前覆盖与使用限制 |
|---|---|---|---|
| `contract.id`, `contract_no`, `title` | INTEGER 主键、TEXT 编号/标题 | 合同去重、下钻、合同号月份 | 175 份；其中有效 146 份 |
| `contract.status`, `archived_at` | TEXT 状态/归档时间 | 草稿、履行、完成、取消及有效样本过滤 | 未归档：signed 3、performing 33、completed 110、draft 1、cancelled 3；另 25 份取消且归档 |
| `contract.sign_date` | TEXT 业务日期 | 签约额、签约数量、销售价格趋势 | 全表 162/175；146 份有效合同均有日期，范围 2025-05-28—2026-10-20 |
| `contract.effective_date` | TEXT 业务日期 | 生效周期 | 当前 0/175，暂不能使用 |
| `contract.amount_cents` | INTEGER 合同金额 | 签约额、合同应收基准、平均合同额 | 有效合同与明细合计、有效回款计划合计均匹配；不等同实际合同额 |
| `contract.actual_amount_cents` | INTEGER 实际合同额 | 合同毛利、月度经营利润销售基准 | 全表已填写；有效合同中 2 份与合同金额/明细合计不同 |
| `contract.owner_account_id` | INTEGER 业务负责人 | 负责人销售额、合同数量、回款归属 | 有效合同涉及 2 位负责人；负责人不等于创建人或签署操作人 |
| `contract.created_by_account_id`, `created_at`, `updated_at` | 建档人/系统时间 | 录入量、维护情况 | 历史合同集中在 2026-09 起建档；不能把建档月当签约月 |
| `contract.payment_terms`, `delivery_requirement`, `acceptance_requirement` | TEXT 条款 | 条款分类、交付约束 | 当前均为空；不是结构化到期/验收事实 |
| `contract_item.id`, `contract_id`, `seq_no` | INTEGER 明细身份 | 防止同产品多行重复、明细下钻 | 全表 217 行；有效合同下 189 行 |
| `contract_item.product_id` | INTEGER 产品外键，可空 | 产品分类、型号、库存及成本贯通 | 有效明细 145/189 有关联，44 行未关联，涉及 32 份合同；未关联应单列，不得通过 INNER JOIN 丢弃 |
| `contract_item.brand_snapshot`, `model_snapshot`, `description` | TEXT 成交时品牌/型号/说明 | 历史品牌/型号销售、未关联产品的展示 | 有效 189 行均有值；文本快照不等于精确产品身份 |
| `contract_item.quantity`, `unit_price_cents`, `amount_cents` | INTEGER 数量、单价、行金额 | 销量、明细销售额、加权均价、价格离散 | 有效 189 行均填写，行金额均等于数量×单价；不同单位、型号不可直接比较均价 |
| `contract_item.required_delivery_date` | TEXT 约定交付日期 | 合同交付逾期率 | 当前 0/217，暂不能计算约定交付达成率 |
| `contract_item.warranty_months`, `warranty_start_rule`, `specified_warranty_start_date` | 保修月数、起算规则、指定日期 | 保修条款结构 | 是合同约定；实际保修覆盖优先核对设备日期 |
| `contract_party.organization_unit_id`, `role` | INTEGER 机构、TEXT 角色 | 甲方/最终用户/付款方等不同归属 | 有效合同有 buyer 的 143/146，有 end_user 的 145/146；二者不是同一维度 |
| `contract_party.name_snapshot` | TEXT 名称快照 | 历史合同客户名称 | 用于历史展示；地区/类型来自关联机构当前值，非当时快照 |
| `contract_opportunity.contract_id`, `opportunity_id` | 合同—商机关联 | 从商机追溯合同、来源成交分析 | 全表 13 条关系；有效合同仅 12/146 有商机关联，不能代表全量获客转化 |

### 3.2 回款：应收、实收、未收与账龄

粒度：`payment_installment` 一行一期回款计划；`payment_receipt` 一行一次到款或其冲正记录。

| 表.字段 | 类型/含义 | 可支撑的分析 | 当前覆盖与使用限制 |
|---|---|---|---|
| `payment_installment.id`, `contract_id`, `seq_no`, `name` | 计划身份、所属合同及期次 | 合同/期次回款进度、下钻 | 163 条未取消计划；其中 146 条属于有效合同，17 条属于取消且归档合同 |
| `payment_installment.due_date`, `amount_cents` | TEXT 应收日期、INTEGER 计划金额 | 到期应收、未收、逾期及 0—30/31—60/61—90/90+ 天账龄 | 全部填写；分期后再按合同归集，不先连合同产品明细 |
| `payment_installment.cancelled_at` | TEXT 取消时间 | 剔除已取消计划 | 当前全为空，但不能省略该规则；父合同取消不等于计划字段已取消 |
| `payment_receipt.id`, `payment_installment_id` | 到款身份及所属期次 | 每笔收款去重、回款关联 | 126 条有效到款，关联 124 个期次；不能按期次数代替到款笔数 |
| `payment_receipt.received_date`, `amount_cents` | TEXT 到款日期、INTEGER 金额 | 月/季回款、累计实收、合同回款率 | 126/126 填写；业务日期范围 2026-01-27—2026-10-16 |
| `payment_receipt.method` | TEXT bank_transfer/cash/other | 收款方式分布 | 126/126 填写；`reference_no`、`remark` 当前无值 |
| `payment_receipt.reversal_of_receipt_id`, `voided_at` | 冲正关系及作废时间 | 有效实收筛选 | 当前没有冲正/作废记录，但已有业务能力，未来统计必须保留过滤 |
| `payment_receipt.created_by_account_id`, `created_at` | 到款录入人/时间 | 录入追踪 | 不作为销售负责人或实际到款日期 |

**范围须显式命名**：126 条是“全库有效到款事实”；其中 122 条属于有效合同，另 4 条属于已取消且归档合同。经营应收看板若限定有效合同，不能与未限定范围的历史实收直接相减；历史收款事实也不能仅因合同归档就默默抹除。

### 3.3 产品和供应商：品牌、型号、分类及采购对象

| 表.字段 | 类型/含义 | 可支撑的分析 | 当前覆盖与使用限制 |
|---|---|---|---|
| `product.id` | INTEGER 产品身份 | 统一销售—采购—库存—设备维度 | 134 个产品，包含 1 个已停用产品；历史销售不能因停用而删除 |
| `product.brand`, `brand_normalized` | TEXT 品牌/规范键 | 品牌销售额、毛利、库存集中度 | 134/134；全产品共 33 个规范品牌键 |
| `product.model`, `name`, `specification` | TEXT 型号、品名、规格 | 单品贡献、同规格价格比较 | 型号/品名全部填写；规格仅 1/134 有值，规格可比性有限 |
| `product.category` | TEXT 分类 | 仪器/耗材/服务等产品结构 | 134/134，但当前仅 2 种分类值，分类细分能力有限 |
| `product.inventory_mode`, `creates_customer_asset` | serial/batch/none、是否生成客户设备 | 区分序列号实物、数量品、无需库存服务 | serial 78、batch 53、none 3；不能把所有销售数量都叫设备台数 |
| `product.unit`, `is_active` | TEXT 单位、INTEGER 启用标志 | 同单位销量比较、可售目录 | 单位 78/134 有值，跨型号总数量须说明单位混合 |
| `supplier.id`, `name`, `country_region`, `default_currency`, `is_active`, `archived_at` | 供应商身份、国家地区、默认币种和有效性 | 供应商采购额、地域、集中度 | 6 家，均未归档；默认币种不是某张采购单的实际币种 |
| `product_supplier.product_id`, `supplier_id`, `is_default` | 产品供应商目录关系 | 可选供应商覆盖 | 只有 2 条；实际采购供应商应以采购单为准 |

### 3.4 采购与收货：成本、供应结构和采购周期

粒度：`purchase_order` 一单一供应商；`purchase_order_item` 一行一个采购产品；收货允许同单多次发生。

| 表.字段 | 类型/含义 | 可支撑的分析 | 当前覆盖与使用限制 |
|---|---|---|---|
| `purchase_order.id`, `order_no`, `supplier_id`, `owner_account_id` | 采购身份、供应商、负责人 | 采购额/订单数、供应商及采购负责人贡献 | 7 单；采购负责人和合同销售负责人分别关联 |
| `purchase_order.status`, `archived_at` | 状态/归档 | 过滤草稿取消、在途采购 | 当前 7 单全部 closed、未归档，不代表系统没有 ordered 能力 |
| `purchase_order.order_date`, `expected_delivery_date` | TEXT 下单/预计交付日期 | 采购趋势、订单交付周期和预期日期对比 | 7/7 填写；下单日期 2026-09-21—2026-10-12；当前样本较少 |
| `purchase_order.currency`, `fx_rate`, `total_amount_cents` | TEXT 币种、INTEGER 定点汇率、原币金额 | 原币采购额、人民币折算 | 当前全部 CNY；多币种趋势只是字段支持，尚无真实样本验证其经营意义 |
| `purchase_order.other_cost_cents` | INTEGER 整单人民币杂费 | 含运费/关税等进货费用的采购成本 | 7/7 为 0；只是“当前记录为零”，不能断言现实均无杂费 |
| `purchase_order.is_direct_ship`, `direct_contract_id` | INTEGER 直发标志/合同 | 直发结构、合同采购关系 | `direct_contract_id` 当前全空，不能作为所有销售成本关联的通道 |
| `purchase_order_item.product_id`, `ordered_quantity`, `cancelled_quantity` | INTEGER 产品、下单量、取消量 | 净采购量、产品采购结构 | 16 行，产品关联完整；净采购数量=下单量−取消量 |
| `purchase_order_item.unit_price_cents`, `total_price_cents`, `currency`, `fx_rate` | 原币单价、金额、币种及汇率 | 同型号裸价、到岸价趋势 | 16 行价格均为正；换算和杂费分摊复用现有共享计算 |
| `purchase_order_item.expected_date` | TEXT 明细预计日期 | 明细级交期 | 当前全空，暂以单头预计日期作订单级分析 |
| `goods_receipt.id`, `purchase_order_id`, `receipt_date`, `status`, `received_by_account_id` | 收货事实及操作人 | 实际收货时间、分批到货、采购周期 | 8 张收货单，其中 confirmed 7 张；仅确认收货进入入库口径 |
| `goods_receipt_item.purchase_order_item_id`, `quantity`, `quality_status`, `inventory_mode` | 采购行、实收量、品质、库存模式 | 收货完成率、品质结构、库存入账关联 | 26 行；实际到货量按有效收货先聚合，不与采购总额重复相乘 |

**成本不是已付款**：目前有采购金额和核算成本，没有供应商付款/应付账款流水；不能据此生成采购现金支出、应付余额或完整现金流。

### 3.5 库存：在手数量、货权、成本与库龄

粒度：`inventory_item` 一台序列号实物；`inventory_batch` 一个数量批次。二者不是同一种“记录数”。

| 表.字段 | 类型/含义 | 可支撑的分析 | 当前覆盖与使用限制 |
|---|---|---|---|
| `inventory_item.id`, `product_id`, `serial_no` | 实物身份、产品及序列号 | 库存台数、单台追溯、产品分布 | 252 台，产品关联完整；211 台为公司所有且公司保管，41 台为客户所有且客户保管 |
| `inventory_batch.id`, `batch_no`, `product_id`, `on_hand_quantity` | 批次身份、产品、现存量 | 数量品库存、批次追溯 | 66 个批次，64 个数量大于 0，当前合计 348 件；不应显示为 66 件 |
| 两表 `ownership`, `custody_status`, `intended_use`, `quality_status` | 货权、保管、用途、品质四维 | 自有库存、代管、销售/演示/自用、可售品质 | 当前公司在库样本均为 sale/qualified；不是物理仓库字段 |
| 两表 `inbound_date` | TEXT 实际入库业务日期 | 库龄、最早入库日、滞留库存 | 均填写；大量记录从 2026-09 建账，是否代表更早实物真实购入时间需业务核对 |
| 两表 `inbound_cost_cents` | INTEGER 单位进货成本 | 已知库存价值、待核对成本数量 | 序列号成本均为正；批次有 1 件单位成本为 0，应显示待核对，不能默认为免费 |
| 两表 `supplier_id`, `receipt_item_id` | 供应商及采购收货来源 | 采购来源追溯 | 序列号有采购收货来源 10/252，批次 11/66；大量为期初库存，不能因无采购单就排除 |
| `inventory_batch.allocated_quantity` | INTEGER 已分配数量 | 占用参考 | 序列号占用及可售数量还需读取当前有效分配；不能只在两表数量上机械减同名字段 |
| `inventory_movement.movement_type`, `quantity`, `from_custody_status`, `to_custody_status`, `created_at` | 变动种类、数量、前后状态、时间点 | 出入库活动、追溯 | 381 条；数量为正，方向靠类型/状态表达，不是有正负号的金额账本 |
| `inventory_movement.inventory_item_id`, `inventory_batch_id`, `reference_type`, `reference_id` | 实物/批次及业务来源 | 发货—出库—采购成本链 | reference 是多态引用，需先判断类型，再连对应业务表 |
| `inventory_opening_balance.product_id`, `inventory_mode`, `quantity`, `unit_cost_cents`, `currency`, `inbound_date`, `status` | 期初库存及其成本来源 | 期初建账覆盖、成本来源解释 | 115 行；不能与由其生成的实物/批次再次相加 |
| `supply_allocation.contract_item_id`, `allocation_source_type`, `inventory_item_id`, `inventory_batch_id`, `purchase_order_item_id`, `allocated_quantity`, `status` | 明细的供应占用关系 | 当前锁定、未发成本来源 | 88 行，其中 active 7、consumed 61、released 20；不是 88 件可售或未发需求 |
| `inventory_adjustment.adjustment_type`, `quantity_delta`, `reason`, `created_at` | 盘点/调整类型及数量 | 盘盈盘亏、报废 | 当前 0 行；不可生成有历史依据的损耗率 |

现有库存价值属于**当前库存状态和记录成本**。成本可变、未封账，且缺少历史日/月库存价值快照；本轮未证明可以完整重建任意历史时点的库存价值，暂不宣称可直接得到库存周转率或历史 GMROI。

### 3.6 发货与签收：履约进度

| 表.字段 | 类型/含义 | 可支撑的分析 | 当前覆盖与使用限制 |
|---|---|---|---|
| `delivery_order.id`, `delivery_no`, `contract_id`, `status`, `archived_at` | 发货身份、合同及有效性 | 发货单数、合同履约 | 全表 166 张；有效已发货/已交付单 138 张 |
| `delivery_order.shipped_date`, `carrier_name`, `is_direct_ship`, `direct_purchase_order_id` | 发货日期、承运商及直发 | 发货趋势、直发结构 | 全表发货日期 160/166、承运商 25/166；没有签收不等于没有发货 |
| `delivery_item.contract_item_id`, `quantity` | INTEGER 合同明细及发货量 | 明细累计已发、未发数量 | 199 行均属于有效发货；只覆盖 135 张发货单，另 3 张有效单无明细，逐行发货完整性有限 |
| `delivery_item.inventory_item_id`, `inventory_batch_id`, `target_asset_id` | 库存/设备关联 | 单台或批次履约、成本追溯 | 199 行中分别有序列号关联 41、批次关联 21、目标设备关联 41；无关联不自动等于错误，需区分历史、数量交付和服务 |
| `delivery_item.cost_cents` | INTEGER 出库成本快照 | 追溯参考 | 199 行中 140 行为 0；合同毛利当前使用动态采购核算链，不能直接 SUM 此列作为销售成本 |
| `delivery_receipt.receipt_date`, `delivery_order_id`；`delivery_receipt_item.delivery_item_id`, `received_quantity` | 签收日期及数量 | 签收率、发货到签收周期 | 两表均为 0 行，暂不能作为已有签收分析 |
| `delivery_reversal.delivery_order_id`, `created_at` | 发货撤回证据 | 撤回追溯 | 当前 0 行；业务统计仍须遵守发货单有效状态 |
| `contract_shipment.contract_id`, `shipped_at`, `archived_at`；`delivery_order.legacy_shipment_id` | 历史发货与迁移来源 | 查历史来源、解释旧数据 | 老表 142 行、新发货单中 142 行有迁移来源；**不可把两表发货量/单数相加** |

### 3.7 客户与联系人：客户结构、区域及覆盖

| 表.字段 | 类型/含义 | 可支撑的分析 | 当前覆盖与使用限制 |
|---|---|---|---|
| `organization_unit.id`, `parent_id`, `type`, `name` | 机构身份、组织树、类别 | 高校/研究所/实验室层级、机构类型分布 | 未归档 182 个，其中 33 个有上级；机构数不等于独立付费客户数 |
| `organization_unit.province`, `city` | TEXT 地域 | 销售及客户区域分布 | 未归档机构中省份 102/182、城市 96/182；有效合同最终用户有省份的关系仅 55/145 |
| `organization_unit.importance`, `is_internal`, `owner_account_id`, `archived_at` | 重点程度、内外部、负责人、有效性 | 重点客户覆盖、机构归属 | 未归档外部机构 182，重点 10；不自动代表重点客户已经成交 |
| `contact.id`, `owner_account_id`, `last_contact_at`, `archived_at` | 联系人、负责人、最后联系时间 | 联系人覆盖、联系新鲜度 | 未归档 214 人，其中 48 人有最后联系时间；不能把空值直接认定长期未联系 |
| `contact_affiliation.contact_id`, `organization_unit_id`, `is_primary`, `start_date`, `end_date` | 任职/归属关系 | 联系人到机构及其上级的关联 | 215 行；起止日期当前均空，历史任职变动分析不足 |
| `organization_topic`, `contact_topic`, `research_topic` 的关系/名称字段 | 研究方向维度 | 学科/研究领域覆盖及销售归因 | 当前三表均为空，不能做真实研究方向排名 |

省份缺失先保留“地区未填写”。若后续要沿组织树取上级地区，应先明确继承规则及显示来源；本轮没有自动补值。同一高校的多个学院/课题组汇总到高校时要按祖先机构去重，不能把父子节点都当独立客户累计。

联系方式、微信、详细地址、个人简介适合业务联系及详情下钻，不适合作为经营看板聚合字段；本文仅列其覆盖风险，不收录个人明细。

### 3.8 商机、跟进与待办：销售过程和工作量

| 表.字段 | 类型/含义 | 可支撑的分析 | 当前覆盖与使用限制 |
|---|---|---|---|
| `opportunity.id`, `organization_unit_id`, `primary_contact_id`, `owner_account_id`, `status`, `archived_at` | 商机、机构、联系人、负责人及结果 | 在跟进/成交/丢单数量、负责人分布 | 全表 76；未归档 open 55、won 15、lost 3；其余 3 条 open 已归档 |
| `opportunity.amount_cents`, `expected_close_date` | INTEGER 预计金额、TEXT 预计成交日 | 商机池、预计成交月份 | 在跟进 55 条中 51 条有预计日期，6 条金额为 0；需提示估计与缺失风险 |
| `opportunity.current_blocker` | TEXT 当前日常跟进状态/描述 | 已报价、跟进中、等结果分布 | 在跟进样本：已报价 35、等结果 7、跟进中 3、空值 9、其他文本 1；不是受控结果状态 |
| `opportunity.stage`, `win_probability` | 旧八阶段、INTEGER 赢单概率 | 旧阶段兼容、加权金额公式输入 | 在跟进 55 条全部 lead/5%；不具区分度，不适合当正式阶段漏斗或可靠预测 |
| `opportunity.won_date`, `lost_date`, `lost_reason` | TEXT 成交/丢单日期和原因 | 结果趋势、丢单原因 | 全表成交日期 15、丢单日期和原因各 3；结果数量口径应明确，不能混为合同签约转化率 |
| `opportunity.source`, `source_label` | TEXT 来源枚举/补充来源 | 获客来源结构 | source 全表 76/76；在跟进 source_label 17/55；“other”不是已完成渠道分类 |
| `opportunity.parameter_influence`, `funding_source`, `project_name`, `project_code` | 参数影响、经费、项目 | 参数影响与经费/项目结构 | 全表经费仅 1 条，项目名称/编号均空；参数影响有默认值，使用前需看实际分布 |
| `opportunity.next_action_summary`, `next_action_due_date`, `last_meaningful_activity_at` | 下一步及有效进展时间 | 行动逾期、停滞商机 | 在跟进 55 条这三项均为空；不应把现有下一步提醒直接当可靠经营预警 |
| `opportunity.previous_opportunity_id`, `hold_reason`, `resume_date` | 前序机会、暂停/恢复 | 重启与暂停周期 | 前序关联全表 1 条，暂停原因/恢复日期均空，暂无充分样本 |
| `opportunity_product.product_id`, `quantity`, `estimated_unit_price_cents` | 商机产品方案 | 产品机会需求、预计销量 | 当前 0 行；不能用商机标题猜型号，再当真实产品需求 |
| `opportunity_stakeholder.role`, `influence_level`, `attitude`；`opportunity_competitor.*` | 采购角色及竞争信息 | 决策链、竞争输赢 | 两表均 0 行 |
| `opportunity_stage_history.from_stage`, `to_stage`, `changed_at` | 阶段变动历史 | 阶段停留时长、推进转化 | 76 行覆盖 76 个商机，但全部 from_stage 为空，仅初始记录，没有实际阶段迁移 |
| `activity.occurred_at`, `type`, `organization_unit_id`, `contact_id`, `opportunity_id`, `created_by_account_id` | 跟进时间、类型、关联与记录人 | 跟进量、机构覆盖、商机最后一次记录 | 91 条，2026-09-01—2026-10-20；全部 type=note，不能区分真实电话/拜访/演示工作量 |
| `activity.is_meaningful_progress`, `outcome` | INTEGER 有效进展标志、TEXT 结果 | 跟进质量 | 91 条全部有效进展标志为 0，outcome 全空；不能把 note 条数称为有效推进次数 |
| `task.assignee_account_id`, `due_at`, `priority`, `status`, `completed_at` | 待办负责人、截止、优先级、结果 | 逾期待办、完成率、及时完成情况 | 未归档 89 条：pending 61、completed 28；按截止日或完成日分析须分别定义 |
| `task.organization_unit_id`, `contact_id`, `opportunity_id`, `service_case_id`, `source_activity_id`, `parent_task_id` | 待办关系 | 销售/售后任务分布、跟进链 | 全表 92 条，其中商机关联 77、售后 15、父任务 0；待办不是成交事实 |

### 3.9 客户设备与售后：保有、保修和服务负担

| 表.字段 | 类型/含义 | 可支撑的分析 | 当前覆盖与使用限制 |
|---|---|---|---|
| `asset.id`, `source_type`, `contract_item_id`, `product_id`, `brand`, `model`, `quantity` | 客户设备/占位档案及产品 | 设备产品结构、合同追溯 | 444 条均来自 our_contract；产品关联 332/444，数量合计与记录数需分别呈现 |
| `asset.lifecycle_status`, `archived_at` | 生命周期/有效性 | 运行设备与计划占位区分 | active 41，planned 403；**不能把 444 条都称为装机量**；planned 中有 44 条关联取消或归档合同，进一步按用途限定样本 |
| `asset.owner_organization_unit_id`, `installed_organization_unit_id` | 归属机构/安装机构 | 客户保有、使用地区 | 全部填写；机构关系存在不等于安装日期已确认 |
| `asset.serial_no`, `custodian_contact_id`, `service_owner_account_id` | 序列号、保管联系人、服务负责人 | 实物身份、服务归属 | 序列号 323/444；后两项当前均空 |
| `asset.delivery_date`, `install_date`, `acceptance_date`, `purchase_date` | 实际业务日期 | 交付/安装/验收周期 | 发货日期 42/444；安装、验收、购买日期全空，不能从 created_at 推导装机时间 |
| `asset.warranty_start_date`, `warranty_until` | 保修起止业务日期 | 保修到期、在保设备、保修商机 | 152/444 填写；其中 active 41/41 完整，但 planned 也有 111 条，保修分析须明确状态范围 |
| `asset.last_service_date`, `next_service_due_date` | 服务/下次到期日期 | 保养到期 | 当前全空；不能当已使用的周期维护台账 |
| `asset_history.event_type`, `event_date`, `from_status`, `to_status`, `from_organization_unit_id`, `to_organization_unit_id` | 设备历史事件 | 生命周期追溯、流转 | 485 条；记录类型与完整度需按具体分析再核验，不视为完整装机快照 |
| `asset_inventory_item_link.asset_id`, `inventory_item_id`, `is_active`, `linked_at`, `unlinked_at` | 客户设备—库存实物关系 | 销售交付后的单台追溯 | 41 条，避免把客户设备和库存实物当两台设备相加 |
| `service_case.id`, `type`, `priority`, `status`, `owner_account_id`, `archived_at` | 工单类型、优先级、状态、负责人 | 服务量、积压、服务类型分布 | 全表 15，未归档 7 且均为 training（new 4、closed 3）；有效 repair 为 0 |
| `service_case.reported_at`, `scheduled_at`, `resolved_at`, `closed_at` | UTC 报修/安排/解决/关闭时间 | 处理周期、关闭时长 | 全表分别 15、12、3、3；有效关闭样本仅 3 张，不足以代表维修 SLA |
| `service_case.province`, `city`, `is_online` | 服务地区/线上标志 | 服务地域、线上线下结构 | 全表各 8 条有值；工单地点与客户注册地址分别使用 |
| `service_case.charge_type`, `estimated_fee_cents`, `actual_fee_cents` | 收费性质、预计/实际收费 | 服务收费分析 | 费用字段当前全空；即使有值，也不是已收款或维修成本 |
| `service_case_asset.service_case_id`, `asset_id` | 多设备工单关系 | 去重工单、服务设备数、重复维修设备 | 22 条关系；全表有 2 张工单关联多设备，COUNT JOIN 行数会放大工单量 |
| `service_action.action_at`, `handler_account_id`, `action_type`, `voided_at` | 处理动作、人员、类型及有效性 | 服务动作工作量 | 仅 3 行，暂不做稳定效率排名 |
| `service_part.product_id`, `part_name`, `quantity`, `unit_price_cents`, `amount_cents` | 工单配件及报价 | 配件使用/报价 | 当前 0 行；没有实际支出链，不能作为售后成本 |

### 3.10 月费用和当前尚未进入正式库的维护能力

| 表.字段 | 可支撑的分析 | 当前覆盖与使用限制 |
|---|---|---|
| `monthly_operating_expense.expense_month` | 月费用归属 | 只有 2026-09、2026-10 两行 |
| `outbound_freight_cents`, `labor_cents`, `rent_cents`, `other_cents` | 客户发货运费、人工、房租及其他费用 | 两行四项均已填写；NULL=待补，0=明确填零，仍须结合确认状态 |
| `status`, `updated_by_account_id`, `updated_at`, `row_version` | 草稿/确认、核算维护追踪 | 2026-09 confirmed，2026-10 draft；10 月不能输出完整经营利润 |
| 本地 `asset_maintenance_plan` 的 `asset_id`, `kind`, `interval_months`, `completed_cycles`, `last_completed_date`, `followup_status`, `deferred_until`, `opportunity_id`, `service_case_id` | 耗材/校准到期、跟进及转化 | **正式库不存在该表**；本地相关设计在 migrations 0035/0036，正式迁移记录仅到 0034。本轮未核验 Preview 数据 |
| 本地 `product_maintenance_config.product_id`, `items_json`, `row_version`, `updated_at` | 产品型号可选维护项目及版本 | 正式库尚无该表；完成轮次和日期保存在本地设备计划字段中，不另有维护完成业务表。即使后续上线，也不能直接称为已形成复购收入 |

## 4. 合并看板前必须保留的口径

### 4.1 “销售额”至少有三种含义

| 名称 | 当前事实来源 | 用途 | 不能混用之处 |
|---|---|---|---|
| 合同签约额 | `contract.amount_cents` | 签约规模、合同应收基准 | 按签约日期；不是经营利润的销售基准 |
| 明细销售额 | `SUM(contract_item.quantity × unit_price_cents)` | 品牌/单品贡献、销售价格 | 有效合同下当前与合同金额一致；不能天然加总成实际合同额 |
| 实际合同额 | `contract.actual_amount_cents` | 合同毛利、月度经营利润 | 2 份有效合同与明细合计不同；当前没有经批准的实际合同额按产品分摊规则 |

**已有明确决定，整合时继续遵守**：产品销售按成交单价×数量，不按实际合同额比例分摊；月报仍采用实际合同额。见 [贡献看板已确认范围](../implementation/2026-10-19-profit-contribution.md)。建议总览明确显示“实际合同额”，产品区明确显示“明细销售额”，并提示差额；无需重新询问已经决定的产品销售口径。

### 4.2 时间筛选不能替换所有业务日期

| 指标 | 使用的业务时间 |
|---|---|
| 签约额、销售价格趋势 | `contract.sign_date` |
| 月度毛利、经营利润、品牌/单品贡献 | 从 `contract_no = RDYYMMDDNNN` 提取 `20YY-MM`；共用 `CONTRACT_RECOGNITION_MONTH_SQL` |
| 应收到期/账龄 | `payment_installment.due_date` 与统计截止日 |
| 期间实收 | `payment_receipt.received_date` |
| 采购价格/下单量 | `purchase_order.order_date` |
| 到货/发货 | `goods_receipt.receipt_date` / `delivery_order.shipped_date` |
| 库龄/当前库存 | `inbound_date` 与当前统计日；历史销售范围不改变“当前库存”事实 |
| 商机结果、跟进、工单、任务 | 各自 won/lost 日期、occurred_at、reported_at、due_at/completed_at |

当前有效合同按**合同号月份**全部落在 2026-09（130 份）和 2026-10（16 份），其中 106 份合同的签约月份与编号月份不同。虽然签约历史追溯至 2025 年，不能因此给合同号口径的利润图声称存在完整去年同期数据。同比无可比样本时显示“无可比基期”，不要变成 0% 或增长无穷大。

UTC 时间点按 Asia/Shanghai 转成业务日/月后分组；纯日期 `YYYY-MM-DD` 不再做时区平移。不要以录入时间替代缺失业务日期。

### 4.3 毛利与利润必须携带完整性状态

- 合同毛利 = 实际合同额 − 采购成本（含进货费用）；月经营利润 = 全月合同毛利 − 发给客户的运费 − 人工 − 房租 − 其他月费用。
- 成本来源复用 `ContractMarginService`：有效发货的出库流水 + 仍代表未发需求的有效分配 → 库存/收货 → 采购行及到岸成本；期初库存用录入成本；非库存品/服务沿用现行零直接成本规则。
- 当前有 32 份有效合同至少包含一条未关联产品的明细，已能确认存在成本追溯缺口；**本轮没有逐份调用完整毛利核算接口，因此不把 32 当作最终待核对合同总数**。其他合同仍可能因旧出库、来源或价格等问题待核对。
- 沿用 pending（待核对）、estimated（成本完整但尚未全部发货）、calculated（成本完整且全部发货）等状态；已知毛利、完整毛利及待核对数量分别呈现。
- 月费用需要四项齐全且 `status='confirmed'`，并且全月合同成本完整，才可给完整经营利润。9 月费用确认不等于 9 月成本已全部核完；10 月费用草稿即使金额齐全也不能当最终利润。
- 当前为动态成本核算、尚未封账，历史结果可能因成本或费用修改而变化；出库快照、当前库存价、采购动态核算价不能互相替代。

### 4.4 回款及有效性规则

- 计划金额以合同 `amount_cents` 为基准，不因经营利润使用 `actual_amount_cents` 而改回款规则。
- 有效到款 = 原到款 `voided_at IS NULL`、`reversal_of_receipt_id IS NULL`，并且不存在指向它的有效冲正记录。不能把原到款与冲正的正数金额相加，也不能直接用冲正金额相减后忽略作废关系。
- 期次未收 = `MAX(0, 计划金额 − 同期次有效实收)`；逾期未收 = `due_date < 截止业务日` 的期次未收。期次实收不能直接拿期间实收替代。
- 若要历史截止日应收，还需截至当日的计划/到款有效性、取消/冲正时点等规则；本轮只确认现态事实，未证明任意历史日期可准确回放。
- 当前首页 `financeTotals()` 仅按计划取消/到款有效性过滤，没有统一限定父合同状态；正式库确实存在父合同取消归档但计划未取消的记录。后续应明确业务总体后统一汇总与下钻，不能原样拼接并声称已经对齐。
- 月报/贡献纳入合法状态的历史归档合同是现有明确设计，销售价格查询则排除归档；本轮暂无归档签署类合同，两者暂未形成样本差异。整合时保留并标注各自总体，不把这种有意区别当缺陷修掉；只有新业务决定才能改变纳入规则。

### 4.5 价格、币种、费用及权限

- 人民币金额为整数分；外币按其最小单位解释，例如 JPY 无小数位；`fx_rate` 定点基准为 `10^8`。跨币种比较复用 [currency](../../shared/src/lib/currency.ts)，不把原币直接相加。
- 采购整单 `other_cost_cents` 先结合整单净数量/人民币金额，复用 [calculateLandedCosts](../../shared/src/lib/landed-cost.ts) 分摊，再筛选目标产品。不要筛完产品才把整单杂费全摊到它身上。
- 销售加权均价 = 明细销售额 / 数量；现有中位价按明细行单价样本计算。样本权重不同，不能互换；建议价格区间属于推导建议，不是数据库事实、市场报价或已验证最优价格。
- 保留 `monthly_profit` 的独立查看/编辑权限；月报已有授权不要求额外合同/采购权限，但合同详情链接仍按合同权限控制。贡献页的库存、维修区分别受 inventory/service 查看权限控制。
- 销售价格接口当前要求 contract 查看及金额字段权限。当前采购成本分析接口仅见 `requireAuth`，未见显式 `supply_cost` 门槛；设计基线又要求采购价格与汇率读取遵守成本权限。重构前应专门核对并按既有权限设计收口，不能把该接口现状当成“统一看板可向所有登录人展示成本”的授权。
- 模块被隐藏、未授权、无样本、字段缺失分别表示不同状态，不要全部返回 0；合并页面不能顺便扩张权限。

## 5. 指标候选清单：哪些可以直接做

“可做”表示源字段具备，不表示本轮已开发接口或完成业务验收。

| 指标/分析 | 事实与算法 | 可用程度与前置条件 |
|---|---|---|
| 签约额、合同数、平均合同额、负责人/客户分布 | 有效合同按 sign_date 汇总 amount_cents | 可直接做；客户缺失或多角色归属显式保留 |
| 合同号月份实际合同额 | signed/performing/completed 按编号月汇总 actual_amount_cents，沿用历史归档合同纳入规则 | 可直接做；与签约额分别命名 |
| 品牌/单品销量、明细销售额、销售集中度 | 合同明细 → 产品/品牌；销售额占同口径销售额比重 | 部分可做；44 行未关联产品须进入“未关联产品”，保留品牌快照 |
| 合同/品牌/单品毛利及毛利率 | 复用统一成本核算；毛利率用汇总毛利/汇总销售基准 | 部分可做；不平均各行毛利率，不把已知子集当全量 |
| 月度经营利润及费用构成 | 完整月毛利减确认费用 | 部分可做；本轮只确认费用及来源覆盖，未核算最终各月利润 |
| 应收、累计实收、未收、逾期/账龄、回款率 | 回款计划与有效到款先按期次聚合 | 可做；同一总体和截止日，保留历史合同收款独立口径 |
| 期间回款趋势、到期回款计划 | received_date / due_date 各自分组 | 可做；计划与事实分别呈现 |
| 产品销售价格趋势、加权价、中位价 | 同产品/可比规格合同明细 | 可做；跨型号及混合单位总体均价没有明确解释 |
| 采购额、净采购数量、同产品采购价格 | 净采购行 + 原币换算、整单杂费分摊 | 可做；当前仅 7 张采购单，小样本不做稳定价格预测 |
| 当前库存、已知货值、待核对数量、库龄 | 两种库存模式分别聚合，限定公司货权/公司保管/销售用途 | 可做；产品单位不同，不把台、包、服务数相加成统一业务销量 |
| 已发/未发数量、部分交付合同 | 有效发货按 contract_item 聚合 | 部分可做；3 张有效单缺明细；不可直接计算约定交期达成率 |
| 客户地区/类型、重点机构覆盖 | 机构树 + 合同方角色 + 活跃联系人/跟进 | 部分可做；保留未知地区和组织层级；沿用“有有效联系人且近 12 月有跟进”的重点覆盖口径 |
| 商机池及日常跟进分布、来源、成交/丢单数 | 商机当前状态/跟进描述、金额及结果日期 | 可做；旧阶段与 5% 概率不可包装成预测模型 |
| 活跃设备、保修到期、服务积压 | 设备生命周期及保修日期、有效工单 | 可做；planned 不算装机；工单全部培训，维修当前为零样本 |
| 签收/安装/验收及时率 | 签收、安装、验收事实 | 暂不做：事实为空，不能由发货推定已签收/验收 |
| 阶段转化/停留、研究方向需求、竞争胜率 | 阶段事件、研究方向、商机方案/竞争表 | 暂不做：无有效历史迁移或相关关系为空 |
| 库存周转、历史库存收益率、真实售后利润 | 期初期末/平均库存价值、销售成本、维修实际支出 | 暂不直接做：历史估值及维修支出链不足 |
| 获客成本、净利润、完整现金流/应付 | 营销费用、税费、财务付款、其他成本 | 当前未形成完整数据链；不能由采购成本、服务报价或月费用猜出 |

## 6. 关联方式、数据粒度与筛选边界

### 6.1 经营主链

```text
机构 organization_unit（可向上递归汇总）
  ├─ contract_party（按 buyer / end_user 等角色）→ contract
  │    ├─ contract_item → product → 品牌 / 型号 / 分类 / 单位
  │    │    ├─ delivery_item → delivery_order（有效发货）
  │    │    ├─ asset → service_case_asset → service_case
  │    │    └─ supply_allocation（仍有效未发供应）
  │    ├─ payment_installment → payment_receipt（有效到款）
  │    └─ contract_opportunity → opportunity → activity / task
  └─ contact_affiliation → contact

采购成本：inventory_movement（有效发货出库）或有效 supply_allocation
       → inventory_item / inventory_batch
       → goods_receipt_item → purchase_order_item → purchase_order → supplier
期初成本：没有采购收货来源的库存按现行期初进货成本规则核算
月费用：monthly_operating_expense 按 expense_month 接月汇总，不接单条合同明细
```

### 6.2 防止统计膨胀的规则

1. **先按各自事实粒度聚合，再关联**。一份合同的产品、合同方、回款期次、到款、发货都是一对多，不可直接串成大宽表后 SUM 合同金额。本轮相关关键外键检查未发现合同明细孤儿、失效产品外键或跨合同发货行，但仍须控制关联基数。
2. 合同数用独立合同集合；同合同跨多个产品时，各产品合同数相加大于总合同数是正常现象。工单跨设备同理，2 张多设备工单不能按关联行数计为多张工单。
3. 产品身份用 `product_id`，未关联单列；品牌聚合可使用规范品牌键，历史展示保留快照。不要用型号文本自动认领产品，也不要把整个合同金额重复记在每个产品上。
4. 多合同方、机构层级、联系人多任职须先定义主归属/去重规则；即使本轮暂无同合同同角色多机构样本，也不能假设数据库永远一对一。
5. 已发出库与 active 未发分配需按合同明细对账，排除 stale/released/consumed 的重复计算；期初记录与库存生成结果、旧发货表与新发货表不得双计。
6. 当前库存是现态，销售/回款是期间流量；同页并列时标出库存统计日。零样本只说明当前未记录，不自动证明现实没有业务。

### 6.3 哪些筛选能联动

| 筛选 | 可自然作用于 | 暂不能直接作用于 |
|---|---|---|
| 日期范围 | 各业务自己的日期及合同号月份 | 用同一日期列统筛所有事实；任意历史库存快照 |
| 品牌/产品 | 明细销售、采购、当前库存、已关联设备/工单 | 整份合同实际额、整笔到款及月费用按产品分摊，当前无统一分摊规则 |
| 买方/最终用户、地区、机构类型 | 按指定合同方角色的合同/明细、相关回款 | 当前库存及整月房租/人工按客户分摊；机构缺失地区的自动归因 |
| 销售负责人 | 合同及由合同关联的回款、所属商机 | 采购负责人替代销售负责人；整月费用或无归属库存的业绩分摊 |
| 供应商 | 采购、可明确追溯到供应商的库存/销售成本来源 | 期初供应商缺失样本、整笔销售收入/回款直接归某供应商 |

如果按产品筛出“包含该产品的合同”，总览显示整合同额与显示该产品明细额是两种不同语义，须标注。月费用无产品/客户/负责人维度，因此筛选产品后不能仍展示全公司费用并把结果命名为该产品经营利润。

## 7. 一个经营看板的建议组织方式

以下仅用于后续讨论，并未决定新路由、权限、视觉或开发范围。

建议采用**一个入口、同页分区和明细展开**，而非把原页面整页上下拼接：

| 同页区域 | 经营问题 | 建议内容 |
|---|---|---|
| 经营总览 | 签了多少，赚多少，数据核完了吗？ | 合同金额与实际额分别命名、已知/完整毛利、费用状态、经营利润、待核对计数和趋势 |
| 回款与风险 | 钱收了多少，哪里应催？ | 同范围应收/实收/未收、逾期账龄、未来到期清单、合同下钻 |
| 品牌与产品 | 哪些产品贡献高，价格和库存如何？ | 明细销售额/数量、毛利、价格、库存货值与库龄；点击展开销售和采购价格样本 |
| 采购与履约 | 采购、到货、发货衔接怎样？ | 供应商结构、净采购量、有效收货、未发合同；签收和交期空缺明确提示 |
| 客户与商机（展开区） | 下一批业务在哪里？ | 客户/地区、在跟进与已报价商机、来源结构；不展示旧八阶段预测漏斗 |
| 设备与服务（展开区） | 客户保有与后续服务负担？ | active 设备、保修到期、培训/工单积压；维修、复购数据具备后再启用相应指标 |

第一版优先前三个区域加数据完整性提示；采购履约和客户服务采用可展开内容，减少同屏信息量。数据不足的方向显示原因和补录入口，不用空图或零值填充。

后续设计需落实的边界：

1. **保留已确认口径**：产品按成交单价×数量、月报按实际合同额；合法状态历史归档合同继续进入月报/贡献。不因合并页面重新分摊或排除。
2. **回款总体**：当前有效合同应收与含历史取消/归档合同的收款事实如何并列、如何下钻；不能静默混算。
3. **统一筛选语义**：产品/负责人/客户筛选下，哪些区域联动、哪些仍显示全公司，并如何提示；不能凭前端筛选自动发明费用/到款分摊。

## 8. 本轮核查证据和复核入口

### 8.1 表级数据覆盖快照

以下均为**全表行数**，包含归档/取消记录；不等于前文有效业务样本数。

| 数据域 | 表及行数 |
|---|---|
| 客户 | `organization_unit` 185；`organization_alias` 0；`contact` 215；`contact_affiliation` 215；`organization_topic` 0；`contact_topic` 0；`research_topic` 0 |
| 产品供应商 | `product` 134；`supplier` 6；`product_supplier` 2 |
| 商机工作 | `opportunity` 76；`opportunity_product` 0；`opportunity_competitor` 0；`opportunity_stakeholder` 0；`opportunity_stage_history` 76；`activity` 91；`task` 92 |
| 合同回款 | `contract` 175；`contract_item` 217；`contract_party` 338；`contract_opportunity` 13；`payment_installment` 163；`payment_receipt` 126；`monthly_operating_expense` 2 |
| 采购收货 | `purchase_order` 7；`purchase_order_item` 16；`goods_receipt` 8；`goods_receipt_item` 26 |
| 库存 | `inventory_item` 252；`inventory_batch` 66；`inventory_movement` 381；`inventory_opening_balance` 115；`inventory_adjustment` 0；`inventory_item_serial_history` 0；`supply_allocation` 88 |
| 交付 | `delivery_order` 166；`delivery_item` 199；`delivery_receipt` 0；`delivery_receipt_item` 0；`delivery_reversal` 0；历史 `contract_shipment` 142 |
| 设备售后 | `asset` 444；`asset_history` 485；`asset_inventory_item_link` 41；`service_case` 15；`service_case_asset` 22；`service_action` 3；`service_part` 0 |

正式库迁移最新为 `0034_contract_undo_boundary.sql`，不是按本地 migrations 文件最大编号推定已应用。认证/系统表不在上述业务盘点内；账号可用 `id/display_name` 关联展示负责人，不读取密码、会话或令牌列。

### 8.2 关键只读 SQL

以下用于复核主要结论；结果以执行当时为准。仅执行 SELECT，不执行迁移、补录或修复。

```sql
-- 有效合同：金额口径差异与明细/计划对账。
SELECT COUNT(*) AS eligible_contracts,
  SUM(c.amount_cents <> c.actual_amount_cents) AS different_amount_basis,
  SUM(c.amount_cents <> COALESCE((SELECT SUM(ci.amount_cents)
    FROM contract_item ci WHERE ci.contract_id=c.id),0)) AS header_line_diff,
  SUM(c.amount_cents <> COALESCE((SELECT SUM(i.amount_cents)
    FROM payment_installment i
    WHERE i.contract_id=c.id AND i.cancelled_at IS NULL),0)) AS header_plan_diff
FROM contract c
WHERE c.archived_at IS NULL AND c.status IN ('signed','performing','completed');
-- 本次结果：146 / 2 / 0 / 0。

-- 有效合同明细的产品关联缺口。
SELECT COUNT(*) AS missing_product_items,
       COUNT(DISTINCT ci.contract_id) AS affected_contracts
FROM contract_item ci JOIN contract c ON c.id=ci.contract_id
WHERE c.archived_at IS NULL AND c.status IN ('signed','performing','completed')
  AND ci.product_id IS NULL;
-- 本次结果：44 / 32；不是最终完整成本待核对合同总数。

-- 计划所属父合同范围，不能仅依赖计划 cancelled_at。
SELECT c.status, c.archived_at IS NOT NULL AS archived, COUNT(*) AS installments
FROM payment_installment i JOIN contract c ON c.id=i.contract_id
WHERE i.cancelled_at IS NULL GROUP BY c.status, archived;
-- 本次取消且归档合同下仍有 17 条未取消计划。

-- 有效到款及其父合同范围。
SELECT c.status, c.archived_at IS NOT NULL AS archived, COUNT(*) AS receipts
FROM payment_receipt r
JOIN payment_installment i ON i.id=r.payment_installment_id
JOIN contract c ON c.id=i.contract_id
WHERE r.voided_at IS NULL AND r.reversal_of_receipt_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM payment_receipt rev
    WHERE rev.reversal_of_receipt_id=r.id AND rev.voided_at IS NULL)
GROUP BY c.status, archived;
-- 本次 completed 112、performing 10、cancelled 且归档 4。

-- 编号月份与签约月份的差异。
SELECT '20'||substr(c.contract_no,3,2)||'-'||substr(c.contract_no,5,2) AS month,
  COUNT(*) AS contracts,
  SUM(substr(c.sign_date,1,7) <>
    ('20'||substr(c.contract_no,3,2)||'-'||substr(c.contract_no,5,2))) AS sign_month_diff
FROM contract c
WHERE c.archived_at IS NULL AND c.status IN ('signed','performing','completed')
GROUP BY month;
-- 本次 2026-09：130 / 106；2026-10：16 / 0。

-- 在跟进商机的旧阶段/概率是否有区分度。
SELECT stage,win_probability,COUNT(*) AS opportunities
FROM opportunity WHERE archived_at IS NULL AND status='open'
GROUP BY stage,win_probability;
-- 本次仅 lead / 5 / 55。

-- 月费用确认状态；有填写值并不代表已确认。
SELECT expense_month,status FROM monthly_operating_expense ORDER BY expense_month;
-- 本次 2026-09 confirmed；2026-10 draft。

-- 有效发货单与拥有明细的单数，避免假设所有历史单明细完整。
SELECT COUNT(*) AS effective_orders,
  SUM(EXISTS(SELECT 1 FROM delivery_item di WHERE di.delivery_order_id=d.id))
    AS orders_with_items
FROM delivery_order d
WHERE d.archived_at IS NULL AND d.status IN ('shipped','delivered');
-- 本次 138 / 135。

-- 设备占位和运行状态分开统计。
SELECT lifecycle_status,COUNT(*) AS records,SUM(quantity) AS quantity
FROM asset WHERE archived_at IS NULL GROUP BY lifecycle_status;
-- 本次 active 41，planned 403。
```

### 8.3 实现和设计来源

- 数据结构：[Drizzle schema](../../api/src/db/schema/index.ts)、[migrations](../../migrations)、正式库 `sqlite_schema` 和 `d1_migrations` 实查。表字段以实库为准。
- 设计依据：[业务设计](../superpowers/specs/2026-08-24-crm-design.md)、[物理模型](../architecture/2026-08-24-physical-data-model.md)、[技术架构](../architecture/2026-08-24-system-architecture.md)。旧段落中回款基准、权限等与后续增补不一致处，以当前用户决定及现行实现核对，未直接复用旧段落结论。
- 日期与首页：[profit-math](../../api/src/lib/profit-math.ts)、[DashboardRepository](../../api/src/db/repositories/dashboard.repository.ts)、[DashboardService](../../api/src/modules/dashboard/dashboard.service.ts)。
- 毛利月报：[ContractMarginService](../../api/src/modules/contract/contract-margin.service.ts)、[成本来源查询](../../api/src/db/repositories/contract-margin.repository.ts)、[MonthlyProfitService](../../api/src/modules/contract/monthly-profit.service.ts)、[MonthlyProfitRepository](../../api/src/db/repositories/monthly-profit.repository.ts)。
- 产品贡献：[ProfitContributionService](../../api/src/modules/contract/profit-contribution.service.ts)、[ProfitContributionRepository](../../api/src/db/repositories/profit-contribution.repository.ts)、[权限路由](../../api/src/modules/contract/profit-contribution.route.ts)。
- 价格采购：[销售价格查询](../../api/src/db/repositories/pricing-analysis.repository.ts)、[采购价格查询](../../api/src/db/repositories/procurement-pricing-analysis.repository.ts)、[采购分析路由](../../api/src/modules/catalog/procurement-pricing-analysis.route.ts)。
- 发货/维护：[delivery-sql](../../api/src/lib/delivery-sql.ts)、[设备维护 schema](../../api/src/db/schema/asset-maintenance.ts)、[产品维护 schema](../../api/src/db/schema/product-maintenance.ts)。

**尚未核验**：每份合同最终毛利状态、实际额差异的业务原因、零杂费是否经过人工确认、历史库龄日期真实性、生产页面当前部署版本及登录后的筛选/权限行为。上述事项不影响本轮字段存在性和所列覆盖计数，但会影响后续经营结论或功能验收。
