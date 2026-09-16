# 上线前修复计划（2026-09-16）

> 本计划覆盖「把 `feat/supply-chain` 工作区上线到正式生产环境」之前必须完成的修复与数据操作。
> 决策依据见项目根目录 `对话精华.md` 的「上线前修复决策（2026-09-16 用户裁定，最终版）」。
> **本计划本身不含代码改动**；经用户确认后再逐项实施。

## 实施状态（2026-09-16 更新）

- **已完成（代码，未提交、未部署）**：Phase 1（应收口径全链路回退 + 删除 `0025`）、Phase 2（合同明细强制挂产品）、Phase 3（补挂产品接口与入口）、Phase 4（售后费用类型回退）、项 C（快速建品补「非库存品」、统一合同两个建品入口）。
- **验证**：`pnpm typecheck` 全绿；单测 152 例全绿；集成测试 51 文件 / 287 例全绿；本地 `pnpm dev` + 浏览器完成端到端验收（建品 → 选品建合同 → 签署 → 补挂产品 → 应收数字核对）。
- **待办**：Phase 5.1 产品库存方式清单待用户核定（**并需一并确认哪些产品要把「合同设备台账」改为否**，详见 `对话精华.md` 同日条目）；Phase 5.2 发货补录语句待用户过目 + Preview 演练；Phase 6 提交、Preview 验收、`pnpm ship:prod`、上线后建账与开权限。

## 0. 前提与已确认事实

- 生产当前运行旧基线（2026-09-12 版本 + 两个未入库热修复）；生产 D1 已应用到 `0023`。
- 待上线的是**工作区**（54 个已改文件 + 7 个未追踪文件，含 `migrations/0026`、`0027`）。
- 结构比对已核实：代码定义的 57 张表在生产**全部存在**；仅缺 `inventory_item.inbound_date` 与 `inventory_opening_balance.inbound_date` 两个列，由 `0026`/`0027` 在上线时补齐，相关表生产均为 0 行。
- 部署链路 `pnpm ship:prod` = `typecheck` → `db:migrate:prod` → `build` + `deploy`；**不携带 Preview 任何数据**（两库独立，链路无 seed 步骤）。
- 权限授予入口**已存在**：系统管理 → 账号管理 → 行内「权限」按钮 → 弹窗按全部 13 个模块渲染（含采购管理 / 库存管理 / 发货记录），查看/编辑/归档三段开关可保存。

## 1. 修复项总览

| 项 | 类型 | 影响面 | 前置条件 |
|---|---|---|---|
| A 应收口径回退到合同金额 | 代码 + 删除迁移 | 合同、回款、应收台账、首页/工作台、客户 360、逾期提醒 | 无 |
| B 合同明细强制挂产品 | 代码 | 合同新建 / 编辑 / 签署 | 依赖 F 完成 |
| C 快速建品弹窗补「非库存品」 | 代码 | 合同页现场新建产品 | 无 |
| D 补挂产品能力 | 代码（新增） | 17 张已签合同、20 条明细 | 无 |
| E 售后费用类型回退 | 代码 | 售后结案 | 无 |
| F 产品库存方式批量配置 | **数据** | 53 个产品 | 用户核定清单 |
| G 发货记录补录 | **数据** | 3 条（1 条实质损失） | 已授权 |
| H 权限开通 | **操作** | 非管理员账号 | 上线后 |

---

## 2. Phase 1 — 应收口径回退到「合同金额」（项 A）

**目标**：合同列表/应收台账/合同详情/首页/工作台/客户 360/月度签约统计/逾期提醒，全部按 `contract.amount_cents` 计算；`实际合同额` 字段与其独立查看权限保留，但不再驱动任何回款判断。

**改动**

1. 统一业务不变量
   - 应收目标、回款计划合计、未收、回款进度、超收上限、合同结清、逾期提醒与月度签约统计统一使用 `contract.amount_cents`。
   - `actual_amount_cents` 继续保留、可独立编辑、独立审计并按 `canViewActualAmount` 脱敏，但仅作为信息字段；修改它**不得再调整回款计划，也不得再参与签署、登记到款、完成或逾期判断**。
   - 创建合同时仍可默认令 `actual_amount_cents = amount_cents`；这只是初始值，不构成后续回款联动。
