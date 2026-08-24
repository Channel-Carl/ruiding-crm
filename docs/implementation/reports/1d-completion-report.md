# 切片 1 / 子任务 1D 完成报告

## 完成的验收项

- D01：通过。`tests/integration/organization.test.ts` 可创建高校→实验室→课题组（缺少学院层），也可补学院节点。
- D02：通过。`GET /organization-units/roots` 与 `/:id/children` 只返回直接子节点及 `hasChildren`，不一次加载整树。
- D03：通过。将根节点移动到后代返回 422 `TREE_CYCLE`，`parentId` 保持 `null`。
- D04：通过。同父近似名（去空白后相同）返回 422 并可 `confirmSimilar: true` 保存；不同父节点的同名不被阻断。
- D05：通过。名称、简称、别名搜索均能命中并返回祖先路径；内部公司节点默认不出现在搜索结果。
- D06：通过。无 `customer_map` 权限账号归档返回 403。
- D07：通过。父节点存在未归档子节点时归档返回 422 `ACTIVE_CHILDREN_EXIST` 并带 `childCount`。
- D08：通过。同一 `rowVersion` 并发 PATCH，结果为 200 + 409 `STALE_WRITE`。
- D09：通过。合并后别名与研究方向落到目标，来源归档，`entity_merge_map` 与 `organization.merge` 审计存在。
- D10：通过。错误 `previewHash` 返回 409，来源仍未归档；版本校验失败时 D1 batch 整批中止。

## 修改文件

- `shared/src/schemas/organization.ts`：机构 DTO / Zod
- `api/src/db/repositories/organization.repository.ts`
- `api/src/modules/organization/organization.service.ts`、`organization.route.ts`
- `web/src/api/organization.ts`、`OrganizationMapPage.vue`、侧栏与路由
- `tests/integration/organization.test.ts`

## 数据库变更

- 无新 migration
- `pnpm db:migrate:local`：`No migrations to apply!`
- Preview 未授权

## 执行命令

- `pnpm lint`：通过（exit 0）
- `pnpm typecheck`：通过（exit 0）
- `pnpm test`：通过，9 files / 28 tests
- `pnpm test:integration`：通过，7 files / 22 tests
- `pnpm build`：通过（exit 0）
- `pnpm db:migrate:local`：通过
- `pnpm test:e2e`：1D 未要求
- `test.skip` / `test.only`：无

## 设计偏离

- 无偏离

## 已知限制与待办

- 额外提供 `GET /organization-units/:id/merge-preview` 以返回一次性 `previewHash`，未改表
- 前端树使用占位子节点实现懒加载展开；移动/合并对话框用父节点 ID，后续可改为路径选择器
- Preview/production 仍待授权

## Git

- 上一子任务提交：`167d26b453d503f3aacce4107b48a3d09fe3c428`（1C）；docs `6ff5f94`
- 当前提交：`198b73a75988b1174383e136eb894af608fafecc`
- 工作区：干净
