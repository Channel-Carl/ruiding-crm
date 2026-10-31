# 销售、合同与经营分析视觉审计

日期：2026-10-31。范围：销售子代理负责的 20 个 Vue 文件及合同详情共用样式。沿用 DESIGN.md 中浅色、蓝色主操作、18px/600 页面标题、8px 面板和连续指标条。代码与截图为事实来源；未访问真实业务数据。

## 主要发现与本次整改

| 发现 | 原因与证据 | 最小整改 |
|---|---|---|
| P1 RFM 手机主内容被左右固定栏挤出 | CustomerRfmPage 原 dashboard-main 为无断点 flex；左 310px、右 min-width 340px | 1200px 以下纵向排列三段，展开内容宽度100%、min-width 0；保留折叠行为与业务信息 |
| P1 RFM 手机设置底部按钮挤出 | settings-footer 原单行 flex 包含状态、清除、取消、保存 | 换行、8px间隔，小屏状态独占一行，按钮取消默认左距 |
| P2 合同发货强调样式无效 | ContractShipmentPanel 原 8 处 var(--rd-primary)，全局不存在这个变量 | 所有引用改为已有 --rd-accent，无新增别名或兼容逻辑 |
| P2 同级页面标题不统一 | 九个路由原 20/24/26/32px 等并存 | 全部页面 h1 用18px/600，同时替换旧手机标题覆盖 |
| P2 RFM/贡献页装饰风格偏离 | 自建渐变标志、RFM高亮发光、贡献12px独立KPI圆卡 | 图标用公共中性底；移除装饰渐变和发光；指标组成连续分隔条，窄屏横向滚动 |
| P2 RFM/贡献中性色独立维护 | 白底、边线、正文、次要文字及蓝色大量硬编码 | 仅界面样式接入既有 --rd-*；图表与业务分类系列色保留 |
| P2 两个列表成功文字对比不足 | ContactsPage 和 OpportunitiesPage 原 #00b42a 直接作小字号文字 | 使用既有 --rd-success-ink |
| P2 合同新建窄屏仍两列 | ContractsPage scoped .form-grid 覆盖公共窄屏规则 | scoped 同处767px以下改为单列；无表单业务调整 |
| P2 贡献标题/工具栏缺少折行 | banner-meta-actions、period-controls 单行；抽屉指标/线索遇长内容挤压 | 相应容器flex-wrap，小屏搜索框满宽，保留日期/分析操作 |

当前定位：CustomerRfmPage.vue:1658 连续指标条、:2983 设置底部、:2999 窄屏主布局；ProfitContributionPage.vue:1538 连续指标条；ContractsPage.vue:1572 新建表单断点；ContractShipmentPanel.vue:727 起强调色。

## 覆盖清单

“源码”表示模板及样式检查，不代表每个状态均在浏览器中操作。

