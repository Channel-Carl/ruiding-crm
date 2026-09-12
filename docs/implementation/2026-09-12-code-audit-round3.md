# 第三轮代码审计：两轮整改后的回归与遗留缺陷

审计日期：2026-09-12。审计对象：`fix/code-health-round2`，HEAD `beeb17b`。工作区开始时干净。

对比范围：第一轮 `1ce4ae4 → 39615fa`，第二轮 `39615fa → beeb17b`；合并差异涉及 68 个文件，并沿调用链检查相关旧代码。设计依据为当前业务基线、物理模型、架构和 H-00～H-07 治理任务包。本轮为代码审计，不修改业务代码、不合并、不部署，不访问生产业务数据。

## 结论

仍有实质性维护债务，而且整改确实引入了错误。本次确认 **5 个业务缺陷（2 个第一轮回归、3 个遗留并发缺陷）**，另确认 **1 项第二轮整改的错误识别实现不成立**。没有确认需要标为 P0 的缺陷。

不建议把当前分支当作“治理已经完成”直接验收；优先处理回款幂等和事务完整性，再继续结构拆分。当前代码已有的类型检查和全部单元、集成测试通过，不能据此推断以下边界正确。

## 确认的问题

### R1 · P1 · 第一轮回归：登记到款重试使用不同幂等键

位置：[ContractDetailPage.vue:686](D:/RD业务/CRM系统/web/src/modules/contract/ContractDetailPage.vue:686)，相关状态位于 154、689 行。引入提交：`df65ce2`。

拆分前打开登记弹窗时生成并保存 `receiptIdempotencyKey`，提交失败后保留。拆分后子组件打开弹窗不再初始化该键，父页面只剩初始化空字符串和成功后清空；每次提交通过 `receiptIdempotencyKey.value || crypto.randomUUID()` 临时生成一个新键，未写回状态。

触发：期次剩余额度至少能容纳两次本次金额；第一次请求已被服务端提交，但客户端没收到响应；用户保留表单再次保存。后端按两个不同幂等键接受两笔到款，超额守卫无法识别这种额度内的重复记账。

验证：从基线和当前 Vue 文件中通过 TypeScript AST 提取真实提交函数，在隔离上下文模拟第一次响应丢失。旧版两次键相同；新版两次键不同。模拟幂等账本中，100 元重试变成两条记录、200 元。此处为实际函数执行加模拟 API，未声称浏览器或生产账本已发生重复。

修复方向：让弹窗会话持有稳定请求键，失败重试复用；成功或明确开始新登记时才换键。应补前端“提交已落库但响应丢失”的测试。

### R2 · P1 · 遗留：设备状态并发失败仍提交历史与审计

位置：[asset.service.ts:898](D:/RD业务/CRM系统/api/src/modules/asset/asset.service.ts:898)，生命周期批次 UPDATE、历史 INSERT 和审计拼装位于 851～898 行。相关实现可追溯至 `044ee5e`，非两轮整改新引入。

`lifecycleEvent` 的主表 UPDATE 使用版本条件，但 `asset_history` 和审计 INSERT 无条件执行。整个 batch 已提交后才检查 `results[0].meta.changes`，此时抛出 `STALE_WRITE` 无法撤销历史和审计。影响交付、安装、验收、调拨、退役等复用该方法的动作。

本地 D1 验证：读取设备后、进入 batch 前将版本加一，再调用真实 `AssetService.recordDelivery`。结果为：

```json
{"error":"STALE_WRITE","deliveryDate":null,"phantomHistory":1,"phantomAudit":1}
```

设备没有交付成功，却留下已执行交付的记录，重试会进一步污染历史。修复方向：在同一 batch 内加入版本/状态守卫，失败须回滚整批；不能仅保留提交后的 changes 检查。

### R3 · P1 · 遗留：待办完成遇到并发更新时假成功

位置：[task.service.ts:408](D:/RD业务/CRM系统/api/src/modules/work/task.service.ts:408)，完成入口 420 行；前端成功提示 [WorkbenchPage.vue:393](D:/RD业务/CRM系统/web/src/modules/work/WorkbenchPage.vue:393)。核心逻辑可追溯至 `095c9e8`。

