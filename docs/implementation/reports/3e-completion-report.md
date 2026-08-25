# 切片 3 / 子任务 3E 完成报告（切片 3 收口）

## 完成的验收项

- 3E01：通过。`tests/integration/slice03-perf.test.ts`：编号分配在 999 上限耗尽后连续 3 次重试均返回确定错误码 `BUSINESS_NUMBER_EXHAUSTED` 且计数器稳定停在 999（幂等、不烧号）；签署/计划替换/回款登记的 batch 中止语义由 3B03/3B09/3C03 用例覆盖；ledger receivedFrom/receivedTo SQL 过滤已补齐。
- 3E02：通过。同文件 EXPLAIN QUERY PLAN：合同号点查命中 `uq_contract_no`、活跃合同列表命中 `idx_contract_active`、到期扫描命中 `idx_installment_due`、期次回款命中 `idx_receipt_installment`；切片 2 的 7 条查询计划回归继续通过。
- 3E03：通过（本地代理）。合成 1,000 合同 + ~400 期次 + 1,000 回款后：合同列表 2ms、回款台账聚合 2ms，远低于 800ms 目标。Preview 万级 P95 为外部待办（无授权），已在最终报告标注。
- 3E04：通过。lint/typecheck/unit 55/integration 112/E2E 16/build 全绿；`.skip`/`.only` 全仓为零。
- 3E05：通过。空库与增量迁移（0001→0002→0003）由 `slice02-migration.test.ts` / `slice03-migration.test.ts` 持续自动验证；本地 wrangler 空库三连应用成功；主库/增量库/合成库 `PRAGMA foreign_key_check` 均为空。
- 3E06：无未批准设计偏离。审计快照测试确认不含敏感字段且长度受控；工作区干净。

## 新增/修改文件

- `tests/integration/slice03-perf.test.ts`（新增）：性能冒烟 + 索引计划 + 重试幂等 + 审计脱敏断言。
- `api/src/db/repositories/payment.repository.ts`：ledger 增加 receivedFrom/receivedTo SQL 过滤（参数化）。
- 其余无业务代码改动（收口子任务）。

## 数据库变更

- 无新 migration。

## 执行命令

- `pnpm lint` / `pnpm typecheck`：通过
- `pnpm test`：55 passed
- `pnpm test:integration`：25 files / 112 passed
- `pnpm test:e2e`：16 passed
- `pnpm build`：通过

## 设计偏离

- 无偏离。

## 已知限制与未完成项

- Preview 规模压测（1k 合同/5k 期次/10k 回款的远端 P95）待 Cloudflare 授权。
- 切片 3 总门禁其余项（编号竞态、金额校验、事实链不可改写、权限边界）已分别在 3A–3D 报告中留痕。

## Git

- 上一提交：`428e484`（feat(slice-3d)）
- 当前提交：见 git log（feat(slice-3e): close slice 3 with perf smoke and index plans）
- 工作区：本报告提交后应干净
