# 切片 2 / 子任务 2C 完成报告

## 完成的验收项

- 2C01：通过。`tests/unit/enums-slice02.test.ts` 锁定 8 阶段顺序与冻结默认概率（5/15/25/45/60/75/85/95）；前端 Pipeline 使用同一 `OPPORTUNITY_STAGES` 常量渲染列与菜单；集成测试验证创建 lead 商机默认概率 5 且首条阶段历史 `from_stage=NULL`。
- 2C02：通过。change-stage 在同一 D1 batch 内完成：guardedAudit（版本守卫，守卫失败时 NULL action 使整批回滚）→ 版本条件更新（含 `last_meaningful_activity_at=now`、默认概率带出）→ 阶段历史插入；测试断言更新生效、历史计数增加、审计存在；stale rowVersion 返回 409。
- 2C03：通过。stage 非 lead 缺需求返回 422 `OPPORTUNITY_NEED_REQUIRED`；非法状态字段组合由 DB CHECK（2A04）+ service（win/lose/hold 字段组互斥清空）双层拒绝。
- 2C04：通过。产品替换后金额自动取安全整数行合计（0 元与大额边界见单元测试 `sumLineAmounts` 溢出抛错）；手工覆盖必须给 `amountOverrideReason`（缺省 422）；显式置空覆盖原因时同批恢复明细汇总（480000→520000 断言）。
- 2C05：通过。Pipeline 汇总按 stage 全量聚合、卡片限流 perStageLimit≤50；集成测试将接口 count/amount/weighted 与独立 SQL GROUP BY 结果逐阶段比对，加权金额使用共享的“先累计后一次舍入”函数。
- 2C06：通过。健康度/停滞为查询时计算：blocked 优先、>阈值为 stale、≥80% 为 attention；30/45/21 天配置可由 `system_setting` 覆盖（坏 JSON 回退冻结默认值并有单测）；Asia/Shanghai 日历日边界（16:30Z 属次日、恰好阈值日=attention、超 1 天=stale）有单测；列表筛选 missingNextAction/health 走 SQL 条件实现。
- 2C07：通过。产品去重（OPPORTUNITY_PRODUCT_DUPLICATE）、停用产品拒绝、干系人复合主键防重（DB 层）与联系人不存在拒绝；干系人任职不在商机组织树内保存成功但返回 warnings。
- 2C08：通过。Pipeline 卡片同时支持 HTML5 拖拽与键盘可达的下拉菜单换阶段，二者共用同一 API 调用；422 要求原因时弹出输入框二次提交；失败后重新加载服务端状态并保留错误提示（UI 与服务端最终一致）。
- 2C09：通过。won/lost 后普通 PATCH 触碰核心字段返回 409 `OPPORTUNITY_TERMINAL_EDIT_FORBIDDEN`；reopen 仅对 won/lost 开放，创建 `previous_opportunity_id` 指向原商机的 open 商机并写首条历史与审计，原商机结局保持不变（DB 断言 lost）。
- 2C10：通过。opportunity 全部路由挂 `requireModule('opportunity', view/edit/archive)`：未登录 401（读+写），管理员放行；view/edit/archive 分层由中间件统一保证。

## 修改文件与用途

- `shared/src/schemas/opportunity.ts`：detail DTO（products/stakeholders/competitors/warnings/health/staleDays/missingNextAction）、Pipeline 类型与共享加权金额函数。
- `api/src/lib/opportunity-math.ts`（新增）：停滞配置解析、上海日历日差、健康度、缺下一步、安全整数行合计。
- `api/src/db/repositories/opportunity.repository.ts`（新增）：列表（全部筛选 + 排序白名单 + LIKE 转义）、pipeline 聚合与限流、子表读取。
- `api/src/modules/research/opportunity.service.ts` / `.route.ts`（新增）：create/get/list/pipeline/change-stage/win/lose/hold/resume/reopen/archive/restore/products/stakeholders/competitors/stage-history。
- `api/src/app.ts`：注册路由。
- `web/src/api/opportunity.ts`、`OpportunitiesPipelinePage.vue`（8 列横向看板）、`OpportunityDetailPage.vue`（概览/产品/干系人/竞品/阶段历史/跟进待办六区）、router 与导航。
- 测试：`tests/unit/opportunity-math.test.ts`（6 条）、`tests/integration/slice02-opportunity.test.ts`（5 条）。

## 数据库变更

- 无新 migration。

## 执行命令

- `pnpm lint`：通过
- `pnpm typecheck`：通过
- `pnpm test`：13 files / 52 passed
- `pnpm test:integration`：16 files / 73 passed
- `pnpm test:e2e`：9 passed
- `pnpm build`：通过
- `test.skip` / `test.only`：无

## 设计偏离

- 无偏离。说明：win 动作保留原 stage（设计 §6.1 “关闭后保留最后阶段”），未把 stage 强制改为 commercial。

## 已知限制与未完成项

- 详情页干系人/产品编辑暂用文本行格式（ID,数量,单价），2E 统一优化交互。
- 阶段历史在详情页仅提示条目数，完整时间轴展示在 2D timeline API 后接入。

## Git

- 上一提交：`2f60f1d`（feat(slice-2b)）
- 当前提交：见 git log（feat(slice-2c): implement opportunity pipeline）
- 工作区：本报告提交后应干净