2. `api/src/lib/payment-sql.ts`
   - `CONTRACT_RECEIVABLE_TARGET_SQL`：`'c.actual_amount_cents'` → `'c.amount_cents'`。
   - `contractReceivableTargetCents()` 的参数类型与返回值同步改为 `amount_cents`，所有调用者必须通过该 helper 或同一 SQL 常量读取应收目标，避免再次形成双口径。
3. `api/src/db/repositories/contract.repository.ts`
   - 合同逾期筛选、应收台账的未收筛选/排序/状态/汇总、签约月统计继续复用 `CONTRACT_RECEIVABLE_TARGET_SQL`，随常量自动回到合同金额。
   - `contractSummary()` 中仍直接 `SUM(actual_amount_cents)` 的年度签约统计改为 `SUM(amount_cents)`；前端文案同步恢复为「本年已签合同金额」。
4. `api/src/modules/contract/contract.service.ts`
   - 合同详情 `outstandingCents`、完成检查、应收列表、合同列表 `receivedPct` 全部按 `amount_cents`。
   - 签署前的回款计划合计校验及 batch 内最终守卫改为与 `amount_cents` 比较；删除「实际合同额必须大于 0 才可签署」这一回款联动校验，合同金额大于 0 的既有签署校验保留。
   - 合同完成判定改为有效到款达到 `amount_cents`，提示文案恢复为「合同金额」。
   - 从实际合同额编辑链路中删除以下旧联动：自动计算末期计划新金额、改写末期回款计划、实际合同额不得低于合同有效实收/末期已收的守卫，以及相应审计附加字段。真实多人并发的合同 `row_version` 守卫继续保留。
5. `api/src/modules/contract/payment.service.ts`
   - 默认回款计划、草稿计划全量替换、签署后期次取消/恢复的合计校验统一使用合同金额。
   - `assertSignedPlanTotal()` 的 SQL 从 `c.actual_amount_cents` 改为 `c.amount_cents`。
   - 登记到款时查询 `c.amount_cents`，合同级超收上限按合同金额；单期超收上限仍按该期计划金额。
   - 所有相关注释和提示由「实际合同额」恢复为「合同金额」。
6. `api/src/jobs/cron-dispatcher.ts`
   - 逾期提醒的候选查询与已有通知复核查询都读取 `amount_cents`，比较有效实收是否低于合同金额。
7. `api/src/modules/contract/contract.route.ts` 与 `contract-redaction.ts`
   - 应收台账 `outstandingOnly` 与未收排序的权限 gate 由 `access.actualAmount` 改回 `access.amount`。
   - `outstandingCents`、`receivedPct`（未收 / 回款进度）的脱敏 gate 由 `access.actualAmount` 改回 `access.amount`。
   - `redactInstallmentAmounts()` 同上（期次金额与未收均派生自应收基准）。
   - 应收汇总中的签约额、待收、状态分组和账期金额改回 `access.amount`；有效实收仍要求 `access.paymentStatus`。
   - `actualAmountCents` 字段自身**仍按 `access.actualAmount` 脱敏**（字段权限保留）。
   - 依据：旧版即把 `outstandingCents` 与 `amountCents` 同受 `access.amount` 控制；若不回退，无合同金额权限的角色可通过「未收 = 合同金额 − 到款」反推合同金额。
8. 前端完整回退
   - `ContractDetailPage.vue`：可登记到款判断、可选期次过滤和付款区传入金额改回 `canViewAmount` / `detail.amountCents`；实际合同额仍在基本信息区独立展示和编辑。
   - `ContractsPage.vue`、`ContractSummaryCards.vue`：回款进度与未收卡片改回 `canViewAmount`；实际合同额列仍按独立权限展示。
   - `PaymentsLedgerPage.vue`：未收筛选、应收图表、待收卡片、状态与未收列改回 `canViewAmount`；CSV **同时保留合同金额、实际合同额两列**，未收列只在有合同金额权限时导出。
   - `ContractPaymentSection.vue`：付款摘要文案与传值恢复为「合同金额」。
