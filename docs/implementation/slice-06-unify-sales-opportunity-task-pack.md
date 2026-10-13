# 切片 6：销售机会合一、待补资料降级、搜索 / 客户 360 / 跟进

- 日期：2026-08-25
- 状态：**已实施**（2026-08-26）
- 性质：本文同时是 **设计变更请求** 与 **实施任务包**
- 权威：用户 2026-08-25 当面指示优先于 `docs/architecture/2026-08-24-physical-data-model.md` 中「科研项目 / 采购需求独立成表」的冻结项。实施时必须按本文改物理模型与代码，不得再以旧基线拒绝删表。
- Preview：https://preview.crm.reading.trade。生产未授权，禁止 `deploy:prod`。
- 下一个未占用 migration 号：**0009**（0001–0008 已应用到 Preview，只增不改）。

---

## 0. 给实施 AI 的开工指令

1. 先读根目录 `AGENTS.md`、`对话精华.md`、本文全文，再动手。
2. **只做本文第 3 节范围内的事。** 第 4 节「明确不做」一律禁止。
3. 删表、改外键已由用户授权，不必再提设计变更，但必须写新 migration，禁止改写 0001–0008。
4. 实施顺序固定：`6A → 6B → 6C → 6D → 6E`。6A 未完成不得开始 6C–6E（6B 可与 6A 同 PR，但 schema 必须先于前端切流）。
5. 每个子任务结束：相关测试绿、工作区不留半截 API。全部完成后：`pnpm typecheck`，新 migration 则 `pnpm db:migrate:preview`，再 `pnpm ship:preview`，交付报告写 Worker 版本 ID。
6. 界面文案用中文业务词：销售机会、跟踪记录、下次跟踪。禁止把 Pipeline、procurement_need、stakeholder、权限矩阵写给业务人员看。
7. 禁止 PowerShell 读写含中文路径的文件；用编辑器工具改 `对话精华.md` 等中文文件。
8. 完成后更新 `对话精华.md` 当前状态、migration 号、Preview 版本；把本文状态改为「已实施」。

---

## 1. 用户已拍板（2026-08-25）

### 2026-10-13 日常状态与列表顺序增量

来源：用户本轮明确要求新增“关闭”、已报价优先、同状态最新在上。

- 日常状态预设及显示顺序：已报价 → 跟进中 → 等结果 → 已成交 → 丢单 → 关闭。
- “关闭”沿用 `current_blocker` 日常跟进标签的存储与保存规则；可筛选、在状态分布中单列。现有 `status`、成交/丢单约束及活跃统计口径继续沿用，未新增终态或 migration。
- 默认列表排序在服务端分页前执行：按上述状态顺序，同状态 `updated_at DESC`，同时间 `id DESC`；自定义、未填写及暂停状态排在预设之后。
- 既有成交/丢单/暂停 outcome 优先于历史跟进文本，和列表实际显示的状态一致。保留用户显式选择其他排序的能力。

### 1.1 本切片必须做

| 项 | 决定 |
|---|---|
| 科研项目 + 采购需求 + 销售机会 | **合成一个对象：销售机会。** 不再需要的表直接删除，只保留 `opportunity` 及它现有的子表。 |
| 日常状态 | 只用已在用的 **跟进中 / 已报价 / 等结果 / 已成交 / 丢单**（可自定义）。不要在日常界面并排 8 阶段漏斗。 |
| 课题信息 | 课题名、基金号、经费来源变成销售机会上的 **可选字段**，需要时再填。 |
| 待补资料 | **侧栏入口拿掉。** 保留页面。入口改到首页一条「有 N 条资料待补」；客户地图也可给提示。 |
| 全局搜索 | 老师姓名、课题组、合同号、序列号，一框直达。 |
| 客户 360 | 做在 **客户地图详情**：联系人、在跟机会、合同与欠款、在用设备及过保日、售后。 |
| 跟进写完即走 | 选老师 → 写几句话 → 下次日期；手机浏览器要能用。 |

