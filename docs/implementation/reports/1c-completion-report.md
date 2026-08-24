# 切片 1 / 子任务 1C 完成报告

## 完成的验收项

- C01：通过。`tests/integration/catalog.test.ts`：`EcoFlux / EF-100` 创建成功后，`eco-flux / EF 100` 返回 409 `DUPLICATE_PRODUCT`，`fields.existingName` 指向已有规范项。
- C02：通过。将根节点移动到自身或后代返回 422 `TREE_CYCLE`；移动失败后树结构与移动前 `data` 一致。单元测试 `tests/unit/tree.test.ts` 覆盖环检测。
- C03：通过。停用产品后默认列表不含该项，`GET /api/v1/products/:id` 与 `includeInactive=true` 仍返回历史记录。停用研究方向后，默认树选择器不再出现该父节点，启用子节点仍作为可选根出现。
- C04：通过。无 `system:edit` 的已登录用户可读产品列表（200），`POST /products` 返回 403。
- C05：通过。产品列表与研究方向树页面均有 loading（skeleton）、empty、error（alert）；筛选写入 URL（`q/brand/category/includeInactive/page`）。

## 修改文件

- `shared/src/schemas/catalog.ts`：产品与研究方向 DTO / Zod
- `api/src/lib/tree.ts`、`query.ts`、`actor.ts`
- `api/src/db/repositories/product.repository.ts`、`research-topic.repository.ts`
- `api/src/modules/catalog/*`：产品与研究方向服务/路由
- `web/src/api/catalog.ts`、`ProductsPage.vue`、`TopicsPage.vue`、侧栏与路由
- `tests/integration/catalog.test.ts`、`tests/unit/tree.test.ts`

## 数据库变更

- 无新 migration
- `pnpm db:migrate:local` 预期仍为 `No migrations to apply!`
- Preview 未授权

## 执行命令

- `pnpm lint`：通过（exit 0）
- `pnpm typecheck`：通过（exit 0）
- `pnpm test`：通过，9 files / 28 tests
- `pnpm test:integration`：通过，6 files / 19 tests
- `pnpm build`：通过（exit 0）
- `pnpm test:e2e`：1C 未要求
- `test.skip` / `test.only`：无

## 设计偏离

- 无偏离

## 已知限制与待办

- 额外提供只读 `GET /api/v1/products/:id`，便于停用项历史详情，未改表结构
- 产品列表为 offset 分页信封 `{items,page,pageSize,total}`，排序列白名单
- Preview/production 仍待授权
- C05 由页面状态覆盖，无 Playwright 浏览器验证

## Git

- 上一子任务提交：`fa9936a65fb143e501f180166f78610c8f424de7`（1B）；docs `1b8ee3a`
- 当前提交：`167d26b453d503f3aacce4107b48a3d09fe3c428`
- 工作区：干净
