# 2026-10-31 平台、客户地图与工作台视觉审计

范围：系统设置全部页签、价格分析两个页签、首页各分区、客户地图及机构详情/编辑/移动/合并、工作台及子待办、通知、认证页面、历史研究跳转、导航菜单。依据 DESIGN.md、PRODUCT.md、当前 Vue 源码与共享 base.css。此处不声称逐个真实账号、真实记录完成线上验收。

## 已确认问题与最小整改

| 问题 | 证据（整改前定位） | 处理 |
|---|---|---|
| 操作记录窄屏仍使用六列固定宽网格，摘要和操作被挤出 | AuditLogsPage.vue:1597、1611；只有1400断点，仍保留六列 | 1100断点三列并让摘要/原因占整行，640断点两列并将内容/动作占整行；保留原始字段和操作 |
| 导出范围三列、下载行无窄屏换行 | DataExportPage.vue:292 及 scope-heading/download-row | 640以下单列，操作/下载行换行，长文件名可断行 |
| 产品供货渠道弹窗横排选择器、140px备注、主原厂及删除无窄屏调整 | ProductsPage.vue:594、supplier-channel-row | 窄屏选择器独占一行，动作换行；不改变供应商选取逻辑 |
| 机构编辑双列表单始终双列 | OrgEditDialog.vue:171 | 640以下单列，避免局部 scoped 规则覆盖公共断点 |
| 各页面同角色标题大小20–24px、字重650/700，与设计18/600不同 | AccountsPage:452、ProductsPage:839、TopicsPage:275、UiSettingsPage:615、AuditLogsPage:1306、PricingAnalysisPage:1285、FoundationHomePage:160、WorkbenchPage:1266、NotificationsPage:699、ArchiveCenterPage:198 | 本地同角色标题统一18/600，数字及认证品牌标题不强行缩小 |
| 价格分析自建中性色和按钮蓝，另有额外页面padding | PricingAnalysisPage:1272–1434、ProcurementCostAnalysisTab:1245–1376 | 表面、边框、正文和按钮改现有主题变量；删除页面额外padding，保留图表系列色/价格带和布局算法 |
| 失效主题变量 | ProductsPage --rd-text、DataExportPage --rd-raised、AuditLogsPage --rd-radius-sm | 改为已有 --rd-ink / --rd-paper-raised / 4px，不引入新主题系统 |
| 权限开关两列在手机显拥挤、通知页脚不换行 | AccountsPage field-switches、NotificationsPage table-foot | 窄屏权限单列、通知页脚换行 |

公共弹窗宽度、系统页签横滚、公共筛选条和公共标题由主代理统一处理；本域不重复写公共组件规则。所有修改仅样式，无业务特殊分支、API、状态机、数据、权限、路由变更。删除/替换的是原同角色标题、失效变量及价格分析局部重复色值；原桌面网格保留，新增响应式样式断点。

## 覆盖清单

下表逐文件检查模板、样式、嵌套视图及弹窗入口；“保留”表示未发现需要本轮局部整改的明显证据，不等于完整无缺陷证明。

