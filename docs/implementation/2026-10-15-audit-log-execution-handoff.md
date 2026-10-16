# 全系统操作记录整改与合同撤销完成：直接执行交接

日期：2026-10-15。版本：V1.1（实施中）。项目：`D:/RD业务/CRM系统`。

> 2026-10-16 已交付：[最新实施交接](2026-10-16-audit-log-implementation-handoff.md)第9节及[交付验收](2026-10-16-contract-undo-delivery.md)。当前422项集成、0033/0034迁移、U01及Preview发布以新记录为准；本文件的旧进度保留为阶段历史，业务规则和执行包继续有效。

**新对话从本文件开始执行。业务方向已明确，先实施全系统操作记录整改，再交付合同误完成撤销，不再重新讨论是否扩大记录范围或是否倒序撤销。**

## 1. 已确定的范围和规则

- 全系统操作记录都纳入，包括全部业务模块、批量操作、后台任务及自动连带处理。可以按模块施工，但不能只做合同后把其余模块留成可选。
- 同一依赖链 `A→B→C` 必须先撤 C，再撤 B，最后撤 A。有分支时，各后续分支都撤销后才能撤上游。每次只撤选定的一步，不自动连带撤销。
- 后续操作撤销后，其历史仍保留，但不能继续当作未撤销依赖。合法撤销会增加版本，不能要求版本回到旧数字，也不能因此永久锁住上游。执行时仍检查最新版本和真实操作来源。
- 首个开放的撤销：管理员从操作记录将未归档合同 `completed→performing`，保留回款、发货、设备、明细及原完成说明；撤销原因单独追加。
- 历史合同排除，不补旧日志证据、不批量更正历史数据。新旧分界使用该环境功能首次启用时固定保存的边界，不能随部署日期滚动，也不能因旧合同以后又完成一次就放行。固定边界属于实施配置，首次初始化结果须有可追溯记录；复用现有设置能力，不要求用户另选技术存储方式。
- 操作记录全覆盖不等于同时开放所有模块撤销。回款、收发货、库存、售后等后续撤销仍逐类实现；若链上某步尚无撤销能力，明确阻塞上游，不直接改库绕过。
- 详情页新增纠错暂缓；不改现有普通完成闸门、应收口径、利润归月、库存模式、锁库规则或其他冻结状态机。
- 不保存密码、盐、令牌、私钥、完整敏感请求或无关大文本。敏感字段可以记录“发生变化”的安全标记，不能为将来撤销而复制秘密值。

完整业务沿革见[总计划 V1.5](2026-10-15-audit-log-business-undo-plan.md)。发生理解冲突时，以上当前决定及用户新指示优先。

## 2. 本次查到了什么，没做什么

核查起点：分支 `codex/contract-completion-undo`，HEAD `1b3b6c8a29f4c8e02bfe30625ad83da3cd47336c`。当前未提交文件全部是计划和记忆；实施前重读 Git 状态，保护其他会话后续改动，不擅自提交、推送或切回 main。

已通过 TypeScript 语法树交叉核对路由注册和函数定义，对 **18 个路由文件、142 个显式写入口**逐条追踪至实际 service/repository、公共事务工具和相关自动处理，并核对主应用挂载。逐条方法、源码位置、现有能力、具体缺口和执行包见[覆盖清单](2026-10-15-audit-log-coverage-register.md)。142 包含一个停用入口、安全及通知操作，不是 142 个有效业务动作或 142 个缺陷。

另外检查了定时通知/清理、会话续期、备份工作流、自动锁库/释放、活动/售后自动待办，以及 seed 和维护脚本的执行边界。只读列表、搜索、看板、价格分析、时间轴和归档中心自身未新增业务写路由；它们经过的会话 last_seen 写入另行登记，不能误判为完全没有写入。

**结论：可以按下面执行包开始整改。** 主要缺口已具体定位，不需要先再做一遍泛化评估。表中“已静态核查”不是“已整改”或“已测试”。本轮没有修改应用源码、业务数据、模型基线，没有执行迁移、业务测试、构建、网络探测或部署；并发/故障/真实页面结论必须由实施后的测试证明。源码推断不能代替动态验收。

## 3. 已确认的共性根因

