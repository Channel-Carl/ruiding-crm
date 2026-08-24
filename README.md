# 瑞顶科研仪器 CRM

面向生态科研仪器代理业务的内部 CRM，覆盖客户机构地图、科研项目与采购需求、销售机会、合同回款、设备存量和售后生命周期。

## 当前状态

项目处于架构与实施设计阶段，尚未开始业务代码开发。

## 设计基线

1. [业务设计](docs/superpowers/specs/2026-08-24-crm-design.md)
2. [全局技术架构](docs/architecture/2026-08-24-system-architecture.md)
3. [物理数据库设计](docs/architecture/2026-08-24-physical-data-model.md)
4. [切片 1 实施任务包](docs/implementation/slice-01-foundation-task-pack.md)
5. [项目记忆](对话精华.md)

## 协作方式

- Codex 负责业务和技术架构、详细设计、任务拆分、代码评审和验收标准。
- 编码 AI 按切片任务包实施，不自行改变业务模型、状态机、权限或数据库结构。
- 发现设计歧义时先提出设计变更请求，设计基线更新后再继续编码。

开发命令、部署说明和环境配置将在切片 1 脚手架建立后补充。
