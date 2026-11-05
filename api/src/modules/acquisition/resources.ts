import catalog from './resources/v2.4/catalog.json';
import manifest from './resources/v2.4/manifest.json';
export { method, task, resultTemplate, searchGuide } from './resources/v2.4/texts';
export { manifest };
export const groups = [...new Set(catalog.产品.map((p) => p.用途组))];
export const productsFor = (group: string) => catalog.产品.filter((p) => p.用途组 === group);

export const candidateFieldsGuide = `## CRM候选字段收集与展示要求

本要求用于后续搜索与上传，取代旧材料中的六列说明与优先级分类要求；格式升级不要求改写既有研究文件，日常仍按本机接续状态和本轮范围研究。先读原文及附件，有公开依据才填；未公布、不适用、未核实须在unknowns分别说明，不为填满字段猜测。下列新增对象均可省略，数组可为空，不填空字符串或null。

- 阶段与事项：kind按真实性质选procurement（采购线索）、early（早期需求）、channel（合作渠道）、background（背景观察）。公告阶段写facts的stage，使用resultSchema中的英文值；结果公告不能当仍可投标。页面的新发现/有变化由CRM生成，不填写发现日期冒充公告日期。不生成priority，不用旧分类打分；暂不增加跟进状态。
- 目标客户与地区：buyer写真实采购人、使用单位或渠道对象，role解释其身份，不凭名称推断关系。region按原文明示的省市填写province、可选city，subject用buyer（目标客户所在地）或project（项目实施地），不能混用代理机构所在地；地点不明就省略并说明。region.evidenceIds引用出处。
- 商机项目与网页：title写具体公告、项目或合作事项名；canonicalUrl优先使用实际找到的具体原文或附件页。尽力仍未定位时，保留实际能找到的尽可能具体页面（如官网站内搜索结果页，保留真实查询参数；确实仅有首页时也明确说明），在judgment标注【待核事项·出处待查】并在unknowns写明缺口；检索页或首页不能冒充原文，只有摘要的证据用index，未核内容不写成已核事实。不凭网址路径长短判断是否原文，不猜路径、不擅改协议；真实HTTP或HTTPS网页均可，禁止危险协议和带账号密码的链接。evidence保留实际出处、位置和必要短摘。这些是研究候选，不自动成为正式客户或商机。
- 匹配产品与核心参数：demands.name用products目录原名，group用用途组原名；basis区分来源中的真实需求、初步推荐理由、未核配置，不把采购标的或整包名称冒充瑞顶产品。无法匹配时demands可为空，把原始需求和原因写unknowns。keySpecs.text独立摘录原文关键量程、配置、便携/原位、进口限制等，最多600字，尽量一句话；不能把推荐产品参数当成客户要求。keySpecs.evidenceIds引用已核原文/技术附件，具体表格/选项读过才标tablesRead=true。productFit只在已对照目录产品和原文规格后填写：core_match为核心参数明确吻合，broad_fit为品类相关但参数仍宽泛，accessory_consumable为配件/耗材；没有足够信息就省略，不凭产品名称猜成core_match。
- 预算规模：facts的budget仅填原文预算，value保留金额、币种、总项目/整包/设备范围及含税口径；不把中标金额或成交单价放入budget，不按猜测分摊整包金额。只有金额与币种/单位明确、且可直接换算为人民币万元时，才同时填写amountWan数字供前端分档；外币、范围金额、整包中无法分摊的设备金额或口径不清时只保留value，不猜amountWan。若公告未公布则说明，不能填0代替未知。
- 时效：facts的publishedAt是原文公告发布日期；deadline是明确的报名/投标/报价截止，value注明用途和原文时区。只有原文明示公历日期时才同时填写date（YYYY-MM-DD），供CRM按当前日期实时判断是否已过期；不能让AI写死“已截标”。不能把上传时间、搜索时间、预计采购月份当发布日期或截止。对stage=open的候选必须逐条专项核对截止时间：优先读公告正文或附件，其次保留实际搜索摘要中的明确日期；仍找不到时在unknowns写明“截止时间未公布”或“截止时间未核实”，并汇总到本组gaps，不能无事实也无说明。不适用只用于结果、合同、终止等确实无需投标截止的阶段；不编造日期。
- 硬排除：只有原文明确限定国产、不接受进口，且当前匹配项确属无法响应的纯进口产品时，才填写exclusionFlags中的import_restricted，并写basis及evidenceIds。一般性国产优惠、允许进口、产地未知或尚未核型号都不能标硬排除。终止公告由stage=terminated表示；已截标由CRM依据deadline.date实时计算，不写入exclusionFlags。
- 公开联系方式：contacts逐条记录organization、role，以及公开的name、department、phone、email；至少有电话或邮箱，未公布的姓名/部门省略。role用buyer（采购人）、project（项目联系人）、agency（代理机构）、supplier（供货方）、channel（渠道）、other（其他，unknowns说明身份）。每条evidenceIds分别指向出处，不把代理电话挂在采购人名下；仅收集工作用途公开联系信息，不查私人资料，不联系对方。
- 中标供应商与渠道：suppliers逐条记录name、role（winner中标/成交单位、supplier供货方、channel渠道）及scope（对应包号、设备/服务或合作范围）。结果公告查中标名称、awardAmount（成交总额）、unitPrice（具体设备单价）；金额各自保留币种、计量单位和含税口径，scope交代其覆盖范围。没有公开金额时省略，不能反推单价、把整包金额当仪器价格，也不能把尚未中标的投标人记作winner。每条evidenceIds指向实际出处。
- facts、region、contacts、suppliers、keySpecs、exclusionFlags共用证据要求：evidenceIds只能引用候选内真实evidence.id。搜索摘要中已明确的预算、时间、阶段等线索可合规录入facts（evidence.kind设为index），系统会标识为摘要事实并激活分档排序；有实际读取正文/附件的标记为original，依据在技术表格或勾选项时须实际读到对应内容。系统不按字段名强迫虚假读表，也不拒收真实搜索线索。禁止为了形式合规而清空有效事实。
- 最近上传时间由CRM回执生成，startedAt/finishedAt是实际研究时间。交付逐项说明哪些已具备、哪些待核；格式通过、上传保存不等于原网页真实性或产品适配已验收。

新增字段形状示例（仅演示格式，e1须换成该候选的真实证据编号；未核内容直接省略）：
${JSON.stringify(
  {
    region: { province: '江苏省', city: '南京市', subject: 'buyer', evidenceIds: ['e1'] },
    contacts: [
      {
        organization: '示例采购单位',
        role: 'project',
        name: '公告中的联系人',
        department: '公告中的部门',
        phone: '公告中的工作电话',
        email: 'public@example.org',
        evidenceIds: ['e1'],
      },
    ],
    suppliers: [
      {
        name: '示例中标单位',
        role: 'winner',
        scope: '第1包；单价对应某设备每台，人民币含税',
        awardAmount: '人民币85万元（第1包成交总额）',
        unitPrice: '人民币5万元/台（某设备）',
        evidenceIds: ['e1'],
      },
    ],
    keySpecs: { text: '原文要求的关键配置短摘，不写推荐产品自有参数', evidenceIds: ['e1'] },
    productFit: 'core_match',
    exclusionFlags: [
      {
        code: 'import_restricted',
        basis: '原文明确限定国产且当前匹配产品无法满足',
        evidenceIds: ['e1'],
      },
    ],
    facts: [
      {
        field: 'budget',
        value: '人民币90万元（第1包预算）',
        amountWan: 90,
        evidenceIds: ['e1'],
      },
      {
        field: 'deadline',
        value: '投标截止：2026-11-20 09:00（北京时间）',
        date: '2026-11-20',
        evidenceIds: ['e1'],
      },
    ],
  },
  null,
  2,
)}
`;

