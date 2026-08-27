# 部署运行手册

单 Worker（Static Assets + `/api/v1`）+ D1 的部署、冒烟与回滚流程。生产部署**必须经人工明确授权**，编码代理不得自动执行。

## 架构速览

```text
Git push → pnpm build → wrangler deploy → D1 migrations apply → 冒烟 → 观察
```

- 静态资源：`web/dist` → Workers Static Assets
- API：`/api/*` 由 Worker 优先处理（`run_worker_first`）
- 其余路径：SPA `index.html` 回退

## 1. 部署前检查

```bash
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm test
pnpm test:integration
pnpm build
pnpm deploy:dry-run
git status
```

确认：migration 已提交、`database_id` 正确、Secrets 已配置、`APP_ORIGIN` 与域名一致。

## 2. Preview 部署

```bash
pnpm db:migrate:preview
pnpm deploy:preview
```

首次空库：设置 `BOOTSTRAP_TOKEN` → `/setup` 创建管理员 → 验证入口关闭 → E2E/冒烟。

## 3. Production 部署

须运维授权后手动执行（`pnpm db:migrate:prod` / `pnpm deploy:prod` 故意失败以防误触）：

```bash
wrangler d1 migrations apply ruiding-crm-prod --env production --remote
pnpm build && wrangler deploy --env production
```

## 4. 部署后冒烟

| 步骤 | 期望 |
|---|---|
| `GET /api/v1/health` | `status: ok` |
| 管理员登录 | 会话有效 |
| 首页看板 | widgets 可见 |
| `GET /api/v1/system/job-runs` | 最近 Cron 可查 |

## 5. Worker 回滚

Cloudflare 控制台 → Deployments → Rollback 上一稳定版本。回滚后重做健康检查与登录冒烟。若 schema 已变，勿盲目回滚 migration。

## 6. Preview 演练状态

| 项目 | 状态 |
|---|---|
| Local 门禁 | lint/typecheck/test/build 已通过 |
| Preview 全流程 | **外部待办**（需 Cloudflare 授权） |
