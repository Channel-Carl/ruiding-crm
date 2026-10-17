# 业务撤销扩展实施交接

日期：2026-10-17。项目：`D:/RD业务/CRM系统`。用途：交给另一位 AI 继续实施。本文基于当前源码、工作区和已有发布记录；本轮仅编写交接，没有重新测试或验收远端业务。

> 进度更新（2026-10-17 后续实施会话）：第 4.1、4.2 节的**发货撤回**与**收货确认撤回**均已接入操作记录并通过定向集成测试与桌面验收，详见[发货与收货撤回交付](2026-10-17-delivery-receipt-undo-delivery.md)。后续接续从第 3 节表中“人工待办完成/取消”“售后处理记录”等未接入动作继续；本节 4.1/4.2 的“接手要做”条目已完成，可作参考不再重做。

## 1. 接手结论

**已完成合同完成撤销、原始到款误录撤回。下一批从发货、收货接入操作记录开始，复用现有冲销服务。**

用户明确要求：**“不要过度工程化。我们只要确保要撤回的操作没有下游就行。”**

执行规则：只撤当前选中的一步；无直接有效下游则允许，有则拒绝并说明原因。不做自动级联，不要求先补齐所有下游撤销功能。

先读项目 `AGENTS.md`、`memory/INDEX.md` 及相关主题。方案以[简化计划 V1.1](/D:/RD业务/CRM系统/docs/implementation/2026-10-17-business-undo-expansion-plan.md)为准，V1.0 的 E00、通用框架和整链前置要求已被用户纠正。计划第 6 节“下一步先到款”已经执行完毕，不要重复立项。

## 2. 当前成果、环境与工作区

### 已交付

| 操作 | 能力与边界 |
| --- | --- |
| 合同完成 `contract.complete` / `contract.complete_override` | 操作记录管理员预览/执行，`completed → performing`；保留原说明、回款、库存、发货和设备。固定历史合同边界、当前完成轮次、权限、版本和幂等继续有效 |
| 原始到款登记 `payment_receipt.create` | 操作记录管理员预览/执行，复用原误录作废；原款非冲正、未作废、无有效冲正且合同可修改时才允许。完成合同先撤完成，归档先恢复；已合法撤销的完成历史不永久阻塞 |

到款已同步约束旧作废/冲正 API，禁止作废冲正记录使原款重新计入实收。来源、当前管理员、合同版本、请求键及真实业务写入/审计在同一批次守卫；相同请求响应丢失后可回放原结果。未新增表、字段或 migration。

交付详见[合同 U01](/D:/RD业务/CRM系统/docs/implementation/2026-10-16-contract-undo-delivery.md)、[到款交付](/D:/RD业务/CRM系统/docs/implementation/2026-10-17-payment-undo-delivery.md)。到款交付内的 `dadcb10e` 是当时版本，随后重新发布的最新已确认版本如下。

- Preview：<https://preview.crm.reading.trade>，Worker `8f5d99aa-05f7-48d6-bb7c-6d3f7abc5012`。
- 最近发布：`pnpm ship:preview` 的 typecheck/build 通过、无待迁移；发布请求网络失败后复用构建重试 Wrangler，退出 0。日志：`D:/RD业务/CRM系统/.probe/payment-undo-preview-redeploy-20261017.log` 与同名前缀 `-retry.log`。
- 上述是本对话确认的发布记录，不是当前远端登录业务验收；本对话未发布到款扩展到生产，不替其他并发会话断言生产内容。
- 当前分支 `codex/global-relations-contract-undo`，HEAD `149971a`。**到款扩展仍是未提交/未跟踪文件，不能只 checkout 这个提交来接手。**
- 工作区同时有全局联查的既有源码、测试、交付文档和记忆改动。接手先看 `git status --short` / diff；不 reset、clean、stash 全工作区或用旧目录覆盖。换目录/工作树前先确保这些未提交成果完整保留。

到款相关改动位置：

- `D:/RD业务/CRM系统/api/src/modules/contract/payment-undo.service.ts`
- `D:/RD业务/CRM系统/api/src/db/repositories/payment-undo.repository.ts`
- `D:/RD业务/CRM系统/api/src/modules/contract/payment.service.ts`
- `D:/RD业务/CRM系统/api/src/db/repositories/payment.repository.ts`
- `D:/RD业务/CRM系统/api/src/modules/system/system.route.ts`、`audit.service.ts`
- `D:/RD业务/CRM系统/shared/src/schemas/payment-undo.ts`、`shared/src/index.ts`、`shared/src/labels/zh.ts`
- `D:/RD业务/CRM系统/web/src/modules/system/AuditLogsPage.vue`、`web/src/api/foundation.ts`
- `D:/RD业务/CRM系统/tests/integration/payment-undo.test.ts`

这些文件是接续参考，不要求复制到每个领域重新实现一套相同逻辑。

## 3. 还有哪些动作没接入

