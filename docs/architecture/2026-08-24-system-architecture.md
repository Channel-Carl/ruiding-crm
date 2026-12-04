# 瑞顶科研仪器 CRM：全局技术架构

## 2026-11-06 增补：库存重点获客清单（用户采纳）

库存分析页面与 `/inventory/backlog/targets` 共用服务端关注判定及组织设置；替代个人分类引擎和独立固定搜索种子。仅保留库龄/金额两门槛及人工选择，现有设置表持久化；设置写入沿用库存查看＋编辑及采购查看权限，严格输入校验、版本守卫及原子审计，不改变认证机制。无成本查看权限时不返回组织设置或成本衍生的关注结果。见 [实施基线](../implementation/2026-11-06-inventory-focus-list.md)。

## 2026-10-24 增补：经营分析权限补齐（用户明确采纳）

- 采购成本分析要求 `procurement:view`；成交价格分析要求 `contract:view` 和合同金额字段权限，买方视角另需买方字段权限。无买方权限时在共同 SQL 取数前排除买方，搜索、汇总、图表和明细共用该结果；有权限者保留已有最终用户缺失时回退买方的规则。
- 价格分析菜单、页面入口和销售/采购页签使用同一份前端访问范围，各页签按对应权限开放；只有采购查看权也可进入采购分析。
- RFM 继续复用合同及字段权限；月报与贡献页继续共用 `monthly_profit:view`，月费用编辑用 `edit`，库存/售后统计仍需各自模块查看权。权限设置明确说明覆盖范围，不新增权限模块、角色或负责人数据隔离。
- 此处以已实施的 2026-09-13 供应链减法为准：独立 `supply_cost` 已停用，下文保留的早期成本专属权限为历史设计，不恢复。现行合同毛利仍为合同查看 + 实际合同额字段 + 采购查看；独立月报按 2026-10-09 的完整报表授权。
- 详情及验证见 `docs/implementation/2026-10-24-analysis-permission-fix.md`。

## 2026-10-09 增补：数量批次按入库日期 FIFO（用户明确要求）

- 自动锁库、数量出库和台账批次排序统一使用 `api/src/lib/batch-fifo.ts` 的入库日期升序、同日批次 ID 升序。日期精度为日，不以建档时间代替入库时间。
- 发货在合格公司库存中，按日期逐批使用本明细锁定量和可用量，保护其他合同的锁定量；较早可用库存替代本明细较晚锁定时，在同一事务释放被替代的占用，部分发货保留尚未履约的锁定量。共享商品候选池避免同单重复取用。
- 数量、日期、成本、版本及活动占用快照在写入事务开始时统一校验；并发入库、释放或修改导致快照变化则拒绝写入。批次实际出库量、分配核销/释放、出库成本和审计原子提交。序列号人工选号及既有允许库存未齐时登记发货的流程保持原业务定义。
- 实施见 `docs/implementation/2026-10-09-inventory-fifo.md`；仅本轮用户要求的数量批次规则，不改历史出库或全局会计封账。

## 2026-09-25 增补：合同毛利与月度经营利润（用户已批准）

2026-10-09 权限增补（用户明确要求）：月报改为独立 `monthly_profit` 模块。GET 要求 `view`，费用 PUT 要求 `edit`；管理员沿用默认全权。普通账号默认拒绝，查看允许完整报表，不依赖合同/采购权限，合同详情仍执行原权限。无归档功能。实施及验收见 `docs/implementation/2026-10-09-monthly-profit-permissions.md`，取代下述首版管理员专属权限。

- 按 `docs/implementation/2026-09-25-contract-margin-and-monthly-profit-design.md` 实施；采用实际合同额减商品采购及进货运费，月报再扣公司发给客户的运费、人工、房租和其他费用。
- 合同只读毛利 API 与月报共用 `ContractMarginService`；同一采购核算规则复用既有采购详情计算。按出库流水及有效分配追溯实际商品数量，不用旧发货首批次快照推断整单成本。
- 2026-10-13 用户修订：月报按合同号 `RDYYMMDDNNN` 的年月（`20YY-MM`）归属，不按发货完成、签约或回款月份。已签订、履行中、已完成合同每份计一次，未发货和部分发货也纳入；草稿及取消合同排除。成本不完整的合同须列明待核对，不能声称整月利润完整。合同详情与月报共用同一编号归月表达式及毛利服务，汇总、明细、趋势保持一致；取代此前整单发完月归属规则。
- `GET /api/v1/contracts/:id/margin` 同时要求合同查看、实际合同额查看、采购查看。`GET /api/v1/monthly-profit` 与 `PUT /api/v1/monthly-profit/:month/expenses` 仅管理员可用，沿用现有鉴权，不新增权限枚举。
- 月费用每月一行，四类费用可暂缺并保存草稿，全部填妥后确认；所有关键写入校验月份、金额、乐观锁并原子记录审计。月报提供分页合同明细及全月汇总；费用和毛利均不做会计期间封账。

- 日期：2026-08-24（2026-09-12 扩充修订）
- 版本：v1.1（纳入进销存供应链扩展技术架构基线）
- 状态：实施基线（含 CRM V1 及进销存供应链第一阶段）
- 上游业务设计：`docs/superpowers/specs/2026-08-24-crm-design.md`
- 下游物理模型：`docs/architecture/2026-08-24-physical-data-model.md`
- 供应链实施计划：`docs/implementation/2026-09-12-supply-chain-implementation-plan.md`

## 1. 架构目标

本架构服务于 4 人内部团队，优先级依次为：

