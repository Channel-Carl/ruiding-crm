# 产品型号维护配置与设备独立计划

> 2026-10-19 后续统一发布：型号配置（含新建产品入口）与利润看板已合为 Preview `b587b3d8-6f27-42b0-aa08-6539f495d412`。后续统一从 `C:/Users/dev/.codex/worktrees/profit-contribution/CRM系统` 发布，旧维护 worktree仅保留历史，参见 [合并交付记录](2026-10-19-preview-maintenance-profit-integration.md)。下文单功能发布版本为阶段历史记录。

日期：2026-10-19。来源：用户明确要求在已交付设备维护计划上增加型号统一配置与设备带入，并部署 Preview。本扩展取代首版“暂不做产品级套用”的范围限制；原设备规则和原业务状态机不变。

## 业务规则和入口

- 产品型号 → 详情 → 维护配置，可不设置，也可设置最多 20 个耗材/校准项目。周期整数月 1～240，可留空；项目列表可清空。空列表不阻塞任何业务。
- 保存型号配置后，新建台账、合同签署/手工生成设备、拆分产生的新设备，在原创建事务内自动带入。仅依据 `asset.product_id` 与配置的产品主键等值关联，不按品牌、型号、规格文本猜测。
- 存量设备每日维护提醒任务先按批补齐，也可由有系统编辑和设备编辑权限的用户在型号详情点击“带入未配置设备”立即分批处理。每批最多 100 台，重试幂等。
- 任意历史计划均保护整台设备，包括已归档计划；已有计划时不补项、不覆盖、不重置。无计划且缺少质保起始日仍能带入，周期留空仍能保存，两种情况均不提醒。归档或退役设备不自动带入。
- 带入生成设备的独立副本。型号的后续编辑、清空不传播到已带入的设备；设备修改不反向改型号。设备保留原跟进/商机/售后关联、实际完成记录和完整审计。
- 继续使用设备的质保起始日和既有自然月/月末夹取算法，原起点 + 周期 × 轮次。提醒提前 30 天发给有权限的有效合同负责人和管理员；仅主动确认完成推进一轮，已读、已联系不推进。不新增延保，也不改原保修提醒。

## 数据模型与调用链

用户授权的新能力新增 `0036_product_maintenance_config.sql`，不改已应用迁移、不改原有外键、冻结字段和状态枚举：

- `product_maintenance_config`：以 `product_id` 为主键并引用真实产品，`items_json` 保存有上限的完整配置列表，独立 `row_version`，`updated_at`。没有为每个模板项目建立另一套 CRUD 状态机；模板只负责首次设备初始化，之后以设备记录为准。
- `asset_maintenance_plan` 仅增加 nullable 的 `source_product_id`（产品外键）、`source_config_version`、`source_operation_id` 三列。旧计划保持原值，新列为 NULL；设备来源在界面展示，型号与设备记录没有反向同步。
- 增加完整设备历史计划索引和来源操作索引。既有 active partial 索引继续服务列表，不用它判断“历史上是否曾有计划”。
- route → shared schema → ProductMaintenanceService → ProductMaintenanceRepository → D1。配置保存独立版本守卫并同时检查父产品版本；配置与审计原子提交。
- 首次带入只有一份 SQL 实现：在写入事务中重新检查真实关联、归档/退役状态和“从无计划”，用 MATERIALIZED 候选集一次插入全部配置项目，之后按本批 UUID 来源标记逐计划写审计。任何审计失败会回滚全部新计划；重试不会重复。批量 ID 通过一个绑定的 JSON 数组传入，避开 D1 100 变量上限。
- 新设备自动带入附加在现有创建设备、历史和审计语句之后，按原创建操作元数据查找准确设备，不破坏现有 `last_insert_rowid()` 调用或插入结果索引。没有吞异常、默认为成功或外部队列补偿。
- GET `/api/v1/products/:id/maintenance-config` 沿用产品目录登录可读边界；PUT 配置需 system/edit；POST `/maintenance-config/apply` 还需 asset/edit。Cron 以系统来源审计。日期和通知继续复用已有实现。

