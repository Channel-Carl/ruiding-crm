# 获客上传校验与资料说明修正

日期：2026-11-05。来源：用户明确要求“去改Gemini没改的部分”，包括待核出处统一、本地实际校验、允许真实HTTP参考链接，以及正文事实不强制表格标记。保留Gemini已完成的网页补查与研究成果，本轮未改写研究JSON。

## 最终行为

- 优先具体公告或附件；尽力仍找不到时，标注【待核事项·出处待查】，保留实际能找到的最具体页面，包括官网搜索页、含实际查询参数的页面；确实只有首页时也说明缺口，不冒充原文。不按路径长短或是否根路径拒收候选，继续使用既有判断、待核事项及index证据。
- 公开参考链接允许HTTP/HTTPS，禁止javascript/data/file/ftp等非网页协议和带账号密码的链接。CRM仅保存并展示链接，不新增服务端联网读取；CRM自身会话与API传输配置未改变。
- 原文正文中明确记载的预算、数量、金额或进口条件，同样可作为已读并独立复核的事实依据。删除按字段名强迫tablesRead=true的旧门槛；依据在表格/勾选项时，研究方仍须实际读到并如实标记。没有原文或独立复核的事实仍拒收。
- 本地汇总与上传服务共用时间、组集合、引用、证据、独立读取及同组身份重复检查。缺少查询、原文或复核可如实保存为partial，不自动变成已完成研究。

## 调用链与根因修复

原来页面使用共享Schema，服务端在AcquisitionService中另有纯业务检查，而Python只复制了其中“工具成功、URL对应”的一部分，所以本地通过仍可能上传失败。现在服务端和本地命令直接调用 `api/src/modules/acquisition/validation.ts`，Python仅经stdin调用该命令，删除了简化版证据校验。

纯校验在数据库写入前运行；幂等、线上前态、并发、权限、审计与事务仍由原服务端链路处理。本地检查不访问数据库或网络，不宣称真实上传成功或网页内容已被CRM核实。

删除的旧逻辑：Python自写validate_evidence_compliance及JSONSchema单独放行；服务内重复维护的纯校验与private validateReport；字段tablesRequired分支；skill中按根路径硬判定及“找不到就只留本地”的旧约定；URL中无法完整导出到JSON Schema的重复协议/凭据判断。URL规则统一在共享Schema，导出URI格式与协议/凭据正则。

没有新增业务表、状态机、权限、migration、依赖或候选特殊放行分支。新命令只有文件/stdin输入方式的工具分支，未知轨迹引用和重复编号直接报错，不再保留旧编号作为替代值。

## 修改位置与同步

- CRM：共享acquisition Schema，获客rules/service/resources，新增模块内validation.ts，前端HTTP/HTTPS报错文字；构建编号2026-11-05.2。
- 本地入口：`scripts/validate-acquisition-upload.ts`。运行时资料说明集中在resources.ts的researchInstructions，服务下载与本轮模板同步使用同一来源。
- 共享skill：`C:/Users/dev/.agents/skills/ruiding-daily-search/SKILL.md`、`references/crm-upload.md`及`references/crm_pack_template.json`；本地副本`D:/RD业务/获客资料/每日获客/CRM研究资料模板.json`同步。两模板字节一致，SHA256为`8715A2BEFDB671C7E927D823CEC4482031ECF23EBFD4F4837AD02755F184912E`。
- 当日`aggregate_all.py`删除重复检查并调用共用命令；未执行实际汇总生成，也未覆盖当日六批原稿、研究JSON、日报或Word。冻结v2.4方法正文不改。
- 修改前完整skill备份：`C:/Users/dev/.agents/skill-library-backups/2026-11-05-acquisition-upload-rules/ruiding-daily-search`；脚本及本地模板备份在`.context/acquisition-upload-rules-20261105/`。五客户端入口检查通过，未创建重复副本。

本地校验示例：

```powershell
Set-Location -LiteralPath 'D:\RD业务\CRM系统'
pnpm exec tsx scripts/validate-acquisition-upload.ts 'D:\RD业务\客户拓展研究\2026-11-05\CRM上传结果.json'
```

命令失败返回非零，不写研究文件。JSON输出分别说明本地检查结果、完成组数和缺口；数据库前态、幂等及并发仍需实际上传检查。项目或依赖不可用时必须报告未检查，不能改写简化规则后宣称完整通过。

## 验证和发布

- 定向单测35项、获客接口测试19项通过；包含HTTP待核搜索页实际接口保存为partial、正文无表格事实接收、危险协议拒收、独立读取/坏引用/越界时间拒收。
- Python到原生命令的真实桥接检查通过：当前结果本地检查通过，构造“只有搜索摘要却填写预算事实”的记录被拒。研究结果文件与本轮开始前哈希相同。
- 完整pnpm typecheck、定向ESLint、构建、20条既有更新清单校验通过。quick_validate在UTF-8模式通过；默认Windows GBK读取失败后以`python -X utf8`重跑，未改校验器。依赖审计0 high/critical，1项既有moderate，未改依赖。
- 发布前通过Cloudflare读取当前Preview源码映射，对比244份后端/共享源码，仅本轮获客文件有差异。冻结700份发布文件，构建后原源及副本哈希均未变化；保留当前Preview原更新清单，不新增或改写任何更新通知。
- 冻结副本`pnpm ship:preview`退出0；无待应用migration。Preview构建`2026-11-05.2`，Worker `ab756b59-dd20-482c-a06b-0c1ca2f9c733`，https://preview.crm.reading.trade/acquisition 。没有生产部署、commit或push。
- 发布后的匿名HTTP探测返回403，原因尚未确定，未完成线上页面及真实账号上传验收；不把该探测记为成功。Wrangler上传和域名/触发器发布成功回执已取得。

发布副本、日志、清单与探测记录：`output/acquisition-upload-rules-20261105/preview/`。技术边界仍是：本系统核对记录一致性，不自动证实网页内容、真实工具调用或表格已被正确理解；旧候选的出处与产品适配仍由实际研究补核，未新增路径启发式替代核验。
