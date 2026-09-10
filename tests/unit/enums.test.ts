import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ERROR_CODES, ERROR_HTTP_STATUS, PERMISSION_MODULES } from '@ruiding/shared';
import { describe, expect, it } from 'vitest';

const permissionMigration = readFileSync(
  path.join(process.cwd(), 'migrations', '0015_split_contract_payment_permissions.sql'),
  'utf8',
);

describe('slice 1 shared enums', () => {
  it('matches permission modules in SQL CHECK', () => {
    for (const moduleName of PERMISSION_MODULES) {
      expect(permissionMigration).toContain(`'${moduleName}'`);
    }
    expect(PERMISSION_MODULES).toHaveLength(10);
  });

  it('maps every error code to a status', () => {
    for (const code of ERROR_CODES) {
      expect(ERROR_HTTP_STATUS[code]).toBeGreaterThanOrEqual(400);
    }
    expect(ERROR_HTTP_STATUS.DATABASE_UNAVAILABLE).toBe(503);
    expect(ERROR_HTTP_STATUS.NOT_FOUND).toBe(404);
  });
});