| 问题 | 证据及实际影响 | 根因修复 |
| --- | --- | --- |
| 有动作没审计 | 采购创建/下单/取消/关闭；售后配件增改删；通知状态；期初草稿 | 在真实业务写入处同批追加成功记录，记录实际命中对象 |
| 有日志但没有定位身份 | 活动创建 audit entity_id 一直为 NULL；到款创建为 NULL；多对象生成仅数量；收货创建日志挂采购单 | 创建事务里取得真实 ID 并直接 INSERT 最终审计，保留主对象与子对象关系 |
| 更新后再单独记日志 | 机构/联系人、主题、合同完成、多个设备/售后等 | 删除被替代的分步成功审计，业务及成功审计进入同一 guarded batch |
| batch 里有审计但只记摘要 | 合同方/明细、商机产品/干系人、供应商关系、设备生成/拆分等 | 记录真实旧新集合、删除/新增关系和服务器生成的 ID，不只记数量 |
| 守卫用到了版本，但日志没版本 | `guardedAuditStatement` 的 guards 只生成 SQL 条件，不自动写 before/after | 明确记录真实前后版本，禁止把“传了 guard”当作已有版本证据 |
| 补 ID 仍在修改审计 | account/topic/supplier 创建提交后 UPDATE audit_log；product 创建 batch 中 UPDATE audit_log | 新日志首次 INSERT 就带最终 ID；不回写/补写旧日志，不以后台 UPDATE 代替最终记录 |
| 审计快照绕过清洗 | DeliveryRepository.actionGuard 直接 JSON.stringify；update 包含 recipientPhone；create/receive 的 signature 是 JSON.stringify(input) | 所有落库路径统一安全序列化；幂等比较使用不暴露原请求的稳定摘要，不能把 JSON 字符串当成无敏感信息 |
| 请求来源和幂等键混用 | 库存 internal/system；采购、交付合成 UUID/业务字符串或把幂等键填 request_id | 请求追踪、业务操作、稳定幂等分别记录；真实 actor/request/ipHash/now 从入口传入 |
| 父动作和自动效果断开 | 活动自动待办在第二次提交；售后解决完成待办；合同/采购/发货后的锁库和释放 | 主操作及所有自动效果有实际对象和父操作关联；同库不可拆分成功的效果合并事务，明确允许分阶段的自动任务记录每阶段真实结果 |
| 没有可靠的“已经撤销哪一步”关联 | 现有审计有通用动作和部分冲正/冲销实体，但没有统一原动作→撤销关系 | 成功撤销追加明确的来源日志/操作关联；查有效后续，不按历史存在或旧版本数字永久阻塞 |

## 4. 执行次序与每包工作

顺序：R00/R01 → R02～R12 → R13 全系统验收 → U01 合同撤销完成。各模块整改可以分批交付、分批测试，但全系统基础未通过不能宣称全系统完成。U01 设计准备可在记录整改期间完成，不先上线缺证据的撤销按钮。

<a id="r00"></a>
### R00：统一记录约定和事务工具

文件：`api/src/db/transaction/audit-and-settings.ts`、`guarded-batch.ts`、`api/src/lib/audit-sanitize.ts`、`shared/src/schemas/foundation.ts`、`shared/src/lib/audit-format.ts`，以及必要的类型化审计上下文。

1. 先将当前全系统记录标准、合同已批准反向动作及倒序撤销规则增量同步到权威模型/架构/业务设计/合同任务包。不要重新启用旧“必须发货/验收才能完成”口径。日志 JSON 约定属于本次实施设计增量，不修改冻结枚举含义。
2. 复用 audit_log 和现有事务工具，统一序列化/上下文/元数据；各领域服务提供真实业务效果，不在 HTTP 中间件复制请求体做假快照。不建设任意字段恢复引擎或第二套领域业务规则。
3. before/after 用相同字段命名和相同数据口径；记录实际落库的归一化/默认值/COALESCE 结果，不能把 input 当作实际 after。创建的 before 可为空，删除的 after 可为空，安全事件不必复制秘密快照。
4. 元数据至少区分：schemaVersion、一次业务操作的 operationId、可信执行者、真实请求标识、主实体及实际受影响对象；对子效果记录 causedByOperationId，撤销记录 sourceAuditLogId/sourceOperationId；有幂等的动作记录其稳定键、作用域及安全输入摘要。名称统一维护一份，不在模块复制不同 JSON 约定。
5. 对象关系包括合同/明细/到款/设备/库存/配件等稳定 ID；有 row_version 才记录真实前后版本。没有版本的实体使用领域已有身份/状态/集合条件及实际命中守卫，不伪造 rowVersion、不擅自加业务列。
6. 区分“原动作的配套效果”与“后一步业务”。只给一个请求 UUID 不能证明依赖；在领域服务依据真实引用和使用关系记录来源。源记录、撤销记录、父动作和关联对象之间可追溯，不能只记录名称/时间。
7. 不存 raw signature/inputFingerprint 的请求正文。稳定编码后使用安全摘要比较；保留现有幂等作用域、同键不同内容拒绝和已成功请求重试语义，不改旧审计来适配。所有直接 INSERT audit_log 路径也必须经过统一清洗。字段名不含 phone 不代表值不含联系方式，合同方 contactSnapshot 等也须由领域白名单审阅，不能仅凭敏感键正则宣布安全。
8. 成功审计和业务写入同批，零命中不能留下成功记录；条件失败须令整个 batch 回滚，意外数据库异常继续抛出。拒绝/无变化/失败属于尝试结果，不能伪装成成功业务历史；必要错误诊断单独保留请求关联。
9. 批量操作记录实际受影响 ID/前后值，集合大时分组/分页，禁止无限 JSON 和每行独立查询。分页和索引方案先用现有 entity/account/request 索引及真实业务表核验；若确实需要新增模型/索引，提出具体迁移、兼容和验证，不能先创建通用撤回表。

