# Preview 演示合同 RD000000000 数据更正清单

日期：2026-09-25。范围：**仅** `ruiding-crm-preview` 的合同 `id=15`（`RD000000000`）；**不动生产**。状态：**待用户确认后执行**。本清单不含任何已执行的写操作。

## 现状（只读核对）

| 对象 | 现值 |
| --- | --- |
| 合同 15 | `performing`，`amount_cents=450000`（¥4,500），`actual_amount_cents=450000`，`row_version=3` |
| 明细 41 光谱仪 | 产品 7 `SpectraLab SL-300`（`serial`），数量 1，已发 1；出库流水 `id=29`（实物 13，1 件）存在；**旧分配 `sa.id=5` 仍 `active`** |
| 实物 13 | `SpectraLab SL-300` / `SL300-TEST-004`，`custody_status=customer`、`ownership=customer`，期初成本 ¥2,000，无采购来源 |
| 明细 42 提取试剂 | 产品 8 `BioReagent BR-500`（`batch`），数量 5，已发 5；**无出库流水** |
| 批次 1 | `BR500-2026A`，在库 10、已分配 0，期初成本 ¥100/件，无采购来源 |
| 采购明细 6 | 产品 8，数量 1，单价 ¥777（与本次 5 件无关） |
| 明细 43 上门培训 | **误挂产品 10 `Haglof CO400-5.15 树木生长锥`**（`serial`、建客户设备、类别 `instrument`），数量 1，已发 1，无出库流水 |
| 设备台账 | 仅 `asset.id=15`（明细 41，已发货）；**明细 42、43 没有任何设备行** |
| 服务产品 | Preview 产品库**没有**任何 `inventory_mode='none'` 或服务类产品 |

## 更正 1：新建服务产品并更正明细 43 的产品关联

**旧值**：`contract_item.id=43.product_id = 10`（Haglöf 树木生长锥）
**新值**：`contract_item.id=43.product_id = <新建服务产品 id>`

第 1 步——新建服务产品（推荐走界面，自动带审计与唯一性校验）：

- 合同页明细或产品管理页「新建产品」：品牌 `瑞顶`、型号 `上门培训`、名称 `上门培训服务`、库存管理方式「非库存品 (服务/运费/虚拟项)」、类别自动为 `service`。
- 若走 SQL（需自行保证归一化值正确，`normalizeProductPart` = NFKC + 去标点 + 小写）：

```sql
INSERT INTO product (
  brand, brand_normalized, model, model_normalized, name, category, inventory_mode,
  unit, creates_customer_asset, is_active, row_version, created_at, updated_at
) VALUES ('瑞顶','瑞顶','上门培训','上门培训','上门培训服务','service','none','次',0,1,1,:now,:now);
```

第 2 步——更正明细关联（**当前接口做不到**：`POST /contracts/:id/items/:itemId/link-product` 只接受 `product_id IS NULL`）：

```sql
-- 旧值 10 → 新值 <服务产品 id>；仅限本合同本条明细
UPDATE contract_item SET product_id = :serviceProductId, updated_at = :now
WHERE id = 43 AND contract_id = 15 AND product_id = 10;

UPDATE contract SET row_version = row_version + 1, updated_at = :now
WHERE id = 15 AND row_version = 3;

INSERT INTO audit_log (account_id, action, entity_type, entity_id, before_json, after_json, reason, request_id, created_at)
VALUES (:adminId, 'contract.item.product_corrected', 'contract_item', 43,
        json_object('productId', 10, 'productName', 'Haglof CO400-5.15 树木生长锥'),
        json_object('productId', :serviceProductId, 'productName', '瑞顶 上门培训'),
        '演示数据更正：培训服务误挂在实物商品上，改为非库存服务产品',
        'fix-preview-contract-item-43-2026-09-25', :now);
```

**影响核查（已完成）**：明细 42/43 没有设备台账行，不涉及设备占位清理；采购单 5/7 挂在产品 10 上、与合同明细无关，不受影响；发货明细 43 引用的是 `contract_item_id`，改产品不改变已发货事实；明细快照本来就是「服务 / 上门培训」，改后反而与产品一致。**不要把 Haglöf 产品 10 改成非库存品。**

**是否要为它加接口**：这类更正今后若还会发生，应在服务端加一个「更正已关联明细产品」动作（合同编辑权 + 审计 + 乐观锁 + 只改 `product_id`）；仅为这次演示数据建议走上面的一次性审计语句。二者取一，由用户决定。

## 更正 2：解除失效的旧分配 `sa.id=5`

**旧值**：`status='active'`（指向已转客户保管的实物 13）
**新值**：`status='released'`

```sql
UPDATE supply_allocation SET status = 'released', updated_at = :now
WHERE id = 5 AND status = 'active' AND contract_item_id = 41 AND inventory_item_id = 13;

INSERT INTO audit_log (account_id, action, entity_type, entity_id, before_json, after_json, reason, request_id, created_at)
VALUES (:adminId, 'supply_allocation.released', 'supply_allocation', 5,
        json_object('status','active'), json_object('status','released'),
        '演示数据更正：分配指向的实物已转客户保管，旧的 active 分配会使毛利重复计成本',
        'fix-preview-allocation-5-2026-09-25', :now);
```

影响：库存台账「已锁定」标记消失（本就与实际不符）；合同 15 第 1 行成本只计一次（¥2,000）。

## 更正 3：明细 42 试剂 5 件无出库来源（需业务判断，未定）

这是唯一不能由代码判断的一项，两种口径二选一：

- **口径 A：确实从公司库存发出**（则批次 1 在库应为 5，不是 10）。按原始凭据补出库与来源：

```sql
INSERT INTO inventory_movement (movement_type, inventory_batch_id, quantity, from_custody_status,
  to_custody_status, reference_type, reference_id, created_by_account_id, created_at)
VALUES ('issue', 1, 5, 'company', 'customer', 'delivery_order', 4, :adminId, :now);

UPDATE inventory_batch SET on_hand_quantity = on_hand_quantity - 5,
  row_version = row_version + 1, updated_at = :now
WHERE id = 1 AND on_hand_quantity >= 5;
```
  还需说明成本依据：批次 1 无采购来源，毛利会取它的期初成本 ¥100/件 → 5 件 ¥500。若这批试剂的实际进货成本不是 ¥100/件，应先补采购资料，**不要用现在的批次成本倒填历史**。

- **口径 B：不是从库存发出**（直发或其他）→ 保持无来源，合同 15 继续保持「待补」，或先补一条可追溯的采购依据再核算。

## 执行顺序与复核

1. 建服务产品 → 复核 `SELECT id, brand, model, inventory_mode, category FROM product WHERE model='上门培训';`
2. 更正 1 的第 2 步 → 复核 `SELECT id, product_id FROM contract_item WHERE id=43;`
3. 更正 2 → 复核 `SELECT id, status FROM supply_allocation WHERE id=5;`
4. 更正 3 按口径决定后执行 → 复核批次在库与流水净值一致。
5. 全部完成后刷新 Preview 合同 15 的毛利面板。

**预期结果**：只做 1+2 时，合同仍为「待补」，提示仅剩「第 2 行「BioReagent BR-500」已发 5 件，其中 5 件缺少对应的出库来源」；若再按口径 A 完成第 3 步，则毛利 = ¥4,500 − ¥2,000 − ¥500 = ¥2,000，状态为已核算，归属月 2026-09。

## 明确不做

- 不改产品 10 的库存方式，不用「把实物改成非库存品」来绕开更正。
- 不为让毛利出数而直接改流水或把缺失值置 0。
- 不在生产库执行任何写操作。
