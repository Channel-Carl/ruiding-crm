# 交互性能优化实施报告（供外部 AI 评审）

日期：2026-10-26。仓库：`D:\RD业务\CRM系统`。分支：`codex/interaction-performance`。基线提交：`e97bfa7`（合同撤销、版本提示/私有反馈、产品审核与导出等已提交）。本报告用于外部评审，不是用户手册。

## 1. 背景与任务

用户要求：先把原工作区未提交改动提交，再开新分支实施 [2026-10-26 交互性能优化计划](2026-10-26-interaction-performance-plan.md)。初版完成代码实施与本地验证；随后部署前审查发现的三项正确性问题已修复，见第 8 节。实现改动仍在工作区未提交，未做国内直连前后对照；Preview 和生产交付结果以第 8、9 节为准。

计划目标为用户日常感受到的五类等待：

1. 保存成功后不再等待无关刷新。
2. 详情主信息先可用，附属区独立加载。
3. 返回列表恢复筛选、页码和实际滚动位置。
4. 少量、共享缓存的意向/空闲预加载。
5. 减少重复请求和不必要的串行网络往返。

约束：不改变金额、权限、审计、幂等、事务、乐观锁和业务状态机；不新增业务表/迁移；不新增第二套缓存或全站数据预取。

## 2. 实施结果概览

| 方向 | 实施状态 | 主要位置 |
| --- | --- | --- |
| 保存后及时反馈 | 完成 | 合同详情及资产/售后/商机/采购/交付/供应商/库存详情 |
| 详情分区加载 | 完成 | 合同详情为主，其他详情同步改造 |
| 返回列表恢复 | 完成主要列表 | 新增滚动 composable + 10 个列表 |
| 少量预加载 | 完成初始范围 | 工作台/合同/联系人；菜单意向 + 空闲预算 |
| 请求去重 | 完成已识别热点 | 合同、贡献分析、采购/交付/库存等 |

主要新增文件：

- `web/src/api/contract-refresh.ts`：合同写入后的业务域缓存清理。
- `web/src/lib/list-scroll-store.ts`：内存滚动位置存储、路由/查询归一化、账号隔离和清理。
- `web/src/composables/useListScrollRestore.ts`：列表滚动保存/恢复。
- `web/src/lib/scroll-host.ts`：注册真实 `.stage-main` DOM 滚动容器。
- `web/src/lib/request-activity.ts`：API 级前台请求计数/订阅。
- `web/src/lib/route-data-prefetch.ts`：路由首屏数据预取、意向预取、自动预算和重置。

## 3. 关键实现

### 3.1 合同详情：主信息先加载 + 保存复用返回值

文件：`web/src/modules/contract/ContractDetailPage.vue`。

- 主详情改为 Vue Query：`['contracts','detail',id]`，`getContract(id, signal)`；请求随路由 ID 变化自动切换，不再 `onMounted` 单次加载（约 100-130 行、284 行起）。
- 删除 `Promise.all([resolveLinkedOpportunity, loadReceipts, loadContractServiceCases])` 阻塞整页的逻辑。主详情到达后 `syncFromDetail()` 并结束主加载，附属区各自加载。
- 到款、售后、关联商机分别有 `paymentLoading/paymentError`、`serviceCaseError`、`linkedOpportunityError` 和重试入口；失败不再伪装为空。
- 所有写接口返回 `ContractDetail` 时通过 `applyContractDetail()` 直接 `setQueryData` 并更新版本号；`persistDraft()` 多步写入使用本地 `next` 传递，不逐次回填中间详情（约 630-760 行）。
- `run()` 只等待业务写入完成，成功提示在写入后立即出现；`clearContractReads()` 在后台清理受影响查询。写入失败仍保留原错误；多步部分成功时后台刷新真实状态（约 466-489 行）。
- 编辑快照：`currentEditSnapshot()` 与 `baselineEditSnapshot` 判断是否存在未提交编辑；后台刷新发现编辑未提交时只更新查询缓存/版本号，不覆盖编辑字段（约 382-426 行）。
- 请求代次：`paymentToken/serviceToken/opportunityToken/backgroundRefreshToken` 防止旧请求覆盖新合同。
- 到款只返回收据时，成功提示后补取 payment feed 和详情；发货/补挂/售后创建只刷新必要对象。
- 产品补挂的 `ContractProductSection` 现在 emit 接口返回的完整详情，父页直接采用，避免二次 GET。

### 3.2 合同缓存清理语义

文件：`web/src/api/contract-refresh.ts`（约 48 行）。

