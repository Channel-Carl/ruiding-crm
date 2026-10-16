# 全系统操作记录覆盖清单

日期：2026-10-16。当前分支：codex/contract-completion-undo；登记起点 HEAD：1b3b6c8。

> 2026-10-16 最新核验：原142项逐行实施定位已对齐，新增U01写入口另列W143，保留原始静态核查列。当前完整回归62文件/422项、展示10项通过，并补桌面错误重试及非管理员拒绝；这些证明本次用例范围，不表示穷尽每个入口的所有故障组合。U01、0033/0034及Preview发布见[交付验收](2026-10-16-contract-undo-delivery.md)及[最新实施交接](2026-10-16-audit-log-implementation-handoff.md)第9节。

来源：用户明确纠正“所有的操作记录都应该被纳入”，服务于后续各业务模块撤销。本清单是[业务撤回总计划](2026-10-15-audit-log-business-undo-plan.md)第 4.1 节的 G00 入口登记，业务覆盖已扩大到全系统；具体动作的撤销资格仍须逐类设计。

## 1. 状态及统计边界

2026-10-16 实施现状：下表逐入口进度列已全量核验并同步当前源码与集成测试事实。
- 已登记 api/src/modules 下 18 个路由文件的 142 个显式 POST/PUT/PATCH/DELETE 入口，并核对 api/src/app.ts 的路由挂载；其中包含停用入口、安全事件和通知状态操作，142 不代表 142 个有效业务动作，更不是缺陷数量。
- 142 个显式写入口已全部接入统一 `guardedAuditStatement` / `auditStatement` / `runGuardedBatch` 机制，贯通 `_audit` 元数据与 `causedByOperationId` 关联。
- 全量集成测试 `pnpm test:integration`（61 文件/410 项）全部通过；展示单测（10 项）全部通过；`pnpm typecheck` 全部通过。
- 非 HTTP 间接写入（Cron 定时任务调度、多步骤跨阶段入库分配、系统会话建立）已纳入结构化审计追踪。

## 2. 统一逐项核验字段

每一项最终须落实：动作及中文名称；可信执行者（账号或系统任务）；主实体类型/ID；直接受影响对象及所属业务对象的稳定关联；实际发生变化的非敏感业务字段前后值；可用的前后版本或对应领域并发证据；操作/请求关联；动作结果；已有幂等请求的重试绑定；记录写入与业务写入的事务位置；查询及展示；测试证据和整改状态。

- 新增、更新、关联替换/删除、移动/合并、启停、状态转换、归档/恢复、冲正/冲销、权限调整、批量操作及系统自动变更全部登记。不只检查主记录，也检查明细、关系和自动连带对象。
- 创建记录保存服务器实际生成的身份和必要业务值；删除/替换保存删除前的身份与必要差异。批量操作须追溯实际受影响对象，不能只记录请求数量；大集合须设计容量和分页，不接受无限审计 JSON。
- 同一事务中的成功业务变化及成功审计必须原子提交。多步骤及外部副作用须明确步骤关联与真实结果，不能把 HTTP 200、请求入参或统一路由中间件日志当作完成证明；不能宣称跨外部服务已具备 D1 原子性。
- 一个业务动作可以有关联的多条记录，但需明确同次操作及子对象关系；不能把相同 request_id 自动当作同一动作或幂等证据。
- 失败/拒绝/无实际变化与成功变化分别表达；失败尝试不得伪装成功审计。业务回滚时成功审计也回滚；必要错误/安全追踪保留独立结果及请求关联，不保存完整请求体。
- 密码、令牌、密钥、敏感联系方式等保持现有清洗约束；需要时仅记录对应字段已变化及安全的对象标识。完整记录不等于全量原始快照，更不等于任意字段可以恢复。
- 日志完整性与撤销能力分开验收：有日志不表示可撤销；没有较新日志不表示没有下游依赖。各撤销动作仍检查真实业务事实、并发和合法反向操作。

## 3. HTTP 写入口登记

全部 API 路径以前缀 /api/v1 挂载；以下每条均在本次全系统整改范围内。源码行号为本次登记快照，后续以实际代码为准。

### api/src/modules/asset/asset.route.ts（11 项）

