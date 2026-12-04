# 瑞顶科研仪器 CRM 系统设计文档

## 2026-11-06 增补：库存重点获客清单（用户明确采纳）

库存积压模块以筛出需要重点找客户的库存为主；按品牌＋型号＋规格对应产品汇总，逐台/逐批计算库龄和成本。默认≥180天可用库存已知成本≥5万元自动关注，近期成交不排除，有未锁货合同需求独立提醒。允许公司共用人工纳入/取消/恢复自动；异常及无可用库存暂停入选，缺成本不作零金额或低风险，人工关注新品明确未达到库龄。长期锁库和交期下沉详情，页面与后续获客读取同一清单；本次不执行真实获客或改变库存/合同状态机。此增补替代旧的P0/P1/P2个人分类及独立固定搜索种子设计，见 `docs/implementation/2026-11-06-inventory-focus-list.md`。

- 日期：2026-08-24（2026-09-12 扩充修订）
- 版本：v2.1（纳入进销存供应链扩展 V0.2 基线）
- 状态：业务实施基线（含 CRM V1 及供应链扩展第一阶段）
- 项目根目录：`D:\RD业务\CRM系统`
- 技术架构：`docs/architecture/2026-08-24-system-architecture.md`
- 物理数据模型：`docs/architecture/2026-08-24-physical-data-model.md`
- 供应链实施计划：`docs/implementation/2026-09-12-supply-chain-implementation-plan.md`

## 1. 产品定位

本系统不是通用的“公司—联系人—商机”式 CRM，而是服务于生态科研仪器代理业务的销售、供应链与客户资产系统。

系统围绕两条交织的业务主线建设：

> 客户销售主线：高校/研究所 → 学院/实验室/课题组 → 老师与采购角色 → 销售机会 → 合同与回款 → 交付设备 → 售后生命周期
>
> 履约供应链主线：已签合同明细 → 采购下单与物流跟踪 / 合同设备档案登记序列号 → 分批交付签收（新建发货即已发货） → 客户设备状态流转 → 售后闭环与成本追溯（2026-09-16 简化：删除供应分配与缺口强制前置）

系统覆盖销售、进销存供应链、合同回款和售后，但不扩展为复杂大企业 ERP。系统首先回答：

1. 哪些机构、课题组和老师值得长期经营？
2. 客户为什么买、经费从哪里来、预计什么时候采购？
3. 每个机会到了什么阶段，谁在决策，现在卡在哪里？
4. 合同签了多少、应回多少、实际回了多少、哪里逾期？
5. 哪些合同尚未落实货源，现货库存与已订未到供应如何分配？
6. 每台设备从哪里采购、目前在谁手中、分配给哪个合同？
7. 客户目前使用哪些设备，什么时候需要保修、维护、配件或升级？
8. 采购原价与直接费用是多少，是否已核实确认？

## 2. 系统范围与边界

### 2.1 包含范围

1. 客户机构地图与组织层级
2. 联系人、任职关系、研究方向与采购角色
3. 阶段化销售机会、产品方案、竞争信息和项目时间轴
4. 跟进记录、下一步行动和个人待办
5. 合同、合同明细、回款计划与实际回款
6. 产品供应链配置与供应商主数据
7. 序列号实物（一台一档）与数量库存批次（不建物理仓库地址，记录逻辑保管/用途/品质）
8. （已废弃，退出运行链路）合同明细需求缺口与供应分配
9. 采购单、采购物流批次、分批收货与厂家直发
10. 分批交付单、签收事实、现有客户设备占位绑定
11. 基础销售退回、采购退货、序列号纠正与数量调整
12. 采购成本、费用分摊组件、暂估/确认状态与多版本追溯
13. 我方及竞品设备存量台账、售后事件与保修联动
14. 站内提醒、管理看板、模块级权限、审计与数据归档

### 2.2 明确不做（第一阶段边界）

- 不做报价单及报价版本管理
- 不做独立销售订单系统（以已签署合同明细作为交付需求权威源）
- 不做物料清单（BOM）、MRP 复杂算料与复杂生产制造管理
- 不做复杂仓库层级、库位地址、实际存放地址主数据（仅维护公司/客户/供应商/维修点等逻辑保管状态）
- 不做多级采购审批流、备件库存管理与工程师排班
- 不做开票办理、会计凭证、财务总账和移动加权平均成本；2026-11-03 用户明确允许在合同中选填开票时间、发票类型（专票/普票）及发票号，仅登记资料
- 不做供应商付款完整台账、复杂退款补差与商机自动预测采购
- 不做正式经营利润展示页面（成本数据先行沉淀，后续利润基于 `actual_amount_cents` 结算）
- 不上传合同原件、照片等大附件文件（只登记关键信息）
- 不做邮件、短信或微信推送，仅站内提醒
- 不提供业务数据 Excel 导入导出界面；运维备份不受此限制
- 采购币种使用受控可选字典，默认 `CNY`，不使用自由文本币种；汇率使用定点整数算法，禁止 JS 浮点运算
- 系统不自动用 AI 修改业务数据；保留原始数据与审计线索

## 3. 用户、数据规模与设计原则

- 用户数：4 人，账号制登录。
- 数据规模：机构及下级组织数千、联系人万级以内、活动记录逐年增长至十万级以内。
- 使用场景：办公室 PC 浏览器为主，支持平板和手机浏览器的基本响应式，不做原生 App。
- 默认协作方式：获得相应模块查看权限的用户可查看该模块的全部公司数据；负责人字段用于责任归属，不用于数据隔离。
- 数据保护：业务记录原则上归档而非物理删除；永久删除仅管理员可执行且必须写入审计日志。
- 数据结构优先支持长期统计，不能用逗号分隔文本代替产品、研究方向、角色等关键关系。
- 金额统一使用人民币“分”为单位的 INTEGER；数量使用 INTEGER；业务日期使用 `YYYY-MM-DD`。
- `created_at`、`updated_at` 等时间点统一以 UTC ISO 8601 存储，展示和业务日期计算使用 Asia/Shanghai。

## 4. 总体关系

```mermaid
flowchart LR
    OU[机构/学院/实验室/课题组] --> CA[联系人任职关系]
    C[联系人] --> CA
    OU --> RP[科研项目]
    RP --> PN[采购需求]
    OU --> PN
    PN --> OP[销售机会]
    OP --> OS[商机联系人角色]
    C --> OS
    OP --> OPI[商机产品]
    P[产品型号库] --> OPI
    OP --> CT[合同]
    CT --> CPI[合同明细]
    P --> CPI
    CT --> PAY[回款计划/实际回款]
    CPI --> ASSET[设备台账]
    OU --> ASSET
    ASSET --> SC[售后事件]
    SC --> SA[售后处理记录]
    OP --> ACT[跟进/时间轴]
    PN --> ACT
    C --> ACT
    ACT --> TASK[下一步行动]
```

