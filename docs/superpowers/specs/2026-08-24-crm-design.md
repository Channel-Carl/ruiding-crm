# CRM 系统设计文档

- 日期：2026-08-24
- 状态：待用户终审
- 项目根目录：`D:\RD业务\CRM系统`

## 1. 背景与目标

4 人仪器代理公司（代理国外生态仪器，客户为国内高校与研究所），当前客户资料散落在微信/Excel 中、合同信息无规范登记、售后无跟踪。本系统目标：

1. 统一沉淀客户与联系人档案
2. 规范登记合同关键信息，以唯一合同号为索引可搜索
3. 以仪器为单位管理售后服务与保修期
4. 提供销售管道（商机）跟进与老板统计看板

## 2. 用户与规模

- 用户数：4 人，账号制登录；首个注册账号自动成为管理员
- 权限：管理员按「模块 × 动作」矩阵给每个账号分配权限
- 数据规模：千级（历史客户数百、联系人数千、年合同百余份），单实例 SQLite 完全胜任
- 使用场景：办公室 PC 浏览器为主，界面做基本响应式即可，不做原生移动端

## 3. 技术架构

```
浏览器（Vue 3 + Element Plus SPA）
   │ HTTPS
Cloudflare Worker（单一部署单元）
   ├─ 静态资产托管（前端构建产物 dist/）
   └─ Hono 路由提供 /api/*
        │
   Cloudflare D1（SQLite，免费额度 5GB）

Workers Cron：每日触发提醒扫描
```

- 采用 Worker + 静态资产方案而非 Pages + Worker 双部署：一个项目一条 `wrangler deploy`，部署与回滚最简单。
- 认证：用户名 + 密码注册/登录；密码用 PBKDF2（WebCrypto）加盐哈希；会话用 JWT 放 HttpOnly Cookie，有效期 7 天。
- 时区约定：所有日期语义均为北京时间（Asia/Shanghai）；Cron 定时为北京时间每日 07:00（即 UTC 23:00）。
- 仓库结构：monorepo，前端 `web/`，后端 `api/`，共享类型 `shared/`。

## 4. 数据模型（9 张表）

金额一律以「分」为单位的 INTEGER 存储，避免浮点误差。

### 4.1 account（账号）
| 字段 | 类型 | 说明 |
|---|---|---|
| id | INTEGER PK | |
| username | TEXT UNIQUE | 登录名 |
| password_hash | TEXT | PBKDF2 |
| display_name | TEXT | 显示姓名 |
| is_admin | INTEGER | 1=管理员 |
| permissions | TEXT(JSON) | `{模块: {view,edit,delete}}` |
| is_active | INTEGER | 停用开关 |
| created_at | TEXT | |

### 4.2 customer（客户）
id、name、type（高校/研究所/企业/其他）、province、city、address、remark、created_at、updated_at

### 4.3 contact（联系人）
id、customer_id→customer、name、title（职务/职称）、phone、email、wechat、remark、created_at

### 4.4 opportunity（商机）
| 字段 | 说明 |
|---|---|
| id、customer_id、owner_account_id | 归属客户与负责人 |
| title | 商机标题（通常含设备型号） |
| amount_cents | 预计金额 |
| tags | 自由标签，逗号分隔文本 |
| status | `open` 进行中 / `won` 成交 / `lost` 失败 |
| closed_date | 结局日期：标记成交/失败当天自动写入，「本月成交」统计依据此字段（可空） |
| expected_sign_date | 预计签约日期（可空） |
| remark、created_at、updated_at | |

### 4.5 contract（合同）
| 字段 | 说明 |
|---|---|
| id、contract_no | contract_no 格式 `RD`+YYMMDD+3 位序号，UNIQUE |
| customer_id、opportunity_id（可空） | 来源商机 |
| amount_cents、sign_date、payment_terms | 金额、签订日期、付款条款备注 |
| created_by_account_id、created_at | |

### 4.6 payment_installment（回款计划，独立成表便于逾期查询）
id、contract_id、seq_no（第几期）、due_date、amount_cents、status（`unpaid`/`paid`）、received_date（可空）、remark

### 4.7 instrument（仪器台账）
| 字段 | 说明 |
|---|---|
| id、contract_id、customer_id | customer_id 冗余存储便于按客户直查 |
| brand、model、serial_no | 品牌、型号、序列号 |
| install_date、warranty_months、warranty_until | 安装日期、保修月数；warranty_until=安装日期+月数，落库 |
| remark、created_at | |