验收：日志 ID 首次落库即正确、无 UPDATE audit_log；所有路径过滤敏感信息；同一字段前后类型一致；审计/业务失败原子回滚；未改变现有权限及领域计算。仅能记录变化标记的敏感字段，明确展示限制，不承诺由审计恢复原值。

<a id="r01"></a>
### R01：贯通真实执行上下文和自动来源

已确认：采购下单/取消/关闭没有传操作者；库存更正使用 internal、调整/期初确认使用 system；交付用幂等/合成字符串占 request_id；通知 resolve 未将操作者传到 service；自动锁库使用 NULL actor 和独立随机 request_id。

从 route→service→repository 传真实 account/request/ipHash/now/operationId；系统动作明确为 system，带 jobRunId/causedByOperationId，不冒充某个人。保留真实 HTTP request_id，重试使用同一幂等键但有各自请求追踪；由同一业务操作关联，不强行相同请求 ID。

自动同库效果尽量收进所属命名事务；已有允许“库存不足只锁可用部分”等业务容错保持。外部服务或必须分阶段的任务记录真实阶段结果，不能以主阶段成功审计冒充全流程成功，不能用 try/catch 吞掉未完成阶段。

验收：从一个操作能找到它实际触发的自动效果，失败阶段明确可见且重试不重复；不把自动配套效果误当要求用户逐条撤的独立业务。

<a id="r02"></a>
### R02：认证、账号与权限（9 个入口）

主要源码：auth.service 的 login/logout/changePassword、setup.service.createAdmin；account.service 的 create/patch/delete/resetPassword/replacePermissions。

- 保留已有登录成功、密码变更、账号变更的 batch/guarded batch。登录失败的 login_attempt 与失败审计目前分步，统一其安全事件结果。
- create 消除提交后补 audit ID；permissions 补旧权限及字段开关；停用/删除/重置/改密保留受影响会话的安全身份和实际结果，不保存 token/hash/salt。
- delete 实际为匿名停用、清权限和撤销会话，记录真实效果；不写成物理删除，更不宣称能恢复过去的登录/访问。现有最高管理员、至少一个管理员、当前账号等保护不弱化。
- mustChangePassword 会被现有敏感键正则过滤；安全事件可以使用明确的非秘密变化标记，不为恢复这个显示字段放宽全部 password 清洗。

测试基础：`auth.test.ts`、`foundation.test.ts`、`concurrency-guards.test.ts`、`permissions.test.ts`、`security-probes.test.ts`。补实际会话/权限影响、失败回滚和日志敏感值断言。

<a id="r03"></a>
### R03：产品与研究方向（9 个入口）

- ProductService.create/patch：主体已有 guarded batch，但描述/库存模式/单位/是否建客户资产未完整记录，供应商关系在 batch 后另写。将本次关系变化及审计纳入明确的同次事务，补旧新关系、默认标志和实际 ID；保留已有产品规格、候选复核和唯一性规则。
- create 消除 batch 内 UPDATE audit_log；主题 create、账号/supplier 同类补 ID 改为最终 INSERT，不扩大到改写历史日志。
- 产品启停、主题更新/启停/移动目前先 UPDATE 再独立审计，合并并记录真实前后版本/业务值。

测试基础：`catalog.test.ts`、`product-review.test.ts`、`product-specification-migration.test.ts`、`sc01-foundation.test.ts`。

<a id="r04"></a>
### R04：机构、联系人及其关系（18 个入口）

- 创建/编辑/归档/移动按覆盖表修复分步写入；机构编辑只记名称、联系人编辑只记姓名的问题已确认。补实际允许记录的业务字段，联系方式保持清洗或安全变化标记。
- 任职新增/修改/结束：连同主要任职被取消的旧关系一起记录，旧新职位/日期/标志、真实 affiliationId 和父联系人都可追溯；不要只记机构/主要标志。endAffiliation 委托 patchAffiliation，修共享路径。
- 别名和研究方向已有部分 batch；补关系身份及旧新集合。合并已有双版本 batch，保留这些守卫；记录实际迁移/去重/重挂的关系和来源身份，不能只保存预览数量。

测试基础：`organization.test.ts`、`contact.test.ts`、`concurrency-guards.test.ts`、`archive-center.test.ts`。

<a id="r05"></a>
### R05：商机、活动与待办（26 个入口）

- 商机 create/reopen 的主记录与历史/审计分次提交；reopen 按 previous_opportunity_id 最新一行取新 ID 不能作为并发身份。用同次创建的真实 ID 串联主记录、阶段历史和审计，禁止查“最新一条”猜结果。
- patch 不止改普通资料，currentBlocker 还可能同步 won/lost/date/reason；全部记录真实前后。保留现有状态和金额业务校验。
- outcomeUpdate 当前 action 是 `hold/win/lose`，before.statusBefore=true 不是真实旧状态；统一中文标签与实际状态，不把历史 action 重写成新名称。
- 产品/干系人替换、竞争对手增改删记录实际旧新行及关联，不只记金额/数量。状态转换已有 guarded batch 继续复用；resume 的原因/日期/跟进状态等连带变化也记录。
- Activity.createActivity 的 entity_id=NULL 且自动 task 在 batch 之后另写；修复真实活动/待办身份和原子效果。编辑/归档先写主体、再 batch 更新联系人/商机摘要及审计，合并事务边界并记录受影响对象。
- Task.createTask/patchTask/archive 先写后 writeAudit；transition 已 guarded。补全部实际前后及完成时间/到期日期/版本，不改变现有完成/取消/重开规则。

