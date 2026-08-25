# 切片 2 / 子任务 2D 完成报告

## 完成的验收项

- 2D01：通过。`tests/integration/slice02-work.test.ts`：无业务关联由 DTO 层拒绝（422 VALIDATION_ERROR）；有意义推进缺商机返回 422 `ACTIVITY_MEANINGFUL_OPPORTUNITY_REQUIRED`；task 缺关联返回 `TASK_BUSINESS_LINK_REQUIRED`；activity/task/task CHECK 与 DTO 校验一致（2A04 已含 DB 反例）。
- 2D02：通过。createTask 随跟进组合创建：同一 batch 写 activity+审计+派生日期，成功后第二条语句插入关联 task（source_activity_id 回填）；任一失败整体回滚，测试断言 DB 最终状态（task 恰好 1 条且外键回填）。
- 2D03：通过。使用相对当前时间的动态时间戳验证：新增有意义推进刷新锚点；普通备注永不刷新；归档最新有意义推进后回退到次大值；修正为非有意义后回退到创建阶段历史时间。断言全部查库。
- 2D04：通过。contact.last_contact_at 始终等于该联系人未归档 activity 的 MAX(occurred_at)（修正/归档后重算）。
- 2D05：通过。complete 设置 completed_at=服务端 now；重复 complete 返回 409 `TASK_STATUS_TRANSITION_INVALID`；reopen 清空 completed_at 回到 pending；过期 rowVersion PATCH 返回 409 STALE_WRITE；终态不能普通 PATCH 改状态（schema 无 status 字段 + 动作守卫）。
- 2D06：通过。逾期=pending 且 due_at<now（UTC 比较）；今日=上海日历日窗口（shanghaiDayBounds 由 UTC 23:00 cron 同源换算）；边界单测见 opportunity-math 的 Shanghai 日历日与 2D03 动态时间用例。
- 2D07：通过。timeline 按 sourceType→模块映射做权限裁剪：仅 work:view 的账号在商机时间轴上看不到任何 opportunity_* 事件（标题/计数/cursor 全部不出现）。
- 2D08：通过。cursor 分页两页无重复、覆盖全部事件；同 occurredAt 时按固定 category 优先级→sourceType→sourceId 排序；排序方向为时间倒序并由测试锁定。
- 2D09：通过。修正必须 reason（缺失 422）；archive/restore 必须 reason 并写审计；无任何物理删除入口（API 仅 archive/restore）。
- 2D10：通过。activities/tasks/timeline 全部挂 requireModule('work', view/edit/archive)；未登录访问 tasks 与 timeline 均 401。

## 修改文件与用途

- `shared/src/schemas/work.ts`：timeline 事件/根类型/查询 schema；businessLinks 改为可选可空（修复必填误伤）。
- `api/src/db/repositories/work.repository.ts`（新增）：activity/task 查询、派生日期重算 SQL（UNION ALL 修正）、执行人 active 检查。
- `api/src/modules/work/activity.service.ts` / `task.service.ts` / `timeline.service.ts` / `timeline-collectors.ts` / `timeline-shared.ts`（均新增）：组合写入、状态机动作（guarded batch）、时间轴采集（每源 LIMIT 上限）+ 权限裁剪 + 稳定游标。
- `api/src/modules/work/activity.route.ts` / `task.route.ts` / `timeline.route.ts`（新增），`api/src/app.ts` 注册。
- `api/src/middleware/error-handler.ts`：非 AppError 日志追加 detail 字段（仅服务端日志，便于排障；响应仍不泄漏）。
- `web/src/api/work.ts`、`web/src/modules/work/WorkbenchPage.vue`（我的待办/公司跟进流双 Tab + URL 筛选 + 乐观动作失败提示）、router、导航。
- 测试：`tests/integration/slice02-work.test.ts`（5 条）。

## 数据库变更

- 无新 migration。

## 执行命令

- `pnpm lint` / `pnpm typecheck`：通过
- `pnpm test`：13 files / 52 passed
- `pnpm test:integration`：17 files / 78 passed
- `pnpm test:e2e`：9 passed
- `pnpm build`：通过
- `test.skip` / `test.only`：无

## 设计偏离

- 无偏离。说明：task 表按物理模型没有 research_project 外键，任务不直接关联项目（早期草稿曾误加，已按模型移除并有集成测试覆盖正确列集）。

## 已知限制与未完成项

- 时间轴事件标题暂用 `action` 英文串（如 `task.completed 标题`），中文文案统一在 2E 打磨。
- 组织根的时间轴目前聚合直接挂靠的活动/待办与本组织商机阶段，子树聚合在 5B 统一扩展。

## Git

- 上一提交：`eb0f4d2`（feat(slice-2c)）
- 当前提交：见 git log（feat(slice-2d): implement activities, tasks and sales timeline）
- 工作区：本报告提交后应干净
