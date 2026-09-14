# 供应链模块减法实施计划

> 制定日期：2026-09-13
> 适用基线：`feat/supply-chain` 分支，migrations 0017–0023 已应用于生产 D1
> 目标：将供应链 31 张表精简为约 15 张，删除成本核算体系、复杂分配机制、退回单据体系、物流批次等对 4 人团队投入产出比极低的功能

---

## 重要前提

1. **生产 D1 已应用 0017–0023**，因此减法必须通过新的 migration（0024）实施——DROP TABLE 而不是回滚迁移。
2. **先改代码，再写 migration，最后一起部署**。不可以只删代码不删表（会有死引用），也不可以只删表不删代码（会报错）。
3. 每个阶段改完后必须运行 `pnpm typecheck`，确认无类型错误再进入下一阶段。
4. 最终部署前运行 `pnpm typecheck && pnpm build`，不要求全量集成测试（供应链集成测试在删后会大量失效，一并删除）。

---

## 删除范围总览

### 要删除的数据库表（通过 migration 0024 DROP）

```
cost_confirmation_event
cost_allocation_entry
cost_allocation_version
cost_component
purchase_item_change
purchase_logistics_batch
contract_item_fulfillment_baseline
supply_allocation_event
sales_return_item
sales_return
purchase_return_item
purchase_return
```

### 要简化的数据库表（保留但删除字段）

```
supply_allocation  →  保留全部字段（allocation_event_id 若存在则连同 supply_allocation_event 一起处理）
inventory_opening_balance  →  保留全部字段（期初库存是必须的）
inventory_adjustment  →  保留全部字段（盘点调整是必须的）
```

### 要删除的权限模块

```
supply_cost  （从 PERMISSION_MODULES 移除，从权限表清理）
```

---

## Phase 1：共享层（shared/）

### 1.1 删除文件

```
shared/src/lib/cost-allocation.ts          ← 费用分摊最大余数法，整个文件删除
shared/src/enums/returns-costs.ts          ← 销售退回/采购退货相关枚举，整个文件删除
shared/src/schemas/returns-costs.ts        ← 退回/退货/成本相关 Zod schema，整个文件删除
```

### 1.2 修改 shared/src/enums/modules.ts

从 `PERMISSION_MODULES` 数组中移除 `'supply_cost'`：

```typescript
// 修改前
export const PERMISSION_MODULES = [
  'customer_map', 'research', 'opportunity', 'work',
  'contract', 'payment', 'asset', 'service', 'dashboard',
  'system', 'procurement', 'inventory', 'delivery', 'supply_cost',
] as const;

// 修改后
export const PERMISSION_MODULES = [
  'customer_map', 'research', 'opportunity', 'work',
  'contract', 'payment', 'asset', 'service', 'dashboard',
  'system', 'procurement', 'inventory', 'delivery',
] as const;
```

### 1.3 修改 shared/src/enums/allocation.ts

删除与 `supply_allocation_event` 和 `cost` 相关的枚举值（如 `ALLOCATION_EVENT_TYPE`、`COST_STATUS`、`COST_CONFIRMATION_STATUS` 等）。
保留 `SUPPLY_ALLOCATION_STATUS`、`SUPPLY_ALLOCATION_SOURCE_TYPE` 及其 Label 字典。

### 1.4 修改 shared/src/schemas/allocation.ts

删除以下 schema（与成本、基线核对相关）：
- `verifyFulfillmentBaselineSchema`
- 任何引用 `costStatus`、`costComponentId`、`allocationVersionId` 的 schema

保留：
- `createSupplyAllocationSchema`
- `releaseSupplyAllocationSchema`
- `reassignSupplyAllocationSchema`
- `supplyAllocationQuerySchema`

### 1.5 修改 shared/src/schemas/procurement.ts

删除：
- 所有 `CostComponent`、`CostAllocation`、`CostConfirmation` 相关 schema
- `purchaseItemChangeSchema`（受控变更）
- 物流批次相关 schema（`purchaseLogisticsBatchSchema` 等）

保留：采购单、采购明细、收货、供应商的核心 CRUD schema。

### 1.6 修改 shared/src/lib/allocation-rules.ts

