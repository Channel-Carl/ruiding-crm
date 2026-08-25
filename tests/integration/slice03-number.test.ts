import { env } from 'cloudflare:workers';
import { shanghaiBusinessDate } from '@ruiding/shared';
import { describe, expect, it } from 'vitest';
import { allocateContractNo } from '../../api/src/db/transaction/business-number';

const NOW = '2026-08-24T07:00:00.000Z';

describe('business number allocation (3A04)', () => {
  it('allocates 50 concurrent numbers uniquely and strictly increasing', async () => {
    const db = env.DB;
    const results = await Promise.all(
      Array.from({ length: 50 }, () => allocateContractNo(db, NOW)),
    );
    const unique = new Set(results);
    expect(unique.size).toBe(50);

    const dateCode = shanghaiBusinessDate(NOW).replaceAll('-', '').slice(2);
    const seqs = results
      .map((no) => Number(no.slice(2 + dateCode.length)))
      .sort((a, b) => a - b);
    expect(seqs[0]).toBeGreaterThan(0);
    for (let i = 1; i < seqs.length; i += 1) {
      expect(seqs[i]).toBe(seqs[i - 1]! + 1);
    }

    const row = await db
      .prepare("SELECT last_seq FROM business_number_counter WHERE document_type='contract' AND business_date=?")
      .bind(shanghaiBusinessDate(NOW))
      .first<{ last_seq: number }>();
    expect(row?.last_seq).toBe(seqs[seqs.length - 1]);
  });

  it('predictably fails at 999 without burning the counter', async () => {
    const db = env.DB;
    const day = shanghaiBusinessDate('2026-09-09T01:00:00.000Z');
    await db
      .prepare(
        `INSERT INTO business_number_counter (document_type, business_date, last_seq, updated_at)
         VALUES ('contract', ?, 998, '${NOW}')`,
      )
      .bind(day)
      .run();

    // 999 is allocatable.
    const n999 = await allocateContractNo(db, '2026-09-09T01:00:00.000Z');
    expect(n999).toBe(`RD090909${'999'}`.replace('090909', day.replaceAll('-', '').slice(2)));
    const after999 = await db
      .prepare("SELECT last_seq FROM business_number_counter WHERE document_type='contract' AND business_date=?")
      .bind(day)
      .first<{ last_seq: number }>();
    expect(after999?.last_seq).toBe(999);

    // Next allocation fails with a stable error and leaves the counter at 999.
    let code: string | null = null;
    try {
      await allocateContractNo(db, '2026-09-09T01:00:00.000Z');
    } catch (error) {
      code = (error as { code?: string }).code ?? null;
    }
    expect(code).toBe('BUSINESS_NUMBER_EXHAUSTED');
    const still = await db
      .prepare("SELECT last_seq FROM business_number_counter WHERE document_type='contract' AND business_date=?")
      .bind(day)
      .first<{ last_seq: number }>();
    expect(still?.last_seq).toBe(999);
  });

  it('keeps contract and service_case counters independent', async () => {
    const db = env.DB;
    const day = shanghaiBusinessDate('2026-10-10T01:00:00.000Z');
    const contractNo = await allocateContractNo(db, '2026-10-10T01:00:00.000Z');
    void contractNo;
    const row = await db
      .prepare("SELECT last_seq FROM business_number_counter WHERE document_type='service_case' AND business_date=?")
      .bind(day)
      .first<{ last_seq: number }>();
    expect(row ?? null).toBeNull();
  });
});
