# 切片 2 实施任务包：科研项目、采购需求、商机、跟进与待办

- 日期：2026-08-24
- 状态：可交给编码 AI 实施
- 前置条件：切片 1 全部验收通过
- 权限模块：`research`、`opportunity`、`work`

## 1. 切片目标

交付科研仪器销售主线：把客户机构与联系人组织成科研项目、采购需求和销售机会，并用结构化干系人、竞品、产品方案、阶段历史、跟进记录和待办回答“谁可能买、为什么买、钱从哪里来、什么时候买、谁决策、卡在哪里、下一步是什么”。

本切片完成后，用户应能从机构/联系人进入科研项目和采购需求，建立商机并在 8 阶段 Pipeline 中推进，记录有业务含义的跟进，自动维护最近推进时间和下一步，查看完整销售时间轴。

## 2. 本切片不做

- 合同、回款、设备、售后和通知落库；
- 报价、投标文件、附件、邮件、Excel 导入和 AI 自动提取；
- 自定义商机阶段或个人私有数据；
- 预测模型；健康度只采用冻结规则计算；
- `task.service_case_id`，按总计划第 5.1 节在切片 4 补齐。

## 3. 固定业务口径

### 3.1 商机阶段与默认概率

| stage | 中文 | 默认概率 |
|---|---|---:|
| `lead` | 潜在线索 | 5 |
| `need_confirmed` | 需求确认 | 15 |
| `project_formed` | 项目形成 | 25 |
| `budget_confirmed` | 预算确认 | 45 |
| `solution_proposed` | 技术方案 | 60 |
| `spec_aligned` | 参数锁定 | 75 |
| `procurement` | 采购/招标 | 85 |
| `commercial` | 商务确认 | 95 |

`won`、`lost`、`on_hold` 是 `status`，不是 stage。正向、跳级和退回均允许且必须记录阶段历史；退回或跨两级以上必须有原因。阶段不是 `lead` 时采购需求必填。若请求未给自定义概率，阶段变化自动采用默认概率；手工概率必须填写 `probability_override_reason`。

### 3.2 金额与健康度

- 默认商机金额为有效 `opportunity_product.quantity × estimated_unit_price_cents` 之和。
- 手工覆盖金额必须写 `amount_override_reason`；清除覆盖后立即恢复明细汇总。
- 健康度在查询时计算，不落库：`healthy`、`attention`、`stale`、`blocked`。
- 停滞阈值从 `system_setting.opportunity.stale_days_by_stage` 读取；默认 lead/need_confirmed 为 30 天，project_formed/budget_confirmed 为 45 天，solution_proposed 以后为 21 天。
- `current_blocker` 非空优先判为 `blocked`；达到阈值 80% 但尚未超过为 `attention`；超过对应阶段阈值为 `stale`；没有任何有意义推进或阶段变化时以创建时间计算。缺少下一步作为独立风险标识返回，不用它伪造最后推进时间。
- `on_hold`、`won`、`lost` 不参加进行中停滞漏斗；但详情仍显示状态和最后推进日期。
- 所有“天数”按 Asia/Shanghai 日历日计算，边界值必须有单元测试。

### 3.3 有意义推进与下一步

- `activity.is_meaningful_progress=1` 时必须关联商机；商机阶段变化也属于有意义推进。创建、修改发生时间或撤销活动时，要在同一一致性边界内将 `last_meaningful_activity_at` 重算为有效推进活动和真实阶段变化的最大时间；普通备注不能刷新它。
- 创建跟进可同时创建一条待办；两者要么都成功，要么都失败。
- 商机 `next_action_summary`/`next_action_due_date` 表示负责人承诺的唯一摘要，不等于任意待办列表。由商机表单直接维护；创建关联待办时可以一键同步，但不能因普通待办变化静默覆盖。
- 联系人 `last_contact_at` 取所有未归档且关联该联系人的 activity 最大 `occurred_at`，修改/归档时重算。
- 跟进记录默认只追加；修正或归档必须保留审计原因，不能物理删除。

## 4. 子任务 2A：数据库、共享类型与测试数据

### 4.1 migration

新增 `0002_slice_02_sales_core.sql`，严格按物理模型创建：