删除引用 `contract_item_fulfillment_baseline` 的函数（基线核对相关计算逻辑）。
`openGapQuantity` 的计算改为直接用：

```
openGapQuantity = max(0, contractQuantity - activeOnHandAllocated - activePurchaseAllocated)
```

不再需要 `historicalFulfilledQuantity` 基线。

### 1.7 修改 shared/src/index.ts

删除所有对已删除文件的 re-export（cost-allocation、returns-costs enums、returns-costs schemas）。

---

## Phase 2：后端 API（api/src/）

### 2.1 删除整个模块目录

```
api/src/modules/returns-costs/    ← 整个目录删除（包含 route.ts 和 service.ts）
```

### 2.2 修改 api/src/modules/allocation/allocation.route.ts

删除以下路由（履约基线核对）：

```typescript
// 删除整个这个路由处理器
allocationRoutes.post(
  '/contract-items/:id/fulfillment-baseline',
  requireModule('contract', 'edit'),
  async (c) => { ... }
);
```

同时删除 import 中的 `verifyFulfillmentBaselineSchema`。

保留：
- `GET /contract-items/:id/supply`
- `GET /contracts/:id/supply-overview`
- `POST /supply-allocations`
- `POST /supply-allocations/:id/release`
- `POST /supply-allocations/:id/reassign`
- `GET /supply-allocations`

### 2.3 修改 api/src/modules/allocation/allocation.service.ts

删除 `verifyBaseline` 方法（基线核对）。
修改 `getContractItemSupply` 和 `getContractSupplyOverview` 的 SQL：
- 移除对 `contract_item_fulfillment_baseline` 表的 LEFT JOIN
- 不再返回 `baseline`、`baselineStatus` 字段
- `pendingFulfillmentQuantity` 改为在 SQL 中直接计算：`ci.quantity - COALESCE(delivered_qty, 0)`（已签收净交付量）

### 2.4 修改 api/src/modules/procurement/procurement.route.ts

删除以下路由（受控变更）：
```
POST /purchase-orders/:id/items/:itemId/change
GET  /purchase-orders/:id/items/:itemId/changes
```

删除以下路由（物流批次）：
```
POST  /purchase-orders/:id/logistics-batches
GET   /purchase-orders/:id/logistics-batches
PATCH /purchase-orders/:id/logistics-batches/:batchId
```

删除以下路由（成本）：
```
GET  /supply-costs/components
POST /supply-costs/components
GET  /supply-costs/allocation-versions
POST /supply-costs/allocation-versions
POST /supply-costs/confirmations
```

保留全部核心采购路由（CREATE/LIST/GET 采购单、status 变更、confirm/cancel 等）。

### 2.5 修改 api/src/modules/procurement/supplier.service.ts

删除与成本相关的方法：
- `listCostComponents`、`createCostComponent`
- `listCostAllocations`、`createCostAllocation`
- `recordCostConfirmation`

删除物流批次相关方法：
- `createLogisticsBatch`、`listLogisticsBatches`、`updateLogisticsBatch`

删除受控变更方法：
- `changeOrderItem`、`listItemChanges`

### 2.6 修改 api/src/modules/inventory/inventory.route.ts

删除 `supply_cost` 权限检查引用（`hasModulePermission(..., 'supply_cost', 'view')` 等）。
期初库存接口保留，成本字段直接展示，不再有成本权限门控。

### 2.7 修改 api/src/app.ts

删除以下两行：

```typescript
// 删除 import
import { returnsCostsRoutes } from './modules/returns-costs/returns-costs.route';

// 删除路由注册
v1.route('/', returnsCostsRoutes);
```

---

## Phase 3：前端（web/src/）

### 3.1 删除整个页面文件

```
web/src/modules/inventory/ReturnsAdjustmentsWorkbenchPage.vue  ← 整个文件删除
```

### 3.2 删除前端 API client 文件

```
web/src/api/returns-costs.ts   ← 整个文件删除
```

### 3.3 修改 web/src/api/allocation.ts

删除：
- `verifyContractItemBaseline` 函数及其入参/返回类型

修改 `ContractItemSupplyOverview` 类型定义，删除字段：
- `baseline`（历史核对对象）
- `baselineStatus`（`'pending' | 'verified'`）

