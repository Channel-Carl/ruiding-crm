# 发货记录与供应分配减法实施任务包

> 制定日期：2026-09-16  
> 适用项目：瑞顶 CRM（`D:\RD业务\CRM系统`）  
> 文档性质：已获用户确认的代码实施指导，供后续编码 AI 直接执行  
> 核心目标：删除「供应保障与履约缺口」及供应占用前置流程，让发货只围绕合同产品明细和产品行下已有序列号完成

---

## 1. 用户已经确认的业务决定

以下内容已经确认，不要再次把它们当成开放问题：

1. 合同详情页删除整个「供应保障与履约缺口」模块。
2. 发货不再要求先做现货锁定、采购分配或供应占用。
3. 发货明细以合同产品明细为唯一需求来源。
4. 产品型号自动推荐到发货明细，但型号控件继续保留下拉框，允许在当前合同的产品行之间切换。
5. 产品明细中已经登记的设备序列号，在发货明细选择后直接带入，不再手工重复填写。
6. 新增发货记录点击保存即成为「已发货」，不再经过「草稿 → 确认备货 → 确认发货」三步。
7. 客户签收保留为后续可补登的独立动作。
8. 删除的是人工供应保障流程，不是所有数据安全校验。超量发货、重复序列号、串合同产品行等底线仍必须由服务端阻止。

最终业务心智只有一句话：

> 合同产品明细决定要发什么，发货记录登记实际发了什么。

---

## 2. 当前根因与调用链

当前问题不是某一个按钮太多，而是发货被设计成了供应分配系统的下游动作。

### 2.1 前端调用链

```text
DeliveryRecordCreateDialog.vue
  → GET /contracts/:id/supply-overview
  → 只保留存在 on_hand_item / on_hand_batch 分配的合同明细
  → 用户先选合同明细
  → 再选“已分配库存来源”
  → 再填数量
```

因此，没有供应分配就没有可选发货行。

### 2.2 共享契约强制库存来源

`shared/src/schemas/delivery.ts` 的 `deliveryItemInputSchema` 强制以下二者必须且只能选一个：

- `inventoryItemId`
- `inventoryBatchId`

这会让前端即使删除供应保障入口，后端仍然拒绝发货。

### 2.3 后端再次强制供应分配

`api/src/db/repositories/delivery.repository.ts` 当前链路：

```text
createDeliveryOrder / updateDeliveryOrder / readyDeliveryOrder / shipDeliveryOrder
  → validateItems
  → 校验产品库存模式
  → 校验库存实物/批次状态
  → loadAllocations
  → 强制足额 active supply_allocation
  → ready 只翻状态
  → ship 消耗 allocation、扣库存、绑定设备、写发货日期
```

其中 `ready` 是纯流程闸门，没有独立业务事实；真正写发货事实的是 `ship`。

### 2.4 序列号被重复确认

合同签署后，产品明细下方已经通过 `asset` 设备占位维护逐台序列号。当前发货又要求用户选择库存来源，等于用另一套对象再次确认同一台设备。

本次根因修复必须让发货直接引用合同产品行及其 `asset`，不能在界面上换一种说法继续要求供应锁定。

---

## 3. 最终业务规则

### 3.1 发货产品行

1. 型号下拉的候选只能来自当前合同的产品明细，不能展示整个产品库。
2. 只展示 `remainingQuantity > 0` 的产品行。
3. 下拉项格式至少包含：

   ```text
   第 {seqNo} 行 · {brandSnapshot} {modelSnapshot} · 待发 {remainingQuantity}
   ```

4. 同一型号在合同中出现多行时，必须依靠 `contractItemId + seqNo` 区分，禁止按型号文字合并。
5. 默认推荐顺序为合同明细 `seq_no` 升序；只有一个可发产品行时自动选中。
6. 发货数量默认取该行待发数量，但用户可以改小以支持分批发货。

### 3.2 已发与待发的唯一计算口径

```text
已发数量 = delivery_order.status IN ('shipped', 'delivered') 的 delivery_item.quantity 之和
待发数量 = max(0, contract_item.quantity - 已发数量)
```

说明：

- `reversed`、`cancelled`、`draft` 不计入已发。
- 不再把供应占用、采购在途、库存数量放进公式。
- 不使用 `ready` 计算新业务。若环境中存在历史 `ready` 数据，执行前先只读盘点并报告，不得擅自改成已发货。
- 公式只能有一个服务端实现；合同详情展示、发货候选与保存守卫必须复用同一口径，禁止三处各写一份近似 SQL。

