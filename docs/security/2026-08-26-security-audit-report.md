# 安全审计报告

- **日期**：2026-08-26（审计）/ 2026-08-27（代码层修复）
- **对象**：ruiding-crm（Cloudflare Worker Static Assets + Hono `/api/v1` + D1 + Vue 3/Element Plus），含 Preview 与即将上线的生产配置
- **方法**：三份安全 skill 联合执行——cloudflare/security-audit（六阶段狩猎法）、addyosmani/security-and-hardening（STRIDE 威胁模型 + OWASP 清单）、getsentry/security-review（高置信度代码审查）。侦察后并行派 4 个子代理分头狩猎认证、授权、注入/XSS、配置与供应链，关键发现由主代理独立复核。
- **性质**：纯源码审计 + 只读命令（git/pnpm audit）。未做动态渗透；标注「需线上验证」的项无法从源码确证。

## 执行摘要

整体安全基础显著好于同规模自建系统的平均水平：170 个 API 端点无一漏挂认证，密码 PBKDF2-SHA256 十万次迭代，会话 token 哈希存储 + `__Host-` cookie，登录双维度限速，SQL 全参数绑定 + 排序白名单，CSP 严格且零内联脚本，git 历史无敏感文件。**未发现可被外部攻击者直接窃取数据的 CRITICAL 漏洞。**

风险集中在四处：① 一个已知的依赖级 SQL 注入公告（当前无可达路径）；② 两处内部权限模型被绕过（审计日志、客户 360 区块）；③ 两个登录面侧信道；④ 若干需在 Cloudflare 控制台完成的平台层防护（WAF/Turnstile/HSTS）。

## 发现清单

严重度按 likelihood × impact 校准；每条均有具体攻击场景。「外部」= 未持有账号的互联网攻击者；「低权账号」= 仅被授予部分模块权限的在职/离职员工账号或被钓鱼的合法账号。

### HIGH

**H-1 drizzle-orm <0.45.2 标识符转义缺陷（GHSA-gpj5-g38j-94v9）**
- 位置：`pnpm-lock.yaml`（实锁 0.44.7），影响 api 与根依赖
- 场景：该漏洞允许通过未经转义的标识符注入 SQL。本仓动态 ORDER BY 全部走服务端白名单片段、唯一 `sql.raw()` 是编译期常量阶段表，**当前无可达注入路径**——但这是约定防住的，升级前任何新增非白名单标识符插值都会立即变成注入点。
- 修复：`pnpm up drizzle-orm@^0.45.2` 后全量回归。esbuild ≤0.24.2 moderate 为 dev-only 链，随 drizzle-kit 升级顺带解决。

### HIGH（权限模型绕过，需有效账号）

**H-2 审计日志只需 `system:view`，可跨模块读取全部业务数据历史**
- 位置：`api/src/modules/system/system.route.ts:110`（`requireModule('system', 'view')`）、`audit.service.ts:45-67`
- 场景：仅开通 dashboard+system 查看、无合同权限的账号请求 `GET /api/v1/system/audit-logs?entityType=contract&limit=100`，逐页翻看即可读出所有合同的金额/甲方/签署日期等每次变更前后完整字段值；换 `entityType=contact` 得到联系人电话变更史。模块 RBAC（冻结设计决策）对历史数据完全失效。
- 修复：`GET /system/audit-logs` 升为 `requireAdmin`；或按 entityType 映射模块权限过滤。

### MEDIUM

**M-1 客户 360 overview 的商机区块与设备区块缺模块门控**
- 位置：`api/src/modules/organization/organization-overview.service.ts:91-120`（opportunitiesBlock）、`:164-208`（assetsBlock）；路由 `organization.route.ts:80` 仅要求 `customer_map:view`
- 场景：只有客户地图查看权的账号调 `GET /organization-units/:id/overview`，拿到子树内全部进行中商机标题/状态与设备品牌/型号/**序列号**/保修到期日。同一接口的合同区块有 `forbidden:true` 门控（:122-124）、售后区块按 asset 门控——意图存在，这两块是实现遗漏（旁证：search/timeline/dashboard 均已过滤）。
- 修复：两区块补 `canView(actor,'opportunity')` / `canView(actor,'asset')`，返回 forbidden 标记与合同区块一致。

