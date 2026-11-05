# 库存积压分析与获客靶向体系实施计划书（最终实施基线）

**日期**：2026-11-05  
**状态**：正式实施基线 / 经两轮审阅全面收敛定稿  
**目标**：为 CRM 系统建立一套**“后端纯客观事实 + 前端动态标签/综合定位（localStorage）+ 服务端采购成本脱敏 + 极简前端品牌透视”**的库存积压与呆滞分析体系。该体系的核心使命是为后续**“公开信息获客（全网招投标与科研意向雷达）”**提供高优先级的靶向产品清单（Target Pipeline），以销促去库存。

---

## 一、 核心设计思想与业务闭环

```mermaid
flowchart TD
    subgraph Backend["后端只读事实层 (基于标准权限与采购脱敏)"]
        A["inventory_item (序列号) / inventory_batch (批次)"] --> B["聚合产品事实: 可用数 / 已知货值 / 缺失数 / 最长在库日 / 出库量 / 活合同待发 / 锁库数与时间"]
    end

    subgraph Frontend["前端动态分类层 (localStorage 本地配置)"]
        B --> C["纯函数分类引擎 (阈值 + 规则组合)"]
        C --> D1["去化紧迫度定位 (P0特急 / P1重点 / P2常规 / 正常)"]
        C --> D2["交付滞留标记 (P3独立正交属性)"]
        D1 & D2 --> E["动态聚合: Top 5 品牌已知货值占比 (纯 CSS 比例条)"]
    end

    subgraph Presentation["前端交互展现"]
        D1 & D2 & E --> F["页面: 4组KPI + 品牌比例条 + 靶向明细表 + 批次/序列号下钻 + CSV导出"]
    end

    subgraph Acquisition["后续公开信息获客衔接"]
        B --> G["只读种子接口 /backlog/targets (基于系统基线规则)"]
        G -.->|后续对接任务统一打通凭据| H["获客 Agent 读取推荐型号作为优先扫描关键词"]
    end
```

1. **服务于“以销促去库存”的闭环定位**：
   - 将积压存货提炼为标准化靶标，为后续获客系统提供全网定向扫描的型号清单；
   - 界面端不做“点击直接启动全网爬取”的伪按钮（爬取由 Agent 后台离线独立运行）；
   - 后端交付机器可读的搜索种子端点，供后续获客脚本直接读取。
2. **后端事实与前端分类彻底解耦**：
   - 后端 DTO **坚决不返回**主观的 `tags` 或 `targetLevel`，只返回纯客观事实；
   - 标签、P0/P1/P2 去化定位均由前端纯函数根据用户本地规则实时渲染，保证配置调整即刻生效。
3. **P3“交付滞留”与 P0/P1“去化紧迫度”解耦**：
   - 一个产品型号可能同时存在“3台未锁可用积压（需去化）”与“2台合同锁定超期未发（需催交付）”；
   - **P0 / P1 / P2 / 正常**：作为互斥的去化紧迫度等级；
   - **交付滞留（P3）**：作为独立正交的风险标记与指标清单，绝不互相掩盖。
4. **区分“历史出库量”与“有效合同未发需求”**：
   - 科研仪器采用人工选号锁库。新签合同未发货或暂未绑定序列号时，出库量虽为 0，但属于**已有真实客户需求**，绝不草率判定为死库存；
   - 后端同时返回 `recentShippedQuantity`（实际出库发货量）与 `activeContractPendingQuantity`（有效合同待履约数量）。
5. **多批次独立成本核算与 0 成本缺失披露**：
   - 沉淀货值逐台（序列号）与逐批次独立汇总，不使用单一均价乘总数；
   - 历史导入未填采购价时，0 成本做缺失披露（返回 `knownAvailableValueCents`、`unknownCostQuantity` 与 `costComplete`），前台展示“已知货值”，不误导为完整零成本。
6. **服务端采购成本权限严格硬隔离**：
   - 接口鉴权基于 `inventory:view`；
   - 在服务端校验当前用户是否具备 `procurement` 权限（或管理员身份）：无权限者，所有成本字段返回 `null`，前端隐藏金额列与金额标签，杜绝网络抓包越权。

---

## 二、 阈值配置体系（前端可调，存 `localStorage`）