- `web/src/modules/system/AccountsPage.vue`：检查模板/样式；内部弹窗 2，抽屉 0。 标题：账号管理。
- `web/src/modules/system/ArchiveCenterPage.vue`：检查模板/样式；内部弹窗 0，抽屉 0。 标题：归档中心。
- `web/src/modules/system/AuditLogsPage.vue`：检查模板/样式；内部弹窗 0，抽屉 1。 标题：操作记录。
- `web/src/modules/system/DataExportPage.vue`：检查模板/样式；内部弹窗 0，抽屉 0。 标题：数据导出 / 选择导出范围。
- `web/src/modules/system/FeedbackPage.vue`：检查模板/样式；内部弹窗 1，抽屉 1。 标题：{{ auth.isAdmin ? '意见反馈' : '我的反馈' }}。
- `web/src/modules/system/ListColumnSettingsTab.vue`：检查模板/样式；内部弹窗 0，抽屉 0。
- `web/src/modules/system/pricing/ProcurementCostAnalysisTab.vue`：检查模板/样式；内部弹窗 0，抽屉 0。 标题：采购成本带 / 采购走势图 / 影响因素概览。
- `web/src/modules/system/PricingAnalysisPage.vue`：检查模板/样式；内部弹窗 0，抽屉 0。 标题：仪器价格分析 / 价格成交带 / 价格走势图。
- `web/src/modules/system/ProductsPage.vue`：检查模板/样式；内部弹窗 2，抽屉 0。 标题：产品型号。
- `web/src/modules/system/ReleaseNotesPage.vue`：检查模板/样式；内部弹窗 0，抽屉 0。 标题：更新日志。
- `web/src/modules/system/TopicsPage.vue`：检查模板/样式；内部弹窗 2，抽屉 0。 标题：研究方向。
- `web/src/modules/system/UiSettingsPage.vue`：检查模板/样式；内部弹窗 2，抽屉 0。 标题：UI 设置。
- `web/src/modules/foundation/FoundationHomePage.vue`：检查模板/样式；内部弹窗 0，抽屉 0。 标题：{{ greeting }}，{{ displayName }}。
- `web/src/modules/foundation/home/HomeFeedPanel.vue`：检查模板/样式；内部弹窗 0，抽屉 0。 标题：近期跟进动态。
- `web/src/modules/foundation/home/HomeFunnelPanel.vue`：检查模板/样式；内部弹窗 0，抽屉 0。 标题：商机转化。
- `web/src/modules/foundation/home/HomeMapPanel.vue`：检查模板/样式；内部弹窗 0，抽屉 0。 标题：重点高校 / 研究所分布。
- `web/src/modules/foundation/home/HomeMetricStrip.vue`：检查模板/样式；内部弹窗 0，抽屉 0。
- `web/src/modules/foundation/home/HomePaymentPanel.vue`：检查模板/样式；内部弹窗 0，抽屉 0。 标题：逾期 / 即将到期回款。
- `web/src/modules/foundation/home/HomeTodoPanel.vue`：检查模板/样式；内部弹窗 0，抽屉 0。
- `web/src/modules/foundation/home/HomeWarrantyPanel.vue`：检查模板/样式；内部弹窗 0，抽屉 0。 标题：即将过保设备 （30 天内）。
- `web/src/modules/organization/Org360Panel.vue`：检查模板/样式；内部弹窗 1，抽屉 0。 标题：{{ detail.name }}。
- `web/src/modules/organization/OrgActivityPanel.vue`：检查模板/样式；内部弹窗 0，抽屉 0。
- `web/src/modules/organization/OrganizationMapPage.vue`：检查模板/样式；内部弹窗 3，抽屉 0。 标题：{{ detail.name }}。
- `web/src/modules/organization/OrgEditDialog.vue`：检查模板/样式；内部弹窗 1，抽屉 0。
- `web/src/modules/organization/OrgMapInspector.vue`：检查模板/样式；内部弹窗 0，抽屉 0。 标题：{{ title }}。
- `web/src/modules/organization/OrgMindMap.vue`：检查模板/样式；内部弹窗 0，抽屉 0。
- `web/src/modules/organization/OrgTasksPanel.vue`：检查模板/样式；内部弹窗 0，抽屉 0。
- `web/src/modules/work/WorkbenchPage.vue`：检查模板/样式；内部弹窗 1，抽屉 0。 标题：跟进与待办。
- `web/src/modules/notification/NotificationsPage.vue`：检查模板/样式；内部弹窗 0，抽屉 0。 标题：通知中心。
- `web/src/modules/auth/ChangePasswordPage.vue`：检查模板/样式；内部弹窗 0，抽屉 0。
- `web/src/modules/auth/LoginPage.vue`：检查模板/样式；内部弹窗 0，抽屉 0。 标题：让每一次跟进，都有下一步。。
- `web/src/modules/auth/SetupPage.vue`：检查模板/样式；内部弹窗 0，抽屉 0。
- `web/src/modules/research/ResearchRedirectPage.vue`：检查模板/样式；内部弹窗 0，抽屉 0。
- `web/src/layouts/AppNavMenu.vue`：分组/折叠菜单、通知角标、系统设置入口；沿用公共侧栏样式，权限过滤不改。

## 验证与剩余边界

- 浏览器检查使用本地 Vite 5190 与合成 API 数据，未读取/修改真实业务记录。检查1440及390宽：操作记录、导出、产品新建弹窗、账号新建弹窗；证据位于 `.context/visual-audit-platform/`，8项页面/弹窗检查无页面横溢出，浏览器 pageerror 为0，390宽产品/账号弹窗边界16–374px；最终全平台结果由主报告合并。
- 平台仍有历史分类色值、图表序列色、提示框等合理差异；本轮保留，不做全量机械替换。价格分析两个文件仍有既有重复样式/算法，未借视觉任务大范围抽象。
- 客户地图采用桌面树/查看器与移动端下钻两种既有布局；未改地图坐标、拖动/缩放算法或数据内容。RFM局部专属颜色/图形不在本轮统一业务色的范围。
- 未执行生产部署、真实账号写入、数据导出生成；全局类型检查与最终部署由主代理负责。

补充首轮全平台验证：通知根容器100%宽再叠加padding、客户地图手机下钻与树面板100%宽再叠加padding/border引起内容区横溢出；前者删除重复padding并使用border-box，后者在两个实际拥有padding的容器使用border-box。通知面板12px圆角收敛现有8px变量。机构新建双列另补640断点；无业务分支。

通知页最终残余根因：状态分段与类别pill组默认不可换行，工具栏子项保留固有最小内容宽，手机下超过卡片内宽；直接在原分组声明flex-wrap、工具栏子项min-width:0，搜索区域移除220px下限。独立合成API复检1440/768/390：stage clientWidth=scrollWidth分别1217/753/375px，body无溢出，pageerror0。证据 `.context/visual-audit-platform/notifications-results.json`，脚本 `notifications.py`。
