# 2026-09-12 第四轮业务功能审计报告

- 范围：只读审计，聚焦**业务功能性缺陷**（权限泄露、状态机、计算与聚合口径、并发、前端交互），非代码健康。
- 方法：六路并行深挖（合同/回款、设备/售后、商机/联系人/机构、看板/工作台/通知、账号/权限/字典、前端），全部结论复核到文件行号；关键项由主控逐条回读源码二次确认。
- 工作区：`fix/code-health-round2`（含未提交的第三轮 R1–R6 修复）。第三轮已修的并发点（R2/R3/R4）与 R1/R5 不在本报告内。
- 结论：**未修改任何业务代码，未部署。**

标记：`CONFIRMED` = 已回读源码确证；`PLAUSIBLE` = 代码路径成立但当前仅 API 可触达或依赖特定组合。

---

## P0 权限 / 数据泄露

### A1. 回款读取接口全家族缺合同额脱敏（CONFIRMED）
- `api/src/modules/contract/payment.route.ts:25-47`（`payment-installments`、`payment-feed`、`payment-installments/:id`）与 `:194-213`（`payments/ledger`、`payments/overdue`）均仅以 `requireModule('payment','view')` 门控，**未调用 `redactContractData`**。
- `payment.service.ts:45-75` `toPublicInstallment` 原样返回 `amountCents`/`outstandingCents`。
- 影响：无合同额权限的纯财务角色（`payment` 查看 + 编辑、合同字段权限全 0）可从"登记到款"期次下拉或 `GET /payments/ledger?pageSize=100` 读到每期金额，求和即合同总额。设计明令"payment 查看权限不自动包含合同金额权限，不能泄露或反推出合同额"。
- 佐证不一致：同域 `/contracts/receivables` 经 `redactReceivableList`（`contract-redaction.ts:80-93`）正确把 `amountCents`/`outstandingCents` 归零，两条路径口径相反。

### A2. 合同时间线以错误模块标记并泄露到款金额（CONFIRMED）
- `api/src/modules/work/timeline-collectors.ts:602-604`：到款事件 `module: 'contract'`、`summary: ${row.amount_cents}`（原样金额）。
- `timeline.service.ts:162-200` 仅按 `event.module` 授权，`toTimelineEvent` 不过脱敏；模块映射无 `payment` 项。
- 影响：`contract` 查看但无合同额权限、且无 `payment` 权限者，调用 `GET /timeline?entityType=contract&entityId=N` 即可看到每笔到款金额，并反推合同额。

### A3. 已回款金额被按"合同额权限"脱敏，导致有回款权限者看到 ¥0（CONFIRMED，反向错误）
- `contract-redaction.ts:3-13` 把 `receivedTotalCents`/`receivedCents` 放入 `AMOUNT_KEYS`，`:41` 处 `!access.amount` 时归零，**没有 paymentStatus 分支**。
- 但 `ContractSummaryCards.vue:29-42` 的"已回款/未收款"卡以 `canViewPaymentStatus` 门控，而 `session.ts:171-177` 中 `paymentStatus` 与 `amount` 相互独立（payment 模块查看即满足）。
- 影响：合同查看 + 回款查看、无合同额权限的用户，在合同详情看到"已回款 ¥0 / 未收款 ¥0"（应为真实已回款），与同页回款流水中的真实到款自相矛盾。与项目决策 U-01（有效实收归回款权限、须保留）及 `redactReceivableList:88` 保留 `receivedCents` 的做法冲突。
- 建议：`receivedCents`/`receivedTotalCents`/`months.receivedCents` 改挂 `paymentStatus` 守卫；`outstandingCents` 保留 amount 守卫。

---

## P1 状态机 / 数据完整性 / 并发

### B1. 机构合并无环检测，可产生父子环并使递归 CTE 死循环（CONFIRMED）
- `organization.service.ts:762-764`：`merge()` 执行 `UPDATE organization_unit SET parent_id = target WHERE parent_id = source`，没有任何"target 不能是 source 后代"的校验（`move()` 有 `wouldCreateParentCycle`，merge 没有；mergePreview 也只计数）。
- 触发：把机构 S 并入其后代 T（S→A→T），语句令 `A.parent_id = T`，而 `T.parent_id = A`，形成 2-环；`CHECK (parent_id != id)` 只挡自环。
- 后果：`organization-overview.service.ts:66-79`、`contact.repository.ts:97-110`、`opportunity.service.ts:328-340` 等下钻递归 CTE 无深度保护，遇到环后无限递归/报错——360 概览、联系人"含下级"、商机利益相关方告警对该子树全部不可用。