关键基数：

- 一棵机构树可以容纳任意层级，不强制所有单位都具备“学院—实验室—课题组”完整结构。
- 一个联系人可同时或先后属于多个组织节点。
- 一个科研项目可产生多个采购需求；一个采购需求可拆成多个销售机会。
- 一个商机可包含多个产品、多个联系人角色和多个竞争对象。
- 一个合同可关联多个商机并包含多个合同明细；一个合同明细可交付多台设备。
- 设备可来自我方合同，也可作为客户已有竞品设备独立登记。

## 5. 数据模型

以下为逻辑表设计。所有核心业务表均包含 `id`、`created_at`、`updated_at`；需要归档的表另含 `archived_at`、`archived_by_account_id`。

### 5.1 账号与权限

#### account

`id`、`username`（UNIQUE）、`password_hash`、`display_name`、`is_admin`、`is_active`、`last_login_at`、`created_at`、`updated_at`

#### account_permission

`account_id`、`module`、`can_view`、`can_edit`、`can_archive`、`can_view_contract_amount`、`can_view_actual_contract_amount`、`can_view_contract_buyer`、`can_view_payment_status`

- `(account_id, module)` UNIQUE。
- 模块：`customer_map`、`research`、`opportunity`、`work`、`contract`、`payment`、`asset`、`service`、`dashboard`、`system`；`work` 指跨客户、项目和商机的跟进与待办工作台。
- `can_edit` 同时包含新建与修改；归档单独由 `can_archive` 控制。
- `contract` 控制合同台账和生命周期，`payment` 控制回款计划、实收、应收台账与回款提醒；合同额、实际合同额、合同甲方、回款状态分别由四个合同字段开关控制。
- 管理员绕过模块权限，但所有敏感操作仍写审计日志。

#### session

`id`、`account_id`、`token_hash`（UNIQUE）、`expires_at`、`revoked_at`、`created_at`、`last_seen_at`

使用不可预测的随机会话令牌；Cookie 中只保存原始令牌，数据库只存哈希。停用账号、修改密码或主动退出时可立即撤销会话。

#### system_setting

`key`（PK）、`value_json`、`updated_by_account_id`、`updated_at`

仅保存可由管理员调整的非敏感业务参数，例如各商机阶段停滞阈值和默认提醒天数；密钥、密码和令牌必须使用 Cloudflare Secret，不得进入此表。

### 5.2 客户地图

#### organization_unit

| 字段 | 说明 |
|---|---|
| parent_id | 上级节点，可空；顶级节点通常为高校、研究所或企业 |
| type | `university` / `research_institute` / `academy` / `college` / `department` / `laboratory` / `research_group` / `station` / `enterprise` / `government` / `other` |
| name、short_name | 标准名称与简称 |
| normalized_name | 用于重复预警，不直接作为全局唯一约束 |
| province、city、address | 地理信息，子节点可继承上级展示 |
| website | 官方网站，可空 |
| is_internal | 是否为瑞顶自身公司节点；内部节点不计入客户覆盖率 |
| importance | `key` / `normal` / `low`，用于重点机构覆盖率 |
| owner_account_id | 主要维护负责人 |
| remark | 补充说明 |

规则：

- 禁止形成循环父子关系。
- 同一父节点下新增同名或近似名称时提示重复，但允许管理员确认保留。
- 组织节点合并时迁移全部关联关系，原节点归档并保留别名和审计记录。

#### organization_alias

`organization_unit_id`、`alias`、`normalized_alias`

用于保存学校简称、院系旧称和历史名称，提升搜索及去重能力。

#### entity_merge_map

`entity_type`、`source_id`、`target_id`、`merged_by_account_id`、`merged_at`、`reason`

保存机构、联系人和设备合并后的旧 ID 到新 ID 映射，避免历史链接和审计记录失去指向。

### 5.3 联系人、任职与研究方向

#### contact

`name`、`title`、`phone`、`email`、`wechat`、`office_address`、`profile_summary`、`owner_account_id`、`last_contact_at`、`remark`

#### contact_affiliation

`contact_id`、`organization_unit_id`、`position`、`is_primary`、`start_date`、`end_date`

- 联系人可以拥有多个当前或历史任职关系。
- 同一联系人最多有一个 `is_primary=1` 的当前任职。
- 调动单位时关闭旧任职而非覆盖历史数据。

#### research_topic

`name`（UNIQUE）、`parent_id`（可空）、`is_active`、`sort_order`

初始词表包括土壤呼吸、碳循环、植物生理、光合作用、水文、微气象、涡度相关、温室气体、生态系统通量和环境监测；管理员可以维护。

#### organization_topic / contact_topic / research_project_topic / procurement_need_topic

各关系表保存对应实体与 `research_topic` 的多对多关系，并对二元组合建立 UNIQUE 约束。

### 5.4 科研项目与采购需求

#### research_project

| 字段 | 说明 |
|---|---|
| organization_unit_id | 项目主要归属组织 |
| leader_contact_id | 项目负责人，可空 |
| name | 项目、课题或平台建设名称 |
| project_type | 基金项目/重点实验室/平台建设/科研课题/其他 |
| funding_source | 国家自然科学基金、单位经费等规范文本，可空 |
| project_code | 项目编号，可空 |
| status | `planning` / `applying` / `approved` / `active` / `completed` / `cancelled` |
| budget_cents | 项目总预算，可空，不等同于仪器采购预算 |
| start_date、end_date | 可空 |
| owner_account_id | 内部负责人 |
| description | 项目背景和研究目标 |

#### procurement_need

| 字段 | 说明 |
|---|---|
| research_project_id | 来源科研项目，可空 |
| organization_unit_id | 实际需求课题组/实验室，必填 |
| primary_contact_id | 主要需求联系人，可空 |
| title | 采购需求名称 |
| research_purpose | 要解决的科研问题、实验场景 |
| technical_requirements | 已知技术指标和应用条件 |
| budget_source | 经费来源 |
| budget_status | `unknown` / `applying` / `pending` / `approved` / `available` / `insufficient` / `cancelled` |
| budget_cents | 预计可用于本需求的预算，可空 |
| budget_expected_date | 预计批复/到位日期，可空 |
| expected_purchase_date | 预计采购日期，可空 |
| procurement_method | `undecided` / `direct` / `inquiry` / `competitive` / `tender` / `other` |
| status | `identified` / `validating` / `active` / `fulfilled` / `cancelled` |
| fulfillment_result、fulfilled_date | 我方成交/竞品成交/取消采购/其他；仅完成时填写 |
| current_blocker | 当前最大阻塞 |
| owner_account_id | 内部负责人 |

需求与商机分开：需求描述客户要解决的问题；商机描述我方如何参与并争取订单。需求取消不等于某个商机失败，需求也可能由竞品成交。

### 5.5 产品与商机

#### product

`brand`、`model`、`name`、`category`、`description`、`is_active`

