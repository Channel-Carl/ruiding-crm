# 备份与恢复运行手册

## 保护层级

| 层级 | 方式 | 保留 | 用途 |
|---|---|---:|---|
| D1 Time Travel | Cloudflare 自动开启 | 免费 7 天 / 付费 30 天 | 近期整库时间点恢复 |
| 云端 SQL | `ruiding-crm-d1-backup` Workflow → 私有 R2 | 180 天 | 长期灾备、临时库恢复、选择性补回 |
| 本地 SQL | `wrangler d1 export` 后保存到公司受控加密位置 | 至少最近 6 份 | Cloudflare 账户级故障的独立副本 |
| 代码 | Git 标签 | 长期 | 匹配 schema、migration 与 Worker 版本 |

## 自动云端备份

- 独立 Worker：`ruiding-crm-backup`
- Workflow：`ruiding-crm-d1-backup`
- 私有桶：`example-crm-backups`
- 计划：独立 Worker 的 Cron Trigger 每天北京时间 02:30（UTC 18:30）创建 Workflow 实例
- 对象前缀：`production/daily/YYYY/MM/DD/`
- 生命周期：180 天后自动删除
- 内容：生产 D1 完整 schema、数据和 `d1_migrations`

主 CRM Worker 不绑定备份桶。备份 Worker 不提供公开接口，`D1_REST_API_TOKEN` 只通过 Wrangler secret 配置。Cloudflare 的 D1 Export 是写操作：账户令牌必须授予 `D1 Edit`（Dashboard 显示为 `D1 Write`），仅 `D1 Read` 会在导出请求上返回 HTTP 401。该权限可写入账户内 D1，因此必须使用独立令牌，不得复用于其他程序。

这里使用普通 Worker Cron Trigger 调用 Workflow binding，而不使用 Workflow binding 的 `schedules` 字段；后者要求 Workers Paid，当前方案可在 Workers Free 配额内运行。

### 首次配置

1. 在 Cloudflare Dashboard 启用 R2。
2. 创建独立的账户 API Token，仅授予整个当前账户的 `D1 Edit`，命名为 `CRM D1 Daily Backup Export`。当前 Dashboard 不支持把该权限进一步限制到单个 D1；不得添加 R2、Workers 或其他权限。
3. 创建私有桶：

```bash
pnpm exec wrangler r2 bucket create example-crm-backups --location=apac
```

4. 配置 180 天生命周期：

```bash
pnpm exec wrangler r2 bucket lifecycle add example-crm-backups expire-production-backups production/ --expire-days 180
```

5. 部署并录入 secret：

```bash
pnpm deploy:backup:prod
pnpm exec wrangler secret put D1_REST_API_TOKEN --config backup-worker/wrangler.jsonc
```

6. 手动触发首份云备份并查看状态：

```bash
pnpm exec wrangler workflows trigger ruiding-crm-d1-backup --config backup-worker/wrangler.jsonc
pnpm exec wrangler workflows instances list ruiding-crm-d1-backup --config backup-worker/wrangler.jsonc
```

7. 确认 R2 中生成非零大小的 `.sql`，然后按“恢复演练”导入独立本地库验证。

### 首次生产验收记录

- 验收时间：2026-09-12（Asia/Singapore）
- 当前 Worker 版本：`78c1c65c-145a-4a5d-865c-95a6dc9aca7b`
- 当前 Workflow 版本：`255d0a8c-9aa3-48b3-9088-7ebeeb5f8e55`
- 最终链路验证实例：`cf_31600ec2e217abefceb910f9de4487c0b52edca1266373b0b704fb67840d73f4`（3 秒完成）
- 隔离恢复来源实例：`cf_1da8b109c06bd00f72d86fb2315ee1984611bb13eadeaaae12643655bd9f9dce`
- R2 对象：`production/daily/2026/09/12/ruiding-crm-prod-2026-09-12-034719-000000e9-00000000-000050e4-cb97f0347e8318cc99a58ff2919eca3a.sql`
- 文件大小：2,617,234 字节
- SHA-256：`4B3E05ECC5BCD17B2082E6FF7B41E14100D0B468796B145F6693DF488CA27DB9`
- 隔离恢复：39 张表、16 条 migration、`PRAGMA foreign_key_check` 为 0 条

## 手动本地备份

```bash
pnpm exec wrangler d1 export ruiding-crm-prod --env production --remote --output=./backups/ruiding-crm-prod-YYYYMMDD-HHmmss.sql
```

导出完成后计算 SHA-256，并把 SQL 移至公司受控的加密磁盘或加密归档。`backups/` 已被 Git 忽略，但不应作为唯一长期副本。

## 恢复决策

- 7/30 天内发现且需要整库回退：评估误删之后的合法新数据，再考虑 Time Travel。
- 只误删少量记录：把误删前的 R2 SQL 恢复到独立临时库，核对关联数据后定向补回生产；禁止整库机械覆盖。
- 超出 Time Travel 窗口：使用最接近事故时间的 R2 或本地 SQL 恢复到独立临时库。
- 错误 migration：优先回滚 Worker；数据库恢复前必须盘点部署后的新增数据。

## 恢复演练

每月至少一次：

1. 下载一份 R2 SQL 到受控临时目录。
2. Cloudflare 导出的子表可能早于父表，Wrangler 本地逐语句执行会提前校验外键；本地演练应使用标准 SQLite `executescript` 完整导入后再开启外键检查，或使用专用临时远端 D1。禁止直接导入生产 D1。
3. 执行 `PRAGMA foreign_key_check;`，结果必须为空。
4. 核对 39 张业务/系统表、`d1_migrations`、核心表行数和金额抽样。
5. 使用匹配代码版本验证 `/api/v1/health` 和管理员登录。
6. 记录备份对象键、bookmark、文件大小、校验值和演练结果。

## 故障观察

- Cloudflare Dashboard → Workflows → `ruiding-crm-d1-backup` 查看每日实例。
- 失败时先检查 Token 权限/有效期、D1 Export 状态、R2 写入和配额。
- 禁止在日志中输出 Token 或 D1 导出的临时签名 URL。
- 连续两次失败必须当天处理，并立即执行一次手动本地备份。
