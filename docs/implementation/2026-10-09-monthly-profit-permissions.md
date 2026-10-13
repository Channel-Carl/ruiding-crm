# 月度利润独立权限

来源：2026-10-09 用户明确要求“新增月度利润权限”，替代首版仅管理员限制。

- 新增模块 `monthly_profit`，复用现有账号权限设置、管理员绕过规则、权限变更审计和乐观锁。
- `view` 可读取完整月报，包括合同实际金额、客户、采购成本、毛利、费用及趋势；不要求额外合同或采购权限。进入合同详情仍按合同权限校验。
- `edit` 要求同时具有 `view`，可保存月费用草稿、确认和修改费用；月报无归档操作，不授予 `archive`。
- 普通账号默认无权限，由管理员显式授予；不回填新模块授权，不改变既有权限。
- 新 migration 0030 仅重建 `account_permission` CHECK，保留所有旧行、字段及外键，新增 `monthly_profit`，保留历史 `supply_cost` 约束取值。无业务表新增，既有迁移保持不变。
- 前端菜单和路由使用模块查看权限，费用编辑入口使用编辑权限；服务端 GET/PUT 分别强制校验查看/编辑权限。费用金额校验、审计、乐观锁及利润计算不变。
- 验收：无权限/未登录拒绝、仅查看读取成功且写入拒绝、编辑草稿/确认/并发及审计、管理员默认可用、权限配置保存及撤销、迁移保留旧权限与约束。

## 验证结果

- 定向集成测试 32/32（contract-margin、permissions、auth、monthly-profit-permission-migration），共享枚举单测 5/5；类型检查及修改文件定向 ESLint 通过。
- `tests/browser/monthly-profit-permissions.py` 使用本地真实 Vue 页面与隔离虚构 API：拒绝无权限路由、只读报表、编辑草稿、管理员默认可用、权限开关与关闭查看清除编辑均通过，不访问真实业务数据库。
- 已删除月报菜单/路由/API 的管理员专属限制，改用已有模块权限机制；没有新增兼容 fallback。唯一新模块能力限制为无归档，共享 `supportsModuleArchive` 供初始化、验证和界面统一使用，数据库维护对应约束。
- 费用审计/乐观锁和利润取数保持现有实现。期间未封账、历史成本待核对仍是既有业务边界。

## 依赖审计记录（2026-10-09）

`pnpm audit --prod --audit-level high` 报告两项既有高危告警，本轮无依赖改动：

- [source-map-js GHSA-68fv-2mgg-jv7q](https://github.com/advisories/GHSA-68fv-2mgg-jv7q)：涉及消费攻击者提供的索引 source map。当前 Vue 编译器只使用 SourceMapGenerator；PostCSS 使用 Consumer 处理本地构建来源，未使用公告涉及的 SourceNode.fromStringWithSourceMap，应用不接收外部 source map。当前功能及发布路径未发现触发入口。
- [Vue server-renderer GHSA-g2v6-rqmx-r4w6](https://github.com/advisories/GHSA-g2v6-rqmx-r4w6)：涉及 SSR 属性输出。本项目使用浏览器 createApp，API 返回 JSON/静态资源，没有 SSR 调用，当前运行路径不使用受影响功能。

按可达性核查，两项不阻塞本次权限发布；依赖升级留待独立维护，复核日期 2026-10-16。若引入外部 source map 或 SSR，须先重新评估和升级。