### 1.2 本切片禁止做（用户明确不采纳或暂缓）

| 项 | 决定 |
|---|---|
| 首页 + 通知 + 待办合成「今日作战」 | **不采纳。** 三个入口、首页指标卡布局保持现状。 |
| 应收货款并进合同菜单 | **不采纳。** `/payments` 侧栏保留。 |
| 设备 8 态 / 售后再瘦身 | **暂不采纳。** 列表字段与状态枚举保持现状。 |
| 九模块权限改成管理员 vs 同事 | **暂不采纳。** `account_permission.module` 枚举与 CHECK **一行都不要改**。 |
| 合同六种甲方角色、回款期次引擎、商机看板页、干系人/竞品/参数影响 | **暂不采纳。** 表、API、死页面文件可以留着，**不要删、不要重新挂回侧栏**。 |
| P1 报价/招标/交付节点/预计下笔到款 | **只记待办，本切片不做。** |
| P2 过保转机会、Excel 导入、耗材周期 | **只记待办，本切片不做。** |

因删表而必须改动的 **数据口径**（例如首页「活跃项目」「活跃需求」计数）不算「改首页产品」，属于 6A 的连带修复，见 3.1.6。

---

## 2. 现状（实施前事实，勿凭记忆）

### 2.1 三套对象，界面已拧成一套

| 层 | 实际情况 |
|---|---|
| 侧栏 | `科研项目` → `/research/projects`（`research` 权限）；`销售机会` → `/research/needs`（其实是采购需求列表） |
| 路由 | `/opportunities`、`/opportunities/:id` **重定向到** `/research/needs` 与 `/research/needs/:id`（**ID 不是同一张表**，这是缺陷） |
| 日常详情 | `ProcurementNeedDetailPage.vue`：来源渠道、预计金额、预计成交、跟进状态、跟踪记录。跟进状态存在 `procurement_need.current_blocker`；来源渠道暂时写在 `budget_source` |
| 真正的商机表 | `opportunity`：8 阶段、`status` open/on_hold/won/lost、合同通过 `contract_opportunity` 关联、跟进/待办也可挂 `opportunity_id` |
| 死功能 | `OpportunitiesPipelinePage.vue`、`OpportunityDetailPage.vue` **未挂路由**；pipeline / stakeholders / competitors API 仍在 |

业务人员每天建的是 **采购需求**；合同签署、设备、通知里一部分逻辑认的是 **opportunity id**。这就是必须物理合并的原因。

### 2.2 必须删除的表（用户批准）

- `research_project`
- `research_project_topic`
- `procurement_need`
- `procurement_need_topic`

**保留：** `opportunity`、`opportunity_product`、`opportunity_stakeholder`、`opportunity_competitor`、`opportunity_stage_history`（后三张本切片不删、日常 UI 不重新露出）。

### 2.3 仍指向将被删除表的外键（必须在 0009 里拆掉）

| 表 | 列 |
|---|---|
| `opportunity` | `procurement_need_id`；CHECK `stage = 'lead' OR procurement_need_id IS NOT NULL` |
| `activity` | `research_project_id`、`procurement_need_id` |
| `task` | `procurement_need_id` |

`task` 没有 `research_project_id`。重建 `activity` / `task` 的手法与 `migrations/0007_task_optional_link.sql`、`0008_activity_optional_link.sql` 相同：新表 → `INSERT…SELECT` → `DROP` → `RENAME` → 重建索引 → 修复 `sqlite_sequence` → `PRAGMA foreign_key_check`。

### 2.4 权限（禁止改枚举，但要保证人还能看见销售机会）

`account_permission.module` 仍含 `research` 与 `opportunity`。现在销售机会菜单看的是 `research`。

实施要求：