1. `research_project`、`research_project_topic`；
2. `procurement_need`、`procurement_need_topic`；
3. `opportunity`、`opportunity_product`、`opportunity_stakeholder`、`opportunity_competitor`、`opportunity_stage_history`；
4. `activity`；
5. 过渡版 `task`。

过渡版 `task` 必须遵循总计划：暂不含 `service_case_id` 和 `idx_task_service`，其余列/约束/索引不变，“至少一个业务对象”检查四个现有对象。migration 注释必须说明切片 4 的补齐方案。

### 4.2 shared

- 建立所有新增实体的 DTO、查询参数、分页响应、枚举和 Zod schema。
- 金额 API 一律使用整数分；日期 `YYYY-MM-DD`，时间 RFC3339 UTC。
- stage、status、预算、采购方式、干系人角色、竞品状态、跟进类型、待办状态/优先级只定义一次。
- 为 SQL CHECK 与 shared 枚举增加一致性测试。

### 4.3 seed

只提供明确标注为虚构的开发数据：至少 2 个科研项目、3 个采购需求、每阶段 1 个 open 商机、1 个暂停/成交/失败商机、干系人和竞品样例、10 条时间分布不同的跟进、逾期/今日/未来待办。seed 可重复执行且不得污染 migration。

### 4.4 2A 验收

- 2A01：空库应用 0001+0002 成功，增量库从 0001 升级成功。
- 2A02：所有新表、列、外键、CHECK、唯一约束和索引与物理模型一致，只有已批准的 task 过渡差异。
- 2A03：`PRAGMA foreign_key_check`、schema diff 和枚举一致性测试通过。
- 2A04：非法状态、负金额、空业务关联、非 fulfilled 却填写结果等由数据库拒绝。
- 2A05：seed 幂等、全为虚构数据，并能覆盖本切片主要页面。
- 2A06：Drizzle schema、migration、shared DTO 同一提交一致。

## 5. 子任务 2B：科研项目与采购需求

### 5.1 API

科研项目：

- `GET /api/v1/research-projects`
- `POST /api/v1/research-projects`
- `GET /api/v1/research-projects/:id`
- `PATCH /api/v1/research-projects/:id`
- `POST /api/v1/research-projects/:id/archive`
- `POST /api/v1/research-projects/:id/restore`
- `PUT /api/v1/research-projects/:id/topics`

采购需求：

- `GET /api/v1/procurement-needs`
- `POST /api/v1/procurement-needs`
- `GET /api/v1/procurement-needs/:id`
- `PATCH /api/v1/procurement-needs/:id`
- `POST /api/v1/procurement-needs/:id/fulfill`
- `POST /api/v1/procurement-needs/:id/reopen`
- `POST /api/v1/procurement-needs/:id/cancel`
- `POST /api/v1/procurement-needs/:id/archive`
- `POST /api/v1/procurement-needs/:id/restore`
- `PUT /api/v1/procurement-needs/:id/topics`

列表统一支持 `page`、`pageSize`、`q`、`organizationUnitId`、`ownerAccountId`、`status`、`topicId`、`archived`。项目增加 `projectType`；需求增加 `budgetStatus`、`procurementMethod`、`purchaseDateFrom/To`。排序列必须白名单，默认 `updated_at DESC, id DESC`。

### 5.2 状态与一致性规则

- 项目允许 planning → applying → approved → active → completed；允许前后相邻调整，cancelled 可由非 completed 状态进入。跨级、从 completed/cancelled 恢复须专用动作、原因和审计。
- 需求 fulfilled 必须通过专用动作传 `fulfillmentResult`、`fulfilledDate`；reopen 清空二者；cancel 清空 fulfillment 字段。
- 需求关联项目时，需求组织必须等于项目组织或其后代；否则返回确定错误码。
- leader/primary contact 必须在相关组织树中有当前任职，若不满足允许保存但必须返回数据质量 warning，不得伪造任职。
- 归档有活动商机的需求、或有未归档需求的项目时返回 409；管理员永久删除不在本切片 UI 开放。
- 写入均要求 `rowVersion`，0 行更新返回 `VERSION_CONFLICT`。
- 主题替换在一个 D1 batch 中完成，拒绝已停用主题。

### 5.3 前端

- 科研项目列表/新建/编辑/详情；详情显示组织、负责人、负责人老师、经费、日期、标签、关联需求和时间轴入口。
- 采购需求列表/详情突出预算状态、预计经费日期、采购日期、采购方式、技术要求、当前阻塞、关联项目和商机。
- 不得用超宽表格承载全部信息；移动/窄屏用卡片或折叠区。
- 未知预算和日期保持空值并显示“未知”，不强迫用户猜测。

