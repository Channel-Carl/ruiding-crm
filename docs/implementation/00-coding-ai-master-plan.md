# CRM V1 全量编码任务总调度

- 日期：2026-08-24
- 状态：可直接交给编码 AI 连续实施
- 目标：编码 AI 完成全部 V1 实现与自测，Codex 在全部完成后做独立终审

## 1. 使用方法

将本文件和下列任务包一次性交给编码 AI。编码 AI 可以连续工作，不需要等待 Codex 逐子任务评审，但必须严格按顺序执行并在每个子任务后通过质量闸门：

1. `slice-01-foundation-task-pack.md`
2. `slice-02-sales-core-task-pack.md`
3. `slice-03-contract-payment-task-pack.md`
4. `slice-04-asset-service-notification-task-pack.md`
5. `slice-05-integration-final-acceptance-task-pack.md`

任务包一次性授权的是“按冻结设计实施”，不是授权编码 AI改变设计。遇到本文件第 8 节的停止条件时，必须停止并提交设计变更请求；其余实现问题自行解决、验证后继续。

## 2. 开工前必读与权威顺序

编码 AI 开始前必须完整读取：

- 根目录 `AGENTS.md` 与 `对话精华.md`；
- 当前子任务包；
- `docs/architecture/2026-08-24-physical-data-model.md`；
- `docs/architecture/2026-08-24-system-architecture.md`；
- `docs/superpowers/specs/2026-08-24-crm-design.md`；
- 已有代码、migration、测试和上一子任务完成报告。

冲突按根目录 `AGENTS.md` 的设计权威顺序处理。任务包没有重复列出全部字段时，不代表字段可自由设计；物理模型仍是表、列、外键、约束和索引的权威来源。

## 3. 强制执行顺序

```text
1A → 1B → 1C → 1D → 1E → 1F
   → 2A → 2B → 2C → 2D → 2E
   → 3A → 3B → 3C → 3D → 3E
   → 4A → 4B → 4C → 4D → 4E → 4F
   → 5A → 5B → 5C → 5D → 5E → 5F
   → 编码 AI 总交付报告 → Codex 独立终审
```

不得并行实施会同时修改以下区域的子任务：

- `migrations/`、Drizzle schema、共享枚举或 DTO；
- Worker 入口、路由注册、API client、全局导航；
- 同一业务状态机或同一核心 service；
- 测试数据库初始化、seed、部署配置。

可以并行进行的工作仅限无共享写入冲突的调查、测试设计或页面视觉草稿；最终代码仍须按上述顺序集成。

## 4. Git 与交付纪律

- 从最新 `main` 创建功能分支，建议 `feat/crm-v1-implementation`；不得直接在 `main` 开发。
- 每个子任务至少一个独立提交，提交消息包含子任务号，例如 `feat(slice-2b): implement projects and needs`。
- migration 只增不改；一旦应用到共享 Preview，不得重写、重编号或删除。
- 禁止提交 `.dev.vars`、令牌、密码、真实客户数据、D1 数据库文件、备份和构建缓存。
- 不得用跳过测试、关闭约束、弱化权限或 `any` 泛滥的方式通过门禁。
- 每个子任务结束时工作区应干净；完成报告记录提交哈希。

## 5. 固定迁移计划

实际编号由仓库迁移工具生成，但逻辑顺序不得改变：

| 逻辑 migration | 所属任务 | 内容 |
|---|---|---|
| `0001_slice_01_foundation` | 1A | 账号、会话、权限、设置、审计、客户地图、联系人、研究方向、产品等切片 1 表 |
| `0002_slice_02_sales_core` | 2A | 科研项目、采购需求、商机及关系、阶段历史、跟进、待办 |
| `0003_slice_03_contract_payment` | 3A | 业务编号、合同及关系、合同明细、回款计划、回款记录 |
| `0004_slice_04_asset_service_notification` | 4A | job_run、设备及历史、售后及处理/配件、通知，并重建待办表补售后外键 |
| 后续修复 | 仅经批准 | 只能新建 migration，不得改写已应用文件 |

### 5.1 `task.service_case_id` 的唯一批准过渡方案

物理模型中的 `task.service_case_id` 前向引用切片 4 的 `service_case`。实施必须采用以下方案，不得自行创造 stub 表或放弃外键：

1. 切片 2 创建 `task` 时暂不包含 `service_case_id` 列，也暂不创建 `idx_task_service`；其余字段、CHECK 和索引照物理模型实现，其中“至少一个业务对象”只检查当时存在的组织、联系人、采购需求、商机四类对象。
2. 切片 4 先创建 `asset`、`asset_history`、`service_case`、`service_action`、`service_part`。
3. 同一切片 4 migration 使用 SQLite/D1 支持的重建表流程，将旧 `task` 数据完整复制到包含 `service_case_id FK service_case RESTRICT` 的新表，恢复全部约束和索引。
4. 迁移前后断言任务行数、ID、`row_version`、时间戳和归档信息完全一致，并执行 `PRAGMA foreign_key_check`。
5. 切片 4 之后 Drizzle schema 与最终物理模型必须完全一致；过渡差异必须由集成测试覆盖。