- **不修改** 该 CHECK 枚举，不删 `research` 模块行。
- 销售机会的 **页面与 API** 在 `canView('opportunity') || canView('research')` 时可用（编辑/归档同样 OR）。这样旧账号不会突然看不到机会。
- 侧栏「科研项目」整项删除后，单独只有 `research` 权限的人改为进入销售机会，而不是空白。

### 2.5 首页与待补资料（降级，不改作战结构）

> **2026-09-07 勘误（U-05）：待补资料模块永久删除。** 下列“保留路由/页面/API”已不再有效，以升级清单 U-05 的删除范围为准。

- 侧栏「待补资料」：`AppLayout.vue` 的 `/data-quality` 菜单项删除。
- 路由 `/data-quality`、页面、API **保留**。
- 首页已有区块「我需要补充的资料」和「查看待补资料」链接：**保留并作为主入口**；补上 **总数 N**（见 6B）。
- 客户地图详情可加一行弱提示（有待补则显示），不是新菜单。

### 2.6 跟进页现状（6E 要改体验，不改信息架构）

`WorkbenchPage.vue` 仍有「商机编号」数字框，这是业务语言禁区，也妨碍「写完即走」。6E 改成搜索销售机会/老师，**不要**把通知或首页并进来。

---

## 3. 目标设计（合并后唯一销售对象）

### 3.1 表 `opportunity`（对外中文名：销售机会）

**新增列（均为可空，除非注明）：**

| 列 | 类型 | 含义 | 来源 |
|---|---|---|---|
| `primary_contact_id` | INTEGER NULL FK `contact` SET NULL | 主要老师/联系人 | `procurement_need.primary_contact_id` |
| `project_name` | TEXT NULL | 课题/项目名称 | `research_project.name` |
| `project_code` | TEXT NULL | 基金号/项目编号 | `research_project.project_code` |
| `funding_source` | TEXT NULL | 经费来源（自由文本） | `research_project.funding_source` |
| `source_label` | TEXT NULL | 来源渠道展示/自定义 | 需求上误用的 `budget_source`；能映射到 `source` 枚举的仍写枚举 |

**已有列怎么用（日常 UI）：**

| 日常字段 | 落在哪 | 规则 |
|---|---|---|
| 主题 | `title` | 必填；空则服务端给默认「未命名销售机会」 |
| 所属机构 | `organization_unit_id` | 必填 |
| 来源渠道 | `source` + 可选 `source_label` | 预设：展会/转介绍/主动开发/老客户/官网 → 已有枚举 `exhibition/referral/outbound/existing_customer/website`；对不上的 `source='other'`，原文进 `source_label` |
| 预计金额 | `amount_cents` | 可 0 |
| 预计成交日 | `expected_close_date` | 可空；从需求的 `expected_purchase_date` 迁入 |
| 跟进状态 | `current_blocker` | 预设五值或自定义字符串；**不要**再新建 `tracking_status` 列 |
| 负责人 | `owner_account_id` | 默认当前用户 |

**`status` 与五档跟进状态的关系（必须写进测试）：**

| 跟进状态（`current_blocker`） | `status` | 额外 |
|---|---|---|
| 跟进中、已报价、等结果、自定义、空 | `open` | 清空 won/lost/hold 字段 |
| 已成交 | `won` | 必须有 `won_date`（默认今天北京日期）；清空 lost/hold |
| 丢单 | `lost` | 必须有 `lost_date` + `lost_reason`（界面没填时用 `other`） |

保存跟进状态时走现有 won/lose/reopen 约束，不要绕过 CHECK。

**8 阶段 `stage`：**

> **2026-09-07 勘误（U-06）：** 8 阶段看板页面、`GET /opportunities/pipeline` 与 `GET /dashboard/pipeline` 已永久删除；下列“保留 pipeline”描述已作废。列、默认值 `lead`、阶段历史表仍作生产兼容数据保留，日常界面只用五档跟进状态。

