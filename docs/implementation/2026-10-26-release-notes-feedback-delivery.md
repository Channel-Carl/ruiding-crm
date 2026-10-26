# 更新提示与私有反馈实施交付

日期：2026-10-26。对应计划：[详细实施计划](2026-10-26-release-notes-feedback-plan.md)。业务发布编号 `2026-10-26.1`。当前状态：本地功能与定向验证完成，已部署 Preview；用户随后明确授权，现已同步部署生产。

## 完成内容

- 更新内容保存在服务端清单，统一按既有模块、合同字段和管理员权限过滤；空版本不返回，过滤后分页。已读保存到账号，遍历所有可见未读版本，确认只覆盖本页展示的版本；重复确认不重复写入或审计。
- 系统设置新增更新日志、意见反馈；登录恢复账号后显示一次未读提示，保存失败可重试。普通账号只看自己的反馈，管理员可查全部、按人/类型/状态筛选、答复及重新评估；待评估角标严格统计 pending。
- 提交反馈用请求UUID和归一化摘要防重复，管理员处理用版本校验；写入和安全审计同批事务。反馈列表不返回正文和诊断，审计不复制私密正文/答复/轨迹；不进入全局搜索、联查或导出白名单。
- 浏览器内存只留15条受控页面、操作、API错误码/requestId、运行异常类别，不抓输入、完整URL、原始错误正文、堆栈或请求体。提交时可取消附带，固定进入反馈前快照；同一次失败重试保留原请求。过期90天的已提交诊断由现有维护任务有界清空，不改答复或业务版本。
- 更新说明由部署AI按实际差异维护，要求已加入AGENTS。既有build命令增加小型清单校验脚本，阻止重复ID、未知权限和未声明范围的条目进入发布。没有新增线上AI接口、编辑后台、附件或角色。

## 数据与主要文件

迁移：[0038_release_notes_feedback.sql](../../migrations/0038_release_notes_feedback.sql)，新增 `system_release_read`、`system_feedback`，对应Drizzle声明和设计基线已增补；旧业务表、状态机和已部署迁移未修改。完整字段和接口见详细计划。

服务端：`api/src/modules/system/release-notes.{data,service,route}.ts`、`feedback.{service,route}.ts`、对应两个repository。共享：发布/反馈schema、诊断字典、build-info。前端：两页面、发布说明面板/弹窗、类型化API、feedback-trace，以及auth/router/API-client/主入口/系统页签和导航接入。既有cron接入诊断清理；`scripts/validate-release-notes.ts`接入现有构建。

## 实施时核实的调整

- 现有“删除账号”实际是停用并保留身份，不做物理DELETE；无需新建有反馈即禁止删除的规则。两表RESTRICT外键保护历史，迁移测试验证实际硬删除会受约束。
- 首次修改临时密码原先调用hydrate会因loaded缓存提前返回，导致旧的mustChangePassword保留。修改成功后改为明确重新读取账号的refreshAccount，保留服务端密码检查；新增账号退出期间的异步刷新隔离测试。此为已定位的账号状态根因修复，没有增加绕过密码检查的分支。
- 业务动作在既有类型化API统一入口按有限操作字典登记，避免到处监听按钮文字；路由/失败/异常也只进入有限白名单。未知接口仅记安全的“其他页面”类别，原异常继续抛出。
- 没有替换既有业务workaround；只新增这次辅助功能和必要接入。保留原有合同撤销、产品和导出等未提交改动；Preview发布前核实当前Worker仍为上次交付的98119278版本。

## 验证证据

| 检查 | 结果及范围 |
| --- | --- |
| 全项目typecheck | 通过，最终发布前检查再次通过 |
| 本功能单测 | 10例：清单/权限、15条内存和隐私、API网络/非JSON/中止错误行为、首次改密刷新及退出竞态 |
| 本功能D1/API/迁移集成 | 10例：本人隔离/计数/猜ID/严格输入、并发幂等、版本冲突、原子审计回滚、90天清理、较早未读和分页、权限变化、空库及增量迁移、唯一/FK/CHECK约束 |
| 已有定向回归 | 单测13例（查询、错误契约、认证原语）；登录及通知/定时任务集成12例通过 |
| 浏览器 | 1条完整流程通过：提醒、保存失败重试、刷新与第二浏览器已读、私有反馈提交、管理员答复、退出清理、普通员工改密进入、隐藏管理员说明、看不到他人反馈、取消附带诊断、普通用户不能处理 |
| 格式/lint/diff | 本次TS/Vue定向ESLint通过，文件经Prettier，git diff --check通过 |
| 公开构建产物 | 最终发布构建后检查通过，受限说明正文、受限条目ID和权限条件均不在web/dist静态文件中 |

