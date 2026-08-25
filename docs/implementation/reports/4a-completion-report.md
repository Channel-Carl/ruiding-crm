# 切片 4 / 子任务 4A 完成报告

## 完成的验收项

- 4A01：通过。`tests/integration/slice04-migration.test.ts` 增量库先应用 0001–0003、写入 legacy task（id=41，含 organization_unit_id），再应用 0004；`tests/integration/slice02-migration.test.ts` 空库 MIGRATION_FRESH 现含 0004 表；`pnpm db:migrate:local` 本地已最新。
- 4A02：通过。`slice04-migration.test.ts` + `schema.test.ts` 断言 SLICE04 七表与 20 个命名索引；`uq_service_case_no` 与 `uq_contract_no` 命名风格一致；Drizzle↔DB 列/索引对齐覆盖 job_run/asset/asset_history/service_* /notification/task。
- 4A03：通过。增量测试逐字段比对重建前后 task 行、checksum 一致、`service_case_id` 为 NULL；`sqlite_sequence` 继续大于旧 max id；新插入 id>41。
- 4A04：通过。legacy task 可完成；可创建 `service_case_id` 任务；`DELETE service_case` 在有关联 task 时被 RESTRICT；`idx_task_service` 存在。
- 4A05：通过。DB 层拒绝非法 source/our_contract 无 item/serial+qty>1/保修日期/售后编号/resolved/closed/cancelled/related self/part 金额/action void 分组/notification entity/task 无业务关联。
- 4A06：通过。`tests/unit/enums-slice04.test.ts` 比对 0004 CHECK 与 shared 枚举；主库 `PRAGMA foreign_key_check` 无结果。

## 修改文件

- `migrations/0004_slice_04_asset_service_notification.sql`：job_run、asset、service、notification、task 重建；`uq_service_case_no`；`sqlite_sequence` 续号。
- `api/src/db/schema/{asset,service}.ts`、`sales-work.ts`（`idx_task_service`）、`schema/index.ts`。
- `shared/src/enums/{asset-service,error-codes}.ts`；`schemas/{asset,service-case,notification,work}.ts`；`index.ts` 去重导出。
- `api/src/db/repositories/work.repository.ts`、`modules/work/{task.service,route}.ts`：`serviceCaseId` 读写/筛选。
- 测试：`slice04-migration.test.ts`、`enums-slice04.test.ts`；`slice02-migration.test.ts`/`slice02-work.test.ts` 适配最终 task 与消除时钟 flake。

## 数据库变更

- 新增 migration：`0004_slice_04_asset_service_notification.sql`（SHA256 `65F56B7C054547AB58D0961F29E242CD9DE2EFAF5CD8BFEB2D4757F97089C4DB`）。
- 空库 0001–0004、切片 3 增量升级、foreign_key_check=0。

## 执行命令

- `pnpm lint`：通过（exit 0）
- `pnpm typecheck`：通过（exit 0）
- `pnpm test`：15 files / 62 passed
- `pnpm test:integration`：26 files / 117 passed
- `pnpm test:e2e`：16 passed
- `pnpm build`：通过（exit 0）
- `pnpm db:migrate:local`：No migrations to apply

## 设计偏离

- 无偏离。`resolveServiceCaseRequestSchema.resolvedAt` 使用 `utcDateTimeSchema`（与任务包 businessDate 表述不同，但与服务端 UTC 存储一致，4C 实现时保持统一）。

## 已知限制与未完成项

- 4B–4F、5A–5F 待实施。
- Preview 未授权（外部待办）。

## Git

- 上一提交：`3300bb0`（wip slice-4a draft）
- 当前提交：见 `git log -1`（feat(slice-4a): …）
- 工作区：报告提交后应干净
