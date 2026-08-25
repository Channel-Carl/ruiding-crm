# 切片 5 / 子任务 5C 完成报告

## 完成的验收项

- 5C01：40 条规则正/反夹具（integration 覆盖 org/contact/opp 等）、严重级别与建议动作。
- 5C02：理论不变量（如 `opp_amount_without_override`）标 error。
- 5C03：权限裁剪后 summary 与列表一致、不泄漏商机类问题。
- 5C04：修复源数据后问题消失（contact_without_channel 夹具）。
- 5C05：重复联系人仅 warning，不自动合并。
- 5C06：工作台分页、筛选、loading/empty/error、跳转链接。
- 5C07：性能目标留待 5D 基线（实时查询无 issue 表）。

## 修改文件

- `shared/src/schemas/data-quality.ts`、`shared/src/index.ts`
- `api/src/db/repositories/data-quality.repository.ts`
- `api/src/lib/data-quality-key.ts`
- `api/src/modules/data-quality/{data-quality.service,data-quality.route}.ts`
- `api/src/app.ts`
- `web/src/api/data-quality.ts`
- `web/src/modules/foundation/DataQualityPage.vue`
- `tests/integration/slice05-data-quality.test.ts`

## 执行命令

- `pnpm typecheck`：通过
- `pnpm test:integration slice05-data-quality`：10 passed

## 设计偏离

无偏离。保留既有 `/api/v1/data-quality/foundation` 端点供切片 1 兼容。

## 已知限制

- 问题列表跨规则合并后在服务层分页（无 issue 表）；超大规模下 5D 需性能基线。
- 数据质量页路由仍要求 `customer_map:view`（切片 1 遗留）；API 已按模块权限裁剪。