| 动作 | 领域页面已有能力 | 操作记录撤销入口 | 接续方式 |
| --- | --- | --- | --- |
| 发货误录 | 发货详情已有冲销 | 未接入 | 下一项，复用 `reverseDeliveryOrder` 并核对直接下游 |
| 收货确认 | 采购详情已有收货冲销 | 未接入 | 随后接入；局部修复历史失效依赖误拦 |
| 人工待办完成/取消 | 工作台已有重新打开 | 未接入 | 后续复用 `TaskService.reopen`，父业务控制的待办不独立撤 |
| 售后处理记录 | 售后详情已有作废处理记录 | 未接入 | 后续复用 `voidAction`，检查其自身任务及后续依赖 |
| 售后误结案 | 无专门撤结案动作 | 未实现 | 后续逐项设计；必须正确处理本次设备摘要/待办效果 |
| 交付签收 | 无专门撤签收动作 | 未实现 | 暂保持为发货撤回的阻塞，不作为下一批前置开发 |
| 设备安装/验收/调拨等事件 | 可登记正向事件 | 未实现按原操作撤回 | 按具体动作评估，不把新的正向事件冒充撤销 |
| 库存调整 | 有正向调整 | 未实现撤原调整 | 处理到这一项时修余额/流水重构口径根因，不阻塞发货/收货接入 |
| 其他采购、合同状态/明细、商机、活动与基础资料修改 | 各有日常编辑/取消等能力 | 未实现统一按原操作撤回 | 按需逐动作设计，不能承诺全部可撤 |

归档恢复只撤归档，不等于撤业务操作；商机 `reopen` 创建后续新机会，不恢复原机会。合并、拆分、删除恢复、账号凭据、系统任务不纳入本批。

## 4. 下一批实施：先发货，后收货

### 4.1 发货

入口与实现：

- `D:/RD业务/CRM系统/api/src/modules/delivery/delivery.route.ts`：`POST /deliveries/:id/reverse`，已有管理员冲销入口。
- `D:/RD业务/CRM系统/api/src/modules/delivery/delivery.service.ts` → `D:/RD业务/CRM系统/api/src/db/repositories/delivery.repository.ts` 的 `reverseDeliveryOrder`。
- `D:/RD业务/CRM系统/web/src/modules/delivery/DeliveryDetailPage.vue`：现成“发货误录冲销”。
- 原始主操作审计为 `delivery_order.created`，冲销主审计为 `delivery_order.reversed`；**注意不是 `delivery_order.create`。** 接入前核对真实来源和本次操作的关联子审计，只给可反向的主动作开放入口。

当前已核实：现有服务只允许未归档、版本匹配的 `shipped`，有任何签收记录即拒绝；按实际 issue 流水恢复库存，一次交付可跨多个批次，不能用明细首批次快照代替。原服务包含交付效果恢复及重新锁库。

接手要做：复用反向服务，为操作记录补资格预览、明确来源、执行守卫和已处理关联；核对实际依赖该次发货的签收、安装、验收、售后及后续同字段覆盖。不要认为“已有冲销服务”就已经满足全部 V1.1 验收。预览/执行共用规则，旧冲销接口同步必要约束，防止绕过。

有签收先拒绝即可，不开发撤签收；只恢复本次发货自身的效果，不为了放行上游额外释放占用或解绑其他业务关系。

### 4.2 收货

入口与实现：

- `D:/RD业务/CRM系统/api/src/modules/procurement/procurement.route.ts`：`POST /goods-receipts/:id/reverse`。
- `D:/RD业务/CRM系统/api/src/modules/procurement/procurement.service.ts` → `D:/RD业务/CRM系统/api/src/db/repositories/procurement.repository.ts` 的 `reverseGoodsReceipt`。
- `D:/RD业务/CRM系统/web/src/modules/procurement/PurchaseOrderDetailPage.vue`：现成“冲销收货”。
- 应撤的是确认入库 `goods_receipt.confirm`，不是创建收货草稿 `goods_receipt.create`；原反向审计为 `goods_receipt.reverse`，已有 `idempotencyKey` 机制，优先复用。

当前已核实：现有预检和批内守卫查询所有关联 `delivery_item` 及除原入库外的库存流水，可能因已冲销发货和成对反向历史仍在而永久误拦。只修此动作需要的有效依赖判断，**预检和批内 SQL 都要同步**。

有效交付、有效占用、活跃设备链接、其他有效库存变动仍应拒绝。失效判断须依据真实单据/反向关系，不能只按净数量为零忽略其他业务。证据不足时明确阻塞，不猜测放行。

发货冲销后原服务可能重新锁库；收货此时仍有有效占用，继续拒绝就是正确结果，不新增自动释放锁库来打通整链。

## 5. 实施方式与范围约束

沿用 `操作记录页面 → 类型化 API → system route 显式分派 → 领域 service/repository → D1 batch`。现有 GET `/api/v1/system/audit-logs/:id/undo-preview`、POST `/api/v1/system/audit-logs/:id/undo` 只分派合同与到款，新增动作需要同时更新：

