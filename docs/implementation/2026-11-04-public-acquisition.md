# 每日公开信息获客：实现、运行与验证

日期：2026-11-04。分支 `codex/new-work-20261104`。依据本轮用户指令及《交给CRM开发Agent的Prompt.md》，业务方法 v2.4。本文说明实现与实测范围；已发布Preview，生产未发布。

**后续变更：用户同日已决定将研究改在本机运行后手动上传。本文保留原云端实现与Preview回执作为历史，当前源码调用链及待发布状态请看 [本机研究上传改造](2026-11-04-local-acquisition-upload.md)。下文provider/Workflow/附件服务路径是历史导航，相关执行代码已被替代删除。**

## 当前结果与阻塞

已实现 CRM 页面、研究候选持久化、Workflow 分组搜索/独立复核、六方向覆盖检查、项目/包/轮次识别、来源状态、变化历史、重试、每日调度入口及启用限制。资源覆盖目录123项、33个用途组；不是123款型号已获联网验证。

**当前阶段：DeepSeek模型与搜索已真实连通，完整获客仍待附件读取。** 用户已上传Preview的ACQUISITION_DEEPSEEK_KEY，2026-11-04接续中已切换Preview模型/搜索为DeepSeek并完成真实接口检查；不需要将线上密钥读回本机。用户本轮明确选择“先验证模型和搜索，附件服务稍后决定”，因此没有接入其他附件供应商、没有完成整轮研究或启用每日运行。此前只有登录/审计密钥的记录为初次实施时的历史状态。

本地真实 HTTP 手动请求已提交两次：运行1、2均为 failed，原因 `ACQUISITION_OPENAI_KEY 未配置，真实联网研究未执行`；各0条搜索轨迹、0候选。这验证了配置阻塞会被记录，没有验证网络搜索与模型判断。未指定provider时代码默认仍为OpenAI，Preview现已明确配置DeepSeek；用户补充“后续打算接DeepSeek API和搜索服务”后，已加入可独立配置的 DeepSeek / 搜索 / 附件读取路径，无须改CRM数据和调度代码。

2026-11-04 用户明确要求部署Preview，并认可完整更新文案后，已发布Preview业务版本2026-11-04.1并应用0041迁移；生产未发布。模型/搜索/附件服务仍未配置，真实联网验收尚未完成，每日运行保持关闭。

## 完整调用链

1. 侧栏“客户与商机 → 公开信息获客”，路由 `/acquisition`。
2. Vue页面 → `web/src/api/acquisition.ts` → 现有类型化 `apiRequest`、会话与来源校验。
3. `/api/v1/acquisition/*` → `requireAuth` + `requireModuleAny(['opportunity','research'],'view')`；启动/定时开关再要求管理员，防止任意普通账号触发模型费用。
4. 共享Zod校验 → `AcquisitionService.start` → D1运行记录与审计原子写入、唯一活动运行限制、请求号幂等。
5. `ACQUISITION_WORKFLOW.create` → `AcquisitionWorkflow` → 每组独立研究步骤。先提供已有研究项目、临近时限、未知、来源失败，再领取3—6组。默认每日3组，按实际完成时间与分配时间轮换。
6. 执行Agent以function calling自主调用 `search_public` / `read_public` / `read_document`，逐条记录实际参数、返回范围、URL、时间、失败。固定两入口保底，允许任意公开新网站；不是固定爬虫循环。
7. 保存执行稿后，另起独立模型上下文执行主调度复核，带入执行稿和真实工具轨迹；补搜漏项，独立重读事实证据。复核不是接收执行者自评。
8. 服务端核六方向实际搜索、无有效结果后的调整、名单外探索、固定来源尝试、证据轨迹、关键表格和复核者原文读取 → Repository保存候选和追加历史，乐观锁与审计同事务。
9. Workflow结束写运行状态与缺口；没实际检查的旧候选另记 `not_checked`，不删旧记录、不重置已核事实。
10. 原 `index.ts.scheduled` 的UTC `0 23 * * *` 即北京时间07:00，调用同一 `AcquisitionService.start`。按业务日期确定请求号，重复调度不会重复建运行。默认关闭，需先有两轮完成基础搜索和独立复核的真实运行才允许管理员启用。

