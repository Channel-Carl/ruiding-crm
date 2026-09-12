# 代码健康度治理实施路线

> 编制日期：2026-09-11  
> 状态：待实施  
> 输入材料：根目录《代码健康度审计报告.md》、系统架构、物理数据模型、切片任务包、现有代码与测试  
> 本文件是实施规划，不修改业务代码，不触发部署。

---

## 1. 目标与成功标准

本轮治理不是追求“代码更漂亮”，而是优先消除会掩盖真实错误、制造财务假成功或持续放大修改风险的结构性问题。

完成后应达到：

1. 并发冲突只能在能够证明是版本守卫失败时返回 `STALE_WRITE`；普通 `NOT NULL`、外键或未知数据库错误不得被误报为并发冲突。
2. 回款计划、到款登记和冲正的唯一冲突均按具体约束和业务结果处理，不允许未知唯一冲突静默成功。
3. 核心批量写入仍保持“业务数据、关联数据、审计日志一起成功或一起回滚”，不得为了简化错误处理弱化原子性。
4. 列表 URL 同步和分页稳定逻辑形成小而清晰的共享能力，页面不再复制同一套 `setQuery` 和总数兜底代码。
5. 合同详情按业务区域渐进拆分，页面行为、权限、缓存失效、金额口径和状态机保持不变。
6. 历史权限和售后主设备兼容仅在完成设计变更与生产数据盘点后收敛，不直接删除生产兼容结构。
7. 每个批次可以独立测试、独立部署、独立回滚；不组织一次覆盖全站的“大爆炸重构”。

### 非目标

- 不改变商机、合同、回款、设备、售后状态机。
- 不修改 `api/src/lib/payment-sql.ts`、`deriveInstallmentStatus`、质保日期算法等冻结业务口径。
- 不修改或重编号 migrations `0001–0015`。
- 不借治理之机恢复已下线的科研项目、采购需求、8 阶段看板或健康度模型。
- 不把所有大文件一次性拆完；只拆有明确边界和回归保护的高风险热点。
- 不把 `payment` 查看权限与合同金额权限合并。

---

## 2. 对审计结论的实施判定

审计报告是问题线索，不是高于项目设计基线的实施指令。结合当前代码复核后，采用以下处理：

| 审计项 | 判定 | 实施口径 |
|---|---|---|
| P0-1 `guardedAuditStatement` 与 24 处宽泛异常捕获 | 修正后采纳 | 立即消除 24 处宽泛捕获；但不能简单在批次提交后看 `meta.changes`，否则已经写入的关联数据和审计无法回滚。先完成 D1 原子性方案门，再集中封装守卫批次。 |
| P0-2 `payment.service.ts` 吞掉 UNIQUE | 修正后采纳 | 区分三种场景。到款的同幂等键、同载荷重放是正确行为，应保留；默认计划并发创建和重复冲正只能在精确验证业务结果后返回成功/领域错误；其他唯一冲突必须暴露。 |
| P1-1 `service_case.asset_id` 双轨 | 需设计变更 | 当前设计明确把它保留为兼容主设备。先盘点消费者和一致性，再提交设计变更；未经批准不删字段、不停双写。 |
| P1-2 列表查询逻辑重复 | 采纳 | 先提炼最小的 URL query 与稳定分页原语，不做包办所有业务查询的巨型 composable。 |
| P1-3 `ContractDetailPage.vue` 巨型组件 | 采纳 | 按可独立回归的业务卡片分批拆，主页面保留详情 Query、权限和跨区编排。 |
| P1-4 `research` 兼容权限 | 部分采纳 | 历史 `research` 权限应通过数据迁移收敛；`paymentStatus` 对 `payment` 权限的兼容是现行业务规则，不得删除。两者必须拆成两个议题。 |
| P2-1 手写 API 类型 | 渐进实施 | 只在共享 DTO 已完整覆盖的模块替换，禁止用不准确的共享类型强行套用。 |
| P2-2 空 `catch` | 分类治理 | 不是一律删除容错；按“用户可恢复、允许降级、必须失败”分类，并为降级保留诊断信息。 |
| P2-3 废弃默认设置 | 采纳 | 先证明无读路径，再停止新环境写入；生产历史值是否清理由独立数据迁移决定。 |
| P2-4 `!important` | 按证据处理 | 只处理有真实覆盖冲突或组件升级风险的位置，不按数量做机械清零。 |
| P2-5 后端大 Service | 后置 | 等 P0 写入机制稳定后再按领域服务拆分，避免同时改变事务基础设施和业务编排。 |

