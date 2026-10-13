import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MERGE_ENTITY_TYPES,
  ORGANIZATION_IMPORTANCE,
  ORGANIZATION_TYPES,
  PERMISSION_MODULES,
} from '@ruiding/shared';
import { assertViewImpliedByWrite } from '@ruiding/shared';

const migration = readFileSync(
  path.join(process.cwd(), 'migrations', '0001_slice_01_foundation.sql'),
  'utf8',
);
const permissionMigration = readFileSync(
  path.join(process.cwd(), 'migrations', '0030_monthly_profit_permissions.sql'),
  'utf8',
);
const orgTypeMigration = readFileSync(
  path.join(process.cwd(), 'migrations', '0016_add_academy_organization_type.sql'),
  'utf8',
);

function extractInList(column: string, source = migration): string[] {
  const match = source.match(new RegExp(`${column}[\\s\\S]*?IN \\(([\\s\\S]*?)\\)`));
  if (!match?.[1]) {
    throw new Error(`Unable to find CHECK IN list for ${column}`);
  }
  return [...match[1].matchAll(/'([^']+)'/g)].map((item) => item[1] ?? '');
}

describe('shared enums match SQL CHECK lists', () => {
  it('matches permission modules', () => {
    expect(extractInList('module TEXT NOT NULL CHECK', permissionMigration)).toEqual([
      ...PERMISSION_MODULES,
      'supply_cost',
    ]);
  });

  it('matches organization types', () => {
    expect(extractInList('type TEXT NOT NULL CHECK', orgTypeMigration)).toEqual([
      ...ORGANIZATION_TYPES,
    ]);
  });

  it('matches organization importance', () => {
    expect(extractInList("importance TEXT NOT NULL DEFAULT 'normal' CHECK")).toEqual([
      ...ORGANIZATION_IMPORTANCE,
    ]);
  });

  it('matches merge entity types', () => {
    expect(extractInList('entity_type TEXT NOT NULL CHECK')).toEqual([...MERGE_ENTITY_TYPES]);
  });

  it('rejects edit or archive without view', () => {
    expect(
      assertViewImpliedByWrite({
        module: 'system',
        canView: false,
        canEdit: true,
        canArchive: false,
      }),
    ).toBe(false);
    expect(
      assertViewImpliedByWrite({
        module: 'system',
        canView: true,
        canEdit: true,
        canArchive: true,
      }),
    ).toBe(true);
  });
});