- `(brand, model)` UNIQUE。
- 历史产品停用而不删除，确保历史合同和设备仍可追溯。

#### opportunity

| 字段 | 说明 |
|---|---|
| procurement_need_id | 关联需求；潜在线索阶段可空，进入需求确认阶段前必须补齐 |
| previous_opportunity_id | 从已关闭商机重新启动时指向原商机，可空 |
| organization_unit_id | 主要客户组织节点，必填 |
| title | 简短业务标题，不用来代替产品结构 |
| owner_account_id | 商机负责人 |
| status | `open` / `on_hold` / `won` / `lost` |
| stage | 见第 6.1 节；关闭后保留最后阶段 |
| amount_cents | 当前预计含税金额 |
| expected_close_date | 预计签约日期 |
| win_probability | 0–100；默认由阶段带出，可人工调整并写明理由 |
| parameter_influence | `none` / `discussing` / `partially_adopted` / `strongly_aligned` / `confirmed` |
| current_blocker | 当前最大阻塞 |
| next_action_summary、next_action_due_date | 冗余摘要，用于列表快速查看；由未完成待办同步 |
| last_meaningful_activity_at | 最近一次有效推进时间，用于停滞分析 |
| won_date、lost_date、lost_reason | 结局信息 |
| hold_reason、resume_date | 暂停原因和建议恢复跟进日期，可空 |
| source | 展会/转介绍/主动开发/老客户/官网/其他 |
| remark | 补充说明 |

#### opportunity_product

`opportunity_id`、`product_id`、`quantity`、`estimated_unit_price_cents`、`solution_role`、`remark`

商机预计金额默认取产品行合计，但允许因打包折扣人工覆盖；覆盖时记录原因。

#### opportunity_stakeholder

`opportunity_id`、`contact_id`、`role`、`influence_level`、`attitude`、`remark`

- `role`：实际使用者、技术选型者、项目负责人、经费负责人、采购经办人、最终决策者、招标代理、其他。
- `attitude`：支持、中立、反对、未知。
- 同一联系人可承担多个角色。

#### opportunity_competitor

`opportunity_id`、`competitor_name`、`product_text`、`status`、`strengths`、`weaknesses`、`remark`

竞品型号允许先用文本记录，避免为并不代理的全部竞品建立完整产品库。

#### opportunity_stage_history

`opportunity_id`、`from_stage`、`to_stage`、`changed_by_account_id`、`changed_at`、`reason`

任何阶段变化都追加历史记录，不覆盖历史。

### 5.6 跟进、时间轴与待办

#### activity

| 字段 | 说明 |
|---|---|
| type | 电话/微信/邮件/拜访/演示/方案/会议/招投标/合同/交付/售后/备注 |
| occurred_at | 实际发生时间 |
| organization_unit_id、contact_id | 可空 |
| research_project_id、procurement_need_id、opportunity_id | 可空 |
| subject、content | 标题和原始跟进内容 |
| outcome | 沟通结果 |
| is_meaningful_progress | 是否构成商机有效推进 |
| created_by_account_id | 记录人 |

至少关联一个业务对象。商机详情时间轴聚合活动、阶段变化、待办完成、合同、回款、交付和售后事件。

#### task

`title`、`description`、`assignee_account_id`、`due_at`、`priority`、`status`（待办/完成/取消）、`completed_at`、`organization_unit_id`、`contact_id`、`procurement_need_id`、`opportunity_id`、`service_case_id`、`source_activity_id`、`created_by_account_id`

- 一条活动可以直接创建下一步待办。
- 商机处于 `open` 时原则上应存在负责人和下一步行动；缺失时在数据质量区提示，而不是阻止临时保存。

### 5.7 合同与回款

#### business_number_counter

`document_type`、`business_date`、`last_seq`，`(document_type, business_date)` 为复合主键。V1 用于合同号和售后编号。

#### contract

| 字段 | 说明 |
|---|---|
| contract_no | `RD` + `YYMMDD` + 三位序号，UNIQUE |
| title | 合同名称 |
| status | `draft` / `signed` / `performing` / `completed` / `cancelled` |
| sign_date、effective_date | 签订与生效日期 |
| amount_cents | 含税合同总额 |
| owner_account_id | 合同负责人 |
| payment_terms | 付款条款摘要 |
| delivery_requirement | 交付要求 |
| acceptance_requirement | 验收要求 |
| completion_note | 提前关闭或特殊结案说明，可空 |
| cancelled_reason | 作废原因，可空 |
| created_by_account_id | 创建人 |

#### contract_opportunity

`contract_id`、`opportunity_id`，二元组合 UNIQUE。

#### contract_party

`contract_id`、`organization_unit_id`、`role`、`name_snapshot`、`address_snapshot`、`contact_snapshot`

- `role`：当前可维护购买方、付款方、开票方、最终用户、收货方；`seller` 仅兼容读取历史快照。
- 合同方均可选；仅当合同已有产品明细时，签署前必须指定最终用户。销售方固定为瑞顶，不在每份合同中重复维护；同一机构可承担多个客户侧角色。
- 保存签订时快照，后续机构资料修改不改变历史合同信息。

#### contract_item

`contract_id`、`seq_no`、`product_id`（可空）、`brand_snapshot`、`model_snapshot`、`description`、`quantity`、`unit_price_cents`、`amount_cents`、`warranty_months`、`warranty_start_rule`（交付/安装/验收/指定日期）

- `(contract_id, seq_no)` UNIQUE。
- 所有明细 `amount_cents` 合计必须等于合同总额，草稿可以暂时不相等，签署前必须校验通过。

#### payment_installment

`contract_id`、`seq_no`、`name`、`due_date`、`amount_cents`、`condition_text`、`cancelled_at`

#### payment_receipt

`payment_installment_id`、`received_date`、`amount_cents`、`method`、`reference_no`、`remark`、`reversal_of_receipt_id`（可空）、`voided_at`、`voided_by_account_id`、`void_reason`、`created_by_account_id`

- 一期可有多次实际回款，支持部分回款。
- 期次状态动态计算：未到期、待回款、部分回款、已结清、逾期。
- 非作废回款计划金额合计必须等于实际合同额；合同签署前强校验。实际合同额调整时同步调整末期有效计划，并拒绝低于有效实收的金额。
- 实收合计不得超过对应期次金额；特殊多收由管理员调整计划后再登记，避免形成无法解释的账差。
- 回款记录录错时采用冲正/作废并保留审计，不直接无痕删除。

### 5.8 设备存量与售后

#### asset