### B2. 售后结案从不回写设备服务历史（功能缺失，CONFIRMED）
- `service-case.service.ts:583-660`（`resolve`/`close`）只改状态并 `completeRelatedTasks`，不触碰设备。
- 全库 grep：`last_service_date`、`next_service_due_date`、`asset_history.event_type='service_summary'`（`work/timeline-shared.ts:108` 有映射）**只有读、没有任何写入点**。
- 后果：设备的 `lastServiceDate`/`nextServiceDueDate` 永远为空；"长期未维护"筛选（`asset.repository.ts:174-176` 依据 `next_service_due_date`）永远返回空；设备时间线永远没有服务摘要事件。设计任务包（slice-04 行 168）要求结案时原子且留审计地回写。

### B3. 从合同明细生成设备：并发可超量、且非原子（CONFIRMED）
- `asset.service.ts:651-654` 先读取已生成数量并校验，`:682` 再单独 `db.batch` 插入，批内无条件守卫/条件插入。
- 触发：行数量 3、已生成 1，两个 `{quantity:2}` 并发请求都读到 1、都通过 `1+2≤3`，各插 2 台 → 共 5 台。
- 其次：设备插入（`:682`）与历史+审计（`:699`）分属两个 batch，中间失败会留下无历史无审计的设备。

### B4. 设备生命周期状态机完全不校验（CONFIRMED）
- `asset.service.ts` 的 `lifecycleEvent`（约 779-908）与 `changeStatus`（约 940-964）对任意当前状态接受任意事件/目标状态；设计错误码 `ASSET_LIFECYCLE_TRANSITION_INVALID` 全库从不抛出。
- 触发：`retired` 设备可经 `POST /assets/:id/change-status {lifecycleStatus:'active'}` 或补录 `acceptance`（`:819` 强制置 `active`）被"复活"；`planned` 可直接跳 `active`/`retired`。
- 已排除：`changeStatus→'resolved'` 不可利用（migration 0004 的 CHECK 要求 `resolved_at`/`resolution`）。

---

## P2 口径 / 聚合 / 交互不一致

### C1. 首页"活跃商机"含暂停商机，与同页其它口径及下钻不符（CONFIRMED）
- `dashboard.repository.ts:113-118` `activeOpportunities()` 用 `status IN ('open','on_hold')`，供 `homeActiveAmount`、`homeActiveCount`、`activeOpportunities`、`activeOpportunitiesWeighted`（`dashboard.service.ts:174-203`）。
- 同页漏斗 `trackingStatusFunnel`（`dashboard.repository.ts:493`）、按产品/研究方向分布、`activeNeeds`、`missingNextActionCount`、`overdueNextActionCount` 全部只用 `status='open'`；设计 §12 亦定义"活跃商机：status='open'"。
- 且这些卡的 `drillDown` 是 `{status:'open'}`，点进去的列表不含 on_hold，数字对不上。

### C2. 漏斗下钻参数前端不读，点击等于没过滤（CONFIRMED）
- 后端 `dashboard.service.ts:253-273` `funnelDrillDown` 发 `trackingStatus=跟进中|已报价|等结果|其他`。
- 前端 `OpportunitiesPage.vue:85,99` 只读 `route.query.tracking`，全仓无任何处读 `trackingStatus`。→ 点击漏斗条后仍展示全部 open 商机。

### C3. 漏斗分桶与列表筛选的谓词不同（CONFIRMED）
- 分桶（`dashboard.repository.ts:480-495`）：`tracking_active` = `跟进中 OR NULL OR 空白`；`tracking_other` = 其它任意文本的兜底。
- 列表筛选（`opportunity.repository.ts:146-148`）：`IFNULL(TRIM(current_blocker),'') = ?` 精确匹配。
- 后果：空白 `current_blocker` 的商机计入"跟进中"，但按"跟进中"筛选找不到；标签如"待签约"计入"其他"，按"其他"筛选也找不到。

### C4. 首页"已录入联系人的机构数"未排除已归档机构（CONFIRMED）
- `foundation.repository.ts:23-33` `organizationsWithContactsEntered` 无 `organization_unit.archived_at IS NULL`，而同文件其余查询均过滤归档。归档机构仍被计入，与 `keyOrganizationCount` 不一致。

### C5. 联系人列表"所属机构"筛选忽略任职结束日期（CONFIRMED）
- `contact.repository.ts:273-282` 的 `EXISTS` 无 `a.end_date IS NULL`；而 `organization-overview.service.ts:44-46`、`organization.repository.ts:150-159`、机构地图检查器都要求当前任职。
- 后果：某联系人当前任职在 A、历史（已结束）任职在 B，按 B 筛联系人会返回他，而机构树/360 对 B 显示 0 人。

### C6. `countCurrentAffiliations` 计入已归档联系人（CONFIRMED）
- `organization.repository.ts:202-211` 数 `contact_affiliation`（`end_date IS NULL`）却不 join 排除 `contact.archived_at`。
- 后果：归档某联系人（其任职未结束）后，机构树/360 显示 0 人，机构详情却显示"当前任职 1"；且归档该机构会被"仍有未结束任职"误挡。