**M-2 登录时序侧信道枚举有效用户名**
- 位置：`api/src/modules/auth/auth.service.ts:51-58`
- 场景：账号不存在时短路跳过 PBKDF2 十万次迭代，响应快约几十毫秒。攻击者脚本测延迟区分用户名是否存在，用于定向钓鱼或密码喷洒。注意登录限速同样作用于探测流量（约 5 次/15 分钟/IP），大规模枚举成本较高，故定 MEDIUM。
- 修复：account 为 null 时跑一次 dummy verify 再返回统一错误。

**M-3 `IP_HASH_PEPPER` 缺失静默回退硬编码常量**
- 位置：`auth.route.ts:38,51,69,102`、`system.route.ts:43` 等、`lib/actor.ts:18`（`?? 'local-ip-pepper'`）
- 场景：若 preview/prod 忘记 `wrangler secret put IP_HASH_PEPPER`（仓库无法证明已设置），audit_log/login_attempt 的 ip_hash 实为 `sha256('local-ip-pepper:'+ip)`。D1 备份泄漏后，攻击者离线穷举 IPv4 即还原员工真实出口 IP 与登录时间线，且本地/preview/prod 共用常量可跨环境关联。
- 修复：ENVIRONMENT !== 'local' 且未配置时启动即 throw（fail-fast）；同时核对两个远端环境已配置该 secret 与 BOOTSTRAP_TOKEN。

### LOW

| # | 发现 | 位置 | 场景要点 |
|---|---|---|---|
| L-1 | 已知用户名可被恶意锁号 | auth.service.ts:44-47 | 任何人 5 次错密即可让 admin 每 15 分钟续锁，纯可用性 DoS |
| L-2 | X-Request-Id 可伪造且无长度上限 | request-context.ts:14-16 | 攻击者统一伪造 req_id 污染审计取证关联 |
| L-3 | `system:view` 可读全员账号+权限矩阵及 job 错误详情 | system.route.ts:27,95 | 等于发一张登录用户名枚举表+权限地图 |
| L-4 | `/account-options` 登录即可枚举全体在职员工姓名 | auth.route.ts:107 | 4 人团队影响有限 |
| L-5 | `/health` 公开返回 APP_VERSION+ENVIRONMENT | health.route.ts:10-23 | 版本号便于匹配已知漏洞 |
| L-6 | 4 条列表搜索 LIKE 未转义 %/_ 且无 ESCAPE 子句；payment ledger 声明 ESCAPE 但值未转义 | work/contact/organization/product.repository | 非 SQL 注入（值仍绑定），可构造昂贵通配模式放大 CPU |
| L-7 | `pnpm db:migrate:prod` 无守卫 | package.json:28 | 与 deploy:prod 的故意失败模式不对称，误触即改生产库 |

### 加固建议（不构成发现）

- 密码策略仅 min12 长度，建议加常见口令黑名单；临时密码 byte%58 有轻微模偏差；BOOTSTRAP_TOKEN 用 `!==` 明文比较应换 timingSafeEqual
- `_headers` 补 `Strict-Transport-Security`（或开 zone 级 HSTS）；escapeLike 提为 shared util；业务 listQuery 的 page 补 max 上限；请求体大小应用层限幅
- notification resolve 用 view 级别门控但影响他人通知，建议升 system:edit；overview 售后区块按 asset 而非 service 权限（注释声明有意），建议拍板统一口径

## 平台层待办（源码之外，需控制台操作或线上验证）

