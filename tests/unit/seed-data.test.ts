import { describe, expect, it } from 'vitest';
import { buildSeedSql } from '../../scripts/seed-data';
import { ACTIVITY_TYPES, OPPORTUNITY_STAGES } from '@ruiding/shared';

describe('slice-02 seed data', () => {
  const sql = buildSeedSql();

  it('is deterministic within a process (idempotent generation)', () => {
    expect(buildSeedSql()).toBe(sql);
  });

  it('contains only clearly fictional demo data', () => {
    expect(sql).toContain('虚构');
    expect(sql).not.toMatch(/@qq\.com|@163\.com|@gmail\.com/i);
    expect(sql).toContain('example.test');
  });

  it('seeds unified sales opportunities with project fields (slice 06)', () => {
    expect(sql).not.toContain('INSERT INTO research_project');
    expect(sql).not.toContain('INSERT INTO procurement_need');
    for (const name of [
      '土壤碳通量长期观测平台',
      '区域温室气体监测网络建设',
      'DEMO-FUND-001',
      '虚构国家自然科学基金',
    ]) {
      expect(sql).toContain(name);
    }
  });

  it('seeds one open opportunity per pipeline stage plus hold/won/lost', () => {
    for (const stage of OPPORTUNITY_STAGES) {
      expect(sql).toContain(`'open', '${stage}'`);
    }
    expect(sql).toContain(`'on_hold', 'need_confirmed'`);
    expect(sql).toContain(`'won', 'commercial'`);
    expect(sql).toContain(`'lost', 'solution_proposed'`);
  });

  it('seeds stakeholders, competitors, products and stage history', () => {
    expect(sql).toContain('INSERT INTO opportunity_stakeholder');
    expect(sql).toContain('decision_maker');
    expect(sql).toContain('INSERT INTO opportunity_competitor');
    expect(sql).toContain('INSERT INTO opportunity_product');
    expect(sql).toContain('INSERT INTO opportunity_stage_history');
  });

  it('seeds ten activities with distinct times and valid types', () => {
    const activityMatches = [...sql.matchAll(/\('([a-z_]+)', '\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\.000Z'/g)];
    expect(activityMatches.length).toBe(10);
    const types = new Set(activityMatches.map((match) => match[1] ?? ''));
    for (const type of types) {
      expect(ACTIVITY_TYPES).toContain(type as (typeof ACTIVITY_TYPES)[number]);
    }
    expect(new Set(activityMatches.map((m) => m[0])).size).toBe(10);
    // Meaningful progress rows must exist.
    expect((sql.match(/, 1, 1, '\d{4}/g) ?? []).length).toBeGreaterThan(0);
  });

  it('seeds overdue, due-today, future, completed and cancelled tasks', () => {
    expect(sql).toContain("'逾期：");
    expect(sql).toContain("'今日：");
    expect(sql).toContain("'未来：");
    expect(sql).toContain("'completed'");
    expect(sql).toContain("'cancelled'");
    expect(sql).toContain("'pending'");
  });

  it('seeds contracts, payments, assets and service cases for end-to-end demo', () => {
    expect(sql).toContain('INSERT INTO contract');
    expect(sql).toContain('光合测定系统供货合同（已完成）');
    expect(sql).toContain('土壤碳通量系统采购合同（草稿）');
    expect(sql).toContain('INSERT INTO payment_installment');
    expect(sql).toContain('INSERT INTO asset');
    expect(sql).toContain('DEMO-PS200-001');
    expect(sql).toContain('INSERT INTO service_case');
    expect(sql).toContain('SV260820001');
  });

  it('preview mode skips account creation', () => {
    const previewSql = buildSeedSql({ includeAccounts: false, seedKind: 'preview' });
    expect(previewSql).not.toContain("INSERT INTO account");
    expect(previewSql).toContain('seed.preview');
    expect(previewSql).toContain('虚构北方生态大学');
  });
});
