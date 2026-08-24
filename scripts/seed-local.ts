import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  normalizeEmail,
  normalizeName,
  normalizePhone,
  normalizeProductPart,
  normalizeUsername,
} from '../shared/src/index.ts';
import { hashPassword, LOCAL_SEED_PASSWORD } from './password';

const now = '2026-08-24T01:00:00.000Z';
const generatedPath = path.join('tests', 'fixtures', '.generated-seed.sql');

function sqlString(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

function runWrangler(args: string[]): string {
  const wranglerCli = path.join(process.cwd(), 'node_modules', 'wrangler', 'bin', 'wrangler.js');
  return execFileSync(process.execPath, [wranglerCli, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function alreadySeeded(): boolean {
  const output = runWrangler([
    'd1',
    'execute',
    'ruiding-crm-local',
    '--local',
    '--json',
    '--command',
    'SELECT COUNT(*) AS count FROM account',
  ]);
  const parsed = JSON.parse(output) as Array<{ results?: Array<{ count: number }> }>;
  const count = parsed[0]?.results?.[0]?.count ?? 0;
  return count > 0;
}

function buildSeedSql(): string {
  const admin = hashPassword(LOCAL_SEED_PASSWORD);
  const sales = hashPassword(LOCAL_SEED_PASSWORD);
  const service = hashPassword(LOCAL_SEED_PASSWORD);

  const statements: string[] = [
    `INSERT INTO account (
      username, username_normalized, password_algorithm, password_iterations,
      password_salt, password_hash, display_name, is_admin, is_active,
      must_change_password, password_changed_at, last_login_at, row_version, created_at, updated_at
    ) VALUES
    ('admin', ${sqlString(normalizeUsername('admin'))}, 'pbkdf2-sha256', ${admin.iterations}, ${sqlString(admin.salt)}, ${sqlString(admin.hash)}, '系统管理员', 1, 1, 0, ${sqlString(now)}, NULL, 1, ${sqlString(now)}, ${sqlString(now)}),
    ('sales.li', ${sqlString(normalizeUsername('sales.li'))}, 'pbkdf2-sha256', ${sales.iterations}, ${sqlString(sales.salt)}, ${sqlString(sales.hash)}, '李测试', 0, 1, 1, ${sqlString(now)}, NULL, 1, ${sqlString(now)}, ${sqlString(now)}),
    ('service.wang', ${sqlString(normalizeUsername('service.wang'))}, 'pbkdf2-sha256', ${service.iterations}, ${sqlString(service.salt)}, ${sqlString(service.hash)}, '王测试', 0, 1, 1, ${sqlString(now)}, NULL, 1, ${sqlString(now)}, ${sqlString(now)});`,
    `INSERT INTO account_permission (account_id, module, can_view, can_edit, can_archive, updated_at, updated_by_account_id) VALUES
     (1, 'customer_map', 1, 1, 1, ${sqlString(now)}, 1),
     (1, 'research', 1, 1, 1, ${sqlString(now)}, 1),
     (1, 'opportunity', 1, 1, 1, ${sqlString(now)}, 1),
     (1, 'work', 1, 1, 1, ${sqlString(now)}, 1),
     (1, 'contract', 1, 1, 1, ${sqlString(now)}, 1),
     (1, 'asset', 1, 1, 1, ${sqlString(now)}, 1),
     (1, 'service', 1, 1, 1, ${sqlString(now)}, 1),
     (1, 'dashboard', 1, 1, 1, ${sqlString(now)}, 1),
     (1, 'system', 1, 1, 1, ${sqlString(now)}, 1);`,
    `INSERT INTO organization_unit (
      parent_id, type, name, short_name, normalized_name, province, city, address, website,
      importance, is_internal, owner_account_id, remark, row_version, created_at, updated_at
    ) VALUES
    (NULL, 'university', '虚构北方生态大学', '北生大', ${sqlString(normalizeName('虚构北方生态大学'))}, '京沪测试省', '示例市', '示例路 1 号', NULL, 'key', 0, 1, '仅用于本地开发的虚构高校', 1, ${sqlString(now)}, ${sqlString(now)});`,
    `INSERT INTO organization_unit (
      parent_id, type, name, short_name, normalized_name, province, city, address, website,
      importance, is_internal, owner_account_id, remark, row_version, created_at, updated_at
    )
    SELECT id, 'college', '环境科学学院', '环科院', ${sqlString(normalizeName('环境科学学院'))}, '京沪测试省', '示例市', NULL, NULL, 'normal', 0, 1, NULL, 1, ${sqlString(now)}, ${sqlString(now)}
    FROM organization_unit WHERE name = '虚构北方生态大学';`,
    `INSERT INTO organization_unit (
      parent_id, type, name, short_name, normalized_name, province, city, address, website,
      importance, is_internal, owner_account_id, remark, row_version, created_at, updated_at
    )
    SELECT id, 'laboratory', '生态系统通量实验室', '通量室', ${sqlString(normalizeName('生态系统通量实验室'))}, '京沪测试省', '示例市', NULL, NULL, 'normal', 0, 1, NULL, 1, ${sqlString(now)}, ${sqlString(now)}
    FROM organization_unit WHERE name = '环境科学学院';`,
    `INSERT INTO organization_unit (
      parent_id, type, name, short_name, normalized_name, province, city, address, website,
      importance, is_internal, owner_account_id, remark, row_version, created_at, updated_at
    )
    SELECT id, 'research_group', '土壤呼吸课题组', '土呼组', ${sqlString(normalizeName('土壤呼吸课题组'))}, '京沪测试省', '示例市', NULL, NULL, 'key', 0, 1, NULL, 1, ${sqlString(now)}, ${sqlString(now)}
    FROM organization_unit WHERE name = '生态系统通量实验室';`,
    `INSERT INTO organization_unit (
      parent_id, type, name, short_name, normalized_name, province, city, address, website,
      importance, is_internal, owner_account_id, remark, row_version, created_at, updated_at
    ) VALUES
    (NULL, 'research_institute', '虚构南方环境研究所', '南环所', ${sqlString(normalizeName('虚构南方环境研究所'))}, '江南测试省', '示例市', '示例路 88 号', NULL, 'normal', 0, 2, '仅用于本地开发的虚构研究所', 1, ${sqlString(now)}, ${sqlString(now)});`,
    `INSERT INTO organization_unit (
      parent_id, type, name, short_name, normalized_name, province, city, address, website,
      importance, is_internal, owner_account_id, remark, row_version, created_at, updated_at
    )
    SELECT id, 'department', '碳循环研究中心', '碳中心', ${sqlString(normalizeName('碳循环研究中心'))}, '江南测试省', '示例市', NULL, NULL, 'normal', 0, 2, NULL, 1, ${sqlString(now)}, ${sqlString(now)}
    FROM organization_unit WHERE name = '虚构南方环境研究所';`,
    `INSERT INTO organization_alias (organization_unit_id, alias, normalized_alias, created_at)
     SELECT id, '北生大测试校', ${sqlString(normalizeName('北生大测试校'))}, ${sqlString(now)}
     FROM organization_unit WHERE name = '虚构北方生态大学';`,
    `INSERT INTO research_topic (parent_id, name, normalized_name, is_active, sort_order, row_version, created_at, updated_at) VALUES
     (NULL, '土壤呼吸', ${sqlString(normalizeName('土壤呼吸'))}, 1, 10, 1, ${sqlString(now)}, ${sqlString(now)}),
     (NULL, '碳循环', ${sqlString(normalizeName('碳循环'))}, 1, 20, 1, ${sqlString(now)}, ${sqlString(now)}),
     (NULL, '涡度相关', ${sqlString(normalizeName('涡度相关'))}, 1, 30, 1, ${sqlString(now)}, ${sqlString(now)});`,
    `INSERT INTO product (
      brand, brand_normalized, model, model_normalized, name, category, description, is_active, row_version, created_at, updated_at
    ) VALUES
    ('EcoFlux', ${sqlString(normalizeProductPart('EcoFlux'))}, 'EF-100', ${sqlString(normalizeProductPart('EF-100'))}, 'EcoFlux 土壤通量分析仪', '土壤通量', '虚构产品，仅供本地开发', 1, 1, ${sqlString(now)}, ${sqlString(now)}),
    ('PlantSpec', ${sqlString(normalizeProductPart('PlantSpec'))}, 'PS-200', ${sqlString(normalizeProductPart('PS-200'))}, 'PlantSpec 光合测定系统', '植物生理', '虚构产品，仅供本地开发', 1, 1, ${sqlString(now)}, ${sqlString(now)});`,
    `INSERT INTO contact (
      name, title, phone, phone_normalized, email, email_normalized, wechat, office_address,
      profile_summary, owner_account_id, last_contact_at, remark, row_version, created_at, updated_at
    ) VALUES
    ('张示例', '副教授', '13800001111', ${sqlString(normalizePhone('13800001111'))}, 'zhang.demo@example.test', ${sqlString(normalizeEmail('zhang.demo@example.test'))}, 'zhang_demo', NULL, '虚构联系人', 1, NULL, NULL, 1, ${sqlString(now)}, ${sqlString(now)}),
    ('赵示例', '实验员', '13800002222', ${sqlString(normalizePhone('13800002222'))}, 'zhao.demo@example.test', ${sqlString(normalizeEmail('zhao.demo@example.test'))}, 'zhao_demo', NULL, '虚构联系人', 1, NULL, NULL, 1, ${sqlString(now)}, ${sqlString(now)}),
    ('陈示例', '研究员', '13800003333', ${sqlString(normalizePhone('13800003333'))}, 'chen.demo@example.test', ${sqlString(normalizeEmail('chen.demo@example.test'))}, 'chen_demo', NULL, '虚构联系人', 2, NULL, NULL, 1, ${sqlString(now)}, ${sqlString(now)});`,
    `INSERT INTO contact_affiliation (contact_id, organization_unit_id, position, is_primary, start_date, end_date, created_at, updated_at)
     SELECT c.id, o.id, '课题组负责人', 1, '2024-01-01', NULL, ${sqlString(now)}, ${sqlString(now)}
     FROM contact c JOIN organization_unit o ON o.name = '土壤呼吸课题组'
     WHERE c.name = '张示例';`,
    `INSERT INTO contact_affiliation (contact_id, organization_unit_id, position, is_primary, start_date, end_date, created_at, updated_at)
     SELECT c.id, o.id, '实验室管理员', 1, '2023-03-01', NULL, ${sqlString(now)}, ${sqlString(now)}
     FROM contact c JOIN organization_unit o ON o.name = '生态系统通量实验室'
     WHERE c.name = '赵示例';`,
    `INSERT INTO contact_affiliation (contact_id, organization_unit_id, position, is_primary, start_date, end_date, created_at, updated_at)
     SELECT c.id, o.id, '中心主任', 1, '2022-09-01', NULL, ${sqlString(now)}, ${sqlString(now)}
     FROM contact c JOIN organization_unit o ON o.name = '碳循环研究中心'
     WHERE c.name = '陈示例';`,
    `INSERT INTO organization_topic (organization_unit_id, research_topic_id, created_at, created_by_account_id)
     SELECT o.id, t.id, ${sqlString(now)}, 1
     FROM organization_unit o JOIN research_topic t ON t.name = '土壤呼吸'
     WHERE o.name = '土壤呼吸课题组';`,
    `INSERT INTO contact_topic (contact_id, research_topic_id, created_at, created_by_account_id)
     SELECT c.id, t.id, ${sqlString(now)}, 1
     FROM contact c JOIN research_topic t ON t.name = '土壤呼吸'
     WHERE c.name = '张示例';`,
    `INSERT INTO audit_log (account_id, action, entity_type, entity_id, before_json, after_json, reason, request_id, ip_hash, created_at)
     VALUES (1, 'seed.local', 'system', NULL, NULL, '{"seed":"local-foundation"}', 'local seed', 'req_seed_local', NULL, ${sqlString(now)});`,
  ];

  return statements.join('\n');
}

function main(): void {
  if (alreadySeeded()) {
    console.log('Local database already has accounts; skipping seed.');
    return;
  }

  mkdirSync(path.dirname(generatedPath), { recursive: true });
  writeFileSync(generatedPath, buildSeedSql(), 'utf8');
  runWrangler([
    'd1',
    'execute',
    'ruiding-crm-local',
    '--local',
    '--file',
    generatedPath,
  ]);
  console.log('Local seed applied. All names, phones and emails are fictional.');
  console.log(`Admin username: admin / password: ${LOCAL_SEED_PASSWORD}`);
}

main();
