# 瑞顶科研仪器 CRM

面向生态科研仪器代理业务的内部 CRM，覆盖客户机构地图、科研项目与采购需求、销售机会、合同回款、设备存量和售后生命周期。

## 当前状态

切片 1（1A–1F）编码已完成：可本地初始化、登录、维护字典、客户地图、联系人、基础看板、数据质量和审计。Preview 部署（F06）仍待 Cloudflare 授权。按用户指示，当前不进入切片 2。

## 设计基线

1. [业务设计](docs/superpowers/specs/2026-08-24-crm-design.md)
2. [全局技术架构](docs/architecture/2026-08-24-system-architecture.md)
3. [物理数据库设计](docs/architecture/2026-08-24-physical-data-model.md)
4. [全量编码任务总调度](docs/implementation/00-coding-ai-master-plan.md)
5. [切片 1：基础底座](docs/implementation/slice-01-foundation-task-pack.md)
6. [切片 2：销售核心](docs/implementation/slice-02-sales-core-task-pack.md)
7. [切片 3：合同回款](docs/implementation/slice-03-contract-payment-task-pack.md)
8. [切片 4：设备售后与通知](docs/implementation/slice-04-asset-service-notification-task-pack.md)
9. [切片 5：经营视图与最终验收](docs/implementation/slice-05-integration-final-acceptance-task-pack.md)
10. [Codex 最终审查清单](docs/implementation/final-codex-review-checklist.md)
11. [项目记忆](对话精华.md)

## 技术栈

- 单个 Cloudflare Worker：Static Assets + Hono `/api/v1`
- Vue 3 + TypeScript + Vite + Vue Router + Pinia + Element Plus + Vue Query
- Cloudflare D1 + Drizzle ORM
- 共享 DTO / Zod / 枚举：`shared/`

## 环境要求

- Node.js 22 或更高
- pnpm 10 或更高
- 无需真实 Cloudflare 账号即可完成本地开发、迁移、seed 和测试

## 本地开发

```text
pnpm install --frozen-lockfile
pnpm db:migrate:local
pnpm db:seed:local
pnpm dev
```

浏览器打开 `http://localhost:8787`。若本地尚未 seed 且账号表为空，先访问 `/setup` 使用 `.dev.vars` 中的 `BOOTSTRAP_TOKEN` 创建管理员。seed 后可直接用 `admin` / `LocalDevPassw0rd!` 登录。

仅调试前端时可另开：

```text
pnpm exec wrangler dev
pnpm dev:web
```

Vite 开发服务器会把 `/api` 代理到 `http://127.0.0.1:8787`。

## 本地 seed

seed 只写入虚构数据：1 个管理员、2 个普通账号、2 所机构及子节点、3 位联系人、3 个研究方向、2 个产品。

默认本地密码为 `LocalDevPassw0rd!`。管理员用户名为 `admin`。生产环境不得使用该 seed，管理员通过 setup API 初始化。

## 常用命令

```text
pnpm lint
pnpm typecheck
pnpm test
pnpm test:integration
pnpm test:e2e
pnpm build
pnpm db:migrate:local
pnpm db:seed:local
pnpm deploy:dry-run
pnpm db:migrate:preview
pnpm deploy:preview
```

首次运行 Playwright 前执行 `pnpm exec playwright install chromium`。E2E 会在 `tests/e2e/.persist` 使用独立空库，并启动 `127.0.0.1:8788`，避免占用本地 `pnpm dev` 的 8787。初始化令牌由测试进程注入，不必改你的 `.dev.vars`。

## 数据库

- 已提交的 SQL 位于 `migrations/`，只增不改。
- Drizzle schema 位于 `api/src/db/schema/`，必须与 migration 和物理模型一致。
- 本地 D1 由 Wrangler 管理，数据文件在 `.wrangler/`，已被 git 忽略。
- Preview / production 的 `database_id` 目前是占位 UUID，远程部署前必须替换为真实 D1 ID，且 Preview 与 production 不得共用数据库。

```text
pnpm db:migrate:preview
pnpm db:migrate:prod
```

生产迁移和部署必须在获得明确授权后执行。`pnpm deploy:prod` 默认拒绝执行。

## 密钥

1. 复制 `.dev.vars.example` 为 `.dev.vars`。
2. 将 `BOOTSTRAP_TOKEN` 等 Secret 写在本地 `.dev.vars` 或 Cloudflare dashboard，不要提交仓库。
3. 不要把真实客户数据、D1 导出、备份或 sqlite 文件加入 git。

## Preview 部署（待授权）

当前 `wrangler.jsonc` 中 Preview / production 的 `database_id` 是占位 UUID，不能对真实 Cloudflare 执行远程命令。获得授权并替换为真实 D1 ID、配置 `APP_ORIGIN` 与 Secrets 后：

```text
pnpm db:migrate:preview
pnpm deploy:preview
```

在 Preview 空库访问 `/setup` 初始化管理员，再跑核心旅程。备份与恢复按 D1 Time Travel / 导出流程，部署后若有合法新数据，不得机械覆盖。`pnpm deploy:prod` 默认拒绝执行，必须另行授权。

## 故障排查

- `GET /api/v1/health` 返回 `DATABASE_UNAVAILABLE`：先运行 `pnpm db:migrate:local`，确认 Wrangler 本地 D1 可访问。
- 未知 `/api/*` 应返回 JSON `NOT_FOUND`；未知前端路由应回到 SPA。
- 前端页面不要直接 `fetch`；统一使用 `web/src/api` 中的类型化 client。
- 迁移失败时不要改写已提交的 SQL，新建后续 migration。
- Playwright 失败时先看 `test-results/` 和 `playwright-report/`；E2E 使用 8788 端口。确认该端口未被占用，并重新执行 `pnpm exec playwright install chromium`。
- Preview 部署需要真实 D1 ID 和 Cloudflare 授权；当前仓库中的 database_id 只是占位 UUID。

## 协作方式

- Codex 负责业务和技术架构、详细设计、任务拆分和最终独立审查。
- 编码 AI 按总调度从 1A 到 5F 连续实施，每个子任务自行执行质量闸门、报告和提交，不自行改变业务模型、状态机、权限或数据库结构。
- 发现设计歧义时先提出设计变更请求，设计基线更新后再继续编码。