export function researchInstructions(previousLimit: number) {
  return [
    candidateFieldsGuide,
    '本资料只需首次下载：products包含完整123项产品，groups与coverage列出全部33组。不限制起步组数，可一次研究全部组，也可按实际工作量分批；六批新增数据可合为一个JSON一起上传，不需要每天重新下载。资料或结果格式更新、换电脑或需要同步CRM中的其他改动时再下载。',
    '在本机实际联网研究，按materials中的v2.4方法执行本批groups，执行与独立复核分别记录。CRM不会替你调用模型、搜索或读取附件。',
    '只处理公开研究资料，不读取或上传客户交易资料、密码、Cookie或API密钥。不联系客户，不改CRM。',
    'resultTemplate只是空白结构，不代表已执行。输出符合resultSchema的JSON结果文件，然后在CRM点击“上传结果”。不上传Markdown、PDF、原始附件或聊天全文。',
    '模板requestId供首次研究使用。以后每轮新研究在本机生成新的UUID作为requestId，并按本轮实际范围更新groups和reports、填写实际model、startedAt、finishedAt；同一轮失败重传须保留原requestId和内容。可上传1至33组，reports恰好对应groups；没完成的组仍列出报告、缺口和reviewed=false，不伪造完成。',
    'traces每次实际工具调用一条，id为本文件内唯一正整数。phase为discover或review，tool为search_public/read_public/read_document。input保留query或url、调整查询标记adjustment；output只保留必要的URL、短摘、读取方式、文件哈希或页码等公开证据，不复制全文。每条input/output各不超过64KB，整个文件不超过4MB。',
    '候选evidence.traceId和checks中的traceIds/adjustmentTraceIds引用本文件traces.id；evidence.id在候选内部唯一，facts、region、contacts、suppliers、keySpecs、exclusionFlags中的evidenceIds引用它。服务器入库时统一重编轨迹号。',
    '合并六批时统一重编所有traces.id，同时更新evidence.traceId及checks的traceIds/adjustmentTraceIds，保留全部实际记录，不截断、不补造。仅有搜索摘要时证据不能标original或attachment，摘要中明确的事实可写facts并引用index证据，未知内容列待核，不冒充原文事实；未看表格不能填写tablesRead=true。来源优先具体公告/附件；尽力仍未找到时标注出处待查，保留实际能找到的最具体检索页或入口，不冒充原文，不编造链接。',
    'facts中stage只允许intention（采购意向）、open（招标中）、changed（更正）、terminated（终止）、failed（废标）、retender（重新采购）、result（结果）、contract（合同）、background（背景）。其他事实字段也须按resultSchema填写；格式校验通过不代表证据校验通过。',
    '每组按产品/用途检索采购意向intent、招标tender、项目或团队early、结果result、渠道channel；无需额外凑一条product查询。同一次实际查询可被确实相关的多组checks引用，direction仍对应该调用的主要方向，不复制调用凑次数。无有效结果时实际调整，失败与未查如实保留。',
    '来源按实际问题选择：采购查适用的采购平台、地方公告或采购人原文，早期需求查机构/项目/团队，渠道查供货记录或企业原文；sources中的全国入口供适用时参考，不要求每组逐一搜索。继续自主探索，不因限定site:就判没探索。',
    '独立复核须有实际复核搜索或原文/附件读取，不要求每组额外重搜；同一公开原文可跨组共用真实读取记录。摘要facts允许保留并注明index；原文事实须有实际读取。独立复核缺失如实列缺口，不能伪填reviewed；依据在表格/勾选项时实际读取后再确认。候选只有摘要时可上传为待核线索，不能宣称研究已核实。',
    '交付前除resultSchema外，还须运行与上传服务共用的本地时间、引用及证据校验；本项目命令为pnpm exec tsx scripts/validate-acquisition-upload.ts 结果文件路径。无法运行时如实列出未校验项，不能声称完整通过。本地通过不代表线上前态、幂等、并发或真实网页已验收。',
    'previous与coverage是下载时的快照，不会自动更新。后续优先读取本机最新的研究结果、候选状态、待核和覆盖进度。按原项目/包/轮次接续，不把检查日期当轮次。未读原文不称重核未变。系统核对上传记录的一致性，不宣称重新联网验证。',
    `前态最多${previousLimit}条；previousTotal超过previous.length时说明未提供全部历史，不能声称全量复查。需要的旧候选可在CRM查阅后补充。`,
  ].join('\n');
}
