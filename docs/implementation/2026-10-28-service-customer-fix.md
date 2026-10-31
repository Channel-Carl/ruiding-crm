# 无合同售后客户显示与补录

日期：2026-10-28。用户授权：核对生产问题，确认后修复并发布 Preview/生产；随后说明三条售后的真实客户不清楚，要求留入口由同事次日补录。

## 核查与根因

- 通过 Wrangler 只读查询生产，`SV261028001/002/003` 对应设备 `447/448/449`；三台均为 `customer_reported`、无合同、所属和安装机构均为 ID 1。未更改这些记录，无法从现存数据断定当时是否点选过客户。
- 创建链路：`ServiceCaseCreateDialog → service-case route/schema → ServiceCaseService.create → AssetService.create`，已点选的客户会传入设备的所属/安装机构，现有 Element Plus 点选事件顺序不会在选中后清空 ID。
- 读取链路：`ServiceCaseRepository.assetContexts → toPublicServiceCase → ServiceCasesPage/ServiceCaseDetailPage` 只提供合同客户，列表 `partySummary` 只汇总合同甲方/使用者；无合同设备即便有关联客户仍显示“未填写”，详情也未显示客户。
- 名称输入但未点选时，前端客户 ID 为空，旧表单会按“未填客户”继续提交。保留用户已批准的客户选填及默认机构规则，新增明确点选提示。

## 修改与边界

- 设备上下文 DTO 提供 `customerOrganizationUnitId/customerName`（来自安装机构）；无合同设备的客户显示、售后列表关键词搜索、已有设备候选搜索使用这份设备客户。合同继续采用合同客户快照，未伪造合同。
- 详情“关联设备与合同 → 无合同设备”下显示客户和“补录/修改客户”；保存调用现有 `PATCH /assets/:id`，同步更正所属/安装机构。需要原有售后编辑和设备编辑权限，保留设备版本、归档守卫、同事务审计。
- `patchAssetRequestSchema` 和 `AssetService.patch` 接受所属机构更正；合同设备拒绝此项。指定机构必须存在且未归档。没有新接口、业务表、迁移、权限模块或状态机。
- 删除列表仅从合同取得客户的旧汇总方式；没有叠加猜测客户、按 ID 1 特判或吞错回退。新增的业务判断仅为未点选客户提示、合同设备禁止所属客户更正、目标客户有效性验证。
- 沿用既有客户未填时自动关联默认机构的规则，未从旧记录猜测真实客户；这仍是后续录入核对事项。未修改任务创建时的机构快照或扩展为通用客户重归属功能。

## 首阶段验证（后续整合发布见末节）

- 生产基线发布副本：`output/service-customer-fix-20261028/release/`；26 项售后/设备集成测试、9 项更新日志/日期单测、类型检查和定向 ESLint/Prettier 通过。
- 桌面 4F-2C 通过：未点选提示、点选创建、详情客户显示、补录同步、按补录客户检索列表；初次失败是测试点击提交后未重新展开客户候选，修正测试后通过，未据此更改业务逻辑。
- 版本/审计回归检查：匿名写入拒绝、过期版本拒绝且值不被覆盖、无效客户拒绝、所属/安装机构和审计前后值一致、合同设备保护。
- Preview 组合副本：`output/service-customer-fix-20261028/preview-release/`，保留另一会话安全维护的依赖及 `2026-10-28.1` 说明，追加本次 `2026-10-28.2`。生产副本保留原生产依赖，不借本次售后授权带入另一个仅授权 Preview 的依赖升级。
- 本次使用安全加固技能核对输入校验、权限、审计和发布依赖公告。生产基线 `pnpm audit --prod` 有 2 high/1 moderate 版本命中；源码无 Vue SSR、无 Hono `serveStatic`，无不可信 indexed sourcemap 输入路径，本修复不增加这些路径。既有依赖维护在另一会话完成并仅发布 Preview，本轮生产保留原版本；建议维护在获得生产授权时跟进，复核日期 2026-11-04。依据：[source-map-js](https://github.com/advisories/GHSA-68fv-2mgg-jv7q)、[Vue SSR](https://github.com/advisories/GHSA-g2v6-rqmx-r4w6)、[Hono](https://github.com/advisories/GHSA-5r4p-p66f-jhc7)。Preview 组合依赖公告检查为 0。

## 发布回执

首阶段 Preview `2026-10-28.2`：`80fcbbfc-9842-452e-83a6-1a156cbd4752`；生产 `2026-10-28.2`：`b6b199a4-7c74-48fd-8487-a904f3b12d74`。生产命令在对话被中断后继续完成，后续通过部署元数据确认100%生效。本阶段只含售后修复，以下整合发布已取代该生产版本。

## 用户追加授权后的统一发布（当前）

用户随后明确要求“把另一个对话的更新内容整合一下，然后也一起部署到preview和生产环境”，因此此前安全维护仅限 Preview 的生产边界已被本轮授权取代。

- 统一源码为 `output/service-customer-fix-20261028/preview-release/`。与安全会话冻结清单逐项核对其余业务源码、依赖及锁文件，并与主目录13项售后文件核对一致；保留安全升级和本次售后显示/搜索/客户补录。所有源文件发布前后指纹一致，见 `union-source-manifest.json`、`union-receipt.json`。
- 构建编号统一 `2026-10-28.3`；已有安全维护 `.1`、客户显示/补录 `.2` 的标题、正文、权限和编号原样保留，不为本次组合重复制造更新通知。
- 组合副本26项售后/设备集成、9项单测、桌面4F-2C通过；两环境发布前类型检查、更新清单校验、构建通过。组合全依赖原生公告检查0条，前节生产旧依赖待维护已随本轮生产发布解除。另一会话282单测及93关键集成是独立验证证据，不与本次相加为全量覆盖。
- Preview：`pnpm ship:preview` 退出0，无待应用迁移；Worker `a1c4b714-fd2d-43a8-a457-e809a6497f2e`，https://preview.crm.reading.trade 。
- 生产：同一冻结源码 `pnpm typecheck` 后 `pnpm deploy:prod` 退出0；Worker `cc11dcec-aefd-4626-8cf8-e361c57f3ac1`，https://reading.trade 。本次无新迁移，未更改生产业务数据。
- 同事入口：售后中心 → 对应售后详情 → 关联设备与合同 → 无合同设备 → **补录/修改客户**。需要售后和设备编辑权限，核实后逐台保存。三条旧记录实际客户未知，未猜测填入。
- 安全维护细节见 [安全更新交付](../security/2026-10-28-security-update-delivery.md)。未提交/推送，未做部署后HTTP探测，也未把本地验证称作生产真实账号验收。
