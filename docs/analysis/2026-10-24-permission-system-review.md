# 新增模块与经营分析权限核查

后续状态：2026-10-24 用户已采纳小范围补齐方案，明确要求修改后部署 Preview 和生产。下文保留修复前证据，实施及发布状态见 [修复记录](../implementation/2026-10-24-analysis-permission-fix.md)。

日期：2026-10-24。范围：`D:/RD业务/CRM系统` 当前工作区（分支 `codex/performance-optimization`，含既有未提交改动）。依据当前源码、现行切片说明、权限设计和本地隔离虚构数据观察。未核验线上部署版本、真实账号授权或实际业务数据。

## 结论

需要一次小范围补齐：先修复采购成本分析、成交价格分析的服务端授权缺口，再让账号设置准确说明经营分析覆盖范围。现有按账号授予模块查看/编辑/归档、合同敏感字段、管理员权限的机制可以继续使用。

公司的现行公司共享范围保持，不引入部门、负责人数据隔离、角色继承或审批。是否为 RFM、价格分析、贡献分析分别增加独立查看开关，属于业务授权粒度选择；目前没有新的用户决定要求拆分，不能把本报告当成已批准的权限模型变更。

## 当前实际控制关系

| 功能 | 服务端现行门槛 | 本轮判断 |
| --- | --- | --- |
| RFM 客户分析 | 合同查看 + 合同金额；买方视角另需买方字段权限 | 复用合同权限，无法单独开关 RFM；已检查的接口门槛完整 |
| 销售成交价格分析 | 合同查看 + 合同金额 | 缺买方字段检查；默认最终用户查询还能回退买方 |
| 采购成本分析 | 登录 | 缺采购模块查看检查，返回供应商和采购金额 |
| 月度利润 | `monthly_profit:view`；月费用维护需 `edit` | 明确独立完整报表授权，按现行设计允许含成本/实际额/客户信息，不依赖合同或采购查看权 |
| 品牌与单品贡献 | `monthly_profit:view`；库存、售后统计分别受 `inventory:view`、`service:view` 控制 | 与月度利润共用授权，无法单独开关两页；这是既有明确实施范围 |
| 首页 | `dashboard:view` + 各指标对应模块/合同字段门槛 | 当前代码已在后台按来源权限裁剪，本轮未发现需整体替换权限机制的依据 |
| 客户脱敏导出 | 登录后按所选业务模块及合同字段权限检查 | 本轮静态核查见范围与字段检查；此前允许普通员工按已有权限导出的决定保持，不新增管理员限制 |

源码入口：`shared/src/enums/modules.ts`、`api/src/middleware/session.ts`、`api/src/modules/system/account.service.ts`、`web/src/stores/navigation-layout.ts`、`web/src/router/index.ts` 及上述功能的 route/service。

## 必须先修的两处问题

### 1. 采购成本分析跳过采购查看权

- 调用链：`GET /api/v1/procurement-cost-analysis` → `ProcurementPricingAnalysisService.getProcurementCostAnalysis` → `ProcurementPricingAnalysisRepository.analyze` → 采购单/供应商/采购明细。
- 根因：`api/src/modules/catalog/procurement-pricing-analysis.route.ts:13` 只有 `requireAuth`，service/repository 不接收调用者，也没有后续授权检查。仓库直接返回供应商名称、原币价格、汇率和含杂费成本。
- 本地复现：正常登录、所有模块均无权限的普通账号访问 `/purchase-orders` 返回 403；访问成本分析返回 200，能读到虚构供应商名称和采购单价 50,000 分。菜单隐藏不能阻止直接调用 API。
- 最小建议：复用现有 `requireModule('procurement', 'view')`。价格分析页面应按各自权限显示销售/采购两个页签；菜单及页面入口在至少一个页签可用时开放，解决当前“采购分析入口依赖合同权限”的相反阻塞。不能只隐藏页签或限制详情跳转。
- 历史核对：2026-09-13 简化计划已删除独立 `supply_cost` 模块，当前共享枚举也已删除。这里补回的是采购模块边界，不恢复已取消的独立成本体系。旧架构正文仍有 `supply_cost` 历史措辞，后续修复时应同步注明现行规则，不能照旧文档直接重建该权限。

### 2. 成交价格分析绕过买方字段权限

- 调用链：`GET /api/v1/pricing-analysis` → `PricingAnalysisService.getPricingAnalysis` → `PricingAnalysisRepository.analyze` → `targetPartyCteSql` → `contract_party`。
- 根因：路由只检查合同查看及金额。`api/src/db/repositories/pricing-analysis.repository.ts:84` 允许最终用户查询同时选买方；后续返回 `tp.name_snapshot`，没有买方字段过滤，名称还参与搜索、散点和明细。
- 本地复现：普通账号有合同和合同金额查看权、买方字段为关闭。原合同详情隐藏买方，RFM 的买方视角返回 403；成交价格的 `customerRole=buyer` 却返回 200 和买方名称。只有买方、没有最终用户的合同在默认查询中也返回买方名称。
- 最小建议：先解析角色并沿用 `loadContractFieldAccess` 的买方检查；买方视角无权限返回 403。最终用户视角在取数时排除无权读取的买方，覆盖默认回退、搜索、统计、图表和明细。不能仅限制显式 `customerRole=buyer`，也不能只在页面隐藏切换按钮。是否全局取消已有回退规则需单独核对业务口径，本轮不擅改。

## 权限设置需要说清楚的内容

- 当前权限枚举共 14 项，账号界面没有独立的 RFM、价格分析、贡献分析项；“经营分析”只是菜单分组。
- `web/src/modules/system/AccountsPage.vue:371` 仍仅说明“月度利润”，实际该开关还开放品牌与单品贡献。建议在既有设置中清楚说明覆盖两页，以及可读取完整经营金额；编辑仅表示维护月费用，库存/售后明细仍按各模块检查。
- RFM 与成交价格跟随合同及金额权限，先把依赖说明清楚。若以后明确需要“看合同但不看 RFM”或“只看贡献不看月度利润”，再在现有权限表中增加相应查看项，沿用默认拒绝、服务端检查、权限审计和现有数据约束；不为只读页面增加无业务含义的编辑/归档功能。
- 完整月报独立授权已在 `docs/implementation/2026-10-09-monthly-profit-permissions.md` 明确，贡献页复用月报权限已在 `docs/implementation/2026-10-19-profit-contribution.md` 明确。本轮不把这两个已批准范围误报为越权，也不擅自收紧为必须叠加合同/采购权限。
- 如后续接入经营 AI 问答，必须继续执行所调用分析的授权，不能只直接调用 service 而遗漏 route 上的检查；目前仅为后续接线约束，不扩展本轮实施。

## 验证与交付边界

已运行 5 个本地隔离观察用例，全部通过。这里的“通过”表示成功确认现状，包含上述两处缺口，**不表示权限已修复或安全验收通过**。

观察覆盖：无模块账号读取采购分析；合同隐藏买方且 RFM 拒绝买方视角；价格分析显式买方读取；默认视角回退买方；只有月报查看权可读月报及贡献而原合同仍返回 403。

命令：`pnpm exec vitest run --config output/permission-review-20261024.config.ts --reporter=default --reporter=json --outputFile=output/permission-review-20261024-results.json`，退出 0，1 文件 / 5 用例。脚本与结果保存在 Git 忽略的 `output/permission-review-20261024*`，均只使用虚构资料。

未修改应用代码、迁移或真实数据，未运行全库检查、build、部署、提交或推送。新增本报告与项目记忆增量，保留工作区原有改动。建议尚未获实施授权。