---

## 3. 关键技术决策：P0-1 不能直接照抄审计建议

Cloudflare D1 的 `batch()` 会按顺序执行语句，任一语句失败会回滚整批；成功时才返回每条语句的结果。当前守卫利用失败中断批次，虽然错误识别方式过宽，但确实保护了“关联替换 + 主表 CAS + 审计”的整体原子性。

如果改成：

```text
执行整个 batch
→ 读取 UPDATE 的 meta.changes
→ changes = 0 时在 TypeScript 抛 STALE_WRITE
```

那么 TypeScript 抛错发生在数据库已经提交之后，不能撤销同一批次中的关联表写入和审计。因此该方案只适用于单条独立更新，不适用于现有 24 个批量写路径。

### 方案门 H-00 必须验证三种候选方案

| 方案 | 内容 | 评价 |
|---|---|---|
| A：集中式精确守卫 | 保留当前批次内失败回滚机制；由唯一基础设施函数生成守卫并只识别精确的 `audit_log.action` 守卫错误；业务 Service 不再匹配字符串 | 推荐的近期止血方案；无 migration，改动面可控，能立即阻止普通 NOT NULL 被误杀 |
| B：专用技术守卫 | 新增专用技术表或命名 CHECK/trigger，让并发失败拥有唯一、可判别的数据库信号 | 语义更干净，但需要设计批准和新 migration；必须先验证 D1/SQLite 错误文本与回滚行为 |
| C：直接 CAS + `meta.changes` | 主表 `UPDATE ... WHERE row_version` 后检查 changes | 只适用于没有其他原子写入的单语句路径；不得直接替代多语句批次守卫 |

H-00 的默认结论应为 A，除非本地 D1 与 Preview 探针能够证明 B 更稳定且迁移风险可接受。不要等待一个不存在的交互式事务 API，也不要用多次普通 `run()` 假装事务。

参考：Cloudflare D1 `batch()` 的事务与回滚语义，以及批次按语句返回 `D1Result.meta.changes` 的说明：

- https://developers.cloudflare.com/d1/worker-api/d1-database/#batch
- https://developers.cloudflare.com/d1/worker-api/return-object/

---

## 4. 总体批次与依赖

```text
H-00 基线与 D1 守卫方案门
  ├─ H-01 并发守卫集中治理 ── H-02 财务唯一冲突治理
  ├─ H-03 列表状态原语
  └─ H-04 合同详情渐进拆分

设计变更批准后：
  ├─ H-05 历史 research 权限收敛
  └─ H-06 售后设备关系收敛

上述稳定后：
  └─ H-07 P2 渐进治理
```

