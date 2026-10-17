# 原始到款误录撤回：交付及验收

日期：2026-10-17。依据：[简化计划 V1.1](2026-10-17-business-undo-expansion-plan.md)第 6 节。用户授权使用子代理，主代理负责调度、最终审查与发布。本次交付首项到款撤回；发货、收货及其他动作尚未接入。

## 业务结果

- 管理员在操作记录的原始到款登记 `payment_receipt.create` 上选择“检查撤回到款”，查看合同、到款日期与金额，填写原因后作废该笔误录；保留原记录和来源关联审计。
- 有效冲正、已作废、冲正记录本身均不允许再次撤回。所属合同已完成、取消或归档时拒绝；当前完成须先走 U01 撤销完成，归档须先恢复。历史合同不能因此绕过 U01 原限制。
- 使用当前有效状态判断下游，不凭历史完成日志永久阻塞。U01 已撤回完成、合同恢复执行中后，重新检查到款可通过。无关的后续操作不算下游。
- 预览后的合同版本变化、有效冲正、新完成、管理员失效或来源变化都会在执行中拒绝；业务反向与成功审计同一个 D1 batch 提交。相同请求重试返回原结果；原到款只实际作废一次。

## 最小实现与审查

调用链：`AuditLogsPage → foundation 类型化客户端 → 原 system undo 路由显式分派 → PaymentUndoService → 现有 PaymentService.voidReceipt → D1 batch`。合同仍调用原 ContractUndoService。

- 新增 `api/src/modules/contract/payment-undo.service.ts`、`api/src/db/repositories/payment-undo.repository.ts`、`shared/src/schemas/payment-undo.ts` 和 `tests/integration/payment-undo.test.ts`；修改原入口、共享导出/动作中文名称和原回款服务/仓储。
- 预览和旧作废/冲正 API 共用到款变更检查；事务内复用同一合同可修改 SQL。删除旧冲正重复预检，原接口错误码映射保留。禁止作废冲正记录，封住“原款冲正→重录→作废冲正→原款重新计入实收”的根因。
- 仅给到款作废增加必要来源、版本、当前管理员与请求键守卫；消费由原款未作废条件在同批中保证，无新增表、字段、状态枚举或 migration。没有通用撤销平台、依赖图、自动级联、整行快照恢复或新模块历史高水位。
- 独立审查推动修复同键请求在资格检查、作废预检、实际事务三个并发窗口的回放问题。主代理桌面复核另外发现作废前快照缺少 contractId 导致虚假差异，已补齐并增加断言：撤回详情只显示 voidReason、voidedAt 的真实变化。
- 同步切片 3 的旧规则与 3C06 验收，删除“作废冲正使原款恢复”的过时要求；当前用户批准的 V1.1 为依据。

## 验证证据

| 检查 | 结果 |
| --- | --- |
| `pnpm test:integration tests/integration/payment-undo.test.ts tests/integration/slice03-payment.test.ts tests/integration/contract-undo.test.ts` | 后端子代理最终 3 文件、39/39 通过，6.87 秒，工具输出 chunk 8c40cb；没有独立日志文件 |
| 主代理审计差异修正后 `pnpm test:integration tests/integration/payment-undo.test.ts` | 22/22 通过，6.41 秒；`.probe/payment-undo-final-integration.log` |
| 类型检查、定向 ESLint/Prettier、改动 diff 检查 | 通过；最终发布流程再次执行全项目 typecheck |
| 真实本地桌面 | 完成合同阻塞、原因必填、响应丢失锁定原原因、原请求重试成功、已处理标记及来源关联下钻通过 |
| 响应丢失定量证据 | 首次服务端 200 后断开浏览器响应，重试共 2 次且请求体完全相同；有效实收 0，该原款作废审计仅 1 条；`.probe/payment-undo-browser-proof.txt` |
| 依赖审计 | `pnpm audit`：0 critical、11 high、9 moderate、3 low；既有测试/构建/ESLint 依赖及未启用的 Vue SSR 路径，未新增依赖或扩大升级范围；`.probe/payment-undo-audit.json` |

22 项到款测试涵盖权限与严格输入、无下游、完成及合法撤完成、归档/取消、有效冲正与旧 API 交叉、无关历史、来源缺证/篡改、批内竞争、故障回滚、相同键重试及不同内容冲突。窄屏/手机验收按用户既有决定排除。

桌面使用独立本地 D1 `.probe/payment-undo-local`，全部为虚构测试数据；未向远端业务库写测试数据。截图在 `output/playwright/payment-undo-downstream-blocked.png`、`payment-undo-response-loss.png`、`payment-undo-success.png`，主代理已实际查看成功截图。截图和临时证据均在忽略目录。

## Preview 与后续

- 最终发布 `pnpm ship:preview` 退出 0，类型检查、构建通过；远端迁移检查明确 `No migrations to apply`。
- Preview：<https://preview.crm.reading.trade>，Worker `dadcb10e-1c17-4368-b5f6-833d5cb7c52f`。最终发布日志 `.probe/payment-undo-ship-preview-final.log`。
- 没有生产发布、提交、推送、远端测试业务写入或部署后 HTTP/已登录远端业务探测。本地验收浏览器与该次隔离开发服务已关闭，测试证据保留在忽略目录。

后续按 V1.1 接无有效下游的发货、收货；有效签收/占用/设备关系存在就阻塞，不为此自动释放或补全整链。库存调整等已有问题仍留在各自动作实施时处理。
