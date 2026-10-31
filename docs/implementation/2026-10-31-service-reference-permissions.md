# 售后联系人与机构录入权限

日期：2026-10-31。用户明确要求保持原账号权限，在售后内允许下拉选择、新增联系人与机构。

## 根因与修改

原调用链：售后表单 → 通用 ContactPicker/快速新建弹窗/机构联想 → 客户管理接口 → customer_map:view/edit。工程师只有 service、asset 权限，故被拒绝；ContactPicker 还把错误显示为空候选。

新增四个 service-cases 下的基础资料接口，全部要求登录和 service:edit。查询仅返回选项所需的姓名、职称、机构路径和 ID，排除已归档资料，机构排除内部组织。查询数量固定限制，机构 ID、关键词使用共享 schema 校验。新增复用 ContactService/OrganizationService 原有校验、查重和事务审计；禁止指定他人负责人或创建内部组织。联系人机构关系沿用原有任职校验。

新建售后的两个来源、售后详情联系人修改，以及快速新建联系人的所属机构搜索均接入专用接口。原通用组件增加可传入的数据操作函数，其他模块保持原默认接口。联系人查询失败会提示错误，删除了静默显示空列表的旧处理。ContactService 的扩展返回字段补充准确类型，运行行为不变。

权限配置、客户管理接口、编辑/归档权限、表结构及状态机均未变，无 migration，无角色特判或页面来源标记。新增记录即时进入共用基础资料库；取消售后表单不会删除已保存的基础资料，沿用原快速新增行为。

## 验证与边界

- pnpm typecheck 通过。
- permissions.test.ts + slice04-service.test.ts：20 项通过；新增权限测试覆盖未登录、售后只读、完全无权限、仅售后/设备编辑账号，以及客户管理查询/创建/修改/归档仍拒绝；机构与联系人新增并回填 ID、机构内及全局候选查询、返回字段收敛、非法机构 ID 与内部组织创建拒绝、审计、无合同新设备与已有设备售后保存均覆盖。
- release-notes.test.ts：4 项通过；实际发布构建继续校验完整更新清单。
- 本次新增/修改后端、共享、组件及测试 ESLint 通过。ServiceCaseDetailPage.vue 原有 openCustomerEditor 未使用的 lint 错误保留，本轮未扩展修复；该文件只接入同一数据通路，没有整体格式化或无关重构。
- 尚未用真实工程师账号在浏览器中验收，不声称线上录单已验收。

业务版本：2026-10-31.3。pnpm ship:preview 退出 0，全工程 typecheck、迁移检查（No migrations to apply）、更新清单校验、构建及发布通过。Preview Worker：5c35299d-a566-472f-b6b1-1f5aa39a2781，https://preview.crm.reading.trade。回执：output/service-reference-preview-20261031.log。未发布生产、未提交或推送；未做部署后 HTTP 探测或真实账号写入验收。


## 同日补修：无合同联系人全局搜索（2026-10-31.4）

用户反馈其他功能已正常，唯独无合同模式联系人下拉列表为空或搜不到已有联系人。

代码和本地真实组件浏览器复现：ContactPicker 的 allowGlobal 原先只允许未选机构时启用输入；选客户后仍传 organizationUnitId，服务端遂只查询该机构及下级的在职联系人。模拟已有联系人未登记在所选机构下时，未选客户可选，选客户后候选为空。此为本地受控复现，不代表已核验用户某条真实联系人的任职数据。

最小修改：复用现有 allowGlobal 语义，为 true 时不发送机构及后代筛选参数。仅售后创建/详情使用 allowGlobal；商机入口默认 false，继续原有按机构筛选。删除该模式下错误附加的机构限制，不新增标记、补救查询或角色特判，不修改新增联系人的默认机构、后端权限、审计或业务数据。未处理不相关技术债。