9. 设计基线与测试同步
   - 更新 `docs/superpowers/specs/2026-08-24-crm-design.md`、`docs/architecture/2026-08-24-system-architecture.md`、`docs/architecture/2026-08-24-physical-data-model.md` 与 `docs/implementation/slice-03-contract-payment-task-pack.md`，删除「实际合同额驱动回款」的过时规则，避免实现与设计权威再次冲突。
   - 反向检查提交 `e7fe9ad` 中所有由合同金额切到实际合同额的回款语义改动；保留实际合同额字段、编辑接口、审计和独立权限本身。
10. **删除 `migrations/0025_actual_amount_receivable_plan.sql`**（该语句会把末期回款计划对齐到实际合同额，会改写 2 张生产合同）。生产从未应用此迁移，删除后永久不会生效；Preview 已应用（测试数据，保留记录不受影响）。

**验证**

- `pnpm typecheck`、单测、合同/回款/权限/看板/客户 360 定向集成测试、`slice03-payment`、`slice03-journeys`。
- 新增差异合同回归用例（`amount_cents !== actual_amount_cents`），至少覆盖：列表进度、应收筛选/排序/汇总、计划保存、签署、期次取消/恢复、登记到款、实际合同额独立编辑不改计划、完成判定、逾期提醒与权限脱敏。
- 生产实测：上线**前后应收台账的「应收合计 / 待收款总额 / 待收款份数」三个数字应完全不变**（当前为 ¥1,711,214.80 / ¥285,782.00 / 28 份）。

---

## 3. Phase 2 — 合同明细强制从产品库选（项 B）

**目标**：合同明细每一行都必须关联产品库产品，且该产品已配置库存方式；不再允许手打品牌型号。

**改动**

1. `shared/src/schemas/contract.ts`：明细项的 `productId` 由 `nullable().optional()` 改为**必填**。
2. `api/src/modules/contract/contract.service.ts`：`replaceItems` / 创建 / 签署前的明细校验中，逐行要求
   - `productId` 存在；
   - 产品 `is_active = 1`；
   - `inventory_mode` 已配置（取值属于 `serial` / `batch` / `none`，即非空即算已配）。
   错误提示需给出可操作指引（「请从产品目录选择产品；产品库没有的型号请先点『新建产品』建档」）。
3. 前端 `ContractProductSection.vue`（合同详情产品区）与 `ContractsPage.vue`（新建合同抽屉）：产品选择改为必选；品牌 / 型号 / 名称由所选产品带出（或保持快照但不可编辑），不再允许自由文本。

**验证**

- 草稿合同可正常保存；未选产品时给出中文提示；`sc01`、`sc03-*`、`closed-loop` 集成测试。
- 生产现有 2 张草稿合同的明细**均已挂产品**（已核实），上线不会立刻卡住录单。

---

## 4. Phase 3 — 快速建品支持「非库存品」（项 C）

**目标**：合同录单现场新建培训费、运费、服务等条目时，可以明确建成 `inventory_mode = 'none'` 的产品；该类产品可被合同明细选择，但不进入采购、库存、供应分配、发货和客户设备台账。

**改动**

1. `web/src/components/ProductQuickCreateDialog.vue`
   - 库存管理方式增加「非库存品」选项（`none`）。
   - 选择 `none` 时自动将 `createsCustomerAsset` 设为 `false` 并禁用设备台账开关；切回 `serial` / `batch` 后允许用户重新选择是否生成客户设备。
2. `web/src/modules/contract/ContractsPage.vue`
   - 删除页面内重复维护、且不会填写库存模式的简化版快速建品弹窗与提交逻辑。
   - 新建合同和合同详情统一复用 `ProductQuickCreateDialog.vue`，确保库存模式、设备生成规则和错误提示只有一套实现。
3. `api/src/modules/catalog/product.service.ts`
   - 服务端强校验 `inventory_mode = 'none'` 时 `creates_customer_asset` 必须为 `false`，防止绕过前端创建「非库存却生成设备」的矛盾产品。
   - 保留 `serial` / `batch` 产品按业务需要决定是否生成客户设备的能力。
4. `api/src/db/repositories/allocation.repository.ts` 与 `web/src/modules/contract/components/ContractSupplySection.vue`
   - 区分 `inventory_mode IS NULL`（待配置）与 `inventory_mode = 'none'`（已配置但无需供应履约），不能继续把两者都显示成「待配置」。
   - `none` 明细不计算采购/现货缺口、不显示分配操作、不进入发货候选；供应分配与交付的服务端守卫继续只接受 `serial` / `batch`。
