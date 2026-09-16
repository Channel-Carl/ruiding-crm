# 产品「库存管理方式 + 自动建设备档案」配置清单（2026-09-16）

> 目的：供应链模块上线前，一次性配好生产环境 **53 个在售产品**。
> **本清单尚未执行**：你确认后我先在 Preview 演练，再对生产执行，前后各查一次。
> 决定依据：`对话精华.md`「上线前修复决策」第 3、5、6 条。

## 这两个决定是什么（大白话）

- **库存管理方式**：这个产品发货时怎么管。
  - 序列号实物：一台一个序列号，收发都按台点（仪器类）。
  - 数量批次：按数量进出，不记序列号（耗材、试剂、配件）。
  - 非库存品：不占库存、不走发货（运费、培训、维修这类服务）。
- **自动建设备档案**：合同一签，是否自动在「设备台账」里按台数把设备建好（序列号以后再填），质保和售后跟着它走。
  - 仪器类选「是」；**数据线、耗材、服务类必须选「否」**，否则会在设备台账里生成一堆没有序列号的假设备，还会卡住合同「完成」。

## 建议清单（53 个在售产品）

| # | 产品ID | 品牌 | 型号 | 名称 | 建议库存管理方式 | 建议自动建设备档案 | 备注 |
|---|---|---|---|---|---|---|---|
| 1 | 18 | ACCLIMA | DATASNAP | 固定式水分监测系统 | 序列号实物 | 是 |  |
| 2 | 37 | ACCLIMA | DATASNAP-D04S | 数据采集器 | 序列号实物 | 是 |  |
| 3 | 25 | ACCLIMA | RD1200 | 便携式土壤水分测量仪 | 序列号实物 | 是 |  |
| 4 | 7 | ACCLIMA | TDR-315N | 土壤水分监测系统 | 序列号实物 | 是 |  |
| 5 | 11 | Apogee | MQ-500 | 光量子计 | 序列号实物 | 是 |  |
| 6 | 32 | Apogee | MQ-610 | 光量子计 | 序列号实物 | 是 |  |
| 7 | 53 | Apogee | uCache | 手持式NDVI测量仪 | 序列号实物 | 是 |  |
| 8 | 24 | CAMPBELL | CR300 | 数据采集器 | 序列号实物 | 是 |  |
| 9 | 51 | CMC | 无 | 微型生长锥 | 数量批次 | 否 | **待你确认**：手工工具/配件，建议数量批次、不建档案 |
| 10 | 10 | Delta-T | AP4 | 动态气孔计 | 序列号实物 | 是 |  |
| 11 | 33 | Delta-T | HH2-USB | 数据线 | 数量批次 | 否 |  |
| 12 | 30 | Delta-T | ML3 | 便携式土壤水分测量仪 | 序列号实物 | 是 |  |
| 13 | 15 | Delta-T | WET 150 | 便携式水分温度电导率测量仪 | 序列号实物 | 是 |  |
| 14 | 36 | Delta-T | WET-2-KIT | 便携式水分温度电导率测量仪 | 序列号实物 | 是 |  |
| 15 | 13 | EMS | DRL26D | 树木径向生长测量仪 | 序列号实物 | 是 |  |
| 16 | 20 | EMS | DRS26 | 径向生长传感器 | 序列号实物 | 是 |  |
| 17 | 14 | EMS | IrDA/USB | 红外数据线 | 数量批次 | 否 |  |
| 18 | 41 | Haglof | CO250-5.15 | 树木生长锥 | 数量批次 | 否 | **待你确认**：手工工具/配件，建议数量批次、不建档案 |
| 19 | 29 | Haglof | CO300-5.15 | 树木生长锥 | 数量批次 | 否 | **待你确认**：手工工具/配件，建议数量批次、不建档案 |
| 20 | 40 | Haglof | CO350-5.15 | 树木生长锥 | 数量批次 | 否 | **待你确认**：手工工具/配件，建议数量批次、不建档案 |
| 21 | 3 | Haglof | CO400-5.15 | 树木生长锥 | 数量批次 | 否 | **待你确认**：手工工具/配件，建议数量批次、不建档案 |
| 22 | 26 | Haglof | CO450-12 | 树木生长锥 | 数量批次 | 否 | **待你确认**：手工工具/配件，建议数量批次、不建档案 |
| 23 | 9 | Haglof | CO500-10 | 树木生长锥 | 数量批次 | 否 | **待你确认**：手工工具/配件，建议数量批次、不建档案 |
| 24 | 39 | Haglof | CO500-5.15 | 树木生长锥 | 数量批次 | 否 | **待你确认**：手工工具/配件，建议数量批次、不建档案 |
| 25 | 4 | Haglof | CO600-5.15 | 树木生长锥 | 数量批次 | 否 | **待你确认**：手工工具/配件，建议数量批次、不建档案 |
| 26 | 5 | Haglof | CO700-5.15 | 树木生长锥 | 数量批次 | 否 | **待你确认**：手工工具/配件，建议数量批次、不建档案 |
| 27 | 6 | Haglof | CO800-5.15 | 树木生长锥 | 数量批次 | 否 | **待你确认**：手工工具/配件，建议数量批次、不建档案 |
| 28 | 50 | Haglof | 无 | 助推器 | 数量批次 | 否 |  |
| 29 | 47 | IMKO | TRIME-IPH2 | TDR土壤水分传感器 | 序列号实物 | 是 |  |
| 30 | 46 | LICOR | LI190R | 光量子传感器 | 序列号实物 | 是 |  |
| 31 | 1 | METER | 41510-P | HYDROS-21水位传感器 | 序列号实物 | 是 |  |
| 32 | 27 | METER | Accupar LP-80 | 冠层分析仪 | 序列号实物 | 是 |  |
| 33 | 17 | METER | TEROS10 | 土壤水分传感器 | 序列号实物 | 是 |  |
| 34 | 49 | METER | TEROS12 | 土壤水分传感器 | 序列号实物 | 是 |  |
| 35 | 23 | METER | TEROS21 | 土壤水势传感器 | 序列号实物 | 是 |  |
| 36 | 43 | METER | ZL6 | 数据采集器 | 序列号实物 | 是 |  |
| 37 | 42 | METER | ZL6 BASIC | 数据采集器 | 序列号实物 | 是 |  |
| 38 | 12 | ONSET | MX2301A | 温湿度记录仪 | 序列号实物 | 是 |  |
| 39 | 19 | ONSET | U22-001 | 土壤温度记录仪 | 序列号实物 | 是 |  |
| 40 | 48 | PMS | PMS | 压力式配件 | 数量批次 | 否 |  |
| 41 | 28 | PhotoSynQ | MultispeQ | 植物多参数测量仪 | 序列号实物 | 是 |  |
| 42 | 44 | RD | CR350 | 流速计 | 序列号实物 | 是 |  |
| 43 | 16 | RD | RS1-R | 防辐射罩 | 数量批次 | 否 | **待你确认**：手工工具/配件，建议数量批次、不建档案 |
| 44 | 45 | RD | 待定 | 维修 | 非库存品 | 否 | 服务类，不建档案 |
| 45 | 2 | RINNTECH | LINTAB 6 | 树木年轮分析仪 | 序列号实物 | 是 |  |
| 46 | 8 | RINNTECH | Resistograph-R650-EA-C | 树木针测仪 | 序列号实物 | 是 |  |
| 47 | 31 | Spectrum | 3415Z | 光量子计 | 序列号实物 | 是 |  |
| 48 | 34 | Spectrum | TDR150 | TDR150水分传感器 | 序列号实物 | 是 |  |
| 49 | 52 | Spectrum | TruFirm | 草坪紧实度仪 | 序列号实物 | 是 |  |
| 50 | 38 | 日本美能达 | SPAD502PLUS | 叶绿素仪 | 序列号实物 | 是 |  |
| 51 | 22 | 棠华 | TH5G | 土壤水势监测系统 | 序列号实物 | 是 |  |
| 52 | 35 | 澳作 | 1米 | TRIME国产测管 | 数量批次 | 否 |  |
| 53 | 21 | 澳作 | TRIME-IPH | 土壤水分测量仪 | 序列号实物 | 是 |  |