| 批次 | 优先级 | 规模 | Migration | 主要风险 | 前置条件 |
|---|---:|---:|---|---|---|
| H-00 基线与方案门 | P0 | S | 默认否 | 选错 D1 原子性方案 | 无 |
| H-01 并发守卫集中治理 | P0 | L | 取决于 H-00 | 核心写入部分提交或错误误分类 | H-00 |
| H-02 财务唯一冲突治理 | P0 | M | 预计否 | 重放失效、假成功、金额事实错误 | H-01 的错误分类基础能力 |
| H-03 列表状态原语 | P1 | M | 否 | URL/分页回归 | 当前列表相关未提交改动先合并或明确隔离 |
| H-04 合同详情渐进拆分 | P1 | L，分 3 次 | 否 | 表单状态、权限、缓存失效回归 | 现有合同 E2E 基线通过 |
| H-05 历史权限收敛 | P1 | M | 是 | 老账号丢权限、唯一键合并 | 设计变更批准、生产数据盘点 |
| H-06 售后设备关系收敛 | P1 | L | 是 | 旧链接/报表失效、主设备语义丢失 | 设计变更批准、消费者盘点 |
| H-07 P2 渐进治理 | P2 | 持续 | 视子项 | 范围膨胀 | H-01/H-02 稳定 |

---

## 5. 分批实施任务包

### H-00：建立基线并完成 D1 守卫方案门

#### 实施动作

1. 先处理工作区隔离：当前通知中心、工作台、首页、商机页面与测试存在未提交改动，实施代理不得覆盖；H-03 涉及的 `NotificationsPage.vue`、`OpportunitiesPage.vue` 必须等这些改动合并或明确接续后再动。
2. 固化当前数量基线：`guardedAuditStatement` 调用点、`NOT NULL constraint failed` 捕获点、相关 Service、相关并发测试。
3. 新增最小探针测试，分别证明：
   - 守卫失败时，守卫前后的所有写入和审计均回滚；
   - 普通业务字段 NOT NULL 失败不会被识别为 `STALE_WRITE`；
   - 外键失败不会被识别为 `STALE_WRITE`；
   - 成功批次可以读取目标 CAS 语句的 `meta.changes`，但批次后抛错不能回滚已提交内容。
4. 记录方案结论、错误签名和 D1 本地/Preview 一致性。若选择 B，先提交设计变更请求，不在同一任务顺手新增表。

#### 重点文件

- `api/src/db/transaction/audit-and-settings.ts`
- `tests/integration/concurrency-guards.test.ts`
- `tests/integration/slice02-guard-probe.test.ts`
- `docs/architecture/2026-08-24-system-architecture.md`（仅在批准设计变更后更新）

#### 完成门

- 形成明确的 A/B 选择和测试证据。
- 在方案确定前，不批量替换 24 处捕获逻辑。
- 无生产数据库写入。

---

### H-01：并发守卫集中治理

#### 目标结构

建议形成一个基础设施入口，例如：

```text
runGuardedBatch({
  db,
  statements,
  guard,
  staleError,
  resultIndexes
})
```

名称可以调整，但职责必须固定：生成/插入守卫、执行批次、只翻译已证明的守卫失败、返回批次结果。Service 不再知道底层 SQLite 的 NOT NULL 文本。

#### 实施顺序

1. 先实现共享的 D1 错误提取与精确分类函数，并写纯单元测试；禁止散落 `message.includes(...)`。
2. 先迁移一个低耦合写路径做样板，验证成功、过期版本、真实约束错误和批次回滚。
3. 按模块分组迁移：
   - 账号与权限；
   - 联系人与机构合并/关系替换；
   - 商机关系替换；
   - 设备与售后；
   - 合同；
   - 回款。
4. 每迁移一组就运行该模块集成测试，不在全部替换后才第一次验证。
5. 删除 8 个 Service 文件中的 24 处宽泛 `NOT NULL constraint failed` 捕获。
6. 保留 Service 自己能够证明的领域冲突映射，例如“最后一个管理员”“到款超额”，但它们必须由明确条件或精确守卫标识触发。

#### 必须新增的回归

- 过期 `rowVersion` → 409 `STALE_WRITE`。
- 目标记录已归档/状态改变 → 正确领域错误，不误报成功。
- 批次中人为注入普通 `audit_log` 之外的 NOT NULL 错误 → 500 `INTERNAL_ERROR`，所有写入回滚。
- 批次中人为注入外键错误 → 不转成 `STALE_WRITE`，所有写入回滚。
- 合并、关系全量替换、账号停用/重置密码等高风险路径仍满足现有 G01–G09 原子性断言。
- 成功写入恰好产生预期审计，不多写也不少写。