测试基础：`slice02-opportunity.test.ts`、`slice02-work.test.ts`、`slice02-guard-probe.test.ts`、`round3-concurrency-guards.test.ts`、`slice05-timeline.test.ts`。

<a id="r06"></a>
### R06：合同、回款与月费用（22 个有效入口）

- 合同 create/startPerformance/complete/cancel/archive 分步审计；patch 已 guarded 但缺多字段。replaceOpportunities/Parties/Items 只新集合/数量/合计，补旧新关系及身份。replaceItems 在替换前释放分配、之后自动锁库，三段实际效果不能只记中间成功。
- sign 已原子写签署、默认回款计划和商机成交，但后续设备生成、自动锁库在事务外；补子对象及实际结果，保留正常业务允许的不足库存行为。updateWarranty 同批改多条明细/设备，补实际对象清单及前后。
- complete 的普通结清判断还需在写入事务内重新守卫，有效到款并发变动不能绕过；不增加全部发货/验收条件。completion_note 的实际 after 应反映 COALESCE 后保存的值。
- 默认/替换回款计划补真实期次 ID 和旧新明细；调整到期、恢复期次合并审计；cancelInstallment 的有效到款/合计守卫保留。
- registerReceipt 审计 entity_id=NULL，before 记录本次金额/key 而非真实旧值；补真实 receiptId、installmentId、contractId 和金额/日期结果，同批完成。void/reverse 明确原到款与新冲正 ID，不由日志时间推断。
- MonthlyProfitRepository.saveExpense 已有正确的同批行数失败守卫，保留；旧 snake_case、新 camelCase 需同口径，before/after 及版本元数据规范化，不复制利润计算。

测试基础：`slice03-contract.test.ts`、`slice03-payment.test.ts`、`contract-item-product.test.ts`、`concurrency-guards.test.ts`、`monthly-profit-permission-migration.test.ts`、`contract-margin.test.ts`。

回款冲正本身可被作废的既有问题、已完成合同与回款更正的结清关系，是 U02 的业务整改项；在 G 系列补齐记录和定位，不顺带开放 U02 或修改既有资金规则。

<a id="r07"></a>
### R07：供应商、采购和收货（15 个入口）

- Supplier.create 消除提交后补日志 ID；patch/archive 合并记录；setProductSuppliers 已同批但只记数量，补实际旧新供应商关系。
- ProcurementRepository.createPurchaseOrder、orderPurchaseOrder、cancelPurchaseOrder、closePurchaseOrder 未写操作审计。尤其后三者服务签名没有执行者；按 R01 贯通，使用真实状态/版本/明细结果，成功记录不能晚于业务提交。
- updatePurchaseOrder 同 batch 有主摘要但未完整记录明细增删改，request_id 是新生成 UUID；archivePurchaseOrder 先 UPDATE 后审计。修复真实上下文、对象/字段及事务。
- createGoodsReceipt 有幂等 guard，但日志挂采购单，只 fingerprint/resultNo；同批补实际收货 ID/明细。confirm/reverse 记录库存实物/批次/不可变流水/采购自动关闭或重开等实际效果；confirm 后自动锁库另阶段须关联其父操作。

测试基础：`sc03-procurement-remediation.test.ts`、`sc06-e2e-pipeline.test.ts`、`inventory-fifo.test.ts`、`procurement-pricing-analysis.test.ts`。不得改变收货成本算法及采购状态语义来凑日志测试。

<a id="r08"></a>
### R08：库存、序号更正和期初（4 个入口）

- correctSerial 当前实物 UPDATE、序号历史 INSERT、audit INSERT 三次提交，request_id=internal；合并 guarded 事务，真实旧新序号/版本/序号历史关联完整。
- createInventoryAdjustment 有 invariantAudit batch，但日志无 before/after，request_id=system；补实际库存对象、调整单、数量/状态变化及操作者请求。
- createOpeningBalance 无操作审计；confirmOpeningBalance/confirmSerialOpeningBalance 有条件审计但无业务差异。补真实期初、实物/批次、流水、金额/成本等受权限约束的值及版本；批次确认后的自动锁库作为关联阶段记录。

测试基础：`sc02-inventory.test.ts`、`inventory-fifo.test.ts`、`inventory-batch-allocations.test.ts`、`sc06-e2e-pipeline.test.ts`。

批次 company→company 调整流水重算为零、缺稳定幂等/预期版本、序列号调整占用与设备依赖不足属于后续库存撤销/开放前专项；本次如证明妨碍可信效果记录或原子性，应最小修根因并明确测试，不用补日志掩盖余额不一致，也不擅自设计新的盘点模式。

<a id="r09"></a>
### R09：发货、物流、签收和冲销（5 个入口）