- 按操作范围定义受影响查询族：`draft`、`actual-amount`、`warranty`、`sign`、`start`、`complete`、`cancel`、`archive`、`receipt`、`shipment`、`item-link`、`service-case`。
- 未打开的受影响查询使用 `removeQueries()` 删除缓存，避免保存后立即切页展示已知旧值；正在显示的查询使用 `resetQueries()`，同步清除旧值并取消旧读取，随后后台重取。
- `['contracts']` 族使用 predicate 保留 `['contracts','detail',id]`，由写接口权威响应回填。初版“removeQueries 后活跃查询自动重取”的判断经实测不成立，已删除这一实现。
- 这是“无法可靠回填列表汇总时删除旧结果”的保守实现，粒度是业务域，不是逐查询键精确回填。

### 3.3 其他详情页

文件：资产、售后、商机、供应商、库存明细、采购单、交付详情。

- 主对象仅由主请求控制整页 loading；附属读取独立 loading/error/retry。
- 路由参数变化通过 `watch(() => route.params.id, ..., {immediate:true})` 重新加载；请求代次防止旧对象回写。
- 写接口返回权威对象时直接应用；只返回确认时后台补取当前对象，不再整页重载。成功提示不再等待无关失效。
- 删除静默空数组兜底：售后 actions、商机关联合同、供应商产品等失败现在显示错误/重试。
- 详情返回按钮统一 `router.back()`，保留列表 URL 筛选/页码。

### 3.4 列表滚动与查询状态

- `useListScrollRestore` 在 `onBeforeRouteLeave` 和 `onUnmounted` 保存；内存 Map 按账号 + 归一化路径/查询隔离，不写 localStorage，最多 60 条，登录/退出清理。
- 外层滚动绑定 AppLayout 的真实 `.stage-main` DOM；表格内部滚动使用 Element Plus 公开的 `@scroll` 事件和 `setScrollTop/setScrollLeft`，不碰内部 DOM 类名。
- `routeLeaveSaved` 防止离开路由后组件卸载时用新页面（内容变短）的 scrollTop=0 覆盖已保存位置。
- `ensureHost()` 处理 Vue 子组件 `onMounted` 早于 AppLayout 父组件注册滚动容器的时序。
- 同页筛选/分页改变时保存旧查询位置、切换到新查询键并重新定位；无缓存时回到顶部。
- 接入列表：合同、应收、联系人、商机、资产、售后、供应商、采购单、交付、库存。
- 采购单、交付列表补齐 URL 查询同步，并监听 `route.query` 以支持浏览器前进/后退。
- 贡献分析：移除报表查询键中的本地 `page`，本地翻页不再重复请求 `/profit-contribution`。

### 3.5 预加载和前台优先

- `request-activity.ts` 在 `apiRequest` 外层 `beginRequest/finally finish`，覆盖 Vue Query 和手工保存。
- `route-data-prefetch.ts`：
  - 工作台、合同、联系人的首屏查询与页面共用同一 query key/queryFn/queryClient。
  - 菜单悬停/键盘聚焦 120ms 后同时准备路由代码和数据。
  - 合同列表、联系人列表悬停行 120ms 后按对象 ID 预取详情。
  - 自动空闲预取：每个登录会话最多 2 个页面、同时最多 1 个自动数据请求、每个目标只安排一次，跳过当前路由和已准备路由。
  - 前台请求进行中不启动新的自动预取；已开始的预取不中途取消。
  - 预取失败静默，不显示业务错误，不缓存为成功空数据。
  - `resetPrefetchState()` 在账号变化、卸载、登录/退出、权限刷新时清理计时器和去重集合。
- 保留 30 秒新鲜期、省流/2G 判断，不延长缓存新鲜期。

### 3.6 认证与权限刷新

文件：`web/src/stores/auth.ts`。

- `clearSessionData()` 现在同时 reset 预取状态、滚动位置，再取消/清空查询。
- `refreshAccount()` 比较 `isAdmin/permissions/contractFieldPermissions`；变化时先清空会话缓存，再应用新账号，避免旧权限内容继续显示。

## 4. 验证证据

