# 获客字段方案A：后续收集、上传与展示统一补齐

2026-11-04。用户选择Gemini对话4cc529c3-5603-43a4-9b93-cd475384485b的方案A，并明确只完善后续搜索和上传，不补查、改写或重传既有结果。

## 完成范围

列表改为阶段与事项、目标客户与地区、商机项目、匹配产品与核心指标、预算规模、时效六组。阶段用中文标签，标题下保留新发现/有变化和原文链接，产品下显示原文规格短摘，预算保留原文币种与项目/整包范围，发布时间和截止并列。未增加操作列、优先级算法或跟进状态。

详情补充采购人/项目/代理等角色明确的公开联系方式，以及中标/供货/渠道方、对应范围、成交总额和设备单价；各条信息保留证据编号，原文链接继续可查。没有收集到的内容显示待核，不从单位名称、推荐参数或总金额猜填。

## 调用链和最小改动

当前资源说明 → researchPack.instructions及阅读模板 → 共享schema自动生成的resultSchema → 共享skill及内置/本地JSON模板 → 本机实际研究 → 原上传接口 → 单一证据检查/独立读取检查/编号映射 → 候选合并与追加历史 → 列表及详情。

原缺口在收集与上传格式里：region、contacts、suppliers、keySpecs没有正式定义，页面也未显示已有预算/阶段/发布日期。此次在候选JSON增加上述四项可选字段，每项/每个联系人和供货方均有evidenceIds。contacts至少有工作电话或邮箱，该条件用可生成JSON Schema的联合结构定义，避免模板允许、上传又拒绝。预算仍在facts.budget；成交总额和单价分别在suppliers.awardAmount/unitPrice，scope描述对应包/设备和口径，不做金额换算或分摊。

后端evidenceFields集中列出全部有出处的信息，原始证据、独立重读和存储编号映射共用它，不另外放宽上传。规格正文可作为证据；若涉及技术表格必须真实读取，不伪称已读。金额沿用关键采购条件的表格/选项核实要求。后续没有再次取得某项信息时保留已核内容，明确同一联系人/供货范围时合并已知字段，实际内容变化计入changed，单纯补来源不冒充事实变化；既有历史保持追加。

删除当前“六列填写要求”，由一份candidateFieldsGuide同时生成下载包说明和共享skill参考。旧priority不再要求生成、展示或参与算法，旧格式仍可读取。保留冻结v2.4原方法、123产品和33组，不再手写维护一套新schema。无新依赖、数据库表、migration、认证方式、业务状态机或特殊上传放行分支。

## 技能、模板与边界

- 唯一共享技能：C:/Users/dev/.agents/skills/ruiding-daily-search；更新SKILL.md、references/crm-upload.md、references/crm_pack_template.json，保留完整资源包及原六批调度方式。
- 本地模板：D:/RD业务/获客资料/每日获客/CRM研究资料模板.json。由当前AcquisitionService离线生成，与内置模板逐字节一致，仍为123项产品/33组、无线上前态的空包。
- 完整技能备份：C:/Users/dev/.agents/skill-library-backups/2026-11-04-acquisition-plan-a。受影响源码和原本地模板备份：.context/acquisition-fields-plan-a-20261104。
- 未执行真实获客、补查旧记录、联系对方或上传真实业务数据。4MiB、500条工具记录、每条输入/输出64KiB等原限制不变。改格式不等于未来AI每轮都能找到公开信息，实际研究质量须由后续真实执行核验。

## 验证与发布

获客规则17项、接口18项通过，覆盖新增字段的真实接收、证据拒绝、独立重读、编号映射、下载前态、后续保留/更新及历史；完整类型检查、定向ESLint/格式、技能quick_validate和5客户端共享入口核对通过。依赖audit为0 high/critical、2项既有moderate，依赖未变。

浏览器使用虚构数据完成六列表头/字段、缺失数据、详情联系人及成交信息、原文链接不触发行详情、上传新JSON、下载新schema和空态检查，无页面错误。截图desktop.png/detail.png和ui-result.json位于上述.context目录，已看图；并非真实账号上传或原网页验收。

发布目标为静默Preview，沿用.6已发布副本的19条更新日志及通知状态；不采用主目录联合日志，不发布新日志文案。最终发布回执在output/acquisition-fields-plan-a-20261104/preview。

已静默发布Preview：业务版本2026-11-04.7，Worker `f1a7b23a-cbb9-4319-a918-6b99eb844ab8`，https://preview.crm.reading.trade/acquisition 。以.6冻结副本仅叠加本轮8个源码/测试/构建编号文件，发布前后702份文件指纹一致；原19条更新日志逐字节不变。冻结清单4项及pnpm ship:preview（完整类型检查、无待应用迁移、19条清单校验、构建、Wrangler发布）通过。未部署生产、未commit/push、未做发布后HTTP探测或真实研究/上传验收。
