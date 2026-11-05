# 获客六列字段、技能与能力包同步核查

2026-11-04。用户要求核对新列表所需数据，并同步skill和能力包。本轮未启动新获客研究，未改写或重传旧结果。

## 当前上传文件的实际情况

本机 `D:/RD业务/客户拓展研究/2026-11-04/CRM上传结果.json` 经过当前共享schema解析后的SHA-256为 `e05f1452de24edd53df24d0ac590594a687708b650580f94dbfb5f38a07d0e3b`，与Preview最近一次run_id=2的upload_manifest一致。远端只读SELECT，changes/rows_written均为0。以下统计对应实际上传的33组80条候选，不是抽样。

| 列 | 当前数据 | 限制 |
|---|---|---|
| 事项 | kind，80/80 | 是候选性质，不代表已核实商机 |
| 目标客户 | buyer，80/80 | 填写了名称，不表示关系和身份已核实 |
| 商机项目 | title，80/80 | 是研究候选名称，未自动创建正式商机 |
| 匹配产品 | demands，80/80非空 | 混有采购需求名称和型号，不能认定80条均已完成目录产品匹配 |
| 网页链接 | canonicalUrl，80/80 | 57条为域名根路径/首页；其他23条仅证明有路径，未验证内容和有效性 |
| 截止时间 | deadline，0/80 | 全部facts为空；不能从判断文字中的日期补成已核实截止时间 |

最近上传时间由系统回执记录，2026-11-04 16:47:15（UTC+8），与JSON研究开始/结束时间区分。JSON符合结构不代表上述业务信息齐全。

## 最小同步方案

调用链：当前CRM资源说明 → researchPack.instructions和materials.resultTemplate → 代码生成的resultSchema/空resultTemplate → skill内置模板与本地模板 → 本机研究输出 → 现有上传校验 → 六列表格。

原问题是页面已展示六列，但研究说明尚未解释这六列如何填写，且旧demands混用采购标的和推荐产品。当前资源resources.ts只维护一份candidateFieldsGuide，在下载包两处引用；不改冻结v2.4原文、不新增上传字段、格式版本、数据库migration、强制填满分支或下游猜测。现有解析、证据验证和候选待核边界不变。

同步唯一共享技能的SKILL.md、references/crm-upload.md及crm_pack_template.json，并更新D:/RD业务/获客资料/每日获客/CRM研究资料模板.json。补充目录产品原名/用途组、basis区分原始需求与匹配理由及配置未知；不能确定匹配时demands可空，原始需求与原因保留unknowns。链接须具体页，只有首页则继续查或留本地待查；deadline仅填有原文和独立复核的截止要求，无/未公布/未核的区别在unknowns中说明，页面当前仍统一显示待核实。

## 核验与交付

16项获客集成测试、定向lint/格式通过；内置和本地模板字节一致，123产品和resultSchema与更新前一致、33组空结构通过共享schema，保留两项默认采购来源且无在线前态。完整共享技能已备份至C:/Users/dev/.agents/skill-library-backups/2026-11-04-acquisition-fields；quick_validate通过，入口连接脚本确认5个客户端同源Junction。旧会话需重新加载skill，Gemini CLI可用/skills reload。

发布回执见output/acquisition-field-guidance-20261104/preview。原始统计见同目录上级uploaded-field-audit.json。现有80条仍需实际补查，不能靠本次说明更新变为信息齐全或研究验收通过。

已静默发布Preview 2026-11-04.6，Worker `97132355-909b-499d-840c-a3ed006b1a6b`，https://preview.crm.reading.trade/acquisition 。pnpm ship:preview的完整类型检查、迁移状态（无待应用项）、19条发布清单及构建通过；以.5冻结基准只叠加3文件，702文件前后哈希一致，既有更新日志和通知不变。未部署生产，未commit/push，未发布后HTTP探测或真实上传。
