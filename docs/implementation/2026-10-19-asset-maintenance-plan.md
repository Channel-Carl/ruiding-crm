# 可选设备维护计划与复购跟进

日期：2026-10-19。依据：用户本会话逐项确认功能、起算规则及收件人，随后授权实施并部署 Preview。

同日后续扩展：用户已追加授权 [产品型号统一维护配置与设备带入](2026-10-19-product-maintenance-config.md)，已部署 Preview；下文“首版不自动套用产品模板”描述保留为首版历史边界，最新范围以后续扩展为准。

## 业务边界

- 入口为设备详情“维护计划”；一台设备可添加多个耗材更换/校准项目，不自动套用产品模板。
- 整项功能可不用；周期、跟进、关联商机/售后均选填，不进入合同、设备、发货或售后的前置校验。
- 各项计划统一用设备现有 `warranty_start_date` 起算，周期为整数月，复用质保月份算法（月末夹取）。周期或起始日缺失可保存，不提醒。
- 第 N 轮计划日期 = 质保起始日 + 周期 × N；实际完成日期只记录事实，主动确认完成才将轮次加一。逾期不自动跳过，已读/已联系不续期。
- 提前 30 天提醒，并保留未完成逾期项目。收件人为当前有效合同负责人及启用的管理员；非管理员必须有 asset 查看权限。无合同的设备仍可配置，提醒管理员。
- 暂缓可填写恢复日期，未填则等手动恢复；无需服务或关闭提醒均暂停。同一接收人/同一计划/同一起点周期轮次仅保留一条通知，恢复时保留已读状态。
- 不新增延保，原保修到期提醒维持原规则。

## 结构与调用链

在用户授权的多项目维护能力范围内增加独立 `asset_maintenance_plan`，不重命名/删除既有冻结字段，不改变既有业务状态机。完整列定义见新增 migration `0035_asset_maintenance_plan.sql` 及 `api/src/db/schema/asset-maintenance.ts`：

- `asset_id` 关联设备；`title/kind/interval_months/enabled` 定义可选计划。
- `completed_cycles/last_completed_date` 记录已完成轮次，截止日期派生而非存储，不建立另一份质保日期。
- `followup_status/followup_note/deferred_until` 是本功能跟进记录；`opportunity_id/service_case_id` 可选关联已有业务。完成时旧关联保留在操作审计，新轮次从未跟进开始。
- `row_version`、创建/更新时间和归档时间保留并发及追溯边界。归档不物理删除。
- 维护计划编辑通过 asset/edit；归档通过 asset/archive；读取通过 asset/view。关联其他模块受其查看权限约束，售后必须真实包含当前设备。
- route → shared validator → AssetMaintenanceService → AssetMaintenanceRepository → D1。业务写入与审计、旧提醒解除在同一受版本及父设备状态保护的 batch 内提交。
- 每日既有 Cron 调度新增 `maintenance_due` job；通知也新增 `maintenance_due`，权限统一归 asset。原枚举值语义保持。
- notification 是无入向 FK 的叶表，迁移仅为扩展 CHECK 重建它，保留全部列、ID、自增序列、已读/解除状态和索引；不改旧迁移。

## 验收及已知边界

验收覆盖：选填/缺日期、多项目分页、共享月末算法、起始日期修改后自动派生、手动完成及重试、防越权、关联有效性、原子审计与并发冲突、管理员和合同负责人去重提醒、暂停恢复及已读状态、权限撤销及退役后解除。

全局到期清单和 Cron 每批最多读取 200 项，用同一日历函数派生日期。当前采用有界扫描，列表只保留当前页数据；随计划总量增长会增加查询成本，后续应基于实测决定是否增加索引化投影。首版不自动生成商机/售后，不自动联系客户，不改设备的通用 `next_service_due_date`。

## 发布记录

- 用户授权实施并部署 Preview；源码保留在主工作区，未提交、未推送、未部署生产。
- 隔离发布工作区：`C:/Users/dev/.codex/worktrees/asset-maintenance-preview/CRM系统`，基于 `458d27d`。只带入本功能和本轮开始前已在 Preview 交付的联查/操作记录增量，排除同时在共享工作区开发的利润贡献功能；共享主工作区的其他改动完整保留。共享工作区利润接口有一处等价的 `buildQuery({ ...filters })` 类型修正，未随本次发布。
- 发布副本 `pnpm typecheck` 通过；5 个相关集成文件 38 项、日期/枚举 15 项单测全部通过；本功能定向 ESLint 和 diff 空白检查通过。没有运行全量业务测试。
- 桌面浏览器使用隔离本地真实 API 和虚构设备，验证周期留空保存、补填周期、记录跟进、确认完成后从第 1 轮进入第 2 轮、添加独立校准项目以及全局到期清单。质保起始 `2026-04-19`，6 个月计划 `2026-10-19`，确认完成后下一轮 `2027-04-19`。截图 `output/playwright/maintenance-editor.png`、`maintenance-plans-desktop.png`、`maintenance-due-desktop.png` 已查看。初次本地迁移命令应用完成但未退出，使用同一隔离数据库目录直接启动 Wrangler 完成 UI 验收；用户继续后原浏览器已关闭，未把最后一次重新截图尝试计为成功。
- Preview 通知备份：`output/backups/maintenance-preview-notifications-20261019.json`，含完整 30 条通知、DDL/索引和自增序列，20447 字节，SHA256 `d5bf7c72c98a868431dcfc05bafcaacb1f6645291dab37a32edacac7f287f518`。首次 CLI SQL 导出未生成文件，不作为有效备份；此 JSON 已解析校验。备份包含业务数据，位于 Git 忽略目录，不提交。
- 从发布副本执行 `pnpm ship:preview`，外层退出 0；`0035_asset_maintenance_plan.sql` 成功应用到 `ruiding-crm-preview` / `11111111-1111-4111-8111-111111111111`。发布 Worker **`4104c813-53f0-447a-9505-651ea1a7a053`**，https://preview.crm.reading.trade ，定时触发 `0 23 * * *`（北京时间每日 07:00）。日志 `output/maintenance-ship-preview.log`。
- 迁移后远端读回：30 条旧通知逐字段完全一致，自增序列仍 668（最大存量 ID 372），外键检查 0 项，新维护计划数 0；没有为旧设备自动建计划。证据 `output/maintenance-preview-after.json`。
- 发布后健康接口返回 `status=ok/database=reachable`；线上维护计划 JS 文件 `AssetMaintenancePlans-C_duJNr7.js` 与发布产物 SHA256 一致：`A27AA7410A0C0B64C3504BEEC4DACC6A64810AEB0F2807E1A0CD1A5A493F362C`。发布前后 44 个发布副本文件哈希不变，清单 `output/maintenance-release-source-manifest.json`。健康/静态文件验证不等于已登录线上业务 E2E，未主动触发远端 Cron 或新增远端业务数据。

## 既有依赖告警

本次无依赖或锁文件变更。原生 `pnpm audit` 报告 23 条告警（11 high、9 moderate、3 low），原始结果 `output/maintenance-dependency-audit.json`。高危入口审查：当前为 Vue SPA，未使用 SSR；未配置不可信图像转换、BalancedPool 自定义 TLS 回调；本轮浏览器和 Worker 调试仅连接回环地址，没有对不可信 WebSocket 服务器发起连接。构建 source map、lint glob 来自本地受信源码/配置，未接受业务输入。上述告警不代表维护功能本身存在已复现漏洞，也未擅自进行整套依赖升级；依赖治理保留为后续事项，建议 2026-10-26 复查。