- 列、默认值 `lead`、阶段历史表 ~~、`/opportunities/pipeline` **保留**~~（看板 API 已删，库字段暂留）。
- **日常列表/详情/新建不要出现 8 阶段、赢率、参数影响、干系人、竞品。**
- 删除 CHECK：`stage = 'lead' OR procurement_need_id IS NOT NULL`。新行 `procurement_need_id` 不存在；`stage` 默认 `lead` 即可。
- 不要把 pipeline 挂回侧栏。

**不要迁到机会上的项目/需求字段（避免又变成迷你科研模块）：**

- 项目类型、项目状态机、项目总预算、项目起止日、需求 `budget_status` 枚举、需求 `status` identified/…、`procurement_method`、`fulfillment_result`、研究方向多对多（`*_topic` 两张关系表一起删）。研究方向仍在机构/联系人上，配置里的「研究方向」词表不动。

### 3.2 数据迁移算法（0009 必须可重复、可在 Preview 已有种子上跑）

在重建/删表 **之前** 用 SQL 完成（可用临时表 `tmp_need_opp_map(need_id, opportunity_id)`）：

1. **已有 `opportunity.procurement_need_id`：** 把需求上的联系人、跟进状态、金额（仅当机会 `amount_cents=0` 且需求金额非空）、预计日期（机会日期为空时）、来源、课题三字段写入该机会。映射写入临时表。
2. **需求没有任何机会：** `INSERT` 一条机会（`stage='lead'`，`status` 按需求完结/取消映射：`fulfilled`+我方成交→`won`，其余完结/取消→`lost`+`lost_reason='other'`，否则 `open`）。临时表记录新 id。
3. **课题无需求、因而无机会：** 不单独为课题建机会（避免垃圾行）。课题信息只随需求迁到机会。
4. **`activity`：** `opportunity_id` 为空且 `procurement_need_id` 有值 → 填成映射后的机会 id；仅有 `research_project_id` 的活动：若该项目下能唯一确定一条机会则挂上，否则只保留 `organization_unit_id`（可从项目带出），允许无机会 id（0008 已允许无业务关联）。
5. **`task`：** 同活动，把 `procurement_need_id` 译成 `opportunity_id`。
6. **`entity_merge_map`：** `entity_type='procurement_need'`，`source_id=need_id`，`target_id=opportunity_id`，便于旧 URL 跳转。
7. 确认无行再引用 `procurement_need` / `research_project` 后：重建 `opportunity`（去掉 `procurement_need_id`）、重建 `activity`/`task`（去掉旧列）、`DROP` 四张表。
8. `PRAGMA foreign_key_check` 必须为空。迁移前后抽查：机会行数 ≥ 原「去重后的需求数与已有机会数」的合理并集；合同 `contract_opportunity` 的 `opportunity_id` 全部仍能 join 到机会。

**URL：**

- 正式路径：`/opportunities`、`/opportunities/:id`（**这里的 id 永远是 `opportunity.id`**）。
- 兼容：`/research/needs`、`/research/needs/:id`、`/research/projects`、`/research/projects/:id` 全部 redirect。`:id` 若能在 `entity_merge_map` 找到则进对应机会，否则进列表。
- 删除科研项目页面文件或只留 redirect，不要留可编辑的项目 CRUD。

### 3.3 API 切流