| 字段 | 说明 |
|---|---|
| source_type | `our_contract` / `competitor` / `customer_reported` / `unknown` |
| contract_item_id | 我方销售时关联合同明细，否则可空 |
| product_id | 我方产品可关联产品库，竞品可空 |
| brand、model | 设备品牌和型号快照/竞品文本 |
| serial_no | 序列号，可空；非空时按品牌建立重复预警 |
| owner_organization_unit_id | 资产所有单位 |
| installed_organization_unit_id | 实际安装/使用课题组或站点 |
| custodian_contact_id | 主要使用或保管联系人，可空 |
| quantity | 无法逐台获得序列号时可合并记录数量；我方有序列号设备原则上一台一条 |
| purchase_date、delivery_date、install_date、acceptance_date | 可空 |
| warranty_start_date、warranty_until | 可空；根据合同明细的起算规则生成，允许授权修正 |
| lifecycle_status | `planned` / `delivering` / `installing` / `active` / `repairing` / `idle` / `transferred` / `retired` |
| service_owner_account_id | 售后负责人 |
| last_service_date、next_service_due_date | 服务摘要 |
| condition_note、remark | 设备状况和补充信息 |

保修状态查询时计算为未开始、在保、即将到期、过保或未知，不单独落库存储。

#### asset_history

`asset_id`、`event_type`、`event_date`、`from_organization_unit_id`、`to_organization_unit_id`、`from_status`、`to_status`、`description`、`created_by_account_id`、`created_at`

用于记录交付、安装、调拨、停用、重新启用和报废等设备生命周期事件。设备当前字段保存最新状态，历史表保存变化过程。

#### service_case

| 字段 | 说明 |
|---|---|
| case_no | 售后编号，UNIQUE |
| asset_id | 兼容主设备，必填；与设备关联表第 1 台同步 |
| related_case_id | 复发、后续处理时关联原售后事件，可空 |
| reported_by_contact_id | 报修/需求联系人，可空 |
| type | 故障维修/预防维护/校准/耗材配件/安装/培训/巡检/其他 |
| priority | 低/普通/高/紧急 |
| status | `new` / `diagnosing` / `waiting_customer` / `waiting_part` / `scheduled` / `in_progress` / `resolved` / `closed` / `cancelled` |
| subject、problem_description | 问题摘要和原始描述 |
| owner_account_id | 内部负责人 |
| reported_at、scheduled_at、resolved_at、closed_at | 关键时间 |
| charge_type | `warranty` / `paid` / `free_service` / `undecided` |
| estimated_fee_cents、actual_fee_cents | 可空 |
| resolution | 解决方案与最终结果 |

售后编号格式为 `SV` + `YYMMDD` + 三位序号，例如 `SV260824001`，与合同号共用通用业务编号计数器但按 `document_type` 独立计数。

#### service_case_asset

`service_case_id`、`asset_id`、`seq_no`、`created_at`。一条售后必须关联 1–50 台设备，允许跨合同；合同号、甲方和实际使用者由设备反向推导。进入 `resolved`、`closed` 或 `cancelled` 后禁止调整。服务内容沿用维修、安装、培训、巡检等类型，服务方式由 `is_online` 独立表达为远程指导、现场服务或未填写。

#### service_action

`service_case_id`、`action_at`、`handler_account_id`、`action_type`、`description`、`result`、`next_action`、`voided_at`、`voided_by_account_id`、`void_reason`、`created_at`

#### service_part

`service_case_id`、`product_id`（可空）、`part_name`、`quantity`、`unit_price_cents`、`amount_cents`、`remark`

V1 只记录实际使用的配件和费用，不扣减库存。

### 5.9 提醒与审计

#### notification

`recipient_account_id`、`type`、`title`、`message`、`entity_type`、`entity_id`、`dedup_key`、`remind_at`、`read_at`、`resolved_at`、`created_at`

- `(recipient_account_id, dedup_key)` UNIQUE；`dedup_key` 必须包含条件发生批次或版本，使同一对象解决后再次发生时可以生成新通知。
- `read_at` 表示用户看过，`resolved_at` 表示业务条件已经消失，两者不能混用。
- 点击通知跳转到最具体对象，例如回款期次、待办或设备，而不是只跳到合同列表。
- 回款逾期以合同为判断单位：最近一次有效发货满 90 天后，累计有效到款仍低于实际合同额才提醒；多次发货以最近一次发货日为准，无发货不提醒。
- 通知内容服从目标业务模块的查看权限，负责人或执行人身份不构成越权依据。设备保修、回款逾期、待办、商机、售后预约分别要求 `asset`、`payment`、`work`、`opportunity`（兼容 `research`）、`service` 查看权限；无权限时不生成新通知，已有通知也不进入列表、分页总数或未读角标，且不可通过读/未读接口操作。管理员绕过模块权限；无业务对象的 `system` 通知仍按明确收件人可见。

#### audit_log

2026-10-15 用户确认的增量：操作记录覆盖所有模块、后台及自动效果，记录真实身份、安全前后值、版本、来源及幂等关系；成功日志与同库业务原子提交，旧日志不改写。依赖链必须先撤后续再撤前步，各分支均处理后才可撤上游，每次只撤选定一步；已撤历史保留且不再阻塞，版本继续增长。

首个撤销为管理员从操作记录撤销未归档新合同的完成（completed→performing），保留回款、发货、设备、商业明细及原完成说明，原因另记。历史合同以环境首次启用时固定边界排除；不补旧证据。普通完成仍仅以回款结清为闸门，管理员可提前完成，不增加全部发货/验收要求。其他反向动作另按领域实施，未支持的后续步骤明确阻塞。详见[执行交接](../../implementation/2026-10-15-audit-log-execution-handoff.md)。

`account_id`、`action`、`entity_type`、`entity_id`、`before_json`、`after_json`、`ip_hash`、`created_at`

审计范围包括登录失败、权限变更、密码重置、归档/恢复、永久删除、合同及回款修改、设备转移和售后结案。

## 6. 核心业务规则

### 6.1 商机阶段

商机使用以下固定阶段：

| 阶段 | 判定标准 | 默认概率 |
|---|---|---:|
| `lead` 潜在线索 | 已发现可能的客户兴趣或应用场景 | 5% |
| `need_confirmed` 需求确认 | 明确科研问题、使用者和基本应用条件 | 15% |
| `project_formed` 项目形成 | 已有课题、平台建设或明确采购计划 | 25% |
| `budget_confirmed` 预算确认 | 经费已批复/可用，金额和时间基本明确 | 45% |
| `solution_proposed` 技术方案 | 已提交并讨论正式技术方案或演示 | 60% |
| `spec_aligned` 参数锁定 | 核心技术路线被采纳，参数明显有利于我方 | 75% |
| `procurement` 采购/招标 | 已进入询价、采购审批或招标程序 | 85% |
| `commercial` 商务确认 | 中标或商务条款基本确定，等待合同 | 95% |

补充规则：

- `won`、`lost`、`on_hold` 是结局/运行状态，不作为漏斗阶段。
- 正向、跳级和退回均允许，但必须写入阶段历史；退回或跨两级以上要求填写原因。
- 商机在正式中标、收到书面成交通知或合同签署时标记 `won`，具体证据写入活动记录。
- `lost` 必须填写失败原因：无预算、项目取消、竞品中标、参数不符、价格、关系不足、时间不确定、其他。
- 已关闭商机重新启动时创建新商机并关联原商机，不覆盖原结局。