### 3.3 序列号产品

1. 发货序列号来自当前合同产品行下已有的 `asset` 设备占位。
2. 发货界面只选择序列号，不提供自由文本输入框。
3. 候选设备必须同时满足：

   - `asset.contract_item_id` 等于所选合同产品行；
   - `asset.source_type = 'our_contract'`；
   - 未归档；
   - `serial_no` 非空；
   - 尚未被另一张有效发货单使用；
   - 数量为 1。

4. 多台同型号允许多选序列号；提交时每个 `targetAssetId` 生成一条数量为 1 的 `delivery_item`。
5. 选择序列号后，界面直接展示对应序列号，不再复制成另一个可编辑字段。
6. 产品行存在设备占位但尚未填写序列号时，界面提示「请先在合同产品明细填写序列号」，不允许在发货弹窗临时手填绕过。
7. 发货不得清空或改写已有序列号。序列号仍由设备台账的现有保存动作维护。

### 3.4 非设备产品

不生成客户设备档案的产品行只登记产品行与数量：

- 不要求 `targetAssetId`；
- 不要求库存实物或库存批次；
- 不要求供应占用；
- 数量必须为正整数且不能超过待发数量。

培训、服务、运费、耗材和普通附件均可按此方式形成发货/交付记录；是否实际需要物流由业务人员决定，系统不再通过库存模式阻止。

### 3.5 新建即已发货

新增发货记录必须在一个原子批次中完成：

1. 生成发货编号；
2. 插入 `delivery_order`，状态直接为 `shipped`；
3. 写入 `shipped_date`；
4. 插入全部 `delivery_item`；
5. 对选中的设备写入交付日期并推进必要的设备状态；
6. 写设备历史；
7. 写审计和幂等事实。

不得先插入草稿，再由前端补调用第二个接口确认发货。

### 3.6 必须保留的服务端底线

1. 合同必须存在、未归档，且状态为 `signed` 或 `performing`。
2. 发货产品行必须属于当前合同。
3. 同一请求内不得重复选择同一 `contractItemId + targetAssetId`。
4. 同一设备不得出现在另一张有效发货单中。
5. 有效累计发货数量不得超过合同明细数量。
6. 发货日期必须是合法业务日期。
7. 保留权限、审计、幂等和并发守卫。
8. 所有并发守卫必须与订单插入处于同一个 D1 `batch()` 中，不能只在批次前查询一次后直接写入。

这些是数据一致性，不属于用户要删除的“过度系统判定”。

---

## 4. 明确不做

1. 不删除供应商、采购订单、收货、库存台账、期初建账等独立模块。
2. 不修改合同、回款、售后状态机。
3. 不新增销售订单表或另一套发货表。
4. 不恢复旧 `contract_shipment` 写入口。
5. 不让前端自行计算并相信待发数量；前端数值只作展示，提交时服务端重新校验。
6. 不把序列号复制到发货表形成第二份可编辑主数据。
7. 不回改已经应用的 migrations 0017–0024。
8. 本次不物理删除 `supply_allocation` 表，也不删除 `delivery_order` / `delivery_item` 的历史库存引用列。
9. 不自动清理历史供应分配数据；业务代码退出该链路后，物理删表另立迁移任务。
10. 不顺手重构无关模块，不处理本任务之外的既有 lint 债务。

---

## 5. 数据库与兼容策略

### 5.1 本次应为 0 migration

现有 `delivery_item` 已允许以下列为空：

- `inventory_item_id`
- `inventory_batch_id`
- `target_asset_id`

新发货行可以：

- 设备行：只写 `contract_item_id + target_asset_id + quantity=1`；
- 非设备行：只写 `contract_item_id + quantity`；
- 两个库存来源列均为空。

`delivery_order.status` 的数据库 CHECK 已包含 `shipped`，可以直接创建已发货单。

因此不要为本次改动新建 migration，也不要为了“看起来干净”重建大表。

### 5.2 历史状态

- `draft`、`ready` 继续保留在共享枚举和查询展示中，用于读取历史记录。
- 新代码不得再创建这两个状态。
- 旧的 `PUT /deliveries/:id`、`POST /deliveries/:id/ready`、`POST /deliveries/:id/ship` 写入口删除。
- 历史 `draft` / `ready` 记录只读展示；如仍需取消，可保留现有 cancel 动作，但不得继续办理到已发货。

### 5.3 历史库存引用