- 复用 DeliveryRepository.actionGuard/guarded batch，保留已有真实出库/分配/绑定守卫。
- actionGuard 目前绕过清洗；create/receive 的 signature 为 JSON.stringify(input)，update after 含 recipientPhone。按 R00 改安全摘要和字段白名单，不能仅在页面隐藏后声称安全。
- 补实际合同/明细/发货/签收行 ID、原新库存/设备/分配变化、原新物流/日期值；不是给请求体再套一层 JSON。更新发货日期还同步设备 delivery_date，必须记录真实对象/结果。
- request_id 保留真实请求，稳定幂等键单独记录。reverse 的返库、解除设备绑定及反向流水同批证据完整，提交后的自动锁库有父操作/结果关联。

测试基础：`sc04-delivery.test.ts`、`sc06-e2e-pipeline.test.ts`、`inventory-fifo.test.ts`、`security-probes.test.ts`。

当前签收没有反向入口，发货冲销已拦签收；撤销发货时必须先有能力撤掉对应签收。G 系列只补完整记录，不把签收当无效而跳过。设备后续安装/验收/调拨/售后须在 U03 逐步撤销设计中检查，不能称当前 reverse 已覆盖全部。

<a id="r10"></a>
### R10：设备与售后（26 个入口）

- 设备 create/patch/archive/restore 分步；patch 涉及库存绑定与分配同步；generateFromContractItem 及 split 有 guarded 主体但缺真实生成设备集合，split 历史又另 batch。完整串联主体、历史、绑定/分配与审计，补实际前后。
- recordDelivery/Installation/Acceptance/transfer/changeStatus 共用 lifecycleEvent，虽有 guarded batch 和 asset_history，但 audit 无 before/after；修一处共享记录，覆盖日期、单位、保管人、保修及生命周期实际变化。
- 售后 create 的主单、设备关系、audit、预约待办分步；patch/changeStatus/resolve/archive/restore 先 UPDATE 后空差异 audit，patch 可能重建预约待办，resolve 自动完成待办。补具体受影响待办及主子因果，合并应同次成功的同库写入。
- close 已 guarded batch，设备 last_service_date、asset_history 和待办同批，但没记具体对象及前后值；补齐，不改变结案状态机。
- createFollowUp 委托 create，补 related_case_id 与新单/新待办关系。createAction/voidAction 已 guarded 父单，日志却只有售后 ID/动作类型，补 service_action 实际 ID、前后值和自动待办关联。
- upsertPart/deletePart 完全没有操作审计。新增/修改/删除都补真实配件 ID、产品/数量/金额/备注前后及父售后单；不要为记日志新建另一套配件金额计算。

测试基础：`slice04-asset.test.ts`、`slice04-service.test.ts`、`slice04-migration.test.ts`、`round3-concurrency-guards.test.ts`、`slice05-timeline.test.ts`。

售后 closed/cancelled、设备 retired 当前是终态。先留完整证据，不在 G 系列增加重开/复活；后续开放撤销须有专项合法状态动作及按顺序撤后续的实现。

<a id="r11"></a>
### R11：通知、定时任务及人工触发（7 个 HTTP 入口＋后台）

- NotificationRepository 的单条/批量已读、未读、readAll、resolveById/ByDedupKey/AllByType、create 都没有 audit。补真实执行者、接收人、目标/实际命中集合、原新状态及操作结果；保留收件人/模块可见性 SQL，不能让审计联查泄露无权对象。
- 无变化不重复生成成功业务动作；批量 mixed IDs 只记实际合法变化，不以请求数组当实际结果。必要失败/拒绝诊断与成功操作分开，不为每个只读轮询新增业务日志。
- 手动 trigger-cron 衔接调用管理员/request 与生成的 job_run，保留 production 拒绝规则；自然 scheduled 明确 system。自动通知生成/解除有 jobRunId 和所针对业务对象，摘要不替代对象级定位。
- JobRunRepository.tryStart 当前 catch 所有异常返回 null，dispatcher 会统一显示 JOB_ALREADY_PROCESSED。只将已确认的唯一占用冲突归为重复，其他数据库失败必须显式失败；这是追踪真实性所必需的根因修复。
- maintenance_cleanup 记录清理类别/条件/实际数量/任务结果，不保存被清理会话令牌或过期登录明细的敏感内容。已存在的 job_run 仍用作运行记录并与操作记录关联，不再建立另一套调度系统。

测试基础：`slice04-notification.test.ts`、`permissions.test.ts`、`security-probes.test.ts`、`foundation.test.ts`。增加批量权限混合、no-op、任务唯一冲突和非唯一异常区分测试。

<a id="r12"></a>
### R12：运维、会话运行状态与维护脚本