### 6.2 商机健康度与停滞

- `last_meaningful_activity_at` 仅在有效推进活动或阶段变化时更新，普通备注不能刷新停滞时间。
- 默认停滞阈值：潜在线索/需求确认 30 天，项目形成/预算确认 45 天，技术方案以后 21 天；管理员可配置。
- 进行中商机若没有未完成下一步行动，显示“缺少下一步”。
- 预计成交金额、预计日期、概率、阶段任一变化均写入审计或历史记录。
- `status='won'` 时必须且只能填写 `won_date`；`status='lost'` 时必须且只能填写 `lost_date` 和 `lost_reason`；`on_hold` 必须填写暂停原因。

### 6.3 合同号原子生成

- 格式：`^RD\d{9}$`，例如 `RD260824001`；每天最多 999 个编号。
- 以北京时间业务日期为计数键。
- 创建合同时使用同一个 `D1Database.batch()`：第一条语句对 `business_number_counter` 的合同类型当日记录执行 UPSERT 并递增；第二条 `INSERT contract ... SELECT last_seq FROM business_number_counter` 在数据库内拼接合同号。
- D1 batch 顺序执行且整体事务化；任一语句失败则全部回滚，因此不会重复或消耗空号。
- `contract_no` 建立 UNIQUE 约束；并发冲突作为异常记录并自动重试整个 batch，最多 3 次。

### 6.4 合同、商机和设备联动

1. 合同从商机创建时带入客户角色、产品和预计金额，但保存为合同快照，之后互不覆盖。
2. 合同状态改为 `signed` 前必须校验合同金额等于明细金额、回款计划金额等于实际合同额。
3. 关联合同签署后，对应商机可批量标记为 `won`，但必须由用户确认，系统不静默修改。
4. 我方合同明细可按数量生成设备占位记录；序列号、安装地点和安装日期可在交付时补齐。
5. 合同取消不自动删除设备或回款，必须先处理关联数据并保留取消原因。
6. 合同完成原则上要求应验收设备均已验收且回款全部结清；确需提前关闭时仅管理员可操作并填写原因。

### 6.5 回款状态

- 未到期：实收为 0 且今天不晚于到期日。
- 待回款：到期日为今天且未结清。
- 部分回款：实收大于 0 但小于计划金额；逾期标识单独计算。
- 已结清：实收等于计划金额。
- 逾期：今天晚于到期日且未结清。
- 合同回款进度 = 全部有效实收金额 / 实际合同额。

### 6.6 设备生命周期与售后

- 设备所有单位与安装使用单位分别记录，支持研究站、课题组和付款单位不一致的情况。
- 设备调拨不覆盖历史；转移时记录审计，并同步更新安装单位和联系人。
- 售后事件状态到 `resolved` 表示技术问题已解决；到 `closed` 表示结果、费用和客户确认均已补齐。
- 售后结案后若再次出现问题，新建事件并关联原事件，不重开覆盖历史。
- 服务处理记录只追加；录入错误可作废并写审计，不允许无痕改写历史过程。

### 6.7 通知生成

Workers Cron 每日 UTC 23:00（北京时间 07:00）扫描：

1. `今天 ≤ warranty_until ≤ 今天+30天`：通知设备售后负责人；已过保不再产生“即将到期”通知。
2. 回款期次逾期且未结清：通知合同负责人及有合同管理权限的管理员。
3. 待办到期/逾期：通知待办执行人。
4. 商机达到停滞阈值或缺少下一步：通知商机负责人。
5. 售后预约次日到期：通知售后负责人。

同一接收人、同一对象、同一提醒周期只生成一条有效通知。业务条件消失时标记 `resolved_at`，不擅自标记用户已读。

### 6.8 数据质量

- 未知信息使用空值或明确的“未知”枚举，禁止为了通过表单而猜测预算、日期或设备信息。
- 机构按规范名和别名、联系人按手机号/邮箱/微信、设备按品牌和序列号进行重复预警。
- 组织、联系人和设备的合并操作必须先展示受影响关系，完成后保留原 ID 对新 ID 的重定向记录。
- 首页提供数据质量入口，集中显示缺少组织归属的联系人、需求确认后仍无主要联系人、进行中商机无下一步、我方设备缺少序列号/安装日期等问题。
- 数据质量警告默认不阻止早期线索保存；合同签署、回款登记和售后结案等关键节点执行强校验。

## 7. 页面与交互

### 7.1 登录与初始化

- 首次初始化管理员必须同时满足：账号表为空、提供部署时配置的一次性 `BOOTSTRAP_TOKEN`。
- 初始化成功后立即关闭初始化入口并提示删除该 Secret。
- 登录页不公开提供普通注册；账号只能由管理员创建。

### 7.2 首页看板

只展示可行动的信息：

- 各阶段商机数量、金额及加权金额
- 未来 6 个月预计成交金额
- 停滞商机与缺少下一步的商机
- 重点高校/研究所覆盖率、活跃项目和活跃需求数（归属“客户与机构”权限）
- 首页重点高校/研究所分布仅统计未归档、非内部、已标记为重点且已填写省份的机构，与是否存在销售机会无关。
- 按产品/研究方向的活跃机会分布
- 本月成交金额（按 `won_date`）
- 应收、已收、逾期回款
- 30 天内保修到期设备和未关闭售后事件
- 我的今日/逾期待办

Widget 必须跟随模块查看权限，统计口径可点击查看明细；回款 Widget 使用 `payment:view`，应收、未收和逾期金额还要求实际合同额字段权限，合同金额 Widget 仍要求合同额字段权限。

### 7.3 客户地图

- 左侧组织树，右侧组织概览。
- 支持名称、别名、地区、类型、研究方向、负责人、重要程度筛选。
- 详情页展示联系人、研究方向、科研项目、采购需求、商机、合同、设备和统一时间轴。
- 提供节点移动、合并、归档操作，并在执行前预览受影响关联数据。

### 7.4 联系人

- 支持按姓名、单位、职称、研究方向、最后联系日期搜索。
- 详情展示当前/历史任职、参与项目、商机角色、设备关系、跟进和待办。
- 手机、邮箱或微信重复时提示潜在重复联系人。

### 7.5 科研项目与采购需求

- 项目详情包含研究方向、经费来源、负责人、关联需求和时间轴。
- 需求详情突出预算状态、预计采购时间、采购方式、技术要求和当前阻塞。
- 需求可一键创建商机并带入机构、联系人、预算和研究方向。

### 7.6 商机 Pipeline

