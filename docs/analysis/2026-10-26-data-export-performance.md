# 数据导出长时间不完成：排查与修复

日期：2026-10-26。用户反馈生产导出极慢，复现时补充“一直没有成功生成”。初次只读排查后，用户明确授权修复并部署 Preview/生产，要求本次不记录版本更新。修复与发布结果见末节；前述诊断证据均为修复前状态。

## 结论与直接证据

已经复现一个与线上配置、导出组件完全一致的阻断原因：较大的 Excel 内部文件触发压缩库的 Blob Worker，而页面 CSP 未允许该来源，压缩回调没有完成，页面一直等待生成结果。这是生成流程卡住，不能只按数据库慢查询处理。

- 用户本次点击对应的生产实时日志：`POST /api/v1/system/data-export/generate`，HTTP 200、outcome=ok、wallTime=389 ms、cpuTime=42 ms、无异常；Worker `eee152ae-8c1f-4505-bc76-a4af87bff9f9`。导出审计时间 `2026-10-26T12:33:47.424Z`，4684 行、脱敏模式。服务器完成不代表浏览器已收到全部数据或文件已保存。
- 当前生产为其他会话刚发布的 `2026-10-26.3` / `eee152ae`，排查过程中已重新核对；本轮未发布。8 份导出相关源码仍与 `.2` 已发布源码快照相同。
- 生产页面实际响应 CSP：`script-src 'self'`，没有 `worker-src` 或 `child-src`。压缩库使用的 `blob:` Worker 不在允许范围中。[规则说明](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/worker-src)。
- 本地隔离浏览器使用与生产 SHA-256 完全相同的 `/assets/index-C0q3FMiX.js`，没有替换或模拟压缩库。三个场景仅改变数据量或页面 CSP：

| 场景 | 结果 |
| --- | --- |
| 当前 CSP，10 行 × 15 列 | 6 ms 完成，无控制台错误 |
| 当前 CSP，490 行 × 15 列 | 5 秒后仍停在生成中；控制台明确报告 Blob Worker 被 CSP 阻止 |
| 同一份 490 行数据，仅添加 `worker-src 'self' blob:` | 42 ms 完成，无控制台错误 |

这些是隔离复现耗时，不能当作修复后的生产下载速度。尚未取得用户浏览器本次的控制台错误或成功下载文件；最终修复仍需生产同条件回归。

## 调用链与根因

`DataExportPage.generate()` → 后端鉴权、单批 D1 快照、脱敏和审计 → 返回 JSON → `createExportWorkbooks()` → 按需加载 `write-excel-file/universal` → `fflate.zip()` → Blob Worker 压缩 → 等待 Blob → 显示下载按钮。

定位：`web/src/modules/system/DataExportPage.vue`，`web/src/lib/data-export-workbook.ts:78`，`web/public/_headers:6`。当前安装 `write-excel-file@4.1.1`、`fflate@0.8.3`；`fflate/esm/browser.js` 对单个待压缩内部文件小于 160000 字节时同步压缩，否则使用 Worker。这个阈值针对 Excel 内部 XML 等文件的未压缩大小，不是业务行数或最终 XLSX 大小。

Worker 的消息回调负责完成压缩；库未处理该 Worker 的启动错误事件。CSP 阻止线程后，没有成功或失败回调回到导出 Promise，页面既不会出现下载按钮，也不会进入现有 catch/finally。此前小样本和 Node 运行通过，均不能覆盖浏览器在 CSP 下的大文件线程分支。

## 排查阶段的建议顺序

1. 最小根因修复：在现有 CSP 中单独明确 `worker-src 'self' blob:`，允许当前导出压缩组件的实际运行方式；保留 `script-src 'self'` 等其他限制及业务权限、脱敏和审计。此项会扩大 Worker 可用来源，实施时需按该窄范围核验，不建议关闭整个 CSP 或加入 `unsafe-eval`。
2. 补一个使用实际页面安全头、足够触发异步压缩的浏览器回归；小数据、大数据、脱敏双文件和原始单文件均需真正生成可打开的 XLSX，不能仅验证接口 200。
3. 次要等待优化：目前等数据接口返回后才加载 Excel 库，可提前到进入导出页时加载，或与数据请求并行。本轮代理绕过的单次资源读取约 2.46 秒，但出口地区未核实，不作为国内直连基准，也不保证等量提速。

本次数据总量只有 4684 行、49 张业务表。生产 D1 查询统计中相关 SQL 平均约 0.5～1.4 ms，身份查询的相关子查询均命中已有索引；当前仓储也已使用一次 `db.batch()`，不能把 49 条 SQL 误当成 49 次浏览器 HTTP 请求。现有证据不支持优先新增导出任务系统、服务器缓存或盲目补索引。

