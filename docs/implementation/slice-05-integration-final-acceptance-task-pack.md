# 切片 5 实施任务包：经营看板、统一时间轴、数据质量与最终验收

- 日期：2026-08-24
- 状态：可交给编码 AI 实施
- 前置条件：切片 1–4 全部验收通过
- 目标：收口完整 V1，不新增业务范围

## 1. 切片目标

将前四个切片从“模块可用”收口为一套可经营、可追溯、可部署的科研仪器销售作战系统：提供权限感知的首页看板、跨实体统一时间轴、可行动的数据质量提示、系统级性能/安全/恢复验证和完整业务验收证据。

本切片原则上不新增业务表和 migration。发现指标无法由现有模型计算时，必须按设计变更流程处理，不能为方便看板私加冗余字段。

## 2. 子任务 5A：首页经营看板

### 2.1 API

> **2026-09-07 勘误（U-05 / U-06 / U-07）：** `GET /api/v1/dashboard/pipeline`、`GET /api/v1/dashboard/forecast` 与切片 5C 数据质量模块已永久删除；下列清单中仍列出的端点仅作历史记录，实施与验收以 `docs/implementation/2026-09-07-upgrade-backlog.md` 为准。

- `GET /api/v1/dashboard/summary?asOf=YYYY-MM-DD`
- ~~`GET /api/v1/dashboard/pipeline`~~（已删除，U-06）
- ~~`GET /api/v1/dashboard/forecast?months=6`~~（已删除，U-07）
- `GET /api/v1/dashboard/coverage`
- `GET /api/v1/dashboard/distribution?dimension=product|researchTopic`
- `GET /api/v1/dashboard/finance`
- `GET /api/v1/dashboard/service`
- `GET /api/v1/dashboard/my-work`

`asOf` 仅测试/管理员诊断可指定，普通用户默认服务端北京时间今天。看板入口先要求 `dashboard.can_view`；响应返回 `generatedAt`、`asOf`、`timezone=Asia/Shanghai`、可见 widget、指标值和 drillDown query。用户还必须具备数据来源模块的 can_view；缺任一权限的 widget 整块不查询、不返回，不能先查后在前端隐藏。

### 2.2 指标冻结口径

| 指标 | 精确定义 |
|---|---|
| 活跃商机 | 未归档且 `status='open'` |
| 阶段数量/金额 | 活跃商机按 stage 计数、求 `amount_cents` |
| 加权金额 | 每条 `amount_cents × win_probability` 先累计后按整数分四舍五入除 100；实现须有明确测试，不能浮点 |
| 本月成交 | 未归档、status=won、won_date 位于北京时间当月；金额求和和数量分别返回 |
| 未来 6 月预计订单 | 活跃商机 expected_close_date 在今天至未来 6 个自然月末（含边界）；无日期不计入并单列 unknown count |
| 停滞 | 从 last_meaningful_activity_at、没有则 created_at，到 asOf 的日历日差超过该 stage 配置阈值 |
| 缺少下一步 | 活跃商机 next_action_summary 为空或 next_action_due_date 为空；过期下一步单独计数 |
| 重点机构分母 | 未归档、非内部、importance=key 且 type 为 university/research_institute 的根级客户机构 |
| 已建立关系 | 上述机构整棵子树至少一名未归档联系人，且过去 12 个自然月有未归档 activity；去重按根机构 |
| 覆盖率 | 已建立关系重点机构数 / 重点机构总数；分母 0 返回 value=null，不伪造 0% |
| 活跃项目 | 未归档且 status 在 planning/applying/approved/active |
| 活跃需求 | 未归档且 status 在 identified/validating/active |
| 产品/研究方向分布 | 活跃商机去重；产品按 opportunity_product，方向优先需求标签并可回溯项目/组织/联系人标签，响应标明 attribution 规则，不能重复把一个商机计入同一标签 |
| 应收 | 未取消 payment_installment 金额合计 |
| 实收 | 有效原始 payment_receipt 合计 |
| 逾期 | due_date<今天且未结清的期次 `amount-received` 合计 |
| 即将过保 | 未归档、非 retired、今天≤warranty_until≤今天+30 天 |
| 未关闭售后 | 未归档且 status 不在 closed/cancelled |
| 我的工作 | 当前账号 pending task 的今日、逾期和未来 7 天数量/前若干项 |

