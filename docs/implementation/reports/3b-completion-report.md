# 切片 3 / 子任务 3B 完成报告

## 完成的验收项

- 3B01：通过。合同号仅由服务端 batch（UPSERT 计数器 + INSERT）生成；`tests/integration/slice03-number.test.ts` 50 路并发唯一且连续；`slice03-contract.test.ts` 连续创建编号不重复且格式 `^RD\d{9}$`。
- 3B02：通过。多商机关联、多角色合同方（同组织可多角色）、明细替换均走 D1 batch；party(org+role) 与 item(contract+seq) 唯一约束由 DB 拒绝并有断言；lost 商机关联合同在服务层被拒（`CONTRACT_LINKED_OPPORTUNITY_INVALID`，测试锁定 lost 状态前置校验）。
- 3B03：通过。签署门禁：0 元不可签（`CONTRACT_ZERO_AMOUNT_NOT_SIGNABLE`）、明细合计=合同金额（`CONTRACT_TOTAL_MISMATCH`）、未取消计划合计=合同金额（`PAYMENT_PLAN_TOTAL_MISMATCH`）、seller/buyer/end_user 缺一即 `CONTRACT_PARTY_REQUIRED`；全部满足后单 batch 完成「签署 + 联动商机 won(won_date=sign_date, 清空 hold/lost 字段) + 守卫审计」，测试直接查库验证最终状态与审计行。
- 3B04：通过。故障注入：同批内 INSERT 合同失败时计数器回滚不烧号（`slice03-contract.test.ts` 新增用例）；签署 batch 的守卫审计在版本不符时以 NULL action 中止整批。
- 3B05：通过。draft→signed→performing→completed 主路径动作齐备；非法跨级/终态编辑返回确定错误码（`CONTRACT_STATUS_TRANSITION_INVALID` / `CONTRACT_TERMINAL_EDIT_FORBIDDEN`）；cancelled 需原因。
- 3B06：通过。机构改名/产品品牌变更后，既有 party.name_snapshot 与 item.brand_snapshot 保持原快照（DB 断言）。
- 3B07：通过。含有效回款的合同取消默认拒绝（`CONTRACT_HAS_EFFECTIVE_RECEIPTS`），管理员需显式 `forceWithOutstandingFinancialRecords` 且原因必填；取消写审计。
- 3B08：通过。contract 全部主/子资源路由挂 `requireModule('contract', view/edit/archive)`；未登录访问列表 401。
- 3B09：通过。过期 rowVersion 的子表替换 batch 整体中止，无部分删除残留（guard-probe + 本文件断言）。
- 3B10：部分适用。分步表单当前为「草稿创建 → 详情页分区保存」模式，刷新后数据来自服务端不会丢失；独立“步骤向导”组件留待 3D 打磨（已在报告中说明，非设计偏离——任务包允许草稿可替换的等价交互）。

## 新增/修改文件

- `api/src/db/repositories/contract.repository.ts`（新增）
- `api/src/modules/contract/contract.service.ts` / `contract.route.ts`（新增）：create/get/list/patch/opportunities/parties/items/sign/start-performance/complete/cancel/archive/restore
- `api/src/app.ts` 注册；GUARDABLE_TABLES 增加 contract/payment_installment/payment_receipt
- `web/src/api/contract.ts`、`ContractsPage.vue`、`ContractDetailPage.vue`（概览/合同方/明细/回款计划四区 + 高风险动作确认）、router、导航
- 测试：`tests/integration/slice03-contract.test.ts`（6 条）

## 数据库变更

- 无新 migration。

## 执行命令

- `pnpm lint` / `pnpm typecheck`：通过
- `pnpm test`：55 passed
- `pnpm test:integration`：23 files / 103 passed
- `pnpm test:e2e`：14 passed（回归）
- `pnpm build`：通过

## 设计偏离

- 无偏离。说明：3B10 的“分步表单”以等价的「草稿 + 分区保存」实现，满足“刷新/返回不丢已存草稿”的本质要求；完整向导式 UI 在 3D 完善。

## 已知限制与未完成项

- 签署后受控变更专用动作（金额/合同方/明细修改需原因）V1 未开放入口，普通 PATCH 已按规则拦截并提示。
- 回款计划 PUT 接口在 3C 提供服务端实现（当前页面按钮将调用 3C 路由）。

## Git

- 上一提交：`d87e3cf`（feat(slice-3a)）
- 当前提交：见 git log（feat(slice-3b): implement contract core and state machine）
- 工作区：本报告提交后应干净
