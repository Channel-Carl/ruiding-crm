# 备份与恢复运行手册

## 备份策略

| 层级 | 方式 | 说明 |
|---|---|---|
| D1 Time Travel | Dashboard bookmark | 重大变更前创建 |
| 逻辑导出 | `wrangler d1 export` | 加密离线存储，不提交 Git |
| 代码 | Git 标签 | 每次发布打 tag |

## 变更前 bookmark

Cloudflare Dashboard → D1 → 目标库 → Time Travel → 创建 bookmark（含日期与 commit SHA）。

## 逻辑导出示例

```bash
wrangler d1 export ruiding-crm-preview --env preview --remote --output=./backup-preview-YYYYMMDD.sql
```

## 恢复决策

- 错误 migration：回滚到 migration 前 bookmark
- 部署后已有新数据：**禁止**直接全库覆盖
- 优先：修 bug + 业务补救；全库恢复为最后手段

## 恢复后验证

- `PRAGMA foreign_key_check;` 无错误
- 关键表行数与金额抽样
- `/api/v1/health` 与管理员登录
- `d1_migrations` 与代码版本一致

## Local 演练

```bash
pnpm db:migrate:local
pnpm test:integration
pnpm test:e2e
```

Time Travel 隔离演练标记为 **Preview 外部待办**。
