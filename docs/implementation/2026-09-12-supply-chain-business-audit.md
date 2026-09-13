# 供应链实施业务功能审查与整改报告

- 审查日期：2026-09-12
- 整改复核日期：2026-09-13
- 审查对象：`feat/supply-chain` 相对 `main` 的 SC-00～SC-06 实现
- 审查性质：先进行只读业务审查，后按本报告逐项完成代码整改与自动化复核；未修改数据库迁移，未部署生产或 Preview 环境
- 结论：**报告中的 P0、P1 及期初库存实现偏差已在当前工作区完成整改，业务功能与安全边界的代码级复核通过。** 当前仍是未提交、未部署状态；全库 lint 尚未清零，正式合并前需另行处理或确认其质量门禁策略。

## 零、整改复核结论

以下各节保留 2026-09-12 原始审查证据，便于追溯；问题状态以本节为准。

| 编号 | 状态 | 整改结果 |
| --- | --- | --- |
| P0-01 | 已完成 | 供应分配统一使用冻结的 `inventory` 权限模块，并补齐普通库存角色权限测试。 |
| P0-02 | 已完成 | 采购单列表/详情、期初库存成本和采购退货退款金额均由服务端按 `supply_cost:view` 省略敏感字段；前端同步隐藏成本展示。 |
| P0-03 | 已完成 | 交付冲销和库存调整在模块编辑权限之外追加管理员校验，前端同步隐藏普通用户入口。 |
| P0-04 | 已完成 | 修正批次库存与账号列名；交付创建、备货、发货、签收、验收及冲销补齐跨单据、产品、来源、数量、状态与依赖校验，并以原子 batch/guarded write 落地。 |
| P0-05 | 已完成 | 履约缺口统一为“历史确认基线 + 净交付量 − 有效供应占用”，首页与合同详情复用同一业务口径，消除多对多聚合倍增。 |
| P0-06 | 已完成 | 供应分配校验货物身份、采购状态、产品、用途、品质和来源一致性；创建、释放、重分配均加入并发数量守卫，不再用 `MAX(0, ...)` 隐藏账实错误。 |
| P0-07 | 已完成 | 采购单与收货单创建、确认改为幂等且原子；校验物流批次/采购明细关系，支持分批到货与部分供应转换，关单仅统计已确认收货。 |
| P0-08 | 已完成 | 销售退回与采购退货补齐单据关系、来源唯一性、累计数量、占用依赖、批次库存、设备解绑及生命周期同步，并加入原子守卫。 |
| P1-01 | 已完成 | 修正成本查询列名；人民币金额由服务端用整数定点汇率重算；成本版本与分摊项原子切换并校验目标和总额。 |
| P1-02 | 已完成 | 合同与定时任务只读取 `delivery_order`；旧 `contract_shipment` 写入口已禁用，删除前端旧保存流程。 |
| P1-03 | 已完成 | 采购币种统一为共享受控字典，按币种精度解析金额，支持真实定点汇率，JPY 等零小数币种不再按两位小数处理。 |
| P1-04 | 已完成 | 合同签署和设备补生成均遵循 `creates_customer_asset`，仅应形成客户设备的产品生成占位。 |
| P1-05 | 已完成 | 首页按各供应链模块独立裁剪；无成本权限时字段缺省而非伪装为 0；修正聚合和跳转地址。 |
| P1-06 | 已完成 | 补齐采购明细取消/改价、收货冲销、供应重分配和交付备货动作，并覆盖状态与依赖守卫。 |
| 期初库存偏差 | 已完成 | 删除并行的旧 `initial-stock-in` 入口，只保留草稿—确认流程；序列号模式因无法凭汇总记录真实生成逐台实物而明确拒绝，批次模式原子确认，成本字段受独立权限保护。 |

本次简单复核未发现新的阻断项。复核中额外发现并修复了采购退货详情的 `refund_amount_cents` 字段越权读取，该问题与 P0-02 根因一致，已纳入上述权限回归测试。