历史发货可能仍带 `inventory_item_id` / `inventory_batch_id`。详情读取和冲销不得因此失效：

- 详情序列号优先读取 `target_asset.serial_no`，历史行再回退到 `inventory_item.serial_no`；
- 新发货不写库存来源；
- 冲销历史库存型发货时，保留恢复库存和写 reversal 流水的旧副作用；
- 冲销新式发货时，不创建或恢复 `supply_allocation`，不清空设备序列号，只撤销本次发货带来的交付日期/状态变化；
- 这两种路径必须按持久化数据形态清晰区分，不得用异常吞没或“查不到就跳过”实现。

---

## 6. 实施顺序

### Phase 0：保护工作区与只读盘点

开始编码前必须：

1. 完整读取根目录 `对话精华.md`。
2. 执行 `git status --short`，保护当前大量未提交改动，不得 reset、checkout 或覆盖用户文件。
3. 阅读本任务包及三份设计权威文档。
4. 对目标环境只读盘点：

   - 各状态 `delivery_order` 数量；
   - `ready` 数量；
   - 非空 `delivery_item.inventory_item_id` / `inventory_batch_id` 数量；
   - active `supply_allocation` 数量。

5. 盘点只用于兼容验证，不得在编码任务中直接改生产数据。

### Phase 1：先更新设计基线

本次会改变已经冻结的供应分配与发货状态机。用户当前决定是最高权威，因此实施 AI应先同步以下文档，再写业务代码：

1. `docs/superpowers/specs/2026-08-24-crm-design.md`
   - 删除「合同明细需求缺口与供应分配」作为必经业务域；
   - 改写第 15 节供应分配与交付基线；
   - 发货状态改为新建即 `shipped`，签收后 `delivered`；
   - 明确序列号来自合同产品明细下的设备档案。
2. `docs/architecture/2026-08-24-system-architecture.md`
   - 修订 ADR-018/019；
   - 交付原子动作不再包含“供应占用消耗”；
   - 采购收货不再把采购分配转为现货锁定。
3. `docs/architecture/2026-08-24-physical-data-model.md`
   - 将 `supply_allocation` 标记为历史保留、退出运行链路；
   - 更新 `delivery_item` 语义：库存来源可空，设备行通过 `target_asset_id` 取序列号；
   - 更新交付状态机说明。
4. `CRM_进销存供应链系统设计方案.md`
   - 删除第 8 节供应分配作为执行要求；
   - 改写采购收货、库存锁定、发货校验和冲销说明；
   - 明确采购/库存保留为独立台账，不再阻止发货。

历史审计报告和历史实施记录不要改写成“当时从未存在”；如有必要，只在文档开头加一条“已被本任务包取代”的说明。

### Phase 2：建立发货数量单一事实源

建议新增一个后端内部的交付数量 SQL/helper（文件名可按项目现有组织选择），统一表达：

```text
effective shipped quantity = shipped + delivered
```

它至少被以下两处复用：

1. `ContractRepository.items()` 返回每个产品行的：
   - `shipped_quantity`
   - `remaining_quantity`
2. `DeliveryRepository` 的候选查询和保存并发守卫。

同步修改：

- `ContractItemRow`；
- `toPublicItem()`；
- `web/src/api/contract.ts` 的 `ContractDetail.items`；
- `ContractProductSection.vue` 的展示模型。

合同产品明细表增加两列：

- 已发
- 待发

不要恢复独立供应卡片，也不要展示采购在途、现货锁定或未落实缺口。

### Phase 3：重写共享发货契约

修改 `shared/src/schemas/delivery.ts`：

1. `deliveryItemInputSchema` 删除：
   - `inventoryItemId`
   - `inventoryBatchId`
   - “库存来源必须且只能选一个”的 `superRefine`
2. 保留：
   - `contractItemId`
   - `targetAssetId?`
   - `quantity`
3. 新增规则：
   - 有 `targetAssetId` 时 `quantity` 必须为 1；
   - 无 `targetAssetId` 时数量仍必须为正整数。
4. `createDeliveryOrderSchema` 新增必填 `shippedDate`。
5. 删除不再使用的：
   - `updateDeliveryOrderSchema`
   - `readyDeliveryOrderSchema`
   - `shipDeliveryOrderSchema`
   - 对应 TypeScript 类型与 export。
6. `DELIVERY_ORDER_STATUSES` 暂时保留六个历史值，不做数据库清理。

为了让发货弹窗不依赖 `contract:view + asset:view` 的两个接口，建议在 delivery 模块增加一个类型化候选 DTO：

