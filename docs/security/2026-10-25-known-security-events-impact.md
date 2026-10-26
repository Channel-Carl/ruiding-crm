# 近期公开安全事件对 CRM 的影响核查

核查日期：2026-10-25。范围：当前 CRM 工作区、已安装依赖、公开厂商通报、Cloudflare 部署元数据及一次 TLS 证书观察。用户要求判断影响；本轮只读调查，未修改应用、依赖、系统软件或线上配置，未部署、迁移、运行业务测试或发送攻击请求。

## 结论

- PHP2Shell、PHP CVE-2026-115560 和前述 PHP-CGI 漏洞不直接适用于当前 CRM：其服务端为 Hono / Cloudflare Workers，前端为 Vue 客户端 SPA，没有 PHP、Apache/PHP-CGI、WordPress 或 Magento 的项目运行链。
- 需要优先维护开发环境：本机实际命令使用 `C:/Program Files/nodejs/node.exe`，版本 **24.19.0**；低于 Node.js 2026-10-21 安全发布的 24.x 修复版 **24.22.1**。Vite **7.3.6** 也命中 Windows 开发服务的命令执行相关公告。
- 按 `pnpm audit --prod` 的依赖分组有 3 条版本命中（2 high / 1 moderate），但逐项核查未发现当前业务代码具备这三条公告要求的输入或调用路径。包被列为生产依赖，不等于其中所有代码都进入线上执行。
- 本轮没有读取线上攻击日志或做主机取证，不能据此判断系统是否曾被入侵。也未逐字节下载比对当前线上脚本与本地文件；远端版本和运行配置已单独核对。

## 当前事实依据

- `wrangler.jsonc`：入口 `api/src/index.ts`，静态目录 `web/dist`，Cloudflare D1 绑定，启用 `nodejs_compat`。兼容日期不是 Node.js 的安装版本，也不能表示底层安全补丁日期。
- `api/src/index.ts:16`：API 交给 Hono；`:18`：非 API 交给 `env.ASSETS.fetch(request)`，没有使用 Hono `serveStatic`。
- `web/src/main.ts:14`、`:18`：浏览器内 `createApp()` / `mount()`；`web/vite.config.ts:31` 构建静态文件。源码未发现 `createSSRApp`、`renderToString`、服务端渲染、外部 source map 解析或运行时模板编译入口。
- 锁文件和实际安装版本一致：Hono 4.13.7、Vue 3.5.41、Vite 7.3.6、Vitest 4.1.11、直接 Zod 4.6.7、TanStack Vue Query 5.102.2。
- Cloudflare 只读部署列表按 `created_on` 降序取最新：生产 **dc998166-06de-44d0-9433-5079db0d6569**，100%，2026-10-25 14:58:53 UTC；Preview **98119278-fbf5-4fdb-9d6b-b63e0eefe662**，100%，14:58:07 UTC。生产版本详情确认静态 SPA 资源、fetch/scheduled 处理器、CSP 和 HSTS 配置。此处读取的版本不是本轮发布。

## 事件与具体影响

| 事件 / 公告 | 我们的实际情况 | 判断及后续 |
| --- | --- | --- |
| PHP2Shell：CVE-2026-109618 / CVE-2026-109619；后续 CVE-2026-115560 | 无 PHP 运行环境、依赖或业务入口 | 当前 CRM 不具备其直接攻击前提；无需为这批漏洞新增 PHP 拦截代码。 |
| Node.js 2026-10-21 安全发布，含 Brotli 越界写 CVE-2026-111497，以及 DNS/TLS 校验等问题 | 本机 Node 24.19.0；修复版 24.22.1。Brotli 问题要求程序解压攻击者提供的数据；未在 CRM 应用源码发现该处理入口 | **版本确实落在需维护范围，优先更新开发/构建机 Node。** 未执行恶意压缩输入，不认定本机已被利用。线上 Workers 使用平台运行时，不能将本机 Node 版本直接当作线上版本；平台底层共享库补丁也不能由本机版本推断。 |
| Vite / launch-editor：CVE-2026-112942 / 112943 / 112944，另有开发服务相关公告 | Vite 7.3.6，修复版 7.3.7。Windows 上开发服务的打开编辑器入口，在攻击者能控制文件参数等条件下可能执行命令 | **开发机的实际维护项。** 生产部署为构建后的静态资源，没有运行 Vite 开发服务。核查时未发现 node/workerd 的监听端口；这是一次进程快照，不能证明历史上始终未暴露。 |
| Vitest / @vitest/mocker：CVE-2026-112949 / 112950 | 4.1.11，修复版 4.1.12。公告针对开发服务 mock 注册/重定向路径 | 当前测试配置为 Node 与 Cloudflare 测试，无 browser 配置或直接 mocker/interceptor 插件注册；仍应随工具维护更新，不能把依赖命中当作已确认可达的攻击入口。 |
| Hono serveStatic：CVE-2026-111757 / GHSA-5r4p-p66f-jhc7 | 4.13.7 命中；修复版 4.13.11。公告要求使用 serveStatic，并依赖路径中间件保护相应静态文件 | **当前调用链不满足触发条件。** 我们由 Cloudflare ASSETS 提供静态资源；API 走独立 Hono 路由。保留升级待办。 |
| Vue SSR 属性名 XSS：GHSA-g2v6-rqmx-r4w6 | Vue 3.5.41 带入 @vue/server-renderer；审计数据库给出的稳定分支修复版为 3.5.42。公告要求服务器渲染攻击者可控的属性键 | **当前 SPA 没有 SSR 调用路径。** 保留升级待办。原仓库通告仍显示早期未修复状态，与更新后的审计数据库有时间差；修复版本以升级时重新核验的发布记录为准。 |
| source-map-js：CVE-2026-93749 / GHSA-68fv-2mgg-jv7q | 1.2.1，修复版 1.2.2。通过 Vue 编译器及构建依赖传递进入依赖树 | 公告要求解析攻击者提供的索引 source map；本项目编译受控源码，Worker 不接收并解析这类文件。**未发现当前线上可达路径**，仍应更新传递依赖。 |
| LiteLLM 2026-10-21 发布包投毒（1.107.0） | 项目依赖、源码和脚本未发现 LiteLLM、BerriAI 代理或其镜像 | 项目当前不命中该包/镜像事件；本轮未扫描整台电脑及其他项目，不能据此排除其他工具的安装历史。 |
| TanStack 2026-05-11 npm 投毒（历史相关事件） | 本项目使用 Vue Query；未发现 Router/Start 依赖 | 官方事后报告明确 Query 不在该事件范围。不能因为包名都以 @tanstack 开头就认定受影响，也不能凭当前锁文件证明任意历史安装都安全。 |
| eMudhra 中间证书私钥泄漏，2026-10-19 发现、10-20 公布 | 生产 reading.trade 本次正常 TLS 验证成功，所见叶证书由 Google Trust Services WE1 签发。Cloudflare 表示已在 CDN、Developer、Zero Trust 产品部署缓解 | 不是当前本站证书需要更换的证据；**客户端信任库仍需维护**。攻击者可以伪造其他域名证书，所以真实站点的证书由别家签发不能排除此类中间人风险。Node 10-21 安全发布也包含相关证书信任更新。Preview 本次 TLS 握手超时，未取得证书；单次超时不能归因于漏洞或入侵。 |

