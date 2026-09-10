# 切片 1 实施任务包：基础底座、客户地图与联系人

- 日期：2026-08-24
- 状态：可交给编码 AI 实施
- 目标分支建议：`feat/slice-01-foundation`
- 上游业务设计：`docs/superpowers/specs/2026-08-24-crm-design.md`
- 技术架构：`docs/architecture/2026-08-24-system-architecture.md`
- 物理模型：`docs/architecture/2026-08-24-physical-data-model.md`

## 1. 切片目标

交付一个可部署、可登录、具备权限和审计的 CRM 基础系统，并让 4 人团队能够正式维护：

1. 产品型号和研究方向字典。
2. 高校/研究所—学院—实验室—课题组组织树。
3. 联系人及当前/历史任职关系。
4. 账号、模块权限、归档恢复、重复预警和合并。

切片完成后，后续科研项目、商机、合同和售后模块可以直接复用账号、权限、组织、联系人、字典、API、前端壳和测试底座。

## 2. 本切片明确不做

- 不实现科研项目、采购需求、商机、跟进待办、合同回款、设备、售后、通知和经营 Dashboard。
- 不创建以上模块的空页面或假数据页面。
- 不上传附件，不做 Excel 导入导出，不接入 AI。
- 不创建真实 production D1 或部署生产环境，除非用户另行授权。
- 不改变已冻结的技术栈、API 信封、物理字段和权限语义。

## 3. 实施方式

### 3.1 顺序

子任务必须按 1A → 1B → 1C → 1D → 1E → 1F 顺序实施。每个子任务从最新已验收提交开始，不允许多个编码 AI 同时修改 migration、shared schema 或应用入口。

### 3.2 编码 AI 开始提示

给每个编码 AI 的提示必须包含：

> 完整阅读根目录 AGENTS.md、对话精华.md、本任务包以及两份 architecture 文档。只实施指定子任务，不改变冻结设计。完成后按任务包“完成报告”格式汇报。

### 3.3 提交原则

- 一个子任务至少一个独立 commit，禁止把无关格式化混入。
- migration、Drizzle schema、shared DTO 必须在同一提交保持一致。
- 每个子任务通过本任务包对应验收后才进入下一项。

## 4. 子任务 1A：工程脚手架与数据库底座

### 4.1 允许范围

- 根配置、`api/`、`web/`、`shared/`、`migrations/`、`tests/`。
- README 的开发命令部分。
- 不实现具体业务页面和业务 CRUD。

### 4.2 必须交付

1. pnpm workspace，Node 版本声明和锁文件。
2. Vue 3 + TypeScript + Vite + Vue Router + Pinia + Element Plus + Vue Query。
3. Hono Worker，支持 `fetch()` 和 `scheduled()` 入口。
4. Drizzle D1 schema 组织方式和 drizzle-kit 配置。
5. `shared/` 包，可被 api/web TypeScript 引用。
6. ESLint、格式化、TypeScript、Vitest、Cloudflare Workers 集成测试和 Playwright 配置。
7. `wrangler.jsonc`：Static Assets、`/api/*` Worker-first、D1 binding、Cron 和 observability；数据库 ID 使用安全占位或环境配置，不伪造真实 ID。
8. `.gitignore` 至少排除：`node_modules/`、构建产物、`.wrangler/`、`.dev.vars*`、`.env*`、`*.sqlite*`、数据库导出和 Playwright 临时产物。
9. API 基础中间件：request ID、JSON 响应信封、错误映射、安全头、404。
10. `GET /api/v1/health`：不查询敏感数据，返回版本、环境和数据库可达状态。

### 4.3 首批物理表

创建 migration `0001_slice_01_foundation.sql`（实际编号由仓库工具生成），只包含：

- account
- account_permission
- session
- login_attempt
- system_setting
- organization_unit
- organization_alias
- contact
- contact_affiliation
- entity_merge_map
- research_topic
- organization_topic
- contact_topic
- product
- audit_log