| 动作 | 要求 |
|---|---|
| 删除或 410 | ` /api/v1/research-projects*`、`/api/v1/procurement-needs*` |
| 唯一写入口 | 现有 `/api/v1/opportunities*` 扩展：创建/列表/详情/patch 支持联系人、课题三字段、`source_label`、跟进状态；列表筛选支持 `q`、`organizationUnitId`、跟进状态、`status` |
| 合同 | 创建/关联改为搜索 **机会**，禁止再 `listNeeds` |
| 跟进/待办 | DTO 去掉 `researchProjectId`、`procurementNeedId`；只保留 `opportunityId`（外加机构/联系人/售后，原样） |
| 数据质量 | 删除 `project_*`、`need_*`、`opp_without_need` 规则；href 一律 `/opportunities/:id` |
| 看板 | `activeProjects`：改为「未归档且 `project_name` 非空的机会数」，或从 summary **去掉该 widget**（二选一，推荐去掉，避免假指标）。`activeNeeds`：改为未归档 `status='open'` 的机会数。研究方向分布 SQL 去掉对 `procurement_need_topic` / `research_project_topic` 的依赖，改为机构/联系人 topic。 |
| 种子 | `scripts/seed-data.ts`、`scripts/seed-preview.ts` 不再 INSERT 项目/需求；只造机会。单测 `tests/unit/seed-data.test.ts` 同步。 |

`GET /opportunities/pipeline` 等死 API 可留，测试若仍覆盖 8 阶段可保留，但 E2E 主路径改为五档跟进状态。

### 3.4 前端切流

- 侧栏客户组：**去掉「科研项目」**；「销售机会」改为 `/opportunities`，权限 OR 见 2.4。
- 用现有 `ProcurementNeedsPage` / `ProcurementNeedDetailPage` 的交互（列表、新建搜索机构、详情跟踪记录）迁到 `opportunity` API，文件可改名到 `web/src/modules/opportunity/`，旧 `research/` 页删除或变成薄 redirect。
- **不要**把未挂路由的 Pipeline 页重新挂上。
- 合同新建弹窗、工作台、通知跳转、机构详情里的机会链接、联系人「建机会」、数据质量 href、首页 drill-down：全部改为 `/opportunities/:id`。
- `web/src/api/research.ts` 中项目/需求 client 删除；机会走 `web/src/api/opportunity.ts`（可新建或扩现有）。

---

## 4. 明确不做（重复强调，防止实施时「顺手」）

- 不改首页/通知/待办三个入口的产品结构。
- 不撤「应收货款」菜单，不改回款「每笔一行、自动加总」。
- 不改设备生命周期枚举展示、不改售后已瘦身字段、不把优先级/配件费用加回界面。
- 不改模块权限枚举、不合并权限模块。
- 不删 `opportunity_stakeholder` / `competitor` / `stage_history`，不把它们做回日常主路径。
- 不做报价单、招标模块、到货/安装/验收日期、预计下笔到款、过保一键转机会、Excel 导入、耗材周期。
- 不上传附件、不推邮件微信、不部署生产。

---

## 5. 子任务

### 6A — migration 0009 + 后端唯一对象

**目标：** Preview/本地 D1 上四张表消失，机会成为唯一销售主数据；所有 FK 与 API 编译通过。

**步骤：**

1. 在 `docs/architecture/2026-08-24-physical-data-model.md` 用一节「2026-08-25 变更」标注：项目/需求表删除，机会新增列；或另文 `docs/architecture/2026-08-25-opportunity-unification.md` 只写差异，避免大段改写旧文却留冲突。
2. 新增 `migrations/0009_unify_sales_opportunity.sql`：按 3.2 顺序；D1 多语句不要依赖 `exec()` 按行切分出错的写法，用仓库既有 migration 风格。
3. Drizzle / repository / 共享 Zod：机会 DTO 增加字段；`work` schema 去掉项目/需求 id；`data-quality` 去掉对应 category/rule。
4. 删除 `research-project` / `procurement-need` 的 route、service、repository；`app.ts` 取消挂载。
5. 扩展 `opportunity.service.ts`：创建默认值、跟进状态↔won/lost、列表搜索（标题、机构名、联系人姓名）。
6. 合同、跟进、待办、通知、数据质量、dashboard SQL 全部去旧表名（全仓库 grep `procurement_need`、`research_project`，测试夹具和 seed 也要清）。
7. `entity_merge_map` 写入逻辑若已有通用仓库则复用。

**测试（必须）：**

