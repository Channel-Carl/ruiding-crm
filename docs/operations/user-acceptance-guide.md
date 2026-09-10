# 用户验收指南（UAT）

四类角色业务验收步骤。使用虚构数据；不得含真实客户信息或 secret。

## 角色与权限

| 角色 | 权限要点 |
|---|---|
| 管理员 | 全模块或 is_admin |
| 销售 | customer_map、research、opportunity、work、dashboard |
| 合同回款 | contract、dashboard view |
| 售后 | asset、service、dashboard |

## 销售（约 10 分钟）

高校 → 学院 → 课题组 → 老师 → 项目 → 需求 → 商机 → 跟进/待办 → Pipeline 推进 → 时间轴可查。

## 合同回款（约 15 分钟）

多商机合同 → 签署成交 → 部分回款 → 逾期 → 冲正 → 看板与 ledger 一致。

## 售后（约 15 分钟）

合同生成设备 → 交付/安装/验收 → 保修状态 → 售后工单 → resolved/closed → 时间轴完整。

## 管理员（约 15 分钟）

账号/权限、产品/方向、审计日志、系统状态、Cron job-runs。

## 跨角色

- 看板 widget drill-down 与列表筛选一致
- ~~`/data-quality` 可跳转修复~~（2026-09-07 已废弃，U-05：待补资料模块永久删除）
- 只读/无权限边界正确

Preview 全流程 UAT：**外部待办**（需授权）。Local E2E 已覆盖核心旅程。