5. 合同选品候选只展示启用且 `inventory_mode` 已配置的产品；`none` 属于已配置，可正常选入合同，并在选择器中标注「非库存品」。

**验证**

- 两个合同入口（新建合同、合同详情草稿编辑）都能快速创建并立即选用 `serial`、`batch`、`none` 产品。
- `none` 产品保存后 `createsCustomerAsset=false`，签署合同不生成设备占位，不进入采购/期初/分配/发货候选；直接 API 提交 `none + createsCustomerAsset=true` 被明确拒绝。
- 删除重复弹窗后，不保留第二套库存模式默认值或产品创建规则。

---

## 5. Phase 4 — 新增「补挂产品」能力（项 D）

**目标**：让 17 张已签合同里那 20 条手打明细补上产品关联，恢复可锁库存、可发货。

**改动**

1. 新增接口（建议 `POST /contracts/:id/items/:itemId/link-product`，body：`productId`、`rowVersion`）
   - 权限：**合同编辑权**（用户已确认非管理员亦可用）。
   - 校验：合同状态属于「已签署 / 执行中」；该行当前 `product_id` 为空；目标产品存在、启用、已配置库存方式。
   - **只更新 `product_id`**，不得修改数量、单价、金额；`brand/model/description` 快照保持原样（合同文本以签署时约定为准）。
   - 写审计日志；沿用 `row_version` 乐观锁。
2. 前端合同详情产品区：对 `product_id` 为空的行显示「补挂产品」选择控件。
3. 配套：15 条耗材明细需先按「批次管理」新建产品（与 7.1 数据准备一并做）。

**验证**

- 新增集成测试：已签合同补挂成功 / 未签合同走正常编辑 / 试图改数量或单价被拒 / 无合同编辑权被拒 / 产品未配库存方式被拒。
- 生产上线后人工抽查 2～3 张合同补挂并确认可锁定现货。

---

## 6. Phase 5 — 售后费用类型回退（项 E）

**目标**：恢复旧行为——结案时若费用类型为「未决定」，自动按「免费服务」处理；将来需要收费再单独设计。

**改动**

- `api/src/modules/service/service-case.service.ts`
  - 移除新增的 `SERVICE_CHARGE_UNDECIDED` 抛错；
  - 移除 `charge_type === 'paid' && actual_fee_cents IS NULL` 抛错（界面上没有可设置 `paid` 的入口，该分支实际不可达，一并回退避免留半成品逻辑）；
  - 恢复 `chargeType = current.charge_type === 'undecided' ? 'free_service' : current.charge_type` 并随结案写回。

**关于历史「未决定」售后单**

- 生产共有 10 张 `undecided`，其中 5 张已归档；当前实际可办理的是 5 张未归档新工单。
- **代码回退后，未归档工单结案时会自动按「免费服务」处理，与用户要求的“按免费服务收口”效果一致，无需单独改数据。** 已归档工单不主动改写；将来若恢复后再结案，同样会按免费服务处理。
- 若希望字段值也立即变成「免费服务」（便于将来统计），可另跑一条数据语句——默认**不做**，待用户决定。

**验证**

- 售后结案集成测试；Preview 上手工结一张单走通「标记完成 → 已解决 → 结案」。

---

## 7. Phase 6 — 数据操作（非代码）

### 7.1 产品库存方式批量配置（项 F）

- 现状：生产 53 个产品的 `inventory_mode` 全部为空。
- 步骤：
  1. 我出一版建议清单：仪器设备类 → `serial`（序列号管理）；试剂/耗材类 → `batch`（数量批次）；服务/虚拟类 → `none`（非库存品）。
  2. **交用户逐项核定。**
  3. Preview 演练 → 用户确认 → 对生产执行一条 UPDATE。
  4. 按 Preview 先例写入 `product.update` 审计记录。
- **时机：必须在 Phase 2 生效之前完成**（否则录单会被「产品未配库存方式」拦住）。建议放在部署前执行——旧版本不读该列，写入无副作用。
- 反向：留存变更前的原值，可随时回退。

### 7.2 发货记录补录（项 G）