## 一、阻断生产验收的问题

### P0-01 供应分配权限模块名错误，普通库存人员无法使用

- `shared/src/enums/modules.ts:1-16` 仅冻结 `procurement`、`inventory`、`delivery`、`supply_cost` 四个供应链模块。
- `api/src/modules/allocation/allocation.route.ts:47-62` 却校验不存在的 `supply_allocation` 模块。
- `api/src/middleware/session.ts:116-129` 按模块名精确查询，数据库约束也不允许写入该模块。

影响：管理员因全局绕过而可用，任何按方案授予 `inventory` 权限的普通账号都会被拒绝，合同缺口到供应分配的主链路被阻断。

### P0-02 采购价格和汇率绕过 `supply_cost:view` 泄露

- `api/src/modules/procurement/procurement.route.ts:36-52` 的采购列表、详情只要求 `procurement:view`。
- `api/src/db/repositories/procurement.repository.ts:155-193,247-262` 直接返回订单金额、明细单价、原币和汇率。
- `web/src/modules/procurement/PurchaseOrderListPage.vue:206-210`、`PurchaseOrderDetailPage.vue:279,329` 直接展示这些字段。

影响：只有采购查看权、没有成本查看权的账号仍可看到完整采购成本，违反“`supply_cost:view` 是采购价、汇率、分摊成本唯一读取闸门”的冻结规则。

### P0-03 高风险冲销和库存调整未限制为管理员

- `api/src/modules/returns-costs/returns-costs.route.ts:130-134` 的库存调整仅要求 `inventory:edit`。
- `api/src/modules/delivery/delivery.route.ts:82-87` 的交付冲销仅要求 `delivery:edit`。
- 项目已有 `requireAdmin`（`api/src/middleware/session.ts:95-104`），上述操作没有使用。

影响：普通模块编辑人员可执行盘盈盘亏、报废或交付冲销，直接改变库存及履约事实。

### P0-04 交付链路既有运行时错误，也缺少核心业务关系校验

- 批次库存真实字段为 `on_hand_quantity`（`migrations/0018_inventory_identity_ledger.sql:44`）；交付代码使用不存在的 `quantity_on_hand`（`api/src/db/repositories/delivery.repository.ts:535-546,904`），批次发货与冲销会直接 SQL 失败。
- 交付详情查询使用不存在的 `account.name`（`delivery.repository.ts:180,210`；真实列为 `display_name`），详情页无法正常读取。
- 创建交付时未校验合同状态、合同明细归属、产品匹配、供应占用、来源二选一、序列号数量必须为 1、目标设备是否属于同一合同明细（`delivery.repository.ts:226-282`）。
- 发货时没有库存来源也可继续把交付单改成已发货；找不到供应占用时也继续执行（`delivery.repository.ts:395-620`）。
- 签收没有校验明细属于当前交付单，也没有限制累计签收量不超过发货量（`delivery.repository.ts:658-756`）。

影响：可产生幽灵发货、跨合同串货、超额签收、错误设备绑定；批次模式主流程则直接不可用。

### P0-05 合同履约缺口算法在发货后重新放大，可导致重复采购或重复占用

- `api/src/db/repositories/allocation.repository.ts:101-108` 将 `deliveredQuantity` 永久写死为 0。
- 发货后供应占用转为 consumed，不再计入有效占用，于是已履约数量重新表现为缺口；新建分配又依赖这一错误缺口（`allocation.repository.ts:206-218`）。
- 首页查询把多条分配与多条交付直接联表聚合，存在多对多倍增；随后用 `max(allocated, fulfilled)` 代替应同时扣减二者，且忽略历史确认基线（`api/src/modules/supply-chain/supply-chain-dashboard.service.ts:13-46`）。

影响：同一合同数量发货后仍可被再次采购/占用；首页与合同详情会给出相互冲突的缺口和风险。

