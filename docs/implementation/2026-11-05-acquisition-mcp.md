# 本机获客 MCP 与双客户端接通

日期：2026-11-05。用户明确要求完成 MCP、配置 Codex 与 Antigravity，并在完成后删除 skill 的“上线后启用”描述；同轮再次强调简单，不要过度工程化。

## 最终结果

本地 stdio MCP 已开发，两个客户端配置均指向 `services/acquisition-mcp/server.mjs`，并共用 Windows 当前用户加密保存的获客专用凭据。默认 Preview，没有启用生产环境。

| 按实际客户端配置启动的 MCP | 首次/重复结果 | 运行 | 真实候选 | 按编号查回 |
| --- | --- | --- | --- | --- |
| Codex | saved | 5 | 0 | 哈希一致 |
| Antigravity | already_saved | 5 | 0 | 哈希一致 |

研究编号：`ab349089-ac9d-4481-b594-e13b4c0b497c`。解析内容 SHA256：`215167caf0ea79bcf087cf3979e181f78269ce72bd1a4bf16660bbcbc42f96a3`。状态 `partial`，回执明确保存成功但没有真实研究，仍有覆盖缺口。验收文件位于 `D:/RD业务/客户拓展研究/2026-11-05/MCP接通验收/CRM上传结果.json`，没有上传或改写原有研究 JSON，没有新增正式客户、商机或真实候选。

本次按配置命令启动并通过真实 MCP 协议执行工具，证明两份配置、凭据、上传和查回可用；当前已打开的旧聊天是否自动重载取决于客户端，未显示工具时刷新 MCP 或新开聊天即可，不宣称已操作两个客户端的聊天界面执行。

## 调用与边界

本机文件路径 → CRM 共用本地校验（含解析后的requestId/内容哈希）→ MCP用限定凭据调用既有上传接口 → 原权限、证据/合并、审计和整批事务 → 核对服务端回执。响应丢失先按原研究编号查回；仍不确定返回unknown，明确保留原文件原样重试。明确的4xx错误原样返回，不换编号掩盖冲突。回执文件与研究结果分开。

没有任意SQL、URL、HTTP请求或凭据读取工具。文件路径经过realpath检查，限制在研究目录内，保留4MiB上限。日常不运行浏览器桥接或常驻Web服务，只有客户端启动的stdio进程。

凭据复用既有session表，专用前缀参与完整token哈希，7天有效。服务端不论Bearer还是Cookie都对专用前缀实施固定方法/路径白名单，仅开放上传、回执和研究资料；不能访问其他模块、签发新凭据或成为普通浏览器会话。每次仍查询有效账号/会话并要求管理员。没有新表、migration、外键、枚举或业务状态机。

一次连接采用已登录CRM管理员确认，由本机一次性接收程序加密保存凭据，未读取浏览器Cookie/密码。用户曾遇两处连接问题，已分别查明并修复：

- 页面CSP禁止向本机跨域fetch。改为精确origin/source/一次性码的窗口postMessage，本机弹窗再同源提交；没有放宽全站CSP、CORS或安全头。
- 本机PowerShell安全模块自动加载失败。删除SecureString模块转换及BSTR处理，直接调用Windows原生ProtectedData加解密，实际读写通过；没有明文存储后备分支。

保留必要的限定权限、校验和本机加密，未新增队列、云端获客平台、通用导入层或数据库旁路。凭据只存在于浏览器/本机程序内存和当前用户加密文件，不写入配置、日志、聊天、研究JSON或Git。授权到期需要正常重新连接。

## 文件与配置

- MCP：`services/acquisition-mcp/`（server、client、vault、authorize及定向测试）。
- CRM：`api/src/modules/acquisition/mcp-access.ts`、session中间件、获客路由、typed API和获客页连接提示；本地校验输出增加研究编号及内容哈希。
- Codex：`C:/Users/dev/.codex/config.toml`，通过 `codex mcp add` 增加 `ruiding-acquisition`。
- Antigravity：`C:/Users/dev/.gemini/config/mcp_config.json` 增加同名stdio启动命令。
- 其余MCP条目保留；旧配置备份位于 `C:/Users/dev/.agents/mcp-config-backups/2026-11-05-acquisition/`，可能含原连接凭据，不展示、不入Git。
- 唯一共享skill及crm-upload说明改为现行四工具流程，删除“上线后启用/未上线”条件，保留Cloudflare仅异常排查和已保存/重复/失败/不确定的区别；五客户端链接检查通过。

## 验证与依赖

- 22项获客接口测试、14项既有认证/权限回归通过，覆盖凭据用途限制、Cookie逃逸、再签发禁止、过期、撤销、停用和管理员身份变化。
- 39项既有获客规则/上传客户端单测通过；追加弹窗回传检查后上传客户端5项通过。
- MCP8项Node测试通过，含原生加密往返、严格本机接收、路径/大小边界、部分研究已保存、超时查回、内容冲突和stdio发现。
- 完整类型检查、定向lint及Preview构建通过。新增官方MCP SDK 1.32.2，pnpm安装禁用脚本、frozen lockfile验证；现有workspace importer未变，仅新增MCP包，生产依赖审计0漏洞。没有自动升级其他依赖。
- 双客户端真实MCP验收如上；没有用直接D1写入代替上传。凭据实际到期为2026-11-12 15:42（Asia/Singapore）。

## 发布

初次接入Preview `2026-11-05.6`，Worker `464fbc9d-a67e-4d10-a823-9ba2568af91e`。浏览器回传修复静默发布为 `2026-11-05.7`，Worker `659d65f6-3923-4812-bc86-456a00a2f9d2`，https://preview.crm.reading.trade/acquisition 。保留20条原日志和通知，未部署生产、commit或push。最新冻结代码与发布日志位于 `output/acquisition-mcp-callback-20261105/preview/`；后续仅本机凭据存储修复不涉及Worker代码。

实际配置启动命令及MCP验收结果在 `.context/acquisition-mcp-20261105/client-{launch-configs,acceptance}.json`；这些文件不含凭据。原成果、配置及完整skill备份在同轮before目录和本机共享技能备份目录。

配置参考：[Codex MCP](https://developers.openai.com/codex/mcp)、[Antigravity MCP](https://antigravity.google/docs/mcp?tab=ide)、[MCP服务端开发](https://modelcontextprotocol.io/docs/develop/build-server)。
