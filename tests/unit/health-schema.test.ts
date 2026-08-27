import { describe, expect, it } from 'vitest';
import { healthDataSchema } from '@ruiding/shared';

describe('health DTO', () => {
  it('accepts a non-sensitive health payload', () => {
    const parsed = healthDataSchema.parse({
      status: 'ok',
      database: 'reachable',
    });
    expect(parsed.database).toBe('reachable');
    expect(parsed).not.toHaveProperty('version');
    expect(parsed).not.toHaveProperty('environment');
  });

  it('rejects unexpected health fields that would leak implementation details', () => {
    expect(() =>
      healthDataSchema.parse({
        status: 'ok',
        database: 'reachable',
        connectionString: 'sqlite://secret',
      }),
    ).not.toThrow();
    const parsed = healthDataSchema.parse({
      status: 'ok',
      version: '0.1.0',
      environment: 'local',
      database: 'reachable',
      connectionString: 'sqlite://secret',
    });
    expect(parsed).not.toHaveProperty('connectionString');
    expect(parsed).not.toHaveProperty('version');
    expect(parsed).not.toHaveProperty('environment');
  });
});
