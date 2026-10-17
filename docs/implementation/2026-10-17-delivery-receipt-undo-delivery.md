# 发货与收货撤回接入操作记录交付

日期：2026-10-17。项目：`D:/RD业务/CRM系统`。范围：按[简化计划 V1.1](2026-10-17-business-undo-expansion-plan.md)第 3 节顺序 2、3，接入“发货撤回”和“收货确认撤回”。合同完成撤销（U01）与原到款误录撤回为既有成果，本轮未改动其规则。

## 1. 完成内容

### 1.1 发货撤回（来源 `delivery_order.created`）

- 入口复用：操作记录页 → 类型化 API → `system` route 显式分派 → `DeliveryUndoService` → `DeliveryService.reverseDeliveryOrder` → D1 batch。原发货详情“发货误录冲销”接口保留并共用同一套下游判断。
- 只允许未签收的 `shipped` 且版本匹配的发货；撤回一次性置 `reversed`、恢复本次发货自身的库存/设备/资产链接效果，并追加 `delivery_reversal` 与反向流水。
- 直接有效下游（预览与批内守卫同一份谓词）：`delivery_receipt`（签收）、目标设备的安装/验收日期、目标设备生命周期或交付日期被后续改写成不同值、目标设备上未取消的售后。
- 已按 migration 0024 落地事实：`sales_return`、`cost_component` 等表已删除，未作为现行阻塞条件；也不新增通用依赖引擎或联查。

### 1.2 收货确认撤回（来源 `goods_receipt.confirm`）

- 入口同样经操作记录显式分派到 `ProcurementUndoService`，复用 `ReverseGoodsReceiptInput` 与既有 `goods_receipt.reverse` 幂等机制，原采购详情“冲销收货”接口保留。
- 修复历史误拦：原预检与批内 SQL 直接按 `delivery_item` 与 `inventory_movement` 判断，未区分已冲销发货。现改为“有效交付才阻塞”——`delivery_item` 必须连接仍有效的 `delivery_order`（`archived_at IS NULL AND status IN ('shipped','delivered')`），发货来源的反向流水随其冲销单一并失效。
- 仍拒绝的有效依赖：有效交付、活动 `supply_allocation`（序列号 `on_hand_item`、批次 `on_hand_batch`）、活动 `asset_inventory_item_link`、其他有效库存变动，以及批次库存不足以完整冲销。
- 发货冲销后若原服务重新锁库，收货仍因有效占用被拒绝，这是正确结果；本轮不新增自动释放占用。

## 2. 事务与幂等

- 来源证据、当前管理员、对象版本、下游谓词与业务/审计写入在同一 D1 batch 内重验；预览阶段发现的问题在执行阶段会再次拦截。
- 成功审计携带 `sourceAuditLogId`、`sourceOperationId`、`sourceAction` 与 `_audit.idempotency`（含 `inputDigest`）；同键同内容回放原结果，同键异内容拒绝，不同键重复撤回按“已处理/状态无效”拒绝。
- 未新增业务表、字段或 migration，未改变任何状态机或枚举含义。

## 3. 验证证据

- 定向集成测试：`tests/integration/delivery-undo.test.ts`（18 项）与 `tests/integration/procurement-undo.test.ts`（18 项）覆盖无下游撤回、签收/安装/售后/有效交付/有效占用阻塞、下游合法撤销后不再误拦、预览后新增下游/改版本/篡改来源的批内重验、重复点击与同键竞争回放、审计写入失败整体回滚、无权限与非法来源证据。
- 全量回归：`pnpm typecheck` 通过；`pnpm test` 44 文件 / 204 项通过；`pnpm test:integration` 66 文件 / 490 项通过。
- 桌面验收（`tests/e2e/undo-dialog.spec.ts`，Chromium 1280×800）：操作记录筛选 `delivery_order.created` 与 `goods_receipt.confirm`，经详情抽屉进入撤回弹窗，原因必填并确认，分别看到“该次发货已撤回”“该次收货已撤回”。
- 源码格式：相关文件通过 `prettier --check`。

## 4. 其它

- 为修复本轮暴露的既有不一致，`tests/integration/audit-recording.test.ts` 的到款冲正用例改为先按已交付的规则撤销合同完成、再冲正到款（原用例在合同已完成状态下直接冲正，与到款撤回已同步的领域守卫冲突）。
- Worker 版本与 Preview 地址见 [`memory/status-and-backlog.md`](../../memory/status-and-backlog.md) 同日条目。
