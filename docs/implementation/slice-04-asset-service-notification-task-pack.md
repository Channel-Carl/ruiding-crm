# 切片 4 实施任务包：设备台账、售后、通知与定时任务

- 日期：2026-08-24
- 状态：可交给编码 AI 实施
- 前置条件：切片 1–3 全部验收通过
- 权限模块：`asset`、`service`；通知中心不设独立模块，active 用户仅管理自己的通知，job 运行信息由 `system` 控制

## 1. 切片目标

交付我方与竞品设备存量数据库、设备全生命周期、售后事件闭环和站内提醒。切片完成后，合同明细可生成设备占位记录，交付/安装/验收/调拨不会覆盖历史；售后按事件记录诊断、处理、配件、费用和结案；每日 Cron 对保修、回款、待办、商机停滞和售后预约生成按接收人去重的站内通知。

## 2. 固定边界

- 不做仓库库存、备件库存、工单审批、服务计费发票、邮件/短信/微信通知。
- 设备既包含我方合同设备，也包含竞品和客户口述设备；来源必须明确，未知信息为空而不是猜测。
- 一个有明确序列号的 asset 代表一台设备且 quantity=1；批量占位可 quantity>1，但补序列号时必须拆成单台记录。
- 售后 resolved 表示技术问题已解决；closed 表示结果、费用和客户确认已补齐。
- closed 后复发新建 related case，不重开覆盖历史。cancelled 误取消的恢复也采用新事件关联旧事件。
- 已批准扩展：一条售后可关联 1–50 台跨合同设备；`service_case.asset_id` 保留为兼容主设备，完整关系以 `service_case_asset` 为准。
- 通知已读和业务解决是两条独立状态；Cron 只能设/清 resolved_at，不能替用户设 read_at。

## 3. 子任务 4A：数据库迁移、task 重建与共享类型

### 3.1 migration

新增 `0004_slice_04_asset_service_notification.sql`，按以下固定顺序：

1. `job_run`；
2. `asset`、`asset_history`；
3. `service_case`、`service_action`、`service_part`；
4. 重建 `task` 补 `service_case_id` 与最终 CHECK/索引；
5. `notification`。

如果 `job_run` 已由切片 1 提前创建，不重复建表，只通过 schema 断言确认结构一致；不得产生两个语义相同的 job 表。

### 3.2 task 重建步骤

- 在 migration 内创建最终结构临时表，列出明确列名复制旧数据，不使用 `SELECT *`。
- 旧数据 `service_case_id` 写 NULL，保留 id、row_version、所有时间戳和归档人。
- 切换表名并恢复 `idx_task_assignee_open`、`idx_task_opportunity`、`idx_task_service`。
- 保证自增序列继续大于旧最大 ID。
- 迁移测试保存迁移前后行级 checksum；执行 `foreign_key_check` 和所有 CHECK 反例。
- 不在普通应用代码或运行时关闭 foreign_keys。

### 3.3 shared

新增设备来源/生命周期/历史事件、售后类型/状态/优先级/收费类型/处理类型、通知类型/对象类型、job 状态 DTO 与枚举。保修状态是派生枚举 `not_started/in_warranty/expiring/expired/unknown`，不得误加数据库列。

### 3.4 4A 验收

- 4A01：空库 0001–0004 和切片 3 增量升级均成功。
- 4A02：新表、字段、外键、CHECK、唯一约束和索引与物理模型一致。
- 4A03：task 重建前后记录逐行一致，自增 ID 正常，最终 schema 含售后外键。
- 4A04：旧任务仍能读写完成，service_case 任务可创建，外键限制有效。
- 4A05：非法设备来源/数量/保修日期、售后状态字段、配件金额、通知对象被拒绝。
- 4A06：Drizzle、shared、migration 一致，外键检查无结果。

## 4. 子任务 4B：设备台账与合同交付

### 4.1 API

- `GET /api/v1/assets`
- `POST /api/v1/assets`
- `GET /api/v1/assets/:id`
- `PATCH /api/v1/assets/:id`
- `POST /api/v1/assets/:id/archive`
- `POST /api/v1/assets/:id/restore`
- `POST /api/v1/contract-items/:id/generate-assets`
- `POST /api/v1/assets/:id/split`
- `POST /api/v1/assets/:id/record-delivery`
- `POST /api/v1/assets/:id/record-installation`
- `POST /api/v1/assets/:id/record-acceptance`
- `POST /api/v1/assets/:id/transfer`
- `POST /api/v1/assets/:id/change-status`
- `GET /api/v1/assets/:id/history`