所有指标点击后使用与卡片相同筛选进入明细列表。看板与明细必须共享 query builder/口径函数，禁止复制两套不同 SQL。

### 2.3 设置与缓存

- 停滞阈值从白名单 `system_setting.opportunity.stale_days_by_stage` 读取，默认 lead/need_confirmed=30，project_formed/budget_confirmed=45，其余技术方案以后=21。
- 设置 JSON 校验失败时使用冻结默认值并记录结构化错误，不使看板崩溃。
- 当前规模默认不建立持久缓存表；可使用请求内并行查询和短时 HTTP/private cache，但权限不同的响应不得共用导致泄漏。
- 单个 widget 失败返回该 widget 错误占位和 requestId，其余有权 widget 仍可显示；summary 可使用 partial 标识。

### 2.4 前端

- 首页只放可行动信息，不堆几十张图。优先顺序：我的待办/风险 → 漏斗与预测 → 回款 → 设备售后 → 覆盖与分布。
- 图表必须有数值表/可访问标签；颜色不是唯一编码；金额可切换元/万元但原始值不丢精度。
- widget 根据权限完全不显示；点击 drill-down 后筛选可复核。
- 窄屏使用单列/两列卡片，不缩成不可读图表。

### 2.5 5A 验收

- 5A01：每个指标用冻结夹具手工可算，SQL 结果逐项一致。
- 5A02：月末、闰年、未来 6 自然月、12 月覆盖窗口和时区边界准确。
- 5A03：金额聚合全程安全整数，加权舍入规则一致。
- 5A04：权限组合只查询并返回允许 widget，网络响应无隐藏数据。
- 5A05：每个卡片 drill-down 与明细数量/金额一致。
- 5A06：覆盖率根机构/子树去重和分母为 0 行为正确。
- 5A07：产品/研究方向分布不因多标签关系重复计数同一商机。
- 5A08：一个 widget 查询失败时页面部分可用并可诊断。
- 5A09：默认首页加载 P95 <1.5s，单 widget P95 <800ms（目标数据规模）。
- 5A10：所有图表有可访问文本等价物和 loading/empty/error。

## 3. 子任务 5B：全系统统一时间轴

### 3.1 事件范围

统一时间轴 API 延续 `GET /api/v1/timeline`，支持组织、联系人、项目、需求、商机、合同、设备、售后事件为根对象。事件至少包括：

- activity；task 创建/完成/取消；
- 项目/需求状态；商机阶段和结局；
- 合同创建/签署/履约/完成/取消，回款/作废/冲正；
- 设备创建/交付/安装/验收/调拨/状态；
- 售后创建/状态、action、配件摘要、resolve/close；
- 关键归档/恢复和合并重定向。

### 3.2 契约与排序

统一事件 DTO：`eventId`（类型+源 ID 稳定组合）、`occurredAt`、`eventType`、`category`、`title`、`summary`、`actor`、`rootEntity`、`sourceEntity`、`sourceId`、`link`、`isVoided`、`metadata`。metadata 必须白名单且不含完整审计快照。

- 时间倒序，完全相同 occurredAt 时按固定 category 优先级、sourceId、eventId 排序。
- 使用不透明 cursor 包含最后排序键；翻页无重复/遗漏，新插入事件不破坏已取页稳定性。
- 组织时间轴默认包含整棵子树，但 UI 可切换“本节点/含下级”；递归深度和结果量有界。
- 联系人通过任职、干系人和直接关联聚合，但同一源事件只出现一次。
- 每类事件在查询前执行模块权限裁剪；无权限事件不存在于 count、cursor 和响应中。
- 已作废/冲正事件可见且清晰标记，不可把财务/服务历史伪装成从未发生。