| 文件 | 覆盖入口与状态 | 本轮结果 |
|---|---|---|
| contact/ContactsPage.vue | 列表、联系人详情抽屉、新建、编辑、记跟进、快速建档入口 | 源码，标题/成功文字对齐；公共弹窗规则由主代理处理 |
| opportunity/OpportunitiesPage.vue | 列表、新建销售机会、关联机构/联系人入口 | 源码，标题/成功文字对齐 |
| opportunity/OpportunityDetailPage.vue | 基本资料、推进、跟进、合同列表、重新开启弹窗 | 源码，标题对齐；保留四指标两列断点 |
| contract/ContractsPage.vue | 列表、新建抽屉、产品选择弹窗、快速建档入口 | 源码，标题/移动表单双列改一列 |
| contract/ContractDetailPage.vue | 基本资料、产品、回款、发货质保、售后、签约/完成/日期等弹窗 | 源码，标题对齐，既有分栏断点保留 |
| contract/PaymentsLedgerPage.vue | 指标、月度柱图、周期切换、应收表、跳转合同 | 源码，标题及页面颜色别名接入公共变量 |
| contract/MonthlyProfitPage.vue | 汇总、趋势、费用编辑弹窗、合同明细、利润变化分解抽屉 | 源码，32px大标题对齐18px，原响应式保留 |
| contract/CustomerRfmPage.vue | 总览、三段布局、矩阵/气泡图、策略、列表、阈值设置、合同抽屉、加载/空/错误/权限 | 源码+三尺寸有数据浏览器+完整现有合成回归 |
| contract/ProfitContributionPage.vue | KPI、矩阵/趋势、分类、明细、阈值设置、产品明细抽屉 | 源码+三尺寸有数据浏览器 |
| contract/components/ContractCompletionDialog.vue | 完成检查、款项警告、管理员说明 | 源码；Element弹窗宽度由公共层约束，未改完成规则 |
| contract/components/ContractSignDialog.vue | 日期选择、取消、确认 | 源码；保留满宽日期控件 |
| contract/components/ContractWarrantyForm.vue | 质保日期/类型、保存 | 源码；已有760px断点，无独立布局修复 |
| contract/components/ContractSummaryCards.vue | 四项摘要、两列断点 | 源码；现有分隔带与响应式保留 |
| contract/components/ContractProductSection.vue | 产品表、序列号编辑、多台设备、补挂产品弹窗 | 源码；表格允许自身横滚，不改变人工选号/业务校验 |
| contract/components/ContractPaymentSection.vue | 到款表、到款登记弹窗 | 源码；使用共享表格/弹窗皮肤，未改金额/日期逻辑 |
| contract/components/ContractShipmentPanel.vue | 发货分组、记录、运输/交付样式 | 源码；修复未定义颜色变量 |
| contract/components/ContractMarginPanel.vue | 毛利四项/核算提醒 | 源码；已有两列断点保留 |
| contract/components/MonthlyProfitTrend.vue | 三系列趋势、浮层提示、图例 | 源码；保留系列色与既有提示行为 |
| contract/components/MonthlyProfitComposition.vue | 利润构成、图例、负利润提示 | 源码；已有600px单列保留 |
| contract/components/ProfitContributionCharts.vue | 销售毛利矩阵、分类分界、趋势、联动筛选 | 源码+贡献页数据态；本轮不改算法或此文件 |

共用 contract-detail-shared.css 同时检查：细边框、面板标题/图标、页脚分隔与现有视觉一致。本轮没有修改它。

## 验证与证据

- output/playwright/visual-sales/rfm.py：复用 tests/browser/customer-rfm.py 的虚构 API fixture，1440/900/390 三尺寸，数据页面、阈值弹窗及合同抽屉共9个截图，检查 body 与 .el-main 宽度、弹窗内容宽度和浏览器异常。等待600ms，避免把Element进入过渡帧误判为越界。
- output/playwright/visual-sales/contribution.py：同样复用现有贡献页虚构 API fixture，三尺寸页面/设置/明细抽屉共9个截图，同样检查。
- output/playwright/visual-sales/rfm-functional.py：原 tests/browser/customer-rfm.py 原义检查，复制后只改服务5190和本机Edge通道；15项 PASS，覆盖 CSV、视角、阈值保存/刷新保持/恢复、分页、合同抽屉、搜索、错误重试、空态、加载、买方及金额权限，11次分析请求。
- 所有 /api/v1/** 均被测试本地拦截；没有真实CRM记录的读取、写入或导出。
- git diff --check 在本域通过；类型/构建由主代理统一执行。

## 变更边界与剩余事项

本轮仅修改10个Vue文件的样式，没有改业务状态机、权限、API、金额、日期归属或分类算法；没有新增业务特殊分支、依赖、组件库或视觉配置系统。替换旧标题值、未定义token引用、独立KPI卡片边框/圆角/阴影及移动断点；没有叠加旧workaround。新增的仅是屏宽响应规则。

仍保留各分析图表的系列色/悬停实现及业务解释所需的构图；RFM集中度及贡献比例条的渐变仅作数值比例填充，区别于已删除的装饰标志渐变；不同图表不强行共用一个提示器。部分较早组件还有中性色硬编码，因未确认造成可见漂移，未全库机械替换。真实账号数据、全部详情业务操作、所有权限组合及真实手机未验收，不能宣称已逐状态人工验收全平台。原有dirty改动全部保留；没有提交、推送或部署。
