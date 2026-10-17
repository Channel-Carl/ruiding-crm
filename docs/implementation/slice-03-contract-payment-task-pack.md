# 切片 3 实施任务包：合同、合同方、产品明细与回款

- 日期：2026-08-24
- 状态：可交给编码 AI 实施
- 前置条件：切片 1、2 全部验收通过
- 权限模块：`contract`（合同）与 `payment`（回款）独立；合同额、实际合同额、合同甲方、回款状态另设合同字段开关

## 1. 切片目标

交付从已形成商机到合同签署、履约、分期和部分回款的闭环。系统不是电子合同或财务总账：不上传文件、不开发票、不记会计凭证；但必须保证合同参与方、产品快照、金额、回款计划和实际回款可审计、可追溯、不能静默改写。

## 2. 固定业务口径

### 2026-10-15 已批准的操作记录与撤销增量

按[执行交接](2026-10-15-audit-log-execution-handoff.md)先完成 R00～R13，再交付 U01。合同正向完成及其审计必须同批，事务内重验有效实收结清/管理员提前完成及版本，记录真实前后版本与 COALESCE 后说明。普通完成不增加全部发货或验收条件。

U01 仅管理员从 contract.complete/contract.complete_override 来源日志将未归档新合同 completed→performing，仅改状态、updated_at、row_version。保留原完成说明、资金、发货、库存、设备及明细。固定启用边界排除历史合同；校验当前完成轮次、来源未处理、真实有效后续均已撤和最新版本。合法撤销的版本增长不能永久误拦；不能仅凭最新 complete 或当前 completed 放行。成功追加来源关联及原因，原日志不变；同来源最多一次实际撤销，相同键/输入重试返回原结果及当前状态，同键异内容拒绝。接口及 A01～A16/分支依赖/新轮次验收按交接和总计划执行，不开放 U02 资金规则变化。

### 2.1 合同编号

- 合同号为 `RD` + `YYMMDD` + 3 位当日序号，如 `RD260824001`。
- 日期取服务端 Asia/Shanghai 业务日期，序号每日从 001 开始，最大 999。
- 编号在创建合同成功时分配；删除/失败不回收，允许有断号，不允许重复。
- `business_number_counter` UPSERT 和 contract INSERT 必须放在同一 D1 `batch()`，编号在 SQL 中读取计数器并拼接，不能先读后写。
- 并发与重试测试至少创建同一天 50 份合同，断言唯一且严格单调；超过 999 返回确定错误码。

### 2.2 金额

- 所有金额为整数分；禁止浮点计算。
- `actual_amount_cents` 记录实际合同额；创建时默认等于合同金额，历史数据迁移时按合同金额回填，可独立编辑并审计。`amount_cents` 继续用于产品明细与签署金额校验；回款计划、应收、未收、回款进度、结清和逾期以 `actual_amount_cents` 为准。
- 合同明细行金额必须等于数量 × 折后单价。
- 当前业务口径：合同方均可选；仅当已有产品明细时，签署前必须有最终用户，以便生成设备台账。销售方固定为瑞顶，不在每份合同中重复维护。
- 0 元合同可保存草稿，但 V1 不允许签署；如业务未来需要赠送合同，走设计变更。
- 合同签署后，合同方快照和产品快照是历史事实；机构/产品主数据变化不反向覆盖。

### 2.3 回款口径

- 期次状态查询时动态计算，不在表中存状态：未到期、待回款、部分回款、已结清、逾期。
- 有效实收为未作废且不存在有效冲正的原始回款之和；冲正记录本身不计实收。
- 单次回款和累计有效实收不得超过期次金额。
- 已登记回款不允许直接改金额或删除；错误记录使用冲正，且冲正与原记录同一期、同额、只允许一次有效冲正。
- 作废用于撤销尚未作为真实资金事实的误录，必须写原因并审计；已有冲正关系的记录不能再作废。

### 2.4 合同与商机联动

- 一份合同可关联多个商机，一个商机也可因补充合同被多份合同关联。
- 签署动作接收 `markLinkedOpportunitiesWon` 布尔选择，默认 true；只有 open/on_hold 商机可批量成交，已经 lost 的商机不能静默改为 won。
- 若选择联动，合同签署、商机成交、阶段/状态历史和审计必须同批成功或失败；成交日期使用合同签署日期。
- 不选择联动时返回 warning，详情显示仍有非成交关联商机。

## 3. 子任务 3A：数据库、编号器与共享类型

### 3.1 migration

新增 `0003_slice_03_contract_payment.sql`，严格按物理模型顺序创建：

1. `business_number_counter`；
2. `contract`；
3. `contract_opportunity`；
4. `contract_party`；
5. `contract_item`；
6. `payment_installment`；
7. `payment_receipt`。