## 需要你逐行拍板的 12 行

| 产品ID | 品牌 | 型号 | 名称 | 建议库存管理方式 | 建议自动建设备档案 |
|---|---|---|---|---|---|
| 51 | CMC | 无 | 微型生长锥 | 数量批次 | 否 |
| 41 | Haglof | CO250-5.15 | 树木生长锥 | 数量批次 | 否 |
| 29 | Haglof | CO300-5.15 | 树木生长锥 | 数量批次 | 否 |
| 40 | Haglof | CO350-5.15 | 树木生长锥 | 数量批次 | 否 |
| 3 | Haglof | CO400-5.15 | 树木生长锥 | 数量批次 | 否 |
| 26 | Haglof | CO450-12 | 树木生长锥 | 数量批次 | 否 |
| 9 | Haglof | CO500-10 | 树木生长锥 | 数量批次 | 否 |
| 39 | Haglof | CO500-5.15 | 树木生长锥 | 数量批次 | 否 |
| 4 | Haglof | CO600-5.15 | 树木生长锥 | 数量批次 | 否 |
| 5 | Haglof | CO700-5.15 | 树木生长锥 | 数量批次 | 否 |
| 6 | Haglof | CO800-5.15 | 树木生长锥 | 数量批次 | 否 |
| 16 | RD | RS1-R | 防辐射罩 | 数量批次 | 否 |