保修状态不落库，查询时由 `warranty_until` 与当天比较动态得出（在保/过保），避免状态不同步。

### 4.8 service_log（服务记录）
id、instrument_id、type（维修/维护/耗材/其他）、log_date、description、handler（处理人）、is_charged（0/1）、fee_cents（默认 0）、created_by_account_id、created_at

### 4.9 reminder（站内提醒）
| 字段 | 说明 |
|---|---|
| id、type | `warranty_expiry` / `payment_overdue` |
| ref_table、ref_id | 跳转目标（instrument / contract） |
| dedup_key | UNIQUE，防重复生成，如 `warranty_expiry:instr:123` |
| message、remind_date、is_read、created_at | |

## 5. 关键业务规则

### 5.1 合同号生成
- 格式：`^RD\d{6}\d{3}$`，例 `RD260824001`
- 序号按北京时间当日重置：新建合同时在事务内 `SELECT MAX(序号) WHERE contract_no LIKE 'RD'||今日六位||'%'`，结果 +1，零填充 3 位
- 并发安全：D1 事务内完成查询与插入；冲突时重试一次

### 5.2 提醒生成（Cron 每日一次）
1. 仪器 `warranty_until - 今天 ≤ 30 天` 且未生成过 → 提醒「{品牌}{型号}(序列号) 保修将于 N 天后到期」，dedup_key 含仪器 id
2. 回款期 `due_date < 今天` 且 `status='unpaid'` 且未生成过 → 提醒「合同 {contract_no} 第 N 期回款已逾期 N 天」，dedup_key 含期次 id；已补收的提醒自动标记已读
3. 同一对象同一类型只保留一条未读提醒，绝不重复打扰

### 5.3 权限校验
- 模块：客户、商机、合同、仪器台账、系统管理、看板；动作：view / edit / delete
- 服务记录归属「仪器台账」模块
- 后端中间件对每个 `/api/*` 强制校验；管理员绕过所有限制
- 看板 widget 仅在对应模块有 view 权限时渲染

## 6. 页面清单（9 页）

| # | 页面 | 要点 |
|---|---|---|
| 1 | 登录页 | 登录 + 注册（仅当系统中尚无账号时开放注册，即首账号=管理员） |
| 2 | 首页看板 | 权限感知 widget：进行中商机按标签的数量/金额分布、本月成交（won 且本月更新）数量与金额、回款逾期列表、30 天内保修到期列表 |
| 3 | 客户管理 | 列表（名称/类型/省份筛选）；详情页 tab：联系人、商机、合同、仪器 |
| 4 | 商机管理 | 列表 + 标签/状态筛选；编辑字段见 4.4 |
| 5 | 合同管理 | 列表（合同号/客户/签订日期区间搜索）；新建自动出合同号；回款计划行内增删改 |
| 6 | 仪器台账 | 列表（序列号/品牌/型号/客户搜索，含保修状态列）；详情含服务记录时间线与录入表单 |
| 7 | 提醒中心 | 未读列表优先，点击跳转关联对象，一键标记已读 |
| 8 | 系统管理 | 账号列表、新建账号、重置密码、启停用、权限勾选矩阵 |
| 9 | 个人页 | 修改自己的密码 |

## 7. 测试策略

- 单元测试（Vitest）：合同号生成与并发、PBKDF2 哈希/验证、权限判定、保修截止日计算、提醒去重逻辑
- 集成测试：`@cloudflare/vitest-pool-workers` 驱动真实本地 D1，覆盖核心 API 的权限与 CRUD 流程
- 前端以手动验收清单为主（4 人内部工具，控制自动化投入）

## 8. 非功能需求

- 全套运行于 Cloudflare 免费额度（Workers 免费版每日 10 万请求、D1 免费 5GB/500 万行读每天），4 人使用余量巨大
- 部署：GitHub 仓库 + `wrangler deploy` 手动发布即可，不强制 CI
- 安全：JWT HttpOnly Cookie、PBKDF2 高迭代次数、全量参数化 SQL 防 注入、接口层权限校验

## 9. 明确不做（YAGNI）

- 不上传任何附件/合同扫描件（无 R2）
- 无邮件/短信推送（仅站内提醒）
- 无 Excel 导入导出（后续版本再议）
- 无字段级权限、无审批流、无多币种、无客户门户
- 不做多租户

## 10. 待定项

- 前后端框架最终确认：当前按推荐方案 Hono + Vue 3 + Element Plus 编写实施计划；若实施前更换框架，数据模型与业务规则不变