### 5.4 2B 验收

- 2B01：research 权限 read/edit/archive 分别控制读写归档，服务端不可绕过。
- 2B02：项目/需求 CRUD、分页、筛选、排序和归档恢复可用。
- 2B03：项目与需求状态机合法路径通过，非法跨级和缺少结项信息被拒绝。
- 2B04：组织关系、联系人任职、主题有效性的规则有集成测试。
- 2B05：并发编辑返回 409 且前端提示刷新，不覆盖他人修改。
- 2B06：详情关联计数与实际未归档记录一致。
- 2B07：页面有 loading、empty、error、无权限和 404 状态。
- 2B08：关键写入产生脱敏 audit_log，归档/恢复记录原因。

## 6. 子任务 2C：商机 Pipeline 与结构化作战信息

### 6.1 API

- `GET /api/v1/opportunities`：表格列表。
- `GET /api/v1/opportunities/pipeline`：按 8 阶段分组，只返回当前页所需卡片字段和各阶段汇总。
- `POST /api/v1/opportunities`
- `GET /api/v1/opportunities/:id`
- `PATCH /api/v1/opportunities/:id`
- `POST /api/v1/opportunities/:id/change-stage`
- `POST /api/v1/opportunities/:id/hold`
- `POST /api/v1/opportunities/:id/resume`
- `POST /api/v1/opportunities/:id/win`
- `POST /api/v1/opportunities/:id/lose`
- `POST /api/v1/opportunities/:id/reopen`
- `POST /api/v1/opportunities/:id/archive`
- `POST /api/v1/opportunities/:id/restore`
- `PUT /api/v1/opportunities/:id/products`
- `PUT /api/v1/opportunities/:id/stakeholders`
- `POST/PATCH/DELETE /api/v1/opportunities/:id/competitors[/:competitorId]`，其中 DELETE 为审计后删除未被其他业务引用的子项，不得删除主商机。
- `GET /api/v1/opportunities/:id/stage-history`

筛选至少支持 q、组织、负责人、stage、status、预算状态、参数影响、产品、研究方向、预计日期区间、健康度、是否缺下一步。Pipeline 默认仅 open、未归档；每阶段独立游标或限制数量，不能一次无上限返回全部商机。

### 6.2 原子规则

- 新建商机必须写首条 `from_stage=NULL` 的阶段历史和审计。
- change-stage 在同一 D1 batch 中完成版本条件更新、`last_meaningful_activity_at`、阶段历史和审计；退回或跨两级以上原因必填。
- win/lose/hold/resume/reopen 通过专用 service，严格设置或清空物理模型规定的日期/原因字段。
- won 日期必填；lost 日期和原因必填；hold 原因必填，可选 resume 日期；`reopen` 必须说明原因并创建一条 `previous_opportunity_id` 指向原商机的新 open 商机，原 won/lost 商机保持不变。
- 结局状态商机禁止普通 PATCH 改 stage、金额和核心关联；先按允许动作恢复。
- 产品替换校验 product active、去重、正数量和非负单价；金额更新与审计同批完成。
- 干系人联系人的当前任职应落在商机组织树内，不满足返回 warning；角色可多选但复合主键不得重复。
- 采购需求与商机组织保持一致或祖先/后代有效关系；stage 非 lead 必须有需求。

### 6.3 前端

- Pipeline 8 列横向滚动，卡片显示金额、预计日期、预算状态、参数影响、负责人、停滞天数、健康度和下一步。
- 拖动换阶段前弹出必要字段；失败后卡片回滚并保留错误信息。键盘/菜单也能完成换阶段，不能只支持拖拽。
- 详情分为概览、产品方案、干系人、竞品、阶段历史、跟进/待办六区。
- 结局动作使用明确按钮与二次确认；失败原因不是自由省略项。
- 搜索筛选进入 URL query，可刷新、分享和返回恢复。

### 6.4 2C 验收

