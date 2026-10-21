# 维护配置与利润贡献统一 Preview 发布

日期：2026-10-19。来源：用户指出维护配置发布覆盖利润看板，要求合到一起，并询问分支/worktree 状态。

## 状态与原因

- 主工作区 `D:/RD业务/CRM系统` 位于 `codex/global-relations-contract-undo`，HEAD `458d27dbe74b0b1355b5a68468864c3ff5fcb59c`，已同时保留两项功能的未提交源码。
- 两个发布副本 `C:/Users/dev/.codex/worktrees/asset-maintenance-preview/CRM系统`、`C:/Users/dev/.codex/worktrees/profit-contribution/CRM系统` 均为同 HEAD 的 detached worktree，并非各自有提交的两条功能分支。不能用一次 Git merge 自动合入尚未提交的文件。
- 利润版本 `c4df0d03` 已保留首版设备维护，但后来维护配置/新建产品配置分别从另一个未包含利润增量的副本发布，造成单个 Preview Worker 被后一次部署替换。

## 本轮合并

- 复用 `profit-contribution/CRM系统` 为两项功能的统一集成发布副本；旧 `asset-maintenance-preview` 原样保留为历史副本，后续这两项功能不要再从旧的单功能副本覆盖发布。
- 维护来源采用最新“新建产品维护配置”版本 `822e2a24-7417-44a7-ad28-3f471d7aa0ba` 对应的 `output/product-maintenance-create-release-manifest.json`（57项）及发布后文档清单；利润采用原 `output/profit-contribution-release-manifest.json`（16项）。核验原字节后合并共72个不同文件；唯一重叠为 `shared/src/index.ts`，保留双方导出，其余代码没有重写或替代。
- 旧54项清单校验发现新版源码变化时即停止，没有写入；随后定位到用户已批准并发布的新建产品修复及57项新清单，再执行合并。合并前原文件保存在忽略目录 `output/backups/preview-union-20261019-143001`。
- 主工作区源码本来已包含双方能力，本轮不覆盖其并发增量；不创建提交、不推送、不改分支指向、不删除旧 worktree，不修改已应用0035/0036或创建新迁移。
- 证据：`output/preview-union-merge-plan.json`、`output/preview-union-release-manifest.json`。

## 验证与发布

- 合并副本 `pnpm typecheck` 通过；双方及共同设备/售后/通知/产品创建链路9份集成文件82项通过，日期/枚举3份单测15项通过。未运行全量套件，未重复各自完整浏览器流程。
- 发布前确认远端无待应用迁移；统一 `pnpm ship:preview` 外层退出0，类型检查、构建、发布成功。Preview Worker **`b587b3d8-6f27-42b0-aa08-6539f495d412`**，https://preview.crm.reading.trade ，Cron仍北京时间每日07:00。不部署生产、不新增真实业务数据，无提交/推送。
- 发布前后72项清单文件SHA256保持不变。健康接口ok/database reachable；当前入口JS同时包含利润贡献路由和产品页加载入口；入口、利润页、利润共享模块、产品页及设备维护页5项线上JS与本次产物SHA256一致。匿名利润API和型号维护配置API均返回401。证据 `output/preview-union-ship-preview.log`、`output/preview-union-verification.json`。这是部署和资源一致性核验，不是已登录线上业务E2E。
- 后续这两项功能统一使用上述集成 worktree；旧维护副本保留历史证据。原分支指向、各副本HEAD和未提交状态不变。发布后文档更新单独记录在 `output/preview-union-postdeploy-doc-manifest.json`，核对发布源清单时应合并该文档覆盖清单。
