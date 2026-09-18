# 产品「库存管理方式 + 自动建设备档案」配置清单（2026-09-16，2026-09-18 确认）

> 目的：供应链模块上线前，一次性配好生产环境 **55 个在售产品**。
> **本清单尚未执行**：先在 Preview 演练，再对生产执行，前后各查一次。
> 决定依据：`对话精华.md`「上线前修复决策」第 3、5、6 条。

## 这两个决定是什么（大白话）

- **库存管理方式**：这个产品发货时怎么管。
  - 序列号实物：一台一个序列号，收发都按台点（仪器类）。
  - 数量批次：按数量进出，不记序列号（耗材、试剂、配件）。
  - 非库存品：不占库存、不走发货（运费、培训、维修这类服务）。
- **自动建设备档案**：合同一签，是否自动在「设备台账」里按台数把设备建好（序列号以后再填），质保和售后跟着它走。
  - 仪器类选「是」；**耗材、服务类选「否」**，否则会在设备台账里生成一堆没有序列号的假设备，还会卡住合同「完成」。（本清单里两条数据线已按用户要求选「是」。）

## 用户已确认（2026-09-18）

- 出清单时的 53 行按本清单执行。
- 「Delta-T HH2-USB 数据线」（ID 33）与「EMS IrDA/USB 红外数据线」（ID 14）由「数量批次 + 不建档案」改为**序列号实物 + 建档案**：这两条线也按台记序列号、也在客户设备台账里建档。
- 其余 10 支生长锥 + 助推器 + 压力式配件 + 国产测管 + 防辐射罩维持「数量批次 + 不建档案」；维修维持「非库存品 + 不建档案」。
- **出清单后生产新增 2 个在售产品**（表里带「出清单后新增」标记），用户已确认归类：
  - 「瑞顶 JSFW 技术服务」（ID 54）→ 非库存品 + 不建档案（与「维修」同类）。
  - 「英国DELTA-T SunSCAN 冠层分析仪」（ID 55）→ 序列号实物 + 建档案（与 METER Accupar LP-80 冠层分析仪同类）。

## 建议清单（55 个在售产品）