- 对象：`contract_shipment` 中未被 `delivery_order.legacy_shipment_id` 映射的 3 条（id 137 / 138 / 139，均 2026-09-15 创建；其中 id 139 属执行中合同 `RD000000000`，是唯一致损的一条）。
- 做法：按 `0021` 同一映射规则插入 `delivery_order`（`delivery_no = 'DO-LEGACY-' || id`、`status` 依据 `shipped_at`、`legacy_shipment_id` 回填），保留原始归档状态。
- 流程：先出语句给用户过目 → Preview 演练 → 生产执行 → 执行前后各查一次对比。
- **时机：尽量贴近部署执行。** 只要生产仍跑旧版本，期间新录的发货仍会漏——建议部署当天先补录、再部署（或部署后立刻补录），把窗口压到最小。

---

## 8. Phase 7 — 上线顺序、验证与回滚

### 8.1 顺序

1. 完成 Phase 1～5 代码修复；`pnpm typecheck` + 单测 + 定向集成测试全绿。
2. 提交全部工作区改动（**务必包含 `migrations/0026`、`0027`**；`0025` 已删除）。
3. 生产备份：确认 D1 Time Travel 可用，并手动导出一份完整 SQL 留存。
4. 执行 7.1（产品库存方式）与 7.2（发货记录补录）。
5. `pnpm ship:prod`（迁移 `0024` / `0026` / `0027` → 部署）。
6. 上线后立即冒烟：`/api/v1/health`、登录、合同列表与详情、应收台账数字、售后结案、发货弹窗、产品页、账号权限弹窗。
7. 用户组织建账：进「期初建账」录入在手仪器真实序列号 → 在合同上锁定现货 → 恢复发货。
8. 管理员开通权限（见 8.4）。

### 8.2 自动化验证清单

- `pnpm typecheck`（shared / web / api / backup-worker）
- `pnpm test`（35 套单测）
- 定向集成测试：`closed-loop`、`sc01`、`sc02`、`sc03-*`、`sc04`、`sc06`、`slice03-payment`、`slice03-journeys`，以及合同 / 回款 / 权限 / 看板 / 客户 360
- Preview 手工验收：合同新建→签署→完成、应收台账、售后结案、发货弹窗提示、产品页新建、账号权限弹窗保存

### 8.3 回滚

- **代码**：`wrangler versions rollback` 回上一版本。已核实旧基线**不引用**任何被删表，结构变更后回滚不会 500。
- **迁移**：`0024` 不可逆（删除的 13 张表生产全为 0 行，无数据损失）；`0026`/`0027` 为重建表，如需回退须手写反向脚本。
- **数据**：7.1 / 7.2 均保留原值可反向；D1 Time Travel 可做时间点恢复。

### 8.4 上线后给业务的操作

- 期初建账录入仪器序列号（需确人、确范围）。
- 开通权限：建议先给「商务专员（常立英）」开 **发货记录**（查看 + 编辑）；其余按需。
- 录单习惯变更通知：合同明细必须先建产品再选，产品库没有的型号点「新建产品」现场建档。

---

## 9. 本期不做 / 遗留项

- **「已交付 0」不处理**：新版「供应保障」面板的「已交付」只认新版发货明细，历史 136 条发货无明细，故对 12 张老合同、13 条明细会显示「已交付 0、未落实缺口 = 全额」。历史未记录台数、无法回算，默认暂不处理（可在面板加一行说明，待定）。
- `account_permission` 的 module CHECK 仍允许已废弃的 `supply_cost`（无害残留）。
- 历史发货记录在新版无明细，因此「登记签收 / 确认备货」不适用于历史数据。
- 代码健康度整改（此前进出过生产的批次）仍包含在本次上线内容中，其回滚原因当时未记录在案——**上线前需用户确认该批改动可接受**。

## 10. 主要风险

1. **建账空窗期**：上线到建账完成之间发货功能不可用，需挑近期无发货的时点上线。
2. **前置顺序**：7.1（产品库存方式）必须先于 Phase 2 生效，否则录单被拦。
3. **强制挂产品的过渡摩擦**：同事需从「手打型号」改为「先建产品再选」，约 10 个缺失型号需补建。
4. **补挂产品涉及已签合同**：接口必须严格限制为「只补关联、不改金额」，并留审计。
5. **发货补录的窗口**：部署前后仍需补录一次，避免窗口期内新发货继续漏搬。