`transition` 先插普通审计，再执行带版本条件的 UPDATE。它既没有事务内版本守卫，也不检查 UPDATE 是否影响记录。两人同时处理待办时，后到的请求即使 UPDATE 命中零行，仍返回 200 和当前对象，前端显示“已完成”。数据库状态可能仍为 pending 或已被另一人取消，审计却记录完成。

本地 D1 验证：在真实 `TaskService.complete` 的 batch 前将版本加一。调用正常返回 `status: pending`，数据库新增一条 `task.complete` 审计。

修复方向：将版本及允许的当前状态作为 batch 内前置条件；零更新必须冲突，审计必须随失败回滚。`complete/cancel/reopen` 应一起覆盖。

### R4 · P1 · 遗留：草稿期次并发取消后仍可登记到款

位置：[payment.service.ts:550](D:/RD业务/CRM系统/api/src/modules/contract/payment.service.ts:550)，批次外取消校验在 504～509 行；守卫绑定之前读取的额度在 563 行。额度守卫来自 `e4ac764`，非两轮整改新引入。

登记前会检查期次未取消，但批次内只检查金额合计不超过之前读取的上限，不重新检查期次取消状态。另一请求可在预检查与 batch 之间取消一个无到款的草稿期次，登记随后仍然成功，形成“已取消期次下新增有效到款”的矛盾状态。

本地 D1 验证使用真实业务服务交错执行：构造草稿合同与无到款期次；在 `registerReceipt` 的 batch 前调用 `cancelInstallment`，再恢复登记 batch。结果 `cancelled: true` 且 `receiptCreated: true`。

边界：初次探针使用已签合同，被现有“取消后计划总额必须等于合同额”校验拦截；随后收窄为业务明确允许的草稿路径并复现。不声称任意已签期次均可直接取消。

修复方向：在同一事务中校验期次仍有效、额度仍为当前值；取消路径也需在批次内检查有效实收为零，覆盖两种交错顺序。

### R5 · P2 · 第一轮回归：清空签署日期后静默使用今天

位置：[ContractDetailPage.vue:720](D:/RD业务/CRM系统/web/src/modules/contract/ContractDetailPage.vue:720)，子组件 [ContractSignDialog.vue:26](D:/RD业务/CRM系统/web/src/modules/contract/components/ContractSignDialog.vue:26)。引入提交：`df65ce2`。

Element Plus 日期控件清空后默认传 `null`，子组件将其透传给父页面；父页面的 `newSignDate ?? signDate.value` 将用户明确清空解释成“没有传参数”。父状态仍保留打开弹窗时的今天，因此绕过空值校验继续提交签署，并设置 `markLinkedOpportunitiesWon: true`。

验证：检查本机安装的 Element Plus 实现（`useEmptyValues(props, null)`），再对真实父页面函数进行基线/当前对照执行。基线清空后无 API 调用并显示日期警告；当前清空后调用 API、日期为 `2026-09-12`、不警告。未执行真实浏览器点击。

修复方向：显式处理 `string | null`；确认操作只接受弹窗当前的有效日期，不回退至旧父状态。

### R6 · P2 · 第二轮整改错误：CHECK 分类按表名匹配，实际 D1 返回表达式

位置：[guarded-batch.ts:36](D:/RD业务/CRM系统/api/src/db/transaction/guarded-batch.ts:36)，调用处 [task.service.ts:412](D:/RD业务/CRM系统/api/src/modules/work/task.service.ts:412)、[account.service.ts:572](D:/RD业务/CRM系统/api/src/modules/system/account.service.ts:572)；测试 [d1-guard.test.ts:31](D:/RD业务/CRM系统/tests/unit/d1-guard.test.ts:31)。引入提交：`44c543b`。

新增助手的说明假设未命名表级 CHECK 返回表名，测试也直接构造 `CHECK constraint failed: task`。但在当前 migrations 完整应用后的本地 D1 上实际得到：