- 看板视图按固定阶段拖动；列表视图支持组合筛选和批量更换负责人。
- 卡片至少显示金额、预计日期、预算状态、参数影响、负责人、停滞天数和下一步。
- 详情页包含概览、产品方案、联系人角色、竞品、时间轴、待办、合同六个区域。
- 拖动阶段时记录历史；不满足建议字段时警告但不机械阻断业务。

### 7.7 跟进与待办

- 提供“快速跟进”输入：选择关联对象、输入原始记录、结果、是否有效推进和下一步。
- 待办支持我的/全部、今日/逾期/未来、优先级筛选。
- 完成待办时可以同时填写结果并生成后续待办。

### 7.8 合同与回款

- 合同列表支持合同号、签约方、最终用户、负责人、日期和状态搜索。
- 合同记录同时展示合同金额与可编辑的实际合同额；实际合同额默认等于合同金额。合同金额用于产品明细与签署校验，实际合同额用于回款计划、应收、未收、回款进度、结清和逾期判断。
- 合同列表可切换按 `草稿→已签署→执行中→已完成→已作废` 的进度顺序；总览展示按北京时间自然年、签约日期汇总的本年已签合同额（仅已签署/执行中/已完成、未归档）。
- 合同编辑分为基本信息、合同方、产品明细、回款计划、实际回款、设备交付和变更记录。
- 合同详情在发货信息下展示最近 5 条关联售后，并可在当前页发起跨合同多设备售后。
- 回款看板按合同和期次展示应收、实收、未收、到期日和逾期天数。
- 不上传合同文件，只登记结构化关键信息。

### 7.9 设备台账

- 支持序列号、品牌、型号、机构、联系人、来源、设备状态和保修状态搜索。
- 设备详情展示来源合同、安装位置、设备生命周期、所有售后事件和统一时间轴。
- 提供“超过 5 年”“即将过保”“长期未维护”“竞品设备”等快捷筛选。

### 7.10 售后中心

- 按状态、优先级、负责人、任意关联设备、合同、客户和类型筛选售后事件。
- 售后详情按合同分组展示多台设备，并允许在非终态调整设备关系。
- 合同详情、设备详情与售后中心复用新建入口，支持搜索并加入跨合同或无合同设备。

### 7.11 通知、字典与系统管理

- 通知中心区分未读和已解决，支持跳转业务对象。
- 产品型号、研究方向和可配置阈值由管理员维护。
- 系统管理包括账号、启停用、密码重置、权限矩阵、审计查询和归档恢复。

## 8. 权限与数据保护

- 2026-10-24 用户采纳的经营分析补齐：销售成交价沿用合同查看及金额字段权限，买方需另有甲方字段查看权；无权限的买方不得进入默认回退、搜索、汇总、图表和明细。采购成本分析沿用采购查看权；销售/采购页签按各自权限开放。RFM、月报和贡献的既有授权保持，账号设置说明月度利润权限覆盖月报及贡献。独立 `supply_cost` 已随 2026-09-13 减法停用，后文相关早期条款以该决定及现行模块授权为准。详见 `docs/implementation/2026-10-24-analysis-permission-fix.md`。

- 后端对每个 `/api/*` 路由强制执行模块权限；前端隐藏按钮不构成权限控制。
- V1 模块内数据公司共享，不做“只能看自己的客户”；如未来团队扩大，再增加数据范围权限。
- 活动和待办由 `work` 模块控制；打开关联对象时仍需具备该对象所属模块的查看权限，防止通过链接绕过权限。
- 普通用户只有查看、编辑和归档；管理员才有永久删除能力。
- 被合同、回款、设备或售后引用的主数据不得直接删除。
- 合同签署后，关键金额、合同方和产品明细修改需填写变更原因并写审计。
- 回款、设备转移、售后结案等关键动作记录操作人和操作时间。

## 9. 技术架构

```text
浏览器（Vue 3 + Element Plus SPA）
   │ HTTPS
Cloudflare Worker（单一部署单元）
   ├─ 静态资产托管（web/dist）
   └─ Hono API（/api/*）
        │
Cloudflare D1（SQLite 语义）

Workers Cron：每日生成站内通知和更新可计算摘要
```

- 使用 Worker Static Assets + Worker API 单项目部署，一条 `wrangler deploy` 完成发布。
- 仓库结构：`web/` 前端、`api/` 后端、`shared/` 共享类型、`migrations/` D1 迁移。
- D1 免费版单数据库上限按 500MB 规划；账号免费存储总额度 5GB。当前规模足够，但活动表和审计表必须建立索引并分页查询。
- 主要索引：组织父节点/规范名、联系人规范手机号/邮箱、项目状态、需求预算状态及采购日期、商机负责人/阶段/预计日期/最近推进时间、合同号/签约日期、回款到期日、设备序列号/安装组织/保修日期、售后状态/负责人、待办执行人/到期日、通知接收人/未读状态。

## 10. 安全、恢复与运维

- 密码使用 WebCrypto PBKDF2-SHA-256、随机盐和经基准测试的高迭代次数；参数随哈希一起存储，便于以后升级。
- 会话 Cookie 设置 `HttpOnly`、`Secure`、`SameSite=Lax`；所有变更请求校验 `Origin`，避免 CSRF。
- 所有 SQL 参数化；枚举、金额、日期、文本长度同时在 API 和数据库约束层校验。
- API 返回不包含密码哈希、会话哈希等敏感字段；日志不记录 Cookie、密码和完整个人联系方式。
- 使用 Cloudflare D1 Time Travel 作为短期误操作恢复手段（免费计划保留 7 天、付费计划保留 30 天）；该能力自动开启。每次生产迁移前仍获取并记录当前恢复书签，再验证迁移。
- 独立备份 Worker 的 Cron Trigger 每天北京时间 02:30 创建 Cloudflare Workflow，将生产 D1 的完整 SQL 导出至私有 R2，文件不覆盖，保留 180 天。另每月至少下载一份加密备份至公司受控位置；这些备份不是用户侧 Excel 导出功能。
- 主 CRM Worker 不绑定备份 R2；D1 导出 Token 仅保存在独立备份 Worker secret。恢复保持运维侧受控，禁止在业务网页提供一键覆盖生产库。
- 手动部署前执行数据库迁移、自动测试和构建；迁移必须可重复执行且禁止直接修改已上线迁移文件。

## 11. 测试策略

### 11.1 单元测试

- 机构树循环检测、合并与归档规则
- 商机阶段转换、停滞和概率计算
- 合同号生成、并发及回滚
- 合同明细/回款计划金额校验与部分回款状态
- 保修截止日与提醒时间窗
- 通知按接收人去重和解决逻辑
- 模块权限、会话撤销、密码验证

### 11.2 D1 集成测试

使用 `@cloudflare/vitest-pool-workers` 和真实本地 D1 覆盖：

- 核心表外键、UNIQUE、CHECK 和归档约束
- 从需求、商机、合同、设备到售后的完整主流程
- 不同权限账号访问所有关键 API
- 合同号高并发创建、回款并发登记和通知 Cron 重复执行
- 合同取消、组织合并、设备转移等高风险操作

