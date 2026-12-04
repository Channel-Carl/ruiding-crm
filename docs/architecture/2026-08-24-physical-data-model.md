# 瑞顶科研仪器 CRM：物理数据库设计

## 2026-11-06 增补：库存重点获客清单（用户采纳简化方案）

复用 `system_setting` 的 `inventory.backlog.focus` 键，JSON保存组织共用库龄/金额门槛、版本号及按productId人工纳入/取消选择。设置更新与审计原子提交，以旧JSON快照作并发守卫；无新表、外键、字段或Migration。逐台/逐批事实与原库存写规则保持不变，详情见 [实施基线](../implementation/2026-11-06-inventory-focus-list.md)。

## 2026-10-24 增补：合同状态操作撤销（用户明确采纳）

在既有 completed → performing 外，授权 performing → signed、cancelled → 作废前 draft/signed/performing、signed → draft 三项专用反向动作。沿用管理员、固定历史合同边界、来源/版本/幂等及原子审计；配套影响和有效后续检查见 [合同状态撤销实施基线](../implementation/2026-10-24-contract-status-undo.md)。不新增业务表、外键或状态枚举；新 migration 仅扩展撤销日志唯一索引。普通归档恢复不替代状态撤销，撤销签署取消/归档的配套记录不能单独恢复。

## 2026-10-09 增补：数量批次按实际入库日期 FIFO（用户明确要求）

`inventory_batch.inbound_date` 为必填业务日期：采购采用 `goods_receipt.receipt_date`，期初采用 `inventory_opening_balance.inbound_date`。旧批次由相应来源回填，缺失、日期无效或同批次存在不同入库日期时迁移拒绝执行，禁止以建档时间兜底。migration `0031_inventory_batch_inbound_date.sql` 保留原字段、余额、成本、占用、外键及自增序列，新增日期校验和 `(product_id, inbound_date, id)` 索引。新收货只允许同采购明细、同日、同成本的批次合并。实现和验收见 `docs/implementation/2026-10-09-inventory-fifo.md`。

## 2026-09-25 增补：合同毛利与月度经营费用（用户已批准）

2026-10-09 权限增补（用户明确要求）：migration `0030_monthly_profit_permissions.sql` 重建 `account_permission` 的模块 CHECK，增加 `monthly_profit`，保留所有旧权限和外键；新模块 `can_archive` 必须为 0，编辑仍要求查看。普通账号不回填授权，管理员默认全权。月报与月费用不再仅管理员使用，分别要求该模块查看/编辑；详见 `docs/implementation/2026-10-09-monthly-profit-permissions.md`。

本增补优先于下文旧成本模块描述。设计变更请求及验收范围见 `docs/implementation/2026-09-25-contract-margin-and-monthly-profit-design.md`。

- 合同毛利为 `actual_amount_cents` 减所属商品采购成本及进货费用，服务端动态计算；不新增毛利持久化字段，不改变应收依据。
- 出库实际来源加剩余有效库存分配确定商品归属；采购商品使用最新采购核算价，期初库存使用录入进货成本；缺来源、零成本或混合来源不输出完整毛利。
- 新增 `monthly_operating_expense`（migration 0029），`expense_month` TEXT 主键（`YYYY-MM`）；四个费用字段 `outbound_freight_cents/labor_cents/rent_cents/other_cents` 为可空非负安全整数分，NULL 待补、0 明确无费用；`remark` 可空；`status` 为 `draft/confirmed`，confirmed 必须四项金额齐全。
- 审计字段 `created_by_account_id/updated_by_account_id` 引用 account（ON DELETE RESTRICT）；`created_at/updated_at` TEXT，`row_version` INTEGER >=1。月份唯一，写入与审计同事务并校验版本，禁止隐式覆盖并发更新。
- 2026-10-13 用户修订：以 `contract_no` 的 `RDYYMMDDNNN` 年月（`20YY-MM`）归属整单毛利，每份已签订、履行中或已完成合同只计一次，不要求整单发货完成；取代此前按最后有效发货月归属规则。无商品明细或缺成本也列为待核对，草稿及取消合同排除。无新持久化字段或 migration。月费用确认不会冻结毛利，后补成本动态反映到编号归属月。
- 首版月报与月费用仅管理员可用；没有历史费用自动回填，没有生产迁移授权。

- 日期：2026-08-24（2026-09-12 扩充修订）
- 版本：v1.1（纳入进销存供应链扩展物理模型基线）
- 状态：实施基线（含 CRM V1 及进销存供应链第一阶段 migrations 0017～0023）
- 数据库：Cloudflare D1（SQLite 语义）
- 上游：`docs/superpowers/specs/2026-08-24-crm-design.md`
- 架构：`docs/architecture/2026-08-24-system-architecture.md`
- 供应链实施计划：`docs/implementation/2026-09-12-supply-chain-implementation-plan.md`

## 1. 本文权威范围

本文冻结 V1 及供应链扩展第一阶段（migrations 0017～0023）的物理表名、列名、类型、空值规则、外键、唯一约束和主要索引。Drizzle schema、SQL migration、DTO 和测试必须与本文一致。

若实现发现本文缺少字段或约束，必须提出设计变更，不得在 migration 中私自补表或改变字段语义。

## 2. 全局约定

### 2.1 类型

| 语义 | D1 类型 | 规则 |
|---|---|---|
| 主键/外键 | INTEGER | 主键 `INTEGER PRIMARY KEY AUTOINCREMENT`；外键 INTEGER |
| 布尔 | INTEGER | `NOT NULL CHECK(value IN (0,1))` |
| 金额 | INTEGER | 最小货币单位整数（人民币为分），`CHECK(value >= 0)`；冲正金额仍为正数，通过关联关系表达 |
| 数量 | INTEGER | `CHECK(value > 0)` |
| 非负数量/余额 | INTEGER | `CHECK(value >= 0)`，用于当前可用库存、历史核对履约基线等 |
| 货币代码 | TEXT | 受控可选字典，`NOT NULL CHECK(value IN ('CNY', 'USD', 'EUR', 'JPY', 'GBP', 'CHF', 'HKD', 'AUD', 'CAD', 'SGD'))`，默认 'CNY' |
| 汇率 | INTEGER | 定点大数，`CHECK(value > 0)`，以 `10^8` 为精度保存（1.0 = 100,000,000），使用 `BigInt` 整数计算 |
| 百分比 | INTEGER | 0–100 |
| 业务日期 | TEXT | `YYYY-MM-DD`，由 Zod 严格校验 |
| 时间点 | TEXT | UTC ISO 8601，例如 `2026-08-24T09:30:00.123Z` |
| 枚举 | TEXT | `NOT NULL` + `CHECK`；枚举集合与 `shared/` 测试一致 |
| JSON | TEXT | 仅 `system_setting.value_json` 和审计快照允许；写入前必须验证可序列化 |

### 2.2 通用列

可修改主表包含：

```text
id                  INTEGER PRIMARY KEY AUTOINCREMENT
row_version         INTEGER NOT NULL DEFAULT 1 CHECK(row_version >= 1)
created_at          TEXT NOT NULL
updated_at          TEXT NOT NULL
```

可归档主表另外包含：

```text
archived_at             TEXT NULL
archived_by_account_id  INTEGER NULL REFERENCES account(id) ON DELETE RESTRICT
```

- `created_at` 创建后不修改。
- 每次成功业务更新执行 `row_version = row_version + 1`。
- `updated_at` 由服务端写入，不依赖数据库触发器。
- 归档是一次业务更新，必须同时更新 `row_version`、`updated_at` 并写审计。

### 2.3 删除策略

- 主业务对象之间默认 `ON DELETE RESTRICT`。
- 纯多对多关系、阶段历史以外的临时关联可 `ON DELETE CASCADE`。
- 历史、合同、回款、设备、售后和审计不得因删除父对象被级联清除。
- `SET NULL` 只用于“保留历史但操作者/可选联系人已被永久删除”的引用。
- V1 API 不向普通用户暴露永久删除。

### 2.4 规范化字段

- `username_normalized`：Unicode NFKC、去首尾空格、小写。
- `normalized_name`：Unicode NFKC、去空白及常见中英文标点、小写；仅用于预警，不用于强制合并。
- `phone_normalized`：仅保留前导 `+` 和数字。
- `email_normalized`：去首尾空格并小写。
- `serial_no_normalized`：Unicode NFKC、去空白和连字符、大写。
- 规范化必须在 API service 中统一完成，禁止各页面自行实现。

## 3. 账号、权限与运行支撑

### 3.1 account

| 列 | 类型/约束 | 说明 |
|---|---|---|
| id | INTEGER PK AUTOINCREMENT | |
| username | TEXT NOT NULL | 登录显示值，1–64 字符 |
| username_normalized | TEXT NOT NULL UNIQUE | 规范化登录名 |
| password_algorithm | TEXT NOT NULL CHECK=`pbkdf2-sha256` | |
| password_iterations | INTEGER NOT NULL CHECK > 0 | |
| password_salt | TEXT NOT NULL | Base64url |
| password_hash | TEXT NOT NULL | Base64url |
| display_name | TEXT NOT NULL | 1–100 字符 |
| is_admin | INTEGER NOT NULL DEFAULT 0 CHECK 0/1 | |
| is_active | INTEGER NOT NULL DEFAULT 1 CHECK 0/1 | |
| must_change_password | INTEGER NOT NULL DEFAULT 0 CHECK 0/1 | 管理员创建/重置密码后为 1 |
| password_changed_at | TEXT NOT NULL | UTC |
| last_login_at | TEXT NULL | UTC |
| row_version | INTEGER NOT NULL DEFAULT 1 | |
| created_at、updated_at | TEXT NOT NULL | UTC |

索引：`idx_account_active(is_active, id)`。

### 3.2 account_permission

| 列 | 类型/约束 |
|---|---|
| account_id | INTEGER NOT NULL FK account RESTRICT |
| module | TEXT NOT NULL CHECK IN (`customer_map`,`research`,`opportunity`,`work`,`contract`,`payment`,`asset`,`service`,`dashboard`,`system`) |
| can_view | INTEGER NOT NULL DEFAULT 0 CHECK 0/1 |
| can_edit | INTEGER NOT NULL DEFAULT 0 CHECK 0/1 |
| can_archive | INTEGER NOT NULL DEFAULT 0 CHECK 0/1 |
| can_view_contract_amount | INTEGER NOT NULL DEFAULT 0 CHECK 0/1 |
| can_view_actual_contract_amount | INTEGER NOT NULL DEFAULT 0 CHECK 0/1 |
| can_view_contract_buyer | INTEGER NOT NULL DEFAULT 0 CHECK 0/1 |
| can_view_payment_status | INTEGER NOT NULL DEFAULT 0 CHECK 0/1 |
| updated_at | TEXT NOT NULL |
| updated_by_account_id | INTEGER NOT NULL FK account RESTRICT |

主键：`PRIMARY KEY(account_id, module)`。

业务约束：`can_edit=1` 或 `can_archive=1` 时必须同时 `can_view=1`；四个合同字段开关只能出现在 `module='contract' AND can_view=1` 的行；均由 DB CHECK 和 service 双重保证。`payment` 独立控制回款计划、到款记录和应收台账。

### 3.3 session

| 列 | 类型/约束 |
|---|---|
| id | INTEGER PK AUTOINCREMENT |
| account_id | INTEGER NOT NULL FK account CASCADE |
| token_hash | TEXT NOT NULL UNIQUE |
| expires_at | TEXT NOT NULL |
| absolute_expires_at | TEXT NOT NULL |
| revoked_at | TEXT NULL |
| revoke_reason | TEXT NULL |
| created_at | TEXT NOT NULL |
| last_seen_at | TEXT NOT NULL |

索引：

- `idx_session_account_active(account_id, revoked_at, expires_at)`。
- `idx_session_expiry(expires_at)`。

### 3.4 login_attempt

| 列 | 类型/约束 |
|---|---|
| id | INTEGER PK AUTOINCREMENT |
| username_normalized | TEXT NOT NULL |
| ip_hash | TEXT NOT NULL |
| succeeded | INTEGER NOT NULL CHECK 0/1 |
| attempted_at | TEXT NOT NULL |

索引：

- `idx_login_attempt_user_time(username_normalized, attempted_at DESC)`。
- `idx_login_attempt_ip_time(ip_hash, attempted_at DESC)`。

保留期：30 天；成功记录可在 7 天后清理。

### 3.5 system_setting

| 列 | 类型/约束 |
|---|---|
| key | TEXT PRIMARY KEY |
| value_json | TEXT NOT NULL CHECK json_valid(value_json) |
| description | TEXT NOT NULL |
| updated_by_account_id | INTEGER NOT NULL FK account RESTRICT |
| updated_at | TEXT NOT NULL |