不得把计算状态、累计回款或未收金额冗余为新列。不得以数据库 trigger 代替 service 状态机和审计。

### 3.2 shared 与金额工具

- 共享合同、合同方角色、保修起算规则、回款方式、合同状态和期次计算状态枚举。
- 提供只接受整数分的金额 schema 和安全求和/乘法工具；检查 `Number.isSafeInteger`、非负/正数和溢出。
- 合同详情 DTO 同时返回 `itemTotalCents`、`plannedTotalCents`、`receivedTotalCents`、`outstandingCents`、校验差异和 warnings，但数据库不落这些派生值。
- 编号器为独立 service/repository 接口，禁止 route 拼 SQL。

### 3.3 3A 验收

- 3A01：空库 0001–0003 和从切片 2 增量升级均成功，外键检查无结果。
- 3A02：七张表、约束、索引与物理模型一致。
- 3A03：SQL CHECK 拒绝非法合同号、负金额、0 数量、错误行金额和不完整作废字段。
- 3A04：50 路并发编号无重复；日期切换后从 001 开始；999 上限可预测失败。
- 3A05：编号和合同插入故障注入后不存在只增计数器却无合同的半成状态。
- 3A06：shared、Drizzle、migration 枚举一致性测试通过。

## 4. 子任务 3B：合同主体、明细与状态机

### 4.1 API

- `GET /api/v1/contracts`
- `POST /api/v1/contracts`
- `GET /api/v1/contracts/:id`
- `PATCH /api/v1/contracts/:id`
- `POST /api/v1/contracts/:id/archive`
- `POST /api/v1/contracts/:id/restore`
- `PUT /api/v1/contracts/:id/opportunities`
- `PUT /api/v1/contracts/:id/parties`
- `PUT /api/v1/contracts/:id/items`
- `POST /api/v1/contracts/:id/sign`
- `POST /api/v1/contracts/:id/start-performance`
- `POST /api/v1/contracts/:id/complete`
- `POST /api/v1/contracts/:id/cancel`

列表筛选：合同号/标题 q、合同方、最终用户、负责人、状态、签约日期区间、金额区间、是否存在逾期、是否归档。默认 `sign_date DESC NULLS LAST, id DESC`，排序白名单。

### 4.2 草稿编辑

- 创建合同只接受 title、amount、owner、可选条款/需求和初始关联；contract_no 由服务端生成，不接受客户端指定。
- 草稿可替换商机、合同方、明细和回款计划；替换均使用 D1 batch、校验重复 seq/role 和版本。
- 合同方保存 `name_snapshot/address_snapshot/contact_snapshot`；默认从机构/联系人带出但允许用户在签署前修正快照。
- 合同明细默认从商机产品带出，但必须由用户确认品牌、型号、描述、数量、折后单价、保修月数和起算规则。
- `specified` 保修起算必须有日期，其他规则不得偷偷保存 specified 日期。

### 4.3 状态机

合法主路径：`draft → signed → performing → completed`；非 completed 可按规则进入 cancelled。

- sign：校验全部金额和合同方，设置 sign_date；可设置 effective_date；联动商机；锁定历史快照。
- start-performance：仅 signed → performing。
- complete：仅 performing → completed，completion_note 必填；本切片至少要求回款全部结清。确需提前完成时仅管理员可传显式 override 并填写原因、记录审计；切片 4 接入设备后还要同时校验应验收设备均已验收。
- cancel：draft/signed/performing → cancelled，原因必填；已有有效回款时默认拒绝，管理员经明确 `forceWithOutstandingFinancialRecords` 和二次原因才可取消，不能改写回款。
- signed 后普通 PATCH 只允许负责人、履约/验收要求和备注类非财务字段；金额、合同方、产品、回款计划的修改走专用受控动作并要求原因、contract.edit 权限和审计前后值。
- completed/cancelled 禁止普通编辑和归档；恢复业务需设计变更，不能把 status 当软删除。

### 4.4 前端

- 合同列表显示编号、购买方、最终用户、金额、已收/未收、签约日、负责人和状态。
- 新建/编辑采用分步表单：基础信息 → 关联商机 → 合同方 → 明细 → 回款计划 → 校验确认。
- 签署确认页明确展示金额差异、存在产品明细时缺失的最终用户和联动商机选择，校验不通过不可点击签署。
- 详情页展示不可变快照、状态时间线、回款概览和未来设备生成入口占位（切片 4 启用）。
- 金额输入支持元的用户体验，但提交前精确转换为整数分；禁止浮点误差。

### 4.5 3B 验收