浏览器测试首次失败原因及修正：标准启动器在本地迁移成功后遇到Wrangler退出延迟，保留超时记录；使用相同已迁移隔离库、直接启动本地Worker的临时配置 `output/release-feedback-playwright.config.ts` 运行，未改业务逻辑或测试启动器。定位器根据真实DOM改为Element Plus可见控件，修正跨页面登录完成的等待，并用每次独立测试账号避免已读夹具污染。最终命令：`pnpm exec playwright test --config output/release-feedback-playwright.config.ts tests/e2e/release-feedback.spec.ts`，1 passed。临时配置和浏览器结果均在忽略的output目录。

本轮未做真实线上登录验收、生产部署或部署后的HTTP健康探测。浏览器证据来自本地真实Worker/D1及虚构账号，不等同于线上真实账号验收。

## 依赖审计

`pnpm audit --json` 返回已有35条路径/版本命中（14 high、17 moderate、4 low、0 critical），与10月25日原始审计的公告ID集合一致；本轮未变更依赖版本或锁文件。不是“审计零问题”。结果在忽略目录 `output/release-feedback-audit.json`，既有调查见[已知安全事件影响](../security/2026-10-25-known-security-events-impact.md)。

本次源码没有新增SSR、serveStatic、图片解码、不可信source map/配置解析、WebSocket、对外代理或第三方调用路径；线上仍由Cloudflare ASSETS提供SPA。已有公告保持独立工具/依赖维护待办：构建输入为本仓库源码，测试仅本机回环地址和隔离虚构数据；没有因新增反馈把旧开发工具接口开放到公网。本轮不强制升级依赖或把不可达公告叠成业务补丁，维护复核日期2026-11-02；这不证明依赖总体无风险。

## 发布与回退

按现有 `pnpm ship:preview`：类型检查 → Preview增量迁移 → 清单校验和前端构建 → Wrangler部署。预期退出0；任一步失败停止并报告。生产必须等用户当轮明确指示。回退只退应用代码，保留两表、反馈与已读事实，不编辑已部署migration或清空已读表。

Preview发布结果：0038迁移远程成功（5条SQL命令）；业务发布编号 `2026-10-26.1`；Worker版本 `42edc31f-d43a-4818-abbe-849762fbd9b6`；地址 https://preview.crm.reading.trade 。工具确认Worker上传、域名及定时触发器部署成功。生产未执行迁移/部署。

发布命令说明：`pnpm ship:preview` 的类型检查及远程迁移成功，但Wrangler在已报告“command completed”后仍未退出，已停止该本次进程；不能把这一整条命令记成退出0。随后设置本次进程 `CI=true`，直接运行同一个已安装Wrangler CLI，按 `pnpm typecheck` → `pnpm build`（内含清单校验）→ `node --no-warnings node_modules/wrangler/wrangler-dist/cli.js deploy --env preview` 完成发布，不改项目发布脚本、不重做已成功迁移。部署前后源码哈希一致，证据 `output/release-feedback-source-manifest.json`；未做部署后HTTP探测。

工具收尾：直接CLI也在输出版本ID及“wrangler command completed”之后保持进程未退出，已结束本轮启动的该进程。成功依据是实际上传/触发器/版本回执，不将被手动结束后的进程退出码记为0；退出延迟的底层原因尚未确定，后续单独维护Wrangler，不为本功能修改业务逻辑。

## 2026-10-26 生产发布

用户明确指示“部署到生产环境”。发布前后核对源码SHA256与刚才Preview发布快照一致，不追加空版本，沿用业务发布编号 `2026-10-26.1` 和既有更新说明。本轮没有改业务代码、依赖、发布脚本或Preview。

- `pnpm typecheck`：全部通过，退出0。
- `pnpm db:migrate:prod`：仅0038待应用，生产D1确认5条SQL成功，0038为已应用；没有改动旧migration。
- `pnpm deploy:prod`：内含更新清单校验、前端类型检查和Vite构建，构建成功。静态资源上传一次重试后成功；Worker上传、reading.trade域名和定时触发器部署完成。
- 生产地址：https://reading.trade ；Worker版本：`becbf10f-f2ba-4065-9108-46eb0bcc892c`。原始部署日志定位和简要回执保存到忽略目录 `output/release-feedback-production-receipt.json`。
- Wrangler仍在输出完整成功回执及“command completed”后延迟退出，已结束本轮对应迁移与部署进程。因此不将这两个被结束的进程退出码记成0，迁移/部署成功依据为工具实际服务端回执。未做部署后HTTP探测或线上真实账号业务验收；没有重跑未变化的业务测试。