参考公开信息获客配置面板，所有分段和门槛均提供默认值，支持在前端微调并按账号隔离持久化：

### 1. 资金沉淀门槛（金额分档）
- `highTiedUpWan`（重大资金沉淀门槛）：默认 **10** 万元（可调）。
- `mediumTiedUpWan`（高资金占用门槛）：默认 **5** 万元（可调）。
- 普通/小额占用：< `mediumTiedUpWan`。

### 2. 库龄阶梯门槛（基于入库日期 `inbound_date`）
- `deadAgingDays`（严重积压门槛）：默认 **360** 天（1年以上，长期资金占用且面临更新换代风险）。
- `warningAgingDays`（预警呆滞门槛）：默认 **180** 天（半年以上，动销开始停滞）。
- `attentionAgingDays`（关注期门槛）：默认 **90** 天（超出常规交付准备期）。

### 3. 动销与周转窗口（向后端重新请求参数）
- `salesWindowMonths`（动销观察窗口）：默认近 **6** 个月（可调，改动后重新请求事实接口）。
- `overdueAllocationDays`（超期锁库门槛）：默认锁库待发 > **60** 天（可调，改动后重新请求事实接口）。
- `slowTurnoverMonths`（周转缓慢存销比门槛）：默认现有可用库存预估消化时间 > **12** 个月（纯前端计算）。

---

## 三、 多维原子标签体系（前端纯函数生成）

前端基于后端客观事实及当前配置，自动渲染以下原子标签：

| 维度 | 原子标签 | 判定条件（基于当前配置与事实） | 业务说明 |
| :--- | :--- | :--- | :--- |
| **库龄** | `【超1年严重积压】` | 最长可用库龄 ≥ `deadAgingDays` (360d) | 长期滞留，资金占用高危 |
| | `【预警呆滞(半年+)】`| `warningAgingDays` ≤ 库龄 < `deadAgingDays` | 半年以上未有效消化 |
| | `【关注期(90d+)】`  | `attentionAgingDays` ≤ 库龄 < `warningAgingDays` | 需关注消化速度 |
| | `【正常周转】`      | 库龄 < `attentionAgingDays` | 正常周转备货 |
| **资金** | `【重大资金沉淀】`  | 已知可用货值 ≥ `highTiedUpWan` (10万) | 需有采购权限才计算展示 |
| *(需权限)*| `【高资金占用】`    | 5万 ≤ 已知可用货值 < 10万 | 较高资金占用 |
| | `【普通货值】`      | 已知可用货值 < 5万 | 零星或低单价库存 |
| **动销** | `【窗口期零动销】`  | `recentShippedQuantity` = 0 且 `activeContractPendingQuantity` = 0 | 完全无出库且无待交付需求 |
| | `【有待履约合同】`  | `activeContractPendingQuantity` > 0 | 已签合同待发，非完全死库存 |
| | `【周转缓慢】`      | 可用库存 ÷ 月均出库量 > 12 个月 | 备货远超当前出货速度 |
| | `【近期有出库】`    | `recentShippedQuantity` > 0 | 近期市场有自然消耗 |
| **形态** | `【序列号管理】`    | inventory_mode = 'serial' | 独立主机/高价值设备 |
| | `【数量批次】`      | inventory_mode = 'batch' | 批次管理的仪器或备品 |
| **履约** | `【存在超期锁库】`  | overdueAllocatedQuantity > 0 | 正交标签：存在锁库超期未发 |

---

## 四、 综合定位：去化紧迫度与交付滞留

### 1. 去化紧迫度定位（P0 / P1 / P2 / 正常互斥）
规则沿用现有获客分类模式：**维度内多选为 OR，维度间多选为 AND，从上到下短路匹配，命中首条即停止**。用户可在前端自由开关、调整顺序与修改文案。

* **🚨 🎯 P0 获客特急（全网雷达首选靶标）**
  - **默认触发条件**：
    - 可用库存 `availableQuantity > 0`；
    - 【重大资金沉淀】或【高资金占用】；
    - 且【超1年严重积压】或【预警呆滞(半年+)】；
    - 且【窗口期零动销】；
    - 且【序列号管理】。
  - **行动指南**：**全网获客第一优先级！** 将此品牌型号作为主关键词，在公开信息获客中重点扫描科研院所立项、意向与招标。