1. 业务数据正确且可追溯。
2. 维护和部署简单，一个人也能完成日常运维。
3. 权限、合同、回款、供应链和售后关键操作不能只靠前端约束。
4. 为未来增加 AI 信息提取、数据导入和更多员工保留扩展点，但 V1 及供应链扩展第一阶段不提前建设复杂基础设施。
5. 编码 AI 可以依据明确边界独立实现，不自行解释或改变业务规则。

## 2. 已冻结的架构决策

| 编号 | 决策 | 结论 |
|---|---|---|
| ADR-001 | 部署形态 | 业务应用由单个 Cloudflare Worker 同时承载 SPA 静态资产和 `/api/*`；灾备使用无公开路由的独立 Worker/Workflow |
| ADR-002 | 前端 | Vue 3 + TypeScript + Vite + Vue Router + Pinia + Element Plus |
| ADR-003 | 服务端状态 | `@tanstack/vue-query`；Pinia 只保存认证和纯客户端 UI 状态 |
| ADR-004 | API | Hono REST API，统一挂载在 `/api/v1` |
| ADR-005 | 校验 | Zod；请求、响应 DTO 和枚举放在 `shared/` |
| ADR-006 | 数据库与备份 | 业务数据只存单个 Cloudflare D1，不分库、不使用 KV、Durable Objects 或 Queues；灾备允许独立 Workflow 将完整 SQL 写入私有 R2，不把 R2 用作业务数据库 |
| ADR-007 | 数据访问 | Drizzle ORM 负责类型化普通 CRUD；事务关键路径允许直接使用 D1 prepared statement 与 `batch()` |
| ADR-008 | 数据迁移 | Drizzle schema 是类型来源，提交并人工审查生成的 SQL migration；生产环境只运行已提交 migration |
| ADR-009 | 身份认证 | 用户名和密码 + D1 持久会话；浏览器 Cookie 保存随机令牌，D1 只存令牌哈希 |
| ADR-010 | 权限 | 服务端模块级 RBAC；查看/编辑/归档；合同敏感字段另设开关；通知生成、列表与未读计数服从目标模块查看权限，负责人身份不越权；永久删除仅管理员 |
| ADR-011 | 删除策略 | 主业务数据归档，关系表按明确外键策略处理；关键业务记录禁止无痕删除 |
| ADR-012 | 时间 | 时间点存 UTC ISO 8601；业务日期和定时规则按 Asia/Shanghai |
| ADR-013 | 定时任务 | 业务通知由同一 CRM Worker 的 `scheduled()` 每日执行；D1 灾备由独立备份 Worker 的 Cron Trigger 创建 Cloudflare Workflow 实例；所有任务幂等 |
| ADR-014 | API 兼容 | V1 路径固定 `/api/v1`；破坏性修改通过新版本路径或明确迁移完成 |
| ADR-015 | 交付流程 | 设计基线 → 切片任务包 → 编码 AI 实施 → Codex 评审 → 验收后合入 |
| ADR-016 | 供应链模块划分与权限体系 | 新增 `procurement`、`inventory`、`delivery`、`supply_cost` 4 个独立权限模块；普通账号默认拒绝，管理员默认全权；冲销/盘点/报废等高风险动作仅管理员可执行；`supply_cost:view` 作为采购价格、汇率与成本数据防反推的唯一读取门槛 |
| ADR-017 | 稳定实物身份与批次双轨制 | 序列号商品采用 `inventory_item`（一台一档，全生命周期唯一），数量商品采用 `inventory_batch`；不建物理仓库主数据，通过归属、保管、用途、品质四维正交管理；所有库存变动由不可变 `inventory_movement` 流水驱动 |
| ADR-018 | 采购与分批收货模型 | 采购单支持一单一商多明细，关联物流批次（境内/跨境 ETA）；支持分批收货与厂家直发；采购收货独立入库，不再要求维护采购分配与转现货锁定 |
| ADR-019 | 交付单作为履约唯一事实源 | 以 `delivery_order` 及明细替代旧 `contract_shipment`；发货围绕合同产品明细与合同设备序列号完成，新建保存即已发货（`shipped`），原子写入发货日期、推进设备状态与记录审计；不再消耗供应占用；旧发货写接口废除，读口径全站统一从交付事实派生 |
| ADR-020 | 受控货币与大数定点整数折算 | 币种采用 ISO 4217 受控字典（默认 `CNY`），汇率采用 `10^8` 定点整数存储；折算基于 `BigInt` 安全运算，完全杜绝 JavaScript 浮点精度误差 |
| ADR-021 | 可追溯成本与多版本分摊机制 | 采购原价与附加费用解耦记录；公共费用按采购额比例结合最大余数法定额分摊至分；成本经“待补/暂估/已确认”流转，晚到费用追加生成新版本，保留原始确认历史 |

任何编码实现若要改变以上决策，必须先提交“设计变更请求”，由架构设计方修改本文后才能实施。

## 3. 系统上下文

```mermaid
flowchart LR
    U[瑞顶内部用户] -->|HTTPS| CF[Cloudflare Worker]
    CF --> SPA[Vue SPA 静态资产]
    CF --> API[Hono /api/v1]
    API --> D1[(Cloudflare D1)]
    CRON[Cloudflare Cron Trigger] --> CF
    BACKUP_CRON[独立备份 Cron Trigger] --> BACKUP
    BACKUP[独立备份 Workflow] -->|D1 REST Export| D1
    BACKUP --> R2[(私有 R2：完整 SQL，180 天)]
    DEV[编码与运维人员] -->|Git push| GH[GitHub 私密仓库]
    DEV -->|wrangler deploy / migrations| CF
```

