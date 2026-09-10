# 升级清单（给后续 AI 实施）

> 审计日期：2026-09-07；复核日期：2026-09-07。对照当时工作区代码、`对话精华.md`、slice-01～06、物理模型与生产现状（migrations **0001–0015**，[https://reading.trade）。](https://reading.trade）。)
>
> **本文件只列升级项，不改业务代码。** 后续代理请一次只做一个或一组相关项，做完按 `AGENTS.md` 写交付报告；有代码改动则 `pnpm typecheck` 后 `pnpm ship:prod`（用户当轮说先不部署则停止）。

---

## 0. 给实施代理的用法

1. 先读本文件 **§1 硬约束** 和 **§2 明确不做**，再选任务。
2. 每个任务含：问题、证据路径、改法、验收、测试、是否要设计变更/migration。
3. **需要设计变更的项不得自行开工**，先问用户。
4. 已在生产落地的能力（§3）不要当缺口重做。
5. 改前端 UI 时按项目规则用浏览器走通主路径；用户偏好简单测试，不要无故扩大测试范围。
6. 不得弱化权限、审计、归档、金额校验、幂等、乐观锁。
7. **2026-09-07 新决定：待补资料、金额预测、8 阶段看板三个模块直接删除。** 删除页面、公开 API、client、专属 schema/service/repository、测试和恢复提示；但商机最终结果与预计成交日期属于仍在使用的业务数据，必须保留。生产库兼容字段或历史记录只有在另行批准 migration 方案后才能物理删除。

建议批次（互不阻塞时可并行，但不要同一会话改同一巨页）：


| 批次         | 项                      | 理由                    |
| ---------- | ---------------------- | --------------------- |
| A 退役模块清理   | U-05、U-06、U-07，连同 U-02 | 先删不会再使用的模块，避免继续为死代码优化 |
| B 正确性      | U-01、U-03、U-04         | 权限旁路 / 时区过滤           |
| C 已有能力补 UI | U-10、U-11、U-12         | U-11 必须先补服务端并发守卫      |
| D 业务跳转     | U-13、U-14、U-16～U-18    | U-15 本轮明确暂缓           |
| E 性能       | U-20～U-29b             | 先测量，再处理真实热点           |
| F 质量/DX    | U-30～U-38              | 可穿插                   |


复核结论：


| 判断       | 项目                                      | 说明                                                       |
| -------- | --------------------------------------- | -------------------------------------------------------- |
| 应执行      | U-01～U-07、U-10～U-14、U-16～U-18           | 有明确权限、数据口径、并发、日常闭环或已批准退役依据；其中 U-11 必须先补服务端并发守卫，U-12 分批接入 |
| 本轮明确暂缓   | U-15、U-40                               | 2026-09-07 用户决定先不做；实施代理不得顺手处理                            |
| 合理但后置    | U-19～U-23、U-25～U-33、U-35～U-38、U-41～U-43 | 多数是体验、性能、维护性或运维增强；先测量或等待真实使用需求，不抢占正确性任务                  |
| 取消或不单独实施 | U-24、U-34                               | U-24 的 pipeline 随模块删除；U-34 读取静态 SVG 不违反业务 API 约束         |


---



## 1. 硬约束（违反即偏离）

权威顺序：用户当轮指示 > 本清单所选任务的验收 > 物理模型 > 系统架构 > `docs/superpowers/specs/2026-08-24-crm-design.md` > `对话精华.md`。

冻结且不得擅自改：

- 不新增/删除业务表、不改外键、不重命名冻结字段、不改枚举含义。
- 不改商机 / 合同 / 回款 / 设备 / 售后状态机。
- 金额整数分；`row_version` 乐观锁；`guardedAudit`。
- 模块权限 = 可看全公司；负责人只作归属。
- 全字段选填；签署闸门仅当已有产品明细时强制 `end_user`。
- 提醒仅站内；不上传合同文件；不做报价/库存/总账/审批。
- 已应用的 migration 不得改内容或重新编号。下一号从 **0016** 起。
- 前端：Element Plus、中文界面、手机侧栏抽屉、类型化 API client（页面不直接 `fetch` 业务 API）。

`DESIGN.md` 是视觉规范，不是业务 DESIGN。业务范围以 slice 任务包 + `对话精华.md` 为准。

---



## 2. 明确不做（不要当升级项实现）


| 主题                                                  | 依据                                                    |
| --------------------------------------------------- | ----------------------------------------------------- |
| 报价单/版本、库存、财务总账、审批流                                  | V1 冻结                                                 |
| 合同/招标文件上传、邮件/微信推送                                   | 用户冻结                                                  |
| Excel 业务导入、过保转机会、耗材周期                               | slice-06 记待办、本阶段不做                                    |
| 招标节点、预计下笔到款字段                                       | slice-06 P1，只记待办                                      |
| 恢复科研项目 / 采购需求表                                      | 已删，0009                                               |
| 恢复待补资料、8 阶段 Pipeline、商机金额预测                         | **2026-09-07 用户明确永久下线；按 U-05～U-07 删除死代码**             |
| 商机干系人 / 竞品 / 产品方案日常 UI                              | slice-06 保留 API、日常不露出                                 |
| 售后配件 / 费用完整 UI                                      | slice-06 明确不加回                                        |
| 完整商机健康度 H1（`current_blocker` 非空 → `health=blocked`） | 日常状态已占用 `current_blocker`；按 U-02 删除失效的阶段停滞能力，不重做健康度模型 |
| 客户 360 独立回款入口（U-15）                                 | 现有合同欠款信息已够用；2026-09-07 用户决定先不做                        |
| 通知人工 resolve 权限改造（U-40）                             | 2026-09-07 用户决定先不做，保留现状                               |
| 合并首页+通知+待办；撤销 `/payments` 菜单                        | slice-06 不采纳                                          |
| AI 写业务数据、客户门户、多租户                                   | 产品定位                                                  |
| 换组件库、深色模板、毛玻璃                                       | `DESIGN.md`                                           |
| 默认部署 Preview                                        | 仅用户明确要求                                               |


---



## 3. 已经做成，不要当缺口


| 能力                    | 现状                                                                                  |
| --------------------- | ----------------------------------------------------------------------------------- |
| 多条发货                  | `contract_shipment` + 合同详情多条 UI；逾期 cron 用 `MAX(shipped_at)`。`对话精华.md` 里「发货：后续实现」已过时 |
| 合同 ↔ 商机               | `contract_opportunity`；合同详情有关联；商机详情用 `listContracts({ opportunityId })` 拉列表并有「签合同」  |
| 售后多设备                 | `service_case_asset`，1–50 台                                                         |
| 合同质保更新同步设备            | `ContractService` 更新质保时 `UPDATE asset ... WHERE contract_item_id IN (...)`          |
| 合同/回款权限拆分             | migration 0015；合同列表/详情有字段开关                                                         |
| 实际合同额                 | migration 0014                                                                      |
| 全局搜索（机构/联系人/商机/合同/设备） | `AppLayout` + `GlobalSearchService`                                                 |
| 客户 360                | `Org360Panel` + `GET .../overview`                                                  |
| 归档中心列表                | 只读列表已上线；缺口是深链/恢复体验（U-17）                                                            |
| 首页 Vue Query          | 仅首页/未读数；列表页仍是 `onMounted`                                                           |


---



## 4. 任务清单

优先级：

- **P0**：权限/金额口径可能被旁路，或用户每天看到的数字是错的。
- **P1**：V1 已承诺或明显半成品，4 人日常会碰到。
- **P2**：性能、闭环跳转、补齐已有 API 的 UI。
- **P3**：重构、文档、可访问性、包体。

---



### A. 正确性 / 权限 / 误导



#### U-01 应收台账未做合同金额字段脱敏（P0）

- **类别：** 权限 / 安全
- **工作量：** S
- **设计变更：** 否（对齐 0015 已有字段权限）
- **Migration：** 否
- **业务决定（2026-09-07）：** 维持公司现有特殊权限规则。`payment` 查看权限**不自动包含**合同金额权限；本项按下述脱敏方案执行，不再扩大回款权限。
- **问题：** `GET /api/v1/contracts/receivables` 与 `/receivables/summary` 只要求 `payment` 查看，**没有**走 `redactContractData`。有回款权限、无「合同额」字段权限的账号，可在 `/payments` 看到 `amount_cents` / 未收额 / 汇总图。合同列表/详情已按 `canViewAmount` 隐藏。
- **证据：**
  - `api/src/modules/contract/contract.route.ts` 约 89–107：`paymentView` 后直接 `success(data)`。
  - 同文件列表/详情走 `visibleContract` / `redactContractData`。
  - `web/src/modules/contract/PaymentsLedgerPage.vue` 无 `canViewContractField('canViewAmount')`。
- **改法：**
  1. 应收列表/汇总复用合同详情的 `fieldAccess`，但应写适配应收 DTO 的专用 redactor；不要把形状不同的对象盲目传给 `redactContractData`。
  2. 无合同额权限时同时隐藏 `amountCents`、`outstandingCents`、签约额、基于合同额计算的百分比/状态等可反推出合同额的数据；`receivedTotalCents` 仍由 `payment` 权限控制并可保留。
  3. 搜索/排序不得用被脱敏字段做旁路（合同列表已有先例，照抄）。
- **验收：** 集成测试：仅 `payment` 查看、关闭 `canViewAmount` 时，receivables 响应不含合同额明文；有金额权限则完整。前端对应列不渲染。
- **测试：** 扩 `tests/integration/permissions.test.ts`（或合同权限套件）两条用例。
- **注意：** 回款模块本身就是看钱的。先保持「合同额」脱敏、「有效实收」仍给 payment 权限；若用户要求回款页也完全不看合同额，再收紧。

---



#### U-02 删除失效的阶段停滞能力，保留「缺少下一步」提醒（P0）

- **类别：** 功能 / 业务口径
- **工作量：** M
- **设计变更：** 否（落实已批准的 8 阶段看板下线，不重定义健康度）
- **问题：** 日常跟进状态写在 `opportunity.current_blocker`（跟进中/已报价/…）。`computeOpportunityHealth` 把任何非空 `current_blocker` 当成 `blocked`，stale SQL 还要求 blocker 为空。正常商机几乎永远进不了「停滞」。列表仍有「停滞商机」卡；cron `opportunity_stale` 仍按 **8 阶段** 阈值跑。
- **证据：**
  - `api/src/lib/opportunity-math.ts` 约 44–65。
  - `api/src/db/repositories/opportunity.repository.ts` 约 186–203；`dashboard.repository.ts` stale 同类条件。
  - `web/src/modules/opportunity/OpportunitiesPage.vue` 约 243–255。
  - `api/src/jobs/cron-dispatcher.ts` `runOpportunityStaleJob`。
  - `对话精华.md`：「明确不做商机健康度 H1」。
- **改法：**
  1. 列表和统计 DTO 去掉「停滞商机」卡、`health=stale/blocked/healthy` 筛选及对应 SQL；删除不再被调用的 `computeOpportunityHealth`。
  2. 停止创建 `opportunity_stale` 通知，并把历史未解决的停滞通知标记为已解决；历史记录保留可追溯。
  3. **保留** `opportunity_no_next_action`。将它从旧的 `opportunity_stale` job 中拆成语义清楚的独立 job；`job_run.job_name` 没有数据库 CHECK，无需 migration。
  4. 文案、手册和默认系统设置去掉阶段停滞阈值；若兼容期暂留设置键，必须标注废弃且不再读取。
- **禁止：** 把 `current_blocker` 改回「阻塞原因」，或另造一套健康度算法替代被删除能力。
- **验收：** 销售机会页和 API 不再出现 health/停滞能力；不会再创建阶段停滞通知；缺少下一步提醒仍正常、幂等且可自动解决。
- **测试：** 删除旧 health 断言；补「不生成停滞通知、仍生成并解决缺少下一步通知」回归。

---



#### U-03 北京时间口径不统一，售后日期筛选目前还会提交非法值（P1）

- **类别：** 功能 / 数据口径
- **工作量：** M
- **设计变更：** 否
- **问题：** 售后详情已用 `web/src/lib/service-schedule.ts`（API 存 UTC，界面北京时间），但列表日期筛选和服务端同日冲突判断仍不统一；其它页面也还在用浏览器本地时区、`Date.now()+8h` 或 UTC 日终。
- **证据：**
  - `web/src/modules/work/WorkbenchPage.vue` 130–142：逾期/今日用本地日历。
  - `web/src/modules/opportunity/OpportunitiesPage.vue` 303：`Date.now() + 8h` 再 `toISOString().slice(0,10)`。
  - `web/src/modules/service/ServiceCasesPage.vue` 188–189：`scheduledFrom` 直接提交 `YYYY-MM-DD`，不满足 `utcDateTimeSchema`；`scheduledTo` 拼 UTC 日终，也不是北京日终。
  - `api/src/modules/service/service-case.service.ts` `schedulingWarnings()`：用 UTC 日期切片判断「同日」，北京凌晨预约会落到前一天。
  - `web/src/modules/contract/ContractDetailPage.vue` 质保结束曾用 `toISOString().slice(0,10)`（实施时再搜确认是否仍在）。
- **改法：** 新增共享的北京时间工具（前后端可各有薄封装，但规则一致）：北京日历日、某日 `[startUtc,endUtc)`、比较、输入/展示。待办逾期、商机预计成交逾期、售后预约筛选与预约冲突、合同业务日期统一调用；禁止继续散落 `+ 8h`、浏览器本地日历或 `T23:59:59.999Z`。
- **验收：** 日期筛选不再 400；北京 00:30 / 23:30 的显示、筛选和同日预约警告一致；区间使用左闭右开，避免毫秒边界。
- **测试：** 纯函数单元 + 售后列表筛选/预约冲突集成测试。

---



#### U-04 客户 360 售后块误用设备权限（P1）

- **类别：** 业务关联 / 权限
- **工作量：** XS
- **设计变更：** 否
- **问题：** `serviceCasesBlock()` 在没有 **asset** 查看权限时返回 `forbidden`，有售后、无设备权限的人在客户地图看不到售后。
- **证据：** `api/src/modules/organization/organization-overview.service.ts` 约 242–246。
- **改法：** 改为 `canView(actor, 'service')`。查询仍 JOIN `service_case_asset`/`asset` 以定位机构，但不把 asset 模块当作整块开关。
- **验收：** 集成：仅 service 权限账号，overview.serviceCases 非 forbidden 且能返回属于该机构设备的工单。
- **测试：** 扩组织 overview 或权限测试。

---



#### U-05 直接删除「待补资料」模块（P1，已拍板）

- **类别：** 退役模块清理
- **工作量：** M
- **设计变更：** 已由用户 2026-09-07 明确批准永久下线
- **Migration：** 否；该模块是动态查询，没有自己的业务表
- **问题：** 运行入口虽已关闭，但页面、client、service、repository、共享 schema、工具函数、整组跳过测试和大量“以后恢复”注释仍在。该模块不再进入兼容或观察期，直接按删除范围清理。
- **证据：**
  - `docs/implementation/slice-06-unify-sales-opportunity-task-pack.md` 约 34、98–103、250–255。
  - `api/src/app.ts` 24–25、55；`api/src/modules/data-quality/data-quality.route.ts`。
  - `web/src/router/index.ts` 70–76；`tests/integration/slice05-data-quality.test.ts`。
- **删除范围：**
  1. 删除 `DataQualityPage.vue`、`web/src/api/data-quality.ts`、`api/src/modules/data-quality/`、`data-quality.repository.ts`、`data-quality-key.ts`、共享 schema 与桶导出。
  2. 删除停用路由注释、foundation 兼容注释、`describe.skip` 测试和 E2E 注释；其它测试若借用该 repository，改为直接验证所属业务规则。
  3. 在 slice-05、slice-06、用户验收指南和设计基线加“2026-09-07 已废弃”勘误，避免后续代理恢复。
  4. **不得删除** 各业务模块本身的输入校验、合同完整性检查、权限检查或数据库约束；删除的是集中式「待补资料」产品模块，不是数据正确性保护。
- **验收：** `rg` 不再命中运行时代码、共享导出、跳过测试或“恢复待补资料”提示；现有业务校验与通知回归仍绿。

---



#### U-06 删除 8 阶段看板模块（P1，已拍板）

- **类别：** 退役模块清理
- **决定（2026-09-07）：** **直接删除，不再保留死页面、专属读 API 或恢复入口。**
- **执行范围（无 migration）：** 删除 `OpportunitiesPipelinePage.vue`、`web/src/api/opportunity.ts` 的 `pipeline()`、`GET /opportunities/pipeline`、`GET /dashboard/pipeline`、对应 service/repository/client/schema/test，以及 U-02 的阶段停滞展示与计算。
- **必须保留：** 当前五档跟进状态、商机最终结果（进行中/成交/丢单/搁置等现有口径）和 `expected_close_date`；这些仍服务于日常跟进，不属于 8 阶段看板。
- **生产数据边界：** `opportunity.stage`、`win_probability`、`opportunity_stage_history` 已存在于生产 schema，且仍被部分写入/审计代码引用。删除模块不需要等待数据库重构；这些字段暂作兼容数据。物理删列/删表属于另一项设计变更，需数据盘点、回滚方案和新 migration（只增不改旧 migration）。
- **验收：** 用户可达 UI、前端 client 和公开只读 API 均无 8 阶段看板；主路径仍只展示五档跟进状态；全仓库不再为已删除看板做性能优化。

---



#### U-07 删除商机金额预测模块（P1，已拍板）

- **类别：** 退役模块清理
- **决定（2026-09-07）：** **直接删除，不保留隐藏接口或以后恢复的占位代码。**
- **现状：** `GET /dashboard/forecast` 按预计成交月和 `win_probability` 计算加权金额，但日常界面不维护概率，结果没有可信业务基础；前端也未使用。
- **删除范围：** 删除 forecast route、query schema、service/repository 算法、前端 client、专属测试和只为 forecast 服务的 helper。保留日常仍使用的 `expected_close_date`；`win_probability` 作为生产兼容字段按 U-06 处理。
- **其它 dashboard 接口：** `coverage/distribution/finance/service/my-work` 不属于本次删除决定；不主动接到首页，后续按真实使用需求单独评估。8 阶段的 `/dashboard/pipeline` 归 U-06 删除。
- **验收：** `/dashboard/forecast` 不再注册，前端无调用入口，测试矩阵明确返回 404；首页现有汇总不受影响。

---



### B. 已有后端、前端未接



#### U-10 设备调拨 UI（P1）

- **类别：** 功能
- **工作量：** S
- **设计变更：** 否（slice-4 已要求）
- **问题：** `POST /api/v1/assets/:id/transfer` 与 `transferAsset()` client 存在；`AssetDetailPage.vue` 只有交付/安装/验收，无调拨表单。列表已有「已调拨」标签。
- **证据：** `api/src/modules/asset/asset.route.ts` 约 217；`web/src/api/asset.ts` `transferAsset`；详情页无调用。
- **改法：** 详情增加「调拨」：目标安装机构、可选保管联系人、日期、可选备注；字段名与现有 `transferAssetRequestSchema` 的 `note` 对齐，不另造必填 `reason`。走现有 API、乐观锁、历史和审计；权限为 `asset` 编辑。已归档记录只读。是否禁止已退役设备调拨必须以服务端现有状态规则为准，不能只在前端新增业务限制。
- **验收：** 调拨后 lifecycle/安装机构/历史事件更新；无权限隐藏按钮。
- **测试：** 已有 transfer 集成则补 E2E 或页面级；否则扩 `slice04-asset`。

---



#### U-11 售后处理记录补齐并发守卫和 UI（P1）

- **类别：** 功能
- **工作量：** S
- **设计变更：** 否。不要做配件/费用 UI。
- **问题：** `createServiceAction` / `voidServiceAction` 已有 client，但无 Vue 写入口；详情只读 actions。更重要的是现有 action 写接口没有携带父工单 `rowVersion`，`createAction()` 在检查状态后直接 INSERT，和同时关闭/归档工单存在竞态；不能原样暴露到日常 UI。
- **改法：**
  1. 创建/作废请求带父工单 `rowVersion`，在同一 D1 batch 中用 `guardedAudit`（或等价条件守卫）保证工单仍是该版本且可编辑；成功后递增父工单版本并返回最新工单/actions。
  2. 详情增加「添加处理记录」：类型、时间、说明、结果、下一步；可选“同时建待办”复用已有 schema。录入错误可填写原因作废，不能物理删除。
  3. 状态机仍走现有 status/resolve/close 接口，不用 action 替代「标记完成」。已关闭、已取消、已归档只读。
- **验收：** 处理中工单能追加/作废记录并刷新进度；旧版本提交返回 409；与关闭并发时不能在终态之后插入处理记录或留下无审计写入。
- **测试：** 定向集成覆盖正常追加、作废、旧版本和关闭竞态；售后详情 E2E 一条。

---



#### U-12 实体详情统一时间线（P2）

- **类别：** 业务关联
- **工作量：** M
- **问题：** `GET /api/v1/timeline` 已实现；前端仅 `OrgActivityPanel.vue` 使用。联系人/商机/合同/设备/售后详情没有跨模块时间线。
- **额外权限坑：** `timeline.route.ts` 一律 `requireModule('work', 'view')`。无待办权限的客户地图用户无法加载机构动态（U-18）。
- **判断：** 能力方向合理，且旧切片承诺过统一时间线；但一次挂满五个详情页会重复现有设备 history、售后 actions，也会扩大巨页改动面。
- **改法：** 先做 U-18 权限，再抽只读 `EntityTimeline.vue`。第一批只接合同和商机（跨模块价值最高）；设备/售后先复用现有 history/actions，确认确有信息缺口再接；联系人最后评估。
- **验收：** 合同详情能看到签署/回款/发货类事件（在模块权限内）；无 work 权限时仍能看到有权限模块事件；同一事件不与页面现有记录重复展示。

---



### C. 业务跳转与闭环



#### U-13 待办只关联机构时无法跳转（P1）

- **类别：** 业务关联
- **工作量：** XS
- **证据：** `web/src/modules/work/WorkbenchPage.vue` `taskTarget` 约 524–528：只认 opportunity / serviceCase / contact。`task.organizationUnitId` 存在仍提示「该待办未关联业务对象」。`OrgTasksPanel.vue` 同类逻辑。
- **改法：** `if (task.organizationUnitId) return '/customer-map?id=' + task.organizationUnitId`。通知里的 task 跳转同样补齐（`NotificationsPage.vue` 目前只去 `/workbench?tab=tasks`）。
- **验收：** 仅挂机构的待办能进客户地图对应节点。

---



#### U-14 通知实体链过粗（P2）

- **类别：** 业务关联
- **工作量：** S
- **证据：** `NotificationsPage.vue` 46–61：`payment_installment` → `/payments`（无合同/期次）；`opportunity` → `null`；task 不带 id。
- **改法：**
  - 回款：`/contracts/:contractId` 锚到收款区，或 `/payments?q=合同号`。cron 里 `entity_id` 目前是 `MIN(installment id)`（`cron-dispatcher.ts` `ACTIVE_INSTALLMENT_ID_SQL`），UI 要用期次反查合同，不要假设就是合同 id。
  - 商机：`/opportunities/:id`。
  - 待办：`/workbench?taskId=`（工作台需读 query 并高亮）。
- **禁止：** 未获批不要改 `notification.entity_type` 枚举。

---



#### U-15 客户 360 增加独立回款入口（暂缓，不执行）

- **类别：** 业务关联
- **工作量：** S
- **决定（2026-09-07）：** 用户明确先不做；不得随其它客户 360 或回款任务顺手实现。
- **现状复核：** 这不是缺失验收项。`Org360Panel` 和地图检视器的合同块已经显示每份合同的「未收/已收清」，并能进合同详情，已满足 slice-06 的“合同与欠款”。缺少的只是直达独立应收台账的快捷入口。
- **建议：** 先不单独立项。只有用户实际需要从学校维度集中看应收时，再为 `/payments` 增加 `organizationUnitId` 过滤，并明确机构角色口径（甲方、实际使用者或二者）以及 U-01 的金额字段权限，避免重复计算/越权。
- **验收（若实施）：** 从机构 360 进入应收页后只出现口径内合同，汇总与台账一致且金额权限不泄漏。

---



#### U-16 合同详情回款 N+1（P2）

- **类别：** 性能 / 业务关联
- **工作量：** S
- **证据：** `ContractDetailPage.vue` `loadReceipts` 约 365–374：先 `listInstallments`，再对每个期次 `listReceipts`。后端 `PaymentService.listInstallments` 约 97–104 也对每个期次 `effectiveReceived()`。
- **改法：**
  1. `PaymentRepository.effectiveReceivedByInstallmentIds(ids)` 一次 GROUP BY（ledger 已有同类 SQL）。
  2. 新增 `GET /contracts/:id/receipts`（或 installments 响应内嵌 receipts），前端一次取齐。
- **验收：** 5 期合同详情网络面板只有 1 次回款相关请求；金额与现口径一致。
- **测试：** 合同闭环集成已有回款断言，补「多期 + 部分冲正」一条。

---



#### U-17 归档中心补精确深链（P2）

- **类别：** 功能
- **工作量：** S
- **现状复核：** 合同、商机、设备、售后详情的 `findById` 本来就不排除 `archived_at`，对应详情页也已有只读/恢复状态，因此“必须给所有详情增加 `includeArchived`，否则 404”这一判断不成立。
- **真实缺口：** 联系人用 `q=title` 可能命中同名人；待办/跟进只跳工作台首页，不能定位记录。
- **改法：** 联系人直接用现有 `contactId` + `includeArchived=1`；工作台增加 `taskId` / `activityId` query，自动切 tab、包含归档并高亮/打开对应行。其余实体沿用现有详情 URL。恢复仍在原模块，日期用北京时间格式化。
- **验收：** 同名联系人也能精确打开目标；归档待办/跟进能定位到具体记录；合同/设备/售后原有归档详情回归不退化。

---



#### U-18 时间线权限按事件模块而不是一律 work（P2）

- **类别：** 权限
- **工作量：** S
- **证据：** `api/src/modules/work/timeline.route.ts` 第 11 行。`TimelineService.events()` 内部已按 `account_permission.can_view` 过滤模块。
- **改法：** 路由改为 `requireAuth` + 按 `entityType` 要求对应模块（org→`customer_map`，contract→`contract`，…）。无 work 权限时 collectors 仍跳过 task/activity。与 2026-09-06 通知按目标模块收口同一思路。
- **验收：** 有客户地图、无 work 的账号能拉 org timeline（不含待办事件）。
- **测试：** 通知权限测试的同类账号夹具可复用。

---



#### U-19 合同 `hasOverdueInstallment` 恒为 false（P3）

- **类别：** 功能
- **证据：** `contract.service.ts` get() `derived.hasOverdueInstallment: false`，注释「refined in 3C ledger」。`contract-redaction.ts` 仍列出该字段。
- **复核结论：** 当前仅 API 类型和 redactor 引用，前端没有消费；不值得为未使用字段新增期次查询。
- **改法：** 删除该派生字段、API 类型和脱敏名单。若未来确有页面要展示逾期，再基于期次到期日 + `effectiveReceived` 作为一项完整功能实现。
- **工作量：** XS

---



### D. 性能

前提：当前 4 人、生产数据量不大。优先减 D1 往返，不要上缓存层或新表。

#### U-20 列表/详情按热点迁 Vue Query（P2，可分模块）

- **类别：** 性能
- **工作量：** L（建议每模块一次）
- **设计变更：** 否。架构 ADR-003 已定；`对话精华.md` 列为性能 P1。
- **现状：** `useQuery` 仅 `FoundationHomePage`、`HomeTodoPanel`、`HomeFeedPanel`、`AppLayout` 未读数。其余列表 `onMounted` + `watch` + 本地 `reload()`。无 `KeepAlive`（有意避免写后过期）。当前只有 4 人且数据量小，这属于体验/网络优化，不应压过正确性和半成品闭环。
- **改法（每个模块重复）：**
  1. `queryKey: ['contracts', filters]` 等。
  2. mutation 成功后 `invalidateQueries` 对应 key，**不要**只 `reload()`。
  3. `staleTime` 沿用 `main.ts` 30s，写后必须失效。
  4. 各 API wrapper 显式接收并向 `apiRequest` 传 `AbortSignal`；底层 client 已接受 `RequestInit`，不要另造请求层。
  5. **先不要**全局 KeepAlive，除非失效策略已覆盖创建/编辑/归档。
- **建议顺序：** 联系人 → 合同列表 → 商机 → 售后 → 设备 → 工作台。不要一次拆 `ContractDetailPage.vue`。
- **验收：** 合同列表 ↔ 详情往返第二次不重复打满列表 API（缓存未过期且无失效时）；新建合同返回列表能看到新行。

---



#### U-21 时间线内存分页（P3，有规模证据再做）

- **证据：** `timeline-collectors.ts` 每路 `LIMIT 200`；`timeline.service.ts` `events()` 合并最多 ~1200 行再在 JS 里 cursor 切片。360 只要 8 条也付全价。
- **改法：** 先用目标规模或生产脱敏统计测 `rows_read`、延迟和内存；确认超预算后再让每个 collector 带 cursor/keyset 下推。仅把固定 200 改小会造成跨来源全局排序漏项，不作为合格修复；SQL UNION 也不应在没有指标时先上复杂度。
- **风险：** 中。补 `tests/integration/slice05-timeline.test.ts` 翻页。

---



#### U-22 Cron 里逐行 `isActiveAccount`（P3）

- **证据：** `cron-dispatcher.ts` 质保/回款逾期/待办/停滞/预约，循环内多次 `isActiveAccount`。
- **改法：** 每个 job 开始 `SELECT id FROM account WHERE is_active=1` 进 `Set`。
- **工作量：** XS。

---



#### U-23 Cron `task_due` 全表 pending 扫描（P3，有查询计划证据再加索引）

- **证据：** `runTaskDueJob` 拉全部 pending，JS 里比日期。
- **改法：** SQL 使用预先计算好的上海日边界 UTC 区间过滤 `due_at`。先看 `EXPLAIN QUERY PLAN` 和目标规模耗时；只有证明现有索引不足时才新增 `(status, due_at)` migration，不能因为“可能快”就占用 0016。
- **工作量：** S。

---



#### U-24 已取消：不优化即将删除的 pipeline / 闲置干系人 API

- `pipeline()` 随 U-06 删除，不再为它做并行优化。
- 干系人日常 UI 明确不露出；没有真实调用或性能证据前不重构 `stakeholderWarnings()`。若未来恢复该能力，再单独评估一次 `IN (...)` 查询。

---



#### U-25 组织 overview 重复子树 CTE（P3）

- **证据：** `organization-overview.service.ts` 各 block 各自 `orgScopeIds()`。
- **改法：** overview() 算一次传入。
- **工作量：** XS。

---



#### U-26 全局搜索：权限查询串行 + 无售后/待办/序列号精确命中（P2）

- **证据：** `search.service.ts` `search()` 在 `Promise.all` 数组里对每个类型 `await canView`（从左到右串行 5 次权限再搜）。无 `service_case` / `task`。资产搜索是 `LIKE '%q%'`，未用 `serial_no_normalized` 精确匹配。
- **改法：** 一次拉齐账号 `can_view` 模块；序列号先 exact 再 fuzzy；按权限加售后工单号、待办标题。FTS 需要新表 → **设计变更，本项不做 FTS**。
- **工作量：** S。

---



#### U-27 Dashboard `permissions()` 多次模块查询（P3）

- **证据：** `dashboard.service.ts` 对 8 个模块 `canViewModule`。
- **改法：** `SELECT module, can_view FROM account_permission WHERE account_id=?` 一次。
- **工作量：** XS。

---



#### U-28 设备从合同批量生成逐条 INSERT 再 `get(id)`（P3）

- **证据：** `asset.service.ts` `generateFromContractItem` 约 657–701。
- **改法：** `db.batch` 插入；返回列表 DTO，不要每台完整 `get()`。签署路径同样检查。
- **工作量：** S。保持数量闸门与审计。

---



#### U-29 `@ruiding/shared` 桶导出把 Zod 打进前端（P3，先测量）

- **证据：** `shared/package.json` 只有 `"."`；`shared/src/index.ts` re-export 全部 schema。`web/vite.config.ts` 只拆 `vue-vendor` 与 `query`。`对话精华.md`：search chunk 约 112KB。
- **改法：** U-05～U-07 删除后重新测构建产物，再决定是否增加 `exports` 子路径并把页面导入改到 `/enums`、`/labels`。不要未经测量就强制把整个 `element-plus` 塞进一个 manual chunk；这可能只改变文件形状而不降低首屏传输/解析成本。
- **工作量：** M。验收要比较删除前后入口 chunk、懒加载 chunk、gzip 体积和首屏请求，不只看文件名。

---



#### U-29b MotionReveal 强制重排（P3，有 Trace 证据再做）

- **证据：** 约 24 页使用；`对话精华.md` ~39ms。`prefers-reduced-motion` 仍 `gsap.set`。
- **改法：** `prefers-reduced-motion` 时不初始化 GSAP；分页-only 的 `contentKey` 不要整页 fade。先用同一设备复测 Trace，确认约 39 ms 仍可稳定复现，避免为单次测量改 24 页。
- **工作量：** XS。

---



### E. 代码质量 / DX / 文档



#### U-30 拆 `ContractDetailPage.vue`（P3，随功能改动渐进拆）

- **复核时约 2787 行**：付款、产品、发货、质保、设备序列号、售后、多个 dialog。
- **改法：** `ContractPaymentsPanel.vue`、`ContractProductsPanel.vue`、`ContractShipmentsPanel.vue`、`useContractDetail.ts`。抽公共 `ProductPickerDialog`（列表新建与详情重复）。
- **风险：** 中。必须回归：草稿改明细金额、签署、登记到款、多条发货、完成检查。
- **测试：** `tests/integration/closed-loop.test.ts` + 合同 E2E。不要顺手改状态机。

同类巨页（复核时）：`WorkbenchPage.vue` ~1524、`ContractsPage.vue` ~1467、`OrganizationMapPage.vue` ~1337。不要为降行数一次性重写；优先在 U-10/U-11/U-16 等真实功能改动经过测试后渐进抽取。

---



#### U-31 待办创建表单星号与「全字段选填」不一致（P3）

- **证据：** `WorkbenchPage.vue` 971–1004 标题/截止/优先级带 `*`；`shared/src/schemas/work.ts` 创建均可空，服务端有默认。
- **改法：** 去掉三颗星，placeholder 写默认（未命名待办 / 当前时间 / 普通）。不要改后端变必填。
- **工作量：** XS。

---



#### U-32 有效实收 SQL 多处复制（P3）

- **证据：** `cron-dispatcher.ts` `EFFECTIVE_CONTRACT_RECEIVED_SQL`；`payment.repository.ts`；`organization-overview.service.ts`；`contract.repository.ts`。`data-quality.repository.ts` 中的一份会随 U-05 删除。
- **改法：** `api/src/lib/payment-sql.ts` 单源。行为必须与现口径字节级一致（排除 void / reversal）。
- **测试：** 回款冲正集成全绿。

---



#### U-33 `deleteCompetitor` 不碰商机乐观锁（P3）

- **证据：** `opportunity.service.ts` 1486–1510：DELETE + audit，无 `row_version`。日常 UI 不露出竞品，风险低。
- **改法：** 与 `patchCompetitor` 一样带父行版本。仅在有人调用该 API 时有意义。

---



#### U-34 不单独立项：HomeMapPanel 读取静态 SVG

- `HomeMapPanel.vue` 的 `fetch(chinaMapUrl)` 读取静态资源，不违反“业务 API 必须走类型化 client”。`prefetchChinaMap()` 只负责提前暖缓存，并不能替代实际读取。
- 若以后改地图加载，可让 prefetch helper 返回共享 Promise 以去重；当前没有功能、权限或性能收益，不值得单独提交。

---



#### U-35 全量 lint 被手册脚本挡住（P3）

- **证据：** `docs/user-manual/generate_manual.cjs` CommonJS `require/__dirname/process`；`eslint.config.js` 未 ignore。
- **改法：** 优先给 `docs/user-manual/*.cjs` 增加 Node/CommonJS ESLint override（`globals.node`），让脚本继续受 lint；只有确认它是生成物而非源文件时才 ignore。顺手修已有 unused import（若还在）。
- **验收：** `pnpm lint` 退出 0。

---



#### U-36 文档与测试口径漂移（P2）

必须改文档，避免后续 AI 按过时事实施工：


| 文件                                                           | 问题                                                   |
| ------------------------------------------------------------ | ---------------------------------------------------- |
| `README.md`                                                  | 仍写切片1、含科研项目与采购需求                                     |
| `docs/architecture/2026-08-24-physical-data-model.md`        | 仍列已删表                                                |
| `docs/superpowers/specs/2026-08-24-crm-design.md`            | 未反映 slice-06 / 0013–0015                             |
| `docs/implementation/reports/final-implementation-report.md` | 历史报告写 5C 通过，但模块后来下线；只加“已被 2026-09-07 决定取代”说明，不篡改当时结果 |
| `.context/ui-test-report.html`                               | 是 2026-09-01 的历史证据；保留原文，在顶部标注后续修复状态或由新报告引用，不改写旧结论    |
| `对话精华.md`                                                    | 「发货后续实现」过时（本轮更新记忆即可）                                 |


**处理原则：** README、架构、物理模型和当前业务设计必须准确反映现状；已完成的任务包/报告属于历史记录，只加醒目的 superseded/勘误说明。同步记录 U-05～U-07 的永久删除决定。不要为了对齐文档去改冻结 schema，不重编号旧 migration。

---



#### U-37 集成测试覆盖 `web/dist`（P3 / 操作）

- **证据：** `tests/integration/ensure-assets.ts` 会写 `web/dist/index.html`。不能与 E2E/生产 build 并行。
- **改法：** 集成用独立目录或临时文件；文档写清顺序：integration → 再 build/e2e/deploy。
- **工作量：** S。

---



#### U-38 权限变更后的前端状态刷新（P3，非服务端安全漏洞）

- **类别：** UX / 权限状态同步
- **现状复核：** `requireModule` 每次请求都查询最新 `account_permission`，所以降权立即在服务端生效；旧页面最多暂时显示已经不能执行的按钮，提交仍会 403。已发出的请求也无法靠撤会话追回。
- **建议：** 不默认踢掉目标账号全部会话。统一在业务请求遇到 403 时刷新 `/auth/me`，更新菜单与按钮；如果产品以后明确要求“改权限即强制重新登录”，再增加会话撤销策略。
- **工作量：** S。补“降权后服务端立即拒绝 + 前端权限刷新”回归。

---



### F. 安全 / 运维（高阶，无 exploit）



#### U-40 通知 resolve 权限改造（暂缓，不执行）

- **证据：** `notification.route.ts` 76–87：`requireModule('system','edit')`，`NotificationService.resolve` 不校验收件人。
- **决定（2026-09-07）：** 用户明确先不做，维持现状；实施代理不得借安全、通知或权限任务顺手改动该接口。
- **重启条件：** 用户重新确认人工处理通知的业务规则后，再决定是限制为收件人本人、保留管理员代处理，还是删除公开 route。

---



#### U-41 登录限流仅 IP（P3）

- **证据：** `LoginAttemptRepository.recentFailures` 按 `ip_hash`。注释写明不做用户名锁。
- **改法：** Cloudflare WAF / Turnstile（运维），或温和的 per-username 延迟。**不要**做账号永久锁定以免自阻断。需用户同意。

---



#### U-42 Cron 串行 + 失败不可见（P3）

- **证据：** `dispatchCronJobs` 按 `JOB_NAMES` 串行；失败打 console + `job_run`。
- **改法：** 管理端健康页展示最近 `job_run` 失败数。不要依赖外发 webhook（V1 无邮件）。Worker 单次 cron 内并行要注意 D1 写冲突。
- **工作量：** S。

---



#### U-43 国内延迟 / D1 区域（P2，运维）

- **现状：** `对话精华.md`：Preview/生产 D1 在 WNAM，读复制关。代码改不了 RTT。
- **复核结论：** 直接新建 APAC 库并迁生产不应是第一步。Cloudflare 当前支持给既有 D1 开启 [read replication](https://developers.cloudflare.com/d1/best-practices/read-replication/)，但应用必须使用 D1 Sessions API 才会读副本；[location hint](https://developers.cloudflare.com/d1/configuration/data-location/) 只在建库时提供，而且只是偏好、不是地域保证。
- **改法：** 先记录 `served_by_region` / `served_by_primary` 与真实国内 P95；再在 Preview 用 Sessions API + read replication 做读后写一致性和延迟 A/B。只有收益明确且写延迟仍不可接受时，才设计 APAC 新库迁移、停机/双写策略与回滚。
- **禁止：** 代理自行重建生产 D1。

---



## 5. 模块关联图（实施时别拆断）

```
机构 organization_unit
  ├─ 联系人 contact_affiliation
  ├─ 销售机会 opportunity.organization_unit_id
  │     └─ contract_opportunity ── 合同 contract
  │                                  ├─ contract_item ── 签署生成 asset 占位
  │                                  ├─ contract_shipment（多条，逾期用最新发货日+90天）
  │                                  ├─ payment_installment ── payment_receipt
  │                                  └─ 售后：经 asset 或 service_case_asset
  └─ 设备 installed/owner org
        └─ service_case_asset ── service_case ── service_action
```

改任一侧时，至少点开对侧：合同详情售后卡、商机「签合同」、设备序列号、回款登记、客户 360。

---



## 6. 测试与部署备忘

- 命令：`pnpm typecheck`；相关 `pnpm test` / `test:integration` / 定向 E2E；有 migration 则 `pnpm db:migrate:prod`；`pnpm deploy:prod` 或 `pnpm ship:prod`。
- **不要**并行跑 integration 与 E2E/生产 build（U-37）。
- 全量 `pnpm lint` 在 U-35 前可能失败，改过的文件做定向 ESLint。
- `pnpm audit --prod` 应干净；开发链 esbuild 中危已知，勿当生产漏洞修业务代码。
- 下一 migration 编号 **0016**。索引可以，新业务表必须先设计变更。

---



## 7. 建议实施顺序（2026-09-07 复核后）

已拍板且先做能避免继续维护死代码：

1. U-05 删除待补资料模块
2. U-06 + U-02 删除 8 阶段看板和失效停滞能力，保留缺少下一步提醒
3. U-07 删除金额预测模块

随后处理真实正确性与权限问题：

1. U-01 应收脱敏
2. U-03 时区与售后日期筛选
3. U-04 客户 360 售后权限

再补日常闭环：U-11（先并发守卫后 UI）→ U-10 → U-13/U-14 → U-16/U-18 → U-12。**U-15 与 U-40 本轮明确不执行**；U-20～U-30、U-38、U-41～U-43 不应抢在正确性和日常闭环之前，其中标注“有证据再做”的性能项必须先测量。