## 依赖检查结果与证据口径

- `pnpm audit --json`：退出 1，表示有安全公告命中；JSON 有效。**35 条版本/依赖路径命中，32 个不同 GHSA 链接，12 个包名；14 high / 17 moderate / 4 low / 0 critical。** 同一公告可能有不同版本分支记录，不能描述为 35 个独立可利用漏洞。
- `pnpm audit --prod --json`：退出 1；3 条，source-map-js、@vue/server-renderer、hono。完整扫描中的部分路径不同于 `--prod`，以各自回执为准。
- 其余主要来自开发/测试链：Cloudflare Vitest 插件 / Miniflare 的 sharp、undici、旧 Zod，以及 ESLint、brace-expansion、esbuild 等。直接 API/shared Zod 已为 4.6.7；不能将开发工具内 Zod 4.4.3 的命中说成生产请求校验仍使用该版本。Drizzle ORM 为 0.45.2，不沿用 8 月旧报告的 0.44.7 状态。
- 原始回执保存在 Git 忽略目录 `output/security-exposure-20261025/`：`pnpm-audit-all.json`、`pnpm-audit-prod.json`、`production-deployments.json`、`preview-deployments.json`、`production-version.json`、`tls-certificates.json`。未安装、更新依赖或运行依赖生命周期脚本。

## 建议处理次序（待实施）

1. 优先将本机 Node 24.x 更新至至少 24.22.1，并确保重新打开的终端、开发服务和构建实际使用新版本。
2. 将 Vite 7.x 更新至至少 7.3.7、Vitest 4.x 更新至至少 4.1.12，按现有依赖关系维护其测试/构建链。处理完重新审计并做针对性回归。
3. 更新 Hono 至至少 4.13.11；核验 Vue 3.5.42 或后续修复版，使 source-map-js 等传递依赖进入修复范围。保持当前静态 SPA 和权限调用链，不为不可达公告叠加业务补丁。
4. 保持业务使用的浏览器和系统证书信任更新；若后续目标是确认是否遭过入侵，再针对已核实的时间段核对 Cloudflare 请求/审计日志和开发机证据。当前未确认入侵，不凭本次包版本命中要求停用 CRM 或重置全部凭据。

上述为调查建议，没有获得本轮实施、系统软件升级或生产发布授权。

## 一手来源

- [PHP 官方安全与后续会话上传说明](https://www.php.net/archive/2026.php)
- [Node.js 2026-10-21 安全发布](https://nodejs.org/en/blog/vulnerability/october-2026-security-releases)
- [Cloudflare Workers 的 Node.js 兼容说明](https://developers.cloudflare.com/workers/runtime-apis/nodejs/)
- [launch-editor Windows 路径校验公告](https://github.com/vitejs/launch-editor/security/advisories/GHSA-587h-7wmj-h5pm)
- [Vitest mock 注入公告](https://github.com/vitest-dev/vitest/security/advisories/GHSA-qxg6-89mg-rqv8)
- [Hono serveStatic 双重解码公告](https://github.com/honojs/hono/security/advisories/GHSA-5r4p-p66f-jhc7)
- [Vue SSR 公告](https://github.com/vuejs/core/security/advisories/GHSA-g2v6-rqmx-r4w6)、[更新后的 GitHub 审计记录](https://github.com/advisories/GHSA-g2v6-rqmx-r4w6)
- [source-map-js 原仓库问题与修复讨论](https://github.com/7rulnik/source-map-js/issues/76)
- [LiteLLM 10 月事件报告](https://docs.litellm.ai/blog/security-incident-oct-21-2026)
- [TanStack 官方事后报告](https://tanstack.com/blog/npm-supply-chain-compromise-postmortem)
- [Cloudflare 关于 eMudhra 的说明](https://blog.cloudflare.com/emudhra-certificate-compromise/)
