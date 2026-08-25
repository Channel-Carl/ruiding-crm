# 切片 2 / 子任务 2B 完成报告

## 完成的验收项

- 2B01：通过。`tests/integration/slice02-research.test.ts`：未登录 401；仅 `research:view` 的账号可读列表（200）但创建项目/需求返回 403；管理员全通过。服务端中间件 `requireModule('research', view/edit/archive)` 逐路由挂载，不可绕过。
- 2B02：通过。项目/需求 CRUD、分页（page/pageSize/total）、筛选（q/organizationUnitId/ownerAccountId/status/topicId/archived，需求另含 budgetStatus/procurementMethod/purchaseDateFrom/To）、排序白名单默认 `updated_at DESC,id DESC`、归档/恢复动作全部可用并断言响应。
- 2B03：通过。项目相邻状态 planning→applying 成功；跨级 applying→completed 返回 409 `PROJECT_STATUS_TRANSITION_INVALID`；取消缺原因返回 422；completed/cancelled 后禁止改状态。需求 fulfilled 仅能由 identified/validating/active 进入；reopen 清空 fulfillment_result/fulfilled_date；cancel 清空二者且 cancelled 再取消被拒。
- 2B04：通过。需求组织等于项目组织或其后代才可保存，否则 422 `NEED_ORGANIZATION_MISMATCH`（递归 CTE 验证子树）；负责人/主要联系人在组织树内无当前任职时允许保存并返回 warnings 数组（不伪造任职）；主题替换拒绝已停用研究方向（422）。
- 2B05：通过。过期 rowVersion 写入返回 409 `STALE_WRITE`，前端页面统一以 ApiClientError 展示错误消息。
- 2B06：通过。项目详情 needCount/activeNeedCount 与数据库 COUNT 一致；需求详情 opportunityCount/openOpportunityCount/activityCount 同样来自实时查询。
- 2B07：通过。四个新页面均有 loading 骨架、empty、错误 alert、403 提示文案与详情 404 空态；筛选写入 URL query 可刷新恢复；窄屏使用卡片式描述布局（el-descriptions 单列换行），未用超宽表格承载全部字段。
- 2B08：通过。create/update/status/topics/fulfill/reopen/cancel/archive/restore 全部写入 audit_log（测试直接查库断言 action 存在），快照只含名称/状态/预算等非敏感字段。

## 修改文件与用途

- `api/src/db/repositories/research-project.repository.ts`（新增）：项目查询、计数、主题读取。
- `api/src/db/repositories/procurement-need.repository.ts`（新增）：需求查询、商机/活动计数、递归 CTE 组织树判断与联系人任职检查。
- `api/src/modules/research/research-project.service.ts` / `.route.ts`（新增）：项目状态机（相邻转移 + 取消需原因）、归档守卫、guardedAudit batch 主题替换。
- `api/src/modules/research/procurement-need.service.ts` / `.route.ts`（新增）：需求 fulfill/reopen/cancel 状态机、fulfilled 后禁止改预算归属、归档活动商机守卫。
- `api/src/app.ts`：注册两条路由。
- `shared/src/schemas/research-project.ts`、`procurement-need.ts`：新增 detail DTO（含 topicIds、显示名、关联计数、warnings）。
- `web/src/api/research.ts`（新增类型化 client）、`web/src/modules/research/*Page.vue` ×4（新增列表/详情页）、`web/src/router/index.ts`、`AppLayout.vue` 导航。
- 测试：`tests/integration/slice02-research.test.ts`（新增 4 条集成测试）。

## 数据库变更

- 无新 migration（复用 0002）。

## 执行命令

- `pnpm lint`：通过（exit 0）
- `pnpm typecheck`：通过（exit 0）
- `pnpm test`：46 passed
- `pnpm test:integration`：15 files / 68 passed
- `pnpm test:e2e`：9 passed（回归）
- `pnpm build`：通过
- `test.skip` / `test.only`：无

## 设计偏离

- 无偏离。说明两点任务包内解释：
  - 项目“跨级/从终态恢复须专用动作”：V1 API 清单中不存在该专用端点，因此按最严格口径直接拒绝（409），与验收项“非法跨级被拒绝”一致；
  - 项目归档守卫按“存在任何未归档需求即 409”的字面语义实现（含 cancelled 未归档需求），需求先归档后项目才可归档，由测试锁定。

## 已知限制与未完成项

- 负责人/联系人选择仍为 ID 输入框（与切片 1 现状一致，交互优化留待 2E 统一处理）。
- 时间轴入口在详情页尚未展示（2D 提供 timeline API 后接入）。

## Git

- 上一提交：`be49fde`（feat(slice-2a)）
- 当前提交：见 git log（feat(slice-2b): implement research projects and procurement needs）
- 工作区：本报告提交后应干净
