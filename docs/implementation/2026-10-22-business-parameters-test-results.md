# 系统业务参数管理：测试执行报告

原始测试日期：2026-10-22；整改与复验日期：2026-10-23。执行依据：[测试交接与验收计划](2026-10-22-business-parameters-test-plan.md)。

当前结论：**已修复已发现的执行失败，复验通过，已部署 Preview**（版本 `a473917d-e039-420c-a4c4-c60b2d4eb87c`）；完整验收矩阵仍有覆盖限制，见 0.3，不等于全参数全场景验收完成。

2026-10-22 原始结论（历史记录）：**测试已执行，未达到“全量通过”**。类型检查、构建、定向单测、定向集成、全量单测和业务参数桌面 E2E 通过；全量集成有 1 项可复现的超时失败；第 3～8 节仍有明确覆盖缺口；格式与 lint 有 3 处错误 / 6 个文件待格式化。未部署任何环境。

## 0. 2026-10-23 整改与复验（当前状态）

用户本轮授权：检查本报告，发现问题先修复，验证后部署 Preview。此前暂停测试限制已由本轮授权更新；不发布生产、不提交或推送 Git。当前源码仍来自含既有性能优化/RFM/业务参数的未提交工作区，不从仅含 HEAD 的副本发布。以下第 1～10 节及附录 A 保留 **10 月 22 日历史原始结果**；当前结论和剩余边界以本节为准。

### 0.1 修复结果

| 项目 | 本轮处理及证据 |
| --- | --- |
| T-01 维护提醒超时 | 剖析确认同一计划按收件人重复读取，维护专用/通用两次核对重复查询，无负责人时多次展开管理员。改为维护任务统一核对计划与接收范围、分页批读计划、只展开一次收件人；删除旧逐通知读取及维护通用二次核对。未加缓存/兼容开关，未放宽原 5 秒上限；保留实时写入权限和原子审计。 |
| SQL 与耗时 | 相同完整测试文件 Jan28 调度 prepare 计数 317→139，Jan29 353→175；长用例剖析 2567→1678ms。第一次修后全量负载该用例 2886ms，通过原 5 秒断言。前后日志 `output/business-parameters-profile-{file,after}-20261023.log`；这是本地固定夹具结果，不是线上 SLA。 |
| T-03/T-04 lint/格式 | 改 const、移除未用 yuan、模板联合类型移至 script 辅助函数；格式化报告列出的 6 个文件。实改范围 ESLint/Prettier 通过。 |
| T-05/T-06 旧桌面测试 | ProductPicker 实为 Element Plus combobox/option，改用真实控件与按型号定位明细，删除过期占位符/表格行/输入序号定位。slice03 公共登录先 bootstrap；完整四条旅程通过。独立 3D-7 空库复验见下表。 |
| 新暴露的密钥扫描超时 | 原递归扫描整个目录，把 Git 忽略的数据库、备份及日志计入扫描。改用 `git ls-files --cached --others --exclude-standard`，包含已跟踪文件和未忽略新源码；密钥模式断言保持，未放宽超时。全量单测通过。 |
| T-02/T-07/T-08 覆盖补充 | 新增 9 项集成与 4 项真实桌面验收，范围及仍未覆盖项见 0.3。全键保存验证不等于全键消费者全边界验证。 |

改动重点：`api/src/jobs/cron-dispatcher.ts`、`api/src/db/repositories/asset-maintenance.repository.ts`、`tests/integration/asset-maintenance.test.ts`、`tests/unit/secret-scan.test.ts`；新增 `tests/integration/business-parameters-acceptance.test.ts`、`tests/e2e/business-parameters-acceptance.spec.ts`。无新 migration、业务表、外键、状态机或依赖变更。保留其他会话既有改动。

### 0.2 当前执行结果

| 检查 | 实际结果 | 证据 |
| --- | --- | --- |
| 类型检查 | 所有项目通过 | `output/business-parameters-fixes-typecheck-20261023.log` |
| 全量单测 | 50 文件 / 231 项通过 | `output/business-parameters-fixes-unit-final-20261023.log` |
| 最终全量集成 | 78 文件 / 588 项通过，含新增 9 项 | `output/business-parameters-fixes-integration-final-20261023.log` |
| 新增集成独立复验 | 9/9 通过 | `output/business-parameters-acceptance-api-fixture-fix2-20261023.log` |
| 原业务参数 E2E + slice04 | 原参数 1 项、slice04 6 项通过 | `output/business-parameters-fixes-e2e-retry-20261023.log`（该次其他失败已在下行复验） |
| 修后定向桌面 | 新增参数 4 项 + 完整 slice03 4 项，8/8 通过 | `output/business-parameters-fixes-e2e-targeted-20261023.log` |
| 独立 3D-7 空库启动 | 1/1 通过；独立初始化和连续保存成功 | `output/business-parameters-3d7-standalone-final-20261023.log` |
| ESLint / Prettier | 实改范围均 exit 0；最后两个桌面文件另行通过 | `output/business-parameters-fixes-eslint-final-20261023.log`、`output/business-parameters-fixes-prettier-final-20261023.log` |
| 构建 | E2E webServer 与正式发布流程均构建成功；本次发布 Vite 构建 8.58s | `output/business-parameters-preview-release-20261023.log` |
| Preview | `pnpm ship:preview` exit 0；类型检查再次通过、No migrations to apply、构建上传成功 | `output/business-parameters-preview-release-20261023.log` |