### 11.3 前端端到端与验收

对登录、客户树、快速跟进、Pipeline 拖动、合同签署校验、部分回款、设备交付、售后结案执行 Playwright 冒烟测试。其余界面使用按角色编写的人工验收清单。

## 12. 看板指标口径

- 活跃商机：`status='open'`。
- 漏斗金额：活跃商机按当前阶段汇总 `amount_cents`。
- 加权金额：`amount_cents × win_probability / 100`。
- 本月成交：`status='won'` 且 `won_date` 位于北京时间本月。
- 未来 6 个月预计订单：活跃商机的 `expected_close_date` 位于未来 6 个自然月。
- 停滞商机：距 `last_meaningful_activity_at` 超过当前阶段阈值；从未推进则从创建时间计算。
- 机构已建立关系：机构树下至少有一名未归档联系人且过去 12 个月有活动。
- 活跃项目：科研项目状态为 planning/applying/approved/active。
- 活跃采购需求：需求状态为 identified/validating/active。
- 应收金额：实际合同额（有效回款计划金额合计必须与其一致）；实收金额：有效回款记录合计；逾期金额：已逾期期次计划额减实收额。
- 设备年龄：有购买日期优先按购买日期，否则按安装日期；两者均无则显示未知，不猜测。

## 13. V1 实施切片

V1 作为一个完整版本交付，但按以下顺序实施和验收，避免多模块同时返工：

1. 基础底座：账号权限、产品/研究方向字典、机构树、联系人、审计和归档。
2. 销售核心：科研项目、采购需求、商机阶段、联系人角色、跟进和待办。
3. 商务闭环：合同、合同明细、回款计划、部分回款和逾期通知。
4. 交付与售后：设备台账、竞品存量、售后事件、处理过程和保修提醒。
5. 经营视图：首页看板、跨实体时间轴、数据质量提示和完整验收。

每个切片完成数据库迁移、API、页面、自动测试和验收后再进入下一切片；所有切片均属于 V1 范围。

## 14. 已确认实施默认值

以下内容已写入 V1 实施基线，编码 AI 不得自行改变：

1. V1 模块内数据对有权限成员全员可见，不按负责人隔离。
2. 商机采用第 6.1 节的八个固定阶段，允许有原因地跳级或退回。
3. 我方和竞品设备均进入统一设备台账。
4. 合同和售后均纳入 V1，但报价、库存、财务总账和复杂审批不纳入。
5. 业务数据默认归档，永久删除仅管理员可执行。
6. 当前技术方案采用 Hono + Vue 3 + Element Plus；若实施前换框架，业务模型和规则保持不变。

## 15. 进销存供应链业务设计基线（扩展第一阶段）

根据 `CRM_进销存供应链系统设计方案.md` V0.2 与 `docs/implementation/2026-09-12-supply-chain-implementation-plan.md`，供应链扩展遵循以下设计基线：

### 15.1 系统定位与复用边界

1. **履约权威来源**：合同及合同明细（`contract_item`）是销售履约需求的唯一来源，不建立独立销售订单。
2. **客户设备衔接**：合同签署生成的 `asset` 是客户设备台账与占位。合同明细已维护逐台序列号，发货时直接选择合同产品行下已有设备序列号，带入 `target_asset_id` 并推进设备生命周期，禁止交付时重复新增设备记录。
3. **交付事实单源**：以交付单（`delivery_order`）与明细作为发货、回款逾期判断、时间线和设备来源的唯一事实源；废除旧 `contract_shipment` 的全量替换写入方式。
4. **合同完成与逾期口径**：合同完成闸门保持不变（以回款结清为普通用户闸门，管理员可提前完成），不新增“全部发货或验收才能完成”的硬性条件。回款逾期仍以合同最近有效发货满 90 天且未结清计算。

### 15.2 核心业务实体与生命周期

```text
已签合同明细（合同设备档案登记序列号）
  → 采购下单与物流批次跟踪 / 现货入库（台账独立维护，不再作为发货的前置阻断）
  → 分批交付（新建保存即为已发货 shipped，原子写入交付日期、推进设备状态、写审计）
  → 客户签收（分明细补登签收 delivered）
  → 冲销/纠错（支持新式发货冲销与历史库存型发货兼容冲销）
```

1. **产品供应链配置**：
   - 模式支持 `serial`（序列号商品，一台一档）、`batch`（数量批次商品）、`none`（服务或不管理库存）。
   - 明确计量单位 `unit` 与是否自动建设备档案 `creates_customer_asset`。
2. **供应商与采购**：
   - 维护独立供应商主数据，可选关联现有机构单位；支持默认币种与产品供应商关联。
   - 采购单（`purchase_order`）状态：`draft` → `ordered` → `closed`（或 `cancelled`）。未收、部分收货和全部收货由收货事实计算。
   - 支持多物流批次（`purchase_logistics_batch`）记录分批发运、境内/跨境 ETA 与跟踪号。
   - 厂家直发通过同一采购、收货确认与交付模型记录，以事件时间如实反映，不虚构公司进出库。
3. **实物身份与数量批次（不建物理仓库）**：
   - `inventory_item`：序列号商品稳定实物身份，品牌 + 序列号全生命周期唯一。
   - 状态正交解耦：归属（公司/客户/供应商）、保管（公司/供应商/运输中/客户/维修点/未知）、用途（待售/样机/自用）、品质（待检/合格/维修/不合格/报废）。
   - `inventory_batch`：数量商品按批次维护当前可用余额，所有余额变更必须有不可变流水（`inventory_movement`）支撑，并支持从有效流水重算校验。
4. **供应分配（已废弃，2026-09-16 退出运行链路）**：
   - 原「供应保障与履约缺口」面板和供应分配强校验已从业务链路彻底移除。
   - 交付需求单一口径：已发数量 = `shipped` + `delivered` 之和；待发数量 = max(0, 合同数量 - 已发数量)。
5. **交付与设备绑定（新建即已发货）**：
   - 交付单（`delivery_order`）状态：新建即 `shipped` → 分明细签收 `delivered`；历史 `draft`/`ready` 仅作只读保留；废除 `readyDeliveryOrder` 与 `shipDeliveryOrder` 接口。
   - 发货在单 D1 batch 中原子完成：发货单创建（`status='shipped'`, `shipped_date`）、明细插入、设备 `delivery_date` 写入与生命周期推进、资产历史与审计日志。
6. **退回、纠错与调整**：
   - 销售退回：实物收回先入待检，解除原客户使用关联；选择重新履约时恢复合同待交付需求。
   - 采购退货：减少公司库存及对应采购成本，不自动重开原采购单。
   - 冲销机制：新式发货清除交付日期并回退生命周期，不清空已有序列号；历史库存型发货冲销保留库存恢复与冲销流水。
   - 盘盈盘亏与报废：严格限定管理员专属，记录原因、流水与审计。