| 命令/检查 | 结果 |
| --- | --- |
| `pnpm typecheck` | 通过：shared、web、api、backup-worker 退出 0 |
| `pnpm build` | 通过：发布清单校验 1 条、Vue 类型检查、Vite 构建成功 |
| `pnpm exec vitest run tests/unit --exclude tests/unit/relation-layout.test.ts` | 58 文件 / 259 项通过 |
| `pnpm exec vitest run tests/unit/relation-layout.test.ts` | 16 项通过 |
| 全量单测并行运行 | `relation-layout` 的 100 节点/300 边 p95 用例约 136ms（阈值 <80ms），单独运行通过；判断为并行负载下环境抖动，未改业务代码或阈值 |
| `pnpm exec playwright test tests/e2e/performance.spec.ts` | 7 项通过 |
| 新增 `tests/unit/prefetch-scheduler.test.ts` | 5 项通过：2 页预算、1 并发、去重、前台暂停、reset |
| 新增 `tests/unit/list-scroll-restore.test.ts` | 3 项通过：查询归一化、账号隔离、条目上限/reset |
| 修正 `tests/unit/data-export-workbook.test.ts` | 页签期望补齐既有 `/system/releases`、`/system/feedback` |

`performance.spec.ts` 新增 3 个行为用例：

1. 合同主信息在到款/售后失败时仍可用；失败区显示错误，不显示“暂无”。
2. 合同保存使用 PATCH 返回详情，不再发生第二次 GET 详情；成功提示出现。
3. 应收列表进入合同详情后返回，URL `q` 和 `.stage-main` 滚动位置恢复。

## 5. 未完成/未验证

- 未提交本轮实现改动；基线提交 `e97bfa7` 已在新分支上。初版未部署，后续环境交付见第 8 节。
- 未做计划 §6.2 的国内直连浏览器前后对照。当前本机 Playwright 服务器有代理环境变量警告，不满足“证明国内直连出口”的证据要求。
- 未新增后端接口、SQL、migration、业务表或权限规则；未验证真实 D1 延迟。
- 仅合同详情接入统一 Vue Query 详情缓存；其他详情仍为手动 refs + 请求代次。
- 自动数据预取只覆盖工作台/合同/联系人；其他页面仅菜单意向预取代码。
- 滚动恢复覆盖带详情路由的主列表；RFM、利润贡献、月度利润、通知、产品/账号等页面未强制接入。
- E2E 全部使用路由 mock，没有真实登录账号、真实数据、真实网络。

## 6. 建议外部 AI 重点审查

1. **缓存删除是否过宽**：`clearContractReads` 按业务域删除（例如 `shipment` 会删 `deliveries`、`assets`、`inventory`），是否会造成其他页面无谓骨架屏或误删仍有效缓存？是否应按更细 query key 清理？
2. **编辑快照的可靠性**：`JSON.stringify` 比较编辑字段能否覆盖所有未提交状态（尤其是产品行对象引用、金额字符串格式、关联商机清空）？后台刷新跳过 sync 的条件是否可能保留旧 UI 状态或丢失新版本号？
3. **合同详情 Vue Query 生命周期**：`setQueryData` + `watch(contractDetail)` + `syncFromDetail` 的触发顺序是否可能重复同步或覆盖刚写入的编辑？路由切换时 abort/旧请求保护是否完整？
4. **滚动恢复时序**：`ensureHost()` 只能补注册监听；若宿主注册晚于恢复帧，是否仍可能丢位置？`routeLeaveSaved` 在导航被取消后不重置是否会造成后续卸载不保存？表格内部滚动的保存/恢复是否需要在用户实际滚动后再启用？
5. **预加载预算与优先级**：`preparedRoutes` 在请求失败前就标记，失败后不会自动重试，是否符合预期？`request-activity` 请求永不结束时自动预取会一直暂停，是否需要超时兜底（当前故意未加）？
6. **URL 同步**：采购单/交付列表新增 `watch(route.query)` 后，筛选操作、浏览器前进/后退、URL 外链进入是否存在重复 `loadData` 或旧状态覆盖？两页仍为手动 loading，不是 Vue Query。
7. **测试有效性**：新增 E2E 是否真的覆盖“保存前旧读取晚返回”和“A 保存后 1 秒内切 B 页面不显示旧值”？当前 mock 能证明保存复用响应和滚动恢复，但不能证明真实网络乱序。
8. **未覆盖的验收项**：快速切换详情对象、权限 403 的附属区、省流/极慢网络、空闲预取与前台保存竞争、退出/换账号的旧任务取消，目前主要靠代码审查而非专门 E2E。
9. **范围一致性**：`tests/unit/data-export-workbook.test.ts` 的页签期望修正是为了对齐既有“更新日志/意见反馈”Tab，不属于性能功能；如有异议可回退该测试修正，但会让现有单测失败。
10. **直接网络结论**：目前没有任何“提速百分比”结论；不要把本地 mock E2E 或上次 HTML 采样当成国内直连验收。