```text
D1_ERROR: CHECK constraint failed: (status = 'completed') = (completed_at IS NOT NULL): SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_CHECK)
D1_ERROR: CHECK constraint failed: (can_edit = 0 AND can_archive = 0) OR can_view = 1: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_CHECK)
```

两个错误分别经助手按 `task`、`account_permission` 匹配都返回 false。原先权限分支遇到上述 CHECK 会映射为校验错误，现在该错误识别失效；任务分支也没有达到整改声称的效果。

本项证明的是数据库错误分类与测试样本错误；不声称普通页面输入可绕过前置 validator 直接触发该约束，也不据此判定为权限绕过。应按真实错误签名处理，并由实际 D1 错误驱动分类测试；若需要新增命名约束，必须走设计变更和新 migration。

## 仍存在的结构债

| 热点 | 当前实测 | 判断 |
|---|---:|---|
| ContractDetailPage.vue | 2014 行，style 区块约 610 行 | 7 个子组件已提取，但主页面仍混合表单状态、保存流程、服务查询、设备序列号和大量样式；幂等键断链就是拆分边界不完整的实际后果。 |
| contract.service.ts | 1617 行 | 多种合同写入和跨模块编排集中；宜按稳定业务动作渐进收敛。 |
| opportunity.service.ts | 1398 行 | 状态、关联替换、产品方案、历史兼容集中。 |
| cron-dispatcher.ts | 905 行 | 多种扫描与通知规则集中；没有实测瓶颈证据，本轮不判定为性能故障。 |
| 事务写入模式 | guarded batch、普通 batch 后检查、独立 UPDATE 后写审计并存 | 比文件行数更紧迫；R2/R3 是已验证的功能性后果。 |
| 测试可信度 | 部分测试复制 SQL、共享可变 fixture、以串行调用命名为并发测试 | `slice03-payment.test.ts:348` 的默认计划“并发”测试实际先 await 第一次再调用第二次，未执行竞争窗口；31 行 CHECK 单测使用虚构签名。 |

`AssetService.generateFromContractItem` 还把设备 INSERT 和历史/审计分成两个 batch（682、699 行）；产品 UPDATE 后单独写审计（`product.service.ts:213` 起）也存在跨调用边界。此处记录为待专项注入验证的热点，不计入以上已复现缺陷数量。

## 对旧审计结论的纠正

1. **不能把保留 NOT NULL 守卫直接判定为 P0。** 治理任务包 H-00 明确允许方案 A：集中精确识别 `audit_log.action` 并保持批次内失败回滚。现有 helper 的保留符合方案；真正的问题是未覆盖的非原子写入路径。
2. **`useStablePageMeta` 并非全站采用，但未采用不等于有分页缺陷。** 当前 7 个页面、8 个调用（工作台两个列表），其余手动持有 total 的页面须按实际赋值行为判定。
3. **不能只以拆出文件数量或主页面减少行数宣告解耦完成。** 此次应补查跨组件的状态生命周期和失败重试，而不是继续机械搬模板。
4. **“CHECK 只报表名”是错误结论。** 已用当前 D1 实际约束错误推翻，项目记忆也同步更正。
5. `research` 权限别名、`service_case.asset_id` 和旧商机阶段字段属于兼容/设计变更议题，不能在一般清理中直接删除。

## 验证记录与限制

| 命令或探针 | 结果 |
|---|---|
| `pnpm typecheck` | 通过，包含 shared、web、api、backup-worker |
| `pnpm lint` | 0 error、3 warning（属性顺序） |
| `pnpm test` | 29 套件、113 测试通过 |
| `pnpm test:integration` | 39 套件、218 测试通过 |
| `pnpm build` | 通过 |
| TypeScript AST 提取真实页面函数并执行隔离探针 | 已确认 R1、R5，且与整改前函数对照 |
| 临时本地 D1 审计探针 | 最终 4 项完成，确认 R2/R3/R4/R6；其断言用于证明错误现状，不能称为修复验收 |
| E2E、真实浏览器交互、Preview、生产写入 | 本轮未执行 |

