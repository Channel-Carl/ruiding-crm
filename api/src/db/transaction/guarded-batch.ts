import { AppError } from '../../lib/errors';

export const GUARDED_AUDIT_ACTION_REGEX = /NOT NULL constraint failed: audit_log\.action/i;
export const FOREIGN_KEY_REGEX = /FOREIGN KEY constraint failed/i;
export const UNIQUE_CONSTRAINT_REGEX = /UNIQUE constraint failed/i;
export const NOT_NULL_REGEX = /NOT NULL constraint failed/i;

/**
 * Checks if the given error was caused by a guarded audit statement failing
 * its row_version / precondition check (which forces `action` to NULL in audit_log).
 */
export function isGuardedAuditFailure(error: unknown): boolean {
  if (!error) return false;
  const message = error instanceof Error ? error.message : String(error);
  return GUARDED_AUDIT_ACTION_REGEX.test(message);
}

/**
 * Checks if the error is a FOREIGN KEY constraint failure.
 */
export function isForeignKeyFailure(error: unknown): boolean {
  if (!error) return false;
  const message = error instanceof Error ? error.message : String(error);
  return FOREIGN_KEY_REGEX.test(message);
}

/**
 * Checks if the error is a UNIQUE constraint failure, optionally matching
 * specific column or index names.
 */
export function isUniqueConstraintFailure(
  error: unknown,
  expectedPattern?: RegExp | string,
): boolean {
  if (!error) return false;
  const message = error instanceof Error ? error.message : String(error);
  if (!UNIQUE_CONSTRAINT_REGEX.test(message)) return false;
  if (!expectedPattern) return true;
  if (typeof expectedPattern === 'string') {
    return message.toLowerCase().includes(expectedPattern.toLowerCase());
  }
  return expectedPattern.test(message);
}

/**
 * Checks if the error is a regular NOT NULL constraint failure (i.e. NOT the audit guard).
 */
export function isNonAuditNotNullFailure(error: unknown): boolean {
  if (!error) return false;
  const message = error instanceof Error ? error.message : String(error);
  return NOT_NULL_REGEX.test(message) && !GUARDED_AUDIT_ACTION_REGEX.test(message);
}

export type D1BatchErrorCategory =
  | 'STALE_WRITE'
  | 'FOREIGN_KEY'
  | 'NON_AUDIT_NOT_NULL'
  | 'UNIQUE'
  | 'UNKNOWN';

export function classifyD1BatchError(error: unknown): D1BatchErrorCategory {
  if (isGuardedAuditFailure(error)) return 'STALE_WRITE';
  if (isForeignKeyFailure(error)) return 'FOREIGN_KEY';
  if (isNonAuditNotNullFailure(error)) return 'NON_AUDIT_NOT_NULL';
  if (isUniqueConstraintFailure(error)) return 'UNIQUE';
  return 'UNKNOWN';
}

/**
 * Executes a batch of D1PreparedStatements and precisely maps
 * guarded audit version failures to AppError('STALE_WRITE').
 * Any other unexpected database error is rethrown unmodified.
 */
export async function runGuardedBatch(
  db: D1Database,
  statements: D1PreparedStatement[],
  customStaleMessage?: string,
): Promise<D1Result[]> {
  try {
    return await db.batch(statements);
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    if (isGuardedAuditFailure(error)) {
      throw new AppError('STALE_WRITE', customStaleMessage ?? '数据已被其他人更新，请刷新后重试');
    }
    throw error;
  }
}
