# 瑞顶科研仪器 CRM

面向生态科研仪器代理业务的内部 CRM，覆盖客户机构地图、科研项目与采购需求、销售机会、合同回款、设备存量和售后生命周期。

## 当前状态

项目处于架构与实施设计阶段，尚未开始业务代码开发。

## 设计基线

1. [业务设计](docs/superpowers/specs/2026-08-24-crm-design.md)
2. [全局技术架构](docs/architecture/2026-08-24-system-architecture.md)
3. [物理数据库设计](docs/architecture/2026-08-24-physical-data-model.md)
4. [全量编码任务总调度](docs/implementation/00-coding-ai-master-plan.md)
5. [切片 1：基础底座](docs/implementation/slice-01-foundation-task-pack.md)
6. [切片 2：销售核心](docs/implementation/slice-02-sales-core-task-pack.md)
7. [切片 3：合同回款](docs/implementation/slice-03-contract-payment-task-pack.md)
8. [切片 4：设备售后与通知](docs/implementation/slice-04-asset-service-notification-task-pack.md)
9. [切片 5：经营视图与最终验收](docs/implementation/slice-05-integration-final-acceptance-task-pack.md)
10. [Codex 最终审查清单](docs/implementation/final-codex-review-checklist.md)
11. [项目记忆](对话精华.md)

## 协作方式

- Codex 负责业务和技术架构、详细设计、任务拆分和最终独立审查。
- 编码 AI 按总调度从 1A 到 5F 连续实施，每个子任务自行执行质量闸门、报告和提交，不自行改变业务模型、状态机、权限或数据库结构。
- 发现设计歧义时先提出设计变更请求，设计基线更新后再继续编码。

开发命令、部署说明和环境配置将在切片 1 脚手架建立后补充。
