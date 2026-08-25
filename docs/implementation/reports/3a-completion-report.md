# 切片 3 / 子任务 3A 完成报告

## 完成的验收项

- 3A01：通过。`tests/integration/slice03-migration.test.ts`：切片 2 库增量应用 0003 成功，旧数据（account row_version=9、opportunity id=901）逐字段保留，随后即可写合同；`tests/integration/schema.test.ts` 表清单扩展为 0001∪0002∪0003 全集；本地 wrangler 空库 0001→0003 应用成功（23 commands executed successfully）。
- 3A02：通过。七张表列序与物理模型一致（Drizzle↔DB 对齐测试覆盖全部新表）；15 个命名索引全部存在；contract_no 唯一索引 `uq_contract_no`、item/installment 复合唯一、receipt 部分反冲索引均由集成测试锁定。
- 3A03：通过。数据库层拒绝：4 类非法合同号（长度/前缀/非数字）、负金额、seq=0、quantity=0、specified 规则无日期、保修月数越界、重复 seq；installment 作废三字段成组约束（缺人/缺原因被拒）；receipt void 成组约束与自引用冲正（reversal=id）被拒。
- 3A04：通过。`tests/integration/slice03-number.test.ts`：50 路并发分配编号唯一且严格连续（1..50 段内），计数器末值与最大序号一致；998→999 可分配、再分配返回确定错误码 `BUSINESS_NUMBER_EXHAUSTED` 且计数器停在 999 不空耗；contract 与 service_case 计数按类型独立。
- 3A05：部分在本子任务、核心由 3B 承接。编号 UPSERT 的 WHERE 守卫保证失败不消耗号段（本测试验证）；“同批插入合同”的故障注入将在 3B 的 createContract batch 上执行（编号函数已设计为同一 D1 batch 的两条语句，接口见 `business-number.ts`）。此为任务包内实现顺序说明，非偏离。
- 3A06：通过。`tests/unit/enums-slice03.test.ts` 将 0003 中 contract.status、party.role、warranty_start_rule、receipt.method、counter.document_type 与 shared 枚举逐项比对一致。

## 新增/修改文件

- `migrations/0003_slice_03_contract_payment.sql`：7 张表 + CHECK/唯一/部分索引。
- `shared/src/enums/contract.ts`（状态/角色/起算规则/方式/期次视图状态 + RD/SV 编号与上海业务日期工具）、`shared/src/schemas/contract.ts`、`payment.ts`（含派生期次状态）、错误码 18 个。
- `api/src/db/schema/contract.ts`（Drizzle 全部新表）、`schema/index.ts` 导出。
- `api/src/db/transaction/business-number.ts`：单 batch 内「UPSERT 计数器(WHERE last_seq<999) + SELECT printf 拼号」原子分配。
- `api/src/lib/payment-status.ts`：期次视图状态纯函数（paid/partial/overdue/due/upcoming + overdueDays），供 3C 使用。
- 测试夹具：SLICE03_TABLES/INDEXES；`slice03-migration/number`、`enums-slice03` 测试。

## 数据库变更

- 新增 migration `0003_slice_03_contract_payment.sql`（提交后只增不改）。
- 空库三连应用 ✓；从 0002 增量 ✓；`PRAGMA foreign_key_check` 主库/增量库均为空。

## 执行命令

- `pnpm lint` / `pnpm typecheck`：通过
- `pnpm test`：55 passed
- `pnpm test:integration`：22 files / 97 passed
- `pnpm build`：通过
- `pnpm db:migrate:local`：No migrations to apply!（本地已最新）

## 设计偏离

- 无偏离。说明：3A05 中「编号+合同插入同批」的故障注入依赖 3B 的 createContract 实现，届时以注入测试补齐证据。

## 已知限制与未完成项

- 无

## Git

- 上一提交：`aee8191`（docs digest）
- 当前提交：见 git log（feat(slice-3a): implement contract payment schema and number service）
- 工作区：本报告提交后应干净