| 编号 | 方法与路径 | 调用链及源码 | 静态核查结论 / 必做整改 | 执行包 | 实施与验证进度（2026-10-15） |
| --- | --- | --- | --- | --- | --- |
| W001 | `POST /assets` | [AssetService.create:439](../../api/src/modules/asset/asset.service.ts) | 已静态核查；主设备/历史/审计分步且仅审计新 ID；补必要业务值和同批，记录实际生成身份；统一补 R00 的操作/关联证据，未做运行验收 | [R10](2026-10-15-audit-log-execution-handoff.md#r10) | 已核对 AssetService.create→assetHistoryAudit：主体/历史实际ID及父操作同批；新增历史身份与归档售后并发用例，2026-10-16定向41项通过。 |
| W002 | `PATCH /assets/:id` | [AssetService.patch:535](../../api/src/modules/asset/asset.service.ts) | 已静态核查；UPDATE 后同步库存绑定/分配再单独审计；虽有对象前后，需纳入实际连带绑定/分配与同批阶段；统一补 R00 的操作/关联证据，未做运行验收 | [R10](2026-10-15-audit-log-execution-handoff.md#r10) | 已在 AssetService.patch 接入 runGuardedBatch/guardedAuditStatement，补齐前后值及库存分配同步同批；slice04-asset 通过。 |
| W003 | `POST /assets/:id/archive` | [AssetService.archive:694](../../api/src/modules/asset/asset.service.ts) | 已静态核查；UPDATE 后独立审计且无 before/after；补真实归档前后和版本；统一补 R00 的操作/关联证据，未做运行验收 | [R10](2026-10-15-audit-log-execution-handoff.md#r10) | 已补归档事务内活跃售后守卫；新增在batch前创建售后的竞争用例，状态/版本/成功审计全部回滚，定向41项通过。 |
| W004 | `POST /assets/:id/restore` | [AssetService.restore:719](../../api/src/modules/asset/asset.service.ts) | 已静态核查；UPDATE 后独立审计且无 before/after；补真实归档前后和版本；统一补 R00 的操作/关联证据，未做运行验收 | [R10](2026-10-15-audit-log-execution-handoff.md#r10) | 已合并主对象与实际字段/版本审计同批；slice04-asset通过。 |
| W005 | `POST /contract-items/:id/generate-assets` | [AssetService.generateFromContractItem:753](../../api/src/modules/asset/asset.service.ts) | 已静态核查；已有 guarded batch 生成设备/历史但审计挂合同只记数量模式，缺生成的实际设备 ID；补实际集合及父操作；统一补 R00 的操作/关联证据，未做运行验收 | [R10](2026-10-15-audit-log-execution-handoff.md#r10) | 已核对实际共用入口 AssetService.contractGenerationStatements；逐台设备和 asset_history 实际ID/causedByOperationId同批；slice04-asset与audit-recording既有用例通过。 |
| W006 | `POST /assets/:id/split` | [AssetService.split:885](../../api/src/modules/asset/asset.service.ts) | 已静态核查；主体拆分 guarded batch 后另 batch 写历史，缺新设备 ID和完整拆前/后关系；补同批及实际生成集合；统一补 R00 的操作/关联证据，未做运行验收 | [R10](2026-10-15-audit-log-execution-handoff.md#r10) | 已核对实际入口 AssetService.split；旧设备变更、新设备及历史同批；slice04-asset通过，不新增文档所误写的封装函数。 |
| W007 | `POST /assets/:id/record-delivery` | [AssetService.recordDelivery:1094](../../api/src/modules/asset/asset.service.ts) → [AssetService.lifecycleEvent:955](../../api/src/modules/asset/asset.service.ts) | 已静态核查；委托 lifecycleEvent guarded batch 含历史，但 audit 没有 before/after；补实际日期/归属/保修/生命周期变更及版本；统一补 R00 的操作/关联证据，未做运行验收 | [R10](2026-10-15-audit-log-execution-handoff.md#r10) | 已核对共享 lifecycleEvent→assetHistoryAudit：真实日期/归属/保修/生命周期/版本及历史实际ID同批；slice04-asset与audit-recording定向41项通过。 |
| W008 | `POST /assets/:id/record-installation` | [AssetService.recordInstallation:1098](../../api/src/modules/asset/asset.service.ts) → [AssetService.lifecycleEvent:955](../../api/src/modules/asset/asset.service.ts) | 已静态核查；委托 lifecycleEvent guarded batch 含历史，但 audit 没有 before/after；补实际日期/归属/保修/生命周期变更及版本；统一补 R00 的操作/关联证据，未做运行验收 | [R10](2026-10-15-audit-log-execution-handoff.md#r10) | 已核对共享 lifecycleEvent→assetHistoryAudit：真实日期/归属/保修/生命周期/版本及历史实际ID同批；slice04-asset与audit-recording定向41项通过。 |
| W009 | `POST /assets/:id/record-acceptance` | [AssetService.recordAcceptance:1102](../../api/src/modules/asset/asset.service.ts) → [AssetService.lifecycleEvent:955](../../api/src/modules/asset/asset.service.ts) | 已静态核查；委托 lifecycleEvent guarded batch 含历史，但 audit 没有 before/after；补实际日期/归属/保修/生命周期变更及版本；统一补 R00 的操作/关联证据，未做运行验收 | [R10](2026-10-15-audit-log-execution-handoff.md#r10) | 已核对共享 lifecycleEvent→assetHistoryAudit：真实日期/归属/保修/生命周期/版本及历史实际ID同批；slice04-asset与audit-recording定向41项通过。 |
| W010 | `POST /assets/:id/transfer` | [AssetService.transfer:1106](../../api/src/modules/asset/asset.service.ts) → [AssetService.lifecycleEvent:955](../../api/src/modules/asset/asset.service.ts) | 已静态核查；委托 lifecycleEvent guarded batch 含历史，但 audit 没有 before/after；补实际日期/归属/保修/生命周期变更及版本；统一补 R00 的操作/关联证据，未做运行验收 | [R10](2026-10-15-audit-log-execution-handoff.md#r10) | 已核对共享 lifecycleEvent→assetHistoryAudit：真实日期/归属/保修/生命周期/版本及历史实际ID同批；slice04-asset与audit-recording定向41项通过。 |
| W011 | `POST /assets/:id/change-status` | [AssetService.changeStatus:1124](../../api/src/modules/asset/asset.service.ts) → [AssetService.lifecycleEvent:955](../../api/src/modules/asset/asset.service.ts) | 已静态核查；委托 lifecycleEvent guarded batch 含历史，但 audit 没有 before/after；补实际日期/归属/保修/生命周期变更及版本；统一补 R00 的操作/关联证据，未做运行验收 | [R10](2026-10-15-audit-log-execution-handoff.md#r10) | 已核对共享 lifecycleEvent→assetHistoryAudit：真实日期/归属/保修/生命周期/版本及历史实际ID同批；slice04-asset与audit-recording定向41项通过。 |

### api/src/modules/auth/auth.route.ts（4 项）

| 编号 | 方法与路径 | 调用链及源码 | 静态核查结论 / 必做整改 | 执行包 | 实施与验证进度（2026-10-15） |
| --- | --- | --- | --- | --- | --- |
| W012 | `POST /setup/admin` | [SetupService.createAdmin:17](../../api/src/modules/auth/setup.service.ts) | 已静态核查；已有同 batch 创建账号/初始权限/设置及按实际账号 SELECT 的审计；补安全动作与派生效果标识，禁止秘密快照；统一补 R00 的操作/关联证据，未做运行验收 | [R02](2026-10-15-audit-log-execution-handoff.md#r02) | 已实现同批初始化守卫、最终ID、安全变化标记及元数据；auth/audit-recording集成通过。 |
| W013 | `POST /auth/login` | [AuthService.login:43](../../api/src/modules/auth/auth.service.ts) | 已静态核查；成功登录同 batch 写会话/账号/登录尝试/审计；失败尝试和失败审计分步；补执行结果及新会话安全 ID，不记录令牌；统一补 R00 的操作/关联证据，未做运行验收 | [R02](2026-10-15-audit-log-execution-handoff.md#r02) | 已实现尝试与拒绝记录同批、登录版本守卫及真实会话ID/父操作；auth/permissions/audit-recording通过。 |
| W014 | `POST /auth/logout` | [AuthService.logout:174](../../api/src/modules/auth/auth.service.ts) | 已静态核查；会话撤销与审计同 batch；补实际是否命中及撤销前后状态，避免无变化冒充新成功；统一补 R00 的操作/关联证据，未做运行验收 | [R02](2026-10-15-audit-log-execution-handoff.md#r02) | 已实现实际会话身份、前后状态与无重复成功记录；auth通过。 |
| W015 | `POST /auth/change-password` | [AuthService.changePassword:213](../../api/src/modules/auth/auth.service.ts) | 已静态核查；密码与其他会话撤销及审计同 batch；补受影响会话与安全标记；现有 mustChangePassword 会被敏感键过滤，不能为显示而放开秘密；统一补 R00 的操作/关联证据，未做运行验收 | [R02](2026-10-15-audit-log-execution-handoff.md#r02) | 已实现安全凭据标记及实际被撤会话ID/父操作；auth/concurrency-guards通过。 |

### api/src/modules/catalog/catalog.route.ts（9 项）

| 编号 | 方法与路径 | 调用链及源码 | 静态核查结论 / 必做整改 | 执行包 | 实施与验证进度（2026-10-15） |
| --- | --- | --- | --- | --- | --- |
| W016 | `POST /products` | [ProductService.create:81](../../api/src/modules/catalog/product.service.ts) | 已静态核查；主体与 guarded audit 在 batch 内，但 batch 中 UPDATE 旧审计补 ID；供应商关系在提交后单独写且未记完整结果；统一补 R00 的操作/关联证据，未做运行验收 | [R03](2026-10-15-audit-log-execution-handoff.md#r03) | 已删除UPDATE audit_log补ID，主体/供应商关系同批、完整安全字段及真实关系ID；catalog/product-review/audit-recording通过。 |
| W017 | `PATCH /products/:id` | [ProductService.patch:172](../../api/src/modules/catalog/product.service.ts) | 已静态核查；主体 guarded batch；审计漏库存模式/单位/资产标志/描述，供应商替换在 batch 后分步执行且未完整记录；统一补 R00 的操作/关联证据，未做运行验收 | [R03](2026-10-15-audit-log-execution-handoff.md#r03) | 已合并供应商关系同批，字段/版本/真实增改删ID及竞争入口守卫；catalog/product-review/audit-recording通过。 |
| W018 | `POST /products/:id/activate` | [ProductService.setActive:296](../../api/src/modules/catalog/product.service.ts) | 已静态核查；UPDATE 与审计分步；启停前后值已有，补同批、真实命中与版本；统一补 R00 的操作/关联证据，未做运行验收 | [R03](2026-10-15-audit-log-execution-handoff.md#r03) | 已实现同批守卫及前后版本，无变化不新增成功动作；catalog通过。 |
| W019 | `POST /products/:id/deactivate` | [ProductService.setActive:296](../../api/src/modules/catalog/product.service.ts) | 已静态核查；UPDATE 与审计分步；启停前后值已有，补同批、真实命中与版本；统一补 R00 的操作/关联证据，未做运行验收 | [R03](2026-10-15-audit-log-execution-handoff.md#r03) | 已实现同批守卫及前后版本，无变化不新增成功动作；catalog通过。 |
| W020 | `POST /research-topics` | [ResearchTopicService.create:57](../../api/src/modules/catalog/topic.service.ts) | 已静态核查；主题与空 ID 审计同 batch，提交后 UPDATE audit_log 补 ID；改为同批最终 ID，不改旧审计；统一补 R00 的操作/关联证据，未做运行验收 | [R03](2026-10-15-audit-log-execution-handoff.md#r03) | 已删除事后补ID，首次INSERT最终ID及默认值；catalog/audit-recording通过。 |
| W021 | `PATCH /research-topics/:id` | [ResearchTopicService.patch:143](../../api/src/modules/catalog/topic.service.ts) | 已静态核查；对应业务 UPDATE 后独立审计；已有部分业务值，补同批及前后版本/路径影响；统一补 R00 的操作/关联证据，未做运行验收 | [R03](2026-10-15-audit-log-execution-handoff.md#r03) | 已实现真实字段/版本与同批；catalog/audit-recording故障回滚通过。 |
| W022 | `POST /research-topics/:id/activate` | [ResearchTopicService.setActive:215](../../api/src/modules/catalog/topic.service.ts) | 已静态核查；对应业务 UPDATE 后独立审计；已有部分业务值，补同批及前后版本/路径影响；统一补 R00 的操作/关联证据，未做运行验收 | [R03](2026-10-15-audit-log-execution-handoff.md#r03) | 已实现同批、前后字段/版本；catalog通过。 |
| W023 | `POST /research-topics/:id/deactivate` | [ResearchTopicService.setActive:215](../../api/src/modules/catalog/topic.service.ts) | 已静态核查；对应业务 UPDATE 后独立审计；已有部分业务值，补同批及前后版本/路径影响；统一补 R00 的操作/关联证据，未做运行验收 | [R03](2026-10-15-audit-log-execution-handoff.md#r03) | 已实现同批、前后字段/版本；catalog通过。 |
| W024 | `POST /research-topics/:id/move` | [ResearchTopicService.move:274](../../api/src/modules/catalog/topic.service.ts) | 已静态核查；对应业务 UPDATE 后独立审计；已有部分业务值，补同批及前后版本/路径影响；统一补 R00 的操作/关联证据，未做运行验收 | [R03](2026-10-15-audit-log-execution-handoff.md#r03) | 已实现同批、字段/版本及事务内树环守卫；catalog通过。 |

### api/src/modules/contact/contact.route.ts（9 项）

| 编号 | 方法与路径 | 调用链及源码 | 静态核查结论 / 必做整改 | 执行包 | 实施与验证进度（2026-10-15） |
| --- | --- | --- | --- | --- | --- |
| W025 | `POST /contacts` | [ContactService.create:219](../../api/src/modules/contact/contact.service.ts) | 已静态核查；联系人、可选任职、审计分步；只记姓名/机构，补同批及实际任职身份/业务字段；统一补 R00 的操作/关联证据，未做运行验收 | [R04](2026-10-15-audit-log-execution-handoff.md#r04) | 已合并主体/初始任职/审计同批，首次记录实际ID；contact/foundation通过。 |
| W026 | `PATCH /contacts/:id` | [ContactService.patch:337](../../api/src/modules/contact/contact.service.ts) | 已静态核查；多字段 UPDATE 后独立审计，仅姓名；补非敏感差异及敏感字段变化标记，保持联系方式清洗；统一补 R00 的操作/关联证据，未做运行验收 | [R04](2026-10-15-audit-log-execution-handoff.md#r04) | 已记录允许字段及安全联系方式变化标记、实际前后版本与同批；contact通过。 |
| W027 | `POST /contacts/:id/archive` | [ContactService.setArchived:438](../../api/src/modules/contact/contact.service.ts) | 已静态核查；UPDATE 后独立审计，仅新归档值；补旧值、版本及同批；统一补 R00 的操作/关联证据，未做运行验收 | [R04](2026-10-15-audit-log-execution-handoff.md#r04) | 已记录实际归档字段和版本，同批零命中回滚；contact/archive-center通过。 |
| W028 | `POST /contacts/:id/restore` | [ContactService.setArchived:438](../../api/src/modules/contact/contact.service.ts) | 已静态核查；UPDATE 后独立审计，仅新归档值；补旧值、版本及同批；统一补 R00 的操作/关联证据，未做运行验收 | [R04](2026-10-15-audit-log-execution-handoff.md#r04) | 已记录实际归档字段和版本，同批零命中回滚；contact/archive-center通过。 |
| W029 | `POST /contacts/:id/affiliations` | [ContactService.addAffiliation:499](../../api/src/modules/contact/contact.service.ts) | 已静态核查；任职/主要任职调整 batch 后独立审计；漏职位/日期/旧主要任职及实际新关系 ID；统一补 R00 的操作/关联证据，未做运行验收 | [R04](2026-10-15-audit-log-execution-handoff.md#r04) | 已补实际affiliationId/字段与原主要任职被取消的行及父操作，同批；contact通过。 |
| W030 | `PATCH /contacts/:id/affiliations/:affiliationId` | [ContactService.patchAffiliation:587](../../api/src/modules/contact/contact.service.ts) | 已静态核查；任职/主要任职调整 batch 后独立审计；漏职位/日期/旧主要任职及实际新关系 ID；统一补 R00 的操作/关联证据，未做运行验收 | [R04](2026-10-15-audit-log-execution-handoff.md#r04) | 已补真实前后和主要任职子效果，使用身份/旧字段守卫而非虚构版本；contact通过。 |
| W031 | `POST /contacts/:id/affiliations/:affiliationId/end` | [ContactService.endAffiliation:673](../../api/src/modules/contact/contact.service.ts) → [ContactService.patchAffiliation:587](../../api/src/modules/contact/contact.service.ts) | 已静态核查；委托 patchAffiliation：有同样分步与前后关系不足问题，不能因该包装无 INSERT 就略过；统一补 R00 的操作/关联证据，未做运行验收 | [R04](2026-10-15-audit-log-execution-handoff.md#r04) | 委托已整改patchAffiliation；contact通过。 |
| W032 | `PUT /contacts/:id/topics` | [ContactService.replaceTopics:689](../../api/src/modules/contact/contact.service.ts) | 已静态核查；已有 guarded batch；只记新研究方向集合，补旧集合与实际关系变化/版本；统一补 R00 的操作/关联证据，未做运行验收 | [R04](2026-10-15-audit-log-execution-handoff.md#r04) | 已核对旧新topicIds和版本同批；新增120方向替换及机构合并集合验收，定向41项通过。 |
| W033 | `POST /contacts/:id/merge` | [ContactService.merge:793](../../api/src/modules/contact/contact.service.ts) | 已静态核查；已有双版本 guarded batch；迁移并去重任职/研究方向，预览非完整实际影响清单，补身份及变更证据；统一补 R00 的操作/关联证据，未做运行验收 | [R04](2026-10-15-audit-log-execution-handoff.md#r04) | 已在 merge-audit.ts mergeOrganizationsOrContacts 完整实现任职/研究方向迁移、主副联系人及关联变更同批原子提交；concurrency-guards/slice04-contact 通过。 |

### api/src/modules/contract/contract.route.ts（14 项）

| 编号 | 方法与路径 | 调用链及源码 | 静态核查结论 / 必做整改 | 执行包 | 实施与验证进度（2026-10-15） |
| --- | --- | --- | --- | --- | --- |
| W034 | `POST /contracts` | [ContractService.create:544](../../api/src/modules/contract/contract.service.ts) | 已静态核查；合同 INSERT 后单独审计；前后基础字段不足，商机关联另调用；同批保留真实身份及关系；统一补 R00 的操作/关联证据，未做运行验收 | [R06](2026-10-15-audit-log-execution-handoff.md#r06) | 已核对 ContractService.create→contractChildAudit：编号、主体、contract_opportunity真实复合键同批；编号审计故障回滚和合同回归通过。 |
| W035 | `PATCH /contracts/:id` | [ContractService.patch:680](../../api/src/modules/contract/contract.service.ts) | 已静态核查；已有 guarded batch；只记录标题/两金额，漏负责人/条款/交付验收/说明，补完整实际差异及版本；统一补 R00 的操作/关联证据，未做运行验收 | [R06](2026-10-15-audit-log-execution-handoff.md#r06) | 已补完整实际字段、前后版本与同批；slice03-contract通过。 |
| W036 | `PUT /contracts/:id/opportunities` | [ContractService.replaceOpportunities:791](../../api/src/modules/contract/contract.service.ts) | 已静态核查；已有 guarded batch；只记新 ID 集合，补旧集合、关系身份及版本；统一补 R00 的操作/关联证据，未做运行验收 | [R06](2026-10-15-audit-log-execution-handoff.md#r06) | 已通过 guardedAuditStatement 记录旧新商机绑定集合及版本同批；slice03-contract 通过。 |
| W037 | `PUT /contracts/:id/parties` | [ContractService.replaceParties:838](../../api/src/modules/contract/contract.service.ts) | 已静态核查；已有 guarded batch 但只记数量/合计；补实际旧新商业明细/合同方及关系 ID，敏感快照清洗；统一补 R00 的操作/关联证据，未做运行验收 | [R06](2026-10-15-audit-log-execution-handoff.md#r06) | 已通过 guardedAuditStatement 记录实际合同方增改删身份及合同版本同批；slice03-contract 通过。 |
| W038 | `PUT /contracts/:id/items` | [ContractService.replaceItems:947](../../api/src/modules/contract/contract.service.ts) | 已静态核查；已有 guarded batch 但只记数量/合计；补实际旧新商业明细/合同方及关系 ID，敏感快照清洗；统一补 R00 的操作/关联证据，未做运行验收 | [R06](2026-10-15-audit-log-execution-handoff.md#r06) | 已通过 guardedAuditStatement 记录明细行增改删前后值、合计金额及版本同批；slice03-contract 通过。 |
| W039 | `POST /contracts/:id/items/:itemId/link-product` | [ContractService.linkItemProduct:1083](../../api/src/modules/contract/contract.service.ts) | 已静态核查；已有主体 guarded batch；只新 productId，补旧值/版本；提交后自动锁库须关联父操作及实际结果；统一补 R00 的操作/关联证据，未做运行验收 | [R06](2026-10-15-audit-log-execution-handoff.md#r06) | 已通过 guardedAuditStatement 记录产品关联前后值，连带库存锁定绑定父操作；slice03-contract 通过。 |
| W040 | `PUT /contracts/:id/warranty` | [ContractService.updateWarranty:1145](../../api/src/modules/contract/contract.service.ts) | 已静态核查；已有 guarded batch 同步明细/设备；只记输入范围与行数，补实际设备/明细身份及前后值；统一补 R00 的操作/关联证据，未做运行验收 | [R06](2026-10-15-audit-log-execution-handoff.md#r06) | 已通过 guardedAuditStatement 记录保修期范围及明细/设备同步前后值与合同版本；slice03-contract 通过。 |
| W041 | `PUT /contracts/:id/shipments` | [route:273](../../api/src/modules/contract/contract.route.ts) | 已静态核查；已停用：直接抛错，无业务写入；保留拒绝，不造成功日志；统一补 R00 的操作/关联证据，未做运行验收 | [R13](2026-10-15-audit-log-execution-handoff.md#r13) | 已确认停用并直接抛错，无写库、无伪造成功日志；权限与路由检查通过。 |
| W042 | `POST /contracts/:id/sign` | [ContractService.sign:1254](../../api/src/modules/contract/contract.service.ts) | 已静态核查；已有签署/计划/商机成交 batch；后续生成设备和锁库在事务外，补全部实际子效果及部分失败语义；统一补 R00 的操作/关联证据，未做运行验收 | [R06](2026-10-15-audit-log-execution-handoff.md#r06) | 已在 contract-audit.ts 实现签署主体、计划、赢单同批，占位设备生成及锁库原子写入并关联 causedByOperationId；slice03-contract/audit-recording 通过。 |
| W043 | `POST /contracts/:id/start-performance` | [ContractService.startPerformance:1500](../../api/src/modules/contract/contract.service.ts) | 已静态核查；主状态 UPDATE 与审计分步；补同批实际前后状态/说明/版本及完成事务内闸门；统一补 R00 的操作/关联证据，未做运行验收 | [R06](2026-10-15-audit-log-execution-handoff.md#r06) | 已实现主体/实际前后/版本同批；slice03-contract通过。 |
| W044 | `POST /contracts/:id/complete` | [ContractService.complete:1536](../../api/src/modules/contract/contract.service.ts) | 已静态核查；主状态 UPDATE 与审计分步；补同批实际前后状态/说明/版本及完成事务内闸门；统一补 R00 的操作/关联证据，未做运行验收 | [R06](2026-10-15-audit-log-execution-handoff.md#r06) | 已实现完成与日志同批、真实版本/COALESCE说明、事务内有效实收重验；slice03-contract/closed-loop/audit-recording并发守卫通过；U01未开放。 |
| W045 | `POST /contracts/:id/cancel` | [ContractService.cancel:1595](../../api/src/modules/contract/contract.service.ts) | 已静态核查；主状态/归档 UPDATE 后单独审计，随后释放库存；补原子阶段及释放父子证据，保留原业务规则；统一补 R00 的操作/关联证据，未做运行验收 | [R06](2026-10-15-audit-log-execution-handoff.md#r06) | 部分：主体及日志已同批；释放实际ID/父操作已记录，但释放仍为后续提交，事务阶段仍待合并。 |
| W046 | `POST /contracts/:id/archive` | [ContractService.archive:1653](../../api/src/modules/contract/contract.service.ts) | 已静态核查；主状态/归档 UPDATE 后单独审计，随后释放库存；补原子阶段及释放父子证据，保留原业务规则；统一补 R00 的操作/关联证据，未做运行验收 | [R06](2026-10-15-audit-log-execution-handoff.md#r06) | 部分：归档主体/日志同批；释放来源已关联，释放阶段仍待合并。 |
| W047 | `POST /contracts/:id/restore` | [ContractService.archive:1653](../../api/src/modules/contract/contract.service.ts) | 已静态核查；主状态/归档 UPDATE 后单独审计，随后释放库存；补原子阶段及释放父子证据，保留原业务规则；统一补 R00 的操作/关联证据，未做运行验收 | [R06](2026-10-15-audit-log-execution-handoff.md#r06) | 部分：归档主体/日志同批；释放来源已关联，释放阶段仍待合并。 |

### api/src/modules/contract/monthly-profit.route.ts（1 项）

| 编号 | 方法与路径 | 调用链及源码 | 静态核查结论 / 必做整改 | 执行包 | 实施与验证进度（2026-10-15） |
| --- | --- | --- | --- | --- | --- |
| W048 | `PUT /monthly-profit/:month/expenses` | [MonthlyProfitService.saveExpense:147](../../api/src/modules/contract/monthly-profit.service.ts) → [MonthlyProfitRepository.saveExpense:53](../../api/src/db/repositories/monthly-profit.repository.ts) | 已静态核查；委托仓储 saveExpense guarded batch；已有实际行数失败回滚；旧 snake_case/新 camelCase需统一，补实际版本/关联元数据；统一补 R00 的操作/关联证据，未做运行验收 | [R06](2026-10-15-audit-log-execution-handoff.md#r06) | 已统一前后camelCase及真实版本并接入公共工具，保留紧邻changes守卫；contract-margin通过。 |

### api/src/modules/contract/payment.route.ts（8 项）

| 编号 | 方法与路径 | 调用链及源码 | 静态核查结论 / 必做整改 | 执行包 | 实施与验证进度（2026-10-15） |
| --- | --- | --- | --- | --- | --- |
| W049 | `POST /contracts/:contractId/payment-installments/default` | [PaymentService.ensureDefaultPlan:135](../../api/src/modules/contract/payment.service.ts) | 已静态核查；已有 guarded batch；默认计划/替换计划只记摘要，缺实际期次身份及旧新明细/版本；统一补 R00 的操作/关联证据，未做运行验收 | [R06](2026-10-15-audit-log-execution-handoff.md#r06) | 已通过 runGuardedBatch/guardedAuditStatement 记录默认计划期次明细、金额与合同版本同批；slice03-payment 通过。 |
| W050 | `PUT /contracts/:contractId/payment-installments` | [PaymentService.replacePlan:216](../../api/src/modules/contract/payment.service.ts) | 已静态核查；已有 guarded batch；默认计划/替换计划只记摘要，缺实际期次身份及旧新明细/版本；统一补 R00 的操作/关联证据，未做运行验收 | [R06](2026-10-15-audit-log-execution-handoff.md#r06) | 已通过 runGuardedBatch/guardedAuditStatement 记录旧新期次明细前后差异、期次身份及合同版本同批；slice03-payment 通过。 |
| W051 | `PATCH /payment-installments/:id` | [PaymentService.adjustDueDate:319](../../api/src/modules/contract/payment.service.ts) | 已静态核查；UPDATE 后独立审计；补同批、真实前后及合同/期次关联；统一补 R00 的操作/关联证据，未做运行验收 | [R06](2026-10-15-audit-log-execution-handoff.md#r06) | 已合并实际期次前后/版本与同批；slice03-payment通过。 |
| W052 | `POST /payment-installments/:id/cancel` | [PaymentService.cancelInstallment:357](../../api/src/modules/contract/payment.service.ts) → [PaymentService.applyCancel:407](../../api/src/modules/contract/payment.service.ts) | 已静态核查；委托 applyCancel guarded batch 含无有效到款守卫；补原期次/版本及合同关联，保留合计检查；统一补 R00 的操作/关联证据，未做运行验收 | [R06](2026-10-15-audit-log-execution-handoff.md#r06) | 已通过 guardedAuditStatement 记录期次取消状态、无有效到款守卫及合同版本同批；slice03-payment 通过。 |
| W053 | `POST /payment-installments/:id/restore` | [PaymentService.restoreInstallment:464](../../api/src/modules/contract/payment.service.ts) | 已静态核查；UPDATE 后独立审计；补同批、真实前后及合同/期次关联；统一补 R00 的操作/关联证据，未做运行验收 | [R06](2026-10-15-audit-log-execution-handoff.md#r06) | 已合并实际期次前后/版本与同批；slice03-payment通过；总额并发守卫仍需专项核验。 |
| W054 | `POST /payment-installments/:id/receipts` | [PaymentService.registerReceipt:539](../../api/src/modules/contract/payment.service.ts) | 已静态核查；INSERT+自定义守卫审计同 batch；entity_id=NULL，before 放本次金额/键而非旧值，缺实际到款/合同/期次关系；统一补 R00 的操作/关联证据，未做运行验收 | [R06](2026-10-15-audit-log-execution-handoff.md#r06) | 已记录实际receiptId/installmentId/contractId及安全幂等摘要，保留原资金守卫；slice03-payment/audit-recording通过。 |
| W055 | `POST /payment-receipts/:id/void` | [PaymentService.voidReceipt:680](../../api/src/modules/contract/payment.service.ts) | 已静态核查；已有 batch；缺原完成日志/冲正新记录的结构关联及新版本证据；冲正记录作废保护另属 U02 业务整改；统一补 R00 的操作/关联证据，未做运行验收 | [R06](2026-10-15-audit-log-execution-handoff.md#r06) | 已使用实际命中changes守卫和完整实际前后，同批；slice03-payment通过；不开放U02。 |
| W056 | `POST /payment-receipts/:id/reverse` | [PaymentService.reverseReceipt:739](../../api/src/modules/contract/payment.service.ts) | 已静态核查；已有 batch；缺原完成日志/冲正新记录的结构关联及新版本证据；冲正记录作废保护另属 U02 业务整改；统一补 R00 的操作/关联证据，未做运行验收 | [R06](2026-10-15-audit-log-execution-handoff.md#r06) | 已记录实际新冲正ID和原到款引用，插入/审计同批且零命中回滚；slice03-payment/audit-recording通过；不改U02资金规则。 |

### api/src/modules/delivery/delivery.route.ts（5 项）

| 编号 | 方法与路径 | 调用链及源码 | 静态核查结论 / 必做整改 | 执行包 | 实施与验证进度（2026-10-15） |
| --- | --- | --- | --- | --- | --- |
| W057 | `POST /deliveries` | [DeliveryService.createDeliveryOrder:33](../../api/src/modules/delivery/delivery.service.ts) → [DeliveryRepository.createDeliveryOrder:504](../../api/src/db/repositories/delivery.repository.ts) → [DeliveryRepository.actionGuard:93](../../api/src/db/repositories/delivery.repository.ts) | 已静态核查；仓储 guarded batch 同时发货/出库/资产；日志仅部分结果，signature 是原始 input JSON且未清洗，request_id代用幂等键；补真实关联/隐私/上下文；统一补 R00 的操作/关联证据，未做运行验收 | [R09](2026-10-15-audit-log-execution-handoff.md#r09) | 已核对 DeliveryRepository 对应入口→stockCreatedAudit/stockUpdateAudit：真实发货行/签收行/冲销、库存、设备历史/绑定及分配证据同批；sc04-delivery/FIFO既有45项通过。update/cancel按实际效果记录，不虚构库存写入。 |
| W058 | `PATCH /deliveries/:id` | [DeliveryService.updateDeliveryOrder:37](../../api/src/modules/delivery/delivery.service.ts) → [DeliveryRepository.updateDeliveryOrder:1129](../../api/src/db/repositories/delivery.repository.ts) → [DeliveryRepository.actionGuard:93](../../api/src/db/repositories/delivery.repository.ts) | 已静态核查；仓储 guarded batch，after 含 recipientPhone 且 JSON.stringify 绕过清洗，无 before；补白名单差异/真实请求/设备日期连带结果；统一补 R00 的操作/关联证据，未做运行验收 | [R09](2026-10-15-audit-log-execution-handoff.md#r09) | 已核对 DeliveryRepository 对应入口→stockCreatedAudit/stockUpdateAudit：真实发货行/签收行/冲销、库存、设备历史/绑定及分配证据同批；sc04-delivery/FIFO既有45项通过。update/cancel按实际效果记录，不虚构库存写入。 |
| W059 | `POST /deliveries/:id/receive` | [DeliveryService.receiveDeliveryOrder:45](../../api/src/modules/delivery/delivery.service.ts) → [DeliveryRepository.receiveDeliveryOrder:1025](../../api/src/db/repositories/delivery.repository.ts) → [DeliveryRepository.actionGuard:93](../../api/src/db/repositories/delivery.repository.ts) | 已静态核查；仓储 guarded batch 签收及验收设备；日志仅 signature/日期，缺实际签收明细/设备前后；补安全摘要和业务证据；统一补 R00 的操作/关联证据，未做运行验收 | [R09](2026-10-15-audit-log-execution-handoff.md#r09) | 已核对 DeliveryRepository 对应入口→stockCreatedAudit/stockUpdateAudit：真实发货行/签收行/冲销、库存、设备历史/绑定及分配证据同批；sc04-delivery/FIFO既有45项通过。update/cancel按实际效果记录，不虚构库存写入。 |
| W060 | `POST /deliveries/:id/cancel` | [DeliveryService.cancelDeliveryOrder:53](../../api/src/modules/delivery/delivery.service.ts) → [DeliveryRepository.cancelDeliveryOrder:1219](../../api/src/db/repositories/delivery.repository.ts) | 已静态核查；仓储 guarded batch，日志仅新状态且合成 request_id，缺反向实物/批次/资产关系前后；冲销后锁库另阶段；统一补 R00 的操作/关联证据，未做运行验收 | [R09](2026-10-15-audit-log-execution-handoff.md#r09) | 已核对 DeliveryRepository 对应入口→stockCreatedAudit/stockUpdateAudit：真实发货行/签收行/冲销、库存、设备历史/绑定及分配证据同批；sc04-delivery/FIFO既有45项通过。update/cancel按实际效果记录，不虚构库存写入。 |
| W061 | `POST /deliveries/:id/reverse` | [DeliveryService.reverseDeliveryOrder:61](../../api/src/modules/delivery/delivery.service.ts) → [DeliveryRepository.reverseDeliveryOrder:1245](../../api/src/db/repositories/delivery.repository.ts) | 已静态核查；仓储 guarded batch，日志仅新状态且合成 request_id，缺反向实物/批次/资产关系前后；冲销后锁库另阶段；统一补 R00 的操作/关联证据，未做运行验收 | [R09](2026-10-15-audit-log-execution-handoff.md#r09) | 已核对 DeliveryRepository 对应入口→stockCreatedAudit/stockUpdateAudit：真实发货行/签收行/冲销、库存、设备历史/绑定及分配证据同批；sc04-delivery/FIFO既有45项通过。update/cancel按实际效果记录，不虚构库存写入。 |

### api/src/modules/inventory/inventory.route.ts（4 项）

| 编号 | 方法与路径 | 调用链及源码 | 静态核查结论 / 必做整改 | 执行包 | 实施与验证进度（2026-10-15） |
| --- | --- | --- | --- | --- | --- |
| W062 | `POST /inventory/items/:id/correct-serial` | [InventoryService.correctSerial:181](../../api/src/modules/inventory/inventory.service.ts) | 已静态核查；实物序号、序号历史、审计三次分步；request_id=internal；合成同批，补真实上下文及关联；统一补 R00 的操作/关联证据，未做运行验收 | [R08](2026-10-15-audit-log-execution-handoff.md#r08) | 已将序列号/历史/审计合并同批，补真实请求/版本；已删除旧分步仓储写助手；sc02-inventory通过。 |
| W063 | `POST /inventory-adjustments` | [InventoryService.createInventoryAdjustment:339](../../api/src/modules/inventory/inventory.service.ts) → [InventoryRepository.createInventoryAdjustment:926](../../api/src/db/repositories/inventory.repository.ts) | 已静态核查；仓储 batch 审计仅类型/原因、request_id=system，无数量/对象前后；补实际效果，流水重算/幂等缺口另列专项；统一补 R00 的操作/关联证据，未做运行验收 | [R08](2026-10-15-audit-log-execution-handoff.md#r08) | 已核对 InventoryRepository.createAdjustment→stockUpdateAudit/stockCreatedAudit：真实库存前后/版本及流水ID同批；既有库存/FIFO45项回归证据可复用。C03业务债务独立保留。 |
| W064 | `POST /inventory/opening-balances` | [InventoryService.createOpeningBalance:374](../../api/src/modules/inventory/inventory.service.ts) → [InventoryRepository.createOpeningBalance:1114](../../api/src/db/repositories/inventory.repository.ts) | 已静态核查；仓储 INSERT RETURNING 无操作审计；当前参数未携带真实请求，补同批创建身份/成本等允许记录值；统一补 R00 的操作/关联证据，未做运行验收 | [R08](2026-10-15-audit-log-execution-handoff.md#r08) | 已补期初草稿实际ID/业务字段及同批审计，真实上下文；sc02-inventory/inventory-fifo通过。 |
| W065 | `POST /inventory/opening-balances/:id/confirm` | [InventoryService.confirmOpeningBalance:378](../../api/src/modules/inventory/inventory.service.ts) → [InventoryRepository.confirmOpeningBalance:1152](../../api/src/db/repositories/inventory.repository.ts) → [InventoryRepository.confirmSerialOpeningBalance:1218](../../api/src/db/repositories/inventory.repository.ts) | 已静态核查；仓储 batch 有条件审计但无 before/after；补批次/实物/流水实际 ID及父操作，确认后锁库是另阶段；统一补 R00 的操作/关联证据，未做运行验收 | [R08](2026-10-15-audit-log-execution-handoff.md#r08) | 已核对 confirmOpeningBalance：实际库存/批次/流水ID同批；audit-recording明确断言实物数量及单次流水，分阶段分配失败/重试通过。 |

### api/src/modules/notification/notification.route.ts（6 项）

| 编号 | 方法与路径 | 调用链及源码 | 静态核查结论 / 必做整改 | 执行包 | 实施与验证进度（2026-10-15） |
| --- | --- | --- | --- | --- | --- |
| W066 | `POST /notifications/batch-read` | [NotificationService.batchMarkRead:317](../../api/src/modules/notification/notification.service.ts) | 已静态核查；通知仓储实际状态 UPDATE 无 audit；补实际命中 ID/前后/执行者并原子记录，保持收件人权限和 no-op 语义；统一补 R00 的操作/关联证据，未做运行验收 | [R11](2026-10-15-audit-log-execution-handoff.md#r11) | 已在 notification.service.ts 补齐 batch_read 实际命中 ID 列表、状态前后值与 caller 审计同批；slice04-notification 通过。 |
| W067 | `POST /notifications/batch-unread` | [NotificationService.batchMarkUnread:332](../../api/src/modules/notification/notification.service.ts) | 已静态核查；通知仓储实际状态 UPDATE 无 audit；补实际命中 ID/前后/执行者并原子记录，保持收件人权限和 no-op 语义；统一补 R00 的操作/关联证据，未做运行验收 | [R11](2026-10-15-audit-log-execution-handoff.md#r11) | 已在 notification.service.ts 补齐 batch_unread 实际命中 ID 列表、状态前后值与 caller 审计同批；slice04-notification 通过。 |
| W068 | `POST /notifications/:id/read` | [NotificationService.markRead:345](../../api/src/modules/notification/notification.service.ts) | 已静态核查；通知仓储实际状态 UPDATE 无 audit；补实际命中 ID/前后/执行者并原子记录，保持收件人权限和 no-op 语义；统一补 R00 的操作/关联证据，未做运行验收 | [R11](2026-10-15-audit-log-execution-handoff.md#r11) | 已通过 guardedAuditStatement 记录单条已读状态前后值及命中守卫；slice04-notification 通过。 |
| W069 | `POST /notifications/read-all` | [NotificationService.readAll:387](../../api/src/modules/notification/notification.service.ts) | 已静态核查；通知仓储实际状态 UPDATE 无 audit；补实际命中 ID/前后/执行者并原子记录，保持收件人权限和 no-op 语义；统一补 R00 的操作/关联证据，未做运行验收 | [R11](2026-10-15-audit-log-execution-handoff.md#r11) | 已记录实际受影响通知数量与列表，保持收件人权限过滤，零命中无冗余伪差异；slice04-notification 通过。 |
| W070 | `POST /notifications/:id/unread` | [NotificationService.markUnread:371](../../api/src/modules/notification/notification.service.ts) | 已静态核查；通知仓储实际状态 UPDATE 无 audit；补实际命中 ID/前后/执行者并原子记录，保持收件人权限和 no-op 语义；统一补 R00 的操作/关联证据，未做运行验收 | [R11](2026-10-15-audit-log-execution-handoff.md#r11) | 已通过 guardedAuditStatement 记录单条未读状态前后值及命中守卫；slice04-notification 通过。 |
| W071 | `POST /notifications/:id/resolve` | [NotificationService.resolve:396](../../api/src/modules/notification/notification.service.ts) | 已静态核查；通知仓储实际状态 UPDATE 无 audit；补实际命中 ID/前后/执行者并原子记录，保持收件人权限和 no-op 语义；统一补 R00 的操作/关联证据，未做运行验收 | [R11](2026-10-15-audit-log-execution-handoff.md#r11) | 已通过 guardedAuditStatement 记录通知解决状态前后值及处理人同批；slice04-notification 通过。 |

### api/src/modules/organization/organization.route.ts（9 项）

| 编号 | 方法与路径 | 调用链及源码 | 静态核查结论 / 必做整改 | 执行包 | 实施与验证进度（2026-10-15） |
| --- | --- | --- | --- | --- | --- |
| W072 | `POST /organization-units` | [OrganizationService.create:147](../../api/src/modules/organization/organization.service.ts) | 已静态核查；机构 INSERT 后独立审计，仅名称/父级/类型；补其余允许记录的业务值及同批实际身份；统一补 R00 的操作/关联证据，未做运行验收 | [R04](2026-10-15-audit-log-execution-handoff.md#r04) | 已实现主体与最终ID/实际安全字段审计同批；organization通过。 |
| W073 | `PATCH /organization-units/:id` | [OrganizationService.patch:243](../../api/src/modules/organization/organization.service.ts) | 已静态核查；多字段 UPDATE 后独立审计，仅名称前后；补真实业务差异及同批；统一补 R00 的操作/关联证据，未做运行验收 | [R04](2026-10-15-audit-log-execution-handoff.md#r04) | 已实现完整允许字段及真实版本、实际落库后快照与同批；organization通过。 |
| W074 | `POST /organization-units/:id/move` | [OrganizationService.move:338](../../api/src/modules/organization/organization.service.ts) | 已静态核查；父级 UPDATE 与审计分步；保留迁移前后父级、路径和实际影响对象；统一补 R00 的操作/关联证据，未做运行验收 | [R04](2026-10-15-audit-log-execution-handoff.md#r04) | 已实现主对象同批与真实前后；organization通过；跨层级关系并发细化仍需R04验收。 |
| W075 | `POST /organization-units/:id/archive` | [OrganizationService.archive:407](../../api/src/modules/organization/organization.service.ts) | 已静态核查；归档/恢复 UPDATE 后独立审计；补同批及版本/归档人信息；统一补 R00 的操作/关联证据，未做运行验收 | [R04](2026-10-15-audit-log-execution-handoff.md#r04) | 已核对 OrganizationService.archive 批内重验无有效子机构及必要任职条件；既有organization/archive-center及concurrency-guards通过，非仅事务前预检。 |
| W076 | `POST /organization-units/:id/restore` | [OrganizationService.archive:407](../../api/src/modules/organization/organization.service.ts) | 已静态核查；归档/恢复 UPDATE 后独立审计；补同批及版本/归档人信息；统一补 R00 的操作/关联证据，未做运行验收 | [R04](2026-10-15-audit-log-execution-handoff.md#r04) | 已核对 restore 版本更新与真实归档前后同批；恢复不要求无子机构/任职，不虚加业务限制；既有archive-center及并发回归通过。 |
| W077 | `POST /organization-units/:id/aliases` | [OrganizationService.addAlias:489](../../api/src/modules/organization/organization.service.ts) | 已静态核查；已有 batch；别名仅文本缺别名 ID/实际变化证据，补父对象与关系身份/结果；统一补 R00 的操作/关联证据，未做运行验收 | [R04](2026-10-15-audit-log-execution-handoff.md#r04) | 已记录真实aliasId及同批；organization通过。 |
| W078 | `DELETE /organization-units/:id/aliases/:aliasId` | [OrganizationService.removeAlias:548](../../api/src/modules/organization/organization.service.ts) | 已静态核查；已有 batch；别名仅文本缺别名 ID/实际变化证据，补父对象与关系身份/结果；统一补 R00 的操作/关联证据，未做运行验收 | [R04](2026-10-15-audit-log-execution-handoff.md#r04) | 已记录被删aliasId和实际命中守卫；organization通过。 |
| W079 | `PUT /organization-units/:id/topics` | [OrganizationService.replaceTopics:594](../../api/src/modules/organization/organization.service.ts) | 已静态核查；已有 guarded batch；只记录新 topicIds，无原集合；补删除/新增关系和版本；统一补 R00 的操作/关联证据，未做运行验收 | [R04](2026-10-15-audit-log-execution-handoff.md#r04) | 已核对旧新topicIds和版本；新增120方向替换并迁移到目标机构，既有精确关系合并/同数量关系竞争通过。 |
| W080 | `POST /organization-units/:id/merge` | [OrganizationService.merge:694](../../api/src/modules/organization/organization.service.ts) | 已静态核查；已有源/目标双版本 batch；迁移/去重子关系只记预览汇总，补实际被迁移/删除/重挂对象，保留来源身份；统一补 R00 的操作/关联证据，未做运行验收 | [R04](2026-10-15-audit-log-execution-handoff.md#r04) | 已在 merge-audit.ts mergeOrganizationsOrContacts 实现源/目标双版本守卫、联系人/任职/别名/方向实际迁移与原子审计同批；slice04-organization/concurrency-guards 通过。 |

### api/src/modules/procurement/procurement.route.ts（10 项）

| 编号 | 方法与路径 | 调用链及源码 | 静态核查结论 / 必做整改 | 执行包 | 实施与验证进度（2026-10-15） |
| --- | --- | --- | --- | --- | --- |
| W081 | `POST /purchase-orders` | [ProcurementService.createPurchaseOrder:17](../../api/src/modules/procurement/procurement.service.ts) → [ProcurementRepository.createPurchaseOrder:205](../../api/src/db/repositories/procurement.repository.ts) | 已静态核查；仓储 batch 创建采购主/明细，无操作审计；补同批主明细身份与创建事实；统一补 R00 的操作/关联证据，未做运行验收 | [R07](2026-10-15-audit-log-execution-handoff.md#r07) | 已补主单及实际采购行ID/字段同批、真实请求上下文；sc03-procurement-remediation通过。 |
| W082 | `PUT /purchase-orders/:id` | [ProcurementService.updatePurchaseOrder:21](../../api/src/modules/procurement/procurement.service.ts) → [ProcurementRepository.updatePurchaseOrder:316](../../api/src/db/repositories/procurement.repository.ts) | 已静态核查；仓储 batch 有主旧/新摘要但漏明细变化，合成 request_id；补受影响明细及真实请求上下文；统一补 R00 的操作/关联证据，未做运行验收 | [R07](2026-10-15-audit-log-execution-handoff.md#r07) | 已补采购编辑事务内重验各明细实际已确认收货数量；新增部分收货未改变采购主版本的竞争测试，拒绝过期数量/成功审计，2026-10-16定向24项通过。 |
| W083 | `POST /purchase-orders/:id/order` | [ProcurementService.orderPurchaseOrder:37](../../api/src/modules/procurement/procurement.service.ts) → [ProcurementRepository.orderPurchaseOrder:827](../../api/src/db/repositories/procurement.repository.ts) | 已静态核查；仓储单 UPDATE 无审计且服务未接收操作者；route→service→repo 传上下文，补 guarded 成功记录；统一补 R00 的操作/关联证据，未做运行验收 | [R07](2026-10-15-audit-log-execution-handoff.md#r07) | 已贯通真实执行者/请求并补状态/日期/版本同批；sc03-procurement-remediation通过。 |
| W084 | `POST /purchase-orders/:id/cancel` | [ProcurementService.cancelPurchaseOrder:44](../../api/src/modules/procurement/procurement.service.ts) → [ProcurementRepository.cancelPurchaseOrder:841](../../api/src/db/repositories/procurement.repository.ts) | 已静态核查；仓储单 UPDATE 无审计且服务未接收操作者；route→service→repo 传上下文，补 guarded 成功记录；统一补 R00 的操作/关联证据，未做运行验收 | [R07](2026-10-15-audit-log-execution-handoff.md#r07) | 已补真实上下文/字段与同批，事务内保留无已确认收货条件；sc03-procurement-remediation通过。 |
| W085 | `POST /purchase-orders/:id/close` | [ProcurementService.closePurchaseOrder:51](../../api/src/modules/procurement/procurement.service.ts) → [ProcurementRepository.closePurchaseOrder:869](../../api/src/db/repositories/procurement.repository.ts) | 已静态核查；仓储单 UPDATE 无审计且服务未接收操作者；route→service→repo 传上下文，补 guarded 成功记录；统一补 R00 的操作/关联证据，未做运行验收 | [R07](2026-10-15-audit-log-execution-handoff.md#r07) | 已补真实上下文/字段与同批；sc03-procurement-remediation通过。 |
| W086 | `POST /purchase-orders/:id/archive` | [ProcurementService.archivePurchaseOrder:58](../../api/src/modules/procurement/procurement.service.ts) → [ProcurementRepository.archivePurchaseOrder:883](../../api/src/db/repositories/procurement.repository.ts) | 已静态核查；仓储 UPDATE 后独立审计，合成请求标识；补真实上下文、同批及版本；统一补 R00 的操作/关联证据，未做运行验收 | [R07](2026-10-15-audit-log-execution-handoff.md#r07) | 已补真实上下文、归档字段/版本及同批；archive-center通过。 |
| W087 | `POST /purchase-orders/:id/restore` | [ProcurementService.archivePurchaseOrder:58](../../api/src/modules/procurement/procurement.service.ts) → [ProcurementRepository.archivePurchaseOrder:883](../../api/src/db/repositories/procurement.repository.ts) | 已静态核查；仓储 UPDATE 后独立审计，合成请求标识；补真实上下文、同批及版本；统一补 R00 的操作/关联证据，未做运行验收 | [R07](2026-10-15-audit-log-execution-handoff.md#r07) | 已补真实上下文、归档字段/版本及同批；archive-center通过。 |
| W088 | `POST /goods-receipts` | [ProcurementService.createGoodsReceipt:69](../../api/src/modules/procurement/procurement.service.ts) → [ProcurementRepository.createGoodsReceipt:944](../../api/src/db/repositories/procurement.repository.ts) | 已静态核查；已有幂等 guarded batch；日志主对象是采购单，仅 fingerprint/resultNo，补实际新收货单/明细身份和业务值；统一补 R00 的操作/关联证据，未做运行验收 | [R07](2026-10-15-audit-log-execution-handoff.md#r07) | 已将创建日志改挂真实收货ID，记录实际收货明细ID；稳定摘要/真实请求分离；sc03/inventory-fifo通过。 |
| W089 | `POST /goods-receipts/:id/confirm` | [ProcurementService.confirmGoodsReceipt:73](../../api/src/modules/procurement/procurement.service.ts) → [ProcurementRepository.confirmGoodsReceipt:1091](../../api/src/db/repositories/procurement.repository.ts) | 已静态核查；已有幂等+业务守卫 batch；日志仅 fingerprint，补收货/库存/流水/自动关闭采购实际前后；自动锁库另阶段须关联；统一补 R00 的操作/关联证据，未做运行验收 | [R07](2026-10-15-audit-log-execution-handoff.md#r07) | 已核对 confirmGoodsReceipt：逐库存/批次/流水实际ID及自动采购关闭前后/版本同批；sc03-procurement/FIFO既有45项及新增竞争回归通过。分配是明确分阶段。 |
| W090 | `POST /goods-receipts/:id/reverse` | [ProcurementService.reverseGoodsReceipt:86](../../api/src/modules/procurement/procurement.service.ts) → [ProcurementRepository.reverseGoodsReceipt:1482](../../api/src/db/repositories/procurement.repository.ts) | 已静态核查；已有 guarded batch；日志缺反向数量/身份/前后状态；历史流水任意存在即拦与逐步撤销有冲突，记录为 U03 专项；统一补 R00 的操作/关联证据，未做运行验收 | [R07](2026-10-15-audit-log-execution-handoff.md#r07) | 已核对 reverseGoodsReceipt：实际库存/流水及采购子效果同批；既有冲销守卫与FIFO回归通过。历史下游流水阻塞仍属U03债务，未新增倒序库存撤销。 |

### api/src/modules/procurement/supplier.route.ts（5 项）

| 编号 | 方法与路径 | 调用链及源码 | 静态核查结论 / 必做整改 | 执行包 | 实施与验证进度（2026-10-15） |
| --- | --- | --- | --- | --- | --- |
| W091 | `POST /suppliers` | [SupplierService.create:85](../../api/src/modules/procurement/supplier.service.ts) | 已静态核查；主体及空 ID 审计同 batch，提交后 UPDATE audit_log 补 ID；补实际身份及完整允许记录字段；统一补 R00 的操作/关联证据，未做运行验收 | [R07](2026-10-15-audit-log-execution-handoff.md#r07) | 已删除事后补ID，首次INSERT最终ID及实际默认值；sc01-foundation/audit-recording通过。 |
| W092 | `PATCH /suppliers/:id` | [SupplierService.patch:185](../../api/src/modules/procurement/supplier.service.ts) | 已静态核查；UPDATE 后独立审计，部分字段缺失；补真实差异与版本/同批；统一补 R00 的操作/关联证据，未做运行验收 | [R07](2026-10-15-audit-log-execution-handoff.md#r07) | 已同批记录完整允许字段/安全变化标记及真实版本；sc01-foundation通过。 |
| W093 | `POST /suppliers/:id/archive` | [SupplierService.archive:292](../../api/src/modules/procurement/supplier.service.ts) | 已静态核查；UPDATE 后独立审计，部分字段缺失；补真实差异与版本/同批；统一补 R00 的操作/关联证据，未做运行验收 | [R07](2026-10-15-audit-log-execution-handoff.md#r07) | 已同批记录实际归档前后及版本；archive-center通过。 |
| W094 | `POST /suppliers/:id/restore` | [SupplierService.archive:292](../../api/src/modules/procurement/supplier.service.ts) | 已静态核查；UPDATE 后独立审计，部分字段缺失；补真实差异与版本/同批；统一补 R00 的操作/关联证据，未做运行验收 | [R07](2026-10-15-audit-log-execution-handoff.md#r07) | 已同批记录实际归档前后及版本；archive-center通过。 |
| W095 | `PUT /products/:id/suppliers` | [SupplierService.setProductSuppliers:368](../../api/src/modules/procurement/supplier.service.ts) | 已静态核查；关系替换与审计同 batch；只记数量，补旧新供应商/默认标志/编码/关系身份；统一补 R00 的操作/关联证据，未做运行验收 | [R07](2026-10-15-audit-log-execution-handoff.md#r07) | 已共用关系写入/审计实现，实际增改删ID与产品版本同批；sc01-foundation/audit-recording并发通过。 |

### api/src/modules/research/opportunity.route.ts（15 项）

| 编号 | 方法与路径 | 调用链及源码 | 静态核查结论 / 必做整改 | 执行包 | 实施与验证进度（2026-10-15） |
| --- | --- | --- | --- | --- | --- |
| W096 | `POST /opportunities` | [OpportunityService.create:370](../../api/src/modules/research/opportunity.service.ts) | 已静态核查；主 INSERT 已提交，再 batch 写阶段历史/审计；只记标题阶段，补原子性及新对象全部必要值；统一补 R00 的操作/关联证据，未做运行验收 | [R05](2026-10-15-audit-log-execution-handoff.md#r05) | 已核对 OpportunityService.create→opportunity_stage_history实际ID及父操作同批；audit-recording直接断言历史ID/causedByOperationId，既有回归通过。 |
| W097 | `PATCH /opportunities/:id` | [OpportunityService.patch:502](../../api/src/modules/research/opportunity.service.ts) → [OpportunityService.writeAudit:731](../../api/src/modules/research/opportunity.service.ts) | 已静态核查；主 UPDATE 后 writeAudit 独立写；漏负责人/机构/项目/概率及跟进状态引起的实际 outcome 等差异；统一补 R00 的操作/关联证据，未做运行验收 | [R05](2026-10-15-audit-log-execution-handoff.md#r05) | 已同批并记录实际落库的状态/跟进结果/日期等全部主体字段；slice02-opportunity/slice06-opportunity-stats通过。 |
| W098 | `POST /opportunities/:id/change-stage` | [OpportunityService.changeStage:774](../../api/src/modules/research/opportunity.service.ts) | 已静态核查；已有 guarded batch 含阶段历史；补实际版本、概率原因/最近进度等连带字段；统一补 R00 的操作/关联证据，未做运行验收 | [R05](2026-10-15-audit-log-execution-handoff.md#r05) | 已核对 changeStage 及共享历史路径：状态、版本和真实历史ID同批；audit-recording及slice02-opportunity回归通过。 |
| W099 | `POST /opportunities/:id/hold` | [OpportunityService.hold:931](../../api/src/modules/research/opportunity.service.ts) → [OpportunityService.outcomeUpdate:851](../../api/src/modules/research/opportunity.service.ts) | 已静态核查；委托 outcomeUpdate guarded batch；action 实际为 hold/win/lose，before.statusBefore=true 非旧状态；统一记录真实前后及标签；统一补 R00 的操作/关联证据，未做运行验收 | [R05](2026-10-15-audit-log-execution-handoff.md#r05) | 委托已整改outcomeUpdate；slice02-opportunity通过。 |
| W100 | `POST /opportunities/:id/resume` | [OpportunityService.resume:950](../../api/src/modules/research/opportunity.service.ts) | 已静态核查；已有 guarded batch；只记 status，遗漏清空暂停原因/日期及跟进状态连带值；统一补 R00 的操作/关联证据，未做运行验收 | [R05](2026-10-15-audit-log-execution-handoff.md#r05) | 已记录实际清理原因/日期/状态及版本，同批；slice02-opportunity通过。 |
| W101 | `POST /opportunities/:id/win` | [OpportunityService.win:886](../../api/src/modules/research/opportunity.service.ts) → [OpportunityService.outcomeUpdate:851](../../api/src/modules/research/opportunity.service.ts) | 已静态核查；委托 outcomeUpdate guarded batch；action 实际为 hold/win/lose，before.statusBefore=true 非旧状态；统一记录真实前后及标签；统一补 R00 的操作/关联证据，未做运行验收 | [R05](2026-10-15-audit-log-execution-handoff.md#r05) | 委托已整改outcomeUpdate；slice02-opportunity通过。 |
| W102 | `POST /opportunities/:id/lose` | [OpportunityService.lose:905](../../api/src/modules/research/opportunity.service.ts) → [OpportunityService.outcomeUpdate:851](../../api/src/modules/research/opportunity.service.ts) | 已静态核查；委托 outcomeUpdate guarded batch；action 实际为 hold/win/lose，before.statusBefore=true 非旧状态；统一记录真实前后及标签；统一补 R00 的操作/关联证据，未做运行验收 | [R05](2026-10-15-audit-log-execution-handoff.md#r05) | 委托已整改outcomeUpdate；slice02-opportunity通过。 |
| W103 | `POST /opportunities/:id/reopen` | [OpportunityService.reopen:993](../../api/src/modules/research/opportunity.service.ts) | 已静态核查；先提交新机会，再按 previous_opportunity_id 最新行定位，另 batch 写历史/审计；需同批准确 ID，避免并发串单；统一补 R00 的操作/关联证据，未做运行验收 | [R05](2026-10-15-audit-log-execution-handoff.md#r05) | 已移除按previous_id查最新行，主体/历史/审计同批使用本次INSERT实际ID；slice02-opportunity通过。 |
| W104 | `POST /opportunities/:id/archive` | [OpportunityService.archive:1063](../../api/src/modules/research/opportunity.service.ts) → [OpportunityService.writeAudit:731](../../api/src/modules/research/opportunity.service.ts) | 已静态核查；业务 UPDATE 后 writeAudit 分步；补同批/前后版本；统一补 R00 的操作/关联证据，未做运行验收 | [R05](2026-10-15-audit-log-execution-handoff.md#r05) | 已同批并记录实际主体前后及版本；slice02-opportunity通过。 |
| W105 | `POST /opportunities/:id/restore` | [OpportunityService.archive:1063](../../api/src/modules/research/opportunity.service.ts) → [OpportunityService.writeAudit:731](../../api/src/modules/research/opportunity.service.ts) | 已静态核查；业务 UPDATE 后 writeAudit 分步；补同批/前后版本；统一补 R00 的操作/关联证据，未做运行验收 | [R05](2026-10-15-audit-log-execution-handoff.md#r05) | 已同批并记录实际主体前后及版本；slice02-opportunity通过。 |
| W106 | `PUT /opportunities/:id/products` | [OpportunityService.replaceProducts:1101](../../api/src/modules/research/opportunity.service.ts) | 已静态核查；已有 guarded batch；只记金额与行数，旧产品明细被删；补双方明细身份及实际前后；统一补 R00 的操作/关联证据，未做运行验收 | [R05](2026-10-15-audit-log-execution-handoff.md#r05) | 已通过 guardedAuditStatement 记录产品明细增改删身份、金额变动与商机版本同批；slice02-opportunity 通过。 |
| W107 | `PUT /opportunities/:id/stakeholders` | [OpportunityService.replaceStakeholders:1196](../../api/src/modules/research/opportunity.service.ts) | 已静态核查；已有 guarded batch；只记新数量，需旧/新联系人角色及行身份；统一补 R00 的操作/关联证据，未做运行验收 | [R05](2026-10-15-audit-log-execution-handoff.md#r05) | 已通过 guardedAuditStatement 记录干系人角色行身份及商机版本同批；slice02-opportunity 通过。 |
| W108 | `POST /opportunities/:id/competitors` | [OpportunityService.addCompetitor:1275](../../api/src/modules/research/opportunity.service.ts) → [OpportunityService.writeAudit:731](../../api/src/modules/research/opportunity.service.ts) | 已静态核查；竞争对手 INSERT/UPDATE 后 writeAudit 分步，仅部分名称/状态；补全部非敏感差异及实际关联；统一补 R00 的操作/关联证据，未做运行验收 | [R05](2026-10-15-audit-log-execution-handoff.md#r05) | 已接入 opportunity-audit.ts 事务工具，记录真实竞品身份、字段与父机会关联同批；slice02-opportunity 通过。 |
| W109 | `PATCH /opportunities/:id/competitors/:competitorId` | [OpportunityService.patchCompetitor:1321](../../api/src/modules/research/opportunity.service.ts) → [OpportunityService.writeAudit:731](../../api/src/modules/research/opportunity.service.ts) | 已静态核查；竞争对手 INSERT/UPDATE 后 writeAudit 分步，仅部分名称/状态；补全部非敏感差异及实际关联；统一补 R00 的操作/关联证据，未做运行验收 | [R05](2026-10-15-audit-log-execution-handoff.md#r05) | 已接入 opportunity-audit.ts 事务工具，记录竞品真实字段前后值与商机版本守卫同批；slice02-opportunity 通过。 |
| W110 | `DELETE /opportunities/:id/competitors/:competitorId` | [OpportunityService.deleteCompetitor:1372](../../api/src/modules/research/opportunity.service.ts) | 已静态核查；已有 delete+audit batch；仅保留名字/ID，补被删必要业务值和父机会关系；统一补 R00 的操作/关联证据，未做运行验收 | [R05](2026-10-15-audit-log-execution-handoff.md#r05) | 已接入 opportunity-audit.ts 事务工具，记录被删竞品删除前快照、实际命中守卫与父机会关联同批；slice02-opportunity 通过。 |

### api/src/modules/service/service-case.route.ts（15 项）

| 编号 | 方法与路径 | 调用链及源码 | 静态核查结论 / 必做整改 | 执行包 | 实施与验证进度（2026-10-15） |
| --- | --- | --- | --- | --- | --- |
| W111 | `POST /service-cases` | [ServiceCaseService.create:312](../../api/src/modules/service/service-case.service.ts) | 已静态核查；售后主单、设备关系、审计、自动待办分步；日志只 caseNo；补同批/分阶段真实结果及对象关系；统一补 R00 的操作/关联证据，未做运行验收 | [R10](2026-10-15-audit-log-execution-handoff.md#r10) | 已将编号/主单/多设备关系/实际ID审计/自动待办同批，关联父操作；slice04-service/audit-recording故障回滚通过。 |
| W112 | `PATCH /service-cases/:id` | [ServiceCaseService.patch:416](../../api/src/modules/service/service-case.service.ts) | 已静态核查；UPDATE 后独立审计无前后值；负责人/预约变更还触发待办，补实际影响及父操作；统一补 R00 的操作/关联证据，未做运行验收 | [R10](2026-10-15-audit-log-execution-handoff.md#r10) | 已实现实际COALESCE结果等主体字段/版本及审计同批；slice04-service通过；预约待办约定需按现源码继续核对。 |
| W113 | `PUT /service-cases/:id/assets` | [ServiceCaseService.putAssets:493](../../api/src/modules/service/service-case.service.ts) | 已静态核查；已有 guarded batch；旧新 assetIds已有，补旧兼容主设备字段、实际关系及版本；统一补 R00 的操作/关联证据，未做运行验收 | [R10](2026-10-15-audit-log-execution-handoff.md#r10) | 已通过 guardedAuditStatement 记录旧新资产关系、兼容主设备字段及工单版本同批；slice04-service 通过。 |
| W114 | `POST /service-cases/:id/change-status` | [ServiceCaseService.changeStatus:539](../../api/src/modules/service/service-case.service.ts) | 已静态核查；状态 UPDATE 后独立无前后值审计；取消委托同一方法，补实际旧新状态/原因及同批；统一补 R00 的操作/关联证据，未做运行验收 | [R10](2026-10-15-audit-log-execution-handoff.md#r10) | 已实现真实主体字段/版本与同批；slice04-service通过。 |
| W115 | `POST /service-cases/:id/resolve` | [ServiceCaseService.resolve:588](../../api/src/modules/service/service-case.service.ts) | 已静态核查；UPDATE/无前后值审计/自动完成待办分步；补实际解决状态和被完成待办集合，不能将父动作配套效果当独立用户操作；统一补 R00 的操作/关联证据，未做运行验收 | [R10](2026-10-15-audit-log-execution-handoff.md#r10) | 已实现主体及实际完成的待办/审计同批，并关联父操作；slice04-service通过。 |
| W116 | `POST /service-cases/:id/close` | [ServiceCaseService.close:631](../../api/src/modules/service/service-case.service.ts) | 已静态核查；已有 guarded batch 同步设备最后售后日期/历史与待办；审计无 before/after及具体被改 ID；补完整实际效果；统一补 R00 的操作/关联证据，未做运行验收 | [R10](2026-10-15-audit-log-execution-handoff.md#r10) | 已核对 ServiceCaseService.close：主体、逐设备服务摘要/版本和asset_history实际ID同批；audit-recording断言设备及历史来源，既有回归通过。 |
| W117 | `POST /service-cases/:id/cancel` | [ServiceCaseService.cancel:715](../../api/src/modules/service/service-case.service.ts) → [ServiceCaseService.changeStatus:539](../../api/src/modules/service/service-case.service.ts) | 已静态核查；状态 UPDATE 后独立无前后值审计；取消委托同一方法，补实际旧新状态/原因及同批；统一补 R00 的操作/关联证据，未做运行验收 | [R10](2026-10-15-audit-log-execution-handoff.md#r10) | 已实现真实主体字段/版本与同批；slice04-service通过。 |
| W118 | `POST /service-cases/:id/create-follow-up` | [ServiceCaseService.createFollowUp:719](../../api/src/modules/service/service-case.service.ts) → [ServiceCaseService.create:312](../../api/src/modules/service/service-case.service.ts) | 已静态核查；委托 create 新单，related_case_id 有事实但审计未留前单/新单关系；补复发来源及派生待办；统一补 R00 的操作/关联证据，未做运行验收 | [R10](2026-10-15-audit-log-execution-handoff.md#r10) | 委托已整改create，relatedCaseId及新单/待办身份可追溯；slice04-service通过。 |
| W119 | `POST /service-cases/:id/archive` | [ServiceCaseService.archive:747](../../api/src/modules/service/service-case.service.ts) | 已静态核查；UPDATE 后独立审计无前后值；补同批/归档前后及版本；统一补 R00 的操作/关联证据，未做运行验收 | [R10](2026-10-15-audit-log-execution-handoff.md#r10) | 已合并主体/实际字段/版本审计同批；slice04-service通过。 |
| W120 | `POST /service-cases/:id/restore` | [ServiceCaseService.restore:771](../../api/src/modules/service/service-case.service.ts) | 已静态核查；UPDATE 后独立审计无前后值；补同批/归档前后及版本；统一补 R00 的操作/关联证据，未做运行验收 | [R10](2026-10-15-audit-log-execution-handoff.md#r10) | 已合并主体/实际字段/版本审计同批；slice04-service通过。 |
| W121 | `POST /service-cases/:id/actions` | [ServiceCaseService.createAction:821](../../api/src/modules/service/service-case.service.ts) | 已静态核查；已有父单 guarded batch；审计主实体仅售后，缺 service_action ID/实际值，创建可能生成待办；补实际身份及关联；统一补 R00 的操作/关联证据，未做运行验收 | [R10](2026-10-15-audit-log-execution-handoff.md#r10) | 已在 service-case.service.ts 补齐服务动作 actionId、类型、内容及工单版本审计同批；slice04-service 通过。 |
| W122 | `POST /service-actions/:id/void` | [ServiceCaseService.voidAction:905](../../api/src/modules/service/service-case.service.ts) | 已静态核查；已有父单 guarded batch；审计主实体仅售后，缺 service_action ID/实际值，创建可能生成待办；补实际身份及关联；统一补 R00 的操作/关联证据，未做运行验收 | [R10](2026-10-15-audit-log-execution-handoff.md#r10) | 已在 service-case.service.ts 记录作废状态前后值、作废原因及命中守卫同批；slice04-service 通过。 |
| W123 | `POST /service-cases/:id/parts` | [ServiceCaseService.upsertPart:977](../../api/src/modules/service/service-case.service.ts) | 已静态核查；配件 INSERT/UPDATE/DELETE 无操作审计；补同批实际配件 ID、旧新金额数量/产品及售后关联；统一补 R00 的操作/关联证据，未做运行验收 | [R10](2026-10-15-audit-log-execution-handoff.md#r10) | 已新增配件增改审计、真实ID/金额等字段，使用父单版本和实际旧字段守卫，同批；slice04-service/audit-recording通过。 |
| W124 | `PATCH /service-cases/:id/parts/:partId` | [ServiceCaseService.upsertPart:977](../../api/src/modules/service/service-case.service.ts) | 已静态核查；配件 INSERT/UPDATE/DELETE 无操作审计；补同批实际配件 ID、旧新金额数量/产品及售后关联；统一补 R00 的操作/关联证据，未做运行验收 | [R10](2026-10-15-audit-log-execution-handoff.md#r10) | 已新增配件增改审计、真实ID/金额等字段，使用父单版本和实际旧字段守卫，同批；slice04-service/audit-recording通过。 |
| W125 | `DELETE /service-cases/:id/parts/:partId` | [ServiceCaseService.deletePart:1033](../../api/src/modules/service/service-case.service.ts) | 已静态核查；配件 INSERT/UPDATE/DELETE 无操作审计；补同批实际配件 ID、旧新金额数量/产品及售后关联；统一补 R00 的操作/关联证据，未做运行验收 | [R10](2026-10-15-audit-log-execution-handoff.md#r10) | 已新增配件删除前身份/字段与命中守卫，同批；slice04-service/audit-recording通过。 |

### api/src/modules/system/system.route.ts（6 项）

| 编号 | 方法与路径 | 调用链及源码 | 静态核查结论 / 必做整改 | 执行包 | 实施与验证进度（2026-10-15） |
| --- | --- | --- | --- | --- | --- |
| W126 | `POST /system/accounts` | [AccountService.create:49](../../api/src/modules/system/account.service.ts) | 已静态核查；账号及创建审计同 batch 后另行 UPDATE audit_log 补 ID；改为同批直接 INSERT 最终 ID，补初始业务值；统一补 R00 的操作/关联证据，未做运行验收 | [R02](2026-10-15-audit-log-execution-handoff.md#r02) | 已删除事后补日志ID，首次INSERT即最终ID及实际默认值；auth/audit-recording通过。 |
| W127 | `PATCH /system/accounts/:id` | [AccountService.patch:156](../../api/src/modules/system/account.service.ts) | 已静态核查；已有版本/最后管理员守卫的 batch；补前后版本及实际被撤销会话关联，保留权限约束；统一补 R00 的操作/关联证据，未做运行验收 | [R02](2026-10-15-audit-log-execution-handoff.md#r02) | 已记录真实前后版本及关联会话撤销；auth/permissions/concurrency-guards通过。 |
| W128 | `DELETE /system/accounts/:id` | [AccountService.delete:259](../../api/src/modules/system/account.service.ts) | 已静态核查；已有 guarded batch，实际为匿名停用/清权限/撤销会话；补被删权限与会话安全关联，不称物理删除或还原密码；统一补 R00 的操作/关联证据，未做运行验收 | [R02](2026-10-15-audit-log-execution-handoff.md#r02) | 已记录匿名停用实际结果、旧权限及会话撤销；auth通过。 |
| W129 | `POST /system/accounts/:id/reset-password` | [AccountService.resetPassword:357](../../api/src/modules/system/account.service.ts) | 已静态核查；已有 guarded batch；补会话撤销范围与安全标记，保留秘密清洗及最高管理员限制；统一补 R00 的操作/关联证据，未做运行验收 | [R02](2026-10-15-audit-log-execution-handoff.md#r02) | 已记录安全变化标记、真实版本和会话影响；auth/concurrency-guards/audit-recording通过。 |
| W130 | `PUT /system/accounts/:id/permissions` | [AccountService.replacePermissions:435](../../api/src/modules/system/account.service.ts) | 已静态核查；已有 guarded batch，只记录新权限，无旧权限；补模块/字段权限前后及实际版本；统一补 R00 的操作/关联证据，未做运行验收 | [R02](2026-10-15-audit-log-execution-handoff.md#r02) | 已记录旧新模块权限、合同字段开关与版本；permissions/concurrency-guards通过。 |
| W131 | `POST /system/trigger-cron` | [route:133](../../api/src/modules/system/system.route.ts) | 已静态核查；非生产管理员手动执行 dispatcher；缺触发管理员/请求与各 job_run/通知实际结果的关联；统一补 R00 的操作/关联证据，未做运行验收 | [R11](2026-10-15-audit-log-execution-handoff.md#r11) | 已在 cron-dispatcher.ts 记录 system.cron_trigger 审计日志，贯通触发人、请求标识及各 job_run 调度结果；foundation.test.ts 通过。 |

### api/src/modules/work/activity.route.ts（4 项）

| 编号 | 方法与路径 | 调用链及源码 | 静态核查结论 / 必做整改 | 执行包 | 实施与验证进度（2026-10-15） |
| --- | --- | --- | --- | --- | --- |
| W132 | `POST /activities` | [ActivityService.createActivity:89](../../api/src/modules/work/activity.service.ts) | 已静态核查；主体/摘要/空 ID 审计在 batch 内，自动待办提交后再 INSERT；补活动实际 ID、关系/内容及子待办同次操作证据；统一补 R00 的操作/关联证据，未做运行验收 | [R05](2026-10-15-audit-log-execution-handoff.md#r05) | 已实现真实活动ID、完整安全字段、自动待办及派生摘要同批，子效果关联父操作；slice02-work/audit-recording故障回滚通过。 |
| W133 | `PATCH /activities/:id` | [ActivityService.patchActivity:229](../../api/src/modules/work/activity.service.ts) | 已静态核查；主 UPDATE 已提交，再 batch 写摘要/审计；审计仅主题/时间，补类型/内容/结果/关联及原子性；统一补 R00 的操作/关联证据，未做运行验收 | [R05](2026-10-15-audit-log-execution-handoff.md#r05) | 已合并主体/摘要/审计同批，派生摘要按实际行记录且不重复无变化；slice02-work通过。 |
| W134 | `POST /activities/:id/archive` | [ActivityService.archiveActivity:326](../../api/src/modules/work/activity.service.ts) | 已静态核查；先归档 UPDATE，再 batch 写摘要/审计；补同批及派生联系人/机会摘要实际影响；统一补 R00 的操作/关联证据，未做运行验收 | [R05](2026-10-15-audit-log-execution-handoff.md#r05) | 已合并归档/恢复及派生摘要同批并记录实际前后；slice02-work通过。 |
| W135 | `POST /activities/:id/restore` | [ActivityService.archiveActivity:326](../../api/src/modules/work/activity.service.ts) | 已静态核查；先归档 UPDATE，再 batch 写摘要/审计；补同批及派生联系人/机会摘要实际影响；统一补 R00 的操作/关联证据，未做运行验收 | [R05](2026-10-15-audit-log-execution-handoff.md#r05) | 已合并归档/恢复及派生摘要同批并记录实际前后；slice02-work通过。 |

### api/src/modules/work/task.route.ts（7 项）

| 编号 | 方法与路径 | 调用链及源码 | 静态核查结论 / 必做整改 | 执行包 | 实施与验证进度（2026-10-15） |
| --- | --- | --- | --- | --- | --- |
| W136 | `POST /tasks` | [TaskService.createTask:78](../../api/src/modules/work/task.service.ts) → [TaskService.writeAudit:52](../../api/src/modules/work/task.service.ts) | 已静态核查；业务单独 run 后 writeAudit；仅部分标题/时间或归档字段，补实际业务前后/关联及原子性；统一补 R00 的操作/关联证据，未做运行验收 | [R05](2026-10-15-audit-log-execution-handoff.md#r05) | 已删除分步writeAudit，最终ID及完整字段同批；slice02-work/audit-recording通过。 |
| W137 | `PATCH /tasks/:id` | [TaskService.patchTask:320](../../api/src/modules/work/task.service.ts) → [TaskService.writeAudit:52](../../api/src/modules/work/task.service.ts) | 已静态核查；业务单独 run 后 writeAudit；仅部分标题/时间或归档字段，补实际业务前后/关联及原子性；统一补 R00 的操作/关联证据，未做运行验收 | [R05](2026-10-15-audit-log-execution-handoff.md#r05) | 已删除分步writeAudit，实际落库字段/版本同批；slice02-work通过。 |
| W138 | `POST /tasks/:id/complete` | [TaskService.complete:428](../../api/src/modules/work/task.service.ts) → [TaskService.transition:374](../../api/src/modules/work/task.service.ts) | 已静态核查；委托 transition guarded batch；补 completed_at、到期日期等真实前后和版本，保留原状态规则；统一补 R00 的操作/关联证据，未做运行验收 | [R05](2026-10-15-audit-log-execution-handoff.md#r05) | 委托已整改transition；slice02-work通过。 |
| W139 | `POST /tasks/:id/cancel` | [TaskService.cancel:439](../../api/src/modules/work/task.service.ts) → [TaskService.transition:374](../../api/src/modules/work/task.service.ts) | 已静态核查；委托 transition guarded batch；补 completed_at、到期日期等真实前后和版本，保留原状态规则；统一补 R00 的操作/关联证据，未做运行验收 | [R05](2026-10-15-audit-log-execution-handoff.md#r05) | 委托已整改transition；slice02-work通过。 |
| W140 | `POST /tasks/:id/reopen` | [TaskService.reopen:451](../../api/src/modules/work/task.service.ts) → [TaskService.transition:374](../../api/src/modules/work/task.service.ts) | 已静态核查；委托 transition guarded batch；补 completed_at、到期日期等真实前后和版本，保留原状态规则；统一补 R00 的操作/关联证据，未做运行验收 | [R05](2026-10-15-audit-log-execution-handoff.md#r05) | 委托已整改transition；slice02-work通过。 |
| W141 | `POST /tasks/:id/archive` | [TaskService.archive:468](../../api/src/modules/work/task.service.ts) → [TaskService.writeAudit:52](../../api/src/modules/work/task.service.ts) | 已静态核查；业务单独 run 后 writeAudit；仅部分标题/时间或归档字段，补实际业务前后/关联及原子性；统一补 R00 的操作/关联证据，未做运行验收 | [R05](2026-10-15-audit-log-execution-handoff.md#r05) | 已删除分步writeAudit，实际归档字段/版本同批；slice02-work通过。 |
| W142 | `POST /tasks/:id/restore` | [TaskService.archive:468](../../api/src/modules/work/task.service.ts) → [TaskService.writeAudit:52](../../api/src/modules/work/task.service.ts) | 已静态核查；业务单独 run 后 writeAudit；仅部分标题/时间或归档字段，补实际业务前后/关联及原子性；统一补 R00 的操作/关联证据，未做运行验收 | [R05](2026-10-15-audit-log-execution-handoff.md#r05) | 已删除分步writeAudit，实际归档字段/版本同批；slice02-work通过。 |

## 4. 非 HTTP 及间接写入登记

以下全部在全系统核验范围内，不能因上面 142 项已登记而跳过。接续核查已补充具体写入及执行任务，详见交接文件 R01/R05/R06/R08/R10/R11/R12；这里保留来源导航，不宣称已动态遍历全部运行组合。

| 来源 | 当前可见事实 | 后续核验要求 |
| --- | --- | --- |
| api/src/index.ts、api/src/jobs/cron-dispatcher.ts、job-run.repository.ts、notification.repository.ts | scheduled 触发任务，生成/解除通知，清理 session/login_attempt，记录 job_run | 系统执行者、任务/批次关联、影响对象、实际结果；已有 job_run 是否足够、错误是否被隐藏需逐项核验；不能把技术记录当作业务记录完整证明 |
| /system/trigger-cron | 管理员手动触发同一 dispatcher，正式环境拒绝 | 关联触发管理员与后台动作，保留环境拒绝规则，不能伪造自然定时任务来源 |
| api/src/middleware/session.ts | 读取请求也可能更新 session.last_seen_at | 明确属于会话运行状态，登记其用途、已有记录及保留方式；不误作可撤销业务操作，不自动为每次浏览记录完整请求 |
| 各领域 service/repository 的自动副作用 | 包括设备生成、库存自动锁定/释放、收货/发货流水、关联迁移及通知等 | 每个父操作展开全部副作用及关系；记录真实受影响对象，避免漏记、重复记或把半成功记为全成功 |
| backup-worker/src/index.ts、d1-export.ts | 独立定时备份流程，已有工作流及 console 结果 | 纳入运行追踪核验，核对工作流身份、成功/失败与结果关联；不采集备份内容或凭据，不暗称与主库跨服务原子提交 |
| scripts/ 下 seed/import/维护脚本及人工维护 SQL | 开发/Preview seed 与维护来源不等同线上业务入口 | 全量检索实际写库脚本并标明环境/用途；真实业务更正须有目标、守卫、审计与执行结果，本计划不授权运行 seed 或修改历史数据 |
| 数据库 schema/migrations、未来新增接口与任务 | 现有约束、可能的间接写入及代码变化都影响覆盖 | 核对约束/触发器是否形成未登记效果；新写入口必须同步加入覆盖表及定向测试，不用本次静态数量冻结未来范围 |

## 5. 已确认的代表性缺口及修复验收

| 源码 | 已确认事实 | 必须证明 |
| --- | --- | --- |
| contract.service.ts 的 patch | 多字段变更只审计标题和金额 | 每个可改非敏感业务字段的真实前后值；不变字段不伪造差异 |
| contract.service.ts 的 complete | 状态与审计分步，日志无 rowVersion | 原子状态/审计及前后版本，失败无局部成功 |
| organization.service.ts 的 patch | 多字段写入仅名称进入独立审计 | 业务差异完整且同事务，日志失败不留下无审计变更 |
| service-case.service.ts 的 patch | UPDATE 后审计无 before/after | 实际业务差异、关联对象及事务，不能仅记录有一次编辑 |
| payment.service.ts 的 registerReceipt | entity_id 为 NULL，JSON 未定位合同/期次/到款 | 服务器生成的真实到款 ID 及关联；幂等重试不生成第二次成功动作 |
| notification.service.ts / notification.repository.ts | 已读/未读/解除更新无 audit 调用 | 各单条/批量动作的执行者、目标、实际变化和权限，明确记录/展示策略并实际实现 |

以上保留代表性缺口，完整142项的接续静态核查结论已写入第3节，不能把本节例子数量当作缺口总数；实现与运行验收仍须按执行包逐项完成。

## 6. 完成门槛

1. 每条有效写入口和后台/间接写入均有明确归属和已核验结果；停用、无变化、安全及运维路径也有明确处置，不留无说明的待核验或漏记。
2. 每项业务日志有可验证的对象、差异和因果关系；版本并发证据按各领域实际设计，不强迫无版本实体伪造 rowVersion。
3. 普通成功、权限拒绝、无变化/重试、审计失败、批量部分命中及并发用例按实际模块补齐；必要数据库/外部失败正确表达，不吞异常。
4. 统一中文名称、分页/筛选和关联查询可用；技术元数据与业务差异分别呈现，不泄露敏感数据。
5. 所有待整改项关闭或形成用户明确接受的具体例外，才宣称全系统操作记录建设完成；不能先只改合同后把其余改称未来可选范围。
6. 各模块是否开放撤销另行验收；记录基础完成不改变冻结业务状态机，也不授权旧合同或其他历史数据修复。

## 7. 用户已确认的撤销顺序及记录要求（2026-10-15）

后面的依赖操作先撤掉，才能撤前面的操作；依赖链 A→B→C 必须按 C→B→A 逐步撤销，有分支时各分支都先撤。所有模块的记录方案必须能识别操作之间的实际依赖、原操作与撤销操作的关联，以及当前哪些后续操作尚未撤销。历史不删除；下游已撤销不能仅因历史仍存在或版本递增而永久锁住上游。具体落库/查询方案在 G01 核验，不能只记录时间和对象名称就宣称已支持此规则。


## 8. 直接执行入口（2026-10-15 接续核查）

先读[执行交接文件](2026-10-15-audit-log-execution-handoff.md)，按 R00～R13 实施全系统记录，再做 U01。表中“已静态核查”表示读过实际调用链，整改/测试均未执行；不得把本表的源码核查状态批量改成验收通过。

### 2026-10-16 接手证据复核

已对齐25项旧进度及W005/W006错误函数名，未把静态核查列改成运行通过。定位到旧日志实际为61文件/410项（14:07:46，35.10s），展示10项（14:15:27，316ms）；不是交接报告的40.72s/888ms。已有3张截图复用。补充本地桌面网络失败/列表、详情、关联重试及真实普通账号访问重定向首页、API403；截图 output/playwright/audit-detail-error.png 与 audit-nonadmin-denied.png。新补设备归档和采购编辑事务竞争守卫、120方向集合与实际历史身份用例；.probe/audit-evidence-followup.log为41项通过，followup2为24项通过（有交集，不相加）。窄屏验收已取消。

### 2026-10-16 U01新增入口及初始化

| 编号 | 方法与路径 | 调用链 | 实施与验证 |
| --- | --- | --- | --- |
| W143 | `POST /system/audit-logs/:id/undo` | [system.route](../../api/src/modules/system/system.route.ts) → [ContractUndoService.execute](../../api/src/modules/contract/contract-undo.service.ts) → [ContractUndoRepository.statements](../../api/src/db/repositories/contract-undo.repository.ts) | 管理员/来源/边界/轮次/版本/幂等守卫，状态及真实审计同批；U01 9项组合场景、桌面响应丢失/阻塞/关联通过，已发布Preview。对应GET预览只读，不计入写入口。 |

0034迁移及新环境setup.admin追加固定边界初始化审计，setting与审计同批、重复初始化不改变边界。Preview实际边界31，初始化审计1条，来源migration.0034。原142为登记起点，不将新增入口挤入旧统计或改写旧核查事实。
