import { describe, expect, it } from 'vitest';
import {
  classifyD1BatchError,
  isForeignKeyFailure,
  isGuardedAuditFailure,
  isNonAuditNotNullFailure,
  isUniqueConstraintFailure,
  runGuardedBatch,
} from '../../api/src/db/transaction/guarded-batch';
import { AppError } from '../../api/src/lib/errors';

describe('guarded-batch error classification and handling', () => {
  it('correctly identifies guarded audit failures', () => {
    const err = new Error('D1_ERROR: NOT NULL constraint failed: audit_log.action');
    expect(isGuardedAuditFailure(err)).toBe(true);
    expect(isNonAuditNotNullFailure(err)).toBe(false);
    expect(classifyD1BatchError(err)).toBe('STALE_WRITE');
  });

  it('distinguishes ordinary NOT NULL constraint failures from audit guards', () => {
    const err = new Error('D1_ERROR: NOT NULL constraint failed: contact.name');
    expect(isGuardedAuditFailure(err)).toBe(false);
    expect(isNonAuditNotNullFailure(err)).toBe(true);
    expect(classifyD1BatchError(err)).toBe('NON_AUDIT_NOT_NULL');
  });

  it('correctly identifies FOREIGN KEY constraint failures', () => {
    const err = new Error('D1_ERROR: FOREIGN KEY constraint failed');
    expect(isForeignKeyFailure(err)).toBe(true);
    expect(isGuardedAuditFailure(err)).toBe(false);
    expect(classifyD1BatchError(err)).toBe('FOREIGN_KEY');
  });

  it('correctly identifies UNIQUE constraint failures and matches column patterns', () => {
    const err = new Error(
      'D1_ERROR: UNIQUE constraint failed: payment_receipt.payment_installment_id, payment_receipt.idempotency_key',
    );
    expect(isUniqueConstraintFailure(err)).toBe(true);
    expect(isUniqueConstraintFailure(err, 'idempotency_key')).toBe(true);
    expect(isUniqueConstraintFailure(err, 'reversal_of_receipt_id')).toBe(false);
    expect(classifyD1BatchError(err)).toBe('UNIQUE');
  });

  it('runGuardedBatch translates guarded audit failure to AppError(STALE_WRITE)', async () => {
    const fakeDb = {
      batch: async () => {
        throw new Error('D1_ERROR: NOT NULL constraint failed: audit_log.action');
      },
    } as unknown as D1Database;

    await expect(
      runGuardedBatch(fakeDb, [] as D1PreparedStatement[], '自定义并发错误'),
    ).rejects.toThrowError(AppError);

    try {
      await runGuardedBatch(fakeDb, [] as D1PreparedStatement[], '自定义并发错误');
    } catch (e) {
      expect(e).toBeInstanceOf(AppError);
      const appErr = e as AppError;
      expect(appErr.code).toBe('STALE_WRITE');
      expect(appErr.message).toBe('自定义并发错误');
    }
  });

  it('runGuardedBatch does not swallow ordinary NOT NULL or foreign key errors', async () => {
    const notNullDb = {
      batch: async () => {
        throw new Error('D1_ERROR: NOT NULL constraint failed: contract.title');
      },
    } as unknown as D1Database;

    await expect(runGuardedBatch(notNullDb, [] as D1PreparedStatement[])).rejects.toThrow(
      'NOT NULL constraint failed: contract.title',
    );

    const fkDb = {
      batch: async () => {
        throw new Error('D1_ERROR: FOREIGN KEY constraint failed');
      },
    } as unknown as D1Database;

    await expect(runGuardedBatch(fkDb, [] as D1PreparedStatement[])).rejects.toThrow(
      'FOREIGN KEY constraint failed',
    );
  });
});
