# 2026-10-31 供应链与售后视觉审计及对齐

范围：资产、发货、库存、采购、售后五个模块；18 个 Vue 页面/专有组件。依据当前工作区、DESIGN.md、PRODUCT.md、公共 base.css 及系统架构/物理模型基线；保留已有未提交业务改动。审计包含源码中的二三级内容和弹窗，不代表真实账号每个业务状态均完成操作验收。

## 覆盖清单

| 页面或组件 | 下钻与浮层覆盖 | 结论/本次对齐 |
|---|---|---|
| asset/AssetsPage | 设备列表、筛选抽屉、建设备、嵌套快速建档入口 | 标题、窄屏头部换行 |
| asset/AssetDetailPage | 基本信息/维保/审计、日期登记、调拨、关联单位/联系人 | 标题、错误色token；详情信息手机单列 |
| delivery/DeliveryListPage | 发货列表、合同跳转 | 删除额外页面内边距，沿用公共筛选条 |
| delivery/DeliveryDetailPage | 发货明细、签收记录、物流编辑、签收登记、冲销确认 | 信息栏按4/2/1列适配，头部/操作换行，标题/色彩对齐 |
| delivery/components/DeliveryRecordCreateDialog | 合同、产品、设备及序列号明细、数量录入 | 复用现有Element及公共弹窗规则，未发现需要专属修改的问题 |
| inventory/InventoryListPage | 实物与批次、展开明细、手机实物卡片 | 标题、状态与说明文字token；保留表内横滚 |
| inventory/InventoryItemDetailPage | 实物生命周期、关联设备、分配/移动记录、状态弹窗 | 标题、头部换行、背景/边框token |
| inventory/InventoryMovementsPage | 流水列表、关联对象跳转 | 标题、头部换行、文字token |
| inventory/OpeningBalancesPage | 新建期初、逐台序列号登记 | 替换inline固定两列为公共响应式form-grid，标题/头部对齐 |
| inventory/components/BatchGroupDetails | 批次展开、批次可用量、分配详情 | 原有局部横滚保留；状态文字token |
| inventory/components/BatchAllocationDetails | 分配详情、合同跳转 | 已使用现有Element表格，未作修改 |
| procurement/PurchaseOrderListPage | 列表、新建/编辑、快速供应商和产品 | 删除双重padding，统一筛选条、标题、明细可换行 |
| procurement/PurchaseOrderDetailPage | 采购明细、收货记录、收货登记、确认/冲销/归档 | 元信息按3/2/1列适配，头部换行、长字段可断行 |
| procurement/PurchaseOrderEditDialog | 供应商、采购币种、产品型号/数量/单价、快速建档 | 删除覆盖公共规则的固定两列；价格行与汇总行可换行 |
| procurement/SuppliersPage | 列表、品牌浮层、新建/编辑、详情入口 | 修复不存在的--rd-text，标题/头部换行 |
| procurement/SupplierDetailPage | 供应商信息、产品清单、编辑 | 修复不存在的--rd-surface-card；标题/头部与元信息换行 |
| service/ServiceCasesPage | 列表、筛选、共享创建弹窗入口 | 标题、头部换行；保留业务状态表达 |
| service/ServiceCaseDetailPage | 详情/编辑、补客户、改设备、处理记录、审计/关联入口 | 标题与基础文字/分隔色token；现有960断点布局保留 |

## 明显问题与根因

- **P1 窄屏信息挤压**：发货详情原 `info-grid` 固定4列（审计前556行），采购详情原 `meta-grid` 固定3列（868行），无断点；采购编辑原 scoped `.form-grid`（507行）固定两列，覆盖公共样式；期初创建原345行inline两列。根因在布局定义本身，已替换或删除固定布局，并在所属详情布局补适当断点。
- **P1 详情信息过宽**：资产详情原532行 descriptions 固定两列，加公共132px标签宽会压缩手机内容。复用 `useResponsive` 手机单列，备注跨度同步随列数变化；无业务条件分支。
- **P2 标题与留白不一**：标题分别20/22/24px、600/650/700；采购/发货页在AppLayout的主内容padding之外又加24px，形成双重缩进。页面/实体标题统一18px/600，删除重复padding，保留分区内容自身padding。
- **P2 颜色来源漂移**：基础灰、蓝和状态前景使用多套字面色；供应商详情 `--rd-surface-card`（原380行）、列表 `--rd-text`（原537行）、资产详情 `--rd-danger`（原834行）在主题中未定义。改用现有背景、文字、边框、链接与深色语义前景token，不新增一套主题。
- **P2 头部与操作错位**：多个flex标题/动作/元信息未允许换行；采购编辑价格行总定宽超过手机可用宽度。直接修改原容器为可换行；采购/发货详情动作采用gap时移除Element相邻按钮margin，避免第二行多余缩进。

## 已删除旧逻辑、范围与技术债

删除采购编辑的独立固定两列表单样式、期初固定inline网格、采购/发货独立filter-bar样式及重复页面padding。沿用已有公共filters和form-grid，不新增组件库、布局配置、业务fallback、数据查询或状态分支；唯一按屏宽调整的模板列数复用已有useResponsive。所有业务事件、权限、数据、API与路由保持原逻辑。颜色保留必要状态区别与已有提示色，未强制把业务状态变成一种颜色。

仍有技术债：模块各自维护部分分区卡片/状态提示样式，售后统计状态色、提示底色仍有局部字面量；当前阶段不抽象整套详情引擎。共享创建/联查组件由主代理负责；真实权限账号、不同数据量、每一个签收/冲销业务状态未逐个验收。

## 验证

- `pnpm --filter @ruiding/web typecheck` 通过。
- 本地 `http://127.0.0.1:5190`，全部API由Playwright拦截，使用明确标注演示的合成采购/发货数据，拒绝非GET请求，不读取或保存真实业务数据。
- 1440、768、390px三种宽度：采购详情及编辑弹窗、发货详情及物流编辑弹窗，共六组详情→编辑路径；无JS异常，六组弹窗内容scrollWidth=clientWidth。
- 已人工查看390px采购编辑与发货详情截图，信息单列、明细换行、footer可见；表格保留自身必要横滚。截图等待过渡完成后采集。
- 可复查脚本及证据：`output/playwright/visual-audit/operations.py`、`operations-results.json`、`operations-*-detail.png`、`operations-*-edit.png`。
- 未独立部署、提交或推送；最终全局检查及环境交付由主代理处理。