```ts
type DeliveryContractOption = {
  contractItemId: number;
  seqNo: number;
  brandSnapshot: string;
  modelSnapshot: string;
  description: string;
  contractQuantity: number;
  shippedQuantity: number;
  remainingQuantity: number;
  createsCustomerAsset: boolean;
  assets: Array<{
    id: number;
    serialNo: string;
  }>;
};
```

DTO 只暴露发货所需字段，不返回设备客户隐私、采购成本或库存状态。

### Phase 4：后端发货改为一步完成

#### 4.1 新增候选读取接口

在 delivery 路由下增加：

```text
GET /api/v1/deliveries/options?contractId={id}
```

要求：

- 权限使用 `delivery:view`；
- 只返回当前合同 `remainingQuantity > 0` 的产品行；
- 设备候选只返回已填序列号且未被有效发货使用的 `asset`；
- 单次查询完成产品行、已发数量和设备候选，避免现有 supply overview 的 3N+1；
- 合同不存在或不可发货时返回确定错误码，不返回空数组掩盖错误。

#### 4.2 重写 createDeliveryOrder

`createDeliveryOrder()` 应直接完成发货，不再复用旧的 `validateItems → ready → ship` 链路。

建议拆成职责清晰的内部步骤：

1. 加载并验证合同；
2. 加载并验证合同产品行；
3. 验证设备候选；
4. 汇总每个 `contractItemId` 的本次数量；
5. 构造同一 guarded batch 内的剩余数量与设备唯一性守卫；
6. 插入 `delivery_order(status='shipped', shipped_date=...)`；
7. 插入明细；
8. 更新所选设备的 `delivery_date` 与必要生命周期；
9. 写 `asset_history`；
10. 写审计与幂等记录。

一步发货建议只记录一个主业务审计动作：`delivery_order.shipped`。该动作同时作为幂等重放键，`after_json` 中记录 `deliveryNo`、`shippedDate`、明细签名和 `status='shipped'`。不要再制造一个无业务意义的草稿 created 事件。

#### 4.3 删除旧写入口

删除：

- `PUT /deliveries/:id`
- `POST /deliveries/:id/ready`
- `POST /deliveries/:id/ship`
- `DeliveryService.updateDeliveryOrder`
- `DeliveryService.readyDeliveryOrder`
- `DeliveryService.shipDeliveryOrder`
- repository 中相应方法和只为它们服务的私有函数。

应一并删除的旧私有逻辑包括但不限于：

- `loadAllocations`
- `consumeAllocationStatements`
- 对库存来源二选一的判断
- `preventOtherReady`
- active allocation 足额守卫
- 发货必须先为 `ready` 的判断

不能把这些函数留成零调用死代码。

#### 4.4 详情与签收

`getDeliveryOrder()` 的明细查询增加 `target_asset` 连接：

- 新记录的序列号来自 `asset.serial_no`；
- 历史记录可回退到 `inventory_item.serial_no`；
- 前端 DTO 字段仍统一为 `serial_no`，避免详情页分两套展示。

`receiveDeliveryOrder()` 保留现有分批签收与累计不得超量规则，只需确认新式 `target_asset_id` 行仍能写验收日期与历史。

#### 4.5 冲销

重写 `reverseDeliveryOrder()` 时必须分别覆盖：

1. **新式发货行**：库存来源为空，可能有 `target_asset_id`。
   - 不恢复供应分配；
   - 不清空序列号；
   - 清除由本次发货写入的交付日期；
   - 仅在状态仍与本次发货一致时回退设备生命周期；
   - 写清晰的 correction/reversal 设备历史。
2. **历史库存型发货行**：库存来源非空。
   - 保留恢复库存归属、数量与 reversal 流水；
   - 不再创建、激活或增加 `supply_allocation`；
   - 解除历史 `asset_inventory_item_link` 时保持原有并发守卫。

已有签收记录时仍禁止直接冲销。

### Phase 5：删除供应保障运行链路

#### 5.1 前端删除

删除文件：

```text
web/src/modules/contract/components/ContractSupplySection.vue
web/src/api/allocation.ts
```

修改 `ContractDetailPage.vue`：

- 删除组件 import；
- 删除整个渲染 section；
- 清理任何锚点、权限判断和说明文案。

修改 `ContractProductSection.vue`：