`pendingFulfillmentQuantity` 改为后端直接计算后返回，或前端推导：
```typescript
const pendingFulfillment = item.contractQuantity - item.activeOnHandAllocated - item.activePurchaseAllocated;
```

保留：
- `getContractSupplyOverview`
- `getContractItemSupply`
- `createSupplyAllocation`
- `releaseSupplyAllocation`
- `listSupplyAllocations`
- `reassignSupplyAllocation`

### 3.4 修改 web/src/api/procurement.ts

删除：
- 物流批次相关函数（`createLogisticsBatch`、`listLogisticsBatches` 等）
- 受控变更相关函数（`changeOrderItem`、`listItemChanges` 等）
- 成本相关函数（`listCostComponents`、`createCostComponent`、`createCostAllocation`、`recordCostConfirmation` 等）

### 3.5 修改 web/src/modules/contract/components/ContractSupplySection.vue

这是改动最多的前端文件，需要：

1. **删除 import**：`verifyContractItemBaseline`

2. **删除响应式变量**：
   - `showBaselineDialog`
   - `baselineSubmitting`
   - `currentItemId`
   - `baselineForm`

3. **删除函数**：
   - `openBaselineDialog`
   - `submitBaseline`

4. **修改模板**（删除以下区块）：
   - "历史核对履约"指标格子（`<div class="metric-box">历史核对履约</div>`）
   - "基线已核对 / 历史基线待核对"状态 tag
   - "核对历史履约基线 / 重新核对基线"按钮
   - 整个基线核对弹窗 `<el-dialog v-model="showBaselineDialog">`

5. **简化锁定按钮条件**（第 234–241 行）：

   ```vue
   <!-- 修改前 -->
   <el-button
     v-if="it.baselineStatus === 'verified' && (it.openGapQuantity ?? 0) > 0 && authStore.canEdit('inventory')"
     type="primary" size="small" @click="openLockDialog(it)"
   >

   <!-- 修改后 -->
   <el-button
     v-if="(it.openGapQuantity ?? 0) > 0 && authStore.canEdit('inventory')"
     type="primary" size="small" @click="openLockDialog(it)"
   >
   ```

6. **修改"未落实缺口"展示逻辑**：不再显示 `'待核对'`，直接显示数字（后端保证不为 null）。

### 3.6 修改 web/src/modules/procurement/PurchaseOrderDetailPage.vue

删除以下 UI 区块：
- "受控变更记录" tab 或弹窗（如有）
- "物流批次"区块（添加/编辑物流批次、ETA、物流单号）
- "成本组件"区块（录入附加费用、分摊按钮、确认成本按钮）

保留：
- 采购单头信息展示与状态操作按钮
- 采购明细列表（产品、数量、单价、币种，只读展示）
- 收货记录列表与"新建收货"入口
- 供应分配摘要

### 3.7 修改 web/src/router/index.ts

删除以下路由定义：

```typescript
{
  path: 'inventory/returns-adjustments',
  name: 'returns-adjustments',
  component: () => import('../modules/inventory/ReturnsAdjustmentsWorkbenchPage.vue'),
  meta: { module: 'inventory' },
},
```

### 3.8 修改导航菜单（AppNavMenu.vue 或 AppLayout.vue）

在供应链导航组中删除"退回与调整"菜单项（对应路由 `returns-adjustments`）。
保留：库存、采购、发货记录。

### 3.9 修改权限 store（web/src/stores/auth.ts 或类似文件）

删除 `supply_cost` 相关的权限判断方法（如 `canViewCost`、`canEditCost`）。
搜索全局 `'supply_cost'` 字符串，确保前端所有引用都已清理。

---

## Phase 4：数据库 Migration 0024

新建文件 `migrations/0024_supply_chain_simplification.sql`：