#### 验收命令

```text
pnpm typecheck
pnpm test -- tests/unit/<新增错误分类测试>
pnpm test:integration -- tests/integration/concurrency-guards.test.ts
pnpm test:integration -- tests/integration/slice02-guard-probe.test.ts
pnpm test:integration
pnpm build
```

该批次触及全局核心写入，发布前需要 Preview 原子性冒烟；通过后再按项目默认流程部署生产并观察 5xx、`STALE_WRITE` 和 D1 约束错误日志。

#### 回滚

- 无 migration 时优先回滚 Worker 版本。
- 若 H-00 选择了带 migration 的方案，必须先记录 D1 Time Travel bookmark；表结构保持向后兼容，使旧 Worker 可继续运行。

---

### H-02：财务唯一冲突与幂等治理

#### 场景一：默认回款计划 `ensureDefaultPlan`

- 唯一冲突后不能无条件 `return listInstallments()`。
- 只有重新查询确认“同一合同已经存在有效计划，且满足默认计划的不变量”时，才将它视为并发幂等成功。
- 其他 UNIQUE、NOT NULL、FOREIGN KEY 错误必须继续抛出，由全局错误处理记录真实原因。
- 增加两个并发请求只生成一组有效计划的测试。

#### 场景二：登记到款 `createReceipt`

- 保留 migrations 0012 已建立的 `(payment_installment_id, idempotency_key)` 唯一索引。
- 保留“同一幂等键 + 完全相同业务载荷 → 返回原记录”的语义。
- “同一幂等键 + 不同载荷”返回明确 409 领域冲突；如现有错误码没有准确 409 语义，在 `shared/` 增加专用错误码并同步测试，不用 422 模糊代替。
- 只有能够确认命中该幂等索引时才进入重放分支；其他唯一冲突不得伪装成重放。
- 到款超额仍必须让插入与审计整批回滚，不能退化为先查后写的竞态窗口。

#### 场景三：冲正 `reverseReceipt`

- 只有命中“同一原到款仅允许一个有效冲正”的唯一约束，或重新查询确认已有有效冲正时，才返回 `PAYMENT_REVERSAL_DUPLICATE`。
- 普通 NOT NULL 和其他 UNIQUE 不得被吞掉。
- 双并发冲正必须只成功一次，原始到款事实链不可修改或删除。

#### 必须新增的回归矩阵

| 场景 | 预期 |
|---|---|
| 相同幂等键、相同载荷重试 | 返回同一 receipt id，不新增审计或金额 |
| 相同幂等键、不同载荷 | 409，原记录不变 |
| 不同幂等键、累计金额超计划 | 422 `PAYMENT_OVER_RECEIPT`，无部分写入 |
| 默认计划双并发创建 | 只存在一组有效计划；第二个请求只在验证结果一致后成功 |
| 同一到款双并发冲正 | 只存在一个有效冲正；另一个请求得到领域冲突 |
| 注入非预期 UNIQUE/NOT NULL | 不能返回 2xx，日志保留真实错误类别 |

#### 重点文件

- `api/src/modules/contract/payment.service.ts`
- `api/src/db/repositories/payment.repository.ts`
- `shared/src/schemas/errors.ts` 或现有错误码定义文件
- `tests/integration/slice03-payment.test.ts`
- `tests/integration/concurrency-guards.test.ts`
- `tests/e2e/slice03-journeys.spec.ts`

#### 验收命令

```text
pnpm typecheck
pnpm test:integration -- tests/integration/slice03-payment.test.ts
pnpm test:integration -- tests/integration/concurrency-guards.test.ts
pnpm test:e2e -- tests/e2e/slice03-journeys.spec.ts
pnpm build
```