系统没有公开注册、客户门户或第三方业务集成。除 Cloudflare 和 GitHub 外，不依赖长期在线的外部服务。备份 Workflow 没有公开业务路由，主 CRM Worker 不绑定备份 R2。

## 4. 部署拓扑

### 4.1 单 Worker 部署

```text
请求
├─ /api/*  ───────────────→ Worker 脚本 → Hono → D1
├─ 已存在的静态文件 ─────→ Workers Static Assets
└─ 其他前端路由 ─────────→ SPA index.html
```

Wrangler 的目标配置原则：

```jsonc
{
  "$schema": "./node_modules/wrangler/config-schema.json",
  "name": "ruiding-crm",
  "main": "api/src/index.ts",
  "compatibility_date": "2026-08-24",
  "assets": {
    "directory": "./web/dist",
    "binding": "ASSETS",
    "not_found_handling": "single-page-application",
    "run_worker_first": ["/api/*"]
  },
  "d1_databases": [
    {
      "binding": "DB",
      "database_name": "ruiding-crm-prod",
      "database_id": "<由部署环境填写>",
      "migrations_dir": "migrations"
    }
  ],
  "triggers": {
    "crons": ["0 23 * * *"]
  },
  "observability": {
    "enabled": true
  }
}
```

Cloudflare Static Assets 支持为 `/api/*` 单独配置 Worker-first，并为其他未知路径返回 SPA 入口；不应设置全局 `run_worker_first: true`，避免每个静态资源请求都调用 Worker。[官方 SPA 路由说明](https://developers.cloudflare.com/workers/static-assets/routing/single-page-application/)

### 4.2 环境

| 环境 | 数据库 | 用途 | 数据要求 |
|---|---|---|---|
| local | Wrangler 本地 D1 | 日常开发和自动测试 | 仅测试数据 |
| preview | 独立远端 D1 | 部署前真实平台验收 | 脱敏样例数据 |
| production | 生产 D1 | 正式使用 | 公司业务数据 |

- Preview 与 production 必须使用不同 D1 database ID。
- 所有非继承 binding 在对应 Wrangler environment 中显式声明。
- `.dev.vars`、`.env*`、导出备份和本地 D1 文件必须被 `.gitignore` 排除。
- GitHub 仓库不得保存 Cloudflare API Token、会话令牌、初始化令牌或数据库导出文件。

### 4.3 独立灾备拓扑

- `ruiding-crm-backup` 与主 CRM Worker 分开部署，不承载用户请求。
- `ruiding-crm-backup` Worker 的普通 Cron Trigger 每天北京时间 02:30 创建 `ruiding-crm-d1-backup` Workflow 实例，调用 D1 REST Export 生成包含 schema 与全部数据的 SQL。采用该两段式触发是为了兼容 Workers Free；Workflow binding 的直接 `schedules` 触发要求 Workers Paid。
- SQL 使用带日期、时间和 D1 bookmark 的不可覆盖对象键写入私有 `example-crm-backups` R2 桶。
- R2 不开放 `r2.dev` 或自定义公开域名，生命周期规则在 180 天后删除日备份。
- D1 REST Token 只作为 `D1_REST_API_TOKEN` Worker secret 保存，不写入配置、日志、D1、R2 或 Git。
- D1 导出期间数据库可能短暂不可查询，因此只在低峰期运行；失败由 Workflow 重试并保留可观测状态。
- Time Travel 提供近期整库时间点恢复；R2 SQL 用于超出 Time Travel 窗口、独立恢复演练和选择性数据补回。生产恢复不得由网页直接触发。

## 5. 代码仓库结构

```text
ruiding-crm/
├─ api/
│  └─ src/
│     ├─ index.ts                 # fetch/scheduled 入口
│     ├─ app.ts                   # Hono app 组装
│     ├─ env.ts                   # Env 类型
│     ├─ middleware/              # request-id、认证、权限、Origin、错误处理
│     ├─ modules/
│     │  ├─ auth/
│     │  ├─ customer-map/
│     │  ├─ research/
│     │  ├─ opportunities/
│     │  ├─ work/
│     │  ├─ contracts/
│     │  ├─ assets/
│     │  ├─ service/
│     │  ├─ dashboard/
│     │  └─ system/
│     ├─ db/
│     │  ├─ schema/               # Drizzle table定义
│     │  ├─ repositories/         # 只负责数据库读写
│     │  └─ transaction/          # 合同号、组织合并等原子操作
│     ├─ jobs/                    # Cron 作业
│     └─ lib/                     # hash、time、pagination、errors
├─ web/
│  ├─ src/
│  │  ├─ app/
│  │  ├─ router/
│  │  ├─ layouts/
│  │  ├─ modules/                 # 与后端业务模块对齐
│  │  ├─ components/
│  │  ├─ api/                     # fetch client 和 Vue Query
│  │  ├─ stores/                  # auth/UI only
│  │  └─ styles/
│  └─ public/_headers
├─ shared/
│  └─ src/
│     ├─ schemas/                 # Zod DTO
│     ├─ enums/
│     ├─ permissions/
│     └─ api-contract/
├─ migrations/                    # 只增不改的 SQL migration
├─ tests/
│  ├─ integration/
│  ├─ e2e/
│  └─ fixtures/
├─ docs/
│  ├─ architecture/
│  ├─ implementation/
│  └─ superpowers/specs/
├─ wrangler.jsonc
├─ drizzle.config.ts
├─ package.json
└─ pnpm-workspace.yaml
```

包管理器统一使用 pnpm。编码 AI 不得建立第二套后端入口、第二个数据库客户端或绕过 `shared/` 复制业务枚举。

## 6. 后端分层

每个业务模块遵循：

```text
route → validator/DTO → service → repository → D1
                           ├→ audit service
                           └→ notification/task service
```

### 6.1 Route

- 负责路径、HTTP 方法、解析输入和返回响应。
- 不写 SQL，不实现跨实体业务规则。
- 使用统一认证、权限和错误处理中间件。

### 6.2 Service

- 实现状态机、金额校验、阶段联动和归档规则。
- 显式接收当前用户和当前 UTC 时间，方便测试。
- 跨表写入必须调用命名清楚的事务函数。

### 6.3 Repository

- 封装 Drizzle/D1 查询。
- 默认排除 `archived_at IS NOT NULL`，管理端归档查询必须显式启用。
- 列表查询必须分页，不允许无上限返回活动、审计、通知等增长型表。
- 禁止在循环内逐条查询关联记录；使用 JOIN、聚合或 batch。

### 6.4 Transaction

2026-10-15 操作记录增量：按[执行交接](../implementation/2026-10-15-audit-log-execution-handoff.md)整改所有业务写入口及自动效果。领域服务产生实际安全差异，统一事务工具清洗及记录操作来源；不得以 HTTP 请求体复制替代落库事实。主动作和同库配套效果同批提交，确需分阶段的任务保留父操作和各阶段真实结果。审计 JSON 元数据定义统一维护于 shared，详情及关联查询保留管理员和领域权限，不返回敏感原始 JSON。

撤销遵循真实依赖倒序：每次仅撤选定一步，所有未撤后续分支阻塞上游；合法撤销的历史及版本增长保留，已撤历史不继续视作有效依赖。首批仅支持管理员从来源完成日志将未归档新合同 completed→performing，保留其他事实及原说明；不建设任意字段恢复引擎，不开放其他状态机。

以下操作必须原子完成：

- 合同号/售后编号递增并插入主记录。
- 合同签署状态变更、校验结果和审计日志。
- 回款登记/冲正与审计。
- 组织、联系人或设备合并及关联迁移。
- 商机阶段变化、阶段历史和最近推进时间更新。
- 通知生成与幂等键登记。
- 现货实物/批次锁定与供应分配事件记录。
- 采购收货确认：生成实物或批次、在途分配自动转现货锁定、写不可变流水与审计。
- 交付发货确认：库存扣减、占用消耗、设备占位绑定、交付记录、资产状态流转与审计日志。
- 销售退回待检收货、解除设备绑定、恢复合同待交付需求与流水。
- 采购退货出库、扣减批次余额或实物状态变更与流水。
- 费用分摊多版本生成与精确分摊明细写入。

D1 的 `batch()` 会顺序、非并发地执行语句，任一语句失败时回滚整个 batch。[官方 D1 batch 文档](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch)

## 7. API 规范

### 7.1 路径与方法

- 根路径：`/api/v1`。
- 资源名使用复数 kebab-case，例如 `/organization-units`。
- `GET /resources`：列表；`POST /resources`：新建。
- `GET /resources/:id`：详情；`PATCH /resources/:id`：部分更新。
- 业务动作使用明确子路径，例如 `POST /contracts/:id/sign`、`POST /opportunities/:id/change-stage`。
- 归档与恢复使用 `POST /resources/:id/archive` 和 `POST /resources/:id/restore`，不伪装成普通字段修改。
- 永久删除仅提供管理员专用 `DELETE`，且只在设计允许的资源开放。

### 7.2 响应信封

成功详情：

```json
{"data": {"id": 1}, "requestId": "req_..."}
```

成功列表：

```json
{
  "data": [],
  "page": {"cursor": null, "nextCursor": null, "limit": 25},
  "requestId": "req_..."
}
```

失败：

```json
{
  "error": {
    "code": "CONTRACT_AMOUNT_MISMATCH",
    "message": "合同明细金额合计与合同总额不一致",
    "fields": {"amountCents": "..."}
  },
  "requestId": "req_..."
}
```

### 7.3 状态码

| 状态码 | 使用场景 |
|---:|---|
| 200 | 查询、修改和业务动作成功 |
| 201 | 新建成功 |
| 204 | 无响应体的成功操作 |
| 400 | JSON、分页或查询参数格式错误 |
| 401 | 未登录、会话过期或撤销 |
| 403 | 已登录但无模块权限 |
| 404 | 对象不存在或已归档且当前接口不包含归档数据 |
| 409 | 唯一冲突、状态冲突、版本冲突 |
| 422 | 业务校验不通过 |
| 429 | 登录限流或平台限流 |
| 500 | 未预期错误；响应不得泄露 SQL 和堆栈 |

### 7.4 分页和搜索

- 默认 `limit=25`，最大 `limit=100`。
- 增长型列表使用 cursor pagination，游标至少包含稳定排序字段和 `id`。
- 管理型小字典允许 offset pagination，但 API 外观仍统一返回 page 对象。
- 搜索词去除首尾空格，最大 100 字符；LIKE 中的 `%` 和 `_` 按字面值转义。
- 排序字段使用白名单映射，绝不直接拼接用户输入到 SQL。

### 7.5 并发更新

核心主表包含单调递增的 `row_version`。更新请求必须携带客户端最后看到的 `rowVersion`，不能只依赖毫秒时间戳。更新 SQL 使用：

```sql
UPDATE ...
SET ..., updated_at = ?, row_version = row_version + 1
WHERE id = ? AND row_version = ?;
```

受影响行为 0 时返回 `409 STALE_WRITE`，前端提示用户刷新后比较，不静默覆盖他人修改。

## 8. 身份认证与安全

### 8.1 初始化

- `/api/v1/setup/status` 只返回是否需要初始化，不返回账号数量等信息。
- `/api/v1/setup/admin` 仅在账号表为空时有效，并要求请求头中的一次性初始化令牌与 Cloudflare Secret `BOOTSTRAP_TOKEN` 匹配。
- 初始化成功后运维人员删除该 Secret；普通账号只能由管理员创建。

### 8.2 密码

- PBKDF2-SHA-256，用户独立 16 字节随机盐。
- 保存算法、迭代次数、盐和派生结果，不把参数写死在单一字段外。
- 迭代次数由部署前在 Worker 环境基准测试确定，目标是明显增加暴力破解成本但不超出运行时 CPU 预算。
- 密码长度 12–128 字符；不设置复杂字符组合规则，不记录明文。

### 8.3 会话

- 登录成功生成 32 字节随机令牌。
- Cookie 名 `__Host-rd_session`，属性：`Path=/; HttpOnly; Secure; SameSite=Lax`，不设置 Domain。
- D1 只存 `SHA-256(token)`；会话默认 7 天，活跃续期最多延长至登录后 30 天。
- 修改密码、停用账号和管理员重置密码时撤销该账号全部会话。
- 每次认证同时检查账号 `is_active=1`。
- 管理员创建账号或重置密码后设置 `must_change_password=1`；该用户登录后除查看本人信息、修改密码和退出外不能访问其他 API，修改成功后清零。

### 8.4 CSRF、Origin 与请求安全

- 所有 POST/PATCH/PUT/DELETE 校验 `Origin` 与允许的站点 Origin 完全一致。
- API 只接受 `Content-Type: application/json`，明确需要表单的接口另行设计。
- 响应设置 `Cache-Control: no-store`；静态资源按内容哈希长缓存，`index.html` 不长期缓存。
- 静态资产 `_headers` 至少设置 CSP、`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer` 和 `frame-ancestors 'none'`。

### 8.5 登录防护

- 使用 D1 `login_attempt` 记录账号规范名 + IP 哈希的短时失败次数。
- 同一账号或 IP 哈希在 15 分钟内连续失败 5 次后，后续请求返回 429，冷却 15 分钟。
- 日志和审计只保存加盐 IP 哈希，不保存完整 IP。
- 登录成功清理对应失败窗口并写登录审计。

## 9. 权限执行

请求链：

```text
request-id → 安全头/Origin → session → active account → module permission → route
```

- 管理员可以绕过模块权限，但不能绕过业务完整性校验和审计。
- `can_edit` 包含新建和修改；归档要求 `can_archive`。
- 合同与回款使用独立的 `contract`、`payment` 模块权限；合同额、实际合同额、合同甲方、回款状态还需通过合同字段开关。字段无权限时 API 必须脱敏，相关写入必须返回 403。
- 供应链新增 `procurement`、`inventory`、`delivery`、`supply_cost` 四个独立模块权限；现有普通账号默认全关闭，管理员默认全权。高风险冲销、盘盈盘亏和报废仅管理员可执行。
- `supply_cost:view` 是成本与采购金额数据的唯一读取门槛；无权限时字段不可见（而不是返回 0），且无权限者禁止通过数量与总金额组合反推单价。
- 后续经营利润页面同时要求 `contract:view`、`can_view_actual_contract_amount=1` 和 `supply_cost:view`。
- 活动/待办工作台由 `work` 模块控制；跳转到合同、设备、供应链等关联详情仍需对应模块查看权限。
- Dashboard API 按调用者权限裁剪各指标，不能先返回全部数据再由前端隐藏；首页“重点高校 / 研究所分布”归属 `customer_map`，回款预览归属 `payment`，供应链看板卡片归属对应供应链权限。
- 返回 403 时不得在错误信息中泄露无权限对象的具体字段。

## 10. D1 数据访问与一致性

- 所有外键显式声明；D1 默认执行外键约束，不需要也不允许在普通查询中关闭。[官方外键说明](https://developers.cloudflare.com/d1/sql-api/foreign-keys/)
- 主业务父记录使用 `ON DELETE RESTRICT`；纯关系表在父对象永久删除时可使用 `ON DELETE CASCADE`。
- SQLite 布尔值统一为 INTEGER 0/1，并带 CHECK。
- 枚举使用 TEXT + CHECK；共享枚举由 `shared/` 生成或测试其与 SQL 一致。
- 金额为非负 INTEGER 分；不得经过 JavaScript 浮点乘法后直接落库，比例运算先按整数规则舍入。
- 所有用户输入使用 bind 参数；动态排序、列名和 IN 条件由白名单构建。
- 大列表禁止 `SELECT *`，只选择页面需要字段。
- 索引以真实查询为依据；使用 `EXPLAIN QUERY PLAN` 验证，优先为活跃数据建立 partial index。[官方索引建议](https://developers.cloudflare.com/d1/best-practices/use-indexes/)
- 不启用 FTS5 V1：当前规模使用规范名和前缀/包含搜索足够，同时避免虚拟表给导出恢复增加复杂度。

## 11. 定时任务

Cloudflare Cron 使用 UTC，因此北京时间每日 07:00 配置为 `0 23 * * *`。[官方 Cron 文档](https://developers.cloudflare.com/workers/configuration/cron-triggers/)

`scheduled()` 只负责调度以下独立 job：

1. `warranty_expiry`：未来 30 天保修到期。
2. `payment_overdue`：合同最近一次有效发货已满 90 天（供应链切换后统一读取 `delivery_order` 有效发货事实），且合同累计有效到款仍低于实际合同额；无发货记录不提醒。
3. `task_due`：今日到期或已逾期待办。
4. `opportunity_stale`：达到当前阶段停滞阈值或缺少下一步。
5. `service_schedule`：次日售后预约。
6. `maintenance_cleanup`：清理过期会话和超过保留期的登录失败记录。
7. `maintenance_due`（2026-10-19 用户授权扩展）：扫描可选设备维护计划，按质保起始日、周期和已完成轮次计算日期；提前 30 天及逾期提醒当前合同负责人和管理员，按 asset 查看权限生成及展示。详见 [实施基线](../implementation/2026-10-19-asset-maintenance-plan.md)。

同日用户追加型号维护配置后，该任务先按真实产品 ID 为从无维护计划的存量设备分批初始化（每批 100 台），再运行原提醒计算；新设备在创建事务中立即带入。全部入口共用首次带入 SQL，不覆盖设备历史。型号配置、批量操作和权限边界见 [型号维护配置](../implementation/2026-10-19-product-maintenance-config.md)。

每个 job：

- 使用 `job_run(job_name, scheduled_for)` 唯一键保证同一计划时间只执行一次。
- 通知使用接收人 + 条件批次构成唯一 `dedup_key`。
- 单个对象失败不阻断其他对象，记录结构化错误；job 最终状态区分 success/partial/failed。
- 扫描按主键或到期日分页，每批不超过 200 条，避免一次调用读完整张表。
- 本地测试使用 Wrangler 提供的 scheduled 测试入口，不在生产环境自建公开 Cron 测试路由。

## 12. 前端架构

### 12.1 状态边界

- Vue Query：列表、详情、字典、Dashboard 等服务器状态。
- Pinia：当前账号、权限快照、导航折叠、用户界面偏好。
- URL query：可分享和可恢复的筛选、分页、排序。
- 表单局部状态：组件内部，不复制到 Pinia。

### 12.2 模块约束

- 每个模块拥有 routes、pages、components、queries、forms。
- 页面不能直接调用 `fetch`；统一走类型化 API client。
- 表格筛选写入 URL；返回列表时恢复筛选和滚动位置。
- 详情页中的时间轴使用统一组件和统一事件 DTO，不由各模块自行定义视觉格式。
- 金额输入使用元显示、分提交；格式化和舍入函数来自共享工具。
- 日期组件提交业务日期字符串，日期时间组件转换为 UTC。

### 12.3 错误体验

- 401：清理本地认证状态并跳转登录，保留原目标地址。
- 403：显示无权限页面，不当成 404。
- 409 STALE_WRITE：展示“服务端最新值”和“我的修改”，由用户决定重新编辑。
- 422：字段错误就近显示；跨字段业务错误显示在表单顶部。
- 500/网络错误：保留用户未提交表单内容并提供重试。

## 13. 可观测性

每个请求生成 `requestId`，响应头和 JSON 均返回。结构化日志包含：

- requestId、route、method、status、durationMs
- accountId（已登录时）
- D1 rows_read、rows_written（关键查询）
- jobName、scheduledFor、processed、created、resolved、failed（Cron）
- errorCode 和错误类别，不记录密码、Cookie、令牌、完整电话/邮箱或业务正文

生产环境启用 Workers Logs；初期可 100% 收集错误日志，成功请求按需要采样。告警至少覆盖：连续 5xx、Cron failed、D1 限额错误、登录异常峰值和迁移失败。[Workers Observability](https://developers.cloudflare.com/workers/observability/)

## 14. 构建、迁移与发布

### 14.1 必须命令

项目根目录统一提供：

```text
pnpm lint
pnpm typecheck
pnpm test
pnpm test:integration
pnpm test:e2e
pnpm build
pnpm db:migrate:local
pnpm db:migrate:preview
pnpm db:migrate:prod
pnpm deploy:preview
pnpm deploy:prod
```

编码 AI 不得要求操作者记忆散落的子目录命令。

### 14.2 发布顺序

1. 工作区干净，设计变更和 migration 已评审。
2. 本地运行 lint、typecheck、unit、integration、build。
3. 对 Preview D1 应用 migration。
4. 部署 preview，运行 E2E 和切片验收。
5. 获取生产 D1 Time Travel 当前 bookmark 并记录部署日志。
6. 对 production 应用同一组 migration。
7. 部署 Worker production。
8. 执行登录、核心读写和 Cron 冒烟测试。
9. 观察日志；失败时优先回滚 Worker。数据库需要恢复时必须先评估部署后的合法新数据，不能机械覆盖。

D1 migration 文件一旦在任何共享环境应用，就禁止修改或重新编号；后续修正创建新 migration。[D1 migrations 官方说明](https://developers.cloudflare.com/d1/reference/migrations/)

## 15. 测试金字塔与验收门禁

| 层级 | 目标 | 门禁 |
|---|---|---|
| 单元测试 | 枚举、状态机、金额、时间、权限纯逻辑 | 全部通过 |
| D1 集成测试 | 外键、索引、事务、仓储和 API | 全部通过 |
| E2E 冒烟 | 关键用户旅程 | 全部通过 |
| 人工验收 | 业务可用性和信息表达 | 验收人签字确认 |

每个切片的 Definition of Done：

- 设计范围内功能全部实现，无未批准偏差。
- migration 可在空库和前一版本数据库上成功运行。
- 权限至少覆盖管理员、有权限普通用户、无权限普通用户。
- 列表具备分页、加载、空态、错误态。
- 关键写操作具备审计和并发冲突处理。
- 自动测试通过，Preview 环境人工验收通过。
- 文档、API 契约和实现保持一致。

## 16. 设计变更流程

编码 AI 遇到以下情况必须停止相关实现并提交问题，不得自行决定：

- 需要新增/删除表或改变外键。
- 需要改变商机、合同、回款、设备或售后状态机。
- 需要降低权限、审计、归档或金额校验要求。
- API 契约无法实现或需要破坏性修改。
- Cloudflare 平台限制与设计冲突。
- 验收标准互相矛盾。

变更记录必须说明：背景、现有规则、建议、影响的表/API/页面/测试、数据迁移方案。架构设计方更新基线后，编码工作才能继续。


## 2026-10-13 产品选择与核对设计修订

用户明确采纳规格/配置区分并授权实施。产品身份为品牌、型号、规格三项；既有两项唯一索引由新增 0032 migration 替换。产品选择统一使用后台全库搜索及结果分页，不对首批候选做全库假设。创建与身份编辑共用后台相似候选检查，暂停保存后可以选择已有，或填写说明和不同规格坚持创建；候选与输入变化使核对失效，版本及审计守卫与写入原子执行。沿用现有 system:edit 权限和产品 ID 的合同/库存关联，序列号库存按 productId 分组避免配置混合。未引入自动品牌归一、模糊库存匹配或自动别名映射。

## 2026-10-26 增补：更新提示与私有反馈

用户授权执行详细计划（docs/implementation/2026-10-26-release-notes-feedback-plan.md）。沿用 route → validator → service → repository → D1，新增 system_release_read、system_feedback（物理基线及0038迁移）。发布清单仅API代码保存，部署AI按目标环境实际变化在构建前编写，随Worker生效；复用现有模块、管理员默认全权和合同字段权限，在服务端统一裁剪内容/版本/数量，已读按账号独立。反馈只限本人/管理员，处理需管理员及乐观锁，写入与安全审计同批事务。安全诊断仅浏览器内存15条，经用户勾选随提交上传，不记录输入、URL、错误正文或堆栈；既有维护任务有界清除90天前诊断。系统设置全员入口新增两页，不增加角色、权限模块、通知类型或第三方服务。Preview与生产随各自代码和数据库自然隔离。

同日展示增补：用户要求每条更新有标题、展开后看详情，并作为后续固定格式。清单与公开 DTO 的条目增加必填 `title`，`content` 继续承载纯文本详情；服务端完成原有权限过滤后才输出标题与正文。更新弹窗和历史页共用 `ReleaseNotesPanel`，用原生 details/summary 默认收起；不改变按版本确认已读，也不新增数据库字段或兼容回退。


## 2026-10-31 售后基础资料权限补充

依据用户当日明确授权：保持 customer_map 权限配置不变，service:edit 可通过售后专用接口查询联系人/外部机构基础候选、新增联系人/机构，供售后录入选用。不得据此访问客户管理详情、列表、编辑、归档、合并等接口。新增沿用原有资料校验与事务审计；不新增角色、权限枚举或业务表。实施与验收见 docs/implementation/2026-10-31-service-reference-permissions.md。


## 2026-11-04 增补：每日公开信息获客（原云端方案，执行方式已被下节替代）

依用户明确任务增加独立研究候选域。入口 `/acquisition`，沿用opportunity/research查看权限；管理员手动触发及每日开关。类型化客户端→会话/权限/共享校验→AcquisitionService→Repository/D1与原子审计→Cloudflare AcquisitionWorkflow；原每日Cron与手动使用同一start调用链。执行Agent与独立复核上下文分别运行，程序核实际工具轨迹/方向覆盖和关键原文读取，结果只进入候选，不调用正式客户/商机创建。

模型、搜索和附件能力独立配置：支持OpenAI Responses；按用户后续DeepSeek计划加入DeepSeek Responses与DeepSeek/Tavily搜索适配，附件采用项目自带的只读公开文件服务（或OpenAI文件工具）。资源v2.4在api模块内打包并保存来源哈希，运行不依赖D盘交付目录。详细接口、表结构、限制及真实验证缺口见 `docs/implementation/2026-11-04-public-acquisition.md`；缺账号配置时诚实记录失败，不把mock测试计为真实研究。

### 同日用户决定：本机研究后手动上传

用户明确要求将研究放在自己电脑，完成后上传CRM。当前调用链改为下载研究资料包（GET /api/v1/acquisition/research-pack）→本机实际搜索/附件读取/独立复核→确认上传JSON（POST /api/v1/acquisition/uploads）→共享格式与证据校验→同一候选合并规则→Repository/D1整批事务及实际上传账号审计。只读查询和原查看范围不变，下载/上传沿用管理员要求；不增加认证方式或外部写入令牌。

删除原云端启动/每日开关接口、AcquisitionWorkflow、模型/搜索provider、独立附件服务及对应Worker配置。业务通知的既有Cron和独立灾备不变。上传只核记录一致性，不重新联网、不得计入云端真实研究验收；同请求号同内容重复上传返回原结果，不同内容冲突拒绝。详见 `docs/implementation/2026-11-04-local-acquisition-upload.md`。


同日用户补充：研究资料只需首次下载。资料包应一次包含完整123项产品和33用途目录，所选3—6组仅为首次建议批次；以后在本机读取上轮结果、候选/待核与覆盖进度接续，新一轮本机生成新研究编号，失败重传保留原编号。仅在资料/格式更新、换机、本地前态丢失或需要同步CRM其他改动时重新下载，不把每天下载设为研究或上传前置条件。

2026-11-04 同日最新要求取代起步组数安排：不限制起步组数，六批新增数据可一起上传。移除页面选择及下载groupCount参数，资料包与模板直接列全33组，上传按实际范围允许1～33组。原事实证据/独立复核及事务校验保留；阶段值定义集中于共享格式，下载JSON Schema与服务端使用同一规则。排查及验证见 `docs/implementation/2026-11-04-acquisition-upload-diagnosis.md`，本地源码变更不表示已发布。

同日用户采纳覆盖检查调整：不再单独强制product搜索、逐组两全国入口或额外复核搜索。五个业务方向仍需实际查询与必要调整，相关组可显式引用同一真实查询，原文及独立读取可按同一URL共用；事实、表格、身份/轮次、权限及事务边界不变。上传和只读运行详情共用assessReport，返回按组整理的中文缺口；旧运行error/状态和已存事实不回写。详见 `docs/implementation/2026-11-04-acquisition-coverage.md`。

### 2026-11-04 同日用户采用方案A：后续获客字段统一补齐

用户明确只完善后续搜索、上传与展示，不补查、改写或重传既有结果。候选JSON可选增加region（目标客户/项目地省市）、contacts（公开工作联系信息及机构角色）、suppliers（中标/供货/渠道方及范围、成交总额/设备单价）、keySpecs（原文核心参数短摘），均附evidenceIds，复用原文、独立读取、编号映射及追加历史，后续缺失不清除已核内容；预算/阶段/发布日期继续使用facts。复用现有payload_json，不新增表、migration、状态机或权限。同步当前资源说明、代码生成JSON Schema、下载能力包、唯一共享skill及内置/本地模板；冻结v2.4原方法不改。列表按阶段与事项、客户与地区、项目、产品与指标、预算、时效组合，原文链接及新发现/有变化保留，联系及供货信息在详情。旧priority改为可选输入，不采用其分类或新增算法、操作列、跟进状态。说明与验证见docs/implementation/2026-11-04-acquisition-fields-plan-a.md。

### 2026-11-05 增补：本机商机分级与多维标签

不引入评分、服务端配置表或新的写接口。共享候选Schema接收经原文和独立复核支持的结构化预算万元数、截止日期、产品匹配度与限国产排除依据；上传继续走原权限、证据校验、编号映射、乐观锁和整批审计链。前端读取当前范围的全部分页候选后，在浏览器按账号独立的 `localStorage` 配置计算阶段、金额、匹配、触达和硬排除标签，再执行综合定位、筛选及前端分页；服务端总数和项目数口径不变。个人配置只含阈值、定位条件、显示名称、颜色和行动指南，不含认证信息或业务事实。已截标按当前日期实时计算；终止、已截标及经证据确认的限国产限制始终优先于自定义定位，不能被用户规则绕过。


### 2026-11-05 获客本地与上传共用纯校验

按用户授权，将原AcquisitionService中的时间、组集合、引用、证据、独立读取及组内身份重复检查提到模块内validation.ts，由上传服务和scripts/validate-acquisition-upload.ts共用；Python汇总只通过该命令的stdin提交待校验JSON，删除自写简化规则。上传前检查在数据库写入前完成；数据库前态、幂等、并发和事务仍在service/repository。

公开参考URL统一允许HTTP/HTTPS并禁用危险协议、账号密码；资料链接不触发服务端抓取。正文与实际表格均可支持已读取并独立复核的事实，删除按字段名强制tablesRead的旧门槛，保留该字段如实记录。找不到具体原文时保留尽可能具体的真实待核入口，不新增路径长短/首页的业务拒收分支。无新表、migration、状态机、权限或依赖。


### 2026-11-05 用户授权：Codex和Antigravity本机获客MCP

用户明确要求开发获客MCP并配置两个客户端，允许通过CRM接口上传。实现采用本地stdio MCP，共用一个程序和Windows当前用户DPAPI加密凭据。正常管理员会话通过获客页一次确认签发限定凭据；复用现有session表、7天有效期和账号/会话撤销机制，无新增表、外键或状态机。专用前缀令牌不论Bearer或Cookie传递，服务端均仅准许POST获客上传、GET按研究编号查回和GET研究资料；每次仍检查有效账号、管理员权限及原上传校验/审计/事务。专用令牌不能签发新令牌、访问其他业务接口或成为普通浏览器会话。普通Cookie登录、来源保护、管理员要求不放松，不保存/读取浏览器密码或Cookie。默认Preview，生产本轮不部署。工具仅接收允许研究目录内的JSON路径或研究UUID，不提供任意SQL、URL、请求或凭据读取工具。超时先查回、原样重试，结果不确定明确说明；Cloudflare仅作异常排查。

### 2026-11-07 获客 MCP 长期授权与接入入口

2026-11-08 去重增补：本地汇总对照最近一轮完整成果，提醒沿用轮次。网页和获客 MCP 可调用管理员只读上传检查 `POST /api/v1/acquisition/uploads/check`；检查与正式上传使用同一候选归并逻辑。需要核对的条目给出旧编号和原因，正式上传仍遵循整批校验、并发保护和事务审计。列表按统一线索分页，原文支持的重招仍独立保存版本，历史在同一详情查看。

按用户要求，Preview 新签发的获客 MCP 授权不再自动到期。沿用现有 session 表和鉴权，用保留日期表示长期有效；旧授权保留原期限，重新连接一次即可换新。普通网页登录期限、管理员校验、用途限制、会话撤销和加密存储均沿用现有规则。获客页为管理员提供常驻「连接 MCP」入口，支持同一 Windows 用户下运行的 stdio Agent。没有新增远程 MCP 服务。
