# 安全依赖更新交付

日期：2026-10-28。授权：用户“去解决，该更新就更新”，接续 10 月 25 日的影响核查。范围为本机 Node.js、CRM 依赖和 Preview 交付；本轮没有生产发布授权。

## 更新结果

| 组件 | 更新前 | 更新后 |
| --- | --- | --- |
| 本机 Node.js | 24.19.0 | 24.22.1 |
| Hono | 4.13.7 | 4.13.14 |
| Vue | 3.5.41 | 3.5.44 |
| Vite | 7.3.6 | 7.3.7 |
| Vitest | 4.1.11 | 4.1.12 |
| Cloudflare Vitest 插件 | 1.0.0 | 1.4.9 |
| Wrangler | 4.125.0 | 4.154.0 |
| Drizzle Kit | 0.31.10 | 0.31.11 |
| source-map-js（传递依赖） | 1.2.1 | 1.2.2 |
| sharp（测试工具链） | 0.35.2 | 0.35.5 |
| undici（测试工具链） | 7.29.0 | 7.30.1 |

同时更新 ESLint 插件和 TypeScript ESLint 的相关依赖链，消除 js-yaml、brace-expansion、postcss-selector-parser、旧测试工具 Zod 等已知公告命中。没有跨到 Vite 8 或 Vitest 5，没有改业务规则、权限、状态机、数据库模型或迁移文件。

- 本轮更新前审计为 **40 条版本命中：17 high / 19 moderate / 4 low / 0 critical**。10 月 25 日的 35 条是历史快照，不作为当前基数。
- 更新后 `pnpm audit --json`、`pnpm audit --prod --json` 均退出 **0**，各级已知漏洞命中均为 **0**；独立发布副本的审计同样退出 0。这仅是当前公告库和锁文件的检查结果，不是入侵取证或未知漏洞保证。
- Node 安装包来自 nodejs.org，SHA-256 与官方清单一致，签名有效、签发主体为 OpenJS Foundation。Windows Installer 退出 0，无自动重启。安装后 `node` 和 `pnpm exec node` 均确认使用 `C:/Program Files/nodejs/node.exe` 24.22.1。官方这批安全发布含 Brotli、DNS/TLS 校验和 eMudhra 证书信任更新；未据此宣称其他员工设备或所有客户端的信任库都已更新。
- 项目 Node 引擎下限改为 `^22.23.4 || ^24.22.1 || >=26.12.1`，配合现有 `engine-strict=true` 防止再次用本次已知未修复的旧运行时安装项目。

## 根因与唯一额外约束

调用链仍为 Worker → Hono API / Cloudflare ASSETS → Vue 客户端；本轮根因是依赖树锁定在已披露漏洞的版本，直接通过更新依赖及锁文件修复，没有叠加业务拦截、fallback 或特殊权限分支。

Drizzle Kit 最新 0.31.11 仍依赖已弃用的 `@esbuild-kit/esm-loader`，其 `@esbuild-kit/core-utils` 将 esbuild 限定为 `~0.18.20`，普通升级无法越过已知开发服务漏洞。因此仅增加一条定向解析约束：

`@esbuild-kit/core-utils>esbuild = 0.25.12`

已实际执行 core-utils 的同步 CommonJS 和异步 ESM TypeScript 转换，并加载项目 `drizzle.config.ts`，均通过。后续上游移除旧 loader 或修正版本范围时，应删除这条约束。它是尚存的依赖维护债务，不是业务兼容分支。未删除既有业务逻辑；旧易受影响的依赖节点已从新锁文件移除。

安装先禁用脚本，检查 esbuild/workerd 安装脚本及 vue-demi 适配脚本后，只重建现有允许的包；没有扩大脚本允许名单。主目录及发布副本均通过离线冻结锁文件安装。

## 验证

| 检查 | 结果 |
| --- | --- |
| 主目录与独立发布副本 `pnpm typecheck` | 通过 |
| 60 个单测文件 | 282 项通过 |
| 9 个关键集成文件 | 93 项通过：认证、安全输入、合同及状态撤销、库存、交付、导出、更新说明 |
| 本地真实浏览器流程 | 1 项完整流程通过：登录、修改首次密码、更新说明展开/确认/重试、私有反馈及管理员答复 |
| TypeScript 编译器与 Drizzle 配置兼容性 | 通过 |
| 修改文件格式及定向 diff 检查 | 通过 |
| 正式前端构建、更新清单校验 | 浏览器测试构建通过；发布构建结果见下方发布回执 |