- `middleware/session.ts` 的 last_seen_at 是会话运行信息：登记并保留运行用途，不能将每次 GET 自动包装成可撤销业务动作。显式安全事件沿 R02 审计，异常通过请求链路诊断。
- backup-worker 已有 scheduled/complete/duplicate console 事件和工作流结果；纳入运行追踪，补可靠失败事件/工作流关联如有缺口。不把 signedUrl/API token/备份内容落审计，不让备份失败回滚已经提交的 CRM 业务，不虚构跨 R2/D1 原子事务。
- seed-local/seed-preview/seed-data 为环境初始化，维护 SQL 为独立来源。登记环境和用途、以受控执行清单记录结果；本交接不授权运行 seed、回填脚本、真实业务更正或读取凭据。将来真实维护需有目标、前后守卫、审计与结果。
- 本轮未发现运行中的数据库 trigger 负责审计：记录生成仍须在应用层落实。未来新增写入口、任务、批量脚本必须同步更新覆盖清单。

<a id="r13"></a>
### R13：查询、中文展示和全系统验收

- 审计 API 当前只有 list，返回过滤后的 diffs；抽屉只是打开已加载行，没有独立原始详情接口。新建受控的结构化详情/关联读取能力，保留原分页契约，按实际需要增加精确实体关联查询，不一次返回全库原始 JSON。
- 普通差异继续隐藏 rowVersion/idempotencyKey/signature 等技术噪音，但实际操作、子对象、原操作/撤销关系必须可受控查看；JSON 技术字段不直接变成业务差异行。
- 统一各模块 action 中文名称（特别 hold/win/lose、库存/采购/交付/通知等动态或直接 SQL 动作）；链接使用权限和真实实体类型，创建挂错父对象的日志不能靠前端猜 ID。
- 停用 `PUT /contracts/:id/shipments` 保持拒绝，没有业务写入就不能写成功日志，也不恢复旧发货能力。
- 覆盖清单142项及后台/间接来源逐项填实现文件、必要测试及实际结果。源码状态、实施完成、测试通过分别维护，不能批量将“已静态核查”替换为“验收通过”。

测试基础：`foundation.test.ts`、`api-route-matrix.test.ts`、`audit-format.test.ts` 及真实管理员操作记录页面。列表筛选分页、查看关联、无权限、失败、空态及大集合都验收；不整体重做视觉体系。

## 5. 未来撤销依赖与具体实施阻断

| 操作链 | 源码中的实际关系/效果 | 实施要求及当前开放范围 |
| --- | --- | --- |
| 普通资料修改 A→B | 同一实体/同一关系或字段又被后续修改 | 记录实际前后及来源。B 先撤再撤 A，不能仅检查主记录 old rowVersion；不同业务链不要求全站时间倒排 |
| 商机→签署合同 | contract_opportunity；签署可同批把机会标 won | 记录关联和被改变的具体机会；后续撤销按实际依赖，不删商机绕过合同 |
| 合同→明细/计划→到款→普通完成 | contract_item/payment_installment/payment_receipt；complete 根据有效实收结清 | 撤到款如会破坏完成依据，应先撤后续完成；U01 仅撤完成、保留既有到款，不先开放 U02 |
| 采购→收货→库存/分配→发货→签收 | goods_receipt_item/receipt_item_id/inventory_movement/supply_allocation/delivery_item/delivery_receipt_item | 先撤末端步骤；原动作自身配套库存/流水由专用反向动作处理，不让用户逐条撤 SQL |
| 发货/签收→设备安装/验收/调拨→售后 | target_asset_id、asset_inventory_item_link、asset_history、service_case_asset | 日志须精确记录影响的实物和设备。当前签收逆向及设备/售后终态恢复尚未实现，后续依赖未撤时必须阻塞上游 |
| 活动→自动待办；售后→处理/配件/跟进/待办 | task.source_activity_id/parent_task_id/service_case_id；service_case.related_case_id；service_action/service_part | 同次创建的配套效果标父操作；其后独立用户动作才是下一步。记录实际待办/配件/复发单 ID，不能只记数量 |
| 主数据→引用/合并迁移 | 产品供应商关系、合同/商机/采购明细、机构树/任职/资产归属、entity_merge_map | 合并移转和去重前身份必须保留；下一类撤销按精确引用设计，不用全行快照冒充拆分 |
| 后续合法撤销→前一步 | 现有 reverseGoodsReceipt 查任何其他历史库存流水；恢复/撤销都会递增版本 | 现实现可能永久误拦：后续切片须识别有效未撤后续及反向来源；仅“余额补回”不证明已撤销，但也不能“历史存在”就永久拒绝 |

**本次不新增需要用户决定的抽象下游规则。** 已决定就是按依赖倒序逐步撤。表中未开放的领域反向动作是后续切片范围，不是让本轮 G 系列擅自修改所有状态机。

## 6. U01：在全系统基础上实施合同撤销完成