本地 Python Playwright 驱动真实 Vue/Element Plus 的 ServiceCaseCreateDialog，接口为受控模拟：未选客户搜索并点击联系人成功；选择不关联该联系人的客户后，再搜索、点击联系人成功，请求不再带机构 ID。复现前观察到请求带 organizationUnitId=20 且候选为空；修复后有候选并可选中。材料：output/service-contact-check.py、output/service-contact-check.html、output/service-contact-check.png。脚本运行时创建临时页面并退出清理，不纳入应用交付。未连接线上写入。

本次组件及更新日志 ESLint、4 项更新日志单测通过。pnpm ship:preview 退出 0，全工程类型检查、迁移检查（无待应用迁移）、清单校验、构建及发布通过。Preview 业务版本 2026-10-31.4，Worker 92c3531d-8ea9-4850-8ac7-d7d0dce80a72，https://preview.crm.reading.trade。回执 output/service-global-contact-preview-20261031.log。未发布生产、未 commit/push、未进行部署后 HTTP 探测或线上真实账号写入；上节 .3 的接口/权限集成验证继续保留为历史证据。


## 同日调整：新建售后必填资料（2026-10-31.5）

用户明确要求：已有合同联系人必填；无合同客户与联系人必填。当前新建弹窗的“选择合同或已有设备”统一要求联系人，无合同新设备同时要求客户。

- 共享 createServiceCaseRequestSchema 将 reportedByContactId 改为有效正整数必填，newServiceDeviceSchema 将 customerOrganizationUnitId 改为有效正整数必填，给出“请选择联系人/客户”的中文提示。服务端 route 使用同一 schema 校验请求后再创建；前端弹窗在提交前解析同一 schema，不复制一套必填计算。原设备/型号选择检查保留。
- 表单客户/联系人显示必填标记，删除“选填”和可以清空不填的提示。仅输入名称不生成 ID，因此同样无法提交；从下拉选择或新建成功后选用才可提交。
- 删除本售后新设备分支客户为空时跳过校验和回落默认组织的旧路径，直接校验所选客户并传入设备建档服务。通用设备建档的默认规则不动。未新增特殊分支、角色、字段、迁移或状态机。
- 历史记录与 PATCH 详情修改保持原行为，不批量补数据；关联复发沿用原内部创建流程，本轮不扩展其界面或历史规则。此前无合同“客户选填”的用户决定已由本轮必填要求取代。

验证：全工程 typecheck 通过；7 项必填规则单测与4项更新清单单测通过；相关7文件集成75项分批通过，包含缺失/null/0的联系人、客户请求拒绝及失败无额外设备写入断言。原相关测试 fixture 显式补联系人，不通过隐式默认注入绕过新规则。本次源码、组件与新增测试 ESLint 通过；slice04-asset.test.ts 既有744行 prefer-const 报错未扩展修复。未运行全仓库测试或全部 E2E。

本地 Python Playwright 实际组件验证（受控模拟API）：已有设备未选联系人不发请求、选择后可提交；无合同未选客户、未选联系人、仅键入名称均不发创建请求；完整选择后提交包含正确客户与联系人ID。output/service-required-fields-check.py；临时应用页面退出自动清理。不是线上真实账号写入验收。

Preview 业务版本2026-10-31.5；发布流程全工程typecheck、迁移检查（无待应用迁移）、更新清单校验与构建通过。Wrangler已回执上传及部署成功，Worker c699b403-058c-4838-89e2-4ba931c84ef9，https://preview.crm.reading.trade。证据 output/service-required-fields-preview-20261031.log。未发布生产、未commit/push、未做部署后HTTP探测或线上真实账号写入验收。


## 生产统一发布：单条更新（2026-10-31.6）

用户当轮明确要求发布生产，日志只更新一次。Wrangler发布前核验生产最新Worker仍为09be93fd-6c1e-45f4-8bea-1e4ac7aba27b，对应此前已保存的2026-10-31.2生产副本。