### C7. 售后 `resolve()` 静默改计费方式、且 `paid` 无费用放行（CONFIRMED）
- `service-case.service.ts:605`：`charge_type === 'undecided' ? 'free_service' : ...`——把"未定"（可能含质保内）静默算成"免费服务"，且无审计说明。
- 同处及 `close()` 不校验"paid 必须填 `actual_fee_cents`"（DB 无此 CHECK）。

### C8. 新建设备弹窗不复位，重复打开沿用上次输入（CONFIRMED）
- `AssetsPage.vue:237` 按钮直接 `editorOpen = true`；`:488` 的 `el-dialog` 无 `@closed` 复位；`onCreate`（`:210-227`）也不复位 `form`。
- 后果：先在某客户下打开、填品牌/型号/序列号后取消，再次"新建设备"会带上旧值并可能创建到错误机构/重复序列号。`OpportunitiesPage.vue` 同一模式。

### C9. 清空"服务方式"不生效（CONFIRMED 代码路径）
- `ServiceCaseDetailPage.vue:277` 送 `isOnline: editForm.value.isOnline`；`el-select` 可清空时默认发 `undefined`，`patchServiceCase` 用 `JSON.stringify`（`web/src/api/service-case.ts:49-53`）会丢掉该键，服务端视为"不改"，旧值回弹。

### C10. "本年已签实际合同额"卡片按错权限门控，显示 ¥0（CONFIRMED）
- `ContractsPage.vue:675` 过滤 `canViewAmount`，但 `yearSignedActualCents` 在 `contract-redaction.ts:39` 按 `!actualAmount` 归零。
- 后果：有合同额权限、无实际合同额权限的用户看到"本年已签实际合同额 ¥0"。应按 `canViewActualAmount` 门控。

### C11. `hasOverdue` 筛选参数被接受却从不生效（CONFIRMED，仅 API）
- `shared/src/schemas/contract.ts:202-205` + `contract.route.ts:62` 解析该参数，`ContractService.list`（`contract.service.ts:365-379`）与 `ContractRepository.list`（`contract.repository.ts:137-218`）均无实现。无前端调用，属静默失效筛选。

### C12. 逾期口径：`deriveStatus` 与首页口径不一致（CONFIRMED，但测试锁定，判为口径差异）
- `payment.repository.ts:285-313`：部分回款且已过期 → `status='partial'`、`overdueDays=0`；`ledger` 的 `status='overdue'` 亦要求实收为 0（`:223-226`）。
- 而首页 `financeTotals.overdueCents`（`dashboard.repository.ts:324-346`）与 `paymentDuePreview`（`:658-685`）把"未结清且已过期"计入逾期。
- 注：`tests/integration/slice03-payment.test.ts:71-80` 显式把该场景断言为 `partial`，故按团队定义不算缺陷，仅记录两处口径不一致（首页逾期金额 vs 期次视图/台账）。

---

## P3 潜在 / 低危

- **D1（PLAUSIBLE）** `payment.service.ts:251-255` `replacePlan` 无条件删除期次；若已有到款，`payment_receipt` 的 `ON DELETE RESTRICT` 会抛原生 D1 错误（500）。前端不调用 `putInstallments`，属潜在。
- **D2（PLAUSIBLE）** `asset.service.ts:477,494` `patch()` 未在有序列号时强制拆分，可把 `quantity=5` 改成 `1` 静默丢 4 台；当前 UI 不发送 quantity。
- **D3（PLAUSIBLE）** 时间线 `task`/`activity` 深链固定跳 `/workbench`（`router/index.ts:101-106` 需 `work` 权限），仅有 `opportunity`/`customer_map` 权限者点击后被弹回首页。
- **D4** 合同"保存基本信息与产品"重建 end_user 时把 `contactSnapshot` 置空（`ContractDetailPage.vue:544-559` / `:284-286`），静默清掉已存快照（当前未展示，低影响）。
- **D5** `contact.service.ts:157-168` `stats` 用 UTC 日期算月初/asOf，北京 00:00–08:00 会偏一天（商机 stats 用 `shanghaiToday`）。
- **D6** `organization.service.ts:167-172`（create）与 `:355-360`（move）只 `findById` 校验父节点，未排除已归档父节点，可挂出孤儿子树。
- **D7** `dashboard.service.ts:494-495` coverage 门控 `opportunity||research` 但 loader 标 `module:'research'`，纯 opportunity 账号拿到空 coverage（当前无前端消费）。
- **D8** `dashboard.repository.ts:146` 用 `TRIM(next_action_summary)=''`，而列表筛选 `opportunity.repository.ts:173` 无 TRIM，纯空白值两侧计数不同。
- **D9** `dashboard.repository.ts:417` `myWorkPreview` 以 `due_at < datetime('now')` 排序，ISO 的 `T` 与 SQLite 空格比较导致同日已逾期项排序不冒泡（只影响顺序）。