1. 管理员从 `contract.complete/contract.complete_override` 来源日志进入，服务端读取真实来源，不接受客户端提交目标实体/状态或快照。
2. 先证明来源属于可支持的新合同及当前那次完成，未被撤销/取代。按日志中原操作与撤销关联计算仍有效的步骤，并用真实业务关系核验尚未撤掉的后续依赖；不能只取最新 complete、只看当前 completed 或只看时间。
3. 所有后续依赖先撤完。合法的后续撤销增加了 row_version 时，用当前最新版本执行和守卫；不得要求回到 source.after.rowVersion。新完成轮次仍须与旧日志严格区分。
4. 未归档且当前 completed 才执行固定 performing；仅改状态/updated_at/row_version，保留 completion_note 及其他业务事实。撤销原因和真实前后写新日志，明确 sourceAuditLogId/sourceOperationId。
5. 在一个 guarded batch 重新守卫来源尚未处理、依赖均已撤、当前状态及本次预期版本，状态及成功审计一同提交；更新零命中必须回滚，不写虚假成功。
6. 相同请求键+相同输入返回原结果；同键不同输入冲突。同来源不同键/不同管理员并发也仅一次实际更改。重试先查原结果再拒绝旧版本，仍先验证身份和权限。原撤销后合同再次完成时，原请求重试返回原已处理结果及真实当前状态，不能谎称现在 performing。
7. DTO、route、API client、中文动作与既有 AuditLogsPage 统一。列表只对本页集中读取已处理关系，点击才检查依赖；原因必填有长度限制；失败保留输入。原记录标已撤销并关联新记录，新记录能回看来源。
8. 真实页面验证恢复后合法业务继续，回款/出库不重复计，月报合同不多算。保留原 A01～A16，补分支、后续撤销后版本增长及新完成轮次场景。

## 7. 验证、发布和停止条件

本轮未执行以下业务命令；供新对话实施使用。测试在本地 D1/虚构数据进行，不使用真实客户快照，不执行生产修数。

| 步骤 | 做法 | 预期结果/停止条件 |
| --- | --- | --- |
| 接手 | 读 AGENTS、memory/INDEX、本文件、覆盖表、总计划；检查 git status/branch/HEAD | 当前分支和已有改动可解释；出现他人源码变更先合并理解，不覆盖、不重置 |
| 每模块定向验证 | 按该包实际受影响文件选择已有集成测试并补本次必要用例 | 成功日志、真实对象/差异、事务失败、版本/幂等、权限、批量 no-op、自动副作用及敏感值断言通过；不可只断言 HTTP 200/日志数>0 |
| 审计失败注入 | 沿用现有测试环境的事务故障方法，在审计及业务不同阶段制造失败 | 状态/版本/关系/资金库存事实及日志数都符合完整回滚或明确阶段结果；不能吞异常、删断言或增加默认返回让用例通过 |
| 命令示例（按实际改动选文件） | `pnpm exec vitest run --config vitest.integration.config.ts tests/integration/foundation.test.ts tests/integration/slice03-contract.test.ts` | 所选真实测试文件存在，退出码 0；失败修复，不删断言。其他包选择本文件列出的对应文件，不把此示例当作只需跑两个文件 |
| 格式/共享逻辑定向单测 | `pnpm exec vitest run --config vitest.config.ts tests/unit/audit-format.test.ts`（如该逻辑受影响） | 动作/字段/关系展示及敏感过滤相关断言通过；新 DTO 及元数据需补必要测试 |
| 类型检查 | `pnpm typecheck` | 全部子检查退出码 0，失败不得部署 |
| 新 migration（仅实际需要且设计范围允许） | 先读取 package.json/迁移清单及 Preview 待应用项 | 不改旧已应用 migration，不应用无关未核验迁移，不因只是审计 JSON 变更自动制造迁移 |
| Preview 交付 | 按当前 AGENTS，`pnpm ship:preview` | 当前脚本依次类型检查、Preview 迁移、构建、发布；全部成功后记录 Worker 版本及地址。任一步失败停止；发布成功不代表业务验收通过 |
| 页面实操 | 操作记录筛选/详情关联、检查依赖、填写原因、单步撤销、阻塞定位、重复请求及错误恢复 | 实际管理员页面与真实受控测试业务走通，API/构建不能替代。若缺可用账号或环境，如实记录未验项，不虚构通过 |

Preview 为 https://preview.crm.reading.trade 。生产只有用户当轮明确要求“部署正式环境/上线生产”才允许。遵守项目不额外做部署后线上健康探测的约定；真实业务页面验收与健康探测分开，不自动运行生产探测。当前文档请求不授权本轮部署或创建新对话。

回滚应用不逆转已经成功的业务撤销，不删审计，不全库恢复覆盖正常业务；旧格式日志保持只读并明确不具备新撤销资格。需要运行受控初始化/配置写入时，先完成可审阅的具体脚本及结果核验，不让用户选择抽象技术方案。

## 8. 当前未通过项与接手后的交付方式

交接编制时 R00～R13、U01 全部待实施；2026-10-15 用户已授权本对话实施并要求继续。当前仍未完成全系统与 U01，不部署半成品。第2节及第7节的“本轮未实施”描述保留为原编制轮历史，当前状态以本节和覆盖表新增进度列为准。

