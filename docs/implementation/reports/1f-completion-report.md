# 切片 1 / 子任务 1F 完成报告

## 完成的验收项

- F01：通过。`tests/e2e/slice01-journeys.spec.ts` 8 条旅程全部通过（另含 health 冒烟，共 9 passed）：空库初始化与配权、强制改密进客户地图、高校/学院/课题组与研究方向、机构页预填新建联系人并切换主要任职、只读账号不可新建、双上下文归档乐观锁、管理员预览合并、审计筛选 `organization.merge`。
- F02：通过。`tests/integration/permissions.test.ts` 覆盖未登录 401、仅 `dashboard:view` 时看板全 0 且 `canViewCustomerMap=false`、无客户地图写/归档 403。
- F03：通过。首页、数据质量、审计、机构树、联系人列表均有加载骨架、空态和错误提示；联系人与审计支持 cursor「加载更多」。
- F04：通过。`tests/integration/query-plan.test.ts` 记录子节点、搜索、任职、审计查询计划，子节点与审计命中预期索引。
- F05：通过。`pnpm typecheck` 与 `pnpm build` 无 TypeScript 错误。E2E 8 条主旅程在 1280×800 完成；未单独挂浏览器 console 监听。
- F06：未执行。Preview D1 ID 仍为占位 UUID，Cloudflare 远程部署未授权。
- F07：通过。`tests/unit/secret-scan.test.ts` 无凭据、真实 D1 ID 或私钥；依赖未发现需书面评估的阻断性高危项。
- F08：通过。README 含本地开发、测试、E2E（8788 独立 persist）、Preview 命令和故障排查；并标明 Preview 待授权。

## 修改文件

- `shared/src/schemas/foundation.ts`：看板、数据质量、审计字段级 diff DTO
- `api/src/lib/field-diff.ts`、`tests/unit/field-diff.test.ts`
- `api/src/db/repositories/foundation.repository.ts`
- `api/src/modules/foundation/`：`GET /dashboard/foundation`、`GET /data-quality/foundation`
- `api/src/modules/system/audit.service.ts`：审计筛选与字段 diff；从 `account.service` 迁出无筛选列表
- `web/src/modules/foundation/FoundationHomePage.vue`、`DataQualityPage.vue`
- `web/src/modules/system/AuditLogsPage.vue`、侧栏与路由
- `web/src/main.ts`：Element Plus `zh-cn`，对话框按钮为「确定/取消」
- `OrganizationMapPage.vue`：创建后刷新子节点并打开详情
- `scripts/e2e-webserver.mjs`、`playwright.config.ts`、`tests/e2e/*`
- `README.md`、`.gitignore`（忽略 `tests/e2e/.persist/`）

## 数据库变更

- 无新 migration
- `pnpm db:migrate:local`：`No migrations to apply!`
- Preview 未授权

## 执行命令

- `pnpm lint`：通过（exit 0）
- `pnpm typecheck`：通过（exit 0）
- `pnpm test`：通过，10 files / 29 tests
- `pnpm test:integration`：通过，11 files / 40 tests
- `pnpm test:e2e`：通过，9 passed（1 health + 8 journeys）
- `pnpm build`：通过（exit 0）
- `pnpm db:migrate:local`：通过
- `test.skip` / `test.only`：无

## 设计偏离

- 无偏离
- Dashboard「已录入联系人机构」为切片 1 临时口径，API 字段为 `organizationsWithContactsEntered`，未冒充最终「已建立关系」

## 已知限制与待办

- F06 Preview migration/部署/备份恢复演练待 Cloudflare 授权
- 切片 1 总体验收第 8 项（Codex 终审 + 用户业务验收）未做；按用户指示不进入切片 2
- 机构树懒加载，刷新页面后子节点需展开或搜索才能看到
- 新增任职仍用机构 ID 输入框

## Git

- 上一子任务提交：`f481dab842fab6b353f5dd0df5e9877238fbcd32`（1E）；docs `131725a`
- 当前提交：`2b303541705c37a72934212b69fd67e9eef07e1f`
- 工作区：本报告提交后应干净