- 新集成测试：空库建机会（无需求）成功；跟进状态已成交/丢单满足 CHECK；活动/待办只带 `opportunityId`。
- 迁移测试或脚本：在含种子的库上跑 0009 后 `foreign_key_check` 为空，合同仍能打开。
- 更新/删除：`tests/integration/slice02-research.test.ts`（项目/需求用例改为机会或整文件改名）、`slice02-query-plan.test.ts`、`slice05-dashboard.test.ts` 里对项目/需求的口径、`tests/fixtures/slice01-schema.ts` 表清单、`api-route-matrix`（旧路径不再 200）。
- 保留机会原有 won/lose/乐观锁/审计测试。

**验收 6A：**

- [ ] 0009 只增不改旧文件；Preview 可 migrate。
- [ ] 库中无四张旧表；grep 业务代码无 `FROM procurement_need` / `FROM research_project`（注释/本文档除外）。
- [ ] `pnpm` 相关 unit + 受影响 integration 通过。

---

### 6B — 导航、销售机会 UI、待补资料降级

**目标：** 业务人员侧栏只见一个「销售机会」；待补资料不占侧栏。

**步骤：**

1. `AppLayout.vue`：删「科研项目」「待补资料」；销售机会 `index="/opportunities"`。
2. `router/index.ts`：机会列表/详情为真实页面；旧 research 路由 redirect；`/data-quality` 仍可进，但无菜单。
3. 移植当前销售机会列表/详情体验到机会 API（含新建、来源渠道、金额、日期、五档状态、跟踪记录+下次跟踪生成待办）。
4. 详情上课题名/基金号/经费来源三个可选输入，不要单独做成「科研项目」区。
5. 首页：现有「我需要补充的资料」标题旁显示 `共 N 条`（用已有 summary.total）；链接仍去 `/data-quality`。不要改指标卡栅格、不要并入通知。
6. 客户地图：若该机构相关待补条数 > 0，详情顶上一行「有 k 条资料待补」链到 `/data-quality?…`（有现成 query 则带机构筛选，没有则只链总页）。
7. 文案：`shared/src/labels/zh.ts` 去掉会在界面出现的「采购需求」主按钮用语。

**测试：**

- 改 `tests/e2e/slice02-journeys.spec.ts` 及所有 `goto('/research/…')`、`getByRole` 点「科研项目」的用例。
- 侧栏没有「待补资料」「科研项目」文本；首页仍能点进待补页。

**验收 6B：**

- [ ] 4 人日常从侧栏进得了机会、进不了项目、进不了待补菜单。
- [ ] 旧书签 `/research/needs/:id` 能落到机会或列表，不 404 白屏。
- [ ] 首页/通知/待办/应收菜单仍在原位置。

---

### 6C — 全局搜索

**目标：** 顶栏一个搜索框，跳进具体对象。

**API（新建）：** `GET /api/v1/search?q=`

- 鉴权：已登录即可；每类命中必须再受模块 `can_view` 约束（无 `contract` 则不返回合同，以此类推）。`research` 与 `opportunity` 对机会命中用 2.4 的 OR。
- `q` 去首尾空格，长度 1–80；短于 1 返回空列表，不要全表扫描。
- 各类最多 5 条，总数上限 20。参数绑定，禁止拼接 LIKE 用户输入时不转义 `%/_`。
- 搜索范围与跳转：

| type | 匹配 | href |
|---|---|---|
| `organization` | 名称、简称、别名 | `/customer-map?id=` |
| `contact` | 姓名、电话、邮箱 | `/contacts?contactId=` |
| `opportunity` | 标题、课题名、基金号 | `/opportunities/:id` |
| `contract` | 合同号、标题 | `/contracts/:id` |
| `asset` | 序列号、品牌+型号 | `/assets/:id` |

- 响应：`{ items: [{ type, id, title, subtitle, href }] }`，Zod 放 `shared/`。

