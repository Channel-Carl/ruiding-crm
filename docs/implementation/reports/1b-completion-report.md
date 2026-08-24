# 切片 1 / 子任务 1B 完成报告

## 完成的验收项

- B01：通过。`tests/integration/auth.test.ts`：缺少或错误 `X-Bootstrap-Token` 的 `POST /api/v1/setup/admin` 均返回 403。
- B02：通过。同一测试并发两个不同用户名的初始化请求，恰好一个 201，另一个 409 `ALREADY_INITIALIZED`。
- B03：通过。登录 `Set-Cookie` 含 `__Host-rd_session`、`Path=/`、`HttpOnly`、`Secure`、`SameSite=Lax`，且不含 `Domain=`；D1 `session.token_hash` 不等于 Cookie 原文；登录 JSON 不含 `password_hash` / `password_salt` / `token_hash`。
- B04：通过。未知账号与错误密码返回相同 401 `INVALID_CREDENTIALS` 文案；独立 IP 上 5 次失败后第 6 次 429 `RATE_LIMITED`。错误 Origin 的登录返回 403。
- B05：通过。停用账号后原会话访问 `/auth/me` 立即 401。
- B06：通过。重置密码后旧密码 401、旧会话 401；临时密码登录 `mustChangePassword=true`，除 me / change-password / logout 外（如 `/account-options`）返回 403 `PASSWORD_CHANGE_REQUIRED`。
- B07：通过。最后一个有效管理员降级或停用均返回 422。
- B08：通过。无 `system` 权限账号访问 `/system/accounts` 返回 403；侧栏仅在 `canView('system')` 时显示「账号管理」。
- B09：通过。`edit=1` 且 `view=0` 的完整权限矩阵返回 422；合法矩阵写入成功。
- B10：通过。审计包含 `setup.admin`、`auth.login`、`auth.login_failed`、`account.create`、`account.update`、`account.reset_password`、`account.permissions`。
- B11：通过。单元测试剥离 password/salt/hash/token/cookie；集成测试审计 JSON 不含密码、盐、哈希或临时密码明文。

## 修改文件

- `shared/src/schemas/auth.ts`：setup / login / 改密 / 账号 / 权限 Zod 与 DTO
- `api/src/lib/crypto.ts`、`constants.ts`、`origin.ts`、`audit-sanitize.ts`、`parse-json.ts`：口令哈希、会话 Cookie、Origin、审计脱敏
- `api/src/db/repositories/account.repository.ts`、`api/src/db/transaction/audit-and-settings.ts`
- `api/src/modules/auth/*`：setup、login/logout/me/change-password、account-options
- `api/src/modules/system/account.service.ts`、`system.route.ts`：账号 CRUD、权限矩阵、审计列表
- `api/src/middleware/origin.ts`、`session.ts`：Origin 校验、会话装载、`requireAuth` / `requireAdmin` / `requireModule`
- `web/src/api/auth.ts`、`stores/auth.ts`、`layouts/AppLayout.vue`、Setup/Login/ChangePassword/Accounts 页面
- `tests/integration/auth.test.ts`、`tests/unit/auth-primitives.test.ts`
- `.dev.vars.example`、`README.md`：本地 bootstrap 说明（不含真实 Secret）

## 数据库变更

- 本子任务无新 migration（沿用 `0001_slice_01_foundation.sql`）
- `pnpm db:migrate:local`：`No migrations to apply!`
- 初始化管理员、全模块权限、默认 `system_setting` 与 `setup.admin` 审计由 `D1.batch()` 原子写入
- Preview/production：未授权，未执行远程 migration

## 执行命令

- `pnpm lint`：通过（exit 0）
- `pnpm typecheck`：通过（exit 0）
- `pnpm test`：通过，8 files / 26 tests
- `pnpm test:integration`：通过，5 files / 17 tests
- `pnpm build`：通过（exit 0）
- `pnpm db:migrate:local`：通过，无新 migration
- `pnpm test:e2e`：1B 任务包未要求；Playwright 浏览器未安装
- `test.skip` / `test.only`：无

## 设计偏离

- 无偏离

## 已知限制与待办

- 账号列表当前为 `ORDER BY id ASC LIMIT 100`，尚未改为后续切片统一的 `{items,page,pageSize,total}` 信封
- Preview/production 部署与远程 D1 仍待授权
- Cron `scheduled()` 仍为 no-op
- 前端生产包含完整 Element Plus，体积较大
- 本地 `.dev.vars` 不得提交；测试用 `BOOTSTRAP_TOKEN` 仅存在于 Vitest miniflare bindings

## Git

- 上一子任务提交：`360c5fb`（docs 记录 1A 完成哈希）；功能提交 `10688d76e467267589567d4226f409f70c1a72c4`
- 当前提交：`fa9936a65fb143e501f180166f78610c8f424de7`
- 工作区：干净