- 2C01：8 阶段顺序、默认概率和前后端选项一致。
- 2C02：阶段变更、结局动作、历史和审计原子一致，故障注入不会只写一半。
- 2C03：stage 非 lead 无需求、非法状态字段组合同时被 DTO/service/DB 拒绝。
- 2C04：产品金额汇总和手工覆盖/恢复规则准确，含 0 元与大额边界。
- 2C05：Pipeline 汇总不因分页重复或漏算，金额使用整数分。
- 2C06：健康度、停滞、无下一步筛选在各阶段 30/45/21 天配置边界准确。
- 2C07：干系人、竞品和产品子项的重复/非法关联被拒绝。
- 2C08：拖拽和菜单换阶段均可用，失败时 UI 与服务端最终一致。
- 2C09：终态普通编辑受限，reopen/后续商机保留历史。
- 2C10：opportunity read/edit/archive 权限逐 API 验证。

## 7. 子任务 2D：跟进、待办与销售时间轴

### 7.1 API

- `GET /api/v1/activities`
- `POST /api/v1/activities`
- `GET /api/v1/activities/:id`
- `PATCH /api/v1/activities/:id`：仅修正，`reason` 必填。
- `POST /api/v1/activities/:id/archive`
- `POST /api/v1/activities/:id/restore`
- `GET /api/v1/tasks`
- `POST /api/v1/tasks`
- `GET /api/v1/tasks/:id`
- `PATCH /api/v1/tasks/:id`
- `POST /api/v1/tasks/:id/complete`
- `POST /api/v1/tasks/:id/cancel`
- `POST /api/v1/tasks/:id/reopen`
- `POST /api/v1/tasks/:id/archive`
- `POST /api/v1/tasks/:id/restore`
- `GET /api/v1/timeline`：参数 `entityType`、`entityId`、游标和类型筛选。

activity 列表支持对象、创建人、类型、发生日期、有意义推进；task 支持执行人、状态、优先级、到期区间、对象、逾期。普通用户默认看自己的待办，但模块 read 权限允许公司共享视图。

### 7.2 规则

- activity 至少关联一个业务对象；有意义推进必须关联商机。
- 新建跟进可带 `createTask` 对象，D1 batch 同时创建 activity、task、审计并更新派生日期。
- 修正/归档影响最大日期时，商机在有效推进活动与阶段历史之间重算最大时间，联系人重算有效 activity 最大时间，不能简单置空。
- task complete 设置 `completed_at=now`；cancel/reopen 清空 completed；终态不能普通 PATCH 改状态。
- 执行人必须是 active 账号；创建者可与执行人不同；权限检查基于 work 模块而不是前端按钮。
- 逾期定义：pending 且 due_at < 当前时刻；今日使用用户时区显示。
- 时间轴只聚合有权限查看的对象，不得通过弱引用泄漏无权限数据。
- 当前切片时间轴事件：项目/需求创建及状态、商机阶段/状态、activity、task 完成/取消；统一返回 `occurredAt`、`eventType`、`title`、`summary`、`actor`、`entityLink`、`sourceId`，同一时间按事件优先级和 ID 确定排序。

### 7.3 前端

- 全局“跟进与待办”页：我的待办、逾期、今日、未来、已完成；公司跟进流需相应 read 权限。
- 任一组织、联系人、项目、需求、商机详情可就地添加跟进或待办，并自动带入上下文。
- 时间轴支持类型筛选和加载更多，不一次加载全部；归档修正记录有标识。
- 完成待办采用乐观 UI 但失败必须回滚；版本冲突显示清晰提示。

### 7.4 2D 验收

- 2D01：activity/task 对象关联 CHECK、DTO 和 service 校验一致。
- 2D02：组合创建跟进+待办故障注入时全成或全败。
- 2D03：新增、修正、归档、恢复有意义推进后，商机最后推进时间始终取正确最大值。
- 2D04：联系人 last_contact_at 在历史记录修正/归档后准确重算。
- 2D05：待办状态动作、completed_at 和版本冲突规则准确。
- 2D06：逾期/今日边界在 UTC 与 Asia/Shanghai 转换下准确。
- 2D07：不同模块权限组合不会通过时间轴看到无权对象。
- 2D08：时间轴游标无重复无遗漏，同时间排序稳定。
- 2D09：跟进修正/归档有原因和审计，无物理删除入口。
- 2D10：work read/edit/archive 权限覆盖列表、详情和动作 API。

## 8. 子任务 2E：跨模块体验、查询质量与验收

### 8.1 跨模块旅程