列表筛选：q/序列号、品牌、型号、产品、所有单位、安装单位、保管联系人、来源、状态、售后负责人、保修状态、采购/安装日期范围，以及快捷筛选 `olderThanFiveYears`、`warrantyExpiring`、`maintenanceOverdue`、`competitor`。默认 `updated_at DESC,id DESC`。

### 4.2 合同生成与拆分

- 只有 signed/performing/completed 合同明细可生成我方设备。
- API 接受占位生成方式：每件一条或 quantity 合并占位。已生成数量 + 本次数量不得超过合同明细 quantity；并发调用不能超生成。
- 使用合同产品/快照带入品牌型号，合同最终用户作为默认 owner/installed org；用户必须确认，不能在缺最终用户时猜测。
- `source_type=our_contract` 必须保留 contract_item；竞品/客户报告不得伪造合同来源。
- 为 quantity>1 占位补序列号前先 split；拆分原记录数量减少或归档，生成单台记录并写双方历史和审计，整个操作原子。

### 4.3 生命周期动作

- 创建时写 `asset_history.created`。
- delivery/installation/acceptance/transfer/status change 均用专用 service，在同一 batch 更新当前快照、递增 row_version、写 history 和 audit。
- 交付/安装/验收日期不得形成明显逆序；历史补录允许，但必须 reason 并明确不改变比它更晚的当前事实。
- transfer 更新 installed org 和可选 custodian，history 保存 from/to；owner org 不随安装调拨自动变化。
- retirement 必须走 change-status，写 retirement history；retired 设备默认不产生保修/维护通知。
- 保修起算：来自合同设备按 contract_item rule 在相应日期可用时计算；specified 直接使用指定日期；月份加法按日历规则，月末边界测试。用户可纠正但必须 reason。
- 归档有未关闭售后事件的设备返回 409；序列号唯一比较使用规范化品牌和序列号，只约束未归档记录。

### 4.4 前端

- 设备列表/详情/新建竞品设备/合同批量生成向导。
- 详情首屏显示品牌型号、序列号、安装位置、负责人、来源、状态、保修；Tab 显示合同、生命周期、售后事件和统一时间轴。
- 交付、安装、验收、调拨是明确动作表单，不用通用编辑器偷偷改历史字段。
- 重复序列号在录入时预警，最终仍由服务端唯一约束裁决。

### 4.5 4B 验收

- 4B01：我方/竞品/客户报告/未知来源规则准确。
- 4B02：合同明细并发生成不超过数量，来源与快照正确。
- 4B03：批量占位拆单无数量丢失，历史和审计完整。
- 4B04：序列号规范化唯一，归档后的业务规则与恢复冲突可预测。
- 4B05：所有生命周期动作当前值、history、audit 原子一致。
- 4B06：owner 与 installed org 在调拨后保持正确语义。
- 4B07：保修起算和月末/闰年计算准确，保修状态不落库。
- 4B08：活跃售后阻止归档；权限和 rowVersion 不可绕过。
- 4B09：快捷筛选口径与详情派生状态一致。
- 4B10：设备 read/edit/archive 权限覆盖全部动作 API。

## 5. 子任务 4C：售后事件、处理记录、配件与费用

### 5.1 编号与 API

售后编号使用 `SV` + `YYMMDD` + 三位序号，与合同共用 `business_number_counter` 但 document_type=`service_case`，同样 batch 原子、每日重置、上限 999。

- `GET /api/v1/service-cases`
- `GET /api/v1/service-cases/asset-options`
- `POST /api/v1/service-cases`
- `GET /api/v1/service-cases/:id`
- `PATCH /api/v1/service-cases/:id`
- `PUT /api/v1/service-cases/:id/assets`
- `POST /api/v1/service-cases/:id/change-status`
- `POST /api/v1/service-cases/:id/resolve`
- `POST /api/v1/service-cases/:id/close`
- `POST /api/v1/service-cases/:id/cancel`
- `POST /api/v1/service-cases/:id/create-follow-up`
- `POST /api/v1/service-cases/:id/archive`
- `POST /api/v1/service-cases/:id/restore`
- `GET /api/v1/service-cases/:id/actions`
- `POST /api/v1/service-cases/:id/actions`
- `POST /api/v1/service-actions/:id/void`
- `GET /api/v1/service-cases/:id/parts`
- `POST/PATCH/DELETE /api/v1/service-cases/:id/parts[/:partId]`

