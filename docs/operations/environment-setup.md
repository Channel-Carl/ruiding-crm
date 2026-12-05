# 环境搭建指南

本文说明瑞顶 CRM 在 local / preview / production 三个环境所需的工具、Wrangler bindings 和密钥名称。**不包含任何密钥或凭据的实际值。**

## 前置要求

| 工具 | 版本 |
|---|---|
| Node.js | ≥ 22.12.0 |
| pnpm | ≥ 10 |
| Wrangler | 与仓库 `package.json` devDependency 一致（`pnpm wrangler --version`） |
| Git | 任意近期版本 |

## 仓库初始化

```bash
pnpm install --frozen-lockfile
pnpm db:migrate:local
pnpm build
```

本地开发：

```bash
pnpm dev          # 构建前端 + wrangler dev（默认 http://localhost:8787）
pnpm dev:web      # 仅 Vite 前端热更新（需另开 API）
```

## Wrangler bindings（`wrangler.jsonc`）

| Binding | 类型 | 用途 |
|---|---|---|
| `DB` | D1 | 主业务数据库 |
| `ASSETS` | Static Assets | `web/dist` SPA |
| `ENVIRONMENT` | var | `local` / `preview` / `production` |
| `APP_VERSION` | var | 应用版本号 |
| `APP_ORIGIN` | var | CSRF Origin 白名单 |

### D1 数据库名称

| 环境 | `database_name` | 说明 |
|---|---|---|
| local | `ruiding-crm-local` | 本地使用 nil UUID 占位符，见 `wrangler.jsonc` 注释 |
| preview | `ruiding-crm-preview` | 远程 Preview D1 |
| production | `ruiding-crm-prod` | 远程生产 D1 |

仓库里的 `wrangler.jsonc` 只保留占位 ID。本机真实账户和数据库 ID 在已忽略的 `wrangler.local.jsonc`、`backup-worker/wrangler.local.jsonc`。远程迁移、Preview/生产部署和备份 Worker 部署都读这两份文件。

### Cron

- 表达式：`0 23 * * *`（北京时间每日 23:00 UTC 触发，见 Worker `scheduled()`）
- 任务：通知去重、逾期/过保/停滞等业务提醒（幂等）

## Secrets（名称与用途，不写值）

通过 `wrangler secret put <NAME> --env <preview|production>` 配置；本地使用 `.dev.vars`（**不得提交到 Git**）。

| Secret 名称 | 用途 | 最小权限 |
|---|---|---|
| `BOOTSTRAP_TOKEN` | 首次 `/setup/admin` 一次性初始化 | 仅运维知晓；初始化成功后入口关闭 |
| `IP_HASH_PEPPER` | 审计日志 IP 哈希 | 随机高熵字符串；preview/production 缺失则 Worker 启动即失败，禁止静默回退 |

Cloudflare 账户级凭据（`CLOUDFLARE_API_TOKEN` 等）仅保存在操作者本机或 CI 密钥库，**不得写入仓库**。

## 环境 URL

| 环境 | `APP_ORIGIN` | 说明 |
|---|---|---|
| local | `http://localhost:8787` | wrangler dev |
| preview | `https://preview.crm.reading.trade` | 人工验收环境 |
| production | `https://reading.trade` | 默认自动部署目标 |

## 常用命令

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm test:integration
pnpm test:e2e
pnpm build
pnpm db:migrate:local
pnpm db:migrate:preview    # 需 Cloudflare 授权；仅沙盒验收
pnpm deploy:preview
pnpm ship:prod             # 默认：typecheck + migrate + deploy 到 reading.trade
pnpm db:migrate:prod
pnpm deploy:prod
pnpm deploy:dry-run
```

## 测试环境变量

| 变量 | 用途 |
|---|---|
| `E2E_BOOTSTRAP_TOKEN` | Playwright E2E 与 `.dev.vars` 中 `BOOTSTRAP_TOKEN` 对齐 |

集成测试通过 Vitest + Miniflare 注入 `BOOTSTRAP_TOKEN` 和 `IP_HASH_PEPPER` 测试值，无需真实 secret。

## 相关文档

- 架构：`docs/architecture/2026-08-24-system-architecture.md`
- 部署：`docs/operations/deployment-runbook.md`
- 备份恢复：`docs/operations/backup-restore-runbook.md`
