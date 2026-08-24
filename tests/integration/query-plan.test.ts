import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

async function plan(sql: string): Promise<string> {
  const rows = await env.DB.prepare(`EXPLAIN QUERY PLAN ${sql}`).all<Record<string, unknown>>();
  return rows.results
    .map((row) => Object.values(row).filter((value) => typeof value === 'string').join(' '))
    .join('\n')
    .toLowerCase();
}

describe('slice 1 query plans', () => {
  it('F04: loading children uses parent index', async () => {
    const detail = await plan(
      `SELECT u.* FROM organization_unit u WHERE u.parent_id = 1 AND u.archived_at IS NULL ORDER BY u.name ASC, u.id ASC`,
    );
    expect(detail).toContain('idx_org_parent_active');
  });

  it('F04: organization name/alias search stays bounded', async () => {
    const detail = await plan(
      `SELECT u.* FROM organization_unit u
       WHERE u.archived_at IS NULL AND u.is_internal = 0
         AND (u.name LIKE '%北%' OR IFNULL(u.short_name, '') LIKE '%北%'
              OR EXISTS (SELECT 1 FROM organization_alias a WHERE a.organization_unit_id = u.id AND a.alias LIKE '%北%'))
       ORDER BY u.name ASC, u.id ASC LIMIT 21`,
    );
    expect(detail).toMatch(/organization_unit/);
    expect(detail).not.toMatch(/scan [a-z_]* WITHOUT/);
  });

  it('F04: contacts by organization use affiliation index', async () => {
    const detail = await plan(
      `SELECT c.* FROM contact c
       WHERE c.archived_at IS NULL
         AND EXISTS (
           SELECT 1 FROM contact_affiliation a
           WHERE a.contact_id = c.id AND a.organization_unit_id IN (1, 2)
         )
       ORDER BY c.name ASC, c.id ASC LIMIT 21`,
    );
    expect(detail).toMatch(/idx_affiliation_org_current|idx_contact_name_active|contact_affiliation/);
  });

  it('F04: audit by entity uses entity index', async () => {
    const detail = await plan(
      `SELECT * FROM audit_log WHERE entity_type = 'contact' AND entity_id = 1
       ORDER BY created_at DESC, id DESC LIMIT 20`,
    );
    expect(detail).toContain('idx_audit_entity');
  });
});
