import { describe, expect, it } from 'vitest';
import {
  isCheckConstraintFailure,
  isGuardedAuditFailure,
  isUniqueConstraintFailure,
  runGuardedBatch,
} from '../../api/src/db/transaction/guarded-batch';
import { AppError } from '../../api/src/lib/errors';

describe('guarded-batch error classification and handling', () => {
  it('correctly identifies guarded audit failures', () => {
    const err = new Error('D1_ERROR: NOT NULL constraint failed: audit_log.action');
    expect(isGuardedAuditFailure(err)).toBe(true);
  });

  it('does not treat ordinary NOT NULL constraint failures as audit guards', () => {
    const err = new Error('D1_ERROR: NOT NULL constraint failed: contact.name');
    expect(isGuardedAuditFailure(err)).toBe(false);
  });

  it('correctly identifies UNIQUE constraint failures and matches column patterns', () => {
    const err = new Error(
      'D1_ERROR: UNIQUE constraint failed: payment_receipt.payment_installment_id, payment_receipt.idempotency_key',
    );
    expect(isUniqueConstraintFailure(err)).toBe(true);
    expect(isUniqueConstraintFailure(err, 'idempotency_key')).toBe(true);
    expect(isUniqueConstraintFailure(err, 'reversal_of_receipt_id')).toBe(false);
  });

  it('correctly identifies CHECK constraint failures by their expression signature', () => {
    // D1 reports an unnamed table-level check by its expression, not the table name.
    const taskErr = new Error(
      "D1_ERROR: CHECK constraint failed: (status = 'completed') = (completed_at IS NOT NULL): SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_CHECK)",
    );
    const permissionErr = new Error(
      'D1_ERROR: CHECK constraint failed: (can_edit = 0 AND can_archive = 0) OR can_view = 1: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_CHECK)',
    );
    expect(isCheckConstraintFailure(taskErr)).toBe(true);
    expect(isCheckConstraintFailure(taskErr, 'completed_at IS NOT NULL')).toBe(true);
    expect(isCheckConstraintFailure(taskErr, 'can_archive = 0')).toBe(false);
    expect(isCheckConstraintFailure(permissionErr, 'can_archive = 0')).toBe(true);
    expect(isCheckConstraintFailure(permissionErr, 'completed_at IS NOT NULL')).toBe(false);
    expect(isCheckConstraintFailure(new Error('D1_ERROR: UNIQUE constraint failed: task.id'))).toBe(
      false,
    );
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