### 3.3 5B 验收

- 5B01：八类根对象均返回正确事件集合和反向链接。
- 5B02：同一源事件经多条关系可达时只出现一次。
- 5B03：相同时间、多页、翻页间新增事件场景无重复/遗漏。
- 5B04：权限裁剪不泄漏标题、数量、cursor 或 metadata。
- 5B05：组织树聚合不受循环/归档节点影响，查询有深度/页大小保护。
- 5B06：作废、冲正、修正和归档事件仍可追溯。
- 5B07：目标规模时间轴首屏 P95 <800ms。

## 4. 子任务 5C：数据质量工作台

> **2026-09-07 勘误（U-05）：** 待补资料 / 数据质量模块已永久删除；本章 API 与验收项仅作历史记录，不再实施。

### 4.1 目标

数据质量提示必须可行动、可解释、可跳转，不自动篡改业务数据。本切片不新增 issue 表，问题按查询实时计算。

### 4.2 检查项

- 机构：同级/同地区规范名或 alias 相似，缺省省市，key 机构无联系人，异常树层级。
- 联系人：手机号/邮箱/微信重复预警，无当前任职，主要任职冲突，长时间无联系。
- 项目/需求：活跃项目无负责人/标签，需求无联系人、预算长期 unknown、预计采购日期已过、fulfilled 信息异常。
- 商机：非 lead 无完整需求（理论上应为 0）、无产品/干系人/决策者、缺下一步、停滞、预计成交已过、金额覆盖无原因（应为 0）。
- 合同/回款：签署合同金额差异（应为 0）、缺角色/快照、计划差异、超收（应为 0）、逾期。
- 设备：重复序列号候选、我方合同数量未生成完、缺序列号/安装地点、日期逆序（应为 0）、超过 5 年、长期未维护、即将过保。
- 售后：高优先级长期未处理、scheduled 已过、resolved 未 close、费用信息不完整、closed 仍有 pending task。

### 4.3 API 与页面

> **2026-09-07 勘误（U-05）：待补资料模块永久删除。** 下列端点已下线，代码与测试已清理；本节其余内容仅为历史记录。

- `GET /api/v1/data-quality/summary`
- `GET /api/v1/data-quality/issues?category=&severity=&page=&pageSize=`
- `GET /api/v1/data-quality/issues/:issueKey/context`

issueKey 是按规则+对象生成的稳定弱标识，不落库，不提供“忽略”持久化功能。severity 仅为 `error/warning/info`：违反数据库/状态不变量为 error；影响经营判断为 warning；潜在完善项为 info。页面显示规则说明、检测值、建议动作、对象链接和最后数据更新时间。

访问者只能看到自己有模块 read 权限的类别；修复仍走原模块 edit API。批量自动修复、自动合并和猜测未知数据禁止。

### 4.4 5C 验收

- 5C01：每条规则有正/反夹具，严重级别和建议动作合理。
- 5C02：理论不变量异常能被检测并标 error，不被静默隐藏。
- 5C03：权限裁剪后 summary 和列表数量一致且不泄漏。
- 5C04：从 issue 修复源数据后再次查询问题消失，无缓存脏读。
- 5C05：重复候选只预警，不自动合并；未知字段不被填假值。
- 5C06：工作台分页、筛选、loading/empty/error 和跳转可用。
- 5C07：目标规模 summary P95 <1.5s，单类列表 <800ms。

## 5. 子任务 5D：全局体验、安全、可观测性与性能收口

### 5.1 体验

- 全局导航、面包屑、权限菜单、404/403/500、登录超时回跳一致。
- 所有列表服务端分页，筛选写入 URL；加载、空、错误、重试、归档标识完整。
- 表单错误聚焦到字段；离开未保存表单有提示；版本冲突提供刷新/对比建议。
- 桌面 1366×768 和窄屏 390×844 完成核心旅程，无关键按钮不可达。
- 键盘可访问菜单、对话框、Pipeline 状态动作；焦点管理、label、对比度和非颜色状态通过检查。

### 5.2 安全