## 证据与边界

仅保留范围、行数、状态、时长和虚构数据测试结果，不保存真实业务导出、Cookie 或认证令牌。

- `output/export-diagnosis-20261026/tail-summary.json`：生产实时日志摘要；监听已结束。
- `production-page-headers.json`、`production-export-asset.json`：上述目录内的线上 CSP 与导出资源哈希核对。
- `csp-reproduction.json`：同目录内的三个隔离浏览器结果。
- `synthetic-summary.json`：同目录内按真实表行数构造的 4684 行虚构数据 Node 基准；其 0.15～0.52 秒生成结果不能替代浏览器 CSP 验证。
- 隔离复现脚本位于 Git 忽略的 `.probe/export-csp-server-20261026.mjs`、`.probe/export-csp-check-20261026.py`；临时服务已停止。未执行全库测试或应用构建。
- 历史日志 API 不接受现有 CLI 登录，当前 Wrangler 的可申请权限列表不含该日志查询权限；用户已授权查日志。尝试独立诊断登录在权限校验阶段失败，未创建新凭据。用户明确 Cloudflare 后台改用其侧边浏览器登录；页面内容读取工具反复超时，最终通过现有 CLI 实时监听取得上述证据，无需再以缺少用户授权为由阻塞。

## 修复与两环境发布（2026-10-26）

用户授权：“你直接去改，改完之后部署preview和生产，这次不需要记录版本更新”。

- **运行改动仅一处**：`web/public/_headers` 的 CSP 增加 `worker-src 'self' blob:`，声明现有 Excel 组件实际需要的线程来源。`script-src 'self'` 和其他安全头保持原值；权限、脱敏、审计和数据库访问完全不改。这是配置与真实运行方式对齐的根因修复，没有新增备用导出、超时吞错、状态分支、依赖或数据库迁移；没有需要删除的历史 workaround。
- **回归**：新增 `tests/e2e/data-export.spec.ts`，在本地构建页面真实 CSP 下分别导出脱敏与原始的1000行×15列数据，确认确实创建 Blob Worker、生成下载按钮并下载3个真实 XLSX，无 CSP 拦截或未处理异常。另用 ZIP CRC 与 XML 解析验证3份文件，业务表均为1001行（含表头）、内部 XML 约516 KB，超过异步压缩触发阈值；脱敏业务文件不含虚构真实机构名，身份表与原始文件包含对应名称，工作表无公式节点。首轮未脱敏测试因直接点击隐藏的原生复选框而失败；改为点击可见标签后2项均通过，未改产品交互或放宽断言。
- **必要检查**：全项目 `pnpm typecheck`、4项导出文件单测、2项浏览器回归、定向 ESLint/Prettier/diff检查、发布清单校验与构建通过。原生 `pnpm audit --json` 仍为既有35条依赖路径命中（14 high/17 moderate/4 low/0 critical），32个GHSA集合与此前生产发布一致；没有依赖变化，新配置不引入相关包调用路径。既有风险调查和维护待办继续有效。
- **版本与发布边界**：遵用户本次指示，不修改更新说明或构建编号，不新增通知；两环境保留业务编号 `2026-10-26.3`。发布前核对生产已发布 `.3` 的465份源码/配置完全一致，再加 `_headers` 共466份文件制作修复快照；Preview/生产发布后均与验证快照一致。Preview同步获得已发布生产的既有 `.3` 内容，没有重写其说明。
- **Preview**：`pnpm ship:preview` 退出0，`No migrations to apply`，Worker `323ebb52-2670-4ebc-afcd-cbcf9f9327f4`，https://preview.crm.reading.trade 。
- **生产**：`pnpm deploy:prod --profile ruiding-crm` 退出0，Worker `865dddb4-6903-4489-9b1f-1397cc12814d`，https://reading.trade 。无新migration，未执行生产数据库迁移。两次发布前均核对目标版本，保留其他会话已经发布的增量；未提交或推送。
- **剩余边界**：部署回执确认发布，未做部署后HTTP探测或线上真实账号再次下载；用户需刷新已打开的导出页，让浏览器接收新 CSP 后重试。本次不承诺生产耗时。压缩库未把其他 Worker 启动故障回传到 Promise 的行为仍是依赖层技术债，本次没有用超时或 fallback 遮盖；提前加载 Excel 库的次要等待建议未纳入本次阻断修复。

发布日志、源码快照、原生审计与文件验证摘要：`output/export-csp-fix-20261026/`（Git忽略目录，只含虚构测试文件和必要元数据）。
