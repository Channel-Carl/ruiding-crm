# 切片 1 / 子任务 1E 完成报告

## 完成的验收项

- E01：通过。`tests/integration/contact.test.ts` 可为同一联系人新增当前兼职任职，当前主要任职始终只有一条。
- E02：通过。结束旧任职后再建新单位任职，历史机构仍可见，新单位成为当前主要任职。
- E03：通过。结束日期早于开始日期返回 422 `VALIDATION_ERROR`，任职 `endDate` 保持为空。
- E04：通过。`138-0000-1111` 与 `(138) 0000 1111` 规范化相同，未确认时 422 并带 `confirmDuplicate`；确认后可创建。
- E05：通过。按高校 `includeDescendants=true` 能找到课题组联系人；不含下级时找不到。
- E06：通过。无 `customer_map:view` 账号访问列表/详情返回 403，响应不含电话和邮箱。
- E07：通过。归档后任职和研究方向仍在详情与数据库中；默认列表隐藏，`includeArchived=true` 可见。
- E08：通过。合并迁移任职与课题、来源归档、`entity_merge_map` 与审计存在；错误 `previewHash` 和错误 `targetRowVersion` 返回 409，来源未归档。审计快照不含完整联系方式。

## 修改文件

- `shared/src/schemas/contact.ts`：联系人 / 任职 DTO 与 Zod
- `api/src/db/repositories/contact.repository.ts`
- `api/src/modules/contact/contact.service.ts`、`contact.route.ts`
- `api/src/app.ts`：挂载联系人路由
- `api/src/lib/audit-sanitize.ts`：审计快照剔除 phone/email/wechat
- `web/src/api/contact.ts`、`ContactsPage.vue`、侧栏与路由
- `web/src/modules/organization/OrganizationMapPage.vue`：从机构详情预填新建联系人
- `tests/integration/contact.test.ts`、`tests/unit/auth-primitives.test.ts`

## 数据库变更

- 无新 migration
- `pnpm db:migrate:local`：`No migrations to apply!`
- Preview 未授权

## 执行命令

- `pnpm lint`：通过（exit 0）
- `pnpm typecheck`：通过（exit 0）
- `pnpm test`：通过，9 files / 28 tests
- `pnpm test:integration`：通过，8 files / 29 tests
- `pnpm build`：通过（exit 0）
- `pnpm db:migrate:local`：通过
- `pnpm test:e2e`：1E 未要求
- `test.skip` / `test.only`：无

## 设计偏离

- 无偏离

## 已知限制与待办

- 额外提供 `GET /contacts/:id/merge-preview` 以返回一次性 `previewHash`，未改表
- 前端新增任职仍用机构 ID 输入；列表筛选 `topicId`/`ownerAccountId` 已在 API 支持，页面以 URL 中的 q/机构/职称/含下级为主
- Preview/production 仍待授权

## Git

- 上一子任务提交：`198b73a75988b1174383e136eb894af608fafecc`（1D）；docs `ea470ce`
- 当前提交：`f481dab842fab6b353f5dd0df5e9877238fbcd32`
- 工作区：干净