允许 key 使用白名单，V1 至少包括：

- `opportunity.stale_days_by_stage`
- `notification.warranty_days`
- `notification.task_due_days`
- `security.session_days`
- `security.super_admin_account_id`
- `company.internal_organization_unit_id`

### 3.6 job_run

| 列 | 类型/约束 |
|---|---|
| id | INTEGER PK AUTOINCREMENT |
| job_name | TEXT NOT NULL |
| scheduled_for | TEXT NOT NULL |
| status | TEXT NOT NULL CHECK IN (`running`,`success`,`partial`,`failed`) |
| processed_count | INTEGER NOT NULL DEFAULT 0 CHECK >= 0 |
| created_count | INTEGER NOT NULL DEFAULT 0 CHECK >= 0 |
| resolved_count | INTEGER NOT NULL DEFAULT 0 CHECK >= 0 |
| failed_count | INTEGER NOT NULL DEFAULT 0 CHECK >= 0 |
| error_summary | TEXT NULL |
| started_at | TEXT NOT NULL |
| finished_at | TEXT NULL |

唯一：`UNIQUE(job_name, scheduled_for)`。

索引：`idx_job_run_started(started_at DESC)`。

## 4. 客户地图与联系人

### 4.1 organization_unit

| 列 | 类型/约束 |
|---|---|
| id | INTEGER PK AUTOINCREMENT |
| parent_id | INTEGER NULL FK organization_unit RESTRICT |
| type | TEXT NOT NULL CHECK IN (`university`,`research_institute`,`academy`,`college`,`department`,`laboratory`,`research_group`,`station`,`enterprise`,`government`,`other`) |
| name | TEXT NOT NULL |
| short_name | TEXT NULL |
| normalized_name | TEXT NOT NULL |
| province | TEXT NULL |
| city | TEXT NULL |
| address | TEXT NULL |
| website | TEXT NULL |
| importance | TEXT NOT NULL DEFAULT `normal` CHECK IN (`key`,`normal`,`low`) |
| is_internal | INTEGER NOT NULL DEFAULT 0 CHECK 0/1 |
| owner_account_id | INTEGER NULL FK account SET NULL |
| remark | TEXT NULL |
| row_version、created_at、updated_at | 通用列 |
| archived_at、archived_by_account_id | 归档列 |

业务约束：

- `parent_id != id`；更深层循环由 service 使用递归 CTE 检查。
- 内部节点不能位于客户节点之下。
- 归档父节点前必须处理所有未归档子节点。

索引：

- `idx_org_parent_active(parent_id, archived_at, name)`。
- `idx_org_normalized_active(normalized_name, archived_at)`。
- `idx_org_type_region_active(type, province, city, archived_at)`。
- `idx_org_owner_active(owner_account_id, archived_at)`。
- `idx_org_importance_active(importance, archived_at)` WHERE `archived_at IS NULL`。

### 4.2 organization_alias

| 列 | 类型/约束 |
|---|---|
| id | INTEGER PK AUTOINCREMENT |
| organization_unit_id | INTEGER NOT NULL FK organization_unit CASCADE |
| alias | TEXT NOT NULL |
| normalized_alias | TEXT NOT NULL |
| created_at | TEXT NOT NULL |

唯一：`UNIQUE(organization_unit_id, normalized_alias)`。

索引：`idx_org_alias_normalized(normalized_alias)`。

### 4.3 contact

| 列 | 类型/约束 |
|---|---|
| id | INTEGER PK AUTOINCREMENT |
| name | TEXT NOT NULL |
| title | TEXT NULL |
| phone | TEXT NULL |
| phone_normalized | TEXT NULL |
| email | TEXT NULL |
| email_normalized | TEXT NULL |
| wechat | TEXT NULL |
| office_address | TEXT NULL |
| profile_summary | TEXT NULL |
| owner_account_id | INTEGER NULL FK account SET NULL |
| last_contact_at | TEXT NULL |
| remark | TEXT NULL |
| row_version、created_at、updated_at | 通用列 |
| archived_at、archived_by_account_id | 归档列 |

索引：

- `idx_contact_name_active(name, archived_at)`。
- `idx_contact_phone_active(phone_normalized, archived_at)` WHERE `phone_normalized IS NOT NULL`。
- `idx_contact_email_active(email_normalized, archived_at)` WHERE `email_normalized IS NOT NULL`。
- `idx_contact_owner_last(owner_account_id, last_contact_at, archived_at)`。

手机号、邮箱和微信只做重复预警，不设唯一约束。

### 4.4 contact_affiliation

| 列 | 类型/约束 |
|---|---|
| id | INTEGER PK AUTOINCREMENT |
| contact_id | INTEGER NOT NULL FK contact RESTRICT |
| organization_unit_id | INTEGER NOT NULL FK organization_unit RESTRICT |
| position | TEXT NULL |
| is_primary | INTEGER NOT NULL DEFAULT 0 CHECK 0/1 |
| start_date | TEXT NULL |
| end_date | TEXT NULL |
| created_at、updated_at | TEXT NOT NULL |

约束：`end_date IS NULL OR start_date IS NULL OR end_date >= start_date`。

唯一/索引：

- `UNIQUE(contact_id, organization_unit_id, start_date)`。
- Partial UNIQUE `uq_contact_current_primary(contact_id) WHERE is_primary=1 AND end_date IS NULL`。
- `idx_affiliation_org_current(organization_unit_id, end_date, contact_id)`。
- `idx_affiliation_contact_current(contact_id, end_date)`。

### 4.5 entity_merge_map

| 列 | 类型/约束 |
|---|---|
| id | INTEGER PK AUTOINCREMENT |
| entity_type | TEXT NOT NULL CHECK IN (`organization_unit`,`contact`,`asset`) |
| source_id | INTEGER NOT NULL |
| target_id | INTEGER NOT NULL |
| reason | TEXT NOT NULL |
| merged_by_account_id | INTEGER NOT NULL FK account RESTRICT |
| merged_at | TEXT NOT NULL |

唯一：`UNIQUE(entity_type, source_id)`。

弱引用原因：三种实体共享映射表；service 必须验证 source/target 存在、类型一致且不能形成合并链循环。

## 5. 研究方向、科研项目与采购需求

### 5.1 research_topic

| 列 | 类型/约束 |
|---|---|
| id | INTEGER PK AUTOINCREMENT |
| parent_id | INTEGER NULL FK research_topic RESTRICT |
| name | TEXT NOT NULL |
| normalized_name | TEXT NOT NULL UNIQUE |
| is_active | INTEGER NOT NULL DEFAULT 1 CHECK 0/1 |
| sort_order | INTEGER NOT NULL DEFAULT 0 |
| row_version、created_at、updated_at | 通用列 |

索引：`idx_topic_parent_active(parent_id, is_active, sort_order, name)`。

### 5.2 研究方向关系表

以下四张表结构相同，均使用复合主键：

| 表 | 左侧 FK | 删除规则 |
|---|---|---|
| organization_topic | organization_unit_id | 双侧 CASCADE |
| contact_topic | contact_id | 双侧 CASCADE |
| research_project_topic | research_project_id | 双侧 CASCADE |
| procurement_need_topic | procurement_need_id | 双侧 CASCADE |

共同列：左侧实体 ID、`research_topic_id`、`created_at`、`created_by_account_id`。主键为 `(左侧ID, research_topic_id)`，并为 `research_topic_id` 建反向索引。

### 5.3 research_project

| 列 | 类型/约束 |
|---|---|
| id | INTEGER PK AUTOINCREMENT |
| organization_unit_id | INTEGER NOT NULL FK organization_unit RESTRICT |
| leader_contact_id | INTEGER NULL FK contact SET NULL |
| name | TEXT NOT NULL |
| project_type | TEXT NOT NULL CHECK IN (`fund`,`key_laboratory`,`platform`,`research`,`other`) |
| funding_source | TEXT NULL |
| project_code | TEXT NULL |
| status | TEXT NOT NULL CHECK IN (`planning`,`applying`,`approved`,`active`,`completed`,`cancelled`) |
| budget_cents | INTEGER NULL CHECK >= 0 |
| start_date | TEXT NULL |
| end_date | TEXT NULL |
| owner_account_id | INTEGER NOT NULL FK account RESTRICT |
| description | TEXT NULL |
| row_version、created_at、updated_at | 通用列 |
| archived_at、archived_by_account_id | 归档列 |

约束：`end_date IS NULL OR start_date IS NULL OR end_date >= start_date`。

索引：

- `idx_project_org_active(organization_unit_id, status, archived_at)`。
- `idx_project_owner_status(owner_account_id, status, archived_at)`。
- `idx_project_code(project_code)` WHERE `project_code IS NOT NULL`。

### 5.4 procurement_need

| 列 | 类型/约束 |
|---|---|---|
| id | INTEGER PK AUTOINCREMENT |
| research_project_id | INTEGER NULL FK research_project RESTRICT |
| organization_unit_id | INTEGER NOT NULL FK organization_unit RESTRICT |
| primary_contact_id | INTEGER NULL FK contact SET NULL |
| title | TEXT NOT NULL |
| research_purpose | TEXT NULL |
| technical_requirements | TEXT NULL |
| budget_source | TEXT NULL |
| budget_status | TEXT NOT NULL DEFAULT `unknown` CHECK IN (`unknown`,`applying`,`pending`,`approved`,`available`,`insufficient`,`cancelled`) |
| budget_cents | INTEGER NULL CHECK >= 0 |
| budget_expected_date | TEXT NULL |
| expected_purchase_date | TEXT NULL |
| procurement_method | TEXT NOT NULL DEFAULT `undecided` CHECK IN (`undecided`,`direct`,`inquiry`,`competitive`,`tender`,`other`) |
| status | TEXT NOT NULL DEFAULT `identified` CHECK IN (`identified`,`validating`,`active`,`fulfilled`,`cancelled`) |
| fulfillment_result | TEXT NULL CHECK IN (`our_win`,`competitor_win`,`no_purchase`,`other`) |
| fulfilled_date | TEXT NULL |
| current_blocker | TEXT NULL |
| owner_account_id | INTEGER NOT NULL FK account RESTRICT |
| row_version、created_at、updated_at | 通用列 |
| archived_at、archived_by_account_id | 归档列 |

状态 CHECK：

- `status='fulfilled'` 时 `fulfillment_result` 和 `fulfilled_date` 必填。
- 非 fulfilled 时二者必须为空。

索引：

- `idx_need_org_status(organization_unit_id, status, archived_at)`。
- `idx_need_owner_status(owner_account_id, status, archived_at)`。
- `idx_need_budget_purchase(budget_status, expected_purchase_date, archived_at)`。
- Partial `idx_need_active_purchase(expected_purchase_date, owner_account_id) WHERE archived_at IS NULL AND status IN ('identified','validating','active')`。

## 6. 产品与销售机会

### 6.1 product

| 列 | 类型/约束 |
|---|---|
| id | INTEGER PK AUTOINCREMENT |
| brand | TEXT NOT NULL |
| brand_normalized | TEXT NOT NULL |
| model | TEXT NOT NULL |
| model_normalized | TEXT NOT NULL |
| name | TEXT NOT NULL |
| category | TEXT NOT NULL |
| description | TEXT NULL |
| is_active | INTEGER NOT NULL DEFAULT 1 CHECK 0/1 |
| row_version、created_at、updated_at | 通用列 |

2026-10-13 用户明确采纳并授权：产品增加 `specification TEXT NOT NULL DEFAULT ''`（规格/配置）及 `specification_normalized TEXT NOT NULL DEFAULT ''`，沿用 normalizeProductPart 标准化。旧产品规格为空，ID、关联及其他字段不变。

唯一：`UNIQUE(brand_normalized, model_normalized, specification_normalized)`，由新增 migration `0032_product_specification.sql` 替换旧独立索引。相同/相似产品先暂停保存核对；使用人可选择已有或填写说明及不同规格坚持创建，后台重新核查候选与版本并记录审计。三项完全一致时必须选择已有或填写不同规格，不建立无法区分的重复身份。用户授权及验收见 `docs/implementation/2026-10-13-product-duplicate-prevention-research.md`。

索引：`idx_product_active_category(is_active, category, brand, model)`。

### 6.2 opportunity