列表筛选：编号/q、状态、优先级、负责人、任意关联设备、合同、安装客户、类型、收费类型、预约区间、报告日期、是否逾期未处理。默认未关闭优先、priority、reported_at。

增量迁移 `0013_service_case_asset_links.sql` 创建多设备关联表，并将历史 `asset_id` 全量回填为序号 1；旧字段持续与第一台设备同步。设备调整要求乐观锁，主记录、关联关系和审计在同一 D1 batch 中提交；resolved/closed/cancelled 禁止调整。

### 5.2 状态机

主路径可在业务需要下选择：

```text
new → diagnosing → waiting_customer / waiting_part / scheduled
    → in_progress → resolved → closed
任何未 closed/resolved 状态可 cancelled
```

- 状态不能直接从 new 跳 closed；waiting/scheduled 可回 diagnosing/in_progress，必须 reason。
- resolve 必填 resolution 和 resolved_at，费用 charge_type 不能仍为 undecided；若 paid，actual_fee_cents 必填。
- close 仅 resolved → closed，closed_at 必填，并要求用户确认“处理结果、费用和客户确认已补齐”；确认作为审计字段/原因记录，不新增物理列。
- cancelled 必填原因；closed/cancelled 不普通编辑。复发或误取消用 create-follow-up 新建 related_case，复制设备/联系人/类型上下文但不复制旧状态和费用。
- 设备进入 repair 类 active case 时可提示切换 lifecycle_status=repairing；关闭最后一个 repair case 时可提示恢复 active，但必须用户确认，不能静默联动。

### 5.3 处理、配件、待办

- service_action 只追加；错误录入 void 三字段，不能 PATCH/DELETE。
- action 可带 createTask，原子创建关联 service_case 的 task；task 同时可关联 asset 所在组织，但至少保证 service_case_id。
- 配件行金额严格 quantity×unit price；不扣库存。closed 后不能改配件/费用。
- service_case.actual_fee_cents 默认为未删除配件合计加人工/其他费用的用户确认值；因物理模型没有费用拆分列，不自动强行等于配件合计，但小于配件合计时返回 warning 并要求确认原因。
- 每次处理后更新 asset.last_service_date 的规则仅对完成的维护/校准/维修类 closed case 生效，取最大 closed/resolved 业务日期并写 asset_history.service_summary；需原子和审计。

### 5.4 前端

- 售后中心列表和看板；列表展示合同、甲方/实际使用者、多设备产品及序列号、服务内容/方式；详情按合同分组展示设备、问题、状态时间轴、处理记录、下一步待办、配件、费用和结案区。
- 合同详情发货信息下方展示本合同最近 5 条售后，支持原页共享弹窗发起，并可跳转带合同筛选的售后中心。
- 从设备详情新建时自动带入资产、客户、型号、序列号、保修派生状态。
- action 时间轴明确显示已作废记录但默认折叠内容；不能让它看似从未存在。
- resolve/close 使用独立确认向导，显示缺失项。

### 5.5 4C 验收

- 4C01：售后编号并发唯一、按类型独立计数、上限可预测。
- 4C02：所有状态合法路径通过，非法跳转和缺少解决/费用信息被拒绝。
- 4C03：closed/cancelled 后不能无痕重开，follow-up 正确关联原事件。
- 4C04：处理记录只追加，作废事实和审计可追溯。
- 4C05：处理+待办原子创建，task 外键有效。
- 4C06：配件金额、费用 warning 与结案锁定规则准确。
- 4C07：设备最近服务日期和 history 在关闭/撤销相关操作后保持一致。
- 4C08：设备状态联动必须用户确认，不静默改写。
- 4C09：service read/edit/archive 权限覆盖主表、处理、配件和状态动作。
- 4C10：并发处理同一 case 返回版本冲突且不会部分写入。

## 6. 子任务 4D：通知中心与 Cloudflare Cron

### 6.1 通知 API

- `GET /api/v1/notifications`
- `GET /api/v1/notifications/unread-count`
- `POST /api/v1/notifications/:id/read`
- `POST /api/v1/notifications/read-all`
- `POST /api/v1/notifications/:id/unread`
- `POST /api/v1/notifications/:id/resolve`：仅 system/admin 或业务动作内部使用；普通用户不可伪造业务解决。

