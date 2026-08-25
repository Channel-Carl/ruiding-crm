import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CONTRACT_PARTY_ROLES,
  CONTRACT_STATUSES,
  PAYMENT_METHODS,
  WARRANTY_START_RULES,
} from '@ruiding/shared';

const migration = readFileSync(
  path.join(process.cwd(), 'migrations', '0003_slice_03_contract_payment.sql'),
  'utf8',
);

function tableSection(table: string): string {
  const start = migration.indexOf(`CREATE TABLE ${table} (`);
  if (start === -1) throw new Error(`Table ${table} not found`);
  const next = migration.indexOf('\nCREATE TABLE ', start + 1);
  return migration.slice(start, next === -1 ? undefined : next);
}

function extractInList(section: string, column: string): string[] {
  const match = section.match(new RegExp(`${column}[^\\n]*CHECK \\(${column} IN \\(([\\s\\S]*?)\\)`));
  if (!match?.[1]) throw new Error(`No CHECK IN list for ${column}`);
  return [...match[1].matchAll(/'([^']+)'/g)].map((item) => item[1] ?? '');
}

describe('slice-03 shared enums match SQL CHECK lists', () => {
  it('matches contract status and party role', () => {
    expect(extractInList(tableSection('contract'), 'status')).toEqual([...CONTRACT_STATUSES]);
    expect(extractInList(tableSection('contract_party'), 'role')).toEqual([...CONTRACT_PARTY_ROLES]);
  });

  it('matches warranty rule and payment method', () => {
    expect(extractInList(tableSection('contract_item'), 'warranty_start_rule')).toEqual([
      ...WARRANTY_START_RULES,
    ]);
    expect(extractInList(tableSection('payment_receipt'), 'method')).toEqual([...PAYMENT_METHODS]);
  });

  it('matches counter document types', () => {
    const section = tableSection('business_number_counter');
    expect(extractInList(section, 'document_type')).toEqual(['contract', 'service_case']);
  });
});