## 6. 每个子任务的质量闸门

编码 AI 只有在当前子任务满足以下条件后才能继续下一项：

1. 当前任务包的编号验收项全部有自动测试或可复核证据。
2. `pnpm lint`、`pnpm typecheck`、相关 unit/integration/E2E、`pnpm build` 全部通过。
3. migration 同时从空库和上一版本数据库成功执行；`PRAGMA foreign_key_check` 无结果。
4. 新增写 API 有认证、模块权限、输入校验、业务校验、审计和乐观锁测试。
5. 新增列表有服务端分页、确定性排序、筛选、loading、empty、error 状态。
6. API route 只编排；业务规则在 service；SQL 在 repository；前端只使用类型化 API client。
7. shared DTO、Zod、数据库 CHECK 和 UI 选项的枚举没有分叉。
8. 没有未解释的失败测试、跳过测试、设计偏离或未提交变更。

若某项暂时不适用于当前子任务，完成报告必须说明原因，不能简单写“不适用”。

## 7. 编码 AI 连续执行提示词

下面内容可原样作为编码 AI 的总提示词：

```text
你负责完整实现这个 CRM V1。请先完整阅读根目录 AGENTS.md、对话精华.md、
docs/implementation/00-coding-ai-master-plan.md，以及它列出的全部设计和任务包。

按 1A 到 5F 的固定顺序连续实施所有子任务。每完成一个子任务：
1. 运行该子任务要求的 lint、typecheck、unit、integration、E2E、build；
2. 保存 docs/implementation/reports/<子任务号>-completion-report.md；
3. 报告验收项、修改文件、migration、命令结果、限制和设计偏离；
4. 创建独立 git commit；
5. 只有所有质量闸门通过才继续下一子任务。

不要自行新增/删除业务表、改外键、重命名冻结字段、改变枚举或状态机，
不要弱化权限、审计、金额校验、幂等和乐观锁。发现设计矛盾时，按总计划第 8 节
提交设计变更请求并停止相关实现。除此以外请自行完成实现和验证，不要把正常工程
选择反复询问用户。

全部完成后，运行切片 5 的全量验收，生成
docs/implementation/reports/final-implementation-report.md，保持工作区干净，
然后把分支名、起止提交、所有验收证据和已知问题交给 Codex 做独立终审。
```

## 8. 必须停止并请求设计决策的情况

只有以下情况允许中断连续执行：

- 需要新增/删除业务表、字段、外键或唯一约束；
- 需要改变冻结字段含义、枚举集合、状态机或金额/编号规则；
- 现有 migration 已在共享环境应用，但后续实现要求改写它；
- 两份权威设计对同一规则给出无法兼容的要求；
- 为实现功能必须弱化服务端权限、审计、归档、幂等或乐观锁；
- 需要真实生产凭据、真实客户数据、付费资源或对外发布授权；
- 数据迁移可能丢失、覆盖或错误关联已有业务数据。

设计变更请求必须包含：背景、冲突证据、推荐方案、备选方案、schema/API/迁移/测试影响，以及在等待期间可以继续的无关子任务。普通命名、组件拆分、测试组织和不改变架构的库内实现选择不属于停止条件。

## 9. 完成报告与证据目录

每个子任务创建 `docs/implementation/reports/<子任务号>-completion-report.md`，至少包含：

- 验收编号逐项状态及对应测试/截图/查询证据；
- 修改文件与用途；
- migration 名称、空库升级和增量升级结果；
- 实际执行命令、退出码、测试数量与覆盖重点；
- Preview 部署信息（若该任务要求且已获授权）；
- 设计偏离，必须明确写“无偏离”或列出批准记录；
- 已知限制、失败重试和未完成项；
- 当前提交哈希、上一子任务提交哈希和工作区状态。

最终报告额外包含：

- 1A–5F 验收矩阵；
- migration 清单与 checksum；
- API 路由与权限矩阵；
- 全量测试汇总和失败/跳过清单；
- 核心业务旅程证据；
- 性能查询计划、备份恢复和 Preview 冒烟结果；
- 依赖安全扫描和敏感信息扫描结果；
- 所有已知问题按 P0/P1/P2/P3 分级。

## 10. Codex 最终审查入口

编码 AI 完成后，Codex 按 `final-codex-review-checklist.md` 独立审查。终审不以完成报告自述为结论，必须直接检查 git diff、schema/migration、状态机、权限、测试和可运行证据。P0/P1 未清零不得验收；P2 必须明确由用户接受或修复后复审。