发布后重点观察到款创建、默认计划、冲正接口的 409/422/500 分布和审计数量，不根据“请求没报错”判断财务写入成功。

---

### H-03：提炼列表 URL 与分页稳定原语

#### 设计原则

不要一开始设计一个接管所有 Vue Query、筛选、分页、排序和业务 DTO 的万能 `useListPageQuery<T>()`。11 个页面的筛选结构并不完全一致，过度抽象会把页面差异变成大量参数和条件分支。

先提炼两个正交的小能力：

1. `useListRouteQuery()`：负责删除空值、序列化字符串/数字、复位页码、`router.replace` 和避免同值导航。
2. `useStablePageMeta()`：只负责请求切换期间保留最近一次有效 `total/page`，与 Vue Query 的 `placeholderData: keepPreviousData` 配合。

#### 迁移顺序

1. 选一个简单页面和一个复杂页面建立 API，例如 `ProductsPage.vue` + `ContractsPage.vue`。
2. 验证浏览器前进/后退、复制 URL、刷新恢复、切换筛选回第一页、翻页时总数不归零。
3. 再迁移其余页面：资产、联系人、通知、工作台、应收、归档、审计、商机、售后。
4. 迁移完用 `rg` 证明页面级重复 `setQuery` 已清理；只保留确有不同语义的局部封装。

#### 验收

- 所有列表保留分页、加载态、空态和错误态。
- 请求切换期间不跳回第一页，不把总数瞬间显示为 0。
- URL query 中不保留空字符串、`undefined`、默认页码等噪声。
- 浏览器前进/后退能恢复筛选和页码。
- 不改变后端 API、DTO 或业务筛选含义。

#### 测试

- 为纯 query 规范化函数增加单元测试。
- 扩充至少一条 E2E 覆盖“第二页 → 改筛选 → 回第一页 → 浏览器后退恢复”。
- 运行 `pnpm typecheck`、相关 E2E、`pnpm build`。

---

### H-04：渐进拆分合同详情

#### 拆分边界

主页面保留：

- 路由参数和详情 Vue Query；
- 当前账号权限与字段级权限；
- 跨区域 mutation 编排和统一缓存失效；
- 页面级加载、404、403 和错误态；
- 需要多个卡片共同参与的状态机动作。

子组件负责自身展示、表单草稿与显式事件，不直接访问路由，不自行 `fetch`，不复制合同详情数据为第二个真相源。

#### 三次独立交付

1. **H-04A 低耦合弹窗与展示块**  
   提取完成条件弹窗、状态操作区和纯展示摘要。先建立 Props/Emits 规范，不改业务逻辑。
2. **H-04B 发货与质保区域**  
   提取 `ContractShipmentPanel`、`ContractWarrantyForm`；质保算法继续调用现有共享函数，缓存失效仍由容器统一触发。
3. **H-04C 产品与回款区域**  
   提取产品行管理和回款展示/登记入口。金额仍为整数分，`payment`/合同金额字段权限必须保持现状。

可根据代码实际边界调整组件名，但不得用一个新的 1500 行 composable 把上帝组件从模板搬到脚本。

#### 每次交付的完成门

- 只做等价搬迁，不混入视觉改版、字段新增或状态机修改。
- 合同草稿编辑、签署、发货、质保、登记到款、完成检查、作废/恢复主路径通过。
- 无权限账号仍看不到合同金额、实际合同额、甲方或回款状态等受控字段。
- mutation 成功后列表、详情、时间线、设备/回款关联缓存按原规则刷新。
- 主文件明显下降，新增子组件职责单一；以可读边界为准，不为达到行数指标机械切碎。

#### 验收命令

```text
pnpm typecheck
pnpm test:integration -- tests/integration/slice03-contract.test.ts
pnpm test:integration -- tests/integration/permissions.test.ts
pnpm test:e2e -- tests/e2e/slice03-journeys.spec.ts
pnpm build
```

---