**前端：** `AppLayout` 顶栏（用户名左侧）输入框：防抖 300ms、下拉命中、键盘回车进第一条、空态「没有匹配」。窄屏搜索可点开，避免挡住退出。

**测试：** 集成：各 type 一条夹具能搜到；无权限不出现；SQL 注入字符被当字面。可选 E2E：登录后搜合同号。

**验收 6C：**

- [ ] 老师、机构、合同号、序列号四类至少各有一条自动测试。
- [ ] 页面不直接 `fetch`，走类型化 client。

---

### 6D — 客户地图 360

**目标：** 点开机构，同一屏能看见经营关系，减少在五个菜单间找实验室。

机构详情 **已有** 联系人列表、销售机会（现为需求）列表。补齐：

| 区块 | 数据 | 展示 | 点击 |
|---|---|---|---|
| 联系人 | 已有 | 姓名 | 联系人 |
| 销售机会 | 改为 `opportunity`，含下级机构可选（默认含下级，与联系人「含下级」一致则更好） | 标题 + 跟进状态 | `/opportunities/:id` |
| 合同 | 该机构作为合同方出现的合同；带未收清金额（已有应收口径：合同额−已到款） | 合同号、未收 | `/contracts/:id` |
| 设备 | `owner` 或 `installed` 组织为该节点（建议含下级） | 品牌型号、序列号、质保到期 | `/assets/:id` |
| 售后 | 上述设备上未完成的售后 | 主题、预约 | `/service-cases/:id` |

**API：** 优先 `GET /api/v1/organization-units/:id/overview` 一次返回五块（各块上限 10 + `total`，避免详情页打 5 个列表）。权限：机构要 `customer_map`；合同/设备/售后块无对应 `can_view` 则该块 `items=[]` 且 `forbidden: true`，不要 403 整页。

**UI：** 继续做在 `OrganizationMapPage.vue` 右侧详情，不要新路由。列表空态一句「暂无」。不要在 360 里做编辑合同/设备。

**测试：** 集成：给机构挂联系人、机会、合同方、设备、售后，overview 数量正确；无合同权限时合同块空。E2E 或组件级：打开带种子的机构能看见区块标题。

**验收 6D：**

- [ ] 客户地图详情五块都有。
- [ ] 未收金额与「应收货款」页同一合同一致（整数分）。

---

### 6E — 跟进写完即走（含窄屏）

**目标：** 拜访场景三步写完；不新增「待办系统」。

**主路径（必须三条都能用）：**

1. 销售机会详情：已有跟踪记录 + 下次跟踪时间 → 保持；下次时间改成日期时间选择，不要只靠占位符说明格式。
2. 联系人详情：按钮「记跟进」：内容 + 下次日期 + 可选关联本机构下的机会（无机会可只关联联系人，0008 已允许）。保存后留在联系人或跳到机会，不要再弹一堆字段。
3. 工作台「公司跟进记录」：**去掉商机编号输入**。改为自动完成搜索销售机会（标题/机构）。其余「记一条就走」。

待办仍由「下次跟踪时间」自动生成，不要鼓励手工再建一套任务。子待办功能保持（0006/0007），本切片不扩。

**窄屏（必须真实验证，不能只改 CSS 交差）：**

- 断点：375px 宽。侧栏可维持现状（本切片不要求改成抽屉），但 **跟进表单**（详情页 + 工作台）必须：全宽、按钮可点、输入不被 `overflow:hidden` 裁切。
- 全局搜索在 375px 可用（6C）。
- 用 Playwright `page.setViewportSize({ width: 375, height: 812 })` 走通：打开一条机会 → 填跟踪 → 保存成功。无浏览器工具时至少 E2E 覆盖。

**验收 6E：**

- [ ] 界面无「商机编号」「Pipeline」。
- [ ] 375px E2E 或等效测试通过。
- [ ] 通知、首页、待办入口未合并、未删除。

---

## 6. 建议实施顺序与停条件

