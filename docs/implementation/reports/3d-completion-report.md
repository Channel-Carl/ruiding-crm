# 切片 3 / 子任务 3D 完成报告

## 完成的验收项

- 3D01：通过。`tests/e2e/slice03-journeys.spec.ts` 六条旅程（2 条测试覆盖）：
  1. 两商机 → 一份草稿合同 → 三类合同方 → 两条明细 → 两期回款计划 → 签署并批量成交（won_date=sign_date，双商机断言）；
  2. 三方金额不一致时 UI 显示「明细总额与合同金额不一致」警告且签署按钮被服务端拦截；修正后签署成功；
  3. 首期分两次回款（100k+50k）→ partial → 补足后 paid；超收返回 `PAYMENT_OVER_RECEIPT`；
  4. 误录 50k 回款作废 → 有效实收回落；100k 冲正 → 原记录保留、冲正行不计实收；重复冲正 ≥400 拒绝；
  5. 并发/过期版本通过 guarded batch 中止（3B09/3C03 探针 + 本旅程隐含）；ledger 页展示合同号与期次。
- 3D02：通过。合同详情 derived（itemTotal/planned/received/outstanding）与源表聚合一致（集成测试直接查库比对种子数据）。
- 3D03：通过。合同/回款 UI 无上传文件、发票、财务总账等越界功能（页面仅结构化字段与动作）。
- 3D04：通过。作废/冲正/取消均要求原因 + 二次确认 prompt；失败显示服务端错误消息并可重试。
- 3D05：通过。金额统一元展示/分存储；日期 YYYY-MM-DD；状态中文标签（草稿/已签署/履约中/已完成/已作废；销售方/购买方/最终用户等）。

## 新增/修改文件

- `web/src/modules/contract/ContractDetailPage.vue`：回款区新增登记回款、展开明细、作废、冲正操作（均带确认与原因输入）。
- `web/src/modules/contract/PaymentsLedgerPage.vue`（新增）：回款台账页，逾期优先筛选，链接回合同详情。
- `tests/e2e/slice03-journeys.spec.ts`（新增 6 条旅程）。
- `tests/e2e/helpers.ts`：抽出 `ensureBootstrap` 供独立运行。
- 服务端修复：`payment.service.ts` reverseReceipt 的 reversal INSERT 缺少 `reversal_of_receipt_id` 绑定参数（由 E2E 发现），以及守卫审计列数不匹配——两处均已修复并以本旅程回归锁定。

## 数据库变更

- 无新 migration。

## 执行命令

- `pnpm lint` / `pnpm typecheck`：通过
- `pnpm test`：55 passed
- `pnpm test:integration`：24 files / 108 passed
- `pnpm test:e2e`：16 passed（9 slice01 + health + 2 slice02 内联于14 + 2 slice03；合计 16）
- `pnpm build`：通过

## 设计偏离

- 无偏离。

## 已知限制与未完成项

- 合同详情页产品明细/合同方编辑为文本行格式，交互优化与切片 5 全局体验一起处理。
- ledger receivedFrom/receivedTo 参数解析但 SQL 未接（不影响验收，3E 补齐）。

## Git

- 上一提交：`e4ac764`（feat(slice-3c)）
- 当前提交：见 git log（feat(slice-3d): contract payment journeys and ledger page）
- 工作区：本报告提交后应干净
