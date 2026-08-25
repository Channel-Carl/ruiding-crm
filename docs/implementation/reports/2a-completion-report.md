# 切片 2 / 子任务 2A 完成报告

## 完成的验收项

- 2A01：通过。`tests/integration/slice02-migration.test.ts`
  - 空库依次应用 0001+0002 成功，表清单等于切片 1∪切片 2 全集；
  - 增量库先应用 0001、写入旧数据（account row_version=3、organization_unit row_version=7），再应用 0002，旧行逐字段保留并可继续写入新表数据。
- 2A02：通过。同一文件断言 research_project / procurement_need / opportunity / activity / task 的 `PRAGMA table_info` 列序与物理模型一致；28 个切片 2 索引全部存在；task 保持批准过渡结构（无 `service_case_id`、无 `idx_task_service`）；`PRAGMA foreign_key_list(task)` 与最终模型减去 service_case 后完全一致。
- 2A03：通过。两个迁移库与主测试库 `PRAGMA foreign_key_check` 均无结果；`tests/unit/enums-slice02.test.ts` 将 0002 中全部 CHECK IN 列表与 shared 枚举逐项比对；`tests/integration/schema.test.ts` 扩展为 Drizzle↔数据库列/索引对齐（含全部新表）。
- 2A04：通过。`tests/integration/slice02-constraints.test.ts` 共 30+ 条原始 INSERT 反例被数据库拒绝：非法项目类型/状态、负预算、日期倒挂、fulfilled 缺 result/date、非 fulfilled 带 result/date、open 带 hold_reason、won 缺 won_date、lost 缺原因、on_hold 多字段、stage 非 lead 无需求、概率越界、负金额、非法 source、quantity≤0、负单价、(商机,产品) 重复、干系人非法角色与复合主键重复、竞品非法状态、阶段历史非法枚举、activity/task 无业务关联、meaningful 无商机、completed 与 completed_at 不一致、非法优先级；末尾断言各表行数未被拒绝语句改变且外键检查干净。
- 2A05：通过。`scripts/seed-data.ts` 提供纯虚构 seed（全部标注“虚构”，联系邮箱使用 example.test）；单元测试验证生成器确定性、覆盖 2 个科研项目、3 个采购需求、8 阶段 open 商机 + 暂停/成交/失败样例、干系人/竞品/产品/阶段历史、10 条时间分布跟进、逾期/今日/未来/已完成/取消待办；实际在全新本地 D1（独立 persist 目录）执行 0001→0002→seed 全部成功，行数 rp=2/pn=3/opp=11/opd=3/os=3/oc=2/osh=11/act=10/tsk=5 且 foreign_key_check=0；重复执行由“已有账号即跳过”保证幂等。
- 2A06：通过。Drizzle schema（sales-project/sales-need/sales-opportunity/sales-work）、migration 0002 与 shared DTO/Zod 在同一提交交付，并由 schema.test.ts 对齐测试锁定。

## 修改文件与用途

- `migrations/0002_slice_02_sales_core.sql`：新增 11 张表及索引/CHECK（task 为批准过渡版，注释说明切片 4 补齐方案）。
- `shared/src/enums/sales.ts`：阶段、状态、预算、采购方式、干系人、竞品、跟进类型、待办状态/优先级枚举 + 冻结默认概率/停滞阈值 + 跨级判断工具。
- `shared/src/enums/primitives.ts`、`shared/src/schemas/common.ts`：业务日期/UTC 时间/安全整数分 schema。
- `shared/src/schemas/research-project.ts`、`procurement-need.ts`、`opportunity.ts`、`work.ts`：公开 DTO、创建/修改请求、列表查询参数 Zod schema。
- `shared/src/enums/error-codes.ts`：新增切片 2 错误码 21 个及 HTTP 映射。
- `api/src/db/schema/sales-project.ts`、`sales-need.ts`、`sales-opportunity.ts`、`sales-work.ts`、`schema/index.ts`：Drizzle 定义。
- `api/src/db/transaction/audit-and-settings.ts`：GUARDABLE_TABLES 白名单加入 5 张新表（供后续子任务 batch 守卫使用）。
- `scripts/seed-data.ts`（新增）、`scripts/seed-local.ts`（改为引用共享生成器）。
- 测试：`tests/fixtures/slice01-schema.ts`（追加 SLICE02 表/索引清单）、`tests/integration/schema.test.ts`、`tests/integration/env.d.ts`、`vitest.integration.config.ts`（增加 MIGRATION_FRESH / MIGRATION_INCR 两个独立 D1 绑定用于空库/增量迁移验证）、`tests/unit/enums-slice02.test.ts`、`tests/unit/seed-data.test.ts`、`tests/integration/slice02-migration.test.ts`、`tests/integration/slice02-constraints.test.ts`。

## 数据库变更

- 新增 migration：`0002_slice_02_sales_core.sql`（只增不改）。
- 空库 0001+0002 应用成功（集成测试 + 本地 wrangler 双重验证，40 commands executed successfully）。
- 从 0001 增量升级成功且旧数据 checksum 字段一致。
- `PRAGMA foreign_key_check` 无结果（主库、fresh 库、incr 库三处验证）。

## 执行命令

- `pnpm lint`：通过（exit 0）
- `pnpm typecheck`：通过（exit 0）
- `pnpm test`：通过，12 files / 46 tests
- `pnpm test:integration`：通过，14 files / 64 tests
- `pnpm test:e2e`：通过，9 passed（回归不受影响）
- `pnpm build`：通过（exit 0）
- `pnpm db:migrate:local`：0002 应用成功
- `test.skip` / `test.only` 搜索：无

## 设计偏离

- 无偏离。task 过渡差异为总计划第 5.1 节明确批准的方案，并由集成测试锁定边界。

## 已知限制与未完成项

- 业务 API/页面属于 2B–2D，本子任务只交付数据库、共享类型与 seed。
- Preview 迁移仍待 Cloudflare 授权（外部待办）。
- seed 中部分演示日期为静态字符串（如 resume_date='2026-12-01'、需求预计日期），仅用于本地开发展示，不影响业务逻辑。

## Git

- 上一提交：`385410c`（docs: record sequential implementation plan）
- 当前提交：见 git log（feat(slice-2a): implement sales core schema）
- 工作区：本报告提交后应干净