发布结果：2026-10-23 从当前 `codex/performance-optimization` 工作区发布到 [Preview](https://preview.crm.reading.trade)，Worker 版本 `a473917d-e039-420c-a4c4-c60b2d4eb87c`。发布时 HEAD 仍为 `a24ed8dc3f3b13bf055de40f1c6ea9b99c28c879`，工作区 147 项改动；没有提交、推送、发布生产、远端 seed 或部署后 HTTP 探测。

15 个不同桌面场景分批取得通过证据，不能写成“一次全量 E2E 全绿”或“全仓库 E2E 全绿”。修后 8 条的 trace 已保留在 `output/business-parameters-e2e-final-evidence-20261023/`。

排查过程的失败日志也保留：新增集成首轮为重复合同号、停用账号及 job_run 复用造成的夹具串扰，修正测试后通过；桌面首轮为 Contacts 空列表不渲染表格、select 选中标签不在 input.value、RFM 视角交互/响应匹配和产品选择器旧结构。RFM 改点可见视角标签并明确断言 checked/partyRole 响应后通过，未据此更改业务代码。一次 E2E 启动在本地迁移完成后未及时退出，180 秒启动超时；后续命令临时关闭 Wrangler 遥测后成功，未修改仓库配置。独立 3D-7 首次命令用了错误的 `^3D-7:` 全标题过滤，无匹配用例，已改为 `--grep '3D-7:'`；无匹配不计为测试通过。

### 0.3 新覆盖和剩余边界

- **102 项参数**：逐项经真实 service 分组保存、读取、审计 before/after/操作者/原因核对，再恢复平台初始值；比较指定合同、回款、库存及设备表事实不变。补缺行/旧值兼容、缺行首次 CAS、停用管理员、库存全局继承/覆盖 0/清除/等值边界。
- **消费者**：补回款计划默认关闭及精确窗口、发货后未全额回款阈值、质保/预约窗口，以及耗材/校准各自窗口、类型启停、接收范围/撤权；保护历史计划周期和事实。
- **真实桌面**：补恢复默认仅改草稿直到保存、搜索空态、键盘确认、离开取消/放弃、普通账号登录改密/拒绝管理/撤权、采购新建 USD 默认但旧 CNY 单及明细不变、RFM 平台观察期/买方与最终用户/卡片表格气泡金额一致及键盘下钻。
- **仍未穷尽**：41 个字段的每一个具体动作消费者、全部参数的 N-1/N/N+1 和覆盖恢复组合、所有报表导出/完整期间切换、全部故障注入及并发任务矩阵、桌面发货失败至成功重试完整链路和影响查询。旧矩阵“未覆盖/部分”只有上述直接补验的内容得到推进，不整体改标通过；T-02/T-07 为部分补齐，不能宣称原全量矩阵验收完成。
- **既有依赖技术债**：`pnpm audit --prod --json` 返回 2 high / 1 moderate（`output/business-parameters-release-audit-20261023.json`），涉及 source-map-js 外部 indexed source map 解析、Vue SSR 属性渲染、Hono serveStatic 双重解码。当前源码是 Vite 客户端编译、Worker ASSETS，未发现上述不可信输入路径；未使用 SSR/serveStatic，未擅自升级依赖。不将审计退出码写成 0 或声称公告已消除。

本轮以已发现故障修复、现有全量自动回归及补充验收作为 Preview 发布依据；剩余矩阵是明确的测试覆盖限制，不能当作已经验证或据此发布生产。发布后不自动进行线上 HTTP 健康探测、远端登录业务或 Cron 测试。

## 1. 版本、范围与环境

| 项目 | 实际值 |
| --- | --- |
| 仓库 | `D:/RD业务/CRM系统` |
| 分支 | `codex/performance-optimization` |
| HEAD | `a24ed8dc3f3b13bf055de40f1c6ea9b99c28c879` |
| 工作区 | 测试执行前与执行后均为 140 项 `git status --porcelain`（不含本报告与记忆文件）；未清理、未回退其他会话改动 |
| 已跟踪差异指纹 | 测试时 `git diff` 哈希 `9c693c5735280eba91ad047c3a73c6e6fd200d47` |
| 参数目录 | 102 个参数、9 个分组；41 个字段要求键（`shared/src/schemas/business-parameters.ts`） |
| 运行环境 | Windows / PowerShell 5.1；Node v24.19.0；pnpm 10.14.0 |
| 集成数据库 | Vitest Cloudflare 测试环境隔离 D1，未连接 Preview/生产 |
| 桌面 E2E | `127.0.0.1:8788`，`tests/e2e/.persist`，由 `scripts/e2e-webserver.mjs` 重建；运行前确认端口空闲且解析目录在仓库内 |
| 迁移 | 本轮无新增或修改 migration（`git status migrations` 为空）；未执行迁移测试，属“不涉及结构迁移” |
| 远端写入 | 无。未登录远端，未触发远端 Cron，未部署 |

功能文件与测试文件 SHA256 快照：`output/business-parameters-test-snapshot-20261022-203550.txt`。

## 2. 执行结果总表

| # | 检查 | 命令 / 范围 | 结果 | 退出码 | 证据 |
| --- | --- | --- | --- | --- | --- |
| 1 | 类型检查 | `pnpm typecheck` | 4 个项目全部通过 | 0 | `output/business-parameters-test-typecheck-20261022-202309.log` |
| 2 | 定向单测 | 4 个参数单测文件 | 4 文件 / 14 用例通过 | 0 | `output/business-parameters-test-unit-targeted-20261022-202332.log` |
| 3 | 联查性能复验 | `tests/unit/relation-layout.test.ts` | 16 用例通过，含 p95 断言 | 0 | `output/business-parameters-test-relation-layout-20261022-202342.log` |
| 4 | 定向集成 | 5 个参数集成文件 | 5 文件 / 43 用例通过 | 0 | `output/business-parameters-test-integration-targeted-20261022-202352.log` |
| 5 | 全量单测 | `pnpm test` | 50 文件 / 231 用例通过 | 0 | `output/business-parameters-test-unit-full-20261022-202407.log` |
| 6 | 全量集成（第 1 次） | `pnpm test:integration` | 77 文件 / 579 用例：578 通过、1 超时 | 1 | `output/business-parameters-test-integration-full-20261022-202422.log` |
| 7 | 全量集成（第 2 次） | `pnpm test:integration` | 同一用例再次超时 | 1 | `output/business-parameters-test-integration-full-rerun-20261022-203159.log` |
| 8 | 失败用例隔离复跑 | `tests/integration/asset-maintenance.test.ts` | 15 用例通过；涉事用例 3376ms | 0 | `output/business-parameters-test-asset-maintenance-rerun-20261022-202559.log` |
| 9 | 业务参数桌面 E2E | `tests/e2e/business-parameters.spec.ts` | 1 用例通过，含末尾截图 | 0 | `output/business-parameters-test-e2e-20261022-202635.log` |
| 10 | 跨模块桌面回归 | `slice03-journeys` + `slice04-journeys` | 7 通过 / 1 失败 / 2 未运行 | 1 | `output/business-parameters-test-e2e-journeys-20261022-203716.log` |
| 11 | slice03 顺序复跑 | `3D-1`、`3D-7`、`3D-3/4` | 3 用例通过 | 0 | `output/business-parameters-test-e2e-slice03-seq-20261022-204913.log` |
| 12 | 前端构建 | `pnpm build` | 构建成功（14.70s） | 0 | `output/business-parameters-test-build-20261022-203509.log` |
| 13 | Prettier 检查 | 显式 32 个功能/测试文件 | 6 个文件不符合格式 | 1 | `output/business-parameters-test-prettier-20261022-203414.log` |
| 14 | ESLint 检查 | 同上 32 个文件 | 3 errors | 1 | `output/business-parameters-test-eslint-20261022-203414.log` |

## 3. 定向测试结果

### 3.1 单元测试

| 文件 | 用例数 | 主要验证 |
| --- | --- | --- |
| `tests/unit/business-parameters.test.ts` | 3 | 102 项键唯一、默认值可解析；负数/分数/NaN/倒置分档/未知键被拒绝；分组与版本令牌完整性 |
| `tests/unit/business-parameter-display.test.ts` | 3 | 金额单位与小数位只改变显示、不改变整数分；0 与负利润格式化；显式期间不修改平台默认 |
| `tests/unit/contribution-periods.test.ts` | 2 | 月/季/年精确金额聚合；缺成本保持 null，不归零、不平均 |
| `tests/unit/dashboard-contact-reads.test.ts` | 6 | 首页批读与权限读取边界；配置读取次数；失败不替换为 0 |
| `tests/unit/relation-layout.test.ts` | 16 | 联查布局及 100 节点/300 边拖动 p95 ≤ 80ms；本次单独复验通过 |

### 3.2 集成测试

| 文件 | 用例数 | 主要验证 |
| --- | --- | --- |
| `tests/integration/business-parameters.test.ts` | 8 | 管理鉴权、原子多键保存、审计字段、幂等重放、CAS/ABA、事务守卫回滚、effective 权限过滤、损坏配置明确失败、产品覆盖不存在时拒绝 |
| `tests/integration/business-parameters-consumers.test.ts` | 15 | 业务日界、13 类风险事实、联系人/库存/采购/交付/设备/回款分档、权限撤销、提醒缩窗与自动解除、接收人/重复间隔、逾期升级 |
| `tests/integration/business-field-requirements.test.ts` | 12 | 字段要求选填/提示/必填、合并对象、显式清空、历史资料、并发收紧守卫、合同签署、采购、发货无库存副作用、售后动作、商机 reopen |
| `tests/integration/business-parameter-analysis.test.ts` | 4 | 最小样本、趋势跨度、合同号归月、实际合同额、缺成本待核对、贡献期间聚合 |
| `tests/integration/profit-performance.test.ts` | 4 | 143 份合同批量查询仍为 14 次业务 SQL，另加一次配置读取；分页/汇总/月份边界 |

## 4. 全量回归与失败分析

### 4.1 单元回归

`50` 个文件、`231` 个用例全部通过；上次交接提到的 dashboard 两项断言和联查 p95 均在本轮通过。全量运行时 `relation-layout` 的性能用例也在 80ms 预算内通过。

### 4.2 集成回归（未全绿）

两次全量集成均在同一用例失败：

```text
tests/integration/asset-maintenance.test.ts
optional per-device maintenance
notifies owner and administrators once per round, preserves read state, pauses and reconciles changes
Error: Test timed out in 5000ms.  (asset-maintenance.test.ts:676)
```

| 证据 | 结果 |
| --- | --- |
| 全量第 1 次 | 578 / 579 通过；该用例 5s 超时 |
| 全量第 2 次 | 完全相同的失败，排除偶发一次 |
| 文件单独运行 | 15 / 15 通过；涉事用例实测 3376ms |
| 文件是否本轮修改 | 否（`asset-maintenance.test.ts` 不在工作区改动列表） |
| 服务是否本轮修改 | 是（`asset-maintenance.service.ts` 增加了参数读取） |
| 参数读取方式核对 | 维护列表一次读取（`asset-maintenance.service.ts:127`）；Cron 每次调度一次快照（`cron-dispatcher.ts:1178`），未发现按行读取配置 |

**结论**：不是断言失败，而是默认 5 秒上限在并行全量负载下被突破；隔离运行余量约 1.6 秒。由于服务文件本轮有改动，不能仅凭“文件未改”判定与参数功能无关；根因尚未最终定位。按验收门槛，该项使“全量集成通过”不成立。

**建议**（需负责人决定，本轮未改代码/未改阈值）：
1. 在固定负载下对涉事用例做一次 profile，确认耗时集中在提醒重算、权限查询还是参数接入。
2. 若确认是并行资源竞争而非功能回归，应由负责人决定是否给该已知慢用例设置显式超时，并记录理由；不得为让全绿而静默放宽全库默认值。
3. 修复后至少复跑该文件及一次全量集成。

## 5. 桌面 E2E 与跨模块旅程

### 5.1 业务参数 E2E（通过）

`tests/e2e/business-parameters.spec.ts` 在真实 Vue 页面、真实本地 API 和隔离 D1 上通过，实际覆盖：

- 设置页保存 `notification.task_due_days=3`，刷新后读回 3。
- 非法值 `-1` 返回 422，已保存值保持 3。
- 双页面 CAS：A 保存 4，B 用旧版本保存 5 被拒绝并提示冲突，服务端保持 4。
- 联系人字段：`contactMethods=required` 时创建 422；改为 `warning` 后可创建并出现警告。
- RFM：平台默认 97 → 个人覆盖 61 → 平台改 103 后个人仍 61 → 清除个人覆盖后跟随 103。
- 金额单位：设置万元/1 位小数后 RFM 页面显示“万元”。
- 业务风险：`contact_stale` 阈值未配置时明确提示“不启用风险判断”；配置 30 天后列表出现测试联系人及“从未/无法判断/未联系”。
- 末尾截图步骤完成，未再出现交接中记录的选择器超时。

截图：`test-results/business-parameters-settings-desktop.png`、`test-results/business-parameters-rfm-desktop.png`。

### 5.2 第 7 节场景覆盖缺口

现有 E2E 只覆盖第 7 节的一部分，以下场景本轮**未执行**：

| 第 7 节场景 | 状态 |
| --- | --- |
| 1. 保存提醒窗口 → 刷新 → 本地运行隔离任务 → 首页/列表/通知一致 | 仅保存与刷新；Cron 由集成测试覆盖，未做桌面任务链路 |
| 3. 发货必填失败 → 未出库 → 补齐成功 → 重复提交不重复出库 | 集成覆盖失败无副作用；桌面完整链路未执行 |
| 4. 新建设备带入型号周期 → 改型号 → 旧设备不变 | 未执行（非参数目录主链路） |
| 6. 金额单位/期间/客户视角切换 → 卡片/图表/明细/下钻/导出一致 | 仅金额单位文本；期间、视角、导出未执行 |
| 7. 普通权限登录 → 不能改平台参数 → 有权业务可用 → 撤权后拒绝 | 仅集成 API 权限；未做普通账号桌面登录 |
| 8. 保存/读取/影响查询失败、空列表、无匹配搜索 | 未执行 |
| 9. 恢复平台初始值 vs 清除对象/个人覆盖 | 仅清除 RFM 个人覆盖；恢复平台初始值未执行 |
| 10. 搜索、单位帮助、键盘提交、未保存离开提示、刷新持久化、无控制台错误/请求循环 | 仅搜索框存在；其余未执行 |

### 5.3 跨模块桌面回归

| 用例 | 结果 | 说明 |
| --- | --- | --- |
| `slice04-journeys` 全部 6 项 | 通过 | 设备自动生成、售后生命周期、预约同步、跨合同多设备、Cron 待办通知、无权限拒绝 |
| `3D-1/2/5` | 通过 | 合同金额保留、签署前校验 |
| `3D-3/4` | 通过 | 部分收款、逾期、作废与冲销 |
| `3D-7`（按顺序） | 通过 | 连续保存使用写响应而非旧读 |
| `3D-6` | 失败（测试断言过期） | 点击后“从产品库选择”对话框已打开；失败点是等待旧占位符 `搜索品牌/型号/名称`，当前 `web/src/components/ProductPicker.vue:117` 为 `搜索品牌、型号、名称或规格`。不是已证实的产品回归，但该用例后续签署链路未执行 |
| `3D-7`（单独运行） | 失败 | 该用例未调用 `ensureBootstrap`，空库单独运行时会话未建立；与 `3D-1` 顺序运行即通过。属既有 E2E 顺序依赖，不是产品缺陷 |

## 6. 第 3～8 节验收矩阵核对

状态说明：**通过**＝有自动用例直接断言该行为；**部分**＝核心路径有覆盖但缺少计划中的边界/入口；**未覆盖**＝本轮无对应自动或人工证据；**不适用**＝本轮无该结构变更。

### 6.1 参数、权限、保存与审计（第 3 节）

| ID | 状态 | 证据 / 缺口 |
| --- | --- | --- |
| CFG-01 | 部分 | E2E 仅逐项验证 `task_due_days` 的保存/刷新；其余 101 项未逐一保存读回 |
| CFG-02 | 部分 | 单测验证 null 与 0 不同、`inventory.safety_stock` 0 有效；未系统覆盖“省略/关闭/清除覆盖”三类状态 |
| CFG-03 | 通过 | 单测非法值；HTTP 422 不写入；损坏 `payment.overdue_bands` 明确 INTERNAL_ERROR，不静默回默认 |
| CFG-04 | 通过 | 重复/倒置/空分档拒绝；未知键 `security.session_days` 拒绝；分组不匹配拒绝 |
| CFG-05 | 部分 | 匿名 401；普通账号管理接口 403；停用账号未单独覆盖 |
| CFG-06 | 部分 | effective 仅返回有模块权限的参数；金额敏感权限在风险接口 403；成本权限与密钥/内部保护键未逐项；内部键不透出已断言 |
| CFG-07 | 部分 | CAS、ABA、多键冲突均通过；“缺行首次写入只成功一次”未单独构造 |
| CFG-08 | 通过 | 校验后配置收紧触发守卫，业务写入回滚且无成功审计 |
| CFG-09 | 部分 | 同 requestId 重放只产生一条成功审计；桌面双击/丢响应重试未执行 |
| CFG-10 | 部分 | 校验审计 entries、request_id；“恢复旧值/恢复平台初始值”及完整旧新值/演员/时间/原因未逐项断言 |
| CFG-11 | 未覆盖 | 影响查询失败、查询后数据变化、估算时点提示均无用例 |
| CFG-12 | 通过 | E2E 双管理员冲突；刷新读取最新值；集成 CAS 拒绝旧令牌 |

### 6.2 通知与待办（第 4 节）

| ID | 状态 | 证据 / 缺口 |
| --- | --- | --- |
| NTF-01 | 部分 | `task_due_days=5`、`escalation_days=2`、`task_due_days=0` 有边界；未对每种提醒构造 N-1/N/N+1 |
| NTF-02 | 通过 | 同事件重复调度不重复新增；重复运行不产生额外通知 |
| NTF-03 | 部分 | 窗口 2→1→2、关闭任务提醒有验证；未覆盖 7→30→7、关闭后再开启及其他提醒类型 |
| NTF-04 | 部分 | 接收范围 `responsible`→`admin`、撤销 `work` 权限后不再新增；旧已读状态保留；未读/详情不泄漏未单独验证 |
| NTF-05 | 部分 | 缩窗后旧提醒自动解除；事件完成/取消/归档、到期日改变后重新出现未系统覆盖 |
| NTF-06 | 通过 | 间隔 2 天：当天不重复、次日不重复、第 2 天新增；未改业务状态 |
| NTF-07 | 通过 | 到期日与升级日边界；只改通知标题，任务仍 pending |
| NTF-08 | 未覆盖 | 保存参数与任务并发执行、单对象失败、恢复重跑不重复均无用例 |

### 6.3 九类业务消费者（第 5 节）

| ID | 状态 | 证据 / 缺口 |
| --- | --- | --- |
| CRM-01 | 通过 | 联系人真实联系日边界、从未联系单独显示、分页；E2E 验证配置 30 天后列表变化 |
| CRM-02 | 通过 | 下一步提前窗口、逾期分档、缺日期、退役阶段不复活 |
| CRM-03 | 部分 | 预计成交边界、缺日期、归档有覆盖；未断言不改负责人/归属/状态 |
| PAY-01 | 通过 | 回款到期日与逾期分档 |
| PAY-02 | 未覆盖 | `payment.shipped_unpaid_days` 90→60、分批发货/撤回、文字显示未验证 |
| PAY-03 | 部分 | 全额收款后移除提醒；撤销/作废到款由 3D-3/4 覆盖；部分回款余额未逐项断言 |
| PAY-04 | 部分 | 大额线边界、无金额权限 403；数量/提示反推敏感数据未专门验证 |
| SUP-01 | 部分 | 到货窗口、延期分档、部分/全部收货、撤回、缺日期；取消采购单未覆盖 |
| SUP-02 | 部分 | 待发积压使用合同与剩余量；缺签约日、已发完场景未单独构造 |
| SUP-03 | 部分 | 部分签收、签收完成、撤回；物流备注不替代签收未单独验证 |
| SUP-04 | 未覆盖 | `procurement.default_currency` 新建带入、旧单不变、外币缺汇率未验证 |
| SUP-05 | 部分 | 必填失败无发货/资产/库存/审计副作用；补齐成功与网络重试未做桌面链路 |
| INV-01 | 部分 | 产品覆盖 0/1、严格比较、非库存产品排除；全局 `inherit_safety_stock` 与 none 模式未覆盖 |
| INV-02 | 部分 | 覆盖 0/1 边界；计划中的可用 4/5/6、总量 10 占用 6 未构造 |
| INV-03 | 部分 | 库龄按入库日、未动按移动事实、零余额排除；备注编辑不重置库龄未单独构造 |
| INV-04 | 部分 | 发货失败计数不变；未做全阈值前后库存/锁定/流水/数量对比 |
| AST-01 | 未覆盖 | 质保/耗材/校准三类窗口分别修改并核对首页/设备/通知未执行 |
| AST-02 | 部分 | 月末/闰日/跨年由 `maintenance-schedule`、`warranty` 单测覆盖；参数变更后的窗口未覆盖 |
| AST-03 | 通过 | 空周期/空起始日、暂停/推迟/无需跟进、确认完成不自动跳轮 |
| AST-04 | 不适用 | 型号周期属于产品维护配置，不在 102 项业务参数目录；未作为参数变更测试 |
| AST-05 | 部分 | 售后未处理/解决分档、作废动作、实际解决时间；`service.appointment_days` 未验证 |
| AST-06 | 部分 | 售后事实未被阈值改写；设备周期/完成日期未做全量前后快照 |
| ANA-01 | 部分 | E2E 只验证 RFM 近期成交分界；高频/高额/角色/观察期未通过平台参数修改验证 |
| ANA-02 | 部分 | 平台默认→个人覆盖→清除覆盖已按 `rfm_recent_days` 验证；其余 RFM 阈值未逐项验证 |
| ANA-03 | 通过 | `customer-rfm.test.ts` 覆盖买方/最终用户、缺角色、多归属、重复关联、权限 |
| ANA-04 | 部分 | 低毛利线、缺成本、大额线；金额 0 与缺失的区别未专门构造 |
| ANA-05 | 部分 | 样本 1/2、0/5 有覆盖；m-1/m/m+1 三档未完整 |
| ANA-06 | 部分 | 趋势跨度 3 个月、合同号归月；分页与下钻同期间未系统验证 |
| DSP-01 | 部分 | 元/万元、小数位、0/负数格式化；合法负利润端到端与图表未覆盖 |
| DSP-02 | 部分 | 精确金额聚合与显示舍入单测；0/1/2 位小数逐行舍入后合计差异未做页面验证 |
| DSP-03 | 部分 | 月/季/年期间、默认期间；闰日/月末/跨年边界与非法区间未覆盖 |
| DSP-04 | 部分 | 归档范围、合同状态、客户视角有代码与部分测试；每份报表白名单未逐一验证 |
| DSP-05 | 部分 | RFM 列表/分页/图表同一统计计数有测试；导出与下钻一致性未验证 |
| DSP-06 | 未覆盖 | `display.page_size`、`display.sort_order` 只验证了 effective 键存在，未验证新查询带入与筛选不覆盖 |

### 6.4 字段要求与历史资料（第 5.8 节）

| ID | 状态 | 证据 / 缺口 |
| --- | --- | --- |
| FLD-01 | 通过 | 联系人渠道 required/warning/optional；售后动作、发货字段；错误定位到字段 |
| FLD-02 | 部分 | 电话/邮箱/微信任一即可；交付类型条件（厂家直发等）未逐项 |
| FLD-03 | 通过 | 直接调用 ContactService、DeliveryRepository 同样拦截；失败无业务写入 |
| FLD-04 | 通过 | PATCH 省略字段、显式清空、合并现有资料组；snake_case 持久化字段 |
| FLD-05 | 通过 | 历史缺职称/缺 ETA 可改无关备注；显式清空被拒绝；旧单不批量判无效 |
| FLD-06 | 部分 | 数据库守卫覆盖“校验后规则收紧”；真实旧表单提交与规则变化提示未做 UI |
| FLD-07 | 通过 | 金额、数量、序列号、终态等硬约束不在字段要求目录；API 不可降低 |
| FLD-08 | 未覆盖 | 必填字段无编辑权限、设备维护周期设必填的可用性未验证 |

### 6.5 核算与历史事实保护（第 6 节）

| ID | 状态 | 证据 / 缺口 |
| --- | --- | --- |
| ACC-01 | 未覆盖 | 合同 10000/实际 8000/实收 6000 → 应收 4000 未按该数据构造 |
| ACC-02 | 通过 | 合同号 2026-09 归月、签约 10 月不改变；实际合同额 800000 |
| ACC-03 | 部分 | 实际额 800000、零成本毛利 800000；未构造实际 8000/成本 5000/毛利 3000 及月费用完整性 |
| ACC-04 | 通过 | 缺成本 `belowThreshold=null`，不归零、不隐藏 |
| ACC-05 | 部分 | `security.session_days` 等内部键拒绝；核算基线为固定说明数组，无切换接口；未做直调篡改全部保护键 |
| ACC-06 | 未覆盖 | 调整全部参数前后对合同/收款/库存/成本/设备事实的快照比对未执行 |

### 6.6 显示单元（参数键覆盖统计）

| 分组 | 参数数 | 有业务消费者自动验证 | 仅目录/校验 | 未覆盖 |
| --- | --- | --- | --- | --- |
| notification | 20 | 6 | 0 | 14 |
| customer | 4 | 4 | 0 | 0 |
| payment | 4 | 3 | 0 | 1 |
| delivery | 5 | 4 | 0 | 1 |
| inventory | 5 | 3 | 0 | 2 |
| service | 6 | 2 | 0 | 4 |
| analysis | 8 | 4 | 0 | 4 |
| display | 9 | 3 | 0 | 6（`page_size` 仅有键存在断言） |
| field | 41 | 10 | 31 | 0 |

说明：字段要求 41 项均通过通用解析/401 守卫测试，但只有 10 项在具体业务动作中有服务层用例；其余 31 项尚未证明各入口都接入。完整 102 行映射见附录 A。

## 7. 发现的问题

| 编号 | 严重度 | 问题 | 证据 | 建议 |
| --- | --- | --- | --- | --- |
| T-01 | 高 | 全量集成 579 项中 1 项稳定超时，验收门槛不成立 | 两次全量均超时；隔离运行 3376ms 通过；`asset-maintenance.test.ts:676` | 先 profile 再决定超时策略；不得静默放宽阈值 |
| T-02 | 高 | 102 项参数中大量缺少“消费者生效/边界/生效时间/恢复覆盖”证据 | 附录 A；第 6 节矩阵 | 按优先级补测试：PAY-02、SUP-04、INV-01/02、AST-01/05、RFM 四项、display 六项、ACC-01/06、FLD-08、NTF-05/08、CFG-11 |
| T-03 | 中 | ESLint 3 处错误 | `business-parameters-consumers.test.ts:254`（prefer-const）；`CustomerRfmPage.vue:31`（未使用 `yuan`）；`BusinessParametersPage.vue:273`（模板中 `as string \| number` 被 `vue/no-deprecated-filter` 误判） | 清理未使用导入、改 const；模板联合类型改用计算属性/辅助函数，避免 `\|` 被当过滤器 |
| T-04 | 中 | Prettier 6 个文件未格式化 | `api/src/modules/contract/customer-rfm.service.ts`、`CustomerRfmPage.vue`、`BusinessParametersPage.vue`、`dashboard-contact-reads.test.ts`、`customer-rfm.test.ts`、`business-parameters.spec.ts` | 在获准修改后按 `pnpm exec prettier --write` 处理本次范围 |
| T-05 | 中 | 既有 E2E 3D-6 断言过期 | `ProductPicker.vue:117` 占位符为“搜索品牌、型号、名称或规格”，用例仍用“搜索品牌/型号/名称”；对话框已成功打开 | 更新旧用例选择器；本轮仅报告，未改旧测试 |
| T-06 | 低 | 既有 E2E 3D-7 有顺序依赖 | 单独运行未 `ensureBootstrap`，登录页输入被卸载；与 3D-1 顺序运行通过 | 在用例内补 bootstrap 或统一 setup，消除顺序依赖 |
| T-07 | 中 | 第 7 节 10 类桌面场景多数未执行 | 第 5.2 节 | 在后续测试授权下补真实链路，不用接口 mock 替代 |
| T-08 | 低 | 无新增 migration，但旧参数/个人设置的升级兼容未系统验证 | `git status migrations` 为空；E2E 仅覆盖 RFM 个人覆盖 | 在隔离库构造旧 `system_setting` 行（缺行/已有值/个人覆盖）后读回验证 |

## 8. 未执行、阻塞与不适用

| 项目 | 状态 | 原因 |
| --- | --- | --- |
| 第 7 节其余桌面场景 | 未执行 | 本轮时间与授权范围；已登记缺口 |
| 第 8 节迁移兼容 | 不适用 | 无新增 migration；未执行结构迁移测试 |
| 远端已登录业务 E2E | 未执行 | 未获远端测试授权；不连接 Preview/生产 |
| 窄屏/手机验收 | 不适用 | 计划明确桌面为验收范围 |
| 真实客户数据/真实邮件 | 未使用 | 全部使用隔离测试库与虚构账号 |
| 第 3～8 节全 102 项六类检查 | 未完成 | 见 T-02 与附录 A |

## 9. 发布状态

未执行 `ship:preview`、`deploy:preview`、`ship:prod`、`deploy:prod`、远端迁移或 seed。Preview/生产未发生任何写入。本报告仅代表本地隔离环境测试结果，不能替代发布后已登录业务验收。

## 10. 复现命令

```powershell
pnpm typecheck
pnpm exec vitest run --config vitest.config.ts tests/unit/business-parameters.test.ts tests/unit/business-parameter-display.test.ts tests/unit/contribution-periods.test.ts tests/unit/dashboard-contact-reads.test.ts
pnpm exec vitest run --config vitest.config.ts tests/unit/relation-layout.test.ts
pnpm exec vitest run --config vitest.integration.config.ts tests/integration/business-parameters.test.ts tests/integration/business-parameters-consumers.test.ts tests/integration/business-field-requirements.test.ts tests/integration/business-parameter-analysis.test.ts tests/integration/profit-performance.test.ts
pnpm test
pnpm test:integration
pnpm exec playwright test tests/e2e/business-parameters.spec.ts --project chromium
pnpm build
```

## 附录 A：参数映射（自动生成）

说明：`notification.enabled.*`、`notification.recipient.*` 和 `field.*` 在源码中动态构造，因此“源内消费者入口”可能为空；其消费者分别为 `api/src/jobs/cron-dispatcher.ts`、`api/src/lib/business-field-requirements.ts` 与各业务 service。完整可复制的表格在 `output/business-parameters-mapping.md`。

本附录记录“参数键 → 默认值 → 源内消费者 → 自动业务覆盖状态”。计划要求的“自动用例 ID → 桌面验证步骤 → 执行证据”尚未对 102 项逐项建立；标为“未覆盖/仅通用校验”的行就是对应缺口，不能视为六类检查已完成。

| 参数键 | 分组 | 默认值 | 源内消费者入口（前2） | 自动业务覆盖 |
| --- | --- | --- | --- | --- |
| notification.task_due_days | notification | 0 | api/src/db/transaction/audit-and-settings.ts<br>api/src/jobs/cron-dispatcher.ts | 有 |
| notification.due_window_days | notification | 7 | api/src/modules/dashboard/dashboard.service.ts<br>shared/src/schemas/business-parameters.ts | 有 |
| notification.escalation_days | notification | 未配置 | api/src/jobs/cron-dispatcher.ts<br>shared/src/schemas/business-parameters.ts | 有 |
| notification.repeat_days | notification | 未配置 | api/src/jobs/cron-dispatcher.ts<br>shared/src/schemas/business-parameters.ts | 有 |
| notification.enabled.task_due | notification | true |  | 有 |
| notification.enabled.warranty_expiring | notification | true |  | 未覆盖 |
| notification.enabled.consumable_due | notification | true |  | 未覆盖 |
| notification.enabled.calibration_due | notification | true |  | 未覆盖 |
| notification.enabled.payment_due | notification | false |  | 未覆盖 |
| notification.enabled.shipped_unpaid | notification | true |  | 未覆盖 |
| notification.enabled.service_scheduled | notification | true |  | 未覆盖 |
| notification.enabled.missing_next_action | notification | true |  | 未覆盖 |
| notification.recipient.task_due | notification | responsible |  | 有 |
| notification.recipient.warranty_expiring | notification | responsible |  | 未覆盖 |
| notification.recipient.consumable_due | notification | responsible_and_admin |  | 未覆盖 |
| notification.recipient.calibration_due | notification | responsible_and_admin |  | 未覆盖 |
| notification.recipient.payment_due | notification | responsible |  | 未覆盖 |
| notification.recipient.shipped_unpaid | notification | permitted |  | 未覆盖 |
| notification.recipient.service_scheduled | notification | responsible |  | 未覆盖 |
| notification.recipient.missing_next_action | notification | responsible |  | 未覆盖 |
| customer.inactive_days | customer | 未配置 | api/src/modules/business-risks/business-risks.service.ts<br>shared/src/schemas/business-parameters.ts | 有 |
| opportunity.next_action_days | customer | 0 | api/src/modules/business-risks/business-risks.service.ts<br>shared/src/schemas/business-parameters.ts | 有 |
| opportunity.overdue_days | customer | 未配置 | api/src/modules/business-risks/business-risks.service.ts<br>shared/src/schemas/business-parameters.ts | 有 |
| opportunity.expected_close_days | customer | 未配置 | api/src/modules/business-risks/business-risks.service.ts<br>shared/src/schemas/business-parameters.ts | 有 |
| payment.due_days | payment | 0 | api/src/jobs/cron-dispatcher.ts<br>api/src/modules/business-risks/business-risks.service.ts | 有 |
| payment.shipped_unpaid_days | payment | 90 | api/src/jobs/cron-dispatcher.ts<br>shared/src/schemas/business-parameters.ts | 未覆盖 |
| payment.overdue_bands | payment | 未配置 | api/src/modules/business-risks/business-risks.service.ts<br>shared/src/schemas/business-parameters.ts | 有 |
| contract.large_amount_cents | payment | 未配置 | api/src/modules/business-risks/business-risks.service.ts<br>shared/src/schemas/business-parameters.ts | 有 |
| procurement.arrival_days | delivery | 未配置 | api/src/modules/business-risks/business-risks.service.ts<br>shared/src/schemas/business-parameters.ts | 有 |
| procurement.delay_bands | delivery | 未配置 | api/src/modules/business-risks/business-risks.service.ts<br>shared/src/schemas/business-parameters.ts | 有 |
| delivery.backlog_days | delivery | 未配置 | api/src/modules/business-risks/business-risks.service.ts<br>shared/src/schemas/business-parameters.ts | 有 |
| delivery.unsigned_days | delivery | 未配置 | api/src/modules/business-risks/business-risks.service.ts<br>shared/src/schemas/business-parameters.ts | 有 |
| procurement.default_currency | delivery | CNY | shared/src/schemas/business-parameters.ts<br>web/src/modules/procurement/PurchaseOrderListPage.vue | 未覆盖 |
| inventory.inherit_safety_stock | inventory | false | api/src/modules/business-risks/business-risks.service.ts<br>shared/src/schemas/business-parameters.ts | 未覆盖 |
| inventory.safety_stock | inventory | 未配置 | api/src/modules/business-risks/business-risks.service.ts<br>shared/src/schemas/business-parameters.ts | 未覆盖 |
| inventory.product_safety_stock | inventory | {} | api/src/db/repositories/business-parameters.repository.ts<br>api/src/modules/business-risks/business-risks.service.ts | 有 |
| inventory.age_bands | inventory | 未配置 | api/src/modules/business-risks/business-risks.service.ts<br>shared/src/schemas/business-parameters.ts | 有 |
| inventory.inactive_days | inventory | 未配置 | api/src/modules/business-risks/business-risks.service.ts<br>shared/src/schemas/business-parameters.ts | 有 |
| notification.warranty_days | service | 30 | api/src/db/transaction/audit-and-settings.ts<br>api/src/jobs/cron-dispatcher.ts | 未覆盖 |
| notification.consumable_days | service | 30 | api/src/jobs/cron-dispatcher.ts<br>api/src/modules/asset/asset-maintenance.service.ts | 未覆盖 |
| notification.calibration_days | service | 30 | api/src/jobs/cron-dispatcher.ts<br>api/src/modules/asset/asset-maintenance.service.ts | 未覆盖 |
| service.appointment_days | service | 1 | api/src/jobs/cron-dispatcher.ts<br>shared/src/schemas/business-parameters.ts | 未覆盖 |
| service.unhandled_bands | service | 未配置 | api/src/modules/business-risks/business-risks.service.ts<br>shared/src/schemas/business-parameters.ts | 有 |
| service.resolution_bands | service | 未配置 | api/src/modules/business-risks/business-risks.service.ts<br>shared/src/schemas/business-parameters.ts | 有 |
| analysis.rfm_recent_days | analysis | 180 | api/src/modules/contract/customer-rfm.route.ts<br>shared/src/schemas/business-parameters.ts | 有 |
| analysis.rfm_frequent_count | analysis | 2 | api/src/modules/contract/customer-rfm.route.ts<br>shared/src/schemas/business-parameters.ts | 未覆盖 |
| analysis.rfm_high_amount_cents | analysis | 10000000 | api/src/modules/contract/customer-rfm.route.ts<br>shared/src/schemas/business-parameters.ts | 未覆盖 |
| analysis.rfm_party_role | analysis | end_user | api/src/modules/contract/customer-rfm.route.ts<br>shared/src/schemas/business-parameters.ts | 未覆盖 |
| analysis.rfm_period_months | analysis | 12 | api/src/modules/contract/customer-rfm.route.ts<br>shared/src/schemas/business-parameters.ts | 未覆盖 |
| analysis.low_margin_percent | analysis | 未配置 | api/src/modules/contract/contract-margin.service.ts<br>api/src/modules/contract/profit-contribution.service.ts | 有 |
| analysis.price_min_samples | analysis | 3 | api/src/modules/catalog/pricing-analysis.service.ts<br>api/src/modules/catalog/procurement-pricing-analysis.service.ts | 有 |
| analysis.trend_months | analysis | 6 | api/src/modules/contract/monthly-profit.service.ts<br>shared/src/schemas/business-parameters.ts | 有 |
| display.amount_unit | display | yuan | shared/src/schemas/business-parameters.ts<br>web/src/utils/format.ts | 有 |
| display.decimals | display | 2 | shared/src/schemas/business-parameters.ts<br>web/src/utils/format.ts | 有 |
| display.default_period | display | year | shared/src/schemas/business-parameters.ts<br>web/src/lib/report-defaults.ts | 有 |
| display.granularity | display | month | api/src/modules/contract/profit-contribution.service.ts<br>shared/src/schemas/business-parameters.ts | 未覆盖 |
| display.archive_scope | display | active | shared/src/schemas/business-parameters.ts<br>web/src/modules/system/PricingAnalysisPage.vue | 未覆盖 |
| display.contract_status | display | all | shared/src/schemas/business-parameters.ts<br>web/src/modules/system/PricingAnalysisPage.vue | 未覆盖 |
| display.customer_role | display | end_user | shared/src/schemas/business-parameters.ts<br>web/src/modules/system/PricingAnalysisPage.vue | 未覆盖 |
| display.page_size | display | 20 | api/src/modules/contract/customer-rfm.route.ts<br>shared/src/schemas/business-parameters.ts | 未覆盖 |
| display.sort_order | display | descending | api/src/modules/contract/customer-rfm.route.ts<br>shared/src/schemas/business-parameters.ts | 未覆盖 |
| field.contact.create.contactMethods | field | optional |  | 有 |
| field.contact.create.title | field | optional |  | 仅通用校验 |
| field.contact.create.ownerAccountId | field | optional |  | 仅通用校验 |
| field.contact.update.contactMethods | field | optional |  | 有 |
| field.contact.update.title | field | optional |  | 有 |
| field.contact.update.ownerAccountId | field | optional |  | 仅通用校验 |
| field.opportunity.create.expectedCloseDate | field | optional |  | 有 |
| field.opportunity.create.nextActionSummary | field | optional |  | 仅通用校验 |
| field.opportunity.create.nextActionDueDate | field | optional |  | 仅通用校验 |
| field.opportunity.update.expectedCloseDate | field | optional |  | 仅通用校验 |
| field.opportunity.update.nextActionSummary | field | optional |  | 仅通用校验 |
| field.opportunity.update.nextActionDueDate | field | optional |  | 仅通用校验 |
| field.contract.create.paymentTerms | field | optional |  | 仅通用校验 |
| field.contract.create.deliveryRequirement | field | optional |  | 仅通用校验 |
| field.contract.create.acceptanceRequirement | field | optional |  | 仅通用校验 |
| field.contract.update.paymentTerms | field | optional |  | 仅通用校验 |
| field.contract.update.deliveryRequirement | field | optional |  | 仅通用校验 |
| field.contract.update.acceptanceRequirement | field | optional |  | 仅通用校验 |
| field.contract.sign.paymentTerms | field | optional |  | 有 |
| field.contract.sign.deliveryRequirement | field | optional |  | 仅通用校验 |
| field.contract.sign.acceptanceRequirement | field | optional |  | 仅通用校验 |
| field.procurement.create.expectedDeliveryDate | field | optional |  | 有 |
| field.procurement.create.remark | field | optional |  | 仅通用校验 |
| field.procurement.update.expectedDeliveryDate | field | optional |  | 有 |
| field.procurement.update.remark | field | optional |  | 仅通用校验 |
| field.delivery.create.recipientName | field | optional |  | 仅通用校验 |
| field.delivery.create.recipientPhone | field | optional |  | 仅通用校验 |
| field.delivery.create.shippingAddress | field | optional |  | 仅通用校验 |
| field.delivery.create.carrierName | field | optional |  | 仅通用校验 |
| field.delivery.create.trackingNo | field | optional |  | 有 |
| field.delivery.update.recipientName | field | optional |  | 有 |
| field.delivery.update.recipientPhone | field | optional |  | 仅通用校验 |
| field.delivery.update.shippingAddress | field | optional |  | 仅通用校验 |
| field.delivery.update.carrierName | field | optional |  | 仅通用校验 |
| field.delivery.update.trackingNo | field | optional |  | 仅通用校验 |
| field.delivery.receive.recipientSignName | field | optional |  | 仅通用校验 |
| field.delivery.receive.notes | field | optional |  | 仅通用校验 |
| field.service.create.scheduledAt | field | optional |  | 仅通用校验 |
| field.service.update.scheduledAt | field | optional |  | 仅通用校验 |
| field.service.action.result | field | optional |  | 有 |
| field.service.action.nextAction | field | optional |  | 仅通用校验 |
