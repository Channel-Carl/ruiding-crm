# CRM 云端灾备任务包

- 日期：2026-09-11
- 状态：已完成（2026-09-12）
- 用户目标：降低误删数据风险，启用 D1 近期恢复，并每日云端备份 180 天。

## 设计变更

原 ADR-006/ADR-013 未使用 R2/Workflow。用户于 2026-09-11 明确批准“7 天 Time Travel + 180 天 R2 每日备份”，因此将灾备基础设施从业务运行时中隔离：业务数据仍只存生产 D1，新增无公开接口的独立备份 Worker、Workflow 和私有 R2 桶。

## 验收标准

1. 生产 D1 Time Travel 可返回当前 bookmark。
2. 独立备份 Worker 的 Cron Trigger 每天北京时间 02:30 创建 Workflow 实例并生成完整 SQL；不依赖仅 Workers Paid 可用的 Workflow `schedules`。
3. 每份 SQL 使用时间戳与 bookmark 命名，不覆盖历史对象。
4. 私有 R2 桶不开放公开域名，`production/` 对象 180 天后过期。
5. D1 REST Token 只保存在 Worker secret，代码、日志和仓库均不出现真实 Token。
6. 导出启动、轮询和 R2 写入均可重试；错误状态不会被当作成功。
7. 手动触发首份生产云备份，确认对象非零，并完成独立本地库恢复校验。
8. 不修改任何业务表、外键、枚举或 migration。

## 验证命令

```bash
pnpm typecheck
pnpm vitest run --config vitest.config.ts tests/unit/backup-workflow.test.ts
pnpm exec wrangler deploy --dry-run --config backup-worker/wrangler.jsonc
```

外部资源配置与首份备份验证按 `docs/operations/backup-restore-runbook.md` 执行。

## 完成证据

- D1 Time Travel 已返回生产 bookmark。
- APAC 私有桶 `example-crm-backups` 已创建，`production/` 生命周期为 180 天，未启用公开域名。
- 独立 Worker `ruiding-crm-backup` 已部署，当前版本 `78c1c65c-145a-4a5d-865c-95a6dc9aca7b`；Cron 为 `30 18 * * *`（北京时间 02:30）。当前 Workflow 版本为 `255d0a8c-9aa3-48b3-9088-7ebeeb5f8e55`。
- 专用账户令牌仅授予 `D1 Edit`，并只作为 Worker secret 保存。实测 `D1 Read` 可读元数据但不能执行 D1 Export，因此按用户明确授权提升为 Dashboard 所示的 `D1 Write`。
- 手工 Workflow 实例 `cf_1da8b109c06bd00f72d86fb2315ee1984611bb13eadeaaae12643655bd9f9dce` 在 3 秒内完成，生成 2,617,234 字节 SQL。
- 最终源码重部署后，实例 `cf_31600ec2e217abefceb910f9de4487c0b52edca1266373b0b704fb67840d73f4` 再次在 3 秒内完成，确认 Cron、Workflow、D1 Export、Secret 与 R2 链路保持有效。
- 云端 SQL 下载后的 SHA-256 为 `4B3E05ECC5BCD17B2082E6FF7B41E14100D0B468796B145F6693DF488CA27DB9`；标准 SQLite 内存恢复得到 39 张表、16 条 migration、0 条外键违规。
- 无业务表、外键、枚举或 migration 变更；无设计偏离。