| 列 | 类型/约束 |
|---|---|---|
| id | INTEGER PK AUTOINCREMENT |
| previous_opportunity_id | INTEGER NULL FK opportunity RESTRICT |
| procurement_need_id | INTEGER NULL FK procurement_need RESTRICT |
| organization_unit_id | INTEGER NOT NULL FK organization_unit RESTRICT |
| title | TEXT NOT NULL |
| owner_account_id | INTEGER NOT NULL FK account RESTRICT |
| status | TEXT NOT NULL DEFAULT `open` CHECK IN (`open`,`on_hold`,`won`,`lost`) |
| stage | TEXT NOT NULL DEFAULT `lead` CHECK IN (`lead`,`need_confirmed`,`project_formed`,`budget_confirmed`,`solution_proposed`,`spec_aligned`,`procurement`,`commercial`) |
| amount_cents | INTEGER NOT NULL DEFAULT 0 CHECK >= 0 |
| amount_override_reason | TEXT NULL |
| expected_close_date | TEXT NULL |
| win_probability | INTEGER NOT NULL CHECK BETWEEN 0 AND 100 |
| probability_override_reason | TEXT NULL |
| parameter_influence | TEXT NOT NULL DEFAULT `none` CHECK IN (`none`,`discussing`,`partially_adopted`,`strongly_aligned`,`confirmed`) |
| current_blocker | TEXT NULL |
| next_action_summary | TEXT NULL |
| next_action_due_date | TEXT NULL |
| last_meaningful_activity_at | TEXT NULL |
| won_date | TEXT NULL |
| lost_date | TEXT NULL |
| lost_reason | TEXT NULL CHECK IN (`no_budget`,`project_cancelled`,`competitor`,`technical_mismatch`,`price`,`relationship`,`timing`,`other`) |
| hold_reason | TEXT NULL |
| resume_date | TEXT NULL |
| source | TEXT NOT NULL CHECK IN (`exhibition`,`referral`,`outbound`,`existing_customer`,`website`,`other`) |
| remark | TEXT NULL |
| row_version、created_at、updated_at | 通用列 |
| archived_at、archived_by_account_id | 归档列 |

状态 CHECK：

- won：`won_date` 非空，lost/hold 字段为空。
- lost：`lost_date`、`lost_reason` 非空，won/hold 字段为空。
- on_hold：`hold_reason` 非空，won/lost 字段为空。
- open：won/lost/hold 字段为空。
- `stage != 'lead'` 时 `procurement_need_id` 必填。
- `previous_opportunity_id != id`。

索引：

- `idx_opp_pipeline(status, stage, expected_close_date, id)`。
- `idx_opp_owner_pipeline(owner_account_id, status, stage, expected_close_date)`。
- `idx_opp_org_active(organization_unit_id, status, archived_at)`。
- `idx_opp_need(procurement_need_id)`。
- Partial `idx_opp_stale(owner_account_id, stage, last_meaningful_activity_at) WHERE archived_at IS NULL AND status='open'`。
- Partial `idx_opp_next_action(owner_account_id, next_action_due_date) WHERE archived_at IS NULL AND status='open'`。

### 6.3 opportunity_product

| 列 | 类型/约束 |
|---|---|
| id | INTEGER PK AUTOINCREMENT |
| opportunity_id | INTEGER NOT NULL FK opportunity CASCADE |
| product_id | INTEGER NOT NULL FK product RESTRICT |
| quantity | INTEGER NOT NULL CHECK > 0 |
| estimated_unit_price_cents | INTEGER NOT NULL CHECK >= 0 |
| solution_role | TEXT NULL |
| remark | TEXT NULL |
| created_at、updated_at | TEXT NOT NULL |

唯一：`UNIQUE(opportunity_id, product_id)`。

索引：`idx_opp_product_product(product_id, opportunity_id)`。

### 6.4 opportunity_stakeholder

| 列 | 类型/约束 |
|---|---|
| opportunity_id | INTEGER NOT NULL FK opportunity CASCADE |
| contact_id | INTEGER NOT NULL FK contact RESTRICT |
| role | TEXT NOT NULL CHECK IN (`user`,`technical_selector`,`project_leader`,`budget_owner`,`procurement`,`decision_maker`,`tender_agent`,`other`) |
| influence_level | TEXT NOT NULL DEFAULT `unknown` CHECK IN (`low`,`medium`,`high`,`unknown`) |
| attitude | TEXT NOT NULL DEFAULT `unknown` CHECK IN (`supportive`,`neutral`,`opposed`,`unknown`) |
| remark | TEXT NULL |
| created_at、updated_at | TEXT NOT NULL |

主键：`PRIMARY KEY(opportunity_id, contact_id, role)`。

索引：`idx_stakeholder_contact(contact_id, opportunity_id)`。

### 6.5 opportunity_competitor

| 列 | 类型/约束 |
|---|---|
| id | INTEGER PK AUTOINCREMENT |
| opportunity_id | INTEGER NOT NULL FK opportunity CASCADE |
| competitor_name | TEXT NOT NULL |
| product_text | TEXT NULL |
| status | TEXT NOT NULL DEFAULT `active` CHECK IN (`active`,`withdrawn`,`won`,`lost`,`unknown`) |
| strengths | TEXT NULL |
| weaknesses | TEXT NULL |
| remark | TEXT NULL |
| created_at、updated_at | TEXT NOT NULL |

索引：`idx_competitor_opportunity(opportunity_id, status)`。

### 6.6 opportunity_stage_history

| 列 | 类型/约束 |
|---|---|
| id | INTEGER PK AUTOINCREMENT |
| opportunity_id | INTEGER NOT NULL FK opportunity RESTRICT |
| from_stage | TEXT NULL |
| to_stage | TEXT NOT NULL |
| reason | TEXT NULL |
| changed_by_account_id | INTEGER NOT NULL FK account RESTRICT |
| changed_at | TEXT NOT NULL |

`from_stage`/`to_stage` 使用与 opportunity.stage 相同枚举；首条历史允许 `from_stage` 为空。

索引：`idx_opp_stage_history(opportunity_id, changed_at DESC, id DESC)`。

## 7. 跟进、时间轴与待办

### 7.1 activity

| 列 | 类型/约束 |
|---|---|
| id | INTEGER PK AUTOINCREMENT |
| type | TEXT NOT NULL CHECK IN (`phone`,`wechat`,`email`,`visit`,`demo`,`proposal`,`meeting`,`tender`,`contract`,`delivery`,`service`,`note`) |
| occurred_at | TEXT NOT NULL |
| organization_unit_id | INTEGER NULL FK organization_unit RESTRICT |
| contact_id | INTEGER NULL FK contact RESTRICT |
| research_project_id | INTEGER NULL FK research_project RESTRICT |
| procurement_need_id | INTEGER NULL FK procurement_need RESTRICT |
| opportunity_id | INTEGER NULL FK opportunity RESTRICT |
| subject | TEXT NOT NULL |
| content | TEXT NOT NULL |
| outcome | TEXT NULL |
| is_meaningful_progress | INTEGER NOT NULL DEFAULT 0 CHECK 0/1 |
| created_by_account_id | INTEGER NOT NULL FK account RESTRICT |
| row_version、created_at、updated_at | 通用列 |
| archived_at、archived_by_account_id | 归档列 |

CHECK：五个业务对象 FK 至少一个非空；`is_meaningful_progress=1` 时 `opportunity_id` 必须非空。

索引：

- `idx_activity_opportunity(opportunity_id, occurred_at DESC, id DESC)`。
- `idx_activity_org(organization_unit_id, occurred_at DESC, id DESC)`。
- `idx_activity_contact(contact_id, occurred_at DESC, id DESC)`。
- `idx_activity_project(research_project_id, occurred_at DESC, id DESC)`。
- `idx_activity_need(procurement_need_id, occurred_at DESC, id DESC)`。
- `idx_activity_creator(created_by_account_id, occurred_at DESC)`。

### 7.2 task

| 列 | 类型/约束 |
|---|---|
| id | INTEGER PK AUTOINCREMENT |
| title | TEXT NOT NULL |
| description | TEXT NULL |
| assignee_account_id | INTEGER NOT NULL FK account RESTRICT |
| due_at | TEXT NOT NULL |
| priority | TEXT NOT NULL DEFAULT `normal` CHECK IN (`low`,`normal`,`high`,`urgent`) |
| status | TEXT NOT NULL DEFAULT `pending` CHECK IN (`pending`,`completed`,`cancelled`) |
| completed_at | TEXT NULL |
| organization_unit_id | INTEGER NULL FK organization_unit RESTRICT |
| contact_id | INTEGER NULL FK contact RESTRICT |
| procurement_need_id | INTEGER NULL FK procurement_need RESTRICT |
| opportunity_id | INTEGER NULL FK opportunity RESTRICT |
| service_case_id | INTEGER NULL FK service_case RESTRICT |
| source_activity_id | INTEGER NULL FK activity SET NULL |
| created_by_account_id | INTEGER NOT NULL FK account RESTRICT |
| row_version、created_at、updated_at | 通用列 |
| archived_at、archived_by_account_id | 归档列 |

CHECK：

- 五个业务对象 FK 至少一个非空。
- `status='completed'` 时 `completed_at` 必填；其他状态必须为空。

索引：

- Partial `idx_task_assignee_open(assignee_account_id, due_at, priority, id) WHERE archived_at IS NULL AND status='pending'`。
- `idx_task_opportunity(opportunity_id, status, due_at)`。
- `idx_task_service(service_case_id, status, due_at)`。

迁移注意：`task.service_case_id` 引用后定义的 service_case。V1 分切片实施时，切片 2 先创建不含 `service_case_id` 的过渡版 task；切片 4 创建 service_case 后重建 task、复制全部旧数据并补该列、FK 和索引。最终结构必须与本节一致，迁移前后需做行级一致性和外键检查。具体步骤以 `docs/implementation/00-coding-ai-master-plan.md` 为准。

## 8. 合同与回款

### 8.1 business_number_counter

| 列 | 类型/约束 |
|---|---|
| document_type | TEXT NOT NULL CHECK IN (`contract`,`service_case`) |
| business_date | TEXT NOT NULL |
| last_seq | INTEGER NOT NULL CHECK BETWEEN 1 AND 999 |
| updated_at | TEXT NOT NULL |

主键：`PRIMARY KEY(document_type, business_date)`。

编号生成 batch：

1. UPSERT 当日计数器；已存在则 `last_seq = last_seq + 1`，并用 WHERE 阻止超过 999。
2. 后续 INSERT 通过子查询读取同一类型、同一日期的 `last_seq`，在数据库内使用 `printf('%03d', last_seq)` 拼接编号。
3. 两条语句必须在同一个 D1 `batch()` 中执行。

### 8.2 contract

| 列 | 类型/约束 |
|---|---|---|
| id | INTEGER PK AUTOINCREMENT |
| contract_no | TEXT NOT NULL UNIQUE；CHECK 长度 11、前缀 `RD`、其后 9 位均为数字 | 例如 `RD260824001` |
| title | TEXT NOT NULL |
| status | TEXT NOT NULL DEFAULT `draft` CHECK IN (`draft`,`signed`,`performing`,`completed`,`cancelled`) |
| sign_date | TEXT NULL |
| effective_date | TEXT NULL |
| invoice_date | TEXT NULL；选填开票日期，`YYYY-MM-DD` |
| invoice_type | TEXT NULL CHECK IN (`special`,`ordinary`)；专票/普票，可单独留空 |
| invoice_number | TEXT NULL CHECK 长度 <= 100；文本保留前导零，可单独留空 |
| amount_cents | INTEGER NOT NULL CHECK >= 0 |
| actual_amount_cents | INTEGER NOT NULL CHECK >= 0；默认由服务层取 `amount_cents`，可独立编辑；作为回款计划、应收、结清与逾期口径 |
| owner_account_id | INTEGER NOT NULL FK account RESTRICT |
| payment_terms | TEXT NULL |
| delivery_requirement | TEXT NULL |
| acceptance_requirement | TEXT NULL |
| completion_note | TEXT NULL |
| cancelled_reason | TEXT NULL |
| created_by_account_id | INTEGER NOT NULL FK account RESTRICT |
| row_version、created_at、updated_at | 通用列 |
| archived_at、archived_by_account_id | 归档列 |

状态 CHECK：

- draft：`sign_date` 可空。
- signed/performing/completed：`sign_date` 必填，`cancelled_reason` 为空。
- cancelled：`cancelled_reason` 必填。

索引：

- `idx_contract_sign_date(sign_date DESC, id DESC)`。
- `idx_contract_owner_status(owner_account_id, status, sign_date DESC)`。
- Partial `idx_contract_active(status, sign_date DESC) WHERE archived_at IS NULL AND status IN ('signed','performing')`。

2026-11-03 用户明确增补：合同详情右侧在质保上方登记一组发票资料；仅记录日期、类型和号码，三个字段分别选填，不影响签署、完成、回款或质保校验。复用合同 PATCH 的编辑权限、终态限制、版本检查和原子审计；未传字段保留，传 null 清空。migration `0040_contract_invoice_info.sql` 仅新增三个可空列，不回填旧资料。

### 8.3 contract_opportunity