现有普通任务表没有研究候选关联语义，本次下轮待查保存在候选nextSteps、运行缺口及来源状态中，不伪造联系人任务。没有新增正式客户、正式商机、外发联系或自动转换入口。

## 数据结构与规则

新增迁移 `migrations/0041_public_acquisition.sql`，仅本地和测试库已应用；Drizzle定义 `api/src/db/schema/acquisition.ts`。

| 表 | 用途与主要约束 |
|---|---|
| acquisition_run | 方法版本、模型、本批组、开始/结束、状态、错误、重试来源、真实验证标记；request_id唯一，active可空唯一，单次仅一条活动运行 |
| acquisition_trace | 运行、组、发现/复核阶段、方向、工具、实际输入/输出、成功失败、取得时间；附response ID及usage，不存密钥/思维正文 |
| acquisition_candidate | identity_key唯一、project_key、经共享schema验证的研究快照、row_version、首次/最近发现及变化类型 |
| acquisition_observation | 每次运行/候选/组唯一的追加快照和变化类型；从不覆盖旧历史 |
| acquisition_group | 33组最近分配、最近实际完成基础查询/复核时间 |
| acquisition_source | URL、必查/候选、原因、最近成功/失败，失败不清掉上次成功 |

这是本轮明确要求的研究持久化增补。六表JSON列是该研究模块的特定扩展，仅保存共享schema验证过的快照/工具轨迹；没有改其他领域的JSON规则、冻结枚举、原外键或正式商机状态机。每日开关复用 `system_setting`，比较页面看到的旧开关状态，冲突返回409；写入与审计同事务。

项目身份为采购主体原名（仅Unicode/空格标准化）＋已核项目号；项目号未知时退回同一原文URL范围，**不按相似名称强合并**。包号、原文轮次键参与候选身份，同项目不同包、不同轮次独立留状态。相同项目跨用途增加需求项，项目仍计一次；跟踪参数与URL片段不参与URL身份。

轮次键必须沿用原文轮次/原招标URL，禁止使用检查日期。明确二次招标可引用 `previousCandidateId` + `relationEvidenceId`；要求旧记录存在、采购人及包一致，沿前轮project_key保持项目计数；换项目号的重招也保留前后关系。不明包号不猜补；后续包号明确但原关系未核时宁可暂分，后续人工核关系，不能强并。

每个候选分别保存需求、事实（字段/值/证据编号）、证据（实际traceId/URL/位置/摘要/取得类型/表格选项）、Agent判断、未知、下一步与核实顺序。预算值须自带项目/包/品目及预算/限价/成交价口径。证据取得时间、哈希和大小由工具记录，不由模型自行填写。关键条件要求有具体表格/选项，且复核上下文实际重读对应URL；索引/转载不准直接作为这些事实。语义是否真正支持判断仍需真实样本验收，程序检查不是语义正确性的证明。

变化分为 new / changed / evidence / unchanged / unverified / not_checked。检查时间不参与事实比较；补证不算事实变化；未知不清掉旧事实；旧日期公告不覆盖较新的已核值，已结束轮次缺更新公告时不重开。证据编号按URL/位置/摘要稳定生成，避免不同运行都叫e1造成串证。旧正文没重新取得时不宣称重核未变。失败保留原状态。页面默认只显示最近运行实际发现/复核到的事项，也可切到全部候选。

与正式机构只提供**有权限情况下的同名候选提示**，不自动认定同一机构，不把私有客户名单限制成搜索范围，也不把私有交易资料发给模型。

## 模型、搜索与附件配置

默认可使用OpenAI Responses + `gpt-5.4` + `web_search`，PDF用文字与页图输入，Office用code_interpreter表格读取，公开文件上传后请求删除。只处理公开证据。官方接口依据：