* **🔴 🔍 P1 重点去化（获客常规跟踪池）**
  - **默认触发条件**（严格收敛，金额只作优先调节，防高价新品误判）：
    - 可用库存 `availableQuantity > 0`；
    - 且**必须命中库龄风险、零动销或周转缓慢中的至少一项**；
    - 且【重大资金沉淀】或【高资金占用】。
  - **行动指南**：纳入获客日常匹配池。当爬取到相似技术参数需求时，系统优先匹配此型号。

* **🟡 📦 P2 常规呆滞（搭售促销与长尾备品）**
  - **默认触发条件**：
    - 可用库存 `availableQuantity > 0`；
    - 且命中【超1年严重积压】或【预警呆滞】；
    - 未命中 P0/P1 的其他库存（如小金额批次品）。
  - **行动指南**：单件货值相对较低，不占用独立全网获客算力，建议在成套方案报价中作为优惠配件消化。

* **🟢 ☕ 正常在库**
  - 未触发上述风险规则的正常周转库存。

### 2. 独立交付滞留判定（正交属性，非互斥枚举）
- **触发条件**：`overdueAllocatedQuantity > 0`（合同锁定超 `overdueAllocationDays` 未发货）。
- **行动指南**：客户方推迟收货或验收延缓，属于内部销售催交与履约跟进事项，不列入对外推销池。

---

## 五、 页面呈现与前端动态品牌透视

页面路径：`/inventory-aging`（挂载在「经营分析」或「库存管理」菜单下，按 `inventory:view` 控制可见性）。

```
+-----------------------------------------------------------------------------------------------+
|  [总自由沉淀货值: 68.5 万元*]   [🚨 P0 获客特急: 3 个型号 / 24.2 万元*]                       |
|  [🔴 P1 重点去化: 5 个型号 / 18.0 万元*]   [🔒 交付滞留: 2 笔合同 / 6.5 万元*]                 |
+-----------------------------------------------------------------------------------------------+
|  📊 品牌资金沉淀透视 (前端基于当前去化行动态计算: METER 45% | Campbell 28% | Decagon 15% | 其他 12%) |
|     * 标注: 已知成本货值占比 | 若存在零成本记录时提示: "部分库存成本待补"                      |
+-----------------------------------------------------------------------------------------------+
|  筛选: [全部] [🎯 P0 获客特急] [🔴 P1 重点去化] [仅看零动销] [有超期锁库] [品牌筛选]  ⚙️ 规则设置 |
+-----------------------------------------------------------------------------------------------+
| 定位    | 品牌 / 型号 / 规格   | 可用数 | 已知货值*   | 库龄/同档占比 | 动销(出库/待发) | 履约状态 | 操作 |
| [P0特急]| METER / ZL6 / 采集器 | 2 台   | 16,344 元   | 最长412天；1/2 | 0 出库 / 0 待发 | 正常     | 展开 |
| [P1重点]| Haglof / CO600 / ... | 3 台   | 28,430 元   | 210 天   | 1 出库 / 0 待发 | 🔒滞留1台| 展开 |
+-----------------------------------------------------------------------------------------------+
* 注：无 procurement 采购权限的账号，所有涉及成本货值的字段显示为“--”，隐藏金额标签。
```

1. **顶部 4 组 KPI 卡片**：
   - 自由在库沉淀总额（品类数与已知总货值，删除跨单位无意义件数加总；成本不完整时标注 `*含已知成本`）；
   - P0 获客特急货值 & SKU 数；
   - P1 重点去化货值 & SKU 数；
   - 交付滞留货值 & 涉及合同数。
2. **前端动态计算的品牌沉淀透视（绝不引入沉重第三方图表）**：
   - **完全由前端在内存中计算**：基于当前选中的去化范围（如全部积压、或仅 P0/P1），动态按品牌汇总已知沉淀金额，取 Top 5 品牌并计算比例；
   - 采用纯 CSS Flex 比例条 + Top 5 品牌彩色标签呈现；
   - 随用户筛选与阈值调整秒级联动，零后端重复请求。
