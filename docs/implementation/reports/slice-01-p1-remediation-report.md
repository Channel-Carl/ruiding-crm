# 切片 1 / P1 并发与原子性修复报告

## 完成的验收项

- 修复联系人、机构合并在预览后发生并发更新时仍可能迁移关联数据的问题。源记录和目标记录的 `row_version` 现在于同一个 D1 batch 内校验，冲突时整批回滚并返回 `STALE_WRITE`。
- 修复账号权限、机构研究方向、联系人研究方向整表替换时，版本冲突发生在关联删除/写入之后的问题。版本守卫失败时关联、审计和主表版本均不提交。
- 修复账号停用和密码重置分两次提交的问题。账号写入、会话撤销和审计现在位于同一个 D1 batch，任一步失败均整批回滚。
- 修复“最后一个有效管理员”检查与账号更新之间的竞态。最后管理员约束现在与账号版本守卫在同一个 D1 batch 内判定。
- 新增 9 条集成测试，覆盖合并并发窗口、关系替换并发窗口、batch 尾部失败回滚、最后管理员并发竞态，以及 `STALE_WRITE` / `LAST_ADMIN_REQUIRED` 错误优先级。

## 修改文件

- `api/src/db/transaction/audit-and-settings.ts`：增加白名单表版本守卫审计语句，用约束失败中止并回滚 D1 batch。
- `api/src/modules/contact/contact.service.ts`：联系人研究方向替换和联系人合并使用事务内版本守卫。
- `api/src/modules/organization/organization.service.ts`：机构研究方向替换和机构合并使用事务内版本守卫。
- `api/src/modules/system/account.service.ts`：账号更新、停用、密码重置、权限替换改为原子 batch；最后管理员检查纳入事务守卫。
- `tests/integration/concurrency-guards.test.ts`：新增 G01–G09 并发与回滚回归测试。

## 数据库变更

- 无 migration。
- 本地 migration 检查结果：`No migrations to apply!`。
- `PRAGMA foreign_key_check`：结果为空，无外键违规。

## 执行命令及结果

- `pnpm lint`：通过。
- `pnpm typecheck`：通过。
- `pnpm test`：通过，10 files / 29 tests。
- `pnpm test:integration`：通过，12 files / 49 tests。
- 并发专项：通过，1 file / 9 tests；最终故障注入位于 batch 尾部，验证真实事务回滚。
- `pnpm test:e2e`：通过，9 passed。
- `pnpm build`：通过；保留既有的单 chunk 超过 500 kB 警告。
- 本次 5 个代码/测试文件的 Prettier 检查：通过。
- 全仓 `pnpm format:check`：未通过；当前基线有 143 个文件不符合现有 Prettier 配置，本次未扩大为全仓格式化。
- `git diff --check`：通过。

## 已知限制和未完成项

- F06 Preview migration、部署、核心旅程和备份恢复演练仍待 Cloudflare 授权。
- 全仓格式基线问题不属于本次 P0/P1 修复范围。

## 设计偏离

- 无偏离。未新增或修改业务表、外键、冻结字段、枚举及状态机，也未弱化权限、审计、幂等或乐观锁。