- [OpenAI Web search](https://developers.openai.com/api/docs/guides/tools-web-search)
- [OpenAI File inputs](https://developers.openai.com/api/docs/guides/file-inputs)
- [OpenAI Code Interpreter](https://developers.openai.com/api/docs/guides/tools-code-interpreter)

DeepSeek使用官方Responses接口的function工具格式，模型配置默认 `deepseek-flash`；没有把OpenAI文件工具直接发送给DeepSeek。搜索可独立选择 `deepseek` 或 `tavily`，一条实际查询对应一次调用，最多取8条结果；搜索索引不当原文。适配按以下官方资料实施，但**未用真实账号联调，不能称接口已验收**：

- [DeepSeek Responses兼容范围](https://api-docs.deepseek.com/guides/responses_api/)
- [DeepSeek Search与Fetch](https://api-docs.deepseek.com/guides/search/)
- [DeepSeek Files仅图像限制](https://api-docs.deepseek.com/guides/files_api/)
- [Tavily Search](https://docs.tavily.com/documentation/api-reference/endpoint/search)

DeepSeek路径本地 `.dev.vars`（真实值绝不提交）：

```dotenv
ACQUISITION_MODEL_PROVIDER=deepseek
ACQUISITION_MODEL=deepseek-flash
ACQUISITION_DEEPSEEK_KEY=<你的模型密钥>
ACQUISITION_SEARCH_PROVIDER=deepseek
ACQUISITION_DOCUMENT_URL=https://<你的附件读取服务>/extract
ACQUISITION_DOCUMENT_TOKEN=<你自行生成的附件服务令牌>
```

若选Tavily，设置 `ACQUISITION_SEARCH_PROVIDER=tavily` 和 `ACQUISITION_SEARCH_KEY`；模型继续使用DeepSeek。不预设必须购买Tavily。OpenAI路径只需 `ACQUISITION_OPENAI_KEY`，可选 `ACQUISITION_MODEL`；无需DeepSeek配置。

线上模型/搜索密钥与附件令牌通过 `pnpm exec wrangler secret put <变量名> --env preview` 交互填写；非秘密provider/model/URL写对应环境vars。不要用生产环境代替Preview联调。配置缺失按真实缺项报告，禁止用fixture补运行。

自带独立附件读取服务位于 `services/acquisition-document-reader/`：仅接收已下载公开文件的有令牌二进制POST，不收URL、不联网找文件、不持有CRM数据库凭据。MarkItDown保留Word/Excel表格，PyMuPDF提供物理页文字、表格与指定页图；旧DOC使用只读antiword并显式标注列序未核。不运行Word宏。PDF最多前120页、一次最多4页图，文档上限8MB；扫描/勾选不清时须请求对应页图或保留未知。服务用Dockerfile打包，通过HTTPS发布到用户自己的运行环境；设 `DOCUMENT_READER_TOKEN` 与CRM令牌一致。尚未构建/发布远端容器。

```powershell
docker build -t crm-acquisition-reader:1 services/acquisition-document-reader
# 用运行环境的secret注入DOCUMENT_READER_TOKEN；限制内存、CPU，保留可写临时目录。
docker run --rm -p 8080:8080 --memory=512m --cpus=1 -e DOCUMENT_READER_TOKEN crm-acquisition-reader:1
```

普通网页由Workers只读HTTP回源，保留HTML表格和链接。HTTPS、主机/DNS与每次重定向均检查；不读本地/内网目标，限制大小、跳转和超时。动态/验证码页面不绕过：Agent可换公开搜索/公开入口，失败真实记账。这不是完整浏览器自动化服务，确需交互的网站会留下来源失败与待查，后续由实际样本决定是否接专门浏览器服务。

## 手动、重试与每日运行

本地：按 `.dev.vars.example` 配置自己的服务，执行 `pnpm build`、`pnpm db:migrate:local`、`pnpm exec wrangler dev`。登录管理员后打开 `/acquisition`，选择3—6组，“立即搜索”；请求立即返回运行号，Workflow后台执行。页面每15秒刷新活动运行，可查每组方向和实际读取失败。

失败/未完成运行：在“运行记录”点“重试本批”，新请求带retryOf，沿用原3—6组及已持久化前态。Workflow每组最多自动重试1次（等待10秒），每阶段最多40模型轮/40工具调用、步骤30分钟超时；耗尽预算记失败并保留已完成轨迹。不无限花费或用默认空数组隐藏失败。

第一次有真实基础查询/复核后，再次“立即搜索”会带入前轮候选、未知及来源状态。验收应检查新运行工具轨迹，而不是重放前轮文件：确认原项目/包/轮次ID延续、需求与证据补充、时限/阶段变化、来源失败及未知。API/测试工具可按实际需求重新领取特定失败批次；成功后的正常每日轮换由已有前态驱动复查。

两次真实运行均完成分组基础搜索与独立复核后，管理员点“启用每日运行”。来源真实失败、业务关键未知可以保留并令运行partial，只要基础覆盖确实完成；缺查询/缺复核不能计真实验证。定时每天北京时间07:00，沿用同一Workflow和表；暂停后仍保留候选与历史。本地定时不自动触发，可以用Wrangler提供的 `/cdn-cgi/local/scheduled` 验证入口，测试时不要将其当作多日稳定性证据。

## 验证证据与剩余事项

证据目录 `.context/acquisition-20261104/` 已忽略入Git；仅为隔离本地环境（含本地测试登录资料，禁止提交）。`local-attempts.json` 保存两次真实HTTP配置失败回执；`desktop.png` / `mobile.png` 保存页面检查；`worker-build/` 为只构建不发布的Worker打包产物。解析测试只使用本地产生的虚构文件，没有使用旧方法验收报告当搜索答案。

- 30项获客规则/资源/供应商契约单测通过；供应商测试使用HTTP替身，绝非真实服务验收。
- 10项获客集成测试通过：会话/模块权限、管理员启动、配置失败、请求幂等、33组、定时启用限制、两运行同一候选、失败保留、缺表格拒写、乐观锁回滚。
- 4项附件读取本地测试通过：PDF物理页与页图、DOCX表格、格式/大小错误、令牌拒绝；本机实际MarkItDown0.1.8、PyMuPDF1.28.2，与服务依赖文件一致。旧DOC未用真实样本验收。
- Playwright验证桌面及390px布局、导航、33行覆盖清单、两条配置阻塞运行、空态与页面无横向溢出；没有往线上真实账号写入。
- 全量单元测试333项通过；首次默认并发扫描出现一次5秒超时，重跑时使用20秒上限，扫描实际316ms通过。导航测试同步新增第21项并验证已有用户自定义导航保留。
- 最终 `pnpm typecheck`、`pnpm build`、`pnpm exec tsc -p api/tsconfig.json --noEmit`、定向ESLint通过；Worker Preview dry-run通过（gzip约491KiB）；获客/数据库结构/权限回归共22项通过。非记忆文件的 `git diff --check` 通过；既有未提交记忆中CRLF告警原样保留，未为通过检查重写旧记忆。

**未完成且不能冒称完成：** 第一轮和第二轮真实模型＋搜索＋附件端到端、多日/跨日去重与稳定性、全33组实际联网轮换、实际来源和附件覆盖、线上Workflow权限/费用/超时、DeepSeek/Tavily真账号兼容与中文质量、旧DOC复杂表格、多页跨表判读、远端附件服务部署和真实商业适配。

有意保留的界限：前态最多200条，临近截止排序后带入，所有未处理旧候选另记未查；当前运行列表展示最近30次、单候选历史最近100次，完整历史仍在D1。数据量增长后应按真实遗漏证据调整查询/分页，不先建设通用Agent或爬虫平台。不同机构别名、未知包号到明确包号的归并仍需证据，不提供猜合并。没有删除历史workaround，新增分支仅为用户要求的provider选择、真实外部读取失败和候选状态接续。

## 已审核并发布的Preview更新文案（2026-11-04.1）

标题：新增公开信息获客研究

正文：客户与商机中新增“公开信息获客”，可查看33组产品用途覆盖、待核实候选、来源证据、未知项、下一步和同一项目的变化历史。当前研究服务尚未配置，暂不能执行搜索；配置并完成两轮真实验证后，才可启用每日运行。

用户明确答复“认可，继续发布”后随Preview发布；生产未发布。


## 主要修改文件导航

- 运行链：`api/src/modules/acquisition/acquisition.route.ts`、`acquisition.service.ts`、`acquisition.workflow.ts`；联网/附件/模型：同目录`provider.ts`；唯一身份/变化/证据/覆盖规则：`rules.ts`。
- 资料：同目录`resources.ts`及`resources/v2.4/{method.md,task.md,result-template.md,search-guide.md,catalog.json,manifest.json,texts.ts}`。texts.ts为随版本冻结的构建输入，资源单测核其与Markdown一致。
- 数据：`api/src/db/repositories/acquisition.repository.ts`、`api/src/db/schema/acquisition.ts`、`migrations/0041_public_acquisition.sql`。
- 页面：`web/src/modules/acquisition/AcquisitionPage.vue`、`web/src/api/acquisition.ts`，及现有router/navigation-layout/AppLayout入口注册。
- 契约与启动：`shared/src/schemas/acquisition.ts`、共享导出/审计标签、`api/src/{app.ts,index.ts,env.ts}`、`wrangler.jsonc`、`.dev.vars.example`。
- 附件服务：`services/acquisition-document-reader/{app.py,requirements.txt,Dockerfile,test_reader.py,.gitignore}`。
- 验证：`tests/unit/acquisition-rules.test.ts`、`acquisition-provider.test.ts`、`tests/integration/acquisition.test.ts`；同步导航注册测试和数据库结构测试。
- 文档：本报告及三份原设计/架构/物理模型基线的本日增补；项目记忆仅追加`memory/status-and-backlog.md`。


## 2026-11-04 Preview发布回执

- 业务版本：2026-11-04.1；Worker：3eec8c6d-1a1b-4f5a-96f3-db31635d4786。入口：https://preview.crm.reading.trade/acquisition 。
- 用户本轮授权Preview，并独立认可完整日志标题/正文；原Preview18条历史逐项保留，新清单共19条。
- 发布副本：output/public-acquisition-20261104/preview/release；4项清单单测、完整类型检查、构建与dry-run通过，随后pnpm ship:preview成功。0041迁移已应用；Cron UTC23:00及crm-acquisition-preview Workflow已部署。
- 705份来源与705份冻结发布文件在部署前后哈希一致；主目录联合清单未直接发布。deploy.log、release-state.json、source-manifest.json、release-manifest.json、database-check.json保存证据。
- 发布后只读D1核对：0运行、0候选、daily_enabled=false，changed_db=false；没有进行线上HTTP探测或真实账号写入验收。服务配置与两轮真实联网仍待补齐，生产未部署，未commit/push。


## 2026-11-04 接续：DeepSeek模型和搜索真实连接通过

- 用户已通过Wrangler将ACQUISITION_DEEPSEEK_KEY上传到Preview；只核对名称，未读取/复制密钥值。用户选择先验证模型与搜索，附件服务稍后决定。
- Preview现配置ACQUISITION_MODEL_PROVIDER=deepseek、ACQUISITION_MODEL=deepseek-flash、ACQUISITION_SEARCH_PROVIDER=deepseek。业务编号仍2026-11-04.1，未更改已审核日志文案；Worker更新为7b2d1bc6-f022-454c-9717-4254425ea66a。生产未改。
- 复用现有AcquisitionWorkflow的控制面连接检查操作（参数connectionCheck=true），不新增公开接口或认证绕过，不写研究/业务表、不计真实研究验收；控制面本身由现有Cloudflare账号认证。模型和搜索各一步，独立记录失败，自动重试为0。常规runId流程与资格检查未放宽。
- 实际Workflow实例connection-check-211cab54-2b97-4424-8623-e0a0b3fbdb5f于北京时间2026-11-04 10:32完成。模型deepseek-flash返回了要求的confirm_connection工具调用，响应号9c4f3b59-e27b-4209-8fa0-bf95d24a1a20，输入291/输出33/合计324 tokens。
- 一条真实查询“气孔导度 采购意向”返回8条索引结果，包含历史公告和转载，不能作为8个新线索或原文已核；本次仅验证接口、凭据及工具调用，不宣称近期搜索质量或获客有效性通过。无需另提供OpenAI密钥或购买独立搜索服务来重复这次检查。
- 只读D1显示1条切换前的失败运行（gpt-5.4，缺OpenAI密钥，开始于10:24），0候选、0真实验收通过、daily_enabled=false；旧失败保留，不回写为成功。该检查没有新增研究运行。
- 新增两项模型连接契约测试，共32项定向规则/供应商单测通过；完整类型检查、定向lint和pnpm ship:preview通过，发布副本705份文件前后指纹一致。无新迁移，已审核19条清单原样保留，不制造新通知。
- 当前发布基准改为output/acquisition-connection-check-20261104/preview/release；deploy.log、check-instance.json、connection-result.json、verification.json及database-check.json保存实际证据。connection-result为真实接口回执，单元测试仍明确使用mock。
- 后续仍需：用户决定附件读取服务→接通并核PDF页图/Office表格→两轮完整真实研究验证去重与接续→再启用每日运行→多日稳定性检查。按照本轮范围暂不推进附件或每日开关。