7. **多币种与成本核算**：
   - 受控货币字典（默认 `CNY`），禁止自由文本币种。
   - 汇率使用 `10^8` 定点整数保存，折算采用 `BigInt` 安全运算，完全杜绝浮点精度丢失。
   - 成本组成（`cost_component`）区分采购净价与附加费用（运保、关税、清关、境内物流）。
   - 费用分摊按采购金额比例结合最大余数法定额补齐，确保分摊总额严格等于费用原值。
   - 成本状态经历“待补”→“暂估”→“已确认”；确认后追加费用产生新版本（`cost_allocation_version`），保留完整确认历史。

### 15.3 权限边界与历史迁移守则

1. **权限默认拒绝**：新增 4 个模块权限（`procurement`、`inventory`、`delivery`、`supply_cost`），现有普通账号默认全无权限，管理员默认全权。高风险调整（冲销/盘点/报废）仅管理员可操作。
2. **成本防泄露**：`supply_cost:view` 是查看采购价格、汇率、分摊费用与成本的唯一门槛。无权限时字段不可见，禁止通过总价与数量反推单价。后续经营利润必须同时满足 `contract:view`、`can_view_actual_contract_amount=1` 与 `supply_cost:view`。
3. **历史数据零猜测**：旧 `contract_shipment` 仅迁移为历史交付头，不自动虚构交付明细；未核对合同明细标记为“待核对”，阻止依赖准确余量的采购与出库；不要求上线前全局盘点，核对一条启用一条。



## 2026-11-04 用户授权增补：每日公开信息获客

目标是拓展新使用单位、采购事项和合作渠道；按v2.4目录33用途组、每批3—6组轮换，意向/招标/早期建设团队/结果/渠道各方向搜索，必查源保底但不是白名单。独立主调度查漏并复核影响供货的证据，事实/判断/未知分开，项目包轮次、后续公告、补证和未核成留历史。结果只进入待核实研究候选，不自动建立正式客户/商机，不要求历史订单、客户产品对应和销售评分。

手动与每日调用同一流程；先两轮真实联网验证，再允许开启每天北京时间07:00运行。用户补充计划后续使用DeepSeek API和搜索服务，配置需分离；不据此声称账号可用。实施和真实/替身验证边界见 `docs/implementation/2026-11-04-public-acquisition.md`。

同日后续用户已选择并要求实施“每天在本机运行后上传”，取代上段云端执行/每日开关方案。CRM提供本轮3—6组研究资料、v2.4原方法、产品资料、已有公开候选/待核及JSON结果格式；本机执行研究后，管理员在页面选择文件、预览范围并确认上传。系统沿用项目/包/轮次、事实/未知、原始证据与独立复核记录的校验和历史，不自动新建正式客户/商机。校验不通过整批拒收；覆盖不足但候选证据合格可保存并明确显示缺口。同一文件重复上传不重复保存；不把上传记录当成系统已重新联网核实。云端模型、搜索、附件和获客定时入口移除，本机研究程序及本机定时安排不属于本次CRM改造。当前实施与验证见 `docs/implementation/2026-11-04-local-acquisition-upload.md`。


同日用户补充：研究资料只需首次下载。资料包应一次包含完整123项产品和33用途目录，所选3—6组仅为首次建议批次；以后在本机读取上轮结果、候选/待核与覆盖进度接续，新一轮本机生成新研究编号，失败重传保留原编号。仅在资料/格式更新、换机、本地前态丢失或需要同步CRM其他改动时重新下载，不把每天下载设为研究或上传前置条件。

2026-11-04 同日用户最新要求：取消起步组数选择，不再限定每次3～6组；六批新增结果可合并为全33组JSON一次上传，也可上传实际完成的1～33组。下载资料与空模板默认全33组，候选原文证据、独立复核和缺口展示规则不变；不能为接收搜索摘要而伪造已核事实。最新排查及本地改动见 `docs/implementation/2026-11-04-acquisition-upload-diagnosis.md`，尚未发布。

### 2026-11-04 同日用户采用方案A：后续获客字段统一补齐

用户明确只完善后续搜索、上传与展示，不补查、改写或重传既有结果。候选JSON可选增加region（目标客户/项目地省市）、contacts（公开工作联系信息及机构角色）、suppliers（中标/供货/渠道方及范围、成交总额/设备单价）、keySpecs（原文核心参数短摘），均附evidenceIds，复用原文、独立读取、编号映射及追加历史，后续缺失不清除已核内容；预算/阶段/发布日期继续使用facts。复用现有payload_json，不新增表、migration、状态机或权限。同步当前资源说明、代码生成JSON Schema、下载能力包、唯一共享skill及内置/本地模板；冻结v2.4原方法不改。列表按阶段与事项、客户与地区、项目、产品与指标、预算、时效组合，原文链接及新发现/有变化保留，联系及供货信息在详情。旧priority改为可选输入，不采用其分类或新增算法、操作列、跟进状态。说明与验证见docs/implementation/2026-11-04-acquisition-fields-plan-a.md。

### 2026-11-05 用户采纳：客观标签与自定义综合定位

公开信息候选不使用主观分数或人员排名。基础标签来自阶段、已核预算万元数、产品匹配度、公开触达方式及硬排除；未核金额和匹配度分别明确显示待核，不从原文字符串或产品名称猜值。默认综合定位为黄金先发、攻坚急单、渠道合作和常规关注，用户可按账号在前端调整金额门槛、定位名称、启用状态、顺序、条件和行动指南。终止、已过有效截止日期及经证据确认无法响应的限国产条件为系统硬排除，始终置于自定义规则之前。配置不进入业务数据、不新增跟进状态，不自动建立正式商机或联系客户；旧候选不会因页面升级自动补出上游未收集的字段。


### 2026-11-05 用户授权：保留待核出处，修正过度限制与本地重复校验

用户明确尽力仍找不到具体原文时，标明出处待查并保留实际能找到的最具体页面（如官网站内搜索，只有首页时也说明），不因缺具体原文一律丢弃研究候选，不将入口当原文。允许真实HTTP/HTTPS参考链接，继续禁用危险协议和账号密码链接；当前CRM只保存/展示公开链接，不新增服务端联网读取。已核事实仍需原文/附件和独立读取；正文明确记载同样有效，不按预算、数量或金额等字段名强迫tablesRead=true，依据在表格/勾选项时研究方仍须实际读到。复用现有judgment/unknowns/evidence.kind和partial，无新业务表/状态/字段。

本地汇总与上传服务使用同一个纯校验函数；保留权限、审计、幂等、事务、乐观锁、引用、时间和容量边界。数据库前态/并发校验仍由上传服务执行，本地通过不冒称真实上传或网页真实性验收。冻结v2.4历史方法不重写，运行时指南、共享skill及两份模板同步。