### H-05：历史 `research` 权限收敛（需设计变更）

#### 为什么不能只执行一条 UPDATE

同一账号可能同时存在 `research` 和 `opportunity` 两行，直接 UPDATE 会触发 `(account_id, module)` 主键冲突；同时共享枚举、管理员权限矩阵、数据库 CHECK 和测试仍包含 `research`。因此必须做合并迁移，而不是单条重命名。

#### 设计变更请求应明确

1. 合并规则：同账号两行权限按 `can_view/can_edit/can_archive` 的最大值合并到 `opportunity`，更新时间和操作者字段如何取值。
2. 是否在同一次 migration 重建 `account_permission`，从 CHECK 中删除 `research`。
3. 回滚兼容：旧 Worker 是否仍能在新表上运行；若不能，发布窗口和回滚步骤是什么。
4. 生产盘点 SQL：仅 research、仅 opportunity、两者同时存在、无任何机会权限的账号数量。

#### 批准后的实施动作

- 新增下一号 migration，绝不修改 0009 或 0015。
- 更新 `shared/src/enums/modules.ts`、Drizzle schema、权限管理 UI 和测试。
- 将机会路由从 `requireModuleAny(['opportunity', 'research'], ...)` 改为 `requireModule('opportunity', ...)`。
- 删除只为 research 兼容存在的测试，新增迁移前后权限不降级测试。
- **保留** `loadContractFieldAccess` 中 `payment` 查看权限对 payment status 的授权；这是独立业务规则。

#### 验收

- 迁移后不存在 `module='research'`。
- 原仅有 research 权限的账号拥有不低于原值的 opportunity 权限。
- 同时存在两行的账号成功合并且不报唯一冲突。
- 权限管理 UI 不再展示 research。
- payment 权限、合同字段权限和金额脱敏测试全部保持通过。

---

### H-06：售后设备关系收敛（需设计变更）

#### 第一阶段：只读盘点，不改结构

1. 搜索 API、前端、Cron、报表、深链和测试中 `service_case.asset_id` / `assetId` 的所有消费者。
2. 在本地和经授权的生产只读查询中检查：
   - `asset_id` 与 `service_case_asset.seq_no=1` 不一致的数据；
   - 没有关联表行的售后单；
   - 重复或断裂关联；
   - 外部书签/旧客户端是否仍依赖详情 DTO 的 `assetId`。
3. 明确“主设备”是否仍有业务语义。如果有，不应删除字段，而应把它正式定义为 primary asset；如果没有，才进入退役设计。

#### 第二阶段：兼容读，单源写

只有设计批准后才能实施：

- 关系集合以 `service_case_asset` 为唯一事实源。
- 详情 DTO 的兼容 `assetId` 可在过渡期从 `assets[0]` 派生，不再作为独立读源。
- 写入先停止依赖旧列，但 migration 和 Worker 发布顺序必须保证新旧版本可兼容。
- 增加一致性探针和生产观测期，不立即删列。

#### 第三阶段：物理删除

在确认至少一个发布周期没有旧消费者后，另开 migration 重建表删除旧列。该步骤必须有 Time Travel bookmark、数据校验、回滚 Worker 与恢复方案，不与第二阶段同批上线。

#### 验收

- 多设备顺序稳定，1–50 台限制不变。
- 合同、设备、售后详情及筛选均以关系表得到一致结果。
- 历史售后单无丢失、无孤儿关系。
- 旧深链在约定兼容期内仍可工作。

---

### H-07：P2 渐进治理

按以下顺序穿插，不单独发起全库机械重写：