1. `AuditService.withUndo` 的动作识别、列表批量已处理查询；不逐行调用预览。
2. 领域资格检查、当前来源/轮次与版本校验、反向服务及批内守卫；原记录保留，成功审计关联原来源。
3. 必要共享 DTO、类型化客户端及原页面文案。当前客户端函数是 `previewAuditUndo` / `executeAuditUndo`；联合类型为 `AuditUndoPreview` / `AuditUndoResult`，目前只含合同、到款，不能把新动作硬塞成到款分支。
4. 页面失败时保留原原因；结果未确认时冻结并重用原请求体/键。检查阶段、反向预检阶段、事务阶段遭遇同键并发，都应回放同一结果；同键异内容拒绝。

不重做 UI、不接全局联查、不建设通用框架或依赖图、不按 before_json 整行恢复、不统一增加启用高水位。合同已有历史边界继续保留；合法撤下游后的版本增加不应被误作永久阻塞。

权威顺序服从 AGENTS.md：当前用户指示、当前任务包、物理模型、技术架构、业务设计、记忆背景。不得擅改表/外键/冻结枚举/状态机；某具体动作确实缺必要设计时，只列该项最小设计变更，其他独立事项继续。

用户此前授权使用子代理并要求主代理调度、最终质量审查。若继续使用，按不重叠文件分工，统一 DTO 后再并行；最后由主代理核对实际 diff 与证据。不要让多个代理同时改 system route、共享导出或记忆，也不要为本轮文档交接自行创建新聊天或发消息给其他 AI。

## 6. 每个动作的必要验收

- 无直接有效下游：只撤一次，自身资金/库存/状态效果及真实前后审计一致；不产生虚假字段变化。
- 有直接有效下游：明确阻塞，无部分写入；旧业务接口也不能绕过。
- 下游已合法撤销：历史保留但不永久误拦；还有其他有效分支时仍拒绝。
- 预览后新增下游、修改对象、进入新轮次或撤权：执行拒绝；在 batch 前注入竞争来证明守卫真实有效。
- 重复点击、响应丢失、相同键竞争、不同键竞争及旧接口交叉调用：不重复反向；同键异内容冲突。
- 注入事务失败：业务和审计一同回滚；合同 U01 与到款撤回保持可用。

定向测试起点：`D:/RD业务/CRM系统/tests/integration/sc04-delivery.test.ts`、`sc03-procurement-remediation.test.ts`、`sc02-inventory.test.ts`、`inventory-fifo.test.ts`。其他动作再按需看 `slice02-work.test.ts`、`slice04-service.test.ts`、`slice04-asset.test.ts`。

已有证据：到款/原回款/U01 三组 39/39 通过；审计差异修正后到款 22/22 重跑通过，两次有重叠不能相加。日志、真实本地桌面响应丢失重试和截图定位见到款交付文档；不要把本地测试或部署成功说成远端业务验收。手机/窄屏测试已被用户明确排除，也不要求先跑全系统整链演练。

## 7. 发布与交付

文档接手阶段不测试/构建/部署。后续功能交付按当时用户范围和 AGENTS.md：默认 Preview，生产须当轮明确要求；必要定向测试通过后执行项目发布流程。无关功能不顺带重构/升级；已有依赖审计债务见到款交付。

```powershell
Set-Location 'D:/RD业务/CRM系统'
git status --short
```

预期：看到当前分支对应的未提交/未跟踪成果；清单可能随并发会话变化。发现他人改动先保护并协调，不能清空后开始。

```powershell
pnpm ship:preview
```

预期：typecheck、迁移检查/必要迁移、构建和 Preview 发布依次成功，退出 0 并返回新的 Worker 版本。无新 migration 时应无待迁移；有新 migration 必须先按项目边界批准。任何步骤失败先处理该步骤，不宣称上线；若仅发布网络失败且源码未变化，可保留已通过检查与构建，定位后重试发布，无需重跑无关测试。

不自动提交/推送/合 main，不进行部署后线上 HTTP 健康探测或远端造业务测试数据。交付只列实际支持动作、必要检查、版本与剩余限制，更新本项目相关记忆并读回核验。

## 8. 可直接交给接手 AI 的启动指令

> 请在 D:/RD业务/CRM系统 继续业务撤销扩展。先读 AGENTS.md、memory/INDEX.md 和 docs/implementation/2026-10-17-business-undo-handoff.md，以 V1.1 为准。合同完成及原始到款误录撤回已经完成，不要重做。先实施发货撤回接入操作记录，完成后继续收货确认撤回；复用现有反向服务，只检查直接有效下游，无则允许、有则明确拒绝，并在事务内重验。不要建通用框架、联查可视化、自动级联或释放占用，不要求先补签收撤销。保护所有未提交/未跟踪成果及全局联查改动。可以按不重叠范围使用子代理，由主代理负责调度和最终审查。按每个动作做必要定向测试和桌面验收，遵守项目 Preview/生产边界；缺必要模型/状态设计时仅提出该项最小变更，不擅改基线。交付后更新当前进度和项目记忆。