### P0-06 供应分配不验证货物身份与采购状态，且并发时可超卖

- `api/src/db/repositories/allocation.repository.ts:200-315` 未完整校验来源产品与合同产品一致、批次用途/品质/归属、采购单状态及来源字段与 `sourceType` 一致。
- 可用量检查与新增占用是分开的独立语句；批次和采购行在并发下都可能先后通过检查后重复锁定。
- 释放时用 `MAX(0, allocated - quantity)` 掩盖账实不一致（`allocation.repository.ts:333-343`）。

影响：可把错误型号、待检品、非销售用途库存或草稿/已取消采购行分给合同；并发时可形成负可用量或重复供应承诺。

### P0-07 采购收货缺幂等、关系校验和事务原子性

- 收货 DTO 要求 `idempotencyKey`，但 `createGoodsReceipt` 完全未使用它（`shared/src/schemas/procurement.ts:92-100`；`api/src/db/repositories/procurement.repository.ts:402-459`）。
- 未校验物流批次、采购明细是否属于当前采购单，也信任客户端提交的库存模式和质检状态。
- 采购单、收货单、明细、库存、流水和供应转换均以多次独立写入完成；任一步失败都可能留下半张单或半批库存（`procurement.repository.ts:80-146,402-765`）。
- 批次到货只处理第一条占用，且到货量小于该占用量时不做部分转换（`procurement.repository.ts:690-727`）。
- 采购关闭统计会把草稿收货明细计入累计到货量（`procurement.repository.ts:742-753`）。

影响：超时重试可重复收货；失败可留下库存与单据状态不一致；分批到货和关单数量可能错误。

### P0-08 销售退回、采购退货缺少单据关系和数量上限

- 销售退回可提交任意合同、交付明细和库存实物组合，未校验彼此关系及累计退回上限（`api/src/db/repositories/returns-costs.repository.ts:123-177`）。
- 销售退回只支持序列号库存，没有批次来源字段和批次数量回库实现（`returns-costs.repository.ts:199-224`）。
- 回库后未解除设备与库存实物绑定，也未同步设备生命周期。
- 采购退货只按在手量判断，没有扣除已占用数量，可退掉已承诺给合同的库存（`returns-costs.repository.ts:408-490`）。
- 批次扣减受并发影响为 0 行时，代码仍可记录流水并把退货单标记为已发出（`returns-costs.repository.ts:496-575`）。

影响：退回/退货会破坏合同、设备、库存和供应占用之间的可追溯关系。

## 二、重要业务偏差

### P1-01 成本列表存在必现 SQL 错误，成本金额也未由服务端折算

- `returns-costs.repository.ts:910` 查询不存在的 `purchase_order.po_no`（实际为 `order_no`），费用列表会失败。
- `returns-costs.repository.ts:603,779` 同样查询不存在的 `account.name`。
- 费用登记允许客户端独立提交原币金额、汇率与人民币金额，服务端不重算，三者可以互相矛盾（`shared/src/schemas/returns-costs.ts:121-132`；`returns-costs.repository.ts:926-950`）。
- 新成本版本先废止旧确认版本，再分步写入新版本和分摊项；中途失败会失去当前有效版本（`returns-costs.repository.ts:956-1028`）。

### P1-02 旧发货来源没有完成一次性切换

- 迁移 0021 已把旧 `contract_shipment` 复制为 `delivery_order`。
- 合同列表/详情和 Cron 仍同时读取两套来源（`api/src/db/repositories/contract.repository.ts:209-218,276-316`；`api/src/jobs/cron-dispatcher.ts:14-18`）。

影响：历史发货会重复展示/重复计数；新交付冲销后旧记录仍可能被逾期任务继续采用。

### P1-03 外币采购界面不符合受控币种和精度规则

