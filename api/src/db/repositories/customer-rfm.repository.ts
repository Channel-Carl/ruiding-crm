export interface RfmContractFact {
  id: number;
  contract_no: string;
  sign_date: string;
  amount_cents: number;
  status: string;
  party_count: number;
  buyer_count: number;
  buyer_id: number | null;
  organization_unit_id: number | null;
}

export class CustomerRfmRepository {
  constructor(private readonly db: D1Database) {}

  async contracts(role: 'end_user' | 'buyer', endDate: string, customerId?: number) {
    // 一个合同一行；不连接产品、回款或发货，避免购买金额和频次被放大。
    const rows = await this.db
      .prepare(
        `
      WITH selected_party AS (
        SELECT contract_id, COUNT(*) AS party_count, MIN(organization_unit_id) AS organization_unit_id
        FROM contract_party WHERE role = ? GROUP BY contract_id
      )
      SELECT c.id, c.contract_no, c.sign_date, c.amount_cents, c.status,
        COALESCE(sp.party_count, 0) AS party_count,
        CASE WHEN sp.party_count = 1 THEN sp.organization_unit_id ELSE NULL END AS organization_unit_id,
        (SELECT COUNT(*) FROM contract_party bp WHERE bp.contract_id = c.id AND bp.role = 'buyer') AS buyer_count,
        (SELECT MIN(bp.organization_unit_id) FROM contract_party bp WHERE bp.contract_id = c.id AND bp.role = 'buyer') AS buyer_id
      FROM contract c LEFT JOIN selected_party sp ON sp.contract_id = c.id
      WHERE c.status IN ('signed', 'performing', 'completed') AND c.sign_date <= ?
      ${customerId === undefined ? '' : 'AND sp.party_count = 1 AND sp.organization_unit_id = ?'}
      ORDER BY c.sign_date DESC, c.id DESC
    `,
      )
      .bind(role, endDate, ...(customerId === undefined ? [] : [customerId]))
      .all<RfmContractFact>();
    return rows.results;
  }

  async organizations() {
    const rows = await this.db
      .prepare('SELECT id, parent_id, name FROM organization_unit')
      .all<{ id: number; parent_id: number | null; name: string }>();
    return rows.results;
  }
}