```sql
-- 删除成本核算体系（先删叶节点）
DROP TABLE IF EXISTS cost_confirmation_event;
DROP TABLE IF EXISTS cost_allocation_entry;
DROP TABLE IF EXISTS cost_allocation_version;
DROP TABLE IF EXISTS cost_component;

-- 删除退回单据体系（先删明细，再删主表）
DROP TABLE IF EXISTS sales_return_item;
DROP TABLE IF EXISTS sales_return;
DROP TABLE IF EXISTS purchase_return_item;
DROP TABLE IF EXISTS purchase_return;

-- 删除采购复杂机制
DROP TABLE IF EXISTS purchase_item_change;
DROP TABLE IF EXISTS purchase_logistics_batch;

-- 删除供应分配事件日志
DROP TABLE IF EXISTS supply_allocation_event;

-- 删除履约基线核对表
DROP TABLE IF EXISTS contract_item_fulfillment_baseline;

-- 清理 supply_cost 权限模块数据
DELETE FROM account_permission WHERE module = 'supply_cost';
```

> **注意**：执行前确认 `supply_allocation` 表是否有外键列 `allocation_event_id` 指向 `supply_allocation_event`。
> 如果有，需先：`ALTER TABLE supply_allocation DROP COLUMN allocation_event_id;`（或在 DROP 之前处理）。
> 检查 `migrations/0020_supply_allocation.sql` 确认外键方向。

---

## Phase 5：测试文件清理

### 5.1 删除整个测试文件

```
tests/integration/sc05-returns-cost.test.ts    ← 整个删除（退回与成本）
tests/unit/cost-allocation.test.ts              ← 整个删除（费用分摊算法）
```

### 5.2 需要大幅修改的测试文件

**`tests/integration/sc03-allocation-remediation.test.ts`**：
- 删除所有涉及 `contract_item_fulfillment_baseline`、`baselineStatus`、`verifyBaseline`、`historicalFulfilledQuantity` 的测试用例
- 保留供应分配锁定、释放、转换、防重复的测试

**`tests/integration/sc03-procurement-allocation.test.ts`**：
- 删除"合同供应保障与缺口控制：未核对基线阻止分配"用例（约 60 行）

**`tests/integration/sc06-e2e-pipeline.test.ts`**：
- 删除成本核对、退回相关 step
- 保留采购 → 收货 → 分配 → 交付主流程

**`tests/unit/allocation-rules.test.ts`**：
- 删除引用 `historicalFulfilledQuantity`、`baselineStatus` 的测试
- 更新缺口计算公式断言（移除基线偏移量）

### 5.3 保留不动的测试文件

```
tests/integration/sc00-framework.test.ts
tests/integration/sc01-foundation.test.ts
tests/integration/sc02-inventory.test.ts
tests/integration/sc03-procurement-remediation.test.ts
tests/integration/sc04-delivery.test.ts
tests/unit/inventory-rules.test.ts
```

---

## 执行顺序

```
1. Phase 1 (shared/)       → pnpm typecheck
2. Phase 2 (api/)          → pnpm typecheck
3. Phase 3 (web/)          → pnpm typecheck
4. Phase 5 (tests/)        → pnpm test（只跑保留的测试文件验证无报错）
5. Phase 4 (写 migration 0024 文件，不执行)
6. pnpm build              → 确认构建通过
7. 应用 migration 到 Preview D1
8. pnpm ship:preview
9. 经用户验收后再决定是否上生产
```

---

## 改后保留的功能（验收检查点）

| 功能 | 验收动作 |
|---|---|
| 供应商 CRUD | 可新建/编辑供应商，查看供应商详情 |
| 采购单 CRUD | 可新建采购单、添加明细、确认下单、取消 |
| 收货确认 | 可对采购单录入收货，序列号商品逐台登记 |
| 库存列表 | 可看到实物设备、位置、品质状态 |
| 库存流水 | 可查看入库/出库/锁定流水记录 |
| 期初库存 | 可录入期初库存记录 |
| 库存调整 | 管理员可做盘盈盘亏调整 |
| 供应分配 | 合同详情"供应保障"面板可直接锁定现货给明细，可释放 |
| 发货记录 | 可创建交付单、发货、签收 |
| 合同缺口展示 | 合同明细直接显示未落实缺口数量，无需先核对历史基线 |

**删除后不再支持（在入口明确注释或移除 UI）**：
- 销售退回单据流程（退调工作台的销售退回 tab）
- 采购退货单据流程（退调工作台的采购退货 tab）
- 成本录入、附加费用分摊、成本确认状态管理
- 物流批次跟踪（ETA、清关进度）
- 采购明细受控变更历史
- 履约基线核对（历史已交付台数人工录入确认）