1. **共享 DTO 收敛**：合同 → 回款 → 商机 → 售后。每个模块先补齐 shared 导出和响应契约测试，再替换前端手写 interface。
2. **异常降级规范**：建立三类规则：关键写入必须失败；关键读显示错误态；非关键辅助数据允许降级但记录 requestId/开发 warning。逐个替换裸 `catch {}`。
3. **废弃设置**：确认 `opportunity.stale_days_by_stage` 无读路径后，从默认初始化删除；生产历史值是否删除单独评估。
4. **样式覆盖**：优先迁移 Dialog 宽度等可由 Element Plus CSS 变量表达的规则；每改一组做桌面和手机视口冒烟。
5. **后端 Service 拆分**：最后再提炼签署编排、应收查询等领域服务；Route → validator → service → repository → D1 分层不变。

---

## 6. 测试与发布策略

### 每个代码批次的最低门槛

```text
pnpm lint
pnpm typecheck
pnpm test
pnpm test:integration
pnpm build
```

按改动范围补充相关 E2E。H-01、H-02、H-05、H-06 属于高风险批次，必须执行目标 E2E 和 Preview 冒烟；不能用纯单元测试替代真实 D1 batch 行为验证。

### 含 migration 的发布顺序

1. 本地应用 migration 并跑 schema/migration/权限或售后专项测试。
2. 检查 migration 是否向后兼容旧 Worker。
3. 获取生产 D1 Time Travel bookmark 并记录。
4. 应用 Preview migration、部署 Preview、执行专项冒烟。
5. `pnpm typecheck` 通过后应用生产 migration。
6. `pnpm deploy:prod`，记录 Worker 版本 ID 与 https://reading.trade。
7. 执行只读校验和一条授权的核心写入冒烟，观察结构化日志。

### 不含 migration 的发布顺序

按项目默认要求执行 `pnpm typecheck` 和 `pnpm deploy:prod`；高风险批次先在 Preview 验证。若用户当轮明确要求“先别部署”或“本地就好”，则停止在本地验证结果。

### 回滚原则

- 代码问题优先回滚 Worker，不先改生产数据。
- migration 必须设计为扩展优先、删除后置，确保至少一个发布周期可回滚 Worker。
- 发现财务事实可能错误时立即停止后续批次，先核对审计日志、到款原始记录和有效实收，不用数据脚本自动“修正”。

---

## 7. 建议的实际开工顺序

1. 先做 H-00，确认守卫方案和错误签名。
2. 实施 H-01；这是后续财务错误分类的基础。
3. 实施 H-02，并单独观察一个发布周期。
4. 当前通知/商机未提交改动稳定后，实施 H-03。
5. H-04A、H-04B、H-04C 分三次交付，不与合同新功能同批。
6. 同时准备 H-05、H-06 的设计变更与生产只读盘点；批准后各自独立 migration、独立发布。
7. H-07 作为日常维护预算逐模块推进，不设“全库一次清零”目标。

推荐第一次实施任务只选 **H-00 + H-01 的一个样板模块**。在 D1 原子性证据和基础设施接口稳定前，不应一次改完 24 个调用点。

---

## 8. 每批交付报告模板

每个任务完成时必须报告：

1. 完成的验收项。
2. 修改文件和 migration；没有 migration 也要写明。
3. 运行的命令及结果。
4. Preview/生产部署结果、Worker 版本 ID 和 https://reading.trade；未部署需说明用户指令或阻塞。
5. 已知限制和未完成项。
6. 是否偏离设计；没有也要明确写“无偏离”。
7. 若涉及 H-01/H-02，附并发失败、真实约束失败、审计和回滚四类证据。

---

## 9. 保护边界

实施期间继续遵守以下不可顺手修改的边界：

- `api/src/lib/payment-sql.ts` 的有效实收单源 SQL。
- `api/src/lib/payment-status.ts` 的冻结状态推导。
- `api/src/lib/warranty.ts` 的月末截断算法。
- migrations `0001–0015`。
- `service_case.asset_id` 和 `research` 权限的物理结构，直到设计变更获批。
- `payment` 查看权限与合同金额权限分离规则。
- U-15 客户 360 独立回款入口、U-40 通知 resolve 权限改造仍按用户决定暂缓。