字段、CHECK、FK 和索引严格遵循物理数据模型。暂不创建后续切片表。

### 4.4 初始数据

- migration 不创建管理员账号和默认密码。
- seed 只用于 local/test；生产初始化走 setup API。
- local/test seed 包含：2 个普通账号、1 个管理员、2 所机构及子节点、3 位联系人、3 个研究方向、2 个产品。
- seed 数据使用明确虚构名称，不出现真实老师、手机号和邮箱。

### 4.5 命令

根目录必须可执行：

```text
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm test
pnpm test:integration
pnpm build
pnpm db:migrate:local
pnpm db:seed:local
pnpm deploy:dry-run
```

### 4.6 1A 验收

- A01：干净克隆后按 README 能安装、迁移、seed、启动。
- A02：所有命令退出码 0。
- A03：`/api/v1/health` 在数据库正常/异常时返回明确且不泄密的结果。
- A04：未知 `/api/*` 返回统一 JSON 404；未知前端路由返回 SPA。
- A05：`PRAGMA foreign_key_check` 无结果。
- A06：Drizzle schema 与 migration 的表、列和索引一致。
- A07：仓库敏感信息扫描无 `.dev.vars`、token、真实数据库 ID 或真实客户数据。

## 5. 子任务 1B：初始化、认证、账号与权限

### 5.1 API