- 对所有 API 自动生成路由×权限矩阵测试：未登录 401、无模块 403、read/edit/archive 分离、管理员边界。
- 状态修改 Origin/CSRF 策略、Cookie、会话撤销、登录限流、密码策略按架构复核。
- SQL 注入、XSS、开放重定向、IDOR、批量赋值、排序注入和过大分页做攻击性测试。
- 日志、错误、audit、前端状态不含密码、token、Cookie、完整手机号/邮箱和不必要业务正文。
- 依赖锁定，执行适用的漏洞和秘密扫描；高危/严重必须清零或有无法利用的书面证据。

### 5.3 可观测性

- 每请求响应头和 JSON 均带 requestId；日志含 route/method/status/duration/accountId/关键 D1 rows/errorCode。
- Cron 日志含 jobName/scheduledFor/processed/created/resolved/failed。
- 错误日志结构化且可用 requestId 关联 audit；不重复输出敏感输入。
- 文档列出连续 5xx、Cron failed、D1 限额、登录异常峰值、迁移失败的告警配置建议和排查入口。

### 5.4 性能

- 建立可重复的合成数据生成器，不使用真实数据：机构 2,000、联系人 10,000、商机 5,000、活动 50,000、合同 2,000、回款 10,000、设备 5,000、售后 10,000。
- 对各模块最常用列表、详情、看板、时间轴、Cron 保存基线结果和 `EXPLAIN QUERY PLAN`。
- 不为跑分快速增加未批准冗余表；索引如需新增必须证明对应查询并用新 migration。
- Worker bundle、前端 chunk 和首屏网络请求设预算，路由级懒加载，避免首页加载所有模块数据。

### 5.5 5D 验收

- 5D01：权限矩阵覆盖所有实际路由，不存在未登记 API。
- 5D02：攻击性测试无可利用的高危问题。
- 5D03：两种目标视口和键盘核心旅程通过。
- 5D04：requestId 从前端错误到日志/audit 可关联且不泄敏。
- 5D05：性能基线可重复，所有超预算项有修复或批准例外。
- 5D06：依赖/秘密扫描没有未处理高危或已提交秘密。
- 5D07：前端无巨大首屏 chunk 或无界列表请求。

## 6. 子任务 5E：部署、备份恢复与运维文档

### 6.1 文档交付

- `docs/operations/environment-setup.md`：local/preview/prod bindings、Secret 名称和最小权限，不写值。
- `docs/operations/deployment-runbook.md`：架构规定的迁移/部署/冒烟/观察/回滚顺序。
- `docs/operations/backup-restore-runbook.md`：D1 Time Travel bookmark、导出、恢复决策和恢复后验证；强调先评估部署后合法数据。
- `docs/operations/incident-runbook.md`：登录故障、5xx、Cron partial/failed、D1 限额、migration 失败。
- `docs/operations/user-acceptance-guide.md`：管理员、销售、合同回款、售后四类角色的业务验收步骤。

### 6.2 Preview 演练

在用户已提供/授权 Cloudflare 资源时执行：

1. 从空 Preview D1 应用相同 0001–0004；
2. 部署单 Worker Static Assets + `/api/v1`；
3. 使用一次性 bootstrap secret 初始化并验证入口关闭；
4. 运行全量 E2E/冒烟和 scheduled 测试；
5. 创建 Time Travel bookmark/导出（按可用能力），执行一次隔离恢复演练；
6. 记录版本、commit、migration、资源名、时间和结果，不记录 secret。

若没有外部资源/凭据，编码 AI 只完成 local 演练和精确命令，不得擅自创建付费资源或要求提交凭据；最终报告将 Preview 标为待授权，而不是伪造通过。

### 6.3 5E 验收

- 5E01：根目录统一命令全部存在且与实际 workspace 对应。
- 5E02：空库部署、增量升级、Worker 回滚和数据库恢复步骤可由陌生操作者执行。
- 5E03：local 恢复演练后行数、外键、关键金额和登录可用性校验通过。
- 5E04：有授权时 Preview 全流程通过；无授权时明确列为外部待办。
- 5E05：文档不含 secret、真实客户数据或环境私有值。
- 5E06：生产部署明确要求人工授权，不由编码 AI 自动执行。

