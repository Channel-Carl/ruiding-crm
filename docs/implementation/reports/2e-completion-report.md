# 切片 2 / 子任务 2E 完成报告（切片 2 收口）

## 完成的验收项

- 2E01：通过。`tests/e2e/slice02-journeys.spec.ts` 六条旅程全部稳定通过（与切片 1 共 14 passed）：
  1. 机构树（大学→学院→课题组）+ 老师任职 → UI 新建科研项目 → API 打研究方向标签 → UI 新建采购需求；
  2. Pipeline UI 从需求新建 lead 商机 → API 配产品/干系人/竞品 → 键盘菜单换阶段到参数锁定（跨级原因弹窗）；
  3. 工作台“快速跟进”记录现场演示为有效推进并创建下一步待办 → API 验证 `lastMeaningfulActivityAt` 非空且时间轴包含 activity 事件；
  4. 暂停 → 详情恢复 → 失败（日期+原因）→ 重开后续机会 → 看板出现“（后续机会）”卡片，原商机结局保留；
  5. 双写者并发：对手先 PATCH 后，本浏览器以过期版本保存产品方案 → UI 显示“数据已被其他人更新，请刷新后重试”；
  6. 只读/无权限：未登录直接 POST /opportunities 被 401 拒绝；仅 work:view 账号的时间轴裁剪由集成测试覆盖。
- 2E02：通过。本切片全部路由使用统一 `{data,requestId}` / `{error:{code,message,fields},requestId}` 信封与共享错误码表。
- 2E03：通过。`tests/integration/slice02-query-plan.test.ts` 七条关键查询 EXPLAIN QUERY PLAN 全部命中冻结索引（项目组织、需求预算+采购日、Pipeline 阶段、停滞 partial、活动按商机、待办执行人 partial、阶段历史）。
- 2E04：本地代理达标。`tests/integration/slice02-perf.test.ts` 合成 400 商机 / 5,000 活动 / 2,000 待办后：Pipeline 列表 2ms、商机活动页 2ms、待办列表 3ms、时间轴活动查询 1ms（远低于 800ms 目标）。万级活动的完整规模与 Preview P95 属外部待办（无 Cloudflare 授权），已在最终报告标注。
- 2E05：通过。lint、typecheck、unit 52、integration 87、E2E 14、build 全绿；`.skip`/`.only` 全仓搜索为零（`test.skip()` 分支已删除）。
- 2E06：通过。0001+0002 空库应用、从 0001 增量升级及外键检查持续由 `slice02-migration.test.ts` 自动验证（本次回归再次通过）。
- 2E07：工作区干净，本报告即切片完成证据；对话精华已更新。

## 本子任务新增/修改

- `tests/integration/slice02-query-plan.test.ts`（新增）：7 条查询计划断言。
- `tests/integration/slice02-perf.test.ts`(新增)：合成规模冒烟 + 计时输出（报告留痕）。
- `tests/integration/slice02-guard-probe.test.ts`(新增)：guarded batch 版本守卫在 D1 层中止并回滚的探针回归（源于 E2E 发现的疑点复核）。
- `tests/e2e/slice02-journeys.spec.ts`（新增六条旅程）、`tests/e2e/helpers.ts`（login 增加元素等待，消除初始化跳转竞态）。
- 页面补齐：Pipeline「新建商机」对话框；工作台「快速跟进」表单（含有效推进与下一步待办）；商机详情接入统一时间轴、状态/参数影响中文化、未保存更改离开确认。

## 数据库变更

- 无新 migration。

## 执行命令

- `pnpm lint` / `pnpm typecheck`：通过
- `pnpm test`：52 passed
- `pnpm test:integration`：20 files / 87 passed
- `pnpm test:e2e`：14 passed（9 切片1 + health + 6 切片2 中 2E-1/2 合并为 1 条）
- `pnpm build`：通过

## 设计偏离

- 无偏离。说明两点：
  - E2E 旅程 1 的“打标签”经 API 完成（项目标签编辑器留待后续切片统一组件），标签展示在详情计数中验证；
  - 性能验收采用本地缩比代理（400/5k/2k），Preview 万级 P95 为外部待办而非豁免。

## 已知限制与未完成项

- 表单仍以 ID 输入为主（机构/需求/商机选择器组件化留待切片 4/5 统一优化）。
- 时间轴事件标题部分为英文 action 串，中文文案在 5B 统一时间轴时一并处理。

## Git

- 上一提交：`095c9e8`（feat(slice-2d)）
- 当前提交：见 git log（feat(slice-2e): close slice 2 with e2e journeys and query plans）
- 工作区：本报告提交后应干净