#### 初始化与认证

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/v1/setup/status` | 公开 | 仅返回 `{needsSetup:boolean}` |
| POST | `/api/v1/setup/admin` | 一次性令牌 | 创建首管理员，仅账号表为空时 |
| POST | `/api/v1/auth/login` | 公开 | 登录并设置 `__Host-rd_session` |
| POST | `/api/v1/auth/logout` | 已登录 | 撤销当前会话并清 Cookie |
| GET | `/api/v1/auth/me` | 已登录 | 返回账号、权限、mustChangePassword |
| POST | `/api/v1/auth/change-password` | 已登录 | 验证旧密码、更新密码并撤销其他会话 |
| GET | `/api/v1/account-options` | 已登录 | 仅返回有效账号的 id、displayName，供负责人选择器使用 |

#### 账号管理

| 方法 | 路径 | 权限 |
|---|---|---|
| GET | `/api/v1/system/accounts` | system:view |
| POST | `/api/v1/system/accounts` | admin |
| PATCH | `/api/v1/system/accounts/:id` | admin |
| POST | `/api/v1/system/accounts/:id/reset-password` | admin |
| PUT | `/api/v1/system/accounts/:id/permissions` | admin |
| GET | `/api/v1/system/audit-logs` | system:view |

### 5.2 DTO 要点

- username：1–64，规范化后非空。
- displayName：1–100。
- password/newPassword：12–128。
- 新建账号和重置密码由管理员提供临时密码；保存 `must_change_password=1`。
- 修改密码成功后 `must_change_password=0`。
- 权限 PUT 必须提交完整模块矩阵，服务端以事务替换；`edit/archive` 不能在 `view=0` 时开启。合同与回款模块独立，合同额、实际合同额、合同甲方、回款状态使用合同专用字段开关。
- API 永不返回 password、salt、hash、token hash。

### 5.3 强制规则

- 初始化同时验证账号表为空和 `BOOTSTRAP_TOKEN`；成功后再次调用固定失败。
- 初始化管理员、管理员全模块权限、非敏感默认 system_setting 和首条审计记录必须原子写入。
- 普通注册路由不存在。
- 会话令牌原文只进入 Cookie；D1 保存 SHA-256。
- 停用账号、管理员重置密码和用户修改密码撤销既有会话。
- `must_change_password=1` 时只允许 me、change-password、logout。
- 不允许停用或降级最后一个有效管理员。
- 管理员不能在没有第二个有效管理员时停用自己或移除自己的管理员身份。
- 登录失败按账号规范名和加盐 IP 哈希限流；错误信息不区分账号不存在和密码错误。
- 所有状态修改校验 Origin。

### 5.4 前端

- Setup 页面：仅 needsSetup 时可访问；输入初始化令牌、管理员用户名、姓名、密码和确认密码。
- 登录页。
- 强制修改密码页：`mustChangePassword=true` 时不能进入业务页面。
- 应用壳：侧栏、顶栏、当前账号菜单、退出。
- 账号管理：列表、新建、启停、管理员开关、重置密码、权限矩阵。
- 无权限菜单不显示；直接输入 URL 仍由 API 403 保护。

### 5.5 1B 验收

- B01：无/错误初始化令牌不能创建管理员。
- B02：两个并发初始化请求最多成功一个。
- B03：登录成功 Cookie 属性完整，D1 无令牌原文。
- B04：错误密码、未知账号返回相同错误；达到阈值返回 429。
- B05：停用用户的现有会话在下一请求立即失效。
- B06：重置密码后旧密码和旧会话失效，临时密码登录后强制改密。
- B07：最后一个有效管理员不能被停用或降级。
- B08：无权限 API 返回 403；Dashboard/菜单不泄露模块信息。
- B09：权限非法组合被 DB/service 拒绝。
- B10：初始化、登录成功/失败、账号启停、密码重置、权限变更均有合规审计。
- B11：审计与日志不含密码、盐、密码哈希、Cookie 或会话哈希。

## 6. 子任务 1C：产品和研究方向字典

### 6.1 API

| 方法 | 路径 | 权限 |
|---|---|---|
| GET | `/api/v1/products` | 任一已登录用户 |
| POST | `/api/v1/products` | system:edit |
| PATCH | `/api/v1/products/:id` | system:edit |
| POST | `/api/v1/products/:id/activate` | system:edit |
| POST | `/api/v1/products/:id/deactivate` | system:edit |
| GET | `/api/v1/research-topics/tree` | 任一已登录用户 |
| POST | `/api/v1/research-topics` | system:edit |
| PATCH | `/api/v1/research-topics/:id` | system:edit |
| POST | `/api/v1/research-topics/:id/activate` | system:edit |
| POST | `/api/v1/research-topics/:id/deactivate` | system:edit |
| POST | `/api/v1/research-topics/:id/move` | system:edit |

### 6.2 规则

- 品牌 + 型号规范化组合唯一，重复返回 409。
- 已停用产品仍可按 `includeInactive=true` 查询，不能物理删除。
- 研究方向规范名全局唯一。
- 研究方向树禁止自指和循环；停用父节点不自动停用子节点，但界面提示。
- 普通用户可以读取停用字典项以展示历史关系，选择器默认只显示启用项。
- 所有修改写审计。

### 6.3 前端

- 系统管理下提供产品型号和研究方向两个页面。
- 产品支持品牌、型号、类别、启停筛选。
- 研究方向为树形维护，移动前显示新父节点路径。
- 保存冲突显示已有规范项，不只显示“服务器错误”。

### 6.4 1C 验收

- C01：大小写、空格和常见标点变化不能创建重复产品。
- C02：研究方向不能移动到自身或后代。
- C03：停用字典项从新建选择器消失，但历史详情仍正常显示。
- C04：无 system:edit 用户可以读但不能改。
- C05：树、列表和搜索均有 loading/empty/error 状态。

## 7. 子任务 1D：客户机构地图

### 7.1 API

| 方法 | 路径 | 权限 |
|---|---|---|
| GET | `/api/v1/organization-units/roots` | customer_map:view |
| GET | `/api/v1/organization-units/:id/children` | customer_map:view |
| GET | `/api/v1/organization-units/search` | customer_map:view |
| GET | `/api/v1/organization-units/:id` | customer_map:view |
| POST | `/api/v1/organization-units` | customer_map:edit |
| PATCH | `/api/v1/organization-units/:id` | customer_map:edit |
| POST | `/api/v1/organization-units/:id/move` | customer_map:edit |
| POST | `/api/v1/organization-units/:id/archive` | customer_map:archive |
| POST | `/api/v1/organization-units/:id/restore` | customer_map:archive |
| POST | `/api/v1/organization-units/:id/aliases` | customer_map:edit |
| DELETE | `/api/v1/organization-units/:id/aliases/:aliasId` | customer_map:edit |
| PUT | `/api/v1/organization-units/:id/topics` | customer_map:edit |
| POST | `/api/v1/organization-units/:id/merge` | admin |

所有 PATCH、move、archive、restore、topics、merge 请求携带 `rowVersion`；冲突返回 409 STALE_WRITE。

### 7.2 搜索和详情

- 搜索参数：`q`、type、province、city、importance、topicId、ownerAccountId、includeArchived、cursor、limit。
- `q` 同时匹配标准名称、简称和别名；结果返回完整祖先路径。
- children 默认只返回直接未归档子节点及 `hasChildren`，不一次加载整棵树。
- 详情返回基本信息、别名、研究方向、祖先路径和直接子节点摘要；后续模块计数先返回已实现的联系人计数，不伪造其他模块计数。

### 7.3 规则

- 组织层级不强制固定深度，但禁止循环。
- 新建/改名时返回同父近似名称预警；用户二次确认后允许保存。
- 内部公司节点不计入客户搜索默认结果和覆盖率。
- 有未归档子节点时不能归档父节点。
- 被未归档联系人当前任职引用时允许归档但必须明确警告并二次确认；归档后历史关系仍可查看。
- 合并必须原子迁移别名、任职和研究方向关系，去重关系，写 entity_merge_map 和审计，并归档来源节点。
- 合并前 API 返回影响预览；实际 merge 请求必须携带 preview 返回的一次性摘要 hash，避免预览后数据变化仍盲合并。

### 7.4 前端

- 左侧懒加载机构树，右侧详情。
- 搜索结果显示祖先路径并可定位树节点。
- 新建子节点默认带入父节点；移动节点显示原/新路径。
- 归档、移动、合并均为明确确认对话框；合并展示受影响数量。
- 筛选条件进入 URL。

### 7.5 1D 验收

- D01：可建立高校→学院→实验室→课题组，也允许缺少中间层。
- D02：根、子节点懒加载，不因一棵大树产生 N+1。
- D03：移动到自身/后代被拒绝且数据不变。
- D04：同父重复预警可确认；不相关同名节点不被错误阻断。
- D05：名称、简称、别名均可搜索并返回路径。
- D06：无 archive 权限不能归档/恢复。
- D07：父节点存在未归档子节点时归档失败并给出子节点数量。
- D08：两个会话并发编辑，后提交者收到 STALE_WRITE。
- D09：合并后所有关系指向目标，来源归档、映射和审计存在，重复关系未产生。
- D10：合并任一步失败时整体回滚。

## 8. 子任务 1E：联系人与任职关系

### 8.1 API

| 方法 | 路径 | 权限 |
|---|---|---|
| GET | `/api/v1/contacts` | customer_map:view |
| GET | `/api/v1/contacts/:id` | customer_map:view |
| POST | `/api/v1/contacts` | customer_map:edit |
| PATCH | `/api/v1/contacts/:id` | customer_map:edit |
| POST | `/api/v1/contacts/:id/archive` | customer_map:archive |
| POST | `/api/v1/contacts/:id/restore` | customer_map:archive |
| POST | `/api/v1/contacts/:id/affiliations` | customer_map:edit |
| PATCH | `/api/v1/contacts/:id/affiliations/:affiliationId` | customer_map:edit |
| POST | `/api/v1/contacts/:id/affiliations/:affiliationId/end` | customer_map:edit |
| PUT | `/api/v1/contacts/:id/topics` | customer_map:edit |
| GET | `/api/v1/contacts/duplicate-candidates` | customer_map:view |
| POST | `/api/v1/contacts/:id/merge` | admin |

### 8.2 规则

- 联系人新建至少包含姓名和一条当前任职关系。
- 同一联系人最多一个当前主要任职；设置新的主要任职时可在同一事务内取消旧主要标记。
- 调动单位通过结束旧任职 + 新建任职表达，不能覆盖历史机构。
- 任职 `endDate >= startDate`。
- 手机、邮箱、微信相似时给出候选重复项，用户确认后仍可创建。
- last_contact_at 在本切片不手工编辑，后续活动模块自动维护；当前显示为空。
- 合并原子迁移任职、研究方向、组织负责人以外的本切片关系，去重并归档来源联系人。

### 8.3 列表和详情

- 筛选：q、organizationUnitId（含/不含下级可选）、title、topicId、ownerAccountId、includeArchived、cursor、limit。
- 列表显示姓名、职称、主要单位路径、电话/邮箱、研究方向、负责人。
- 详情显示基本信息、当前和历史任职、研究方向、审计摘要。
- 联系方式仅向 customer_map:view 用户显示；日志不得记录完整值。

### 8.4 前端

- 联系人列表筛选进入 URL。
- 联系人编辑包含任职子表和研究方向选择。
- 结束任职、切换主要任职和合并均显示影响确认。
- 从组织详情可以新建联系人并预填组织。

### 8.5 1E 验收

- E01：联系人可拥有多个当前/历史任职，但最多一个当前主要任职。
- E02：调动后旧单位历史仍可见，新单位成为当前主要任职。
- E03：结束日期早于开始日期被 DB/service 拒绝。
- E04：手机号格式不同但规范化相同会触发重复预警。
- E05：按上级机构包含下级搜索能找到课题组联系人。
- E06：无 customer_map:view 用户不能通过联系人 API 获取联系方式。
- E07：归档联系人仍保留任职和主题历史。
- E08：合并成功/失败回滚/乐观锁均有集成测试。

## 9. 子任务 1F：综合页面、质量和验收自动化

### 9.1 页面收口

- 增加 `GET /api/v1/dashboard/foundation`（dashboard:view）和 `GET /api/v1/data-quality/foundation`（customer_map:view）；服务端按权限计算，前端不能自行拉取全量数据统计。
- Dashboard 在切片 1 只显示：重点机构数、已建立关系机构数、联系人总数、最近新增机构/联系人、我的数据质量问题。
- “已建立关系机构”采用业务设计已定义口径；本切片尚无活动记录时，临时口径只能标为“已录入联系人机构”，UI 和 API 名称不得冒充最终指标。后续活动模块上线时替换。
- 数据质量页至少列出：无主要任职联系人、缺负责人重点机构、缺联系方式联系人、潜在重复机构、潜在重复联系人。
- 系统审计页支持实体、操作者、动作、日期筛选；before/after 使用字段级差异展示，不直接把 JSON 原样堆给用户。

### 9.2 E2E 旅程

至少实现：

1. 空库初始化管理员 → 登录 → 创建普通账号 → 配权限。
2. 普通账号首次登录强制改密 → 进入客户地图。
3. 创建高校 → 学院 → 课题组 → 设置研究方向。
4. 在课题组创建联系人 → 新增历史任职 → 切换主要任职。
5. 无编辑权限账号可查看但不能修改。
6. 两个浏览器上下文制造乐观锁冲突。
7. 管理员预览并合并重复机构/联系人。
8. 管理员查看相应审计日志。

### 9.3 体验和基本可访问性

- PC 宽度 1280px 为主要验收；768px 仍可完成核心操作。
- 所有表单 label 可读，键盘可到达主要按钮，对话框焦点不逃逸。
- 颜色不是状态唯一表达方式。
- 删除/归档/合并按钮措辞明确，不使用含糊图标代替。
- 中文错误信息说明下一步；不展示 SQL、堆栈和英文底层异常。

### 9.4 1F 验收

- F01：上述 8 条 E2E 全部通过。
- F02：全部 API 权限矩阵测试通过。
- F03：所有列表具备加载、空、错误和分页状态。
- F04：关键查询有 EXPLAIN QUERY PLAN 记录并使用预期索引。
- F05：前端生产构建无 TypeScript 错误和浏览器控制台错误。
- F06：Preview 环境执行一次 migration、部署、初始化、核心旅程和备份恢复演练。
- F07：安全扫描无凭据、真实客户数据和依赖高危漏洞；无法修复的依赖问题需明确评估。
- F08：README 已包含实际可运行的开发、测试、预览部署和故障排查步骤。

## 10. API 错误码清单

切片 1 至少实现以下稳定错误码：

| 错误码 | HTTP | 含义 |
|---|---:|---|
| VALIDATION_ERROR | 422 | 字段或跨字段校验失败 |
| UNAUTHENTICATED | 401 | 无有效会话 |
| INVALID_CREDENTIALS | 401 | 登录失败统一提示 |
| PASSWORD_CHANGE_REQUIRED | 403 | 临时密码需先修改 |
| FORBIDDEN | 403 | 无模块权限 |
| NOT_FOUND | 404 | 对象不存在/默认查询不含归档对象 |
| ALREADY_INITIALIZED | 409 | 系统已有账号 |
| DUPLICATE_USERNAME | 409 | 登录名冲突 |
| DUPLICATE_PRODUCT | 409 | 品牌型号冲突 |
| DUPLICATE_TOPIC | 409 | 研究方向冲突 |
| STALE_WRITE | 409 | rowVersion 冲突 |
| TREE_CYCLE | 422 | 组织/研究方向树循环 |
| ACTIVE_CHILDREN_EXIST | 422 | 有未归档子节点不能归档 |
| LAST_ADMIN_REQUIRED | 422 | 不能移除最后管理员 |
| PRIMARY_AFFILIATION_CONFLICT | 409 | 当前主要任职冲突 |
| RATE_LIMITED | 429 | 登录尝试过多 |
| INTERNAL_ERROR | 500 | 未预期错误 |

编码 AI 可以增加更具体错误码，但不能用模糊 500 替代以上情况。

## 11. 测试最低数量与重点

数量不是质量替代，但切片 1 不得少于：

- 纯逻辑单元测试 25 个。
- D1/HTTP 集成测试 40 个。
- Playwright E2E 8 条主旅程。

必须覆盖的反例：越权、归档对象、树循环、重复规范值、最后管理员、旧 rowVersion、错误 Origin、已撤销会话、强制改密绕过、合并中途异常回滚。

## 12. 切片 1 总体验收门禁

全部满足才判定切片完成：

1. 1A–1F 所有验收编号通过并留有测试或人工证据。
2. 数据库 migration 与物理模型一致，`foreign_key_check` 通过。
3. 任何普通用户不能仅靠构造请求绕过权限。
4. 树、合并、归档和乐观锁不会造成静默数据丢失。
5. 账号和会话安全规则全部实现，日志/审计不含敏感认证信息。
6. Preview 环境可从空库完整部署和初始化。
7. Git 工作区干净；无未批准设计偏离。
8. Codex 完成架构/实现评审，用户完成业务验收。

## 13. 编码 AI 完成报告模板

```md
# 切片 1 / 子任务 1X 完成报告

## 完成的验收项
- A01：通过（证据/测试名）

## 修改文件
- path/to/file：作用

## 数据库变更
- migration 文件：
- 表/索引：
- 本地和 Preview 执行结果：

## 执行命令
- `pnpm ...`：通过/失败

## 设计偏离
- 无偏离
或
- 偏离项、原因、影响、是否已获批准

## 已知限制与待办
- 无
或
- 明确列表
```

禁止只回复“已完成”或只粘贴代码；没有测试证据的验收项视为未完成。

## 14. 在全量任务中的执行方式

本任务包纳入 `00-coding-ai-master-plan.md` 的连续执行序列。编码 AI 仍须严格按 1A → 1F 顺序逐项实施、测试、报告和提交，但按用户 2026-08-24 的最新决定，不再要求每个子任务等待 Codex 人工评审；全部切片完成后由 Codex 统一终审。任何质量闸门失败或触发设计变更停止条件时，不得带病继续。