- 删除 `getContractSupplyOverview` 请求；
- 删除 `supplyItems`、`item.supply` 及其类型；
- 删除基于锁定现货的「一键填入」提示；
- 保留现有设备序列号编辑、保存和批量保存能力；
- 增加「已发 / 待发」展示。

这里的“删除一键填入”仅指“从供应锁定复制序列号到产品明细”的旧入口；本任务要求的“发货时从产品明细直接选择序列号”在新发货弹窗中实现。

#### 5.2 后端 allocation 模块退出

删除：

```text
api/src/modules/allocation/
api/src/db/repositories/allocation.repository.ts
```

修改 `api/src/app.ts`：

- 删除 `allocationRoutes` import；
- 删除路由注册。

删除以下 API：

- `GET /contract-items/:id/supply`
- `GET /contracts/:id/supply-overview`
- `POST /supply-allocations`
- `POST /supply-allocations/:id/release`
- `POST /supply-allocations/:id/reassign`
- `GET /supply-allocations`

#### 5.3 采购模块解除分配依赖

修改 `api/src/db/repositories/procurement.repository.ts`：

- 采购单修改不再查询或校验采购明细的 `allocated_quantity`；
- 采购取消不再释放 `supply_allocation`；
- 收货确认只生成库存实物/批次与入库流水，不再把采购分配转换为现货锁定；
- 收货冲销依赖检查删除 `supply_allocation` 条件；
- 保留真实的收货、库存、设备链接和下游库存流水守卫。

不要因此放宽“已收货数量不能被采购修改到更小”等真实采购约束。

#### 5.4 库存模块解除“已锁定”语义

修改库存 repository/service/shared DTO/UI：

- 删除序列号实物的 `isAllocated` 派生与展示；
- `isSellable` 不再以供应占用为条件；
- 库存台账删除「已锁定」汇总与标签；
- 数量批次不再展示「占用数量」作为业务指标，可用数量直接取在手数量；
- 数据库既有 `inventory_batch.allocated_quantity` 字段暂时保留，但新代码不得再增加它；
- 库存调整和收货冲销中涉及该历史字段的守卫，要以不破坏历史数据为前提收敛，不能简单忽略非零值。

#### 5.5 共享层清理

确认无运行时引用后删除：

```text
shared/src/enums/allocation.ts
shared/src/schemas/allocation.ts
shared/src/lib/allocation-rules.ts
```

并从 `shared/src/index.ts` 删除 re-export。

`api/src/db/schema/allocation.ts` 可以从 active Drizzle schema export 中移除，但不要通过本任务删除实际数据库表；若删除 schema 文件，先确认没有迁移测试或工具依赖静态导出。

### Phase 6：重写发货界面

修改 `DeliveryRecordCreateDialog.vue`：

1. 删除供应概览请求及所有 `inventoryItemId`、`inventoryBatchId`、`sourceKey` 状态。
2. 合同变化时请求新的 delivery options 接口。
3. 发货明细每行结构改为：

   ```text
   产品型号下拉 | 序列号选择（适用时） | 数量 | 删除
   ```

4. 产品型号下拉保留，候选为当前合同待发产品行。
5. 有设备候选时：
   - 使用多选序列号；
   - 数量由选择数自动决定且不可另改；
   - 提交时展开为多条 `quantity=1` 明细。
6. 无设备候选且产品不建设备档案时：
   - 不显示序列号输入；
   - 数量默认待发数，允许改小。
7. 增加发货日期，默认北京时间今天，允许修改。
8. 保存按钮文案使用「保存发货记录」，成功提示明确为「发货记录已保存」。
9. 保存成功：
   - 合同详情页只刷新发货列表和产品明细；
   - 全局发货列表页只刷新列表；
   - 两处都不要自动跳转详情页。

修改 `DeliveryDetailPage.vue`：

- 删除「确认备货」按钮；
- 删除「确认发货出库」按钮与弹窗；
- 删除相应 API import、form、idempotency key 和 loading 状态；
- 保留查看、签收、冲销和历史状态展示；
- 历史 `draft` / `ready` 显示为只读历史状态，不提供继续办理按钮。

修改 `web/src/api/delivery.ts`：

- 删除 update/ready/ship 客户端；
- 增加 delivery options 客户端和类型；
- 更新 create 类型与详情序列号类型。

### Phase 7：测试

#### 7.1 必须重写而不是删除的核心回归

