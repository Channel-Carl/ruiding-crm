INSERT INTO organization_unit (
      parent_id, type, name, short_name, normalized_name, province, city, address, website,
      importance, is_internal, owner_account_id, remark, row_version, created_at, updated_at
    ) VALUES
    (NULL, 'university', '虚构北方生态大学', '北生大', '虚构北方生态大学', '京沪测试省', '示例市', '示例路 1 号', NULL, 'key', 0, 1, '仅用于本地开发的虚构高校', 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
INSERT INTO organization_unit (
      parent_id, type, name, short_name, normalized_name, province, city, address, website,
      importance, is_internal, owner_account_id, remark, row_version, created_at, updated_at
    )
    SELECT id, 'college', '环境科学学院', '环科院', '环境科学学院', '京沪测试省', '示例市', NULL, NULL, 'normal', 0, 1, NULL, 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'
    FROM organization_unit WHERE name = '虚构北方生态大学';
INSERT INTO organization_unit (
      parent_id, type, name, short_name, normalized_name, province, city, address, website,
      importance, is_internal, owner_account_id, remark, row_version, created_at, updated_at
    )
    SELECT id, 'laboratory', '生态系统通量实验室', '通量室', '生态系统通量实验室', '京沪测试省', '示例市', NULL, NULL, 'normal', 0, 1, NULL, 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'
    FROM organization_unit WHERE name = '环境科学学院';
INSERT INTO organization_unit (
      parent_id, type, name, short_name, normalized_name, province, city, address, website,
      importance, is_internal, owner_account_id, remark, row_version, created_at, updated_at
    )
    SELECT id, 'research_group', '土壤呼吸课题组', '土呼组', '土壤呼吸课题组', '京沪测试省', '示例市', NULL, NULL, 'key', 0, 1, NULL, 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'
    FROM organization_unit WHERE name = '生态系统通量实验室';
INSERT INTO organization_unit (
      parent_id, type, name, short_name, normalized_name, province, city, address, website,
      importance, is_internal, owner_account_id, remark, row_version, created_at, updated_at
    ) VALUES
    (NULL, 'research_institute', '虚构南方环境研究所', '南环所', '虚构南方环境研究所', '江南测试省', '示例市', '示例路 88 号', NULL, 'normal', 0, 1, '仅用于本地开发的虚构研究所', 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
INSERT INTO organization_unit (
      parent_id, type, name, short_name, normalized_name, province, city, address, website,
      importance, is_internal, owner_account_id, remark, row_version, created_at, updated_at
    )
    SELECT id, 'department', '碳循环研究中心', '碳中心', '碳循环研究中心', '江南测试省', '示例市', NULL, NULL, 'normal', 0, 1, NULL, 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'
    FROM organization_unit WHERE name = '虚构南方环境研究所';
INSERT INTO organization_alias (organization_unit_id, alias, normalized_alias, created_at)
     SELECT id, '北生大测试校', '北生大测试校', '2026-08-25T10:43:40.058Z'
     FROM organization_unit WHERE name = '虚构北方生态大学';
INSERT INTO research_topic (parent_id, name, normalized_name, is_active, sort_order, row_version, created_at, updated_at) VALUES
     (NULL, '土壤呼吸', '土壤呼吸', 1, 10, 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'),
     (NULL, '碳循环', '碳循环', 1, 20, 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'),
     (NULL, '涡度相关', '涡度相关', 1, 30, 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
INSERT INTO product (
       brand, brand_normalized, model, model_normalized, name, category, description, is_active, row_version, created_at, updated_at
     ) VALUES
     ('EcoFlux', 'ecoflux', 'EF-100', 'ef100', 'EcoFlux 土壤通量分析仪', '土壤通量', '虚构产品，仅供本地开发', 1, 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'),
     ('PlantSpec', 'plantspec', 'PS-200', 'ps200', 'PlantSpec 光合测定系统', '植物生理', '虚构产品，仅供本地开发', 1, 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
INSERT INTO contact (
      name, title, phone, phone_normalized, email, email_normalized, wechat, office_address,
      profile_summary, owner_account_id, last_contact_at, remark, row_version, created_at, updated_at
    ) VALUES
    ('张示例', '副教授', '13800001111', '13800001111', 'zhang.demo@example.test', 'zhang.demo@example.test', 'zhang_demo', NULL, '虚构联系人', 1, NULL, NULL, 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'),
    ('赵示例', '实验员', '13800002222', '13800002222', 'zhao.demo@example.test', 'zhao.demo@example.test', 'zhao_demo', NULL, '虚构联系人', 1, NULL, NULL, 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'),
    ('陈示例', '研究员', '13800003333', '13800003333', 'chen.demo@example.test', 'chen.demo@example.test', 'chen_demo', NULL, '虚构联系人', 1, NULL, NULL, 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
INSERT INTO contact_affiliation (contact_id, organization_unit_id, position, is_primary, start_date, end_date, created_at, updated_at)
     SELECT c.id, o.id, '课题组负责人', 1, '2024-01-01', NULL, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'
     FROM contact c JOIN organization_unit o ON o.name = '土壤呼吸课题组'
     WHERE c.name = '张示例';
INSERT INTO contact_affiliation (contact_id, organization_unit_id, position, is_primary, start_date, end_date, created_at, updated_at)
     SELECT c.id, o.id, '实验室管理员', 1, '2023-03-01', NULL, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'
     FROM contact c JOIN organization_unit o ON o.name = '生态系统通量实验室'
     WHERE c.name = '赵示例';
INSERT INTO contact_affiliation (contact_id, organization_unit_id, position, is_primary, start_date, end_date, created_at, updated_at)
     SELECT c.id, o.id, '中心主任', 1, '2022-09-01', NULL, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'
     FROM contact c JOIN organization_unit o ON o.name = '碳循环研究中心'
     WHERE c.name = '陈示例';
INSERT INTO organization_topic (organization_unit_id, research_topic_id, created_at, created_by_account_id)
     SELECT o.id, t.id, '2026-08-25T10:43:40.058Z', 1
     FROM organization_unit o JOIN research_topic t ON t.name = '土壤呼吸'
     WHERE o.name = '土壤呼吸课题组';
INSERT INTO contact_topic (contact_id, research_topic_id, created_at, created_by_account_id)
     SELECT c.id, t.id, '2026-08-25T10:43:40.058Z', 1
     FROM contact c JOIN research_topic t ON t.name = '土壤呼吸'
     WHERE c.name = '张示例';
INSERT INTO research_project (
       organization_unit_id, leader_contact_id, name, project_type, funding_source,
       project_code, status, budget_cents, start_date, end_date, owner_account_id,
       description, row_version, created_at, updated_at
     ) VALUES
     ((SELECT id FROM organization_unit WHERE name = '土壤呼吸课题组'), (SELECT id FROM contact WHERE name = '张示例'), '土壤碳通量长期观测平台', 'fund',
       '虚构国家自然科学基金', 'DEMO-FUND-001', 'active', 8000000, '2025-01-01', '2027-12-31',
       1, '虚构科研项目，用于演示销售主线。', 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'),
     ((SELECT id FROM organization_unit WHERE name = '碳循环研究中心'), (SELECT id FROM contact WHERE name = '陈示例'), '区域温室气体监测网络建设', 'platform',
       NULL, NULL, 'planning', NULL, NULL, NULL,
       1, '预算未知的虚构平台项目。', 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
INSERT INTO research_project_topic (research_project_id, research_topic_id, created_at, created_by_account_id)
     SELECT p.id, t.id, '2026-08-25T10:43:40.058Z', 1
     FROM research_project p JOIN research_topic t ON t.name IN ('土壤呼吸', '涡度相关')
     WHERE p.name = '土壤碳通量长期观测平台';
INSERT INTO research_project_topic (research_project_id, research_topic_id, created_at, created_by_account_id)
     SELECT p.id, t.id, '2026-08-25T10:43:40.058Z', 1
     FROM research_project p JOIN research_topic t ON t.name = '碳循环'
     WHERE p.name = '区域温室气体监测网络建设';
INSERT INTO procurement_need (
       research_project_id, organization_unit_id, primary_contact_id, title,
       research_purpose, technical_requirements, budget_source, budget_status,
       budget_cents, budget_expected_date, expected_purchase_date, procurement_method,
       status, fulfillment_result, fulfilled_date, current_blocker, owner_account_id,
       row_version, created_at, updated_at
     ) VALUES
     ((SELECT id FROM research_project WHERE name = '土壤碳通量长期观测平台'), (SELECT id FROM organization_unit WHERE name = '土壤呼吸课题组'), (SELECT id FROM contact WHERE name = '张示例'),
       '高精度土壤碳通量测定系统',
       '课题组的虚构研究目的：连续观测土壤碳通量。', '要求多点位、自动校准（虚构指标）。',
       '虚构国家自然科学基金', 'approved', 6500000, '2026-09-30', '2026-10-20', 'inquiry',
       'active', NULL, NULL, NULL, 1, 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'),
     ((SELECT id FROM research_project WHERE name = '区域温室气体监测网络建设'), (SELECT id FROM organization_unit WHERE name = '碳循环研究中心'), (SELECT id FROM contact WHERE name = '陈示例'),
       '开路式温室气体分析仪',
       '虚构研究目的：区域温室气体背景监测。', NULL,
       NULL, 'applying', NULL, '2026-12-31', '2027-01-15', 'tender',
       'validating', NULL, NULL, '经费尚在申请。', 1, 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'),
     (NULL, (SELECT id FROM organization_unit WHERE name = '生态系统通量实验室'), (SELECT id FROM contact WHERE name = '赵示例'),
       '光合作用测定系统',
       '实验室教学与科研兼用的虚构需求。', NULL,
       NULL, 'unknown', NULL, NULL, NULL, 'undecided',
       'identified', NULL, NULL, NULL, 1, 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
INSERT INTO procurement_need_topic (procurement_need_id, research_topic_id, created_at, created_by_account_id)
     SELECT n.id, t.id, '2026-08-25T10:43:40.058Z', 1
     FROM procurement_need n JOIN research_topic t ON t.name = '土壤呼吸'
     WHERE n.title = '高精度土壤碳通量测定系统';
INSERT INTO opportunity (
       title, procurement_need_id, organization_unit_id, owner_account_id, status, stage,
       amount_cents, amount_override_reason, expected_close_date, win_probability,
       probability_override_reason, parameter_influence, current_blocker,
       next_action_summary, next_action_due_date, last_meaningful_activity_at,
       won_date, lost_date, lost_reason, hold_reason, resume_date, source, remark,
       row_version, created_at, updated_at
     ) VALUES
     ('北生大生态仪器潜在线索', NULL, (SELECT id FROM organization_unit WHERE name = '虚构北方生态大学'),
       1, 'open', 'lead', 300000, NULL, NULL, 5, NULL, 'none', NULL,
       '电话确认关键老师', '2026-09-03T09:00:00.000Z', '2026-05-17T04:00:00.000Z',
       NULL, NULL, NULL, NULL, NULL, 'website', '虚构线索商机。', 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'),
     ('光合测定系统需求确认', (SELECT id FROM procurement_need WHERE title = '光合作用测定系统'), (SELECT id FROM organization_unit WHERE name = '生态系统通量实验室'),
       1, 'open', 'need_confirmed', 480000, NULL, '2026-12-10', 15, NULL, 'discussing', NULL,
       '整理技术参数清单', '2026-09-03T10:00:00.000Z', '2026-08-05T04:00:00.000Z',
       NULL, NULL, NULL, NULL, NULL, 'referral', '虚构需求确认商机。', 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'),
     ('土壤碳通量系统项目推进', (SELECT id FROM procurement_need WHERE title = '高精度土壤碳通量测定系统'), (SELECT id FROM organization_unit WHERE name = '土壤呼吸课题组'),
       1, 'open', 'project_formed', 1200000, NULL, '2026-11-30', 25, NULL, 'discussing', NULL,
       '确认课题组采购计划', '2026-09-03T11:00:00.000Z', '2026-07-12T04:00:00.000Z',
       NULL, NULL, NULL, NULL, NULL, 'exhibition', '虚构项目形成商机。', 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'),
     ('土壤碳通量系统预算确认', (SELECT id FROM procurement_need WHERE title = '高精度土壤碳通量测定系统'), (SELECT id FROM organization_unit WHERE name = '土壤呼吸课题组'),
       1, 'open', 'budget_confirmed', 1300000, NULL, '2026-11-15', 45, NULL, 'partially_adopted', NULL,
       '跟进经费到位进度', '2026-09-03T12:00:00.000Z', '2026-05-27T04:00:00.000Z',
       NULL, NULL, NULL, NULL, NULL, 'existing_customer', '虚构停滞样例（超过 45 天阈值）。', 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'),
     ('土壤碳通量系统技术方案', (SELECT id FROM procurement_need WHERE title = '高精度土壤碳通量测定系统'), (SELECT id FROM organization_unit WHERE name = '土壤呼吸课题组'),
       1, 'open', 'solution_proposed', 1250000, NULL, '2026-10-30', 60, NULL, 'strongly_aligned', NULL,
       '安排现场演示', '2026-09-03T13:00:00.000Z', '2026-08-07T04:00:00.000Z',
       NULL, NULL, NULL, NULL, NULL, 'outbound', '虚构技术方案商机。', 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'),
     ('温室气体分析仪参数锁定', (SELECT id FROM procurement_need WHERE title = '开路式温室气体分析仪'), (SELECT id FROM organization_unit WHERE name = '碳循环研究中心'),
       1, 'open', 'spec_aligned', 980000, NULL, '2027-01-20', 75, NULL, 'confirmed', NULL,
       NULL, NULL, '2026-07-31T04:00:00.000Z',
       NULL, NULL, NULL, NULL, NULL, 'outbound', '虚构缺下一步样例。', 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'),
     ('温室气体分析仪招标跟进', (SELECT id FROM procurement_need WHERE title = '开路式温室气体分析仪'), (SELECT id FROM organization_unit WHERE name = '碳循环研究中心'),
       1, 'open', 'procurement', 980000, NULL, '2027-01-05', 85, NULL, 'confirmed', NULL,
       '确认投标资质材料', '2026-08-25T12:00:00.000Z', '2026-08-15T04:00:00.000Z',
       NULL, NULL, NULL, NULL, NULL, 'outbound', '虚构今日到期下一步。', 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'),
     ('土壤碳通量系统商务确认', (SELECT id FROM procurement_need WHERE title = '高精度土壤碳通量测定系统'), (SELECT id FROM organization_unit WHERE name = '土壤呼吸课题组'),
       1, 'open', 'commercial', 1240000, NULL, '2026-09-28', 95, NULL, 'confirmed', NULL,
       '等待中标通知书', '2026-08-25T15:00:00.000Z', '2026-08-21T04:00:00.000Z',
       NULL, NULL, NULL, NULL, NULL, 'outbound', '虚构商务确认商机。', 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'),
     ('光合测定系统暂缓', (SELECT id FROM procurement_need WHERE title = '光合作用测定系统'), (SELECT id FROM organization_unit WHERE name = '生态系统通量实验室'),
       1, 'on_hold', 'need_confirmed', 480000, NULL, NULL, 15, NULL, 'discussing', NULL,
       NULL, NULL, '2026-07-06T04:00:00.000Z',
       NULL, NULL, NULL, '客户反馈实验室装修延期，暂停跟进。', '2026-12-01',
       'referral', '虚构暂停商机。', 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'),
     ('土壤碳通量前期咨询成交', (SELECT id FROM procurement_need WHERE title = '高精度土壤碳通量测定系统'), (SELECT id FROM organization_unit WHERE name = '土壤呼吸课题组'),
       1, 'won', 'commercial', 600000, NULL, NULL, 95, NULL, 'confirmed', NULL,
       NULL, NULL, '2026-07-16T04:00:00.000Z',
       '2026-07-15', NULL, NULL, NULL, NULL, 'outbound', '虚构成交商机。', 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'),
     ('光合测定系统早期报价失败', (SELECT id FROM procurement_need WHERE title = '光合作用测定系统'), (SELECT id FROM organization_unit WHERE name = '生态系统通量实验室'),
       1, 'lost', 'solution_proposed', 500000, NULL, NULL, 10, NULL, 'none', NULL,
       NULL, NULL, '2026-07-01T04:00:00.000Z',
       NULL, '2026-06-30', 'price', NULL, NULL, 'website', '虚构失败商机样例。', 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
INSERT INTO opportunity_product (
       opportunity_id, product_id, quantity, estimated_unit_price_cents, solution_role, remark,
       created_at, updated_at
     ) VALUES
     ((SELECT id FROM opportunity WHERE title = '土壤碳通量系统技术方案'), (SELECT id FROM product WHERE model = 'EF-100'), 1, 520000, '主机', NULL, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'),
     ((SELECT id FROM opportunity WHERE title = '温室气体分析仪参数锁定'), (SELECT id FROM product WHERE model = 'PS-200'), 1, 480000, '主机', NULL, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'),
     ((SELECT id FROM opportunity WHERE title = '土壤碳通量系统商务确认'), (SELECT id FROM product WHERE model = 'EF-100'), 2, 260000, '扩展模块', '打包折扣后的折后单价（虚构）。', '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
INSERT INTO opportunity_stakeholder (opportunity_id, contact_id, role, influence_level, attitude, remark, created_at, updated_at)
     VALUES
     ((SELECT id FROM opportunity WHERE title = '土壤碳通量系统商务确认'), (SELECT id FROM contact WHERE name = '张示例'), 'decision_maker', 'high', 'supportive', NULL, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'),
     ((SELECT id FROM opportunity WHERE title = '温室气体分析仪招标跟进'), (SELECT id FROM contact WHERE name = '陈示例'), 'technical_selector', 'medium', 'neutral', '关注维护成本。', '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'),
     ((SELECT id FROM opportunity WHERE title = '土壤碳通量系统预算确认'), (SELECT id FROM contact WHERE name = '张示例'), 'budget_owner', 'high', 'supportive', NULL, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
INSERT INTO opportunity_competitor (opportunity_id, competitor_name, product_text, status, strengths, weaknesses, remark, created_at, updated_at)
     VALUES
     ((SELECT id FROM opportunity WHERE title = '温室气体分析仪参数锁定'), '虚构竞科 A 公司', '开路式分析仪 X1（虚构）', 'active',
       '本地服务网点多。', '价格偏高。', NULL, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'),
     ((SELECT id FROM opportunity WHERE title = '土壤碳通量系统技术方案'), '某贸易商', '土壤通量系统 T 系列（虚构）', 'unknown',
       NULL, NULL, '仅在展会上见过资料。', '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
INSERT INTO opportunity_stage_history (opportunity_id, from_stage, to_stage, reason, changed_by_account_id, changed_at)
     SELECT id, NULL, stage, NULL, 1, created_at FROM opportunity;
UPDATE opportunity_stage_history SET from_stage = 'spec_aligned', reason = '进入招标程序'
     WHERE opportunity_id = (SELECT id FROM opportunity WHERE title = '温室气体分析仪招标跟进') AND to_stage = 'procurement';
UPDATE opportunity_stage_history SET from_stage = 'solution_proposed', reason = '核心参数获采纳'
     WHERE opportunity_id = (SELECT id FROM opportunity WHERE title = '土壤碳通量系统商务确认') AND to_stage = 'commercial';
INSERT INTO activity (
       type, occurred_at, organization_unit_id, contact_id, research_project_id,
       procurement_need_id, opportunity_id, subject, content, outcome,
       is_meaningful_progress, created_by_account_id, row_version, created_at, updated_at
     ) VALUES
     ('phone', '2026-08-23T03:00:00.000Z',
       NULL, NULL, NULL,
       NULL, (SELECT id FROM opportunity WHERE title = '土壤碳通量系统商务确认'),
       '商务条款沟通', '确认付款节奏与交付周期。（虚构记录）', '等待中标通知',
       1, 1, 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
INSERT INTO activity (
       type, occurred_at, organization_unit_id, contact_id, research_project_id,
       procurement_need_id, opportunity_id, subject, content, outcome,
       is_meaningful_progress, created_by_account_id, row_version, created_at, updated_at
     ) VALUES
     ('demo', '2026-08-07T05:00:00.000Z',
       NULL, NULL, NULL,
       NULL, (SELECT id FROM opportunity WHERE title = '土壤碳通量系统技术方案'),
       '现场演示', '向课题组演示 EF-100 并采集现场数据。（虚构记录）', '认可技术路线',
       1, 1, 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
INSERT INTO activity (
       type, occurred_at, organization_unit_id, contact_id, research_project_id,
       procurement_need_id, opportunity_id, subject, content, outcome,
       is_meaningful_progress, created_by_account_id, row_version, created_at, updated_at
     ) VALUES
     ('proposal', '2026-08-21T08:00:00.000Z',
       NULL, NULL, NULL,
       NULL, (SELECT id FROM opportunity WHERE title = '土壤碳通量系统商务确认'),
       '提交正式报价', '提交虚构正式报价方案。', '进入商务流程',
       1, 1, 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
INSERT INTO activity (
       type, occurred_at, organization_unit_id, contact_id, research_project_id,
       procurement_need_id, opportunity_id, subject, content, outcome,
       is_meaningful_progress, created_by_account_id, row_version, created_at, updated_at
     ) VALUES
     ('visit', '2026-07-31T06:00:00.000Z',
       NULL, NULL, NULL,
       NULL, (SELECT id FROM opportunity WHERE title = '温室气体分析仪参数锁定'),
       '参数交流拜访', '与陈示例核对分析仪参数表。（虚构记录）', '参数基本锁定',
       1, 1, 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
INSERT INTO activity (
       type, occurred_at, organization_unit_id, contact_id, research_project_id,
       procurement_need_id, opportunity_id, subject, content, outcome,
       is_meaningful_progress, created_by_account_id, row_version, created_at, updated_at
     ) VALUES
     ('meeting', '2026-08-15T07:00:00.000Z',
       NULL, NULL, NULL,
       NULL, (SELECT id FROM opportunity WHERE title = '温室气体分析仪招标跟进'),
       '招标答疑会', '参加虚构招标答疑会并记录澄清项。', '补交资质材料',
       0, 1, 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
INSERT INTO activity (
       type, occurred_at, organization_unit_id, contact_id, research_project_id,
       procurement_need_id, opportunity_id, subject, content, outcome,
       is_meaningful_progress, created_by_account_id, row_version, created_at, updated_at
     ) VALUES
     ('email', '2026-08-05T02:00:00.000Z',
       NULL, NULL, NULL,
       NULL, (SELECT id FROM opportunity WHERE title = '土壤碳通量系统项目推进'),
       '发送项目计划书', '邮件发送虚构项目计划书。', NULL,
       0, 1, 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
INSERT INTO activity (
       type, occurred_at, organization_unit_id, contact_id, research_project_id,
       procurement_need_id, opportunity_id, subject, content, outcome,
       is_meaningful_progress, created_by_account_id, row_version, created_at, updated_at
     ) VALUES
     ('note', '2026-07-12T01:00:00.000Z',
       NULL, NULL, NULL,
       (SELECT id FROM procurement_need WHERE title = '高精度土壤碳通量测定系统'), NULL,
       '需求梳理备注', '整理课题组对多点位自动校准的诉求。（虚构记录）', NULL,
       0, 1, 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
INSERT INTO activity (
       type, occurred_at, organization_unit_id, contact_id, research_project_id,
       procurement_need_id, opportunity_id, subject, content, outcome,
       is_meaningful_progress, created_by_account_id, row_version, created_at, updated_at
     ) VALUES
     ('wechat', '2026-07-16T04:00:00.000Z',
       NULL, (SELECT id FROM contact WHERE name = '赵示例'), NULL,
       NULL, NULL,
       '微信回访', '了解实验室使用情况。（虚构记录）', NULL,
       0, 1, 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
INSERT INTO activity (
       type, occurred_at, organization_unit_id, contact_id, research_project_id,
       procurement_need_id, opportunity_id, subject, content, outcome,
       is_meaningful_progress, created_by_account_id, row_version, created_at, updated_at
     ) VALUES
     ('tender', '2026-08-13T03:00:00.000Z',
       NULL, NULL, NULL,
       NULL, (SELECT id FROM opportunity WHERE title = '温室气体分析仪招标跟进'),
       '获取标书', '购买虚构标书并准备应答文件。', NULL,
       0, 1, 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
INSERT INTO activity (
       type, occurred_at, organization_unit_id, contact_id, research_project_id,
       procurement_need_id, opportunity_id, subject, content, outcome,
       is_meaningful_progress, created_by_account_id, row_version, created_at, updated_at
     ) VALUES
     ('phone', '2026-07-06T05:00:00.000Z',
       NULL, NULL, (SELECT id FROM research_project WHERE name = '区域温室气体监测网络建设'),
       NULL, NULL,
       '项目进展电话', '询问平台项目申报进度。（虚构记录）', '仍在评审',
       0, 1, 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
UPDATE contact SET last_contact_at = (
       SELECT MAX(a.occurred_at) FROM activity a
       WHERE a.contact_id = contact.id AND a.archived_at IS NULL
     ), updated_at = '2026-08-25T10:43:40.058Z'
     WHERE EXISTS (SELECT 1 FROM activity a WHERE a.contact_id = contact.id);
INSERT INTO task (
       title, description, assignee_account_id, due_at, priority, status, completed_at,
       organization_unit_id, contact_id, procurement_need_id, opportunity_id,
       source_activity_id, created_by_account_id, row_version, created_at, updated_at
     ) VALUES
     ('逾期：提交土壤碳通量系统修改方案', '虚构逾期待办，用于演示逾期提醒。', 1,
       '2026-08-23T03:00:00.000Z', 'high', 'pending',
       NULL,
       NULL, NULL, NULL, (SELECT id FROM opportunity WHERE title = '土壤碳通量系统商务确认'),
       NULL, 1, 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
INSERT INTO task (
       title, description, assignee_account_id, due_at, priority, status, completed_at,
       organization_unit_id, contact_id, procurement_need_id, opportunity_id,
       source_activity_id, created_by_account_id, row_version, created_at, updated_at
     ) VALUES
     ('今日：确认投标资质材料', NULL, 1,
       '2026-08-25T12:00:00.000Z', 'urgent', 'pending',
       NULL,
       NULL, NULL, NULL, (SELECT id FROM opportunity WHERE title = '温室气体分析仪招标跟进'),
       NULL, 1, 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
INSERT INTO task (
       title, description, assignee_account_id, due_at, priority, status, completed_at,
       organization_unit_id, contact_id, procurement_need_id, opportunity_id,
       source_activity_id, created_by_account_id, row_version, created_at, updated_at
     ) VALUES
     ('未来：电话确认关键老师', NULL, 1,
       '2026-09-03T09:00:00.000Z', 'normal', 'pending',
       NULL,
       NULL, NULL, NULL, (SELECT id FROM opportunity WHERE title = '北生大生态仪器潜在线索'),
       NULL, 1, 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
INSERT INTO task (
       title, description, assignee_account_id, due_at, priority, status, completed_at,
       organization_unit_id, contact_id, procurement_need_id, opportunity_id,
       source_activity_id, created_by_account_id, row_version, created_at, updated_at
     ) VALUES
     ('已完成：整理参数清单', NULL, 1,
       '2026-08-24T09:00:00.000Z', 'low', 'completed',
       '2026-08-24T10:00:00.000Z',
       NULL, (SELECT id FROM contact WHERE name = '张示例'), NULL, NULL,
       NULL, 1, 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
INSERT INTO task (
       title, description, assignee_account_id, due_at, priority, status, completed_at,
       organization_unit_id, contact_id, procurement_need_id, opportunity_id,
       source_activity_id, created_by_account_id, row_version, created_at, updated_at
     ) VALUES
     ('已取消：重复的会议提醒', '虚构取消样例。', 1,
       '2026-08-20T09:00:00.000Z', 'normal', 'cancelled',
       NULL,
       (SELECT id FROM organization_unit WHERE name = '土壤呼吸课题组'), NULL, NULL, NULL,
       NULL, 1, 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
INSERT INTO business_number_counter (document_type, business_date, last_seq, updated_at) VALUES
     ('contract', '260115', 1, '2026-08-25T10:43:40.058Z'),
     ('contract', '260630', 1, '2026-08-25T10:43:40.058Z'),
     ('contract', '260725', 1, '2026-08-25T10:43:40.058Z'),
     ('service_case', '260815', 1, '2026-08-25T10:43:40.058Z'),
     ('service_case', '260820', 2, '2026-08-25T10:43:40.058Z');
INSERT INTO contract (
       contract_no, title, status, sign_date, effective_date, amount_cents, owner_account_id,
       payment_terms, delivery_requirement, acceptance_requirement, completion_note,
       created_by_account_id, row_version, created_at, updated_at
     ) VALUES
     ('RD260115001', '光合测定系统供货合同（已完成）', 'completed', '2026-01-15', '2026-01-20', 480000,
       1, '签约后 60/40 分期', '送货上门（虚构）', '安装调试后验收（虚构）', '虚构验收完成。',
       1, 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'),
     ('RD260630001', '土壤碳通量前期咨询服务合同', 'performing', '2026-06-30', '2026-07-01', 600000,
       1, '签约后 60/40 分期', NULL, NULL, NULL,
       1, 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'),
     ('RD260725001', '土壤碳通量系统采购合同（草稿）', 'draft', NULL, NULL, 1240000,
       1, NULL, NULL, NULL, NULL,
       1, 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
INSERT INTO contract_opportunity (contract_id, opportunity_id, created_at, created_by_account_id) VALUES
     ((SELECT id FROM contract WHERE title = '光合测定系统供货合同（已完成）'), (SELECT id FROM opportunity WHERE title = '光合测定系统需求确认'), '2026-08-25T10:43:40.058Z', 1),
     ((SELECT id FROM contract WHERE title = '土壤碳通量前期咨询服务合同'), (SELECT id FROM opportunity WHERE title = '土壤碳通量前期咨询成交'), '2026-08-25T10:43:40.058Z', 1),
     ((SELECT id FROM contract WHERE title = '土壤碳通量系统采购合同（草稿）'), (SELECT id FROM opportunity WHERE title = '土壤碳通量系统商务确认'), '2026-08-25T10:43:40.058Z', 1);
INSERT INTO contract_party (contract_id, organization_unit_id, role, name_snapshot, created_at, updated_at)
       VALUES ((SELECT id FROM contract WHERE title = '光合测定系统供货合同（已完成）'), (SELECT id FROM organization_unit WHERE name = '虚构北方生态大学'), 'seller', '瑞顶仪器（虚构）', '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
INSERT INTO contract_party (contract_id, organization_unit_id, role, name_snapshot, created_at, updated_at)
       VALUES ((SELECT id FROM contract WHERE title = '光合测定系统供货合同（已完成）'), (SELECT id FROM organization_unit WHERE name = '虚构北方生态大学'), 'buyer', '虚构北方生态大学', '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
INSERT INTO contract_party (contract_id, organization_unit_id, role, name_snapshot, created_at, updated_at)
       VALUES ((SELECT id FROM contract WHERE title = '光合测定系统供货合同（已完成）'), (SELECT id FROM organization_unit WHERE name = '生态系统通量实验室'), 'end_user', '生态系统通量实验室', '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
INSERT INTO contract_party (contract_id, organization_unit_id, role, name_snapshot, created_at, updated_at)
       VALUES ((SELECT id FROM contract WHERE title = '土壤碳通量前期咨询服务合同'), (SELECT id FROM organization_unit WHERE name = '虚构北方生态大学'), 'seller', '瑞顶仪器（虚构）', '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
INSERT INTO contract_party (contract_id, organization_unit_id, role, name_snapshot, created_at, updated_at)
       VALUES ((SELECT id FROM contract WHERE title = '土壤碳通量前期咨询服务合同'), (SELECT id FROM organization_unit WHERE name = '土壤呼吸课题组'), 'buyer', '土壤呼吸课题组', '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
INSERT INTO contract_party (contract_id, organization_unit_id, role, name_snapshot, created_at, updated_at)
       VALUES ((SELECT id FROM contract WHERE title = '土壤碳通量前期咨询服务合同'), (SELECT id FROM organization_unit WHERE name = '土壤呼吸课题组'), 'end_user', '土壤呼吸课题组', '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
INSERT INTO contract_item (
       contract_id, seq_no, product_id, brand_snapshot, model_snapshot, description,
       quantity, unit_price_cents, amount_cents, warranty_months, warranty_start_rule, created_at, updated_at
     ) VALUES
     ((SELECT id FROM contract WHERE title = '光合测定系统供货合同（已完成）'), 1, (SELECT id FROM product WHERE model = 'PS-200'),
       'PlantSpec', 'PS-200', '光合测定系统主机（虚构）', 1, 480000, 480000, 12, 'installation', '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'),
     ((SELECT id FROM contract WHERE title = '土壤碳通量前期咨询服务合同'), 1, (SELECT id FROM product WHERE model = 'EF-100'),
       'EcoFlux', 'EF-100', '土壤通量分析仪主机（虚构）', 1, 600000, 600000, 24, 'installation', '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'),
     ((SELECT id FROM contract WHERE title = '土壤碳通量系统采购合同（草稿）'), 1, (SELECT id FROM product WHERE model = 'EF-100'),
       'EcoFlux', 'EF-100', '土壤通量分析仪主机（虚构）', 2, 520000, 1040000, 24, 'installation', '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'),
     ((SELECT id FROM contract WHERE title = '土壤碳通量系统采购合同（草稿）'), 2, NULL,
       'EcoFlux', 'EF-EXT', '多点位扩展模块（虚构）', 1, 200000, 200000, 12, 'installation', '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
INSERT INTO payment_installment (
       contract_id, seq_no, name, due_date, amount_cents, condition_text, row_version, created_at, updated_at
     ) VALUES
     ((SELECT id FROM contract WHERE title = '光合测定系统供货合同（已完成）'), 1, '首付款', '2026-02-15', 288000, '签约后 30 日内（虚构）', 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'),
     ((SELECT id FROM contract WHERE title = '光合测定系统供货合同（已完成）'), 2, '尾款', '2026-04-15', 192000, '验收合格后（虚构）', 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'),
     ((SELECT id FROM contract WHERE title = '土壤碳通量前期咨询服务合同'), 1, '首付款', '2026-07-31', 360000, '签约后（虚构）', 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'),
     ((SELECT id FROM contract WHERE title = '土壤碳通量前期咨询服务合同'), 2, '尾款', '2026-10-31', 240000, '安装验收后（虚构）', 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
INSERT INTO payment_receipt (
       payment_installment_id, received_date, amount_cents, method, reference_no, remark, created_by_account_id, created_at
     )
     SELECT pi.id, '2026-02-20', 288000, 'bank_transfer', 'DEMO-RCP-001', '虚构首付款', 1, '2026-08-25T10:43:40.058Z'
     FROM payment_installment pi
     JOIN contract c ON c.id = pi.contract_id
     WHERE c.title = '光合测定系统供货合同（已完成）' AND pi.seq_no = 1;
INSERT INTO payment_receipt (
       payment_installment_id, received_date, amount_cents, method, reference_no, remark, created_by_account_id, created_at
     )
     SELECT pi.id, '2026-04-20', 192000, 'bank_transfer', 'DEMO-RCP-002', '虚构尾款', 1, '2026-08-25T10:43:40.058Z'
     FROM payment_installment pi
     JOIN contract c ON c.id = pi.contract_id
     WHERE c.title = '光合测定系统供货合同（已完成）' AND pi.seq_no = 2;
INSERT INTO payment_receipt (
       payment_installment_id, received_date, amount_cents, method, reference_no, remark, created_by_account_id, created_at
     )
     SELECT pi.id, '2026-08-05', 200000, 'bank_transfer', 'DEMO-RCP-003', '虚构部分回款', 1, '2026-08-25T10:43:40.058Z'
     FROM payment_installment pi
     JOIN contract c ON c.id = pi.contract_id
     WHERE c.title = '土壤碳通量前期咨询服务合同' AND pi.seq_no = 1;
INSERT INTO asset (
       source_type, contract_item_id, product_id, brand, brand_normalized, model, model_normalized,
       serial_no, serial_no_normalized, owner_organization_unit_id, installed_organization_unit_id,
       custodian_contact_id, quantity, purchase_date, delivery_date, install_date, acceptance_date,
       warranty_start_date, warranty_until, lifecycle_status, service_owner_account_id,
       last_service_date, next_service_due_date, condition_note, remark, row_version, created_at, updated_at
     ) VALUES
     ('our_contract', (SELECT id FROM contract_item WHERE contract_id = (SELECT id FROM contract WHERE title = '光合测定系统供货合同（已完成）') AND seq_no = 1), (SELECT id FROM product WHERE model = 'PS-200'),
       'PlantSpec', 'plantspec', 'PS-200', 'ps200',
       'DEMO-PS200-001', 'demops200001',
       (SELECT id FROM organization_unit WHERE name = '虚构北方生态大学'), (SELECT id FROM organization_unit WHERE name = '生态系统通量实验室'), (SELECT id FROM contact WHERE name = '赵示例'),
       1, '2026-01-15', '2026-01-25', '2026-02-01', '2026-02-05',
       '2026-02-01', '2027-02-01', 'active', 1,
       '2026-06-15', '2026-12-15', '运行正常（虚构）', '已完成合同设备样例', 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'),
     ('our_contract', (SELECT id FROM contract_item WHERE contract_id = (SELECT id FROM contract WHERE title = '土壤碳通量前期咨询服务合同') AND seq_no = 1), (SELECT id FROM product WHERE model = 'EF-100'),
       'EcoFlux', 'ecoflux', 'EF-100', 'ef100',
       'DEMO-EF100-001', 'demoef100001',
       (SELECT id FROM organization_unit WHERE name = '虚构北方生态大学'), (SELECT id FROM organization_unit WHERE name = '土壤呼吸课题组'), (SELECT id FROM contact WHERE name = '张示例'),
       1, '2026-06-30', '2026-08-10', NULL, NULL,
       NULL, NULL, 'delivering', 1,
       NULL, NULL, NULL, '履约中合同设备样例', 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
INSERT INTO asset_history (
       asset_id, event_type, event_date, description, created_by_account_id, created_at
     ) VALUES
     ((SELECT id FROM asset WHERE serial_no = 'DEMO-PS200-001'), 'created', '2026-01-15', '由合同 RD260115001 创建设备（虚构）', 1, '2026-08-25T10:43:40.058Z'),
     ((SELECT id FROM asset WHERE serial_no = 'DEMO-PS200-001'), 'delivery', '2026-01-25', '设备送达实验室（虚构）', 1, '2026-08-25T10:43:40.058Z'),
     ((SELECT id FROM asset WHERE serial_no = 'DEMO-PS200-001'), 'installation', '2026-02-01', '完成安装调试（虚构）', 1, '2026-08-25T10:43:40.058Z'),
     ((SELECT id FROM asset WHERE serial_no = 'DEMO-EF100-001'), 'created', '2026-06-30', '由合同 RD260630001 创建设备（虚构）', 1, '2026-08-25T10:43:40.058Z'),
     ((SELECT id FROM asset WHERE serial_no = 'DEMO-EF100-001'), 'delivery', '2026-08-10', '设备已发货在途（虚构）', 1, '2026-08-25T10:43:40.058Z');
INSERT INTO service_case (
       case_no, asset_id, reported_by_contact_id, type, priority, status, subject, problem_description,
       owner_account_id, reported_at, scheduled_at, resolved_at, closed_at, charge_type,
       estimated_fee_cents, actual_fee_cents, resolution, row_version, created_at, updated_at
     ) VALUES
     ('SV260820001', (SELECT id FROM asset WHERE serial_no = 'DEMO-PS200-001'), (SELECT id FROM contact WHERE name = '赵示例'),
       'repair', 'high', 'in_progress', '光合仪光源异常',
       '客户反馈测量光源间歇性熄灭，需现场排查。（虚构）',
       1, '2026-08-22T10:00:00.000Z', '2026-08-27T14:00:00.000Z', NULL, NULL, 'warranty',
       NULL, NULL, NULL, 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'),
     ('SV260820002', (SELECT id FROM asset WHERE serial_no = 'DEMO-PS200-001'), (SELECT id FROM contact WHERE name = '赵示例'),
       'maintenance', 'normal', 'closed', '年度保养',
       '例行保养与校准。（虚构）',
       1, '2026-06-10T02:00:00.000Z', '2026-06-12T06:00:00.000Z',
       '2026-06-12T10:00:00.000Z', '2026-06-13T02:00:00.000Z', 'free_service',
       0, 0, '完成清洁、校准与功能检查。（虚构）', 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z'),
     ('SV260815001', (SELECT id FROM asset WHERE serial_no = 'DEMO-EF100-001'), (SELECT id FROM contact WHERE name = '张示例'),
       'installation', 'normal', 'diagnosing', '到货后安装预约',
       '设备到货后安排安装培训。（虚构）',
       1, '2026-08-20T09:00:00.000Z', '2026-08-30T09:00:00.000Z', NULL, NULL, 'undecided',
       NULL, NULL, NULL, 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
INSERT INTO service_action (
       service_case_id, action_at, handler_account_id, action_type, description, result, next_action, created_at
     ) VALUES
     ((SELECT id FROM service_case WHERE case_no = 'SV260820001'), '2026-08-23T11:00:00.000Z', 1, 'diagnosis',
       '远程排查，初步判断为光源模块接触不良。（虚构）', '需上门更换线缆', '安排上门维修', '2026-08-25T10:43:40.058Z'),
     ((SELECT id FROM service_case WHERE case_no = 'SV260820001'), '2026-08-24T15:00:00.000Z', 1, 'communication',
       '与客户确认上门时间。（虚构）', '客户同意下周二下午', NULL, '2026-08-25T10:43:40.058Z'),
     ((SELECT id FROM service_case WHERE case_no = 'SV260815001'), '2026-08-21T10:00:00.000Z', 1, 'communication',
       '电话确认实验室装修进度。（虚构）', '预计下月可安装', '等待客户通知', '2026-08-25T10:43:40.058Z');
INSERT INTO service_part (
       service_case_id, product_id, part_name, quantity, unit_price_cents, amount_cents, remark, created_at, updated_at
     ) VALUES
     ((SELECT id FROM service_case WHERE case_no = 'SV260820001'), NULL, '光源连接线缆（虚构）', 1, 0, 0, '保修期内更换', '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
INSERT INTO task (
       title, description, assignee_account_id, due_at, priority, status, completed_at,
       organization_unit_id, contact_id, procurement_need_id, opportunity_id, service_case_id,
       source_activity_id, created_by_account_id, row_version, created_at, updated_at
     ) VALUES
     ('上门维修光合仪光源', '携带备用线缆现场更换。（虚构）', 1,
       '2026-08-27T14:00:00.000Z', 'high', 'pending', NULL,
       NULL, NULL, NULL, NULL, (SELECT id FROM service_case WHERE case_no = 'SV260820001'),
       NULL, 1, 1, '2026-08-25T10:43:40.058Z', '2026-08-25T10:43:40.058Z');
INSERT INTO audit_log (account_id, action, entity_type, entity_id, before_json, after_json, reason, request_id, ip_hash, created_at)
     VALUES (1, 'seed.preview', 'system', NULL, NULL, '{"seed":"preview-demo"}', 'preview seed', 'req_seed_preview', NULL, '2026-08-25T10:43:40.058Z');