本次以当前售后完整源码建立独立冻结发布副本 output/service-production-release-20261031/release。生产更新清单保留此前13个历史发布原样内容，仅追加2026-10-31.6一个版本、一个条目“售后客户与联系人录入优化”，汇总售后内选择/新增、全局联系人搜索和新建必填规则，明确售后编辑权限。Preview独有的2026-10-31.1、.3、.4、.5不带入生产，不改写这些Preview已发布记录。提醒复用按版本已读机制，不额外写通知记录；生产现有历史日志与已读数据不变。

离线锁定依赖安装、全工程pnpm typecheck、更新清单4项单测、清单校验与构建通过；相对此前生产副本无migration差异，未执行数据库迁移。pnpm deploy:prod --profile ruiding-crm退出0，生产Worker 57e62631-5928-4850-878b-1adcf8efaf0d，https://reading.trade。发布前后主目录应用文件与冻结副本指纹一致，冻结副本仅更新日志清单与主目录有意不同。

回执 output/service-production-release-20261031/production-deploy.log；主目录/生产副本指纹分别source-manifest.json、release-manifest.json，最终生产条目快照production-notes.json。主目录追加.6及构建编号但保留Preview历史；后续生产发布应沿用此次生产清单边界，不直接把主目录Preview独有条目重新带入生产。

未重新部署Preview、未commit/push，未做部署后HTTP探测或真实账号写入验收。保留其他本地记忆、经营资料等改动。


## 同日按用户要求撤回生产更新展示

用户明确要求撤回刚发布.6的更新弹窗及历史列表展示，保留功能；今后日志须先审核文案。本次未新增或改发替代日志。

以刚发布的生产冻结副本建立 output/service-release-withdrawal-20261031/release，仅从生产发布清单移除2026-10-31.6，原13条历史完全一致。更新弹窗与历史列表同源，因此两处同时撤下；已读表不改、业务代码及构建编号2026-10-31.6不变，不新增业务版本或通知。主目录同步移除.6，避免以后误带回；保留Preview历史且未重新部署Preview。旧发布副本和回执保留作为历史。

全工程typecheck、清单4项单测、清单校验、构建与pnpm deploy:prod --profile ruiding-crm通过（退出0）；前端无需上传新资产，无migration或数据库写入。生产Worker d2fba13b-05b7-4e19-97bf-f954c384117d，https://reading.trade。回执 output/service-release-withdrawal-20261031/production-deploy.log；release-manifest.json及production-notes.json记录本次生产基准，发布后指纹与精确移除范围已核验。

未做部署后HTTP探测或真实账号验收；已打开的旧弹窗需刷新页面才能重新读取清单。根目录AGENTS.md及memory/project-context.md已保存先审后发要求。未commit/push。


## 用户审定文案发布（2026-10-31.7）

用户批注完整标题与正文“采纳，去发布”。按审核通过的原文发布“售后客户与联系人录入优化”，正文逐字保留两段内容。采用新编号2026-10-31.7，原已撤回.6不恢复、不复用，生产此前13条历史原样保留，仅新增一个版本和一个条目，沿用现有已读机制。主目录同步新增.7及构建号；Preview未重新部署。

发布副本基于刚撤回后的生产冻结副本，只有发布清单和build-info两文件变化，无业务代码或migration差异。已通过运行时清单核对：approved-note.json与实际导入条目一致、旧历史完全一致、单条新增、已撤回及Preview独有记录缺席、构建号匹配。

全工程typecheck、清单4项单测、清单校验和构建通过；pnpm deploy:prod --profile ruiding-crm退出0。生产Worker ded520fe-e77d-4877-b81c-10b04c7db218，https://reading.trade，业务版本2026-10-31.7。发布前后冻结源码指纹一致；无数据库迁移/业务数据修改，未commit/push、未做部署后HTTP探测或真实账号验收。

当前生产副本/清单：output/service-approved-log-production-20261031/release/api/src/modules/system/release-notes.data.ts；文案快照approved-note.json、production-notes.json；回执production-deploy.log；指纹release-manifest.json。后续生产以该副本为历史基准，继续排除Preview独有.1/.3/.4/.5与已撤回.6；新增或修改文案仍须先给用户审核。