没有发现第二轮的 DTO 收敛、查询字符串工具提取、北京日期函数合并或删除零引用实现导致已验证的运行回归；这不等于对全库所有路径作无缺陷保证。

本轮仅新增审计文档、更新项目记忆；临时测试文件在审计后移除，复现源码保存在本报告附录中。无业务代码修改、无 migration、无部署、无新 Worker 版本。审计过程无偏离设计；现有代码偏离原子性/乐观锁等基线的部分见 R1～R6。

建议修复顺序：R1 → R2/R3/R4 → R5/R6 → 补充真实边界回归 → 再做文件拆分。当前两轮整改不能按“全部正确”验收。

## 附录：本地 D1 审计复现源码

将下面代码临时保存为 `tests/integration/__audit_round3_probe.test.ts`，执行 `pnpm test:integration -- tests/integration/__audit_round3_probe.test.ts`。只使用测试运行器的隔离 D1 与虚构数据。断言刻意验证本报告记录的错误状态；整改后应改为断言正确业务结果。

```ts
import { env } from 'cloudflare:workers';
import { it, expect } from 'vitest';
import { TaskService } from '../../api/src/modules/work/task.service';
import { isCheckConstraintFailure } from '../../api/src/db/transaction/guarded-batch';
import { AssetService } from '../../api/src/modules/asset/asset.service';
import { PaymentService } from '../../api/src/modules/contract/payment.service';
import type { AccountRow } from '../../api/src/db/repositories/account.repository';
const NOW = '2026-08-24T09:00:00.000Z';
const TODAY = '2026-08-24';
let baseReady = false;

async function ensureBase(): Promise<void> {
  if (baseReady) return;
  const db = env.DB;
  await db
    .prepare(
      `INSERT INTO account (id, username, username_normalized, password_algorithm, password_iterations,
         password_salt, password_hash, display_name, is_admin, is_active, must_change_password,
         password_changed_at, row_version, created_at, updated_at)
       VALUES (1,'c3-root','c3-root','pbkdf2-sha256',1000,'s','h','回款根',1,1,0,'${NOW}',1,'${NOW}','${NOW}')`,
    )
    .run();
  await db
    .prepare(
      `INSERT INTO organization_unit (id, type, name, normalized_name, importance, is_internal, row_version, created_at, updated_at)
       VALUES (1,'university','3C大学','3C大学','normal',0,1,'${NOW}','${NOW}')`,
    )
    .run();
  await db
    .prepare(
      `INSERT INTO contract (id, contract_no, title, status, sign_date, amount_cents, owner_account_id,
         created_by_account_id, row_version, created_at, updated_at)
       VALUES (500,'RD240824001','3C合同','signed','2026-08-01',300000,1,1,2,'${NOW}','${NOW}')`,
    )
    .run();
  await db
    .prepare(
      `INSERT INTO payment_installment (id, contract_id, seq_no, name, due_date, amount_cents, row_version, created_at, updated_at)
       VALUES (500, 500, 1, '首期', '2026-07-01', 200000, 1, '${NOW}', '${NOW}'),
              (501, 500, 2, '尾款', '2026-12-31', 100000, 1, '${NOW}', '${NOW}')`,
    )
    .run();
  await db
    .prepare(
      `INSERT INTO payment_receipt (payment_installment_id, received_date, amount_cents, method, created_by_account_id, created_at)
       VALUES (500, '2026-07-20', 150000, 'bank_transfer', 1, '${NOW}')`,
    )
    .run();
  baseReady = true;
}


async function baseInput() {
  await ensureBase();
  const actor = (await env.DB.prepare('SELECT * FROM account WHERE id=1').first<AccountRow>())!;
  return { actor, now: NOW, requestId: 'audit-round3', ipHash: null };
}
function hooked(hook: () => Promise<unknown>): D1Database {
  return { prepare: env.DB.prepare.bind(env.DB), batch: async (statements: D1PreparedStatement[]) => {
    await hook(); return env.DB.batch(statements);
  } } as D1Database;
}
it('AUDIT: stale lifecycle call leaves phantom history and audit', async () => {
  const input = await baseInput();
  const asset = await new AssetService(env.DB).create({ ...input, sourceType: 'unknown', ownerOrganizationUnitId: 1, brand: 'audit', model: 'probe' });
  const db = hooked(() => env.DB.prepare('UPDATE asset SET row_version=row_version+1 WHERE id=?').bind(asset.id).run());
  await expect(new AssetService(db).recordDelivery({ ...input, id: asset.id, rowVersion: asset.rowVersion, date: TODAY })).rejects.toMatchObject({ code: 'STALE_WRITE' });
  const current = await env.DB.prepare('SELECT delivery_date FROM asset WHERE id=?').bind(asset.id).first<{delivery_date: string|null}>();
  const history = await env.DB.prepare("SELECT COUNT(*) AS n FROM asset_history WHERE asset_id=? AND event_type='delivery'").bind(asset.id).first<{n:number}>();
  const audit = await env.DB.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE entity_id=? AND action='asset.delivery'").bind(asset.id).first<{n:number}>();
  console.log('AUDIT_LIFECYCLE', JSON.stringify({ deliveryDate: current?.delivery_date, phantomHistory: history?.n, phantomAudit: audit?.n }));
  expect(current?.delivery_date).toBeNull(); expect(history?.n).toBe(1); expect(audit?.n).toBe(1);
});
it('AUDIT: receipt succeeds when installment is cancelled in batch window', async () => {
  const input = await baseInput();
  await env.DB.prepare("UPDATE contract SET status='draft', sign_date=NULL WHERE id=500").run();
  const db = hooked(async () => new PaymentService(env.DB).cancelInstallment({ ...input, installmentId: 501, rowVersion: 1, reason: 'audit cancellation race' }));
  const receipt = await new PaymentService(db).registerReceipt({ ...input, installmentId: 501, receivedDate: TODAY, amountCents: 10000, idempotencyKey: 'audit-cancel-race' });
  const plan = await env.DB.prepare('SELECT cancelled_at FROM payment_installment WHERE id=501').first<{cancelled_at:string|null}>();
  console.log('AUDIT_CANCELLED_PLAN', JSON.stringify({ cancelled: Boolean(plan?.cancelled_at), receiptCreated: Boolean(receipt.id) }));
  expect(plan?.cancelled_at).toBeTruthy(); expect(receipt.id).toBeGreaterThan(0);
});

it('AUDIT: stale task complete reports success and leaves completion audit', async () => {
  const input = await baseInput();
  const task = await new TaskService(env.DB).createTask({ ...input, title: 'audit task' });
  const db = hooked(() => env.DB.prepare('UPDATE task SET row_version=row_version+1 WHERE id=?').bind(task.id).run());
  const result = await new TaskService(db).complete({ ...input, id: task.id, rowVersion: task.rowVersion });
  const audit = await env.DB.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE entity_id=? AND action='task.complete'").bind(task.id).first<{n:number}>();
  console.log('AUDIT_TASK', JSON.stringify({ returnedStatus: result.status, phantomAudit: audit?.n }));
  expect(result.status).toBe('pending'); expect(audit?.n).toBe(1);
});
it('AUDIT: inspect actual SQLite CHECK failure signatures', async () => {
  const input = await baseInput();
  const task = await new TaskService(env.DB).createTask({ ...input, title: 'check signature' });
  for (const sql of ["UPDATE task SET status='completed', completed_at=NULL WHERE id=" + task.id,
    "INSERT INTO account_permission (account_id,module,can_view,can_edit,updated_at,updated_by_account_id) VALUES (1,'work',0,1,'2026-09-12',1)"]) {
    try { await env.DB.prepare(sql).run(); throw new Error('unexpected success'); }
    catch (error) { console.log('AUDIT_CHECK', JSON.stringify({ message: (error as Error).message, taskMatch: isCheckConstraintFailure(error, 'task'), permissionMatch: isCheckConstraintFailure(error, 'account_permission') })); }
  }
});

```