用户只能读写自己的通知，并且通知内容继续受目标业务模块的查看权限约束：设备保修→`asset`、回款逾期→`payment`、待办到期→`work`、商机提醒→`opportunity`/兼容 `research`、售后预约→`service`。负责人或执行人身份不越过模块权限；无对应查看权限时，列表、分页总数、未读角标和读/未读操作均排除该通知，Cron 也不为其新建通知。历史通知在权限撤销后立即隐藏，权限恢复后重新可见。`system` 类型没有业务对象，仍按明确收件人可见。管理员绕过模块权限。

### 6.2 调度

Worker `scheduled()` 在 UTC `0 23 * * *`（北京时间 07:00）依次分发独立 job：

1. `warranty_expiry`：今天 ≤ warranty_until ≤ 今天+30 天，接收人为具有设备查看权限的设备售后负责人。
2. `payment_overdue`：合同最近一次未归档发货已满 90 天且累计有效到款低于合同金额；无发货记录不提醒。接收人为合同负责人及具回款查看权限的 active 管理员/账号。由于发货记录不分摊合同金额，多次发货以最近一次发货日作为完整发货节点，每份合同仅生成一条当前 episode 提醒。
3. `task_due`：今日到期或已逾期 pending task，接收人为具有工作台查看权限的执行人。
4. `opportunity_stale`：open 商机达到停滞阈值或缺下一步，接收人为具有销售机会查看权限的负责人（兼容旧 `research` 权限）。
5. `service_schedule`：scheduled_at 落在次日北京时间，接收人为具有售后查看权限的售后负责人。
6. `maintenance_cleanup`：清过期 session 和超过设计保留期的 login_attempt，不生成业务通知。

### 6.3 幂等、分页与解决

- `job_run(job_name,scheduled_for)` 唯一；状态 running/success/partial/failed，记录开始/结束、扫描/成功/失败数量和结构化错误摘要，错误不得包含敏感信息。
- 每个扫描按索引和主键游标分页，每批 ≤200；单对象失败记录后继续，job 最终 partial。
- dedup_key 至少包含通知类型、对象 ID、接收人语义周期：保修按 warranty_until 这一到期事件；回款按“本次逾期 episode”；待办按 due_at；商机按 stale 阈值/缺下一步 episode；售后按 scheduled_at。
- 同一业务条件持续存在时每天重跑不新增通知；关键日期改变时解决旧 episode 并可生成新 episode。
- 条件消失（回款结清、任务完成、商机推进/补下一步、预约改变/关闭、设备过保或归档）自动设 resolved_at；再次出现新 episode 时新建通知，不复用已解决记录。
- read_at 不因 resolved 改变；read-all 只处理当前接收人未读通知。
- Cron 不提供生产公开测试路由；本地/测试使用 Wrangler scheduled 测试入口。

### 6.4 前端

- 顶部未读角标和通知中心，筛选全部/未读/已解决/类型。
- 点击后先标已读再按 entity_type 跳转；失败可重试，业务解决状态仍独立显示。
- 系统管理页只读展示 job_run 最近结果和 partial 错误摘要，需 `system.can_view` 或管理员，不提供任意触发生产 Cron 按钮。

### 6.5 4D 验收

- 4D01：六个 job 在正确北京时间边界扫描，UTC 转换测试覆盖夏令时无关场景。
- 4D02：同一 scheduled_for 重复触发只执行一次；并发触发无重复通知。
- 4D03：五类通知接收人完全符合设计，停用账号或缺少目标模块查看权限的账号不接收；负责人身份不绕过权限。
- 4D04：持续条件、日期改变、条件解决、再次出现四种 episode 行为准确。
- 4D05：read_at 与 resolved_at 互不覆盖；用户不能操作他人通知。
- 4D06：单对象失败不阻断后续对象，job 标 partial 且可诊断。
- 4D07：扫描每批 ≤200，使用索引，无整表一次性读取。
- 4D08：目标对象无权限时，通知列表、总数、未读角标、读写接口和 Cron 均不泄漏业务数据。
- 4D09：cleanup 只删过期运行支撑数据，不碰 audit 和业务数据。
- 4D10：生产无公开 Cron 调试入口。

## 7. 子任务 4E：跨模块页面与统一时间轴扩展

- 合同详情启用“生成设备”和设备交付状态；合同完成时检查应验收设备及回款，未满足默认阻止，管理员可明确原因提前完成并审计。
- 设备详情时间轴加入合同来源、生命周期、售后 case/action 和相关 task。
- 组织/联系人时间轴加入合同角色、设备、售后事件；只返回当前用户有权限的事件。
- 首页暂提供待办/通知快捷入口，正式看板聚合在切片 5。
- 所有新增列表/详情满足 URL 筛选、分页、loading/empty/error/403/404、窄屏和键盘操作。