自动化 E2E 至少覆盖：

1. 新建学院/课题组和老师 → 建科研项目并打标签 → 建采购需求。
2. 从需求创建 lead 商机 → 配产品/干系人/竞品 → 推进到参数锁定。
3. 记录现场演示为有意义推进并创建下次待办 → 验证派生日期和时间轴。
4. 将商机暂停、恢复、失败、重新开启后续机会 → 验证历史不丢。
5. 两浏览器并发编辑同一商机 → 后提交者收到版本冲突。
6. 只读用户可看但不能构造写请求；无 opportunity 权限用户不能借时间轴读取商机。

### 8.2 查询与体验

- 对项目、需求、Pipeline、活动、待办和时间轴关键查询执行 `EXPLAIN QUERY PLAN`，不得出现可由冻结索引避免的全表扫描。
- 千级客户、万级活动的合成数据下，常用列表 Preview P95 目标 < 800ms；Pipeline 首屏 < 1.2s。未达到要给出测量和优化证据，不得盲目加表。
- 所有页面有加载、空、错误、权限和归档标识；表单离开时提示未保存更改。
- 金额、日期、枚举中文展示一致；内部枚举值不直接暴露给用户。

### 8.3 2E 验收

- 2E01：六条 E2E 旅程全部稳定通过，不依赖执行顺序污染。
- 2E02：本切片全部 API 使用统一响应信封和确定错误码。
- 2E03：关键查询使用预期索引并保存查询计划证据。
- 2E04：列表和 Pipeline 在目标数据规模下满足性能目标或有批准的例外。
- 2E05：lint、typecheck、unit、integration、E2E、build 全通过，无 skip/only。
- 2E06：从空库和切片 1 库升级均通过，外键检查无结果。
- 2E07：没有未批准设计偏离，工作区干净并生成切片完成报告。

## 9. 错误码最低清单

除全局错误码外至少实现：

- `PROJECT_STATUS_TRANSITION_INVALID`
- `PROJECT_HAS_ACTIVE_NEEDS`
- `NEED_STATUS_TRANSITION_INVALID`
- `NEED_FULFILLMENT_REQUIRED`
- `NEED_ORGANIZATION_MISMATCH`
- `NEED_HAS_ACTIVE_OPPORTUNITIES`
- `OPPORTUNITY_STAGE_TRANSITION_INVALID`
- `OPPORTUNITY_NEED_REQUIRED`
- `OPPORTUNITY_TERMINAL_EDIT_FORBIDDEN`
- `OPPORTUNITY_LOST_REASON_REQUIRED`
- `OPPORTUNITY_HOLD_REASON_REQUIRED`
- `OPPORTUNITY_AMOUNT_OVERRIDE_REASON_REQUIRED`
- `OPPORTUNITY_PROBABILITY_OVERRIDE_REASON_REQUIRED`
- `OPPORTUNITY_PRODUCT_DUPLICATE`
- `OPPORTUNITY_STAKEHOLDER_DUPLICATE`
- `ACTIVITY_BUSINESS_LINK_REQUIRED`
- `ACTIVITY_MEANINGFUL_OPPORTUNITY_REQUIRED`
- `ACTIVITY_CORRECTION_REASON_REQUIRED`
- `TASK_BUSINESS_LINK_REQUIRED`
- `TASK_STATUS_TRANSITION_INVALID`
- `ASSIGNEE_INACTIVE`

错误响应必须含 requestId；字段错误进入 `details`，不能依靠解析中文消息判断。

## 10. 最低自动测试范围

- 纯逻辑单元测试不少于 45 个，覆盖阶段/状态机、概率、金额、健康度、时区和派生日期。
- repository/service 集成测试不少于 35 个，覆盖外键、唯一约束、权限、乐观锁、审计和 batch 原子性。
- API 契约测试覆盖本切片每个路由至少成功、校验失败、无权限三类关键分支。
- E2E 至少 6 条主旅程和 2 条异常旅程。
- 数量不是替代质量的指标；测试必须断言数据库最终状态，不只断言 HTTP 200。

## 11. 切片总门禁

2A–2E 全部验收编号通过；migration 与批准过渡方案一致；研究/商机/work 权限无法绕过；阶段历史、派生日期和审计在失败注入下保持一致；无真实数据和敏感信息；完成报告符合总计划模板后，才可进入切片 3。
