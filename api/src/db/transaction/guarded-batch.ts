import { AppError } from '../../lib/errors';

export const GUARDED_AUDIT_ACTION_REGEX = /NOT NULL constraint failed: audit_log\.action/i;
export const UNIQUE_CONSTRAINT_REGEX = /UNIQUE constraint failed/i;
export const CHECK_CONSTRAINT_REGEX = /CHECK constraint failed/i;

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
 * Checks if the error is a CHECK constraint failure, optionally matching a
 * specific constraint signature.
 *
 * SQLite/D1 report an unnamed table-level check by its *expression*, not the
 * table name, e.g.
 * `CHECK constraint failed: (status = 'completed') = (completed_at IS NOT NULL)`.
 * Pass a distinctive fragment of the real constraint expression; passing a bare
 * table name never matches.
 */
export function isCheckConstraintFailure(
  error: unknown,
  expectedPattern?: RegExp | string,
): boolean {
  if (!error) return false;
  const message = error instanceof Error ? error.message : String(error);
  if (!CHECK_CONSTRAINT_REGEX.test(message)) return false;
  if (!expectedPattern) return true;
  if (typeof expectedPattern === 'string') {
    return message.toLowerCase().includes(expectedPattern.toLowerCase());
  }
  return expectedPattern.test(message);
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