| # | 产品ID | 品牌 | 型号 | 名称 | 库存管理方式 | 自动建设备档案 | 备注 |
|---|---|---|---|---|---|---|---|
| 1 | 18 | ACCLIMA | DATASNAP | 固定式水分监测系统 | 序列号实物 | 是 |  |
| 2 | 37 | ACCLIMA | DATASNAP-D04S | 数据采集器 | 序列号实物 | 是 |  |
| 3 | 25 | ACCLIMA | RD1200 | 便携式土壤水分测量仪 | 序列号实物 | 是 |  |
| 4 | 7 | ACCLIMA | TDR-315N | 土壤水分监测系统 | 序列号实物 | 是 |  |
| 5 | 11 | Apogee | MQ-500 | 光量子计 | 序列号实物 | 是 |  |
| 6 | 32 | Apogee | MQ-610 | 光量子计 | 序列号实物 | 是 |  |
| 7 | 53 | Apogee | uCache | 手持式NDVI测量仪 | 序列号实物 | 是 |  |
| 8 | 24 | CAMPBELL | CR300 | 数据采集器 | 序列号实物 | 是 |  |
| 9 | 51 | CMC | 无 | 微型生长锥 | 数量批次 | 否 | 耗材/配件/手工工具，不建档案 |
| 10 | 10 | Delta-T | AP4 | 动态气孔计 | 序列号实物 | 是 |  |
| 11 | 33 | Delta-T | HH2-USB | 数据线 | 序列号实物 | 是 | 本次改成序列号实物 + 建档案 |
| 12 | 30 | Delta-T | ML3 | 便携式土壤水分测量仪 | 序列号实物 | 是 |  |
| 13 | 15 | Delta-T | WET 150 | 便携式水分温度电导率测量仪 | 序列号实物 | 是 |  |
| 14 | 36 | Delta-T | WET-2-KIT | 便携式水分温度电导率测量仪 | 序列号实物 | 是 |  |
| 15 | 13 | EMS | DRL26D | 树木径向生长测量仪 | 序列号实物 | 是 |  |
| 16 | 20 | EMS | DRS26 | 径向生长传感器 | 序列号实物 | 是 |  |
| 17 | 14 | EMS | IrDA/USB | 红外数据线 | 序列号实物 | 是 | 本次改成序列号实物 + 建档案 |
| 18 | 41 | Haglof | CO250-5.15 | 树木生长锥 | 数量批次 | 否 | 耗材/配件/手工工具，不建档案 |
| 19 | 29 | Haglof | CO300-5.15 | 树木生长锥 | 数量批次 | 否 | 耗材/配件/手工工具，不建档案 |
| 20 | 40 | Haglof | CO350-5.15 | 树木生长锥 | 数量批次 | 否 | 耗材/配件/手工工具，不建档案 |
| 21 | 3 | Haglof | CO400-5.15 | 树木生长锥 | 数量批次 | 否 | 耗材/配件/手工工具，不建档案 |
| 22 | 26 | Haglof | CO450-12 | 树木生长锥 | 数量批次 | 否 | 耗材/配件/手工工具，不建档案 |
| 23 | 9 | Haglof | CO500-10 | 树木生长锥 | 数量批次 | 否 | 耗材/配件/手工工具，不建档案 |
| 24 | 39 | Haglof | CO500-5.15 | 树木生长锥 | 数量批次 | 否 | 耗材/配件/手工工具，不建档案 |
| 25 | 4 | Haglof | CO600-5.15 | 树木生长锥 | 数量批次 | 否 | 耗材/配件/手工工具，不建档案 |
| 26 | 5 | Haglof | CO700-5.15 | 树木生长锥 | 数量批次 | 否 | 耗材/配件/手工工具，不建档案 |
| 27 | 6 | Haglof | CO800-5.15 | 树木生长锥 | 数量批次 | 否 | 耗材/配件/手工工具，不建档案 |
| 28 | 50 | Haglof | 无 | 助推器 | 数量批次 | 否 | 耗材/配件/手工工具，不建档案 |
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
| 40 | 48 | PMS | PMS | 压力式配件 | 数量批次 | 否 | 耗材/配件/手工工具，不建档案 |
| 41 | 28 | PhotoSynQ | MultispeQ | 植物多参数测量仪 | 序列号实物 | 是 |  |
| 42 | 44 | RD | CR350 | 流速计 | 序列号实物 | 是 |  |
| 43 | 16 | RD | RS1-R | 防辐射罩 | 数量批次 | 否 | 耗材/配件/手工工具，不建档案 |
| 44 | 45 | RD | 待定 | 维修 | 非库存品 | 否 | 服务类，不建档案 |
| 45 | 2 | RINNTECH | LINTAB 6 | 树木年轮分析仪 | 序列号实物 | 是 |  |
| 46 | 8 | RINNTECH | Resistograph-R650-EA-C | 树木针测仪 | 序列号实物 | 是 |  |
| 47 | 31 | Spectrum | 3415Z | 光量子计 | 序列号实物 | 是 |  |
| 48 | 34 | Spectrum | TDR150 | TDR150水分传感器 | 序列号实物 | 是 |  |
| 49 | 52 | Spectrum | TruFirm | 草坪紧实度仪 | 序列号实物 | 是 |  |
| 50 | 38 | 日本美能达 | SPAD502PLUS | 叶绿素仪 | 序列号实物 | 是 |  |
| 51 | 22 | 棠华 | TH5G | 土壤水势监测系统 | 序列号实物 | 是 |  |
| 52 | 35 | 澳作 | 1米 | TRIME国产测管 | 数量批次 | 否 | 耗材/配件/手工工具，不建档案 |
| 53 | 21 | 澳作 | TRIME-IPH | 土壤水分测量仪 | 序列号实物 | 是 |  |
| 54 | 54 | 瑞顶 | JSFW | 技术服务 | 非库存品 | 否 | 出清单后新增（归类已确认） |
| 55 | 55 | 英国DELTA-T | SunSCAN | 冠层分析仪 | 序列号实物 | 是 | 出清单后新增（归类已确认） |

## 执行语句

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
       json_object('inventoryMode', CASE WHEN p.id IN (45, 54) THEN 'none' WHEN p.id IN (51, 41, 29, 40, 3, 26, 9, 39, 4, 5, 6, 50, 48, 16, 35) THEN 'batch' ELSE 'serial' END,
                   'createsCustomerAsset', CASE WHEN p.id IN (51, 41, 29, 40, 3, 26, 9, 39, 4, 5, 6, 50, 48, 16, 45, 35, 54) THEN 0 ELSE 1 END),
       'batch-supply-config-2026-09-16', strftime('%Y-%m-%dT%H:%M:%fZ','now'),
FROM product p WHERE p.is_active = 1;
```

### 2) 更新产品（55 行，一次性）

```sql
UPDATE product
SET inventory_mode = CASE WHEN id IN (45, 54) THEN 'none' WHEN id IN (51, 41, 29, 40, 3, 26, 9, 39, 4, 5, 6, 50, 48, 16, 35) THEN 'batch' ELSE 'serial' END,
    creates_customer_asset = CASE WHEN id IN (51, 41, 29, 40, 3, 26, 9, 39, 4, 5, 6, 50, 48, 16, 45, 35, 54) THEN 0 ELSE 1 END,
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

> 预期：序列号实物 38 行且档案=1；数量批次 15 行且档案=0；非库存品 2 行且档案=0。

### 4) 回退

按第 0 步留档的原值写回（改前原值：全部 `inventory_mode IS NULL`、`creates_customer_asset = 1`）：

```sql
UPDATE product SET inventory_mode = NULL, creates_customer_asset = 1, row_version = row_version + 1
WHERE is_active = 1;
```

## 顺序提醒

1. Preview 演练 → 生产执行 → 前后各查一次。
2. **这一步必须在「合同明细强制挂产品」生效之前完成**：否则同事选产品时会因为「未配置库存方式」被拦。