## 验证与发布

- 共享主工作区保留所有并发改动；沿用已附加的隔离发布工作区 `C:/Users/dev/.codex/worktrees/asset-maintenance-preview/CRM系统`，基于上次已部署的维护计划/联查/操作记录副本，仅复制本次 22 个相关增量文件，排除同时开发的利润贡献功能。发布期间 54 个增量源文件的 SHA256 全部不变，清单 `output/product-maintenance-release-manifest.json`；此前副本已核对旧清单并备份相关受影响源文件到忽略目录。未提交、推送或部署生产。
- 发布副本 `pnpm typecheck`、`pnpm build`、定向 ESLint 通过；6 个集成文件 **46 项**通过，3 个日期/枚举单元文件 **15 项**通过。合计 61 项定向测试，不是全量测试。日志 `output/product-maintenance-release-integration.log`、`output/product-maintenance-release-unit.log`。覆盖配置版本/权限、可空周期、自然月差异、存量保护、明确关联、设备独立覆盖、重复导入、并发窗口重查、审计回滚、100 台分页及 Cron 幂等，以及合同生成/拆分的准确 ID 和数量。0035 旧迁移测试改为按迁移名称定位边界，不把新 0036 当作其目标；0036 专项验证旧轮次、跟进、归档及全部原字段不变，新来源列全 NULL。
- 首轮测试发现 D1 参数数量限制，已经在批量 SQL 的 ID 参数处用原生 `json_each` 根因解决；没有缩小批次掩盖错误。早期新测试数据缺少合同参与方名称等必填事实，只修正隔离测试 fixture。最终主工作区及发布副本定向集成均通过。
- 桌面浏览器使用独立本地 D1 (`output/product-maintenance-local`) 和虚构产品 ID 1、设备 ID 1/2；从型号详情实际保存两个周期均留空的项目，随后将滤膜周期改为 1 个月。点击带入新增 4 项，再次带入新增 0 项。设备质保起始 `2026-01-31` / `2026-03-31`，分别显示 `2026-02-28` / `2026-04-30`。将设备 1 单独改为 9 个月后显示 `2026-10-31`，设备 2 和型号仍为 1 个月；空周期校准显示待配置，不允许误确认完成。截图 `output/playwright/product-maintenance-config.png`、`product-maintenance-device1.png`、`product-maintenance-device2.png` 已逐张查看。只在本地创建虚构验证数据，没有新增远端客户/业务数据；未要求或执行窄屏验证。
- 从发布副本执行 `pnpm ship:preview`，外层退出 **0**。0036 成功应用到 `ruiding-crm-preview` / `11111111-1111-4111-8111-111111111111`。Worker **`e3816df1-c5e9-490e-8cc4-05f077828ece`**，https://preview.crm.reading.trade ，Cron 仍 `0 23 * * *`（北京时间每日 07:00）。日志 `output/product-maintenance-ship-preview.log`。
- 远端前后只读快照：`output/product-maintenance-preview-before.json`、`product-maintenance-preview-after.json`。旧计划数为 0，设备数均为 28；迁移后配置数 0、计划数 0，未批量写入任意业务周期。新增来源列已存在，外键检查 0 项，最新迁移为 0036。本次为加表/加 nullable 列/加索引的增量迁移，没有重建或重写旧计划。
- 发布后健康接口返回 `status=ok/database=reachable`；线上 `ProductsPage-DtzcIVta.js` 和 `AssetMaintenancePlans-D1xENAAI.js` 的 SHA256 与发布产物分别相同：`8333FA73254B93D6796024F50B351B6BC096547A36F439255FA6AF2648AF9F6B` / `1A54A1F6D57E8944746BAA6D7AEDFDAA3ABFE6B678C62D5097E965E59742859A`。证据 `output/product-maintenance-preview-health.json`、`product-maintenance-preview-assets.json`。这证明部署和静态产物一致，不代表已登录远端业务 E2E；未手动触发远端 Cron，尚未观察配置后的真实每日提醒。

