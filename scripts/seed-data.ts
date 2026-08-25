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

let cachedSql: string | null = null;

/**
 * Builds the fictional local-development seed. Stable within a process so repeated
 * invocations produce identical SQL; database-level idempotency comes from the
 * upstream skip when accounts already exist.
 */
export function buildSeedSql(): string {
  if (cachedSql === null) {
    cachedSql = generate();
  }
  return cachedSql;
}

const ORG = (name: string) => `(SELECT id FROM organization_unit WHERE name = '${name}')`;
const CONTACT = (name: string) => `(SELECT id FROM contact WHERE name = '${name}')`;
const PROJECT = (name: string) => `(SELECT id FROM research_project WHERE name = '${name}')`;
const NEED = (title: string) => `(SELECT id FROM procurement_need WHERE title = '${title}')`;
const OPP = (title: string) => `(SELECT id FROM opportunity WHERE title = '${title}')`;
const PRODUCT_BY_MODEL = (model: string) => `(SELECT id FROM product WHERE model = '${model}')`;

interface ActivitySeed {
  type: string;
  dayShift: number;
  hour: number;
  linkColumn:
    | 'organization_unit_id'
    | 'contact_id'
    | 'research_project_id'
    | 'procurement_need_id'
    | 'opportunity_id';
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
  linkColumn: 'organization_unit_id' | 'contact_id' | 'procurement_need_id' | 'opportunity_id';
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
    linkColumn: 'procurement_need_id',
    linkSelector: NEED('高精度土壤碳通量测定系统'),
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
    linkColumn: 'research_project_id',
    linkSelector: PROJECT('区域温室气体监测网络建设'),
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

function generate(): string {
  const nowIso = new Date().toISOString();
  const now = sqlString(nowIso);
  const todayUtcMidnight = Date.UTC(
    new Date().getUTCFullYear(),
    new Date().getUTCMonth(),
    new Date().getUTCDate(),
  );
  const isoAt = (dayShift: number, hourUtc = 1): string =>
    new Date(todayUtcMidnight + dayShift * 86_400_000 + hourUtc * 3_600_000).toISOString();

  const admin = hashPassword(LOCAL_SEED_PASSWORD);
  const sales = hashPassword(LOCAL_SEED_PASSWORD);
  const service = hashPassword(LOCAL_SEED_PASSWORD);

  const statements: string[] = [];

  // ---- Accounts and permissions ---------------------------------------------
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
    (NULL, 'research_institute', '虚构南方环境研究所', '南环所', ${sqlString(normalizeName('虚构南方环境研究所'))}, '江南测试省', '示例市', '示例路 88 号', NULL, 'normal', 0, 2, '仅用于本地开发的虚构研究所', 1, ${now}, ${now});`);
  statements.push(`INSERT INTO organization_unit (
      parent_id, type, name, short_name, normalized_name, province, city, address, website,
      importance, is_internal, owner_account_id, remark, row_version, created_at, updated_at
    )
    SELECT id, 'department', '碳循环研究中心', '碳中心', ${sqlString(normalizeName('碳循环研究中心'))}, '江南测试省', '示例市', NULL, NULL, 'normal', 0, 2, NULL, 1, ${now}, ${now}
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
    ('陈示例', '研究员', '13800003333', ${sqlString(normalizePhone('13800003333'))}, 'chen.demo@example.test', ${sqlString(normalizeEmail('chen.demo@example.test'))}, 'chen_demo', NULL, '虚构联系人', 2, NULL, NULL, 1, ${now}, ${now});`);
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

  // ---- Slice 2: research projects ---------------------------------------------
  statements.push(`INSERT INTO research_project (
       organization_unit_id, leader_contact_id, name, project_type, funding_source,
       project_code, status, budget_cents, start_date, end_date, owner_account_id,
       description, row_version, created_at, updated_at
     ) VALUES
     (${ORG('土壤呼吸课题组')}, ${CONTACT('张示例')}, '土壤碳通量长期观测平台', 'fund',
       '虚构国家自然科学基金', 'DEMO-FUND-001', 'active', 8000000, '2025-01-01', '2027-12-31',
       1, '虚构科研项目，用于演示销售主线。', 1, ${now}, ${now}),
     (${ORG('碳循环研究中心')}, ${CONTACT('陈示例')}, '区域温室气体监测网络建设', 'platform',
       NULL, NULL, 'planning', NULL, NULL, NULL,
       1, '预算未知的虚构平台项目。', 1, ${now}, ${now});`);
  statements.push(`INSERT INTO research_project_topic (research_project_id, research_topic_id, created_at, created_by_account_id)
     SELECT p.id, t.id, ${now}, 1
     FROM research_project p JOIN research_topic t ON t.name IN ('土壤呼吸', '涡度相关')
     WHERE p.name = '土壤碳通量长期观测平台';`);
  statements.push(`INSERT INTO research_project_topic (research_project_id, research_topic_id, created_at, created_by_account_id)
     SELECT p.id, t.id, ${now}, 1
     FROM research_project p JOIN research_topic t ON t.name = '碳循环'
     WHERE p.name = '区域温室气体监测网络建设';`);

  // ---- Slice 2: procurement needs ---------------------------------------------
  statements.push(`INSERT INTO procurement_need (
       research_project_id, organization_unit_id, primary_contact_id, title,
       research_purpose, technical_requirements, budget_source, budget_status,
       budget_cents, budget_expected_date, expected_purchase_date, procurement_method,
       status, fulfillment_result, fulfilled_date, current_blocker, owner_account_id,
       row_version, created_at, updated_at
     ) VALUES
     (${PROJECT('土壤碳通量长期观测平台')}, ${ORG('土壤呼吸课题组')}, ${CONTACT('张示例')},
       '高精度土壤碳通量测定系统',
       '课题组的虚构研究目的：连续观测土壤碳通量。', '要求多点位、自动校准（虚构指标）。',
       '虚构国家自然科学基金', 'approved', 6500000, '2026-09-30', '2026-10-20', 'inquiry',
       'active', NULL, NULL, NULL, 1, 1, ${now}, ${now}),
     (${PROJECT('区域温室气体监测网络建设')}, ${ORG('碳循环研究中心')}, ${CONTACT('陈示例')},
       '开路式温室气体分析仪',
       '虚构研究目的：区域温室气体背景监测。', NULL,
       NULL, 'applying', NULL, '2026-12-31', '2027-01-15', 'tender',
       'validating', NULL, NULL, '经费尚在申请。', 1, 1, ${now}, ${now}),
     (NULL, ${ORG('生态系统通量实验室')}, ${CONTACT('赵示例')},
       '光合作用测定系统',
       '实验室教学与科研兼用的虚构需求。', NULL,
       NULL, 'unknown', NULL, NULL, NULL, 'undecided',
       'identified', NULL, NULL, NULL, 1, 1, ${now}, ${now});`);
  statements.push(`INSERT INTO procurement_need_topic (procurement_need_id, research_topic_id, created_at, created_by_account_id)
     SELECT n.id, t.id, ${now}, 1
     FROM procurement_need n JOIN research_topic t ON t.name = '土壤呼吸'
     WHERE n.title = '高精度土壤碳通量测定系统';`);

  // ---- Slice 2: opportunities -------------------------------------------------
  // One open opportunity per pipeline stage plus hold/won/lost samples.
  const opportunityInserts = [
    `(${sqlString('北生大生态仪器潜在线索')}, NULL, ${ORG('虚构北方生态大学')},
       1, 'open', 'lead', 300000, NULL, NULL, 5, NULL, 'none', NULL,
       '电话确认关键老师', ${nullableSqlString(isoAt(9, 9))}, ${nullableSqlString(isoAt(-100, 4))},
       NULL, NULL, NULL, NULL, NULL, 'website', '虚构线索商机。')`,
    `(${sqlString('光合测定系统需求确认')}, ${NEED('光合作用测定系统')}, ${ORG('生态系统通量实验室')},
       1, 'open', 'need_confirmed', 480000, NULL, '2026-12-10', 15, NULL, 'discussing', NULL,
       '整理技术参数清单', ${nullableSqlString(isoAt(9, 10))}, ${nullableSqlString(isoAt(-20, 4))},
       NULL, NULL, NULL, NULL, NULL, 'referral', '虚构需求确认商机。')`,
    `(${sqlString('土壤碳通量系统项目推进')}, ${NEED('高精度土壤碳通量测定系统')}, ${ORG('土壤呼吸课题组')},
       1, 'open', 'project_formed', 1200000, NULL, '2026-11-30', 25, NULL, 'discussing', NULL,
       '确认课题组采购计划', ${nullableSqlString(isoAt(9, 11))}, ${nullableSqlString(isoAt(-44, 4))},
       NULL, NULL, NULL, NULL, NULL, 'exhibition', '虚构项目形成商机。')`,
    `(${sqlString('土壤碳通量系统预算确认')}, ${NEED('高精度土壤碳通量测定系统')}, ${ORG('土壤呼吸课题组')},
       1, 'open', 'budget_confirmed', 1300000, NULL, '2026-11-15', 45, NULL, 'partially_adopted', NULL,
       '跟进经费到位进度', ${nullableSqlString(isoAt(9, 12))}, ${nullableSqlString(isoAt(-90, 4))},
       NULL, NULL, NULL, NULL, NULL, 'existing_customer', '虚构停滞样例（超过 45 天阈值）。')`,
    `(${sqlString('土壤碳通量系统技术方案')}, ${NEED('高精度土壤碳通量测定系统')}, ${ORG('土壤呼吸课题组')},
       1, 'open', 'solution_proposed', 1250000, NULL, '2026-10-30', 60, NULL, 'strongly_aligned', NULL,
       '安排现场演示', ${nullableSqlString(isoAt(9, 13))}, ${nullableSqlString(isoAt(-18, 4))},
       NULL, NULL, NULL, NULL, NULL, 'outbound', '虚构技术方案商机。')`,
    `(${sqlString('温室气体分析仪参数锁定')}, ${NEED('开路式温室气体分析仪')}, ${ORG('碳循环研究中心')},
       1, 'open', 'spec_aligned', 980000, NULL, '2027-01-20', 75, NULL, 'confirmed', NULL,
       NULL, NULL, ${nullableSqlString(isoAt(-25, 4))},
       NULL, NULL, NULL, NULL, NULL, 'outbound', '虚构缺下一步样例。')`,
    `(${sqlString('温室气体分析仪招标跟进')}, ${NEED('开路式温室气体分析仪')}, ${ORG('碳循环研究中心')},
       1, 'open', 'procurement', 980000, NULL, '2027-01-05', 85, NULL, 'confirmed', NULL,
       '确认投标资质材料', ${nullableSqlString(isoAt(0, 12))}, ${nullableSqlString(isoAt(-10, 4))},
       NULL, NULL, NULL, NULL, NULL, 'outbound', '虚构今日到期下一步。')`,
    `(${sqlString('土壤碳通量系统商务确认')}, ${NEED('高精度土壤碳通量测定系统')}, ${ORG('土壤呼吸课题组')},
       1, 'open', 'commercial', 1240000, NULL, '2026-09-28', 95, NULL, 'confirmed', NULL,
       '等待中标通知书', ${nullableSqlString(isoAt(0, 15))}, ${nullableSqlString(isoAt(-4, 4))},
       NULL, NULL, NULL, NULL, NULL, 'outbound', '虚构商务确认商机。')`,
    `(${sqlString('光合测定系统暂缓')}, ${NEED('光合作用测定系统')}, ${ORG('生态系统通量实验室')},
       1, 'on_hold', 'need_confirmed', 480000, NULL, NULL, 15, NULL, 'discussing', NULL,
       NULL, NULL, ${nullableSqlString(isoAt(-50, 4))},
       NULL, NULL, NULL, ${sqlString('客户反馈实验室装修延期，暂停跟进。')}, '2026-12-01',
       'referral', '虚构暂停商机。')`,
    `(${sqlString('土壤碳通量前期咨询成交')}, ${NEED('高精度土壤碳通量测定系统')}, ${ORG('土壤呼吸课题组')},
       1, 'won', 'commercial', 600000, NULL, NULL, 95, NULL, 'confirmed', NULL,
       NULL, NULL, ${nullableSqlString(isoAt(-40, 4))},
       '2026-07-15', NULL, NULL, NULL, NULL, 'outbound', '虚构成交商机。')`,
    `(${sqlString('光合测定系统早期报价失败')}, ${NEED('光合作用测定系统')}, ${ORG('生态系统通量实验室')},
       1, 'lost', 'solution_proposed', 500000, NULL, NULL, 10, NULL, 'none', NULL,
       NULL, NULL, ${nullableSqlString(isoAt(-55, 4))},
       NULL, '2026-06-30', 'price', NULL, NULL, 'website', '虚构失败商机样例。')`,
  ];
  statements.push(`INSERT INTO opportunity (
       title, procurement_need_id, organization_unit_id, owner_account_id, status, stage,
       amount_cents, amount_override_reason, expected_close_date, win_probability,
       probability_override_reason, parameter_influence, current_blocker,
       next_action_summary, next_action_due_date, last_meaningful_activity_at,
       won_date, lost_date, lost_reason, hold_reason, resume_date, source, remark,
       row_version, created_at, updated_at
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
      research_project_id: 'NULL',
      procurement_need_id: 'NULL',
      opportunity_id: 'NULL',
    };
    links[seed.linkColumn] = seed.linkSelector;
    statements.push(`INSERT INTO activity (
       type, occurred_at, organization_unit_id, contact_id, research_project_id,
       procurement_need_id, opportunity_id, subject, content, outcome,
       is_meaningful_progress, created_by_account_id, row_version, created_at, updated_at
     ) VALUES
     (${sqlString(seed.type)}, ${sqlString(isoAt(seed.dayShift, seed.hour))},
       ${links.organization_unit_id}, ${links.contact_id}, ${links.research_project_id},
       ${links.procurement_need_id}, ${links.opportunity_id},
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
      procurement_need_id: 'NULL',
      opportunity_id: 'NULL',
    };
    links[seed.linkColumn] = seed.linkSelector;
    statements.push(`INSERT INTO task (
       title, description, assignee_account_id, due_at, priority, status, completed_at,
       organization_unit_id, contact_id, procurement_need_id, opportunity_id,
       source_activity_id, created_by_account_id, row_version, created_at, updated_at
     ) VALUES
     (${sqlString(seed.title)}, ${nullableSqlString(seed.description)}, 1,
       ${sqlString(isoAt(seed.dayShift, seed.hour))}, ${sqlString(seed.priority)}, ${sqlString(seed.status)},
       ${seed.completedDayShift === null ? 'NULL' : sqlString(isoAt(seed.completedDayShift, 10))},
       ${links.organization_unit_id}, ${links.contact_id}, ${links.procurement_need_id}, ${links.opportunity_id},
       NULL, 1, 1, ${now}, ${now});`);
  }

  statements.push(`INSERT INTO audit_log (account_id, action, entity_type, entity_id, before_json, after_json, reason, request_id, ip_hash, created_at)
     VALUES (1, 'seed.local', 'system', NULL, NULL, '{"seed":"local-foundation"}', 'local seed', 'req_seed_local', NULL, ${now});`);

  return statements.join('\n');
}