- 3B01：合同号只由服务端生成，并发创建无重复。
- 3B02：多商机关联、多角色合同方、明细替换规则及唯一约束准确。
- 3B03：签署前的合同/明细/计划三方金额和必需合同方校验完整。
- 3B04：签署联动商机时故障注入全成全败，lost 商机不会被静默覆盖。
- 3B05：所有状态合法路径通过，非法跨级/终态编辑返回确定 409。
- 3B06：签署后主数据变化不影响合同方和产品快照。
- 3B07：取消含有效回款合同时权限、显式确认、原因和审计准确。
- 3B08：合同 read/edit/archive 权限服务端覆盖所有主/子资源 API。
- 3B09：rowVersion 冲突不会部分替换合同子表。
- 3B10：分步表单刷新和返回不会静默丢失已保存草稿。

## 5. 子任务 3C：回款计划、部分回款、作废与冲正

### 5.1 API

- `GET /api/v1/contracts/:contractId/payment-installments`
- `POST /api/v1/contracts/:contractId/payment-installments`
- `PATCH /api/v1/payment-installments/:id`
- `POST /api/v1/payment-installments/:id/cancel`
- `POST /api/v1/payment-installments/:id/restore`：仅无回款且合同允许编辑时。
- `GET /api/v1/payment-installments/:id/receipts`
- `POST /api/v1/payment-installments/:id/receipts`
- `POST /api/v1/payment-receipts/:id/void`
- `POST /api/v1/payment-receipts/:id/reverse`
- `GET /api/v1/payments/ledger`
- `GET /api/v1/payments/overdue`

ledger 筛选至少支持合同号、合同方、负责人、期次状态、到期区间、实收日期区间；分页返回合同/期次/应收/有效实收/未收/状态，不得 N+1 查询。

### 5.2 规则

- 草稿合同可正常编辑计划；签署后新增/调整/取消计划必须有原因，调整后未取消计划总额仍必须等于实际合同额。
- 有任何回款的期次禁止修改 seq、金额和合同归属；可调整未来到期日，但需 reason 和审计。
- 登记回款使用 D1 batch：版本/状态检查、累计有效实收校验、insert、audit；并发登记不得超收。
- received_date 可早于录入日，但不能是明显未来日期；允许最大未来容差 0 天，以 Asia/Shanghai 业务日校验。
- reverse 创建一条 `reversal_of_receipt_id` 指向原记录且等额的新记录；原记录保留。重复冲正返回 409。
- void 设置 void 三字段，不删除。按 2026-10-17 用户批准的撤销扩展计划 V1.1，冲正记录不能再次冲正或作废；原始到款存在有效冲正时也不能作废。合同已完成、已取消或已归档时，作废/冲正均拒绝，需先通过已支持的业务动作恢复可修改状态。
- 期次状态：有效实收 >= 应收为 paid；0 < 实收 < 应收为 partial；0 实收且 due_date < 今日为 overdue；0 实收且 due_date = 今日为 due；未来为 upcoming。中文显示可为已结清/部分回款/逾期/待回款/未到期。
- 合同汇总只统计未取消期次和有效实收；任何写入后重新查询派生结果，不维护缓存列。

### 5.3 前端

- 合同详情内维护计划和登记回款；回款操作展示本期应收、已收、可登记上限。
- 应收货款页近十二个月组合图同时保留两种口径：浅色柱为该签约月的实际合同额，深色覆盖部分为这些合同截至当前的累计有效实收；后续月份到账仍回填原签约月。折线则按实际到账月汇总有效实收，用于观察每月现金回款趋势。
- 作废/冲正为高风险动作，必须二次确认并填写原因；不能用“删除”文案。
- 回款台账支持逾期优先、按合同展开、导出按钮不在 V1 出现。
- 状态除颜色外有文本/图标；金额差异清晰显示到分。

### 5.4 3C 验收

- 3C01：分期总额校验覆盖新建、修改、取消、恢复和签署后调整。
- 3C02：部分回款、完全回款、零回款在到期日前/当天/逾期后的动态状态准确。
- 3C03：两路并发登记到同一期次不会累计超收。
- 3C04：回款不能直接修改/删除；作废与冲正保留完整事实链和审计。
- 3C05：重复冲正、跨期冲正、异额冲正和自引用均被拒绝。
- 3C06：拒绝作废冲正记录，原始到款有有效冲正时拒绝再次作废；原款冲正后重新登记不会因作废冲正而使实收重复生效。合法作废原始误录到款后汇总准确。
- 3C07：payment can_view/can_edit 分别控制回款台账和登记/作废/冲正；回款事实动作不误用 contract 或 can_archive。
- 3C08：台账查询无 N+1，分页汇总不重复不遗漏。
- 3C09：所有金额运算保持安全整数，无浮点舍入错误。
- 3C10：审计快照可说明谁在何时因何原因改变了财务事实。