## 7. 复现命令

```powershell
git switch codex/interaction-performance
pnpm typecheck
pnpm build
pnpm exec vitest run tests/unit --exclude tests/unit/relation-layout.test.ts
pnpm exec vitest run tests/unit/relation-layout.test.ts
pnpm exec playwright test tests/e2e/performance.spec.ts
```

本报告对应的实施细节记录见 [交互性能交付](2026-10-26-interaction-performance-delivery.md)。

## 8. 部署前审查整改（2026-10-26）

用户在审查后明确要求修复，并允许子代理协作。已完成：

1. **关联销售机会不会因名称读取延迟或失败而被清空**：`syncFromDetail()` 从合同响应初始化关联 ID 并计入编辑基线；名称读取只更新标签。输入、清空或另选会作废旧名称请求。编辑状态同样显示读取失败及重试入口。
2. **写入结果不会被旧详情读取覆盖**：统一 `applyContractDetail()` 先同步取消该对象原有 Vue Query 读取，再回填完整响应；同时推进后台读取代次，旧手工请求不能回写。路由切换、组件卸载与账号变化也会使旧结果失效。使用查询库默认取消选项，保留取消回退先于新结果回填的顺序。
3. **当前毛利会在保存后后台刷新**：未打开查询删除，活跃查询 reset 后重取；清旧值同步完成，成功提示不等待慢毛利响应。删除初版直接移除活跃查询的处理。
4. **修复预取缓存命中的初始化顺序**：原有 autocomplete selection 定义前移到 immediate watcher 之前，避免进入已预取详情时访问尚未初始化的常量。

验证：全项目 `pnpm typecheck` 通过；4 个定向单测文件共 20 项通过（新增 `contract-refresh.test.ts` 的 4 项真实 QueryClient/Observer 测试）；发布清单与缓存测试另外 6 项通过；定向 ESLint 和 diff 检查通过。

`pnpm exec playwright test tests/e2e/performance.spec.ts` 最终 **13 项通过**。新增 6 项覆盖慢/失败商机读取仍保留关联、另选/清空不被旧名称覆盖、缓存重读晚返回、到款后的手工后台读取晚返回、毛利慢刷新不阻塞成功反馈。乱序用例同时验证下一次写入使用新版本号。首次运行 12 过/1 失败：固定 Date.now 冻结既有 GSAP 动画，测试改用持续走动的模拟时钟后全部通过，未改动画或放宽断言。

未新增业务规则分支、后端接口、依赖、migration 或表；保留原有业务域级缓存范围及未提交编辑保护。新增分支只用于旧请求失效、页面生命周期及活跃/非活跃查询区别处理。原第 6 节其余关注项并不因此全部验证完成。

环境交付：`pnpm ship:preview` 退出 0，类型检查、迁移检查（无待应用迁移）、2 条发布清单校验、构建、静态资源上传和触发器部署成功。业务编号 `2026-10-26.2`；Worker `de4b9877-d50e-4c2e-8729-bad84ce0828b`，https://preview.crm.reading.trade 。更新说明按既有模块/字段权限过滤，发布后 465 个运行源码/配置文件与构建前快照哈希一致。回执在忽略目录 `output/interaction-performance-preview-receipt.json`。生产未操作，国内直连真实账号验收未完成，不作实际提速百分比结论；未增加部署后 HTTP 健康探测。

## 9. 生产发布（2026-10-26）

用户明确“如果测试没问题了，就部署到生产环境”。发布前、后各核对 465 个运行源码/配置文件，与已通过 22 项定向单测、13 项浏览器回归的 Preview 快照一致；本轮没有业务代码变化，复用既有测试结果，并重新执行全项目类型检查通过。

`pnpm deploy:prod` 退出 0：发布清单 2 条校验、构建、149 个静态资源上传及触发器部署成功。业务编号沿用 `2026-10-26.2`，不制造重复通知；生产 Worker `e8ca1b56-6cad-4ee1-b3ed-d75f306ca5a1`，https://reading.trade 。本次无新增 migration，未执行 D1 迁移；Preview 保持 `de4b9877`。回执在忽略目录 `output/interaction-performance-production-receipt.json`。

前两次读取 Cloudflare 部署记录超时，原生审计首次因 registry TLS 连接重置失败；仅对本次命令显式启用现有代理后，管理 API、审计和部署均成功，未修改系统代理/VPN。有效审计仍为既有 35 条命中，无新增公告。未提交/推送，未做部署后 HTTP 健康探测、线上真实账号验收或国内直连性能对照，不以部署成功代替这些结论。