| 列 | 类型/约束 |
|---|---|
| contract_id | INTEGER NOT NULL FK contract RESTRICT |
| opportunity_id | INTEGER NOT NULL FK opportunity RESTRICT |
| created_at | TEXT NOT NULL |
| created_by_account_id | INTEGER NOT NULL FK account RESTRICT |

主键：`PRIMARY KEY(contract_id, opportunity_id)`；反向索引 `idx_contract_opp_opp(opportunity_id, contract_id)`。

### 8.4 contract_party

| 列 | 类型/约束 |
|---|---|
| id | INTEGER PK AUTOINCREMENT |
| contract_id | INTEGER NOT NULL FK contract RESTRICT |
| organization_unit_id | INTEGER NOT NULL FK organization_unit RESTRICT |
| role | TEXT NOT NULL CHECK IN (`seller`,`buyer`,`payer`,`invoice_party`,`end_user`,`receiver`) |
| name_snapshot | TEXT NOT NULL |
| address_snapshot | TEXT NULL |
| contact_snapshot | TEXT NULL |
| created_at、updated_at | TEXT NOT NULL |

唯一：`UNIQUE(contract_id, organization_unit_id, role)`。

索引：

- `idx_contract_party_contract_role(contract_id, role)`。
- `idx_contract_party_org(organization_unit_id, role, contract_id)`。

合同方均可选；仅当合同已有产品明细时，签署 service 强校验至少一条最终用户，以便生成设备台账。销售方固定为瑞顶，不在每份合同中重复维护；`seller` 仅保留用于读取历史快照，新写入不再接受该角色。

### 8.5 contract_item

| 列 | 类型/约束 |
|---|---|---|
| id | INTEGER PK AUTOINCREMENT |
| contract_id | INTEGER NOT NULL FK contract RESTRICT |
| seq_no | INTEGER NOT NULL CHECK > 0 |
| product_id | INTEGER NULL FK product RESTRICT |
| brand_snapshot | TEXT NOT NULL |
| model_snapshot | TEXT NOT NULL |
| description | TEXT NOT NULL |
| quantity | INTEGER NOT NULL CHECK > 0 |
| unit_price_cents | INTEGER NOT NULL CHECK >= 0 |
| amount_cents | INTEGER NOT NULL CHECK >= 0 |
| warranty_months | INTEGER NOT NULL DEFAULT 0 CHECK BETWEEN 0 AND 240 |
| warranty_start_rule | TEXT NOT NULL DEFAULT `installation` CHECK IN (`delivery`,`installation`,`acceptance`,`specified`) |
| specified_warranty_start_date | TEXT NULL |
| created_at、updated_at | TEXT NOT NULL |

CHECK：`warranty_start_rule='specified'` 当且仅当 `specified_warranty_start_date` 非空。

唯一：`UNIQUE(contract_id, seq_no)`。

服务约束：未取消期次的 `amount_cents` 合计必须等于合同 `actual_amount_cents`；修改实际合同额时在同一原子批次中同步回款计划，并保证调整后金额不低于有效实收。

索引：`idx_contract_item_product(product_id, contract_id)`。

签署前校验 `amount_cents = quantity × unit_price_cents`。如确需整行折扣，`unit_price_cents` 保存折后单价，不能让行金额和单价数量不一致。

### 8.6 payment_installment

| 列 | 类型/约束 |
|---|---|---|
| id | INTEGER PK AUTOINCREMENT |
| contract_id | INTEGER NOT NULL FK contract RESTRICT |
| seq_no | INTEGER NOT NULL CHECK > 0 |
| name | TEXT NOT NULL |
| due_date | TEXT NOT NULL |
| amount_cents | INTEGER NOT NULL CHECK > 0 |
| condition_text | TEXT NULL |
| cancelled_at | TEXT NULL |
| cancelled_by_account_id | INTEGER NULL FK account RESTRICT |
| cancel_reason | TEXT NULL |
| row_version、created_at、updated_at | 通用列 |

CHECK：`cancelled_at`、`cancelled_by_account_id`、`cancel_reason` 要么全部为空，要么全部非空。

唯一：`UNIQUE(contract_id, seq_no)`。

索引：

- `idx_installment_contract(contract_id, seq_no)`。
- Partial `idx_installment_due(due_date, contract_id) WHERE cancelled_at IS NULL`。

### 8.7 payment_receipt

| 列 | 类型/约束 |
|---|---|---|
| id | INTEGER PK AUTOINCREMENT |
| payment_installment_id | INTEGER NOT NULL FK payment_installment RESTRICT |
| received_date | TEXT NOT NULL |
| amount_cents | INTEGER NOT NULL CHECK > 0 |
| method | TEXT NOT NULL CHECK IN (`bank_transfer`,`cash`,`other`) |
| reference_no | TEXT NULL |
| remark | TEXT NULL |
| reversal_of_receipt_id | INTEGER NULL FK payment_receipt RESTRICT |
| voided_at | TEXT NULL |
| voided_by_account_id | INTEGER NULL FK account RESTRICT |
| void_reason | TEXT NULL |
| created_by_account_id | INTEGER NOT NULL FK account RESTRICT |
| created_at | TEXT NOT NULL |

CHECK：

- `reversal_of_receipt_id != id`。
- void 三字段要么全部为空，要么全部非空。
- 冲正记录必须与原回款属于同一期次、金额相同，且原记录未被其他有效冲正；service 校验。

有效实收口径：未作废、且不存在有效冲正记录的原始回款；冲正记录本身不计入实收。

索引：

- `idx_receipt_installment(payment_installment_id, received_date, id)`。
- `idx_receipt_reversal(reversal_of_receipt_id)` WHERE `reversal_of_receipt_id IS NOT NULL`。

## 9. 设备台账与售后

2026-10-19 用户授权的可选维护计划扩展：增加 `asset_maintenance_plan` 一对多关联设备，定义见 [维护计划实施基线](../implementation/2026-10-19-asset-maintenance-plan.md) 和新增迁移 `0035_asset_maintenance_plan.sql`。不改现有字段、外键或设备/售后状态机；下一次维护日期由既有质保起始日及计划周期派生。

2026-10-19 用户追加授权型号统一配置：新增 `product_maintenance_config`，通过真实 `asset.product_id` 首次带入从无计划的设备；设备计划新增可空来源产品/配置版本/操作标记，旧记录不变。详见 [型号维护配置实施基线](../implementation/2026-10-19-product-maintenance-config.md) 及 migration `0036_product_maintenance_config.sql`。型号与设备独立维护，不按文本猜关联、不覆盖任何已有/已归档计划。

### 9.1 asset

| 列 | 类型/约束 |
|---|---|---|
| id | INTEGER PK AUTOINCREMENT |
| source_type | TEXT NOT NULL CHECK IN (`our_contract`,`competitor`,`customer_reported`,`unknown`) |
| contract_item_id | INTEGER NULL FK contract_item RESTRICT |
| product_id | INTEGER NULL FK product RESTRICT |
| brand | TEXT NOT NULL |
| brand_normalized | TEXT NOT NULL |
| model | TEXT NOT NULL |
| model_normalized | TEXT NOT NULL |
| serial_no | TEXT NULL |
| serial_no_normalized | TEXT NULL |
| owner_organization_unit_id | INTEGER NOT NULL FK organization_unit RESTRICT |
| installed_organization_unit_id | INTEGER NOT NULL FK organization_unit RESTRICT |
| custodian_contact_id | INTEGER NULL FK contact SET NULL |
| quantity | INTEGER NOT NULL DEFAULT 1 CHECK > 0 |
| purchase_date | TEXT NULL |
| delivery_date | TEXT NULL |
| install_date | TEXT NULL |
| acceptance_date | TEXT NULL |
| warranty_start_date | TEXT NULL |
| warranty_until | TEXT NULL |
| lifecycle_status | TEXT NOT NULL DEFAULT `active` CHECK IN (`planned`,`delivering`,`installing`,`active`,`repairing`,`idle`,`transferred`,`retired`) |
| service_owner_account_id | INTEGER NULL FK account SET NULL |
| last_service_date | TEXT NULL |
| next_service_due_date | TEXT NULL |
| condition_note | TEXT NULL |
| remark | TEXT NULL |
| row_version、created_at、updated_at | 通用列 |
| archived_at、archived_by_account_id | 归档列 |

CHECK：

- `source_type='our_contract'` 时 `contract_item_id` 必填。
- `serial_no_normalized IS NOT NULL` 时 `quantity=1`。
- `warranty_until IS NULL OR warranty_start_date IS NOT NULL`。
- `warranty_until IS NULL OR warranty_until >= warranty_start_date`。

唯一/索引：

- Partial UNIQUE `uq_asset_serial(brand_normalized, serial_no_normalized) WHERE serial_no_normalized IS NOT NULL AND archived_at IS NULL`。
- `idx_asset_installed_org(installed_organization_unit_id, lifecycle_status, archived_at)`。
- `idx_asset_owner_org(owner_organization_unit_id, lifecycle_status, archived_at)`。
- `idx_asset_product(product_id, lifecycle_status, archived_at)`。
- Partial `idx_asset_warranty(warranty_until, service_owner_account_id) WHERE archived_at IS NULL AND warranty_until IS NOT NULL AND lifecycle_status != 'retired'`。
- Partial `idx_asset_service_due(next_service_due_date, service_owner_account_id) WHERE archived_at IS NULL AND next_service_due_date IS NOT NULL`。

### 9.2 asset_history

| 列 | 类型/约束 |
|---|---|---|
| id | INTEGER PK AUTOINCREMENT |
| asset_id | INTEGER NOT NULL FK asset RESTRICT |
| event_type | TEXT NOT NULL CHECK IN (`created`,`delivery`,`installation`,`acceptance`,`transfer`,`status_change`,`service_summary`,`retirement`,`correction`) |
| event_date | TEXT NOT NULL |
| from_organization_unit_id | INTEGER NULL FK organization_unit RESTRICT |
| to_organization_unit_id | INTEGER NULL FK organization_unit RESTRICT |
| from_status | TEXT NULL |
| to_status | TEXT NULL |
| description | TEXT NOT NULL |
| created_by_account_id | INTEGER NOT NULL FK account RESTRICT |
| created_at | TEXT NOT NULL |

索引：`idx_asset_history_asset(asset_id, event_date DESC, id DESC)`。

### 9.3 service_case

| 列 | 类型/约束 |
|---|---|---|
| id | INTEGER PK AUTOINCREMENT |
| case_no | TEXT NOT NULL UNIQUE；CHECK 长度 11、前缀 `SV`、其后 9 位均为数字 | 例如 `SV260824001` |
| legacy_contract_no | TEXT NULL；无系统合同的历史售后可填写原合同号或补充说明 | 不生成合同、不参与金额统计；迁移 `0039_service_case_legacy_contract.sql` |
| asset_id | INTEGER NOT NULL FK asset RESTRICT |
| related_case_id | INTEGER NULL FK service_case RESTRICT |
| reported_by_contact_id | INTEGER NULL FK contact SET NULL |
| type | TEXT NOT NULL CHECK IN (`repair`,`maintenance`,`calibration`,`consumable`,`installation`,`training`,`inspection`,`other`) |
| priority | TEXT NOT NULL DEFAULT `normal` CHECK IN (`low`,`normal`,`high`,`urgent`) |
| status | TEXT NOT NULL DEFAULT `new` CHECK IN (`new`,`diagnosing`,`waiting_customer`,`waiting_part`,`scheduled`,`in_progress`,`resolved`,`closed`,`cancelled`) |
| subject | TEXT NOT NULL |
| problem_description | TEXT NOT NULL |
| owner_account_id | INTEGER NOT NULL FK account RESTRICT |
| reported_at | TEXT NOT NULL |
| scheduled_at | TEXT NULL |
| resolved_at | TEXT NULL |
| closed_at | TEXT NULL |
| charge_type | TEXT NOT NULL DEFAULT `undecided` CHECK IN (`warranty`,`paid`,`free_service`,`undecided`) |
| estimated_fee_cents | INTEGER NULL CHECK >= 0 |
| actual_fee_cents | INTEGER NULL CHECK >= 0 |
| resolution | TEXT NULL |
| cancel_reason | TEXT NULL |
| row_version、created_at、updated_at | 通用列 |
| archived_at、archived_by_account_id | 归档列 |

`asset_id` 保留为兼容主设备，并必须始终等于 `service_case_asset.seq_no=1` 的设备。售后的完整设备集合以 `service_case_asset` 为准。无系统合同创建售后时，服务端按选定产品型号与客户自动创建 `source_type='customer_reported'` 设备，再按既有 1–50 台设备模型关联；不改变 `asset_id` 非空约束。 2026-10-28：售后列表及详情的无合同客户从设备安装机构读取；补录复用设备 PATCH，同步更正所属/安装机构，需原设备编辑权限、版本及审计保护；合同设备禁止通过此项更正所属客户。不增加表或字段，见 `docs/implementation/2026-10-28-service-customer-fix.md`。