| 执行包 | 当前实现与剩余边界 |
| --- | --- |
| R00 | 权威基线已同步；统一元数据/安全JSON、显式SQL白名单快照、最终ID/批量对象记录与guarded工具已实现。api/src所有 audit_log INSERT已归口，未发现UPDATE audit_log；领域容量/关联与全覆盖验收仍未完成。 |
| R01 | 采购/交付/库存已贯通真实操作者、request/ip/now/operation；自动锁库/释放有实际对象及父操作。仍有分阶段同库效果尚未合并，通知/调度来源仍待补；不能宣称全流程原子或重试完整。 |
| R02/R03 | 已完成主要后端实现与既有/新增定向测试；账号会话与权限、产品/研究方向、产品供应商关系可核验。真实管理员页面尚未验收。 |
| R04 | 主体创建/编辑/归档/移动、任职及别名已同批并补字段/身份；研究方向旧新集合已补。合并迁移已补逐对象去重/移转/层级前后、来源映射及精确预览守卫；现有机构/联系人回归通过，新增故障/同数量内容变化测试待补。 |
| R05 | 商机主体创建/编辑/状态/后续机会、活动及派生摘要/自动待办、全部普通待办路径已整改。商机产品/干系人/竞争对手及阶段历史已补实际行/复合主键和同批证据；定向测试通过，真实页面待验。 |
| R06 | 合同编号/创建同批，完成同批并在事务内重验结清；实际版本/COALESCE说明已补。到款/作废/冲正已补实际ID和资金守卫，费用前后已统一。合同关系/计划/签署和设备/锁库/释放阶段等仍待补。U02规则未开放。 |
| R07 | 供应商、采购主体和采购行、收货创建已整改；安全摘要兼容只读旧指纹，真实请求和幂等分离。确认/冲销收货的库存/流水/采购自动效果仍待补。 |
| R08/R09 | 库存真实上下文、序列号纠错三类写入同批、期初草稿审计已补；交付统一清洗及安全摘要、主对象快照已补。实际库存/设备/签收/流水/分配子对象及阶段事务仍待补。 |
| R10 | 设备创建/归档/恢复/生命周期主对象快照和同批已补；售后创建（含编号、多设备及待办）、主体变更/解决/归档/恢复和配件增改删已补，解决待办同批。设备编辑及占用同步已合批，生成按实际ID串联历史，拆分历史同批；售后动作/多设备变更/结案摘要及历史已补实际证据。定向回归通过，全部入口/并发/大集合及页面验收待完成。 |
| R11/R12 | JobRun.tryStart只将指定唯一冲突视为重复，其余数据库异常抛出并有新增测试。通知写入口已补权限内实际命中/无变化去重/同批审计；人工与自然调度、任务阶段及清理数量已关联jobRunId，备份已补工作流失败事件；运行与全系统验收待完成；未运行seed或维护修数。 |
| R13/U01 | 当前仅列表继续隐藏技术元数据并对旧快照再次清洗。结构化详情/来源关联查询、页面及全系统验收、固定启用边界和撤销预览/执行/按钮均尚未实施；目前不能撤销合同完成。 |

2026-10-15 检查点证据：扩展回归曾完成60文件/399项集成测试全部通过（当时新增audit-recording为10项）；后续新增售后/配件证据测试后，audit-recording为11项，连同slice04-service及slice03-number共24项通过。pnpm typecheck已在前一检查点通过；本阶段最终检查：60文件/400项集成测试全部通过，audit-format 7项单测通过，pnpm typecheck及git diff --check通过；本地日志在忽略目录.probe/audit-recording-integration.log。无新migration、无生产修数、无提交/推送或部署。

源码入口和具体问题已经查明；剩下的字段细化、精确 SQL/幂等查询与故障结果在各包实现时落实，而不是再做一轮泛化立项讨论。确需新增业务表/外键、修改冻结字段或其他状态机时，按 AGENTS 只提出该具体变更；本轮没有证明必须建通用撤回表，也没有批准它。

完成一包就把覆盖清单对应行补上实际改动和测试证据，保留本次原始核查事实。不能只修改少数示例后声称142项完成；未完成必须记录到项目记忆，供后续接续。

本轮记录证据来自源码，并未做线上/数据库运行复现。分析脚本和原始抽取保存在本地忽略目录 `.probe/audit-source-inventory.mjs` 等，仅作调查辅助；执行不依赖这些临时文件，持久依据是本文件、覆盖表及其中的源码位置。

2026-10-16 继续实施检查点：R04/R05/R10/R11/R12增量已进入代码，audit-recording扩展为14项，最近机构/联系人/审计定向27项通过；设备/售后此前38项通过，新增用例继续验证中。该检查点不替代最终全量回归和页面验收，U01仍未开放。

## 9. 可直接发到新对话的执行指令

> 读取 D:/RD业务/CRM系统/docs/implementation/2026-10-15-audit-log-execution-handoff.md 及其覆盖清单，在 codex/contract-completion-undo 分支按 R00～R13 实施全系统操作记录整改，再实施 U01 合同误完成撤销。用户规则已经确定：所有模块都记录，依赖链必须先撤后面再撤前面，历史合同排除；不要重新问这些方向。先同步必要设计基线，保护已有未提交改动，按包补必要测试和项目记忆。其他模块暂不开放撤销不影响其日志整改范围；不要自动提交或推送，不部署生产；按当前项目规则交付 Preview。只有实际发现超出已有模型/状态权限的具体变更才提出，不再做泛化方案讨论。