（这几行都是手工工具/配件：如果你们确实要按台跟踪它们的质保，就把「自动建设备档案」改成「是」；否则按我建议的「数量批次 + 否」。）

## 执行语句

> ⚠️ 下面的语句覆盖全部 53 行，**其中那 12 行按我的建议值**。你如果改了其中任何一行，告诉我行号和取值，我重新生成语句后才会执行（生产库目前仍未改动）。

### 0) 执行前留档（回退依据）

```sql
SELECT id, brand, model, name, inventory_mode, creates_customer_asset, row_version
FROM product WHERE is_active = 1 ORDER BY id;
```

### 1) 写审计（必须在更新之前执行，读到的才是改前值）

```sql
INSERT INTO audit_log (account_id, action, entity_type, entity_id, before_json, after_json, request_id, created_at)
SELECT 1, 'product.update', 'product', p.id,
       json_object('inventoryMode', p.inventory_mode, 'createsCustomerAsset', p.creates_customer_asset),
       json_object('inventoryMode', CASE WHEN p.id IN (45) THEN 'none' WHEN p.id IN (51, 33, 14, 41, 29, 40, 3, 26, 9, 39, 4, 5, 6, 50, 48, 16, 35) THEN 'batch' ELSE 'serial' END,
                   'createsCustomerAsset', CASE WHEN p.id IN (51, 33, 14, 41, 29, 40, 3, 26, 9, 39, 4, 5, 6, 50, 48, 16, 45, 35) THEN 0 ELSE 1 END),
       'batch-supply-config-2026-09-16', strftime('%Y-%m-%dT%H:%M:%fZ','now')
FROM product p WHERE p.is_active = 1;
```

### 2) 更新产品（53 行，一次性）

```sql
UPDATE product
SET inventory_mode = CASE WHEN id IN (45) THEN 'none' WHEN id IN (51, 33, 14, 41, 29, 40, 3, 26, 9, 39, 4, 5, 6, 50, 48, 16, 35) THEN 'batch' ELSE 'serial' END,
    creates_customer_asset = CASE WHEN id IN (51, 33, 14, 41, 29, 40, 3, 26, 9, 39, 4, 5, 6, 50, 48, 16, 45, 35) THEN 0 ELSE 1 END,
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'),
    row_version = row_version + 1
WHERE is_active = 1;
```

### 3) 执行后核对

```sql
SELECT inventory_mode, creates_customer_asset, COUNT(*) AS n
FROM product WHERE is_active = 1
GROUP BY inventory_mode, creates_customer_asset ORDER BY n DESC;
```

> 预期：序列号实物 35 行且档案=1；数量批次 17 行且档案=0；非库存品 1 行且档案=0。

### 4) 回退

按第 0 步留档的原值逐条写回即可（原值：全部 `inventory_mode IS NULL`、`creates_customer_asset = 1`）：

```sql
UPDATE product SET inventory_mode = NULL, creates_customer_asset = 1, row_version = row_version + 1
WHERE is_active = 1;
```

## 顺序提醒

1. 你确认（尤其那 12 行） → 2. Preview 演练 → 3. 生产执行。
2. **这一步必须在「合同明细强制挂产品」生效之前完成**：否则同事选产品时会因为「未配置库存方式」被拦。