状态 CHECK：

- resolved：`resolved_at` 和 `resolution` 必填，`closed_at` 为空。
- closed：`resolved_at`、`closed_at`、`resolution` 必填。
- cancelled：`cancel_reason` 必填。
- 其他状态：`closed_at` 为空。
- `related_case_id != id`。

索引：

- `idx_case_asset(asset_id, reported_at DESC, id DESC)`。
- Partial `idx_case_open_owner(owner_account_id, status, priority, reported_at) WHERE archived_at IS NULL AND status NOT IN ('closed','cancelled')`。
- Partial `idx_case_schedule(owner_account_id, scheduled_at) WHERE archived_at IS NULL AND scheduled_at IS NOT NULL AND status NOT IN ('closed','cancelled')`。

### 9.4 service_case_asset

| 列 | 类型/约束 |
|---|---|
| service_case_id | INTEGER NOT NULL FK service_case RESTRICT |
| asset_id | INTEGER NOT NULL FK asset RESTRICT |
| seq_no | INTEGER NOT NULL CHECK > 0 |
| created_at | TEXT NOT NULL |

主键：`(service_case_id, asset_id)`；唯一索引：`uq_service_case_asset_seq(service_case_id, seq_no)`；反向索引：`idx_service_case_asset_asset(asset_id, service_case_id)`。一条售后关联 1–50 台设备，可跨合同；合同关系由设备的合同明细反向推导。迁移 `0013_service_case_asset_links.sql` 将历史 `service_case.asset_id` 回填为每单第 1 台设备。

### 9.5 service_action

| 列 | 类型/约束 |
|---|---|---|
| id | INTEGER PK AUTOINCREMENT |
| service_case_id | INTEGER NOT NULL FK service_case RESTRICT |
| action_at | TEXT NOT NULL |
| handler_account_id | INTEGER NOT NULL FK account RESTRICT |
| action_type | TEXT NOT NULL CHECK IN (`diagnosis`,`communication`,`onsite`,`remote`,`repair`,`calibration`,`training`,`shipment`,`note`,`other`) |
| description | TEXT NOT NULL |
| result | TEXT NULL |
| next_action | TEXT NULL |
| voided_at | TEXT NULL |
| voided_by_account_id | INTEGER NULL FK account RESTRICT |
| void_reason | TEXT NULL |
| created_at | TEXT NOT NULL |

CHECK：void 三字段要么全部为空，要么全部非空。

索引：`idx_service_action_case(service_case_id, action_at DESC, id DESC)`。

### 9.6 service_part

| 列 | 类型/约束 |
|---|---|---|
| id | INTEGER PK AUTOINCREMENT |
| service_case_id | INTEGER NOT NULL FK service_case RESTRICT |
| product_id | INTEGER NULL FK product RESTRICT |
| part_name | TEXT NOT NULL |
| quantity | INTEGER NOT NULL CHECK > 0 |
| unit_price_cents | INTEGER NOT NULL DEFAULT 0 CHECK >= 0 |
| amount_cents | INTEGER NOT NULL DEFAULT 0 CHECK >= 0 |
| remark | TEXT NULL |
| created_at、updated_at | TEXT NOT NULL |

CHECK：`amount_cents = quantity * unit_price_cents`。

索引：`idx_service_part_case(service_case_id, id)`。

## 10. 通知与审计

### 10.1 notification

| 列 | 类型/约束 |
|---|---|---|
| id | INTEGER PK AUTOINCREMENT |
| recipient_account_id | INTEGER NOT NULL FK account RESTRICT |
| type | TEXT NOT NULL CHECK IN (`warranty_expiry`,`payment_overdue`,`task_due`,`opportunity_stale`,`opportunity_no_next_action`,`service_schedule`,`system`) |
| title | TEXT NOT NULL |
| message | TEXT NOT NULL |
| entity_type | TEXT NOT NULL CHECK IN (`asset`,`payment_installment`,`task`,`opportunity`,`service_case`,`system`) |
| entity_id | INTEGER NULL |
| dedup_key | TEXT NOT NULL |
| remind_at | TEXT NOT NULL |
| read_at | TEXT NULL |
| resolved_at | TEXT NULL |
| created_at | TEXT NOT NULL |

唯一：`UNIQUE(recipient_account_id, dedup_key)`。

索引：

- Partial `idx_notification_unread(recipient_account_id, remind_at DESC, id DESC) WHERE read_at IS NULL AND resolved_at IS NULL`。
- `idx_notification_recipient(recipient_account_id, created_at DESC, id DESC)`。
- `idx_notification_entity(entity_type, entity_id)`。

弱引用由 type + id 表达；创建和跳转时 service 必须验证对象。`entity_type='system'` 时 `entity_id` 可空，其余必填。

通知查询和生成必须按 `type` 映射到目标模块的 `can_view` 权限：`warranty_expiry→asset`、`payment_overdue→payment`、`task_due→work`、商机两类→`opportunity/research`、`service_schedule→service`。负责人/执行人不绕过模块权限；权限撤销后历史通知动态隐藏并从未读计数排除，恢复后可重新显示。管理员绕过；`system` 通知按明确收件人可见。

`payment_overdue` 按合同聚合判断：取未归档 `contract_shipment` 的最大 `shipped_at`，满 90 天且合同累计有效回款低于 `contract.amount_cents` 时成立。通知继续弱引用该合同的一条有效回款期次以兼容现有 `entity_type` 冻结枚举，`dedup_key` 使用合同 ID 与最近发货日；最近发货日改变、合同结清、归档或退出有效状态后解决旧 episode。

### 10.2 audit_log

| 列 | 类型/约束 |
|---|---|---|
| id | INTEGER PK AUTOINCREMENT |
| account_id | INTEGER NULL FK account SET NULL |
| action | TEXT NOT NULL |
| entity_type | TEXT NOT NULL |
| entity_id | INTEGER NULL |
| before_json | TEXT NULL CHECK json_valid 或 NULL |
| after_json | TEXT NULL CHECK json_valid 或 NULL |
| reason | TEXT NULL |
| request_id | TEXT NOT NULL |
| ip_hash | TEXT NULL |
| created_at | TEXT NOT NULL |

索引：

- `idx_audit_entity(entity_type, entity_id, created_at DESC, id DESC)`。
- `idx_audit_account(account_id, created_at DESC, id DESC)`。
- `idx_audit_request(request_id)`。

审计只追加，不提供 UPDATE API。审计快照必须剔除密码、盐、哈希、会话令牌、初始化令牌及无关大文本。

2026-10-15 已批准增量（来源：[执行交接](../implementation/2026-10-15-audit-log-execution-handoff.md)）：全系统写入口、自动效果及后台任务均纳入可信记录。复用本表，不新增业务表或合同列；首次 INSERT 必须已有最终实体 ID，禁止事后补 ID。业务变化和成功审计在同一 guarded batch，零命中回滚；失败/拒绝不能标为成功。

新日志在 `after_json._audit` 记录统一元数据：`schemaVersion=1`、独立业务 `operationId`、可信 actor、真实 `requestId`、主对象、实际受影响对象；配套效果用 `causedByOperationId`，撤销用 `sourceAuditLogId/sourceOperationId`。幂等独立记录 key/scope/inputDigest，摘要采用稳定编码的 SHA-256，不保存原始请求。普通前后快照字段同名同类型，有版本的对象记录真实前后 `rowVersion`；元数据不进入普通差异。大集合分组或对象级记录，不无限扩张单行 JSON。旧格式只读，不补造撤销证据。

合同撤销完成的新旧边界复用 `system_setting` 的 `contract.undo_complete_boundary`，每环境首次启用时固定保存合同最大 ID（含 sqlite_sequence 身份高水位）及启用时间/初始化来源，并追加初始化审计；后续部署不得滚动边界。0034在既有环境初始化，新空环境随首个管理员同批初始化。历史合同即使以后重新完成仍排除。新合同亦须验证来源、有效完成轮次、有效依赖、当前状态与最新版本，不以边界单独授予资格。撤销审计的sourceAuditLogId和幂等键各有部分JSON唯一索引；不新增业务表、列或外键。实现验收见[U01交付](../implementation/2026-10-16-contract-undo-delivery.md)。

## 11. 建表与迁移顺序

下列是完整 schema 的逻辑依赖顺序。实际按切片拆为 0001–0004；task 采用上一节批准的两阶段迁移，避免前向外键：

1. account
2. account_permission、session、login_attempt、system_setting、job_run
3. organization_unit、organization_alias、contact、contact_affiliation、entity_merge_map
4. research_topic、organization_topic、contact_topic
5. research_project、research_project_topic
6. procurement_need、procurement_need_topic
7. product
8. opportunity、opportunity_product、opportunity_stakeholder、opportunity_competitor、opportunity_stage_history
9. activity
10. business_number_counter、contract、contract_opportunity、contract_party、contract_item、payment_installment、payment_receipt
11. asset、asset_history
12. service_case、service_action、service_part
13. task
14. notification、audit_log
15. 全部非隐式索引