1. **Cloudflare WAF**：开启托管规则集 + Rate Limiting 规则（重点保护 `/api/v1/auth/*`）；Bot Fight Mode
2. **Turnstile**：登录表单加人机验证，配合 L-1 提升爆破/锁号成本
3. **Zero Trust Access**（可选）：给管理后台路径再加一层
4. **HSTS**：zone 级启用或补进 `_headers`
5. **D1 备份演练**：确认 Time Travel 可用性，定期 `d1 export` 存异地
6. **secret 核验**：在 preview/prod 分别执行 `wrangler secret list` 确认 `IP_HASH_PEPPER`、`BOOTSTRAP_TOKEN` 已配置

## 确认做得好的方面

- 认证：PBKDF2-SHA256 100k 迭代 + timingSafeEqual；token 32 字节随机、库存 sha256；`__Host-` cookie 四件套；7 天滑动 + 30 天绝对过期；停用/重置密码/改密均同事务撤销全部会话；must_change_password 服务端白名单强制
- setup 幂等四层防护（fail-closed token、原子 NOT EXISTS、唯一索引、created_at 复核）
- 授权骨架：170 端点零裸奔；写 ≥edit、归档 =archive 全量一致；破坏性操作 requireAdmin；cron 无 HTTP 面
- 注入面：排序白名单全覆盖、sql.raw 仅常量、guardedAudit 表名白名单、批量数组全部有上限
- XSS 面：v-html 全站一处且为构建期内置 SVG；无 innerHTML/eval/localStorage/富文本；SSRF 面为零
- 配置：CSP 严格零内联、X-Frame-Options DENY、nosniff、no-referrer；git 历史干净 + secret-scan 单测；单一 lockfile；日志无敏感数据

## 修复优先级建议

1. **本周**：升 drizzle-orm ≥0.45.2（H-1）；audit-logs 收紧为 admin（H-2）；核对两个远端 secret 已配置 + pepper fail-fast（M-3）
2. **下个切片顺手修**：overview 两区块门控（M-1）；dummy verify（M-2）；L-2/L-5 一行级修改
3. **控制台操作**：WAF/Turnstile/HSTS/备份（见平台层待办）
4. **记录在案**：L-1/L-3/L-4/L-6/L-7 及加固建议，随相关切片处理

## 修复状态（2026-08-27）

代码层发现已全部落地（无新 migration）。平台层 WAF / Turnstile / Zero Trust / D1 备份演练仍需在 Cloudflare 控制台完成。

| # | 处理 |
|---|---|
| H-1 | drizzle-orm 锁 0.45.2 |
| H-2 | `GET /system/audit-logs` 改为 `requireAdmin` |
| M-1 | overview 商机/设备区块按 `opportunity` / `asset` 门控，返回 `forbidden` |
| M-2 | 账号不存在或停用时跑 dummy PBKDF2 verify |
| M-3 | preview/prod 缺失 `IP_HASH_PEPPER` 立即失败；`requestIpHash` 不再回退常量 |
| L-1 | 登录失败计数改为仅按 IP，避免用已知用户名全局锁号 |
| L-2 | 仅接受 `req_[0-9a-f-]{8,64}` 形状的 `X-Request-Id` |
| L-3 | 账号列表与 job-runs 改为 admin；侧栏「账号管理/操作记录」仅管理员可见 |
| L-4 | `/account-options` 仍只返回在职员工 `id` + `displayName`（负责人下拉所需，保持） |
| L-5 | 公开 `/health` 不再返回版本号与环境 |
| L-6 | 列表 LIKE 统一 `escapeLike` + `ESCAPE '\\'` |
| L-7 | `pnpm db:migrate:prod` 改为故意失败，与 `deploy:prod` 对称 |
| 加固 | HSTS、常见口令拒绝、临时密码 rejection sampling、请求体 256KB 上限、通知 resolve 升为 `system:edit`、BOOTSTRAP_TOKEN 已用 timingSafeEqual |

---
*覆盖说明：单轮静态审计约能发现一半问题（skill 文档明确）。建议修复上述项后换角度再跑一轮（侧重业务逻辑与并发），并考虑上线前做一次带真实流量的动态验证。*