```text
6A 删表与 API
 → 6B 菜单/机会页/待补降级
 → 6C 全局搜索
 → 6D 客户 360
 → 6E 跟进与窄屏
 → typecheck + 受影响测试 + ship:preview
```

**立即停止并问人（不要自行发挥）：**

- 想删 `opportunity_stage_history` / 干系人 / 竞品表；
- 想改 `account_permission` 的 module 列表；
- 想合并首页/通知/待办或撤应收菜单；
- 想做 P1/P2 字段；
- 迁移在有真实生产数据后无法无损映射（当前生产未上线；若实施时生产已有数据，先备份再 migrate，并在报告写清映射条数）。

---

## 7. 主要改动文件地图（实施时以 grep 为准，此表防漏）

| 区域 | 路径 |
|---|---|
| 迁移 | `migrations/0009_unify_sales_opportunity.sql` |
| 机会后端 | `api/src/modules/research/opportunity.*`（可挪到 `modules/opportunity/`）、`api/src/db/repositories/opportunity.repository.ts` |
| 删除 | `research-project.*`、`procurement-need.*` 及对应 repository |
| 跟进/待办 | `api/src/modules/work/*`、`shared/src/schemas/work.ts` |
| 合同 | `api/src/modules/contract/*`、`web/src/modules/contract/*` |
| 看板/质量 | `api/src/db/repositories/dashboard.repository.ts`、`api/src/modules/data-quality/*`、`shared/src/schemas/data-quality.ts` |
| 种子/测试 | `scripts/seed-data.ts`、`tests/unit/seed-data.test.ts`、`tests/integration/slice02-*`、`tests/e2e/slice02-journeys.spec.ts`、`tests/fixtures/slice01-schema.ts` |
| 导航/页 | `web/src/layouts/AppLayout.vue`、`web/src/router/index.ts`、`web/src/modules/research/*`、`web/src/modules/opportunity/*`、`web/src/modules/organization/OrganizationMapPage.vue`、`web/src/modules/foundation/FoundationHomePage.vue`、`web/src/modules/work/WorkbenchPage.vue`、`web/src/modules/contact/ContactsPage.vue` |
| 搜索 | 新 `api/src/modules/search/` + `web/src/api/search.ts` |

---

## 8. 门禁命令（切片全部完成后）

在仓库根目录：

1. `pnpm typecheck`
2. 至少：受影响的 unit / integration / e2e（slice02 销售主路径、slice05 dashboard 若改了口径、新建 search/overview 测试）
3. `pnpm db:migrate:preview`
4. `pnpm ship:preview`（或 typecheck + migrate + deploy:preview）
5. 交付报告：验收项勾选、改动文件、migration 0009、命令结果、**Worker 版本 ID**、Preview URL、设计偏离（若严格按本文则写「无偏离」）、已知限制。

---

## 9. 本切片不包含、已写入对话精华的后续待办

实施 AI **不要做**，只在发现接口会挡住这些待办时留扩展点（可空列、不要写死唯一状态机）：

**P1**

- 报价登记：报价日、型号、报价金额（不是报价版本系统）
- 招标节点：采购方式、预计开标日、是否已投标
- 交付：到货 / 安装 / 验收日期（发货记录已有）
- 合同：预计下笔到款日、预计金额

**P2**

- 过保 / 竞品设备一键生成销售机会
- 机构+联系人 Excel 导入
- 设备「下次建议联系日」（耗材/校准）

---

## 10. 设计偏离说明（给 Codex / 后人）

相对 2026-08-24 设计基线：

- **有偏离（用户批准）：** 删除科研项目、采购需求及 topic 关系表；销售主路径不再要求「需求确认前必须有 procurement_need」；日常漏斗改为五档跟进状态。
- **无偏离：** 金额分、乐观锁、审计、模块权限枚举、回款加总、签单生成设备占位、通知仅站内、不上传合同文件。