3. **主明细列表与下钻**：
   - 列定义：`去化定位 Badge | 品牌/型号/规格 | 可用库存 | 已知货值(元) | 最长在库天数及达到当前库龄档位的可用数量/占比 | 动销情况 (出库量 / 活合同待发数) | 交付滞留标记 | 命中的原子标签群`；
   - 行展开（下钻）：展开后查看该产品下具体每一批次（批次号、入库日、库龄天数、可用量、单价、锁库明细）或每台序列号实物明细；
   - 快捷过滤：可一键筛选 `[全部]`、`[🎯 P0 获客特急]`、`[🔴 P1 重点去化]`、`[仅看零动销]`、`[存在超期锁库]`；
   - CSV 导出：一键导出当前分析清单（包含全部客观事实与分类结果）。
4. **规则配置抽屉（⚙️ 阈值与定位管理）**：
   - 包含金额阈值调整（10万 / 5万）、天数调整（360天 / 180天 / 90天）、动销观察窗口（1–36 个月）、超期锁库天数（1–365 天）；
   - 支持调整 4 套默认定位的判定条件、启停开关与行动说明文案。

---

## 六、 接口定义与公开信息获客衔接

### 1. 核心只读事实接口
`GET /api/v1/inventory/backlog`  
**查询参数**：
- `salesWindowMonths`（可选，默认 6，范围 1–36）
- `overdueAllocationDays`（可选，默认 60，范围 1–365）

```typescript
export interface InventoryBacklogFactItem {
  productId: number;
  brand: string;
  model: string;
  specification: string | null;
  inventoryMode: 'serial' | 'batch';
  
  // 库存数量事实 (单品内部同单位展示，不跨品类强行累加件数)
  availableQuantity: number;            // 合格待售未锁库可用数
  allocatedQuantity: number;            // 当前锁库占用总数
  overdueAllocatedQuantity: number;     // 锁库超 overdueAllocationDays 未发数量
  
  // 成本与货值事实 (服务端脱敏，无 procurement 权限返回 null)
  knownAvailableValueCents: number | null; // 逐台/逐批求和的已知可用成本
  unknownCostQuantity: number;             // 成本为 0/未补齐的可用件数
  costComplete: boolean;                   // 成本是否 100% 完整
  
  // 时间与库龄事实
  longestAgingDays: number;             // 最长未锁库存入库天数
  earliestInboundDate: string;          // 最早未锁入库日期 (YYYY-MM-DD)
  earliestAllocatedDate: string | null; // 最早未发锁库日期
  details: Array<{                     // 逐台/逐批客观明细，供前端按本地阈值计算混龄占比
    inboundDate: string;
    agingDays: number;
    availableQuantity: number;
  }>;
  
  // 动销事实
  recentShippedQuantity: number;        // 观察窗口内实际出库发货件数
  activeContractPendingQuantity: number;// 已签/履行中合同已购但未发货件数
}

export interface InventoryBacklogSummary {
  salesWindowMonths: number;
  overdueAllocationDays: number;
  totalSKUCount: number;                // 纳管去化品类数
  totalKnownAvailableValueCents: number | null; // 全盘已知沉淀金额
  costComplete: boolean;                // 成本是否全盘完整
}

export interface InventoryBacklogResponse {
  summary: InventoryBacklogSummary;
  items: InventoryBacklogFactItem[];
}
```

### 2. 为获客预留的只读“搜索种子”端点
`GET /api/v1/inventory/backlog/targets`

- **定位**：基于系统**统一基线规则**（非前端个性化规则）提炼的获客搜索种子清单。
- **输出格式**：
  ```typescript
  export interface InventoryBacklogTargetsResponse {
    asOfDate: string;                   // 提取日期 (YYYY-MM-DD)
    salesWindowMonths: number;          // 动销窗口基线 (如 6)
    selectionBasis: {
      minAgingDays: number;             // 基线库龄门槛 (如 180)
      requireZeroShipment: boolean;     // 必须零出库 (true)
      requireNoPendingContract: boolean;// 必须无活合同待履约 (true)
      minKnownValueCents: number;       // 基线货值门槛 (如 5000000 即 5 万元)
    };
    items: Array<{
      productId: number;
      brand: string;
      model: string;
      specification: string | null;
      availableQuantity: number;
      longestAgingDays: number;
      knownValueCents: number | null;
      recommendedKeyword: string;       // 推荐全网扫描关键词 (如 "METER ZL6 数据采集器")
    }>;
  }
  ```