### 7.1 4E 验收

- 4E01：合同→设备→售后→待办/通知的所有反向链接准确。
- 4E02：合同提前完成校验和管理员 override 原因/审计准确。
- 4E03：统一时间轴权限裁剪、排序和游标无泄漏/重复。
- 4E04：新增页面状态完整，高风险动作可理解且可恢复。
- 4E05：内部枚举、UTC 时间和整数分不直接错误展示给用户。

## 8. 子任务 4F：E2E、性能、安全与切片收口

### 8.1 E2E 主旅程

1. 已签合同两件产品 → 生成两个设备占位 → 分别补序列号、交付、安装、验收。
2. 竞品设备录入 → 调拨安装单位 → 验证 owner 不变、history 完整。
3. 设备报修 → 诊断/处理/配件/待办 → resolved → closed → 新建关联复发事件。
4. 同一 Cron 连续执行两次 → 通知不重复；完成任务/回款后通知只 resolved 不自动 read。
5. task 表从切片 3 数据库升级后旧任务仍可完成，新售后任务外键有效。
6. 无权限用户尝试资产、售后、他人通知 API，全被服务端拒绝。
7. 并发生成设备、并发售后状态更新、并发 Cron 均保持一致。

### 8.2 性能与安全

- 合成 5,000 设备、10,000 售后事件、50,000 action/notification，关键列表 P95 <800ms，详情 <700ms，Cron 单批可在 Worker 限制内完成。
- 保存资产/售后/通知关键查询 `EXPLAIN QUERY PLAN`。
- 弱通知引用在创建、跳转、解决时校验 type/id；动态排序白名单，所有输入绑定。
- 审计不包含处理记录中的无关大文本复制或敏感认证数据。

### 8.3 4F 验收

- 4F01：七条 E2E 旅程通过并验证数据库最终状态。
- 4F02：目标规模性能达标或有批准例外和证据。
- 4F03：lint、typecheck、unit、integration、scheduled、E2E、build 全通过，无 skip/only。
- 4F04：空库及切片 3 增量 migration 通过，task checksum 和外键检查通过。
- 4F05：权限、CSRF/Origin、乐观锁、审计和幂等测试覆盖关键写入。
- 4F06：无公开调试入口、真实数据、秘密或未批准设计偏离。

## 9. 错误码最低清单

- `ASSET_SOURCE_CONTRACT_REQUIRED`
- `ASSET_CONTRACT_QUANTITY_EXCEEDED`
- `ASSET_SERIAL_DUPLICATE`
- `ASSET_SPLIT_INVALID`
- `ASSET_DATE_SEQUENCE_INVALID`
- `ASSET_LIFECYCLE_TRANSITION_INVALID`
- `ASSET_HAS_ACTIVE_SERVICE_CASES`
- `SERVICE_NUMBER_EXHAUSTED`
- `SERVICE_STATUS_TRANSITION_INVALID`
- `SERVICE_RESOLUTION_REQUIRED`
- `SERVICE_CHARGE_UNDECIDED`
- `SERVICE_CLOSED_IMMUTABLE`
- `SERVICE_FOLLOW_UP_REQUIRED`
- `SERVICE_ACTION_IMMUTABLE`
- `SERVICE_ACTION_ALREADY_VOIDED`
- `SERVICE_PART_AMOUNT_MISMATCH`
- `NOTIFICATION_ACCESS_DENIED`
- `NOTIFICATION_ENTITY_INVALID`
- `JOB_ALREADY_PROCESSED`

## 10. 最低自动测试范围

- 单元不少于 40 个：保修月份、状态机、编号、通知 episode/dedup、时区边界。
- 集成不少于 45 个：task 重建、合同生成设备、生命周期、售后原子写、权限、Cron/job_run。
- scheduled 测试覆盖每个 job 的正常、空集合、分页、单项失败、重复触发。
- E2E 至少上述 7 条，不能全部 mock 后端。

## 11. 切片总门禁

4A–4F 全部验收通过；物理模型最终无过渡差异；设备历史、售后事实和通知 episode 可追溯；Cron 幂等且不泄漏；迁移/性能/安全证据齐全，无未批准偏离后才能进入切片 5。
