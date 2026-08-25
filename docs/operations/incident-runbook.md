# 事故响应运行手册

## 通用排查

1. `GET /api/v1/health`
2. 收集 `requestId`
3. Workers Observability 日志检索
4. 检查最近部署、migration、`job_run`

## 登录故障

- 检查 `APP_ORIGIN`、Cookie、`setup/status`
- 账号 `is_active`、`must_change_password`
- 修正配置后重新部署

## 连续 5xx

- D1 可用性与限额
- 最近 migration
- Worker 回滚（见 deployment-runbook）

## Cron failed

```sql
SELECT * FROM job_run ORDER BY started_at DESC LIMIT 10;
```

管理员可 `POST /api/v1/system/trigger-cron` 幂等重跑。

## D1 限额

- 检查无分页大查询
- 短期降并发；中期优化索引（需 migration 审批）

## Migration 失败

1. 停止写入
2. 保存错误输出
3. 隔离库复现修复
4. 评估 Time Travel
5. 重新 apply + `pnpm test:integration`

## 告警建议

| 信号 | 阈值 |
|---|---|
| Worker 5xx | >1% / 5min |
| Health 503 | 连续 3 次 |
| Cron failed | 最近 job_run |
| Migration 失败 | CI/手动步骤失败 |