没有运行全量业务集成/E2E，不把这 93 项和 1 个流程描述为全部业务验收。未做远端登录、攻击请求、生产数据写入或部署后的 HTTP 健康探测。

## 发布保护与范围

- 发布副本：`D:/RD业务/CRM系统/.probe/security-update-release-20261028`，只用于本次发布，不替代主开发目录。
- 冻结 669 个源码、配置及测试文件；根/API/Web 的共享包链接均指向副本自身。主目录的数据分析及真实导出目录未复制进副本。
- 验证期间另一个任务修改了售后客户功能、更新清单和构建编号。保留主目录的这些新改动，发布使用已验证的冻结副本，未将并发新功能混入本轮。主目录目前的其他构建编号不能代替本轮发布副本编号。
- 默认浏览器测试端口 8788 被其他任务占用；仅在发布副本临时改用 18788 完成验证，测试结束后恢复测试文件，669 项文件哈希重新核对。没有关闭他人的服务。
- 发布前以 Cloudflare 只读部署列表核对 Preview 仍为 `4cb4b076-3020-4f45-bad7-bc826e91ea7d`，发生变化则停止发布以避免覆盖。无本次新增迁移；远端迁移检查为 `No migrations to apply`。
- 业务编号 **2026-10-28.1**，追加一条“完成系统基础组件安全维护”，显式使用现有全员可见权限；已发布条目没有改写。主目录并发追加的售后版本单独保留。

## 回执与接续

Preview 发布命令退出 **0**：业务编号 **2026-10-28.1**，Worker **d639f240-d8a0-412a-9337-d9898b5621df**，https://preview.crm.reading.trade 。更新清单校验、构建、127 个静态资源上传、Worker 和定时触发器发布成功；无待应用迁移。

使用既有 `ruiding-crm` 认证 profile，按项目交付顺序完成类型检查、`pnpm db:migrate:preview --profile ruiding-crm`、`pnpm deploy:preview --profile ruiding-crm`，等同 `ship:preview` 的执行阶段。发布回执 `output/security-update-20261028/preview-publish.log`。没有发布生产；本机 Node 与主目录依赖更新已实际生效。

原始回执及备份在 Git 忽略目录 `output/security-update-20261028/`：Node 官方校验清单和安装日志、变更前清单和文件备份、原生审计前后 JSON、冻结安装、类型/单测/集成/浏览器日志、编译器兼容测试、发布源码清单和并发变化清单。首轮未完成的安装及端口占用记录保留；最终安装与隔离端口浏览器验证已通过。早期临时编译器验证脚本误用两种不同输出格式，修正脚本后验证通过，没有为测试而改业务实现。

本轮不提交或推送 Git，不清理原工作区。后续生产发布仍须用户当轮明确授权，并以届时实际要发布的完整版本重新核对。

## 官方依据

- [Node.js 2026-10-21 安全发布](https://nodejs.org/en/blog/vulnerability/october-2026-security-releases)
- [Vite / launch-editor Windows 安全公告](https://github.com/vitejs/launch-editor/security/advisories/GHSA-587h-7wmj-h5pm)
- [Hono 静态文件双重解码公告](https://github.com/honojs/hono/security/advisories/GHSA-5r4p-p66f-jhc7)
- [esbuild 开发服务公告](https://github.com/evanw/esbuild/security/advisories/GHSA-67mh-4wv8-2f99)
- [先前影响核查](2026-10-25-known-security-events-impact.md)


## 2026-10-28 后续整合发布

用户在售后修复对话明确追加授权，将本安全维护与售后客户显示/搜索/补录合并发布 Preview 和生产。已从同一冻结组合副本完成 `2026-10-28.3`：Preview Worker `a1c4b714-fd2d-43a8-a457-e809a6497f2e`，生产 Worker `cc11dcec-aefd-4626-8cf8-e361c57f3ac1`。本报告前述“未发布生产”仅为首阶段历史状态，当前安全依赖已发布生产；本机 Node 升级不等同员工其他设备更新。组合验证、发布回执及源码清单见 [售后与整合交付](../implementation/2026-10-28-service-customer-fix.md)。未更改业务数据、未提交/推送。