D1 默认强制外键。重建有关联的表时使用 `PRAGMA defer_foreign_keys = on`，迁移结束前必须恢复一致，否则整个迁移失败。禁止使用 `PRAGMA foreign_keys = off`。[D1 外键文档](https://developers.cloudflare.com/d1/sql-api/foreign-keys/)

## 12. 强校验与服务层校验边界

### 12.1 必须由数据库保证

- 主键、外键、复合主键。
- 布尔值、枚举、金额非负、数量为正。
- 登录名、产品品牌型号、合同号、售后编号、按接收人通知幂等键唯一。
- 同一联系人只有一个当前主要任职。
- 非空序列号设备不能重复，且数量必须为 1。
- 回款/处理记录的作废字段成组出现。
- 主表 `row_version >= 1`。

### 12.2 必须由 service 保证并测试

- 组织树、研究方向树、合并映射无循环。
- 联系人与机会/项目组织关系是否合理。
- 商机阶段跳跃、退回、暂停、成交和失败规则。
- 商机产品合计与预计金额覆盖原因。
- 合同签署前合同方、明细、计划金额三方校验。
- 回款不得超过期次余额，冲正关系有效。
- 保修起算日期和截止日期计算。
- 设备转移同时写 asset 当前值、asset_history 和 audit_log。
- 售后状态变化及结案必填信息。
- 通知弱引用对象存在且接收人正确。
- 乐观锁 `row_version` 冲突。

## 13. 关键查询与索引验收

编码 AI 必须为以下查询提交 `EXPLAIN QUERY PLAN` 测试或记录，确认没有对增长型表做无条件全表扫描：

1. 按父节点加载未归档组织子节点。
2. 按名称/别名搜索组织。
3. 联系人按单位和研究方向筛选。
4. 商机按负责人、状态、阶段、预计日期查询。
5. 查找达到停滞阈值和缺少下一步的活跃商机。
6. 合同按合同号、合同方、签约日期查询。
7. 查找逾期且未结清的回款期次。
8. 设备按安装单位、品牌型号、序列号和保修日期查询。
9. 未关闭售后事件和次日预约。
10. 用户未读未解决通知。
11. 任一实体按时间倒序查询活动/历史/审计。

允许小型字典表全表读取；任何列表接口仍必须有 LIMIT。

## 14. 数据保留与容量

| 数据 | 策略 |
|---|---|
| 主业务数据 | 长期保留，归档不删除 |
| 活动、阶段、设备、售后历史 | 长期保留 |
| 审计日志 | 至少 5 年，容量达到预警后再设计归档库 |
| 通知 | 解决后保留 1 年；清理前写 job_run 摘要 |
| 会话 | 过期/撤销 30 天后清理 |
| 登录尝试 | 失败最长 30 天，成功最长 7 天 |
| job_run | 保留 1 年 |

D1 免费计划单库上限为 500MB、账号总存储 5GB。生产库达到 350MB 或日写入接近免费限额 70% 时触发升级评估，不以删除业务历史作为第一选择。[D1 平台限制](https://developers.cloudflare.com/d1/platform/limits/)

## 15. 数据库验收标准

物理模型完成实现后必须满足：

1. 空库 migration 一次成功，重复检查显示无待应用 migration。
2. 所有外键通过 `PRAGMA foreign_key_check`。
3. 每张表的 `PRAGMA table_info`、`foreign_key_list` 和 `index_list` 与本文一致。
4. 枚举非法值、负金额、重复合同号、重复当前主要任职、重复设备序列号均被数据库拒绝。
5. 组织循环、合同金额不一致、超额回款和非法状态转换被 service 拒绝并返回确定错误码。
6. 合同号和售后编号 20 个并发创建无重复，失败 batch 不留下计数器空耗。
7. 关键查询通过索引计划验收。
8. 乐观锁可以稳定复现并返回 409，不能覆盖较新的修改。
9. 生产级敏感字段不进入 audit JSON 和日志。
10. 导出备份可以在独立测试数据库恢复，并通过核心行数及外键校验。

## 16. 进销存供应链物理数据模型（Migrations 0017～0023）

本节冻结进销存供应链第一阶段的物理数据结构，涵盖权限、产品配置、供应商、稳定实物与数量批次、不可变流水、采购收货、供应分配、交付签收、退回调整以及多版本成本追溯等全部物理表与约束。

### 16.1 阶段迁移对应清单

| Migration | 涉及物理表 / 列变更 | 核心职责 |
|---|---|---|
| `0017_supply_chain_foundation.sql` | `account_permission` (CHECK扩展), `product` (列扩展), `supplier`, `product_supplier` | 供应链模块权限扩展、产品供应链属性、供应商主数据 |
| `0018_inventory_identity_ledger.sql` | `inventory_item`, `inventory_item_serial_history`, `inventory_batch`, `asset_inventory_item_link`, `inventory_movement` | 序列号实物、纠偏历史、数量批次、设备占位链接、不可变库存流水 |
| `0019_procurement_receiving.sql` | `purchase_order`, `purchase_order_item`, `purchase_logistics_batch`, `goods_receipt`, `goods_receipt_item`, `purchase_item_change` | 采购订单、物流批次跟踪、分批收货与变更记录 |
| `0020_supply_allocation.sql` | `contract_item` (列扩展), `contract_item_fulfillment_baseline`, `supply_allocation`, `supply_allocation_event` | 合同交付日期、历史履约基线核对、供应分配与流转事件 |
| `0021_delivery_cutover.sql` | `delivery_order`, `delivery_item`, `delivery_receipt`, `delivery_receipt_item`, `delivery_reversal` | 交付单、交付明细、分批签收、发货冲销与旧发货历史映射 |
| `0022_returns_adjustments.sql` | `sales_return`, `sales_return_item`, `purchase_return`, `purchase_return_item`, `inventory_adjustment`, `inventory_opening_balance` | 销售退回待检、采购退货、期初登记与管理员库存调整 |
| `0023_supply_cost.sql` | `cost_component`, `cost_allocation_version`, `cost_allocation_entry`, `cost_confirmation_event` | 成本费用组件、多版本分摊、分摊明细与成本确认事件 |
| `0026_inventory_item_inbound_date.sql` | `inventory_item` (列扩展) | 序列号实物新增入库日期，供先进先出（FIFO）选货与台账展示 |
| `0027_opening_balance_inbound_date.sql` | `inventory_opening_balance` (列扩展) | 期初库存登记新增入库日期，用于确认建账写入实物入库日期 |
| `0031_inventory_batch_inbound_date.sql` | `inventory_batch` (列扩展及索引) | 数量批次实际入库日期与一致的 FIFO 排序，按来源回填并保留历史余额与引用 |

---

### 16.2 Migration 0017：基础主数据与产品配置

#### 16.2.1 `account_permission` CHECK 扩展
重建 CHECK 约束，新增 4 个供应链模块（普通账号不回填记录，管理员默认全权）：
```sql
CHECK(module IN (
  'customer_map', 'research', 'opportunity', 'work', 'contract',
  'payment', 'asset', 'service', 'dashboard', 'system',
  'procurement', 'inventory', 'delivery', 'supply_cost'
))
```

#### 16.2.2 `product` 列扩展
历史产品保持 `inventory_mode IS NULL` 待配置状态；新建产品必填：
- `inventory_mode TEXT NULL CHECK(inventory_mode IN ('serial', 'batch', 'none'))`
- `unit TEXT NULL`（如：台、套、件、个、瓶、包）
- `creates_customer_asset INTEGER NOT NULL DEFAULT 1 CHECK(creates_customer_asset IN (0,1))`

#### 16.2.3 `supplier`（供应商主数据）
```sql
CREATE TABLE supplier (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  normalized_name TEXT NOT NULL,
  country_region TEXT NOT NULL DEFAULT 'CN',
  contact_name TEXT NULL,
  contact_phone TEXT NULL,
  contact_email TEXT NULL,
  default_currency TEXT NOT NULL DEFAULT 'CNY' CHECK(default_currency IN ('CNY','USD','EUR','JPY','GBP','CHF','HKD','AUD','CAD','SGD')),
  organization_unit_id INTEGER NULL REFERENCES organization_unit(id) ON DELETE RESTRICT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0,1)),
  remark TEXT NULL,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK(row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT NULL,
  archived_by_account_id INTEGER NULL REFERENCES account(id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX uq_supplier_normalized_name ON supplier(normalized_name);
CREATE INDEX idx_supplier_active ON supplier(is_active) WHERE archived_at IS NULL;
CREATE INDEX idx_supplier_org_unit ON supplier(organization_unit_id);
```

#### 16.2.4 `product_supplier`（产品与供应商关联）
```sql
CREATE TABLE product_supplier (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES product(id) ON DELETE RESTRICT,
  supplier_id INTEGER NOT NULL REFERENCES supplier(id) ON DELETE RESTRICT,
  is_default INTEGER NOT NULL DEFAULT 0 CHECK(is_default IN (0,1)),
  supplier_product_code TEXT NULL,
  remark TEXT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX uq_product_supplier ON product_supplier(product_id, supplier_id);
CREATE INDEX idx_product_supplier_supplier ON product_supplier(supplier_id);
```

---

### 16.3 Migration 0018：稳定实物、批次与库存流水

#### 16.3.1 `inventory_item`（序列号商品稳定实物身份，一台一档）
```sql
CREATE TABLE inventory_item (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  brand TEXT NOT NULL,
  model TEXT NOT NULL,
  serial_no TEXT NOT NULL,
  normalized_serial_no TEXT NOT NULL,
  product_id INTEGER NOT NULL REFERENCES product(id) ON DELETE RESTRICT,
  supplier_id INTEGER NULL REFERENCES supplier(id) ON DELETE RESTRICT,
  ownership TEXT NOT NULL DEFAULT 'company' CHECK(ownership IN ('company', 'customer', 'supplier')),
  custody_status TEXT NOT NULL DEFAULT 'company' CHECK(custody_status IN ('company', 'supplier', 'in_transit', 'customer', 'repair_facility', 'unknown')),
  intended_use TEXT NOT NULL DEFAULT 'sale' CHECK(intended_use IN ('sale', 'demo', 'internal')),
  quality_status TEXT NOT NULL DEFAULT 'pending_inspection' CHECK(quality_status IN ('pending_inspection', 'qualified', 'repair', 'unqualified', 'scrapped')),
  receipt_item_id INTEGER NULL,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK(row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT NULL,
  archived_by_account_id INTEGER NULL REFERENCES account(id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX uq_inventory_item_brand_serial ON inventory_item(brand, normalized_serial_no);
CREATE INDEX idx_inventory_item_product ON inventory_item(product_id);
CREATE INDEX idx_inventory_item_status ON inventory_item(custody_status, quality_status, ownership);
```

#### 16.3.2 `inventory_item_serial_history`（序列号更正历史）
```sql
CREATE TABLE inventory_item_serial_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  inventory_item_id INTEGER NOT NULL REFERENCES inventory_item(id) ON DELETE RESTRICT,
  previous_serial_no TEXT NOT NULL,
  new_serial_no TEXT NOT NULL,
  reason TEXT NOT NULL,
  changed_by_account_id INTEGER NOT NULL REFERENCES account(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_item_serial_hist_item ON inventory_item_serial_history(inventory_item_id);
```

#### 16.3.3 `inventory_batch`（数量批次商品余额）
```sql
CREATE TABLE inventory_batch (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_no TEXT NOT NULL,
  product_id INTEGER NOT NULL REFERENCES product(id) ON DELETE RESTRICT,
  supplier_id INTEGER NULL REFERENCES supplier(id) ON DELETE RESTRICT,
  receipt_item_id INTEGER NULL,
  on_hand_quantity INTEGER NOT NULL DEFAULT 0 CHECK(on_hand_quantity >= 0),
  allocated_quantity INTEGER NOT NULL DEFAULT 0 CHECK(allocated_quantity >= 0),
  ownership TEXT NOT NULL DEFAULT 'company' CHECK(ownership IN ('company', 'customer', 'supplier')),
  custody_status TEXT NOT NULL DEFAULT 'company' CHECK(custody_status IN ('company', 'supplier', 'in_transit', 'customer', 'repair_facility', 'unknown')),
  intended_use TEXT NOT NULL DEFAULT 'sale' CHECK(intended_use IN ('sale', 'demo', 'internal')),
  quality_status TEXT NOT NULL DEFAULT 'qualified' CHECK(quality_status IN ('pending_inspection', 'qualified', 'repair', 'unqualified', 'scrapped')),
  inbound_date TEXT NOT NULL CHECK(length(inbound_date) = 10 AND date(inbound_date, '+0 days') IS NOT NULL AND date(inbound_date, '+0 days') = inbound_date),
  inbound_cost_cents INTEGER NOT NULL DEFAULT 0,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK(row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX uq_inventory_batch_no ON inventory_batch(batch_no);
CREATE INDEX idx_inventory_batch_product ON inventory_batch(product_id);
CREATE INDEX idx_inventory_batch_fifo ON inventory_batch(product_id, inbound_date, id);
```

#### 16.3.4 `asset_inventory_item_link`（客户设备占位与稳定实物绑定历史）
```sql
CREATE TABLE asset_inventory_item_link (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  asset_id INTEGER NOT NULL REFERENCES asset(id) ON DELETE RESTRICT,
  inventory_item_id INTEGER NOT NULL REFERENCES inventory_item(id) ON DELETE RESTRICT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0,1)),
  linked_at TEXT NOT NULL,
  unlinked_at TEXT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_asset_item_link_asset ON asset_inventory_item_link(asset_id, is_active);
CREATE INDEX idx_asset_item_link_item ON asset_inventory_item_link(inventory_item_id, is_active);
```

#### 16.3.5 `inventory_movement`（不可变库存数量与状态流水）
```sql
CREATE TABLE inventory_movement (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  movement_type TEXT NOT NULL CHECK(movement_type IN ('receipt', 'issue', 'sales_return', 'purchase_return', 'adjustment', 'reversal')),
  inventory_item_id INTEGER NULL REFERENCES inventory_item(id) ON DELETE RESTRICT,
  inventory_batch_id INTEGER NULL REFERENCES inventory_batch(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK(quantity > 0),
  from_custody_status TEXT NOT NULL,
  to_custody_status TEXT NOT NULL,
  reference_type TEXT NOT NULL CHECK(reference_type IN ('goods_receipt', 'delivery_order', 'sales_return', 'purchase_return', 'inventory_adjustment', 'initial_import')),
  reference_id INTEGER NOT NULL,
  created_by_account_id INTEGER NOT NULL REFERENCES account(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_inv_movement_item ON inventory_movement(inventory_item_id);
CREATE INDEX idx_inv_movement_batch ON inventory_movement(inventory_batch_id);
CREATE INDEX idx_inv_movement_ref ON inventory_movement(reference_type, reference_id);
```

---

### 16.4 Migration 0019：采购、物流与分批收货

#### 16.4.1 `purchase_order`（采购单）
```sql
CREATE TABLE purchase_order (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_no TEXT NOT NULL,
  supplier_id INTEGER NOT NULL REFERENCES supplier(id) ON DELETE RESTRICT,
  currency TEXT NOT NULL DEFAULT 'CNY' CHECK(currency IN ('CNY','USD','EUR','JPY','GBP','CHF','HKD','AUD','CAD','SGD')),
  fx_rate INTEGER NOT NULL DEFAULT 100000000 CHECK(fx_rate > 0),
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'ordered', 'closed', 'cancelled')),
  total_amount_cents INTEGER NOT NULL DEFAULT 0 CHECK(total_amount_cents >= 0),
  owner_account_id INTEGER NOT NULL REFERENCES account(id) ON DELETE RESTRICT,
  order_date TEXT NULL,
  expected_delivery_date TEXT NULL,
  is_direct_ship INTEGER NOT NULL DEFAULT 0 CHECK(is_direct_ship IN (0,1)),
  direct_contract_id INTEGER NULL REFERENCES contract(id) ON DELETE RESTRICT,
  remark TEXT NULL,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK(row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT NULL,
  archived_by_account_id INTEGER NULL REFERENCES account(id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX uq_purchase_order_no ON purchase_order(order_no);
CREATE INDEX idx_purchase_order_supplier ON purchase_order(supplier_id);
CREATE INDEX idx_purchase_order_status ON purchase_order(status) WHERE archived_at IS NULL;
```

#### 16.4.2 `purchase_order_item`（采购单明细）
```sql
CREATE TABLE purchase_order_item (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_order_id INTEGER NOT NULL REFERENCES purchase_order(id) ON DELETE RESTRICT,
  product_id INTEGER NOT NULL REFERENCES product(id) ON DELETE RESTRICT,
  ordered_quantity INTEGER NOT NULL CHECK(ordered_quantity > 0),
  cancelled_quantity INTEGER NOT NULL DEFAULT 0 CHECK(cancelled_quantity >= 0),
  unit_price_cents INTEGER NOT NULL CHECK(unit_price_cents >= 0),
  total_price_cents INTEGER NOT NULL CHECK(total_price_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'CNY',
  fx_rate INTEGER NOT NULL DEFAULT 100000000,
  expected_date TEXT NULL,
  remark TEXT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_po_item_order ON purchase_order_item(purchase_order_id);
CREATE INDEX idx_po_item_product ON purchase_order_item(product_id);
```

#### 16.4.3 `purchase_logistics_batch`（采购在途物流批次）
```sql
CREATE TABLE purchase_logistics_batch (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_order_id INTEGER NOT NULL REFERENCES purchase_order(id) ON DELETE RESTRICT,
  batch_no TEXT NOT NULL,
  carrier_name TEXT NULL,
  tracking_no TEXT NULL,
  is_cross_border INTEGER NOT NULL DEFAULT 0 CHECK(is_cross_border IN (0,1)),
  shipped_date TEXT NULL,
  estimated_arrival_date TEXT NULL,
  actual_arrival_date TEXT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'in_transit', 'customs', 'arrived', 'cancelled')),
  remark TEXT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_po_logistics_order ON purchase_logistics_batch(purchase_order_id);
```

#### 16.4.4 `goods_receipt`（收货单）
```sql
CREATE TABLE goods_receipt (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  receipt_no TEXT NOT NULL,
  purchase_order_id INTEGER NOT NULL REFERENCES purchase_order(id) ON DELETE RESTRICT,
  logistics_batch_id INTEGER NULL REFERENCES purchase_logistics_batch(id) ON DELETE RESTRICT,
  receipt_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'confirmed', 'reversed')),
  received_by_account_id INTEGER NOT NULL REFERENCES account(id) ON DELETE RESTRICT,
  remark TEXT NULL,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK(row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX uq_goods_receipt_no ON goods_receipt(receipt_no);
CREATE INDEX idx_goods_receipt_po ON goods_receipt(purchase_order_id);
```

#### 16.4.5 `goods_receipt_item`（收货明细）
```sql
CREATE TABLE goods_receipt_item (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  goods_receipt_id INTEGER NOT NULL REFERENCES goods_receipt(id) ON DELETE RESTRICT,
  purchase_order_item_id INTEGER NOT NULL REFERENCES purchase_order_item(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK(quantity > 0),
  quality_status TEXT NOT NULL DEFAULT 'qualified' CHECK(quality_status IN ('pending_inspection', 'qualified', 'unqualified')),
  inventory_mode TEXT NOT NULL CHECK(inventory_mode IN ('serial', 'batch')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_gr_item_receipt ON goods_receipt_item(goods_receipt_id);
CREATE INDEX idx_gr_item_po_item ON goods_receipt_item(purchase_order_item_id);
```

#### 16.4.6 `purchase_item_change`（已下单明细受控变更历史）
```sql
CREATE TABLE purchase_item_change (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_order_item_id INTEGER NOT NULL REFERENCES purchase_order_item(id) ON DELETE RESTRICT,
  change_type TEXT NOT NULL CHECK(change_type IN ('quantity_cancel', 'price_change')),
  previous_quantity INTEGER NOT NULL,
  new_quantity INTEGER NOT NULL,
  previous_price_cents INTEGER NOT NULL,
  new_price_cents INTEGER NOT NULL,
  reason TEXT NOT NULL,
  changed_by_account_id INTEGER NOT NULL REFERENCES account(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_po_item_change_item ON purchase_item_change(purchase_order_item_id);
```

---

### 16.5 Migration 0020：合同需求与供应分配

#### 16.5.1 `contract_item` 列扩展
增加交付日期要求：
- `required_delivery_date TEXT NULL`

#### 16.5.2 `contract_item_fulfillment_baseline`（历史合同明细履约人工核对基线）
```sql
CREATE TABLE contract_item_fulfillment_baseline (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contract_item_id INTEGER NOT NULL REFERENCES contract_item(id) ON DELETE RESTRICT,
  historical_fulfilled_quantity INTEGER NOT NULL CHECK(historical_fulfilled_quantity >= 0),
  verified_by_account_id INTEGER NOT NULL REFERENCES account(id) ON DELETE RESTRICT,
  evidence_notes TEXT NOT NULL,
  verified_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX uq_fulfillment_baseline_item ON contract_item_fulfillment_baseline(contract_item_id);
```

#### 16.5.3 `supply_allocation`（供应分配关系，已废弃：2026-09-16 退出运行链路，物理表保留兼容历史数据）
```sql
CREATE TABLE supply_allocation (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contract_item_id INTEGER NOT NULL REFERENCES contract_item(id) ON DELETE RESTRICT,
  allocation_source_type TEXT NOT NULL CHECK(allocation_source_type IN ('on_hand_item', 'on_hand_batch', 'purchase_item')),
  inventory_item_id INTEGER NULL REFERENCES inventory_item(id) ON DELETE RESTRICT,
  inventory_batch_id INTEGER NULL REFERENCES inventory_batch(id) ON DELETE RESTRICT,
  purchase_order_item_id INTEGER NULL REFERENCES purchase_order_item(id) ON DELETE RESTRICT,
  allocated_quantity INTEGER NOT NULL CHECK(allocated_quantity > 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'released', 'consumed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_supply_alloc_contract_item ON supply_allocation(contract_item_id, status);
CREATE INDEX idx_supply_alloc_item ON supply_allocation(inventory_item_id) WHERE status = 'active';
CREATE INDEX idx_supply_alloc_po_item ON supply_allocation(purchase_order_item_id) WHERE status = 'active';
```

#### 16.5.4 `supply_allocation_event`（分配变更事件流水，已废弃：2026-09-16 退出运行链路）
```sql
CREATE TABLE supply_allocation_event (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  supply_allocation_id INTEGER NOT NULL REFERENCES supply_allocation(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL CHECK(event_type IN ('locked', 'released', 'converted_to_on_hand', 'reassigned', 'consumed')),
  quantity INTEGER NOT NULL CHECK(quantity > 0),
  reason TEXT NULL,
  created_by_account_id INTEGER NOT NULL REFERENCES account(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_alloc_event_allocation ON supply_allocation_event(supply_allocation_id);
```

---

### 16.6 Migration 0021：交付、签收与历史发货切换

#### 16.6.1 `delivery_order`（交付单，履约唯一事实源；2026-09-16 简化：新建即已发货）
```sql
-- 说明：新发货单保存直接为 status='shipped' 并写入 shipped_date；'draft' 与 'ready' 仅用于兼容历史记录只读展示。
CREATE TABLE delivery_order (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  delivery_no TEXT NOT NULL,
  contract_id INTEGER NOT NULL REFERENCES contract(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'ready', 'shipped', 'delivered', 'cancelled', 'reversed')),
  shipped_date TEXT NULL,
  carrier_name TEXT NULL,
  tracking_no TEXT NULL,
  recipient_name TEXT NULL,
  recipient_phone TEXT NULL,
  shipping_address TEXT NULL,
  is_direct_ship INTEGER NOT NULL DEFAULT 0 CHECK(is_direct_ship IN (0,1)),
  direct_purchase_order_id INTEGER NULL REFERENCES purchase_order(id) ON DELETE RESTRICT,
  remark TEXT NULL,
  legacy_shipment_id INTEGER NULL,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK(row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT NULL,
  archived_by_account_id INTEGER NULL REFERENCES account(id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX uq_delivery_order_no ON delivery_order(delivery_no);
CREATE UNIQUE INDEX uq_delivery_legacy_shipment ON delivery_order(legacy_shipment_id) WHERE legacy_shipment_id IS NOT NULL;
CREATE INDEX idx_delivery_order_contract ON delivery_order(contract_id);
CREATE INDEX idx_delivery_order_status ON delivery_order(status) WHERE archived_at IS NULL;
CREATE INDEX idx_delivery_shipped_date ON delivery_order(shipped_date) WHERE status IN ('shipped', 'delivered');
```

#### 16.6.2 `delivery_item`（交付明细；2026-09-16 简化：以合同产品明细与设备档案为准）
```sql
-- 说明：新发货行 inventory_item_id 与 inventory_batch_id 均为空；设备行通过 target_asset_id 关联设备档案且 quantity=1；非设备行记录 contract_item_id 与 quantity。
CREATE TABLE delivery_item (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  delivery_order_id INTEGER NOT NULL REFERENCES delivery_order(id) ON DELETE RESTRICT,
  contract_item_id INTEGER NOT NULL REFERENCES contract_item(id) ON DELETE RESTRICT,
  inventory_item_id INTEGER NULL REFERENCES inventory_item(id) ON DELETE RESTRICT,
  inventory_batch_id INTEGER NULL REFERENCES inventory_batch(id) ON DELETE RESTRICT,
  target_asset_id INTEGER NULL REFERENCES asset(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK(quantity > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_delivery_item_order ON delivery_item(delivery_order_id);
CREATE INDEX idx_delivery_item_contract_item ON delivery_item(contract_item_id);
CREATE INDEX idx_delivery_item_inv_item ON delivery_item(inventory_item_id);
```

#### 16.6.3 `delivery_receipt`（签收记录）
```sql
CREATE TABLE delivery_receipt (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  delivery_order_id INTEGER NOT NULL REFERENCES delivery_order(id) ON DELETE RESTRICT,
  receipt_date TEXT NOT NULL,
  recipient_sign_name TEXT NULL,
  notes TEXT NULL,
  created_by_account_id INTEGER NOT NULL REFERENCES account(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_delivery_receipt_order ON delivery_receipt(delivery_order_id);
```

#### 16.6.4 `delivery_receipt_item`（签收明细）
```sql
CREATE TABLE delivery_receipt_item (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  delivery_receipt_id INTEGER NOT NULL REFERENCES delivery_receipt(id) ON DELETE RESTRICT,
  delivery_item_id INTEGER NOT NULL REFERENCES delivery_item(id) ON DELETE RESTRICT,
  received_quantity INTEGER NOT NULL CHECK(received_quantity > 0),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_deliv_rcpt_item_receipt ON delivery_receipt_item(delivery_receipt_id);
```

#### 16.6.5 `delivery_reversal`（交付冲销记录）
```sql
CREATE TABLE delivery_reversal (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  delivery_order_id INTEGER NOT NULL REFERENCES delivery_order(id) ON DELETE RESTRICT,
  reason TEXT NOT NULL,
  reversed_by_account_id INTEGER NOT NULL REFERENCES account(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX uq_delivery_reversal_order ON delivery_reversal(delivery_order_id);
```

---

### 16.7 Migration 0022：异常退回、纠错与库存调整

#### 16.7.1 `sales_return`（销售退回单）
```sql
CREATE TABLE sales_return (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  return_no TEXT NOT NULL,
  contract_id INTEGER NOT NULL REFERENCES contract(id) ON DELETE RESTRICT,
  delivery_order_id INTEGER NOT NULL REFERENCES delivery_order(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'received', 'inspected', 'completed', 'cancelled')),
  return_date TEXT NOT NULL,
  reason TEXT NOT NULL,
  action_after_inspection TEXT NOT NULL DEFAULT 'refulfill' CHECK(action_after_inspection IN ('refulfill', 'cancel_order', 'unsettled')),
  row_version INTEGER NOT NULL DEFAULT 1 CHECK(row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX uq_sales_return_no ON sales_return(return_no);
CREATE INDEX idx_sales_return_contract ON sales_return(contract_id);
```

#### 16.7.2 `sales_return_item`（销售退回明细）
```sql
CREATE TABLE sales_return_item (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sales_return_id INTEGER NOT NULL REFERENCES sales_return(id) ON DELETE RESTRICT,
  delivery_item_id INTEGER NOT NULL REFERENCES delivery_item(id) ON DELETE RESTRICT,
  inventory_item_id INTEGER NULL REFERENCES inventory_item(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK(quantity > 0),
  quality_status TEXT NOT NULL DEFAULT 'pending_inspection',
  notes TEXT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_sales_return_item_return ON sales_return_item(sales_return_id);
```

#### 16.7.3 `purchase_return`（采购退货单）
```sql
CREATE TABLE purchase_return (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  return_no TEXT NOT NULL,
  supplier_id INTEGER NOT NULL REFERENCES supplier(id) ON DELETE RESTRICT,
  goods_receipt_id INTEGER NOT NULL REFERENCES goods_receipt(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'shipped', 'completed', 'cancelled')),
  return_date TEXT NOT NULL,
  reason TEXT NOT NULL,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK(row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX uq_purchase_return_no ON purchase_return(return_no);
CREATE INDEX idx_purchase_return_supplier ON purchase_return(supplier_id);
```

#### 16.7.4 `purchase_return_item`（采购退货明细）
```sql
CREATE TABLE purchase_return_item (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_return_id INTEGER NOT NULL REFERENCES purchase_return(id) ON DELETE RESTRICT,
  goods_receipt_item_id INTEGER NOT NULL REFERENCES goods_receipt_item(id) ON DELETE RESTRICT,
  inventory_item_id INTEGER NULL REFERENCES inventory_item(id) ON DELETE RESTRICT,
  inventory_batch_id INTEGER NULL REFERENCES inventory_batch(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK(quantity > 0),
  refund_amount_cents INTEGER NOT NULL DEFAULT 0 CHECK(refund_amount_cents >= 0),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_purch_return_item_return ON purchase_return_item(purchase_return_id);
```

#### 16.7.5 `inventory_adjustment`（管理员库存调整）
```sql
CREATE TABLE inventory_adjustment (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  adjustment_no TEXT NOT NULL,
  adjustment_type TEXT NOT NULL CHECK(adjustment_type IN ('stock_in_opening', 'stock_in_found', 'stock_out_loss', 'stock_out_scrap', 'quantity_correction')),
  inventory_item_id INTEGER NULL REFERENCES inventory_item(id) ON DELETE RESTRICT,
  inventory_batch_id INTEGER NULL REFERENCES inventory_batch(id) ON DELETE RESTRICT,
  quantity_delta INTEGER NOT NULL,
  reason TEXT NOT NULL,
  evidence_notes TEXT NOT NULL,
  approved_by_account_id INTEGER NOT NULL REFERENCES account(id) ON DELETE RESTRICT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK(row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX uq_inventory_adjustment_no ON inventory_adjustment(adjustment_no);
CREATE INDEX idx_inv_adj_item ON inventory_adjustment(inventory_item_id);
CREATE INDEX idx_inv_adj_batch ON inventory_adjustment(inventory_batch_id);
```

#### 16.7.6 `inventory_opening_balance`（期初库存登记）
```sql
CREATE TABLE inventory_opening_balance (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES product(id) ON DELETE RESTRICT,
  inventory_mode TEXT NOT NULL CHECK(inventory_mode IN ('serial', 'batch')),
  quantity INTEGER NOT NULL CHECK(quantity > 0),
  unit_cost_cents INTEGER NOT NULL DEFAULT 0 CHECK(unit_cost_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'CNY',
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'confirmed')),
  confirmed_by_account_id INTEGER NULL REFERENCES account(id) ON DELETE RESTRICT,
  inbound_date TEXT NOT NULL,
  notes TEXT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_opening_bal_product ON inventory_opening_balance(product_id);
```

---

### 16.8 Migration 0023：成本与多版本费用分摊

#### 16.8.1 `cost_component`（采购净价与直接费用组件）
```sql
CREATE TABLE cost_component (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  component_type TEXT NOT NULL CHECK(component_type IN ('purchase_price', 'freight_insurance', 'customs_duty', 'customs_clearance', 'domestic_logistics', 'other_direct')),
  purchase_order_id INTEGER NULL REFERENCES purchase_order(id) ON DELETE RESTRICT,
  goods_receipt_id INTEGER NULL REFERENCES goods_receipt(id) ON DELETE RESTRICT,
  delivery_order_id INTEGER NULL REFERENCES delivery_order(id) ON DELETE RESTRICT,
  amount_cents INTEGER NOT NULL CHECK(amount_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'CNY',
  fx_rate INTEGER NOT NULL DEFAULT 100000000 CHECK(fx_rate > 0),
  cny_amount_cents INTEGER NOT NULL CHECK(cny_amount_cents >= 0),
  is_estimated INTEGER NOT NULL DEFAULT 0 CHECK(is_estimated IN (0,1)),
  evidence_notes TEXT NULL,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK(row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_cost_component_po ON cost_component(purchase_order_id);
CREATE INDEX idx_cost_component_gr ON cost_component(goods_receipt_id);
CREATE INDEX idx_cost_component_do ON cost_component(delivery_order_id);
```

#### 16.8.2 `cost_allocation_version`（费用分摊版本头）
```sql
CREATE TABLE cost_allocation_version (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cost_component_id INTEGER NOT NULL REFERENCES cost_component(id) ON DELETE RESTRICT,
  version_number INTEGER NOT NULL DEFAULT 1 CHECK(version_number >= 1),
  allocation_method TEXT NOT NULL DEFAULT 'purchase_amount_ratio' CHECK(allocation_method IN ('purchase_amount_ratio', 'manual')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'confirmed', 'superseded')),
  total_allocated_cny_cents INTEGER NOT NULL CHECK(total_allocated_cny_cents >= 0),
  confirmed_by_account_id INTEGER NULL REFERENCES account(id) ON DELETE RESTRICT,
  confirmed_at TEXT NULL,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX uq_cost_alloc_version ON cost_allocation_version(cost_component_id, version_number);
```

#### 16.8.3 `cost_allocation_entry`（分摊明细条目）
```sql
CREATE TABLE cost_allocation_entry (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cost_allocation_version_id INTEGER NOT NULL REFERENCES cost_allocation_version(id) ON DELETE RESTRICT,
  target_type TEXT NOT NULL CHECK(target_type IN ('inventory_item', 'inventory_batch')),
  inventory_item_id INTEGER NULL REFERENCES inventory_item(id) ON DELETE RESTRICT,
  inventory_batch_id INTEGER NULL REFERENCES inventory_batch(id) ON DELETE RESTRICT,
  allocated_cny_cents INTEGER NOT NULL CHECK(allocated_cny_cents >= 0),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_cost_entry_version ON cost_allocation_entry(cost_allocation_version_id);
CREATE INDEX idx_cost_entry_item ON cost_allocation_entry(inventory_item_id);
CREATE INDEX idx_cost_entry_batch ON cost_allocation_entry(inventory_batch_id);
```

#### 16.8.4 `cost_confirmation_event`（成本确认事件历史）
```sql
CREATE TABLE cost_confirmation_event (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  target_type TEXT NOT NULL CHECK(target_type IN ('inventory_item', 'inventory_batch')),
  target_id INTEGER NOT NULL,
  confirmation_status TEXT NOT NULL CHECK(confirmation_status IN ('pending', 'estimated', 'confirmed')),
  total_cost_cny_cents INTEGER NOT NULL CHECK(total_cost_cny_cents >= 0),
  notes TEXT NULL,
  confirmed_by_account_id INTEGER NOT NULL REFERENCES account(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_cost_confirm_event_target ON cost_confirmation_event(target_type, target_id);
```


## 2026-10-26 增补：更新说明、私有反馈（0038）

用户已明确要求执行 docs/implementation/2026-10-26-release-notes-feedback-plan.md。本增补批准该计划的两张辅助表，不修改原业务表或冻结枚举。
- system_release_read：account_id INTEGER FK account RESTRICT；release_id TEXT(1–64)；read_at UTC TEXT；复合主键(account_id,release_id)。发布内容为仅服务端代码清单，不建公告内容表。
- system_feedback：id INTEGER 自增；account_id FK account RESTRICT；client_request_id UUID、request_digest TEXT，联合唯一(account_id,client_request_id)；type bug/feature/ui；title 1–100、description 1–5000；status pending/in_progress/resolved/rejected；admin_reply <=3000，终态必填；handled_by_account_id FK account RESTRICT、handled_at；breadcrumbs_json 有效JSON且<=16KiB、diagnostics_cleared_at；client_build_id/server_build_id 1–64；row_version >=1；created_at/updated_at UTC。账号+创建时间+ID、状态+创建时间+ID索引。
- JSON允许范围相应新增此严格白名单诊断字段，最多15条；默认90天清空，仅反馈正文/答复保留，清理不推进业务版本。以0038 SQL及共享校验为精确约束依据。
- 新增及处理与审计原子提交；审计不保存正文、答复或轨迹。普通账号只读本人，管理员读/处理全部。已有账号删除是停用并保留身份的逻辑删除，无需新增物理删除路径；FK继续保护历史。
- 应用回退保留两张表，不删除数据、不重写已应用迁移。


## 2026-11-04 增补：公开信息获客研究候选

依据用户本轮明确要求完整接入每日公开研究、保存运行/项目包轮次/证据/来源/变化历史，本次增加独立研究域。物理定义见 `migrations/0041_public_acquisition.sql`，Drizzle见 `api/src/db/schema/acquisition.ts`，共享快照校验见 `shared/src/schemas/acquisition.ts`。新增 acquisition_run / acquisition_trace / acquisition_candidate / acquisition_observation / acquisition_group / acquisition_source 六表；不改正式客户、商机、合同及其状态机。研究快照与工具轨迹采用该域专用的经校验JSON列，这是本次明确需求的局部扩展，不改变其他领域JSON限制。

run.request_id唯一且active可空唯一，防重复触发与并行写；candidate.identity_key唯一、project_key用于项目计数、row_version乐观锁；observation按run/candidate/group唯一并追加保留。前后轮关系在经校验快照保存，必须有原文关系证据；不做相似机构强并。每日开关复用system_setting，写入与审计原子执行。运行/轨迹/候选字段、空值、枚举、索引及验收范围详见 `docs/implementation/2026-11-04-public-acquisition.md`。本轮仅本地与测试库已迁移，未应用Preview/生产。

2026-11-08 增补：迁移 `0042_acquisition_lead_group.sql` 增加可空 `acquisition_candidate.lead_key`，供有原文依据的轮次关系和人工确认的历史归组使用。一般记录按机构、类型、包与项目号归组，无项目号时还需具体事项标题和来源吻合。每组列表显示最新收录的版本，首次发现按组内最早时间，详情读取所有成员的实际观察记录。旧候选、观察快照与外键保留。

同日后续用户决定本机研究后上传：继续使用上述六表，不新增/删除表、不改外键、冻结字段/枚举或0041迁移。上传属于origin=manual，active保持NULL；run保存本机研究时间、方法与模型，real_validated固定0。trace保存重编编号后的本机记录、review_report及upload_manifest（内容SHA256和服务器上传时间）。上传审计、run、trace、候选、观察及来源状态在同一受守卫D1 batch内提交；显式分配run/trace ID前检查两表最大ID未变，候选原版本守卫继续生效。原每日开关值及历史云端记录保留但不再读取或执行。0041已应用Preview的历史回执见原交付文档，本次无新迁移。

### 2026-11-04 同日用户采用方案A：后续获客字段统一补齐

用户明确只完善后续搜索、上传与展示，不补查、改写或重传既有结果。候选JSON可选增加region（目标客户/项目地省市）、contacts（公开工作联系信息及机构角色）、suppliers（中标/供货/渠道方及范围、成交总额/设备单价）、keySpecs（原文核心参数短摘），均附evidenceIds，复用原文、独立读取、编号映射及追加历史，后续缺失不清除已核内容；预算/阶段/发布日期继续使用facts。复用现有payload_json，不新增表、migration、状态机或权限。同步当前资源说明、代码生成JSON Schema、下载能力包、唯一共享skill及内置/本地模板；冻结v2.4原方法不改。列表按阶段与事项、客户与地区、项目、产品与指标、预算、时效组合，原文链接及新发现/有变化保留，联系及供货信息在详情。旧priority改为可选输入，不采用其分类或新增算法、操作列、跟进状态。说明与验证见docs/implementation/2026-11-04-acquisition-fields-plan-a.md。

### 2026-11-05 增补：候选标签与本机综合定位

继续复用 `acquisition_candidate.payload_json`，不新增表、列、索引或 migration。预算事实可选增加 `amountWan`，仅保存原文金额可直接换算的人民币万元数；截止事实可选增加 `date`（公历 `YYYY-MM-DD`）；候选可选增加 `productFit` 与带 `basis/evidenceIds` 的 `exclusionFlags.import_restricted`。原文 `value`、证据、独立读取和表格核验仍是事实依据，结构化值不得由前端解析文字猜出。候选合并与事实变化比较同时覆盖上述结构化值；缺失时保留已有已核内容。已截标由页面按 `deadline.date` 与当前日期实时判断，不持久化陈旧状态。