---

## 已核验无误（本轮明确排除）

合同签署闸门（有明细必须指定最终用户；明细合计与计划合计须等于合同额）、完成闸门（结清为准、管理员可填原因提前完成）、有效到款 SQL（作废/冲正语义，`payment-sql.ts`）、单期超收服务端拦截、合同号格式与原子分配、90 天发货逾期 Cron 口径、通知按目标模块权限生成与读取过滤及去重、账号生命周期（停用/删除/末位管理员/超管保护与会话撤销）、字典产品/方向 RBAC 与机构去重、`requireModule`/`requireContractField` 绑定与守卫语义、`isCheckConstraintFailure(..., 'can_archive = 0')` 对 0015 匿名 CHECK 的判定。

---

## 修复落地（同日，在 `fix/code-health-round2` 工作区，未提交/未部署）

| 项 | 处理 |
|---|---|
| A1 回款接口缺脱敏 | 新增 `redactInstallmentAmounts`，`payment-installments`/`payment-feed`/`payments/ledger`/`payments/overdue`/`payment-installments/:id`/`:id/receipts` 均按合同额权限清零 `amountCents`/`outstandingCents`，`receivedCents` 保留 |
| A2 时间线泄露到款金额 | `TimelineService.events` 接收 `canViewContractAmount`，无权限时 `contract_receipt` 事件的 `summary` 置空 |
| A3 已回款按错权限脱敏 | `contract-redaction` 把 `receivedCents`/`receivedTotalCents`/`months.receivedCents` 改挂 `paymentStatus`；`outstandingCents` 仍挂 `amount` |
| B1 机构合并成环 | `merge()` 增加 `wouldCreateParentCycle(sourceId, targetId)` 守卫，命中返回 `TREE_CYCLE`(422) |
| B2 售后不回写服务历史 | `close()` 对 repair/maintenance/calibration 类，在同一批次回写设备 `last_service_date` 并写 `asset_history.service_summary`（原子+审计） |
| B3 生成设备并发超量 | `generateFromContractItem` 合并为单批次：批内守卫(累计+本次≤数量 且 合同 row_version) + 插入 + 历史；失败区分超量与 STALE_WRITE |
| B4 生命周期无校验 | `lifecycleEvent` 增加终态守卫：`retired` 不可被任何事件/改状态复活（完整转移表仍需设计确认） |
| C1 活跃商机含 on_hold | `activeOpportunities` 及 `activeOpportunitiesAt` 统一为 `status='open'` |
| C2/C3 漏斗下钻 | 后端改发 `tracking=<精确值>`；分桶与列表筛选统一为精确匹配（空白归“其他”，其下钻到全部进行中） |
| C4 首页机构 KPI | `organizationsWithContactsEntered` 排除已归档机构 |
| C5 联系人机构筛选 | 加 `end_date IS NULL` |
| C6 机构当前任职数 | `countCurrentAffiliations` 排除已归档联系人 |
| C7 计费方式静默改 | `resolve()` 改为 `undecided` 报 `SERVICE_CHARGE_UNDECIDED`，`paid` 无费用报错 |
| C8 新建设备弹窗 | 增加 `resetCreateForm`，按钮与 `@closed` 均复位 |
| C9 服务方式/地区清空 | 服务端 `CASE WHEN ?=1` 显式赋值，前端清空送 `null` |
| C10 年份卡片 | 按 `canViewActualAmount` 门控 |
| C11 hasOverdue | 在合同列表实现 90 天发货口径筛选（需 amount/回款状态权限） |
| D2 patch 缩数量 | 禁止通过 patch 改数量 |
| D4 end_user 快照 | 未重选联系人时保留已存 `contactSnapshot` |
| D5 联系人统计日期 | 改用 `shanghaiToday` |
| D6 归档父节点 | 创建/移动校验父节点未归档 |
| D8/D9 小口径 | `missingNextAction` 统一 TRIM；我的待办排序用 `datetime()` 比较 |

新增测试：`tests/unit/contract-redaction.test.ts`(4)、`tests/integration/round4-payment-redaction.test.ts`(1)、机构合并成环与售后结案回写用例(2)。验证：`pnpm typecheck`、`pnpm lint`(0 error/3 warning)、30→31 单测套件 121、40→41 集成套件 226、`pnpm build` 全部通过。

未修（低危/需设计确认）：D1 `replacePlan` 删有回款期次会 500（无 UI 调用）、D3 时间线深链对仅 opportunity/customer_map 权限者死路、B4 完整生命周期转移表。