1. `tests/integration/sc04-delivery.test.ts`
   - 新建即 `shipped`；
   - `shipped_date` 正确；
   - 不需要库存和供应分配；
   - 合同产品行与设备序列号正确进入发货详情；
   - 累计超发被拒；
   - 同一设备重复发货被拒；
   - 多台序列号生成多条明细；
   - 非设备行按数量发货；
   - 签收仍可分批且不超量；
   - 新式发货冲销不清空序列号；
   - 历史库存型发货详情/冲销兼容。
2. `tests/integration/sc06-e2e-pipeline.test.ts`
   - 删除 ready/ship 两次调用；
   - 直接 create 并断言已发货结果；
   - 后续签收、设备和回款链路继续成立。

#### 7.2 删除已删除功能的测试

删除或改写以下纯供应分配测试：

- `tests/unit/allocation-rules.test.ts`
- `tests/integration/sc03-allocation-remediation.test.ts`
- `tests/integration/sc03-procurement-allocation.test.ts`

如果文件同时覆盖仍保留的采购/收货规则，只删除分配场景，不能整文件删除。

#### 7.3 搜索并更新受影响断言

至少检查：

- `tests/integration/closed-loop.test.ts`
- `tests/integration/sc03-procurement-remediation.test.ts`
- `tests/integration/slice03-contract.test.ts`
- `tests/unit/inventory-rules.test.ts`
- `tests/fixtures/slice01-schema.ts`

#### 7.4 前端验收场景

使用真实浏览器完成最少以下场景：

1. 合同详情不再出现「供应保障与履约缺口」。
2. 产品明细显示已发与待发。
3. 新建发货时型号自动推荐，且下拉只含当前合同产品行。
4. 同型号两行可通过行号区分。
5. 选择产品行已有序列号后直接提交，无手填序列号。
6. 多台序列号多选后数量自动同步。
7. 保存后原地刷新，不跳详情。
8. 新记录详情状态为已发货，可继续登记签收。

---

## 7. 验收标准

以下条件必须全部满足：

1. 全前端搜索不到「供应保障与履约缺口」「锁定可用现货」「选择已分配库存」等旧交互。
2. 新建发货流程不请求任何 allocation API。
3. 新建发货请求体不包含 `inventoryItemId` / `inventoryBatchId`。
4. 服务端新建发货不查询或写入 `supply_allocation`。
5. 保存后数据库中的新 `delivery_order.status = 'shipped'` 且 `shipped_date` 非空。
6. 设备序列号只从 `asset` 读取，发货界面无自由文本序列号输入。
7. 同一序列号无法重复发货。
8. 同一合同明细累计有效发货无法超过合同数量，并发请求也不能突破。
9. 合同产品明细的已发/待发与发货候选使用同一口径。
10. 签收、冲销、逾期发货日期读取及历史发货详情不回归。
11. 没有新增 migration，没有回改既有 migration。
12. 采购、收货、供应商和库存台账仍可独立使用。

---

## 8. 建议验证命令

按风险匹配执行，避免无意义重复：

```powershell
pnpm typecheck
pnpm vitest run tests/unit/inventory-rules.test.ts
pnpm vitest run tests/integration/sc04-delivery.test.ts
pnpm vitest run tests/integration/sc06-e2e-pipeline.test.ts
pnpm vitest run tests/integration/sc03-procurement-remediation.test.ts
pnpm build
```

实际测试脚本若不是以上调用方式，以 `package.json` 现有命令为准。不要为了让测试通过而删除仍有效的交付、签收、冲销覆盖。

完成完整特性且执行当轮用户没有限制部署范围时，遵守项目规则：

1. `pnpm typecheck` 必须通过；
2. 本任务无 migration；
3. 只部署 Preview：`pnpm ship:preview`；
4. 健康检查 `https://preview.crm.reading.trade/api/v1/health`；
5. 未经用户当轮明确要求，绝不部署生产 `https://reading.trade`。

---

## 9. 完成报告要求

编码 AI 的最终报告必须简明说明：

1. 完成了哪些验收项；
2. 修改和删除了哪些主要文件；
3. 为什么这是删除供应分配前置依赖的根因修复，而不是在发货页增加 fallback；
4. 删除了哪些旧逻辑（尤其是 ready/ship、allocation API、供应转换和锁定展示）；
5. 是否增加了新的特殊分支；历史库存型发货兼容分支为什么必须存在；
6. 运行了哪些必要命令及结果；
7. 是否有设计偏离、遗留技术债或未处理历史数据；
8. Preview 部署版本 ID（仅实际部署后填写）。

在发送最终答复前更新根目录 `对话精华.md`，只记录对后续对话有用的最新状态，不复制整份任务包。