- 创建采购单对所有币种都按两位小数乘 100，并把汇率固定为 1（`web/src/modules/procurement/PurchaseOrderListPage.vue:108-122`）。
- JPY 等零小数币种金额错误；USD/EUR 等不能录入真实汇率。
- 下拉只列出 7 种币种，遗漏已冻结字典中的 AUD、CAD、SGD（`PurchaseOrderListPage.vue:254-263`）。

### P1-04 `creates_customer_asset` 没有接入合同签署

- 产品字段只在产品 CRUD 中读写。
- 合同签署仍要求所有产品行都有最终用户，并为每一行生成设备占位，未判断 `creates_customer_asset`（`api/src/modules/contract/contract.service.ts:1179-1208,1326-1368`）。

影响：服务类或不应形成设备的合同明细仍会生成虚假设备占位。

### P1-05 首页权限隔离、聚合和跳转不完整

- 仪表盘接口有 `contract:view` 即可访问全部供应链模块统计；有任一供应链查看权时也会返回其他模块卡片数据（`api/src/modules/supply-chain/supply-chain-dashboard.route.ts:16-53`）。
- 没有成本权限时把字段返回为 0，而不是省略/未知，违反“未知不得伪装为零”。
- 风险链接指向不存在的 `/procurement/orders` 和 `/inventory/items`（`supply-chain-dashboard.service.ts:149,161`）。

### P1-06 计划中的关键业务动作接口缺失

实现中缺少已冻结的采购变更、收货冲销、供应重分配、交付备货等动作路由；当前采购路由仅有下单、取消、关闭、物流、收货和确认，供应分配仅有新增/释放，交付没有 ready 动作。

## 三、期初库存实现偏差

- 系统同时保留 `/inventory/initial-stock-in` 与 `/inventory/opening-balances` 两条入口，前者绕过草稿—确认流程且不实现幂等。
- `confirmOpeningBalance` 只创建批次库存；序列号模式会直接把期初单标记为已确认但不生成实物（`returns-costs.repository.ts:836-881`）。
- 缺失单位成本被确认成 0，币种也仍为自由文本。

用户已确认本阶段不以期初盘点资料为开工阻塞；这不影响接口自身仍需保证“不造假、不丢事实”。

## 四、整改后验证记录

- `pnpm typecheck`：2026-09-13 复核通过。
- `pnpm test -- --run`：36 个测试文件、155 个用例通过。
- `pnpm test:integration -- --run`：51 个测试文件、281 个用例通过。
- `pnpm build`：整改后通过。
- `pnpm lint`：未通过，共 187 个错误、8 个警告；主要为供应链既有实现中的显式 `any`，另有少量未使用变量和空 `catch`，未在本次简单业务复核中扩大为全量类型治理。
- `git diff --check`：无空白错误；仅有工作区既有的 LF/CRLF 转换提示。
- 当前分支：`feat/supply-chain`；整改尚未提交，未部署生产或 Preview 环境。

整改新增/强化了非管理员模块权限、`supply_cost:view` 字段级脱敏、批次发货、交付详情读取、跨合同/跨单据 ID、无库存来源发货、累计超签收、发货后缺口、并发占用、收货重试幂等、失败回滚、批次销售退回、真实外币精度、旧发货单源读取及关键动作状态守卫等测试。

## 五、原建议修复顺序（已执行）

1. 先冻结新增供应链功能的生产发布，优先修复权限名、成本泄露和管理员专属动作。
2. 把交付、收货、供应分配、退回/退货的关系校验和数量守卫集中到 service/repository 单一业务规则，并以 D1 原子 batch/guarded write 实现。
3. 修正履约缺口唯一计算源，接入已交付净额、历史确认基线和有效占用；首页只复用这一口径。
4. 修复批次列名、账号/采购单列名等运行时错误，完成旧发货单源切换。
5. 补齐真实角色、失败注入、并发和跨单据负向测试后，再做 Preview 全链路验收。
