import { buildContractNo, buildServiceCaseNo, shanghaiBusinessDate } from '@ruiding/shared';
import { AppError } from '../../lib/errors';

export type NumberDocumentType = 'contract' | 'service_case';

const MAX_SEQ = 999;

/**
 * Atomically allocates the next document number for the Shanghai business date.
 *
 * The UPSERT and the INSERT of the consuming row must run inside ONE D1 batch so
 * that a failure never leaves an incremented counter without its record, and a
 * crash never reuses a number.
 */
export async function allocateBusinessNumber(
  db: D1Database,
  input: {
    type: NumberDocumentType;
    nowUtcIso: string;
  },
): Promise<string> {
  const businessDate = shanghaiBusinessDate(input.nowUtcIso);
  const results = await db.batch([
    db
      .prepare(
        `INSERT INTO business_number_counter (document_type, business_date, last_seq, updated_at)
         VALUES (?, ?, 1, ?)
         ON CONFLICT (document_type, business_date)
         DO UPDATE SET last_seq = last_seq + 1, updated_at = excluded.updated_at
         WHERE last_seq < ${MAX_SEQ}`,
      )
      .bind(input.type, businessDate, input.nowUtcIso),
    db
      .prepare(
        `SELECT printf('${input.type === 'contract' ? 'RD' : 'SV'}${businessDate.replaceAll('-', '').slice(2)}%03d', last_seq) AS doc_no
         FROM business_number_counter WHERE document_type = ? AND business_date = ?`,
      )
      .bind(input.type, businessDate),
  ]);
  const changes = results[0]?.meta.changes ?? 0;
  if (changes === 0) {
    // The UPSERT WHERE clause blocked the increment at 999.
    throw new AppError(
      'BUSINESS_NUMBER_EXHAUSTED',
      '当日编号已达上限（999），请次日再试或联系管理员',
    );
  }
  const docNo = (results[1]?.results?.[0] as { doc_no?: string } | undefined)?.doc_no;
  if (!docNo) {
    throw new AppError('INTERNAL_ERROR', '合同号或售后单号没生成成功，请稍后重试');
  }
  return docNo;
}

/** Convenience wrappers keeping call sites expressive. */
export function allocateContractNo(db: D1Database, nowUtcIso: string): Promise<string> {
  return allocateBusinessNumber(db, { type: 'contract', nowUtcIso });
}

export function allocateServiceCaseNo(db: D1Database, nowUtcIso: string): Promise<string> {
  return allocateBusinessNumber(db, { type: 'service_case', nowUtcIso });
}

export { buildContractNo, buildServiceCaseNo };