## 6. 子任务 3D：合同与回款完整体验

### 6.1 页面与导航

- 一级导航：合同、回款；按权限隐藏且服务端仍独立鉴权。
- 合同详情 Tab：概览、合同方、明细、回款计划与记录、关联商机、审计摘要。
- 商机详情显示关联合同；组织详情显示作为购买方/最终用户/付款方的合同。
- 所有列表具备 URL 筛选、分页、loading、empty、error、无权限和归档状态。
- 打印友好详情可以浏览器打印，但本切片不生成正式 PDF。

### 6.2 E2E

1. 两个商机 → 一份草稿合同 → 三类合同方 → 两条明细 → 两期回款 → 签署并批量成交。
2. 三方金额不一致 → 签署失败 → 修正后成功。
3. 首期分两次回款 → 部分/结清状态变化 → 第二期到期后显示逾期。
4. 错误回款作废；另一回款冲正；验证有效实收、事实链和审计。
5. 并发签署/编辑触发版本冲突，不能重复联动或重复历史。
6. 只读和无权限用户通过直接 API 请求均不能写入或泄漏台账。

### 6.3 3D 验收

- 3D01：六条旅程通过，且直接查询数据库验证最终状态。
- 3D02：跨详情关联数量和金额与源表一致。
- 3D03：合同/回款 UI 不出现上传文件、发票、财务总账等越界功能。
- 3D04：高风险动作有原因、确认、失败回滚和可理解错误。
- 3D05：金额、日期、状态在各页面展示口径一致。

## 7. 子任务 3E：安全、性能与切片收口

- 对编号、签署、替换子表、登记回款、作废和冲正做故障注入及幂等/重试测试。
- 所有 SQL 参数绑定；动态排序白名单；q 搜索转义通配符并限制长度。
- 对合同列表、合同详情聚合、回款台账、逾期扫描执行 `EXPLAIN QUERY PLAN`。
- 合成 1,000 合同、5,000 期次、10,000 回款记录，Preview P95：列表/台账 < 800ms，详情 < 600ms。
- 审计剔除不必要大文本和敏感信息，但保留金额、状态、原因、关联 ID 和 requestId。

### 7.1 3E 验收

- 3E01：编号/签署/回款关键路径在重试和并发下幂等、一致。
- 3E02：关键查询使用预期索引并保存查询计划。
- 3E03：目标数据规模达到性能目标或有批准例外。
- 3E04：lint、typecheck、unit、integration、E2E、build 全通过，无 skip/only。
- 3E05：0001–0003 空库和增量迁移通过，外键检查无结果。
- 3E06：没有未批准设计偏离，完成报告和 git 状态符合总计划。

## 8. 错误码最低清单

- `BUSINESS_NUMBER_EXHAUSTED`
- `CONTRACT_STATUS_TRANSITION_INVALID`
- `CONTRACT_TERMINAL_EDIT_FORBIDDEN`
- `CONTRACT_PARTY_REQUIRED`
- `CONTRACT_ITEM_AMOUNT_MISMATCH`
- `CONTRACT_TOTAL_MISMATCH`
- `PAYMENT_PLAN_TOTAL_MISMATCH`
- `CONTRACT_ZERO_AMOUNT_NOT_SIGNABLE`
- `CONTRACT_HAS_EFFECTIVE_RECEIPTS`
- `CONTRACT_LINKED_OPPORTUNITY_INVALID`
- `INSTALLMENT_HAS_RECEIPTS`
- `INSTALLMENT_STATUS_CONFLICT`
- `PAYMENT_OVER_RECEIPT`
- `PAYMENT_FUTURE_DATE_INVALID`
- `PAYMENT_RECEIPT_IMMUTABLE`
- `PAYMENT_RECEIPT_ALREADY_VOIDED`
- `PAYMENT_REVERSAL_INVALID`
- `PAYMENT_REVERSAL_DUPLICATE`

## 9. 最低自动测试范围

- 单元不少于 35 个：编号格式、金额安全、合同/期次状态、有效实收、日期边界。
- 集成不少于 40 个：并发编号、签署 batch、金额约束、权限、乐观锁、作废/冲正。
- API 契约覆盖每条路由的成功、校验失败、权限失败和关键冲突。
- E2E 至少上述 6 条，财务旅程不得只 mock API。

## 10. 切片总门禁

3A–3E 全部验收通过；合同编号无竞态；签署金额和合同方校验不可绕过；回款事实不可静默改写；任何权限组合不能越权读取或写入；完成报告无未批准偏离后才能进入切片 4。
