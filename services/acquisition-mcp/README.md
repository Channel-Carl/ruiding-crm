# 瑞顶获客 MCP

Codex 和 Antigravity 共用本程序，默认连接 Preview。通过 CRM 上传接口保存，不直接写数据库。

日常使用四个工具：

- `get_connection_status`：验证本机授权与 CRM 访问。
- `validate_acquisition_file`：以 `file_path` 传入研究目录内 JSON，调用 CRM 共用校验。
- `upload_acquisition_file`：校验、上传、核对回执，并保存 `*.上传回执.json`。
- `get_acquisition_upload`：以研究 `request_id` 查回保存回执。

研究文件只允许来自 `D:/RD业务/客户拓展研究`，最多4MiB。重试保留原文件和编号。`partial` 是已保存且研究有缺口；`unknown` 是暂时无法确认。Cloudflare 只用于异常排查，无需每次登录。

出错先按研究编号查回；持续错误或回执不一致，再核对原代码和对应环境的Worker日志，必要时只读查询保存记录。具体排查入口统一见共享技能的 [CRM上传要求](C:/Users/dev/.agents/skills/ruiding-daily-search/references/crm-upload.md#上传出错时怎么查)，不绕过CRM直接写库。

首次连接或授权到期时运行：

```powershell
node "D:/RD业务/CRM系统/services/acquisition-mcp/authorize.mjs"
```

在打开的 Preview 页面确认连接，必要时允许本机连接弹窗。凭据7天有效，仅当前 Windows 用户可解密，存于 `%APPDATA%/RuidingAcquisitionMcp/preview.dpapi`；不要发送到聊天、写入客户端配置或提交 Git。取消管理员身份、停用账号或撤销该会话后，服务端拒绝访问。客户端配置没有明文凭据。

授权页面通过精确来源、窗口和一次性码核对的 `postMessage` 将凭据交给本机弹窗；弹窗向自己的本机地址提交。凭据不进入网址、剪贴板或浏览器存储，CRM 的 `connect-src 'self'` 不变。授权完成后本机接收程序退出，日常只需 MCP stdio 进程。

客户端旧聊天未显示工具时，刷新 MCP 或新开聊天。不要通过重启整个工作区中断无关任务。

验证：`pnpm --filter @ruiding/acquisition-mcp test`。`check-clients.mjs` 仅供开发验收，会按 `.context/acquisition-mcp-20261105/client-launch-configs.json` 中从实际配置提取的启动命令测试两端；提供验收 JSON 路径时会真实上传到 Preview。
