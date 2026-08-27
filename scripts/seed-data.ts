import {
  normalizeEmail,
  normalizeName,
  normalizePhone,
  normalizeProductPart,
  normalizeUsername,
} from '../shared/src/index';
import { hashPassword, LOCAL_SEED_PASSWORD } from './password';

function sqlString(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

function nullableSqlString(value: string | null): string {
  return value === null ? 'NULL' : sqlString(value);
}

export interface SeedBuildOptions {
  /** When false, skips account creation and uses the existing admin (id 1). */
  includeAccounts?: boolean;
  seedKind?: 'local' | 'preview';
}

const cachedSqlByKey = new Map<string, string>();

/**
 * Builds fictional demo seed SQL. Stable within a process so repeated invocations
 * produce identical SQL; database-level idempotency comes from upstream skip logic.
 */
export function buildSeedSql(options: SeedBuildOptions = {}): string {
  const includeAccounts = options.includeAccounts ?? true;
  const seedKind = options.seedKind ?? (includeAccounts ? 'local' : 'preview');
  const cacheKey = `${seedKind}:${includeAccounts}`;
  const cached = cachedSqlByKey.get(cacheKey);
  if (cached !== undefined) {
    return cached;
  }
  const sql = generate(includeAccounts, seedKind);
  cachedSqlByKey.set(cacheKey, sql);
  return sql;
}

const ORG = (name: string) => `(SELECT id FROM organization_unit WHERE name = '${name}')`;
const CONTACT = (name: string) => `(SELECT id FROM contact WHERE name = '${name}')`;
const OPP = (title: string) => `(SELECT id FROM opportunity WHERE title = '${title}')`;
const PRODUCT_BY_MODEL = (model: string) => `(SELECT id FROM product WHERE model = '${model}')`;
const CONTRACT = (title: string) => `(SELECT id FROM contract WHERE title = '${title}')`;
const CONTRACT_ITEM = (title: string, seqNo: number) =>
  `(SELECT id FROM contract_item WHERE contract_id = ${CONTRACT(title)} AND seq_no = ${seqNo})`;
const ASSET_BY_SERIAL = (serialNo: string) => `(SELECT id FROM asset WHERE serial_no = '${serialNo}')`;
const SERVICE_CASE = (caseNo: string) => `(SELECT id FROM service_case WHERE case_no = '${caseNo}')`;

interface ActivitySeed {
  type: string;
  dayShift: number;
  hour: number;
  linkColumn: 'organization_unit_id' | 'contact_id' | 'opportunity_id';
  linkSelector: string;
  subject: string;
  content: string;
  outcome: string | null;
  meaningful: boolean;
}

interface TaskSeed {
  title: string;
  description: string | null;
  dayShift: number;
  hour: number;
  priority: string;
  status: string;
  completedDayShift: number | null;
  linkColumn: 'organization_unit_id' | 'contact_id' | 'opportunity_id';
  linkSelector: string;
}

const ACTIVITY_SEEDS: ActivitySeed[] = [
  {
    type: 'phone',
    dayShift: -2,
    hour: 3,
    linkColumn: 'opportunity_id',
    linkSelector: OPP('土壤碳通量系统商务确认'),
    subject: '商务条款沟通',
    content: '确认付款节奏与交付周期。（虚构记录）',
    outcome: '等待中标通知',
    meaningful: true,
  },
  {
    type: 'demo',
    dayShift: -18,
    hour: 5,
    linkColumn: 'opportunity_id',
    linkSelector: OPP('土壤碳通量系统技术方案'),
    subject: '现场演示',
    content: '向课题组演示 EF-100 并采集现场数据。（虚构记录）',
    outcome: '认可技术路线',
    meaningful: true,
  },
  {
    type: 'proposal',
    dayShift: -4,
    hour: 8,
    linkColumn: 'opportunity_id',
    linkSelector: OPP('土壤碳通量系统商务确认'),
    subject: '提交正式报价',
    content: '提交虚构正式报价方案。',
    outcome: '进入商务流程',
    meaningful: true,
  },
  {
    type: 'visit',
    dayShift: -25,
    hour: 6,
    linkColumn: 'opportunity_id',
    linkSelector: OPP('温室气体分析仪参数锁定'),
    subject: '参数交流拜访',
    content: '与陈示例核对分析仪参数表。（虚构记录）',
    outcome: '参数基本锁定',
    meaningful: true,
  },
  {
    type: 'meeting',
    dayShift: -10,
    hour: 7,
    linkColumn: 'opportunity_id',
    linkSelector: OPP('温室气体分析仪招标跟进'),
    subject: '招标答疑会',
    content: '参加虚构招标答疑会并记录澄清项。',
    outcome: '补交资质材料',
    meaningful: false,
  },
  {
    type: 'email',
    dayShift: -20,
    hour: 2,
    linkColumn: 'opportunity_id',
    linkSelector: OPP('土壤碳通量系统项目推进'),
    subject: '发送项目计划书',
    content: '邮件发送虚构项目计划书。',
    outcome: null,
    meaningful: false,
  },
  {
    type: 'note',
    dayShift: -44,
    hour: 1,
    linkColumn: 'opportunity_id',
    linkSelector: OPP('土壤碳通量系统项目推进'),
    subject: '需求梳理备注',
    content: '整理课题组对多点位自动校准的诉求。（虚构记录）',
    outcome: null,
    meaningful: false,
  },
  {
    type: 'wechat',
    dayShift: -40,
    hour: 4,
    linkColumn: 'contact_id',
    linkSelector: CONTACT('赵示例'),
    subject: '微信回访',
    content: '了解实验室使用情况。（虚构记录）',
    outcome: null,
    meaningful: false,
  },
  {
    type: 'tender',
    dayShift: -12,
    hour: 3,
    linkColumn: 'opportunity_id',
    linkSelector: OPP('温室气体分析仪招标跟进'),
    subject: '获取标书',
    content: '购买虚构标书并准备应答文件。',
    outcome: null,
    meaningful: false,
  },
  {
    type: 'phone',
    dayShift: -50,
    hour: 5,
    linkColumn: 'opportunity_id',
    linkSelector: OPP('温室气体分析仪参数锁定'),
    subject: '项目进展电话',
    content: '询问平台项目申报进度。（虚构记录）',
    outcome: '仍在评审',
    meaningful: false,
  },
];

const TASK_SEEDS: TaskSeed[] = [
  {
    title: '逾期：提交土壤碳通量系统修改方案',
    description: '虚构逾期待办，用于演示逾期提醒。',
    dayShift: -2,
    hour: 3,
    priority: 'high',
    status: 'pending',
    completedDayShift: null,
    linkColumn: 'opportunity_id',
    linkSelector: OPP('土壤碳通量系统商务确认'),
  },
  {
    title: '今日：确认投标资质材料',
    description: null,
    dayShift: 0,
    hour: 12,
    priority: 'urgent',
    status: 'pending',
    completedDayShift: null,
    linkColumn: 'opportunity_id',
    linkSelector: OPP('温室气体分析仪招标跟进'),
  },
  {
    title: '未来：电话确认关键老师',
    description: null,
    dayShift: 9,
    hour: 9,
    priority: 'normal',
    status: 'pending',
    completedDayShift: null,
    linkColumn: 'opportunity_id',
    linkSelector: OPP('北生大生态仪器潜在线索'),
  },
  {
    title: '已完成：整理参数清单',
    description: null,
    dayShift: -1,
    hour: 9,
    priority: 'low',
    status: 'completed',
    completedDayShift: -1,
    linkColumn: 'contact_id',
    linkSelector: CONTACT('张示例'),
  },
  {
    title: '已取消：重复的会议提醒',
    description: '虚构取消样例。',
    dayShift: -5,
    hour: 9,
    priority: 'normal',
    status: 'cancelled',
    completedDayShift: null,
    linkColumn: 'organization_unit_id',
    linkSelector: ORG('土壤呼吸课题组'),
  },
];

function generate(includeAccounts: boolean, seedKind: 'local' | 'preview'): string {
  const ownerPrimary = 1;
  const ownerSecondary = includeAccounts ? 2 : 1;
  const nowIso = new Date().toISOString();
  const now = sqlString(nowIso);
  const todayUtcMidnight = Date.UTC(
    new Date().getUTCFullYear(),
    new Date().getUTCMonth(),
    new Date().getUTCDate(),
  );
  const isoAt = (dayShift: number, hourUtc = 1): string =>
    new Date(todayUtcMidnight + dayShift * 86_400_000 + hourUtc * 3_600_000).toISOString();

  const statements: string[] = [];

  if (includeAccounts) {
    const admin = hashPassword(LOCAL_SEED_PASSWORD);
    const sales = hashPassword(LOCAL_SEED_PASSWORD);
    const service = hashPassword(LOCAL_SEED_PASSWORD);

    // ---- Accounts and permissions -------------------------------------------
    statements.push(`INSERT INTO account (
        username, username_normalized, password_algorithm, password_iterations,
        password_salt, password_hash, display_name, is_admin, is_active,
        must_change_password, password_changed_at, last_login_at, row_version, created_at, updated_at
      ) VALUES
      ('admin', ${sqlString(normalizeUsername('admin'))}, 'pbkdf2-sha256', ${admin.iterations}, ${sqlString(admin.salt)}, ${sqlString(admin.hash)}, '系统管理员', 1, 1, 0, ${now}, NULL, 1, ${now}, ${now}),
      ('sales.li', ${sqlString(normalizeUsername('sales.li'))}, 'pbkdf2-sha256', ${sales.iterations}, ${sqlString(sales.salt)}, ${sqlString(sales.hash)}, '李测试', 0, 1, 1, ${now}, NULL, 1, ${now}, ${now}),
      ('service.wang', ${sqlString(normalizeUsername('service.wang'))}, 'pbkdf2-sha256', ${service.iterations}, ${sqlString(service.salt)}, ${sqlString(service.hash)}, '王测试', 0, 1, 1, ${now}, NULL, 1, ${now}, ${now});`);

    const permissionRows = [
      'customer_map',
      'research',
      'opportunity',
      'work',
      'contract',
      'asset',
      'service',
      'dashboard',
      'system',
    ]
      .map((module) => `(1, '${module}', 1, 1, 1, ${now}, 1)`)
      .join(',\n     ');
    statements.push(
      `INSERT INTO account_permission (account_id, module, can_view, can_edit, can_archive, updated_at, updated_by_account_id) VALUES\n     ${permissionRows};`,
    );
  }

  // ---- Organizations ---------------------------------------------------------
  statements.push(`INSERT INTO organization_unit (
      parent_id, type, name, short_name, normalized_name, province, city, address, website,
      importance, is_internal, owner_account_id, remark, row_version, created_at, updated_at
    ) VALUES
    (NULL, 'university', '虚构北方生态大学', '北生大', ${sqlString(normalizeName('虚构北方生态大学'))}, '京沪测试省', '示例市', '示例路 1 号', NULL, 'key', 0, 1, '仅用于本地开发的虚构高校', 1, ${now}, ${now});`);
  statements.push(`INSERT INTO organization_unit (
      parent_id, type, name, short_name, normalized_name, province, city, address, website,
      importance, is_internal, owner_account_id, remark, row_version, created_at, updated_at
    )
    SELECT id, 'college', '环境科学学院', '环科院', ${sqlString(normalizeName('环境科学学院'))}, '京沪测试省', '示例市', NULL, NULL, 'normal', 0, 1, NULL, 1, ${now}, ${now}
    FROM organization_unit WHERE name = '虚构北方生态大学';`);
  statements.push(`INSERT INTO organization_unit (
      parent_id, type, name, short_name, normalized_name, province, city, address, website,
      importance, is_internal, owner_account_id, remark, row_version, created_at, updated_at
    )
    SELECT id, 'laboratory', '生态系统通量实验室', '通量室', ${sqlString(normalizeName('生态系统通量实验室'))}, '京沪测试省', '示例市', NULL, NULL, 'normal', 0, 1, NULL, 1, ${now}, ${now}
    FROM organization_unit WHERE name = '环境科学学院';`);
  statements.push(`INSERT INTO organization_unit (
      parent_id, type, name, short_name, normalized_name, province, city, address, website,
      importance, is_internal, owner_account_id, remark, row_version, created_at, updated_at
    )
    SELECT id, 'research_group', '土壤呼吸课题组', '土呼组', ${sqlString(normalizeName('土壤呼吸课题组'))}, '京沪测试省', '示例市', NULL, NULL, 'key', 0, 1, NULL, 1, ${now}, ${now}
    FROM organization_unit WHERE name = '生态系统通量实验室';`);
  statements.push(`INSERT INTO organization_unit (
      parent_id, type, name, short_name, normalized_name, province, city, address, website,
      importance, is_internal, owner_account_id, remark, row_version, created_at, updated_at
    ) VALUES
    (NULL, 'research_institute', '虚构南方环境研究所', '南环所', ${sqlString(normalizeName('虚构南方环境研究所'))}, '江南测试省', '示例市', '示例路 88 号', NULL, 'normal', 0, ${ownerSecondary}, '仅用于本地开发的虚构研究所', 1, ${now}, ${now});`);
  statements.push(`INSERT INTO organization_unit (
      parent_id, type, name, short_name, normalized_name, province, city, address, website,
      importance, is_internal, owner_account_id, remark, row_version, created_at, updated_at
    )
    SELECT id, 'department', '碳循环研究中心', '碳中心', ${sqlString(normalizeName('碳循环研究中心'))}, '江南测试省', '示例市', NULL, NULL, 'normal', 0, ${ownerSecondary}, NULL, 1, ${now}, ${now}
    FROM organization_unit WHERE name = '虚构南方环境研究所';`);
  statements.push(`INSERT INTO organization_alias (organization_unit_id, alias, normalized_alias, created_at)
     SELECT id, '北生大测试校', ${sqlString(normalizeName('北生大测试校'))}, ${now}
     FROM organization_unit WHERE name = '虚构北方生态大学';`);

  // ---- Topics and products ---------------------------------------------------
  statements.push(`INSERT INTO research_topic (parent_id, name, normalized_name, is_active, sort_order, row_version, created_at, updated_at) VALUES
     (NULL, '土壤呼吸', ${sqlString(normalizeName('土壤呼吸'))}, 1, 10, 1, ${now}, ${now}),
     (NULL, '碳循环', ${sqlString(normalizeName('碳循环'))}, 1, 20, 1, ${now}, ${now}),
     (NULL, '涡度相关', ${sqlString(normalizeName('涡度相关'))}, 1, 30, 1, ${now}, ${now});`);
  statements.push(`INSERT INTO product (
       brand, brand_normalized, model, model_normalized, name, category, description, is_active, row_version, created_at, updated_at
     ) VALUES
     ('EcoFlux', ${sqlString(normalizeProductPart('EcoFlux'))}, 'EF-100', ${sqlString(normalizeProductPart('EF-100'))}, 'EcoFlux 土壤通量分析仪', '土壤通量', '虚构产品，仅供本地开发', 1, 1, ${now}, ${now}),
     ('PlantSpec', ${sqlString(normalizeProductPart('PlantSpec'))}, 'PS-200', ${sqlString(normalizeProductPart('PS-200'))}, 'PlantSpec 光合测定系统', '植物生理', '虚构产品，仅供本地开发', 1, 1, ${now}, ${now});`);

  // ---- Contacts and affiliations ----------------------------------------------
  statements.push(`INSERT INTO contact (
      name, title, phone, phone_normalized, email, email_normalized, wechat, office_address,
      profile_summary, owner_account_id, last_contact_at, remark, row_version, created_at, updated_at
    ) VALUES
    ('张示例', '副教授', '13800001111', ${sqlString(normalizePhone('13800001111'))}, 'zhang.demo@example.test', ${sqlString(normalizeEmail('zhang.demo@example.test'))}, 'zhang_demo', NULL, '虚构联系人', 1, NULL, NULL, 1, ${now}, ${now}),
    ('赵示例', '实验员', '13800002222', ${sqlString(normalizePhone('13800002222'))}, 'zhao.demo@example.test', ${sqlString(normalizeEmail('zhao.demo@example.test'))}, 'zhao_demo', NULL, '虚构联系人', 1, NULL, NULL, 1, ${now}, ${now}),
    ('陈示例', '研究员', '13800003333', ${sqlString(normalizePhone('13800003333'))}, 'chen.demo@example.test', ${sqlString(normalizeEmail('chen.demo@example.test'))}, 'chen_demo', NULL, '虚构联系人', ${ownerSecondary}, NULL, NULL, 1, ${now}, ${now});`);
  statements.push(`INSERT INTO contact_affiliation (contact_id, organization_unit_id, position, is_primary, start_date, end_date, created_at, updated_at)
     SELECT c.id, o.id, '课题组负责人', 1, '2024-01-01', NULL, ${now}, ${now}
     FROM contact c JOIN organization_unit o ON o.name = '土壤呼吸课题组'
     WHERE c.name = '张示例';`);
  statements.push(`INSERT INTO contact_affiliation (contact_id, organization_unit_id, position, is_primary, start_date, end_date, created_at, updated_at)
     SELECT c.id, o.id, '实验室管理员', 1, '2023-03-01', NULL, ${now}, ${now}
     FROM contact c JOIN organization_unit o ON o.name = '生态系统通量实验室'
     WHERE c.name = '赵示例';`);
  statements.push(`INSERT INTO contact_affiliation (contact_id, organization_unit_id, position, is_primary, start_date, end_date, created_at, updated_at)
     SELECT c.id, o.id, '中心主任', 1, '2022-09-01', NULL, ${now}, ${now}
     FROM contact c JOIN organization_unit o ON o.name = '碳循环研究中心'
     WHERE c.name = '陈示例';`);
  statements.push(`INSERT INTO organization_topic (organization_unit_id, research_topic_id, created_at, created_by_account_id)
     SELECT o.id, t.id, ${now}, 1
     FROM organization_unit o JOIN research_topic t ON t.name = '土壤呼吸'
     WHERE o.name = '土壤呼吸课题组';`);
  statements.push(`INSERT INTO contact_topic (contact_id, research_topic_id, created_at, created_by_account_id)
     SELECT c.id, t.id, ${now}, 1
     FROM contact c JOIN research_topic t ON t.name = '土壤呼吸'
     WHERE c.name = '张示例';`);

  // ---- Slice 2: unified sales opportunities (slice 06) ------------------------
  // One open opportunity per pipeline stage plus hold/won/lost samples.
  // Project info (课题名/基金号/经费来源) lives on the opportunity itself.
  const opportunityInserts = [
    `(${sqlString('北生大生态仪器潜在线索')}, NULL, ${ORG('虚构北方生态大学')},
       ${ownerPrimary}, 'open', 'lead', 300000, NULL, NULL, 5, NULL, 'none', NULL,
       '电话确认关键老师', ${nullableSqlString(isoAt(9, 9))}, ${nullableSqlString(isoAt(-100, 4))},
       NULL, NULL, NULL, NULL, NULL,
       NULL, NULL, NULL, NULL,
       'website', '虚构线索商机。')`,
    `(${sqlString('光合测定系统需求确认')}, ${CONTACT('赵示例')}, ${ORG('生态系统通量实验室')},
       ${ownerPrimary}, 'open', 'need_confirmed', 480000, NULL, '2026-12-10', 15, NULL, 'discussing', NULL,
       '整理技术参数清单', ${nullableSqlString(isoAt(9, 10))}, ${nullableSqlString(isoAt(-20, 4))},
       NULL, NULL, NULL, NULL, NULL,
       NULL, NULL, NULL, NULL,
       'referral', '虚构建档商机。')`,
    `(${sqlString('土壤碳通量系统项目推进')}, ${CONTACT('张示例')}, ${ORG('土壤呼吸课题组')},
       ${ownerPrimary}, 'open', 'project_formed', 1200000, NULL, '2026-11-30', 25, NULL, 'discussing', NULL,
       '确认课题组采购计划', ${nullableSqlString(isoAt(9, 11))}, ${nullableSqlString(isoAt(-44, 4))},
       NULL, NULL, NULL, NULL, NULL,
       ${sqlString('土壤碳通量长期观测平台')}, 'DEMO-FUND-001', ${sqlString('虚构国家自然科学基金')}, NULL,
       'exhibition', '虚构项目形成商机。')`,
    `(${sqlString('土壤碳通量系统预算确认')}, ${CONTACT('张示例')}, ${ORG('土壤呼吸课题组')},
       ${ownerPrimary}, 'open', 'budget_confirmed', 1300000, NULL, '2026-11-15', 45, NULL, 'partially_adopted', NULL,
       '跟进经费到位进度', ${nullableSqlString(isoAt(9, 12))}, ${nullableSqlString(isoAt(-90, 4))},
       NULL, NULL, NULL, NULL, NULL,
       ${sqlString('土壤碳通量长期观测平台')}, 'DEMO-FUND-001', ${sqlString('虚构国家自然科学基金')}, NULL,
       'existing_customer', '虚构停滞样例（超过 45 天阈值）。')`,
    `(${sqlString('土壤碳通量系统技术方案')}, ${CONTACT('张示例')}, ${ORG('土壤呼吸课题组')},
       ${ownerPrimary}, 'open', 'solution_proposed', 1250000, NULL, '2026-10-30', 60, NULL, 'strongly_aligned', NULL,
       '安排现场演示', ${nullableSqlString(isoAt(9, 13))}, ${nullableSqlString(isoAt(-18, 4))},
       NULL, NULL, NULL, NULL, NULL,
       ${sqlString('土壤碳通量长期观测平台')}, 'DEMO-FUND-001', ${sqlString('虚构国家自然科学基金')}, NULL,
       'outbound', '虚构技术方案商机。')`,
    `(${sqlString('温室气体分析仪参数锁定')}, ${CONTACT('陈示例')}, ${ORG('碳循环研究中心')},
       ${ownerPrimary}, 'open', 'spec_aligned', 980000, NULL, '2027-01-20', 75, NULL, 'confirmed', NULL,
       NULL, NULL, ${nullableSqlString(isoAt(-25, 4))},
       NULL, NULL, NULL, NULL, NULL,
       ${sqlString('区域温室气体监测网络建设')}, NULL, NULL, NULL,
       'outbound', '虚构缺下一步样例。')`,
    `(${sqlString('温室气体分析仪招标跟进')}, ${CONTACT('陈示例')}, ${ORG('碳循环研究中心')},
       ${ownerPrimary}, 'open', 'procurement', 980000, NULL, '2027-01-05', 85, NULL, 'confirmed', NULL,
       '确认投标资质材料', ${nullableSqlString(isoAt(0, 12))}, ${nullableSqlString(isoAt(-10, 4))},
       NULL, NULL, NULL, NULL, NULL,
       ${sqlString('区域温室气体监测网络建设')}, NULL, NULL, NULL,
       'outbound', '虚构今日到期下一步。')`,
    `(${sqlString('土壤碳通量系统商务确认')}, ${CONTACT('张示例')}, ${ORG('土壤呼吸课题组')},
       ${ownerPrimary}, 'open', 'commercial', 1240000, NULL, '2026-09-28', 95, NULL, 'confirmed', NULL,
       '等待中标通知书', ${nullableSqlString(isoAt(0, 15))}, ${nullableSqlString(isoAt(-4, 4))},
       NULL, NULL, NULL, NULL, NULL,
       ${sqlString('土壤碳通量长期观测平台')}, 'DEMO-FUND-001', ${sqlString('虚构国家自然科学基金')}, NULL,
       'outbound', '虚构商务确认商机。')`,
    `(${sqlString('光合测定系统暂缓')}, ${CONTACT('赵示例')}, ${ORG('生态系统通量实验室')},
       ${ownerPrimary}, 'on_hold', 'need_confirmed', 480000, NULL, NULL, 15, NULL, 'discussing', NULL,
       NULL, NULL, ${nullableSqlString(isoAt(-50, 4))},
       NULL, NULL, NULL, ${sqlString('客户反馈实验室装修延期，暂停跟进。')}, '2026-12-01',
       NULL, NULL, NULL, NULL,
       'referral', '虚构暂停商机。')`,
    `(${sqlString('土壤碳通量前期咨询成交')}, ${CONTACT('张示例')}, ${ORG('土壤呼吸课题组')},
       ${ownerPrimary}, 'won', 'commercial', 600000, NULL, NULL, 95, NULL, 'confirmed', '已成交',
       NULL, NULL, ${nullableSqlString(isoAt(-40, 4))},
       '2026-07-15', NULL, NULL, NULL, NULL,
       ${sqlString('土壤碳通量长期观测平台')}, 'DEMO-FUND-001', ${sqlString('虚构国家自然科学基金')}, NULL,
       'outbound', '虚构成交商机。')`,
    `(${sqlString('光合测定系统早期报价失败')}, ${CONTACT('赵示例')}, ${ORG('生态系统通量实验室')},
       ${ownerPrimary}, 'lost', 'solution_proposed', 500000, NULL, NULL, 10, NULL, 'none', '丢单',
       NULL, NULL, ${nullableSqlString(isoAt(-55, 4))},
       NULL, '2026-06-30', 'price', NULL, NULL,
       NULL, NULL, NULL, NULL,
       'website', '虚构失败商机样例。')`,
  ];
  statements.push(`INSERT INTO opportunity (
       title, primary_contact_id, organization_unit_id, owner_account_id, status, stage,
       amount_cents, amount_override_reason, expected_close_date, win_probability,
       probability_override_reason, parameter_influence, current_blocker,
       next_action_summary, next_action_due_date, last_meaningful_activity_at,
       won_date, lost_date, lost_reason, hold_reason, resume_date,
       project_name, project_code, funding_source, source_label,
       source, remark, row_version, created_at, updated_at
     ) VALUES\n     ${opportunityInserts
       .map((tuple) => tuple.replace(/\)$/, `, 1, ${now}, ${now})`))
       .join(',\n     ')};`);

  // Opportunity products.
  statements.push(`INSERT INTO opportunity_product (
       opportunity_id, product_id, quantity, estimated_unit_price_cents, solution_role, remark,
       created_at, updated_at
     ) VALUES
     (${OPP('土壤碳通量系统技术方案')}, ${PRODUCT_BY_MODEL('EF-100')}, 1, 520000, '主机', NULL, ${now}, ${now}),
     (${OPP('温室气体分析仪参数锁定')}, ${PRODUCT_BY_MODEL('PS-200')}, 1, 480000, '主机', NULL, ${now}, ${now}),
     (${OPP('土壤碳通量系统商务确认')}, ${PRODUCT_BY_MODEL('EF-100')}, 2, 260000, '扩展模块', '打包折扣后的折后单价（虚构）。', ${now}, ${now});`);

  // Stakeholders.
  statements.push(`INSERT INTO opportunity_stakeholder (opportunity_id, contact_id, role, influence_level, attitude, remark, created_at, updated_at)
     VALUES
     (${OPP('土壤碳通量系统商务确认')}, ${CONTACT('张示例')}, 'decision_maker', 'high', 'supportive', NULL, ${now}, ${now}),
     (${OPP('温室气体分析仪招标跟进')}, ${CONTACT('陈示例')}, 'technical_selector', 'medium', 'neutral', '关注维护成本。', ${now}, ${now}),
     (${OPP('土壤碳通量系统预算确认')}, ${CONTACT('张示例')}, 'budget_owner', 'high', 'supportive', NULL, ${now}, ${now});`);

  // Competitors.
  statements.push(`INSERT INTO opportunity_competitor (opportunity_id, competitor_name, product_text, status, strengths, weaknesses, remark, created_at, updated_at)
     VALUES
     (${OPP('温室气体分析仪参数锁定')}, '虚构竞科 A 公司', '开路式分析仪 X1（虚构）', 'active',
       '本地服务网点多。', '价格偏高。', NULL, ${now}, ${now}),
     (${OPP('土壤碳通量系统技术方案')}, '某贸易商', '土壤通量系统 T 系列（虚构）', 'unknown',
       NULL, NULL, '仅在展会上见过资料。', ${now}, ${now});`);

  // Stage history: one initial record per opportunity, plus two transitions.
  statements.push(`INSERT INTO opportunity_stage_history (opportunity_id, from_stage, to_stage, reason, changed_by_account_id, changed_at)
     SELECT id, NULL, stage, NULL, 1, created_at FROM opportunity;`);
  statements.push(`UPDATE opportunity_stage_history SET from_stage = 'spec_aligned', reason = '进入招标程序'
     WHERE opportunity_id = ${OPP('温室气体分析仪招标跟进')} AND to_stage = 'procurement';`);
  statements.push(`UPDATE opportunity_stage_history SET from_stage = 'solution_proposed', reason = '核心参数获采纳'
     WHERE opportunity_id = ${OPP('土壤碳通量系统商务确认')} AND to_stage = 'commercial';`);

  // Activities: ten records with staggered timestamps.
  for (const seed of ACTIVITY_SEEDS) {
    const links: Record<string, string> = {
      organization_unit_id: 'NULL',
      contact_id: 'NULL',
      opportunity_id: 'NULL',
    };
    links[seed.linkColumn] = seed.linkSelector;
    statements.push(`INSERT INTO activity (
       type, occurred_at, organization_unit_id, contact_id, opportunity_id,
       subject, content, outcome,
       is_meaningful_progress, created_by_account_id, row_version, created_at, updated_at
     ) VALUES
     (${sqlString(seed.type)}, ${sqlString(isoAt(seed.dayShift, seed.hour))},
       ${links.organization_unit_id}, ${links.contact_id}, ${links.opportunity_id},
       ${sqlString(seed.subject)}, ${sqlString(seed.content)}, ${nullableSqlString(seed.outcome)},
       ${seed.meaningful ? 1 : 0}, 1, 1, ${now}, ${now});`);
  }

  // Keep contact.last_contact_at consistent with seeded activities.
  statements.push(`UPDATE contact SET last_contact_at = (
       SELECT MAX(a.occurred_at) FROM activity a
       WHERE a.contact_id = contact.id AND a.archived_at IS NULL
     ), updated_at = ${now}
     WHERE EXISTS (SELECT 1 FROM activity a WHERE a.contact_id = contact.id);`);

  // Tasks: overdue / due-today / future / completed / cancelled.
  for (const seed of TASK_SEEDS) {
    const links: Record<string, string> = {
      organization_unit_id: 'NULL',
      contact_id: 'NULL',
      opportunity_id: 'NULL',
    };
    links[seed.linkColumn] = seed.linkSelector;
    statements.push(`INSERT INTO task (
       title, description, assignee_account_id, due_at, priority, status, completed_at,
       organization_unit_id, contact_id, opportunity_id,
       source_activity_id, created_by_account_id, row_version, created_at, updated_at
     ) VALUES
     (${sqlString(seed.title)}, ${nullableSqlString(seed.description)}, 1,
       ${sqlString(isoAt(seed.dayShift, seed.hour))}, ${sqlString(seed.priority)}, ${sqlString(seed.status)},
       ${seed.completedDayShift === null ? 'NULL' : sqlString(isoAt(seed.completedDayShift, 10))},
       ${links.organization_unit_id}, ${links.contact_id}, ${links.opportunity_id},
       NULL, 1, 1, ${now}, ${now});`);
  }

  // ---- Slice 3: contracts and payments ----------------------------------------
  statements.push(`INSERT INTO business_number_counter (document_type, business_date, last_seq, updated_at) VALUES
     ('contract', '260115', 1, ${now}),
     ('contract', '260630', 1, ${now}),
     ('contract', '260725', 1, ${now}),
     ('service_case', '260815', 1, ${now}),
     ('service_case', '260820', 2, ${now});`);

  statements.push(`INSERT INTO contract (
       contract_no, title, status, sign_date, effective_date, amount_cents, owner_account_id,
       payment_terms, delivery_requirement, acceptance_requirement, completion_note,
       created_by_account_id, row_version, created_at, updated_at
     ) VALUES
     ('RD260115001', '光合测定系统供货合同（已完成）', 'completed', '2026-01-15', '2026-01-20', 480000,
       ${ownerPrimary}, '签约后 60/40 分期', '送货上门（虚构）', '安装调试后验收（虚构）', '虚构验收完成。',
       ${ownerPrimary}, 1, ${now}, ${now}),
     ('RD260630001', '土壤碳通量前期咨询服务合同', 'performing', '2026-06-30', '2026-07-01', 600000,
       ${ownerPrimary}, '签约后 60/40 分期', NULL, NULL, NULL,
       ${ownerPrimary}, 1, ${now}, ${now}),
     ('RD260725001', '土壤碳通量系统采购合同（草稿）', 'draft', NULL, NULL, 1240000,
       ${ownerPrimary}, NULL, NULL, NULL, NULL,
       ${ownerPrimary}, 1, ${now}, ${now});`);

  statements.push(`INSERT INTO contract_opportunity (contract_id, opportunity_id, created_at, created_by_account_id) VALUES
     (${CONTRACT('光合测定系统供货合同（已完成）')}, ${OPP('光合测定系统需求确认')}, ${now}, ${ownerPrimary}),
     (${CONTRACT('土壤碳通量前期咨询服务合同')}, ${OPP('土壤碳通量前期咨询成交')}, ${now}, ${ownerPrimary}),
     (${CONTRACT('土壤碳通量系统采购合同（草稿）')}, ${OPP('土壤碳通量系统商务确认')}, ${now}, ${ownerPrimary});`);

  for (const party of [
    { contract: '光合测定系统供货合同（已完成）', org: '虚构北方生态大学', role: 'seller', name: '瑞顶仪器（虚构）' },
    { contract: '光合测定系统供货合同（已完成）', org: '虚构北方生态大学', role: 'buyer', name: '虚构北方生态大学' },
    { contract: '光合测定系统供货合同（已完成）', org: '生态系统通量实验室', role: 'end_user', name: '生态系统通量实验室' },
    { contract: '土壤碳通量前期咨询服务合同', org: '虚构北方生态大学', role: 'seller', name: '瑞顶仪器（虚构）' },
    { contract: '土壤碳通量前期咨询服务合同', org: '土壤呼吸课题组', role: 'buyer', name: '土壤呼吸课题组' },
    { contract: '土壤碳通量前期咨询服务合同', org: '土壤呼吸课题组', role: 'end_user', name: '土壤呼吸课题组' },
  ]) {
    statements.push(`INSERT INTO contract_party (contract_id, organization_unit_id, role, name_snapshot, created_at, updated_at)
       VALUES (${CONTRACT(party.contract)}, ${ORG(party.org)}, ${sqlString(party.role)}, ${sqlString(party.name)}, ${now}, ${now});`);
  }

  statements.push(`INSERT INTO contract_item (
       contract_id, seq_no, product_id, brand_snapshot, model_snapshot, description,
       quantity, unit_price_cents, amount_cents, warranty_months, warranty_start_rule, created_at, updated_at
     ) VALUES
     (${CONTRACT('光合测定系统供货合同（已完成）')}, 1, ${PRODUCT_BY_MODEL('PS-200')},
       'PlantSpec', 'PS-200', '光合测定系统主机（虚构）', 1, 480000, 480000, 12, 'installation', ${now}, ${now}),
     (${CONTRACT('土壤碳通量前期咨询服务合同')}, 1, ${PRODUCT_BY_MODEL('EF-100')},
       'EcoFlux', 'EF-100', '土壤通量分析仪主机（虚构）', 1, 600000, 600000, 24, 'installation', ${now}, ${now}),
     (${CONTRACT('土壤碳通量系统采购合同（草稿）')}, 1, ${PRODUCT_BY_MODEL('EF-100')},
       'EcoFlux', 'EF-100', '土壤通量分析仪主机（虚构）', 2, 520000, 1040000, 24, 'installation', ${now}, ${now}),
     (${CONTRACT('土壤碳通量系统采购合同（草稿）')}, 2, NULL,
       'EcoFlux', 'EF-EXT', '多点位扩展模块（虚构）', 1, 200000, 200000, 12, 'installation', ${now}, ${now});`);

  statements.push(`INSERT INTO payment_installment (
       contract_id, seq_no, name, due_date, amount_cents, condition_text, row_version, created_at, updated_at
     ) VALUES
     (${CONTRACT('光合测定系统供货合同（已完成）')}, 1, '首付款', '2026-02-15', 288000, '签约后 30 日内（虚构）', 1, ${now}, ${now}),
     (${CONTRACT('光合测定系统供货合同（已完成）')}, 2, '尾款', '2026-04-15', 192000, '验收合格后（虚构）', 1, ${now}, ${now}),
     (${CONTRACT('土壤碳通量前期咨询服务合同')}, 1, '首付款', '2026-07-31', 360000, '签约后（虚构）', 1, ${now}, ${now}),
     (${CONTRACT('土壤碳通量前期咨询服务合同')}, 2, '尾款', '2026-10-31', 240000, '安装验收后（虚构）', 1, ${now}, ${now});`);

  statements.push(`INSERT INTO payment_receipt (
       payment_installment_id, received_date, amount_cents, method, reference_no, remark, created_by_account_id, created_at
     )
     SELECT pi.id, '2026-02-20', 288000, 'bank_transfer', 'DEMO-RCP-001', '虚构首付款', ${ownerPrimary}, ${now}
     FROM payment_installment pi
     JOIN contract c ON c.id = pi.contract_id
     WHERE c.title = '光合测定系统供货合同（已完成）' AND pi.seq_no = 1;`);
  statements.push(`INSERT INTO payment_receipt (
       payment_installment_id, received_date, amount_cents, method, reference_no, remark, created_by_account_id, created_at
     )
     SELECT pi.id, '2026-04-20', 192000, 'bank_transfer', 'DEMO-RCP-002', '虚构尾款', ${ownerPrimary}, ${now}
     FROM payment_installment pi
     JOIN contract c ON c.id = pi.contract_id
     WHERE c.title = '光合测定系统供货合同（已完成）' AND pi.seq_no = 2;`);
  statements.push(`INSERT INTO payment_receipt (
       payment_installment_id, received_date, amount_cents, method, reference_no, remark, created_by_account_id, created_at
     )
     SELECT pi.id, '2026-08-05', 200000, 'bank_transfer', 'DEMO-RCP-003', '虚构部分回款', ${ownerPrimary}, ${now}
     FROM payment_installment pi
     JOIN contract c ON c.id = pi.contract_id
     WHERE c.title = '土壤碳通量前期咨询服务合同' AND pi.seq_no = 1;`);

  // ---- Slice 4: assets and service --------------------------------------------
  statements.push(`INSERT INTO asset (
       source_type, contract_item_id, product_id, brand, brand_normalized, model, model_normalized,
       serial_no, serial_no_normalized, owner_organization_unit_id, installed_organization_unit_id,
       custodian_contact_id, quantity, purchase_date, delivery_date, install_date, acceptance_date,
       warranty_start_date, warranty_until, lifecycle_status, service_owner_account_id,
       last_service_date, next_service_due_date, condition_note, remark, row_version, created_at, updated_at
     ) VALUES
     ('our_contract', ${CONTRACT_ITEM('光合测定系统供货合同（已完成）', 1)}, ${PRODUCT_BY_MODEL('PS-200')},
       'PlantSpec', ${sqlString(normalizeProductPart('PlantSpec'))}, 'PS-200', ${sqlString(normalizeProductPart('PS-200'))},
       'DEMO-PS200-001', ${sqlString(normalizeProductPart('DEMO-PS200-001'))},
       ${ORG('虚构北方生态大学')}, ${ORG('生态系统通量实验室')}, ${CONTACT('赵示例')},
       1, '2026-01-15', '2026-01-25', '2026-02-01', '2026-02-05',
       '2026-02-01', '2027-02-01', 'active', ${ownerPrimary},
       '2026-06-15', '2026-12-15', '运行正常（虚构）', '已完成合同设备样例', 1, ${now}, ${now}),
     ('our_contract', ${CONTRACT_ITEM('土壤碳通量前期咨询服务合同', 1)}, ${PRODUCT_BY_MODEL('EF-100')},
       'EcoFlux', ${sqlString(normalizeProductPart('EcoFlux'))}, 'EF-100', ${sqlString(normalizeProductPart('EF-100'))},
       'DEMO-EF100-001', ${sqlString(normalizeProductPart('DEMO-EF100-001'))},
       ${ORG('虚构北方生态大学')}, ${ORG('土壤呼吸课题组')}, ${CONTACT('张示例')},
       1, '2026-06-30', '2026-08-10', NULL, NULL,
       NULL, NULL, 'delivering', ${ownerPrimary},
       NULL, NULL, NULL, '履约中合同设备样例', 1, ${now}, ${now});`);

  statements.push(`INSERT INTO asset_history (
       asset_id, event_type, event_date, description, created_by_account_id, created_at
     ) VALUES
     (${ASSET_BY_SERIAL('DEMO-PS200-001')}, 'created', '2026-01-15', '由合同 RD260115001 创建设备（虚构）', ${ownerPrimary}, ${now}),
     (${ASSET_BY_SERIAL('DEMO-PS200-001')}, 'delivery', '2026-01-25', '设备送达实验室（虚构）', ${ownerPrimary}, ${now}),
     (${ASSET_BY_SERIAL('DEMO-PS200-001')}, 'installation', '2026-02-01', '完成安装调试（虚构）', ${ownerPrimary}, ${now}),
     (${ASSET_BY_SERIAL('DEMO-EF100-001')}, 'created', '2026-06-30', '由合同 RD260630001 创建设备（虚构）', ${ownerPrimary}, ${now}),
     (${ASSET_BY_SERIAL('DEMO-EF100-001')}, 'delivery', '2026-08-10', '设备已发货在途（虚构）', ${ownerPrimary}, ${now});`);

  statements.push(`INSERT INTO service_case (
       case_no, asset_id, reported_by_contact_id, type, priority, status, subject, problem_description,
       owner_account_id, reported_at, scheduled_at, province, city, address, is_online, resolved_at, closed_at, charge_type,
       estimated_fee_cents, actual_fee_cents, resolution, row_version, created_at, updated_at
     ) VALUES
     ('SV260820001', ${ASSET_BY_SERIAL('DEMO-PS200-001')}, ${CONTACT('赵示例')},
       'repair', 'high', 'in_progress', '光合仪光源异常',
       '客户反馈测量光源间歇性熄灭，需现场排查。（虚构）',
       ${ownerPrimary}, ${sqlString(isoAt(-3, 10))}, ${sqlString(isoAt(2, 14))},
       '北京', '海淀区', '中关村大街 1 号植物生理楼 302 室', 0, NULL, NULL, 'warranty',
       NULL, NULL, NULL, 1, ${now}, ${now}),
     ('SV260820002', ${ASSET_BY_SERIAL('DEMO-PS200-001')}, ${CONTACT('赵示例')},
       'maintenance', 'normal', 'closed', '年度保养',
       '例行保养与校准。（虚构）',
       ${ownerPrimary}, '2026-06-10T02:00:00.000Z', '2026-06-12T06:00:00.000Z',
       NULL, NULL, NULL, NULL,
       '2026-06-12T10:00:00.000Z', '2026-06-13T02:00:00.000Z', 'free_service',
       0, 0, '完成清洁、校准与功能检查。（虚构）', 1, ${now}, ${now}),
     ('SV260815001', ${ASSET_BY_SERIAL('DEMO-EF100-001')}, ${CONTACT('张示例')},
       'installation', 'normal', 'diagnosing', '到货后安装预约',
       '设备到货后安排安装培训。（虚构）',
       ${ownerPrimary}, ${sqlString(isoAt(-5, 9))}, ${sqlString(isoAt(5, 9))},
       NULL, NULL, NULL, 1, NULL, NULL, 'undecided',
       NULL, NULL, NULL, 1, ${now}, ${now});`);

  statements.push(`INSERT INTO service_action (
       service_case_id, action_at, handler_account_id, action_type, description, result, next_action, created_at
     ) VALUES
     (${SERVICE_CASE('SV260820001')}, ${sqlString(isoAt(-2, 11))}, ${ownerPrimary}, 'diagnosis',
       '远程排查，初步判断为光源模块接触不良。（虚构）', '需上门更换线缆', '安排上门维修', ${now}),
     (${SERVICE_CASE('SV260820001')}, ${sqlString(isoAt(-1, 15))}, ${ownerPrimary}, 'communication',
       '与客户确认上门时间。（虚构）', '客户同意下周二下午', NULL, ${now}),
     (${SERVICE_CASE('SV260815001')}, ${sqlString(isoAt(-4, 10))}, ${ownerPrimary}, 'communication',
       '电话确认实验室装修进度。（虚构）', '预计下月可安装', '等待客户通知', ${now});`);

  statements.push(`INSERT INTO service_part (
       service_case_id, product_id, part_name, quantity, unit_price_cents, amount_cents, remark, created_at, updated_at
     ) VALUES
     (${SERVICE_CASE('SV260820001')}, NULL, '光源连接线缆（虚构）', 1, 0, 0, '保修期内更换', ${now}, ${now});`);

  statements.push(`INSERT INTO task (
       title, description, assignee_account_id, due_at, priority, status, completed_at,
       organization_unit_id, contact_id, opportunity_id, service_case_id,
       source_activity_id, created_by_account_id, row_version, created_at, updated_at
     ) VALUES
     ('上门维修光合仪光源', '携带备用线缆现场更换。（虚构）', ${ownerPrimary},
       ${sqlString(isoAt(2, 14))}, 'high', 'pending', NULL,
       NULL, NULL, NULL, NULL, ${SERVICE_CASE('SV260820001')},
       NULL, ${ownerPrimary}, 1, ${now}, ${now});`);

  statements.push(`INSERT INTO audit_log (account_id, action, entity_type, entity_id, before_json, after_json, reason, request_id, ip_hash, created_at)
     VALUES (1, ${sqlString(seedKind === 'preview' ? 'seed.preview' : 'seed.local')}, 'system', NULL, NULL, ${sqlString(`{"seed":"${seedKind}-demo"}`)}, ${sqlString(`${seedKind} seed`)}, ${sqlString(`req_seed_${seedKind}`)}, NULL, ${now});`);

  return statements.join('\n');
}
