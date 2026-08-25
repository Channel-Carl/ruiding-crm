# 切片 4 / 子任务 4B 完成报告

## 完成的验收项

- 4B01–4B10：设备来源规则、合同生成/拆分、生命周期动作、序列号规范化唯一、归档守卫、保修派生、快捷筛选、权限与乐观锁 — 由 `tests/integration/slice04-asset.test.ts`（6 项）与 `tests/unit/warranty.test.ts`（4 项）覆盖。

## 修改文件

- `api/src/lib/{asset-normalize,warranty}.ts`
- `api/src/db/repositories/asset.repository.ts`
- `api/src/modules/asset/{asset.service,asset.route}.ts`
- `shared/src/schemas/asset.ts`（列表/生成/恢复/历史 schema）
- `web/src/api/asset.ts`、`web/src/modules/asset/*`
- `api/src/app.ts` 注册 assetRoutes

## 执行命令

- `pnpm typecheck` / `pnpm lint` / `pnpm build`：通过
- `pnpm test:integration slice04-asset`：6 passed
- `pnpm test:e2e slice04-journeys`：含 4F-1 设备生成旅程

## 设计偏离

无偏离。

## 已知限制

- Preview 人工验收为外部待办。