本次从产品源头增加可复用标准，设备继续使用已有计划/跟进/提醒实现；未删除原业务逻辑，也未在日期或通知下游叠加默认值 fallback。新增“从无历史计划才首次带入”的分支直接落实已有计划保护要求。数据规模和将来向已有设备追加模板项目的冲突处理边界见下节。

## 限制与技术债

- 型号项目是首次配置的快照；如未来需要给“已有计划”的设备追加新项目，应单独定义匹配、人工调整保护及冲突规则，本轮未提供同步覆盖。
- 单批最多 100 台 × 20 项；全局提醒仍沿用每批 200 项的日期派生扫描。总量增长后的 D1 时间/读写成本需要实际测量，未新建另一套存储到期日期逻辑。
- 没有新增依赖。发布前原生审计仍为既有 23 条（11 high/9 moderate/3 low），受影响的 SSR、非可信图片转换、自定义 TLS/WebSocket 等入口审查与首版一致，详见首版交付记录；本轮模板 JSON 和受信构建配置不启用这些入口，保留 2026-10-26 依赖专项复查。

## 同日修复：新建产品时填写维护配置

用户指出维护配置只在建好产品后的详情页显示，要求补齐新建入口。根因为原组件必须传入已存在的产品 ID，并且创建 API 未接收配置。本次组件增加新建草稿模式，与详情编辑复用同一组项目字段和共享验证；新建对话框底部可选填写，点击整个产品的“保存”一次提交。取消后重新新建会清空草稿；未设置配置仍按原流程创建。

- `createProductRequestSchema` 可选接收 `maintenanceItems`，复用配置的条数/周期/重复项目验证。创建服务在原产品、供应商及审计事务中保存配置和其来源审计；任一语句失败全部回滚，不在前端先创建产品再补一次配置请求。配置仍使用已有仓储保存实现；未增加新表、迁移或状态分支，详情维护入口保留。
- 更新隔离发布副本 7 个相关文件；共享主工作区的并发利润贡献等改动保持。发布副本 typecheck/build 通过，维护计划及产品目录相关的 21 项集成测试通过（包括创建时多个项目、空列表、空周期、无效输入不创建产品、事务失败不残留产品/配置、设备按新配置带入）。定向 ESLint 0 错误，产品页原有两项属性排序 warning 保留，未顺带格式重构。
- 本地桌面实际在“新建产品”添加两项（6 个月/周期空值）并点击总保存，接口返回 201 后读回配置完整；重新进入详情回显两项，再次新建草稿为空。截图 `output/playwright/product-maintenance-create.png` 已查看。数据仅写入本任务隔离本地 D1；无远端演示数据、窄屏或远端已登录 E2E 声明。
- `pnpm ship:preview` 外层退出 0，迁移命令确认无待应用迁移。Preview Worker **`822e2a24-7417-44a7-ad28-3f471d7aa0ba`**，https://preview.crm.reading.trade 。本次无生产部署、提交或推送。
- 发布后健康 ok/database reachable；线上 `ProductsPage-B1urRqDl.js` 与发布产物 SHA256 一致：`2B074C1DE602C095C6C05B2AB662F25AD0C5F1B0EC777AF79E36E0AAD4C99A9C`。57 个发布副本增量源文件在发布期间哈希不变。证据为 `output/product-maintenance-create-release-manifest.json`、`output/product-maintenance-create-preview-verified.json`、测试日志 `output/product-maintenance-create-release-tests.log` 及部署日志 `output/product-maintenance-create-ship.log`。发布后仅同步此交付文档，另记文档哈希。
- 本轮未增加依赖；原生审计仍为既有 23 条告警，入口边界及 2026-10-26 复查待办与前述交付相同。
