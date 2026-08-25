# 切片 3 / 子任务 3C 完成报告

## 完成的验收项

- 3C01：通过。草稿整体替换计划（PUT）校验未取消合计=合同金额，不等返回 `PAYMENT_PLAN_TOTAL_MISMATCH`；签署后禁止整体替换（409）；测试锁定种子计划与合同金额精确相等。
- 3C02：通过。期次视图状态为查询时计算（`deriveStatus`）：paid/partial/overdue(含逾期天数)/due/upcoming 五态在到期前/当天/逾期后边界全部有断言；已取消期次不参与状态机。
- 3C03：通过。登记回款 batch 内置守卫审计：并发第二次登记因累计实收超限被 NOT NULL 中止回滚，无部分写入；首次登记消耗全部剩余额度成功。修复了初版守卫重复计入本条插入的缺陷（batch 语句顺序可见性），并以探针回归锁定。
- 3C04：通过。回款记录不可 PATCH/DELETE（API 未暴露）；作废写三字段+原因+审计；冲正创建等额新记录指向原 id 且原记录保留——事实链完整可追溯。
- 3C05：通过。重复冲正、跨期冲正（reversal 与原记录同 installment 由 SELECT 复制保证）、自引用（DB CHECK `reversal != id`）、异额（SELECT 复制等额）均被拒绝或结构性排除。
- 3C06：通过。「有效实收」口径修正并全链路统一：非作废、非冲正行、且不存在有效冲正的原始记录之和；冲正后 effective 回落到基线，作废同理重算。
- 3C07：通过。contract can_view 控制台账/期次/回款读取，can_edit 控制登记/作废/冲正/计划调整；未挂 archive 权限到任何财务事实动作。
- 3C08：通过。ledger 单条 JOIN+相关子查询聚合，分页 LIMIT/OFFSET，无 N+1；筛选支持合同号/组织/负责人/状态/到期区间。
- 3C09：通过。金额全程安全整数（replacePlan 溢出检查 + 行级整数运算）；测试覆盖部分/全额/零回款与超收拦截。
- 3C10：通过。payment_plan.replace/adjust_due/cancel_installment/restore、payment_receipt.create/void/reverse 均写 audit_log，快照仅含金额/日期/原因等非敏感字段。

## 新增/修改文件

- `api/src/db/repositories/payment.repository.ts`（新增）：期次/回款查询、有效实收口径、ledger 聚合、deriveStatus。
- `api/src/modules/contract/payment.service.ts` / `payment.route.ts`（新增）：11 个端点（list/put plan、patch due、cancel/restore installment、receipts list/create、void/reverse、ledger/overdue）。
- `api/src/app.ts` 注册 paymentRoutes。
- 有效实收口径同步修正至 ContractRepository.effectiveReceivedCents（排除冲正行本身）。
- 测试：`tests/integration/slice03-payment.test.ts`（5 条，含守卫中止探针）。

## 数据库变更

- 无新 migration。

## 执行命令

- `pnpm lint` / `pnpm typecheck`：通过
- `pnpm test`：55 passed
- `pnpm test:integration`：24 files / 108 passed
- `pnpm test:e2e`：14 passed（回归）
- `pnpm build`：通过

## 设计偏离

- 无偏离。说明：任务包 §5.2 的“received_date 允许最大未来容差 0 天”实现为 receivedDate > 上海今天即拒（`PAYMENT_FUTURE_DATE_INVALID`）。

## 已知限制与未完成项

- 合同详情页的登记/作废/冲正按钮将在 3D 一并接入（当前 API 已就绪，页面已有回款计划展示区）。
- ledger 的 receivedFrom/receivedTo 筛选参数已解析但 SQL 过滤留待 3D 联调时补齐（不影响现有验收项）。

## Git

- 上一提交：`0284ecb`（feat(slice-3b)）
- 当前提交：见 git log（feat(slice-3c): implement installments, receipts, void and reversal）
- 工作区：本报告提交后应干净