## 7. 子任务 5F：全量业务验收与证据包

### 7.1 全量自动门禁

在干净 checkout 中依次运行：

```text
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm test
pnpm test:integration
pnpm db:migrate:local
pnpm test:e2e
pnpm build
```

然后检查 migration 状态、`PRAGMA foreign_key_check`、schema/index diff、测试 skip/only、git status 和敏感信息扫描。命令输出保存为 CI artifact 或报告摘要，不提交巨量原始日志。

### 7.2 必须通过的端到端业务链

1. 初始化管理员 → 建账号权限 → 登录/撤销会话。
2. 高校 → 学院 → 课题组 → 老师任职 → 研究方向。
3. 科研项目 → 采购需求 → 预算 → 商机 → 产品/干系人/竞品。
4. Pipeline 推进 → 有意义跟进 → 待办 → 停滞/下一步恢复。
5. 多商机 → 合同 → 合同方/明细/计划 → 签署并成交。
6. 部分回款 → 逾期 → 回款 → 作废/冲正 → 汇总准确。
7. 合同明细 → 设备 → 交付/安装/验收/调拨 → 保修状态。
8. 设备 → 售后 → action/配件/任务 → resolved/closed → 复发事件。
9. Cron 重跑 → 通知去重 → 业务解决但未读状态保持。
10. 首页指标 → drill-down → 明细一致；统一时间轴和数据质量可追溯。
11. 并发编辑、并发编号、并发回款、并发生成设备和并发 Cron。
12. 管理员、有权限普通用户、只读用户、无权限用户的全路由边界。

### 7.3 人工业务验收

- 销售能在 10 分钟内完成“新老师→需求→商机→跟进和下一步”，不被迫填未知信息。
- 管理者能从首页找出未来 6 月订单、停滞、缺下一步、逾期回款和高风险售后，并点到源数据。
- 合同人员能看懂三方金额差异，部分回款和冲正事实不会混淆。
- 售后能从序列号找到设备、历史和全部事件，调拨/过保信息明确。
- 用户确认术语、中文状态、页面密度和工作流符合公司实际。

### 7.4 最终证据包

生成 `docs/implementation/reports/final-implementation-report.md`，按总计划第 9 节提供：验收矩阵、提交范围、migration checksum、路由权限矩阵、测试/性能/恢复/Preview 结果、截图或录像索引、设计偏离和已知问题。截图只能使用虚构数据且不得含 secret。

### 7.5 5F 验收

- 5F01：12 条全链路 E2E 和四类角色人工清单有明确结果。
- 5F02：1A–5F 每个验收编号均可追溯到证据，无“口头通过”。
- 5F03：所有 migration 从空库及前一切片升级通过，checksum 已记录。
- 5F04：全量命令通过，无未解释 skip/only、warning-as-error 或脆弱顺序依赖。
- 5F05：P0/P1 已清零；P2 有责任人、影响和用户是否接受。
- 5F06：无秘密、真实客户数据、数据库/备份文件或未批准设计偏离。
- 5F07：实现分支工作区干净、报告完整，可交给 Codex 独立终审。

## 8. 最低新增自动测试范围

- 看板指标/边界单元与集成不少于 35 个。
- 统一时间轴权限/排序/游标集成不少于 20 个。
- 数据质量规则正反夹具不少于 25 个。
- 安全权限矩阵自动覆盖 100% 注册路由。
- 全链路 E2E 至少上述 12 条；可复用前切片旅程，但需在完整 schema 上运行。

## 9. V1 完成定义

只有 5A–5F 通过、所有前置切片回归无失败、报告与代码一致、Preview/外部待办如实标注、无未批准偏离，才可以声明“编码实现完成”。这仍不等于项目最终验收；Codex 必须按独立清单审查并出具结论，用户完成业务验收后才可准备生产发布。