- **权限与调用边界**：
  - 本端点复用标准系统权限验证（`requireAuth` + `inventory:view`，且要求具备采购成本权限，以防通过入选结果反推高价资产）；
  - **切片隔离边界声明**：本次库存切片**不修改获客模块的 `mcp-access.ts` 或现有机器凭据 Token 白名单**。获客 Agent 如何携带凭据访问此端点，留待后续获客 Agent 升级任务中内聚闭环，严禁跨模块混搭改动。

---

## 七、 实施与改动范围（给 Codex 的落地指引）

| 模块 | 涉及路径 / 文件 | 改动要点与边界 |
| :--- | :--- | :--- |
| **共享 Schema** | `shared/src/schemas/inventory-aging.ts` | 定义上述纯事实 DTO、搜索种子 DTO、双参查询校验。 |
| **后端聚合** | `api/src/db/repositories/inventory-aging.repository.ts` | 独立只读 SQL：聚合在库可用、各层成本（脱敏判断）、出库流水与有效合同待发需求。 |
| **后端路由与服务** | `api/src/modules/inventory/inventory-aging.service.ts` & `.route.ts` | 校验 `inventory:view` 权限；按 `canViewCost` 进行金额脱敏；实现主列表与 targets 种子两个端点。 |
| **前端分类引擎** | `web/src/modules/inventory/utils/inventory-classification.ts` | 纯前端纯函数：基于本地配置计算标签、P0/P1/P2 去化定位与 P3 交付滞留。 |
| **前端配置对话框** | `web/src/modules/inventory/components/InventoryAgingConfigDialog.vue` | 实现阈值配置、双参调整、定位规则管理、`localStorage` 持久化与重置。 |
| **前端页面呈现** | `web/src/modules/inventory/InventoryAgingPage.vue` | KPI 卡片、前端动态纯 CSS 品牌比例条、主明细表、批次下钻、筛选与 CSV 导出。 |

> **边界原则**：
> 1. **零数据库 Migration，零新表**：纯只读 SQL 聚合现有 `inventory_item`、`inventory_batch`、`delivery_item`、`contract_item`；
> 2. **零第三方重型图表库**：品牌沉淀透视采用纯原生 CSS 实现；
> 3. **权限严防死守**：无 `procurement` 权限者服务端拦截货值数据；
> 4. **零跨模块鉴权污染**：不改动获客模块 `mcp-access.ts` 或 session 逻辑。

---

## 八、 验收标准

1. **计算与业务防错**：
   - 新签合同待发货物准确体现在 `activeContractPendingQuantity` 中，不被误判为“零动销死库存”；
   - 刚入库的新品即使金额超过 10 万元，也不触发 P1 积压，必须同时命中库龄或动销风险；
   - 同一 SKU 新旧库存混合时，最长库龄仍承担预警作用，同时清楚展示达到当前库龄档位的可用数量和占比，避免把“1 件旧、99 件新”误读为整批均为旧货；
   - 同一产品若兼有“可用积压”与“超期锁库”，P0/P1 去化定位与 P3 滞留标记能清晰并存，互不掩盖；
   - 汇总卡片删除无意义的跨单位件数累加，仅呈现纳管 SKU 种数与已知总货值。
2. **权限隔离验证**：
   - 普通无 `procurement` 权限账号访问，服务端返回的金额为 `null`，页面显示 `--` 且无金额标签；抓包确认无成本数据泄漏。
3. **前端灵动响应与持久化**：
   - 用户修改金额或库龄阈值，列表与品牌比例条在前端瞬间重新计算并联动展示，刷新页面依然有效；
   - 用户修改动销观察窗口（`salesWindowMonths`）或超期锁库天数（`overdueAllocationDays`），页面带参重新请求后端并刷新统计。
4. **性能基线**：
   - 单次只读 SQL 聚合无 N+1 查询，记录实际聚合耗时，当前生产数据规模下整体页面交互响应在 1 秒以内。
